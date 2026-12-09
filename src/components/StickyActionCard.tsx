import { useId, useMemo, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Loader2,
  Pause,
  Play,
  Volume2,
  X,
} from "lucide-react";
import type { AudioBufferingState } from "../audio/controller";
import type { DeviceCapabilityProfile, ExecutionTier } from "../engine/probe";
import { LANGUAGE_TABS, voicesForLanguage } from "../engine/voices";
import type { PrimaryLanguage } from "../g2p/vocab";

export interface EngineTelemetry {
  ttfaMs: number | null;
  rtf: number | null;
  gpuMemoryMb: number;
  backendUsed: ExecutionTier | null;
}

export function computePlayedPercent(activeClauseIndex: number, totalClauses: number): number {
  if (totalClauses <= 0) return 0;
  return Math.min(100, Math.round(((activeClauseIndex + 1) / totalClauses) * 100));
}

function mergeContiguousRanges(indices: number[]): { start: number; end: number }[] {
  if (indices.length === 0) return [];
  const sorted = [...indices].sort((a, b) => a - b);
  const ranges: { start: number; end: number }[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const idx = sorted[i];
    if (idx <= end + 1) {
      if (idx > end) end = idx;
    } else {
      ranges.push({ start, end });
      start = idx;
      end = idx;
    }
  }
  ranges.push({ start, end });
  return ranges;
}

export interface ActionCardProps {
  language: PrimaryLanguage;
  voiceId: string;
  speed: number;
  profile: DeviceCapabilityProfile | null;
  opfsPersistent: boolean;
  opfsReason: string | null;
  engineLoaded: boolean;
  isPreparingSpeak: boolean;
  isPreparingExport: boolean;
  loadProgress: { phase: string; percent: number } | null;
  loadError: string | null;
  isPlaying: boolean;
  isPaused: boolean;
  isBufferingSpeech: boolean;
  audioBlocked: boolean;
  runwayBuffering: AudioBufferingState;
  canSpeak: boolean;
  totalClauses: number;
  activeClauseIndex: number;
  cachedClauseIndices: number[];
  isExporting: boolean;
  exportProgress: { completed: number; total: number } | null;
  exportError: string | null;
  readyDownload: { url: string; filename: string } | null;
  telemetry: EngineTelemetry;
  onLanguageChange: (lang: PrimaryLanguage) => void;
  onVoiceChange: (voiceId: string) => void;
  onSpeedChange: (speed: number) => void;
  onRetryError: () => void;
  onDismissExportError: () => void;
  onCancelLoad: () => void;
  onPrimaryPlaybackClick: () => void;
  onUnlockAudio: () => void;
  onSeekClause: (clauseIndex: number) => void;
  onDownloadAudio: () => void;
}

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5] as const;

