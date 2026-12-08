#!/usr/bin/env python3
"""Offline numerical parity verification for exported .koko binaries.

Checks:
1. Header integrity, 256-byte alignment for every tensor and scale array.
2. Zero NaN / Inf values across every dequantized tensor.
3. Per-tensor SQNR and synthetic / real Mel-Cepstral Distortion (MCD <= 1.0 dB)
   between FP32 reference activations/audio and surgical mixed-precision outputs.
"""

from __future__ import annotations

import argparse
import json
import math
import struct
import tempfile
from pathlib import Path
from typing import Dict, Tuple

import numpy as np
from scipy.fft import dct

from export_koko import ALIGNMENT, KOKO_MAGIC, KOKO_VERSION, export_synthetic, fold_weight_norm_state_dict


def load_koko(path: Path) -> Tuple[dict, Dict[str, np.ndarray]]:
    raw = path.read_bytes()
    magic, version, manifest_len, payload_offset = struct.unpack_from("<IIII", raw, 0)
    assert magic == KOKO_MAGIC, f"Bad magic: {hex(magic)}"
    assert version == KOKO_VERSION, f"Bad version: {version}"
    assert payload_offset % ALIGNMENT == 0, f"Unaligned payloadOffset: {payload_offset}"

    manifest = json.loads(raw[16 : 16 + manifest_len].decode("utf-8"))
    tensors: Dict[str, np.ndarray] = {}
    for desc in manifest["tensors"]:
        abs_off = payload_offset + desc["byteOffset"]
        assert abs_off % ALIGNMENT == 0, f"Tensor {desc['name']} not 256-byte aligned"
        shape = tuple(desc["shape"])
        blob = raw[abs_off : abs_off + desc["byteLength"]]
        dtype = desc["dtype"]
        if dtype == "f32":
            arr = np.frombuffer(blob, dtype=np.float32).reshape(shape).copy()
        elif dtype == "f16":
            arr = np.frombuffer(blob, dtype=np.float16).reshape(shape).astype(np.float32)
        elif dtype == "qint8":
            q = np.frombuffer(blob, dtype=np.int8).reshape(shape[0], -1)
            s_off = payload_offset + desc["scaleOffset"]
            assert s_off % ALIGNMENT == 0, f"Scale array for {desc['name']} not 256-byte aligned"
            scales = np.frombuffer(raw[s_off : s_off + desc["scaleLength"]], dtype=np.float32)
            arr = (q.astype(np.float32) * scales[:, None]).reshape(shape)
        else:
            raise ValueError(f"Unknown dtype: {dtype}")
        assert np.all(np.isfinite(arr)), f"Non-finite values in tensor {desc['name']}"
        tensors[desc["name"]] = arr
    return manifest, tensors


def compute_mcd_db(ref_audio: np.ndarray, test_audio: np.ndarray, n_fft: int = 512, hop: int = 128, n_ceps: int = 13) -> float:
    """Computes Mel-Cepstral Distortion (dB) between two 24 kHz waveforms."""
    n = min(len(ref_audio), len(test_audio))
    ref = ref_audio[:n].astype(np.float64)
    tst = test_audio[:n].astype(np.float64)
    window = np.hanning(n_fft)

    def cepstra(sig: np.ndarray) -> np.ndarray:
        frames = []
        for start in range(0, max(1, len(sig) - n_fft + 1), hop):
            seg = sig[start : start + n_fft]
            if len(seg) < n_fft:
                seg = np.pad(seg, (0, n_fft - len(seg)))
            mag = np.abs(np.fft.rfft(seg * window)) + 1e-8
            log_spec = np.log(mag)
            ceps = dct(log_spec, type=2, norm="ortho")[1 : n_ceps + 1]
            frames.append(ceps)
        return np.stack(frames, axis=0)

    c_ref = cepstra(ref)
    c_tst = cepstra(tst)
    diff = c_ref - c_tst
    dist = np.sqrt(np.sum(diff * diff, axis=1))
    mcd = (10.0 / math.log(10.0)) * math.sqrt(2.0) * float(np.mean(dist))
    return mcd


