import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioStreamController, type AudioBufferingState, type AudioProgressSnapshot } from "../src/audio/controller";
import { polishClausePcm } from "../src/audio/stitch";

class MockAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly duration: number;
  readonly channelData: Float32Array;

  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.channelData = new Float32Array(length);
  }

  getChannelData(): Float32Array {
    return this.channelData;
  }
}

class MockBufferSource {
  buffer: MockAudioBuffer | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stopped = false;
  disconnected = false;

  connect = vi.fn();
  disconnect = vi.fn(() => {
    this.disconnected = true;
  });
  start = vi.fn((when = 0) => {
    this.startedAt = when;
  });
  stop = vi.fn(() => {
    this.stopped = true;
  });
}

class MockAudioContext {
  state: string = "suspended";
  sampleRate = 48000;
  currentTime = 0;
  destination = {};
  onstatechange: (() => void) | null = null;
  createdBuffers: MockAudioBuffer[] = [];
  createdSources: MockBufferSource[] = [];
  blockResume = false;

  resume = vi.fn(async () => {
    if (this.blockResume) {
      throw new DOMException("Autoplay blocked", "NotAllowedError");
    }
    this.state = "running";
    this.onstatechange?.();
  });

  suspend = vi.fn(async () => {
    this.state = "suspended";
    this.onstatechange?.();
  });

  close = vi.fn(async () => {
    this.state = "closed";
  });

  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
    const buf = new MockAudioBuffer(channels, length, sampleRate);
    this.createdBuffers.push(buf);
    return buf as unknown as AudioBuffer;
  }

  createBufferSource(): AudioBufferSourceNode {
    const src = new MockBufferSource();
    this.createdSources.push(src);
    return src as unknown as AudioBufferSourceNode;
  }
}

