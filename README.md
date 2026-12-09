# Kokoro WebGPU TTS

100% on-device neural text-to-speech running **Kokoro-82M** directly inside the browser on **WebGPU** (with automatic **WASM SIMD** CPU fallback). Paste up to **10,000 words** in **English, Hindi (हिन्दी), or Mandarin Chinese (中文)**, stream 24 kHz studio speech from the first clause, jump to any paragraph, adjust pace mid-playback, or export a complete WAV recording with zero backend servers.

## Architecture

- **Pretrained Model**: [`onnx-community/Kokoro-82M-v1.0-ONNX`](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) (Apache-2.0) running via `onnxruntime-web/webgpu` inside a Dedicated Web Worker (`src/engine/worker.ts`).
  - **Desktop WebGPU**: FP32 `onnx/model.onnx` (~326 MB) on WebGPU EP (avoids IEEE-754 `f16` `InstanceNorm1d` underflow on Apple Metal WebGPU; ~2.6x realtime on Apple Silicon).
  - **Mobile & Non-WebGPU Fallback**: Quantized `onnx/model_quantized.onnx` (~92 MB) on WASM SIMD CPU.
- **Browser-Native G2P & Clause Streaming**:
  - Permissive browser G2P for US/UK English, Hindi (Devanagari schwa deletion + IPA), and Mandarin Chinese (Pinyin + tone sandhi) matching Kokoro-82M's 115-token vocabulary (`src/g2p/`).
  - `Intl.Segmenter`-based 10,000-word counter (handles space-free CJK) and opening/steady clause splitter (`src/g2p/segmenter.ts`).
  - Native-sample-rate gapless `AudioBufferSourceNode` scheduler (`src/audio/controller.ts`) with synchronous iOS/Android gesture unlocking, `audioSession` playback routing, and adaptive backpressure throttling so both desktop and mobile browsers play smoothly without stutters or OOM.
- **Zero-Copy Local Storage & WAV Export**:
  - Origin Private File System (`OPFS`) caches the model binary, official `[510, 256]` Float32 voice packs (`voices/<id>.bin`), and clause PCM16 slices (`src/storage/opfs.ts`).
  - Streams clause files directly into a downloadable 24 kHz 16-bit PCM WAV `Blob` without copying the full recording into JS heap (`src/storage/wav.ts`).
  - Degrades cleanly to live streaming when OPFS is restricted (private browsing).

## Supported Languages & Voices (14)

- **English**: Heart, Bella, Nova, Adam (US); Emma, George (UK)
- **Hindi (हिन्दी)**: Ananya, Kavya, Aarav, Rohan
- **Mandarin (中文)**: Xiaobei, Xiaoxiao, Yunxi, Yunjian

## Local Development

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173`, click **Load local voice engine**, and press **Speak**. The model downloads once from Hugging Face and caches in OPFS for instant replay.

To host the ONNX model and voice files from your own CDN or R2 bucket instead of Hugging Face, set:

```bash
VITE_MODEL_BASE_URL=https://your-cdn.example.com/kokoro-82m-v1.0-onnx
```

## Testing & Verification

```bash
pnpm run build        # Copies versioned ORT runtime, compiles WASM SIMD, typechecks, and builds dist/
pnpm test             # Vitest unit tests (G2P, model selection, ONNX session lifecycle, OPFS, kernels)
pnpm run test:e2e     # Playwright real-speech E2E tests (EN/HI/ZH WebGPU, CPU WASM fallback, OPFS degradation, offline retry, mobile)
```

## Deployment

Configured for zero-config static deployment on Vercel via [`vercel.json`](./vercel.json) (versioned `/ort/<version>/` immutable runtime assets, baseline security headers, and asset-excluding SPA rewrites).
