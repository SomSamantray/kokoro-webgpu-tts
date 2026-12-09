# Plan: Ultra-Fluid Continuous Playback, Sentence-Safe Chunking, Multi-Threaded WASM & Premium Studio UX

## Goals (From User Request)
1. **Eliminate choppy part-by-part buffering lag** on both WebGPU and non-WebGPU browsers (desktop, laptop, mobile Safari & Chrome) — taking a brief smooth preparation window when needed so speech plays continuously without stutters.
2. **Never break numbers or sentences mid-phrase** (e.g., `10,000` must NEVER split into `10` and `000`; always chunk on full sentences unless a single run-on exceeds Kokoro's token window).
3. **Unlock maximum engine speed everywhere** — verified empirically via Chrome benchmark: enabling `COOP: same-origin` + `COEP: credentialless` unlocks 4-thread WASM SIMD (`SharedArrayBuffer`), giving a **2.5×–3× speedup on CPU/mobile** (`model_quantized.onnx` 88 MB: `>20s` 1-thread → `6.2s` 4-thread) and boosting WebGPU hybrid RTF (`1.18x` → `1.33x`) while keeping Hugging Face CDN & Google Fonts 100% working.
4. **Premium, invisible backend UX** — never show "Downloading model (~326 MB)", "Caching in browser storage", or backend jargon to the user. Present a single clean **Speak** button from page load, silently warm up in the background on cache hit or text interaction, and show calm studio processing phases (`Preparing studio voice…`, `Tuning voice acoustics…`, `Encoding neural voice…`, `Composing fluid speech…`).

## Empirical Benchmark Basis (Verified on Chrome Metal + WASM)
- `COOP: same-origin` + `COEP: credentialless`: `crossOriginIsolated = true`, `hfOk = true`, Google Fonts `failedReqs = []`.
- Desktop WebGPU: `onnx/model.onnx` (FP32) + `numThreads = 4` → `1.33x`–`2.6x` realtime, 0 NaNs. (`model_fp16.onnx` and `model_q4f16.onnx` both produce NaNs on Metal `InstanceNorm1d`.)
- Mobile & Non-WebGPU CPU: `onnx/model_quantized.onnx` (88 MB) + `numThreads = 4` → `1.54s` compile, `0.63x` realtime (2.5×–3× faster than 1-thread!), 0 NaNs.

## Implementation Units

### Unit 1 — Multi-Threaded WASM Enablement (`vercel.json`, `vite.config.ts`, `src/engine/kokoro-onnx.ts`)
- Add `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` to `vercel.json` global headers and `vite.config.ts` (`server.headers` and `preview.headers`).
- Verify `ort.env.wasm.numThreads = isolated ? Math.min(4, cores) : 1` (empirically faster than 6 or 8 threads due to lower synchronization overhead; degrades safely to `1` on Safari where `credentialless` is ignored).

### Unit 2 — Bulletproof Sentence-First Segmenter (`src/g2p/segmenter.ts`)
- Replace the naive `,`/`.` regex with a true **Unicode UAX #29 sentence segmenter** (`Intl.Segmenter(locale, { granularity: "sentence" })` with deterministic regex fallback that explicitly protects numbers `10,000` / `3.14` / `$12.50` / `2:30` and common English abbreviations `Dr.`, `Mr.`, `Mrs.`, `Ms.`, `Prof.`, `Sr.`, `Jr.`, `St.`, `vs.`, `etc.`, `e.g.`, `i.e.`, `U.S.`, `U.K.`).
- Keep **full sentences intact** up to Kokoro's safe phoneme window (`steadyMaxChars = 320` for EN/HI, `120` for ZH; `openingMaxChars` = full first sentence up to `220` EN/HI / `80` ZH — never chopping the opening sentence in half!).
- Group tiny consecutive sentences (`< 90` chars EN/HI or `< 32` chars ZH) within the same paragraph up to ~`240` chars so Kokoro generates natural connected prosody with fewer inference dispatches.
- Only split a mega run-on sentence exceeding `steadyMaxChars` at safe clause punctuation (`;`, `—`, `: `, or `, ` followed by whitespace — **never** between digits), balancing halves to avoid tiny orphan tails (`< 35` chars).
- Annotate each `DocumentClause` with `pauseAfterMs` (`breakKind: "clause" | "sentence" | "paragraph"`) so the audio stitcher inserts natural human pacing between chunks.

### Unit 3 — Audio Silence Trimming, Cosine Micro-Fades & Adaptive Runway Jitter Buffer (`src/audio/stitch.ts`, `src/audio/controller.ts`, `src/engine/worker.ts`)
- **Pure DSP Stitch Helper (`src/audio/stitch.ts`)**:
  - `polishClausePcm(pcm, sampleRate, breakKind, speed)`:
    - Trims excess leading and trailing near-silence (`|sample| < 0.004`) while keeping a `15 ms` breathing margin so consonants/plosives are never clipped.
    - Applies a `5 ms` raised-cosine fade-in and fade-out to eliminate any click/pop at boundaries.
    - Appends exact natural human breath silence scaled by `1 / speed`: `45 ms` (sub-clause), `130 ms` (sentence), `280 ms` (paragraph).
- **Adaptive Pre-Buffer Runway (`AudioStreamController` + `worker.ts`)**:
  - `AudioStreamController` gains a `preparingRunway` gate controlled by `setPrebufferTargetSec(targetSec)` and `markSynthesisComplete()`:
    - While buffering toward `prebufferTargetSec` (and not yet `synthesisComplete`), arriving chunks accumulate cleanly in `pendingChunks[]` WITHOUT starting `AudioBufferSourceNode`s prematurely, notifying the UI via `onBufferingChange({ buffering, bufferedSec, targetSec })`.
    - Once `bufferedSeconds >= prebufferTargetSec` OR `synthesisComplete` arrives (whichever comes first!), `AudioStreamController` releases the gate and begins **100% continuous gapless playback**!
    - **Self-Tuning Target**:
      - On `webgpu` (`tier !== "wasm-simd"`): start with `prebufferTargetSec = 0` (first full sentence plays immediately — WebGPU already runs `>1.3x` realtime!). If measured EMA `rtf < 1.15`, dynamically raise rebuffer target to `6s`.
      - On `wasm-simd` (CPU/mobile): after Sentence 1 finishes, `worker.ts` computes exact required runway from measured `rtf` and remaining estimated duration (`Math.min(maxRunwaySec, Math.max(3.5, remainingEstSec * Math.max(0, 1.08 - rtf)))`, where `maxRunwaySec = isMobile ? 14 : 20`) and sends `{ type: "runway-target", generationId, targetSec }`!
      - If playback ever drains mid-document while synthesis is still running (`!synthesisComplete`), instead of micro-stuttering every 1s, `AudioStreamController` pauses smoothly, buffers a `5s` mini-runway, and resumes fluidly!
  - Apply `polishClausePcm` inside `worker.ts` before BOTH live playback AND OPFS WAV recording so streamed audio and downloaded WAV sound equally seamless!

### Unit 4 — Premium Invisible-Backend UX (`src/App.tsx`, `src/components/StickyActionCard.tsx`, `src/components/MobileDock.tsx`)
- **Single Seamless `Speak` Button**:
  - Remove the `"Load local voice engine (~326 MB)"` button and `"One-time download · Cached..."` copy from both `StickyActionCard` and `MobileDock`.
  - Always show a single, inviting **`Speak`** button right from page load!
  - When the user clicks **`Speak`** before the engine is ready:
    1. Synchronously unlock `AudioContext` inside the tap (`audio.unlock({ forPlayback: true })`).
    2. Transition smoothly into a sleek preparing state (`"Preparing studio voice…"` → `"Tuning voice acoustics…"` → `"Encoding neural voice…"` → `"Composing fluid speech…"`), automatically speaking the user's latest text/language/voice/speed the moment the engine + runway are ready!
  - **Silent Background Warmup**:
    - If already cached in OPFS, silently hydrate on mount (zero progress UI unless user clicks Speak during hydration).
    - If not cached yet, silently start background preparation the first time the user edits text, switches language, or changes voice (no progress bar or banner shown until/unless the user clicks Speak or Download!).
    - **Clean Download Audio flow**: If user clicks `Download Audio (WAV)` before engine is ready, seamlessly prepare the engine and immediately export the WAV in one click!
  - **Calm, Human Status Copy**:
    - Zero mentions of `"Downloading"`, `"Kokoro-82M"`, `"326 MB"`, `"92 MB"`, `"OPFS"`, `"WASM"`, or raw HTTP URLs in user-facing progress or error alerts.
    - Replace `"Pre-buffering smoothly on local CPU…"` with a refined `"Composing fluid speech…"` pill (showing subtle progress bar while filling initial runway on slower devices).
    - Keep technical diagnostics neatly tucked inside the collapsed `"Studio details"` toggle (still preserving test IDs / backend metrics for engineering verification).

### Unit 5 — Comprehensive Tests & Verification
- **Unit Tests**:
  - `tests/g2p.test.ts`: Add rigorous tests proving `10,000`, `1,234,567.89`, `$49.99`, `Dr. Smith`, `U.S.A.`, Hindi `।`, and Mandarin `。` NEVER split mid-number or mid-sentence, that full sentences stay whole up to 320 chars, and that mega run-on sentences split cleanly on clause boundaries without orphan fragments.
  - `tests/audio-controller.test.ts`: Add unit tests for `polishClausePcm` (silence trimming, cosine micro-fade zero endpoints, natural breath pause scaling) AND adaptive pre-buffer runway gate (holds chunks until `targetSec` or `markSynthesisComplete()`, then plays gaplessly; refills mini-runway on mid-doc underrun).
- **E2E Tests (`tests/e2e/app.spec.ts`)**:
  - Verify `self.crossOriginIsolated === true` (multi-threaded WASM enabled!) AND live Google Fonts + HF asset loading under `COOP`/`COEP: credentialless`.
  - Verify **single-click `Speak`** (no "Load model" button, zero "Downloading"/"MB" text visible on screen!).
  - Verify `"10,000"` in starter text stays intact inside a single sentence clause (never split into `"10"` and `"000"`!).
  - Verify Desktop WebGPU, Hindi & Mandarin + mid-playback pace, 10k-word limit, CPU fallback (`--disable-gpu` with 4-thread WASM!), OPFS private browsing, direct Download-before-Speak (even from cold start!), Mobile `390×844` iPhone Safari UA live audio + Controls, and offline friendly retryable error!
