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
import { MemoryRecordingStore, OpfsWorkspace } from "../src/storage/opfs";
import { assembleWavBlob, buildWavHeader, float32ToInt16Pcm } from "../src/storage/wav";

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

describe("OPFS storage degradation and zero-copy WAV assembly", () => {
  it("degrades cleanly to live-streaming-only mode when OPFS throws SecurityError in private browsing", async () => {
    const workspace = new OpfsWorkspace();
    await workspace.init(async () => {
      throw new DOMException("Storage access denied in private mode", "SecurityError");
    });

    expect(workspace.isPersistent).toBe(false);
    expect(workspace.unavailableReason).toMatch(/restricted|SecurityError|denied/i);
    // Writing chunks is a safe no-op without throwing
    await expect(workspace.writeClausePcm16(0, new Uint8Array([1, 2, 3, 4]))).resolves.toBeUndefined();
    await expect(workspace.getOrderedClauseParts([0])).rejects.toThrow(/restricted|unavailable/i);
  });

  it("assembles a valid 24 kHz 16-bit mono RIFF WAV blob across ordered clause chunks", async () => {
    const store = new MemoryRecordingStore();
    const c0 = float32ToInt16Pcm(new Float32Array([0.0, 0.5, -0.5, 1.0]));
    const c1 = float32ToInt16Pcm(new Float32Array([-1.0, 0.25, -0.25, 0.0]));
    await store.writeClausePcm16(1, c1);
    await store.writeClausePcm16(0, c0);

    expect(store.cachedClauseIds()).toEqual([0, 1]);
    const { parts, totalBytes } = await store.getOrderedClauseParts([0, 1]);
    expect(totalBytes).toBe(16);

    const header = buildWavHeader(totalBytes, 24000, 1, 16);
    const dv = new DataView(header.buffer);
    expect(new TextDecoder().decode(header.subarray(0, 4))).toBe("RIFF");
    expect(dv.getUint32(4, true)).toBe(36 + totalBytes);
    expect(new TextDecoder().decode(header.subarray(8, 12))).toBe("WAVE");
    expect(dv.getUint16(20, true)).toBe(1); // PCM
    expect(dv.getUint16(22, true)).toBe(1); // Mono
    expect(dv.getUint32(24, true)).toBe(24000); // 24 kHz
    expect(dv.getUint16(34, true)).toBe(16); // 16-bit
    expect(dv.getUint32(40, true)).toBe(totalBytes);

    const wavBlob = assembleWavBlob(parts, totalBytes, 24000);
    expect(wavBlob.type).toBe("audio/wav");
    expect(wavBlob.size).toBe(44 + totalBytes);

    const wavBuf = await wavBlob.arrayBuffer();
    const wavHeaderBytes = new Uint8Array(wavBuf, 0, 44);
    expect(new TextDecoder().decode(wavHeaderBytes.subarray(0, 4))).toBe("RIFF");
    expect(new TextDecoder().decode(wavHeaderBytes.subarray(8, 12))).toBe("WAVE");
    const samples = Array.from(new Int16Array(wavBuf, 44));
    expect(samples).toEqual([0, 16384, -16384, 32767, -32768, 8192, -8192, 0]);
  });

  it("aborts failed createWritable writes and closes sync handles on error in OpfsWorkspace", async () => {
    let aborted = false;
    let closedWritable = false;
    let removedName = "";
    const fakeDir = {
      async getDirectoryHandle() {
        return fakeDir;
      },
      async getFileHandle() {
        return {
          async createWritable() {
            return {
              async write() {
                throw new DOMException("Quota exceeded", "QuotaExceededError");
              },
              async close() {
                closedWritable = true;
              },
              async abort() {
                aborted = true;
              },
            };
          },
        };
      },
      async removeEntry(name: string) {
        removedName = name;
      },
      async *keys() {
        // empty
      },
    } as unknown as FileSystemDirectoryHandle;

    const workspace = new OpfsWorkspace();
    await workspace.init(async () => fakeDir);
    expect(workspace.isPersistent).toBe(true);

    await workspace.set("kokoro_model_v1.koko", new Uint8Array([1, 2, 3]));
    expect(aborted).toBe(true);
    expect(closedWritable).toBe(false);
    expect(removedName).toBe("kokoro_model_v1.koko");
    expect(workspace.isPersistent).toBe(false);
  });
});
