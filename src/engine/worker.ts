import { polishClausePcm } from "../audio/stitch";
import { BrowserG2PManager } from "../g2p";
import {
  countWords,
  estimateDurationSeconds,
  splitIntoClauses,
  splitTextOnSafeBoundary,
  type ClauseBreakKind,
  type DocumentClause,
} from "../g2p/segmenter";
import type { LanguageCode, PrimaryLanguage } from "../g2p/vocab";
import { OpfsWorkspace } from "../storage/opfs";
import { assembleWavBlob, float32ToInt16Pcm } from "../storage/wav";
import {
  DEFAULT_HF_MODEL_BASE_URL,
  KOKORO_SAMPLE_RATE,
  KokoroOnnxEngine,
  MIN_VOICE_BYTES,
  WASM_Q8_MODEL_SPEC,
  selectModelSpec,
  type KokoroModelSpec,
} from "./kokoro-onnx";
import { probeDeviceCapabilities, type DeviceCapabilityProfile, type ExecutionTier } from "./probe";
import { ClausePriorityScheduler } from "./scheduler";
import { assertValidVoiceId, getVoiceById } from "./voices";

export type WorkerInboundMessage =
  | { type: "init"; modelBaseUrl: string; maxTouchPoints?: number }
  | { type: "load-engine"; language: PrimaryLanguage; voiceId: string; modelBaseUrl?: string }
  | { type: "cancel-load" }
  | { type: "switch-language"; language: PrimaryLanguage; voiceId: string; generationId: number }
  | {
      type: "speak";
      text: string;
      language: PrimaryLanguage;
      voiceId: string;
      speed: number;
      startParagraph?: number;
      generationId: number;
      speculativeKey?: string;
      skipCachedClauseIds?: number[];
    }
  | {
      type: "prebuffer-head";
      key: string;
      text: string;
      language: PrimaryLanguage;
      voiceId: string;
      speed: number;
    }
  | { type: "cancel-prebuffer" }
  | { type: "visibility-change"; hidden: boolean }
  | { type: "jump-paragraph"; paragraphIndex: number; generationId: number }
  | { type: "jump-clause"; clauseIndex: number; generationId: number }
  | {
      type: "update-voice-speed";
      voiceId: string;
      speed: number;
      startClauseIndex?: number;
      resumePlayback: boolean;
      generationId: number;
    }
  | {
      type: "pause";
      bufferedAheadCount?: number;
      suppressLookahead?: boolean;
      generationId?: number;
    }
  | { type: "resume"; generationId?: number }
  | { type: "synthesis-throttle"; paused: boolean }
  | { type: "stop-for-edit"; invalidateAudio: boolean; generationId?: number }
  | {
      type: "export-wav";
      exportId: number;
      text?: string;
      language?: PrimaryLanguage;
      voiceId?: string;
      speed?: number;
    };

export type WorkerOutboundMessage =
  | {
      type: "ready-probe";
      profile: DeviceCapabilityProfile;
      opfsPersistent: boolean;
      opfsReason: string | null;
      modelCachedInOpfs: boolean;
    }
  | { type: "load-progress"; phase: string; percent: number }
  | {
      type: "engine-loaded";
      language: PrimaryLanguage;
      voiceId: string;
      gpuMemoryMb: number;
      backendUsed: ExecutionTier;
      profile?: DeviceCapabilityProfile;
    }
  | { type: "load-error"; message: string; duringLanguageSwitch?: PrimaryLanguage }
  | { type: "synthesis-error"; message: string }
  | { type: "opfs-degraded"; reason: string }
  | { type: "clauses-ready"; clauses: DocumentClause[]; generationId?: number }
  | {
      type: "runway-target";
      generationId: number;
      targetSec: number;
      rebufferSec: number;
    }
  | {
      type: "audio-chunk";
      generationId: number;
      clauseId: number;
      samples: Float32Array;
      sampleRate: number;
    }
  | {
      type: "prebuffer-chunk";
      key: string;
      clauseId: number;
      clauses: DocumentClause[];
      samples: Float32Array;
      sampleRate: number;
      speechDurationSec: number;
      computeMs: number;
      backendUsed: ExecutionTier;
    }
  | { type: "audio-flush"; generationId: number }
  | {
      type: "clause-synthesized";
      generationId: number;
      clauseId: number;
      ttfaMs?: number;
      rtf: number;
      gpuMemoryMb: number;
      bufferingCpu: boolean;
      backendUsed: ExecutionTier;
    }
  | { type: "playback-complete"; generationId: number }
  | { type: "export-progress"; exportId: number; completed: number; total: number }
  | { type: "export-ready"; exportId: number; blob: Blob; filename: string }
  | { type: "export-error"; exportId: number; message: string };

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

const opfs = new OpfsWorkspace();
const g2p = new BrowserG2PManager(opfs);

const MIN_MODEL_BYTES = 10_000_000;

let modelBaseUrl = DEFAULT_HF_MODEL_BASE_URL;
let profile: DeviceCapabilityProfile | null = null;
let selectedSpec: KokoroModelSpec = WASM_Q8_MODEL_SPEC;
let engine: KokoroOnnxEngine | null = null;
let activeVoicePack: Float32Array | null = null;
let loadedVoiceId: string | null = null;
let activeLanguage: PrimaryLanguage = "en";
let activeVoiceId = "af_heart";
let activeSpeed = 1.0;
let scheduler: ClausePriorityScheduler | null = null;
let initPromise: Promise<void> | null = null;
let loadAbort: AbortController | null = null;
let currentLoadGeneration = 0;
let canceledLoadGen = -1;
let switchAbort: AbortController | null = null;
let currentSwitchGeneration = 0;
let isPaused = true;
let lastControlPaused = true;
let isTabHidden = false;
let pauseLookaheadRemaining = 0;
let pauseControlSeq = 0;
let activeMutationCount = 0;
let isThrottled = false;
let isExportingWav = false;
let userPausedDuringExport = false;
let resumeRequestedDuringExport = false;
let pauseResumeResolver: (() => void) | null = null;
let activeLoopPromise: Promise<void> | null = null;
let currentLoopToken = 0;
let runningLoopToken = -1;
let currentPlaybackGen = 0;
let currentClauses: DocumentClause[] = [];
let firstAudioStartTs = 0;
let sentFirstAudio = false;
let opfsDegradedReported = false;
let lastMeasuredRtf: number | null = null;
let messageQueue: Promise<void> = Promise.resolve();

interface CachedSpeculativeClause {
  clauseId: number;
  pcm: Float32Array;
  sampleRate: number;
  speechDurationSec: number;
  computeMs: number;
  backendUsed: ExecutionTier;
}

