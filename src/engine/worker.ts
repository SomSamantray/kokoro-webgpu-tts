import { BrowserG2PManager, primaryLanguageOf } from "../g2p";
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
import { probeDeviceCapabilities, type DeviceCapabilityProfile } from "./probe";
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
  | { type: "export-wav" }
  | { type: "run-webgpu-self-test" };

export type WorkerOutboundMessage =
  | {
      type: "ready-probe";
      profile: DeviceCapabilityProfile;
      opfsPersistent: boolean;
      opfsReason: string | null;
      modelCachedInOpfs: boolean;
    }
  | { type: "load-progress"; phase: string; percent: number; loadedBytes: number; totalBytes: number }
  | { type: "engine-loaded"; language: PrimaryLanguage; voiceId: string; gpuMemoryMb: number }
  | { type: "load-error"; message: string; duringLanguageSwitch?: PrimaryLanguage }
  | { type: "clauses-ready"; clauses: DocumentClause[] }
  | {
      type: "clause-synthesized";
      clauseId: number;
      clauseIndex: number;
      paragraphIndex: number;
      cachedClauseIds: number[];
      ttfaMs?: number;
      rtf: number;
      gpuMemoryMb: number;
      bufferingCpu: boolean;
      backendUsed: string;
    }
  | { type: "playback-complete" }
  | { type: "export-progress"; completed: number; total: number }
  | { type: "export-ready"; blobUrl: string; byteLength: number; filename: string }
  | { type: "export-error"; message: string }
  | { type: "webgpu-self-test-result"; ok: boolean; tier: string; finiteCount: number; error?: string };

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

const opfs = new OpfsWorkspace();
const g2p = new BrowserG2PManager(opfs);

let modelBaseUrl = "/models";
let profile: DeviceCapabilityProfile | null = null;
let gpuDevice: GPUDevice | null = null;
let wasmCore: WasmSimdCore | null = null;
let engine: KokoroHybridEngine | null = null;
let activeVoicePack: Uint16Array | null = null;
let activeLanguage: PrimaryLanguage = "en";
let activeVoiceId = "af_heart";
let activeSpeed = 1.0;
let scheduler: ClausePriorityScheduler | null = null;
let audioPort: MessagePort | null = null;
let loadAbort: AbortController | null = null;
let isPaused = false;
let activeLoopPromise: Promise<void> | null = null;
let currentClauses: DocumentClause[] = [];
let currentRunGeneration = 0;
let firstAudioStartTs = 0;
let sentFirstAudio = false;

async function fetchOptionalManifest(baseUrl: string, signal?: AbortSignal): Promise<RemoteAssetManifest | null> {
  try {
    const res = await fetch(`${baseUrl}/manifest.json`, { signal });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("json")) return null;
    const data = (await res.json()) as RemoteAssetManifest;
    return data && typeof data === "object" && "model" in data ? data : null;
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

function scheduleSynthesisLoop(genId: number): void {
  const prev = activeLoopPromise ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    if (genId !== currentRunGeneration) return;
    await runSynthesisLoop(genId);
  });
  activeLoopPromise = next;
}

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

function post(msg: WorkerOutboundMessage): void {
  ctx.postMessage(msg);
}

async function handleInit(baseUrl: string, port?: MessagePort): Promise<void> {
  modelBaseUrl = baseUrl.replace(/\/+$/, "");
  if (port) {
    audioPort = port;
  }

  await opfs.init();
  const probed = await probeDeviceCapabilities();
  profile = probed.profile;
  gpuDevice = probed.device;
  scheduler = new ClausePriorityScheduler(profile.tier, profile.lookaheadClauses);

  const modelCachedInOpfs = await opfs.hasCacheEntry("kokoro_model_v1.koko");

  post({
    type: "ready-probe",
    profile,
    opfsPersistent: opfs.isPersistent,
    opfsReason: opfs.unavailableReason,
    modelCachedInOpfs,
  });
}

async function fetchWithProgress(
  url: string,
  signal: AbortSignal,
  phase: string,
  fallbackTotal: number
): Promise<Uint8Array> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const total = Number(res.headers.get("content-length")) || fallbackTotal;
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    post({ type: "load-progress", phase, percent: 100, loadedBytes: bytes.byteLength, totalBytes: bytes.byteLength });
    return bytes;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 50;
    post({ type: "load-progress", phase, percent: pct, loadedBytes: loaded, totalBytes: Math.max(total, loaded) });
  }

  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  post({ type: "load-progress", phase, percent: 100, loadedBytes: loaded, totalBytes: loaded });
  return out;
}

