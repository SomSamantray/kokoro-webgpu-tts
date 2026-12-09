import { describe, expect, it } from "vitest";
import { BrowserG2PManager, MemoryDictCache } from "../src/g2p";
import { normalizeEnglishText } from "../src/g2p/en";
import { countWords, estimateDurationSeconds, MAX_WORD_LIMIT, splitIntoClauses } from "../src/g2p/segmenter";
import { allTokensInVocab, MAX_PHONEME_TOKENS } from "../src/g2p/vocab";

function levenshtein(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function phonemeErrorRate(hyp: string, ref: string): number {
  const h = Array.from(hyp.replace(/\s+/g, ""));
  const r = Array.from(ref.replace(/\s+/g, ""));
  return r.length === 0 ? 0 : levenshtein(h, r) / r.length;
}

describe("Permissive browser-side G2P (EN / HI / ZH)", () => {
  it("emits strictly valid Kokoro 178-token vocabulary across English, Hindi, and Mandarin", () => {
    const g2p = new BrowserG2PManager();
    const cases: Array<["en-us" | "en-gb" | "hi" | "zh", string]> = [
      ["en-us", "Hello world! Today is 2026, at 3:05, and it costs $42.50 on WebGPU."],
      ["en-gb", "Better audio quality runs smoothly in the browser without cloud servers."],
      ["hi", "नमस्ते दुनिया। यह मॉडल ब्राउज़र में बहुत तेज़ और साफ़ चलता है।"],
      ["zh", "你好世界！这个语音模型在浏览器本地运行流畅自然。"],
    ];

    for (const [lang, text] of cases) {
      const { phonemes, tokenIds } = g2p.tokenize(text, lang);
      expect(phonemes.length).toBeGreaterThan(4);
      expect(allTokensInVocab(phonemes)).toBe(true);
      expect(tokenIds[0]).toBe(0);
      expect(tokenIds[tokenIds.length - 1]).toBe(0);
      expect(tokenIds.length).toBeGreaterThan(4);
      expect(tokenIds.length).toBeLessThanOrEqual(MAX_PHONEME_TOKENS + 2);
    }
  });

  it("meets golden Kokoro-v1.0 PER accuracy gates for English, Hindi schwa deletion, and Mandarin tone sandhi", () => {
    const g2p = new BrowserG2PManager();

    // English US Misaki diphthongs (A/I/O/W/Y/T) + OOV rules (<= 5% PER)
    const enHyp = g2p.phonemize("Good design makes audio play smoothly in the browser.", "en-us");
    const enRef = "ɡˈʊd dɪzˈIn mˈAks ˈɔdiO plˈA smˈuðli ɪn ðə bɹˈWzɚ.";
    expect(phonemeErrorRate(enHyp, enRef)).toBeLessThanOrEqual(0.05);
    expect(enHyp).toContain("I");
    expect(enHyp).toContain("A");
    expect(enHyp).toContain("O");

    // British English adapts O -> Q and T -> t
    const enGb = g2p.phonemize("Better audio runs locally.", "en-gb");
    expect(enGb).toContain("Q");
    expect(enGb).not.toContain("T");

    const hiHyp = g2p.phonemize("कमल नमस्ते भारत कमरा चलता", "hi");
    const hiRef = "kəməl nəməsteː bʰɑːɾət kəmɾɑː ʧəltɑː";
    expect(phonemeErrorRate(hiHyp, hiRef)).toBeLessThanOrEqual(0.10);
    expect(hiHyp.endsWith("ə")).toBe(false);
    expect(g2p.phonemize("कमरा", "hi")).toBe("kəmɾɑː");

    expect(normalizeEnglishText("$1,250.50 in 2000 at 3.14%")).toContain("one thousand two hundred fifty dollars and fifty cents");
    expect(normalizeEnglishText("Year 2000")).toContain("two thousand");
    expect(normalizeEnglishText("Value 3.14")).toContain("three point one four");

    const zhHyp = g2p.phonemize("你好不是中国", "zh");
    const zhRef = "ni↗ xaʊ↓ pu↗ ʂɨ↘ ʈʂʊŋ→ kwo↗";
    expect(phonemeErrorRate(zhHyp, zhRef)).toBeLessThanOrEqual(0.08);
    expect(zhHyp).toContain("↗");
    expect(zhHyp).toContain("↓");
    expect(zhHyp).toContain("↘");
    expect(zhHyp).toContain("→");
  });

  it("lazily caches external dicts via injected DictCache and isolates fetch failures", async () => {
    const cache = new MemoryDictCache();
    const g2p = new BrowserG2PManager(cache);
    const tsv = new TextEncoder().encode("customword\tkˈʌstəmwɜɹd\n");

    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount++;
      return new Response(tsv, { status: 200 });
    }) as unknown as typeof fetch;

    await g2p.loadLanguagePack("en", "https://example.test/en.tsv", mockFetch);
    expect(fetchCount).toBe(1);
    expect(g2p.phonemize("customword", "en-us")).toBe("kˈʌstəmwɜɹd");

    // Second manager sharing cache skips network completely
    const g2pWarm = new BrowserG2PManager(cache);
    await g2pWarm.loadLanguagePack("en", "https://example.test/en.tsv", mockFetch);
    expect(fetchCount).toBe(1);

    // Failed fetch for Mandarin rejects cleanly without corrupting English cache
    const failFetch = (async () => new Response("Not Found", { status: 404 })) as unknown as typeof fetch;
    await expect(g2pWarm.loadLanguagePack("zh", "https://example.test/zh.tsv", failFetch)).rejects.toThrow(/404/);
    expect(g2pWarm.phonemize("customword", "en-us")).toBe("kˈʌstəmwɜɹd");
  });
});

