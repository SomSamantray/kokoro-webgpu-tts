import type { PrimaryLanguage } from "./vocab";

export const MAX_WORD_LIMIT = 10_000;

export type ClauseBreakKind = "clause" | "sentence" | "paragraph";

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
  breakKind?: ClauseBreakKind;
}

export interface ClauseSplitOptions {
  openingMaxChars?: number;
  steadyMaxChars?: number;
  isMobile?: boolean;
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
const SENTENCE_SEGMENTERS = new Map<PrimaryLanguage, Intl.Segmenter>();

// Titles & designators that precede a name or number without terminating a sentence.
const EN_TITLE_ABBREV_END_RE =
  /(?:^|[\s(["'])(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|Mt|Rev|Gen|Col|Lt|Sgt|Capt|Hon|Rep|Sen|Gov|Pres|No|Fig|Vol|Eq|Jan|Feb|Mar|Apr|Aug|Sept|Sep|Oct|Nov|Dec)\.$/i;

// Abbreviations and dotted acronyms that continue into lowercase/digits/punctuation/initials.
const EN_CONTINUATION_ABBREV_END_RE =
  /(?:^|[\s(["'])(?:vs|etc|eg|ie|e\.g|i\.e|U\.S|U\.K|U\.S\.A|Inc|Ltd|Corp|Co)\.$/i;
const EN_SINGLE_INITIAL_END_RE = /(?:^|[\s(["'])[A-Z]\.$/;
const LIST_MARKER_ONLY_RE = /^\d{1,3}\.$/;

function avoidSurrogateSplit(str: string, pos: number, minPos: number): number {
  if (pos > minPos && pos < str.length) {
    const code = str.charCodeAt(pos - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      return pos - 1;
    }
  }
  return pos;
}

function lastWhitespaceIndex(str: string, fromIndex: number, minIndex: number): number {
  const start = Math.min(fromIndex, str.length - 1);
  for (let i = start; i >= minIndex; i--) {
    if (/\s/.test(str[i])) return i;
  }
  return -1;
}

function getWordSegmenter(lang: PrimaryLanguage): Intl.Segmenter | null {
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return null;
  let seg = WORD_SEGMENTERS.get(lang);
  if (!seg) {
    seg = new Intl.Segmenter(LOCALE_FOR_LANG[lang], { granularity: "word" });
    WORD_SEGMENTERS.set(lang, seg);
  }
  return seg;
}

function getSentenceSegmenter(lang: PrimaryLanguage): Intl.Segmenter | null {
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return null;
  let seg = SENTENCE_SEGMENTERS.get(lang);
  if (!seg) {
    seg = new Intl.Segmenter(LOCALE_FOR_LANG[lang], { granularity: "sentence" });
    SENTENCE_SEGMENTERS.set(lang, seg);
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

interface TextSpan {
  start: number;
  end: number;
}

function splitParagraphFallback(para: DocumentParagraph): TextSpan[] {
  const spans: TextSpan[] = [];
  const text = para.text;
  let segStart = 0;

  const pushSlice = (rawStart: number, rawEnd: number) => {
    const raw = text.slice(rawStart, rawEnd);
    const clean = raw.trim();
    if (!clean) return;
    const lead = raw.indexOf(clean);
    const start = para.startOffset + rawStart + lead;
    spans.push({ start, end: start + clean.length });
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "。" || ch === "！" || ch === "？") {
      let end = i + 1;
      while (end < text.length && /[。！？.!?」』"'”’)\]]/.test(text[end])) {
        end++;
      }
      pushSlice(segStart, end);
      segStart = end;
      i = end;
      continue;
    }

    if (ch === "." || ch === "!" || ch === "?" || ch === "।") {
      // Never split decimal numbers like 3.14 or $1,250.50
      if (
        ch === "." &&
        i > 0 &&
        /\d/.test(text[i - 1]) &&
        i + 1 < text.length &&
        /\d/.test(text[i + 1])
      ) {
        i++;
        continue;
      }

      let end = i + 1;
      while (end < text.length && /[.!?।]/.test(text[end])) {
        end++;
      }
      while (end < text.length && /["'”’)\]]/.test(text[end])) {
        end++;
      }
      // Only treat Latin/Devanagari punctuation as a sentence boundary at whitespace or end
      if (end === text.length || /\s/.test(text[end])) {
        pushSlice(segStart, end);
        segStart = end;
        i = end;
        continue;
      }
      i = end;
      continue;
    }

    i++;
  }

  if (segStart < text.length) {
    pushSlice(segStart, text.length);
  }
  return spans;
}

function splitParagraphIntoSentences(
  para: DocumentParagraph,
  lang: PrimaryLanguage
): TextSpan[] {
  let rawSpans: TextSpan[] = [];
  const seg = getSentenceSegmenter(lang);

  if (seg) {
    for (const part of seg.segment(para.text)) {
      const clean = part.segment.trim();
      if (!clean) continue;
      const lead = part.segment.indexOf(clean);
      const start = para.startOffset + part.index + lead;
      rawSpans.push({ start, end: start + clean.length });
    }
  } else {
    rawSpans = splitParagraphFallback(para);
  }

  if (rawSpans.length === 0) {
    return [{ start: para.startOffset, end: para.endOffset }];
  }

  // Merge segments split on decimals, numbered list markers ("1. First item"),
  // or English abbreviations (Dr., Mr., e.g., U.S.A.)
  const merged: TextSpan[] = [];
  for (const span of rawSpans) {
    if (merged.length > 0) {
      const prev = merged[merged.length - 1];
      const prevText = para.text.slice(prev.start - para.startOffset, prev.end - para.startOffset);
      const nextText = para.text.slice(span.start - para.startOffset, span.end - para.startOffset);
      const splitInsideNumber = /\d[.,]$/.test(prevText) && /^\d/.test(nextText);
      const splitOnListMarker = LIST_MARKER_ONLY_RE.test(prevText);
      const continuesNext = /^[a-z0-9,;:(\[]|^[A-Z]\./.test(nextText);
      const splitOnAbbrev =
        lang === "en" &&
        (EN_TITLE_ABBREV_END_RE.test(prevText) ||
          ((EN_CONTINUATION_ABBREV_END_RE.test(prevText) ||
            EN_SINGLE_INITIAL_END_RE.test(prevText)) &&
            continuesNext));
      if (splitInsideNumber || splitOnListMarker || splitOnAbbrev) {
        prev.end = span.end;
        continue;
      }
    }
    merged.push({ ...span });
  }

  return merged;
}

/**
 * Finds the best natural split offset within [cursor, clean.length] when a single
 * run-on sentence exceeds Kokoro's safe token window.
 * NEVER splits inside numbers (e.g. 10,000 or 3.14) or mid-word.
 */
function findSafePhraseSplit(
  clean: string,
  cursor: number,
  maxLimit: number,
  lang: PrimaryLanguage
): number {
  const remaining = clean.length - cursor;
  if (remaining <= maxLimit) return clean.length;

  const minPiece = lang === "zh" ? 16 : 42;
  const maxPos = Math.min(clean.length, cursor + maxLimit);
  // Balance halves when the remainder is slightly over maxLimit to avoid tiny orphan tails.
  const targetPos =
    remaining <= maxLimit * 1.65
      ? Math.min(maxPos, cursor + Math.ceil(remaining / 2) + 12)
      : maxPos;

  const slice = clean.slice(cursor, targetPos);

  // 1. Prefer strong clause breaks: semicolon, em-dash, colon+space, or CJK comma/semicolon
  const strongBreakRe = lang === "zh" ? /[；;：:，—]/g : /(?:[;—]|:\s)/g;
  let best = -1;
  let m: RegExpExecArray | null;
  while ((m = strongBreakRe.exec(slice)) !== null) {
    const endPos = m.index + m[0].length;
    if (endPos >= minPiece && clean.length - (cursor + endPos) >= minPiece / 2) {
      best = endPos;
    }
  }
  if (best > 0) return cursor + best;

  // 2. Comma followed by whitespace (NEVER inside digits like 10,000!)
  if (lang !== "zh") {
    const commaBreakRe = /,\s+/g;
    while ((m = commaBreakRe.exec(slice)) !== null) {
      const prevChar = m.index > 0 ? slice[m.index - 1] : "";
      const nextChar = slice[m.index + m[0].length] ?? "";
      // Extra guard: never break between digits even if space-formatted
      if (/\d/.test(prevChar) && /\d/.test(nextChar)) continue;
      const endPos = m.index + 1; // keep the comma attached to the left phrase
      if (endPos >= minPiece && clean.length - (cursor + endPos) >= minPiece / 2) {
        best = endPos;
      }
    }
    if (best > 0) return cursor + best;

    // 3. Any whitespace boundary (space, tab, NBSP — never split inside a word or number)
    const lastSpace = lastWhitespaceIndex(clean, targetPos, cursor + minPiece + 1);
    if (lastSpace > cursor + minPiece) {
      return lastSpace;
    }
    const fallbackSpace = lastWhitespaceIndex(clean, maxPos, cursor + 11);
    if (fallbackSpace > cursor + 10) {
      return fallbackSpace;
    }
  }

  return avoidSurrogateSplit(clean, maxPos, cursor + 1);
}

/**
 * Splits an overly token-dense clause text safely on balanced natural phrase or word boundaries
 * (used as a safety net when number/abbreviation expansion approaches Kokoro's 510-token cap).
 */
export function splitTextOnSafeBoundary(text: string, lang: PrimaryLanguage): [string, string] | null {
  const clean = text.trim();
  if (clean.length < 12) return null;

  const len = clean.length;
  const mid = Math.floor(len / 2);
  const low = Math.max(2, Math.floor(len * 0.25));
  const high = Math.min(len - 2, Math.ceil(len * 0.75));

  const pickClosestToMid = (candidates: number[]): number => {
    let best = -1;
    let bestDist = Infinity;
    for (const pos of candidates) {
      if (pos < low || pos > high) continue;
      const dist = Math.abs(pos - mid);
      if (dist < bestDist) {
        bestDist = dist;
        best = pos;
      }
    }
    return best;
  };

  // 1. Strong clause punctuation closest to midpoint
  const strongRe = lang === "zh" ? /[；;：:，—]/g : /(?:[;—]|:\s)/g;
  const strongCandidates: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = strongRe.exec(clean)) !== null) {
    strongCandidates.push(m.index + m[0].length);
  }
  let cut = pickClosestToMid(strongCandidates);

  // 2. Comma + whitespace (never between digits like 10,000)
  if (cut < 0 && lang !== "zh") {
    const commaRe = /,\s+/g;
    const commaCandidates: number[] = [];
    while ((m = commaRe.exec(clean)) !== null) {
      const prevChar = m.index > 0 ? clean[m.index - 1] : "";
      const nextChar = clean[m.index + m[0].length] ?? "";
      if (/\d/.test(prevChar) && /\d/.test(nextChar)) continue;
      commaCandidates.push(m.index + 1);
    }
    cut = pickClosestToMid(commaCandidates);
  }

  // 3. Whitespace boundary closest to midpoint (space, tab, NBSP)
  if (cut < 0 && lang !== "zh") {
    const wsCandidates: number[] = [];
    for (let i = low; i <= high; i++) {
      if (/\s/.test(clean[i])) wsCandidates.push(i);
    }
    cut = pickClosestToMid(wsCandidates);
  }

  // 4. Balanced midpoint fallback (respecting UTF-16 surrogate pairs)
  if (cut < 0) {
    cut = avoidSurrogateSplit(clean, mid, 1);
  }

  const left = clean.slice(0, cut).trim();
  const right = clean.slice(cut).trim();
  if (!left || !right) return null;
  return [left, right];
}

export function splitIntoClauses(
  text: string,
  lang: PrimaryLanguage,
  options: ClauseSplitOptions = {}
): DocumentClause[] {
  const isMobile = options.isMobile ?? false;
  // Conservative ceilings keeping full sentences whole while staying safely under
  // Kokoro-82M's 510 phoneme-token limit (Mandarin expands ~4.5-6 tokens/Hanzi).
  const defaultOpening = lang === "zh" ? (isMobile ? 48 : 60) : isMobile ? 160 : 200;
  const defaultSteady = lang === "zh" ? (isMobile ? 72 : 85) : isMobile ? 220 : 280;
  const mergeShortThreshold = lang === "zh" ? 30 : 90;
  const mergeCap = lang === "zh" ? 72 : 220;

  const openingMaxChars =
    options.openingMaxChars !== undefined
      ? Math.max(12, Math.min(options.openingMaxChars, defaultOpening))
      : defaultOpening;
  const steadyMaxChars =
    options.steadyMaxChars !== undefined
      ? Math.max(12, Math.min(options.steadyMaxChars, defaultSteady))
      : defaultSteady;

  const paragraphs = splitParagraphs(text);
  const clauses: DocumentClause[] = [];
  let nextId = 0;

  for (const para of paragraphs) {
    const sentences = splitParagraphIntoSentences(para, lang);

    // Group tiny consecutive sentences within the same paragraph so Kokoro renders
    // natural conversational flow with fewer inference calls.
    const grouped: TextSpan[] = [];
    for (const sent of sentences) {
      const sentLen = sent.end - sent.start;
      if (grouped.length > 0) {
        const prev = grouped[grouped.length - 1];
        const prevLen = prev.end - prev.start;
        const combinedLen = sent.end - prev.start;
        const isOpeningGroup = nextId === 0 && grouped.length === 1;
        const cap = isOpeningGroup ? Math.min(openingMaxChars, mergeCap) : Math.min(steadyMaxChars, mergeCap);
        if ((prevLen < mergeShortThreshold || sentLen < mergeShortThreshold) && combinedLen <= cap) {
          prev.end = sent.end;
          continue;
        }
      }
      grouped.push({ ...sent });
    }

    for (let gIdx = 0; gIdx < grouped.length; gIdx++) {
      const span = grouped[gIdx];
      const isLastInPara = gIdx === grouped.length - 1;
      const rawSlice = para.text.slice(span.start - para.startOffset, span.end - para.startOffset);
      const clean = rawSlice.trim();
      if (!clean) continue;
      const trimLead = rawSlice.indexOf(clean);
      const cleanStart = span.start + trimLead;
      const limit = nextId === 0 ? openingMaxChars : steadyMaxChars;

      if (clean.length <= limit) {
        clauses.push({
          clauseId: nextId++,
          paragraphIndex: para.paragraphIndex,
          text: clean,
          startOffset: cleanStart,
          endOffset: cleanStart + clean.length,
          breakKind: isLastInPara ? "paragraph" : "sentence",
        });
        continue;
      }

      // Mega run-on sentence: split on safe phrase boundaries (never inside numbers/words)
      let cursor = 0;
      while (cursor < clean.length) {
        const curLimit = nextId === 0 ? openingMaxChars : steadyMaxChars;
        const pieceEnd = findSafePhraseSplit(clean, cursor, curLimit, lang);
        const piece = clean.slice(cursor, pieceEnd).trim();
        if (piece) {
          const pieceOffset = clean.indexOf(piece, cursor);
          const isFinalPiece = pieceEnd >= clean.length;
          clauses.push({
            clauseId: nextId++,
            paragraphIndex: para.paragraphIndex,
            text: piece,
            startOffset: cleanStart + pieceOffset,
            endOffset: cleanStart + pieceOffset + piece.length,
            breakKind: isFinalPiece ? (isLastInPara ? "paragraph" : "sentence") : "clause",
          });
        }
        cursor = pieceEnd;
        while (cursor < clean.length && /\s/.test(clean[cursor])) cursor++;
      }
    }
  }

  return clauses;
}
