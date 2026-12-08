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
import { getVoiceById } from "./voices";

export type WorkerInboundMessage =
  | { type: "init"; modelBaseUrl: string; audioPort?: MessagePort }
  | { type: "load-engine"; language: PrimaryLanguage; voiceId: string }
  | { type: "cancel-load" }
  | { type: "switch-language"; language: PrimaryLanguage; voiceId: string }
  | { type: "speak"; text: string; language: PrimaryLanguage; voiceId: string; speed: number; startParagraph?: number }
  | { type: "jump-paragraph"; paragraphIndex: number }
  | { type: "jump-clause"; clauseIndex: number }
  | { type: "update-voice-speed"; voiceId: string; speed: number }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "stop-for-edit"; invalidateAudio: boolean }
  | { type: "export-wav"; text?: string; language?: PrimaryLanguage; voiceId?: string; speed?: number };

export type WorkerOutboundMessage =
  | {
      type: "ready-probe";
      profile: DeviceCapabilityProfile;
      opfsPersistent: boolean;
      opfsReason: string | null;
      modelCachedInOpfs: boolean;
      modelApproxMb: number;
    }
  | { type: "load-progress"; phase: string; percent: number }
  | {
      type: "engine-loaded";
      language: PrimaryLanguage;
      voiceId: string;
      gpuMemoryMb: number;
      backendUsed: ExecutionTier;
    }
  | { type: "load-error"; message: string; duringLanguageSwitch?: PrimaryLanguage }
  | { type: "synthesis-error"; message: string }
  | { type: "opfs-degraded"; reason: string }
  | { type: "clauses-ready"; clauses: DocumentClause[] }
  | {
      type: "clause-synthesized";
      clauseId: number;
      ttfaMs?: number;
      rtf: number;
      gpuMemoryMb: number;
      bufferingCpu: boolean;
      backendUsed: ExecutionTier;
    }
  | { type: "playback-complete" }
  | { type: "export-progress"; completed: number; total: number }
  | { type: "export-ready"; blobUrl: string; filename: string }
  | { type: "export-error"; message: string };

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

const opfs = new OpfsWorkspace();
const g2p = new BrowserG2PManager(opfs);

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
let audioPort: MessagePort | null = null;
let initPromise: Promise<void> | null = null;
let loadAbort: AbortController | null = null;
let currentLoadGeneration = 0;
let switchAbort: AbortController | null = null;
let currentSwitchGeneration = 0;
let isPaused = false;
let pauseResumeResolver: (() => void) | null = null;
let activeLoopPromise: Promise<void> | null = null;
let activeLoopGen = -1;
let currentClauses: DocumentClause[] = [];
let currentRunGeneration = 0;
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

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

async function stopActiveSynthesisLoop(): Promise<void> {
  currentRunGeneration++;
  wakePauseWaiter();
  if (activeLoopPromise) {
    await activeLoopPromise.catch(() => {});
  }
}

