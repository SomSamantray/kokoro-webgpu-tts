export interface AudioProgressSnapshot {
  activeClauseId: number;
  playedSamples: number;
  bufferedSamples: number;
  drained: boolean;
}

/**
 * Main-thread bridge managing Web Audio AudioContext (24 kHz) + AudioWorkletNode
 * connected directly to the synthesis worker via MessageChannel so PCM transfers
 * stay completely off the main UI thread.
 */
export class AudioStreamController {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackMode = false;
  private onProgress: ((snap: AudioProgressSnapshot) => void) | null = null;
  private workerToAudioPort: MessagePort | null = null;

  async init(onProgress: (snap: AudioProgressSnapshot) => void): Promise<MessagePort | null> {
    this.onProgress = onProgress;
    if (this.workletNode && this.workerToAudioPort) {
      return this.workerToAudioPort;
    }

    if (typeof window === "undefined" || typeof AudioContext === "undefined") {
      this.fallbackMode = true;
      return null;
    }

    try {
      this.ctx = new AudioContext({ sampleRate: 24000 });
      if (!this.ctx.audioWorklet) {
        this.fallbackMode = true;
        return null;
      }
      await this.ctx.audioWorklet.addModule("/worklets/pcm-player-processor.js");
      this.workletNode = new AudioWorkletNode(this.ctx, "pcm-player-processor", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      this.workletNode.connect(this.ctx.destination);
      this.workletNode.port.onmessage = (ev: MessageEvent) => {
        if (ev.data?.type === "progress" && this.onProgress) {
          this.onProgress(ev.data as AudioProgressSnapshot);
        }
      };

      const channel = new MessageChannel();
      this.workletNode.port.postMessage({ type: "attach-worker-port" }, [channel.port2]);
      this.workerToAudioPort = channel.port1;
      return this.workerToAudioPort;
    } catch {
      this.fallbackMode = true;
      return null;
    }
  }

  get isFallbackAudio(): boolean {
    return this.fallbackMode;
  }

  async resume(): Promise<void> {
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }
    this.workletNode?.port.postMessage({ type: "resume" });
  }

  pause(): void {
    this.workletNode?.port.postMessage({ type: "pause" });
  }

  flush(): void {
    this.workletNode?.port.postMessage({ type: "flush" });
  }

  async close(): Promise<void> {
    this.workletNode?.disconnect();
    this.workletNode = null;
    if (this.ctx) {
      await this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
