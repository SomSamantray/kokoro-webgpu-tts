#!/usr/bin/env python3
"""Offline deterministic Kokoro-82M exporter to aligned .koko binary + FP16 voices.

Zero retraining: folds weight_norm algebraically and applies surgical mixed precision:
- Per-channel symmetric INT8 (+ FP32 channel scales) for PL-BERT, TextEncoder,
  ProsodyPredictor, and 1024-channel acoustic Decoder conv/linear weights.
- FP16 for iSTFTNet Generator convolutional weights.
- FP32 for biases, normalization parameters, AdaIN style linear layers, Snake1D alphas,
  and SineGen harmonic merge weights.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import struct
import urllib.request
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np

KOKO_MAGIC = 0x4F4B4F4B  # "KOKO" little-endian
KOKO_VERSION = 1
ALIGNMENT = 256

VOICE_ALLOWLIST = {
    # English (US + GB)
    "af_heart", "af_bella", "af_nova", "af_sarah", "af_sky",
    "am_adam", "am_michael", "am_fenrir", "am_echo",
    "bf_emma", "bf_isabella", "bm_george", "bm_lewis",
    # Hindi
    "hf_alpha", "hf_beta", "hm_omega", "hm_psi",
    # Mandarin Chinese
    "zf_xiaobei", "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi",
    "zm_yunjian", "zm_yunxi", "zm_yunxia", "zm_yunyang",
}


def align256(n: int) -> int:
    return (n + ALIGNMENT - 1) & ~(ALIGNMENT - 1)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fold_weight_norm_state_dict(state_dict: Dict[str, np.ndarray]) -> Dict[str, np.ndarray]:
    """Algebraically folds PyTorch weight_norm (weight_g / weight_v or parametrizations) into weight."""
    folded: Dict[str, np.ndarray] = {}
    consumed = set()

    for key in list(state_dict.keys()):
        if key in consumed:
            continue
        # Modern PyTorch parametrizations format: *.parametrizations.weight.original0 (g) & original1 (v)
        if key.endswith(".parametrizations.weight.original0"):
            prefix = key[: -len(".parametrizations.weight.original0")]
            v_key = f"{prefix}.parametrizations.weight.original1"
            if v_key in state_dict:
                g = state_dict[key].astype(np.float32)
                v = state_dict[v_key].astype(np.float32)
                axes = tuple(range(1, v.ndim))
                norm = np.linalg.norm(v, axis=axes, keepdims=True)
                folded[f"{prefix}.weight"] = v * (g / np.maximum(norm, 1e-12))
                consumed.add(key)
                consumed.add(v_key)
                continue
        # Legacy PyTorch weight_norm format: *.weight_g & *.weight_v
        if key.endswith(".weight_g"):
            prefix = key[: -len(".weight_g")]
            v_key = f"{prefix}.weight_v"
            if v_key in state_dict:
                g = state_dict[key].astype(np.float32)
                v = state_dict[v_key].astype(np.float32)
                axes = tuple(range(1, v.ndim))
                norm = np.linalg.norm(v, axis=axes, keepdims=True)
                folded[f"{prefix}.weight"] = v * (g / np.maximum(norm, 1e-12))
                consumed.add(key)
                consumed.add(v_key)
                continue

    for key, arr in state_dict.items():
        if key not in consumed:
            folded[key] = arr.astype(np.float32)
    return folded


def classify_tensor_dtype(name: str, arr: np.ndarray) -> str:
    """Assigns surgical mixed precision per tensor name and rank."""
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

    buf = bytearray(total_size)
    struct.pack_into("<IIII", buf, 0, KOKO_MAGIC, KOKO_VERSION, len(manifest_bytes), payload_offset)
    buf[16 : 16 + len(manifest_bytes)] = manifest_bytes

    for offset, data in chunks:
        abs_off = payload_offset + offset
        buf[abs_off : abs_off + len(data)] = data

    output_path.parent.mkdir(parents=True, exist_ok=True)
    raw_out = bytes(buf)
    output_path.write_bytes(raw_out)
    return len(raw_out), sha256_bytes(raw_out)


def export_synthetic(output_dir: Path) -> None:
    rng = np.random.default_rng(42)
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

    raw_state: Dict[str, np.ndarray] = {
        "text_encoder.embedding.weight": rng.normal(0, 0.08, (178, 32)).astype(np.float32),
        "bert.encoder.qkv.weight": rng.normal(0, 0.08, (96, 32)).astype(np.float32),
        "bert.encoder.qkv.bias": np.zeros(96, dtype=np.float32),
        "decoder.conv.weight_g": np.ones((32, 1, 1), dtype=np.float32),
        "decoder.conv.weight_v": rng.normal(0, 0.08, (32, 32, 3)).astype(np.float32),
        "decoder.conv.bias": np.zeros(32, dtype=np.float32),
        "decoder.adain.fc.weight": rng.normal(0, 0.05, (64, 16)).astype(np.float32),
        "decoder.adain.fc.bias": np.zeros(64, dtype=np.float32),
        "decoder.snake.alpha": np.ones(32, dtype=np.float32),
        "generator.ups0.weight": rng.normal(0, 0.05, (32, 16, 8)).astype(np.float32),
        "generator.ups0.bias": np.zeros(16, dtype=np.float32),
        "generator.conv_post.weight": rng.normal(0, 0.05, (22, 8, 7)).astype(np.float32),
        "generator.conv_post.bias": np.full(22, -1.2, dtype=np.float32),
        "generator.m_source.linear.weight": rng.normal(0, 0.1, (1, 9)).astype(np.float32),
        "generator.m_source.linear.bias": np.zeros(1, dtype=np.float32),
    }

    folded = fold_weight_norm_state_dict(raw_state)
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

    ckpt = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    flat_state: Dict[str, np.ndarray] = {}
    for module_name, sub_sd in ckpt.items():
        for k, v in sub_sd.items():
            clean_k = k[7:] if k.startswith("module.") else k
            flat_state[f"{module_name}.{clean_k}"] = v.detach().cpu().numpy()

    folded = fold_weight_norm_state_dict(flat_state)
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


def download_hf_file(url: str, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        print(f"Downloading {url} -> {dest}")
        urllib.request.urlretrieve(url, dest)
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
        for vid in sorted(VOICE_ALLOWLIST):
            download_hf_file(
                f"https://huggingface.co/hexgrad/Kokoro-82M/resolve/main/voices/{vid}.pt",
                voices_dir / f"{vid}.pt",
            )
        export_real(ckpt, cfg, voices_dir, args.output_dir)
        return

    if not args.checkpoint or not args.config:
        raise SystemExit("Pass --synthetic, --download, or both --checkpoint and --config")
    export_real(args.checkpoint, args.config, args.voices_dir, args.output_dir)


if __name__ == "__main__":
    main()
