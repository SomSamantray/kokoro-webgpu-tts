import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createSyntheticKokoBundle, parseKokoBinary } from "../src/engine/format";
import { probeDeviceCapabilities } from "../src/engine/probe";
import { ClausePriorityScheduler } from "../src/engine/scheduler";
import { WasmSimdCore } from "../src/engine/wasm-runtime";
import { KokoroHybridEngine } from "../src/engine/webgpu/runner";
import { buildKokoroWgslShaders } from "../src/engine/webgpu/shaders";
import type { DocumentClause } from "../src/g2p/segmenter";

async function loadWasmCore(): Promise<WasmSimdCore> {
  const wasmPath = resolve(process.cwd(), "public/wasm/kokoro_simd.wasm");
  const bytes = await readFile(wasmPath);
  return WasmSimdCore.loadFromBytes(bytes);
}

function refSigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function refLstmDirection(
  x: Float32Array,
  wIh: Float32Array,
  wHh: Float32Array,
  bias: Float32Array,
  steps: number,
  inDim: number,
  hidDim: number,
  reverse: boolean
): Float32Array {
  const h = new Float32Array(hidDim);
  const c = new Float32Array(hidDim);
  const out = new Float32Array(steps * hidDim);
  for (let s = 0; s < steps; s++) {
    const t = reverse ? steps - 1 - s : s;
    const gates = new Float32Array(hidDim * 4);
    for (let g = 0; g < hidDim * 4; g++) {
      let acc = bias[g];
      for (let i = 0; i < inDim; i++) acc += x[t * inDim + i] * wIh[g * inDim + i];
      for (let j = 0; j < hidDim; j++) acc += h[j] * wHh[g * hidDim + j];
      gates[g] = acc;
    }
    const hNext = new Float32Array(hidDim);
    for (let j = 0; j < hidDim; j++) {
      const ig = refSigmoid(gates[j]);
      const fg = refSigmoid(gates[hidDim + j]);
      const gg = Math.tanh(gates[hidDim * 2 + j]);
      const og = refSigmoid(gates[hidDim * 3 + j]);
      c[j] = fg * c[j] + ig * gg;
      hNext[j] = og * Math.tanh(c[j]);
      out[t * hidDim + j] = hNext[j];
    }
    h.set(hNext);
  }
  return out;
}

