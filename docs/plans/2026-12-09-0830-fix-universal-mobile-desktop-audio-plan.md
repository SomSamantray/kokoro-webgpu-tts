# Plan: Universal Mobile & Desktop Audio Engine (Safari, iOS Chrome, Android Chrome, Desktop)

## Goal
Guarantee audible, gapless, glitch-free speech playback and rock-solid UI controls across **all** browsers — specifically fixing silent playback on **mobile Safari**, **iOS Chrome (WebKit)**, and **Android Chrome**, while keeping desktop WebGPU streaming fast and zero-jank.

## Root Causes Diagnosed
1. **Worker → AudioWorklet `MessageChannel` silent drops on WebKit (iOS Safari & iOS Chrome)**: Double-transferred `MessagePort` channels between a Dedicated Worker and `AudioWorkletProcessor` silently lose audio buffers in WebKit.
2. **Pre-gesture `AudioContext` creation & missed iOS `"interrupted"` state**: `AudioContext` is constructed on page mount (`useEffect`) outside any user gesture, `resume()` only checks `state === "suspended"` (skipping iOS `"interrupted"`), and `pendingSpeakAfterLoadRef` calls `audio.resume()` asynchronously inside `worker.onmessage` after the gesture window expires.
3. **Forced non-native `24000 Hz` `AudioContext` sample rate**: Mobile audio HALs operate natively at `48000 Hz` / `44100 Hz`; forcing `{ sampleRate: 24000 }` causes silent output or initialization failures on mobile AudioWorklets.
4. **iOS Hardware Silent/Ringer Switch mutes Web Audio API**: Without `navigator.audioSession.type = "playback"` (iOS 17+) and a silent `<audio>` playback-category unlock inside a user tap, iPhones with the mute switch enabled output complete silence.
5. **Hidden errors & missing Cancel button in `MobileDock`**: `loadError` and `exportError` are never rendered in the mobile bottom bar, so failures look like silent no-ops unless the user opens Controls.
6. **iPadOS misclassified as desktop (`probe.ts`)**: iPadOS reports a `Macintosh` UA and `navigator.deviceMemory === undefined`, bypassing `isMobile` and attempting the 326 MB FP32 model on iPad memory limits.
7. **Stuck "Pause" state race (`App.tsx`)**: If the audio queue drains before `playback-complete` arrives (common on slower mobile CPUs or trailing punctuation), the button stays stuck in playing state.

## Adversarial Hardening (Folded In Before Implementation)
- **Single-Source Monotonic Generation IDs:** `App.tsx` mints `playbackGenRef.current++` on every `speak`, `jump-paragraph`, `jump-clause`, `update-voice-speed`, `stop-for-edit(invalidate)`, and `switch-language`, passing it to both `audio.flush(genId)` and the worker. Worker stores `currentRunGeneration = msg.generationId` (stopping loops with an internal `loopToken++` instead of mutating `currentRunGeneration`) and echoes `generationId` on `audio-chunk`, `clause-synthesized`, and `playback-complete`.
- **Worker Backpressure & Rolling Node Window:** `AudioStreamController` tracks `bufferedSeconds` and signals `{ type: "synthesis-throttle", paused }` (high-water `15s` mobile / `30s` desktop, low-water `8s` / `15s`), while scheduling at most 4 `AudioBufferSourceNode`s ahead at once so 10,000-word documents never OOM mobile RAM.
- **Main-Thread `maxTouchPoints` for iPadOS + Mobile WebGPU Skip:** `App.tsx` sends `navigator.maxTouchPoints ?? 0` in `init` (since `WorkerNavigator` lacks `maxTouchPoints`), and `probeDeviceCapabilities` skips WebGPU probing when `isMobile` is true so mobile never hangs on mobile GPU drivers or shows a misleading WebGPU footer.
- **iOS Silent-Switch & Scheduling Hygiene:** Only run the reused `<audio playsInline x-webkit-airplay="deny">` ~50ms silent-WAV unlock on iOS/iPadOS playback gestures (never on Android/Desktop or Load taps); hold chunks in `pendingChunks[]` while `ctx.state !== "running"` or `paused`; use a `50ms` cold-start lead-in; reconcile rapid `suspend()`/`resume()` races; and suppress `audioBlocked` flashes during initial `ctx.resume()` settlement.
- **Complete UI/Control Hardening:** Reset `synthesisCompleteRef` on all playback/jump/seek/voice/speed actions; flush audio on `handleTextChange` and fresh `Speak`; continue from `activeClauseIndex` on voice/speed switch; fix `MobileDock` pinch-zoom (`vv.scale` + active input check), inline error/cancel/unmute bar, and sheet auto-close only on Play; clamp scrub slider to `totalClauses - 1`; transfer WAV `Blob` to main thread with a clickable iOS fallback link.

