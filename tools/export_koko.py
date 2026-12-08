#!/usr/bin/env python3
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import struct
import urllib.request
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np

KOKO_MAGIC = int.from_bytes(b"KOKO", "little")
KOKO_VERSION = 1
ALIGNMENT = 256

VOICE_ALLOWLIST = {
    "af_heart", "af_bella", "af_nova", "af_sarah", "af_sky",
    "am_adam", "am_michael", "am_fenrir", "am_echo",
    "bf_emma", "bf_isabella", "bm_george", "bm_lewis",
    "hf_alpha", "hf_beta", "hm_omega", "hm_psi",
    "zf_xiaobei", "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi",
    "zm_yunjian", "zm_yunxi", "zm_yunxia", "zm_yunyang",
}


def align256(n: int) -> int:
    return (n + ALIGNMENT - 1) & ~(ALIGNMENT - 1)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


WEIGHT_NORM_SUFFIX_PAIRS = (
    # Modern PyTorch parametrizations format: *.parametrizations.weight.original0 (g) & original1 (v)
    (".parametrizations.weight.original0", ".parametrizations.weight.original1"),
    # Legacy PyTorch weight_norm format: *.weight_g & *.weight_v
    (".weight_g", ".weight_v"),
)


def fold_weight_norm_state_dict(state_dict: Dict[str, np.ndarray]) -> Dict[str, np.ndarray]:
    folded: Dict[str, np.ndarray] = {}
    consumed = set()

    for key in list(state_dict.keys()):
        if key in consumed:
            continue
        for g_suffix, v_suffix in WEIGHT_NORM_SUFFIX_PAIRS:
            if key.endswith(g_suffix):
                prefix = key.removesuffix(g_suffix)
                v_key = f"{prefix}{v_suffix}"
                if v_key in state_dict:
                    g = state_dict[key].astype(np.float32)
                    v = state_dict[v_key].astype(np.float32)
                    axes = tuple(range(1, v.ndim))
                    norm = np.linalg.norm(v, axis=axes, keepdims=True)
                    folded[f"{prefix}.weight"] = v * (g / np.maximum(norm, 1e-12))
                    consumed.add(key)
                    consumed.add(v_key)
                break

    for key, arr in state_dict.items():
        if key not in consumed:
            folded[key] = arr.astype(np.float32)
    return folded


def load_folded_checkpoint(checkpoint_path: Path) -> Dict[str, np.ndarray]:
    import torch

    ckpt = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    flat_state: Dict[str, np.ndarray] = {}
    for module_name, sub_sd in ckpt.items():
        for k, v in sub_sd.items():
            clean_k = k.removeprefix("module.")
            flat_state[f"{module_name}.{clean_k}"] = v.detach().cpu().numpy()
    return fold_weight_norm_state_dict(flat_state)


def classify_tensor_dtype(name: str, arr: np.ndarray) -> str:
    if arr.ndim <= 1:
        return "f32"
    lower = name.lower()
    if any(tag in lower for tag in ("adain", "norm", "alpha", "m_source", "sine", "bias", "stft")):
        return "f32"
    if "generator." in lower or "istft" in lower:
        return "f16"
    return "qint8"