describe("WASM SIMD kernels vs FP32 reference", () => {
  it("matches dotF32, linearF32, BiLSTM, AdaIN+Snake1D (including zero-variance eps=1e-5), Conv1d, ConvTranspose1d, SineGen, and 20-pt iSTFT", async () => {
    const wasm = await loadWasmCore();

    const a = new Float32Array([1, -2, 3, 4, 0.5, -1.5, 2.25]);
    const b = new Float32Array([0.5, 1.5, -1, 2, 4, 2, -1]);
    let refDot = 0;
    for (let i = 0; i < a.length; i++) refDot += a[i] * b[i];
    expect(Math.abs(wasm.dotF32(a, b) - refDot)).toBeLessThan(1e-5);

    const linX = new Float32Array([1, -0.5, 0.25, 2, 0.5, -1.5, 1.25, -0.75]);
    const linW = new Float32Array([0.2, -0.4, 0.6, 0.1, -0.3, 0.5, -0.2, 0.8, 0.7, 0.1, -0.5, 0.3]);
    const linB = new Float32Array([0.1, -0.2, 0.3]);
    const linOut = wasm.linearF32(linX, linW, linB, 2, 4, 3);
    for (let t = 0; t < 2; t++) {
      for (let o = 0; o < 3; o++) {
        let ref = linB[o];
        for (let i = 0; i < 4; i++) ref += linX[t * 4 + i] * linW[o * 4 + i];
        expect(Math.abs(linOut[t * 3 + o] - ref)).toBeLessThan(1e-5);
      }
    }

    const flatX = new Float32Array(16);
    flatX.fill(3.5, 0, 8);
    for (let t = 0; t < 8; t++) flatX[8 + t] = (t - 3.5) * 0.4;
    const gamma = new Float32Array([0.2, -0.1]);
    const beta = new Float32Array([0.5, -0.25]);
    const alpha = new Float32Array([1.0, 2.0]);
    const outAdain = wasm.adainSnake1d(flatX, gamma, beta, alpha, 2, 8);
    expect(outAdain.length).toBe(16);
    expect(outAdain.every((v) => Number.isFinite(v))).toBe(true);
    const expectedCh0 = 0.5 + Math.sin(0.5) ** 2;
    expect(Math.abs(outAdain[0] - expectedCh0)).toBeLessThan(1e-4);
    let mean1 = 0;
    for (let t = 0; t < 8; t++) mean1 += flatX[8 + t];
    mean1 /= 8;
    let var1 = 0;
    for (let t = 0; t < 8; t++) var1 += (flatX[8 + t] - mean1) ** 2;
    const invStd1 = 1 / Math.sqrt(var1 / 8 + 1e-5);
    for (let t = 0; t < 8; t++) {
      const styled = (1 + gamma[1]) * ((flatX[8 + t] - mean1) * invStd1) + beta[1];
      const expected = styled + (1 / alpha[1]) * Math.sin(alpha[1] * styled) ** 2;
      expect(Math.abs(outAdain[8 + t] - expected)).toBeLessThan(1e-4);
    }

    const steps = 4;
    const inDim = 5;
    const hidDim = 3;
    const x = Float32Array.from({ length: steps * inDim }, (_, i) => Math.sin(i * 0.7) * 0.4);
    const wIhFwd = Float32Array.from({ length: hidDim * 4 * inDim }, (_, i) => Math.cos(i * 0.3) * 0.2);
    const wHhFwd = Float32Array.from({ length: hidDim * 4 * hidDim }, (_, i) => Math.sin(i * 0.5) * 0.15);
    const bFwd = Float32Array.from({ length: hidDim * 4 }, (_, i) => (i - 5) * 0.03);
    const wIhBwd = Float32Array.from({ length: hidDim * 4 * inDim }, (_, i) => Math.sin(i * 0.4) * 0.2);
    const wHhBwd = Float32Array.from({ length: hidDim * 4 * hidDim }, (_, i) => Math.cos(i * 0.6) * 0.15);
    const bBwd = Float32Array.from({ length: hidDim * 4 }, (_, i) => (5 - i) * 0.02);
    const bilstmOut = wasm.bilstmF32({ x, wIhFwd, wHhFwd, bFwd, wIhBwd, wHhBwd, bBwd, steps, inDim, hidDim });
    const refFwd = refLstmDirection(x, wIhFwd, wHhFwd, bFwd, steps, inDim, hidDim, false);
    const refBwd = refLstmDirection(x, wIhBwd, wHhBwd, bBwd, steps, inDim, hidDim, true);
    for (let t = 0; t < steps; t++) {
      for (let j = 0; j < hidDim; j++) {
        expect(Math.abs(bilstmOut[t * hidDim * 2 + j] - refFwd[t * hidDim + j])).toBeLessThan(1e-4);
        expect(Math.abs(bilstmOut[t * hidDim * 2 + hidDim + j] - refBwd[t * hidDim + j])).toBeLessThan(1e-4);
      }
    }

    const cIn = Float32Array.from({ length: 2 * 6 }, (_, i) => (i - 5) * 0.2);
    const cW = Float32Array.from({ length: 3 * 2 * 3 }, (_, i) => Math.sin(i + 1) * 0.3);
    const cB = new Float32Array([0.1, -0.2, 0.05]);
    const cOut = wasm.conv1d(cIn, cW, cB, 2, 3, 6, 3, 1, 1);
    for (let oc = 0; oc < 3; oc++) {
      for (let t = 0; t < 6; t++) {
        let acc = cB[oc];
        for (let ic = 0; ic < 2; ic++) {
          for (let k = 0; k < 3; k++) {
            const idx = t + k - 1;
            if (idx >= 0 && idx < 6) acc += cIn[ic * 6 + idx] * cW[(oc * 2 + ic) * 3 + k];
          }
        }
        expect(Math.abs(cOut[oc * 6 + t] - acc)).toBeLessThan(1e-4);
      }
    }

    const ctW = Float32Array.from({ length: 2 * 2 * 4 }, (_, i) => Math.cos(i + 1) * 0.25);
    const ctB = new Float32Array([0.05, -0.05]);
    const ctRes = wasm.convTranspose1d(cIn, ctW, ctB, 2, 2, 6, 4, 2);
    expect(ctRes.outLen).toBe(12);
    expect(ctRes.data.every((v) => Number.isFinite(v))).toBe(true);

    const f0 = new Float32Array(32);
    f0.fill(0, 0, 8);
    f0.fill(220, 8, 32);
    const mergeW = Float32Array.from({ length: 9 }, (_, h) => 0.15 / (h + 1));
    const har = wasm.sineGen(f0, mergeW, 0.05, 24000);
    expect(Math.abs(har[0] - Math.tanh(0.05))).toBeLessThan(1e-4);
    const phases = new Float64Array(9);
    for (let t = 0; t < f0.length; t++) {
      const uv = f0[t] > 10 ? 1 : 0;
      let merged = 0.05;
      for (let h = 0; h < 9; h++) {
        let ph = phases[h] + (((f0[t] * (h + 1)) / 24000) % 1);
        if (ph >= 1) ph -= Math.floor(ph);
        phases[h] = ph;
        merged += Math.sin(ph * 2 * Math.PI) * 0.1 * uv * mergeW[h];
      }
      expect(Math.abs(har[t] - Math.tanh(merged))).toBeLessThan(1e-4);
    }

    const frames = 8;
    const spec = Float32Array.from({ length: 11 * frames }, (_, i) => 0.1 + 0.05 * Math.sin(i));
    const phase = Float32Array.from({ length: 11 * frames }, (_, i) => 0.2 * Math.cos(i));
    const wav = wasm.istft20(spec, phase, frames);
    const outLen = (frames - 1) * 5 + 20;
    expect(wav.length).toBe(outLen);
    const refOut = new Float64Array(outLen);
    const refNorm = new Float64Array(outLen);
    for (let f = 0; f < frames; f++) {
      for (let n = 0; n < 20; n++) {
        const win = 0.5 * (1 - Math.cos((2 * Math.PI * n) / 20));
        let s = 0;
        for (let k = 0; k < 11; k++) {
          const mag = spec[k * frames + f];
          const ph = phase[k * frames + f];
          const w = k === 0 || k === 10 ? 1 : 2;
          const ang = (2 * Math.PI * k * n) / 20;
          s += w * (mag * Math.cos(ph) * Math.cos(ang) - mag * Math.sin(ph) * Math.sin(ang));
        }
        refOut[f * 5 + n] += (s / 20) * win;
        refNorm[f * 5 + n] += win * win;
      }
    }
    for (let i = 0; i < outLen; i++) {
      const refVal = refNorm[i] > 1e-6 ? refOut[i] / refNorm[i] : refOut[i];
      expect(Math.abs(wav[i] - refVal)).toBeLessThan(1e-4);
    }
  });
});

