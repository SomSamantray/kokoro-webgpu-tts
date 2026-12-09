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

type LoadMode = "idle" | "silent" | "active-speak" | "active-export";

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
          setRunwayBuffering({ buffering: false, bufferedSec: 0, targetSec: 0 });
        }
      },
      onBufferingChange: (bufState) => {
        if (!disposed) {
          setRunwayBuffering(bufState);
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
        }
      },
      onError: (errMsg) => {
        if (!disposed) {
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
            audio.flush(genId);
            audio.resume();
            setMode("listen");
            setIsPlaying(true);
            setIsPaused(false);
            setHasSpokenCurrentText(true);
            setExportError(null);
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
        case "clauses-ready":
          if (msg.generationId !== undefined && msg.generationId < playbackGenRef.current) {
            break;
          }
          synthesisCompleteRef.current = false;
          setHasSpokenCurrentText(true);
          setClauses(msg.clauses);
          setCachedClauseIndices([]);
          if (msg.clauses.length > 0) {
            setActiveClauseId(msg.clauses[0].clauseId);
          }
          break;
        case "runway-target":
          if (msg.generationId < playbackGenRef.current) break;
          audio.setPrebufferTargetSec(msg.targetSec, msg.rebufferSec);
          break;
        case "audio-chunk":
          audio.enqueueChunk(msg.generationId, msg.clauseId, msg.samples, msg.sampleRate);
          break;
        case "audio-flush":
          if (msg.generationId < playbackGenRef.current) break;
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

    const maxTouchPoints = typeof navigator !== "undefined" ? navigator.maxTouchPoints ?? 0 : 0;
    worker.postMessage({
      type: "init",
      modelBaseUrl: MODEL_BASE_URL,
      maxTouchPoints,
    } satisfies WorkerInboundMessage);

    return () => {
      disposed = true;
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

  const handlePrimaryPlaybackClick = useCallback(() => {
    if (!canSpeak) return;
    if (!engineLoadedRef.current) {
      // Unlock Web Audio synchronously inside the user tap so iOS/Android autoplay stays open.
      audioRef.current?.unlock({ forPlayback: true });
      pendingStartParagraphRef.current = undefined;
      startOrPromoteEngineLoad("active-speak");
      return;
    }

    if (isPlaying) {
      setIsPlaying(false);
      setIsPaused(true);
      audioRef.current?.pause();
      postToWorker({ type: "pause" });
      return;
    }

    if (isPaused && hasSpokenCurrentText) {
      setMode("listen");
      setIsPlaying(true);
      setIsPaused(false);
      audioRef.current?.resume();
      postToWorker({ type: "resume" });
      return;
    }

    const genId = ++playbackGenRef.current;
    synthesisCompleteRef.current = false;
    audioRef.current?.flush(genId);
    audioRef.current?.resume();
    setMode("listen");
    setIsPlaying(true);
    setIsPaused(false);
    setHasSpokenCurrentText(true);
    setLoadError(null);
    setExportError(null);
    postToWorker({ type: "speak", text, language, voiceId, speed, generationId: genId });
  }, [
    canSpeak,
    hasSpokenCurrentText,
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
          setIsPlaying(false);
          setIsPaused(true);
          audioRef.current?.pause();
          postToWorker({ type: "stop-for-edit", invalidateAudio: false });
        }
        setMode("edit");
      } else if (canSpeak) {
        setMode("listen");
      }
    },
    [canSpeak, isPlaying, postToWorker]
  );

  const handleTextChange = useCallback(
    (nextText: string) => {
      setText(nextText);
      pendingStartParagraphRef.current = undefined;
      clearReadyDownload();
      maybeWarmupSilently();
      if (hasSpokenCurrentText) {
        const genId = ++playbackGenRef.current;
        synthesisCompleteRef.current = false;
        audioRef.current?.flush(genId);
        setHasSpokenCurrentText(false);
        setIsPlaying(false);
        setIsPaused(false);
        setCachedClauseIndices([]);
        setClauses([]);
        setActiveClauseId(null);
        postToWorker({ type: "stop-for-edit", invalidateAudio: true, generationId: genId });
      }
    },
    [clearReadyDownload, hasSpokenCurrentText, maybeWarmupSilently, postToWorker]
  );

  const handleParagraphJump = useCallback(
    (paragraphIndex: number) => {
      if (!canSpeak) return;
      if (!engineLoadedRef.current) {
        audioRef.current?.unlock({ forPlayback: true });
        pendingStartParagraphRef.current = paragraphIndex;
        startOrPromoteEngineLoad("active-speak");
        return;
      }
      const genId = ++playbackGenRef.current;
      synthesisCompleteRef.current = false;
      audioRef.current?.flush(genId);
      audioRef.current?.resume();
      setMode("listen");
      setIsPlaying(true);
      setIsPaused(false);
      setLoadError(null);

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
      const clamped = Math.max(0, Math.min(clauses.length - 1, clauseIndex));
      const genId = ++playbackGenRef.current;
      synthesisCompleteRef.current = false;
      audioRef.current?.flush(genId);
      audioRef.current?.resume();
      setMode("listen");
      setIsPlaying(true);
      setIsPaused(false);
      setActiveClauseId(clauses[clamped].clauseId);
      postToWorker({ type: "jump-clause", clauseIndex: clamped, generationId: genId });
    },
    [clauses, postToWorker]
  );

  const handleLanguageChange = useCallback(
    (nextLang: PrimaryLanguage) => {
      if (nextLang === language) return;
      const isStarter = Object.values(STARTER_PASSAGES).includes(text);
      const nextVoices = voicesForLanguage(nextLang);
      const nextVoiceId = nextVoices[0]?.id ?? "af_heart";
      const genId = ++playbackGenRef.current;

      clearReadyDownload();
      pendingStartParagraphRef.current = undefined;
      synthesisCompleteRef.current = false;
      setLanguage(nextLang);
      setVoiceId(nextVoiceId);
      latestLanguageRef.current = nextLang;
      latestVoiceIdRef.current = nextVoiceId;
      setIsPlaying(false);
      setIsPaused(false);
      setHasSpokenCurrentText(false);
      setCachedClauseIndices([]);
      setClauses([]);
      setActiveClauseId(null);
      setMode("edit");
      setLoadError(null);
      audioRef.current?.flush(genId);

      if (isStarter) {
        setText(STARTER_PASSAGES[nextLang]);
      }

      if (engineLoadedRef.current) {
        postToWorker({
          type: "switch-language",
          language: nextLang,
          voiceId: nextVoiceId,
          generationId: genId,
        });
      } else {
        maybeWarmupSilently();
      }
    },
    [clearReadyDownload, language, maybeWarmupSilently, postToWorker, text]
  );

  const handleVoiceChange = useCallback(
    (nextVoice: string) => {
      setVoiceId(nextVoice);
      latestVoiceIdRef.current = nextVoice;
      setCachedClauseIndices([]);
      clearReadyDownload();
      if (engineLoadedRef.current && hasSpokenCurrentText) {
        const genId = ++playbackGenRef.current;
        synthesisCompleteRef.current = false;
        audioRef.current?.flush(genId);
        if (isPlaying) {
          audioRef.current?.resume();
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
      }
    },
    [
      activeClauseIndex,
      clearReadyDownload,
      hasSpokenCurrentText,
      isPlaying,
      maybeWarmupSilently,
      postToWorker,
      speed,
    ]
  );

  const handleSpeedChange = useCallback(
    (nextSpeed: number) => {
      setSpeed(nextSpeed);
      setCachedClauseIndices([]);
      clearReadyDownload();
      if (engineLoadedRef.current && hasSpokenCurrentText) {
        const genId = ++playbackGenRef.current;
        synthesisCompleteRef.current = false;
        audioRef.current?.flush(genId);
        if (isPlaying) {
          audioRef.current?.resume();
        }
        postToWorker({
          type: "update-voice-speed",
          voiceId,
          speed: nextSpeed,
          startClauseIndex: Math.max(0, activeClauseIndex),
          resumePlayback: isPlaying,
          generationId: genId,
        });
      }
    },
    [activeClauseIndex, clearReadyDownload, hasSpokenCurrentText, isPlaying, postToWorker, voiceId]
  );

  const handleDownloadAudio = useCallback(() => {
    if (!canSpeak || !opfsPersistent || isExporting || loadModeRef.current === "active-speak") return;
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
