// AssemblyScript vectorized WASM SIMD (v128 f32x4) core for Kokoro-82M:
// handles sequential BiLSTM layers, dynamic duration alignment, FP32 SineGen
// harmonic excitation, fused AdaIN + Snake1D, Conv1d/ConvTranspose1d, and
// direct FP32 20-point iSTFT for both hybrid WebGPU front-end and CPU fallback.

const TWO_PI: f32 = 6.283185307179586;

@inline
function sigmoidf(x: f32): f32 {
  return 1.0 / (1.0 + Mathf.exp(-x));
}

export function dotF32Simd(aPtr: usize, bPtr: usize, len: i32): f32 {
  let i: i32 = 0;
  let acc = f32x4.splat(0.0);
  const limit = len - 3;
  while (i < limit) {
    const off = (<usize>i) << 2;
    const va = v128.load(aPtr + off);
    const vb = v128.load(bPtr + off);
    acc = f32x4.add(acc, f32x4.mul(va, vb));
    i += 4;
  }
  let sum: f32 =
    f32x4.extract_lane(acc, 0) +
    f32x4.extract_lane(acc, 1) +
    f32x4.extract_lane(acc, 2) +
    f32x4.extract_lane(acc, 3);
  while (i < len) {
    const off = (<usize>i) << 2;
    sum += load<f32>(aPtr + off) * load<f32>(bPtr + off);
    i++;
  }
  return sum;
}

export function linearF32Simd(
  xPtr: usize,
  wPtr: usize,
  bPtr: usize,
  outPtr: usize,
  steps: i32,
  inDim: i32,
  outDim: i32
): void {
  const inBytes = (<usize>inDim) << 2;
  const outBytes = (<usize>outDim) << 2;
  for (let t = 0; t < steps; t++) {
    const xt = xPtr + (<usize>t) * inBytes;
    const ot = outPtr + (<usize>t) * outBytes;
    for (let o = 0; o < outDim; o++) {
      const wo = wPtr + (<usize>o) * inBytes;
      const bias = bPtr != 0 ? load<f32>(bPtr + ((<usize>o) << 2)) : 0.0;
      store<f32>(ot + ((<usize>o) << 2), dotF32Simd(xt, wo, inDim) + bias);
    }
  }
}

export function bilstmF32Simd(
  xPtr: usize,
  wIhFwd: usize,
  wHhFwd: usize,
  bFwd: usize,
  wIhBwd: usize,
  wHhBwd: usize,
  bBwd: usize,
  outPtr: usize,
  scratchPtr: usize,
  steps: i32,
  inDim: i32,
  hidDim: i32
): void {
  // Scratch layout: hState[hidDim], cState[hidDim], hNext[hidDim], gates[4*hidDim]
  const hPtr = scratchPtr;
  const cPtr = hPtr + ((<usize>hidDim) << 2);
  const hNextPtr = cPtr + ((<usize>hidDim) << 2);
  const gatesPtr = hNextPtr + ((<usize>hidDim) << 2);

  const inBytes = (<usize>inDim) << 2;
  const hidBytes = (<usize>hidDim) << 2;
  const outStride = (<usize>(hidDim * 2)) << 2;

  // Forward pass
  for (let i = 0; i < hidDim; i++) {
    store<f32>(hPtr + ((<usize>i) << 2), 0.0);
    store<f32>(cPtr + ((<usize>i) << 2), 0.0);
  }
  for (let t = 0; t < steps; t++) {
    const xt = xPtr + (<usize>t) * inBytes;
    const gateCount = hidDim * 4;
    for (let g = 0; g < gateCount; g++) {
      const val =
        dotF32Simd(xt, wIhFwd + (<usize>g) * inBytes, inDim) +
        dotF32Simd(hPtr, wHhFwd + (<usize>g) * hidBytes, hidDim) +
        load<f32>(bFwd + ((<usize>g) << 2));
      store<f32>(gatesPtr + ((<usize>g) << 2), val);
    }
    const ot = outPtr + (<usize>t) * outStride;
    for (let j = 0; j < hidDim; j++) {
      const iGate = sigmoidf(load<f32>(gatesPtr + ((<usize>j) << 2)));
      const fGate = sigmoidf(load<f32>(gatesPtr + ((<usize>(hidDim + j)) << 2)));
      const gGate = Mathf.tanh(load<f32>(gatesPtr + ((<usize>(hidDim * 2 + j)) << 2)));
      const oGate = sigmoidf(load<f32>(gatesPtr + ((<usize>(hidDim * 3 + j)) << 2)));
      const cVal = fGate * load<f32>(cPtr + ((<usize>j) << 2)) + iGate * gGate;
      const hVal = oGate * Mathf.tanh(cVal);
      store<f32>(cPtr + ((<usize>j) << 2), cVal);
      store<f32>(hNextPtr + ((<usize>j) << 2), hVal);
      store<f32>(ot + ((<usize>j) << 2), hVal);
    }
    memory.copy(hPtr, hNextPtr, hidBytes);
  }

  // Backward pass
  for (let i = 0; i < hidDim; i++) {
    store<f32>(hPtr + ((<usize>i) << 2), 0.0);
    store<f32>(cPtr + ((<usize>i) << 2), 0.0);
  }
  for (let t = steps - 1; t >= 0; t--) {
    const xt = xPtr + (<usize>t) * inBytes;
    const gateCount = hidDim * 4;
    for (let g = 0; g < gateCount; g++) {
      const val =
        dotF32Simd(xt, wIhBwd + (<usize>g) * inBytes, inDim) +
        dotF32Simd(hPtr, wHhBwd + (<usize>g) * hidBytes, hidDim) +
        load<f32>(bBwd + ((<usize>g) << 2));
      store<f32>(gatesPtr + ((<usize>g) << 2), val);
    }
    const ot = outPtr + (<usize>t) * outStride + hidBytes;
    for (let j = 0; j < hidDim; j++) {
      const iGate = sigmoidf(load<f32>(gatesPtr + ((<usize>j) << 2)));
      const fGate = sigmoidf(load<f32>(gatesPtr + ((<usize>(hidDim + j)) << 2)));
      const gGate = Mathf.tanh(load<f32>(gatesPtr + ((<usize>(hidDim * 2 + j)) << 2)));
      const oGate = sigmoidf(load<f32>(gatesPtr + ((<usize>(hidDim * 3 + j)) << 2)));
      const cVal = fGate * load<f32>(cPtr + ((<usize>j) << 2)) + iGate * gGate;
      const hVal = oGate * Mathf.tanh(cVal);
      store<f32>(cPtr + ((<usize>j) << 2), cVal);
      store<f32>(hNextPtr + ((<usize>j) << 2), hVal);
      store<f32>(ot + ((<usize>j) << 2), hVal);
    }
    memory.copy(hPtr, hNextPtr, hidBytes);
  }
}

