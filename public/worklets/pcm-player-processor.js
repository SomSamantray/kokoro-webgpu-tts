// Off-main-thread 24 kHz streaming PCM ring buffer AudioWorkletProcessor.
// Receives Float32Array chunks directly from the synthesis Web Worker via
// a transferred MessagePort so UI scrolling and rendering never stutter audio.

class PcmPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.currentChunk = null;
    this.currentOffset = 0;
    this.paused = false;
    this.totalBufferedSamples = 0;
    this.playedSamples = 0;
    this.activeClauseId = -1;
    this.lastReportedClauseId = -1;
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
        this.currentChunk = null;
        this.currentOffset = 0;
        this.totalBufferedSamples = 0;
        this.activeClauseId = -1;
        this.lastReportedClauseId = -1;
        break;
      case "reset-clock":
        this.playedSamples = msg.playedSamples || 0;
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
        if (this.queue.length === 0) {
          outChannel.fill(0, writeIdx);
          break;
        }
        this.currentChunk = this.queue.shift();
        this.currentOffset = 0;
        this.activeClauseId = this.currentChunk.clauseId;
      }

      const src = this.currentChunk.samples;
      const available = src.length - this.currentOffset;
      const needed = len - writeIdx;
      const copyCount = available < needed ? available : needed;

      outChannel.set(src.subarray(this.currentOffset, this.currentOffset + copyCount), writeIdx);
      this.currentOffset += copyCount;
      writeIdx += copyCount;
      this.totalBufferedSamples = Math.max(0, this.totalBufferedSamples - copyCount);
      this.playedSamples += copyCount;

      if (this.currentOffset >= src.length) {
        this.currentChunk = null;
        this.currentOffset = 0;
      }
    }

    this.reportCounter++;
    if (this.activeClauseId !== this.lastReportedClauseId || this.reportCounter >= 30) {
      this.lastReportedClauseId = this.activeClauseId;
      this.reportCounter = 0;
      this.port.postMessage({
        type: "progress",
        activeClauseId: this.activeClauseId,
        playedSamples: this.playedSamples,
        bufferedSamples: this.totalBufferedSamples,
        drained: !this.currentChunk && this.queue.length === 0,
      });
    }

    return true;
  }
}

registerProcessor("pcm-player-processor", PcmPlayerProcessor);
