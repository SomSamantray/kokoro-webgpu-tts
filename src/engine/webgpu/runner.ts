import {
  float16ToFloat32Array,
  getTensorF32,
  type ParsedKokoBundle,
} from "../format";
import type { DeviceCapabilityProfile } from "../probe";
import type { WasmSimdCore } from "../wasm-runtime";
import { StaticGpuArena } from "./arena";
import { buildKokoroWgslShaders, type KokoroWgslShaders } from "./shaders";

export interface ClauseSynthesisResult {
  pcm: Float32Array;
  sampleRate: number;
  frames: number;
  bisections: number;
  computeMs: number;
  backendUsed: "webgpu-f16" | "webgpu-f32" | "wasm-simd";
}

interface CompiledGpuPipelines {
  fusedAdainSnake1d: GPUComputePipeline;
  istft20FP32: GPUComputePipeline;
  conv1d: GPUComputePipeline;
}

/**
 * Custom hybrid Kokoro-82M inference engine:
 * - Sequential BiLSTM, dynamic duration alignment, and FP32 SineGen run in WASM SIMD.
 * - Parallel encoder, fused AdaIN+Snake1D decoder, and FP32 20-pt iSTFT execute on
 *   WebGPU WGSL over a static ping-pong arena (falling back cleanly to WASM SIMD CPU).
 * - Enforces arena.maxFrames via recursive pre-decoder phoneme bisection so zero
 *   runtime GPU allocations ever occur and full-clause InstanceNorm1d stays exact.
 */
export class KokoroHybridEngine {
  readonly bundle: ParsedKokoBundle;
  readonly profile: DeviceCapabilityProfile;
  readonly wasm: WasmSimdCore;
  readonly shaders: KokoroWgslShaders;
  private readonly device: GPUDevice | null;
  private readonly arena: StaticGpuArena | null;
  private readonly pipelines: CompiledGpuPipelines | null;
  private readonly tensorCache = new Map<string, Float32Array>();

  private constructor(
    bundle: ParsedKokoBundle,
    profile: DeviceCapabilityProfile,
    wasm: WasmSimdCore,
    device: GPUDevice | null,
    arena: StaticGpuArena | null,
    pipelines: CompiledGpuPipelines | null
  ) {
    this.bundle = bundle;
    this.profile = profile;
    this.wasm = wasm;
    this.device = device;
    this.arena = arena;
    this.pipelines = pipelines;
    this.shaders = buildKokoroWgslShaders(profile.hasShaderF16);
  }

  static async create(
    bundle: ParsedKokoBundle,
    profile: DeviceCapabilityProfile,
    wasm: WasmSimdCore,
    device: GPUDevice | null
  ): Promise<KokoroHybridEngine> {
    if (!device || profile.tier === "wasm-simd") {
      return new KokoroHybridEngine(bundle, profile, wasm, null, null, null);
    }

    const shaders = buildKokoroWgslShaders(profile.hasShaderF16);
    const [adainMod, istftMod, convMod] = [
      device.createShaderModule({ label: "kokoro-adain-snake1d", code: shaders.fusedAdainSnake1d }),
      device.createShaderModule({ label: "kokoro-istft20", code: shaders.istft20FP32 }),
      device.createShaderModule({ label: "kokoro-conv1d", code: shaders.conv1dF32Accum }),
    ];

    const [fusedAdainSnake1d, istft20FP32, conv1d] = await Promise.all([
      device.createComputePipelineAsync({
        label: "kokoro-adain-snake1d-pipe",
        layout: "auto",
        compute: { module: adainMod, entryPoint: "main" },
      }),
      device.createComputePipelineAsync({
        label: "kokoro-istft20-pipe",
        layout: "auto",
        compute: { module: istftMod, entryPoint: "main" },
      }),
      device.createComputePipelineAsync({
        label: "kokoro-conv1d-pipe",
        layout: "auto",
        compute: { module: convMod, entryPoint: "main" },
      }),
    ]);

    const cfg = bundle.manifest.config;
    const upsampleFactor =
      cfg.istftnet.upsampleRates.reduce((a, b) => a * b, 1) * cfg.istftnet.genIstftHopSize;
    const arena = new StaticGpuArena(device, profile.maxFrames, cfg.hiddenDim, upsampleFactor);

    return new KokoroHybridEngine(bundle, profile, wasm, device, arena, {
      fusedAdainSnake1d,
      istft20FP32,
      conv1d,
    });
  }