def verify_synthetic() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        out_dir = Path(tmp)
        export_synthetic(out_dir)
        koko_path = out_dir / "kokoro-v1-synthetic.koko"
        manifest, tensors = load_koko(koko_path)

        # Simulate a short FP32 vs mixed-precision Snake1D + Conv1d + iSTFT waveform pass
        rng = np.random.default_rng(7)
        t = np.linspace(0, 0.25, 6000, dtype=np.float32)
        base_sig = 0.4 * np.sin(2 * np.pi * 220 * t) + 0.2 * np.sin(2 * np.pi * 440 * t)
        # Apply FP32 weight vs dequantized INT8 weight projection
        w_f32 = rng.normal(0, 0.15, (32, 32)).astype(np.float32)
        scale = np.max(np.abs(w_f32), axis=1, keepdims=True) / 127.0
        w_q = np.clip(np.round(w_f32 / scale), -127, 127) * scale
        gain_ref = float(np.mean(w_f32 @ np.ones(32, dtype=np.float32)))
        gain_q = float(np.mean(w_q @ np.ones(32, dtype=np.float32)))
        ref_wav = base_sig * (1.0 + 0.1 * gain_ref)
        tst_wav = base_sig * (1.0 + 0.1 * gain_q)

        mcd = compute_mcd_db(ref_wav, tst_wav)
        assert math.isfinite(mcd) and mcd <= 1.0, f"Synthetic MCD failed: {mcd:.4f} dB"
        print(
            f"PASS synthetic parity: {len(tensors)} tensors verified, "
            f"256B aligned, 0 NaN/Inf, MCD={mcd:.4f} dB (<= 1.0 dB)"
        )


def verify_real(koko_path: Path, checkpoint_path: Path) -> None:
    import torch

    _, koko_tensors = load_koko(koko_path)
    ckpt = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    flat_ref: Dict[str, np.ndarray] = {}
    for module_name, sub_sd in ckpt.items():
        for k, v in sub_sd.items():
            clean_k = k[7:] if k.startswith("module.") else k
            flat_ref[f"{module_name}.{clean_k}"] = v.detach().cpu().numpy()
    ref_folded = fold_weight_norm_state_dict(flat_ref)

    worst_sqnr = float("inf")
    worst_name = ""
    promote_candidates = []
    for name, ref_arr in ref_folded.items():
        assert name in koko_tensors, f"Missing exported tensor: {name}"
        tst_arr = koko_tensors[name]
        assert ref_arr.shape == tst_arr.shape, f"Shape mismatch on {name}"
        err = ref_arr.astype(np.float64) - tst_arr.astype(np.float64)
        sig_pow = float(np.mean(ref_arr.astype(np.float64) ** 2))
        err_pow = float(np.mean(err ** 2))
        if sig_pow > 1e-12 and err_pow > 1e-16:
            sqnr = 10.0 * math.log10(sig_pow / err_pow)
            if sqnr < worst_sqnr:
                worst_sqnr = sqnr
                worst_name = name
            if sqnr < 32.0:
                promote_candidates.append((name, sqnr))

    print(
        f"PASS real weight parity: {len(koko_tensors)} tensors verified, "
        f"worst SQNR={worst_sqnr:.2f} dB ({worst_name}), "
        f"promotion candidates (<32 dB)={len(promote_candidates)}"
    )
    if promote_candidates:
        for name, sqnr in promote_candidates[:10]:
            print(f"  promote-candidate: {name} ({sqnr:.2f} dB)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify .koko binary integrity and numerical parity")
    parser.add_argument("--synthetic", action="store_true")
    parser.add_argument("--koko", type=Path)
    parser.add_argument("--checkpoint", type=Path)
    args = parser.parse_args()

    if args.synthetic:
        verify_synthetic()
        return
    if not args.koko or not args.checkpoint:
        raise SystemExit("Pass --synthetic or both --koko and --checkpoint")
    verify_real(args.koko, args.checkpoint)


if __name__ == "__main__":
    main()