let speculativeToken = 0;
let speculativeStopAfterClause = false;
let speculativeKey: string | null = null;
let speculativeClauses: DocumentClause[] = [];
let speculativeCache = new Map<number, CachedSpeculativeClause>();
let speculativeLoopPromise: Promise<void> | null = null;
let speculativeInFlight: {
  key: string;
  clauseId: number;
  promise: Promise<CachedSpeculativeClause | null>;
} | null = null;

function isFastBackendForHeadStart(): boolean {
  if (!engine || profile?.isMobile) return false;
  return engine.backendUsed !== "wasm-simd" || (lastMeasuredRtf !== null && lastMeasuredRtf >= 1.08);
}

function cancelSpeculativePrebuffer(clearCache = true): void {
  speculativeToken++;
  speculativeStopAfterClause = false;
  if (clearCache) {
    speculativeKey = null;
    speculativeClauses = [];
    speculativeCache.clear();
  }
}

async function stopSpeculativePrebuffer(clearCache = true): Promise<void> {
  cancelSpeculativePrebuffer(clearCache);
  if (speculativeLoopPromise) {
    await speculativeLoopPromise.catch(() => {});
  }
}

function wakePauseWaiter(): void {
  const resolve = pauseResumeResolver;
  pauseResumeResolver = null;
  resolve?.();
}

function yieldToWorkerMessageQueue(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function post(msg: WorkerOutboundMessage): void {
  ctx.postMessage(msg);
}

function toFriendlyRuntimeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/network|fetch|offline|HTTP|timeout|download|voice/i.test(raw)) {
    return "Couldn't reach the studio voice right now. Check your connection and try again.";
  }
  return "Speech playback paused unexpectedly. Tap Speak to continue.";
}

function reportOpfsDegradedIfNeeded(): void {
  if (!opfs.isPersistent && !opfsDegradedReported) {
    opfsDegradedReported = true;
    if (opfs.unavailableReason) {
      console.warn("[KokoroWorker] Persistent storage restricted:", opfs.unavailableReason);
    }
    post({
      type: "opfs-degraded",
      reason: "Private browsing restricts file saving; live playback continues normally.",
    });
  }
}

async function stopActiveSynthesisLoop(): Promise<void> {
  currentLoopToken++;
  wakePauseWaiter();
  if (activeLoopPromise) {
    await activeLoopPromise.catch(() => {});
  }
}

function scheduleSynthesisLoop(playbackGen: number): void {
  cancelSpeculativePrebuffer(false);
  const token = ++currentLoopToken;
  const prev = Promise.all([
    (activeLoopPromise ?? Promise.resolve()).catch(() => {}),
    (speculativeLoopPromise ?? Promise.resolve()).catch(() => {}),
  ]);
  runningLoopToken = token;
  const next = prev.then(async () => {
    if (token !== currentLoopToken) return;
    try {
      await runSynthesisLoop(token, playbackGen);
    } catch (err) {
      console.error("[KokoroWorker] Synthesis loop error:", err);
      post({ type: "audio-flush", generationId: playbackGen });
      post({
        type: "synthesis-error",
        message: toFriendlyRuntimeError(err),
      });
    } finally {
      if (runningLoopToken === token) {
        runningLoopToken = -1;
      }
    }
  });
  activeLoopPromise = next;
}

function sanitizeModelBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl || DEFAULT_HF_MODEL_BASE_URL).trim();
  const origin =
    typeof self !== "undefined" && self.location?.origin && self.location.origin !== "null"
      ? self.location.origin
      : "https://huggingface.co";
  const parsed = new URL(raw, origin);
  const isLocalHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (parsed.protocol !== "https:" && !isLocalHttp) {
    throw new Error(`Unsupported model base URL protocol: ${parsed.protocol}`);
  }
  return parsed.href.replace(/\/+$/, "");
}

function buildCpuFallbackProfile(base: DeviceCapabilityProfile): DeviceCapabilityProfile {
  return {
    ...base,
    tier: "wasm-simd",
    adapterName: "WASM SIMD CPU",
    hasShaderF16: false,
    footerLabel: "Local CPU fallback",
  };
}

async function handleInit(baseUrl: string, maxTouchPoints?: number): Promise<void> {
  modelBaseUrl = sanitizeModelBaseUrl(baseUrl);

  if (initPromise) {
    await initPromise;
    return;
  }

  initPromise = (async () => {
    const [, probed] = await Promise.all([
      opfs.init(),
      probeDeviceCapabilities(
        maxTouchPoints !== undefined ? { maxTouchPoints } : undefined
      ),
    ]);
    profile = probed.profile;
    probed.device?.destroy?.();
    selectedSpec = selectModelSpec(profile);
    scheduler = new ClausePriorityScheduler(profile.tier, profile.lookaheadClauses);

    const [primaryCached, fallbackCached] = await Promise.all([
      opfs.hasCacheEntry(selectedSpec.opfsKey, MIN_MODEL_BYTES),
      selectedSpec.opfsKey !== WASM_Q8_MODEL_SPEC.opfsKey
        ? opfs.hasCacheEntry(WASM_Q8_MODEL_SPEC.opfsKey, MIN_MODEL_BYTES)
        : Promise.resolve(false),
    ]);

    if (!primaryCached && fallbackCached) {
      selectedSpec = WASM_Q8_MODEL_SPEC;
      profile = buildCpuFallbackProfile(profile);
      scheduler = new ClausePriorityScheduler("wasm-simd", profile.lookaheadClauses);
    }

    post({
      type: "ready-probe",
      profile,
      opfsPersistent: opfs.isPersistent,
      opfsReason: opfs.unavailableReason,
      modelCachedInOpfs: primaryCached || fallbackCached,
    });
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  await initPromise;
}

function studioPhaseForPercent(pct: number): string {
  if (pct < 45) return "Preparing studio voice";
  if (pct < 80) return "Tuning voice acoustics";
  if (pct < 94) return "Encoding neural voice";
  return "Finalizing studio voice";
}

function toFriendlyLoadError(err: unknown): string {
  console.error("[KokoroWorker] Voice preparation error:", err);
  if (err instanceof Error && err.message.startsWith("Unsupported voice")) {
    return "Selected voice is unavailable. Please try another voice.";
  }
  return "Unable to prepare studio voice. Check your connection and try again.";
}

async function fetchWithProgress(
  url: string,
  signal: AbortSignal | undefined,
  fallbackTotal: number,
  loadGen?: number
): Promise<Uint8Array> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    throw new Error(`Unexpected HTML response at ${url}`);
  }

  const contentLength = Number(res.headers.get("content-length"));
  const hasKnownLength = Number.isInteger(contentLength) && contentLength > 0;
  const total = hasKnownLength ? contentLength : fallbackTotal;
  const emitProgress = (rawPct: number) => {
    if (loadGen !== undefined && loadGen !== currentLoadGeneration) return;
    // Map transfer progress cleanly into 4..84% of overall studio preparation.
    const scaled = Math.min(84, Math.max(4, Math.round(4 + rawPct * 0.8)));
    post({ type: "load-progress", phase: studioPhaseForPercent(scaled), percent: scaled });
  };

  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    emitProgress(100);
    return bytes;
  }

  const reader = res.body.getReader();
  let preallocated: Uint8Array | null = hasKnownLength ? new Uint8Array(contentLength) : null;
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastPercent = -1;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (preallocated !== null) {
      if (loaded + value.byteLength <= preallocated.byteLength) {
        preallocated.set(value, loaded);
      } else {
        chunks.push(preallocated.subarray(0, loaded), value);
        preallocated = null;
      }
    } else {
      chunks.push(value);
    }
    loaded += value.byteLength;
    const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 50;
    if (pct !== lastPercent) {
      lastPercent = pct;
      emitProgress(pct);
    }
  }

  if (preallocated !== null) {
    if (hasKnownLength && !res.headers.get("content-encoding") && loaded < contentLength) {
      throw new Error(`Incomplete transfer for ${url} (${loaded} of ${contentLength} bytes)`);
    }
    emitProgress(100);
    return loaded === preallocated.byteLength ? preallocated : preallocated.subarray(0, loaded);
  }

  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  chunks.length = 0;
  emitProgress(100);
  return out;
}

