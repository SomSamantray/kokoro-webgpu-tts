---
title: "Real Pretrained Kokoro-82M WebGPU + WASM SIMD Inference Integration (Option 1)"
type: feat
date: 2026-12-09
---

# Real Pretrained Kokoro-82M WebGPU + WASM SIMD Inference Integration

## Product Contract & Goal

Replace the synthetic placeholder runner in `src/engine/webgpu/runner.ts` with real pretrained `hexgrad/Kokoro-82M` inference (`onnx-community/Kokoro-82M-v1.0-ONNX`, Apache-2.0, zero retraining) executing 100% locally in the browser on WebGPU (with automatic WASM SIMD CPU fallback) via `onnxruntime-web/webgpu`.

### Preserved Architecture & Settled Decisions
- **Zero retraining:** Use unmodified pretrained `onnx-community/Kokoro-82M-v1.0-ONNX` models and official `[510, 256]` Float32 voice embeddings (`voices/<voiceId>.bin`).
- **Strictly permissive client-side stack:** Keep our existing MIT/BSD/Unicode-3.0 EN/HI/ZH browser G2P (`src/g2p/`), `Intl.Segmenter` 10,000-word counter, Airbnb Option F UI (`ReadingCanvas`, `StickyActionCard`, `MobileDock`), off-main-thread 24 kHz `AudioWorklet`, and OPFS zero-heap-copy WAV export.
- **100% local in-browser execution:** Consent-gated first download cached persistently in OPFS `/cache/` so repeat visits hydrate instantly with zero network traffic. Never silently substitute synthetic random weights or beeps.
- **Extensive verification before GitHub push:** Verify real human speech audio output (RMS, dynamic speech envelope, non-tonal spectral spread, realistic duration, zero NaN/Inf, non-silent EN/HI/ZH synthesis) on both real Chrome WebGPU and WASM SIMD CPU fallback, plus full Vitest + Playwright E2E coverage.

### Hardware-Adaptive Model Selection
- **WebGPU tier (`webgpu-f16` / `webgpu-f32`):** Load real `onnx/model_fp16.onnx` (~163 MB) or `onnx/model.onnx` verified cleanly on Chrome WebGPU (`executionProviders: ["webgpu", "wasm"]`) with automatic session fallback to WASM SIMD `onnx/model_quantized.onnx` (~92 MB) if WebGPU session creation fails or GPU device is lost.
- **WASM SIMD CPU fallback (`wasm-simd`):** Load real `onnx/model_quantized.onnx` (~92 MB) running on `executionProviders: ["wasm"]` with WASM SIMD enabled (`ort.env.wasm.simd = true`), zero COOP/COEP SharedArrayBuffer requirement (`numThreads = 1` when `!crossOriginIsolated`).
- **Voices:** Fetch official `[510, 256]` Float32 voice embeddings (`522,240 bytes` each) lazily per selected voice from `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/<voiceId>.bin` (overridable via `VITE_MODEL_BASE_URL` for self-hosted R2/CDN) and cache permanently in OPFS `/cache/voice_f32_<voiceId>.bin`.

### Key Failure Modes Addressed
1. **Never fall back to random weights/beep:** Remove synthetic fallback from production synthesis completely; surface clear, retryable `load-error` if model or voice download fails.
2. **Exact Kokoro-82M tensor contract:**
   - `input_ids`: `ort.Tensor("int64", BigInt64Array([0, ...tokens, 0]), [1, tokens.length + 2])`
   - `style`: `ort.Tensor("float32", voiceRow256, [1, 256])` indexed by `Math.min(509, tokens.length)`
   - `speed`: `ort.Tensor("float32", Float32Array([clampedSpeed]), [1])`
   - Output waveform: `Float32Array` at 24,000 Hz, peak-safe & NaN-checked.
3. **Vite / Vercel WASM asset bundling:** Serve `onnxruntime-web` `.wasm`/`.mjs` runtime files locally from `public/ort/` (copied via build script) and configure `ort.env.wasm.wasmPaths = "/ort/"` so neither localhost nor Vercel depends on external CDN scripts or hits Vite worker bundling glitches.
4. **English/Hindi/Mandarin natural speech quality:** Expand built-in English lexicon coverage for common words and ensure G2P outputs crisp Kokoro-82M IPA without dropping characters or producing empty waveforms; verify real generated audio across all 3 languages (EN, HI, ZH) in automated browser tests.
5. **Memory safety & clean OPFS caching:** Stream downloads with progress updates, persist exact model bytes in OPFS under versioned keys (`kokoro_onnx_fp16_v1.onnx` / `kokoro_onnx_q8_v1.onnx`), evict corrupt cache entries on session-creation error, and avoid duplicating 160 MB buffers unnecessarily.

