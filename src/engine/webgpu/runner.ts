import {
  float16ToFloat32Array,
  getTensorF32,
  type ParsedKokoBundle,
} from "../format";
import type { DeviceCapabilityProfile, ExecutionTier } from "../probe";
import type { WasmSimdCore } from "../wasm-runtime";
import { StaticGpuArena } from "./arena";
import { buildKokoroWgslShaders, type KokoroWgslShaders } from "./shaders";

export interface ClauseSynthesisResult {
  pcm: Float32Array;
  sampleRate: number;
  frames: number;
  bisections: number;
  computeMs: number;
  backendUsed: ExecutionTier;
}

interface CompiledGpuPipelines {
  istft20FP32: GPUComputePipeline;
  istftBindGroup: GPUBindGroup;
}

export class KokoroHybridEngine {
  readonly bundle: ParsedKokoBundle;
  readonly profile: DeviceCapabilityProfile;
  readonly wasm: WasmSimdCore;
  readonly shaders: KokoroWgslShaders;
  private readonly device: GPUDevice | null;
  private readonly arena: StaticGpuArena | null;
  private readonly pipelines: CompiledGpuPipelines | null;
  private gpuDisabled = false;
  private readonly tensorCache = new Map<string, Float32Array>();
  private readonly istftUniformScratch = new Uint32Array(4);

  private constructor(
    bundle: ParsedKokoBundle,
    profile: DeviceCapabilityProfile,
    wasm: WasmSimdCore,
    shaders: KokoroWgslShaders,
    device: GPUDevice | null,
    arena: StaticGpuArena | null,
    pipelines: CompiledGpuPipelines | null
  ) {
    this.bundle = bundle;
    this.profile = profile;
    this.wasm = wasm;
    this.shaders = shaders;
    this.device = device;
    this.arena = arena;
    this.pipelines = pipelines;
  }

  static async create(
    bundle: ParsedKokoBundle,
    profile: DeviceCapabilityProfile,
    wasm: WasmSimdCore,
    device: GPUDevice | null
  ): Promise<KokoroHybridEngine> {
    const shaders = buildKokoroWgslShaders(profile.hasShaderF16);
    if (!device || profile.tier === "wasm-simd") {
      return new KokoroHybridEngine(bundle, profile, wasm, shaders, null, null, null);
    }

    const istftMod = device.createShaderModule({ label: "kokoro-istft20", code: shaders.istft20FP32 });
    const istft20FP32 = await device.createComputePipelineAsync({
      label: "kokoro-istft20-pipe",
      layout: "auto",
      compute: { module: istftMod, entryPoint: "main" },
    });

    const cfg = bundle.manifest.config;
    const upsampleFactor =
      cfg.istftnet.upsampleRates.reduce((a, b) => a * b, 1) * cfg.istftnet.genIstftHopSize;
    const arena = new StaticGpuArena(device, profile.maxFrames, cfg.hiddenDim, upsampleFactor);

    const { pingA, wavOut, uniforms } = arena.buffers;
    const istftBindGroup = device.createBindGroup({
      layout: istft20FP32.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniforms, size: 16 } },
        { binding: 1, resource: { buffer: pingA } },
        { binding: 2, resource: { buffer: wavOut } },
      ],
    });

    return new KokoroHybridEngine(bundle, profile, wasm, shaders, device, arena, {
      istft20FP32,
      istftBindGroup,
    });
  }

  get estimatedGpuMemoryMb(): number {
    const modelBytes = this.bundle.buffer.byteLength;
    const arenaBytes = this.arena?.totalAllocatedBytes ?? 0;
    return Math.round((modelBytes + arenaBytes) / (1024 * 1024));
  }

  disableGpuFallback(): void {
    this.gpuDisabled = true;
  }

  private getWeight(name: string): Float32Array {
    let cached = this.tensorCache.get(name);
    if (!cached) {
      cached = getTensorF32(this.bundle, name);
      this.tensorCache.set(name, cached);
    }
    return cached;
  }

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
      backendUsed: this.device && this.pipelines && !this.gpuDisabled ? this.profile.tier : "wasm-simd",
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

    const embW = this.getWeight("text_encoder.embedding.weight");
    const h = new Float32Array(steps * hiddenDim);
    for (let t = 0; t < steps; t++) {
      const tok = Math.max(0, Math.min(cfg.nToken - 1, tokenIds[t]));
      h.set(embW.subarray(tok * hiddenDim, (tok + 1) * hiddenDim), t * hiddenDim);
    }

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

    const aligned = new Float32Array(hiddenDim * totalFrames);
    for (let c = 0; c < hiddenDim; c++) {
      const rowBase = c * totalFrames;
      let frameCursor = 0;
      for (let t = 0; t < steps; t++) {
        const dur = predDur[t];
        aligned.fill(lstmOut[t * hiddenDim + c], rowBase + frameCursor, rowBase + frameCursor + dur);
        frameCursor += dur;
      }
    }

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

    let pcm: Float32Array | null = null;
    const istftOutLen = (up1.outLen - 1) * 5 + 20;
    if (
      !this.gpuDisabled &&
      this.device &&
      this.arena &&
      this.pipelines &&
      istftOutLen <= this.arena.maxWavSamples &&
      post.byteLength <= this.arena.buffers.pingA.size
    ) {
      try {
        pcm = await this.dispatchWebGpuIstft20(post, up1.outLen);
      } catch {
        this.gpuDisabled = true;
        pcm = null;
      }
    }
    if (!pcm) {
      const bins = 11;
      const spec = new Float32Array(bins * up1.outLen);
      const phase = new Float32Array(bins * up1.outLen);
      for (let i = 0; i < bins * up1.outLen; i++) {
        spec[i] = Math.exp(Math.max(-10, Math.min(10, post[i])));
        phase[i] = Math.sin(post[bins * up1.outLen + i]);
      }
      pcm = this.wasm.istft20(spec, phase, up1.outLen);
    }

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
    this.istftUniformScratch[0] = frames;
    this.istftUniformScratch[1] = outLen;
    this.istftUniformScratch[2] = 0;
    this.istftUniformScratch[3] = 0;
    this.device.queue.writeBuffer(uniforms, 0, this.istftUniformScratch);

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipelines.istft20FP32);
    pass.setBindGroup(0, this.pipelines.istftBindGroup);
    pass.dispatchWorkgroups(Math.ceil(outLen / 64));
    pass.end();
    encoder.copyBufferToBuffer(wavOut, 0, readback, 0, outLen * 4);
    this.device.queue.submit([encoder.finish()]);

    await readback.mapAsync(GPUMapMode.READ, 0, outLen * 4);
    try {
      return new Float32Array(readback.getMappedRange(0, outLen * 4)).slice();
    } finally {
      readback.unmap();
    }
  }

  destroy(): void {
    this.arena?.destroy();
    this.tensorCache.clear();
  }
}
