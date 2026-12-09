import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioLines } from "lucide-react";
import { AudioStreamController, type AudioBufferingState } from "./audio/controller";
import { MobileDock } from "./components/MobileDock";
import { ReadingCanvas, type CanvasMode } from "./components/ReadingCanvas";
import { StickyActionCard, type EngineTelemetry } from "./components/StickyActionCard";
import { DEFAULT_HF_MODEL_BASE_URL } from "./engine/model-spec";
import type { DeviceCapabilityProfile } from "./engine/probe";
import { STARTER_PASSAGES, voicesForLanguage } from "./engine/voices";
import type { WorkerInboundMessage, WorkerOutboundMessage } from "./engine/worker";
import {
  countWords,
  estimateDurationSeconds,
  MAX_WORD_LIMIT,
  type DocumentClause,
} from "./g2p/segmenter";
import type { PrimaryLanguage } from "./g2p/vocab";

const MODEL_BASE_URL =
  (import.meta.env.VITE_MODEL_BASE_URL as string | undefined) || DEFAULT_HF_MODEL_BASE_URL;

const HEAD_PREBUFFER_DEBOUNCE_MS = 1500;

type LoadMode = "idle" | "silent" | "active-speak" | "active-export";

interface StagedHeadEntry {
  key: string;
  clauses: DocumentClause[];
  chunks: Map<number, { samples: Float32Array; sampleRate: number }>;
}

function makeSpeculativeKey(
  lang: PrimaryLanguage,
  voice: string,
  spd: number,
  txt: string
): string {
  return `${lang}|${voice}|${spd}|${txt}`;
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 1024px)").matches
      : true
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return isDesktop;
}

