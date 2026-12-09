import { useEffect, useMemo, useRef } from "react";
import { BookOpen, Loader2, PencilLine, RotateCcw, Trash2 } from "lucide-react";
import {
  formatDuration,
  MAX_WORD_LIMIT,
  splitParagraphs,
  type DocumentClause,
} from "../g2p/segmenter";
import type { PrimaryLanguage } from "../g2p/vocab";

export type CanvasMode = "edit" | "listen";

interface ReadingCanvasProps {
  text: string;
  language: PrimaryLanguage;
  mode: CanvasMode;
  wordCount: number;
  estimatedSeconds: number;
  clauses: DocumentClause[];
  activeClauseId: number | null;
  isPlaying: boolean;
  isBufferingSpeech?: boolean;
  audioBlocked?: boolean;
  onTextChange: (nextText: string) => void;
  onModeChange: (nextMode: CanvasMode) => void;
  onParagraphJump: (paragraphIndex: number) => void;
  onRestoreStarter: () => void;
}

export function ReadingCanvas({
  text,
  language,
  mode,
  wordCount,
  estimatedSeconds,
  clauses,
  activeClauseId,
  isPlaying,
  isBufferingSpeech = false,
  audioBlocked = false,
  onTextChange,
  onModeChange,
  onParagraphJump,
  onRestoreStarter,
}: ReadingCanvasProps) {
  const isOverLimit = wordCount > MAX_WORD_LIMIT;
  const isEmpty = text.trim().length === 0;
  const paragraphs = useMemo(() => (mode === "listen" ? splitParagraphs(text) : []), [mode, text]);
  const activeClause = useMemo(
    () => clauses.find((c) => c.clauseId === activeClauseId) ?? null,
    [clauses, activeClauseId]
  );

  const activeClauseElRef = useRef<HTMLSpanElement | null>(null);
  const userScrolledRecentlyRef = useRef(false);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onUserScroll = () => {
      userScrolledRecentlyRef.current = true;
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = window.setTimeout(() => {
        userScrolledRecentlyRef.current = false;
      }, 3500);
    };
    window.addEventListener("wheel", onUserScroll, { passive: true });
    window.addEventListener("touchmove", onUserScroll, { passive: true });
    return () => {
      window.removeEventListener("wheel", onUserScroll);
      window.removeEventListener("touchmove", onUserScroll);
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (mode !== "listen" || !activeClauseElRef.current || userScrolledRecentlyRef.current) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    activeClauseElRef.current.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: "center",
    });
  }, [activeClauseId, mode]);

  const placeholder =
    language === "hi"
      ? "यहाँ दस हज़ार शब्दों तक कोई भी पाठ पेस्ट करें…"
      : language === "zh"
        ? "在此粘贴最多一万字的文本…"
        : "Paste or type up to 10,000 words — an article, chapter, or notes…";

  return (
    <section
      aria-label="Document reading and editing canvas"
      className="flex flex-col rounded-2xl border border-[#EBEBEB] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.03)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F0F0] px-5 py-4 sm:px-7">
        <div
          role="tablist"
          aria-label="Canvas mode"
          className="inline-flex rounded-full border border-[#E5E5E5] bg-[#F7F7F7] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "edit"}
            onClick={() => onModeChange("edit")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              mode === "edit"
                ? "bg-white text-[#222222] shadow-xs"
                : "text-[#717171] hover:text-[#222222]"
            }`}
          >
            <PencilLine className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "listen"}
            disabled={isEmpty || isOverLimit}
            onClick={() => onModeChange("listen")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40 ${
              mode === "listen"
                ? "bg-white text-[#222222] shadow-xs"
                : "text-[#717171] hover:text-[#222222]"
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Listen
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span
            data-testid="word-count"
            className={`font-medium tabular-nums ${
              isOverLimit ? "font-semibold text-[#C13515]" : "text-[#717171]"
            }`}
          >
            {wordCount.toLocaleString()} / {MAX_WORD_LIMIT.toLocaleString()} words
          </span>
          {!isEmpty && !isOverLimit && (
            <span className="text-[#B0B0B0]" aria-hidden="true">
              &middot;
            </span>
          )}
          {!isEmpty && !isOverLimit && (
            <span data-testid="duration-estimate" className="text-[#717171] tabular-nums">
              ~{formatDuration(estimatedSeconds)}
            </span>
          )}
          {mode === "edit" && !isEmpty && (
            <button
              type="button"
              onClick={() => onTextChange("")}
              aria-label="Clear text"
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[#717171] transition-colors hover:bg-[#F7F7F7] hover:text-[#222222]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
          {mode === "edit" && isEmpty && (
            <button
              type="button"
              onClick={onRestoreStarter}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[#222222] underline underline-offset-2 hover:bg-[#F7F7F7]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Use sample
            </button>
          )}
        </div>
      </div>

      {isOverLimit && (
        <div
          role="alert"
          data-testid="word-limit-alert"
          className="mx-5 mt-4 rounded-xl border border-[#F5C2C7] bg-[#FFF5F5] px-4 py-3 text-sm text-[#9B1C1C] sm:mx-7"
        >
          Your text is <strong>{wordCount.toLocaleString()} words</strong>, which exceeds the{" "}
          {MAX_WORD_LIMIT.toLocaleString()}-word limit. Trim at least{" "}
          {(wordCount - MAX_WORD_LIMIT).toLocaleString()} words to enable Speak.
        </div>
      )}

      <div className="px-5 py-6 sm:px-8 sm:py-7">
        {mode === "edit" ? (
          <>
            <label htmlFor="kokoro-editor" className="sr-only">
              Text to convert to speech
            </label>
            <textarea
              id="kokoro-editor"
              data-testid="text-editor"
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              placeholder={placeholder}
              rows={14}
              className="min-h-[380px] w-full resize-y border-0 bg-transparent text-[16px] leading-[1.85] text-[#222222] placeholder:text-[#9A9A9A] focus:outline-none sm:min-h-[480px]"
            />
            {isEmpty && (
              <p className="mt-2 text-xs text-[#717171]">
                Enter or paste text above to enable Speak.
              </p>
            )}
          </>
        ) : (
          <div
            data-testid="listen-canvas"
            className="min-h-[380px] space-y-5 sm:min-h-[480px]"
          >
            <p
              data-testid="listen-status-banner"
              className="flex items-center gap-1.5 text-xs font-medium text-[#717171]"
            >
              {audioBlocked && isPlaying ? (
                "Tap to enable audio playback — audio is ready."
              ) : isBufferingSpeech ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF385C] motion-reduce:animate-none" aria-hidden="true" />
                  Preparing speech — click any paragraph to switch, or cancel anytime.
                </>
              ) : isPlaying ? (
                "Listening — click or press Enter on any paragraph to jump there."
              ) : (
                "Paused — click any paragraph to resume from that point, or switch to Edit."
              )}
            </p>
            <div className="space-y-4">
              {paragraphs.map((para) => {
                const isActivePara = activeClause?.paragraphIndex === para.paragraphIndex;
                let before = para.text;
                let highlighted = "";
                let after = "";

                if (isActivePara && activeClause) {
                  const relStart = Math.max(0, activeClause.startOffset - para.startOffset);
                  const relEnd = Math.min(para.text.length, activeClause.endOffset - para.startOffset);
                  before = para.text.slice(0, relStart);
                  highlighted = para.text.slice(relStart, relEnd);
                  after = para.text.slice(relEnd);
                }

                return (
                  <button
                    key={para.paragraphIndex}
                    type="button"
                    data-testid={`paragraph-${para.paragraphIndex}`}
                    aria-current={isActivePara ? "true" : undefined}
                    onClick={() => onParagraphJump(para.paragraphIndex)}
                    className={`group block w-full rounded-xl px-4 py-3 text-left text-[16px] leading-[1.85] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#222222] ${
                      isActivePara
                        ? "bg-[#FAFAFA] text-[#222222]"
                        : "text-[#484848] hover:bg-[#F7F7F7] hover:text-[#222222]"
                    }`}
                  >
                    {isActivePara && highlighted ? (
                      <>
                        {before}
                        <span
                          ref={activeClauseElRef}
                          data-testid="active-clause"
                          data-buffering={isBufferingSpeech ? "true" : "false"}
                          className={
                            isBufferingSpeech
                              ? "rounded-md border border-[#FF385C]/50 bg-[#FFF8F9] px-1 py-0.5 text-[#222222] animate-pulse motion-reduce:animate-none"
                              : audioBlocked && isPlaying
                                ? "rounded-md border border-[#FF385C]/50 bg-[#FFF8F9] px-1 py-0.5 text-[#222222]"
                                : "rounded-md bg-[#FFE8EC] px-1 py-0.5 font-medium text-[#111111]"
                          }
                        >
                          {highlighted}
                        </span>
                        {after}
                      </>
                    ) : (
                      para.text
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