async function ensureVoicePackLoaded(voiceId: string, signal?: AbortSignal): Promise<Float32Array> {
  const validVoiceId = assertValidVoiceId(voiceId);
  if (activeVoicePack && loadedVoiceId === validVoiceId) {
    return activeVoicePack;
  }

  const cacheKey = `voice_f32_${validVoiceId}.bin`;
  const cached = await opfs.get(cacheKey);
  if (cached && cached.byteLength >= MIN_VOICE_BYTES && cached.byteLength % 4 === 0) {
    activeVoicePack =
      cached.byteOffset % 4 === 0
        ? new Float32Array(cached.buffer, cached.byteOffset, cached.byteLength / 4)
        : new Float32Array(cached.slice().buffer);
    loadedVoiceId = validVoiceId;
    return activeVoicePack;
  }

  const voiceUrl = `${modelBaseUrl}/voices/${validVoiceId}.bin`;
  const res = await fetch(voiceUrl, { signal });
  if (!res.ok) {
    throw new Error(`Failed to download voice "${validVoiceId}" (HTTP ${res.status})`);
  }
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.byteLength < MIN_VOICE_BYTES || bytes.byteLength % 4 !== 0) {
    throw new Error(`Invalid voice pack "${validVoiceId}" (${bytes.byteLength} bytes)`);
  }

  await opfs.set(cacheKey, bytes);
  reportOpfsDegradedIfNeeded();
  activeVoicePack = new Float32Array(buf);
  loadedVoiceId = validVoiceId;
  return activeVoicePack;
}

async function loadModelBytesForSpec(
  spec: KokoroModelSpec,
  signal: AbortSignal,
  loadGen: number
): Promise<{ bytes: Uint8Array; fromCache: boolean }> {
  const cached = await opfs.get(spec.opfsKey);
  if (cached && cached.byteLength >= MIN_MODEL_BYTES) {
    if (loadGen === currentLoadGeneration) {
      post({ type: "load-progress", phase: "Encoding neural voice", percent: 82 });
    }
    return { bytes: cached, fromCache: true };
  }

  const bytes = await fetchWithProgress(
    `${modelBaseUrl}/${spec.modelPath}`,
    signal,
    spec.approxMb * 1024 * 1024,
    loadGen
  );
  if (signal.aborted || loadGen !== currentLoadGeneration) {
    return { bytes, fromCache: false };
  }
  if (bytes.byteLength < MIN_MODEL_BYTES) {
    throw new Error(`Voice binary unexpectedly small (${bytes.byteLength} bytes)`);
  }

  if (loadGen === currentLoadGeneration) {
    post({ type: "load-progress", phase: "Encoding neural voice", percent: 88 });
  }
  await opfs.set(spec.opfsKey, bytes);
  reportOpfsDegradedIfNeeded();
  return { bytes, fromCache: false };
}

async function createSessionWithFallback(
  spec: KokoroModelSpec,
  signal: AbortSignal,
  loadGen: number
): Promise<KokoroOnnxEngine> {
  let primaryBytes: Uint8Array | null = null;
  {
    const loaded = await loadModelBytesForSpec(spec, signal, loadGen);
    primaryBytes = loaded.bytes;
  }
  if (signal.aborted || loadGen !== currentLoadGeneration) {
    throw new DOMException("Aborted", "AbortError");
  }

  post({
    type: "load-progress",
    phase: "Finalizing studio voice",
    percent: 94,
  });

  try {
    return await KokoroOnnxEngine.create(primaryBytes, profile!, spec.executionProviders);
  } catch (err) {
    primaryBytes = null;
    if (!signal.aborted) {
      await opfs.deleteCacheEntry(spec.opfsKey);
    }
    if (spec.opfsKey !== WASM_Q8_MODEL_SPEC.opfsKey && !signal.aborted && loadGen === currentLoadGeneration) {
      console.warn("[KokoroWorker] Primary WebGPU model failed; retrying with Q8 WASM SIMD model:", err);
      const q8 = await loadModelBytesForSpec(WASM_Q8_MODEL_SPEC, signal, loadGen);
      if (signal.aborted || loadGen !== currentLoadGeneration) {
        throw new DOMException("Aborted", "AbortError");
      }
      try {
        return await KokoroOnnxEngine.create(q8.bytes, profile!, WASM_Q8_MODEL_SPEC.executionProviders);
      } catch (q8Err) {
        if (!signal.aborted) {
          await opfs.deleteCacheEntry(WASM_Q8_MODEL_SPEC.opfsKey);
        }
        throw q8Err;
      }
    }
    throw err;
  }
}

