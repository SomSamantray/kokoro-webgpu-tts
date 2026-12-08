class PcmPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.queueHead = 0;
    this.currentChunk = null;
    this.currentOffset = 0;
    this.paused = false;
    this.totalBufferedSamples = 0;
    this.playedSamples = 0;
    this.activeClauseId = -1;
    this.lastReportedClauseId = -1;
    this.lastReportedDrained = true;
    this.lastReportedPlayed = 0;
    this.reportCounter = 0;
    this.workerPort = null;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === "attach-worker-port" && event.ports[0]) {
        this.workerPort = event.ports[0];
        this.workerPort.onmessage = (we) => this.handleCommand(we.data);
        return;
      }
      this.handleCommand(msg);
    };
  }

  handleCommand(msg) {
    if (!msg) return;
    switch (msg.type) {
      case "chunk": {
        const samples = msg.samples instanceof Float32Array ? msg.samples : new Float32Array(msg.samples);
        this.queue.push({ clauseId: msg.clauseId, samples });
        this.totalBufferedSamples += samples.length;
        this.lastReportedDrained = false;
        break;
      }
      case "pause":
        this.paused = true;
        break;
      case "resume":
        this.paused = false;
        break;
      case "flush":
        this.queue = [];
        this.queueHead = 0;
        this.currentChunk = null;
        this.currentOffset = 0;
        this.totalBufferedSamples = 0;
        this.activeClauseId = -1;
        this.lastReportedClauseId = -1;
        this.lastReportedDrained = true;
        break;
      default:
        break;
    }
  }

  process(_inputs, outputs) {
    const outChannel = outputs[0]?.[0];
    if (!outChannel) return true;

    if (this.paused) {
      outChannel.fill(0);
      return true;
    }

    let writeIdx = 0;
    const len = outChannel.length;

    while (writeIdx < len) {
      if (!this.currentChunk) {
        if (this.queueHead >= this.queue.length) {
          outChannel.fill(0, writeIdx);
          break;
        }
        this.currentChunk = this.queue[this.queueHead++];
        if (this.queueHead > 32 && this.queueHead * 2 >= this.queue.length) {
          this.queue = this.queue.slice(this.queueHead);
          this.queueHead = 0;
        }
        this.currentOffset = 0;
        this.activeClauseId = this.currentChunk.clauseId;
      }

      const src = this.currentChunk.samples;
      const available = src.length - this.currentOffset;
      const needed = len - writeIdx;
      const copyCount = available < needed ? available : needed;

      for (let i = 0; i < copyCount; i++) {
        outChannel[writeIdx + i] = src[this.currentOffset + i];
      }
      this.currentOffset += copyCount;
      writeIdx += copyCount;
      this.totalBufferedSamples = Math.max(0, this.totalBufferedSamples - copyCount);
      this.playedSamples += copyCount;

      if (this.currentOffset >= src.length) {
        this.currentChunk = null;
        this.currentOffset = 0;
      }
    }

    const drained = !this.currentChunk && this.queueHead >= this.queue.length;
    const stateChanged =
      this.activeClauseId !== this.lastReportedClauseId ||
      drained !== this.lastReportedDrained ||
      this.playedSamples !== this.lastReportedPlayed;

    this.reportCounter++;
    if (
      stateChanged &&
      (this.activeClauseId !== this.lastReportedClauseId ||
        drained !== this.lastReportedDrained ||
        this.reportCounter >= 30)
    ) {
      this.lastReportedClauseId = this.activeClauseId;
      this.lastReportedDrained = drained;
      this.lastReportedPlayed = this.playedSamples;
      this.reportCounter = 0;
      this.port.postMessage({
        type: "progress",
        activeClauseId: this.activeClauseId,
        playedSamples: this.playedSamples,
        bufferedSamples: this.totalBufferedSamples,
        drained,
      });
    }

    return true;
  }
}

registerProcessor("pcm-player-processor", PcmPlayerProcessor);
