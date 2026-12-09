import { expect, test, type Page } from "@playwright/test";
import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { isAbsolute, relative, resolve } from "node:path";

const HF_PREFIX = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/";
const LOCAL_CACHE_DIR = resolve(process.cwd(), ".cache/kokoro-onnx");

let cacheServer: Server | null = null;
let cacheServerBaseUrl = "";

function resolveContainedCachePath(relPath: string): string | null {
  const localPath = resolve(LOCAL_CACHE_DIR, relPath);
  const rel = relative(LOCAL_CACHE_DIR, localPath);
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  return localPath;
}

test.beforeAll(async () => {
  await mkdir("test-results", { recursive: true });
  cacheServer = createServer((req, res) => {
    const corsHeaders = {
      "access-control-allow-origin": "*",
      "access-control-allow-private-network": "true",
      "access-control-allow-methods": "GET, HEAD, OPTIONS",
      "cross-origin-resource-policy": "cross-origin",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    const rel = (req.url ?? "/").replace(/^\/+/, "").split("?")[0];
    const localPath = resolveContainedCachePath(rel);
    if (!localPath || !existsSync(localPath)) {
      res.writeHead(404, corsHeaders);
      res.end("Not Found");
      return;
    }
    const stat = statSync(localPath);
    res.writeHead(200, {
      ...corsHeaders,
      "content-type": "application/octet-stream",
      "content-length": String(stat.size),
    });
    createReadStream(localPath).pipe(res);
  });
  await new Promise<void>((resolveListen) => {
    cacheServer!.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = cacheServer.address() as AddressInfo;
  cacheServerBaseUrl = `http://127.0.0.1:${addr.port}/`;
});

test.afterAll(async () => {
  if (cacheServer) {
    await new Promise<void>((resolveClose) => cacheServer!.close(() => resolveClose()));
    cacheServer = null;
  }
});

async function routeCachedKokoroAssets(page: Page): Promise<void> {
  await page.route(`${HF_PREFIX}**`, async (route) => {
    const url = route.request().url();
    const rel = url.slice(HF_PREFIX.length).split("?")[0];
    const localPath = resolveContainedCachePath(rel);
    if (localPath && existsSync(localPath)) {
      await route.fulfill({
        status: 302,
        headers: {
          location: `${cacheServerBaseUrl}${rel}`,
          "access-control-allow-origin": "*",
          "access-control-allow-private-network": "true",
          "cross-origin-resource-policy": "cross-origin",
        },
      });
      return;
    }
    await route.continue();
  });
}

interface SpeechMetrics {
  sampleRate: number;
  durationSec: number;
  rms: number;
  peak: number;
  frameRmsStd: number;
  lowBandRatio: number;
  midBandRatio: number;
  highBandRatio: number;
  zeroCrossingRate: number;
}

function analyzeSpeechWav(wavBytes: Buffer): SpeechMetrics {
  expect(wavBytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(wavBytes.subarray(8, 12).toString("ascii")).toBe("WAVE");
  const sampleRate = wavBytes.readUInt32LE(24);
  expect(sampleRate).toBe(24000);
  const pcmBytes = wavBytes.subarray(44);
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  const samples = new Float32Array(sampleCount);

  let sumSq = 0;
  let peak = 0;
  let zeroCrossings = 0;
  for (let i = 0; i < sampleCount; i++) {
    const s = pcmBytes.readInt16LE(i * 2) / 32768;
    samples[i] = s;
    sumSq += s * s;
    const a = Math.abs(s);
    if (a > peak) peak = a;
    if (i > 0 && ((samples[i - 1] >= 0 && s < 0) || (samples[i - 1] < 0 && s >= 0))) {
      zeroCrossings++;
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, sampleCount));

  const frameSize = 480;
  const frameRms: number[] = [];
  for (let off = 0; off + frameSize <= sampleCount; off += frameSize) {
    let fSq = 0;
    for (let j = 0; j < frameSize; j++) {
      const s = samples[off + j];
      fSq += s * s;
    }
    frameRms.push(Math.sqrt(fSq / frameSize));
  }
  const meanFrameRms = frameRms.reduce((a, b) => a + b, 0) / Math.max(1, frameRms.length);
  const frameRmsStd = Math.sqrt(
    frameRms.reduce((acc, r) => acc + (r - meanFrameRms) ** 2, 0) / Math.max(1, frameRms.length)
  );

  const N = 512;
  const activeStarts: number[] = [];
  const activeThresholdSq = Math.max(1e-5, (rms * 0.5) ** 2 * N);
  let bestFrameStart = 0;
  let bestFrameEnergy = -1;
  for (let off = 0; off + N <= sampleCount; off += N) {
    let e = 0;
    for (let j = 0; j < N; j++) e += samples[off + j] * samples[off + j];
    if (e > bestFrameEnergy) {
      bestFrameEnergy = e;
      bestFrameStart = off;
    }
    if (e >= activeThresholdSq) {
      activeStarts.push(off);
    }
  }
  const selectedStarts: number[] = [];
  if (activeStarts.length === 0) {
    selectedStarts.push(bestFrameStart);
  } else {
    const maxFrames = 16;
    const step = Math.max(1, Math.floor(activeStarts.length / maxFrames));
    for (let idx = 0; idx < activeStarts.length && selectedStarts.length < maxFrames; idx += step) {
      selectedStarts.push(activeStarts[idx]);
    }
  }

  const hann = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    hann[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1));
  }

  let lowEnergy = 0;
  let midEnergy = 0;
  let highEnergy = 0;
  const binHz = sampleRate / N;
  const maxBin = Math.floor(8000 / binHz);
  for (const frameStart of selectedStarts) {
    for (let k = 1; k <= maxBin; k++) {
      let re = 0;
      let im = 0;
      const w = (-2 * Math.PI * k) / N;
      for (let n = 0; n < N; n++) {
        const x = samples[frameStart + n] * hann[n];
        re += x * Math.cos(w * n);
        im += x * Math.sin(w * n);
      }
      const power = re * re + im * im;
      const freq = k * binHz;
      if (freq < 400) lowEnergy += power;
      else if (freq < 3000) midEnergy += power;
      else highEnergy += power;
    }
  }
  const totalBand = Math.max(1e-12, lowEnergy + midEnergy + highEnergy);

  return {
    sampleRate,
    durationSec: sampleCount / sampleRate,
    rms,
    peak,
    frameRmsStd,
    lowBandRatio: lowEnergy / totalBand,
    midBandRatio: midEnergy / totalBand,
    highBandRatio: highEnergy / totalBand,
    zeroCrossingRate: zeroCrossings / Math.max(1, sampleCount),
  };
}

function assertRealHumanSpeech(metrics: SpeechMetrics, label: string, minDurationSec: number): void {
  console.log(
    `[SpeechCheck ${label}] dur=${metrics.durationSec.toFixed(2)}s rms=${metrics.rms.toFixed(4)} peak=${metrics.peak.toFixed(3)} envStd=${metrics.frameRmsStd.toFixed(4)} zcr=${metrics.zeroCrossingRate.toFixed(4)} bands(L/M/H)=${(metrics.lowBandRatio * 100).toFixed(1)}%/${(metrics.midBandRatio * 100).toFixed(1)}%/${(metrics.highBandRatio * 100).toFixed(1)}%`
  );
  expect(metrics.sampleRate).toBe(24000);
  expect(metrics.durationSec).toBeGreaterThanOrEqual(minDurationSec);
  expect(metrics.rms).toBeGreaterThan(0.02);
  expect(metrics.rms).toBeLessThan(0.5);
  expect(metrics.peak).toBeGreaterThan(0.15);
  expect(metrics.frameRmsStd).toBeGreaterThan(0.015);
  expect(metrics.midBandRatio + metrics.highBandRatio).toBeGreaterThan(0.10);
  expect(metrics.zeroCrossingRate).toBeGreaterThan(0.02);
}

async function installWebAudioSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const spy = {
      ctxCount: 0,
      ctxSampleRate: 0,
      lastCtxState: "",
      suspendCalls: 0,
      resumeCalls: 0,
      speechBuffers: [] as Array<{ length: number; sampleRate: number; peak: number; rms: number }>,
    };
    (window as unknown as { __audioSpy: typeof spy }).__audioSpy = spy;

    const OrigAudioContext = window.AudioContext;
    if (!OrigAudioContext) return;

    const origStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof origStart>) {
      const buf = this.buffer;
      if (buf && buf.length > 100 && buf.sampleRate === 24000) {
        const ch = buf.getChannelData(0);
        let sumSq = 0;
        let peak = 0;
        for (let i = 0; i < ch.length; i++) {
          const v = ch[i];
          sumSq += v * v;
          const a = Math.abs(v);
          if (a > peak) peak = a;
        }
        spy.speechBuffers.push({
          length: buf.length,
          sampleRate: buf.sampleRate,
          peak,
          rms: Math.sqrt(sumSq / ch.length),
        });
      }
      return origStart.apply(this, args);
    };

    const PatchedAudioContext = function (this: unknown, options?: AudioContextOptions) {
      const ctx = new OrigAudioContext(options);
      spy.ctxCount++;
      spy.ctxSampleRate = ctx.sampleRate;
      spy.lastCtxState = ctx.state;
      ctx.addEventListener("statechange", () => {
        spy.lastCtxState = ctx.state;
      });
      const origSuspend = ctx.suspend.bind(ctx);
      ctx.suspend = () => {
        spy.suspendCalls++;
        return origSuspend().then(() => {
          spy.lastCtxState = ctx.state;
        });
      };
      const origResume = ctx.resume.bind(ctx);
      ctx.resume = () => {
        spy.resumeCalls++;
        return origResume().then(() => {
          spy.lastCtxState = ctx.state;
        });
      };
      return ctx;
    } as unknown as typeof AudioContext;
    PatchedAudioContext.prototype = OrigAudioContext.prototype;
    window.AudioContext = PatchedAudioContext;
  });
}

