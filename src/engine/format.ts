export type KokoDType = "qint8" | "f16" | "f32";

export interface KokoTensorDescriptor {
  name: string;
  dtype: KokoDType;
  shape: number[];
  byteOffset: number;
  byteLength: number;
  scaleOffset?: number;
  scaleLength?: number;
}

export interface KokoArchConfig {
  hiddenDim: number;
  styleDim: number;
  nToken: number;
  nLayer: number;
  maxDur: number;
  textEncoderKernelSize: number;
  plbert: {
    hiddenSize: number;
    numAttentionHeads: number;
    intermediateSize: number;
    maxPositionEmbeddings: number;
    numHiddenLayers: number;
  };
  istftnet: {
    upsampleRates: number[];
    upsampleKernelSizes: number[];
    upsampleInitialChannel: number;
    resblockKernelSizes: number[];
    resblockDilationSizes: number[][];
    genIstftNFft: number;
    genIstftHopSize: number;
  };
}

export interface KokoManifest {
  model: string;
  version: number;
  sampleRate: number;
  config: KokoArchConfig;
  tensors: KokoTensorDescriptor[];
}

export interface ParsedKokoBundle {
  manifest: KokoManifest;
  payloadOffset: number;
  buffer: ArrayBuffer;
  tensorMap: Map<string, KokoTensorDescriptor>;
}

export interface AssetEntry {
  path: string;
  bytes: number;
  sha256: string;
}

export interface RemoteAssetManifest {
  schemaVersion: number;
  model: AssetEntry;
  voices: Record<string, AssetEntry>;
  g2p: Record<string, AssetEntry>;
}

export const KOKO_MAGIC = 0x4f4b4f4b; // "KOKO" little-endian
export const KOKO_FORMAT_VERSION = 1;
export const KOKO_ALIGNMENT = 256;

export function align256(n: number): number {
  return (n + (KOKO_ALIGNMENT - 1)) & ~(KOKO_ALIGNMENT - 1);
}

export function elementCount(shape: number[]): number {
  let total = 1;
  for (const dim of shape) {
    if (!Number.isInteger(dim) || dim <= 0) {
      throw new Error(`Invalid tensor dimension: ${dim}`);
    }
    total *= dim;
  }
  return total;
}

export function bytesPerElement(dtype: KokoDType): number {
  switch (dtype) {
    case "qint8":
      return 1;
    case "f16":
      return 2;
    case "f32":
      return 4;
  }
}

export function f32ToF16Bits(val: number): number {
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  f32[0] = val;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 112;
  let mant = (x & 0x7fffff) >>> 13;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = ((x & 0x7fffff) | 0x800000) >>> (14 - exp);
    return sign | mant;
  }
  if (exp >= 31) {
    return sign | 0x7c00 | (mant ? 1 : 0);
  }
  return sign | (exp << 10) | mant;
}

export function f16BitsToF32(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exp = (bits >>> 10) & 0x1f;
  const mant = bits & 0x3ff;
  if (exp === 0) {
    return sign * Math.pow(2, -14) * (mant / 1024);
  }
  if (exp === 31) {
    return mant === 0 ? sign * Infinity : NaN;
  }
  return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
}

export function float32ToFloat16Array(input: Float32Array): Uint16Array {
  const out = new Uint16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    out[i] = f32ToF16Bits(input[i]);
  }
  return out;
}

export function float16ToFloat32Array(input: Uint16Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    out[i] = f16BitsToF32(input[i]);
  }
  return out;
}

export function quantizePerChannelInt8(
  weights: Float32Array,
  outChannels: number
): { data: Int8Array; scales: Float32Array } {
  if (outChannels <= 0 || weights.length % outChannels !== 0) {
    throw new Error(`Weights length ${weights.length} is not divisible by outChannels ${outChannels}`);
  }
  const stride = weights.length / outChannels;
  const data = new Int8Array(weights.length);
  const scales = new Float32Array(outChannels);

  for (let c = 0; c < outChannels; c++) {
    const base = c * stride;
    let maxAbs = 0;
    for (let i = 0; i < stride; i++) {
      const a = Math.abs(weights[base + i]);
      if (a > maxAbs) maxAbs = a;
    }
    const scale = maxAbs > 0 ? maxAbs / 127 : 1;
    scales[c] = scale;
    const inv = 1 / scale;
    for (let i = 0; i < stride; i++) {
      const q = Math.round(weights[base + i] * inv);
      data[base + i] = Math.max(-127, Math.min(127, q));
    }
  }
  return { data, scales };
}