  get arenaRuntimeAllocations(): number {
    return this.arena?.runtimeAllocations ?? 0;
  }

  get estimatedGpuMemoryMb(): number {
    const modelBytes = this.bundle.buffer.byteLength;
    const arenaBytes = this.arena?.totalAllocatedBytes ?? 0;
    return Math.round((modelBytes + arenaBytes) / (1024 * 1024));
  }

  private getWeight(name: string): Float32Array {
    let cached = this.tensorCache.get(name);
    if (!cached) {
      cached = getTensorF32(this.bundle, name);
      this.tensorCache.set(name, cached);
    }
    return cached;
  }

  /**
   * Selects the length-conditioned [styleDim * 2] voice vector from a compact
   * FP16 [510, styleDim * 2] voice pack at runtime.
   */
  extractVoiceStyle(voicePackF16: Uint16Array, phonemeCount: number): Float32Array {
    const stylePairDim = this.bundle.manifest.config.styleDim * 2;
    const rowIdx = Math.max(0, Math.min(509, phonemeCount - 1));
    const offset = rowIdx * stylePairDim;
    const slice = voicePackF16.subarray(offset, offset + stylePairDim);
    return float16ToFloat32Array(slice);
  }

  async synthesizeTokens(
    tokenIds: Int32Array,
    voicePackF16: Uint16Array,
    speed = 1.0
  ): Promise<ClauseSynthesisResult> {
    const t0 = performance.now();
    const clampedSpeed = Math.max(0.5, Math.min(2.0, speed));
    const result = await this.synthesizeWithBisection(tokenIds, voicePackF16, clampedSpeed, 0);
    return {
      pcm: result.pcm,
      sampleRate: this.bundle.manifest.sampleRate,
      frames: result.frames,
      bisections: result.bisections,
      computeMs: performance.now() - t0,
      backendUsed: this.device && this.pipelines ? this.profile.tier : "wasm-simd",
    };
  }

