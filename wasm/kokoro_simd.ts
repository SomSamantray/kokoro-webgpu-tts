const TWO_PI: f32 = 6.283185307179586;
const ISTFT_N_FFT: i32 = 20;
const ISTFT_BINS: i32 = (ISTFT_N_FFT >> 1) + 1;

const SINE_PHASES = new StaticArray<f32>(16);
const HANN_20 = new StaticArray<f32>(ISTFT_N_FFT);
const DFT_COS_20 = new StaticArray<f32>(ISTFT_N_FFT * ISTFT_BINS);
const DFT_SIN_20 = new StaticArray<f32>(ISTFT_N_FFT * ISTFT_BINS);
const FRAME_REAL = new StaticArray<f32>(ISTFT_BINS);
const FRAME_IMAG = new StaticArray<f32>(ISTFT_BINS);

let istftTablesInitialized = false;

function ensureIstftTables(): void {
  if (istftTablesInitialized) return;
  for (let n = 0; n < ISTFT_N_FFT; n++) {
    HANN_20[n] = 0.5 * (1.0 - Mathf.cos((TWO_PI * <f32>n) / <f32>ISTFT_N_FFT));
    for (let k = 0; k < ISTFT_BINS; k++) {
      const angle = (TWO_PI * <f32>(k * n)) / <f32>ISTFT_N_FFT;
      const weight: f32 = k == 0 || k == ISTFT_BINS - 1 ? 1.0 : 2.0;
      const idx = n * ISTFT_BINS + k;
      DFT_COS_20[idx] = weight * Mathf.cos(angle);
      DFT_SIN_20[idx] = weight * Mathf.sin(angle);
    }
  }
  istftTablesInitialized = true;
}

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

@inline
function runLstmDirection(
  xPtr: usize,
  wIh: usize,
  wHh: usize,
  bias: usize,
  outPtr: usize,
  outColOffset: usize,
  hPtr: usize,
  cPtr: usize,
  hNextPtr: usize,
  gatesPtr: usize,
  steps: i32,
  inDim: i32,
  hidDim: i32,
  reverse: bool
): void {
  const inBytes = (<usize>inDim) << 2;
  const hidBytes = (<usize>hidDim) << 2;
  const outStride = (<usize>(hidDim * 2)) << 2;
  const gateCount = hidDim * 4;

  memory.fill(hPtr, 0, hidBytes);
  memory.fill(cPtr, 0, hidBytes);

  for (let step = 0; step < steps; step++) {
    const t = reverse ? steps - 1 - step : step;
    const xt = xPtr + (<usize>t) * inBytes;
    for (let g = 0; g < gateCount; g++) {
      const val =
        dotF32Simd(xt, wIh + (<usize>g) * inBytes, inDim) +
        dotF32Simd(hPtr, wHh + (<usize>g) * hidBytes, hidDim) +
        load<f32>(bias + ((<usize>g) << 2));
      store<f32>(gatesPtr + ((<usize>g) << 2), val);
    }
    const ot = outPtr + (<usize>t) * outStride + outColOffset;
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
  const hidBytes = (<usize>hidDim) << 2;
  const hPtr = scratchPtr;
  const cPtr = hPtr + hidBytes;
  const hNextPtr = cPtr + hidBytes;
  const gatesPtr = hNextPtr + hidBytes;

  runLstmDirection(xPtr, wIhFwd, wHhFwd, bFwd, outPtr, 0, hPtr, cPtr, hNextPtr, gatesPtr, steps, inDim, hidDim, false);
  runLstmDirection(xPtr, wIhBwd, wHhBwd, bBwd, outPtr, hidBytes, hPtr, cPtr, hNextPtr, gatesPtr, steps, inDim, hidDim, true);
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
  const maxH = harmonicCount < 16 ? harmonicCount : 16;
  for (let h = 0; h < maxH; h++) {
    SINE_PHASES[h] = 0.0;
  }

  for (let t = 0; t < nSamples; t++) {
    const f0 = load<f32>(f0Ptr + ((<usize>t) << 2));
    const uv: f32 = f0 > voicedThreshold ? 1.0 : 0.0;
    let merged: f32 = mergeBias;
    for (let h = 0; h < maxH; h++) {
      const freq = f0 * <f32>(h + 1);
      const radStep = (freq / sampleRate) % 1.0;
      let ph = SINE_PHASES[h] + radStep;
      if (ph >= 1.0) ph -= Mathf.floor(ph);
      SINE_PHASES[h] = ph;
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
  ensureIstftTables();
  const hop = 5;
  const outLen = (frames - 1) * hop + ISTFT_N_FFT;
  const outBytes = (<usize>outLen) << 2;

  memory.fill(outPtr, 0, outBytes);
  memory.fill(winNormPtr, 0, outBytes);

  const invN: f32 = 1.0 / <f32>ISTFT_N_FFT;
  for (let f = 0; f < frames; f++) {
    const baseOut = f * hop;
    for (let k = 0; k < ISTFT_BINS; k++) {
      const idx = (<usize>(k * frames + f)) << 2;
      const mag = load<f32>(specPtr + idx);
      const ph = load<f32>(phasePtr + idx);
      FRAME_REAL[k] = mag * Mathf.cos(ph);
      FRAME_IMAG[k] = mag * Mathf.sin(ph);
    }
    for (let n = 0; n < ISTFT_N_FFT; n++) {
      const win = HANN_20[n];
      const rowBase = n * ISTFT_BINS;
      let sample: f32 = 0.0;
      for (let k = 0; k < ISTFT_BINS; k++) {
        sample += FRAME_REAL[k] * DFT_COS_20[rowBase + k] - FRAME_IMAG[k] * DFT_SIN_20[rowBase + k];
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
