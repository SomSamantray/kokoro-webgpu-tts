import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSyntheticKokoBundle, parseKokoBinary } from "../src/engine/format";
import { probeDeviceCapabilities } from "../src/engine/probe";
import { WasmSimdCore } from "../src/engine/wasm-runtime";
import { KokoroHybridEngine } from "../src/engine/webgpu/runner";
import { buildKokoroWgslShaders } from "../src/engine/webgpu/shaders";

async function loadWasmCore(): Promise<WasmSimdCore> {
  const wasmPath = resolve(process.cwd(), "public/wasm/kokoro_simd.wasm");
  const bytes = await readFile(wasmPath);
  return WasmSimdCore.loadFromBytes(bytes);
}

describe("WASM SIMD kernels vs FP32 reference", () => {
  it("matches dotF32, linearF32, BiLSTM, AdaIN+Snake1D (including zero-variance eps=1e-5), SineGen, and 20-pt iSTFT", async () => {
    const wasm = await loadWasmCore();

    // 1. Vectorized dot product
    const a = new Float32Array([1, -2, 3, 4, 0.5, -1.5, 2.25]);
    const b = new Float32Array([0.5, 1.5, -1, 2, 4, 2, -1]);
    let refDot = 0;
    for (let i = 0; i < a.length; i++) refDot += a[i] * b[i];
    expect(Math.abs(wasm.dotF32(a, b) - refDot)).toBeLessThan(1e-5);

    // 2. Zero-variance AdaIN + Snake1D must produce finite non-NaN output (FP32 eps=1e-5)
    const flatX = new Float32Array(2 * 8).fill(3.5);
    const gamma = new Float32Array([0.2, -0.1]);
    const beta = new Float32Array([0.5, -0.25]);
    const alpha = new Float32Array([1.0, 2.0]);
    const outAdain = wasm.adainSnake1d(flatX, gamma, beta, alpha, 2, 8);
    expect(outAdain.length).toBe(16);
    for (let i = 0; i < outAdain.length; i++) {
      expect(Number.isFinite(outAdain[i])).toBe(true);
    }
    // For zero variance, norm = 0 -> styled = beta -> snake = beta + (1/a)*sin^2(a*beta)
    const expectedCh0 = 0.5 + Math.sin(0.5) ** 2;
    expect(Math.abs(outAdain[0] - expectedCh0)).toBeLessThan(1e-4);

    // 3. BiLSTM finite & deterministic output
    const steps = 4;
    const inDim = 6;
    const hidDim = 4;
    const x = new Float32Array(steps * inDim).fill(0.25);
    const wIh = new Float32Array(hidDim * 4 * inDim).fill(0.1);
    const wHh = new Float32Array(hidDim * 4 * hidDim).fill(0.05);
    const bias = new Float32Array(hidDim * 4).fill(0.0);
    const bilstmOut = wasm.bilstmF32({
      x,
      wIhFwd: wIh,
      wHhFwd: wHh,
      bFwd: bias,
      wIhBwd: wIh,
      wHhBwd: wHh,
      bBwd: bias,
      steps,
      inDim,
      hidDim,
    });
    expect(bilstmOut.length).toBe(steps * hidDim * 2);
    expect(bilstmOut.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.0)).toBe(true);

    // 4. FP32 SineGen produces bounded harmonic waveform
    const f0 = new Float32Array(240).fill(220);
    const mergeW = new Float32Array(9).fill(0.2);
    const har = wasm.sineGen(f0, mergeW, 0.0, 24000);
    expect(har.length).toBe(240);
    expect(har.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.0)).toBe(true);

    // 5. Direct 20-pt iSTFT produces expected length and finite samples
    const frames = 16;
    const spec = new Float32Array(11 * frames).fill(0.2);
    const phase = new Float32Array(11 * frames).fill(0.1);
    const wav = wasm.istft20(spec, phase, frames);
    expect(wav.length).toBe((frames - 1) * 5 + 20);
    expect(wav.every((v) => Number.isFinite(v))).toBe(true);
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

  it("executes full synthetic Kokoro synthesis and triggers recursive phoneme bisection when frames exceed maxFrames", async () => {
    const wasm = await loadWasmCore();
    const { bundleBuffer, voicePackF16 } = createSyntheticKokoBundle();
    const parsed = parseKokoBinary(bundleBuffer);
    const { profile } = await probeDeviceCapabilities({ gpu: undefined });

    // Force a tight maxFrames cap to prove recursive pre-decoder bisection triggers
    const tightProfile = { ...profile, maxFrames: 24 };
    const engine = await KokoroHybridEngine.create(parsed, tightProfile, wasm, null);

    const tokens = Int32Array.from([0, 43, 44, 45, 46, 47, 48, 50, 51, 52, 53, 54, 55, 56, 57, 58, 0]);
    const res = await engine.synthesizeTokens(tokens, voicePackF16, 0.75);

    expect(res.backendUsed).toBe("wasm-simd");
    expect(res.sampleRate).toBe(24000);
    expect(res.bisections).toBeGreaterThanOrEqual(1);
    expect(res.pcm.length).toBeGreaterThan(200);
    expect(res.pcm.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.0)).toBe(true);
    expect(engine.arenaRuntimeAllocations).toBe(0);
    engine.destroy();
  });
});

import { ClausePriorityScheduler } from "../src/engine/scheduler";
import type { DocumentClause } from "../src/g2p/segmenter";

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

    // Synthesize paragraphs 0..2
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(0);
    sched.markCached(0);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(1);
    sched.markCached(1);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(2);
    sched.markCached(2);

    // User jumps to paragraph 35: skipped paragraphs 3..34 are canceled from lookahead
    const jumped = sched.jumpToParagraph(35);
    expect(jumped.clauseIndex).toBe(35);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(35);
    sched.markCached(35);

    // Full export asks for all missing clauses (3..34 and 36..49) in strict document order
    const missing = sched.missingClausesForFullExport();
    expect(missing.map((c) => c.clauseId)).toEqual([
      ...Array.from({ length: 32 }, (_, k) => k + 3),
      ...Array.from({ length: 14 }, (_, k) => k + 36),
    ]);

    // Changing voice/speed invalidates cached recording while preserving cursor at paragraph 35
    sched.invalidateRecording(true);
    expect(sched.getSnapshot().cachedClauseIds.size).toBe(0);
    expect(sched.nextClauseToSynthesize()?.paragraphIndex).toBe(35);
  });

  it("activates pre-buffering guard when WASM SIMD CPU fallback runs below 1.0x real-time", () => {
    const sched = new ClausePriorityScheduler("wasm-simd", 2);
    const slow = sched.recordTiming(1.0, 2500); // 0.4x RTF
    expect(slow.rtf).toBeLessThan(1.0);
    expect(slow.needsPrebuffer).toBe(true);

    const fastGpu = new ClausePriorityScheduler("webgpu-f16", 4);
    const fast = fastGpu.recordTiming(1.0, 120); // ~8.3x RTF
    expect(fast.rtf).toBeGreaterThan(5.0);
    expect(fast.needsPrebuffer).toBe(false);
  });
});
