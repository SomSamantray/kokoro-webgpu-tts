import * as ort from "onnxruntime-web/webgpu";
import {
  KOKORO_SAMPLE_RATE,
  VOICE_ROW_FLOATS,
  extractVoiceStyleF32,
} from "./model-spec";
import type { DeviceCapabilityProfile, ExecutionTier } from "./probe";

export {
  DEFAULT_HF_MODEL_BASE_URL,
  KOKORO_SAMPLE_RATE,
  MIN_VOICE_BYTES,
  VOICE_ROW_FLOATS,
  WASM_Q8_MODEL_SPEC,
  WEBGPU_FP32_MODEL_SPEC,
  extractVoiceStyleF32,
  selectModelSpec,
  type KokoroModelSpec,
} from "./model-spec";

export interface OnnxClauseResult {
  pcm: Float32Array;
  sampleRate: number;
  computeMs: number;
  backendUsed: ExecutionTier;
}

declare const __ORT_VERSION__: string | undefined;

let ortEnvConfigured = false;

function configureOrtEnv(profile: DeviceCapabilityProfile): void {
  if (ortEnvConfigured) return;
  const origin =
    typeof self !== "undefined" && self.location?.origin && self.location.origin !== "null"
      ? self.location.origin
      : "";
  const ortVersion = typeof __ORT_VERSION__ === "string" && __ORT_VERSION__ ? `${__ORT_VERSION__}/` : "";
  ort.env.wasm.wasmPaths = `${origin}/ort/${ortVersion}`;
  ort.env.wasm.proxy = false;
  const isolated = typeof self !== "undefined" && Boolean((self as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 1;
  // Cap mobile threads at 2 to balance 2x+ speedup against Android/iOS tab memory ceilings.
  const maxThreads = profile.isMobile ? 2 : 4;
  ort.env.wasm.numThreads = isolated ? Math.min(maxThreads, cores) : 1;
  ortEnvConfigured = true;
}

export class KokoroOnnxEngine {
  readonly modelBytesLength: number;
  private session: ort.InferenceSession;
  private readonly outputName: string;
  private activeBackend: ExecutionTier;
  private disposed = false;

  private constructor(
    session: ort.InferenceSession,
    modelBytesLength: number,
    activeBackend: ExecutionTier
  ) {
    this.session = session;
    this.modelBytesLength = modelBytesLength;
    this.outputName = session.outputNames[0] ?? "waveform";
    this.activeBackend = activeBackend;
  }

  static async create(
    modelBytes: Uint8Array,
    profile: DeviceCapabilityProfile,
    executionProviders: ("webgpu" | "wasm")[]
  ): Promise<KokoroOnnxEngine> {
    configureOrtEnv(profile);
    const wantsWebGpu = executionProviders.includes("webgpu") && profile.tier !== "wasm-simd";
    const allowsWasm = executionProviders.includes("wasm");

    if (wantsWebGpu) {
      try {
        const session = await ort.InferenceSession.create(modelBytes, {
          executionProviders: ["webgpu"],
          graphOptimizationLevel: "all",
        });
        return new KokoroOnnxEngine(session, modelBytes.byteLength, profile.tier);
      } catch (gpuErr) {
        if (!allowsWasm) {
          throw gpuErr;
        }
        console.warn("[KokoroOnnxEngine] WebGPU session creation failed; falling back to WASM SIMD:", gpuErr);
      }
    }

    const wasmSession = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    return new KokoroOnnxEngine(wasmSession, modelBytes.byteLength, "wasm-simd");
  }

  get backendUsed(): ExecutionTier {
    return this.activeBackend;
  }

  get estimatedMemoryMb(): number {
    return Math.max(1, Math.round((this.modelBytesLength * 1.4) / (1024 * 1024)));
  }

  async synthesizeTokens(
    tokenIds: Int32Array,
    voicePackF32: Float32Array,
    speed = 1.0
  ): Promise<OnnxClauseResult> {
    if (this.disposed) {
      throw new Error("KokoroOnnxEngine has been disposed");
    }
    const t0 = performance.now();
    const clampedSpeed = Math.max(0.5, Math.min(2.0, speed));
    const phonemeCount = Math.max(1, tokenIds.length - 2);
    const styleRow = extractVoiceStyleF32(voicePackF32, phonemeCount);

    const bigIds = BigInt64Array.from(tokenIds, BigInt);

    const inputIdsTensor = new ort.Tensor("int64", bigIds, [1, tokenIds.length]);
    const styleTensor = new ort.Tensor("float32", styleRow.slice(), [1, VOICE_ROW_FLOATS]);
    const speedTensor = new ort.Tensor("float32", new Float32Array([clampedSpeed]), [1]);

    let outputs: ort.InferenceSession.OnnxValueMapType | null = null;
    try {
      outputs = await this.session.run({
        input_ids: inputIdsTensor,
        style: styleTensor,
        speed: speedTensor,
      });
      const outTensor = outputs[this.outputName] ?? outputs.waveform ?? Object.values(outputs)[0];
      if (!outTensor) {
        throw new Error("Kokoro ONNX inference returned no waveform tensor");
      }
      if (!(outTensor.data instanceof Float32Array)) {
        throw new Error(`Kokoro ONNX inference returned unexpected tensor type (${outTensor.type})`);
      }
      const rawData = outTensor.data;
      const pcm = new Float32Array(rawData.length);
      let finiteCount = 0;
      let peak = 0;
      for (let i = 0; i < rawData.length; i++) {
        const v = rawData[i];
        if (Number.isFinite(v)) {
          const clamped = Math.max(-1, Math.min(1, v));
          pcm[i] = clamped;
          const a = Math.abs(clamped);
          if (a > peak) peak = a;
          finiteCount++;
        } else {
          pcm[i] = 0;
        }
      }
      if (pcm.length === 0 || finiteCount === 0 || peak < 1e-5) {
        throw new Error(`Kokoro ONNX inference produced invalid audio (len=${pcm.length}, peak=${peak})`);
      }
      return {
        pcm,
        sampleRate: KOKORO_SAMPLE_RATE,
        computeMs: performance.now() - t0,
        backendUsed: this.activeBackend,
      };
    } finally {
      inputIdsTensor.dispose();
      styleTensor.dispose();
      speedTensor.dispose();
      if (outputs) {
        for (const val of Object.values(outputs)) {
          val.dispose();
        }
      }
    }
  }

  async destroy(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.session.release().catch(() => {});
  }
}
