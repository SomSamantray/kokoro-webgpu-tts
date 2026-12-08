import { describe, expect, it } from "vitest";
import {
  KOKO_ALIGNMENT,
  KOKO_FORMAT_VERSION,
  createSyntheticKokoBundle,
  float16ToFloat32Array,
  float32ToFloat16Array,
  getTensorF32,
  parseKokoBinary,
  quantizePerChannelInt8,
  serializeKokoBinary,
} from "../src/engine/format";

describe(".koko binary format", () => {
  it("round-trips INT8, FP16, and FP32 tensors with 256-byte alignment", () => {
    const wInt8Src = new Float32Array([0.5, -0.25, 0.125, 0.0, -1.0, 0.75, -0.5, 0.25]);
    const { data: qData, scales } = quantizePerChannelInt8(wInt8Src, 2);
    const wF16Src = new Float32Array([0.1, -0.2, 0.3, -0.4]);
    const wF32Src = new Float32Array([1e-5, 2.5, -3.75]);

    const synthetic = createSyntheticKokoBundle();
    const baseCfg = parseKokoBinary(synthetic.bundleBuffer).manifest.config;

    const buf = serializeKokoBinary(
      { model: "unit-test", version: KOKO_FORMAT_VERSION, sampleRate: 24000, config: baseCfg },
      [
        { name: "enc.weight", dtype: "qint8", shape: [2, 4], data: qData, scales },
        { name: "gen.weight", dtype: "f16", shape: [2, 2], data: float32ToFloat16Array(wF16Src) },
        { name: "norm.bias", dtype: "f32", shape: [3], data: wF32Src },
      ]
    );

    const parsed = parseKokoBinary(buf);
    expect(parsed.payloadOffset % KOKO_ALIGNMENT).toBe(0);
    for (const desc of parsed.manifest.tensors) {
      expect((parsed.payloadOffset + desc.byteOffset) % KOKO_ALIGNMENT).toBe(0);
      if (desc.scaleOffset !== undefined) {
        expect((parsed.payloadOffset + desc.scaleOffset) % KOKO_ALIGNMENT).toBe(0);
      }
    }

    const decInt8 = getTensorF32(parsed, "enc.weight");
    for (let i = 0; i < wInt8Src.length; i++) {
      expect(Math.abs(decInt8[i] - wInt8Src[i])).toBeLessThan(0.01);
    }

    const decF16 = getTensorF32(parsed, "gen.weight");
    for (let i = 0; i < wF16Src.length; i++) {
      expect(Math.abs(decF16[i] - wF16Src[i])).toBeLessThan(1e-3);
    }

    const decF32 = getTensorF32(parsed, "norm.bias");
    expect(Array.from(decF32)).toEqual(Array.from(wF32Src));
  });

  it("rejects corrupt magic, unsupported version, and truncated buffers", () => {
    expect(() => parseKokoBinary(new ArrayBuffer(8))).toThrow(/shorter than 16-byte/);

    const { bundleBuffer } = createSyntheticKokoBundle();
    const badMagic = bundleBuffer.slice(0);
    new DataView(badMagic).setUint32(0, 0xdeadbeef, true);
    expect(() => parseKokoBinary(badMagic)).toThrow(/Invalid \.koko magic/);

    const badVer = bundleBuffer.slice(0);
    new DataView(badVer).setUint32(4, 99, true);
    expect(() => parseKokoBinary(badVer)).toThrow(/Unsupported \.koko version/);

    const truncated = bundleBuffer.slice(0, bundleBuffer.byteLength - 64);
    expect(() => parseKokoBinary(truncated)).toThrow(/extends past end/);
  });

  it("produces finite synthetic bundle and compact FP16 voice pack", () => {
    const { bundleBuffer, voicePackF16 } = createSyntheticKokoBundle();
    const parsed = parseKokoBinary(bundleBuffer);
    expect(parsed.manifest.sampleRate).toBe(24000);
    expect(parsed.manifest.tensors.length).toBeGreaterThan(15);
    for (const t of parsed.manifest.tensors) {
      const vals = getTensorF32(parsed, t.name);
      for (let i = 0; i < vals.length; i++) {
        expect(Number.isFinite(vals[i])).toBe(true);
      }
    }
    const voiceF32 = float16ToFloat32Array(voicePackF16);
    expect(voiceF32.length).toBe(510 * 32);
    expect(voiceF32.every((v) => Number.isFinite(v))).toBe(true);
  });
});