async function handleLoadEngine(
  language: PrimaryLanguage,
  voiceId: string,
  loadGen: number,
  explicitBaseUrl?: string
): Promise<void> {
  if (explicitBaseUrl) {
    modelBaseUrl = sanitizeModelBaseUrl(explicitBaseUrl);
  }
  if (!profile) {
    await handleInit(modelBaseUrl);
  }
  if (loadGen !== currentLoadGeneration) return;

  const validVoiceId = assertValidVoiceId(voiceId);

  isPaused = true;
  pauseLookaheadRemaining = 0;
  isThrottled = false;
  await stopSpeculativePrebuffer(true);
  await stopActiveSynthesisLoop();
  post({ type: "audio-flush", generationId: currentPlaybackGen });
  if (engine) {
    const oldEngine = engine;
    engine = null;
    await oldEngine.destroy();
  }
  if (loadGen !== currentLoadGeneration) return;

  const controller = new AbortController();
  loadAbort = controller;
  const signal = controller.signal;

  try {
    post({ type: "load-progress", phase: "Preparing studio voice", percent: 4 });

    const [created, voicePack] = await Promise.all([
      createSessionWithFallback(selectedSpec, signal, loadGen),
      ensureVoicePackLoaded(validVoiceId, signal),
    ]);

    if (signal.aborted || loadGen !== currentLoadGeneration) {
      await created.destroy();
      return;
    }

    engine = created;
    activeVoicePack = voicePack;
    loadedVoiceId = validVoiceId;
    activeLanguage = language;
    activeVoiceId = validVoiceId;

    let downgradedProfile: DeviceCapabilityProfile | undefined;
    if (created.backendUsed === "wasm-simd" && profile && profile.tier !== "wasm-simd") {
      selectedSpec = WASM_Q8_MODEL_SPEC;
      profile = buildCpuFallbackProfile(profile);
      downgradedProfile = profile;
      scheduler = new ClausePriorityScheduler("wasm-simd", profile.lookaheadClauses);
    }

    post({ type: "load-progress", phase: "Ready", percent: 100 });
    post({
      type: "engine-loaded",
      language,
      voiceId: validVoiceId,
      gpuMemoryMb: engine.estimatedMemoryMb,
      backendUsed: engine.backendUsed,
      ...(downgradedProfile ? { profile: downgradedProfile } : {}),
    });
  } catch (err) {
    if (signal.aborted && canceledLoadGen === loadGen) {
      return;
    }
    if (loadGen !== currentLoadGeneration) return;
    post({ type: "load-error", message: toFriendlyLoadError(err) });
  } finally {
    if (loadAbort === controller) {
      loadAbort = null;
    }
  }
}

async function handleSwitchLanguage(
  language: PrimaryLanguage,
  voiceId: string,
  switchGen: number,
  playbackGen: number
): Promise<void> {
  isPaused = true;
  pauseLookaheadRemaining = 0;
  isThrottled = false;
  currentPlaybackGen = Math.max(currentPlaybackGen, playbackGen);
  await stopSpeculativePrebuffer(true);
  await stopActiveSynthesisLoop();
  post({ type: "audio-flush", generationId: currentPlaybackGen });
  await opfs.clearActiveRecording();
  currentClauses = [];
  scheduler?.setDocument([]);

  if (switchGen !== currentSwitchGeneration) return;
  const controller = new AbortController();
  switchAbort = controller;
  const signal = controller.signal;

  try {
    const validVoiceId = assertValidVoiceId(voiceId);
    await ensureVoicePackLoaded(validVoiceId, signal);
    if (signal.aborted || switchGen !== currentSwitchGeneration) return;

    activeLanguage = language;
    activeVoiceId = validVoiceId;
    post({
      type: "engine-loaded",
      language,
      voiceId: validVoiceId,
      gpuMemoryMb: engine?.estimatedMemoryMb ?? 0,
      backendUsed: engine?.backendUsed ?? profile?.tier ?? "wasm-simd",
    });
  } catch (err) {
    if (signal.aborted || switchGen !== currentSwitchGeneration) return;
    post({ type: "load-error", message: toFriendlyLoadError(err), duringLanguageSwitch: language });
  }
}

const MAX_SAFE_PHONEME_CHARS = 440;

interface SynthesizedClauseOutput {
  pcm: Float32Array;
  sampleRate: number;
  speechDurationSec: number;
  computeMs: number;
  backendUsed: ExecutionTier;
}

/**
 * Synthesizes a single clause safely under Kokoro-82M's 510 phoneme-token cap.
 * If number/abbreviation expansion pushes a clause over MAX_SAFE_PHONEME_CHARS,
 * recursively splits on natural phrase boundaries so zero words are ever truncated.
 */
async function synthesizePolishedClause(
  text: string,
  langCode: LanguageCode,
  primaryLang: PrimaryLanguage,
  breakKind: ClauseBreakKind,
  isFinalClause: boolean,
  depth = 0,
  shouldCancel?: () => boolean,
  speedOverride?: number
): Promise<SynthesizedClauseOutput | null> {
  if (!engine || !activeVoicePack || shouldCancel?.()) return null;
  const speed = speedOverride ?? activeSpeed;

  const { tokenIds } = g2p.tokenize(text, langCode);
  if (tokenIds.length <= 2) return null;

  if (tokenIds.length - 2 > MAX_SAFE_PHONEME_CHARS && depth < 4) {
    const split = splitTextOnSafeBoundary(text, primaryLang);
    if (split) {
      const [leftText, rightText] = split;
      const left = await synthesizePolishedClause(
        leftText,
        langCode,
        primaryLang,
        "clause",
        false,
        depth + 1,
        shouldCancel,
        speed
      );
      if (shouldCancel?.()) return null;
      const right = await synthesizePolishedClause(
        rightText,
        langCode,
        primaryLang,
        breakKind,
        isFinalClause,
        depth + 1,
        shouldCancel,
        speed
      );
      if (shouldCancel?.()) return null;
      if (!left) return right;
      if (!right) return left;
      const merged = new Float32Array(left.pcm.length + right.pcm.length);
      merged.set(left.pcm, 0);
      merged.set(right.pcm, left.pcm.length);
      return {
        pcm: merged,
        sampleRate: left.sampleRate,
        speechDurationSec: left.speechDurationSec + right.speechDurationSec,
        computeMs: left.computeMs + right.computeMs,
        backendUsed: right.backendUsed,
      };
    }
  }

  if (shouldCancel?.()) return null;
  const raw = await engine.synthesizeTokens(tokenIds, activeVoicePack, speed);
  if (shouldCancel?.()) return null;
  const polished = polishClausePcm(raw.pcm, raw.sampleRate, breakKind, speed, isFinalClause);
  return {
    pcm: polished.pcm,
    sampleRate: raw.sampleRate,
    speechDurationSec: polished.speechDurationSec,
    computeMs: raw.computeMs,
    backendUsed: raw.backendUsed,
  };
}

function estimateRemainingDurationFromClause(clauseId: number, primaryLang: PrimaryLanguage): number {
  const idx = currentClauses.findIndex((c) => c.clauseId === clauseId);
  const start = idx >= 0 ? idx : 0;
  let words = 0;
  for (let i = start; i < currentClauses.length; i++) {
    words += countWords(currentClauses[i].text, primaryLang);
  }
  return estimateDurationSeconds(words, primaryLang, activeSpeed);
}

