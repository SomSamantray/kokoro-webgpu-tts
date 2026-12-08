import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCreate, mockTensorInstances } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  mockTensorInstances: [] as Array<{
    type: string;
    data: ArrayBufferView;
    dims: number[];
    dispose: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock("onnxruntime-web/webgpu", () => {
  class MockTensor {
    type: string;
    data: ArrayBufferView;
    dims: number[];
    dispose = vi.fn();
    constructor(type: string, data: ArrayBufferView, dims: number[]) {
      this.type = type;
      this.data = data;
      this.dims = dims;
      mockTensorInstances.push(this);
    }
  }
  return {
    env: { wasm: { wasmPaths: "", proxy: true, numThreads: 1 } },
    InferenceSession: { create: mockCreate },
    Tensor: MockTensor,
  };
});

import {
  extractVoiceStyleF32,
  KokoroOnnxEngine,
  selectModelSpec,
  VOICE_ROW_FLOATS,
  WASM_Q8_MODEL_SPEC,
  WEBGPU_FP32_MODEL_SPEC,
} from "../src/engine/kokoro-onnx";
import { assertValidVoiceId } from "../src/engine/voices";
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

describe("KokoroOnnxEngine model selection, voice validation, and session lifecycle", () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockTensorInstances.length = 0;
  });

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

  it("enforces voice ID allowlist against path traversal and unknown IDs", () => {
    expect(assertValidVoiceId("af_heart")).toBe("af_heart");
    expect(assertValidVoiceId("hf_alpha")).toBe("hf_alpha");
    expect(assertValidVoiceId("zf_xiaobei")).toBe("zf_xiaobei");
    expect(() => assertValidVoiceId("../secret")).toThrow(/Unsupported voice identifier/);
    expect(() => assertValidVoiceId("af_heart?x=1")).toThrow(/Unsupported voice identifier/);
    expect(() => assertValidVoiceId("zz_unknown")).toThrow(/Unsupported voice identifier/);
  });

  it("rethrows WebGPU session failures when wasm EP is not allowed so caller can fall back to Q8 model", async () => {
    mockCreate.mockRejectedValueOnce(new Error("WebGPU adapter lost"));
    await expect(
      KokoroOnnxEngine.create(new Uint8Array(64), BASE_PROFILE, ["webgpu"])
    ).rejects.toThrow("WebGPU adapter lost");
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledWith(expect.any(Uint8Array), expect.objectContaining({ executionProviders: ["webgpu"] }));
  });

  it("falls back to wasm EP inside create() when both webgpu and wasm are allowed", async () => {
    const fakeSession = { outputNames: ["waveform"], run: vi.fn(), release: vi.fn().mockResolvedValue(undefined) };
    mockCreate.mockRejectedValueOnce(new Error("WebGPU init error")).mockResolvedValueOnce(fakeSession);

    const engine = await KokoroOnnxEngine.create(new Uint8Array(64), BASE_PROFILE, ["webgpu", "wasm"]);
    expect(engine.backendUsed).toBe("wasm-simd");
    expect(mockCreate).toHaveBeenCalledTimes(2);
    await engine.destroy();
    expect(fakeSession.release).toHaveBeenCalledTimes(1);
  });

  it("passes int64/float32 tensors with clamped speed, validates waveform, disposes all tensors, and rejects after destroy", async () => {
    const outDispose = vi.fn();
    const run = vi.fn().mockResolvedValueOnce({
      waveform: {
        type: "float32",
        data: new Float32Array([0.1, -0.5, 1.5, -1.8, Number.NaN]),
        dispose: outDispose,
      },
    });
    const release = vi.fn().mockResolvedValue(undefined);
    mockCreate.mockResolvedValueOnce({ outputNames: ["waveform"], run, release });

    const engine = await KokoroOnnxEngine.create(new Uint8Array(1024), BASE_PROFILE, ["webgpu"]);
    const voicePack = new Float32Array(510 * VOICE_ROW_FLOATS).fill(0.25);
    const res = await engine.synthesizeTokens(new Int32Array([0, 43, 50, 0]), voicePack, 5.0);

    expect(res.sampleRate).toBe(24000);
    expect(Array.from(res.pcm)).toEqual([
      expect.closeTo(0.1, 5),
      expect.closeTo(-0.5, 5),
      1,
      -1,
      0,
    ]);
    // Verify input tensors (int64 [1,4], float32 [1,256], clamped speed [1]=2.0) and full disposal
    expect(mockTensorInstances).toHaveLength(3);
    expect(mockTensorInstances[0].type).toBe("int64");
    expect(mockTensorInstances[0].dims).toEqual([1, 4]);
    expect(mockTensorInstances[1].dims).toEqual([1, 256]);
    expect((mockTensorInstances[2].data as Float32Array)[0]).toBe(2.0);
    for (const t of mockTensorInstances) expect(t.dispose).toHaveBeenCalledTimes(1);
    expect(outDispose).toHaveBeenCalledTimes(1);

    // Reject all-NaN / silent audio and still dispose tensors
    const silentDispose = vi.fn();
    run.mockResolvedValueOnce({
      waveform: {
        type: "float32",
        data: new Float32Array([Number.NaN, Number.NaN, 0]),
        dispose: silentDispose,
      },
    });
    await expect(engine.synthesizeTokens(new Int32Array([0, 43, 0]), voicePack, 1.0)).rejects.toThrow(
      /produced invalid audio/
    );
    expect(silentDispose).toHaveBeenCalledTimes(1);

    // Reject calls after destroy()
    await engine.destroy();
    await expect(engine.synthesizeTokens(new Int32Array([0, 43, 0]), voicePack, 1.0)).rejects.toThrow(
      /disposed/
    );
  });
});
