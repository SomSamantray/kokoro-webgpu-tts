import { filterToKokoroVocab } from "./vocab";

/**
 * Strictly permissive (MIT) rule-based Hindi Devanagari-to-IPA G2P engine
 * with linguistic schwa-deletion rules targeting Kokoro-82M's 178-token IPA vocab.
 */

const INDEPENDENT_VOWELS: Record<string, string> = {
  अ: "ə",
  आ: "ɑː",
  इ: "ɪ",
  ई: "iː",
  उ: "ʊ",
  ऊ: "uː",
  ऋ: "ɾɪ",
  ए: "eː",
  ऐ: "ɛː",
  ओ: "oː",
  औ: "ɔː",
  ऑ: "ɔ",
};

const MATRAS: Record<string, string> = {
  "ा": "ɑː",
  "ि": "ɪ",
  "ी": "iː",
  "ु": "ʊ",
  "ू": "uː",
  "ृ": "ɾɪ",
  "े": "eː",
  "ै": "ɛː",
  "ो": "oː",
  "ौ": "ɔː",
  "ॉ": "ɔ",
  "ॅ": "æ",
};

const CONSONANTS: Record<string, string> = {
  क: "k",
  ख: "kʰ",
  ग: "ɡ",
  घ: "ɡʰ",
  ङ: "ŋ",
  च: "ʧ",
  छ: "ʧʰ",
  ज: "ʤ",
  झ: "ʤʰ",
  ञ: "ɲ",
  ट: "ʈ",
  ठ: "ʈʰ",
  ड: "ɖ",
  ढ: "ɖʰ",
  ण: "ɳ",
  त: "t",
  थ: "tʰ",
  द: "d",
  ध: "dʰ",
  न: "n",
  प: "p",
  फ: "pʰ",
  ब: "b",
  भ: "bʰ",
  म: "m",
  य: "j",
  र: "ɾ",
  ल: "l",
  व: "ʋ",
  श: "ʃ",
  ष: "ʂ",
  स: "s",
  ह: "h",
};

const NUKTA_CONSONANTS: Record<string, string> = {
  क: "q",
  ख: "x",
  ग: "ɣ",
  ज: "z",
  ड: "ɽ",
  ढ: "ɽʰ",
  फ: "f",
};

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "ʃuːnjə",
  "१": "eːk",
  "२": "doː",
  "३": "tiːn",
  "४": "ʧɑːɾ",
  "५": "pɑːnʧ",
  "६": "ʧʰɛː",
  "७": "sɑːt",
  "८": "ɑːʈʰ",
  "९": "nɔː",
};

const HALANT = "्";
const NUKTA = "़";
const ANUSVARA = "ं";
const CHANDRABINDU = "ँ";
const VISARGA = "ः";

interface SyllableUnit {
  consonant: string;
  vowel: string;
  isInherentSchwa: boolean;
  followedByHalant: boolean;
  nasal: string;
}

function homorganicNasal(nextConsonant: string | undefined): string {
  if (!nextConsonant) return "n";
  if (nextConsonant.startsWith("k") || nextConsonant.startsWith("ɡ")) return "ŋ";
  if (nextConsonant.startsWith("ʧ") || nextConsonant.startsWith("ʤ")) return "ɲ";
  if (nextConsonant.startsWith("ʈ") || nextConsonant.startsWith("ɖ")) return "ɳ";
  if (nextConsonant.startsWith("p") || nextConsonant.startsWith("b") || nextConsonant.startsWith("m")) return "m";
  return "n";
}