function startSpeculativePrebuffer(msg: {
  key: string;
  text: string;
  language: PrimaryLanguage;
  voiceId: string;
  speed: number;
}): void {
  if (
    !engine ||
    isTabHidden ||
    !isFastBackendForHeadStart() ||
    !isPaused ||
    pauseLookaheadRemaining > 0 ||
    isExportingWav ||
    activeMutationCount > 0 ||
    runningLoopToken !== -1
  ) {
    return;
  }

  const validVoiceId = assertValidVoiceId(msg.voiceId);
  const voiceMeta = getVoiceById(validVoiceId);
  const clauses = splitIntoClauses(msg.text, voiceMeta.primaryLanguage, {
    isMobile: profile?.isMobile,
  });
  if (clauses.length === 0) return;

  const targetCount = Math.min(2, clauses.length);
  if (speculativeKey === msg.key && speculativeCache.size >= targetCount) {
    return;
  }

  speculativeStopAfterClause = false;
  const myToken = ++speculativeToken;
  const prev = Promise.all([
    (speculativeLoopPromise ?? Promise.resolve()).catch(() => {}),
    (activeLoopPromise ?? Promise.resolve()).catch(() => {}),
  ]);
  speculativeLoopPromise = prev.then(async () => {
    if (
      myToken !== speculativeToken ||
      speculativeStopAfterClause ||
      !engine ||
      isTabHidden ||
      !isPaused ||
      pauseLookaheadRemaining > 0 ||
      isExportingWav ||
      activeMutationCount > 0 ||
      runningLoopToken !== -1
    ) {
      return;
    }

    try {
      await ensureVoicePackLoaded(validVoiceId);
    } catch {
      // Silent head-start ignores transient voice-fetch issues; explicit Speak will surface if needed.
      return;
    }
    if (
      myToken !== speculativeToken ||
      speculativeStopAfterClause ||
      !engine ||
      !activeVoicePack ||
      !isPaused ||
      runningLoopToken !== -1
    ) {
      return;
    }

    if (speculativeKey !== msg.key) {
      speculativeKey = msg.key;
      speculativeClauses = clauses;
      speculativeCache.clear();
    }

    for (let idx = 0; idx < targetCount; idx++) {
      if (
        myToken !== speculativeToken ||
        speculativeStopAfterClause ||
        !engine ||
        !activeVoicePack ||
        isTabHidden ||
        !isPaused ||
        pauseLookaheadRemaining > 0 ||
        isExportingWav ||
        activeMutationCount > 0 ||
        runningLoopToken !== -1
      ) {
        break;
      }
      const clause = clauses[idx];
      if (!clause || speculativeCache.has(clause.clauseId)) continue;

      const isFinalClause = idx === clauses.length - 1;
      const synthPromise: Promise<CachedSpeculativeClause | null> = synthesizePolishedClause(
        clause.text,
        voiceMeta.language,
        voiceMeta.primaryLanguage,
        clause.breakKind ?? "sentence",
        isFinalClause,
        0,
        () => myToken !== speculativeToken,
        msg.speed
      ).then((res) => {
        if (!res) return null;
        return {
          clauseId: clause.clauseId,
          pcm: res.pcm,
          sampleRate: res.sampleRate,
          speechDurationSec: res.speechDurationSec,
          computeMs: res.computeMs,
          backendUsed: res.backendUsed,
        };
      });

      speculativeInFlight = {
        key: msg.key,
        clauseId: clause.clauseId,
        promise: synthPromise,
      };

      let cached: CachedSpeculativeClause | null = null;
      try {
        cached = await synthPromise;
      } catch {
        cached = null;
      } finally {
        if (speculativeInFlight?.promise === synthPromise) {
          speculativeInFlight = null;
        }
      }

      if (!cached) continue;
      lastMeasuredRtf = cached.speechDurationSec / Math.max(0.001, cached.computeMs / 1000);
      if (speculativeKey === msg.key) {
        speculativeCache.set(clause.clauseId, cached);
        // Eagerly transfer a copy to the main thread before starting Sentence 2 so Speak
        // never waits behind a second background inference.
        const samplesCopy = cached.pcm.slice();
        ctx.postMessage(
          {
            type: "prebuffer-chunk",
            key: msg.key,
            clauseId: clause.clauseId,
            clauses,
            samples: samplesCopy,
            sampleRate: cached.sampleRate,
            speechDurationSec: cached.speechDurationSec,
            computeMs: cached.computeMs,
            backendUsed: cached.backendUsed,
          } satisfies WorkerOutboundMessage,
          [samplesCopy.buffer]
        );
      }

      if (speculativeStopAfterClause) break;
      await yieldToWorkerMessageQueue();
    }
  });
}

