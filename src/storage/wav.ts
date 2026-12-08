export function float32ToInt16Pcm(pcm: Float32Array): Uint8Array {
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const clamped = Math.max(-1, Math.min(1, pcm[i]));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return new Uint8Array(out.buffer);
}

const PCM_FMT_CHUNK_SIZE = 16;
const WAVE_FORMAT_PCM = 1;

function writeFourCc(dv: DataView, offset: number, tag: string): void {
  dv.setUint8(offset, tag.charCodeAt(0));
  dv.setUint8(offset + 1, tag.charCodeAt(1));
  dv.setUint8(offset + 2, tag.charCodeAt(2));
  dv.setUint8(offset + 3, tag.charCodeAt(3));
}

export function buildWavHeader(
  pcmByteLength: number,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Uint8Array {
  const header = new ArrayBuffer(44);
  const dv = new DataView(header);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);

  writeFourCc(dv, 0, "RIFF");
  dv.setUint32(4, 36 + pcmByteLength, true);
  writeFourCc(dv, 8, "WAVE");
  writeFourCc(dv, 12, "fmt ");
  dv.setUint32(16, PCM_FMT_CHUNK_SIZE, true);
  dv.setUint16(20, WAVE_FORMAT_PCM, true);
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, byteRate, true);
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, bitsPerSample, true);
  writeFourCc(dv, 36, "data");
  dv.setUint32(40, pcmByteLength, true);

  return new Uint8Array(header);
}

export function assembleWavBlob(
  orderedParts: BlobPart[],
  totalPcmBytes: number,
  sampleRate = 24000
): Blob {
  const header = buildWavHeader(totalPcmBytes, sampleRate, 1, 16);
  return new Blob([header as unknown as BlobPart, ...orderedParts], { type: "audio/wav" });
}