export interface RawTensorInput {
  name: string;
  dtype: KokoDType;
  shape: number[];
  data: ArrayBufferView;
  scales?: Float32Array;
}

export function serializeKokoBinary(
  headerMeta: Omit<KokoManifest, "tensors">,
  tensors: RawTensorInput[]
): ArrayBuffer {
  const descriptors: KokoTensorDescriptor[] = [];
  const chunks: { offset: number; bytes: Uint8Array }[] = [];
  let relOffset = 0;

  for (const t of tensors) {
    const expectedBytes = elementCount(t.shape) * bytesPerElement(t.dtype);
    if (t.data.byteLength !== expectedBytes) {
      throw new Error(
        `Tensor ${t.name} byteLength ${t.data.byteLength} does not match expected ${expectedBytes}`
      );
    }
    const byteOffset = relOffset;
    const dataBytes = new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength);
    chunks.push({ offset: byteOffset, bytes: dataBytes });
    relOffset = align256(relOffset + dataBytes.byteLength);

    let scaleOffset: number | undefined;
    let scaleLength: number | undefined;
    if (t.dtype === "qint8") {
      if (!t.scales) {
        throw new Error(`qint8 tensor ${t.name} requires per-channel scales`);
      }
      scaleOffset = relOffset;
      scaleLength = t.scales.byteLength;
      chunks.push({
        offset: scaleOffset,
        bytes: new Uint8Array(t.scales.buffer, t.scales.byteOffset, t.scales.byteLength),
      });
      relOffset = align256(relOffset + scaleLength);
    }

    descriptors.push({
      name: t.name,
      dtype: t.dtype,
      shape: t.shape,
      byteOffset,
      byteLength: dataBytes.byteLength,
      scaleOffset,
      scaleLength,
    });
  }

  const manifest: KokoManifest = { ...headerMeta, tensors: descriptors };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const payloadOffset = align256(16 + manifestBytes.byteLength);
  const totalBytes = payloadOffset + relOffset;

  const out = new ArrayBuffer(totalBytes);
  const dv = new DataView(out);
  dv.setUint32(0, KOKO_MAGIC, true);
  dv.setUint32(4, KOKO_FORMAT_VERSION, true);
  dv.setUint32(8, manifestBytes.byteLength, true);
  dv.setUint32(12, payloadOffset, true);
  new Uint8Array(out, 16, manifestBytes.byteLength).set(manifestBytes);

  for (const chunk of chunks) {
    new Uint8Array(out, payloadOffset + chunk.offset, chunk.bytes.byteLength).set(chunk.bytes);
  }
  return out;
}

export function parseKokoBinary(buffer: ArrayBuffer): ParsedKokoBundle {
  if (buffer.byteLength < 16) {
    throw new Error("Invalid .koko binary: buffer shorter than 16-byte header");
  }
  const dv = new DataView(buffer);
  const magic = dv.getUint32(0, true);
  if (magic !== KOKO_MAGIC) {
    throw new Error(`Invalid .koko magic: expected 0x${KOKO_MAGIC.toString(16)}, got 0x${magic.toString(16)}`);
  }
  const version = dv.getUint32(4, true);
  if (version !== KOKO_FORMAT_VERSION) {
    throw new Error(`Unsupported .koko version: ${version}`);
  }
  const manifestLen = dv.getUint32(8, true);
  const payloadOffset = dv.getUint32(12, true);
  if (payloadOffset % KOKO_ALIGNMENT !== 0 || payloadOffset < 16 + manifestLen || payloadOffset > buffer.byteLength) {
    throw new Error(`Invalid .koko payloadOffset ${payloadOffset} (alignment or bounds error)`);
  }

  const manifestStr = new TextDecoder().decode(new Uint8Array(buffer, 16, manifestLen));
  const manifest = JSON.parse(manifestStr) as KokoManifest;
  if (!manifest || !Array.isArray(manifest.tensors) || !manifest.config) {
    throw new Error("Invalid .koko manifest JSON");
  }

  const tensorMap = new Map<string, KokoTensorDescriptor>();
  for (const desc of manifest.tensors) {
    const absOffset = payloadOffset + desc.byteOffset;
    if (absOffset % KOKO_ALIGNMENT !== 0) {
      throw new Error(`Tensor ${desc.name} offset ${absOffset} is not ${KOKO_ALIGNMENT}-byte aligned`);
    }
    const expected = elementCount(desc.shape) * bytesPerElement(desc.dtype);
    if (desc.byteLength !== expected) {
      throw new Error(`Tensor ${desc.name} byteLength mismatch: ${desc.byteLength} vs expected ${expected}`);
    }
    if (absOffset + align256(desc.byteLength) > buffer.byteLength) {
      throw new Error(`Tensor ${desc.name} extends past end of buffer`);
    }
    if (desc.dtype === "qint8") {
      if (desc.scaleOffset === undefined || desc.scaleLength === undefined) {
        throw new Error(`qint8 tensor ${desc.name} missing scale metadata`);
      }
      const absScale = payloadOffset + desc.scaleOffset;
      if (absScale % KOKO_ALIGNMENT !== 0 || absScale + align256(desc.scaleLength) > buffer.byteLength) {
        throw new Error(`qint8 tensor ${desc.name} has invalid scale offset/bounds`);
      }
    }
    tensorMap.set(desc.name, desc);
  }

  return { manifest, payloadOffset, buffer, tensorMap };
}

