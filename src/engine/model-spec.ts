import type { DeviceCapabilityProfile } from "./probe";

export const DEFAULT_HF_MODEL_BASE_URL =
  "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main";

export const VOICE_ROW_FLOATS = 256;
const MAX_VOICE_ROWS = 510;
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
