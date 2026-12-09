---
title: Audible-State Buffering UX and Smart Sentence Lookahead
date: 2026-12-09
type: feat
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Audible-State Buffering UX and Smart Sentence Lookahead

## Goal Capsule

- **Objective:** Eliminate silent confusion when starting, resuming, or jumping playback by keeping the interface in a clear buffering state until sound actually plays, while cutting perceived wait times for opening and resumed sentences without increasing model memory.
- **Product Authority:** Requirements, flows, and scope boundaries in this Product Contract govern planning and implementation; any behavior change requires user confirmation.
- **Open Blockers:** None.

---

## Product Contract

### Summary

Kokoro will track real audible playback rather than optimistic button clicks so users never see **Pause** and **Sentence 1 of N** sitting in silence while speech is still generating. Whenever playback is requested before audio is audible, a single unified buffering state replaces existing runway banners and shows synchronized studio feedback across the primary button (spinner), progress label, and reading canvas (pulsing sentence outline), flipping instantaneously to active playback the millisecond sound begins. Behind the scenes, Kokoro will deliver finished audio before disk caching, quietly pre-render opening sentences after user edits settle on fast backends, and keep buffering upcoming sentences while paused so Speak and Resume feel near-instant.

### Problem Frame

When a user clicks **Speak**, **Resume**, or jumps to a paragraph or slider position before that sentence has finished generating, the app immediately enters active playing mode — switching the primary button to **Pause**, highlighting Sentence 1, and displaying **Sentence 1 of 17** — while producing total silence for several seconds. Users cannot tell whether playback is broken, muted, or still working. At the same time, finished sentence audio currently waits behind disk writes before reaching the speaker, idle pauses after editing or pausing playback go unused, and desktop/mobile show inconsistent or overlapping buffering cues.

### Requirements

**Audible-state tracking and unified buffering UI**

- R1. Playback must distinguish three output states: *buffering* (playback requested, audio still generating or filling runway), *autoplay-blocked* (audio ready, waiting for a browser audio-unlock tap), and *actively speaking* (audible sound scheduled and playing through output).
- R2. While buffering on Speak, Resume, paragraph jump, progress-slider seek, mid-document catch-up, or voice/speed changes made during active/buffering playback, the primary button on desktop and mobile must replace existing `"Composing…"` labels with a spinner and `"Preparing speech…"` (showing runway fill percentage on the collapsed mobile dock), expose an explicit cancel accessible label, and cancel cleanly on tap.
- R3. While buffering, the desktop progress status line and mobile Controls sheet status line must replace `"Sentence X of N"` with `"Powering up studio voice…"` (including runway fill percentage when building a pre-buffer runway) and retire the separate desktop `"Composing fluid speech…"` runway card so no duplicate buffering indicators appear; `"Sentence X of N"` must appear only once audio is audible.
- R4. While buffering on a target sentence in Listen mode, the reading canvas header must indicate `"Preparing speech…"` rather than `"Listening"` or `"Paused"`, and the target sentence must show a subtle pulsing outline (falling back to a static outline under `prefers-reduced-motion: reduce`) until the millisecond audio plays, when it switches to the solid active-speaking highlight.
- R5. When audio for the target sentence is already buffered and satisfies any required runway, playback must enter actively speaking mode directly without flashing the buffering spinner (including while an already-buffered `AudioContext.resume()` completes); on cold-start Speak or Jump, `"Preparing studio voice…"` must hand off directly into buffering with zero premature `"Pause"` or `"Sentence 1 of N"` flash.
- R6. Autoplay-blocked state must take precedence over buffering so mobile users see `"Tap to enable audio playback"` rather than spinning indefinitely when audio is ready, and all user-facing copy must stay in invisible-backend studio language with zero technical terms (no downloading, megabytes, buffer jargon, WebGPU, WASM, or OPFS) and polite screen-reader announcements that never spam percentages.

**Smart background lookahead and off-critical-path delivery**

