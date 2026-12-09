export type ExecutionTier = "webgpu-f16" | "webgpu-f32" | "wasm-simd";

export interface DeviceCapabilityProfile {
  tier: ExecutionTier;
  adapterName: string;
  hasShaderF16: boolean;
  isMobile: boolean;
  maxStorageBufferBindingSize: number;
  openingMaxChars: number;
  steadyMaxChars: number;
  maxFrames: number;
  lookaheadClauses: number;
  footerLabel: "Runs locally via WebGPU" | "Local CPU fallback";
}

export interface ProbeEnvironment {
  gpu?: GPU;
  userAgent?: string;
  maxTouchPoints?: number;
  deviceMemoryGb?: number;
}

export async function probeDeviceCapabilities(
  env?: ProbeEnvironment
): Promise<{ profile: DeviceCapabilityProfile; device: GPUDevice | null }> {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const ua = env?.userAgent ?? nav?.userAgent ?? "";
  const touchPoints = env?.maxTouchPoints ?? nav?.maxTouchPoints ?? 0;
  const deviceMem = env?.deviceMemoryGb ?? (nav as Navigator & { deviceMemory?: number })?.deviceMemory ?? 8;
  const isIPadDesktopUa = /Macintosh/i.test(ua) && touchPoints > 1;
  const isMobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    isIPadDesktopUa ||
    (touchPoints > 1 && deviceMem <= 4);

  const openingMaxChars = isMobile ? 160 : 200;
  const steadyMaxChars = isMobile ? 220 : 280;
  const maxFrames = isMobile ? 1000 : 1600;
  const lookaheadClauses = isMobile ? 2 : 4;

  const makeCpuFallback = (): { profile: DeviceCapabilityProfile; device: null } => ({
    device: null,
    profile: {
      tier: "wasm-simd",
      adapterName: "WASM SIMD CPU",
      hasShaderF16: false,
      isMobile,
      maxStorageBufferBindingSize: 0,
      openingMaxChars,
      steadyMaxChars,
      maxFrames,
      lookaheadClauses,
      footerLabel: "Local CPU fallback",
    },
  });

  // Mobile and iPad browsers always use the compact ~92 MB Q8 WASM model for memory
  // stability; skip WebGPU adapter probing to avoid mobile GPU hangs and misleading UI labels.
  if (isMobile) {
    return makeCpuFallback();
  }

  const gpu = env && "gpu" in env ? env.gpu : nav?.gpu;
  if (!gpu || typeof gpu.requestAdapter !== "function") {
    return makeCpuFallback();
  }

  try {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) {
      return makeCpuFallback();
    }

    const hasShaderF16 = adapter.features.has("shader-f16");
    const requiredFeatures: GPUFeatureName[] = hasShaderF16 ? ["shader-f16"] : [];
    const device = await adapter.requestDevice({ requiredFeatures });
    const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
    const adapterName = info?.description || info?.architecture || info?.vendor || "WebGPU Adapter";

    return {
      device,
      profile: {
        tier: hasShaderF16 ? "webgpu-f16" : "webgpu-f32",
        adapterName,
        hasShaderF16,
        isMobile,
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        openingMaxChars,
        steadyMaxChars,
        maxFrames,
        lookaheadClauses,
        footerLabel: "Runs locally via WebGPU",
      },
    };
  } catch {
    return makeCpuFallback();
  }
}