## Architecture & Implementation Units

### Unit 1 — Universal Gapless Native-Rate `AudioStreamController` (`src/audio/controller.ts`)
- Replace the Worker → `MessageChannel` → `AudioWorklet` pipeline with a **native-sample-rate `AudioContext`** (`window.AudioContext || window.webkitAudioContext`) using **gapless scheduled `AudioBufferSourceNode` playback**:
  - `ctx.createBuffer(1, samples.length, sampleRate)` tags each PCM buffer at `24000 Hz` so iOS/Android/Desktop native C++ audio HALs resample cleanly to `48 kHz` / `44.1 kHz`.
  - Schedules consecutive nodes at exact sample clock: `startTime = Math.max(ctx.currentTime + 0.015, nextStartTime)`.
  - Zero external `/worklets/pcm-player-processor.js` dependency or cross-context `MessagePort` transfer bugs.
- **Synchronous User-Gesture Unlock (`unlock()`)**:
  - Must be invoked synchronously inside every audio-initiating user gesture (`Load`, `Speak`, `Resume`, `Paragraph Jump`, `Seek`, `Retry`, `Unmute`).
  - Sets `navigator.audioSession.type = "playback"` when available (iOS 17+ Safari/Chrome).
  - Plays a tiny inline silent WAV data-URI on a hidden `<audio playsInline>` element once per session to flip iOS WebKit's audio session out of `"ambient"` (bypassing the hardware mute switch on iOS 14–18).
  - Lazily constructs `AudioContext` (or recreates if `"closed"`) on the first gesture, calls `ctx.resume()` whenever `ctx.state !== "running"` (handling both `"suspended"` and iOS `"interrupted"`), and starts a 1-sample silent `AudioBufferSourceNode` to permanently unlock Web Audio.
  - Subscribes to `ctx.onstatechange` and reports `{ audioBlocked: boolean }` if `ctx.state !== "running"` while audio is queued so the UI can show a one-tap `"Tap to enable audio"` button rather than failing silently.
- **True Mid-Clause Pause / Resume & Generation-Safe Flush**:
  - `pause()`: marks paused and calls `ctx.suspend()` (freezing hardware clock at the exact sample).
  - `resume()`: clears paused, unlocks/resumes `ctx`, and flushes any chunks buffered while paused into scheduled `AudioBufferSourceNode`s.
  - `flush(minGenerationId?)`: immediately `stop()` + `disconnect()` every active/scheduled `AudioBufferSourceNode`, clears buffered chunks, resets `nextStartTime = 0`, advances `minGenerationId`, and clears clause timeline.
  - **Accurate Clause Highlighting & Drain Tracking**:
    - Tracks `{ clauseId, startTime, endTime }` for scheduled nodes; a lightweight 80ms interval (running ONLY while active nodes exist and `!paused`) plus `node.onended` emits `{ activeClauseId, playedSamples, bufferedSamples, drained }` based on `ctx.currentTime`.
    - Exposes `get isDrained(): boolean` so `App.tsx` handles `playback-complete` arriving after drain without sticking in "Pause" state.
    - Tracks `get isRunning(): boolean` and `get totalScheduledChunks(): number` / `get totalPlayedSamples(): number` for deterministic testing and telemetry.

### Unit 2 — Worker Direct Transferable PCM Chunks & iPadOS Probe (`src/engine/worker.ts`, `src/engine/probe.ts`)
- In `src/engine/worker.ts`:
  - Remove `audioPort: MessagePort` plumbing.
  - Stream synthesized audio directly via `ctx.postMessage({ type: "audio-chunk", generationId: genId, clauseId: clause.clauseId, samples, sampleRate: result.sampleRate }, [samples.buffer])` (zero-copy `ArrayBuffer` transfer) and `{ type: "audio-flush", generationId: currentRunGeneration }` on flush/jump/stop/error.
  - Keep `audio-chunk` strictly ordered BEFORE `clause-synthesized` and `playback-complete`.
- In `src/engine/probe.ts`:
  - Detect iPadOS (`(/Macintosh/i.test(ua) && touchPoints > 1)`) in `isMobile` so iPads select the memory-safe 92 MB Q8 model instead of risking Jetsam OOM on the 326 MB FP32 model.

