import { BrowserG2PManager } from "../g2p";
import { splitIntoClauses, type DocumentClause } from "../g2p/segmenter";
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
    }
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
  | { type: "pause" }
  | { type: "resume" }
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
      type: "audio-chunk";
      generationId: number;
      clauseId: number;
      samples: Float32Array;
      sampleRate: number;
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
let messageQueue: Promise<void> = Promise.resolve();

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

function reportOpfsDegradedIfNeeded(): void {
  if (!opfs.isPersistent && !opfsDegradedReported) {
    opfsDegradedReported = true;
    post({
      type: "opfs-degraded",
      reason:
        opfs.unavailableReason ??
        "Browser storage became unavailable; live streaming continues without full-file download.",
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
  const token = ++currentLoopToken;
  const prev = activeLoopPromise ?? Promise.resolve();
  runningLoopToken = token;
  const next = prev.catch(() => {}).then(async () => {
    if (token !== currentLoopToken) return;
    try {
      await runSynthesisLoop(token, playbackGen);
    } catch (err) {
      post({ type: "audio-flush", generationId: playbackGen });
      post({
        type: "synthesis-error",
        message: err instanceof Error ? err.message : String(err),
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

async function fetchWithProgress(
  url: string,
  signal: AbortSignal | undefined,
  phase: string,
  fallbackTotal: number,
  loadGen?: number
): Promise<Uint8Array> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    throw new Error(`Unexpected HTML response instead of model binary at ${url}`);
  }

  const contentLength = Number(res.headers.get("content-length"));
  const hasKnownLength = Number.isInteger(contentLength) && contentLength > 0;
  const total = hasKnownLength ? contentLength : fallbackTotal;
  const emitProgress = (pct: number) => {
    if (loadGen !== undefined && loadGen !== currentLoadGeneration) return;
    post({ type: "load-progress", phase, percent: pct });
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
      throw new Error(`Incomplete download for ${url} (${loaded} of ${contentLength} bytes)`);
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
      post({ type: "load-progress", phase: "Loading cached Kokoro-82M from browser storage", percent: 80 });
    }
    return { bytes: cached, fromCache: true };
  }

  const bytes = await fetchWithProgress(
    `${modelBaseUrl}/${spec.modelPath}`,
    signal,
    `Downloading Kokoro-82M (~${spec.approxMb} MB)`,
    spec.approxMb * 1024 * 1024,
    loadGen
  );
  if (signal.aborted || loadGen !== currentLoadGeneration) {
    return { bytes, fromCache: false };
  }
  if (bytes.byteLength < MIN_MODEL_BYTES) {
    throw new Error(`Downloaded model binary is unexpectedly small (${bytes.byteLength} bytes)`);
  }

  if (loadGen === currentLoadGeneration) {
    post({ type: "load-progress", phase: "Caching model locally in browser storage", percent: 90 });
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
    phase: spec.executionProviders.includes("webgpu")
      ? "Compiling Kokoro-82M on WebGPU"
      : "Initializing Kokoro-82M on WASM SIMD",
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
  isThrottled = false;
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
    post({ type: "load-progress", phase: "Preparing Kokoro-82M voice engine", percent: 2 });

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
      post({ type: "load-error", message: "Download canceled." });
      return;
    }
    if (loadGen !== currentLoadGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    post({ type: "load-error", message: msg });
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
  isThrottled = false;
  currentPlaybackGen = Math.max(currentPlaybackGen, playbackGen);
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
    const msg = err instanceof Error ? err.message : String(err);
    post({ type: "load-error", message: msg, duringLanguageSwitch: language });
  }
}

async function runSynthesisLoop(loopToken: number, playbackGen: number): Promise<void> {
  if (!engine || !activeVoicePack || !scheduler) return;

  const voiceMeta = getVoiceById(activeVoiceId);
  const langCode: LanguageCode = voiceMeta.language;

  while (loopToken === currentLoopToken) {
    if (isPaused || isThrottled) {
      await new Promise<void>((resolve) => {
        pauseResumeResolver = resolve;
      });
      continue;
    }

    const clause = scheduler.nextClauseToSynthesize();
    if (!clause) {
      isPaused = true;
      post({ type: "playback-complete", generationId: playbackGen });
      break;
    }

    const { tokenIds } = g2p.tokenize(clause.text, langCode);
    if (tokenIds.length <= 2) {
      if (opfs.isPersistent) {
        await opfs.writeClausePcm16(clause.clauseId, new Uint8Array(0));
        reportOpfsDegradedIfNeeded();
      }
      if (loopToken !== currentLoopToken) break;
      scheduler.markCached(clause.clauseId);
      continue;
    }

    const result = await engine.synthesizeTokens(tokenIds, activeVoicePack, activeSpeed);
    if (loopToken !== currentLoopToken) break;

    const audioSec = result.pcm.length / result.sampleRate;
    const { rtf, needsPrebuffer } = scheduler.recordTiming(audioSec, result.computeMs);

    let wroteToOpfs = false;
    if (opfs.isPersistent) {
      const pcm16 = float32ToInt16Pcm(result.pcm);
      await opfs.writeClausePcm16(clause.clauseId, pcm16);
      wroteToOpfs = opfs.isPersistent;
      reportOpfsDegradedIfNeeded();
    }
    if (loopToken !== currentLoopToken) break;

    if (wroteToOpfs || !opfs.isPersistent) {
      scheduler.markCached(clause.clauseId);
    }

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
      message: "Load the voice engine before downloading audio.",
    });
    return;
  }
  if (!opfs.isPersistent) {
    post({
      type: "export-error",
      exportId: msg.exportId,
      message: opfs.unavailableReason ?? "Download unavailable when browser disk storage is restricted.",
    });
    return;
  }

  const wasPlaying = !isPaused && runningLoopToken === currentLoopToken;
  isExportingWav = true;
  userPausedDuringExport = false;
  resumeRequestedDuringExport = false;
  try {
    isPaused = true;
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
        openingMaxChars: profile?.openingMaxChars,
        steadyMaxChars: profile?.steadyMaxChars,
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
    for (const clause of missing) {
      const { tokenIds } = g2p.tokenize(clause.text, voiceMeta.language);
      if (tokenIds.length > 2) {
        const res = await engine.synthesizeTokens(tokenIds, activeVoicePack, activeSpeed);
        await opfs.writeClausePcm16(clause.clauseId, float32ToInt16Pcm(res.pcm));
      } else {
        await opfs.writeClausePcm16(clause.clauseId, new Uint8Array(0));
      }
      if (!opfs.isPersistent) {
        reportOpfsDegradedIfNeeded();
        throw new Error(opfs.unavailableReason ?? "OPFS storage error while preparing WAV.");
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
    post({
      type: "export-error",
      exportId: msg.exportId,
      message: err instanceof Error ? err.message : String(err),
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
        await stopActiveSynthesisLoop();
        await ensureVoicePackLoaded(validVoiceId);
        activeLanguage = msg.language;
        activeVoiceId = validVoiceId;
        activeSpeed = msg.speed;
        const pausedAfterEnqueue = enqueuedPauseSeq !== undefined && pauseControlSeq !== enqueuedPauseSeq;
        isPaused = pausedAfterEnqueue;
        isThrottled = false;
        currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
        sentFirstAudio = false;
        firstAudioStartTs = performance.now();

        currentClauses = splitIntoClauses(msg.text, getVoiceById(validVoiceId).primaryLanguage, {
          openingMaxChars: profile?.openingMaxChars,
          steadyMaxChars: profile?.steadyMaxChars,
        });
        post({ type: "audio-flush", generationId: currentPlaybackGen });
        await opfs.clearActiveRecording();
        scheduler!.setDocument(currentClauses);
        if (msg.startParagraph !== undefined && msg.startParagraph > 0) {
          scheduler!.jumpToParagraph(msg.startParagraph);
        }
        wakePauseWaiter();
        post({ type: "clauses-ready", clauses: currentClauses, generationId: currentPlaybackGen });
        if (!isPaused) {
          scheduleSynthesisLoop(currentPlaybackGen);
        }
        break;
      }
      case "jump-paragraph": {
        if (!scheduler) return;
        await stopActiveSynthesisLoop();
        const pausedAfterEnqueue = enqueuedPauseSeq !== undefined && pauseControlSeq !== enqueuedPauseSeq;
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
        await stopActiveSynthesisLoop();
        const pausedAfterEnqueue = enqueuedPauseSeq !== undefined && pauseControlSeq !== enqueuedPauseSeq;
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
        await stopActiveSynthesisLoop();
        await ensureVoicePackLoaded(validVoiceId);
        activeVoiceId = validVoiceId;
        activeSpeed = msg.speed;
        isThrottled = false;
        currentPlaybackGen = Math.max(currentPlaybackGen, msg.generationId);
        const pausedAfterEnqueue = enqueuedPauseSeq !== undefined && pauseControlSeq !== enqueuedPauseSeq;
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
        isThrottled = false;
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
    const hadActiveAbort = loadAbort !== null;
    loadAbort?.abort();
    if (!hadActiveAbort) {
      post({ type: "load-error", message: "Download canceled." });
    }
    return;
  }
  if (msg.type === "pause") {
    isPaused = true;
    pauseControlSeq++;
    if (isExportingWav) {
      userPausedDuringExport = true;
      resumeRequestedDuringExport = false;
    }
    return;
  }
  if (msg.type === "synthesis-throttle") {
    isThrottled = msg.paused;
    if (!isThrottled && !isPaused) {
      wakePauseWaiter();
    }
    return;
  }
  if (msg.type === "resume") {
    if (isExportingWav) {
      resumeRequestedDuringExport = true;
      userPausedDuringExport = false;
      return;
    }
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
  } else if (msg.type === "stop-for-edit") {
    isPaused = true;
    pauseControlSeq++;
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
      post({
        type: "synthesis-error",
        message: err instanceof Error ? err.message : String(err),
      });
    });
};