- R7. On fast backends (desktop WebGPU or fast CPU where real-time speed meets `>= 1.08x`), once the voice engine is ready and the user explicitly edits/pastes text or changes voice, language, or speed and settles for approximately 1.5 seconds (never automatically on untouched starter text after passive page load), Kokoro must quietly pre-render up to 2 opening sentences into a ready cache and eagerly hand off Sentence 1 to the main thread before starting Sentence 2.
- R8. When the user pauses active playback while the tab is visible, Kokoro must reuse the existing paused audio queue and quietly continue synthesizing only until up to 2 upcoming sentences on mobile or 3 on desktop are buffered ahead of the paused position (doing zero extra work when already met), halting immediately if the tab is backgrounded (`visibilitychange`) or if playback was explicitly canceled while buffering.
- R9. During active synthesis, finished sentence audio must be dispatched to playback *before* awaiting persistent disk writes so speaker delivery never waits behind storage I/O.
- R10. Background head-start pre-rendering and pause lookahead must reuse the single loaded speech session with zero additional model instances or memory duplication; on slower devices (`< 1.08x` real-time) where a pre-buffer runway is still required, any already-cached opening audio must pre-fill that runway cleanly rather than breaking continuous playback.

**Preemption, cancellation, and post-cancel behavior**

- R11. Any text edit, language change, voice change, speed change, paragraph jump, progress-slider seek, Edit-tab switch while buffering, or explicit cancel must set cancellation immediately (preempting between clauses for atomic single-session inference) and discard stale cached audio for invalidated parameters.
- R12. If the user clicks **Speak** while head-start pre-rendering is already mid-sentence for the exact same text, language, voice, and speed, playback must join that in-flight sentence rather than aborting and restarting it; all other explicit actions (`Speak`, `Resume`, `Jump`, `Download Audio`) must preempt background lookahead at the next clause boundary with no queued throwaway clauses.
- R13. Tapping `"Preparing speech…"` to cancel an initial unplayed Speak started from Edit mode must return to **Speak** in Edit mode; tapping to cancel Resume, paragraph jump, slider seek, or mid-document buffering must return to **Resume** in Listen mode and suppress pause lookahead (R8) until playback resumes.

### Key Flows

- F1. Cold or unbuffered Speak, Jump, or Slider Seek
  - **Trigger:** User clicks Speak, taps an unbuffered paragraph, or scrubs the progress slider while audio for the target sentence is not yet ready.
  - **Steps:** If cold-starting, `"Preparing studio voice…"` hands off directly into unified buffering per R5; UI enters buffering across button (`"Preparing speech…"` + spinner), progress status (`"Powering up studio voice…"`), and Listen canvas (header + pulsing outline) per R1–R4; if autoplay is blocked once audio arrives, R6 surfaces the unlock prompt; otherwise audible playback starts and UI switches immediately to `"Pause"`, `"Sentence X of N"`, and solid highlight.
  - **Covered by:** R1, R2, R3, R4, R5, R6, R9
- F2. Instant pre-rendered Speak or Resume
  - **Trigger:** User settles an edit on a fast backend (triggering R7) or pauses playback while visible (triggering R8), then clicks Speak or Resume.
  - **Steps:** Cached audio is already staged on the main thread (or in-flight Sentence 1 is joined per R12); clicking Speak or Resume schedules cached audio immediately and enters active playback without flashing a spinner per R5.
  - **Covered by:** R5, R7, R8, R10, R12
- F3. Interruption, Edit-tab switch, or explicit Cancel
  - **Trigger:** User edits text, changes voice/speed/language, switches to the Edit tab, or taps `"Preparing speech…"` to cancel while buffering, head-start pre-rendering, or pause lookahead is active.
  - **Steps:** In-flight buffering or lookahead preempts at the clause boundary per R11, stale audio for invalidated parameters is discarded, post-cancel destination follows R13 (suppressing R8 pause lookahead on cancel), and voice/speed changes while paused or idle stay silent without entering visible buffering per R2.
  - **Covered by:** R2, R8, R11, R12, R13

### Acceptance Examples

- AE1. **Unbuffered Speak and cold-start handoff show unified buffering until sound plays** — Covers R1, R2, R3, R4, R5
  - **Given** Sentence 1 is not yet pre-rendered (either warm or immediately after cold-start engine load completes)
  - **When** the user clicks **Speak**
  - **Then** the interface transitions seamlessly into `"Preparing speech…"` (button spinner), `"Powering up studio voice…"` (progress status), and a pulsing target outline in Listen mode — never flashing `"Pause"` or `"Sentence 1 of N"` during silence — and flips to active playback only when sound begins.