test.describe("Kokoro-82M WebGPU TTS — Fluid Studio Playback & End-to-End Flows", () => {
  test("single-click Speak streams fluid English speech on WebGPU with zero download jargon, keeps 10,000 intact, jumps paragraphs, exports WAV, and hydrates from OPFS", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    const modelRequests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes(".onnx")) modelRequests.push(req.url());
    });

    await installWebAudioSpy(page);
    await routeCachedKokoroAssets(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    // Multi-threaded WASM enabled via COOP/COEP credentialless
    const crossOriginIsolated = await page.evaluate(() => self.crossOriginIsolated);
    expect(crossOriginIsolated).toBe(true);

    // Premium single-click Speak UX: no "Load local voice engine", no "Downloading", no MB/WebGPU jargon!
    await expect(page.getByTestId("speak-btn")).toBeVisible();
    await expect(page.getByTestId("speak-btn")).toContainText("Speak");
    await expect(page.getByTestId("execution-footer")).toContainText("Private · On-Device");
    const initialBodyText = await page.locator("body").innerText();
    expect(initialBodyText).not.toMatch(/Downloading|326 MB|92 MB|Load local voice engine|WebGPU|Local CPU fallback/i);
    expect(modelRequests).toHaveLength(0);

    // AudioContext must NOT be created before a user gesture
    const preGestureAudio = await page.evaluate(() => (window as unknown as { __audioSpy: { ctxCount: number } }).__audioSpy);
    expect(preGestureAudio.ctxCount).toBe(0);

    await expect(page.getByTestId("text-editor")).toBeVisible();
    await expect(page.getByTestId("word-count")).toContainText("/ 10,000 words");
    await page.screenshot({ path: "test-results/desktop-idle.png", fullPage: false });

    // Single click on Speak prepares studio voice seamlessly and speaks starter passage (with "10,000 words" intact!)
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("listen-canvas")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 30_000 });
    expect(modelRequests.length).toBeGreaterThanOrEqual(1);

    // Verify "10,000 words" in starter text is spoken intact inside active-clause (never split into "10," / "000")
    await expect(page.getByTestId("active-clause")).toContainText("10,000 words", { timeout: 15_000 });

    // Wait for real speech AudioBuffer scheduled onto native Web Audio
    await expect
      .poll(
        async () =>
          page.evaluate(
            () => (window as unknown as { __audioSpy: { speechBuffers: Array<{ peak: number; rms: number }> } }).__audioSpy.speechBuffers.length
          ),
        { timeout: 30_000 }
      )
      .toBeGreaterThanOrEqual(1);

    // Once audio is audible, unified UI shows Pause + Sentence 1 of N + solid active-clause (no duplicate runway banner)
    await expect(page.getByTestId("speak-btn")).toContainText("Pause", { timeout: 10_000 });
    await expect(page.getByTestId("progress-status-label")).toContainText(/Sentence \d+ of \d+/);
    await expect(page.getByTestId("active-clause")).toHaveAttribute("data-buffering", "false");
    await expect(page.getByTestId("runway-buffering")).toHaveCount(0);

    const desktopAudio = await page.evaluate(
      () =>
        (window as unknown as {
          __audioSpy: {
            ctxCount: number;
            ctxSampleRate: number;
            lastCtxState: string;
            speechBuffers: Array<{ length: number; sampleRate: number; peak: number; rms: number }>;
          };
        }).__audioSpy
    );
    expect(desktopAudio.ctxCount).toBe(1);
    expect(desktopAudio.ctxSampleRate).not.toBe(24000);
    expect(desktopAudio.lastCtxState).toBe("running");
    expect(desktopAudio.speechBuffers[0].peak).toBeGreaterThan(0.15);
    expect(desktopAudio.speechBuffers[0].rms).toBeGreaterThan(0.02);

    // Pause -> Resume mid-playback suspends and resumes hardware AudioContext cleanly
    await page.getByTestId("speak-btn").click(); // Pause
    await expect(page.getByTestId("speak-btn")).toContainText("Resume");
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __audioSpy: { lastCtxState: string; suspendCalls: number } }).__audioSpy))
      .toMatchObject({ lastCtxState: "suspended" });
    const pausedSpy = await page.evaluate(() => (window as unknown as { __audioSpy: { suspendCalls: number } }).__audioSpy);
    expect(pausedSpy.suspendCalls).toBeGreaterThanOrEqual(1);

    await page.getByTestId("speak-btn").click(); // Resume
    await expect(page.getByTestId("speak-btn")).toContainText("Pause");
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __audioSpy: { lastCtxState: string } }).__audioSpy.lastCtxState))
      .toBe("running");

    await page.getByTestId("paragraph-1").click();
    await expect(page.getByTestId("paragraph-1")).toHaveAttribute("aria-current", "true", {
      timeout: 30_000,
    });

    await page.getByTestId("engine-details-toggle").click();
    const details = page.getByTestId("engine-details-panel");
    await expect(details).toBeVisible();
    const hasWebGpuAdapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
      if (!gpu) return false;
      try {
        return Boolean(await gpu.requestAdapter());
      } catch {
        return false;
      }
    });
    await expect(details).toContainText(hasWebGpuAdapter ? /webgpu-f16|webgpu-f32/ : /wasm-simd/);
    await expect(details).toContainText("ms", { timeout: 45_000 });
    console.log("[Engine Details WebGPU]", await details.textContent());
    await page.screenshot({ path: "test-results/desktop-listening.png", fullPage: false });

    const downloadPromise = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("download-btn").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("kokoro-en-af_heart.wav");
    const dlPath = await download.path();
    expect(dlPath).toBeTruthy();
    const wavBytes = await readFile(dlPath!);
    await writeFile("test-results/real-en-webgpu.wav", wavBytes);
    assertRealHumanSpeech(analyzeSpeechWav(wavBytes), "EN-WebGPU", 4.0);
    await expect(page.getByTestId("direct-wav-link")).toBeVisible();

    await page.getByRole("tab", { name: "Edit" }).click();
    await expect(page.getByTestId("text-editor")).toBeVisible();

    // Warm reload hydrates silently from OPFS, does NOT speculatively synthesize untouched starter text,
    // and speaks cleanly on click with ZERO new .onnx network downloads!
    const requestsBeforeReload = modelRequests.length;
    await page.reload();
    await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("speak-btn")).toContainText("Pause", { timeout: 30_000 });
    expect(modelRequests.length).toBe(requestsBeforeReload);

    // Test Listen-mode jump -> cancel while buffering -> Resume recovers cleanly (never deadlocks in silence!)
    await page.getByTestId("paragraph-2").click();
    const jumpBtnText = await page.getByTestId("speak-btn").innerText();
    if (/Preparing speech/i.test(jumpBtnText)) {
      await expect(page.getByTestId("progress-status-label")).toContainText("Powering up studio voice");
      await expect(page.getByTestId("listen-status-banner")).toContainText("Preparing speech");
      await expect(page.getByTestId("speak-btn")).toHaveAttribute(
        "aria-label",
        "Preparing speech — cancel playback"
      );
      await page.getByTestId("speak-btn").click(); // Cancel while buffering in Listen mode
      await expect(page.getByTestId("speak-btn")).toContainText("Resume", { timeout: 10_000 });
      const buffersBeforeResume = await page.evaluate(
        () => (window as unknown as { __audioSpy: { speechBuffers: unknown[] } }).__audioSpy.speechBuffers.length
      );
      await page.getByTestId("speak-btn").click(); // Resume must sync generationId and speak!
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (window as unknown as { __audioSpy: { speechBuffers: unknown[] } }).__audioSpy.speechBuffers.length
            ),
          { timeout: 30_000 }
        )
        .toBeGreaterThan(buffersBeforeResume);
      await expect(page.getByTestId("speak-btn")).toContainText("Pause", { timeout: 15_000 });
    }

    // Test Edit-mode fresh text -> intent-gated head-start pre-render -> Speak starts cleanly
    await page.getByRole("tab", { name: "Edit" }).click();
    await page.getByTestId("text-editor").fill("Instant studio speech starts cleanly after editing.");
    await page.waitForTimeout(2200);
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("speak-btn")).toContainText("Pause", { timeout: 30_000 });
    await expect(page.getByTestId("active-clause")).toHaveAttribute("data-buffering", "false", {
      timeout: 30_000,
    });
    expect(await page.locator("body").innerText()).not.toMatch(/Composing fluid speech|speech buffer/i);
    expect(pageErrors).toEqual([]);
  });

  test("synthesizes real speech in Hindi and Mandarin voices and adjusts pace mid-playback", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await installWebAudioSpy(page);
    await routeCachedKokoroAssets(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    // Hindi synthesis + real speech WAV check (single-click Download prepares seamlessly!)
    await page.getByTestId("lang-hi").click();
    await expect(page.getByTestId("voice-select")).toContainText("Ananya");
    await page.getByTestId("text-editor").fill("नमस्ते दुनिया। यह आवाज़ सीधे आपके ब्राउज़र में चल रही है।");
    const hiDownloadPromise = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("download-btn").click();
    const hiDownload = await hiDownloadPromise;
    expect(hiDownload.suggestedFilename()).toBe("kokoro-hi-hf_alpha.wav");
    const hiWav = await readFile((await hiDownload.path())!);
    await writeFile("test-results/real-hi-webgpu.wav", hiWav);
    assertRealHumanSpeech(analyzeSpeechWav(hiWav), "HI-WebGPU", 1.5);

    // Mandarin synthesis + real speech WAV check
    await page.getByTestId("lang-zh").click();
    await expect(page.getByTestId("voice-select")).toContainText("Xiaobei");
    await page.getByTestId("text-editor").fill("你好世界！这个语音模型在浏览器本地运行流畅自然。");
    const zhDownloadPromise = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("download-btn").click();
    const zhDownload = await zhDownloadPromise;
    expect(zhDownload.suggestedFilename()).toBe("kokoro-zh-zf_xiaobei.wav");
    const zhWav = await readFile((await zhDownload.path())!);
    await writeFile("test-results/real-zh-webgpu.wav", zhWav);
    assertRealHumanSpeech(analyzeSpeechWav(zhWav), "ZH-WebGPU", 1.5);

    // Speak + mid-playback pace adjustment continues producing live speech
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __audioSpy: { speechBuffers: unknown[] } }).__audioSpy.speechBuffers.length), {
        timeout: 30_000,
      })
      .toBeGreaterThanOrEqual(1);
    const buffersBeforePaceChange = await page.evaluate(
      () => (window as unknown as { __audioSpy: { speechBuffers: unknown[] } }).__audioSpy.speechBuffers.length
    );
    await page.getByTestId("speed-1.25").click();
    await expect(page.getByTestId("listen-canvas")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __audioSpy: { speechBuffers: unknown[] } }).__audioSpy.speechBuffers.length), {
        timeout: 30_000,
      })
      .toBeGreaterThan(buffersBeforePaceChange);
    expect(pageErrors).toEqual([]);
  });

  test("enforces 10,000-word limit on both English and space-free Mandarin Chinese", async ({
    page,
  }) => {
    await routeCachedKokoroAssets(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const enOver = Array.from({ length: 10_200 }, () => "speech").join(" ");
    await page.getByTestId("text-editor").fill(enOver);
    await expect(page.getByTestId("word-limit-alert")).toBeVisible();
    await expect(page.getByTestId("speak-btn")).toBeDisabled();

    await page.getByTestId("lang-zh").click();
    const zhOver = "中国语音".repeat(5_250);
    await page.getByTestId("text-editor").fill(zhOver);
    await expect(page.getByTestId("word-limit-alert")).toBeVisible();
    await expect(page.getByTestId("speak-btn")).toBeDisabled();
  });

  test("falls back gracefully to 4-thread Local CPU (Q8 WASM SIMD) with real speech when WebGPU is unavailable", async ({
    browserName,
  }, testInfo) => {
    void browserName;
    const { chromium } = await import("@playwright/test");
    const cpuBrowser = await chromium.launch({
      channel: "chrome",
      args: ["--disable-gpu", "--disable-features=WebGPUService,SkiaGraphite"],
    });
    const context = await cpuBrowser.newContext({ baseURL: testInfo.project.use.baseURL });
    const page = await context.newPage();

    try {
      await routeCachedKokoroAssets(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/");
      expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
      await expect(page.getByTestId("execution-footer")).toContainText("Private · On-Device");
      expect(await page.locator("body").innerText()).not.toMatch(/Local CPU fallback|WebGPU|Downloading/i);

      await page.getByTestId("text-editor").fill("Local CPU fallback speaks clearly without a GPU.");
      const dlPromise = page.waitForEvent("download", { timeout: 60_000 });
      await page.getByTestId("download-btn").click();
      const dl = await dlPromise;
      const cpuWav = await readFile((await dl.path())!);
      await writeFile("test-results/real-en-cpu.wav", cpuWav);
      assertRealHumanSpeech(analyzeSpeechWav(cpuWav), "EN-CPU-WASM", 1.5);

      await page.getByTestId("engine-details-toggle").click();
      await expect(page.getByTestId("engine-details-panel")).toContainText("wasm-simd");
    } finally {
      await cpuBrowser.close();
    }
  });

  test("degrades cleanly to live streaming when OPFS is restricted in private browsing", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await routeCachedKokoroAssets(page);

    await page.addInitScript(() => {
      const OrigWorker = window.Worker;
      const PatchedWorker = function (
        this: unknown,
        url: string | URL,
        opts?: WorkerOptions
      ) {
        const resolved = new URL(String(url), window.location.href).href;
        const src = [
          `if (self.navigator && self.navigator.storage) {`,
          `  self.navigator.storage.getDirectory = async () => {`,
          `    throw new DOMException("Private browsing restricts OPFS", "SecurityError");`,
          `  };`,
          `}`,
          `const __queued = [];`,
          `const __earlyHandler = (e) => __queued.push(e);`,
          `self.addEventListener("message", __earlyHandler);`,
          `import(${JSON.stringify(resolved)}).then(() => {`,
          `  self.removeEventListener("message", __earlyHandler);`,
          `  for (const e of __queued) {`,
          `    self.dispatchEvent(new MessageEvent("message", { data: e.data, ports: Array.from(e.ports) }));`,
          `  }`,
          `});`,
        ].join("\n");
        const blobUrl = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
        return new OrigWorker(blobUrl, { ...opts, type: "module" });
      } as unknown as typeof Worker;
      PatchedWorker.prototype = OrigWorker.prototype;
      window.Worker = PatchedWorker;
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("opfs-degraded-note")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("download-btn")).toBeDisabled();

    await page.getByTestId("text-editor").fill("Streaming works cleanly even when storage is restricted.");
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("download-btn")).toBeDisabled();
    expect(pageErrors).toEqual([]);
  });

  test("downloads a valid real speech WAV on cold start when Download Audio is clicked before Speak", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await routeCachedKokoroAssets(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    await page.getByTestId("voice-select").selectOption("af_bella");
    await page.getByTestId("text-editor").fill("Direct WAV export before Speak works on the first try.");
    const downloadPromise = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("download-btn").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("kokoro-en-af_bella.wav");
    const dlPath = await download.path();
    expect(dlPath).toBeTruthy();
    const wavBytes = await readFile(dlPath!);
    assertRealHumanSpeech(analyzeSpeechWav(wavBytes), "Direct-Download-Bella", 1.5);
    expect(pageErrors).toEqual([]);
  });

  test("plays real speech via native Web Audio on Mobile iPhone Safari UA (390x844), hides download jargon, shows friendly Retry on offline, and opens Controls cleanly", async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    try {
      let blockNetwork = true;
      let abortedOfflineRequests = 0;
      await installWebAudioSpy(page);
      await page.route(`${HF_PREFIX}**`, async (route) => {
        if (blockNetwork) {
          abortedOfflineRequests++;
          await route.abort("internetdisconnected");
          return;
        }
        const url = route.request().url();
        const rel = url.slice(HF_PREFIX.length).split("?")[0];
        const localPath = resolveContainedCachePath(rel);
        if (localPath && existsSync(localPath)) {
          await route.fulfill({
            status: 302,
            headers: {
              location: `${cacheServerBaseUrl}${rel}`,
              "access-control-allow-origin": "*",
              "access-control-allow-private-network": "true",
              "cross-origin-resource-policy": "cross-origin",
            },
          });
          return;
        }
        await route.continue();
      });

      await page.goto("/");
      await expect(page.getByTestId("mobile-bottom-bar")).toBeVisible();
      await expect(page.getByTestId("mobile-speak-btn")).toContainText("Speak");
      expect(await page.locator("body").innerText()).not.toMatch(
        /Downloading|92 MB|326 MB|Load \(|WebGPU|Local CPU fallback/i
      );

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);

      // Edit text while offline -> silent warmup attempts once, aborts, swallows error, and does NOT re-fire on further edits
      await page.getByTestId("text-editor").fill("Mobile Safari and Chrome play smooth continuous speech.");
      await expect.poll(() => abortedOfflineRequests, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
      const abortsAfterFirstEdit = abortedOfflineRequests;
      await page.getByTestId("text-editor").fill("Mobile Safari and Chrome play smooth continuous speech!");
      await expect(page.getByTestId("mobile-inline-error")).toHaveCount(0);
      expect(abortedOfflineRequests).toBe(abortsAfterFirstEdit);

      // Tapping Speak while offline shows friendly error + Retry in the mobile bottom bar
      await page.getByTestId("mobile-speak-btn").click();
      await expect(page.getByTestId("mobile-inline-error")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("mobile-inline-error")).not.toContainText(/HTTP|huggingface|onnx/i);

      // Recover via inline mobile Retry button -> automatically speaks real audio!
      blockNetwork = false;
      await page.getByTestId("mobile-retry-btn").click();
      await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("mobile-inline-error")).toHaveCount(0);

      await expect
        .poll(
          async () =>
            page.evaluate(
              () =>
                (window as unknown as { __audioSpy: { speechBuffers: Array<{ peak: number; rms: number }> } }).__audioSpy
                  .speechBuffers.length
            ),
          { timeout: 30_000 }
        )
        .toBeGreaterThanOrEqual(1);

      const mobileAudio = await page.evaluate(
        () =>
          (window as unknown as {
            __audioSpy: {
              ctxCount: number;
              ctxSampleRate: number;
              lastCtxState: string;
              speechBuffers: Array<{ length: number; sampleRate: number; peak: number; rms: number }>;
            };
          }).__audioSpy
      );
      console.log("[Mobile Audio Check]", mobileAudio);
      expect(mobileAudio.ctxCount).toBe(1);
      expect(mobileAudio.ctxSampleRate).not.toBe(24000);
      expect(mobileAudio.lastCtxState).toBe("running");
      expect(mobileAudio.speechBuffers[0].peak).toBeGreaterThan(0.15);
      expect(mobileAudio.speechBuffers[0].rms).toBeGreaterThan(0.02);

      // Pause -> Resume on mobile bottom bar
      await page.getByTestId("mobile-speak-btn").click();
      await expect(page.getByTestId("mobile-speak-btn")).toContainText("Resume");
      await page.getByTestId("mobile-speak-btn").click();
      await expect(page.getByTestId("mobile-speak-btn")).toContainText("Pause");

      // Open Controls sheet, change speed mid-playback (verifying new speech buffers schedule!), close with Escape
      const mobileBuffersBefore = await page.evaluate(
        () => (window as unknown as { __audioSpy: { speechBuffers: unknown[] } }).__audioSpy.speechBuffers.length
      );
      await page.getByTestId("mobile-controls-trigger").click();
      await expect(page.getByTestId("mobile-controls-sheet")).toBeVisible();
      await page.getByTestId("speed-1.25").click();
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (window as unknown as { __audioSpy: { speechBuffers: unknown[] } }).__audioSpy.speechBuffers.length
            ),
          { timeout: 30_000 }
        )
        .toBeGreaterThan(mobileBuffersBefore);
      await page.screenshot({ path: "test-results/mobile-sheet.png", fullPage: false });
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("mobile-controls-sheet")).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("surfaces friendly retryable error without synthetic fallback when offline, and recovers on Retry", async ({
    page,
  }) => {
    let blockNetwork = true;
    await page.route(`${HF_PREFIX}**`, async (route) => {
      if (blockNetwork) {
        await route.abort("internetdisconnected");
        return;
      }
      const url = route.request().url();
      const rel = url.slice(HF_PREFIX.length).split("?")[0];
      const localPath = resolveContainedCachePath(rel);
      if (localPath && existsSync(localPath)) {
        await route.fulfill({
          status: 302,
          headers: {
            location: `${cacheServerBaseUrl}${rel}`,
            "access-control-allow-origin": "*",
            "access-control-allow-private-network": "true",
            "cross-origin-resource-policy": "cross-origin",
          },
        });
        return;
      }
      await route.continue();
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("load-error")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("load-error")).not.toContainText(/HTTP|huggingface|onnx/i);

    blockNetwork = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("load-error")).toHaveCount(0);
  });
});
