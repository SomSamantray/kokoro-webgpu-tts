import { BrowserG2PManager } from "../g2p";
import { splitIntoClauses, type DocumentClause } from "../g2p/segmenter";
import type { LanguageCode, PrimaryLanguage } from "../g2p/vocab";
import { OpfsWorkspace } from "../storage/opfs";
import { assembleWavBlob, float32ToInt16Pcm } from "../storage/wav";
import {
  createSyntheticKokoBundle,
  parseKokoBinary,
  type ParsedKokoBundle,
  type RemoteAssetManifest,
} from "./format";
import { probeDeviceCapabilities, type DeviceCapabilityProfile, type ExecutionTier } from "./probe";
import { ClausePriorityScheduler } from "./scheduler";
import { getVoiceById } from "./voices";
import { WasmSimdCore } from "./wasm-runtime";
import { KokoroHybridEngine } from "./webgpu/runner";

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
    }
  | { type: "load-progress"; phase: string; percent: number }
  | { type: "engine-loaded"; language: PrimaryLanguage; voiceId: string; gpuMemoryMb: number }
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

let modelBaseUrl = "/models";
let profile: DeviceCapabilityProfile | null = null;
let gpuDevice: GPUDevice | null = null;
let wasmCore: WasmSimdCore | null = null;
let engine: KokoroHybridEngine | null = null;
let activeVoicePack: Uint16Array | null = null;
let loadedVoiceId: string | null = null;
let cachedRemoteManifest: RemoteAssetManifest | null | undefined = undefined;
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
      reason: opfs.unavailableReason ?? "Browser storage became unavailable; live streaming continues without full-file download.",
    });
  }
}