- AE2. **Pre-rendered Speak joins or starts immediately with zero spinner flash** — Covers R5, R7, R12
  - **Given** the user pasted text on a fast backend and waited ~1.5 s for Sentence 1 to finish pre-rendering
  - **When** the user clicks **Speak**
  - **Then** audible speech begins immediately with no `"Preparing speech…"` spinner flash (and if Sentence 1 is still mid-synthesis for the same text/voice/speed, Speak joins it rather than restarting).
- AE3. **Pause lookahead reuses paused queue and halts when hidden** — Covers R5, R8
  - **Given** playback is active on Sentence 1 and the user clicks **Pause** while the tab stays visible
  - **When** lookahead brings the paused queue up to the 2/3-sentence cap ahead of the paused cursor and the user clicks **Resume**
  - **Then** playback continues smoothly without re-synthesizing buffered sentences, and hiding the tab immediately stops further background pause synthesis.
- AE4. **Tapping Preparing speech cancels to the right state and suppresses pause lookahead** — Covers R2, R8, R11, R13
  - **Given** playback is in `"Preparing speech…"` (either from an initial Edit-mode Speak or from a Listen-mode Jump/Resume)
  - **When** the user taps the button to cancel
  - **Then** buffering stops cleanly with no stray audio starting afterward, initial Edit-mode Speak returns to **Speak** in Edit mode, Listen-mode Jump/Resume returns to **Resume** in Listen mode, and R8 pause lookahead does not restart synthesis behind the user's back.
- AE5. **Autoplay-blocked mobile playback surfaces unlock instead of spinning** — Covers R1, R6
  - **Given** Sentence 1 audio is ready on a mobile browser whose audio output is suspended
  - **When** the audio controller reports autoplay-blocked
  - **Then** `"Tap to enable audio playback"` is visible and actionable rather than being hidden behind `"Preparing speech…"`.

### Key Decisions

- **Single-session lookahead and off-critical-path persistence over dual parallel ONNX workers or concurrent multi-stage pipelining** — Governs R7, R8, R9, R10. Running two ONNX sessions doubles RAM/VRAM (risking mobile tab crashes), contends on WebGPU's single queue, and slows first-sentence latency on CPU; dispatching audio before disk writes gives an immediate TTFA win without async OPFS write races across handlers.
- **Unified studio buffering replacing legacy runway cards** — Governs R1, R2, R3, R4, R6. Retiring the separate `"Composing fluid speech…"` card and `"Composing…"` button text prevents duplicate buffering UIs and keeps studio-grade copy free of `"buffer"` jargon across desktop and collapsed mobile (`390×844`).
- **Intent-gated head-start and bounded pause lookahead** — Governs R7, R8, R11, R12. Waiting for explicit user edits on fast backends (never untouched starter text or slow CPU backends) avoids mobile battery waste and single-session head-of-line blocking, while reusing the paused audio queue avoids redundant cache machinery.

### Scope Boundaries

- **Out of scope:** Running multiple concurrent ONNX inference sessions in parallel workers.
- **Out of scope:** Concurrent multi-worker G2P/OPFS pipelining alongside synchronous WASM inference (beyond dispatching audio before awaiting disk writes per R9).
- **Out of scope:** Changing Kokoro model weights, quantization formats, or audio sample rate.
- **Out of scope:** Redesigning the overall page layout or adding user-facing buffer configuration sliders.

### Success Criteria

- Clicking **Speak**, **Resume**, jumping to a paragraph, or scrubbing the slider to an unbuffered sentence never displays `"Pause"` or `"Sentence X of N"` while silence is playing on WebGPU, CPU, or mobile (`390×844`).
- Pre-rendered **Speak** (excluding cold OS audio hardware wake-up) and pre-buffered **Resume** schedule and begin audible playback within 100 ms with zero spinner flicker.
- Memory footprint remains unchanged (single ONNX session), untouched starter text triggers zero speculative synthesis on passive reload, and all desktop and mobile unit and end-to-end tests pass alongside new buffering, cancel, and lookahead tests.

### Outstanding Questions

- **Resolve Before Planning:** None.
- **Deferred to Planning:** Exact worker message shapes, audio-playing event hooks, and cache reuse structure for speculative pre-rendered sentences.
