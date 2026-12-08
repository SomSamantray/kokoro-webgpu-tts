import { describe, expect, it } from "vitest";
import { BrowserG2PManager, MemoryDictCache } from "../src/g2p";
import { countWords, estimateDurationSeconds, MAX_WORD_LIMIT, splitIntoClauses } from "../src/g2p/segmenter";
import { allTokensInVocab, encodePhonemes, MAX_PHONEME_TOKENS } from "../src/g2p/vocab";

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

    // Hindi Devanagari with word-final and medial schwa deletion (<= 10% PER)
    // कमल (kamal -> kəməl), नमस्ते (namaste -> nəməsteː), भारत (bharat -> bʰɑːɾət)
    const hiHyp = g2p.phonemize("कमल नमस्ते भारत", "hi");
    const hiRef = "kəməl nəməsteː bʰɑːɾət";
    expect(phonemeErrorRate(hiHyp, hiRef)).toBeLessThanOrEqual(0.10);
    expect(hiHyp.endsWith("ə")).toBe(false); // word-final schwa deleted

    // Mandarin with 3rd-tone sandhi (你好: ni3+hao3 -> ni2+hao3) & 不 sandhi (不是: bu4+shi4 -> bu2+shi4) & contour arrows (<= 8% PER)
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
    const longNoPunct = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
    const clauses = splitIntoClauses(longNoPunct, "en", { openingMaxChars: 50, steadyMaxChars: 120 });
    expect(clauses.length).toBeGreaterThan(4);
    expect(clauses[0].text.length).toBeLessThanOrEqual(50);
    for (let i = 1; i < clauses.length; i++) {
      expect(clauses[i].text.length).toBeLessThanOrEqual(120);
      expect(encodePhonemes(clauses[i].text).length).toBeLessThanOrEqual(MAX_PHONEME_TOKENS + 2);
    }
  });
});
