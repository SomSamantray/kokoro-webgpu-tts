import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioLines } from "lucide-react";
import { AudioStreamController } from "./audio/controller";
import { MobileDock } from "./components/MobileDock";
import { ReadingCanvas, type CanvasMode } from "./components/ReadingCanvas";
import { StickyActionCard, type EngineTelemetry } from "./components/StickyActionCard";
import {
  DEFAULT_HF_MODEL_BASE_URL,
  WEBGPU_FP32_MODEL_SPEC,
  selectModelSpec,
} from "./engine/model-spec";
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

export function App() {
  const [language, setLanguage] = useState<PrimaryLanguage>("en");
  const [voiceId, setVoiceId] = useState<string>("af_heart");
  const [speed, setSpeed] = useState<number>(1.0);
  const [text, setText] = useState<string>(STARTER_PASSAGES.en);
  const [mode, setMode] = useState<CanvasMode>("edit");

  const [profile, setProfile] = useState<DeviceCapabilityProfile | null>(null);
  const [opfsPersistent, setOpfsPersistent] = useState<boolean>(true);
  const [opfsReason, setOpfsReason] = useState<string | null>(null);

  const [engineLoaded, setEngineLoaded] = useState<boolean>(false);
  const [isLoadingEngine, setIsLoadingEngine] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ phase: string; percent: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [clauses, setClauses] = useState<DocumentClause[]>([]);
  const [activeClauseId, setActiveClauseId] = useState<number | null>(null);
  const [cachedClauseIndices, setCachedClauseIndices] = useState<number[]>([]);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [bufferingCpu, setBufferingCpu] = useState<boolean>(false);
  const [hasSpokenCurrentText, setHasSpokenCurrentText] = useState<boolean>(false);

  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ completed: number; total: number } | null>(
    null
  );
  const [exportError, setExportError] = useState<string | null>(null);
  const [liveStatusAnnouncement, setLiveStatusAnnouncement] = useState<string>("");

  const [telemetry, setTelemetry] = useState<EngineTelemetry>({
    ttfaMs: null,
    rtf: null,
    gpuMemoryMb: 0,
    backendUsed: null,
  });

  const workerRef = useRef<Worker | null>(null);
  const audioRef = useRef<AudioStreamController | null>(null);
  const hasAudioPortRef = useRef<boolean>(false);
  const synthesisCompleteRef = useRef<boolean>(false);
  const isLoadingRef = useRef<boolean>(false);
  const prevLanguageRef = useRef<PrimaryLanguage>("en");
  const prevVoiceRef = useRef<string>("af_heart");
  const pendingSpeakAfterLoadRef = useRef<boolean>(false);
  const latestLanguageRef = useRef<PrimaryLanguage>(language);
  const latestVoiceIdRef = useRef<string>(voiceId);
  const latestTextRef = useRef<string>(text);
  const latestSpeedRef = useRef<number>(speed);

  latestLanguageRef.current = language;
  latestVoiceIdRef.current = voiceId;
  latestTextRef.current = text;
  latestSpeedRef.current = speed;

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
  const modelApproxMb = (profile ? selectModelSpec(profile) : WEBGPU_FP32_MODEL_SPEC).approxMb;

  const postToWorker = useCallback((msg: WorkerInboundMessage) => {
    workerRef.current?.postMessage(msg);
  }, []);

  useEffect(() => {
    let disposed = false;
    const worker = new Worker(new URL("./engine/worker.ts", import.meta.url), {
      type: "module",
    });
    const audio = new AudioStreamController();
    workerRef.current = worker;
    audioRef.current = audio;

    const handleWorkerFault = (message: string) => {
      isLoadingRef.current = false;
      setIsLoadingEngine(false);
      setLoadProgress(null);
      setIsPlaying(false);
      setIsPaused(false);
      setIsExporting(false);
      setExportProgress(null);
      setLoadError(message);
      setLiveStatusAnnouncement(`Error: ${message}`);
    };

    worker.onerror = (ev) => {
      handleWorkerFault(ev.message || "Voice engine worker encountered an error.");
    };
    worker.onmessageerror = () => {
      handleWorkerFault("Failed to decode message from voice engine worker.");
    };

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      if (disposed) return;
      const msg = event.data;
      switch (msg.type) {
        case "ready-probe": {
          setProfile(msg.profile);
          setOpfsPersistent(msg.opfsPersistent);
          setOpfsReason(msg.opfsReason);
          setTelemetry((t) => ({ ...t, backendUsed: msg.profile.tier }));
          setLiveStatusAnnouncement(msg.profile.footerLabel);
          if (msg.modelCachedInOpfs && !isLoadingRef.current) {
            isLoadingRef.current = true;
            setIsLoadingEngine(true);
            setLoadProgress({ phase: "Loading cached voice engine", percent: 5 });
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
          setLoadProgress((prev) =>
            prev && prev.phase === msg.phase && prev.percent === msg.percent
              ? prev
              : { phase: msg.phase, percent: msg.percent }
          );
          break;
        case "engine-loaded":
          isLoadingRef.current = false;
          setIsLoadingEngine(false);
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
          }
          setLiveStatusAnnouncement("Voice engine ready.");
          if (pendingSpeakAfterLoadRef.current) {
            pendingSpeakAfterLoadRef.current = false;
            synthesisCompleteRef.current = false;
            setMode("listen");
            setIsPlaying(true);
            setIsPaused(false);
            setHasSpokenCurrentText(true);
            void audio.resume();
            worker.postMessage({
              type: "speak",
              text: latestTextRef.current,
              language: msg.language,
              voiceId: msg.voiceId,
              speed: latestSpeedRef.current,
            } satisfies WorkerInboundMessage);
          }
          break;
        case "load-error":
          isLoadingRef.current = false;
          setIsLoadingEngine(false);
          setLoadProgress(null);
          setLoadError(msg.message);
          pendingSpeakAfterLoadRef.current = false;
          setLiveStatusAnnouncement(`Error: ${msg.message}`);
          if (msg.duringLanguageSwitch) {
            setLanguage(prevLanguageRef.current);
            setVoiceId(prevVoiceRef.current);
          }
          break;
        case "synthesis-error":
          handleWorkerFault(msg.message);
          break;
        case "opfs-degraded":
          setOpfsPersistent(false);
          setOpfsReason(msg.reason);
          break;
        case "clauses-ready":
          synthesisCompleteRef.current = false;
          setHasSpokenCurrentText(true);
          setClauses(msg.clauses);
          setCachedClauseIndices([]);
          if (msg.clauses.length > 0) {
            setActiveClauseId(msg.clauses[0].clauseId);
          }
          break;
        case "clause-synthesized":
          setCachedClauseIndices((prev) =>
            prev.includes(msg.clauseId) ? prev : [...prev, msg.clauseId]
          );
          if (!hasAudioPortRef.current) {
            setActiveClauseId(msg.clauseId);
          } else {
            setActiveClauseId((cur) => (cur === null ? msg.clauseId : cur));
          }
          setBufferingCpu(msg.bufferingCpu);
          setTelemetry((t) => ({
            ttfaMs: msg.ttfaMs !== undefined ? msg.ttfaMs : t.ttfaMs,
            rtf: msg.rtf,
            gpuMemoryMb: msg.gpuMemoryMb,
            backendUsed: msg.backendUsed,
          }));
          break;
        case "playback-complete":
          synthesisCompleteRef.current = true;
          setBufferingCpu(false);
          if (!hasAudioPortRef.current) {
            setIsPlaying(false);
            setIsPaused(false);
          }
          setLiveStatusAnnouncement("Finished synthesizing document.");
          break;
        case "export-progress":
          setExportProgress({ completed: msg.completed, total: msg.total });
          break;
        case "export-ready": {
          setIsExporting(false);
          setExportProgress(null);
          setExportError(null);
          const a = document.createElement("a");
          a.href = msg.blobUrl;
          a.download = msg.filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(msg.blobUrl), 10_000);
          setLiveStatusAnnouncement("Audio download ready.");
          break;
        }
        case "export-error":
          setIsExporting(false);
          setExportProgress(null);
          setExportError(msg.message);
          break;
        default:
          break;
      }
    };

    void (async () => {
      const port = await audio.init(
        (snap) => {
          if (disposed) return;
          if (snap.activeClauseId >= 0) {
            setActiveClauseId(snap.activeClauseId);
          }
          if (snap.drained && synthesisCompleteRef.current) {
            setIsPlaying(false);
            setIsPaused(false);
          }
        },
        (errMsg) => {
          if (!disposed) setLoadError(errMsg);
        }
      );
      if (disposed) {
        port?.close();
        return;
      }
      hasAudioPortRef.current = port !== null;
      if (port) {
        worker.postMessage({ type: "init", modelBaseUrl: MODEL_BASE_URL, audioPort: port }, [port]);
      } else {
        worker.postMessage({ type: "init", modelBaseUrl: MODEL_BASE_URL });
      }
    })();

    return () => {
      disposed = true;
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      void audio.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLoadEngine = useCallback(() => {
    isLoadingRef.current = true;
    setLoadError(null);
    setIsLoadingEngine(true);
    setLoadProgress({ phase: "Starting local engine", percent: 2 });
    postToWorker({ type: "load-engine", language, voiceId, modelBaseUrl: MODEL_BASE_URL });
  }, [language, voiceId, postToWorker]);

  const handleCancelLoad = useCallback(() => {
    isLoadingRef.current = false;
    pendingSpeakAfterLoadRef.current = false;
    postToWorker({ type: "cancel-load" });
    setIsLoadingEngine(false);
    setLoadProgress(null);
  }, [postToWorker]);

  const handlePrimaryPlaybackClick = useCallback(() => {
    if (!canSpeak) return;
    if (!engineLoaded) {
      pendingSpeakAfterLoadRef.current = true;
      handleLoadEngine();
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
      void audioRef.current?.resume();
      postToWorker({ type: "resume" });
      return;
    }

    setMode("listen");
    setIsPlaying(true);
    setIsPaused(false);
    setHasSpokenCurrentText(true);
    setExportError(null);
    void audioRef.current?.resume();
    postToWorker({ type: "speak", text, language, voiceId, speed });
  }, [
    canSpeak,
    engineLoaded,
    handleLoadEngine,
    hasSpokenCurrentText,
    isPaused,
    isPlaying,
    language,
    postToWorker,
    speed,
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
      if (hasSpokenCurrentText) {
        setHasSpokenCurrentText(false);
        setIsPlaying(false);
        setIsPaused(false);
        setCachedClauseIndices([]);
        setClauses([]);
        setActiveClauseId(null);
        postToWorker({ type: "stop-for-edit", invalidateAudio: true });
      }
    },
    [hasSpokenCurrentText, postToWorker]
  );

  const handleParagraphJump = useCallback(
    (paragraphIndex: number) => {
      if (!canSpeak || !engineLoaded) return;
      setMode("listen");
      setIsPlaying(true);
      setIsPaused(false);
      void audioRef.current?.resume();

      if (!hasSpokenCurrentText) {
        setHasSpokenCurrentText(true);
        postToWorker({ type: "speak", text, language, voiceId, speed, startParagraph: paragraphIndex });
      } else {
        const targetIdx = clauses.findIndex((c) => c.paragraphIndex === paragraphIndex);
        if (targetIdx >= 0) {
          setActiveClauseId(clauses[targetIdx].clauseId);
        }
        audioRef.current?.flush();
        postToWorker({ type: "jump-paragraph", paragraphIndex });
      }
    },
    [canSpeak, clauses, engineLoaded, hasSpokenCurrentText, language, postToWorker, speed, text, voiceId]
  );

  const handleSeekClause = useCallback(
    (clauseIndex: number) => {
      if (!engineLoaded || clauses.length === 0) return;
      setMode("listen");
      setIsPlaying(true);
      setIsPaused(false);
      void audioRef.current?.resume();
      audioRef.current?.flush();
      postToWorker({ type: "jump-clause", clauseIndex });
    },
    [clauses.length, engineLoaded, postToWorker]
  );

  const handleLanguageChange = useCallback(
    (nextLang: PrimaryLanguage) => {
      if (nextLang === language) return;
      const isStarter = Object.values(STARTER_PASSAGES).includes(text);
      const nextVoices = voicesForLanguage(nextLang);
      const nextVoiceId = nextVoices[0]?.id ?? "af_heart";

      setLanguage(nextLang);
      setVoiceId(nextVoiceId);
      setIsPlaying(false);
      setIsPaused(false);
      setHasSpokenCurrentText(false);
      setCachedClauseIndices([]);
      setClauses([]);
      setActiveClauseId(null);
      setMode("edit");
      setLoadError(null);
      audioRef.current?.flush();

      if (isStarter) {
        setText(STARTER_PASSAGES[nextLang]);
      }

      if (engineLoaded) {
        postToWorker({ type: "switch-language", language: nextLang, voiceId: nextVoiceId });
      }
    },
    [engineLoaded, language, postToWorker, text]
  );

  const handleVoiceChange = useCallback(
    (nextVoice: string) => {
      setVoiceId(nextVoice);
      setCachedClauseIndices([]);
      if (engineLoaded && hasSpokenCurrentText) {
        audioRef.current?.flush();
        postToWorker({ type: "update-voice-speed", voiceId: nextVoice, speed });
      }
    },
    [engineLoaded, hasSpokenCurrentText, postToWorker, speed]
  );

  const handleSpeedChange = useCallback(
    (nextSpeed: number) => {
      setSpeed(nextSpeed);
      setCachedClauseIndices([]);
      if (engineLoaded && hasSpokenCurrentText) {
        audioRef.current?.flush();
        postToWorker({ type: "update-voice-speed", voiceId, speed: nextSpeed });
      }
    },
    [engineLoaded, hasSpokenCurrentText, postToWorker, voiceId]
  );

  const handleDownloadAudio = useCallback(() => {
    if (!engineLoaded || !canSpeak || !opfsPersistent || isExporting) return;
    setExportError(null);
    setIsExporting(true);
    if (!hasSpokenCurrentText) {
      postToWorker({ type: "export-wav", text, language, voiceId, speed });
    } else {
      postToWorker({ type: "export-wav" });
    }
  }, [canSpeak, engineLoaded, hasSpokenCurrentText, isExporting, language, opfsPersistent, postToWorker, speed, text, voiceId]);

  const cardProps = {
    language,
    voiceId,
    speed,
    profile,
    modelApproxMb,
    opfsPersistent,
    opfsReason,
    engineLoaded,
    isLoadingEngine,
    loadProgress,
    loadError,
    isPlaying,
    isPaused,
    bufferingCpu,
    canSpeak,
    totalClauses: clauses.length,
    activeClauseIndex,
    cachedClauseIndices,
    isExporting,
    exportProgress,
    exportError,
    telemetry,
    onLanguageChange: handleLanguageChange,
    onVoiceChange: handleVoiceChange,
    onSpeedChange: handleSpeedChange,
    onLoadEngine: handleLoadEngine,
    onCancelLoad: handleCancelLoad,
    onPrimaryPlaybackClick: handlePrimaryPlaybackClick,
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
                Studio-grade local speech &middot; English, हिन्दी, 中文
              </p>
            </div>
          </div>

          <span className="rounded-full border border-[#EBEBEB] bg-[#FAFAFA] px-3 py-1 text-xs font-medium text-[#484848]">
            100% On-Device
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
            onRestoreStarter={() => setText(STARTER_PASSAGES[language])}
          />

          <div className="hidden lg:block">
            <StickyActionCard {...cardProps} />
          </div>
        </div>
      </main>

      <MobileDock {...cardProps} />
    </div>
  );
}
