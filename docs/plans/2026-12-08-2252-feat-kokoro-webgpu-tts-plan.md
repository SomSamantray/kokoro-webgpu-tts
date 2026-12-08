---
title: Kokoro WebGPU TTS - Plan
type: feat
date: 2026-12-08
topic: kokoro-webgpu-tts
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Kokoro WebGPU TTS - Plan

## Goal Capsule

- **Objective:** Everyday users on 8 GB integrated-GPU laptops with WebGPU can paste up to 10,000 words in English, Hindi, or Mandarin Chinese and listen to smooth, studio-grade speech starting in under a second, completely locally in the browser with no stutters and no audible quality loss, while non-WebGPU and mobile browsers remain usable locally via graceful degraded modes.
- **Means:** A standalone Vercel-hosted web app powered by a custom, adaptive Kokoro-82M inference engine combining bespoke WebGPU WGSL shaders, a WASM SIMD front-end and CPU fallback, offline-converted mixed-precision weights with zero retraining, clause-bounded streaming on a static GPU arena, and OPFS-backed local storage.
- **Product authority:** The Product Contract below governs product behavior, UX shape, scope boundaries, and success criteria for planning and implementation.
- **Execution profile:** Single-PR greenfield build inside `/Users/apple/.gemini/antigravity/scratch/kokoro-webgpu` (local git repo; local-only commits when no remote is configured).
- **Stop conditions:** Stop if offline `.koko` conversion fails numerical parity against PyTorch FP32 reference audio, if WebGPU `f16` shader validation produces NaN/Inf on test tensors, or if any settled product decision is invalidated.
- **Open blockers:** None.

---

## Product Contract

### Summary

We are building a standalone, Vercel-hosted text-to-speech web app with an Airbnb-inspired split layout — a calm reading canvas on the left and a sticky action card on the right — powered by a custom, hardware-adaptive Kokoro-82M inference engine running entirely in the browser. Users paste up to 10,000 words in English, Hindi, or Mandarin Chinese, click Speak to download once on explicit intent and start streaming natural speech locally (under a second on WebGPU laptops, or smoothly pre-buffered on slower CPU fallback), and optionally download the complete ordered recording from local browser storage without exhausting memory on an 8 GB laptop.

### Problem Frame

Browser-based neural speech synthesis today breaks down on mainstream hardware. Stock web ports of Kokoro-82M ship a monolithic ONNX graph whose dynamic phoneme-to-frame expansion triggers mid-graph GPU-to-CPU stalls and multi-hundred-megabyte transient memory spikes, freezing or crashing 8 GB integrated-GPU laptops where system RAM doubles as GPU memory. Generic quantized builds either introduce metallic artifacts in the vocoder or silently bounce unsupported ops back to slow CPU execution, while unsplit long-passage synthesis forces multi-second waits before playback begins. On top of those engine failures, existing browser demos expose developer-oriented interfaces limited to English and cannot survive hour-long 10,000-word reads.

### Key Decisions

- **Adaptive hybrid custom engine over stock ONNX Runtime Web** — Author a purpose-built Kokoro-82M inference core that automatically adapts execution tier, clause windowing, and lookahead buffer to each device's WebGPU and memory capabilities, showcasing core browser GPU engineering while remaining stutter-free everywhere (session-settled: user-directed — chosen over pure custom fixed-tier engine or split ONNX runtime: user wants the best combined adaptive architecture for maximum smoothness across any browser or system). Governs R1, R2, R3, R4, R5, R6.
- **Zero retraining; offline deterministic weight optimization only** — Reuse pretrained `hexgrad/Kokoro-82M` weights verbatim via offline algebraic weight folding and surgical mixed-precision packing, avoiding any model training cost or drift (session-settled: user-approved — chosen over fine-tuning or quantization-aware training: pretrained weights already deliver studio quality when vocoder precision is preserved). Governs R1, R2.
- **Top three global Kokoro languages in v1** — Launch with English (`en-us` and `en-gb`), Hindi (`hi`), and Mandarin Chinese (`zh`), deferring the other five Kokoro languages to v2 so client-side phonemizer quality stays high without bloating v1 scope (session-settled: user-directed — chosen over all 9 languages upfront: user scoped v1 to English, Hindi, and the third most spoken Kokoro-supported language). Governs R7, R8.
- **Strictly permissive browser G2P (no GPL-3.0 `espeak-ng`)** — Build client-side English, Hindi, and Mandarin phonemizers exclusively on MIT/Apache-2.0 lexicons and rules, accepting a minor phoneme-accuracy delta on rare English OOV words and Hindi schwa edge cases to keep the entire deployed app permissively licensed (session-settled: user-directed — chosen over bundling GPL-3.0 `espeak-ng` WASM: avoids copyleft licensing obligations in the Vercel client bundle). Governs R8.
- **Instant streaming playback plus OPFS-backed download for 10,000 words** — Stream audio immediately into playback while writing clause-indexed chunks incrementally to Origin Private File System so hour-long audio can be downloaded cleanly even after paragraph jumps without exceeding browser RAM (session-settled: user-directed — chosen over streaming-only or batch-then-play: users pasting long documents need immediate audio and an offline file). Governs R9, R10, R11, R12, R13.
- **Graceful WASM SIMD CPU fallback when WebGPU is absent** — Automatically execute locally on browser CPU via WASM SIMD on browsers or phones lacking WebGPU rather than blocking access, switching to honest pre-buffered playback whenever CPU throughput drops below real-time (session-settled: user-directed — chosen over a strict WebGPU-only block screen: keeps the app usable on every device without server compute). Governs R4, R10.
- **Airbnb-inspired Option F split layout** — Pair a serene scrollable reading canvas with a sticky right-hand action card that keeps voice choices, primary playback, progress, and download effortlessly reachable across 10,000-word documents, with engineering metrics tucked behind a closed-by-default disclosure (session-settled: user-directed — chosen over top pill bar, voice card strip, two-state flow, and developer telemetry console: best balances calm consumer polish with long-document ergonomics). Governs R14, R15, R16, R17, R18.

### Actors

- A1. **Everyday Listener** — Opens the Vercel web app on an 8 GB integrated-GPU laptop or mobile browser, pastes text up to 10,000 words, selects a language and voice, listens smoothly, jumps between paragraphs, and optionally downloads the audio.
- A2. **Technical Visitor / Evaluator** — Uses the same consumer interface and optionally expands the discreet engine disclosure in the action card footer to inspect live local execution tier, latency, speed factor, and memory footprint.

### Requirements

**Inference Engine and Model Optimization**