export function App() {
  const isDesktop = useIsDesktop();
  const [language, setLanguage] = useState<PrimaryLanguage>("en");
  const [voiceId, setVoiceId] = useState<string>("af_heart");
  const [speed, setSpeed] = useState<number>(1.0);
  const [text, setText] = useState<string>(STARTER_PASSAGES.en);
  const [mode, setMode] = useState<CanvasMode>("edit");

  const [profile, setProfile] = useState<DeviceCapabilityProfile | null>(null);
  const [opfsPersistent, setOpfsPersistent] = useState<boolean>(true);
  const [opfsReason, setOpfsReason] = useState<string | null>(null);

  const [engineLoaded, setEngineLoaded] = useState<boolean>(false);
  const [loadMode, setLoadMode] = useState<LoadMode>("idle");
  const [loadProgress, setLoadProgress] = useState<{ phase: string; percent: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [clauses, setClauses] = useState<DocumentClause[]>([]);
  const [activeClauseId, setActiveClauseId] = useState<number | null>(null);
  const [cachedClauseIndices, setCachedClauseIndices] = useState<number[]>([]);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isAudible, setIsAudible] = useState<boolean>(false);
  const [hasStagedStartAudio, setHasStagedStartAudio] = useState<boolean>(false);
  const [audioBlocked, setAudioBlocked] = useState<boolean>(false);
  const [runwayBuffering, setRunwayBuffering] = useState<AudioBufferingState>({
    buffering: false,
    bufferedSec: 0,
    targetSec: 0,
  });
  const [hasSpokenCurrentText, setHasSpokenCurrentText] = useState<boolean>(false);

  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ completed: number; total: number } | null>(
    null
  );
  const [exportError, setExportError] = useState<string | null>(null);
  const [readyDownload, setReadyDownload] = useState<{ url: string; filename: string } | null>(null);
  const [liveStatusAnnouncement, setLiveStatusAnnouncement] = useState<string>("");

  const [telemetry, setTelemetry] = useState<EngineTelemetry>({
    ttfaMs: null,
    rtf: null,
    gpuMemoryMb: 0,
    backendUsed: null,
  });

  const workerRef = useRef<Worker | null>(null);
  const audioRef = useRef<AudioStreamController | null>(null);
  const playbackGenRef = useRef<number>(0);
  const exportGenRef = useRef<number>(0);
  const synthesisCompleteRef = useRef<boolean>(false);
  const isLoadingRef = useRef<boolean>(false);
  const engineLoadedRef = useRef<boolean>(false);
  const readyProbeDoneRef = useRef<boolean>(false);
  const silentWarmupAllowedRef = useRef<boolean>(true);
  const loadModeRef = useRef<LoadMode>("idle");
  const lastActiveActionRef = useRef<"speak" | "export">("speak");
  const pendingStartParagraphRef = useRef<number | undefined>(undefined);
  const pendingHighlightParagraphRef = useRef<number | undefined>(undefined);
  const playbackOriginRef = useRef<"edit-initial" | "listen-resume">("edit-initial");
  const resumeRequiresRejumpRef = useRef<boolean>(false);
  const everAudibleForCurrentTextRef = useRef<boolean>(false);
  const userInteractedForPrebufferRef = useRef<boolean>(false);
  const prebufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stagedHeadRef = useRef<StagedHeadEntry | null>(null);
  const latestIsPlayingRef = useRef<boolean>(isPlaying);
  const prevLanguageRef = useRef<PrimaryLanguage>("en");
  const prevVoiceRef = useRef<string>("af_heart");
  const readyDownloadUrlRef = useRef<string | null>(null);
  const latestLanguageRef = useRef<PrimaryLanguage>(language);
  const latestVoiceIdRef = useRef<string>(voiceId);
  const latestTextRef = useRef<string>(text);
  const latestSpeedRef = useRef<number>(speed);
  const latestOpfsPersistentRef = useRef<boolean>(opfsPersistent);

  const wordCount = useMemo(() => countWords(text, language), [text, language]);
  const estimatedSeconds = useMemo(
    () => estimateDurationSeconds(wordCount, language, speed),
    [wordCount, language, speed]
  );
  const activeClauseIndex = useMemo(
    () => (activeClauseId === null ? -1 : clauses.findIndex((c) => c.clauseId === activeClauseId)),
    [clauses, activeClauseId]
  );
  const canSpeak = wordCount > 0 && wordCount <= MAX_WORD_LIMIT;
  const latestCanSpeakRef = useRef<boolean>(canSpeak);

  latestLanguageRef.current = language;
  latestVoiceIdRef.current = voiceId;
  latestTextRef.current = text;
  latestSpeedRef.current = speed;
  latestCanSpeakRef.current = canSpeak;
  latestOpfsPersistentRef.current = opfsPersistent;
  latestIsPlayingRef.current = isPlaying;

  const updateLoadMode = useCallback((next: LoadMode) => {
    loadModeRef.current = next;
    setLoadMode(next);
  }, []);

  const clearReadyDownload = useCallback(() => {
    exportGenRef.current++;
    if (loadModeRef.current === "active-export") {
      updateLoadMode("silent");
    }
    if (readyDownloadUrlRef.current) {
      URL.revokeObjectURL(readyDownloadUrlRef.current);
      readyDownloadUrlRef.current = null;
    }
    setReadyDownload(null);
    setIsExporting(false);
    setExportProgress(null);
    setExportError(null);
  }, [updateLoadMode]);

  const postToWorker = useCallback((msg: WorkerInboundMessage) => {
    workerRef.current?.postMessage(msg);
  }, []);

  const clearPrebufferTimer = useCallback(() => {
    if (prebufferTimerRef.current !== null) {
      clearTimeout(prebufferTimerRef.current);
      prebufferTimerRef.current = null;
    }
  }, []);

  const invalidateStagedHead = useCallback(() => {
    clearPrebufferTimer();
    stagedHeadRef.current = null;
    postToWorker({ type: "cancel-prebuffer" });
  }, [clearPrebufferTimer, postToWorker]);

  const scheduleHeadPrebuffer = useCallback(
    (lang: PrimaryLanguage, voice: string, spd: number, txt: string, valid: boolean) => {
      clearPrebufferTimer();
      if (
        !userInteractedForPrebufferRef.current ||
        !engineLoadedRef.current ||
        !valid ||
        latestIsPlayingRef.current ||
        isLoadingRef.current ||
        (typeof document !== "undefined" && document.hidden)
      ) {
        return;
      }
      const key = makeSpeculativeKey(lang, voice, spd, txt);
      if (stagedHeadRef.current?.key === key && stagedHeadRef.current.chunks.has(0)) {
        return;
      }
      prebufferTimerRef.current = setTimeout(() => {
        prebufferTimerRef.current = null;
        if (
          !userInteractedForPrebufferRef.current ||
          !engineLoadedRef.current ||
          !latestCanSpeakRef.current ||
          latestIsPlayingRef.current ||
          isLoadingRef.current ||
          (typeof document !== "undefined" && document.hidden)
        ) {
          return;
        }
        const liveKey = makeSpeculativeKey(
          latestLanguageRef.current,
          latestVoiceIdRef.current,
          latestSpeedRef.current,
          latestTextRef.current
        );
        if (liveKey !== key) return;
        postToWorker({
          type: "prebuffer-head",
          key: liveKey,
          text: latestTextRef.current,
          language: latestLanguageRef.current,
          voiceId: latestVoiceIdRef.current,
          speed: latestSpeedRef.current,
        });
      }, HEAD_PREBUFFER_DEBOUNCE_MS);
    },
    [clearPrebufferTimer, postToWorker]
  );

  const startOrPromoteEngineLoad = useCallback(
    (targetMode: Exclude<LoadMode, "idle">) => {
      if (engineLoadedRef.current) return;
      if (targetMode === "active-speak") {
        lastActiveActionRef.current = "speak";
      } else if (targetMode === "active-export") {
        lastActiveActionRef.current = "export";
      }

      if (targetMode !== "silent") {
        setLoadError(null);
      }

      // If silent warmup is already in flight, promote cleanly without aborting progress.
      if (isLoadingRef.current) {
        if (targetMode !== "silent") {
          updateLoadMode(targetMode);
          setLoadProgress((prev) => prev ?? { phase: "Preparing studio voice", percent: 6 });
        }
        return;
      }

      isLoadingRef.current = true;
      updateLoadMode(targetMode);
      if (targetMode !== "silent") {
        setLoadProgress({ phase: "Preparing studio voice", percent: 4 });
      }
      postToWorker({
        type: "load-engine",
        language: latestLanguageRef.current,
        voiceId: latestVoiceIdRef.current,
        modelBaseUrl: MODEL_BASE_URL,
      });
    },
    [postToWorker, updateLoadMode]
  );

  const maybeWarmupSilently = useCallback(() => {
    if (
      !silentWarmupAllowedRef.current ||
      !readyProbeDoneRef.current ||
      engineLoadedRef.current ||
      isLoadingRef.current
    ) {
      return;
    }
    silentWarmupAllowedRef.current = false;
    startOrPromoteEngineLoad("silent");
  }, [startOrPromoteEngineLoad]);

  useEffect(() => {
    let disposed = false;
    const worker = new Worker(new URL("./engine/worker.ts", import.meta.url), {
      type: "module",
    });
    const audio = new AudioStreamController({
      onProgress: (snap) => {
        if (disposed) return;
        if (snap.activeClauseId >= 0) {
          setActiveClauseId(snap.activeClauseId);
        }
        if (snap.drained && synthesisCompleteRef.current) {
          setIsPlaying(false);
          setIsPaused(false);
          setIsAudible(false);
          setHasStagedStartAudio(false);
          setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
        }
      },
      onAudibleChange: (audible) => {
        if (disposed) return;
        setIsAudible(audible);
        if (audible) {
          everAudibleForCurrentTextRef.current = true;
          setHasStagedStartAudio(false);
          setLiveStatusAnnouncement("");
        } else if (latestIsPlayingRef.current && !synthesisCompleteRef.current) {
          setLiveStatusAnnouncement("Preparing speech.");
        }
      },
      onBufferingChange: (bufState) => {
        if (!disposed) {
          setRunwayBuffering(bufState);
          if (bufState.buffering) {
            setHasStagedStartAudio(false);
          }
        }
      },
      onThrottleChange: (throttled) => {
        if (!disposed) {
          worker.postMessage({ type: "synthesis-throttle", paused: throttled } satisfies WorkerInboundMessage);
        }
      },
      onBlockedChange: (blocked) => {
        if (!disposed) {
          setAudioBlocked(blocked);
          if (blocked) {
            setHasStagedStartAudio(false);
            setLiveStatusAnnouncement("Tap to enable audio playback.");
          }
        }
      },
      onError: (errMsg) => {
        if (!disposed) {
          setHasStagedStartAudio(false);
          setLoadError(errMsg);
        }
      },
    });
    workerRef.current = worker;
    audioRef.current = audio;

    const handleWorkerFault = (message: string) => {
      const nextGen = ++playbackGenRef.current;
      audio.flush(nextGen);
      isLoadingRef.current = false;
      loadModeRef.current = "idle";
      setLoadMode("idle");
      setLoadProgress(null);
      setIsPlaying(false);
      setIsPaused(false);
      setIsAudible(false);
      setHasStagedStartAudio(false);
      setAudioBlocked(false);
      setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
      setIsExporting(false);
      setExportProgress(null);
      setLoadError(message);
      setLiveStatusAnnouncement(`Error: ${message}`);
    };

    worker.onerror = (ev) => {
      console.error("[KokoroApp] Worker error:", ev.message);
      handleWorkerFault("Studio voice paused unexpectedly. Tap Speak to try again.");
    };
    worker.onmessageerror = () => {
      handleWorkerFault("Studio voice encountered a communication issue. Tap Speak to try again.");
    };

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      if (disposed) return;
      const msg = event.data;
      switch (msg.type) {
        case "ready-probe": {
          readyProbeDoneRef.current = true;
          setProfile(msg.profile);
          audio.setMobileBudget(msg.profile.isMobile);
          setOpfsPersistent(msg.opfsPersistent);
          setOpfsReason(msg.opfsReason);
          setTelemetry((t) => ({ ...t, backendUsed: msg.profile.tier }));
          setLiveStatusAnnouncement("Studio ready.");
          if (msg.modelCachedInOpfs && !isLoadingRef.current && !engineLoadedRef.current) {
            isLoadingRef.current = true;
            loadModeRef.current = "silent";
            setLoadMode("silent");
            worker.postMessage({
              type: "load-engine",
              language: latestLanguageRef.current,
              voiceId: latestVoiceIdRef.current,
              modelBaseUrl: MODEL_BASE_URL,
            } satisfies WorkerInboundMessage);
          }
          break;
        }
        case "load-progress":
          if (!isLoadingRef.current) break;
          setLoadProgress((prev) =>
            prev && prev.phase === msg.phase && prev.percent === msg.percent
              ? prev
              : { phase: msg.phase, percent: msg.percent }
          );
          break;
        case "engine-loaded": {
          const completedMode = loadModeRef.current;
          isLoadingRef.current = false;
          engineLoadedRef.current = true;
          loadModeRef.current = "idle";
          setLoadMode("idle");
          setLoadProgress(null);
          setLoadError(null);
          setEngineLoaded(true);
          prevLanguageRef.current = msg.language;
          prevVoiceRef.current = msg.voiceId;
          setTelemetry((t) =>
            t.gpuMemoryMb === msg.gpuMemoryMb && t.backendUsed === msg.backendUsed
              ? t
              : { ...t, gpuMemoryMb: msg.gpuMemoryMb, backendUsed: msg.backendUsed }
          );
          if (msg.profile) {
            setProfile(msg.profile);
            audio.setMobileBudget(msg.profile.isMobile);
          }
          setLiveStatusAnnouncement("Studio voice ready.");

          const startPara = pendingStartParagraphRef.current;
          pendingStartParagraphRef.current = undefined;

          if (completedMode === "active-speak" && latestCanSpeakRef.current) {
            const genId = ++playbackGenRef.current;
            synthesisCompleteRef.current = false;
            pendingHighlightParagraphRef.current = startPara;
            playbackOriginRef.current = startPara !== undefined ? "listen-resume" : "edit-initial";
            resumeRequiresRejumpRef.current = false;
            everAudibleForCurrentTextRef.current = false;
            audio.flush(genId);
            audio.resume();
            setMode("listen");
            setIsAudible(false);
            setHasStagedStartAudio(false);
            setIsPlaying(true);
            setIsPaused(false);
            setHasSpokenCurrentText(true);
            setExportError(null);
            setLiveStatusAnnouncement("Preparing speech.");
            worker.postMessage({
              type: "speak",
              text: latestTextRef.current,
              language: latestLanguageRef.current,
              voiceId: latestVoiceIdRef.current,
              speed: latestSpeedRef.current,
              startParagraph: startPara,
              generationId: genId,
            } satisfies WorkerInboundMessage);
          } else if (
            completedMode === "active-export" &&
            latestCanSpeakRef.current &&
            latestOpfsPersistentRef.current
          ) {
            const exportId = ++exportGenRef.current;
            setExportError(null);
            setIsExporting(true);
            worker.postMessage({
              type: "export-wav",
              exportId,
              text: latestTextRef.current,
              language: latestLanguageRef.current,
              voiceId: latestVoiceIdRef.current,
              speed: latestSpeedRef.current,
            } satisfies WorkerInboundMessage);
          } else if (completedMode === "active-export") {
            setIsExporting(false);
          } else if (completedMode === "silent" && userInteractedForPrebufferRef.current) {
            // If user already edited/selected a voice while silent warmup finished, schedule head-start.
            const key = makeSpeculativeKey(
              latestLanguageRef.current,
              latestVoiceIdRef.current,
              latestSpeedRef.current,
              latestTextRef.current
            );
            if (prebufferTimerRef.current !== null) {
              clearTimeout(prebufferTimerRef.current);
            }
            prebufferTimerRef.current = setTimeout(() => {
              prebufferTimerRef.current = null;
              if (
                !userInteractedForPrebufferRef.current ||
                !engineLoadedRef.current ||
                !latestCanSpeakRef.current ||
                latestIsPlayingRef.current ||
                isLoadingRef.current ||
                (typeof document !== "undefined" && document.hidden)
              ) {
                return;
              }
              const liveKey = makeSpeculativeKey(
                latestLanguageRef.current,
                latestVoiceIdRef.current,
                latestSpeedRef.current,
                latestTextRef.current
              );
              if (liveKey !== key) return;
              worker.postMessage({
                type: "prebuffer-head",
                key: liveKey,
                text: latestTextRef.current,
                language: latestLanguageRef.current,
                voiceId: latestVoiceIdRef.current,
                speed: latestSpeedRef.current,
              } satisfies WorkerInboundMessage);
            }, HEAD_PREBUFFER_DEBOUNCE_MS);
          }
          break;
        }
        case "load-error": {
          const failedMode = loadModeRef.current;
          isLoadingRef.current = false;
          silentWarmupAllowedRef.current = false;
          loadModeRef.current = "idle";
          pendingStartParagraphRef.current = undefined;
          setLoadMode("idle");
          setLoadProgress(null);

          if (msg.duringLanguageSwitch) {
            setLanguage(prevLanguageRef.current);
            setVoiceId(prevVoiceRef.current);
            setLoadError(msg.message);
            setLiveStatusAnnouncement(`Error: ${msg.message}`);
            break;
          }

          // Swallow silent background warmup failures and stale post-cancel errors quietly;
          // explicit Speak/Download will surface if needed.
          if (failedMode === "silent" || failedMode === "idle") {
            break;
          }

          if (failedMode === "active-export") {
            setIsExporting(false);
            setExportProgress(null);
            setExportError(msg.message);
            setLiveStatusAnnouncement(`Error: ${msg.message}`);
            break;
          }

          setLoadError(msg.message);
          setLiveStatusAnnouncement(`Error: ${msg.message}`);
          break;
        }
        case "synthesis-error":
          handleWorkerFault(msg.message);
          break;
        case "opfs-degraded":
          setOpfsPersistent(false);
          setOpfsReason(msg.reason);
          break;
        case "clauses-ready": {
          if (msg.generationId !== undefined && msg.generationId < playbackGenRef.current) {
            break;
          }
          const targetPara = pendingHighlightParagraphRef.current;
          pendingHighlightParagraphRef.current = undefined;
          synthesisCompleteRef.current = false;
          setHasSpokenCurrentText(true);
          setClauses(msg.clauses);
          setCachedClauseIndices([]);
          if (msg.clauses.length > 0) {
            const targetClause =
              targetPara !== undefined && targetPara > 0
                ? (msg.clauses.find((c) => c.paragraphIndex === targetPara) ?? msg.clauses[0])
                : msg.clauses[0];
            setActiveClauseId((cur) =>
              targetPara !== undefined || cur === null ? targetClause.clauseId : cur
            );
          }
          break;
        }
        case "prebuffer-chunk": {
          const liveKey = makeSpeculativeKey(
            latestLanguageRef.current,
            latestVoiceIdRef.current,
            latestSpeedRef.current,
            latestTextRef.current
          );
          if (msg.key !== liveKey || latestIsPlayingRef.current) break;
          if (!stagedHeadRef.current || stagedHeadRef.current.key !== msg.key) {
            stagedHeadRef.current = {
              key: msg.key,
              clauses: msg.clauses,
              chunks: new Map(),
            };
          }
          stagedHeadRef.current.chunks.set(msg.clauseId, {
            samples: msg.samples,
            sampleRate: msg.sampleRate,
          });
          break;
        }
        case "runway-target":
          if (msg.generationId < playbackGenRef.current) break;
          audio.setPrebufferTargetSec(msg.targetSec, msg.rebufferSec);
          break;
        case "audio-chunk":
          audio.enqueueChunk(msg.generationId, msg.clauseId, msg.samples, msg.sampleRate);
          break;
        case "audio-flush":
          if (msg.generationId < playbackGenRef.current) break;
          setHasStagedStartAudio(false);
          audio.flush(msg.generationId);
          break;
        case "clause-synthesized":
          if (msg.generationId < playbackGenRef.current) break;
          setCachedClauseIndices((prev) =>
            prev.includes(msg.clauseId) ? prev : [...prev, msg.clauseId]
          );
          setActiveClauseId((cur) => (cur === null ? msg.clauseId : cur));
          setTelemetry((t) => ({
            ttfaMs: msg.ttfaMs !== undefined ? msg.ttfaMs : t.ttfaMs,
            rtf: msg.rtf,
            gpuMemoryMb: msg.gpuMemoryMb,
            backendUsed: msg.backendUsed,
          }));
          break;
        case "playback-complete":
          if (msg.generationId !== playbackGenRef.current) break;
          synthesisCompleteRef.current = true;
          audio.markSynthesisComplete();
          if (audio.isDrained) {
            setIsPlaying(false);
            setIsPaused(false);
            setIsAudible(false);
            setHasStagedStartAudio(false);
            setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
          }
          setLiveStatusAnnouncement("Finished speaking document.");
          break;
        case "export-progress":
          if (msg.exportId !== exportGenRef.current) break;
          setExportProgress({ completed: msg.completed, total: msg.total });
          break;
        case "export-ready": {
          if (msg.exportId !== exportGenRef.current) break;
          setIsExporting(false);
          setExportProgress(null);
          setExportError(null);
          if (readyDownloadUrlRef.current) {
            URL.revokeObjectURL(readyDownloadUrlRef.current);
          }
          const blobUrl = URL.createObjectURL(msg.blob);
          readyDownloadUrlRef.current = blobUrl;
          setReadyDownload({ url: blobUrl, filename: msg.filename });

          const a = document.createElement("a");
          a.href = blobUrl;
          a.download = msg.filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setLiveStatusAnnouncement("Audio download ready.");
          break;
        }
        case "export-error":
          if (msg.exportId !== exportGenRef.current) break;
          setIsExporting(false);
          setExportProgress(null);
          setExportError(msg.message);
          break;
        default:
          break;
      }
    };

    const handleVisibilityChange = () => {
      if (disposed) return;
      const hidden = typeof document !== "undefined" ? document.hidden : false;
      if (hidden && prebufferTimerRef.current !== null) {
        clearTimeout(prebufferTimerRef.current);
        prebufferTimerRef.current = null;
      }
      worker.postMessage({ type: "visibility-change", hidden } satisfies WorkerInboundMessage);
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    const maxTouchPoints = typeof navigator !== "undefined" ? navigator.maxTouchPoints ?? 0 : 0;
    worker.postMessage({
      type: "init",
      modelBaseUrl: MODEL_BASE_URL,
      maxTouchPoints,
    } satisfies WorkerInboundMessage);

    return () => {
      disposed = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      if (prebufferTimerRef.current !== null) {
        clearTimeout(prebufferTimerRef.current);
        prebufferTimerRef.current = null;
      }
      if (readyDownloadUrlRef.current) {
        URL.revokeObjectURL(readyDownloadUrlRef.current);
        readyDownloadUrlRef.current = null;
      }
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      void audio.close();
    };
  }, []);

  const handleRetryError = useCallback(() => {
    setExportError(null);
    setLoadError(null);
    if (!engineLoadedRef.current) {
      if (lastActiveActionRef.current === "export") {
        setIsExporting(true);
        startOrPromoteEngineLoad("active-export");
      } else {
        audioRef.current?.unlock({ forPlayback: true });
        startOrPromoteEngineLoad("active-speak");
      }
    }
  }, [startOrPromoteEngineLoad]);

  const handleDismissExportError = useCallback(() => {
    setExportError(null);
  }, []);

  const handleCancelLoad = useCallback(() => {
    isLoadingRef.current = false;
    silentWarmupAllowedRef.current = false;
    lastActiveActionRef.current = "speak";
    pendingStartParagraphRef.current = undefined;
    updateLoadMode("idle");
    postToWorker({ type: "cancel-load" });
    setLoadProgress(null);
    setIsExporting(false);
  }, [postToWorker, updateLoadMode]);

  const handleUnlockAudio = useCallback(() => {
    audioRef.current?.resume();
  }, []);

  const isBufferingSpeech = isPlaying && !isAudible && !hasStagedStartAudio && !audioBlocked;

  const handlePrimaryPlaybackClick = useCallback(() => {
    if (!canSpeak) return;
    if (!engineLoadedRef.current) {
      // Unlock Web Audio synchronously inside the user tap so iOS/Android autoplay stays open.
      audioRef.current?.unlock({ forPlayback: true });
      pendingStartParagraphRef.current = undefined;
      playbackOriginRef.current = "edit-initial";
      startOrPromoteEngineLoad("active-speak");
      return;
    }

    if (isPlaying) {
      if (isBufferingSpeech) {
        const nextGen = ++playbackGenRef.current;
        audioRef.current?.flush(nextGen);
        setIsPlaying(false);
        setIsAudible(false);
        setHasStagedStartAudio(false);
        setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
        postToWorker({ type: "pause", suppressLookahead: true, generationId: nextGen });

        if (playbackOriginRef.current === "edit-initial" && !everAudibleForCurrentTextRef.current) {
          resumeRequiresRejumpRef.current = false;
          setIsPaused(false);
          setHasSpokenCurrentText(false);
          setMode("edit");
          setClauses([]);
          setActiveClauseId(null);
          setCachedClauseIndices([]);
        } else {
          resumeRequiresRejumpRef.current = true;
          setIsPaused(true);
        }
        setLiveStatusAnnouncement("Playback canceled.");
        return;
      }

      const bufferedAhead = audioRef.current?.bufferedAheadClauseCount ?? 0;
      setIsPlaying(false);
      setIsPaused(true);
      setIsAudible(false);
      setHasStagedStartAudio(false);
      audioRef.current?.pause();
      postToWorker({
        type: "pause",
        bufferedAheadCount: bufferedAhead,
        suppressLookahead: false,
      });
      return;
    }

    if (isPaused && hasSpokenCurrentText) {
      playbackOriginRef.current = "listen-resume";
      setMode("listen");
      if (resumeRequiresRejumpRef.current || audioRef.current?.isDrained) {
        resumeRequiresRejumpRef.current = false;
        const genId = ++playbackGenRef.current;
        synthesisCompleteRef.current = false;
        audioRef.current?.flush(genId);
        audioRef.current?.resume();
        setHasStagedStartAudio(false);
        setIsAudible(false);
        setIsPlaying(true);
        setIsPaused(false);
        setLiveStatusAnnouncement("Preparing speech.");
        postToWorker({
          type: "jump-clause",
          clauseIndex: Math.max(0, activeClauseIndex),
          generationId: genId,
        });
        return;
      }

      audioRef.current?.resume();
      const readyNow = Boolean(audioRef.current?.hasReadyBufferedAudio);
      const audibleNow = Boolean(audioRef.current?.isAudible);
      setHasStagedStartAudio(readyNow && !audibleNow);
      setIsAudible(audibleNow);
      setIsPlaying(true);
      setIsPaused(false);
      if (!readyNow && !audibleNow) {
        setLiveStatusAnnouncement("Preparing speech.");
      }
      postToWorker({ type: "resume", generationId: playbackGenRef.current });
      return;
    }

    clearPrebufferTimer();
    const specKey = makeSpeculativeKey(language, voiceId, speed, text);
    const staged = stagedHeadRef.current?.key === specKey ? stagedHeadRef.current : null;
    stagedHeadRef.current = null;

    const genId = ++playbackGenRef.current;
    synthesisCompleteRef.current = false;
    resumeRequiresRejumpRef.current = false;
    pendingHighlightParagraphRef.current = undefined;
    playbackOriginRef.current = "edit-initial";
    everAudibleForCurrentTextRef.current = false;
    audioRef.current?.flush(genId);
    audioRef.current?.resume();

    const skipCachedClauseIds: number[] = [];
    if (staged && staged.clauses.length > 0 && staged.chunks.has(staged.clauses[0].clauseId)) {
      for (const c of staged.clauses) {
        const chunk = staged.chunks.get(c.clauseId);
        if (!chunk) break;
        audioRef.current?.enqueueChunk(genId, c.clauseId, chunk.samples, chunk.sampleRate);
        skipCachedClauseIds.push(c.clauseId);
      }
      setClauses(staged.clauses);
      setActiveClauseId(staged.clauses[0].clauseId);
    }

    const readyNow = skipCachedClauseIds.length > 0 && Boolean(audioRef.current?.hasReadyBufferedAudio);
    const audibleNow = Boolean(audioRef.current?.isAudible);
    setHasStagedStartAudio(readyNow && !audibleNow);
    setIsAudible(audibleNow);
    setMode("listen");
    setIsPlaying(true);
    setIsPaused(false);
    setHasSpokenCurrentText(true);
    setLoadError(null);
    setExportError(null);
    if (!readyNow && !audibleNow) {
      setLiveStatusAnnouncement("Preparing speech.");
    }
    postToWorker({
      type: "speak",
      text,
      language,
      voiceId,
      speed,
      generationId: genId,
      speculativeKey: specKey,
      skipCachedClauseIds: skipCachedClauseIds.length > 0 ? skipCachedClauseIds : undefined,
    });
  }, [
    activeClauseIndex,
    canSpeak,
    clearPrebufferTimer,
    hasSpokenCurrentText,
    isBufferingSpeech,
    isPaused,
    isPlaying,
    language,
    postToWorker,
    speed,
    startOrPromoteEngineLoad,
    text,
    voiceId,
  ]);

  const handleModeChange = useCallback(
    (nextMode: CanvasMode) => {
      if (nextMode === "edit") {
        if (isPlaying) {
          if (isBufferingSpeech) {
            const nextGen = ++playbackGenRef.current;
            audioRef.current?.flush(nextGen);
            setIsPlaying(false);
            setIsAudible(false);
            setHasStagedStartAudio(false);
            setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
            postToWorker({ type: "pause", suppressLookahead: true, generationId: nextGen });
            if (playbackOriginRef.current === "edit-initial" && !everAudibleForCurrentTextRef.current) {
              resumeRequiresRejumpRef.current = false;
              setIsPaused(false);
              setHasSpokenCurrentText(false);
              setClauses([]);
              setActiveClauseId(null);
              setCachedClauseIndices([]);
            } else {
              resumeRequiresRejumpRef.current = true;
              setIsPaused(true);
            }
            setLiveStatusAnnouncement("Playback canceled.");
          } else {
            setIsPlaying(false);
            setIsPaused(true);
            setIsAudible(false);
            setHasStagedStartAudio(false);
            audioRef.current?.pause();
            postToWorker({ type: "stop-for-edit", invalidateAudio: false });
          }
        }
        setMode("edit");
      } else if (canSpeak) {
        setMode("listen");
      }
    },
    [canSpeak, isBufferingSpeech, isPlaying, postToWorker]
  );

  const handleTextChange = useCallback(
    (nextText: string) => {
      userInteractedForPrebufferRef.current = true;
      setText(nextText);
      latestTextRef.current = nextText;
      pendingStartParagraphRef.current = undefined;
      resumeRequiresRejumpRef.current = false;
      everAudibleForCurrentTextRef.current = false;
      clearReadyDownload();
      invalidateStagedHead();
      maybeWarmupSilently();
      if (hasSpokenCurrentText) {
        const genId = ++playbackGenRef.current;
        synthesisCompleteRef.current = false;
        audioRef.current?.flush(genId);
        setHasSpokenCurrentText(false);
        setIsPlaying(false);
        setIsPaused(false);
        setIsAudible(false);
        setHasStagedStartAudio(false);
        setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
        setCachedClauseIndices([]);
        setClauses([]);
        setActiveClauseId(null);
        postToWorker({ type: "stop-for-edit", invalidateAudio: true, generationId: genId });
      }
      const nextWords = countWords(nextText, latestLanguageRef.current);
      scheduleHeadPrebuffer(
        latestLanguageRef.current,
        latestVoiceIdRef.current,
        latestSpeedRef.current,
        nextText,
        nextWords > 0 && nextWords <= MAX_WORD_LIMIT
      );
    },
    [
      clearReadyDownload,
      hasSpokenCurrentText,
      invalidateStagedHead,
      maybeWarmupSilently,
      postToWorker,
      scheduleHeadPrebuffer,
    ]
  );

  const handleParagraphJump = useCallback(
    (paragraphIndex: number) => {
      if (!canSpeak) return;
      if (!engineLoadedRef.current) {
        audioRef.current?.unlock({ forPlayback: true });
        pendingStartParagraphRef.current = paragraphIndex;
        playbackOriginRef.current = "listen-resume";
        startOrPromoteEngineLoad("active-speak");
        return;
      }
      invalidateStagedHead();
      const genId = ++playbackGenRef.current;
      synthesisCompleteRef.current = false;
      resumeRequiresRejumpRef.current = false;
      playbackOriginRef.current = "listen-resume";
      pendingHighlightParagraphRef.current = paragraphIndex;
      audioRef.current?.flush(genId);
      audioRef.current?.resume();
      setMode("listen");
      setIsAudible(false);
      setHasStagedStartAudio(false);
      setIsPlaying(true);
      setIsPaused(false);
      setLoadError(null);
      setLiveStatusAnnouncement("Preparing speech.");

      if (!hasSpokenCurrentText) {
        setHasSpokenCurrentText(true);
        postToWorker({
          type: "speak",
          text,
          language,
          voiceId,
          speed,
          startParagraph: paragraphIndex,
          generationId: genId,
        });
      } else {
        const targetIdx = clauses.findIndex((c) => c.paragraphIndex === paragraphIndex);
        if (targetIdx >= 0) {
          setActiveClauseId(clauses[targetIdx].clauseId);
        }
        postToWorker({ type: "jump-paragraph", paragraphIndex, generationId: genId });
      }
    },
    [
      canSpeak,
      clauses,
      hasSpokenCurrentText,
      invalidateStagedHead,
      language,
      postToWorker,
      speed,
      startOrPromoteEngineLoad,
      text,
      voiceId,
    ]
  );

  const handleSeekClause = useCallback(
    (clauseIndex: number) => {
      if (!engineLoadedRef.current || clauses.length === 0) return;
      invalidateStagedHead();
      const clamped = Math.max(0, Math.min(clauses.length - 1, clauseIndex));
      const genId = ++playbackGenRef.current;
      synthesisCompleteRef.current = false;
      resumeRequiresRejumpRef.current = false;
      playbackOriginRef.current = "listen-resume";
      audioRef.current?.flush(genId);
      audioRef.current?.resume();
      setMode("listen");
      setIsAudible(false);
      setHasStagedStartAudio(false);
      setIsPlaying(true);
      setIsPaused(false);
      setActiveClauseId(clauses[clamped].clauseId);
      setLiveStatusAnnouncement("Preparing speech.");
      postToWorker({ type: "jump-clause", clauseIndex: clamped, generationId: genId });
    },
    [clauses, invalidateStagedHead, postToWorker]
  );

  const handleLanguageChange = useCallback(
    (nextLang: PrimaryLanguage) => {
      if (nextLang === language) return;
      userInteractedForPrebufferRef.current = true;
      const isStarter = Object.values(STARTER_PASSAGES).includes(text);
      const nextText = isStarter ? STARTER_PASSAGES[nextLang] : text;
      const nextVoices = voicesForLanguage(nextLang);
      const nextVoiceId = nextVoices[0]?.id ?? "af_heart";
      const genId = ++playbackGenRef.current;

      clearReadyDownload();
      invalidateStagedHead();
      pendingStartParagraphRef.current = undefined;
      resumeRequiresRejumpRef.current = false;
      everAudibleForCurrentTextRef.current = false;
      synthesisCompleteRef.current = false;
      setLanguage(nextLang);
      setVoiceId(nextVoiceId);
      latestLanguageRef.current = nextLang;
      latestVoiceIdRef.current = nextVoiceId;
      latestTextRef.current = nextText;
      setIsPlaying(false);
      setIsPaused(false);
      setIsAudible(false);
      setHasStagedStartAudio(false);
      setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
      setHasSpokenCurrentText(false);
      setCachedClauseIndices([]);
      setClauses([]);
      setActiveClauseId(null);
      setMode("edit");
      setLoadError(null);
      audioRef.current?.flush(genId);

      if (isStarter) {
        setText(nextText);
      }

      if (engineLoadedRef.current) {
        postToWorker({
          type: "switch-language",
          language: nextLang,
          voiceId: nextVoiceId,
          generationId: genId,
        });
        const nextWords = countWords(nextText, nextLang);
        scheduleHeadPrebuffer(
          nextLang,
          nextVoiceId,
          latestSpeedRef.current,
          nextText,
          nextWords > 0 && nextWords <= MAX_WORD_LIMIT
        );
      } else {
        maybeWarmupSilently();
      }
    },
    [
      clearReadyDownload,
      invalidateStagedHead,
      language,
      maybeWarmupSilently,
      postToWorker,
      scheduleHeadPrebuffer,
      text,
    ]
  );

  const handleVoiceChange = useCallback(
    (nextVoice: string) => {
      userInteractedForPrebufferRef.current = true;
      setVoiceId(nextVoice);
      latestVoiceIdRef.current = nextVoice;
      setCachedClauseIndices([]);
      clearReadyDownload();
      invalidateStagedHead();
      if (engineLoadedRef.current && hasSpokenCurrentText) {
        const genId = ++playbackGenRef.current;
        synthesisCompleteRef.current = false;
        resumeRequiresRejumpRef.current = false;
        audioRef.current?.flush(genId);
        setIsAudible(false);
        setHasStagedStartAudio(false);
        if (isPlaying) {
          audioRef.current?.resume();
          setLiveStatusAnnouncement("Preparing speech.");
        }
        postToWorker({
          type: "update-voice-speed",
          voiceId: nextVoice,
          speed,
          startClauseIndex: Math.max(0, activeClauseIndex),
          resumePlayback: isPlaying,
          generationId: genId,
        });
      } else if (!engineLoadedRef.current) {
        maybeWarmupSilently();
      } else {
        scheduleHeadPrebuffer(
          latestLanguageRef.current,
          nextVoice,
          latestSpeedRef.current,
          latestTextRef.current,
          latestCanSpeakRef.current
        );
      }
    },
    [
      activeClauseIndex,
      clearReadyDownload,
      hasSpokenCurrentText,
      invalidateStagedHead,
      isPlaying,
      maybeWarmupSilently,
      postToWorker,
      scheduleHeadPrebuffer,
      speed,
    ]
  );

  const handleSpeedChange = useCallback(
    (nextSpeed: number) => {
      userInteractedForPrebufferRef.current = true;
      setSpeed(nextSpeed);
      latestSpeedRef.current = nextSpeed;
      setCachedClauseIndices([]);
      clearReadyDownload();
      invalidateStagedHead();
      if (engineLoadedRef.current && hasSpokenCurrentText) {
        const genId = ++playbackGenRef.current;
        synthesisCompleteRef.current = false;
        resumeRequiresRejumpRef.current = false;
        audioRef.current?.flush(genId);
        setIsAudible(false);
        setHasStagedStartAudio(false);
        if (isPlaying) {
          audioRef.current?.resume();
          setLiveStatusAnnouncement("Preparing speech.");
        }
        postToWorker({
          type: "update-voice-speed",
          voiceId,
          speed: nextSpeed,
          startClauseIndex: Math.max(0, activeClauseIndex),
          resumePlayback: isPlaying,
          generationId: genId,
        });
      } else if (engineLoadedRef.current) {
        scheduleHeadPrebuffer(
          latestLanguageRef.current,
          latestVoiceIdRef.current,
          nextSpeed,
          latestTextRef.current,
          latestCanSpeakRef.current
        );
      }
    },
    [
      activeClauseIndex,
      clearReadyDownload,
      hasSpokenCurrentText,
      invalidateStagedHead,
      isPlaying,
      postToWorker,
      scheduleHeadPrebuffer,
      voiceId,
    ]
  );

  const handleDownloadAudio = useCallback(() => {
    if (!canSpeak || !opfsPersistent || isExporting || loadModeRef.current === "active-speak") return;
    invalidateStagedHead();
    setExportError(null);
    setIsExporting(true);
    if (!engineLoadedRef.current) {
      startOrPromoteEngineLoad("active-export");
      return;
    }
    const exportId = ++exportGenRef.current;
    if (!hasSpokenCurrentText) {
      postToWorker({ type: "export-wav", exportId, text, language, voiceId, speed });
    } else {
      postToWorker({ type: "export-wav", exportId });
    }
  }, [
    canSpeak,
    hasSpokenCurrentText,
    invalidateStagedHead,
    isExporting,
    language,
    opfsPersistent,
    postToWorker,
    speed,
    startOrPromoteEngineLoad,
    text,
    voiceId,
  ]);

  const isPreparingSpeak = loadMode === "active-speak";
  const isPreparingExport = loadMode === "active-export";

  const cardProps = {
    language,
    voiceId,
    speed,
    profile,
    opfsPersistent,
    opfsReason,
    engineLoaded,
    isPreparingSpeak,
    isPreparingExport,
    loadProgress,
    loadError,
    isPlaying,
    isPaused,
    isBufferingSpeech,
    audioBlocked,
    runwayBuffering,
    canSpeak,
    totalClauses: clauses.length,
    activeClauseIndex,
    cachedClauseIndices,
    isExporting,
    exportProgress,
    exportError,
    readyDownload,
    telemetry,
    onLanguageChange: handleLanguageChange,
    onVoiceChange: handleVoiceChange,
    onSpeedChange: handleSpeedChange,
    onRetryError: handleRetryError,
    onDismissExportError: handleDismissExportError,
    onCancelLoad: handleCancelLoad,
    onPrimaryPlaybackClick: handlePrimaryPlaybackClick,
    onUnlockAudio: handleUnlockAudio,
    onSeekClause: handleSeekClause,
    onDownloadAudio: handleDownloadAudio,
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] pb-28 lg:pb-12">
      <div role="status" aria-live="polite" className="sr-only">
        {liveStatusAnnouncement}
      </div>

      <header className="border-b border-[#EBEBEB] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FF385C] text-white shadow-xs">
              <AudioLines className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-base font-bold tracking-tight text-[#222222]">Kokoro</h1>
              <p className="hidden text-xs text-[#717171] sm:block">
                Studio speech &middot; English, हिन्दी, 中文
              </p>
            </div>
          </div>

          <span className="rounded-full border border-[#EBEBEB] bg-[#FAFAFA] px-3 py-1 text-xs font-medium text-[#484848]">
            Private &middot; On-Device
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 lg:px-8 lg:pt-8">
        <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1.85fr)_minmax(320px,1fr)]">
          <ReadingCanvas
            text={text}
            language={language}
            mode={mode}
            wordCount={wordCount}
            estimatedSeconds={estimatedSeconds}
            clauses={clauses}
            activeClauseId={activeClauseId}
            isPlaying={isPlaying}
            isBufferingSpeech={isBufferingSpeech}
            audioBlocked={audioBlocked}
            onTextChange={handleTextChange}
            onModeChange={handleModeChange}
            onParagraphJump={handleParagraphJump}
            onRestoreStarter={() => handleTextChange(STARTER_PASSAGES[language])}
          />

          {isDesktop && <StickyActionCard {...cardProps} />}
        </div>
      </main>

      {!isDesktop && <MobileDock {...cardProps} />}
    </div>
  );
}
