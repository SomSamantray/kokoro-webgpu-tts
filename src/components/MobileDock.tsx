import { useEffect, useState } from "react";
import { Loader2, Pause, Play, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { StickyActionCard, type ActionCardProps } from "./StickyActionCard";

/**
 * Narrow-viewport fixed bottom bar + slide-up Controls sheet.
 * Automatically hides while the mobile virtual keyboard is open.
 */
export function MobileDock(props: ActionCardProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const heightRatio = vv.height / window.innerHeight;
      setKeyboardOpen(heightRatio < 0.72);
    };
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  if (keyboardOpen && !sheetOpen) return null;

  const playedRatio =
    props.totalClauses > 0
      ? Math.min(100, Math.round(((props.activeClauseIndex + 1) / props.totalClauses) * 100))
      : 0;

  return (
    <div className="lg:hidden">
      {/* Compact Fixed Bottom Bar */}
      <div
        data-testid="mobile-bottom-bar"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#EBEBEB] bg-white/95 px-4 pt-2.5 pb-4 backdrop-blur-md shadow-[0_-4px_20px_rgba(0,0,0,0.06)]"
      >
        {/* Slim progress strip */}
        <div className="mb-2.5 h-1 w-full overflow-hidden rounded-full bg-[#EBEBEB]">
          <div
            className="h-full rounded-full bg-[#222222] transition-all"
            style={{ width: `${props.isLoadingEngine ? (props.loadProgress?.percent ?? 0) : playedRatio}%` }}
          />
        </div>

        <div className="flex items-center gap-2.5">
          {props.isLoadingEngine ? (
            <div className="flex flex-1 items-center gap-2 rounded-xl bg-[#FAFAFA] px-3.5 py-2.5 text-xs font-medium text-[#222222]">
              <Loader2 className="h-4 w-4 animate-spin text-[#FF385C]" aria-hidden="true" />
              <span className="truncate">{props.loadProgress?.phase ?? "Loading…"}</span>
              <span className="ml-auto tabular-nums">{props.loadProgress?.percent ?? 0}%</span>
            </div>
          ) : !props.engineLoaded ? (
            <button
              type="button"
              data-testid="mobile-load-btn"
              onClick={props.onLoadEngine}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#FF385C] px-4 py-3 text-sm font-semibold text-white"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Load (~110 MB)
            </button>
          ) : (
            <button
              type="button"
              data-testid="mobile-speak-btn"
              disabled={!props.canSpeak}
              onClick={props.onPrimaryPlaybackClick}
              className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white disabled:opacity-40 ${
                props.isPlaying ? "bg-[#222222]" : "bg-[#FF385C]"
              }`}
            >
              {props.isPlaying ? (
                <>
                  <Pause className="h-4 w-4" aria-hidden="true" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  {props.isPaused ? "Resume" : "Speak"}
                </>
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="mobile-controls-trigger"
            onClick={() => setSheetOpen(true)}
            aria-label="Open voice and playback controls"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DDDDDD] bg-white px-3.5 py-3 text-xs font-semibold text-[#222222]"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Controls
          </button>
        </div>
      </div>

      {/* Bottom Sheet Modal */}
      {sheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Voice and playback settings"
          data-testid="mobile-controls-sheet"
          className="fixed inset-0 z-50 flex items-end bg-black/35 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSheetOpen(false);
          }}
        >
          <div className="max-h-[88vh] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-8 shadow-2xl">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-sm font-semibold text-[#222222]">Voice &amp; Audio Controls</span>
              <button
                type="button"
                aria-label="Close controls"
                onClick={() => setSheetOpen(false)}
                className="rounded-full p-2 text-[#717171] hover:bg-[#F7F7F7] hover:text-[#222222]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <StickyActionCard {...props} />
          </div>
        </div>
      )}
    </div>
  );
}