export function getTensorF32(bundle: ParsedKokoBundle, name: string): Float32Array {
  const desc = bundle.tensorMap.get(name);
  if (!desc) {
    throw new Error(`Missing tensor in .koko bundle: ${name}`);
  }
  const absOffset = bundle.payloadOffset + desc.byteOffset;
  if (desc.dtype === "f32") {
    return new Float32Array(bundle.buffer.slice(absOffset, absOffset + desc.byteLength));
  }
  if (desc.dtype === "f16") {
    const u16 = new Uint16Array(bundle.buffer.slice(absOffset, absOffset + desc.byteLength));
    return float16ToFloat32Array(u16);
  }
  const q = new Int8Array(bundle.buffer, absOffset, desc.byteLength);
  const absScale = bundle.payloadOffset + (desc.scaleOffset ?? 0);
  const scales = new Float32Array(bundle.buffer.slice(absScale, absScale + (desc.scaleLength ?? 0)));
  const outChannels = scales.length;
  const stride = q.length / outChannels;
  const out = new Float32Array(q.length);
  for (let c = 0; c < outChannels; c++) {
    const scale = scales[c];
    const base = c * stride;
    for (let i = 0; i < stride; i++) {
      out[base + i] = q[base + i] * scale;
    }
  }
  return out;
}

export function getTensorRawBytes(
  bundle: ParsedKokoBundle,
  name: string
): { data: Uint8Array; scales?: Float32Array; desc: KokoTensorDescriptor } {
  const desc = bundle.tensorMap.get(name);
  if (!desc) {
    throw new Error(`Missing tensor in .koko bundle: ${name}`);
  }
  const absOffset = bundle.payloadOffset + desc.byteOffset;
  const data = new Uint8Array(bundle.buffer, absOffset, desc.byteLength);
  if (desc.dtype === "qint8" && desc.scaleOffset !== undefined && desc.scaleLength !== undefined) {
    const absScale = bundle.payloadOffset + desc.scaleOffset;
    const scales = new Float32Array(bundle.buffer.slice(absScale, absScale + desc.scaleLength));
    return { data, scales, desc };
  }
  return { data, desc };
}

function deterministicFloatArray(length: number, seed: number, scale = 0.08): Float32Array {
  const out = new Float32Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const u = (state / 0xffffffff) * 2 - 1;
    out[i] = u * scale;
  }
  return out;
}

/**
 * Generates a miniature, mathematically valid Kokoro-architecture .koko bundle
 * and matching FP16 voice pack for fast deterministic tests and local dev.
 */