### Unit 3 — Main-Thread Wiring, Gesture Unlocking & Mobile UX Hardening (`src/App.tsx`, `src/components/MobileDock.tsx`, `src/components/StickyActionCard.tsx`)
- In `src/App.tsx`:
  - Do NOT create `AudioContext` on mount (`useEffect`). Initialize the worker immediately without waiting for audio setup!
  - Call `audioRef.current?.unlock()` synchronously inside `handleLoadEngine`, `handlePrimaryPlaybackClick`, `handleParagraphJump`, `handleSeekClause`, and `handleUnmuteAudio`.
  - Route `audio-chunk` and `audio-flush` messages from the worker to `audioRef.current` with generation tracking.
  - Fix `playback-complete` stuck-Pause race: if `audio.isDrained` is already true when `playback-complete` arrives, immediately transition `isPlaying = false, isPaused = false`.
  - Track `audioBlocked` state (true only when `isPlaying && !isPaused` and the browser refuses to transition `AudioContext` to `"running"`), exposing an `onUnlockAudio` handler for a one-tap `"Tap to enable audio"` button.
  - Extend WAV download `URL.revokeObjectURL` delay to `60_000 ms` for iOS Safari's download confirmation prompt.
- In `src/components/MobileDock.tsx`:
  - Render `props.loadError` (with inline **Retry** button) and `props.exportError` directly inside the mobile bottom bar above the action buttons so mobile users never hit silent failures.
  - Add a compact **Cancel** (`X`) button inside the mobile loading bar while downloading.
  - Render a one-tap **"Tap to enable audio"** pill if `props.audioBlocked` is true (both in `MobileDock` and `StickyActionCard`).
  - Auto-close the mobile Controls sheet when the user taps **Speak** inside the sheet so they immediately see the highlighted Listen canvas.
- Remove obsolete `/public/worklets/pcm-player-processor.js` and its unused header entry in `vercel.json` (clean codebase, zero dead runtime files).

### Unit 4 — Extensive Automated Verification (Unit + Desktop WebGPU + Mobile Emulation + Audio Playback Verification)
- **New Unit Tests (`tests/audio-controller.test.ts`)**:
  - Mock `AudioContext` (including iOS `"interrupted"` state, `navigator.audioSession`, `AudioBufferSourceNode`, `suspend()`, `resume()`, `onstatechange`) and test:
    1. Lazy creation on `unlock()` + `navigator.audioSession.type = "playback"` + silent buffer unlock + `"interrupted"` -> `"running"` recovery.
    2. Gapless scheduling (`nextStartTime` chaining across consecutive 24 kHz buffers on a 48 kHz native context) + `activeClauseId` progression + `drained` transition.
    3. Mid-clause `pause()` (`ctx.suspend()`) and `resume()` (`ctx.resume()`), plus buffering chunks arriving while paused and scheduling them on resume.
    4. Instant `flush(gen)` stopping/disconnecting all active nodes and rejecting stale `generationId < activeGen` chunks.
    5. `audioBlocked` callback firing when autoplay blocks `ctx.resume()`, and clearing once a gesture unlocks it.
  - Add iPadOS (`Macintosh` + `maxTouchPoints: 5`, `deviceMemory: undefined`) unit test in `tests/engine-kernels.test.ts`.
- **Upgraded Playwright E2E Tests (`tests/e2e/app.spec.ts`)**:
  - Verify **actual Web Audio output on both Desktop AND Mobile (`390×844` iPhone UA + touch)** by instrumenting `AudioBufferSourceNode.prototype.start` / `AudioContext.prototype.createBuffer` in the browser to assert:
    - Native `AudioContext` sample rate used (not forced 24 kHz)
    - `AudioContext.state === "running"` after tapping Speak
    - Real non-silent 24 kHz `AudioBuffer` chunks are actually created and `start()`ed on the hardware `AudioContext` (verifying peak > 0.15 and RMS > 0.02 inside the actual scheduled playback buffers — not just downloaded WAVs!)
    - Pause suspends `AudioContext`, Resume resumes it, Paragraph Jump flushes old nodes and schedules new ones, Voice/Speed switch flushes and plays new audio, Edit stops audio cleanly.
  - **Mobile End-to-End Flow (`390×844` iPhone Safari UA)**:
    - Verifies mobile selects Q8 (~92 MB) model, loads it, taps mobile `Speak`, plays real non-silent audio buffers through `AudioContext`, pauses/resumes, opens Controls sheet, switches language/voice/pace, displays mobile inline error + Retry when offline, and closes Controls cleanly.
  - Run ALL existing + new desktop/mobile tests and verify 100% green before simplification, code review, merge, and Vercel deployment.
