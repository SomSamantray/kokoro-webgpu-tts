export interface StaticArenaBuffers {
  pingA: GPUBuffer;
  pingB: GPUBuffer;
  wavOut: GPUBuffer;
  readback: GPUBuffer;
  uniforms: GPUBuffer;
}

/**
 * Pre-allocates reusable ping-pong GPU storage buffers sized once to the
 * active clause ceiling (`maxFrames`) so zero `createBuffer` allocations occur
 * during steady-state synthesis.
 */
export class StaticGpuArena {
  readonly maxFrames: number;
  readonly maxChannels: number;
  readonly maxWavSamples: number;
  readonly buffers: StaticArenaBuffers;
  private allocationsAfterInit = 0;

  constructor(device: GPUDevice, maxFrames: number, maxChannels: number, upsampleFactor = 60) {
    this.maxFrames = maxFrames;
    this.maxChannels = maxChannels;
    this.maxWavSamples = maxFrames * upsampleFactor + 64;

    const pingBytes = Math.max(4096, maxFrames * maxChannels * 4);
    const wavBytes = Math.max(4096, this.maxWavSamples * 4);
    const storageUsage =
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;

    this.buffers = {
      pingA: device.createBuffer({ label: "kokoro-arena-pingA", size: pingBytes, usage: storageUsage }),
      pingB: device.createBuffer({ label: "kokoro-arena-pingB", size: pingBytes, usage: storageUsage }),
      wavOut: device.createBuffer({ label: "kokoro-arena-wav", size: wavBytes, usage: storageUsage }),
      readback: device.createBuffer({
        label: "kokoro-arena-readback",
        size: wavBytes,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      }),
      uniforms: device.createBuffer({
        label: "kokoro-arena-uniforms",
        size: 256,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      }),
    };
  }

  get runtimeAllocations(): number {
    return this.allocationsAfterInit;
  }

  get totalAllocatedBytes(): number {
    const b = this.buffers;
    return b.pingA.size + b.pingB.size + b.wavOut.size + b.readback.size + b.uniforms.size;
  }

  destroy(): void {
    this.buffers.pingA.destroy();
    this.buffers.pingB.destroy();
    this.buffers.wavOut.destroy();
    this.buffers.readback.destroy();
    this.buffers.uniforms.destroy();
  }
}