export function createSyntheticKokoBundle(): {
  bundleBuffer: ArrayBuffer;
  voicePackF16: Uint16Array;
} {
  const hiddenDim = 32;
  const styleDim = 16;
  const nToken = 178;
  const maxDur = 8;
  const config: KokoArchConfig = {
    hiddenDim,
    styleDim,
    nToken,
    nLayer: 1,
    maxDur,
    textEncoderKernelSize: 3,
    plbert: {
      hiddenSize: 32,
      numAttentionHeads: 2,
      intermediateSize: 64,
      maxPositionEmbeddings: 512,
      numHiddenLayers: 2,
    },
    istftnet: {
      upsampleRates: [4, 3],
      upsampleKernelSizes: [8, 6],
      upsampleInitialChannel: 32,
      resblockKernelSizes: [3],
      resblockDilationSizes: [[1, 3]],
      genIstftNFft: 20,
      genIstftHopSize: 5,
    },
  };

  const tensors: RawTensorInput[] = [];
  const pushW8 = (name: string, shape: number[], seed: number, scale = 0.12) => {
    const raw = deterministicFloatArray(elementCount(shape), seed, scale);
    const { data, scales } = quantizePerChannelInt8(raw, shape[0]);
    tensors.push({ name, dtype: "qint8", shape, data, scales });
  };
  const pushF16 = (name: string, shape: number[], seed: number, scale = 0.1) => {
    const raw = deterministicFloatArray(elementCount(shape), seed, scale);
    tensors.push({ name, dtype: "f16", shape, data: float32ToFloat16Array(raw) });
  };
  const pushF32 = (name: string, shape: number[], seed: number, scale = 0.05) => {
    tensors.push({ name, dtype: "f32", shape, data: deterministicFloatArray(elementCount(shape), seed, scale) });
  };

  // Embedding & ALBERT projection
  pushW8("text_encoder.embedding.weight", [nToken, hiddenDim], 11);
  pushW8("bert.encoder.qkv.weight", [hiddenDim * 3, hiddenDim], 12);
  pushF32("bert.encoder.qkv.bias", [hiddenDim * 3], 13, 0.01);
  pushW8("bert.encoder.out.weight", [hiddenDim, hiddenDim], 14);
  pushF32("bert.encoder.out.bias", [hiddenDim], 15, 0.01);
  pushW8("bert.encoder.ffn1.weight", [64, hiddenDim], 16);
  pushF32("bert.encoder.ffn1.bias", [64], 17, 0.01);
  pushW8("bert.encoder.ffn2.weight", [hiddenDim, 64], 18);
  pushF32("bert.encoder.ffn2.bias", [hiddenDim], 19, 0.01);

  // Duration BiLSTM (input: hiddenDim + styleDim -> hiddenDim/2 per direction)
  const lstmIn = hiddenDim + styleDim;
  const lstmHid = hiddenDim / 2;
  pushW8("predictor.lstm.weight_ih_fwd", [lstmHid * 4, lstmIn], 21);
  pushW8("predictor.lstm.weight_hh_fwd", [lstmHid * 4, lstmHid], 22);
  pushF32("predictor.lstm.bias_fwd", [lstmHid * 4], 23, 0.02);
  pushW8("predictor.lstm.weight_ih_bwd", [lstmHid * 4, lstmIn], 24);
  pushW8("predictor.lstm.weight_hh_bwd", [lstmHid * 4, lstmHid], 25);
  pushF32("predictor.lstm.bias_bwd", [lstmHid * 4], 26, 0.02);
  pushW8("predictor.duration_proj.weight", [maxDur, hiddenDim], 27, 0.08);
  pushF32("predictor.duration_proj.bias", [maxDur], 28, -0.3);

  // F0 / N head
  pushW8("predictor.f0_proj.weight", [1, hiddenDim], 29, 0.25);
  pushF32("predictor.f0_proj.bias", [1], 30, 0.0);

  // Acoustic decoder Conv1d + AdaIN
  pushW8("decoder.conv.weight", [hiddenDim, hiddenDim, 3], 31);
  pushF32("decoder.conv.bias", [hiddenDim], 32, 0.01);
  pushF32("decoder.adain.fc.weight", [hiddenDim * 2, styleDim], 33, 0.05);
  pushF32("decoder.adain.fc.bias", [hiddenDim * 2], 34, 0.0);
  const alphaOnes = new Float32Array(hiddenDim);
  alphaOnes.fill(1.0);
  tensors.push({ name: "decoder.snake.alpha", dtype: "f32", shape: [hiddenDim], data: alphaOnes });

  // iSTFTNet Generator (FP16 conv weights, FP32 post/SineGen)
  pushF16("generator.ups0.weight", [hiddenDim, hiddenDim / 2, 8], 41, 0.08);
  pushF32("generator.ups0.bias", [hiddenDim / 2], 42, 0.0);
  pushF16("generator.ups1.weight", [hiddenDim / 2, hiddenDim / 4, 6], 43, 0.08);
  pushF32("generator.ups1.bias", [hiddenDim / 4], 44, 0.0);
  pushF16("generator.conv_post.weight", [22, hiddenDim / 4, 7], 45, 0.15);
  pushF32("generator.conv_post.bias", [22], 46, -1.2);
  pushF32("generator.m_source.linear.weight", [1, 9], 47, 0.15);
  pushF32("generator.m_source.linear.bias", [1], 48, 0.0);

  const bundleBuffer = serializeKokoBinary(
    {
      model: "kokoro-82m-synthetic-test",
      version: KOKO_FORMAT_VERSION,
      sampleRate: 24000,
      config,
    },
    tensors
  );

  // Compact FP16 voice pack: [510, styleDim * 2]
  const voiceRaw = deterministicFloatArray(510 * styleDim * 2, 99, 0.2);
  const voicePackF16 = float32ToFloat16Array(voiceRaw);

  return { bundleBuffer, voicePackF16 };
}
