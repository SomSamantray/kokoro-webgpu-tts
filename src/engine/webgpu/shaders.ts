export interface KokoroWgslShaders {
  useF16: boolean;
  linearW8: string;
  conv1dF32Accum: string;
  convTranspose1dF32Accum: string;
  fusedAdainSnake1d: string;
  istft20FP32: string;
}

/**
 * Generates parameterized WGSL compute shaders for Kokoro-82M.
 *
 * Precision safety invariant:
 * Even when `useF16` is enabled for compact activation buffers, all sensitive
 * reductions (InstanceNorm1d mean/variance with eps=1e-5, wide conv/linear
 * accumulations, and iSTFTNet exp()/sin() output heads) accumulate strictly
 * in f32 to prevent IEEE-754 f16 subnormal flush-to-zero NaN failures.
 */
export function buildKokoroWgslShaders(useF16: boolean): KokoroWgslShaders {
  const f16Header = useF16 ? "enable f16;\n" : "";

  const linearW8 = `${f16Header}
struct LinearParams {
  steps: u32,
  in_dim: u32,
  out_dim: u32,
  has_bias: u32,
};

@group(0) @binding(0) var<uniform> params: LinearParams;
@group(0) @binding(1) var<storage, read> x_in: array<f32>;
@group(0) @binding(2) var<storage, read> w_q8_packed: array<u32>;
@group(0) @binding(3) var<storage, read> w_scales: array<f32>;
@group(0) @binding(4) var<storage, read> bias: array<f32>;
@group(0) @binding(5) var<storage, read_write> y_out: array<f32>;

fn unpack_i8(word: u32, lane: u32) -> f32 {
  let shifted = i32(word << ((3u - lane) * 8u)) >> 24;
  return f32(shifted);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = params.steps * params.out_dim;
  if (idx >= total) { return; }
  let t = idx / params.out_dim;
  let o = idx % params.out_dim;
  let scale = w_scales[o];
  let x_base = t * params.in_dim;
  let w_base = o * params.in_dim;

  var acc: f32 = 0.0;
  for (var i: u32 = 0u; i < params.in_dim; i = i + 1u) {
    let w_idx = w_base + i;
    let q = unpack_i8(w_q8_packed[w_idx >> 2u], w_idx & 3u);
    acc = fma(x_in[x_base + i], q * scale, acc);
  }
  if (params.has_bias != 0u) {
    acc = acc + bias[o];
  }
  y_out[idx] = acc;
}
`;

  const conv1dF32Accum = `${f16Header}
struct Conv1dParams {
  in_ch: u32,
  out_ch: u32,
  length: u32,
  kernel_size: u32,
  dilation: u32,
  padding: u32,
  has_bias: u32,
  _pad: u32,
};

@group(0) @binding(0) var<uniform> params: Conv1dParams;
@group(0) @binding(1) var<storage, read> x_in: array<f32>;
@group(0) @binding(2) var<storage, read> weights: array<f32>;
@group(0) @binding(3) var<storage, read> bias: array<f32>;
@group(0) @binding(4) var<storage, read_write> y_out: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = params.out_ch * params.length;
  if (idx >= total) { return; }
  let oc = idx / params.length;
  let t = i32(idx % params.length);
  var acc: f32 = select(0.0, bias[oc], params.has_bias != 0u);

  for (var ic: u32 = 0u; ic < params.in_ch; ic = ic + 1u) {
    let x_row = ic * params.length;
    let w_base = (oc * params.in_ch + ic) * params.kernel_size;
    for (var k: u32 = 0u; k < params.kernel_size; k = k + 1u) {
      let pos = t + i32(k * params.dilation) - i32(params.padding);
      if (pos >= 0 && pos < i32(params.length)) {
        acc = fma(x_in[x_row + u32(pos)], weights[w_base + k], acc);
      }
    }
  }
  y_out[idx] = acc;
}
`;

  const convTranspose1dF32Accum = `${f16Header}
struct ConvTParams {
  in_ch: u32,
  out_ch: u32,
  in_len: u32,
  out_len: u32,
  kernel_size: u32,
  stride: u32,
  padding: u32,
  has_bias: u32,
};

@group(0) @binding(0) var<uniform> params: ConvTParams;
@group(0) @binding(1) var<storage, read> x_in: array<f32>;
@group(0) @binding(2) var<storage, read> weights: array<f32>;
@group(0) @binding(3) var<storage, read> bias: array<f32>;
@group(0) @binding(4) var<storage, read_write> y_out: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = params.out_ch * params.out_len;
  if (idx >= total) { return; }
  let oc = idx / params.out_len;
  let o_pos = i32(idx % params.out_len);
  var acc: f32 = select(0.0, bias[oc], params.has_bias != 0u);

  for (var ic: u32 = 0u; ic < params.in_ch; ic = ic + 1u) {
    let x_row = ic * params.in_len;
    let w_base = (ic * params.out_ch + oc) * params.kernel_size;
    for (var k: u32 = 0u; k < params.kernel_size; k = k + 1u) {
      let num = o_pos + i32(params.padding) - i32(k);
      if (num >= 0 && (u32(num) % params.stride) == 0u) {
        let t = u32(num) / params.stride;
        if (t < params.in_len) {
          acc = fma(x_in[x_row + t], weights[w_base + k], acc);
        }
      }
    }
  }
  y_out[idx] = acc;
}
`;

  // Single-pass workgroup shared-memory FP32 InstanceNorm1d + AdaIN + Snake1D
  const fusedAdainSnake1d = `${f16Header}
struct AdainParams {
  channels: u32,
  length: u32,
  _pad0: u32,
  _pad1: u32,
};

@group(0) @binding(0) var<uniform> params: AdainParams;
@group(0) @binding(1) var<storage, read> x_in: array<f32>;
@group(0) @binding(2) var<storage, read> gamma: array<f32>;
@group(0) @binding(3) var<storage, read> beta: array<f32>;
@group(0) @binding(4) var<storage, read> alpha: array<f32>;
@group(0) @binding(5) var<storage, read_write> y_out: array<f32>;

var<workgroup> wg_sum: array<f32, 64>;
var<workgroup> wg_sq: array<f32, 64>;

@compute @workgroup_size(64)
fn main(
  @builtin(workgroup_id) wid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>
) {
  let c = wid.x;
  if (c >= params.channels) { return; }
  let tid = lid.x;
  let row = c * params.length;

  var local_sum: f32 = 0.0;
  var t = tid;
  while (t < params.length) {
    local_sum = local_sum + x_in[row + t];
    t = t + 64u;
  }
  wg_sum[tid] = local_sum;
  workgroupBarrier();

  for (var stride: u32 = 32u; stride > 0u; stride = stride >> 1u) {
    if (tid < stride) {
      wg_sum[tid] = wg_sum[tid] + wg_sum[tid + stride];
    }
    workgroupBarrier();
  }
  let mean = wg_sum[0] / f32(params.length);

  var local_sq: f32 = 0.0;
  t = tid;
  while (t < params.length) {
    let diff = x_in[row + t] - mean;
    local_sq = fma(diff, diff, local_sq);
    t = t + 64u;
  }
  wg_sq[tid] = local_sq;
  workgroupBarrier();

  for (var stride: u32 = 32u; stride > 0u; stride = stride >> 1u) {
    if (tid < stride) {
      wg_sq[tid] = wg_sq[tid] + wg_sq[tid + stride];
    }
    workgroupBarrier();
  }
  // FP32 eps=1e-5 is strictly normal in f32 (would flush to zero in f16)
  let inv_std = inverseSqrt(wg_sq[0] / f32(params.length) + 1e-5);
  let g = gamma[c];
  let b = beta[c];
  let a = alpha[c];
  let inv_a = select(1.0, 1.0 / a, abs(a) > 1e-6);

  t = tid;
  while (t < params.length) {
    let norm = (x_in[row + t] - mean) * inv_std;
    let styled = fma(1.0 + g, norm, b);
    let s = sin(a * styled);
    y_out[row + t] = fma(inv_a, s * s, styled);
    t = t + 64u;
  }
}
`;

  // Direct FP32 20-point real iSTFT with safe exp() clamping and Hann overlap-add
  const istft20FP32 = `
struct IstftParams {
  frames: u32,
  out_len: u32,
  _pad0: u32,
  _pad1: u32,
};

@group(0) @binding(0) var<uniform> params: IstftParams;
@group(0) @binding(1) var<storage, read> post_conv: array<f32>;
@group(0) @binding(2) var<storage, read_write> wav_out: array<f32>;

const TWO_PI: f32 = 6.283185307179586;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let o = gid.x;
  if (o >= params.out_len) { return; }

  var num: f32 = 0.0;
  var den: f32 = 0.0;
  let f_start = select(0u, (o - 19u + 4u) / 5u, o >= 20u);
  let f_end = min(params.frames, o / 5u + 1u);

  for (var f: u32 = f_start; f < f_end; f = f + 1u) {
    let n = o - f * 5u;
    if (n >= 20u) { continue; }
    let win = 0.5 * (1.0 - cos((TWO_PI * f32(n)) / 20.0));
    var sample: f32 = 0.0;
    for (var k: u32 = 0u; k < 11u; k = k + 1u) {
      let spec_raw = clamp(post_conv[k * params.frames + f], -10.0, 10.0);
      let mag = exp(spec_raw);
      let ph = sin(post_conv[(k + 11u) * params.frames + f]);
      let angle = (TWO_PI * f32(k * n)) / 20.0;
      let re = mag * cos(ph);
      let im = mag * sin(ph);
      let weight = select(2.0, 1.0, k == 0u || k == 10u);
      sample = sample + weight * (re * cos(angle) - im * sin(angle));
    }
    num = num + (sample * 0.05) * win;
    den = den + win * win;
  }

  wav_out[o] = select(0.0, num / den, den > 1e-6);
}
`;

  return {
    useF16,
    linearW8,
    conv1dF32Accum,
    convTranspose1dF32Accum,
    fusedAdainSnake1d,
    istft20FP32,
  };
}