function convertDevanagariWord(word: string): string {
  const chars = Array.from(word);
  const units: SyllableUnit[] = [];
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];

    if (DEVANAGARI_DIGITS[ch]) {
      units.push({
        consonant: DEVANAGARI_DIGITS[ch],
        vowel: "",
        isInherentSchwa: false,
        followedByHalant: false,
        nasal: "",
      });
      i++;
      continue;
    }

    if (INDEPENDENT_VOWELS[ch]) {
      let nasal = "";
      if (chars[i + 1] === ANUSVARA) {
        nasal = "n";
        i++;
      } else if (chars[i + 1] === CHANDRABINDU) {
        nasal = "\u0303";
        i++;
      } else if (chars[i + 1] === VISARGA) {
        nasal = "h";
        i++;
      }
      units.push({
        consonant: "",
        vowel: INDEPENDENT_VOWELS[ch],
        isInherentSchwa: false,
        followedByHalant: false,
        nasal,
      });
      i++;
      continue;
    }

    if (CONSONANTS[ch]) {
      let base = CONSONANTS[ch];
      if (chars[i + 1] === NUKTA && NUKTA_CONSONANTS[ch]) {
        base = NUKTA_CONSONANTS[ch];
        i++;
      }

      const next = chars[i + 1];
      if (next === HALANT) {
        units.push({
          consonant: base,
          vowel: "",
          isInherentSchwa: false,
          followedByHalant: true,
          nasal: "",
        });
        i += 2;
        continue;
      }

      let vowel = "ə";
      let isInherentSchwa = true;
      if (next && MATRAS[next]) {
        vowel = MATRAS[next];
        isInherentSchwa = false;
        i++;
      }

      let nasal = "";
      const mod = chars[i + 1];
      if (mod === ANUSVARA) {
        nasal = "ANUSVARA";
        i++;
      } else if (mod === CHANDRABINDU) {
        nasal = "\u0303";
        i++;
      } else if (mod === VISARGA) {
        nasal = "h";
        i++;
      }

      units.push({
        consonant: base,
        vowel,
        isInherentSchwa,
        followedByHalant: false,
        nasal,
      });
      i++;
      continue;
    }

    i++;
  }

  // Apply linguistic Hindi schwa-deletion rules:
  // 1. Delete word-final inherent schwa when word has >= 2 units and previous unit was not a halant cluster.
  if (units.length >= 2) {
    const last = units[units.length - 1];
    const prev = units[units.length - 2];
    if (last.isInherentSchwa && !last.nasal && !prev.followedByHalant) {
      last.vowel = "";
      last.isInherentSchwa = false;
    }
  }

  // 2. Medial schwa syncope: delete inherent schwa in a medial CV syllable
  //    preceded by a full vowel and followed by a CV syllable with a full vowel.
  for (let u = 1; u < units.length - 1; u++) {
    const cur = units[u];
    const prev = units[u - 1];
    const next = units[u + 1];
    if (
      cur.isInherentSchwa &&
      !cur.nasal &&
      !prev.followedByHalant &&
      prev.vowel !== "" &&
      next.consonant !== "" &&
      next.vowel !== ""
    ) {
      cur.vowel = "";
      cur.isInherentSchwa = false;
    }
  }

  // Resolve anusvara to homorganic nasal based on following consonant
  let ipa = "";
  for (let u = 0; u < units.length; u++) {
    const cur = units[u];
    const nextCons = units[u + 1]?.consonant;
    const nasalStr = cur.nasal === "ANUSVARA" ? homorganicNasal(nextCons) : cur.nasal;
    ipa += cur.consonant + cur.vowel + nasalStr;
  }

  return ipa;
}

export function phonemizeHindi(text: string): string {
  const normalized = text
    .replace(/।/g, ".")
    .replace(/॥/g, ".")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');

  const tokens = normalized.match(/[\u0900-\u097F]+|[0-9]+|[,.;:!?—…()"]/g) ?? [];
  const parts: string[] = [];

  for (const tok of tokens) {
    if (/^[,.;:!?—…()"]$/.test(tok)) {
      if (parts.length > 0) {
        parts[parts.length - 1] += tok;
      } else {
        parts.push(tok);
      }
      continue;
    }
    if (/^[0-9]+$/.test(tok)) {
      const digits = tok
        .split("")
        .map((d) => DEVANAGARI_DIGITS[String.fromCharCode(0x0966 + Number(d))] ?? "")
        .filter(Boolean)
        .join(" ");
      if (digits) parts.push(digits);
      continue;
    }
    const wordIpa = convertDevanagariWord(tok);
    if (wordIpa) parts.push(wordIpa);
  }

  return filterToKokoroVocab(parts.join(" "));
}
