import type { ClauseBreakKind } from "../g2p/segmenter";

export interface PolishedPcmResult {
  pcm: Float32Array;
  speechDurationSec: number;
}

const RMS_WINDOW_MS = 5;
const SILENCE_RMS_THRESHOLD = 0.002; // -54 dBFS: trims dead air without clipping quiet fricatives
const LEAD_MARGIN_MS = 20;
const TRAIL_MARGIN_MS = 25;
const FADE_MS = 5;

const BREATH_PAUSE_MS: Record<ClauseBreakKind, number> = {
  clause: 45,
  sentence: 125,
  paragraph: 270,
};

/**
 * Trims Kokoro's excessive leading/trailing dead air using a 5 ms sliding-window RMS,
 * applies 5 ms raised-cosine micro-fades for click-free edges, and appends natural
 * human breath pacing scaled inversely with playback speed.
 */
export function polishClausePcm(
  pcm: Float32Array,
  sampleRate: number,
  breakKind: ClauseBreakKind = "sentence",
  speed = 1.0,
  isFinalClause = false
): PolishedPcmResult {
  if (pcm.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { pcm, speechDurationSec: 0 };
  }

  const winSamples = Math.max(1, Math.round((sampleRate * RMS_WINDOW_MS) / 1000));
  const leadMargin = Math.round((sampleRate * LEAD_MARGIN_MS) / 1000);
  const trailMargin = Math.round((sampleRate * TRAIL_MARGIN_MS) / 1000);
  const thresholdSq = SILENCE_RMS_THRESHOLD * SILENCE_RMS_THRESHOLD;

  let firstActive = -1;
  for (let i = 0; i < pcm.length; i += winSamples) {
    const end = Math.min(pcm.length, i + winSamples);
    let sumSq = 0;
    for (let j = i; j < end; j++) {
      const s = pcm[j];
      sumSq += s * s;
    }
    if (sumSq / (end - i) >= thresholdSq) {
      firstActive = i;
      break;
    }
  }

  let lastActive = -1;
  if (firstActive >= 0) {
    for (let end = pcm.length; end > firstActive; end -= winSamples) {
      const start = Math.max(firstActive, end - winSamples);
      let sumSq = 0;
      for (let j = start; j < end; j++) {
        const s = pcm[j];
        sumSq += s * s;
      }
      if (sumSq / (end - start) >= thresholdSq) {
        lastActive = end;
        break;
      }
    }
  }

  // If the entire chunk is quiet, keep original PCM untrimmed rather than returning empty audio.
  const trimStart = firstActive >= 0 ? Math.max(0, firstActive - leadMargin) : 0;
  const trimEnd = lastActive > trimStart ? Math.min(pcm.length, lastActive + trailMargin) : pcm.length;
  const trimmedLen = trimEnd - trimStart;
  const speechDurationSec = trimmedLen / sampleRate;

  const clampedSpeed = Math.max(0.5, Math.min(2.0, speed));
  const basePauseMs = BREATH_PAUSE_MS[breakKind] ?? BREATH_PAUSE_MS.sentence;
  const pauseMs = isFinalClause ? 0 : Math.round(basePauseMs / clampedSpeed);
  const padSamples = Math.round((sampleRate * pauseMs) / 1000);

  const out = new Float32Array(trimmedLen + padSamples);
  out.set(pcm.subarray(trimStart, trimEnd), 0);

  const fadeSamples = Math.min(
    Math.round((sampleRate * FADE_MS) / 1000),
    Math.floor(trimmedLen / 2)
  );
  if (fadeSamples > 1) {
    for (let i = 0; i < fadeSamples; i++) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
      out[i] *= gain;
      out[trimmedLen - 1 - i] *= gain;
    }
  }

  return { pcm: out, speechDurationSec };
}
