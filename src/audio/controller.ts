export interface AudioProgressSnapshot {
  activeClauseId: number;
  playedSamples: number;
  bufferedSamples: number;
  drained: boolean;
}

export class AudioStreamController {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private onProgress: ((snap: AudioProgressSnapshot) => void) | null = null;
  private onError: ((message: string) => void) | null = null;
  private workerToAudioPort: MessagePort | null = null;
  private wantPlaying = false;
  private closed = false;

  async init(
    onProgress: (snap: AudioProgressSnapshot) => void,
    onError?: (message: string) => void
  ): Promise<MessagePort | null> {
    this.onProgress = onProgress;
    this.onError = onError ?? null;
    if (this.closed) return null;
    if (this.workletNode && this.workerToAudioPort) {
      return this.workerToAudioPort;
    }

    if (typeof window === "undefined" || typeof AudioContext === "undefined") {
      return null;
    }

    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext({ sampleRate: 24000 });
      if (!ctx.audioWorklet) {
        await ctx.close().catch(() => {});
        this.onError?.("AudioWorklet is unavailable in this browser.");
        return null;
      }
      await ctx.audioWorklet.addModule("/worklets/pcm-player-processor.js");
      if (this.closed) {
        await ctx.close().catch(() => {});
        return null;
      }
      const node = new AudioWorkletNode(ctx, "pcm-player-processor", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      node.connect(ctx.destination);
      node.onprocessorerror = () => {
        this.onError?.("Audio playback processor encountered an error.");
      };
      node.port.onmessage = (ev: MessageEvent) => {
        if (ev.data?.type === "progress" && this.onProgress) {
          this.onProgress(ev.data as AudioProgressSnapshot);
        }
      };

      const channel = new MessageChannel();
      node.port.postMessage({ type: "attach-worker-port" }, [channel.port2]);
      this.ctx = ctx;
      this.workletNode = node;
      this.workerToAudioPort = channel.port1;
      return this.workerToAudioPort;
    } catch (err) {
      if (ctx) {
        await ctx.close().catch(() => {});
      }
      this.onError?.(err instanceof Error ? err.message : "Failed to initialize audio output.");
      return null;
    }
  }

  async resume(): Promise<void> {
    if (this.closed) return;
    this.wantPlaying = true;
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }
    if (!this.wantPlaying || this.closed) return;
    this.workletNode?.port.postMessage({ type: "resume" });
  }

  pause(): void {
    this.wantPlaying = false;
    this.workletNode?.port.postMessage({ type: "pause" });
  }

  flush(): void {
    this.workletNode?.port.postMessage({ type: "flush" });
  }

  async close(): Promise<void> {
    this.closed = true;
    this.wantPlaying = false;
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.onprocessorerror = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    this.workerToAudioPort?.close();
    this.workerToAudioPort = null;
    this.onProgress = null;
    this.onError = null;
    if (this.ctx) {
      await this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
