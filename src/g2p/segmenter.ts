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

/**
 * Counts words using Intl.Segmenter so English, Hindi, and space-free Mandarin
 * Chinese all enforce the 10,000-word limit consistently.
 */
export function countWords(text: string, lang: PrimaryLanguage): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(LOCALE_FOR_LANG[lang], { granularity: "word" });
    let count = 0;
    for (const seg of segmenter.segment(trimmed)) {
      if (seg.isWordLike) {
        count++;
      }
    }
    return count;
  }

  // Fallback for environments lacking Intl.Segmenter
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

/**
 * Splits a document into adaptive short linguistic clauses so the opening clause
 * starts speaking rapidly while every subsequent clause stays safely inside the
 * static GPU arena budget.
 */
export function splitIntoClauses(
  text: string,
  lang: PrimaryLanguage,
  options: ClauseSplitOptions = {}
): DocumentClause[] {
  // Approximate character caps corresponding to <= 60 opening phonemes and
  // <= 180 desktop / <= 120 mobile steady-state phonemes.
  const openingMaxChars = options.openingMaxChars ?? (lang === "zh" ? 24 : 58);
  const steadyMaxChars = options.steadyMaxChars ?? (lang === "zh" ? 68 : 165);

  const paragraphs = splitParagraphs(text);
  const clauses: DocumentClause[] = [];
  let nextId = 0;

  // Match sentence/clause boundaries across Latin, Devanagari (।), and CJK (。！？；，)
  const boundaryRe = /[^.!?;,।。！？；，—\n]+(?:[.!?;,।。！？；，—]+|$)/g;

  for (const para of paragraphs) {
    const rawSegments: { text: string; start: number }[] = [];
    let m: RegExpExecArray | null;
    boundaryRe.lastIndex = 0;
    while ((m = boundaryRe.exec(para.text)) !== null) {
      const seg = m[0].trim();
      if (!seg) continue;
      const lead = m[0].indexOf(seg);
      rawSegments.push({ text: seg, start: para.startOffset + m.index + lead });
    }
    if (rawSegments.length === 0) {
      rawSegments.push({ text: para.text, start: para.startOffset });
    }

    let accText = "";
    let accStart = rawSegments[0].start;

    const flush = (txt: string, start: number) => {
      const clean = txt.trim();
      if (!clean) return;
      const limit = nextId === 0 ? openingMaxChars : steadyMaxChars;
      if (clean.length <= limit) {
        clauses.push({
          clauseId: nextId++,
          paragraphIndex: para.paragraphIndex,
          text: clean,
          startOffset: start,
          endOffset: start + clean.length,
        });
        return;
      }

      // Hard-wrap punctuation-free long passages on word/character boundaries
      let cursor = 0;
      while (cursor < clean.length) {
        const curLimit = nextId === 0 ? openingMaxChars : steadyMaxChars;
        let end = Math.min(clean.length, cursor + curLimit);
        if (end < clean.length && lang !== "zh") {
          const lastSpace = clean.lastIndexOf(" ", end);
          if (lastSpace > cursor + Math.floor(curLimit * 0.4)) {
            end = lastSpace;
          }
        }
        const piece = clean.slice(cursor, end).trim();
        if (piece) {
          const pieceOffset = clean.indexOf(piece, cursor);
          clauses.push({
            clauseId: nextId++,
            paragraphIndex: para.paragraphIndex,
            text: piece,
            startOffset: start + pieceOffset,
            endOffset: start + pieceOffset + piece.length,
          });
        }
        cursor = end;
        while (cursor < clean.length && clean[cursor] === " ") cursor++;
      }
    };

    for (const seg of rawSegments) {
      const limit = nextId === 0 ? openingMaxChars : steadyMaxChars;
      const candidate = accText ? `${accText} ${seg.text}` : seg.text;
      if (accText && candidate.length > limit) {
        flush(accText, accStart);
        accText = seg.text;
        accStart = seg.start;
      } else {
        if (!accText) accStart = seg.start;
        accText = candidate;
      }
    }
    if (accText) {
      flush(accText, accStart);
    }
  }

  return clauses;
}
