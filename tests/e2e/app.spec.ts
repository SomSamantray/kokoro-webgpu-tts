import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.describe("Kokoro WebGPU TTS — End-to-End Flows", () => {
  test("cold start requires explicit consent (~110 MB), streams in Listen mode, jumps paragraphs, and exports valid WAV", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    const modelRequests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes(".koko")) modelRequests.push(req.url());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    // Cold start: zero .koko download before click; consent CTA discloses ~110 MB
    await expect(page.getByTestId("load-engine-btn")).toContainText("~110 MB");
    expect(modelRequests).toHaveLength(0);

    // Starter passage is pre-populated and editable
    const editor = page.getByTestId("text-editor");
    await expect(editor).toBeVisible();
    await expect(page.getByTestId("word-count")).toContainText("/ 10,000 words");

    // Capture desktop idle screenshot
    await page.screenshot({ path: "test-results/desktop-idle.png", fullPage: false });

    // Load engine on explicit user click
    await page.getByTestId("load-engine-btn").click();
    await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 15_000 });

    // Click Speak -> enters Listen mode with highlighted active clause
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("listen-canvas")).toBeVisible();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 10_000 });

    // Jump directly to paragraph 2 (3rd paragraph)
    await page.getByTestId("paragraph-2").click();
    await expect(page.getByTestId("paragraph-2")).toHaveAttribute("aria-current", "true", {
      timeout: 10_000,
    });

    // Expand Engine Details disclosure and verify live telemetry (including real WebGPU or CPU tier)
    await page.getByTestId("engine-details-toggle").click();
    const details = page.getByTestId("engine-details-panel");
    await expect(details).toBeVisible();
    await expect(details).toContainText(/webgpu-f16|webgpu-f32|wasm-simd/);
    await expect(details).toContainText("ms");

    // Capture desktop listening screenshot
    await page.screenshot({ path: "test-results/desktop-listening.png", fullPage: false });

    // Download complete WAV recording (backfills skipped clauses if needed)
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("download-btn").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^kokoro-en-af_heart\.wav$/);
    const dlPath = await download.path();
    expect(dlPath).toBeTruthy();
    const wavBytes = await readFile(dlPath!);
    expect(wavBytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wavBytes.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(wavBytes.readUInt32LE(24)).toBe(24000);
    expect(wavBytes.length).toBeGreaterThan(44);

    // Switch back to Edit mode pauses playback cleanly
    await page.getByRole("tab", { name: "Edit" }).click();
    await expect(page.getByTestId("text-editor")).toBeVisible();

    // Warm reload hydrates automatically from OPFS without clicking Load again
    await page.reload();
    await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 15_000 });
    expect(pageErrors).toEqual([]);
  });

  test("switches cleanly across English, Hindi, and Mandarin voices and adjusts pace mid-playback", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByTestId("load-engine-btn").click();
    await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 15_000 });

    // Switch to Hindi
    await page.getByTestId("lang-hi").click();
    await expect(page.getByTestId("voice-select")).toContainText("Ananya");
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 10_000 });

    // Mid-playback pace adjustment keeps Listen mode active
    await page.getByTestId("speed-1.25").click();
    await expect(page.getByTestId("listen-canvas")).toBeVisible();

    // Switch to Mandarin
    await page.getByTestId("lang-zh").click();
    await expect(page.getByTestId("voice-select")).toContainText("Xiaobei");
    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 10_000 });
  });

  test("enforces 10,000-word limit on both English and space-free Mandarin Chinese", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByTestId("load-engine-btn").click();
    await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 15_000 });

    // English over limit (10,200 words)
    const enOver = Array.from({ length: 10_200 }, () => "speech").join(" ");
    await page.getByTestId("text-editor").fill(enOver);
    await expect(page.getByTestId("word-limit-alert")).toBeVisible();
    await expect(page.getByTestId("speak-btn")).toBeDisabled();

    // Space-free Mandarin over limit (~10,500 two-char words, zero spaces)
    await page.getByTestId("lang-zh").click();
    const zhOver = "中国语音".repeat(5_250);
    await page.getByTestId("text-editor").fill(zhOver);
    await expect(page.getByTestId("word-limit-alert")).toBeVisible();
    await expect(page.getByTestId("speak-btn")).toBeDisabled();
  });

  test("falls back gracefully to Local CPU fallback when WebGPU is unavailable", async ({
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
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/");
      await expect(page.getByTestId("execution-footer")).toContainText("Local CPU fallback");

      await page.getByTestId("load-engine-btn").click();
      await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 15_000 });
      await page.getByTestId("speak-btn").click();
      await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 10_000 });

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

    await page.route(/\/assets\/worker-.*\.js$/, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      const patch = `if (self.navigator && self.navigator.storage) { self.navigator.storage.getDirectory = async () => { throw new DOMException("Private browsing restricts OPFS", "SecurityError"); }; }\n`;
      await route.fulfill({
        status: response.status(),
        headers: response.headers(),
        body: patch + body,
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("opfs-degraded-note")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("download-btn")).toBeDisabled();

    await page.getByTestId("load-engine-btn").click();
    await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("download-btn")).toBeDisabled();

    await page.getByTestId("speak-btn").click();
    await expect(page.getByTestId("active-clause")).toBeVisible({ timeout: 10_000 });
    expect(pageErrors).toEqual([]);
  });

  test("downloads a valid WAV even when Download Audio is clicked before Speak", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByTestId("load-engine-btn").click();
    await expect(page.getByTestId("speak-btn")).toBeVisible({ timeout: 15_000 });

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("download-btn").click();
    const download = await downloadPromise;
    const dlPath = await download.path();
    expect(dlPath).toBeTruthy();
    const wavBytes = await readFile(dlPath!);
    expect(wavBytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wavBytes.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(wavBytes.length).toBeGreaterThan(44);
    expect(pageErrors).toEqual([]);
  });

  test("collapses cleanly to fixed mobile bottom bar and slide-up Controls sheet at 390x844", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    await expect(page.getByTestId("mobile-bottom-bar")).toBeVisible();
    await expect(page.getByTestId("mobile-load-btn")).toBeVisible();

    // Zero horizontal overflow on mobile
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);

    // Open Controls bottom sheet
    await page.getByTestId("mobile-controls-trigger").click();
    await expect(page.getByTestId("mobile-controls-sheet")).toBeVisible();
    await page.screenshot({ path: "test-results/mobile-sheet.png", fullPage: false });
  });
});