## Implementation Units

### U1. `onnxruntime-web` Dependency, Local `/ort/` Runtime Assets, & Vite/Vercel Config
- Add `onnxruntime-web` to `package.json`, add a deterministic script copying `ort-wasm-simd-threaded*.wasm` and `*.mjs` from `node_modules/onnxruntime-web/dist/` into `public/ort/` during `build` and `postinstall`, and add `/ort/(.*)` immutable cache headers + `.gitignore` rules as appropriate.

### U2. Real `KokoroOnnxEngine` (`src/engine/kokoro-onnx.ts`)
- Implement `KokoroOnnxEngine` using `onnxruntime-web/webgpu`:
  - Configures `ort.env.wasm.wasmPaths = "/ort/"`, `simd = true`, `numThreads = self.crossOriginIsolated ? ... : 1`.
  - Creates `InferenceSession` from `Uint8Array` model bytes with `executionProviders: ["webgpu"]` (when WebGPU device is available) and clean fallback to `["wasm"]`.
  - Implements `extractVoiceStyleF32(voicePackF32: Float32Array, phonemeCount: number): Float32Array` returning the exact `[256]` row at `Math.min(509, Math.max(0, phonemeCount))`.
  - Implements `synthesizeTokens(tokenIds, voicePackF32, speed)` running real Kokoro-82M forward inference, validating finite non-zero waveform output, trimming extreme edge silence gently if needed, and returning `{ pcm, sampleRate: 24000, computeMs, backendUsed }`.
  - Properly releases session via `session.release()` on `destroy()`.

### U3. Worker Real-Model & Voice Loader (`src/engine/worker.ts`) + UI Disclosure Alignment
- Replace `createSyntheticKokoBundle()` usage in `src/engine/worker.ts` with real Hugging Face `onnx-community/Kokoro-82M-v1.0-ONNX` asset URLs (overridable via `VITE_MODEL_BASE_URL`):
  - WebGPU devices download `onnx/model_fp16.onnx` (~163 MB) — with automatic fallback to `onnx/model_quantized.onnx` (~92 MB) on WASM SIMD if WebGPU session creation fails.
  - Non-WebGPU devices download `onnx/model_quantized.onnx` (~92 MB) directly.
  - Voices download `voices/<voiceId>.bin` (~522 KB Float32) lazily and cache in OPFS `/cache/voice_f32_<voiceId>.bin`.
  - Accurate download progress percentage and MB display in `StickyActionCard` / `MobileDock` (e.g., `~163 MB` on WebGPU or `~92 MB` on CPU fallback, dynamically matching the probed tier!).
  - Clean `load-error` with Retry if offline/unreachable — zero silent synthetic beep fallback.

### U4. Extensive Real-Audio, Unit, & Browser E2E Verification
- **Real Audio Quality Verification (Node + Browser):**
  - Run real `KokoroOnnxEngine` synthesis on English (`af_heart`), Hindi (`hf_alpha`), and Mandarin (`zf_xiaobei`) sentences in real Chrome (both WebGPU AND `--disable-gpu` CPU fallback).
  - Assert real speech acoustic metrics on the exported WAV files:
    - Duration scales realistically with text length (`>= 1.5s` for starter passage, `> 0.5s` per clause)
    - RMS loudness in normal human speech range (`0.02 <= rms <= 0.45`)
    - Non-monotonic speech envelope (frame RMS variance / speech modulation — rejects flat sine waves & beeps!)
    - Broadband speech spectrum (spectral flatness / multi-band energy across 100–4000 Hz — mathematically proves it is NOT a 155 Hz beep!)
    - Zero `NaN` / `Infinity` samples and zero hard clipping saturation.
  - Save real sample WAV files locally during test verification so we can even verify speech intelligibility via spectral/ASR or inspection.
- **Full Unit + E2E Regression Suite:**
  - All Vitest tests (`g2p`, `format-and-opfs`, `engine-kernels`, plus new `kokoro-onnx` & `voice-style` tests).
  - Full Playwright E2E suite covering consent-gated load, real WebGPU speech + WAV verification, EN/HI/ZH voice switching, paragraph jump, Download-before-Speak, 10,000-word limit, CPU fallback (`--disable-gpu`), private-browsing OPFS degradation, and mobile layout.

### U5. Simplify, Review, & Push to GitHub
- Run `ce-simplify-code` + `ce-code-review`, apply eligible fixes, re-verify full build + unit + real-audio Playwright tests, create GitHub repo under `SomSamantray`, push branch/main cleanly, and verify live localhost playback.
