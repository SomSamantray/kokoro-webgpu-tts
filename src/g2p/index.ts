import { phonemizeEnglish } from "./en";
import { phonemizeHindi } from "./hi";
import { phonemizeMandarin } from "./zh";
import { encodePhonemes, type LanguageCode, type PrimaryLanguage } from "./vocab";

export interface DictCache {
  get(key: string): Promise<Uint8Array | null>;
  set(key: string, data: Uint8Array): Promise<void>;
}

export class MemoryDictCache implements DictCache {
  private readonly store = new Map<string, Uint8Array>();

  async get(key: string): Promise<Uint8Array | null> {
    return this.store.get(key) ?? null;
  }

  async set(key: string, data: Uint8Array): Promise<void> {
    this.store.set(key, data);
  }
}

export function primaryLanguageOf(lang: LanguageCode): PrimaryLanguage {
  if (lang === "en-us" || lang === "en-gb") return "en";
  return lang;
}

export function parseCompactTsvDict(bytes: Uint8Array): Map<string, string> {
  const text = new TextDecoder().decode(bytes);
  const map = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const tab = line.indexOf("\t");
    if (tab <= 0) continue;
    map.set(line.slice(0, tab), line.slice(tab + 1).trim());
  }
  return map;
}

export class BrowserG2PManager {
  private readonly dicts = new Map<PrimaryLanguage, Map<string, string>>();
  private readonly cache: DictCache;

  constructor(cache: DictCache = new MemoryDictCache()) {
    this.cache = cache;
  }

  hasLoadedExternalDict(lang: PrimaryLanguage): boolean {
    return this.dicts.has(lang);
  }

  /**
   * Lazily fetches and caches an optional external permissive dictionary pack
   * for English (CMUdict) or Mandarin (Unihan/pypinyin). Hindi uses compact
   * built-in Devanagari rules and requires zero external dictionary download.
   */
  async loadLanguagePack(
    lang: PrimaryLanguage,
    url: string | null,
    fetcher: typeof fetch = fetch
  ): Promise<void> {
    if (lang === "hi" || !url) return;
    if (this.dicts.has(lang)) return;

    const cacheKey = `g2p_${lang}_v1`;
    const cached = await this.cache.get(cacheKey);
    if (cached) {
      this.dicts.set(lang, parseCompactTsvDict(cached));
      return;
    }

    const res = await fetcher(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${lang} G2P dictionary (${res.status})`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const parsed = parseCompactTsvDict(bytes);
    await this.cache.set(cacheKey, bytes);
    this.dicts.set(lang, parsed);
  }

  phonemize(text: string, lang: LanguageCode): string {
    if (lang === "en-us") {
      return phonemizeEnglish(text, false, this.dicts.get("en"));
    }
    if (lang === "en-gb") {
      return phonemizeEnglish(text, true, this.dicts.get("en"));
    }
    if (lang === "hi") {
      return phonemizeHindi(text);
    }
    return phonemizeMandarin(text, this.dicts.get("zh"));
  }

  tokenize(text: string, lang: LanguageCode): { phonemes: string; tokenIds: Int32Array } {
    const phonemes = this.phonemize(text, lang);
    const tokenIds = encodePhonemes(phonemes);
    return { phonemes, tokenIds };
  }
}