def quantize_per_channel_int8(arr: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    out_ch = arr.shape[0]
    flat = arr.reshape(out_ch, -1).astype(np.float32)
    max_abs = np.max(np.abs(flat), axis=1)
    scales = np.where(max_abs > 0, max_abs / 127.0, 1.0).astype(np.float32)
    quant = np.clip(np.round(flat / scales[:, None]), -127, 127).astype(np.int8)
    return quant.reshape(arr.shape), scales


def write_koko_bundle(
    output_path: Path,
    model_name: str,
    arch_config: dict,
    tensors: Dict[str, np.ndarray],
) -> Tuple[int, str]:
    descriptors: List[dict] = []
    chunks: List[Tuple[int, bytes]] = []
    rel_offset = 0

    for name in sorted(tensors.keys()):
        arr = tensors[name]
        dtype = classify_tensor_dtype(name, arr)
        shape = [int(d) for d in arr.shape]

        if dtype == "qint8":
            q_arr, scales = quantize_per_channel_int8(arr)
            raw_bytes = q_arr.tobytes()
            scale_bytes = scales.tobytes()
        elif dtype == "f16":
            raw_bytes = arr.astype(np.float16).tobytes()
            scale_bytes = None
        else:
            raw_bytes = arr.astype(np.float32).tobytes()
            scale_bytes = None

        byte_offset = rel_offset
        chunks.append((byte_offset, raw_bytes))
        rel_offset = align256(rel_offset + len(raw_bytes))

        desc = {
            "name": name,
            "dtype": dtype,
            "shape": shape,
            "byteOffset": byte_offset,
            "byteLength": len(raw_bytes),
        }

        if scale_bytes is not None:
            desc["scaleOffset"] = rel_offset
            desc["scaleLength"] = len(scale_bytes)
            chunks.append((rel_offset, scale_bytes))
            rel_offset = align256(rel_offset + len(scale_bytes))

        descriptors.append(desc)

    manifest = {
        "model": model_name,
        "version": KOKO_VERSION,
        "sampleRate": 24000,
        "config": arch_config,
        "tensors": descriptors,
    }
    manifest_bytes = json.dumps(manifest, separators=(",", ":")).encode("utf-8")
    payload_offset = align256(16 + len(manifest_bytes))
    total_size = payload_offset + rel_offset

    output_path.parent.mkdir(parents=True, exist_ok=True)
    hasher = hashlib.sha256()
    header = struct.pack("<IIII", KOKO_MAGIC, KOKO_VERSION, len(manifest_bytes), payload_offset)

    with output_path.open("wb") as fh:
        def write_segment(seg: bytes) -> None:
            fh.write(seg)
            hasher.update(seg)

        write_segment(header)
        write_segment(manifest_bytes)
        header_pad = payload_offset - (16 + len(manifest_bytes))
        if header_pad > 0:
            write_segment(b"\x00" * header_pad)

        written_payload = 0
        for offset, data in chunks:
            if offset > written_payload:
                write_segment(b"\x00" * (offset - written_payload))
                written_payload = offset
            write_segment(data)
            written_payload += len(data)

        tail_pad = rel_offset - written_payload
        if tail_pad > 0:
            write_segment(b"\x00" * tail_pad)

    return total_size, hasher.hexdigest()


REQUIRED_ENGINE_TENSORS = (
    "text_encoder.embedding.weight",
    "predictor.lstm.weight_ih_fwd",
    "predictor.lstm.weight_hh_fwd",
    "predictor.lstm.bias_fwd",
    "predictor.lstm.weight_ih_bwd",
    "predictor.lstm.weight_hh_bwd",
    "predictor.lstm.bias_bwd",
    "predictor.duration_proj.weight",
    "predictor.duration_proj.bias",
    "decoder.conv.weight",
    "decoder.conv.bias",
    "decoder.adain.fc.weight",
    "decoder.adain.fc.bias",
    "decoder.snake.alpha",
    "generator.ups0.weight",
    "generator.ups0.bias",
    "generator.ups1.weight",
    "generator.ups1.bias",
    "generator.conv_post.weight",
    "generator.conv_post.bias",
    "generator.m_source.linear.weight",
    "generator.m_source.linear.bias",
)


def build_synthetic_raw_state() -> Dict[str, np.ndarray]:
    rng = np.random.default_rng(42)
    hidden_dim = 32
    style_dim = 16
    lstm_in = hidden_dim + style_dim
    lstm_hid = hidden_dim // 2
    max_dur = 8
    return {
        "text_encoder.embedding.weight": rng.normal(0, 0.08, (178, hidden_dim)).astype(np.float32),
        "predictor.lstm.weight_ih_fwd": rng.normal(0, 0.08, (lstm_hid * 4, lstm_in)).astype(np.float32),
        "predictor.lstm.weight_hh_fwd": rng.normal(0, 0.08, (lstm_hid * 4, lstm_hid)).astype(np.float32),
        "predictor.lstm.bias_fwd": np.zeros(lstm_hid * 4, dtype=np.float32),
        "predictor.lstm.weight_ih_bwd": rng.normal(0, 0.08, (lstm_hid * 4, lstm_in)).astype(np.float32),
        "predictor.lstm.weight_hh_bwd": rng.normal(0, 0.08, (lstm_hid * 4, lstm_hid)).astype(np.float32),
        "predictor.lstm.bias_bwd": np.zeros(lstm_hid * 4, dtype=np.float32),
        "predictor.duration_proj.weight": rng.normal(0, 0.08, (max_dur, hidden_dim)).astype(np.float32),
        "predictor.duration_proj.bias": np.full(max_dur, -0.3, dtype=np.float32),
        "decoder.conv.weight_g": np.ones((hidden_dim, 1, 1), dtype=np.float32),
        "decoder.conv.weight_v": rng.normal(0, 0.08, (hidden_dim, hidden_dim, 3)).astype(np.float32),
        "decoder.conv.bias": np.zeros(hidden_dim, dtype=np.float32),
        "decoder.adain.fc.weight": rng.normal(0, 0.05, (hidden_dim * 2, style_dim)).astype(np.float32),
        "decoder.adain.fc.bias": np.zeros(hidden_dim * 2, dtype=np.float32),
        "decoder.snake.alpha": np.ones(hidden_dim, dtype=np.float32),
        "generator.ups0.weight": rng.normal(0, 0.05, (hidden_dim, hidden_dim // 2, 8)).astype(np.float32),
        "generator.ups0.bias": np.zeros(hidden_dim // 2, dtype=np.float32),
        "generator.ups1.weight": rng.normal(0, 0.05, (hidden_dim // 2, hidden_dim // 4, 6)).astype(np.float32),
        "generator.ups1.bias": np.zeros(hidden_dim // 4, dtype=np.float32),
        "generator.conv_post.weight": rng.normal(0, 0.05, (22, hidden_dim // 4, 7)).astype(np.float32),
        "generator.conv_post.bias": np.full(22, -1.2, dtype=np.float32),
        "generator.m_source.linear.weight": rng.normal(0, 0.1, (1, 9)).astype(np.float32),
        "generator.m_source.linear.bias": np.zeros(1, dtype=np.float32),
    }


def export_synthetic(output_dir: Path) -> None:
    rng = np.random.default_rng(99)
    arch = {
        "hiddenDim": 32,
        "styleDim": 16,
        "nToken": 178,
        "nLayer": 1,
        "maxDur": 8,
        "textEncoderKernelSize": 3,
        "plbert": {
            "hiddenSize": 32,
            "numAttentionHeads": 2,
            "intermediateSize": 64,
            "maxPositionEmbeddings": 512,
            "numHiddenLayers": 2,
        },
        "istftnet": {
            "upsampleRates": [4, 3],
            "upsampleKernelSizes": [8, 6],
            "upsampleInitialChannel": 32,
            "resblockKernelSizes": [3],
            "resblockDilationSizes": [[1, 3]],
            "genIstftNFft": 20,
            "genIstftHopSize": 5,
        },
    }

    folded = fold_weight_norm_state_dict(build_synthetic_raw_state())
    model_path = output_dir / "kokoro-v1-synthetic.koko"
    size, digest = write_koko_bundle(model_path, "kokoro-82m-synthetic", arch, folded)

    voices_manifest = {}
    for vid in ("af_heart", "hf_alpha", "zf_xiaobei"):
        v_arr = rng.normal(0, 0.15, (510, 32)).astype(np.float16)
        v_bytes = v_arr.tobytes()
        v_rel = f"voices/{vid}.bin"
        v_path = output_dir / v_rel
        v_path.parent.mkdir(parents=True, exist_ok=True)
        v_path.write_bytes(v_bytes)
        voices_manifest[vid] = {"path": v_rel, "bytes": len(v_bytes), "sha256": sha256_bytes(v_bytes)}

    asset_manifest = {
        "schemaVersion": 1,
        "model": {"path": model_path.name, "bytes": size, "sha256": digest},
        "voices": voices_manifest,
        "g2p": {},
    }
    (output_dir / "manifest.json").write_text(json.dumps(asset_manifest, indent=2), encoding="utf-8")
    print(f"Exported synthetic bundle: {model_path} ({size:,} bytes, sha256={digest[:12]}...)")


def export_real(checkpoint_path: Path, config_path: Path, voices_dir: Path | None, output_dir: Path) -> None:
    import torch

    cfg_raw = json.loads(config_path.read_text(encoding="utf-8"))
    arch = {
        "hiddenDim": cfg_raw["hidden_dim"],
        "styleDim": cfg_raw["style_dim"],
        "nToken": cfg_raw["n_token"],
        "nLayer": cfg_raw["n_layer"],
        "maxDur": cfg_raw["max_dur"],
        "textEncoderKernelSize": cfg_raw["text_encoder_kernel_size"],
        "plbert": {
            "hiddenSize": cfg_raw["plbert"]["hidden_size"],
            "numAttentionHeads": cfg_raw["plbert"]["num_attention_heads"],
            "intermediateSize": cfg_raw["plbert"]["intermediate_size"],
            "maxPositionEmbeddings": cfg_raw["plbert"]["max_position_embeddings"],
            "numHiddenLayers": cfg_raw["plbert"]["num_hidden_layers"],
        },
        "istftnet": {
            "upsampleRates": cfg_raw["istftnet"]["upsample_rates"],
            "upsampleKernelSizes": cfg_raw["istftnet"]["upsample_kernel_sizes"],
            "upsampleInitialChannel": cfg_raw["istftnet"]["upsample_initial_channel"],
            "resblockKernelSizes": cfg_raw["istftnet"]["resblock_kernel_sizes"],
            "resblockDilationSizes": cfg_raw["istftnet"]["resblock_dilation_sizes"],
            "genIstftNFft": cfg_raw["istftnet"]["gen_istft_n_fft"],
            "genIstftHopSize": cfg_raw["istftnet"]["gen_istft_hop_size"],
        },
    }

    folded = load_folded_checkpoint(checkpoint_path)
    model_path = output_dir / "kokoro-v1.koko"
    size, digest = write_koko_bundle(model_path, "kokoro-82m-v1.0", arch, folded)

    voices_manifest = {}
    if voices_dir and voices_dir.exists():
        for pt_file in sorted(voices_dir.glob("*.pt")):
            vid = pt_file.stem
            if vid not in VOICE_ALLOWLIST:
                continue
            v_tensor = torch.load(pt_file, map_location="cpu", weights_only=True)
            v_np = v_tensor.detach().cpu().numpy().reshape(-1, 256).astype(np.float16)
            v_bytes = v_np.tobytes()
            v_rel = f"voices/{vid}.bin"
            v_out = output_dir / v_rel
            v_out.parent.mkdir(parents=True, exist_ok=True)
            v_out.write_bytes(v_bytes)
            voices_manifest[vid] = {"path": v_rel, "bytes": len(v_bytes), "sha256": sha256_bytes(v_bytes)}

    asset_manifest = {
        "schemaVersion": 1,
        "model": {"path": model_path.name, "bytes": size, "sha256": digest},
        "voices": voices_manifest,
        "g2p": {},
    }
    (output_dir / "manifest.json").write_text(json.dumps(asset_manifest, indent=2), encoding="utf-8")
    print(f"Exported Kokoro-82M bundle: {model_path} ({size / 1e6:.2f} MB, {len(voices_manifest)} voices)")


def download_hf_file(url: str, dest: Path, timeout_sec: float = 60.0) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        return dest
    print(f"Downloading {url} -> {dest}")
    tmp_path = dest.with_suffix(dest.suffix + ".part")
    try:
        with urllib.request.urlopen(url, timeout=timeout_sec) as resp:
            expected_len = resp.headers.get("Content-Length")
            expected = int(expected_len) if expected_len and expected_len.isdigit() else None
            written = 0
            with tmp_path.open("wb") as fh:
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    fh.write(chunk)
                    written += len(chunk)
            if expected is not None and written != expected:
                raise IOError(f"Incomplete download for {url}: got {written}/{expected} bytes")
        tmp_path.replace(dest)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise
    return dest


def main() -> None:
    parser = argparse.ArgumentParser(description="Export Kokoro-82M to aligned .koko binary")
    parser.add_argument("--synthetic", action="store_true", help="Export miniature synthetic test bundle")
    parser.add_argument("--checkpoint", type=Path, help="Path to kokoro-v1_0.pth")
    parser.add_argument("--config", type=Path, help="Path to config.json")
    parser.add_argument("--voices-dir", type=Path, help="Directory of voices/*.pt")
    parser.add_argument("--download", action="store_true", help="Download public hexgrad/Kokoro-82M from HF")
    parser.add_argument("--output-dir", type=Path, default=Path("public/models"))
    args = parser.parse_args()

    if args.synthetic:
        export_synthetic(args.output_dir)
        return

    if args.download:
        cache_dir = Path(".cache/kokoro-raw")
        ckpt = download_hf_file(
            "https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/kokoro-v1_0.pth",
            cache_dir / "kokoro-v1_0.pth",
        )
        cfg = download_hf_file(
            "https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/config.json",
            cache_dir / "config.json",
        )
        voices_dir = cache_dir / "voices"
        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = [
                pool.submit(
                    download_hf_file,
                    f"https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/voices/{vid}.pt",
                    voices_dir / f"{vid}.pt",
                )
                for vid in sorted(VOICE_ALLOWLIST)
            ]
            for fut in futures:
                fut.result()
        export_real(ckpt, cfg, voices_dir, args.output_dir)
        return

    if not args.checkpoint or not args.config:
        raise SystemExit("Pass --synthetic, --download, or both --checkpoint and --config")
    export_real(args.checkpoint, args.config, args.voices_dir, args.output_dir)


if __name__ == "__main__":
    main()
