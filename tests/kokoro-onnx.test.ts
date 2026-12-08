import { describe, expect, it } from "vitest";
import {
  extractVoiceStyleF32,
  selectModelSpec,
  VOICE_ROW_FLOATS,
  WASM_Q8_MODEL_SPEC,
  WEBGPU_FP32_MODEL_SPEC,
} from "../src/engine/kokoro-onnx";
import type { DeviceCapabilityProfile } from "../src/engine/probe";

const BASE_PROFILE: DeviceCapabilityProfile = {
  tier: "webgpu-f16",
  adapterName: "Apple M2",
  hasShaderF16: true,
  isMobile: false,
  maxStorageBufferBindingSize: 256 * 1024 * 1024,
  openingMaxChars: 58,
  steadyMaxChars: 165,
  maxFrames: 1600,
  lookaheadClauses: 4,
  footerLabel: "Runs locally via WebGPU",
};

describe("KokoroOnnxEngine model selection and voice-style indexing", () => {
  it("selects FP32 WebGPU model for desktop WebGPU and compact Q8 WASM model for mobile or CPU fallback", () => {
    expect(selectModelSpec({ ...BASE_PROFILE, tier: "webgpu-f16", isMobile: false })).toEqual(WEBGPU_FP32_MODEL_SPEC);
    expect(selectModelSpec({ ...BASE_PROFILE, tier: "webgpu-f32", isMobile: false })).toEqual(WEBGPU_FP32_MODEL_SPEC);
    expect(selectModelSpec({ ...BASE_PROFILE, tier: "webgpu-f16", isMobile: true })).toEqual(WASM_Q8_MODEL_SPEC);
    expect(selectModelSpec({ ...BASE_PROFILE, tier: "wasm-simd", isMobile: false })).toEqual(WASM_Q8_MODEL_SPEC);
  });

  it("extracts the exact length-conditioned [256] style row and clamps bounds safely", () => {
    const pack = new Float32Array(510 * VOICE_ROW_FLOATS);
    for (let row = 0; row < 510; row++) {
      pack[row * VOICE_ROW_FLOATS] = row + 0.5;
      pack[row * VOICE_ROW_FLOATS + 255] = -row - 0.25;
    }

    const row0 = extractVoiceStyleF32(pack, 0);
    expect(row0.length).toBe(256);
    expect(row0[0]).toBe(0.5);

    const row42 = extractVoiceStyleF32(pack, 42);
    expect(row42[0]).toBe(42.5);
    expect(row42[255]).toBe(-42.25);

    const clampedHigh = extractVoiceStyleF32(pack, 999);
    expect(clampedHigh[0]).toBe(509.5);

    const clampedLow = extractVoiceStyleF32(pack, -10);
    expect(clampedLow[0]).toBe(0.5);

    expect(() => extractVoiceStyleF32(new Float32Array(100), 1)).toThrow(/Invalid voice pack length/);
  });
});