async function runSynthesisLoop(loopToken: number, playbackGen: number): Promise<void> {
  if (!engine || !activeVoicePack || !scheduler) return;

  const voiceMeta = getVoiceById(activeVoiceId);
  const langCode: LanguageCode = voiceMeta.language;
  const primaryLang = voiceMeta.primaryLanguage;
  const isCpuBackend = engine.backendUsed === "wasm-simd";
  let refinedRunwayForRun = false;

  // Arm an initial conservative runway on CPU/mobile for multi-sentence documents
  // so Sentence 1 never starts playing before we measure real-time speed.
  if (isCpuBackend && currentClauses.length > 1) {
    post({
      type: "runway-target",
      generationId: playbackGen,
      targetSec: 3.5,
      rebufferSec: 5.0,
    });
  }

  while (loopToken === currentLoopToken) {
    const canRunPauseLookahead = isPaused && !isTabHidden && pauseLookaheadRemaining > 0;
    if ((isPaused && !canRunPauseLookahead) || isThrottled) {
      await new Promise<void>((resolve) => {
        pauseResumeResolver = resolve;
      });
      continue;
    }

    const clause = scheduler.nextClauseToSynthesize();
    if (!clause) {
      if (isPaused) {
        pauseLookaheadRemaining = 0;
        continue;
      }
      isPaused = true;
      post({ type: "playback-complete", generationId: playbackGen });
      break;
    }

    const isFinalClause = clause.clauseId === currentClauses[currentClauses.length - 1]?.clauseId;
    const result = await synthesizePolishedClause(
      clause.text,
      langCode,
      primaryLang,
      clause.breakKind ?? "sentence",
      isFinalClause,
      0,
      () => loopToken !== currentLoopToken
    );
    if (loopToken !== currentLoopToken) break;

    if (!result) {
      if (opfs.isPersistent) {
        await opfs.writeClausePcm16(clause.clauseId, new Uint8Array(0));
        reportOpfsDegradedIfNeeded();
      }
      if (loopToken !== currentLoopToken) break;
      scheduler.markCached(clause.clauseId);
      continue;
    }

    const { rtf, needsPrebuffer } = scheduler.recordTiming(result.speechDurationSec, result.computeMs);
    lastMeasuredRtf = rtf;

    // Self-tune the pre-buffer runway right after the first clause (BEFORE posting its audio)
    // so slower CPUs/phones buffer enough runway to play smoothly without mid-sentence stutters.
    if (!refinedRunwayForRun) {
      refinedRunwayForRun = true;
      if (isFinalClause || rtf >= 1.08) {
        post({
          type: "runway-target",
          generationId: playbackGen,
          targetSec: 0,
          rebufferSec: rtf < 1.18 ? 4.5 : 0,
        });
      } else {
        const totalRemainingEstSec = Math.max(
          result.speechDurationSec,
          estimateRemainingDurationFromClause(clause.clauseId, primaryLang)
        );
        const maxRunway = profile?.isMobile ? 12 : 18;
        const idealRunway = totalRemainingEstSec * (1.08 - rtf);
        const targetSec = Math.min(maxRunway, Math.min(totalRemainingEstSec, Math.max(2.5, idealRunway)));
        post({
          type: "runway-target",
          generationId: playbackGen,
          targetSec,
          rebufferSec: 5.0,
        });
      }
    }

    // Encode PCM16 before transferring the Float32Array buffer, then dispatch audio to the
    // speaker BEFORE awaiting disk persistence so speaker delivery never waits behind storage I/O.
    const pcm16 = opfs.isPersistent ? float32ToInt16Pcm(result.pcm) : null;
    const samples =
      result.pcm.byteOffset === 0 && result.pcm.byteLength === result.pcm.buffer.byteLength
        ? result.pcm
        : result.pcm.slice();
    ctx.postMessage(
      {
        type: "audio-chunk",
        generationId: playbackGen,
        clauseId: clause.clauseId,
        samples,
        sampleRate: result.sampleRate,
      } satisfies WorkerOutboundMessage,
      [samples.buffer]
    );

    const ttfaMs = !sentFirstAudio ? Math.round(performance.now() - firstAudioStartTs) : undefined;
    sentFirstAudio = true;

    post({
      type: "clause-synthesized",
      generationId: playbackGen,
      clauseId: clause.clauseId,
      ttfaMs,
      rtf,
      gpuMemoryMb: engine.estimatedMemoryMb,
      bufferingCpu: needsPrebuffer,
      backendUsed: result.backendUsed,
    });

    const reachedFinalActive = isFinalClause && !isPaused;
    if (reachedFinalActive) {
      // Emit playback-complete right after the final clause's audio-chunk so short final
      // clauses never flash "Preparing speech…" while awaiting disk persistence.
      post({ type: "playback-complete", generationId: playbackGen });
    }

    if (pcm16 && opfs.isPersistent) {
      await opfs.writeClausePcm16(clause.clauseId, pcm16);
      reportOpfsDegradedIfNeeded();
    }
    if (loopToken !== currentLoopToken) break;
    scheduler.markCached(clause.clauseId);

    if (reachedFinalActive) {
      isPaused = true;
      break;
    }

    if (isPaused && pauseLookaheadRemaining > 0) {
      pauseLookaheadRemaining = Math.max(0, pauseLookaheadRemaining - 1);
    }

    await yieldToWorkerMessageQueue();
  }
}

async function handleExportWav(msg: {
  exportId: number;
  text?: string;
  language?: PrimaryLanguage;
  voiceId?: string;
  speed?: number;
}): Promise<void> {
  if (!engine || !activeVoicePack || !scheduler) {
    post({
      type: "export-error",
      exportId: msg.exportId,
      message: "Studio voice is still preparing. Please try again in a moment.",
    });
    return;
  }
  if (!opfs.isPersistent) {
    post({
      type: "export-error",
      exportId: msg.exportId,
      message: "Saving audio files isn't supported in private browsing windows. Live playback works normally.",
    });
    return;
  }

  const wasPlaying = !isPaused && runningLoopToken === currentLoopToken;
  isExportingWav = true;
  userPausedDuringExport = false;
  resumeRequestedDuringExport = false;
  try {
    isPaused = true;
    pauseLookaheadRemaining = 0;
    await stopSpeculativePrebuffer(true);
    await stopActiveSynthesisLoop();

    if (msg.text !== undefined) {
      const targetLang = msg.language ?? activeLanguage;
      const targetVoice = assertValidVoiceId(msg.voiceId ?? activeVoiceId);
      const targetSpeed = msg.speed ?? activeSpeed;
      await ensureVoicePackLoaded(targetVoice);
      activeLanguage = targetLang;
      activeVoiceId = targetVoice;
      activeSpeed = targetSpeed;
      currentClauses = splitIntoClauses(msg.text, getVoiceById(targetVoice).primaryLanguage, {
        isMobile: profile?.isMobile,
      });
      await opfs.clearActiveRecording();
      scheduler.setDocument(currentClauses);
    } else if (loadedVoiceId !== activeVoiceId) {
      await ensureVoicePackLoaded(activeVoiceId);
    }

    const missing = scheduler.missingClausesForFullExport();
    const total = currentClauses.length;
    let completed = total - missing.length;
    post({ type: "export-progress", exportId: msg.exportId, completed, total });

    const voiceMeta = getVoiceById(activeVoiceId);
    const lastClauseId = currentClauses[currentClauses.length - 1]?.clauseId;
    for (const clause of missing) {
      const res = await synthesizePolishedClause(
        clause.text,
        voiceMeta.language,
        voiceMeta.primaryLanguage,
        clause.breakKind ?? "sentence",
        clause.clauseId === lastClauseId
      );
      if (res) {
        await opfs.writeClausePcm16(clause.clauseId, float32ToInt16Pcm(res.pcm));
      } else {
        await opfs.writeClausePcm16(clause.clauseId, new Uint8Array(0));
      }
      if (!opfs.isPersistent) {
        reportOpfsDegradedIfNeeded();
        throw new Error("Local storage is restricted; audio export is unavailable.");
      }
      scheduler.markCached(clause.clauseId);
      completed++;
      post({ type: "export-progress", exportId: msg.exportId, completed, total });
    }

    const orderedIds = currentClauses.map((c) => c.clauseId);
    const { parts, totalBytes } = await opfs.getOrderedClauseParts(orderedIds);
    const blob = assembleWavBlob(parts, totalBytes, KOKORO_SAMPLE_RATE);
    const filename = `kokoro-${activeLanguage}-${activeVoiceId}.wav`;
    post({ type: "export-ready", exportId: msg.exportId, blob, filename });
  } catch (err) {
    console.error("[KokoroWorker] Audio export error:", err);
    post({
      type: "export-error",
      exportId: msg.exportId,
      message: "Could not prepare audio file. Please try again.",
    });
  } finally {
    isExportingWav = false;
    const shouldResume = (wasPlaying && !userPausedDuringExport) || resumeRequestedDuringExport;
    userPausedDuringExport = false;
    resumeRequestedDuringExport = false;
    if (shouldResume && currentClauses.length > 0) {
      isPaused = false;
      scheduleSynthesisLoop(currentPlaybackGen);
    }
  }
}