export function adainSnake1dFP32(
  xPtr: usize,
  gammaPtr: usize,
  betaPtr: usize,
  alphaPtr: usize,
  outPtr: usize,
  channels: i32,
  length: i32
): void {
  const eps: f32 = 1e-5;
  for (let c = 0; c < channels; c++) {
    const base = xPtr + (<usize>(c * length)) * 4;
    const outBase = outPtr + (<usize>(c * length)) * 4;
    let sum: f32 = 0.0;
    for (let t = 0; t < length; t++) {
      sum += load<f32>(base + ((<usize>t) << 2));
    }
    const mean: f32 = sum / <f32>length;
    let sqSum: f32 = 0.0;
    for (let t = 0; t < length; t++) {
      const d = load<f32>(base + ((<usize>t) << 2)) - mean;
      sqSum += d * d;
    }
    const invStd: f32 = 1.0 / Mathf.sqrt(sqSum / <f32>length + eps);
    const gamma: f32 = load<f32>(gammaPtr + ((<usize>c) << 2));
    const beta: f32 = load<f32>(betaPtr + ((<usize>c) << 2));
    const alpha: f32 = load<f32>(alphaPtr + ((<usize>c) << 2));
    const invAlpha: f32 = Mathf.abs(alpha) > 1e-6 ? 1.0 / alpha : 1.0;

    for (let t = 0; t < length; t++) {
      const norm: f32 = (load<f32>(base + ((<usize>t) << 2)) - mean) * invStd;
      const styled: f32 = (<f32>1.0 + gamma) * norm + beta;
      const s: f32 = Mathf.sin(alpha * styled);
      const snake: f32 = styled + invAlpha * s * s;
      store<f32>(outBase + ((<usize>t) << 2), snake);
    }
  }
}

export function conv1dF32(
  xPtr: usize,
  wPtr: usize,
  bPtr: usize,
  outPtr: usize,
  inCh: i32,
  outCh: i32,
  length: i32,
  kernelSize: i32,
  dilation: i32,
  padding: i32
): void {
  for (let oc = 0; oc < outCh; oc++) {
    const bias = bPtr != 0 ? load<f32>(bPtr + ((<usize>oc) << 2)) : 0.0;
    const outRow = outPtr + (<usize>(oc * length)) * 4;
    for (let t = 0; t < length; t++) {
      let acc: f32 = bias;
      for (let ic = 0; ic < inCh; ic++) {
        const xRow = xPtr + (<usize>(ic * length)) * 4;
        const wBase = wPtr + (<usize>((oc * inCh + ic) * kernelSize)) * 4;
        for (let k = 0; k < kernelSize; k++) {
          const idx = t + k * dilation - padding;
          if (idx >= 0 && idx < length) {
            acc += load<f32>(xRow + ((<usize>idx) << 2)) * load<f32>(wBase + ((<usize>k) << 2));
          }
        }
      }
      store<f32>(outRow + ((<usize>t) << 2), acc);
    }
  }
}