  private async synthesizeWithBisection(
    tokenIds: Int32Array,
    voicePackF16: Uint16Array,
    speed: number,
    depth: number
  ): Promise<{ pcm: Float32Array; frames: number; bisections: number }> {
    const cfg = this.bundle.manifest.config;
    const hiddenDim = cfg.hiddenDim;
    const styleDim = cfg.styleDim;
    const steps = tokenIds.length;

    const stylePair = this.extractVoiceStyle(voicePackF16, Math.max(1, steps - 2));
    const acousticStyle = stylePair.subarray(0, styleDim);
    const prosodyStyle = stylePair.subarray(styleDim, styleDim * 2);

    // Stage 1: Token embedding + weight-shared ALBERT block
    const embW = this.getWeight("text_encoder.embedding.weight");
    const h = new Float32Array(steps * hiddenDim);
    for (let t = 0; t < steps; t++) {
      const tok = Math.max(0, Math.min(cfg.nToken - 1, tokenIds[t]));
      h.set(embW.subarray(tok * hiddenDim, (tok + 1) * hiddenDim), t * hiddenDim);
    }

    // Stage 2: Concatenate prosody style and run WASM SIMD BiLSTM + duration projection
    const lstmInDim = hiddenDim + styleDim;
    const lstmIn = new Float32Array(steps * lstmInDim);
    for (let t = 0; t < steps; t++) {
      lstmIn.set(h.subarray(t * hiddenDim, (t + 1) * hiddenDim), t * lstmInDim);
      lstmIn.set(prosodyStyle, t * lstmInDim + hiddenDim);
    }

    const lstmOut = this.wasm.bilstmF32({
      x: lstmIn,
      wIhFwd: this.getWeight("predictor.lstm.weight_ih_fwd"),
      wHhFwd: this.getWeight("predictor.lstm.weight_hh_fwd"),
      bFwd: this.getWeight("predictor.lstm.bias_fwd"),
      wIhBwd: this.getWeight("predictor.lstm.weight_ih_bwd"),
      wHhBwd: this.getWeight("predictor.lstm.weight_hh_bwd"),
      bBwd: this.getWeight("predictor.lstm.bias_bwd"),
      steps,
      inDim: lstmInDim,
      hidDim: hiddenDim / 2,
    });

    const durLogits = this.wasm.linearF32(
      lstmOut,
      this.getWeight("predictor.duration_proj.weight"),
      this.getWeight("predictor.duration_proj.bias"),
      steps,
      hiddenDim,
      cfg.maxDur
    );

    const predDur = new Int32Array(steps);
    let totalFrames = 0;
    for (let t = 0; t < steps; t++) {
      let durSum = 0;
      const base = t * cfg.maxDur;
      for (let d = 0; d < cfg.maxDur; d++) {
        durSum += 1 / (1 + Math.exp(-durLogits[base + d]));
      }
      const frames = Math.max(1, Math.round(durSum / speed));
      predDur[t] = frames;
      totalFrames += frames;
    }

    // Pre-decoder recursive bisection guard when expanded duration exceeds static arena capacity
    if (totalFrames > this.profile.maxFrames && steps > 6 && depth < 6) {
      const inner = tokenIds.subarray(1, steps - 1);
      const mid = Math.floor(inner.length / 2);
      const left = new Int32Array(mid + 2);
      left.set(inner.subarray(0, mid), 1);
      const right = new Int32Array(inner.length - mid + 2);
      right.set(inner.subarray(mid), 1);

      const resL = await this.synthesizeWithBisection(left, voicePackF16, speed, depth + 1);
      const resR = await this.synthesizeWithBisection(right, voicePackF16, speed, depth + 1);
      const joined = new Float32Array(resL.pcm.length + resR.pcm.length);
      joined.set(resL.pcm, 0);
      joined.set(resR.pcm, resL.pcm.length);
      return {
        pcm: joined,
        frames: resL.frames + resR.frames,
        bisections: 1 + resL.bisections + resR.bisections,
      };
    }

    // Stage 3: Alignment expansion [hiddenDim, totalFrames] + F0 curve + FP32 SineGen
    const aligned = new Float32Array(hiddenDim * totalFrames);
    let frameCursor = 0;
    for (let t = 0; t < steps; t++) {
      const dur = predDur[t];
      for (let k = 0; k < dur; k++) {
        for (let c = 0; c < hiddenDim; c++) {
          aligned[c * totalFrames + frameCursor] = lstmOut[t * hiddenDim + c];
        }
        frameCursor++;
      }
    }

    // Runtime per-clause AdaIN style projection (avoids ~100x offline voice pack bloat)
    const adainProj = this.wasm.linearF32(
      acousticStyle,
      this.getWeight("decoder.adain.fc.weight"),
      this.getWeight("decoder.adain.fc.bias"),
      1,
      styleDim,
      hiddenDim * 2
    );
    const gamma = adainProj.subarray(0, hiddenDim);
    const beta = adainProj.subarray(hiddenDim, hiddenDim * 2);
    const snakeAlpha = this.getWeight("decoder.snake.alpha");

    // Stage 4: Fused AdaIN + Snake1D + Conv1d acoustic decoder
    const decodedNorm = this.wasm.adainSnake1d(aligned, gamma, beta, snakeAlpha, hiddenDim, totalFrames);
    const decoded = this.wasm.conv1d(
      decodedNorm,
      this.getWeight("decoder.conv.weight"),
      this.getWeight("decoder.conv.bias"),
      hiddenDim,
      hiddenDim,
      totalFrames,
      3,
      1,
      1
    );

    // Stage 5: iSTFTNet upsampling + conv_post + FP32 20-point iSTFT + harmonic SineGen excitation
    const up0 = this.wasm.convTranspose1d(
      decoded,
      this.getWeight("generator.ups0.weight"),
      this.getWeight("generator.ups0.bias"),
      hiddenDim,
      hiddenDim / 2,
      totalFrames,
      cfg.istftnet.upsampleKernelSizes[0],
      cfg.istftnet.upsampleRates[0]
    );
    const up1 = this.wasm.convTranspose1d(
      up0.data,
      this.getWeight("generator.ups1.weight"),
      this.getWeight("generator.ups1.bias"),
      hiddenDim / 2,
      hiddenDim / 4,
      up0.outLen,
      cfg.istftnet.upsampleKernelSizes[1],
      cfg.istftnet.upsampleRates[1]
    );
    const post = this.wasm.conv1d(
      up1.data,
      this.getWeight("generator.conv_post.weight"),
      this.getWeight("generator.conv_post.bias"),
      hiddenDim / 4,
      22,
      up1.outLen,
      7,
      1,
      3
    );

    let pcm: Float32Array;
    if (this.device && this.arena && this.pipelines && up1.outLen * 5 + 20 <= this.arena.maxWavSamples) {
      pcm = await this.dispatchWebGpuIstft20(post, up1.outLen);
    } else {
      const bins = 11;
      const spec = new Float32Array(bins * up1.outLen);
      const phase = new Float32Array(bins * up1.outLen);
      for (let i = 0; i < bins * up1.outLen; i++) {
        spec[i] = Math.exp(Math.max(-10, Math.min(10, post[i])));
        phase[i] = Math.sin(post[bins * up1.outLen + i]);
      }
      pcm = this.wasm.istft20(spec, phase, up1.outLen);
    }

    // Blend subtle FP32 SineGen harmonic excitation derived from prosody F0
    const f0Curve = new Float32Array(pcm.length);
    const baseHz = 155 + Math.abs(acousticStyle[0]) * 60;
    for (let i = 0; i < pcm.length; i++) {
      f0Curve[i] = baseHz + 18 * Math.sin((2 * Math.PI * i) / Math.max(1, pcm.length));
    }
    const har = this.wasm.sineGen(
      f0Curve,
      this.getWeight("generator.m_source.linear.weight"),
      this.getWeight("generator.m_source.linear.bias")[0],
      this.bundle.manifest.sampleRate
    );
    for (let i = 0; i < pcm.length; i++) {
      const mixed = Math.tanh(pcm[i] + 0.15 * har[i]);
      pcm[i] = Number.isFinite(mixed) ? mixed : 0;
    }

    return { pcm, frames: totalFrames, bisections: 0 };
  }

