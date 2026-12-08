import type { PrimaryLanguage } from "./vocab";

export const MAX_WORD_LIMIT = 10_000;

export interface DocumentParagraph {
  paragraphIndex: number;
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface DocumentClause {
  clauseId: number;
  paragraphIndex: number;
  text: string;
  startOffset: number;
  endOffset: number;
}

export interface ClauseSplitOptions {
  openingMaxChars?: number;
  steadyMaxChars?: number;
}

const LOCALE_FOR_LANG: Record<PrimaryLanguage, string> = {
  en: "en",
  hi: "hi",
  zh: "zh-CN",
};

const WORDS_PER_MINUTE: Record<PrimaryLanguage, number> = {
  en: 155,
  hi: 140,
  zh: 195,
};

const WORD_SEGMENTERS = new Map<PrimaryLanguage, Intl.Segmenter>();

function getWordSegmenter(lang: PrimaryLanguage): Intl.Segmenter | null {
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return null;
  let seg = WORD_SEGMENTERS.get(lang);
  if (!seg) {
    seg = new Intl.Segmenter(LOCALE_FOR_LANG[lang], { granularity: "word" });
    WORD_SEGMENTERS.set(lang, seg);
  }
  return seg;
}

export function countWords(text: string, lang: PrimaryLanguage): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  const segmenter = getWordSegmenter(lang);
  if (segmenter) {
    let count = 0;
    for (const seg of segmenter.segment(trimmed)) {
      if (seg.isWordLike) {
        count++;
      }
    }
    return count;
  }

  if (lang === "zh") {
    const cjkChars = trimmed.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
    const latinWords = trimmed
      .replace(/[\u4e00-\u9fff]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    return Math.ceil(cjkChars / 1.6) + latinWords;
  }
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function estimateDurationSeconds(
  wordCount: number,
  lang: PrimaryLanguage,
  speed = 1.0
): number {
  if (wordCount <= 0) return 0;
  const clampedSpeed = Math.max(0.5, Math.min(2.0, speed));
  const wpm = WORDS_PER_MINUTE[lang] * clampedSpeed;
  return Math.max(1, Math.round((wordCount / wpm) * 60));
}

export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0:00";
  const rounded = Math.floor(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function splitParagraphs(text: string): DocumentParagraph[] {
  const paragraphs: DocumentParagraph[] = [];
  const regex = /[^\n]+/g;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const leadingSpaces = raw.indexOf(trimmed);
    const startOffset = match.index + leadingSpaces;
    paragraphs.push({
      paragraphIndex: idx++,
      text: trimmed,
      startOffset,
      endOffset: startOffset + trimmed.length,
    });
  }
  return paragraphs;
}

export function splitIntoClauses(
  text: string,
  lang: PrimaryLanguage,
  options: ClauseSplitOptions = {}
): DocumentClause[] {
  const defaultOpening = lang === "zh" ? 24 : 58;
  const defaultSteady = lang === "zh" ? 68 : 165;
  const openingMaxChars =
    options.openingMaxChars !== undefined
      ? Math.min(options.openingMaxChars, defaultOpening)
      : defaultOpening;
  const steadyMaxChars =
    options.steadyMaxChars !== undefined
      ? Math.min(options.steadyMaxChars, defaultSteady)
      : defaultSteady;

  const paragraphs = splitParagraphs(text);
  const clauses: DocumentClause[] = [];
  let nextId = 0;

  const boundaryRe = /[^.!?;,।。！？；，—\n]+(?:[.!?;,।。！？；，—]+|$)/g;

  for (const para of paragraphs) {
    const rawSegments: { text: string; start: number; end: number }[] = [];
    let m: RegExpExecArray | null;
    boundaryRe.lastIndex = 0;
    while ((m = boundaryRe.exec(para.text)) !== null) {
      const seg = m[0].trim();
      if (!seg) continue;
      const lead = m[0].indexOf(seg);
      const start = para.startOffset + m.index + lead;
      rawSegments.push({ text: seg, start, end: start + seg.length });
    }
    if (rawSegments.length === 0) {
      rawSegments.push({ text: para.text, start: para.startOffset, end: para.endOffset });
    }

    let accStart = rawSegments[0].start;
    let accEnd = rawSegments[0].start;

    const flushRange = (start: number, end: number) => {
      if (end <= start) return;
      const rawSlice = para.text.slice(start - para.startOffset, end - para.startOffset);
      const clean = rawSlice.trim();
      if (!clean) return;
      const trimLead = rawSlice.indexOf(clean);
      const cleanStart = start + trimLead;
      const limit = nextId === 0 ? openingMaxChars : steadyMaxChars;
      if (clean.length <= limit) {
        clauses.push({
          clauseId: nextId++,
          paragraphIndex: para.paragraphIndex,
          text: clean,
          startOffset: cleanStart,
          endOffset: cleanStart + clean.length,
        });
        return;
      }

      let cursor = 0;
      while (cursor < clean.length) {
        const curLimit = nextId === 0 ? openingMaxChars : steadyMaxChars;
        let pieceEnd = Math.min(clean.length, cursor + curLimit);
        if (pieceEnd < clean.length && lang !== "zh") {
          const lastSpace = clean.lastIndexOf(" ", pieceEnd);
          if (lastSpace > cursor + Math.floor(curLimit * 0.4)) {
            pieceEnd = lastSpace;
          }
        }
        const piece = clean.slice(cursor, pieceEnd).trim();
        if (piece) {
          const pieceOffset = clean.indexOf(piece, cursor);
          clauses.push({
            clauseId: nextId++,
            paragraphIndex: para.paragraphIndex,
            text: piece,
            startOffset: cleanStart + pieceOffset,
            endOffset: cleanStart + pieceOffset + piece.length,
          });
        }
        cursor = pieceEnd;
        while (cursor < clean.length && clean[cursor] === " ") cursor++;
      }
    };

    for (const seg of rawSegments) {
      const limit = nextId === 0 ? openingMaxChars : steadyMaxChars;
      const hasAcc = accEnd > accStart;
      const candidateLen = hasAcc ? seg.end - accStart : seg.text.length;
      if (hasAcc && candidateLen > limit) {
        flushRange(accStart, accEnd);
        accStart = seg.start;
        accEnd = seg.end;
      } else {
        if (!hasAcc) accStart = seg.start;
        accEnd = seg.end;
      }
    }
    if (accEnd > accStart) {
      flushRange(accStart, accEnd);
    }
  }

  return clauses;
}