async function fetchOptionalManifest(baseUrl: string, signal?: AbortSignal): Promise<RemoteAssetManifest | null> {
  if (cachedRemoteManifest !== undefined && !signal?.aborted) {
    return cachedRemoteManifest;
  }
  try {
    const res = await fetch(`${baseUrl}/manifest.json`, { signal });
    if (!res.ok) {
      if (res.status === 404) cachedRemoteManifest = null;
      return null;
    }
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("json")) {
      cachedRemoteManifest = null;
      return null;
    }
    const data = (await res.json()) as RemoteAssetManifest;
    const valid = data && typeof data === "object" && "model" in data ? data : null;
    cachedRemoteManifest = valid;
    return valid;
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

async function verifySha256IfPresent(bytes: Uint8Array, expectedHex?: string): Promise<void> {
  if (!expectedHex || typeof crypto === "undefined" || !crypto.subtle) return;
  const copy = toOwnedArrayBuffer(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  const actualHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  if (actualHex !== expectedHex.toLowerCase()) {
    throw new Error(`Integrity mismatch: expected sha256 ${expectedHex.slice(0, 12)}, got ${actualHex.slice(0, 12)}`);
  }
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

function attachDeviceLostHandler(device: GPUDevice | null): void {
  if (!device || !device.lost) return;
  void device.lost.then(() => {
    if (gpuDevice === device) {
      gpuDevice = null;
    }
    engine?.disableGpuFallback();
    if (profile && profile.tier !== "wasm-simd") {
      profile = {
        ...profile,
        tier: "wasm-simd",
        adapterName: "WASM SIMD CPU",
        hasShaderF16: false,
        footerLabel: "Local CPU fallback",
      };
    }
  });
}

async function handleInit(baseUrl: string, port?: MessagePort): Promise<void> {
  modelBaseUrl = baseUrl.replace(/\/+$/, "");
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
    gpuDevice = probed.device;
    attachDeviceLostHandler(gpuDevice);
    scheduler = new ClausePriorityScheduler(profile.tier, profile.lookaheadClauses);

    const modelCachedInOpfs = await opfs.hasCacheEntry("kokoro_model_v1.koko");

    post({
      type: "ready-probe",
      profile,
      opfsPersistent: opfs.isPersistent,
      opfsReason: opfs.unavailableReason,
      modelCachedInOpfs,
    });
  })();

  await initPromise;
}

async function fetchWithProgress(
  url: string,
  signal: AbortSignal,
  phase: string,
  fallbackTotal: number,
  loadGen?: number
): Promise<Uint8Array> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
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

async function ensureVoicePackLoaded(
  voiceId: string,
  signal?: AbortSignal,
  remoteManifest?: RemoteAssetManifest | null
): Promise<Uint16Array> {
  if (activeVoicePack && loadedVoiceId === voiceId) {
    return activeVoicePack;
  }

  const cachedVoice = await opfs.get(`voice_${voiceId}.bin`);
  if (cachedVoice && cachedVoice.byteLength >= 2 && cachedVoice.byteLength % 2 === 0) {
    activeVoicePack = new Uint16Array(toOwnedArrayBuffer(cachedVoice));
    loadedVoiceId = voiceId;
    return activeVoicePack;
  }

  const manifest = remoteManifest !== undefined ? remoteManifest : await fetchOptionalManifest(modelBaseUrl, signal);
  const voiceEntry = manifest?.voices?.[voiceId] ?? (manifest?.voices ? Object.values(manifest.voices)[0] : undefined);

  if (voiceEntry) {
    const vRes = await fetch(`${modelBaseUrl}/${voiceEntry.path}`, { signal });
    if (!vRes.ok) throw new Error(`Failed to fetch voice pack (${vRes.status})`);
    const vBytes = new Uint8Array(await vRes.arrayBuffer());
    await verifySha256IfPresent(vBytes, voiceEntry.sha256);
    await opfs.set(`voice_${voiceId}.bin`, vBytes);
    activeVoicePack = new Uint16Array(toOwnedArrayBuffer(vBytes));
    loadedVoiceId = voiceId;
    return activeVoicePack;
  }

  const synthVoice = createSyntheticKokoBundle().voicePackF16;
  await opfs.set(`voice_${voiceId}.bin`, new Uint8Array(synthVoice.buffer));
  activeVoicePack = synthVoice;
  loadedVoiceId = voiceId;
  return activeVoicePack;
}

async function rehydrateG2pPack(
  language: PrimaryLanguage,
  remoteManifest: RemoteAssetManifest | null
): Promise<void> {
  if (language === "hi") return;
  const g2pEntry = remoteManifest?.g2p?.[language];
  const url = g2pEntry ? `${modelBaseUrl}/${g2pEntry.path}` : null;
  if (url) {
    await g2p.loadLanguagePack(language, url);
    return;
  }
  const cachedKey = `g2p_${language}_v1`;
  if (await opfs.hasCacheEntry(cachedKey)) {
    await g2p.loadLanguagePack(language, `opfs://${cachedKey}`, async () => {
      throw new Error("Cached G2P pack missing");
    });
  }
}

async function loadWeightsAndVoice(
  language: PrimaryLanguage,
  voiceId: string,
  signal: AbortSignal,
  loadGen: number,
  cachedModel: Uint8Array | null
): Promise<{ bundle: ParsedKokoBundle; voicePack: Uint16Array }> {
  let bundle: ParsedKokoBundle | null = null;
  if (cachedModel) {
    try {
      post({ type: "load-progress", phase: "Loading cached weights from OPFS", percent: 80 });
      bundle = parseKokoBinary(toOwnedArrayBuffer(cachedModel));
    } catch {
      await opfs.deleteCacheEntry("kokoro_model_v1.koko");
      bundle = null;
    }
  }

  if (bundle) {
    const remoteManifest = await fetchOptionalManifest(modelBaseUrl, signal);
    const [voicePack] = await Promise.all([
      ensureVoicePackLoaded(voiceId, signal, remoteManifest),
      rehydrateG2pPack(language, remoteManifest),
    ]);
    return { bundle, voicePack };
  }

  const remoteManifest = await fetchOptionalManifest(modelBaseUrl, signal);
  if (remoteManifest && remoteManifest.model) {
    const modelBytes = await fetchWithProgress(
      `${modelBaseUrl}/${remoteManifest.model.path}`,
      signal,
      "Downloading Kokoro-82M weights",
      remoteManifest.model.bytes,
      loadGen
    );
    await verifySha256IfPresent(modelBytes, remoteManifest.model.sha256);

    const [voicePack] = await Promise.all([
      ensureVoicePackLoaded(voiceId, signal, remoteManifest),
      rehydrateG2pPack(language, remoteManifest),
      opfs.set("kokoro_model_v1.koko", modelBytes),
    ]);
    return {
      bundle: parseKokoBinary(toOwnedArrayBuffer(modelBytes)),
      voicePack,
    };
  }

  if (loadGen === currentLoadGeneration) {
    post({ type: "load-progress", phase: "Preparing local Kokoro engine", percent: 55 });
  }
  const synth = createSyntheticKokoBundle();
  await Promise.all([
    opfs.set("kokoro_model_v1.koko", new Uint8Array(synth.bundleBuffer)),
    opfs.set(`voice_${voiceId}.bin`, new Uint8Array(synth.voicePackF16.buffer)),
  ]);
  activeVoicePack = synth.voicePackF16;
  loadedVoiceId = voiceId;
  return {
    bundle: parseKokoBinary(synth.bundleBuffer),
    voicePack: synth.voicePackF16,
  };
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
    post({ type: "load-progress", phase: "Initializing WASM SIMD core", percent: 5 });
    const [loadedWasm, cachedModel] = await Promise.all([
      wasmCore ? Promise.resolve(wasmCore) : WasmSimdCore.loadFromUrl("/wasm/kokoro_simd.wasm"),
      opfs.get("kokoro_model_v1.koko"),
    ]);
    wasmCore = loadedWasm;
    if (signal.aborted || loadGen !== currentLoadGeneration) return;

    const { bundle, voicePack } = await loadWeightsAndVoice(
      language,
      voiceId,
      signal,
      loadGen,
      cachedModel
    );
    if (signal.aborted || loadGen !== currentLoadGeneration) return;

    post({ type: "load-progress", phase: "Compiling GPU shaders", percent: 94 });
    const created = await KokoroHybridEngine.create(bundle, profile!, wasmCore, gpuDevice);
    if (signal.aborted || loadGen !== currentLoadGeneration) {
      created.destroy();
      return;
    }

    engine?.destroy();
    engine = created;
    activeVoicePack = voicePack;
    loadedVoiceId = voiceId;
    activeLanguage = language;
    activeVoiceId = voiceId;

    post({ type: "load-progress", phase: "Ready", percent: 100 });
    post({
      type: "engine-loaded",
      language,
      voiceId,
      gpuMemoryMb: engine.estimatedGpuMemoryMb,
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
    const manifest = await fetchOptionalManifest(modelBaseUrl, signal);
    await Promise.all([
      rehydrateG2pPack(language, manifest),
      ensureVoicePackLoaded(voiceId, signal, manifest),
    ]);
    if (signal.aborted || switchGen !== currentSwitchGeneration) return;

    activeLanguage = language;
    activeVoiceId = voiceId;
    post({
      type: "engine-loaded",
      language,
      voiceId,
      gpuMemoryMb: engine?.estimatedGpuMemoryMb ?? 0,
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
      gpuMemoryMb: engine.estimatedGpuMemoryMb,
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
    // Pause streaming loop cleanly before backfilling on the shared static GPU arena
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
    const blob = assembleWavBlob(parts, totalBytes, 24000);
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