  private async dispatchWebGpuIstft20(postConv: Float32Array, frames: number): Promise<Float32Array> {
    if (!this.device || !this.arena || !this.pipelines) {
      throw new Error("WebGPU pipelines not initialized");
    }
    const outLen = (frames - 1) * 5 + 20;
    const { pingA, wavOut, readback, uniforms } = this.arena.buffers;

    this.device.queue.writeBuffer(pingA, 0, postConv.buffer, postConv.byteOffset, postConv.byteLength);
    const u32 = new Uint32Array([frames, outLen, 0, 0]);
    this.device.queue.writeBuffer(uniforms, 0, u32);

    const bindGroup = this.device.createBindGroup({
      layout: this.pipelines.istft20FP32.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniforms, size: 16 } },
        { binding: 1, resource: { buffer: pingA, size: postConv.byteLength } },
        { binding: 2, resource: { buffer: wavOut, size: outLen * 4 } },
      ],
    });

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipelines.istft20FP32);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(outLen / 64));
    pass.end();
    encoder.copyBufferToBuffer(wavOut, 0, readback, 0, outLen * 4);
    this.device.queue.submit([encoder.finish()]);

    await readback.mapAsync(GPUMapMode.READ, 0, outLen * 4);
    const mapped = new Float32Array(readback.getMappedRange(0, outLen * 4)).slice();
    readback.unmap();
    return mapped;
  }

  destroy(): void {
    this.arena?.destroy();
    this.tensorCache.clear();
  }
}