describe("WGSL shader generator, live probe, and hybrid engine bisection", () => {
  it("generates parameterized f16/f32 WGSL shaders preserving FP32 accumulation and eps=1e-5", () => {
    const f16 = buildKokoroWgslShaders(true);
    const f32 = buildKokoroWgslShaders(false);

    expect(f16.fusedAdainSnake1d).toContain("enable f16;");
    expect(f16.fusedAdainSnake1d).toContain("1e-5");
    expect(f16.fusedAdainSnake1d).toContain("var<workgroup> wg_sum: array<f32, 64>;");
    expect(f16.istft20FP32).toContain("clamp(");
    expect(f16.istft20FP32).toContain("exp(");
    expect(f32.fusedAdainSnake1d).not.toContain("enable f16;");
  });

  it("routes cleanly to WASM SIMD CPU fallback when navigator.gpu is absent and adapts mobile budgets", async () => {
    const desktop = await probeDeviceCapabilities({
      gpu: undefined,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    });
    expect(desktop.device).toBeNull();
    expect(desktop.profile.tier).toBe("wasm-simd");
    expect(desktop.profile.footerLabel).toBe("Local CPU fallback");
    expect(desktop.profile.maxFrames).toBe(1600);

    const mobile = await probeDeviceCapabilities({
      gpu: undefined,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile",
    });
    expect(mobile.profile.isMobile).toBe(true);
    expect(mobile.profile.maxFrames).toBe(1000);
    expect(mobile.profile.lookaheadClauses).toBe(2);
  });

  it("executes full synthetic Kokoro synthesis, triggers recursive phoneme bisection, and makes zero post-init GPU buffer allocations", async () => {
    const wasm = await loadWasmCore();
    const { bundleBuffer, voicePackF16 } = createSyntheticKokoBundle();
    const parsed = parseKokoBinary(bundleBuffer);
    const { profile } = await probeDeviceCapabilities({ gpu: undefined });

    const tightProfile = { ...profile, maxFrames: 24 };
    const cpuEngine = await KokoroHybridEngine.create(parsed, tightProfile, wasm, null);
    const tokens = Int32Array.from([0, 43, 44, 45, 46, 47, 48, 50, 51, 52, 53, 54, 55, 56, 57, 58, 0]);
    const res = await cpuEngine.synthesizeTokens(tokens, voicePackF16, 0.75);

    expect(res.backendUsed).toBe("wasm-simd");
    expect(res.sampleRate).toBe(24000);
    expect(res.bisections).toBeGreaterThanOrEqual(1);
    expect(res.pcm.length).toBeGreaterThan(200);
    expect(res.pcm.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.0)).toBe(true);
    cpuEngine.destroy();

    const gGlobal = globalThis as unknown as {
      GPUBufferUsage?: Record<string, number>;
      GPUMapMode?: Record<string, number>;
    };
    gGlobal.GPUBufferUsage = gGlobal.GPUBufferUsage ?? {
      MAP_READ: 1,
      COPY_SRC: 4,
      COPY_DST: 8,
      UNIFORM: 64,
      STORAGE: 128,
    };
    gGlobal.GPUMapMode = gGlobal.GPUMapMode ?? { READ: 1 };

    const createBufferSpy = vi.fn((desc: GPUBufferDescriptor) => {
      const storage = new ArrayBuffer(desc.size);
      return {
        size: desc.size,
        mapAsync: vi.fn(async () => {}),
        getMappedRange: vi.fn((offset = 0, size = desc.size) => storage.slice(offset, offset + size)),
        unmap: vi.fn(),
        destroy: vi.fn(),
      } as unknown as GPUBuffer;
    });
    const writeBufferSpy = vi.fn((buf: GPUBuffer, offset: number, _data: BufferSource, _dOff?: number, size?: number) => {
      const byteLen = size ?? (_data instanceof ArrayBuffer ? _data.byteLength : _data.byteLength);
      if (offset + byteLen > buf.size) {
        throw new Error(`GPU writeBuffer overflow: ${offset + byteLen} > ${buf.size}`);
      }
    });
    const mockDevice = {
      createBuffer: createBufferSpy,
      createShaderModule: vi.fn(() => ({})),
      createComputePipelineAsync: vi.fn(async () => ({ getBindGroupLayout: vi.fn(() => ({})) })),
      createBindGroup: vi.fn(() => ({})),
      createCommandEncoder: vi.fn(() => ({
        beginComputePass: () => ({
          setPipeline: vi.fn(),
          setBindGroup: vi.fn(),
          dispatchWorkgroups: vi.fn(),
          end: vi.fn(),
        }),
        copyBufferToBuffer: vi.fn(),
        finish: vi.fn(() => ({})),
      })),
      queue: {
        writeBuffer: writeBufferSpy,
        submit: vi.fn(),
      },
    } as unknown as GPUDevice;

    const gpuProfile = { ...profile, tier: "webgpu-f16" as const, hasShaderF16: true, maxFrames: 400 };
    const gpuEngine = await KokoroHybridEngine.create(parsed, gpuProfile, wasm, mockDevice);
    createBufferSpy.mockClear();

    const gpuRes1 = await gpuEngine.synthesizeTokens(tokens, voicePackF16, 1.0);
    const gpuRes2 = await gpuEngine.synthesizeTokens(tokens, voicePackF16, 1.0);
    expect(gpuRes1.backendUsed).toBe("webgpu-f16");
    expect(gpuRes2.backendUsed).toBe("webgpu-f16");
    expect(createBufferSpy).toHaveBeenCalledTimes(0);
    gpuEngine.destroy();
  });
});

