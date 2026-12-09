export interface AudioProgressSnapshot {
  activeClauseId: number;
  playedSamples: number;
  bufferedSamples: number;
  drained: boolean;
}

export interface AudioBufferingState {
  buffering: boolean;
  bufferedSec: number;
  targetSec: number;
}

export interface AudioControllerCallbacks {
  onProgress: (snap: AudioProgressSnapshot) => void;
  onAudibleChange?: (audible: boolean) => void;
  onBufferingChange?: (state: AudioBufferingState) => void;
  onThrottleChange?: (throttled: boolean) => void;
  onBlockedChange?: (blocked: boolean) => void;
  onError?: (message: string) => void;
}

interface PendingChunk {
  generationId: number;
  clauseId: number;
  samples: Float32Array;
  sampleRate: number;
  durationSec: number;
}

interface ScheduledNode {
  source: AudioBufferSourceNode;
  clauseId: number;
  sampleCount: number;
  startTime: number;
  endTime: number;
}

const MAX_SCHEDULED_NODES = 4;
const COLD_START_LEAD_SEC = 0.05;
const CHAIN_LEAD_SEC = 0.005;
const BLOCKED_GRACE_MS = 350;
const PROGRESS_POLL_MS = 80;

function createSilentWavDataUri(): string {
  // 50 ms of 8 kHz 8-bit unsigned mono silence (0x80) — long enough for iOS
  // CoreAudio to switch AVAudioSession out of ambient mode cleanly.
  const sampleRate = 8000;
  const numSamples = 400;
  const totalBytes = 44 + numSamples;
  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeStr(36, "data");
  view.setUint32(40, numSamples, true);
  new Uint8Array(buf, 44).fill(0x80);

  let binary = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

let cachedSilentWavUri: string | null = null;

function getSilentWavUri(): string {
  if (!cachedSilentWavUri) {
    cachedSilentWavUri = createSilentWavDataUri();
  }
  return cachedSilentWavUri;
}

function isIOSWebKit(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

function setPlaybackAudioSession(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (!nav.audioSession) return false;
  try {
    nav.audioSession.type = "playback";
    return true;
  } catch {
    return false;
  }
}

export class AudioStreamController {
  private ctx: AudioContext | null = null;
  private silentAudioEl: HTMLAudioElement | null = null;
  private callbacks: AudioControllerCallbacks;
  private pendingChunks: PendingChunk[] = [];
  private activeNodes: ScheduledNode[] = [];
  private nextStartTime = 0;
  private minGenerationId = 0;
  private paused = true;
  private suspendRequested = false;
  private closed = false;
  private throttled = false;
  private audioBlocked = false;
  private synthesisComplete = false;
  private preparingRunway = false;
  private prebufferTargetSec = 0;
  private rebufferOnUnderrunSec = 0;
  private lastBufferingReported = false;
  private lastAudibleReported = false;
  private resumeInFlightCount = 0;
  private suspendInFlightCount = 0;
  private blockedTimer: ReturnType<typeof setTimeout> | null = null;
  private progressTimer: ReturnType<typeof setInterval> | null = null;
  private playedSamples = 0;
  private activeClauseId = -1;
  private lastReportedClauseId = -1;
  private lastReportedDrained = true;
  private highWaterSec: number;
  private lowWaterSec: number;
  private iosSilentUnlocked = false;
  private wasInterrupted = false;

  constructor(callbacks: AudioControllerCallbacks, options?: { isMobile?: boolean }) {
    this.callbacks = callbacks;
    const isMobile = options?.isMobile ?? isIOSWebKit();
    this.highWaterSec = isMobile ? 16 : 30;
    this.lowWaterSec = isMobile ? 8 : 15;
  }

  setMobileBudget(isMobile: boolean): void {
    this.highWaterSec = isMobile ? 16 : 30;
    this.lowWaterSec = isMobile ? 8 : 15;
    if (this.prebufferTargetSec > this.highWaterSec - 2) {
      this.prebufferTargetSec = Math.max(0, this.highWaterSec - 2);
    }
    this.updateThrottle();
  }

  /**
   * Configures the adaptive pre-buffer runway before audio begins (and optional
   * mini-runway on mid-document underrun). Always clamped strictly below highWaterSec
   * to prevent any deadlock with worker backpressure throttling.
   */
  setPrebufferTargetSec(targetSec: number, rebufferSec = 0): void {
    const safeCap = Math.max(0, this.highWaterSec - 2);
    const clampedTarget = Math.max(0, Math.min(safeCap, targetSec));
    const clampedRebuffer = Math.max(0, Math.min(safeCap, rebufferSec));
    this.prebufferTargetSec = clampedTarget;
    this.rebufferOnUnderrunSec = clampedRebuffer;

    if (this.synthesisComplete || clampedTarget <= 0 || this.bufferedSeconds >= clampedTarget) {
      if (this.preparingRunway) {
        this.preparingRunway = false;
        this.emitBufferingState(false);
        this.pumpSchedule();
        this.ensureProgressTimer();
      }
      return;
    }

    if (this.activeNodes.length === 0) {
      this.preparingRunway = true;
      this.setThrottled(false);
      this.emitBufferingState(true);
      this.emitAudibleState();
    }
  }

  markSynthesisComplete(): void {
    this.synthesisComplete = true;
    if (this.preparingRunway) {
      this.preparingRunway = false;
      this.emitBufferingState(false);
    }
    if (!this.paused && !this.closed && this.pendingChunks.length > 0) {
      const ctx = this.ensureContext();
      if (ctx && (ctx.state as string) === "running") {
        this.pumpSchedule();
        this.ensureProgressTimer();
      } else if (ctx) {
        if (this.resumeInFlightCount === 0) {
          this.resumeContext(ctx);
        }
        this.scheduleBlockedCheck();
      }
    }
  }

  private emitBufferingState(force: boolean): void {
    const buffering = this.preparingRunway && !this.paused && !this.synthesisComplete;
    if (!force && buffering === this.lastBufferingReported && !buffering) {
      return;
    }
    this.lastBufferingReported = buffering;
    this.callbacks.onBufferingChange?.({
      buffering,
      bufferedSec: this.bufferedSeconds,
      targetSec: this.prebufferTargetSec,
    });
  }

  private emitAudibleState(): void {
    const audible = this.isAudible;
    if (audible === this.lastAudibleReported) return;
    this.lastAudibleReported = audible;
    this.callbacks.onAudibleChange?.(audible);
  }

  get isAudible(): boolean {
    return (
      !this.closed &&
      !this.paused &&
      !this.preparingRunway &&
      !this.audioBlocked &&
      this.activeNodes.length > 0 &&
      (this.ctx?.state as string) === "running"
    );
  }

  /**
   * True when playable PCM is already staged locally and not gated by a runway wait,
   * so Speak/Resume can enter playing state without a spinner flash while AudioContext wakes.
   */
  get hasReadyBufferedAudio(): boolean {
    return !this.closed && !this.preparingRunway && (this.activeNodes.length > 0 || this.pendingChunks.length > 0);
  }

  /**
   * Number of distinct buffered clauses strictly ahead of the currently active clause.
   */
  get bufferedAheadClauseCount(): number {
    const ahead = new Set<number>();
    const floorId = this.activeClauseId;
    for (const node of this.activeNodes) {
      if (node.clauseId > floorId) ahead.add(node.clauseId);
    }
    for (const chunk of this.pendingChunks) {
      if (chunk.clauseId > floorId) ahead.add(chunk.clauseId);
    }
    return ahead.size;
  }

  get isDrained(): boolean {
    return this.activeNodes.length === 0 && this.pendingChunks.length === 0;
  }

  get isRunning(): boolean {
    return this.ctx?.state === "running";
  }

  get bufferedSeconds(): number {
    let sec = 0;
    for (const chunk of this.pendingChunks) {
      sec += chunk.durationSec;
    }
    const now = this.ctx?.currentTime ?? 0;
    for (const node of this.activeNodes) {
      sec += Math.max(0, node.endTime - Math.max(now, node.startTime));
    }
    return sec;
  }

  private get bufferedSamples(): number {
    let total = 0;
    for (const chunk of this.pendingChunks) {
      total += chunk.samples.length;
    }
    for (const node of this.activeNodes) {
      total += node.sampleCount;
    }
    return total;
  }

  private detachActiveNodes(): void {
    for (const node of this.activeNodes) {
      node.source.onended = null;
      try {
        node.source.stop();
      } catch {
        // Node may already have stopped.
      }
      try {
        node.source.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
    }
    this.activeNodes = [];
    this.nextStartTime = 0;
  }

  private ensureContext(): AudioContext | null {
    if (this.closed || typeof window === "undefined") return null;
    if (this.ctx && this.ctx.state !== "closed") {
      return this.ctx;
    }
    if (this.ctx) {
      this.ctx.onstatechange = null;
      this.detachActiveNodes();
      this.stopProgressTimer();
      this.updateThrottle();
      this.ctx = null;
    }
    const Ctor =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      this.callbacks.onError?.("Audio playback is not supported in this browser.");
      return null;
    }
    try {
      // Let the browser pick the device's native hardware sample rate (48/44.1 kHz).
      // Individual AudioBuffers carry 24000 Hz so the OS HAL resamples cleanly.
      const ctx = new Ctor();
      ctx.onstatechange = () => this.handleContextStateChange(ctx);
      this.ctx = ctx;
      this.nextStartTime = 0;
      return ctx;
    } catch (err) {
      console.error("[AudioStreamController] Failed to initialize AudioContext:", err);
      this.callbacks.onError?.("Unable to start audio playback on this device. Tap Speak to try again.");
      return null;
    }
  }

  private triggerIosSilentUnlock(): void {
    if (typeof document === "undefined" || !isIOSWebKit()) return;
    if (this.iosSilentUnlocked && !this.wasInterrupted) return;
    try {
      if (!this.silentAudioEl) {
        const el = document.createElement("audio");
        el.setAttribute("playsinline", "");
        el.setAttribute("x-webkit-airplay", "deny");
        el.preload = "auto";
        el.src = getSilentWavUri();
        this.silentAudioEl = el;
      }
      if (this.silentAudioEl.readyState > 0) {
        this.silentAudioEl.currentTime = 0;
      }
      const playPromise = this.silentAudioEl.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise.then(
          () => {
            this.iosSilentUnlocked = true;
          },
          () => {
            // Rejected (e.g. outside gesture); keep iosSilentUnlocked false so next tap retries.
          }
        );
      } else {
        this.iosSilentUnlocked = true;
      }
    } catch {
      // Best-effort iOS AVAudioSession unlock; Web Audio still proceeds.
    }
  }

  private playSilentWebAudioPulse(ctx: AudioContext): void {
    try {
      const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore unlock pulse errors when context is not yet writable.
    }
  }

  /**
   * Synchronously creates and unlocks Web Audio inside a user gesture handler.
   * Must contain zero awaits before creating/resuming the AudioContext so iOS
   * Safari and Chrome preserve the user-gesture activation token.
   */
  unlock(options?: { forPlayback?: boolean }): void {
    if (this.closed) return;
    const forPlayback = options?.forPlayback ?? false;
    const hasAudioSession = setPlaybackAudioSession();

    const wasClosedOrNew = !this.ctx || this.ctx.state === "closed";
    const ctx = this.ensureContext();
    if (!ctx) return;

    const state = ctx.state as string;
    const recoveringInterrupted = state === "interrupted" || this.wasInterrupted;

    if (forPlayback && (!hasAudioSession || recoveringInterrupted)) {
      this.triggerIosSilentUnlock();
    }

    if (wasClosedOrNew || recoveringInterrupted) {
      this.playSilentWebAudioPulse(ctx);
    }

    if (state !== "running" || this.suspendInFlightCount > 0) {
      this.resumeContext(ctx);
    } else {
      this.wasInterrupted = false;
      this.setAudioBlocked(false);
    }
  }

  private resumeContext(ctx: AudioContext): void {
    this.resumeInFlightCount++;
    ctx
      .resume()
      .then(() => {
        this.resumeInFlightCount = Math.max(0, this.resumeInFlightCount - 1);
        if (this.closed || this.ctx !== ctx) return;
        this.reconcileContextState(true);
      })
      .catch(() => {
        this.resumeInFlightCount = Math.max(0, this.resumeInFlightCount - 1);
        if (this.closed || this.ctx !== ctx) return;
        if (!this.paused && !this.isDrained) {
          this.setAudioBlocked(true);
        }
      });
  }

  private suspendContext(ctx: AudioContext): void {
    this.suspendInFlightCount++;
    ctx
      .suspend()
      .then(() => {
        this.suspendInFlightCount = Math.max(0, this.suspendInFlightCount - 1);
        if (this.closed || this.ctx !== ctx) return;
        this.reconcileContextState(false);
      })
      .catch(() => {
        this.suspendInFlightCount = Math.max(0, this.suspendInFlightCount - 1);
      });
  }

  private reconcileContextState(fromResume: boolean): void {
    if (this.closed || !this.ctx) return;
    const state = this.ctx.state as string;
    if (this.suspendRequested || this.paused) {
      if (this.suspendRequested && state === "running" && this.suspendInFlightCount === 0) {
        this.suspendContext(this.ctx);
      }
      this.setAudioBlocked(false);
      return;
    }
    if (state === "running") {
      this.wasInterrupted = false;
      this.setAudioBlocked(false);
      this.pumpSchedule();
      this.ensureProgressTimer();
    } else if (!fromResume && state === "suspended" && this.resumeInFlightCount === 0) {
      this.resumeContext(this.ctx);
      if (!this.isDrained) {
        this.scheduleBlockedCheck();
      }
    } else if (!this.isDrained) {
      this.scheduleBlockedCheck();
    }
  }

  private handleContextStateChange(ctx: AudioContext): void {
    if (this.closed || this.ctx !== ctx) return;
    const state = ctx.state as string;
    if (state === "interrupted") {
      this.wasInterrupted = true;
    }
    if (state === "running") {
      if (this.paused || this.suspendRequested) {
        this.setAudioBlocked(false);
        if (this.suspendRequested && this.suspendInFlightCount === 0) {
          this.suspendContext(ctx);
        }
        return;
      }
      this.wasInterrupted = false;
      this.setAudioBlocked(false);
      this.pumpSchedule();
      this.ensureProgressTimer();
      this.emitAudibleState();
    } else if (
      !this.paused &&
      !this.isDrained &&
      this.resumeInFlightCount === 0 &&
      this.suspendInFlightCount === 0
    ) {
      this.setAudioBlocked(true);
    }
    this.emitAudibleState();
  }

  private setAudioBlocked(blocked: boolean): void {
    if (blocked === false && this.blockedTimer !== null) {
      clearTimeout(this.blockedTimer);
      this.blockedTimer = null;
    }
    if (this.audioBlocked === blocked) return;
    this.audioBlocked = blocked;
    this.callbacks.onBlockedChange?.(blocked);
    this.emitAudibleState();
  }

  private scheduleBlockedCheck(): void {
    if (this.blockedTimer !== null || this.paused || this.closed) return;
    this.blockedTimer = setTimeout(() => {
      this.blockedTimer = null;
      if (this.closed || this.paused || this.isDrained) return;
      if (!this.ctx || (this.ctx.state as string) !== "running") {
        this.setAudioBlocked(true);
      }
    }, BLOCKED_GRACE_MS);
  }

  private setThrottled(next: boolean): void {
    if (this.throttled === next) return;
    this.throttled = next;
    this.callbacks.onThrottleChange?.(next);
  }

  private updateThrottle(): void {
    if (this.preparingRunway) {
      // Never throttle worker while waiting for the pre-buffer runway to fill.
      if (this.throttled) this.setThrottled(false);
      return;
    }
    const sec = this.bufferedSeconds;
    if (!this.throttled && sec >= this.highWaterSec) {
      this.setThrottled(true);
    } else if (this.throttled && sec <= this.lowWaterSec) {
      this.setThrottled(false);
    }
  }

  enqueueChunk(
    generationId: number,
    clauseId: number,
    samples: Float32Array,
    sampleRate = 24000
  ): void {
    if (this.closed || generationId < this.minGenerationId || samples.length === 0) {
      return;
    }

    this.pendingChunks.push({
      generationId,
      clauseId,
      samples,
      sampleRate,
      durationSec: samples.length / sampleRate,
    });
    this.lastReportedDrained = false;
    this.updateThrottle();

    if (this.paused) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    if ((ctx.state as string) === "running") {
      this.pumpSchedule();
      this.ensureProgressTimer();
    } else {
      if (this.resumeInFlightCount === 0) {
        this.resumeContext(ctx);
      }
      this.scheduleBlockedCheck();
    }
  }

  private pumpSchedule(): void {
    if (this.closed || this.paused || !this.ctx || (this.ctx.state as string) !== "running") {
      return;
    }
    if (this.preparingRunway && !this.synthesisComplete) {
      if (this.bufferedSeconds < this.prebufferTargetSec) {
        this.emitBufferingState(true);
        return;
      }
      this.preparingRunway = false;
      this.emitBufferingState(false);
    }
    const ctx = this.ctx;

    while (this.activeNodes.length < MAX_SCHEDULED_NODES && this.pendingChunks.length > 0) {
      const chunk = this.pendingChunks.shift()!;
      if (chunk.generationId < this.minGenerationId) continue;

      const audioBuffer = ctx.createBuffer(1, chunk.samples.length, chunk.sampleRate);
      audioBuffer.getChannelData(0).set(chunk.samples);

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);

      const now = ctx.currentTime;
      const startTime =
        this.activeNodes.length === 0
          ? Math.max(now + COLD_START_LEAD_SEC, this.nextStartTime)
          : Math.max(now + CHAIN_LEAD_SEC, this.nextStartTime);
      const endTime = startTime + audioBuffer.duration;

      const entry: ScheduledNode = {
        source,
        clauseId: chunk.clauseId,
        sampleCount: chunk.samples.length,
        startTime,
        endTime,
      };

      try {
        source.start(startTime);
      } catch (err) {
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors.
        }
        console.error("[AudioStreamController] Failed to schedule audio playback:", err);
        this.callbacks.onError?.("Audio playback was interrupted. Tap Speak to continue.");
        break;
      }

      this.activeNodes.push(entry);
      this.nextStartTime = endTime;

      source.onended = () => {
        const idx = this.activeNodes.indexOf(entry);
        if (idx >= 0) {
          this.activeNodes.splice(idx, 1);
        }
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors on already-detached nodes.
        }
        this.playedSamples += entry.sampleCount;
        // On mid-document underrun while synthesis is still running, keep AudioContext
        // running (never suspend on iOS!) and smoothly refill a mini-runway instead of stuttering.
        if (
          this.activeNodes.length === 0 &&
          this.pendingChunks.length === 0 &&
          !this.synthesisComplete &&
          !this.paused &&
          this.rebufferOnUnderrunSec > 0
        ) {
          this.preparingRunway = true;
          this.prebufferTargetSec = Math.min(
            this.rebufferOnUnderrunSec,
            Math.max(0, this.highWaterSec - 2)
          );
          this.nextStartTime = 0;
          this.emitBufferingState(true);
        }
        this.updateThrottle();
        this.pumpSchedule();
        this.emitAudibleState();
        this.emitProgress(true);
        if (this.isDrained) {
          this.stopProgressTimer();
        }
      };
    }

    this.updateThrottle();
    this.emitAudibleState();
    this.emitProgress(false);
  }

  private ensureProgressTimer(): void {
    if (this.progressTimer !== null || this.paused || this.closed || this.activeNodes.length === 0) {
      return;
    }
    this.progressTimer = setInterval(() => {
      if (this.closed || this.paused) {
        this.stopProgressTimer();
        return;
      }
      this.updateThrottle();
      this.emitProgress(false);
    }, PROGRESS_POLL_MS);
  }

  private stopProgressTimer(): void {
    if (this.progressTimer !== null) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private emitProgress(force: boolean): void {
    if (this.closed) return;
    const now = this.ctx?.currentTime ?? 0;
    let currentClauseId = this.activeClauseId;

    if (this.activeNodes.length > 0) {
      // While waiting for the initial 50ms lead-in, report the first scheduled clause
      // so the UI immediately highlights the clause about to speak.
      const match =
        this.activeNodes.find((n) => now >= n.startTime && now < n.endTime) ??
        this.activeNodes[0];
      currentClauseId = match.clauseId;
    }

    const drained = this.isDrained;
    this.activeClauseId = currentClauseId;

    if (
      !force &&
      currentClauseId === this.lastReportedClauseId &&
      drained === this.lastReportedDrained
    ) {
      return;
    }

    this.lastReportedClauseId = currentClauseId;
    this.lastReportedDrained = drained;
    this.callbacks.onProgress({
      activeClauseId: currentClauseId,
      playedSamples: this.playedSamples,
      bufferedSamples: this.bufferedSamples,
      drained,
    });
  }

  resume(): void {
    if (this.closed) return;
    this.paused = false;
    this.suspendRequested = false;
    this.unlock({ forPlayback: true });
    if (this.ctx && (this.ctx.state as string) === "running" && this.suspendInFlightCount === 0) {
      this.pumpSchedule();
      this.ensureProgressTimer();
      this.emitAudibleState();
    } else if (!this.isDrained) {
      this.scheduleBlockedCheck();
    }
  }

  pause(): void {
    if (this.closed) return;
    this.paused = true;
    this.suspendRequested = true;
    this.setAudioBlocked(false);
    this.emitBufferingState(false);
    this.emitAudibleState();
    this.stopProgressTimer();
    if (this.ctx && (this.ctx.state as string) === "running" && this.suspendInFlightCount === 0) {
      this.suspendContext(this.ctx);
    }
  }

  flush(nextMinGenerationId?: number): void {
    if (nextMinGenerationId !== undefined && nextMinGenerationId > this.minGenerationId) {
      this.minGenerationId = nextMinGenerationId;
    }
    this.stopProgressTimer();
    this.detachActiveNodes();
    this.pendingChunks = [];
    this.synthesisComplete = false;
    this.preparingRunway = false;
    this.prebufferTargetSec = 0;
    this.rebufferOnUnderrunSec = 0;
    this.activeClauseId = -1;
    this.lastReportedClauseId = -1;
    this.lastReportedDrained = true;
    this.emitBufferingState(false);
    this.emitAudibleState();
    this.setAudioBlocked(false);
    this.setThrottled(false);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.paused = true;
    this.suspendRequested = false;
    this.flush();
    if (this.blockedTimer !== null) {
      clearTimeout(this.blockedTimer);
      this.blockedTimer = null;
    }
    if (this.silentAudioEl) {
      try {
        this.silentAudioEl.pause();
        this.silentAudioEl.src = "";
      } catch {
        // Ignore cleanup errors.
      }
      this.silentAudioEl = null;
    }
    if (this.ctx) {
      this.ctx.onstatechange = null;
      await this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
