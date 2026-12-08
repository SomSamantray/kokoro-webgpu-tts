export interface WasmKokoroExports {
  memory: WebAssembly.Memory;
  __new: (size: number, id: number) => number;
  __pin: (ptr: number) => number;
  __unpin: (ptr: number) => number;
  __collect: () => void;
  dotF32Simd: (aPtr: number, bPtr: number, len: number) => number;
  linearF32Simd: (
    xPtr: number,
    wPtr: number,
    bPtr: number,
    outPtr: number,
    steps: number,
    inDim: number,
    outDim: number
  ) => void;
  bilstmF32Simd: (
    xPtr: number,
    wIhFwd: number,
    wHhFwd: number,
    bFwd: number,
    wIhBwd: number,
    wHhBwd: number,
    bBwd: number,
    outPtr: number,
    scratchPtr: number,
    steps: number,
    inDim: number,
    hidDim: number
  ) => void;
  adainSnake1dFP32: (
    xPtr: number,
    gammaPtr: number,
    betaPtr: number,
    alphaPtr: number,
    outPtr: number,
    channels: number,
    length: number
  ) => void;
  conv1dF32: (
    xPtr: number,
    wPtr: number,
    bPtr: number,
    outPtr: number,
    inCh: number,
    outCh: number,
    length: number,
    kernelSize: number,
    dilation: number,
    padding: number
  ) => void;
  convTranspose1dF32: (
    xPtr: number,
    wPtr: number,
    bPtr: number,
    outPtr: number,
    inCh: number,
    outCh: number,
    inLen: number,
    kernelSize: number,
    stride: number,
    padding: number
  ) => number;
  sineGenFP32: (
    f0Ptr: number,
    mergeWPtr: number,
    mergeBias: number,
    outPtr: number,
    nSamples: number,
    sampleRate: number,
    harmonicCount: number,
    sineAmp: number,
    voicedThreshold: number
  ) => void;
  istft20FP32: (
    specPtr: number,
    phasePtr: number,
    outPtr: number,
    winNormPtr: number,
    frames: number
  ) => number;
}

/**
 * Typed bridge over AssemblyScript WASM SIMD linear memory with a bump-allocated
 * scratch arena that resets per call (zero GC pressure during synthesis).
 */
export class WasmSimdCore {
  private readonly exports: WasmKokoroExports;
  private arenaBase = 0;
  private arenaSize = 0;
  private arenaOffset = 0;

  private constructor(exports: WasmKokoroExports) {
    this.exports = exports;
    this.ensureArena(4 * 1024 * 1024);
  }

  static async loadFromBytes(wasmBytes: ArrayBuffer | Uint8Array): Promise<WasmSimdCore> {
    const buffer: ArrayBuffer =
      wasmBytes instanceof Uint8Array
        ? (wasmBytes.buffer.slice(wasmBytes.byteOffset, wasmBytes.byteOffset + wasmBytes.byteLength) as ArrayBuffer)
        : wasmBytes;
    const result = await WebAssembly.instantiate(buffer, {
      env: {
        abort(msg: number, file: number, line: number, col: number) {
          throw new Error(`WASM SIMD abort at ${file}:${line}:${col} (msg=${msg})`);
        },
      },
    });
    return new WasmSimdCore(result.instance.exports as unknown as WasmKokoroExports);
  }