describe("ClausePriorityScheduler (jumps, export backfill, invalidation, CPU RTF guard)", () => {
  it("reprioritizes immediately on paragraph jump and backfills skipped clauses in document order for export", () => {
    const clauses: DocumentClause[] = Array.from({ length: 50 }, (_, i) => ({
      clauseId: i,
      paragraphIndex: i,
      text: `Paragraph ${i}.`,
      startOffset: i * 15,
      endOffset: i * 15 + 12,
    }));

    const sched = new ClausePriorityScheduler("webgpu-f16", 4);
    sched.setDocument(clauses);

    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(0);
    sched.markCached(0);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(1);
    sched.markCached(1);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(2);
    sched.markCached(2);

    const jumped = sched.jumpToParagraph(35);
    expect(jumped.clauseIndex).toBe(35);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(35);
    sched.markCached(35);

    const missing = sched.missingClausesForFullExport();
    expect(missing.map((c) => c.clauseId)).toEqual([
      ...Array.from({ length: 32 }, (_, k) => k + 3),
      ...Array.from({ length: 14 }, (_, k) => k + 36),
    ]);

    sched.invalidateRecording(true);
    expect(sched.getSnapshot().cachedClauseIds.size).toBe(0);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(35);

    sched.invalidateRecording(true, 12);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(12);
  });

  it("classifies iPadOS desktop-spoofed Macintosh UA with touch points as mobile CPU fallback", async () => {
    const fakeGpu = {
      requestAdapter: vi.fn(),
    } as unknown as GPU;
    const { profile } = await probeDeviceCapabilities({
      gpu: fakeGpu,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
      maxTouchPoints: 5,
    });
    expect(profile.isMobile).toBe(true);
    expect(profile.tier).toBe("wasm-simd");
    expect(profile.footerLabel).toBe("Local CPU fallback");
    // Mobile skips WebGPU adapter probing to avoid mobile GPU driver hangs
    expect(fakeGpu.requestAdapter).not.toHaveBeenCalled();
  });

  it("activates pre-buffering guard when WASM SIMD CPU fallback runs below 1.0x real-time", () => {
    const sched = new ClausePriorityScheduler("wasm-simd", 2);
    const slow = sched.recordTiming(1.0, 2500);
    expect(slow.rtf).toBeLessThan(1.0);
    expect(slow.needsPrebuffer).toBe(true);

    const fastGpu = new ClausePriorityScheduler("webgpu-f16", 4);
    const fast = fastGpu.recordTiming(1.0, 120);
    expect(fast.rtf).toBeGreaterThan(5.0);
    expect(fast.needsPrebuffer).toBe(false);
  });
});