- R1. An offline export pipeline converts upstream `hexgrad/Kokoro-82M` (`kokoro-v1_0.pth`) and voice packs into a compact, zero-retraining runtime weight bundle with `weight_norm` pre-folded while preserving compact length-indexed voice packs (~261 KB each in FP16) whose style projections evaluate once per clause at runtime.
- R2. The engine preserves upstream audio fidelity with surgical mixed precision: per-channel INT8 weights dequantized on the fly (`W8A16` on `WebGPU f16`, promoted to FP32 compute on `WebGPU f32` and `WASM SIMD`) for encoders, BiLSTMs, and the 1024-channel acoustic decoder; FP16 storage for the `iSTFTNet` vocoder; and FP32 accumulation for `InstanceNorm1d` statistics and epsilon, wide reductions, `iSTFTNet` `exp()` magnitude/phase output heads, `SineGen` phase accumulation, and 20-point `iSTFT`, permitting selective submodule promotion to FP16/FP32 whenever offline verification breaches parity thresholds.
- R3. The custom runtime executes sequential front-end work (BiLSTMs, dynamic duration alignment, and FP32 `SineGen` phase accumulation) in a Web Worker on WASM SIMD and executes parallel encoder, acoustic decoder, fused `InstanceNorm + AdaIN + Snake1D` vocoder kernels, and direct 20-point `iSTFT` on WebGPU WGSL over a static, pre-allocated ping-pong GPU buffer arena.
- R4. On each visit, the engine evaluates current browser and GPU adapter capabilities fresh at startup (without persisting a stale device profile) to select the best execution tier (`WebGPU f16`, `WebGPU f32`, or `WASM SIMD CPU` fallback), clause windowing size, and lookahead buffer depth, switching automatically to pre-buffered playback with a calm status notice whenever measured CPU throughput falls below 1.0x real-time.
- R5. The acoustic decoder and vocoder synthesize adaptively sized short linguistic clauses (using a short opening clause for sub-second first audio and capping every clause within Kokoro-82M's 510-phoneme limit) with exact full-clause `InstanceNorm1d` statistics on the static GPU arena so peak GPU scratch memory stays flat regardless of document length with zero normalization seams.
- R6. Model weights, per-language phonemizer assets, and selected voice packs stream from remote static storage into browser OPFS on first explicit use so repeat visits load directly from local disk without re-downloading.

```mermaid
flowchart TB
  TXT["Pasted Text (up to 10,000 words)"] --> SPLIT["Adaptive Clause Splitter & Priority Queue"]
  SPLIT --> G2P["Client-Side G2P (EN / HI / ZH)"]
  G2P --> FE["WASM SIMD Front-End (BiLSTMs, Duration, FP32 SineGen)"]
  FE --> ROUTER{"Live Device Tier Probe"}
  ROUTER -->|"WebGPU + shader-f16"| GPU16["WGSL f16 + FP32-Accum Engine (Static Arena + Short Clauses)"]
  ROUTER -->|"WebGPU (no f16)"| GPU32["WGSL f32 Engine (Static Arena + Short Clauses)"]
  ROUTER -->|"No WebGPU"| CPU["WASM SIMD CPU Fallback (Pre-Buffered if <1x RTF)"]
  GPU16 --> OUT["AudioWorklet Ring Buffer (24 kHz Live Playback)"]
  GPU32 --> OUT
  CPU --> OUT
  GPU16 --> OPFS["OPFS Clause-Indexed Active Recording Slot (Download)"]
  GPU32 --> OPFS
  CPU --> OPFS
```

**Languages, Voices, and Text Input**

- R7. The app supports English (American and British voices), Hindi, and Mandarin Chinese using Kokoro-82M's corresponding pretrained voice packs, presented with clear human-friendly labels rather than raw internal file IDs.
- R8. All text-to-phoneme conversion (G2P) for English, Hindi, and Mandarin Chinese runs entirely inside the browser using strictly permissive-licensed (MIT/Apache-2.0) lexicons and rules with no GPL-3.0 `espeak-ng` dependency, downloading each language's phonemizer assets lazily only when that language is actively used.
- R9. The document editor starts with a short editable starter passage matching the default language, accepts up to 10,000 words counted with locale-aware word segmentation (`Intl.Segmenter` so Mandarin Chinese, Hindi, and English enforce the cap fairly), displays language-calibrated listening duration, disables Speak with a brief prompt when empty, and blocks Speak with clear inline feedback above 10,000 words rather than truncating silently.

**Streaming Playback and Audio Export**

- R10. Clicking Speak begins audible streaming playback from the first synthesized clause on WebGPU tiers (or after filling a safe pre-buffer window when CPU fallback runs below 1.0x real-time) while synthesizing upcoming clauses ahead in a background Web Worker so the main UI thread remains responsive.
- R11. The reading canvas separates explicit Edit and Listen modes: clicking Speak enters Listen mode with pause, resume, speed control, and click-any-paragraph reprioritization, while tapping Edit pauses playback and invalidates stale buffered and OPFS audio whenever text changes; changing voice or speed mid-playback re-synthesizes from the current clause without losing position and clears prior recording chunks, while switching language stops playback, preserves the text, loads the language pack, updates voice options, and clears prior chunks.
- R12. During Listen mode, the reading canvas highlights the currently spoken sentence or clause and gently keeps it in view without fighting manual user scrolling.
- R13. Synthesized audio chunks persist incrementally into a single active-recording OPFS workspace (isolated from cached model/voice/G2P assets, overwriting prior audio on new synthesis and clearing orphaned recording files at startup), indexed by immutable clause ID so clicking Download Audio reuses matching chunks and synthesizes any skipped or remaining clauses on demand with inline progress to assemble the complete ordered recording at the active language, voice, and speed.

**End-User Interface and Hosting**

- R14. The web app deploys to Vercel as a static frontend with zero server-side TTS inference, accounts, or backend database.
- R15. Desktop layout follows the Airbnb-inspired Option F split structure — a generous scrollable reading canvas on the left paired with a sticky right-hand action card containing language, voice, speed, primary Speak/Pause button, dual-layer played/buffered progress bar (showing non-contiguous cached ranges with seek support), and Download Audio control — and collapses on narrow mobile viewports into a full-width reading canvas with a compact fixed bottom bar (Speak/Pause or download progress, slim progress track, and a Controls sheet trigger that opens language, voice, speed, download, and engine details) that auto-hides while the mobile keyboard is open.
- R16. First-time asset downloads (the ~95–115 MB `.koko` bundle and active-language G2P/voice pack) trigger only on explicit user intent with upfront size disclosure inside the sticky action card, render a calm inline progress state with cancel/retry handling on network failure, roll back cleanly with an inline notice if a lazy language pack download fails, and degrade gracefully to live-streaming-only playback (disabling persistent caching and full download with an inline explanation) when OPFS is restricted or quota-full.
- R17. The sticky action card includes a subtle, understated local-execution footer line (`Runs locally via WebGPU` or `Local CPU fallback`) that optionally expands a closed-by-default Engine Details disclosure showing active backend, time-to-first-audio, real-time factor, and memory usage.
- R18. Core reading and playback interactions meet baseline accessibility: keyboard-focusable playback controls and paragraph-jump activation in Listen mode, ARIA live-region announcements for word-limit errors, asset download status, and active execution mode, and reduced-motion-safe active-clause scrolling.

```mermaid
flowchart TB
  subgraph PAGE["Vercel Web App — Option F Layout"]
    direction LR
    subgraph LEFT["Left ~65%: Reading & Editing Canvas"]
      META["Document Header, Edit/Listen Toggle & Locale Word Count (<= 10,000)"]
      BODY["Clean Scrollable Text (Edit Mode: editable | Listen Mode: highlight & tap-to-jump)"]
    end
    subgraph RIGHT["Right ~35%: Sticky Action Card (Mobile: Fixed Bottom Bar + Sheet)"]
      PICK["Grouped Controls: Language (EN/HI/ZH) | Voice | Speed"]
      CTA["Primary Action: Load Engine (~110 MB) -> Speak / Pause"]
      PROG["Dual-Layer Played + Buffered Bar (Seekable) & Download Audio"]
      FOOT["Quiet Footer: Local WebGPU / CPU Status + Collapsed Engine Details Toggle"]
    end
  end
```

### Key Flows

- F1. **First Visit and Consent-Gated Warm-Up**
  - **Trigger:** A1 opens the Vercel URL on a browser with an empty OPFS cache.
  - **Actors:** A1
  - **Steps:** The page renders immediately in Option F layout with a short starter passage and runs the fast capability probe without auto-downloading weights; when A1 clicks Speak (or the upfront `Load local voice engine (~110 MB)` action), the worker compiles WGSL pipelines asynchronously and streams the optimized `.koko` bundle plus only the active language's voice and G2P pack into OPFS with calm progress and cancel/retry controls inside the sticky action card.
  - **Outcome:** Once cached, playback starts immediately; every subsequent visit loads directly from OPFS without re-downloading.
  - **Covered by:** R4, R6, R8, R9, R14, R15, R16

- F2. **Long-Document Streaming Listen and Export (up to 10,000 Words)**
  - **Trigger:** A1 pastes a 10,000-word article, chooses English, Hindi, or Mandarin and a voice, and clicks Speak.
  - **Actors:** A1
  - **Steps:** The canvas switches to Listen mode; the worker splits text into adaptive short clauses, phonemizes the opening clause, runs the front-end and vocoder on the live adaptive tier, feeds 24 kHz audio into the `AudioWorklet` ring buffer, highlights the active clause, and stores clause-indexed audio chunks into the active OPFS recording slot; when A1 clicks Download Audio, any remaining or skipped clauses synthesize on demand before exporting the complete ordered file.
  - **Outcome:** On WebGPU laptops audio starts smoothly in under a second with zero UI jank and flat memory usage, and Download Audio delivers the complete ordered recording cleanly.
  - **Covered by:** R2, R3, R5, R7, R8, R9, R10, R11, R12, R13

- F3. **Paragraph Jump, Mid-Session Adjustments, and Language Switch**
  - **Trigger:** In Listen mode, A1 clicks a paragraph far down the document, adjusts voice or speed, taps Edit, or switches language to Hindi or Mandarin.
  - **Actors:** A1
  - **Steps:** Clicking a paragraph cancels pending lookahead and immediately synthesizes from that paragraph while keeping prior clauses indexed in OPFS; changing voice or speed re-synthesizes from the current clause and resets the active recording slot; tapping Edit pauses playback and resets stale audio if text changes; switching language stops playback, keeps the text, lazily fetches the selected language's G2P/voice pack with inline progress (or rolls back cleanly on error), updates voices, and clears prior chunks.
  - **Outcome:** Navigation stays instantaneous, controls never produce mixed-voice corrupted downloads, and language switching remains 100% local.
  - **Covered by:** R6, R7, R8, R11, R13, R16

- F4. **Non-WebGPU Browser Fallback and Optional Engine Inspection**
  - **Trigger:** A1 opens the app on a device without WebGPU, or A2 clicks the subtle footer toggle in the sticky card.
  - **Actors:** A1, A2
  - **Steps:** Without WebGPU, the live probe selects the WASM SIMD CPU backend automatically, displays `Local CPU fallback` quietly in the card footer, and pre-buffers clauses with a clear inline buffering status whenever CPU speed falls below 1.0x real-time. When A2 toggles Engine Details, the card expands live backend tier, TTFA, real-time factor, and memory metrics without altering the reading flow.
  - **Outcome:** Every browser remains usable locally without stutters or server calls, and technical visitors can inspect live performance on demand.
  - **Covered by:** R4, R10, R17

### Acceptance Examples

- AE1. **Consent-gated cold start vs. warm reload** — **Covers R4, R6, R8, R16.**
  - **Given:** A1 visits the app for the first time on an 8 GB integrated-GPU laptop with an empty OPFS cache.
  - **When:** The page loads, A1 switches to Hindi and clicks Speak, waits for the download to complete, and later reloads the page.
  - **Then:** No ~100 MB model or English G2P download occurs before A1 clicks Speak; clicking Speak downloads the `.koko` bundle and Hindi pack with honest progress and retry support; reloading restores cached assets from OPFS with zero network re-download.

- AE2. **10,000-word synthesis memory stability and post-jump full export** — **Covers R3, R5, R9, R10, R11, R13.**
  - **Given:** A1 pastes a 10,000-word English document on an 8 GB RAM laptop with integrated graphics only.
  - **When:** A1 clicks Speak, jumps from paragraph 2 to paragraph 35 mid-playback, and then clicks Download Audio.
  - **Then:** Opening playback begins within 1 second, paragraph 35 begins playing within ~1 second without waiting for skipped paragraphs, clicking Download Audio backfills skipped and remaining paragraphs into the active OPFS slot with inline progress to produce one complete ordered file, and total tab memory remains bounded throughout.

- AE3. **Separated acoustic-engine parity and browser G2P accuracy** — **Covers R1, R2, R4, R7, R8.**
  - **Given:** Pre-tokenized phoneme ID sequences and upstream FP32 PyTorch Kokoro-82M reference audio for English, Hindi, and Mandarin Chinese test passages.
  - **When:** The acoustic engine synthesizes those identical phoneme sequences across `WebGPU f16`, `WebGPU f32`, and `WASM SIMD CPU` tiers, and each language's browser G2P converts raw test passages independently.
  - **Then:** All three acoustic tiers pass quantitative spectral/perceptual parity thresholds with zero NaN/Inf activations, no metallic artifacts, and no clause-boundary seams, and each browser G2P meets its language-specific phoneme accuracy bar.

- AE4. **Edit vs. Listen mode separation** — **Covers R9, R11, R12.**
  - **Given:** Playback is active at paragraph 10 in Listen mode with sentence highlighting visible.
  - **When:** A1 clicks paragraph 25 to jump, and later taps Edit to revise a sentence.
  - **Then:** Clicking paragraph 25 immediately jumps synthesis and highlight to paragraph 25 without opening text editing; tapping Edit pauses playback, makes text editable, and invalidates stale buffered and OPFS recording chunks once text is modified.

- AE5. **Script-aware word-limit guard across English and Mandarin** — **Covers R9.**
  - **Given:** A1 pastes an 11,500-word English passage, and in a second test pastes an 11,500-word Mandarin Chinese passage containing no spaces.
  - **When:** Each paste completes.
  - **Then:** Locale-aware segmentation detects that both passages exceed 10,000 words, displays accurate counts and language-calibrated durations, and disables Speak with clear inline trim guidance rather than truncating silently.

- AE6. **Automatic WASM SIMD CPU fallback with pre-buffering** — **Covers R4, R10, R17.**
  - **Given:** A1 opens the Vercel URL in a browser where `navigator.gpu` is unavailable or adapter creation fails, and CPU synthesis runs below 1.0x real-time.
  - **When:** A1 loads the engine and clicks Speak.
  - **Then:** The engine silently routes to the local WASM SIMD CPU tier, displays `Local CPU fallback` in the quiet card footer, pre-buffers ahead with an honest buffering indicator instead of stuttering mid-sentence, and requires zero server calls.

- AE7. **Private-browsing OPFS restriction degradation** — **Covers R6, R13, R16.**
  - **Given:** A1 opens the app in a private browsing session where OPFS is unavailable or storage quota is full.
  - **When:** A1 clicks Speak to listen.
  - **Then:** Live streaming playback continues normally through the `AudioWorklet` ring buffer while persistent caching and full-document Download Audio disable cleanly with a clear inline explanation rather than crashing the tab.

### Success Criteria

- **Time to First Audio (WebGPU laptops):** Under 500 ms (target ~150–300 ms) after clicking Speak once the model is warmed on an 8 GB integrated-GPU WebGPU laptop.
- **Throughput (WebGPU laptops):** Sustained real-time factor strictly faster than real-time (`>= 2.0x` real-time, target `>= 5x` on integrated WebGPU GPUs) so 10,000-word streams never underrun the `AudioWorklet` buffer.
- **Memory ceilings:** Total browser tab memory (JS heap + WASM + WebGPU buffers) remains `<= 450 MB` during continuous 10,000-word synthesis on an 8 GB RAM WebGPU laptop, and remains within a conservative mobile-safe ceiling (`<= 300 MB` active tab memory via smaller clause windows and lookahead buffers) on mobile browsers, with zero unbounded buffer growth.
- **Cold-start download budget:** Initial core engine + `.koko` model bundle `<= 120 MB` compressed over the wire, plus compact lazy per-language G2P/voice packs downloaded only when selected.
- **Quantitative quality parity:** Offline numerical verification against upstream FP32 PyTorch Kokoro-82M on identical phoneme sequences confirms zero NaN/Inf activations, Mel-Cepstral Distortion (MCD) `<= 1.0 dB` (target `<= 0.5 dB`), and negligible perceptual MOS/UTMOS delta (`<= 0.05`) across English, Hindi, and Mandarin on all three execution tiers.
- **Repeat-visit load:** Warm startup from OPFS to ready-to-speak completes in under 1.5 seconds (when browser shader caches are warm).
- **UI fluidity:** Main thread stays responsive (zero audio dropouts and smooth 60 FPS scrolling/typing) while synthesis runs in the background worker.

### Scope Boundaries

**Deferred for later**
- Remaining five Kokoro-82M languages (`es`, `fr`, `it`, `pt-br`, `ja`) — addable later by registering new lazy G2P + voice packs without changing the engine core.
- Custom voice mixing / blending sliders across multiple Kokoro speaker embeddings.
- Importing PDFs, EPUBs, or web URLs directly into the editor.
- Persistent multi-document library or saved listening bookmarks across sessions.
- Offline precomputed per-voice AdaIN style projections (intentionally not needed: runtime per-clause projection takes under 1 ms and avoids ~100x voice-pack bloat).

**Outside this product's identity**
- Server-side or cloud TTS inference APIs.
- External native desktop/mobile companion apps (`llama.cpp`, local Python/FastAPI servers, or native iOS/Android binaries).
- User accounts, login flows, subscriptions, analytics dashboards, or database persistence.
- Voice cloning, model training/fine-tuning, or multi-track audio editing suites.

### Dependencies / Assumptions

- Upstream `hexgrad/Kokoro-82M` weights (`kokoro-v1_0.pth`, `config.json`, `voices/*.pt`) remain accessible under Apache-2.0 for offline conversion into our `.koko` bundle.
- Converted weight bundles (~95–115 MB) and lazy G2P dictionaries will be served from CORS-enabled, egress-safe static object storage / CDN supporting HTTP Range requests (rather than exceeding Vercel's serverless/git asset limits).
- Target browsers support Web Workers, Web Audio `AudioWorklet`, WebAssembly SIMD, and OPFS (when OPFS is restricted in private browsing, live streaming continues without persistent weight caching or full-recording download).
- Browser-side G2P for Hindi and Mandarin must match Kokoro-82M's 178-token IPA vocabulary accurately.

### Outstanding Questions

**Resolve Before Planning**
- None.

**Deferred to Planning**
- Exact egress-safe host and CDN path for the converted `.koko` weights and lazy G2P dictionaries (e.g., Hugging Face Hub or Cloudflare R2) with CORS and Range headers.
- Export audio format for the 10,000-word OPFS download (compressed Opus/WebM or MP3 vs. streamed WAV, balancing encoder bundle size, speed, and universal playback compatibility).
- Exact permissive-licensed (MIT/Apache-2.0) browser-side English OOV, Hindi (`hi`) Devanagari-to-IPA (including schwa-deletion rules), and Mandarin Chinese (`zh`) pinyin-to-IPA implementations and their per-language phoneme accuracy benchmarks.
- Cross-Origin Isolation (`COOP`/`COEP` + `CORP` headers in `vercel.json`) decision — noting that omitting `COOP`/`COEP` forfeits `SharedArrayBuffer` for both `AudioWorklet` ring-buffer transport and multi-threaded WASM SIMD (`pthreads`) in the BiLSTM front-end and CPU fallback.
- Exact adaptive clause-splitting heuristics (opening-clause length vs. 510-phoneme cap) and mobile document-length / lookahead tuning validated against PyTorch reference audio and real mobile RAM caps.

### Sources / Research

- `https://huggingface.co/hexgrad/Kokoro-82M` — Verified `kokoro-v1_0.pth` (327.21 MB FP32), `config.json` (178-token IPA vocab, 512 max context length, 12-layer weight-shared ALBERT `hidden=768`, 512-ch TextEncoder/DurationEncoder, 1024-ch 4-block Decoder, iSTFTNet `upsample_rates=[10,6]`, `n_fft=20`, `hop=5`, 24 kHz output), and 54 voice packs (28.26 MB total, ~523 KB each as `[510, 1, 256]` tensors).
- `https://github.com/hexgrad/kokoro` — Inspected `kokoro/model.py`, `kokoro/modules.py`, `kokoro/istftnet.py`, `kokoro/custom_stft.py`, `kokoro/pipeline.py`, and `kokoro.js/src/kokoro.js` (confirmed ~58 `AdaIN1d`/`InstanceNorm1d` layers with `eps=1e-5`, stock `kokoro.js` English-only `a`/`b` validation, monolithic ONNX execution via Transformers.js, and sentence-only streaming).
- `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX` — Inspected existing ONNX exports (`model.onnx` 325.5 MB, `model_fp16.onnx` 163.2 MB, `model_q8f16.onnx` 86.0 MB) informing why surgical custom-WGSL mixed precision with FP32 accumulation outperforms generic ONNX quantization on WebGPU.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Static Vite + React 19 + TypeScript + Tailwind CSS v4 frontend paired with AssemblyScript WASM SIMD and bespoke WGSL compute shaders** — Delivers a zero-server Vercel static build (`R14`) and compiles true vectorized `v128` WASM SIMD kernels directly via npm (`assemblyscript`) without requiring local Rust or Emscripten toolchains, while keeping the custom inference runtime under 200 KB gzipped. Governs R3, R4, R14, R15.
- KTD2. **Flat 256-byte-aligned `.koko` binary weight format + versioned `manifest.json` with zero-retraining offline export and automated parity gate** — A Python exporter (`tools/export_koko.py`) folds every `weight_norm` layer algebraically, packs `PL-BERT`, `TextEncoder`, `ProsodyPredictor`, and 1024-channel `Decoder` weights as per-channel symmetric `INT8` (`qint8` + `f32` channel scales), packs `iSTFTNet` `Generator` conv weights as `FP16`, keeps norms, biases, `AdaIN1d.fc`, `Snake1D` alphas, and `SineGen` linear merge in `FP32`, writes compact `[510, 256]` `FP16` voice packs (~261 KB each), and emits a versioned `manifest.json` (model, voice, and G2P filenames, byte sizes, and SHA-256 checksums) consumed via `VITE_MODEL_BASE_URL` (defaulting to `/models` locally and pointing to Hugging Face Hub or Cloudflare R2 on Vercel) (`R1`, `R2`, `R6`).
- KTD3. **Parameterized WGSL shader generator with mandatory FP32 accumulation, explicit static arena budgets, and pre-decoder bisection guard** — A single WGSL generator emits both `f16` and `f32` compute pipelines while unconditionally accumulating `InstanceNorm1d` statistics (`eps=1e-5`), wide conv/matmul reductions, and `iSTFTNet` `exp()`/`sin()` output heads in `f32` (`R2`, `R3`), executing bounded linguistic clauses (opening `<= 60` phonemes; steady-state `<= 180` phonemes desktop / `maxFrames = 1600`, `<= 120` phonemes mobile / `maxFrames = 1000`) over pre-allocated ping-pong storage buffers with a runtime guard that recursively bisects phonemes before Decoder/iSTFTNet whenever `sum(pred_dur)` exceeds `arena.maxFrames` so zero `createBuffer` allocations occur during synthesis (`R5`).
- KTD4. **Zero-COOP/COEP `MessageChannel` streaming from Web Worker to `AudioWorklet` + Safari-safe OPFS `createSyncAccessHandle` WAV assembly** — Connects the synthesis Web Worker directly to `AudioWorkletNode.port` via a transferable `MessageChannel` (avoiding main-thread jitter and external CDN `COEP` friction) while writing clause-indexed 16-bit PCM chunks into `/active-recording/` via worker-only `createSyncAccessHandle()` (closing handles before `getFile()` Blob assembly so Safari/WebKit and Chromium both work cleanly) for near-zero-heap universal `audio/wav` downloads (`R10`, `R13`).
- KTD5. **Strictly permissive (MIT/Apache-2.0/Unicode-3.0) browser-side G2P modules with Kokoro-v1.0 PER benchmarks** — Replaces GPL-3.0 `espeak-ng` with three compact client-side phonemizers (`R8`): BSD-2-Clause CMUdict + number/currency normalizer + rule-based OOV + Misaki diphthong mapping (`A`/`I`/`O`/`W`/`Y`/`Q`/`T`) + British vowel map for English (`<= 5%` PER); MIT rule-based Devanagari-to-IPA with linguistic schwa-deletion for Hindi (`<= 10%` PER); and Unicode Unihan (Unicode-3.0) + MIT `pypinyin` pinyin-data/phrases-dict + tone-sandhi-to-Kokoro contour-arrow (`→`/`↗`/`↓`/`↘`) converter for Mandarin Chinese (`<= 8%` PER), emitting strictly valid tokens from Kokoro's 178-token vocabulary.
- KTD6. **Live capability probe with adaptive clause budgets and sub-realtime CPU pre-buffering** — Fresh startup probing (`R4`) inspects `navigator.gpu`, `shader-f16`, and buffer limits to select `webgpu-f16`, `webgpu-f32`, or `wasm-simd`, assigns desktop (`maxFrames = 1600`) vs. mobile (`maxFrames = 1000`) static arena budgets, and engages an exponential-moving-average RTF guard that pre-buffers ahead with an honest UI notice whenever CPU synthesis runs below 1.0x real-time (`R10`).

### High-Level Technical Design

The system separates into four clear subsystems: an offline Python weight exporter/verifier, a browser worker inference runtime (G2P + hybrid WASM SIMD/WebGPU engine + OPFS/AudioWorklet streaming), a static Vercel React UI implementing Option F, and an automated unit + browser verification suite.

```mermaid
flowchart TB
  subgraph OFFLINE["Offline Build-Time Pipeline (tools/)"]
    HF["hexgrad/Kokoro-82M (kokoro-v1_0.pth + voices/*.pt)"] --> EXP["export_koko.py (fold weight_norm, pack W8/F16/F32)"]
    EXP --> KOKO["kokoro-v1.koko (~95 MB) + voices/*.bin (~261 KB)"]
    EXP --> PAR["verify_parity.py (MCD, NaN check vs FP32 PyTorch)"]
  end

  subgraph WORKER["Browser Synthesis Web Worker (src/engine/)"]
    SCHED["Clause Priority Scheduler (Edit/Listen/Jump/Export)"] --> G2P["Permissive G2P (EN / HI / ZH, lazy OPFS)"]
    G2P --> WASM["WASM SIMD Core (BiLSTMs, Duration, FP32 SineGen, CPU Fallback)"]
    WASM --> WGSL["WebGPU WGSL Core (Static Arena, Fused AdaIN+Snake1D, 20-pt iSTFT)"]
    WGSL --> CHUNK["24 kHz PCM Clause Output"]
    WASM --> CHUNK
  end

  subgraph IO["Browser Storage & Audio"]
    CHUNK -->|"MessageChannel (Float32)"| AW["AudioWorklet Ring Buffer"]
    CHUNK -->|"Int16 Clause File"| OPFS["OPFS (/cache + /active-recording)"]
    OPFS -->|"Zero-Copy File Blob"| WAV["WAV Download Assembly"]
  end

  subgraph UI["Vercel Static Frontend (Option F)"]
    CANVAS["Reading/Editing Canvas (Edit/Listen, Intl.Segmenter, Highlight)"]
    CARD["Sticky Action Card (Lang/Voice/Pace, Load/Speak, Dual Track, Download, Engine Details)"]
  end

  UI <-->|"Worker RPC"| SCHED
```

```mermaid
stateDiagram-v2
  [*] --> ColdIdle: Page load (empty OPFS)
  [*] --> ReadyEdit: Page load (warm OPFS)
  ColdIdle --> LoadingAssets: User clicks Load / Speak (explicit consent)
  LoadingAssets --> ColdIdle: Cancel or network error (inline Retry)
  LoadingAssets --> Listening: Assets cached in OPFS
  ReadyEdit --> Listening: Click Speak (switches canvas to Listen mode)
  Listening --> BufferingCPU: Measured RTF < 1.0 (CPU fallback)
  BufferingCPU --> Listening: Safe pre-buffer filled
  Listening --> Listening: Tap paragraph (reprioritize) / Pause / Resume
  Listening --> ReadyEdit: Tap Edit (pauses; edits invalidate stale chunks)
  Listening --> Exporting: Click Download Audio (backfills skipped clauses)
  ReadyEdit --> Exporting: Click Download Audio (synthesizes missing clauses)
  Exporting --> ReadyEdit: WAV Blob saved
```

### Output Structure

```text
kokoro-webgpu/
├── docs/
│   └── plans/
│       └── 2026-12-08-2252-feat-kokoro-webgpu-tts-plan.md
├── tools/
│   ├── export_koko.py             # Offline weight_norm folding + .koko / voice pack exporter
│   ├── verify_parity.py           # Numerical parity gate vs PyTorch FP32 (MCD + NaN/Inf)
│   └── build_g2p_dicts.py         # Builds permissive binary EN/ZH lexicons for lazy browser load
├── wasm/
│   └── kokoro_simd.ts             # AssemblyScript WASM SIMD kernels (BiLSTM, SineGen, CPU fallback)
├── public/
│   └── worklets/
│       └── pcm-player-processor.js # AudioWorklet 24 kHz ring buffer processor
├── src/
│   ├── main.tsx
│   ├── App.tsx                    # Option F split layout + mobile bottom bar & sheet
│   ├── index.css                  # Warm Airbnb-inspired design tokens & typography
│   ├── g2p/
│   │   ├── vocab.ts               # Exact Kokoro-82M 178-token IPA vocabulary & tokenizer
│   │   ├── segmenter.ts           # Intl.Segmenter word counter, duration estimator & clause splitter
│   │   ├── en.ts                  # Permissive English normalizer + CMUdict + OOV + en-gb map
│   │   ├── hi.ts                  # Permissive Devanagari-to-IPA + schwa-deletion engine
│   │   ├── zh.ts                  # Permissive Mandarin pinyin + tone sandhi -> Kokoro IPA
│   │   └── index.ts               # Lazy per-language G2P loader (OPFS-backed)
│   ├── storage/
│   │   ├── opfs.ts                # Isolated /cache + /active-recording OPFS store + private-mode guard
│   │   └── wav.ts                 # Zero-heap-copy RIFF WAV Blob assembly from OPFS clause handles
│   ├── engine/
│   │   ├── format.ts              # .koko binary header & manifest parser + synthetic test fixture builder
│   │   ├── probe.ts               # Fresh WebGPU / shader-f16 / mobile capability probe
│   │   ├── voices.ts              # Human-friendly EN/HI/ZH voice catalog metadata
│   │   ├── wasm-runtime.ts        # Loader & typed bridge for kokoro_simd.wasm
│   │   ├── webgpu/
│   │   │   ├── shaders.ts         # Parameterized WGSL f16/f32 shaders (FP32 accum, fused AdaIN+Snake1D, iSTFT20)
│   │   │   ├── arena.ts           # Static ping-pong GPUBuffer arena allocator
│   │   │   └── runner.ts          # Kokoro-82M WebGPU execution graph (PL-BERT, Decoder, iSTFTNet)
│   │   ├── scheduler.ts           # Clause priority queue, paragraph jump, backfill export, RTF guard
│   │   └── worker.ts              # Web Worker orchestrating engine, G2P, OPFS, and MessageChannel audio
│   ├── audio/
│   │   └── controller.ts          # Main-thread Web Audio + AudioWorklet + MessageChannel bridge
│   └── components/
│       ├── ReadingCanvas.tsx      # Edit/Listen canvas, starter copy, active highlight, tap/key jump
│       ├── StickyActionCard.tsx   # Desktop Airbnb sticky card + consent download + dual progress + Engine Details
│       └── MobileDock.tsx         # Narrow-viewport bottom bar + Controls sheet (hides on virtual keyboard)
├── tests/
│   ├── g2p.test.ts                # EN/HI/ZH phonemizer vocab validity, Mandarin Intl.Segmenter, word limits
│   ├── format-and-opfs.test.ts    # .koko parser, OPFS clause indexing, WAV header/assembly, private-mode fallback
│   ├── engine-kernels.test.ts     # WASM SIMD BiLSTM/SineGen/CPU fallback + WGSL shader validation + scheduler jumps
│   └── e2e/
│       └── app.spec.ts            # Playwright browser tests for Option F, Edit/Listen, jumps, limits, fallback
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vercel.json
```

### Assumptions & Risks

- **Assumptions:**
  - Production hosting places the ~95 MB `.koko` weight bundle and lazy G2P dictionaries on an egress-safe CORS-enabled static host (Hugging Face Hub or Cloudflare R2) configured via `VITE_MODEL_BASE_URL`, while local development and automated tests can serve assets from `/models` or use the deterministic synthetic `.koko` test fixture.
  - Exporting 16-bit 24 kHz mono WAV directly from OPFS `File` handles satisfies universal playback with zero JS heap spike and zero audio-encoder bundle weight; Opus/MP3 transcoding remains deferred unless users request smaller download files.
  - Omitting `COOP`/`COEP` headers in `vercel.json` avoids cross-origin asset friction with external CDNs while `MessageChannel` keeps `AudioWorklet` playback off the main thread; single-threaded WASM SIMD handles the BiLSTM front-end (~10–20 ms/clause) and uses the pre-buffered CPU fallback mode when WebGPU is absent.
- **Considered and not built (per scope sizing):**
  - Offline precomputed per-voice AdaIN style projections (rejected: inflates 523 KB packs to ~40–50 MB each; runtime projection takes <1 ms).
  - Parallel in-memory full-recording buffer for private browsing (rejected: risks breaching 450 MB ceiling; live streaming works without OPFS while download degrades cleanly with an inline notice).
  - Cross-origin `COOP`/`COEP` + `SharedArrayBuffer` pthreads in v1 (deferred: adds CDN header fragility when `MessageChannel` already isolates audio playback off the main thread).

---

## Implementation Units

### U1. Project Scaffolding, Build Pipeline, and Verification Harness
- **Goal:** Establish the Vite + React 19 + TypeScript + Tailwind CSS v4 + AssemblyScript + Vitest + Playwright project structure inside `/Users/apple/.gemini/antigravity/scratch/kokoro-webgpu`, initialize git, and configure Vercel static deployment.
- **Requirements:** R14, R15
- **Dependencies:** None
- **Files:** `package.json`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `index.html`, `src/main.tsx`, `src/index.css`, `vitest.config.ts`, `playwright.config.ts`
- **Approach:**
  1. Initialize git repository and configure `package.json` scripts for `build:wasm` (AssemblyScript with `--enable simd`), `dev`, `build`, `test`, and `test:e2e`.
  2. Configure Tailwind CSS v4 with warm Airbnb-inspired light-mode design tokens (soft off-white canvas, crisp white cards, hairline borders, high-contrast warm focal accent, clean system/Plus Jakarta Sans typography) and zero dark-mode AI-slop defaults.
  3. Add static SPA headers and clean caching rules in `vercel.json`.
- **Test scenarios:**
  - `Test expectation: none -- pure project scaffolding and build/config wiring; verified by clean TypeScript typecheck, production Vite build, and test runner boot.`
- **Verification:** `pnpm run build` succeeds with zero TypeScript or bundler errors and `vitest` executes cleanly.

### U2. Offline Kokoro-82M Weight Exporter & Numerical Parity Gate
- **Goal:** Build the offline Python exporter (`tools/export_koko.py`) that transforms upstream `hexgrad/Kokoro-82M` weights into the aligned `.koko` binary bundle and compact FP16 voice packs with zero retraining, plus the automated parity verification script (`tools/verify_parity.py`).
- **Requirements:** R1, R2, R7, AE3
- **Dependencies:** U1
- **Files:** `tools/export_koko.py`, `tools/verify_parity.py`, `src/engine/format.ts`, `tests/format-and-opfs.test.ts`
- **Approach:**
  1. Implement `tools/export_koko.py` to download or read local `kokoro-v1_0.pth`, `config.json`, and selected EN/HI/ZH `voices/*.pt`, algebraically fold all `weight_norm` layers, quantize eligible encoder/BiLSTM/Decoder tensors per-channel symmetric INT8 with `f32` scales, convert `iSTFTNet` Generator convs to `FP16`, keep norms/biases/`AdaIN1d.fc`/`Snake1D` alphas/`SineGen` linear in `FP32`, and write a 256-byte-aligned `.koko` binary (`KOKO` magic + JSON tensor directory + payload).
  2. Export compact `[510, 256]` FP16 voice `.bin` files (~261 KB each) and a voice manifest covering English (`en-us`/`en-gb`), Hindi (`hi`), and Mandarin (`zh`).
  3. Implement `tools/verify_parity.py` to verify dequantized `.koko` weights against upstream FP32 PyTorch Kokoro on pre-tokenized English, Hindi, and Mandarin phoneme sequences, checking zero NaN/Inf and Mel-Cepstral Distortion `<= 1.0 dB` (with automatic layer promotion reporting if any submodule exceeds threshold).
  4. Implement `src/engine/format.ts` to parse `.koko` headers, validate tensor shapes/alignment, and generate a deterministic miniature synthetic `.koko` bundle for fast unit and E2E testing.
- **Test scenarios:**
  - Happy path: `.koko` binary serializer and parser round-trip `INT8`, `FP16`, and `FP32` tensors with exact 256-byte alignment and per-channel scale recovery.
  - Edge case: invalid magic bytes, truncated buffer, or mismatched tensor byte length throws a descriptive format error.
  - Covers AE3 (offline numerical parity): running `tools/verify_parity.py` confirms zero NaN/Inf and MCD `<= 1.0 dB` across dequantized `.koko` layers vs. FP32 reference weights.
- **Verification:** `src/engine/format.ts` unit tests pass, and `tools/export_koko.py` cleanly exports and verifies a real or synthetic `.koko` bundle.

### U3. Permissive Browser-Side G2P (English, Hindi, Mandarin) & Locale Text Segmenter
- **Goal:** Build strictly permissive (MIT/Apache-2.0/Unicode-3.0) browser-side phonemizers for English (`en-us`/`en-gb`), Hindi (`hi`), and Mandarin Chinese (`zh`), the dictionary compiler (`tools/build_g2p_dicts.py`), and the `Intl.Segmenter` word counter, duration estimator, and adaptive clause splitter.
- **Requirements:** R7, R8, R9, AE3, AE5
- **Dependencies:** U1
- **Files:** `src/g2p/vocab.ts`, `src/g2p/segmenter.ts`, `src/g2p/en.ts`, `src/g2p/hi.ts`, `src/g2p/zh.ts`, `src/g2p/index.ts`, `tools/build_g2p_dicts.py`, `tests/g2p.test.ts`
- **Approach:**
  1. Encode Kokoro-82M's exact 178-token IPA vocabulary from `config.json` in `src/g2p/vocab.ts` with a strict phoneme-to-ID encoder that pads `[0, ...ids, 0]` and enforces the `<= 510` phoneme context limit.
  2. Implement `src/g2p/segmenter.ts` using browser `Intl.Segmenter` (`granularity: 'word'`) so English, Hindi, and space-free Mandarin enforce the 10,000-word cap accurately, compute language-calibrated listening durations, and split documents into paragraph-tagged adaptive clauses honoring KTD3's caps (opening `<= 60` phonemes, steady-state `<= 180` desktop / `<= 120` mobile).
  3. Implement `tools/build_g2p_dicts.py` to compile strictly permissive compact binary lexicons (BSD-2-Clause CMUdict for English; Unicode Unihan Unicode-3.0 + MIT `pypinyin` data for Mandarin — zero CC-CEDICT, zero GPL `espeak-ng`) into `manifest.json`-compatible assets.
  4. Implement `src/g2p/en.ts` (normalizer + Misaki diphthong tokens `A`/`I`/`O`/`W`/`Y`/`Q`/`T` + lexicon + OOV rules + `en-gb` map), `src/g2p/hi.ts` (Devanagari Unicode parser + matra/conjunct/nukta + schwa-deletion → Kokoro IPA), and `src/g2p/zh.ts` (Unihan/pypinyin lexicon + tone-sandhi → Kokoro contour-arrow IPA `→`/`↗`/`↓`/`↘`), exposing an injected `DictCache` storage interface in `src/g2p/index.ts` (tested against an in-memory map here and wired to OPFS in U5).
- **Test scenarios:**
  - Covers AE3 (per-language G2P accuracy): golden Kokoro-v1.0 reference phoneme fixtures for English (US/GB + OOV), Hindi (Devanagari + schwa deletion), and Mandarin (polyphones + tone sandhi) pass explicit PER thresholds (`<= 5%` EN, `<= 10%` HI, `<= 8%` ZH) and emit strictly valid tokens inside the 178-token vocab.
  - Covers AE5: `segmenter.ts` counts an 11,500-word English passage and an 11,500-word space-free Mandarin passage as exceeding 10,000 words while accepting 10,000-word passages in all three languages.
  - Edge cases: numbers (`$42.50`, `2026`, `3:05`), punctuation, mixed scripts, very long punctuation-free paragraphs (auto-split within opening/steady-state caps), and empty/whitespace input.
  - Error path: failed lazy language dictionary fetch rejects cleanly without corrupting cached dictionaries in `DictCache`.
- **Verification:** `tests/g2p.test.ts` passes 100% including PER golden benchmarks and Mandarin/English word-cap boundary cases.

### U4. Custom Hybrid WASM SIMD + WebGPU WGSL Inference Engine
- **Goal:** Implement the bespoke Kokoro-82M inference core: AssemblyScript WASM SIMD sequential front-end + full CPU fallback (`wasm/kokoro_simd.ts`), parameterized WebGPU WGSL `f16`/`f32` shaders with FP32 accumulation (`src/engine/webgpu/shaders.ts`), static ping-pong GPU buffer arena with pre-decoder bisection guard (`src/engine/webgpu/arena.ts`), fresh capability probe (`src/engine/probe.ts`), and full model execution runner (`src/engine/webgpu/runner.ts`).
- **Requirements:** R2, R3, R4, R5, AE3, AE6
- **Dependencies:** U2
- **Files:** `wasm/kokoro_simd.ts`, `src/engine/wasm-runtime.ts`, `src/engine/probe.ts`, `src/engine/webgpu/shaders.ts`, `src/engine/webgpu/arena.ts`, `src/engine/webgpu/runner.ts`, `tests/engine-kernels.test.ts`
- **Approach:**
  1. Author `wasm/kokoro_simd.ts` using AssemblyScript `v128` (`f32x4`) SIMD intrinsics for `BiLSTM` (forward+backward gates with INT8 weight dequantization), dynamic duration alignment (`pred_dur` expansion), FP32 9-harmonic `SineGen` + `SourceModuleHnNSF`, and full-graph CPU fallback ops (`ALBERT` attention/FFN, `Conv1d`, `ConvTranspose1d`, `AdaIN + Snake1D`, 20-point `iSTFT`) compiled into `src/engine/kokoro_simd.wasm`.
  2. Author `src/engine/webgpu/shaders.ts` generating parameterized WGSL (`f16` storage/compute with mandatory `f32` accumulators for `InstanceNorm1d` stats/`eps=1e-5`, wide conv/matmul reductions, and `iSTFTNet` `exp()`/`sin()` heads; plus `f32` mode for GPUs lacking `shader-f16`) covering `linear_w8`, `mha_albert`, `conv1d_w8`, `conv1d_f16`, `conv_transpose1d_f16`, fused `adain_snake1d`, `stft20_forward`, and direct FP32 `istft20_inverse`.
  3. Author `src/engine/webgpu/arena.ts` pre-allocating fixed reusable ping-pong storage buffers sized to `arena.maxFrames` (`1600` desktop / `1000` mobile, zero runtime `createBuffer` allocations), `src/engine/probe.ts` performing fresh startup detection (`webgpu-f16`, `webgpu-f32`, or `wasm-simd`), and `src/engine/webgpu/runner.ts` executing the full 5-stage Kokoro-82M forward pass (evaluating `AdaIN1d.fc(style)` once per clause at runtime per R1 and recursively bisecting phonemes whenever `sum(pred_dur) > arena.maxFrames`).
- **Test scenarios:**
  - Happy path: WASM SIMD BiLSTM, duration expansion, `SineGen`, `AdaIN + Snake1D`, and 20-point `iSTFT` match TypeScript FP32 reference implementations within `1e-4` tolerance with zero NaN/Inf.
  - Edge cases: zero-variance input to `InstanceNorm1d` (`eps=1e-5`) produces finite non-NaN output; slow speech (`0.75x`) where `sum(pred_dur) > arena.maxFrames` triggers recursive phoneme bisection cleanly with zero GPU buffer reallocation.
  - Covers AE3 / AE6: `probe.ts` routes cleanly to `wasm-simd` when `navigator.gpu` is absent, full synthetic-model synthesis executes end-to-end on `wasm-simd`, and browser WebGPU tests in U7 compile and dispatch real WGSL shaders on Chromium's WebGPU adapter with zero validation errors and zero NaN/Inf.
- **Verification:** `build:wasm` produces `kokoro_simd.wasm` cleanly and `tests/engine-kernels.test.ts` passes all kernel, bisection, arena, probe, and end-to-end synthesis assertions.

### U5. Clause-Indexed OPFS Storage, Zero-Copy WAV Export, AudioWorklet Player, and Priority Worker Scheduler
- **Goal:** Build the Safari-safe OPFS cache + active-recording storage layer wired to `src/g2p/index.ts`, zero-heap-copy WAV export assembler, off-main-thread `AudioWorklet` ring buffer player, and the Web Worker scheduler supporting instant streaming, paragraph jumps, mid-session voice/speed/language changes, on-demand export backfill, and CPU pre-buffering.
- **Requirements:** R6, R10, R11, R13, R16, F1, F2, F3, F4, AE1, AE2, AE4, AE6, AE7
- **Dependencies:** U3, U4
- **Files:** `src/storage/opfs.ts`, `src/storage/wav.ts`, `public/worklets/pcm-player-processor.js`, `src/audio/controller.ts`, `src/engine/scheduler.ts`, `src/engine/worker.ts`, `tests/format-and-opfs.test.ts`, `tests/engine-kernels.test.ts`
- **Approach:**
  1. Implement `src/storage/opfs.ts` separating `/cache/` (model `.koko`, voice `.bin`, G2P dicts, wired into `src/g2p/index.ts`'s `DictCache` interface) from `/active-recording/` (single active recording cleared on startup and overwritten on new synthesis, keyed by immutable `clauseId`), writing via worker-only `createSyncAccessHandle()` (closing handles before `getFile()` WAV assembly for Safari/WebKit compatibility) with clean private-browsing/quota-full degradation (`AE7`).
  2. Implement `src/storage/wav.ts` composing a standard 24 kHz 16-bit mono RIFF WAV `Blob` from a 44-byte header plus ordered OPFS `File` handles (near-zero JS heap allocation even for 60 minutes of audio).
  3. Implement `public/worklets/pcm-player-processor.js` and `src/audio/controller.ts` using a `MessageChannel` directly from the synthesis worker to the `AudioWorkletNode` ring buffer with pause, resume, flush-on-jump, and live playback cursor reporting.
  4. Implement `src/engine/scheduler.ts` and `src/engine/worker.ts`: consent-gated `manifest.json` asset download with progress/cancel/retry, clause priority queue that cancels lookahead on paragraph jump (`AE4`), invalidates `/active-recording/` on text edit or voice/speed/language change (`R11`), backfills skipped/remaining clauses on Download Audio (`AE2`), and engages automatic pre-buffering when measured CPU RTF `< 1.0` (`AE6`).
- **Test scenarios:**
  - Covers AE2 / AE4: jumping from paragraph 2 to paragraph 35 cancels pending clauses 4–34, synthesizes paragraph 35 next, and clicking Download Audio backfills skipped clauses 4–34 and remaining clauses into ordered contiguous WAV output.
  - Covers AE7: mocked OPFS `SecurityError` / `QuotaExceededError` transitions cleanly to live-streaming-only mode without throwing or crashing playback.
  - Integration scenario: changing voice or speed mid-playback invalidates prior clause entries in `/active-recording/` and resumes from the current clause index; startup clears orphaned files in `/active-recording/` without touching `/cache/`.
  - WAV export test: 44-byte RIFF/WAVE header matches exact sample rate (`24000`), channel count (`1`), bit depth (`16`), and total PCM byte length across multi-clause assembly.
- **Verification:** Storage, WAV, and scheduler tests pass covering jumps, backfill export, invalidation, startup orphan cleanup, CPU pre-buffer gating, and private-mode degradation.

### U6. Airbnb-Inspired Option F End-User Interface (Desktop + Mobile + Accessibility)
- **Goal:** Build the clean, warm, modern, non-AI-slop Option F UI (`ReadingCanvas` + `StickyActionCard` + `MobileDock`) wired to the Web Worker and `AudioWorklet` controller, with full Edit/Listen mode separation, human-friendly voice selection, consent-gated first-visit loading, dual-layer progress bar, closed-by-default Engine Details disclosure, and accessibility commitments.
- **Requirements:** R7, R9, R11, R12, R14, R15, R16, R17, R18, F1, F2, F3, F4, AE1, AE4, AE5, AE6, AE7
- **Dependencies:** U5
- **Files:** `src/App.tsx`, `src/engine/voices.ts`, `src/components/ReadingCanvas.tsx`, `src/components/StickyActionCard.tsx`, `src/components/MobileDock.tsx`, `src/index.css`
- **Approach:**
  1. Design `src/components/ReadingCanvas.tsx` with generous editorial spacing, pre-loaded editable starter passage, `Intl.Segmenter` word count + listening duration header, explicit Edit vs. Listen toggle (clicking Speak enters Listen mode with active-clause highlight, keyboard-focusable paragraph jump buttons, and reduced-motion-safe auto-scroll that respects manual scrolling; tapping Edit pauses playback and lets the user edit cleanly), and clear inline feedback for empty text or >10,000 words (`AE5`).
  2. Design `src/components/StickyActionCard.tsx` modeled on Airbnb's clean sticky reservation card: grouped Language (`English` / `हिन्दी` / `中文`), human-friendly Voice picker (warm vibe tags instead of raw IDs), and Speed selector (`0.75x–1.5x`); consent-gated cold-start download button (`Load local voice engine (~110 MB)`) with calm progress + Cancel/Retry (`AE1`); primary `Speak` / `Pause` button; seekable dual-layer played/buffered progress bar showing non-contiguous cached ranges; `Download Audio` with inline backfill progress; and understated footer (`Runs locally via WebGPU` or `Local CPU fallback`) expanding a closed-by-default `Engine Details` drawer (`R17`).
  3. Design `src/components/MobileDock.tsx` for `< 768px` viewports: compact fixed bottom bar (`Speak/Pause` or download progress, slim progress track, `Controls` sheet trigger opening all card controls) that auto-hides via `visualViewport` when the mobile keyboard opens (`R15`).
  4. Wire ARIA live regions (`role="status"` / `aria-live="polite"`) for word-limit errors, download status, CPU pre-buffering, and mode switches (`R18`).
- **Test scenarios:**
  - Covered by U7 Playwright E2E scenarios testing full user journeys across desktop and mobile viewports.
- **Verification:** Clean production build (`pnpm run build`), crisp visual rendering with zero console errors, and full accessibility semantics verified in U7.

### U7. End-to-End Browser Verification Suite, WebGPU Shader Execution, & Visual Quality Proof
- **Goal:** Write and run automated Playwright browser tests verifying every core flow and acceptance example (`AE1`–`AE7`, including `R7`, `F3`, and real Chromium WebGPU WGSL compilation/dispatch) across desktop and mobile viewports, plus real browser visual inspection.
- **Requirements:** R7, R9, R10, R11, R12, R13, R15, R16, R17, R18, F3, AE1, AE2, AE3, AE4, AE5, AE6, AE7
- **Dependencies:** U6
- **Files:** `tests/e2e/app.spec.ts`
- **Approach:**
  1. Run Playwright against the production Vite preview build using the deterministic miniature `.koko` test fixture so every E2E scenario executes real worker synthesis, `AudioWorklet` playback, OPFS persistence, and WAV export cleanly in Chromium, plus a dedicated WebGPU-enabled browser test compiling and executing the WGSL `f16`/`f32` shaders directly on Chromium's WebGPU adapter with zero validation errors and finite non-NaN output.
  2. Verify desktop Option F layout, mobile bottom-bar + Controls sheet collapse, consent-gated first-visit load (`~110 MB` disclosure, zero auto-download before click), Edit vs. Listen mode separation, paragraph jump reprioritization, language switching (EN → HI → ZH) + mid-playback voice/speed re-synthesis + lazy pack failure rollback (`R7`, `F3`), 10,000-word limit enforcement in both English and space-free Mandarin, `Local CPU fallback` footer + expandable `Engine Details`, and OPFS private-mode degradation notice.
- **Test scenarios:**
  - Covers AE1: cold page load makes zero `.koko` network requests until user clicks Speak/Load (`~110 MB`); reload skips network download via OPFS.
  - Covers AE3 (WebGPU shader execution): WebGPU-enabled Chromium compiles and dispatches all generated WGSL kernels on real `GPUDevice` with zero WGSL validation errors and finite outputs matching WASM SIMD reference.
  - Covers AE4 / R7 / F3: clicking Speak enters Listen mode, highlights active clause, clicking a later paragraph jumps highlight and playback, switching voice/speed mid-playback keeps position while resetting recording chunks, switching to Hindi/Mandarin loads voices cleanly (and rolls back cleanly on simulated pack fetch error), and clicking Edit pauses and re-enables editing.
  - Covers AE5: pasting >10,000 English words or >10,000 space-free Mandarin words disables Speak and announces the limit in the ARIA live region.
  - Covers AE6: launching without WebGPU routes to `Local CPU fallback`, displays the footer label, expands `Engine Details`, and synthesizes cleanly.
  - Covers AE2 / AE7: multi-paragraph jump + Download Audio produces a valid WAV file download; restricted OPFS keeps live streaming working while showing an inline download-disabled notice.
  - Mobile viewport (`390x844`): sticky desktop card collapses to fixed bottom bar + expandable Controls sheet with zero horizontal overflow.
- **Verification:** All Playwright tests in `tests/e2e/app.spec.ts` pass green on Chromium with zero uncaught page errors.

---

## Verification Contract

| Check | Command | Applicability | Pass Signal |
|---|---|---|---|
| WASM SIMD build | `pnpm run build:wasm` | U4+ | Compiles `wasm/kokoro_simd.ts` to `kokoro_simd.wasm` with `--enable simd` and zero warnings/errors |
| TypeScript & production bundle | `pnpm run build` | U1, U6+ | `tsc --noEmit` and `vite build` exit 0 cleanly |
| Unit, G2P PER & kernel tests | `pnpm test` | U2–U5 | All Vitest suites (`g2p` including EN/HI/ZH PER bars, `format-and-opfs`, `engine-kernels` including bisection & static arena) pass 100% |
| Offline exporter & parity gate | `python3 tools/verify_parity.py --synthetic` (and real-weights run when `kokoro-v1_0.pth` is present) | U2, AE3 | Weight-format smoke passes with zero NaN/Inf and exact 256-byte alignment; real-weights gate confirms MCD `<= 1.0 dB` and zero NaN/Inf vs. upstream FP32 PyTorch across EN/HI/ZH |
| Browser E2E & WebGPU verification | `pnpm run test:e2e` | U4, U7 | All Playwright desktop + mobile specs pass with zero console/page errors, including real WebGPU WGSL compilation/dispatch when adapter is available and WASM SIMD fallback parity |

---

## Definition of Done

- All seven implementation units (`U1`–`U7`) are implemented cleanly inside `/Users/apple/.gemini/antigravity/scratch/kokoro-webgpu`.
- Every check in the Verification Contract passes cleanly after the final edit.
- Every settled decision from the Product Contract (`R1`–`R18`, `F1`–`F4`, `AE1`–`AE7`) is honored with zero unrequested bloat and zero abandoned dead-end or experimental code left in the diff.
- The browser app renders cleanly on both desktop (`1440x900`) and mobile (`390x844`) viewports with the Airbnb-inspired Option F layout, zero console errors, working live synthesis/streaming, and verified WAV export.
- All work is cleanly committed in git (and pushed / PR opened only if a git remote is configured).
