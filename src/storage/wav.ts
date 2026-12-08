export function float32ToInt16Pcm(pcm: Float32Array): Uint8Array {
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const clamped = Math.max(-1, Math.min(1, pcm[i]));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  return new Uint8Array(out.buffer);
}

/**
 * Builds a standard 44-byte RIFF/WAVE header for mono 16-bit PCM audio.
 */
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

  // "RIFF"
  dv.setUint32(0, 0x52494646, false);
  dv.setUint32(4, 36 + pcmByteLength, true);
  // "WAVE"
  dv.setUint32(8, 0x57415645, false);
  // "fmt "
  dv.setUint32(12, 0x666d7420, false);
  dv.setUint32(16, 16, true); // PCM fmt chunk size
  dv.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, byteRate, true);
  dv.setUint16(32, blockAlign, true);
  dv.setUint16(34, bitsPerSample, true);
  // "data"
  dv.setUint32(36, 0x64617461, false);
  dv.setUint32(40, pcmByteLength, true);

  return new Uint8Array(header);
}

/**
 * Composes a universal WAV Blob from a 44-byte header plus ordered OPFS File
 * handles without copying multi-hundred-megabyte PCM buffers into JS heap.
 */
export function assembleWavBlob(
  orderedParts: BlobPart[],
  totalPcmBytes: number,
  sampleRate = 24000
): Blob {
  const header = buildWavHeader(totalPcmBytes, sampleRate, 1, 16);
  return new Blob([header as unknown as BlobPart, ...orderedParts], { type: "audio/wav" });
}