function scheduleSynthesisLoop(genId: number): void {
  const prev = activeLoopPromise ?? Promise.resolve();
  activeLoopGen = genId;
  const next = prev.catch(() => {}).then(async () => {
    if (genId !== currentRunGeneration) return;
    try {
      await runSynthesisLoop(genId);
    } catch (err) {
      audioPort?.postMessage({ type: "flush" });
      post({
        type: "synthesis-error",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (activeLoopGen === genId) {
        activeLoopGen = -1;
      }
    }
  });
  activeLoopPromise = next;
}

async function handleInit(baseUrl: string, port?: MessagePort): Promise<void> {
  modelBaseUrl = (baseUrl || DEFAULT_HF_MODEL_BASE_URL).replace(/\/+$/, "");
  if (port) {
    audioPort = port;
  }

  if (initPromise) {
    await initPromise;
    return;
  }

  initPromise = (async () => {
    const [, probed] = await Promise.all([opfs.init(), probeDeviceCapabilities()]);
    profile = probed.profile;
    // Release the probe device immediately so ONNX Runtime Web owns its WebGPU device cleanly
    probed.device?.destroy?.();
    selectedSpec = selectModelSpec(profile);
    scheduler = new ClausePriorityScheduler(profile.tier, profile.lookaheadClauses);

    const [primaryCached, fallbackCached] = await Promise.all([
      opfs.hasCacheEntry(selectedSpec.opfsKey),
      selectedSpec.opfsKey !== WASM_Q8_MODEL_SPEC.opfsKey
        ? opfs.hasCacheEntry(WASM_Q8_MODEL_SPEC.opfsKey)
        : Promise.resolve(false),
    ]);

    post({
      type: "ready-probe",
      profile,
      opfsPersistent: opfs.isPersistent,
      opfsReason: opfs.unavailableReason,
      modelCachedInOpfs: primaryCached || fallbackCached,
      modelApproxMb: selectedSpec.approxMb,
    });
  })();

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

  const total = Number(res.headers.get("content-length")) || fallbackTotal;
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
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastPercent = -1;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 50;
    if (pct !== lastPercent) {
      lastPercent = pct;
      emitProgress(pct);
    }
  }

  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  emitProgress(100);
  return out;
}

async function ensureVoicePackLoaded(voiceId: string, signal?: AbortSignal): Promise<Float32Array> {
  if (activeVoicePack && loadedVoiceId === voiceId) {
    return activeVoicePack;
  }

  const cacheKey = `voice_f32_${voiceId}.bin`;
  const cached = await opfs.get(cacheKey);
  if (cached && cached.byteLength >= MIN_VOICE_BYTES && cached.byteLength % 4 === 0) {
    activeVoicePack = new Float32Array(toOwnedArrayBuffer(cached));
    loadedVoiceId = voiceId;
    return activeVoicePack;
  }

  const voiceUrl = `${modelBaseUrl}/voices/${voiceId}.bin`;
  const res = await fetch(voiceUrl, { signal });
  if (!res.ok) {
    throw new Error(`Failed to download voice "${voiceId}" (HTTP ${res.status})`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength < MIN_VOICE_BYTES || bytes.byteLength % 4 !== 0) {
    throw new Error(`Invalid voice pack "${voiceId}" (${bytes.byteLength} bytes)`);
  }

  await opfs.set(cacheKey, bytes);
  reportOpfsDegradedIfNeeded();
  activeVoicePack = new Float32Array(toOwnedArrayBuffer(bytes));
  loadedVoiceId = voiceId;
  return activeVoicePack;
}

async function loadModelBytesForSpec(
  spec: KokoroModelSpec,
  signal: AbortSignal,
  loadGen: number
): Promise<{ bytes: Uint8Array; fromCache: boolean }> {
  const cached = await opfs.get(spec.opfsKey);
  if (cached && cached.byteLength > 10_000_000) {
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
  const { bytes, fromCache } = await loadModelBytesForSpec(spec, signal, loadGen);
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
    return await KokoroOnnxEngine.create(bytes, profile!, spec.executionProviders);
  } catch (err) {
    if (fromCache) {
      await opfs.deleteCacheEntry(spec.opfsKey);
    }
    if (spec.opfsKey !== WASM_Q8_MODEL_SPEC.opfsKey && !signal.aborted) {
      console.warn("[KokoroWorker] Primary WebGPU model failed; retrying with Q8 WASM SIMD model:", err);
      const q8 = await loadModelBytesForSpec(WASM_Q8_MODEL_SPEC, signal, loadGen);
      return await KokoroOnnxEngine.create(q8.bytes, profile!, WASM_Q8_MODEL_SPEC.executionProviders);
    }
    throw err;
  }
}

async function handleLoadEngine(language: PrimaryLanguage, voiceId: string, loadGen: number): Promise<void> {
  if (!profile) {
    await handleInit(modelBaseUrl);
  }
  if (loadGen !== currentLoadGeneration) return;

  const controller = new AbortController();
  loadAbort = controller;
  const signal = controller.signal;

  try {
    post({ type: "load-progress", phase: "Preparing Kokoro-82M voice engine", percent: 2 });

    const [created, voicePack] = await Promise.all([
      createSessionWithFallback(selectedSpec, signal, loadGen),
      ensureVoicePackLoaded(voiceId, signal),
    ]);

    if (signal.aborted || loadGen !== currentLoadGeneration) {
      await created.destroy();
      return;
    }

    await engine?.destroy();
    engine = created;
    activeVoicePack = voicePack;
    loadedVoiceId = voiceId;
    activeLanguage = language;
    activeVoiceId = voiceId;

    if (created.backendUsed === "wasm-simd" && profile && profile.tier !== "wasm-simd") {
      profile = {
        ...profile,
        tier: "wasm-simd",
        adapterName: "WASM SIMD CPU",
        hasShaderF16: false,
        footerLabel: "Local CPU fallback",
      };
      scheduler = new ClausePriorityScheduler("wasm-simd", profile.lookaheadClauses);
    }

    post({ type: "load-progress", phase: "Ready", percent: 100 });
    post({
      type: "engine-loaded",
      language,
      voiceId,
      gpuMemoryMb: engine.estimatedMemoryMb,
      backendUsed: engine.backendUsed,
    });
  } catch (err) {
    if (loadGen !== currentLoadGeneration) return;
    if (signal.aborted) {
      post({ type: "load-error", message: "Download canceled." });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    post({ type: "load-error", message: msg });
  }
}

async function handleSwitchLanguage(
  language: PrimaryLanguage,
  voiceId: string,
  switchGen: number
): Promise<void> {
  isPaused = true;
  await stopActiveSynthesisLoop();
  audioPort?.postMessage({ type: "flush" });
  await opfs.clearActiveRecording();
  currentClauses = [];
  scheduler?.setDocument([]);

  if (switchGen !== currentSwitchGeneration) return;
  const controller = new AbortController();
  switchAbort = controller;
  const signal = controller.signal;

  try {
    await ensureVoicePackLoaded(voiceId, signal);
    if (signal.aborted || switchGen !== currentSwitchGeneration) return;

    activeLanguage = language;
    activeVoiceId = voiceId;
    post({
      type: "engine-loaded",
      language,
      voiceId,
      gpuMemoryMb: engine?.estimatedMemoryMb ?? 0,
      backendUsed: engine?.backendUsed ?? profile?.tier ?? "wasm-simd",
    });
  } catch (err) {
    if (signal.aborted || switchGen !== currentSwitchGeneration) return;
    const msg = err instanceof Error ? err.message : String(err);
    post({ type: "load-error", message: msg, duringLanguageSwitch: language });
  }
}

async function runSynthesisLoop(genId: number): Promise<void> {
  if (!engine || !activeVoicePack || !scheduler) return;

  const voiceMeta = getVoiceById(activeVoiceId);
  const langCode: LanguageCode = voiceMeta.language;

  while (genId === currentRunGeneration) {
    if (isPaused) {
      await new Promise<void>((resolve) => {
        pauseResumeResolver = resolve;
      });
      continue;
    }

    const clause = scheduler.nextClauseToSynthesize();
    if (!clause) {
      post({ type: "playback-complete" });
      break;
    }

    const { tokenIds } = g2p.tokenize(clause.text, langCode);
    if (tokenIds.length <= 2) {
      if (opfs.isPersistent) {
        await opfs.writeClausePcm16(clause.clauseId, new Uint8Array(0));
        reportOpfsDegradedIfNeeded();
      }
      if (genId !== currentRunGeneration) break;
      scheduler.markCached(clause.clauseId);
      continue;
    }

    const result = await engine.synthesizeTokens(tokenIds, activeVoicePack, activeSpeed);
    if (genId !== currentRunGeneration) break;

    const audioSec = result.pcm.length / result.sampleRate;
    const { rtf, needsPrebuffer } = scheduler.recordTiming(audioSec, result.computeMs);

    let wroteToOpfs = false;
    if (opfs.isPersistent) {
      const pcm16 = float32ToInt16Pcm(result.pcm);
      await opfs.writeClausePcm16(clause.clauseId, pcm16);
      wroteToOpfs = opfs.isPersistent;
      reportOpfsDegradedIfNeeded();
    }
    if (genId !== currentRunGeneration) break;

    if (wroteToOpfs || !opfs.isPersistent) {
      scheduler.markCached(clause.clauseId);
    }

    if (audioPort) {
      const samples =
        result.pcm.byteOffset === 0 && result.pcm.byteLength === result.pcm.buffer.byteLength
          ? result.pcm
          : result.pcm.slice();
      audioPort.postMessage({ type: "chunk", clauseId: clause.clauseId, samples }, [samples.buffer]);
    }

    const ttfaMs = !sentFirstAudio ? Math.round(performance.now() - firstAudioStartTs) : undefined;
    sentFirstAudio = true;

    post({
      type: "clause-synthesized",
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
  text?: string;
  language?: PrimaryLanguage;
  voiceId?: string;
  speed?: number;
}): Promise<void> {
  if (!engine || !activeVoicePack || !scheduler) {
    post({ type: "export-error", message: "Load the voice engine before downloading audio." });
    return;
  }
  if (!opfs.isPersistent) {
    post({
      type: "export-error",
      message: opfs.unavailableReason ?? "Download unavailable when browser disk storage is restricted.",
    });
    return;
  }

  const wasPlaying = !isPaused;
  try {
    // Pause streaming loop cleanly before backfilling on the shared ONNX session
    isPaused = true;
    await stopActiveSynthesisLoop();

    if (msg.text !== undefined) {
      const targetLang = msg.language ?? activeLanguage;
      const targetVoice = msg.voiceId ?? activeVoiceId;
      activeLanguage = targetLang;
      activeVoiceId = targetVoice;
      activeSpeed = msg.speed ?? activeSpeed;
      await ensureVoicePackLoaded(targetVoice);
      currentClauses = splitIntoClauses(msg.text, getVoiceById(targetVoice).primaryLanguage, {
        openingMaxChars: profile?.openingMaxChars,
        steadyMaxChars: profile?.steadyMaxChars,
      });
      await opfs.clearActiveRecording();
      currentRunGeneration = scheduler.setDocument(currentClauses);
      post({ type: "clauses-ready", clauses: currentClauses });
    }

    const missing = scheduler.missingClausesForFullExport();
    const total = currentClauses.length;
    let completed = total - missing.length;
    post({ type: "export-progress", completed, total });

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
      post({ type: "export-progress", completed, total });
    }

    const orderedIds = currentClauses.map((c) => c.clauseId);
    const { parts, totalBytes } = await opfs.getOrderedClauseParts(orderedIds);
    const blob = assembleWavBlob(parts, totalBytes, KOKORO_SAMPLE_RATE);
    const blobUrl = URL.createObjectURL(blob);
    const filename = `kokoro-${activeLanguage}-${activeVoiceId}.wav`;
    post({ type: "export-ready", blobUrl, filename });
  } catch (err) {
    post({ type: "export-error", message: err instanceof Error ? err.message : String(err) });
  } finally {
    if (wasPlaying && currentClauses.length > 0) {
      isPaused = false;
      scheduleSynthesisLoop(currentRunGeneration);
    }
  }
}

async function processQueuedMessage(msg: WorkerInboundMessage, transferredPort?: MessagePort): Promise<void> {
  switch (msg.type) {
    case "init":
      await handleInit(msg.modelBaseUrl, msg.audioPort ?? transferredPort);
      break;
    case "load-engine": {
      const loadGen = currentLoadGeneration;
      await handleLoadEngine(msg.language, msg.voiceId, loadGen);
      break;
    }
    case "switch-language": {
      const switchGen = currentSwitchGeneration;
      await handleSwitchLanguage(msg.language, msg.voiceId, switchGen);
      break;
    }
    case "speak": {
      if (!engine) {
        currentLoadGeneration++;
        loadAbort?.abort();
        await handleLoadEngine(msg.language, msg.voiceId, currentLoadGeneration);
        if (!engine) return;
      }
      await stopActiveSynthesisLoop();
      activeLanguage = msg.language;
      activeVoiceId = msg.voiceId;
      activeSpeed = msg.speed;
      await ensureVoicePackLoaded(msg.voiceId);
      isPaused = false;
      sentFirstAudio = false;
      firstAudioStartTs = performance.now();

      currentClauses = splitIntoClauses(msg.text, getVoiceById(msg.voiceId).primaryLanguage, {
        openingMaxChars: profile?.openingMaxChars,
        steadyMaxChars: profile?.steadyMaxChars,
      });
      audioPort?.postMessage({ type: "flush" });
      await opfs.clearActiveRecording();
      currentRunGeneration = scheduler!.setDocument(currentClauses);
      if (msg.startParagraph !== undefined && msg.startParagraph > 0) {
        currentRunGeneration = scheduler!.jumpToParagraph(msg.startParagraph).generationId;
      }
      wakePauseWaiter();
      post({ type: "clauses-ready", clauses: currentClauses });
      scheduleSynthesisLoop(currentRunGeneration);
      break;
    }
    case "jump-paragraph": {
      if (!scheduler) return;
      await stopActiveSynthesisLoop();
      isPaused = false;
      sentFirstAudio = false;
      firstAudioStartTs = performance.now();
      audioPort?.postMessage({ type: "flush" });
      currentRunGeneration = scheduler.jumpToParagraph(msg.paragraphIndex).generationId;
      wakePauseWaiter();
      scheduleSynthesisLoop(currentRunGeneration);
      break;
    }
    case "jump-clause": {
      if (!scheduler) return;
      await stopActiveSynthesisLoop();
      isPaused = false;
      audioPort?.postMessage({ type: "flush" });
      currentRunGeneration = scheduler.jumpToClauseIndex(msg.clauseIndex).generationId;
      wakePauseWaiter();
      scheduleSynthesisLoop(currentRunGeneration);
      break;
    }
    case "update-voice-speed": {
      if (!scheduler) return;
      await stopActiveSynthesisLoop();
      activeVoiceId = msg.voiceId;
      activeSpeed = msg.speed;
      await ensureVoicePackLoaded(msg.voiceId);
      audioPort?.postMessage({ type: "flush" });
      await opfs.clearActiveRecording();
      currentRunGeneration = scheduler.invalidateRecording(true);
      wakePauseWaiter();
      if (!isPaused && currentClauses.length > 0) {
        scheduleSynthesisLoop(currentRunGeneration);
      }
      break;
    }
    case "stop-for-edit":
      isPaused = true;
      if (msg.invalidateAudio) {
        await stopActiveSynthesisLoop();
        audioPort?.postMessage({ type: "flush" });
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
}

ctx.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === "cancel-load") {
    loadAbort?.abort();
    return;
  }
  if (msg.type === "pause") {
    isPaused = true;
    return;
  }
  if (msg.type === "resume") {
    isPaused = false;
    wakePauseWaiter();
    if (activeLoopGen !== currentRunGeneration && currentClauses.length > 0 && engine && scheduler) {
      scheduleSynthesisLoop(currentRunGeneration);
    }
    return;
  }

  if (msg.type === "load-engine") {
    currentLoadGeneration++;
    loadAbort?.abort();
  } else if (msg.type === "switch-language") {
    currentSwitchGeneration++;
    switchAbort?.abort();
  }

  const transferredPort = event.ports[0];
  messageQueue = messageQueue
    .catch(() => {})
    .then(() => processQueuedMessage(msg, transferredPort))
    .catch((err) => {
      post({
        type: "synthesis-error",
        message: err instanceof Error ? err.message : String(err),
      });
    });
};