export function convTranspose1dF32(
  xPtr: usize,
  wPtr: usize,
  bPtr: usize,
  outPtr: usize,
  inCh: i32,
  outCh: i32,
  inLen: i32,
  kernelSize: i32,
  stride: i32,
  padding: i32
): i32 {
  const outLen = (inLen - 1) * stride - 2 * padding + kernelSize;
  for (let oc = 0; oc < outCh; oc++) {
    const bias = bPtr != 0 ? load<f32>(bPtr + ((<usize>oc) << 2)) : 0.0;
    const outRow = outPtr + (<usize>(oc * outLen)) * 4;
    for (let t = 0; t < outLen; t++) {
      store<f32>(outRow + ((<usize>t) << 2), bias);
    }
  }
  for (let ic = 0; ic < inCh; ic++) {
    const xRow = xPtr + (<usize>(ic * inLen)) * 4;
    for (let oc = 0; oc < outCh; oc++) {
      const wBase = wPtr + (<usize>((ic * outCh + oc) * kernelSize)) * 4;
      const outRow = outPtr + (<usize>(oc * outLen)) * 4;
      for (let t = 0; t < inLen; t++) {
        const xv = load<f32>(xRow + ((<usize>t) << 2));
        const baseOut = t * stride - padding;
        for (let k = 0; k < kernelSize; k++) {
          const oIdx = baseOut + k;
          if (oIdx >= 0 && oIdx < outLen) {
            const p = outRow + ((<usize>oIdx) << 2);
            store<f32>(p, load<f32>(p) + xv * load<f32>(wBase + ((<usize>k) << 2)));
          }
        }
      }
    }
  }
  return outLen;
}

export function sineGenFP32(
  f0Ptr: usize,
  mergeWPtr: usize,
  mergeBias: f32,
  outPtr: usize,
  nSamples: i32,
  sampleRate: f32,
  harmonicCount: i32,
  sineAmp: f32,
  voicedThreshold: f32
): void {
  // Maintain phase accumulators in FP32 for up to 16 harmonics
  const maxH = harmonicCount < 16 ? harmonicCount : 16;
  const phases = new StaticArray<f32>(16);
  for (let h = 0; h < maxH; h++) {
    phases[h] = 0.0;
  }

  for (let t = 0; t < nSamples; t++) {
    const f0 = load<f32>(f0Ptr + ((<usize>t) << 2));
    const uv: f32 = f0 > voicedThreshold ? 1.0 : 0.0;
    let merged: f32 = mergeBias;
    for (let h = 0; h < maxH; h++) {
      const freq = f0 * <f32>(h + 1);
      const radStep = (freq / sampleRate) % 1.0;
      let ph = phases[h] + radStep;
      if (ph >= 1.0) ph -= Mathf.floor(ph);
      phases[h] = ph;
      const s = Mathf.sin(ph * TWO_PI) * sineAmp * uv;
      merged += s * load<f32>(mergeWPtr + ((<usize>h) << 2));
    }
    store<f32>(outPtr + ((<usize>t) << 2), Mathf.tanh(merged));
  }
}

export function istft20FP32(
  specPtr: usize,
  phasePtr: usize,
  outPtr: usize,
  winNormPtr: usize,
  frames: i32
): i32 {
  const nFft = 20;
  const hop = 5;
  const bins = 11; // n_fft / 2 + 1
  const outLen = (frames - 1) * hop + nFft;

  for (let i = 0; i < outLen; i++) {
    store<f32>(outPtr + ((<usize>i) << 2), 0.0);
    store<f32>(winNormPtr + ((<usize>i) << 2), 0.0);
  }

  const invN: f32 = 1.0 / <f32>nFft;
  for (let f = 0; f < frames; f++) {
    const baseOut = f * hop;
    for (let n = 0; n < nFft; n++) {
      const win: f32 = 0.5 * (1.0 - Mathf.cos((TWO_PI * <f32>n) / <f32>nFft));
      let sample: f32 = 0.0;
      for (let k = 0; k < bins; k++) {
        const idx = (<usize>(k * frames + f)) << 2;
        const mag = load<f32>(specPtr + idx);
        const ph = load<f32>(phasePtr + idx);
        const angle = (TWO_PI * <f32>(k * n)) / <f32>nFft;
        const realPart = mag * Mathf.cos(ph);
        const imagPart = mag * Mathf.sin(ph);
        const weight: f32 = k == 0 || k == bins - 1 ? 1.0 : 2.0;
        sample += weight * (realPart * Mathf.cos(angle) - imagPart * Mathf.sin(angle));
      }
      const oIdx = (<usize>(baseOut + n)) << 2;
      store<f32>(outPtr + oIdx, load<f32>(outPtr + oIdx) + sample * invN * win);
      store<f32>(winNormPtr + oIdx, load<f32>(winNormPtr + oIdx) + win * win);
    }
  }

  for (let i = 0; i < outLen; i++) {
    const oIdx = (<usize>i) << 2;
    const denom = load<f32>(winNormPtr + oIdx);
    if (denom > 1e-6) {
      store<f32>(outPtr + oIdx, load<f32>(outPtr + oIdx) / denom);
    }
  }
  return outLen;
}
