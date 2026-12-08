import * as ort from "onnxruntime-web/webgpu";
import type { DeviceCapabilityProfile, ExecutionTier } from "./probe";

export const DEFAULT_HF_MODEL_BASE_URL =
  "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main";

export const VOICE_ROW_FLOATS = 256;
export const MAX_VOICE_ROWS = 510;
export const MIN_VOICE_BYTES = MAX_VOICE_ROWS * VOICE_ROW_FLOATS * 4;
export const KOKORO_SAMPLE_RATE = 24000;

export interface KokoroModelSpec {
  modelPath: string;
  opfsKey: string;
  approxMb: number;
  executionProviders: ("webgpu" | "wasm")[];
}

export const WEBGPU_FP32_MODEL_SPEC: KokoroModelSpec = {
  modelPath: "onnx/model.onnx",
  opfsKey: "kokoro_onnx_fp32_v1.onnx",
  approxMb: 326,
  executionProviders: ["webgpu"],
};

export const WASM_Q8_MODEL_SPEC: KokoroModelSpec = {
  modelPath: "onnx/model_quantized.onnx",
  opfsKey: "kokoro_onnx_q8_v1.onnx",
  approxMb: 92,
  executionProviders: ["wasm"],
};

export function selectModelSpec(profile: DeviceCapabilityProfile): KokoroModelSpec {
  // kokoro-82m model_fp16.onnx overflows InstanceNorm1d(eps=1e-5) to NaN on WebGPU shader-f16;
  // desktop WebGPU uses exact FP32 model.onnx while mobile and CPU fallback use compact 92 MB Q8 WASM.
  if (!profile.isMobile && (profile.tier === "webgpu-f16" || profile.tier === "webgpu-f32")) {
    return WEBGPU_FP32_MODEL_SPEC;
  }
  return WASM_Q8_MODEL_SPEC;
}

export function extractVoiceStyleF32(voicePackF32: Float32Array, phonemeCount: number): Float32Array {
  const availableRows = Math.floor(voicePackF32.length / VOICE_ROW_FLOATS);
  if (availableRows <= 0) {
    throw new Error(`Invalid voice pack length: ${voicePackF32.length} floats`);
  }
  const rowIdx = Math.max(0, Math.min(availableRows - 1, phonemeCount));
  const offset = rowIdx * VOICE_ROW_FLOATS;
  return voicePackF32.subarray(offset, offset + VOICE_ROW_FLOATS);
}

export interface OnnxClauseResult {
  pcm: Float32Array;
  sampleRate: number;
  computeMs: number;
  backendUsed: ExecutionTier;
}

let ortEnvConfigured = false;

function configureOrtEnv(): void {
  if (ortEnvConfigured) return;
  const origin =
    typeof self !== "undefined" && self.location?.origin && self.location.origin !== "null"
      ? self.location.origin
      : "";
  ort.env.wasm.wasmPaths = `${origin}/ort/`;
  ort.env.wasm.proxy = false;
  const isolated = typeof self !== "undefined" && Boolean((self as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 1;
  ort.env.wasm.numThreads = isolated ? Math.min(4, cores) : 1;
  ortEnvConfigured = true;
}

export class KokoroOnnxEngine {
  readonly profile: DeviceCapabilityProfile;
  readonly modelBytesLength: number;
  private session: ort.InferenceSession;
  private readonly outputName: string;
  private activeBackend: ExecutionTier;
  private disposed = false;

  private constructor(
    session: ort.InferenceSession,
    profile: DeviceCapabilityProfile,
    modelBytesLength: number,
    activeBackend: ExecutionTier
  ) {
    this.session = session;
    this.profile = profile;
    this.modelBytesLength = modelBytesLength;
    this.outputName = session.outputNames[0] ?? "waveform";
    this.activeBackend = activeBackend;
  }

  static async create(
    modelBytes: Uint8Array,
    profile: DeviceCapabilityProfile,
    executionProviders: ("webgpu" | "wasm")[]
  ): Promise<KokoroOnnxEngine> {
    configureOrtEnv();
    const wantsWebGpu = executionProviders.includes("webgpu") && profile.tier !== "wasm-simd";

    if (wantsWebGpu) {
      try {
        const session = await ort.InferenceSession.create(modelBytes, {
          executionProviders: ["webgpu"],
          graphOptimizationLevel: "all",
        });
        return new KokoroOnnxEngine(session, profile, modelBytes.byteLength, profile.tier);
      } catch (gpuErr) {
        console.warn("[KokoroOnnxEngine] WebGPU session creation failed; falling back to WASM SIMD:", gpuErr);
      }
    }

    const wasmSession = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    return new KokoroOnnxEngine(wasmSession, profile, modelBytes.byteLength, "wasm-simd");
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

    const bigIds = new BigInt64Array(tokenIds.length);
    for (let i = 0; i < tokenIds.length; i++) {
      bigIds[i] = BigInt(tokenIds[i]);
    }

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
      const rawData = outTensor.data as Float32Array;
      const pcm = new Float32Array(rawData.length);
      let finiteCount = 0;
      let peak = 0;
      for (let i = 0; i < rawData.length; i++) {
        const v = rawData[i];
        if (Number.isFinite(v)) {
          const clamped = v > 1 ? 1 : v < -1 ? -1 : v;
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