export function StickyActionCard(props: ActionCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const voiceSelectId = useId();
  const voices = useMemo(() => voicesForLanguage(props.language), [props.language]);
  const playedRatio = computePlayedPercent(props.activeClauseIndex, props.totalClauses);
  const cachedRanges = useMemo(
    () => mergeContiguousRanges(props.cachedClauseIndices),
    [props.cachedClauseIndices]
  );

  const runwayPercent =
    props.runwayBuffering.targetSec > 0
      ? Math.min(99, Math.round((props.runwayBuffering.bufferedSec / props.runwayBuffering.targetSec) * 100))
      : 0;

  const renderPrimaryAction = () => {
    if (props.isPreparingSpeak) {
      const progress = props.loadProgress ?? { phase: "Preparing studio voice", percent: 6 };
      return (
        <div
          data-testid="load-progress"
          className="rounded-xl border border-[#EBEBEB] bg-[#FAFAFA] p-4"
        >
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#222222]">
              <Loader2
                className="h-3.5 w-3.5 animate-spin text-[#FF385C] motion-reduce:animate-none"
                aria-hidden="true"
              />
              {progress.phase}…
            </span>
            <span className="font-semibold text-[#222222] tabular-nums">
              {progress.percent}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#EBEBEB]">
            <div
              className="h-full rounded-full bg-[#FF385C] transition-all duration-200"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={props.onCancelLoad}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#717171] hover:text-[#222222]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Cancel
            </button>
          </div>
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
        data-testid="speak-btn"
        aria-label={buttonAriaLabel}
        disabled={!props.canSpeak || props.isPreparingExport}
        onClick={props.onPrimaryPlaybackClick}
        className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-semibold text-white shadow-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#222222] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${
          props.isPlaying
            ? "bg-[#222222] hover:bg-[#000000]"
            : "bg-[#FF385C] hover:bg-[#E31C5F]"
        }`}
      >
        {props.isBufferingSpeech ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            Preparing speech…
          </>
        ) : props.isPlaying ? (
          <>
            <Pause className="h-4 w-4" aria-hidden="true" />
            Pause
          </>
        ) : (
          <>
            <Play className="h-4 w-4" aria-hidden="true" />
            {playbackLabel}
          </>
        )}
      </button>
    );
  };

  return (
    <aside
      aria-label="Voice and playback controls"
      className="rounded-2xl border border-[#DDDDDD] bg-white p-6 shadow-[0_6px_24px_rgba(0,0,0,0.06)] lg:sticky lg:top-8"
    >
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="text-[17px] font-semibold tracking-tight text-[#222222]">
          Listen to your text
        </h2>
        <span className="text-xs font-medium text-[#717171]">24 kHz Studio</span>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#DDDDDD] divide-y divide-[#EBEBEB]">
        <div className="p-3.5">
          <div className="mb-2 text-[10px] font-bold tracking-wider text-[#717171] uppercase">
            Language
          </div>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Language selection">
            {LANGUAGE_TABS.map((tab) => {
              const active = props.language === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`lang-${tab.id}`}
                  aria-pressed={active}
                  onClick={() => props.onLanguageChange(tab.id)}
                  className={`rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? "bg-[#222222] text-white"
                      : "bg-[#F7F7F7] text-[#484848] hover:bg-[#EBEBEB]"
                  }`}
                >
                  {tab.nativeLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-3.5">
          <label
            htmlFor={voiceSelectId}
            className="mb-1.5 block text-[10px] font-bold tracking-wider text-[#717171] uppercase"
          >
            Voice
          </label>
          <select
            id={voiceSelectId}
            data-testid="voice-select"
            value={props.voiceId}
            onChange={(e) => props.onVoiceChange(e.target.value)}
            className="w-full rounded-lg border border-transparent bg-[#F7F7F7] px-3 py-2 text-sm font-medium text-[#222222] focus:border-[#222222] focus:bg-white focus:outline-none"
          >
            {voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} — {v.vibe} ({v.accentLabel})
              </option>
            ))}
          </select>
        </div>

        <div className="p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-wider text-[#717171] uppercase">
              Pace
            </span>
            <span className="text-xs font-medium text-[#222222] tabular-nums">{props.speed}x</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Playback pace">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                type="button"
                data-testid={`speed-${sp}`}
                aria-pressed={props.speed === sp}
                onClick={() => props.onSpeedChange(sp)}
                className={`rounded-lg py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                  props.speed === sp
                    ? "bg-[#222222] text-white"
                    : "bg-[#F7F7F7] text-[#484848] hover:bg-[#EBEBEB]"
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {renderPrimaryAction()}

        {props.audioBlocked && props.isPlaying && (
          <button
            type="button"
            data-testid="unmute-audio-btn"
            onClick={props.onUnlockAudio}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#222222] bg-[#FFF8F6] px-3.5 py-2.5 text-xs font-semibold text-[#222222] transition-colors hover:bg-[#FFE4E8]"
          >
            <Volume2 className="h-4 w-4 text-[#FF385C]" aria-hidden="true" />
            Tap to enable audio playback
          </button>
        )}

        {props.loadError && (
          <div
            role="alert"
            data-testid="load-error"
            className="flex items-start justify-between gap-2 rounded-xl border border-[#F5C2C7] bg-[#FFF5F5] px-3.5 py-2.5 text-xs text-[#9B1C1C]"
          >
            <span className="inline-flex items-start gap-1.5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {props.loadError}
            </span>
            <button
              type="button"
              onClick={props.onRetryError}
              className="shrink-0 font-semibold underline underline-offset-2"
            >
              {props.engineLoaded ? "Dismiss" : "Retry"}
            </button>
          </div>
        )}

        <div className="pt-1">
          <div
            data-testid="dual-progress-track"
            role="slider"
            tabIndex={props.totalClauses > 0 ? 0 : -1}
            aria-label="Listening progress"
            aria-valuemin={0}
            aria-valuemax={Math.max(1, props.totalClauses)}
            aria-valuenow={
              props.isBufferingSpeech || (props.audioBlocked && props.isPlaying)
                ? 0
                : Math.max(0, props.activeClauseIndex + 1)
            }
            aria-valuetext={
              props.isBufferingSpeech
                ? "Preparing speech"
                : props.audioBlocked && props.isPlaying
                  ? "Audio waiting for tap"
                  : props.totalClauses > 0
                    ? `Sentence ${Math.max(0, props.activeClauseIndex + 1)} of ${props.totalClauses}`
                    : "Ready to speak"
            }
            onPointerDown={(e) => {
              if (props.totalClauses <= 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              props.onSeekClause(Math.min(props.totalClauses - 1, Math.floor(ratio * props.totalClauses)));
            }}
            onPointerMove={(e) => {
              if (props.totalClauses <= 0 || e.buttons === 0) return;
              if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const nextIdx = Math.min(props.totalClauses - 1, Math.floor(ratio * props.totalClauses));
              if (nextIdx !== props.activeClauseIndex) {
                props.onSeekClause(nextIdx);
              }
            }}
            onKeyDown={(e) => {
              if (props.totalClauses <= 0) return;
              if (e.key === "ArrowRight") {
                props.onSeekClause(Math.min(props.totalClauses - 1, props.activeClauseIndex + 1));
              } else if (e.key === "ArrowLeft") {
                props.onSeekClause(Math.max(0, props.activeClauseIndex - 1));
              }
            }}
            className="cursor-pointer py-4 -my-3 touch-none"
          >
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#EBEBEB]">
              {props.totalClauses > 0 &&
                cachedRanges.map((range) => (
                  <div
                    key={`${range.start}-${range.end}`}
                    className="absolute top-0 bottom-0 bg-[#CCCCCC]"
                    style={{
                      left: `${(range.start / props.totalClauses) * 100}%`,
                      width: `${Math.max(1.5, ((range.end - range.start + 1) / props.totalClauses) * 100)}%`,
                    }}
                  />
                ))}
              <div
                className={`absolute top-0 bottom-0 left-0 rounded-full transition-all duration-150 ${
                  props.isBufferingSpeech
                    ? "bg-[#FF385C] animate-pulse motion-reduce:animate-none"
                    : "bg-[#222222]"
                }`}
                style={{
                  width: `${
                    props.isBufferingSpeech
                      ? props.runwayBuffering.buffering
                        ? Math.max(12, runwayPercent)
                        : Math.max(12, playedRatio)
                      : playedRatio
                  }%`,
                }}
              />
            </div>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#717171] tabular-nums">
            <span data-testid="progress-status-label" className="inline-flex items-center gap-1.5">
              {props.audioBlocked && props.isPlaying ? (
                <span className="font-medium text-[#222222]">Tap to enable audio playback</span>
              ) : props.isBufferingSpeech ? (
                <>
                  <Loader2
                    className="h-3 w-3 animate-spin text-[#FF385C] motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span className="font-medium text-[#222222]">
                    Powering up studio voice…
                    {props.runwayBuffering.buffering && runwayPercent > 0 ? ` ${runwayPercent}%` : ""}
                  </span>
                </>
              ) : props.totalClauses > 0 ? (
                `Sentence ${Math.max(0, props.activeClauseIndex + 1)} of ${props.totalClauses}`
              ) : (
                "Ready to speak"
              )}
            </span>
            <span>
              {props.totalClauses > 0
                ? `${props.cachedClauseIndices.length}/${props.totalClauses} ready`
                : ""}
            </span>
          </div>
        </div>

        <div>
          <button
            type="button"
            data-testid="download-btn"
            disabled={!props.canSpeak || !props.opfsPersistent || props.isExporting || props.isPreparingSpeak}
            onClick={props.onDownloadAudio}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#222222] bg-white px-4 py-2.5 text-sm font-semibold text-[#222222] transition-colors hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:border-[#DDDDDD] disabled:text-[#9A9A9A]"
          >
            {props.isExporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                {props.isPreparingExport
                  ? `${props.loadProgress?.phase ?? "Preparing studio voice"} (${props.loadProgress?.percent ?? 6}%)…`
                  : props.exportProgress
                    ? `Encoding audio (${props.exportProgress.completed}/${props.exportProgress.total})…`
                    : "Encoding audio…"}
              </>
            ) : (
              <>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download Audio (WAV)
              </>
            )}
          </button>

          {props.isPreparingExport && (
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={props.onCancelLoad}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#717171] hover:text-[#222222]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </button>
            </div>
          )}

          {!props.opfsPersistent && props.opfsReason && (
            <p
              data-testid="opfs-degraded-note"
              className="mt-2 text-center text-[11px] text-[#717171]"
            >
              Private browsing detected — live playback works normally; file export is disabled.
            </p>
          )}

          {props.readyDownload && !props.isExporting && (
            <p className="mt-2 text-center text-xs text-[#484848]">
              <a
                href={props.readyDownload.url}
                download={props.readyDownload.filename}
                data-testid="direct-wav-link"
                className="font-semibold text-[#222222] underline underline-offset-2"
              >
                Save {props.readyDownload.filename}
              </a>
            </p>
          )}

          {props.exportError && (
            <p role="alert" className="mt-2 text-center text-xs text-[#9B1C1C]">
              {props.exportError}
            </p>
          )}
        </div>
      </div>

      <div className="mt-5 border-t border-[#F0F0F0] pt-4">
        <div className="flex items-center justify-between text-xs text-[#717171]">
          <span data-testid="execution-footer" className="inline-flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            Private · On-Device
          </span>
          <button
            type="button"
            data-testid="engine-details-toggle"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((v) => !v)}
            className="inline-flex items-center gap-1 font-medium text-[#717171] hover:text-[#222222]"
          >
            Studio details
            {detailsOpen ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {detailsOpen && (
          <dl
            data-testid="engine-details-panel"
            className="mt-3 space-y-1.5 rounded-xl bg-[#FAFAFA] p-3 text-[11px] text-[#484848]"
          >
            <div className="flex justify-between">
              <dt className="text-[#717171]">Backend</dt>
              <dd className="font-mono font-semibold">{props.telemetry.backendUsed ?? props.profile?.tier ?? "ready"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#717171]">Device</dt>
              <dd className="max-w-[160px] truncate font-mono">{props.profile?.adapterName ?? "Local"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#717171]">First audio (TTFA)</dt>
              <dd className="font-mono tabular-nums">
                {props.telemetry.ttfaMs !== null ? `${props.telemetry.ttfaMs} ms` : "—"}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#717171]">Speed (RTF)</dt>
              <dd className="font-mono tabular-nums">
                {props.telemetry.rtf !== null ? `${props.telemetry.rtf.toFixed(1)}x realtime` : "—"}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#717171]">Memory</dt>
              <dd className="font-mono tabular-nums">
                {props.telemetry.gpuMemoryMb > 0 ? `~${props.telemetry.gpuMemoryMb} MB` : "—"}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#717171]">Local cache</dt>
              <dd className="font-mono">{props.opfsPersistent ? "OPFS Active" : "Session only"}</dd>
            </div>
          </dl>
        )}
      </div>
    </aside>
  );
}