describe("Locale-aware word counting, duration estimation, and adaptive clause splitting", () => {
  it("enforces the 10,000-word limit consistently across English and space-free Mandarin", () => {
    const enOver = Array.from({ length: 11_500 }, () => "hello").join(" ");
    expect(countWords(enOver, "en")).toBe(11_500);
    expect(countWords(enOver, "en")).toBeGreaterThan(MAX_WORD_LIMIT);

    // Space-free Mandarin passage (~11,500 two-character words = 23,000 chars, zero spaces)
    const zhOver = "中国语音".repeat(5_750);
    const zhCount = countWords(zhOver, "zh");
    expect(zhCount).toBeGreaterThan(MAX_WORD_LIMIT);

    const enOk = Array.from({ length: 10_000 }, () => "word").join(" ");
    expect(countWords(enOk, "en")).toBe(10_000);
    expect(estimateDurationSeconds(10_000, "en", 1.0)).toBeGreaterThan(3000);
  });

  it("splits long punctuation-free paragraphs into short opening and bounded steady clauses", () => {
    const g2p = new BrowserG2PManager();
    const longNoPunct = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
    const clauses = splitIntoClauses(longNoPunct, "en", { openingMaxChars: 50, steadyMaxChars: 120 });
    expect(clauses.length).toBeGreaterThan(4);
    expect(clauses[0].text.length).toBeLessThanOrEqual(50);
    for (let i = 1; i < clauses.length; i++) {
      expect(clauses[i].text.length).toBeLessThanOrEqual(120);
      const rawPhonemes = g2p.phonemize(clauses[i].text, "en-us");
      expect(Array.from(rawPhonemes).length).toBeGreaterThan(0);
      expect(Array.from(rawPhonemes).length).toBeLessThanOrEqual(MAX_PHONEME_TOKENS);
    }

    const zhLong = "这个语音模型在浏览器本地运行非常流畅自然".repeat(12);
    const zhClauses = splitIntoClauses(zhLong, "zh", { openingMaxChars: 58, steadyMaxChars: 165 });
    expect(zhClauses[0].text.length).toBeLessThanOrEqual(60);
    for (const c of zhClauses) {
      expect(Array.from(g2p.phonemize(c.text, "zh")).length).toBeLessThanOrEqual(MAX_PHONEME_TOKENS);
    }
  });

  it("never splits inside formatted numbers (10,000 / 3.14 / $49.99) or abbreviations (Dr. Smith) and keeps full sentences intact", () => {
    const sample =
      "Dr. Smith tested 10,000 words at 3.14 seconds per page for $1,250.50 in the U.S.A. today. " +
      "Paste any article, book chapter, or study notes up to 10,000 words here and press Speak immediately.\n\n" +
      "Second paragraph starts cleanly.";
    const clauses = splitIntoClauses(sample, "en");

    // 10,000, $1,250.50, 3.14, Dr. Smith, and U.S.A. must stay intact inside their full sentences
    expect(clauses.some((c) => c.text.includes("Dr. Smith tested 10,000 words at 3.14"))).toBe(true);
    expect(clauses.some((c) => c.text.includes("up to 10,000 words here"))).toBe(true);
    expect(clauses.some((c) => c.text.endsWith("10,") || c.text.startsWith("000"))).toBe(false);

    // Every clause's offsets must slice the original text verbatim for ReadingCanvas highlighting
    for (const c of clauses) {
      expect(sample.slice(c.startOffset, c.endOffset)).toBe(c.text);
    }

    // Mega run-on sentence (>280 chars) splits on clause comma+space, never inside 10,000
    const megaRunOn =
      "When you paste a remarkably long continuous sentence covering 10,000 words of technical documentation, " +
      "scientific literature, historical narratives, and detailed financial reports totaling $2,500,000 across " +
      "multiple departments, the segmenter balances the split cleanly on natural phrase punctuation rather than " +
      "ever cutting inside a number like 10,000 or breaking mid-word.";
    const megaClauses = splitIntoClauses(megaRunOn, "en");
    expect(megaClauses.length).toBeGreaterThanOrEqual(2);
    for (const c of megaClauses) {
      expect(c.text).not.toMatch(/10,$/);
      expect(c.text).not.toMatch(/^000/);
      expect(megaRunOn.slice(c.startOffset, c.endOffset)).toBe(c.text);
    }
  });
});