async function processQueuedMessage(
  msg: WorkerInboundMessage,
  enqueuedGen?: number,
  enqueuedPauseSeq?: number
): Promise<void> {
  const isMutation =
    msg.type === "load-engine" ||
    msg.type === "switch-language" ||
    msg.type === "speak" ||
    msg.type === "jump-paragraph" ||
    msg.type === "jump-clause" ||
    msg.type === "update-voice-speed" ||
    msg.type === "stop-for-edit";

  if (isMutation) activeMutationCount++;
  try {
    switch (msg.type) {
      case "init":
        await handleInit(msg.modelBaseUrl, msg.maxTouchPoints);
        break;
      case "load-engine": {
        const loadGen = enqueuedGen ?? currentLoadGeneration;
        if (loadGen !== currentLoadGeneration) return;
        await handleLoadEngine(msg.language, msg.voiceId, loadGen, msg.modelBaseUrl);
        break;
      }
      case "switch-language": {
        const switchGen = enqueuedGen ?? currentSwitchGeneration;
        if (switchGen !== currentSwitchGeneration) return;
        await handleSwitchLanguage(msg.language, msg.voiceId, switchGen, msg.generationId);
        break;
      }
      case "speak": {
        const validVoiceId = assertValidVoiceId(msg.voiceId);
        if (!engine) {
          const loadGen = ++currentLoadGeneration;
          loadAbort?.abort();
          await handleLoadEngine(msg.language, validVoiceId, loadGen);
          if (!engine) return;
        }
        pauseLookaheadRemaining = 0;
        await stopActiveSynthesisLoop();

        const wantsSpeculativeJoin =
          Boolean(msg.speculativeKey) &&
          (msg.startParagraph === undefined || msg.startParagraph === 0);

        // Preempt speculative head-start between clauses, preserving cache when the key matches
        // and joining an in-flight matching sentence WITHOUT bumping speculativeToken first!
        const inFlight = speculativeInFlight;
        if (wantsSpeculativeJoin && inFlight && inFlight.key === msg.speculativeKey) {
          speculativeStopAfterClause = true;
          const joined = await inFlight.promise.catch(() => null);
          if (joined && speculativeKey === msg.speculativeKey) {
            speculativeCache.set(joined.clauseId, joined);
          }
        }
        await stopSpeculativePrebuffer(false);

        const matchedSpeculative =
          wantsSpeculativeJoin &&
          speculativeKey === msg.speculativeKey &&
          speculativeClauses.length > 0;
        const reusedClauses = matchedSpeculative ? speculativeClauses : null;
        const reusedCache = matchedSpeculative ? new Map(speculativeCache) : null;
        cancelSpeculativePrebuffer(true);

        await ensureVoicePackLoaded(validVoiceId);
        activeLanguage = msg.language;
        activeVoiceId = validVoiceId;
        activeSpeed = msg.speed;
        const pausedAfterEnqueue =
          enqueuedPauseSeq !== undefined &&
          pauseControlSeq !== enqueuedPauseSeq &&
          lastControlPaused;
        isPaused = pausedAfterEnqueue;
        isThrottled = false;
        currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
        sentFirstAudio = false;
        firstAudioStartTs = performance.now();

        currentClauses =
          reusedClauses ??
          splitIntoClauses(msg.text, getVoiceById(validVoiceId).primaryLanguage, {
            isMobile: profile?.isMobile,
          });

        const skippedSet = new Set(msg.skipCachedClauseIds ?? []);
        if (!matchedSpeculative || skippedSet.size === 0) {
          post({ type: "audio-flush", generationId: currentPlaybackGen });
        }
        await opfs.clearActiveRecording();
        scheduler!.setDocument(currentClauses);
        if (msg.startParagraph !== undefined && msg.startParagraph > 0) {
          scheduler!.jumpToParagraph(msg.startParagraph);
        }
        wakePauseWaiter();
        post({ type: "clauses-ready", clauses: currentClauses, generationId: currentPlaybackGen });

        let consecutiveReused = 0;
        let finishedAllViaCache = false;
        if (reusedCache) {
          for (let i = 0; i < currentClauses.length; i++) {
            const clause = currentClauses[i];
            const cached = reusedCache.get(clause.clauseId);
            if (!cached) break;
            const alreadyStagedOnMain = skippedSet.has(clause.clauseId);
            if (isPaused && !alreadyStagedOnMain) break;

            consecutiveReused++;
            const { rtf, needsPrebuffer } = scheduler!.recordTiming(
              cached.speechDurationSec,
              cached.computeMs
            );
            lastMeasuredRtf = rtf;

            if (!alreadyStagedOnMain) {
              const samples = cached.pcm.slice();
              ctx.postMessage(
                {
                  type: "audio-chunk",
                  generationId: currentPlaybackGen,
                  clauseId: clause.clauseId,
                  samples,
                  sampleRate: cached.sampleRate,
                } satisfies WorkerOutboundMessage,
                [samples.buffer]
              );
            }
            const ttfaMs = !sentFirstAudio ? Math.round(performance.now() - firstAudioStartTs) : undefined;
            sentFirstAudio = true;
            post({
              type: "clause-synthesized",
              generationId: currentPlaybackGen,
              clauseId: clause.clauseId,
              ttfaMs,
              rtf,
              gpuMemoryMb: engine.estimatedMemoryMb,
              bufferingCpu: needsPrebuffer,
              backendUsed: cached.backendUsed,
            });
            const isFinalDocClause = i === currentClauses.length - 1;
            if (isFinalDocClause && !isPaused) {
              finishedAllViaCache = true;
              post({ type: "playback-complete", generationId: currentPlaybackGen });
            }
            if (opfs.isPersistent) {
              await opfs.writeClausePcm16(clause.clauseId, float32ToInt16Pcm(cached.pcm));
              reportOpfsDegradedIfNeeded();
            }
            scheduler!.markCached(clause.clauseId);
          }
          if (consecutiveReused > 0) {
            scheduler!.advanceQueuePast(consecutiveReused);
          }
        }

        if (finishedAllViaCache) {
          isPaused = true;
        } else if (!isPaused) {
          scheduleSynthesisLoop(currentPlaybackGen);
        }
        break;
      }
      case "jump-paragraph": {
        if (!scheduler) return;
        pauseLookaheadRemaining = 0;
        await stopSpeculativePrebuffer(true);
        await stopActiveSynthesisLoop();
        const pausedAfterEnqueue =
          enqueuedPauseSeq !== undefined &&
          pauseControlSeq !== enqueuedPauseSeq &&
          lastControlPaused;
        isPaused = pausedAfterEnqueue;
        isThrottled = false;
        currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
        sentFirstAudio = false;
        firstAudioStartTs = performance.now();
        post({ type: "audio-flush", generationId: currentPlaybackGen });
        scheduler.jumpToParagraph(msg.paragraphIndex);
        wakePauseWaiter();
        if (!isPaused) {
          scheduleSynthesisLoop(currentPlaybackGen);
        }
        break;
      }
      case "jump-clause": {
        if (!scheduler) return;
        pauseLookaheadRemaining = 0;
        await stopSpeculativePrebuffer(true);
        await stopActiveSynthesisLoop();
        const pausedAfterEnqueue =
          enqueuedPauseSeq !== undefined &&
          pauseControlSeq !== enqueuedPauseSeq &&
          lastControlPaused;
        isPaused = pausedAfterEnqueue;
        isThrottled = false;
        currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
        post({ type: "audio-flush", generationId: currentPlaybackGen });
        scheduler.jumpToClauseIndex(msg.clauseIndex);
        wakePauseWaiter();
        if (!isPaused) {
          scheduleSynthesisLoop(currentPlaybackGen);
        }
        break;
      }
      case "update-voice-speed": {
        if (!scheduler) return;
        const validVoiceId = assertValidVoiceId(msg.voiceId);
        pauseLookaheadRemaining = 0;
        await stopSpeculativePrebuffer(true);
        await stopActiveSynthesisLoop();
        await ensureVoicePackLoaded(validVoiceId);
        activeVoiceId = validVoiceId;
        activeSpeed = msg.speed;
        isThrottled = false;
        currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
        const pausedAfterEnqueue =
          enqueuedPauseSeq !== undefined &&
          pauseControlSeq !== enqueuedPauseSeq &&
          lastControlPaused;
        isPaused = pausedAfterEnqueue ? true : !msg.resumePlayback;
        post({ type: "audio-flush", generationId: currentPlaybackGen });
        await opfs.clearActiveRecording();
        scheduler.invalidateRecording(true, msg.startClauseIndex);
        wakePauseWaiter();
        if (!isPaused && currentClauses.length > 0) {
          scheduleSynthesisLoop(currentPlaybackGen);
        }
        break;
      }
      case "stop-for-edit":
        isPaused = true;
        pauseLookaheadRemaining = 0;
        isThrottled = false;
        await stopSpeculativePrebuffer(true);
        if (msg.generationId !== undefined) {
          currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
        }
        if (msg.invalidateAudio) {
          await stopActiveSynthesisLoop();
          post({ type: "audio-flush", generationId: currentPlaybackGen });
          await opfs.clearActiveRecording();
          currentClauses = [];
          scheduler?.setDocument([]);
        }
        break;
      case "export-wav":
        await handleExportWav(msg);
        break;
      default:
        break;
    }
  } finally {
    if (isMutation) activeMutationCount = Math.max(0, activeMutationCount - 1);
  }
}

