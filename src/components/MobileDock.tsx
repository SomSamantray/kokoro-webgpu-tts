import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, Pause, Play, SlidersHorizontal, Volume2, X } from "lucide-react";
import { computePlayedPercent, StickyActionCard, type ActionCardProps } from "./StickyActionCard";

export function MobileDock(props: ActionCardProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasSheetOpenRef = useRef(false);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = (e?: Event) => {
      // Account for pinch-zoom scale and require a focused text input so zooming
      // on iOS Safari never hides the bottom controls dock.
      const activeEl =
        e?.type === "focusout"
          ? ((e as FocusEvent).relatedTarget as Element | null)
          : document.activeElement;
      const activeTag = activeEl?.tagName;
      const isTextFocused = activeTag === "TEXTAREA" || activeTag === "INPUT";
      const scaledHeightRatio = (vv.height * (vv.scale || 1)) / window.innerHeight;
      setKeyboardOpen(isTextFocused && scaledHeightRatio < 0.72);
    };
    vv.addEventListener("resize", onResize);
    window.addEventListener("focusin", onResize);
    window.addEventListener("focusout", onResize);
    return () => {
      vv.removeEventListener("resize", onResize);
      window.removeEventListener("focusin", onResize);
      window.removeEventListener("focusout", onResize);
    };
  }, []);

  useEffect(() => {
    if (!sheetOpen) {
      if (wasSheetOpenRef.current) {
        wasSheetOpenRef.current = false;
        triggerRef.current?.focus();
      }
      return;
    }
    wasSheetOpenRef.current = true;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSheetOpen(false);
        return;
      }
      if (e.key === "Tab" && sheetRef.current) {
        const focusable = sheetRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sheetOpen]);

  if (keyboardOpen && !sheetOpen) return null;

  const playedRatio = computePlayedPercent(props.activeClauseIndex, props.totalClauses);
  const runwayPercent =
    props.runwayBuffering.targetSec > 0
      ? Math.min(99, Math.round((props.runwayBuffering.bufferedSec / props.runwayBuffering.targetSec) * 100))
      : 0;

  const renderPrimaryAction = () => {
    if (props.isPreparingSpeak || props.isPreparingExport) {
      const label = props.isPreparingExport
        ? "Preparing audio file"
        : (props.loadProgress?.phase ?? "Preparing studio voice");
      return (
        <div
          data-testid="mobile-load-progress"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-[#FAFAFA] px-3.5 py-2 text-xs font-medium text-[#222222]"
        >
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin text-[#FF385C] motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span className="min-w-0 truncate">{label}…</span>
          <span className="ml-auto shrink-0 tabular-nums">{props.loadProgress?.percent ?? 6}%</span>
          <button
            type="button"
            aria-label="Cancel"
            data-testid="mobile-cancel-load-btn"
            onClick={props.onCancelLoad}
            className="-mr-1.5 ml-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#717171] hover:bg-[#EBEBEB] hover:text-[#222222]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      );
    }

    const playbackLabel = props.isPaused ? "Resume" : "Speak";
    const buttonAriaLabel = props.isBufferingSpeech
      ? "Preparing speech — cancel playback"
      : props.isPlaying
        ? "Pause playback"
        : playbackLabel;
    return (
      <button
        type="button"
        data-testid="mobile-speak-btn"
        aria-label={buttonAriaLabel}
        disabled={!props.canSpeak}
        onClick={props.onPrimaryPlaybackClick}
        className={`flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white disabled:opacity-40 ${
          props.isPlaying ? "bg-[#222222]" : "bg-[#FF385C]"
        }`}
      >
        {props.isBufferingSpeech ? (
          <>
            <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <span className="truncate">
              Preparing speech…
              {props.runwayBuffering.buffering && runwayPercent > 0 ? ` ${runwayPercent}%` : ""}
            </span>
          </>
        ) : props.isPlaying ? (
          <>
            <Pause className="h-4 w-4 shrink-0" aria-hidden="true" />
            Pause
          </>
        ) : (
          <>
            <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
            {playbackLabel}
          </>
        )}
      </button>
    );
  };

  const sheetCardProps: ActionCardProps = {
    ...props,
    onPrimaryPlaybackClick: () => {
      const shouldCloseSheet = !props.isPlaying || props.isBufferingSpeech;
      props.onPrimaryPlaybackClick();
      if (shouldCloseSheet) {
        setSheetOpen(false);
      }
    },
  };

  return (
    <div>
      <div
        data-testid="mobile-bottom-bar"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#EBEBEB] bg-white/95 px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md shadow-[0_-4px_20px_rgba(0,0,0,0.06)]"
      >
        <div className="mb-2.5 h-1 w-full overflow-hidden rounded-full bg-[#EBEBEB]">
          <div
            className={`h-full rounded-full transition-all ${
              props.isBufferingSpeech
                ? "bg-[#FF385C] animate-pulse motion-reduce:animate-none"
                : "bg-[#222222]"
            }`}
            style={{
              width: `${
                props.isPreparingSpeak
                  ? (props.loadProgress?.percent ?? 6)
                  : props.isBufferingSpeech
                    ? props.runwayBuffering.buffering
                      ? Math.max(12, runwayPercent)
                      : 18
                    : playedRatio
              }%`,
            }}
          />
        </div>

        {props.audioBlocked && props.isPlaying && (
          <button
            type="button"
            data-testid="mobile-unmute-btn"
            onClick={props.onUnlockAudio}
            className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#222222] bg-[#FFF8F6] px-3 py-2 text-xs font-semibold text-[#222222]"
          >
            <Volume2 className="h-3.5 w-3.5 text-[#FF385C]" aria-hidden="true" />
            Tap to enable audio playback
          </button>
        )}

        {(props.loadError || props.exportError) && (
          <div
            role="alert"
            data-testid="mobile-inline-error"
            className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#F5C2C7] bg-[#FFF5F5] px-3 py-2 text-xs text-[#9B1C1C]"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{props.loadError ?? props.exportError}</span>
            </span>
            {props.loadError ? (
              <button
                type="button"
                data-testid="mobile-retry-btn"
                onClick={props.onRetryError}
                className="shrink-0 font-semibold underline underline-offset-2"
              >
                {props.engineLoaded ? "Dismiss" : "Retry"}
              </button>
            ) : (
              <button
                type="button"
                data-testid="mobile-dismiss-export-error-btn"
                onClick={props.onDismissExportError}
                className="shrink-0 font-semibold underline underline-offset-2"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2.5">
          {renderPrimaryAction()}

          <button
            ref={triggerRef}
            type="button"
            data-testid="mobile-controls-trigger"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
            aria-label="Open voice and playback controls"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#DDDDDD] bg-white px-3.5 py-3 text-xs font-semibold text-[#222222]"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Controls
          </button>
        </div>
      </div>

      {sheetOpen && (
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-label="Voice and playback settings"
          data-testid="mobile-controls-sheet"
          className="fixed inset-0 z-50 flex items-end bg-black/35 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSheetOpen(false);
          }}
        >
          <div className="max-h-[88dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-4 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-2xl">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-sm font-semibold text-[#222222]">Voice &amp; Audio Controls</span>
              <button
                ref={closeBtnRef}
                type="button"
                aria-label="Close controls"
                onClick={() => setSheetOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full text-[#717171] hover:bg-[#F7F7F7] hover:text-[#222222]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <StickyActionCard {...sheetCardProps} />
          </div>
        </div>
      )}
    </div>
  );
}