  static async loadFromUrl(url = "/wasm/kokoro_simd.wasm"): Promise<WasmSimdCore> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch WASM SIMD core from ${url} (${res.status})`);
    }
    return WasmSimdCore.loadFromBytes(await res.arrayBuffer());
  }

  private ensureArena(requiredBytes: number): void {
    if (requiredBytes <= this.arenaSize) return;
    const growTo = Math.max(requiredBytes, Math.max(4 * 1024 * 1024, this.arenaSize * 2));
    if (this.arenaBase !== 0) {
      this.exports.__unpin(this.arenaBase);
    }
    // AssemblyScript ArrayBuffer runtime id is 1
    this.arenaBase = this.exports.__pin(this.exports.__new(growTo, 1));
    this.arenaSize = growTo;
    this.arenaOffset = 0;
  }

  private resetArena(): void {
    this.arenaOffset = 0;
  }

  private allocBytes(byteLength: number): number {
    const aligned = (byteLength + 15) & ~15;
    if (this.arenaOffset + aligned > this.arenaSize) {
      throw new Error(`WASM scratch arena overflow: need ${this.arenaOffset + aligned}, have ${this.arenaSize}`);
    }
    const ptr = this.arenaBase + this.arenaOffset;
    this.arenaOffset += aligned;
    return ptr;
  }

  private copyInF32(arr: Float32Array): number {
    const ptr = this.allocBytes(arr.byteLength);
    new Float32Array(this.exports.memory.buffer, ptr, arr.length).set(arr);
    return ptr;
  }

  private copyOutF32(ptr: number, length: number): Float32Array {
    return new Float32Array(this.exports.memory.buffer, ptr, length).slice();
  }

  dotF32(a: Float32Array, b: Float32Array): number {
    this.ensureArena((a.byteLength + b.byteLength) * 2 + 64);
    this.resetArena();
    const aPtr = this.copyInF32(a);
    const bPtr = this.copyInF32(b);
    return this.exports.dotF32Simd(aPtr, bPtr, Math.min(a.length, b.length));
  }

  linearF32(
    x: Float32Array,
    w: Float32Array,
    b: Float32Array | null,
    steps: number,
    inDim: number,
    outDim: number
  ): Float32Array {
    const need = x.byteLength + w.byteLength + (b?.byteLength ?? 0) + steps * outDim * 4 + 256;
    this.ensureArena(need);
    this.resetArena();
    const xPtr = this.copyInF32(x);
    const wPtr = this.copyInF32(w);
    const bPtr = b ? this.copyInF32(b) : 0;
    const outPtr = this.allocBytes(steps * outDim * 4);
    this.exports.linearF32Simd(xPtr, wPtr, bPtr, outPtr, steps, inDim, outDim);
    return this.copyOutF32(outPtr, steps * outDim);
  }

  bilstmF32(params: {
    x: Float32Array;
    wIhFwd: Float32Array;
    wHhFwd: Float32Array;
    bFwd: Float32Array;
    wIhBwd: Float32Array;
    wHhBwd: Float32Array;
    bBwd: Float32Array;
    steps: number;
    inDim: number;
    hidDim: number;
  }): Float32Array {
    const { x, wIhFwd, wHhFwd, bFwd, wIhBwd, wHhBwd, bBwd, steps, inDim, hidDim } = params;
    const outLen = steps * hidDim * 2;
    const scratchBytes = hidDim * 7 * 4 + 64;
    const need =
      x.byteLength +
      wIhFwd.byteLength +
      wHhFwd.byteLength +
      bFwd.byteLength +
      wIhBwd.byteLength +
      wHhBwd.byteLength +
      bBwd.byteLength +
      outLen * 4 +
      scratchBytes +
      512;
    this.ensureArena(need);
    this.resetArena();

    const xPtr = this.copyInF32(x);
    const wIhFPtr = this.copyInF32(wIhFwd);
    const wHhFPtr = this.copyInF32(wHhFwd);
    const bFPtr = this.copyInF32(bFwd);
    const wIhBPtr = this.copyInF32(wIhBwd);
    const wHhBPtr = this.copyInF32(wHhBwd);
    const bBPtr = this.copyInF32(bBwd);
    const outPtr = this.allocBytes(outLen * 4);
    const scratchPtr = this.allocBytes(scratchBytes);

    this.exports.bilstmF32Simd(
      xPtr,
      wIhFPtr,
      wHhFPtr,
      bFPtr,
      wIhBPtr,
      wHhBPtr,
      bBPtr,
      outPtr,
      scratchPtr,
      steps,
      inDim,
      hidDim
    );
    return this.copyOutF32(outPtr, outLen);
  }

  adainSnake1d(
    x: Float32Array,
    gamma: Float32Array,
    beta: Float32Array,
    alpha: Float32Array,
    channels: number,
    length: number
  ): Float32Array {
    const need = x.byteLength * 2 + gamma.byteLength + beta.byteLength + alpha.byteLength + 256;
    this.ensureArena(need);
    this.resetArena();
    const xPtr = this.copyInF32(x);
    const gPtr = this.copyInF32(gamma);
    const bPtr = this.copyInF32(beta);
    const aPtr = this.copyInF32(alpha);
    const outPtr = this.allocBytes(x.byteLength);
    this.exports.adainSnake1dFP32(xPtr, gPtr, bPtr, aPtr, outPtr, channels, length);
    return this.copyOutF32(outPtr, x.length);
  }

  conv1d(
    x: Float32Array,
    w: Float32Array,
    b: Float32Array | null,
    inCh: number,
    outCh: number,
    length: number,
    kernelSize: number,
    dilation = 1,
    padding = Math.floor(((kernelSize - 1) * dilation) / 2)
  ): Float32Array {
    const outLen = outCh * length;
    const need = x.byteLength + w.byteLength + (b?.byteLength ?? 0) + outLen * 4 + 256;
    this.ensureArena(need);
    this.resetArena();
    const xPtr = this.copyInF32(x);
    const wPtr = this.copyInF32(w);
    const bPtr = b ? this.copyInF32(b) : 0;
    const outPtr = this.allocBytes(outLen * 4);
    this.exports.conv1dF32(xPtr, wPtr, bPtr, outPtr, inCh, outCh, length, kernelSize, dilation, padding);
    return this.copyOutF32(outPtr, outLen);
  }

  convTranspose1d(
    x: Float32Array,
    w: Float32Array,
    b: Float32Array | null,
    inCh: number,
    outCh: number,
    inLen: number,
    kernelSize: number,
    stride: number,
    padding = Math.floor((kernelSize - stride) / 2)
  ): { data: Float32Array; outLen: number } {
    const outLen = (inLen - 1) * stride - 2 * padding + kernelSize;
    const total = outCh * outLen;
    const need = x.byteLength + w.byteLength + (b?.byteLength ?? 0) + total * 4 + 256;
    this.ensureArena(need);
    this.resetArena();
    const xPtr = this.copyInF32(x);
    const wPtr = this.copyInF32(w);
    const bPtr = b ? this.copyInF32(b) : 0;
    const outPtr = this.allocBytes(total * 4);
    const actualLen = this.exports.convTranspose1dF32(
      xPtr,
      wPtr,
      bPtr,
      outPtr,
      inCh,
      outCh,
      inLen,
      kernelSize,
      stride,
      padding
    );
    return { data: this.copyOutF32(outPtr, outCh * actualLen), outLen: actualLen };
  }

  sineGen(
    f0: Float32Array,
    mergeWeights: Float32Array,
    mergeBias: number,
    sampleRate = 24000,
    sineAmp = 0.1,
    voicedThreshold = 10.0
  ): Float32Array {
    const need = f0.byteLength * 2 + mergeWeights.byteLength + 256;
    this.ensureArena(need);
    this.resetArena();
    const f0Ptr = this.copyInF32(f0);
    const mwPtr = this.copyInF32(mergeWeights);
    const outPtr = this.allocBytes(f0.byteLength);
    this.exports.sineGenFP32(
      f0Ptr,
      mwPtr,
      mergeBias,
      outPtr,
      f0.length,
      sampleRate,
      mergeWeights.length,
      sineAmp,
      voicedThreshold
    );
    return this.copyOutF32(outPtr, f0.length);
  }

  istft20(spec: Float32Array, phase: Float32Array, frames: number): Float32Array {
    const outLen = (frames - 1) * 5 + 20;
    const need = spec.byteLength + phase.byteLength + outLen * 8 + 256;
    this.ensureArena(need);
    this.resetArena();
    const sPtr = this.copyInF32(spec);
    const pPtr = this.copyInF32(phase);
    const outPtr = this.allocBytes(outLen * 4);
    const winPtr = this.allocBytes(outLen * 4);
    const actualLen = this.exports.istft20FP32(sPtr, pPtr, outPtr, winPtr, frames);
    return this.copyOutF32(outPtr, actualLen);
  }
}