ctx.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === "cancel-load") {
    canceledLoadGen = currentLoadGeneration;
    currentLoadGeneration++;
    loadAbort?.abort();
    return;
  }
  if (msg.type === "cancel-prebuffer") {
    cancelSpeculativePrebuffer(true);
    return;
  }
  if (msg.type === "visibility-change") {
    isTabHidden = msg.hidden;
    if (isTabHidden) {
      pauseLookaheadRemaining = 0;
      cancelSpeculativePrebuffer(false);
    }
    return;
  }
  if (msg.type === "prebuffer-head") {
    startSpeculativePrebuffer(msg);
    return;
  }
  if (msg.type === "pause") {
    isPaused = true;
    lastControlPaused = true;
    pauseControlSeq++;
    if (msg.generationId !== undefined) {
      currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
    }
    if (isExportingWav) {
      userPausedDuringExport = true;
      resumeRequestedDuringExport = false;
    }
    if (msg.suppressLookahead || isTabHidden) {
      pauseLookaheadRemaining = 0;
      if (msg.suppressLookahead) {
        currentLoopToken++;
        wakePauseWaiter();
      }
    } else {
      const cap = profile?.isMobile ? 2 : 3;
      pauseLookaheadRemaining = Math.max(0, cap - Math.max(0, msg.bufferedAheadCount ?? 0));
      if (pauseLookaheadRemaining > 0 && !isThrottled) {
        wakePauseWaiter();
      }
    }
    return;
  }
  if (msg.type === "synthesis-throttle") {
    isThrottled = msg.paused;
    if (!isThrottled && (!isPaused || (!isTabHidden && pauseLookaheadRemaining > 0))) {
      wakePauseWaiter();
    }
    return;
  }
  if (msg.type === "resume") {
    lastControlPaused = false;
    pauseControlSeq++;
    if (msg.generationId !== undefined) {
      currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
    }
    if (isExportingWav) {
      resumeRequestedDuringExport = true;
      userPausedDuringExport = false;
      return;
    }
    cancelSpeculativePrebuffer(false);
    pauseLookaheadRemaining = 0;
    isPaused = false;
    wakePauseWaiter();
    if (
      activeMutationCount === 0 &&
      runningLoopToken !== currentLoopToken &&
      currentClauses.length > 0 &&
      engine &&
      scheduler
    ) {
      scheduleSynthesisLoop(currentPlaybackGen);
    }
    return;
  }

  let enqueuedGen: number | undefined;
  if (msg.type === "load-engine") {
    canceledLoadGen = -1;
    enqueuedGen = ++currentLoadGeneration;
    loadAbort?.abort();
  } else if (msg.type === "switch-language") {
    enqueuedGen = ++currentSwitchGeneration;
    switchAbort?.abort();
    cancelSpeculativePrebuffer(true);
  } else if (msg.type === "stop-for-edit") {
    isPaused = true;
    lastControlPaused = true;
    pauseLookaheadRemaining = 0;
    pauseControlSeq++;
    cancelSpeculativePrebuffer(true);
    if (isExportingWav) {
      userPausedDuringExport = true;
      resumeRequestedDuringExport = false;
    }
  }

  const enqueuedPauseSeq = pauseControlSeq;
  messageQueue = messageQueue
    .catch(() => {})
    .then(() => processQueuedMessage(msg, enqueuedGen, enqueuedPauseSeq))
    .catch((err) => {
      console.error("[KokoroWorker] Message handler error:", err);
      post({
        type: "synthesis-error",
        message: toFriendlyRuntimeError(err),
      });
    });
};