describe("AudioStreamController (universal native-rate gapless playback & iOS unlock)", () => {
  let activeCtx: MockAudioContext | null = null;
  let audioSession: { type: string };
  let playedAudioElements: Array<{ src: string; playCalls: number }>;

  beforeEach(() => {
    vi.useFakeTimers();
    activeCtx = null;
    audioSession = { type: "ambient" };
    playedAudioElements = [];

    const Ctor = vi.fn(() => {
      activeCtx = new MockAudioContext();
      return activeCtx;
    });

    vi.stubGlobal("window", {
      AudioContext: Ctor,
    });
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      maxTouchPoints: 5,
      audioSession,
    });
    vi.stubGlobal("document", {
      createElement: vi.fn((tag: string) => {
        if (tag === "audio") {
          const rec = { src: "", playCalls: 0 };
          playedAudioElements.push(rec);
          return {
            currentTime: 0,
            preload: "",
            set src(v: string) {
              rec.src = v;
            },
            get src() {
              return rec.src;
            },
            setAttribute: vi.fn(),
            play: vi.fn(() => {
              rec.playCalls++;
              return Promise.resolve();
            }),
            pause: vi.fn(),
          };
        }
        return {};
      }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("lazily constructs a native-rate AudioContext on unlock(), sets audioSession=playback, and recovers from iOS interrupted state", async () => {
    const ctrl = new AudioStreamController({ onProgress: () => {} });

    // No AudioContext constructed on instantiation (prevents pre-gesture mobile lock)
    expect(activeCtx).toBeNull();
    expect(ctrl.isDrained).toBe(true);

    ctrl.unlock({ forPlayback: true });
    expect(activeCtx).not.toBeNull();
    expect(activeCtx!.sampleRate).toBe(48000);
    expect(audioSession.type).toBe("playback");
    // 1-sample silent Web Audio unlock pulse played immediately
    expect(activeCtx!.createdSources.length).toBe(1);
    expect(activeCtx!.createdBuffers[0].length).toBe(1);
    await Promise.resolve();
    expect(ctrl.isRunning).toBe(true);

    // Simulate iOS phone call / app switch transitioning AudioContext to "interrupted"
    activeCtx!.state = "interrupted";
    activeCtx!.onstatechange?.();
    ctrl.unlock({ forPlayback: true });
    expect(activeCtx!.resume).toHaveBeenCalledTimes(2);
    // Recovering from iOS interrupted triggers the silent <audio> playback-session unlock
    expect(playedAudioElements.length).toBe(1);
    expect(playedAudioElements[0].src.startsWith("data:audio/wav;base64,")).toBe(true);
    expect(playedAudioElements[0].playCalls).toBe(1);
    await ctrl.close();
  });

  it("chains 24 kHz buffers gaplessly, refills rolling window + releases backpressure on onended/timer, and rejects stale generations", async () => {
    const progress: AudioProgressSnapshot[] = [];
    const throttles: boolean[] = [];
    const ctrl = new AudioStreamController(
      {
        onProgress: (s) => progress.push(s),
        onThrottleChange: (t) => throttles.push(t),
      },
      { isMobile: true }
    );

    ctrl.resume();
    await Promise.resolve();

    // Enqueue 6 chunks of 3 seconds each (18s > 15s mobile high-water)
    const threeSec = new Float32Array(24000 * 3).fill(0.25);
    for (let i = 0; i < 6; i++) {
      ctrl.enqueueChunk(1, i, threeSec.slice(), 24000);
    }

    // Backpressure triggered at >=15s; rolling window caps scheduled nodes at 4 (+ 1 unlock pulse = 5)
    expect(throttles).toEqual([true]);
    expect(activeCtx!.createdSources.length).toBe(5);
    expect(ctrl.isDrained).toBe(false);

    const s0 = activeCtx!.createdSources[1];
    const s1 = activeCtx!.createdSources[2];
    expect(s0.buffer!.sampleRate).toBe(24000);
    expect(s0.startedAt).toBeCloseTo(0.05, 5);
    expect(s1.startedAt).toBeCloseTo(3.05, 5);

    // Advancing currentTime triggers PROGRESS_POLL_MS clause progression
    activeCtx!.currentTime = 3.5;
    vi.advanceTimersByTime(100);
    expect(progress.at(-1)?.activeClauseId).toBe(1);

    // Finishing chunks via onended refills rolling window from pendingChunks and releases throttle <= 8s
    s0.onended?.();
    expect(activeCtx!.createdSources.length).toBe(6); // refilled 5th speech chunk
    s1.onended?.();
    expect(activeCtx!.createdSources.length).toBe(7); // refilled 6th speech chunk
    activeCtx!.currentTime = 11.0;
    vi.advanceTimersByTime(100);
    expect(throttles).toEqual([true, false]);

    // Stale generation chunks are dropped after flush(2)
    ctrl.flush(2);
    expect(ctrl.isDrained).toBe(true);

    ctrl.enqueueChunk(1, 99, threeSec.slice(), 24000);
    expect(ctrl.isDrained).toBe(true); // gen 1 < minGen 2 dropped

    ctrl.enqueueChunk(2, 10, new Float32Array(24000).fill(0.2), 24000);
    expect(ctrl.isDrained).toBe(false);
    const sNext = activeCtx!.createdSources.at(-1)!;
    sNext.onended?.();
    expect(ctrl.isDrained).toBe(true);
    expect(progress.at(-1)).toMatchObject({ activeClauseId: 10, drained: true });

    await ctrl.close();
  });

  it("handles fast Pause->Resume race, re-suspends paused audio after iOS interruption, and fires BLOCKED_GRACE_MS when Safari stays suspended", async () => {
    const blockedEvents: boolean[] = [];
    const ctrl = new AudioStreamController({
      onProgress: () => {},
      onBlockedChange: (b) => blockedEvents.push(b),
    });

    ctrl.resume();
    await Promise.resolve();
    ctrl.enqueueChunk(1, 0, new Float32Array(24000).fill(0.3), 24000);

    // Fast Pause -> Resume while suspend() is still pending
    let resolveSuspend!: () => void;
    activeCtx!.suspend = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolveSuspend = () => {
            activeCtx!.state = "suspended";
            activeCtx!.onstatechange?.();
            res();
          };
        })
    );
    ctrl.pause();
    ctrl.resume(); // user tapped Resume before suspend() resolved!
    resolveSuspend();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctrl.isRunning).toBe(true);

    // Pause while iOS is interrupted -> when OS returns state to "running", immediately re-suspend
    activeCtx!.suspend = vi.fn(async () => {
      activeCtx!.state = "suspended";
    });
    activeCtx!.state = "interrupted";
    activeCtx!.onstatechange?.();
    ctrl.pause();
    activeCtx!.state = "running";
    activeCtx!.onstatechange?.();
    expect(activeCtx!.suspend).toHaveBeenCalledTimes(1);

    // Silent autoplay block: resume() resolves without throwing, yet state stays "suspended" -> grace timer triggers blocked
    blockedEvents.length = 0;
    activeCtx!.resume = vi.fn(async () => {
      // stays suspended
    });
    activeCtx!.state = "suspended";
    ctrl.resume();
    await Promise.resolve();
    expect(blockedEvents).toEqual([]);
    vi.advanceTimersByTime(400);
    expect(blockedEvents).toEqual([true]);

    await ctrl.close();
  });

  it("holds chunks while paused or suspended, reconciles rapid pause/resume, and reports audioBlocked if autoplay refuses", async () => {
    const blockedEvents: boolean[] = [];
    const ctrl = new AudioStreamController({
      onProgress: () => {},
      onBlockedChange: (b) => blockedEvents.push(b),
    });

    // Chunks arriving while paused stay in pendingChunks (not drained, not scheduled)
    ctrl.enqueueChunk(1, 0, new Float32Array(12000).fill(0.3), 24000);
    expect(ctrl.isDrained).toBe(false);
    expect(activeCtx).toBeNull();

    // Autoplay refusal surfaces audioBlocked without losing pending chunks
    ctrl.unlock({ forPlayback: true });
    activeCtx!.blockResume = true;
    activeCtx!.state = "suspended";
    ctrl.resume();
    await Promise.resolve();
    await Promise.resolve();
    expect(blockedEvents).toEqual([true]);
    expect(ctrl.isDrained).toBe(false);

    // User taps unmute -> autoplay allowed -> blocked clears & pending chunk schedules immediately
    activeCtx!.blockResume = false;
    ctrl.resume();
    await Promise.resolve();
    expect(blockedEvents).toEqual([true, false]);
    // 1 unlock pulse + 1 scheduled speech chunk = 2
    expect(activeCtx!.createdSources.length).toBe(2);

    // Pause suspends hardware context; rapid resume recovers cleanly
    ctrl.pause();
    expect(activeCtx!.suspend).toHaveBeenCalledTimes(1);
    ctrl.resume();
    await Promise.resolve();
    expect(ctrl.isRunning).toBe(true);

    await ctrl.close();
  });

  it("holds chunks during adaptive pre-buffer runway without deadlocking backpressure, releases on target or markSynthesisComplete, and refills on underrun without suspending AudioContext", async () => {
    const bufferingStates: AudioBufferingState[] = [];
    const throttles: boolean[] = [];
    const ctrl = new AudioStreamController(
      {
        onProgress: () => {},
        onBufferingChange: (s) => bufferingStates.push(s),
        onThrottleChange: (t) => throttles.push(t),
      },
      { isMobile: true }
    );

    ctrl.resume();
    await Promise.resolve();

    // Even if caller requests a target >= highWaterSec (16s), it clamps below highWaterSec and NEVER throttles during runway!
    ctrl.setPrebufferTargetSec(20, 5);
    expect(bufferingStates.at(-1)?.buffering).toBe(true);

    // Enqueue 4s (below clamped 14s target) -> held in pendingChunks, 0 speech sources scheduled yet (+1 unlock pulse)
    ctrl.enqueueChunk(1, 0, new Float32Array(24000 * 4).fill(0.25), 24000);
    expect(activeCtx!.createdSources.length).toBe(1);
    expect(throttles).toEqual([]);

    // Lower target to 6s and add 3s more -> reaches 7s >= 6s -> releases runway & schedules both chunks gaplessly!
    ctrl.setPrebufferTargetSec(6, 5);
    ctrl.enqueueChunk(1, 1, new Float32Array(24000 * 3).fill(0.25), 24000);
    expect(bufferingStates.at(-1)?.buffering).toBe(false);
    expect(activeCtx!.createdSources.length).toBe(3); // 1 unlock + 2 speech chunks

    // Mid-document underrun (both nodes finish before markSynthesisComplete): keeps AudioContext running & re-arms mini-runway
    const s0 = activeCtx!.createdSources[1];
    const s1 = activeCtx!.createdSources[2];
    s0.onended?.();
    s1.onended?.();
    expect(activeCtx!.suspend).not.toHaveBeenCalled();
    expect(bufferingStates.at(-1)?.buffering).toBe(true);

    // Final short 2s chunk arrives + markSynthesisComplete() releases mini-runway immediately
    ctrl.enqueueChunk(1, 2, new Float32Array(24000 * 2).fill(0.25), 24000);
    expect(activeCtx!.createdSources.length).toBe(3); // still waiting for 5s mini-runway
    ctrl.pause();
    expect(bufferingStates.at(-1)?.buffering).toBe(false);
    ctrl.resume();
    await Promise.resolve();
    ctrl.markSynthesisComplete();
    expect(bufferingStates.at(-1)?.buffering).toBe(false);
    expect(activeCtx!.createdSources.length).toBe(4); // immediately scheduled!

    await ctrl.close();
  });

  it("polishClausePcm trims Kokoro dead air safely, applies zero-endpoint cosine fades, and scales breath pauses with speed", () => {
    const sr = 24000;
    // 300ms leading silence + 200ms 440Hz tone + 300ms trailing silence
    const raw = new Float32Array(Math.round(sr * 0.8));
    const toneStart = Math.round(sr * 0.3);
    const toneEnd = Math.round(sr * 0.5);
    for (let i = toneStart; i < toneEnd; i++) {
      raw[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }

    const sentence1x = polishClausePcm(raw, sr, "sentence", 1.0, false);
    const sentence2x = polishClausePcm(raw, sr, "sentence", 2.0, false);
    const para1x = polishClausePcm(raw, sr, "paragraph", 1.0, false);
    const finalClause = polishClausePcm(raw, sr, "paragraph", 1.0, true);

    // Dead air trimmed significantly compared to original 800ms
    expect(sentence1x.speechDurationSec).toBeLessThan(0.35);
    expect(sentence1x.speechDurationSec).toBeGreaterThan(0.2);
    // Raised-cosine fade guarantees click-free zero start AND end endpoints
    expect(Math.abs(sentence1x.pcm[0])).toBeLessThan(1e-6);
    expect(Math.abs(finalClause.pcm[finalClause.pcm.length - 1])).toBeLessThan(1e-6);
    // Paragraph pause > sentence pause > faster speed pause > final clause (0 pad)
    expect(para1x.pcm.length).toBeGreaterThan(sentence1x.pcm.length);
    expect(sentence1x.pcm.length).toBeGreaterThan(sentence2x.pcm.length);
    expect(sentence2x.pcm.length).toBeGreaterThan(finalClause.pcm.length);

    // All-quiet chunk never returns empty
    const quiet = new Float32Array(1000).fill(0.0001);
    const quietRes = polishClausePcm(quiet, sr, "clause", 1.0, true);
    expect(quietRes.pcm.length).toBe(1000);
  });

  it("tracks true audible state, ready buffered audio, and bufferedAheadClauseCount across buffering, pause lookahead, and underrun", async () => {
    const audibleEvents: boolean[] = [];
    const ctrl = new AudioStreamController(
      {
        onProgress: () => {},
        onAudibleChange: (audible) => audibleEvents.push(audible),
      },
      { isMobile: false }
    );

    expect(ctrl.isAudible).toBe(false);
    expect(ctrl.hasReadyBufferedAudio).toBe(false);
    expect(ctrl.bufferedAheadClauseCount).toBe(0);

    ctrl.resume();
    await Promise.resolve();
    // Before any audio chunk arrives, controller is NOT audible!
    expect(ctrl.isAudible).toBe(false);
    expect(ctrl.hasReadyBufferedAudio).toBe(false);

    // Enqueue clause 0 -> schedules immediately -> becomes audible!
    ctrl.enqueueChunk(1, 0, new Float32Array(24000 * 2).fill(0.25), 24000);
    expect(ctrl.isAudible).toBe(true);
    expect(ctrl.hasReadyBufferedAudio).toBe(true);
    expect(audibleEvents).toEqual([true]);

    // Pause -> no longer audible, and lookahead chunks enqueued while paused increase bufferedAheadClauseCount
    ctrl.pause();
    expect(ctrl.isAudible).toBe(false);
    expect(audibleEvents).toEqual([true, false]);

    ctrl.enqueueChunk(1, 1, new Float32Array(24000 * 2).fill(0.25), 24000);
    ctrl.enqueueChunk(1, 2, new Float32Array(24000 * 2).fill(0.25), 24000);
    expect(ctrl.bufferedAheadClauseCount).toBe(2);
    expect(ctrl.hasReadyBufferedAudio).toBe(true);

    // Resume -> immediately audible again without buffering stall
    ctrl.resume();
    await Promise.resolve();
    expect(ctrl.isAudible).toBe(true);
    expect(audibleEvents).toEqual([true, false, true]);

    // Drain all nodes before markSynthesisComplete (mid-document underrun) -> drops audible back to false
    for (const s of activeCtx!.createdSources.slice(1)) {
      s.onended?.();
    }
    expect(ctrl.isAudible).toBe(false);
    expect(audibleEvents.at(-1)).toBe(false);

    // Pre-buffer runway holds chunks: neither audible nor ready-buffered until runway fills
    ctrl.setPrebufferTargetSec(6, 4);
    ctrl.enqueueChunk(1, 3, new Float32Array(24000 * 2).fill(0.25), 24000);
    expect(ctrl.isAudible).toBe(false);
    expect(ctrl.hasReadyBufferedAudio).toBe(false);

    // Releasing runway with suspended AudioContext: hasReadyBufferedAudio is true while resume wakes,
    // and audioBlocked clears audible cleanly.
    activeCtx!.state = "suspended";
    activeCtx!.resume.mockImplementation(() => new Promise<void>(() => {}));
    ctrl.setPrebufferTargetSec(0, 0);
    expect(ctrl.hasReadyBufferedAudio).toBe(true);
    expect(ctrl.isAudible).toBe(false);

    await ctrl.close();
  });
});