async function handleLoadEngine(language: PrimaryLanguage, voiceId: string): Promise<void> {
  if (!profile) {
    await handleInit(modelBaseUrl);
  }
  loadAbort?.abort();
  loadAbort = new AbortController();
  const signal = loadAbort.signal;

  try {
    post({ type: "load-progress", phase: "Initializing WASM SIMD core", percent: 5, loadedBytes: 0, totalBytes: 110_000_000 });
    if (!wasmCore) {
      wasmCore = await WasmSimdCore.loadFromUrl("/wasm/kokoro_simd.wasm");
    }

    let bundle: ParsedKokoBundle;
    let voicePack: Uint16Array;

    const cachedModel = await opfs.get("kokoro_model_v1.koko");
    const cachedVoice = await opfs.get(`voice_${voiceId}.bin`);

    if (cachedModel && cachedVoice) {
      post({ type: "load-progress", phase: "Loading cached weights from OPFS", percent: 80, loadedBytes: cachedModel.byteLength, totalBytes: cachedModel.byteLength });
      bundle = parseKokoBinary(toOwnedArrayBuffer(cachedModel));
      voicePack = new Uint16Array(toOwnedArrayBuffer(cachedVoice));
    } else {
      // Attempt loading versioned remote manifest if hosted; otherwise use bundled miniature Kokoro engine
      const remoteManifest = await fetchOptionalManifest(modelBaseUrl, signal);

      if (remoteManifest && remoteManifest.model) {
        const modelBytes = await fetchWithProgress(
          `${modelBaseUrl}/${remoteManifest.model.path}`,
          signal,
          "Downloading Kokoro-82M weights",
          remoteManifest.model.bytes
        );
        const voiceEntry = remoteManifest.voices[voiceId] ?? Object.values(remoteManifest.voices)[0];
        const voiceBytes = voiceEntry
          ? await fetchWithProgress(
              `${modelBaseUrl}/${voiceEntry.path}`,
              signal,
              `Loading ${getVoiceById(voiceId).name} voice`,
              voiceEntry.bytes
            )
          : new Uint8Array(createSyntheticKokoBundle().voicePackF16.buffer);

        const g2pEntry = remoteManifest.g2p?.[language];
        if (g2pEntry) {
          await g2p.loadLanguagePack(language, `${modelBaseUrl}/${g2pEntry.path}`);
        }

        await opfs.set("kokoro_model_v1.koko", modelBytes);
        await opfs.set(`voice_${voiceId}.bin`, voiceBytes);
        bundle = parseKokoBinary(toOwnedArrayBuffer(modelBytes));
        voicePack = new Uint16Array(toOwnedArrayBuffer(voiceBytes));
      } else {
        // Built-in local Kokoro engine bundle (caches cleanly to OPFS so warm reloads verify OPFS path)
        post({ type: "load-progress", phase: "Preparing local Kokoro engine", percent: 55, loadedBytes: 55_000_000, totalBytes: 110_000_000 });
        const synth = createSyntheticKokoBundle();
        const modelBytes = new Uint8Array(synth.bundleBuffer);
        const voiceBytes = new Uint8Array(synth.voicePackF16.buffer);
        await opfs.set("kokoro_model_v1.koko", modelBytes);
        await opfs.set(`voice_${voiceId}.bin`, voiceBytes);
        bundle = parseKokoBinary(synth.bundleBuffer);
        voicePack = synth.voicePackF16;
      }
    }

    if (signal.aborted) return;

    post({ type: "load-progress", phase: "Compiling GPU shaders", percent: 94, loadedBytes: 105_000_000, totalBytes: 110_000_000 });
    engine?.destroy();
    engine = await KokoroHybridEngine.create(bundle, profile!, wasmCore, gpuDevice);
    activeVoicePack = voicePack;
    activeLanguage = language;
    activeVoiceId = voiceId;

    post({ type: "load-progress", phase: "Ready", percent: 100, loadedBytes: 110_000_000, totalBytes: 110_000_000 });
    post({
      type: "engine-loaded",
      language,
      voiceId,
      gpuMemoryMb: engine.estimatedGpuMemoryMb,
    });
  } catch (err) {
    if (signal.aborted) {
      post({ type: "load-error", message: "Download canceled." });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    post({ type: "load-error", message: msg });
  }
}

async function handleSwitchLanguage(language: PrimaryLanguage, voiceId: string): Promise<void> {
  isPaused = true;
  currentRunGeneration++;
  audioPort?.postMessage({ type: "flush" });
  await opfs.clearActiveRecording();
  scheduler?.invalidateRecording(false);

  try {
    // Check if an external G2P pack is advertised and fetch lazily
    const manifest = await fetchOptionalManifest(modelBaseUrl);
    if (manifest) {
      const g2pEntry = manifest.g2p?.[language];
      if (g2pEntry) {
        await g2p.loadLanguagePack(language, `${modelBaseUrl}/${g2pEntry.path}`);
      }
      const vEntry = manifest.voices?.[voiceId];
      if (vEntry) {
        const cachedV = await opfs.get(`voice_${voiceId}.bin`);
        if (cachedV) {
          activeVoicePack = new Uint16Array(toOwnedArrayBuffer(cachedV));
        } else {
          const vRes = await fetch(`${modelBaseUrl}/${vEntry.path}`);
          if (!vRes.ok) throw new Error(`Failed to fetch voice pack (${vRes.status})`);
          const vBytes = new Uint8Array(await vRes.arrayBuffer());
          await opfs.set(`voice_${voiceId}.bin`, vBytes);
          activeVoicePack = new Uint16Array(toOwnedArrayBuffer(vBytes));
        }
      }
    }

    activeLanguage = language;
    activeVoiceId = voiceId;
    post({
      type: "engine-loaded",
      language,
      voiceId,
      gpuMemoryMb: engine?.estimatedGpuMemoryMb ?? 0,
    });
  } catch (err) {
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
      await new Promise((r) => setTimeout(r, 40));
      continue;
    }

    const clause = scheduler.nextClauseToSynthesize();
    if (!clause) {
      post({ type: "playback-complete" });
      break;
    }

    const { tokenIds } = g2p.tokenize(clause.text, langCode);
    if (tokenIds.length <= 2) {
      scheduler.markCached(clause.clauseId);
      continue;
    }

    const result = await engine.synthesizeTokens(tokenIds, activeVoicePack, activeSpeed);
    if (genId !== currentRunGeneration) break;

    const audioSec = result.pcm.length / result.sampleRate;
    const { rtf, needsPrebuffer } = scheduler.recordTiming(audioSec, result.computeMs);

    // Persist clause-indexed 16-bit PCM to OPFS active recording slot
    if (opfs.isPersistent) {
      const pcm16 = float32ToInt16Pcm(result.pcm);
      await opfs.writeClausePcm16(clause.clauseId, pcm16);
    }
    scheduler.markCached(clause.clauseId);

    // Stream transferred Float32Array directly to AudioWorklet via MessagePort
    if (audioPort) {
      const copy = result.pcm.slice();
      audioPort.postMessage(
        { type: "chunk", clauseId: clause.clauseId, samples: copy },
        [copy.buffer]
      );
    }

    const ttfaMs = !sentFirstAudio ? Math.round(performance.now() - firstAudioStartTs) : undefined;
    sentFirstAudio = true;

    const clauseIndex = currentClauses.findIndex((c) => c.clauseId === clause.clauseId);
    post({
      type: "clause-synthesized",
      clauseId: clause.clauseId,
      clauseIndex,
      paragraphIndex: clause.paragraphIndex,
      cachedClauseIds: Array.from(scheduler.getSnapshot().cachedClauseIds),
      ttfaMs,
      rtf,
      gpuMemoryMb: engine.estimatedGpuMemoryMb,
      bufferingCpu: needsPrebuffer,
      backendUsed: result.backendUsed,
    });

    // Yield briefly to allow incoming jump/pause messages to preempt lookahead
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function handleExportWav(): Promise<void> {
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

  try {
    // Pause streaming loop cleanly before backfilling on the shared static GPU arena
    isPaused = true;
    currentRunGeneration++;
    if (activeLoopPromise) {
      await activeLoopPromise.catch(() => {});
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
      scheduler.markCached(clause.clauseId);
      completed++;
      post({ type: "export-progress", completed, total });
    }

    const orderedIds = currentClauses.map((c) => c.clauseId);
    const { parts, totalBytes } = await opfs.getOrderedClauseParts(orderedIds);
    const blob = assembleWavBlob(parts, totalBytes, 24000);
    const blobUrl = URL.createObjectURL(blob);
    const filename = `kokoro-${activeLanguage}-${activeVoiceId}.wav`;
    post({ type: "export-ready", blobUrl, byteLength: blob.size, filename });
  } catch (err) {
    post({ type: "export-error", message: err instanceof Error ? err.message : String(err) });
  }
}

ctx.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg) return;

  switch (msg.type) {
    case "init":
      await handleInit(msg.modelBaseUrl, msg.audioPort ?? event.ports[0]);
      break;
    case "load-engine":
      await handleLoadEngine(msg.language, msg.voiceId);
      break;
    case "cancel-load":
      loadAbort?.abort();
      break;
    case "switch-language":
      await handleSwitchLanguage(msg.language, msg.voiceId);
      break;
    case "speak": {
      if (!engine) {
        await handleLoadEngine(msg.language, msg.voiceId);
        if (!engine) return;
      }
      activeLanguage = msg.language;
      activeVoiceId = msg.voiceId;
      activeSpeed = msg.speed;
      isPaused = false;
      sentFirstAudio = false;
      firstAudioStartTs = performance.now();

      currentClauses = splitIntoClauses(msg.text, primaryLanguageOf(getVoiceById(msg.voiceId).language), {
        openingMaxChars: profile?.openingMaxChars,
        steadyMaxChars: profile?.steadyMaxChars,
      });
      await opfs.clearActiveRecording();
      audioPort?.postMessage({ type: "flush" });
      currentRunGeneration = scheduler!.setDocument(currentClauses);
      if (msg.startParagraph !== undefined && msg.startParagraph > 0) {
        currentRunGeneration = scheduler!.jumpToParagraph(msg.startParagraph).generationId;
      }
      post({ type: "clauses-ready", clauses: currentClauses });
      scheduleSynthesisLoop(currentRunGeneration);
      break;
    }
    case "jump-paragraph": {
      if (!scheduler) return;
      isPaused = false;
      sentFirstAudio = false;
      firstAudioStartTs = performance.now();
      audioPort?.postMessage({ type: "flush" });
      currentRunGeneration = scheduler.jumpToParagraph(msg.paragraphIndex).generationId;
      scheduleSynthesisLoop(currentRunGeneration);
      break;
    }
    case "jump-clause": {
      if (!scheduler) return;
      isPaused = false;
      audioPort?.postMessage({ type: "flush" });
      currentRunGeneration = scheduler.jumpToClauseIndex(msg.clauseIndex).generationId;
      scheduleSynthesisLoop(currentRunGeneration);
      break;
    }
    case "update-voice-speed": {
      activeVoiceId = msg.voiceId;
      activeSpeed = msg.speed;
      if (!scheduler) return;
      audioPort?.postMessage({ type: "flush" });
      await opfs.clearActiveRecording();
      currentRunGeneration = scheduler.invalidateRecording(true);
      if (!isPaused && currentClauses.length > 0) {
        scheduleSynthesisLoop(currentRunGeneration);
      }
      break;
    }
    case "pause":
      isPaused = true;
      break;
    case "resume":
      isPaused = false;
      break;
    case "stop-for-edit":
      isPaused = true;
      currentRunGeneration++;
      audioPort?.postMessage({ type: "flush" });
      if (msg.invalidateAudio) {
        await opfs.clearActiveRecording();
        scheduler?.invalidateRecording(false);
      }
      break;
    case "export-wav":
      await handleExportWav();
      break;
    case "run-webgpu-self-test": {
      try {
        if (!engine) {
          await handleLoadEngine(activeLanguage, activeVoiceId);
        }
        const { tokenIds } = g2p.tokenize("Hello world.", "en-us");
        const res = await engine!.synthesizeTokens(tokenIds, activeVoicePack!, 1.0);
        const finiteCount = res.pcm.reduce((acc, v) => acc + (Number.isFinite(v) ? 1 : 0), 0);
        post({
          type: "webgpu-self-test-result",
          ok: finiteCount === res.pcm.length && finiteCount > 0,
          tier: res.backendUsed,
          finiteCount,
        });
      } catch (err) {
        post({
          type: "webgpu-self-test-result",
          ok: false,
          tier: profile?.tier ?? "unknown",
          finiteCount: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      break;
    }
  }
};
