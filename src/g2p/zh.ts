import { filterToKokoroVocab } from "./vocab";

/**
 * Strictly permissive Mandarin Chinese G2P (Unicode Unihan + MIT pypinyin data format)
 * with 3rd-tone sandhi, yi/bu sandhi, and Kokoro-82M pitch-contour arrows:
 *   tone 1 -> →, tone 2 -> ↗, tone 3 -> ↓, tone 4 -> ↘, neutral -> ""
 */

const TONE_ARROWS: Record<number, string> = {
  1: "→",
  2: "↗",
  3: "↓",
  4: "↘",
  5: "",
};

const PINYIN_INITIALS: [string, string][] = [
  ["zh", "ʈʂ"],
  ["ch", "ʈʂʰ"],
  ["sh", "ʂ"],
  ["b", "p"],
  ["p", "pʰ"],
  ["m", "m"],
  ["f", "f"],
  ["d", "t"],
  ["t", "tʰ"],
  ["n", "n"],
  ["l", "l"],
  ["g", "k"],
  ["k", "kʰ"],
  ["h", "x"],
  ["j", "ʨ"],
  ["q", "ʨʰ"],
  ["x", "ɕ"],
  ["z", "ʦ"],
  ["c", "ʦʰ"],
  ["s", "s"],
  ["r", "ɻ"],
  ["y", "j"],
  ["w", "w"],
];

const PINYIN_FINALS: Record<string, string> = {
  a: "a",
  o: "o",
  e: "ɤ",
  i: "i",
  u: "u",
  v: "y",
  ü: "y",
  ai: "aɪ",
  ei: "eɪ",
  ao: "aʊ",
  ou: "oʊ",
  an: "an",
  en: "ən",
  ang: "aŋ",
  eng: "əŋ",
  ong: "ʊŋ",
  er: "ɚ",
  ia: "ja",
  ie: "jɛ",
  iao: "jaʊ",
  iu: "joʊ",
  iou: "joʊ",
  ian: "jɛn",
  in: "in",
  iang: "jaŋ",
  ing: "iŋ",
  iong: "jʊŋ",
  ua: "wa",
  uo: "wo",
  uai: "waɪ",
  ui: "weɪ",
  uei: "weɪ",
  uan: "wan",
  un: "wən",
  uen: "wən",
  uang: "waŋ",
  ueng: "wəŋ",
  ve: "ɥɛ",
  üe: "ɥɛ",
  ue: "ɥɛ",
  van: "ɥɛn",
  üan: "ɥɛn",
  vn: "yn",
  ün: "yn",
};

/**
 * Curated built-in high-frequency Hanzi + common phrase pinyin lexicon
 * (supplemented by lazy-loaded Unihan + MIT pypinyin dictionary in OPFS).
 */
const BUILTIN_ZH_PHRASES: Record<string, string[]> = {
  你好: ["ni3", "hao3"],
  中国: ["zhong1", "guo2"],
  中文: ["zhong1", "wen2"],
  语音: ["yu3", "yin1"],
  合成: ["he2", "cheng2"],
  浏览器: ["liu2", "lan3", "qi4"],
  模型: ["mo2", "xing2"],
  本地: ["ben3", "di4"],
  运行: ["yun4", "xing2"],
  流畅: ["liu2", "chang4"],
  自然: ["zi4", "ran2"],
  世界: ["shi4", "jie4"],
  技术: ["ji4", "shu4"],
  设计: ["she4", "ji4"],
  快速: ["kuai4", "su4"],
  支持: ["zhi1", "chi2"],
  下载: ["xia4", "zai3"],
  播放: ["bo1", "fang4"],
  文本: ["wen2", "ben3"],
  声音: ["sheng1", "yin1"],
  没有: ["mei2", "you3"],
  可以: ["ke3", "yi3"],
  我们: ["wo3", "men5"],
  他们: ["ta1", "men5"],
  一起: ["yi1", "qi3"],
  不是: ["bu4", "shi4"],
  不错: ["bu4", "cuo4"],
  语言: ["yu3", "yan2"],
  电脑: ["dian4", "nao3"],
  手机: ["shou3", "ji1"],
};

const BUILTIN_ZH_CHARS: Record<string, string> = {
  的: "de5",
  一: "yi1",
  是: "shi4",
  不: "bu4",
  了: "le5",
  在: "zai4",
  人: "ren2",
  有: "you3",
  我: "wo3",
  他: "ta1",
  这: "zhe4",
  个: "ge4",
  们: "men5",
  中: "zhong1",
  来: "lai2",
  上: "shang4",
  大: "da4",
  为: "wei4",
  和: "he2",
  国: "guo2",
  地: "di4",
  到: "dao4",
  以: "yi3",
  说: "shuo1",
  时: "shi2",
  要: "yao4",
  就: "jiu4",
  出: "chu1",
  会: "hui4",
  可: "ke3",
  也: "ye3",
  你: "ni3",
  对: "dui4",
  生: "sheng1",
  能: "neng2",
  而: "er2",
  子: "zi3",
  那: "na4",
  得: "de5",
  于: "yu2",
  着: "zhe5",
  下: "xia4",
  自: "zi4",
  之: "zhi1",
  年: "nian2",
  过: "guo4",
  发: "fa1",
  后: "hou4",
  作: "zuo4",
  里: "li3",
  用: "yong4",
  道: "dao4",
  行: "xing2",
  所: "suo3",
  然: "ran2",
  家: "jia1",
  种: "zhong3",
  事: "shi4",
  成: "cheng2",
  方: "fang1",
  多: "duo1",
  经: "jing1",
  么: "me5",
  去: "qu4",
  法: "fa3",
  学: "xue2",
  如: "ru2",
  都: "dou1",
  同: "tong2",
  现: "xian4",
  当: "dang1",
  没: "mei2",
  动: "dong4",
  面: "mian4",
  起: "qi3",
  看: "kan4",
  定: "ding4",
  天: "tian1",
  分: "fen1",
  还: "hai2",
  进: "jin4",
  好: "hao3",
  小: "xiao3",
  部: "bu4",
  其: "qi2",
  些: "xie1",
  主: "zhu3",
  样: "yang4",
  理: "li3",
  心: "xin1",
  她: "ta1",
  本: "ben3",
  前: "qian2",
  开: "kai1",
  但: "dan4",
  因: "yin1",
  只: "zhi3",
  从: "cong2",
  想: "xiang3",
  实: "shi2",
  日: "ri4",
  无: "wu2",
  高: "gao1",
  新: "xin1",
  文: "wen2",
  字: "zi4",
  声: "sheng1",
  音: "yin1",
  语: "yu3",
  言: "yan2",
  流: "liu2",
  畅: "chang4",
  快: "kuai4",
  速: "su4",
  清: "qing1",
  晰: "xi1",
  听: "ting1",
  读: "du2",
  写: "xie3",
  点: "dian3",
  击: "ji1",
  按: "an4",
  钮: "niu3",
  秒: "miao3",
  内: "nei4",
  零: "ling2",
  二: "er4",
  三: "san1",
  四: "si4",
  五: "wu3",
  六: "liu4",
  七: "qi1",
  八: "ba1",
  九: "jiu3",
  十: "shi2",
  百: "bai3",
  千: "qian1",
  万: "wan4",
};

interface PinyinSyllable {
  char: string;
  base: string;
  tone: number;
}

function parseSyllable(char: string, raw: string): PinyinSyllable {
  const m = raw.toLowerCase().match(/^([a-züv]+)([1-5])?$/);
  if (!m) return { char, base: raw.toLowerCase(), tone: 5 };
  return { char, base: m[1], tone: m[2] ? Number(m[2]) : 5 };
}

function applyToneSandhi(syllables: PinyinSyllable[]): PinyinSyllable[] {
  const out = syllables.map((s) => ({ ...s }));
  for (let i = 0; i < out.length - 1; i++) {
    const cur = out[i];
    const next = out[i + 1];
    // 不 (bu4) before tone 4 becomes bu2
    if (cur.char === "不" && cur.tone === 4 && next.tone === 4) {
      cur.tone = 2;
    }
    // 一 (yi1) before tone 4 becomes yi2; before tone 1/2/3 becomes yi4
    if (cur.char === "一" && cur.tone === 1) {
      cur.tone = next.tone === 4 ? 2 : next.tone >= 1 && next.tone <= 3 ? 4 : 1;
    }
    // 3rd tone sandhi: 3 + 3 -> 2 + 3
    if (cur.tone === 3 && next.tone === 3) {
      cur.tone = 2;
    }
  }
  return out;
}

export function pinyinSyllableToKokoroIpa(base: string, tone: number): string {
  let initial = "";
  let final = base;

  for (const [pyInit, ipaInit] of PINYIN_INITIALS) {
    if (base.startsWith(pyInit)) {
      initial = ipaInit;
      final = base.slice(pyInit.length);
      break;
    }
  }

  // Handle j/q/x/y + u -> ü
  if ((initial === "ʨ" || initial === "ʨʰ" || initial === "ɕ" || initial === "j") && final.startsWith("u")) {
    final = `ü${final.slice(1)}`;
  }

  // Apical vowel after z/c/s/zh/ch/sh/r
  let finalIpa = "";
  if (final === "i" && ["ʦ", "ʦʰ", "s", "ʈʂ", "ʈʂʰ", "ʂ", "ɻ"].includes(initial)) {
    finalIpa = "ɨ";
  } else if (final === "" && initial === "j") {
    finalIpa = "i";
  } else if (final === "" && initial === "w") {
    finalIpa = "u";
  } else {
    finalIpa = PINYIN_FINALS[final] ?? final;
  }

  // Avoid duplicate j+j or w+w
  if (initial === "j" && (finalIpa.startsWith("i") || finalIpa.startsWith("j") || finalIpa.startsWith("y"))) {
    initial = "";
  }
  if (initial === "w" && (finalIpa.startsWith("u") || finalIpa.startsWith("w"))) {
    initial = "";
  }

  return `${initial}${finalIpa}${TONE_ARROWS[tone] ?? ""}`;
}

export function phonemizeMandarin(
  text: string,
  externalDict?: ReadonlyMap<string, string>
): string {
  const normalized = text
    .replace(/。/g, ".")
    .replace(/，|、/g, ",")
    .replace(/！/g, "!")
    .replace(/？/g, "?")
    .replace(/；/g, ";")
    .replace(/：/g, ":")
    .replace(/[“”「」『』]/g, '"');

  const chars = Array.from(normalized);
  const outParts: string[] = [];
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];
    if (/^[,.;:!?—…()"]$/.test(ch)) {
      if (outParts.length > 0) {
        outParts[outParts.length - 1] += ch;
      } else {
        outParts.push(ch);
      }
      i++;
      continue;
    }

    if (/[\u4e00-\u9fff]/.test(ch)) {
      // Collect contiguous CJK run for phrase lookup and tone sandhi
      const runChars: string[] = [];
      while (i < chars.length && /[\u4e00-\u9fff]/.test(chars[i])) {
        runChars.push(chars[i]);
        i++;
      }

      const syllables: PinyinSyllable[] = [];
      let r = 0;
      while (r < runChars.length) {
        let matched = false;
        for (const span of [3, 2]) {
          if (r + span <= runChars.length) {
            const phrase = runChars.slice(r, r + span).join("");
            const builtIn = BUILTIN_ZH_PHRASES[phrase];
            const extPhrase = externalDict?.get(phrase);
            if (extPhrase) {
              const segs = extPhrase.split(" ");
              for (let k = 0; k < span; k++) {
                syllables.push(parseSyllable(runChars[r + k], segs[k] ?? "de5"));
              }
              r += span;
              matched = true;
              break;
            }
            if (builtIn) {
              for (let k = 0; k < span; k++) {
                syllables.push(parseSyllable(runChars[r + k], builtIn[k]));
              }
              r += span;
              matched = true;
              break;
            }
          }
        }
        if (!matched) {
          const single = runChars[r];
          const py = externalDict?.get(single) ?? BUILTIN_ZH_CHARS[single] ?? "a1";
          syllables.push(parseSyllable(single, py));
          r++;
        }
      }

      const sandhi = applyToneSandhi(syllables);
      const ipaRun = sandhi.map((s) => pinyinSyllableToKokoroIpa(s.base, s.tone)).join(" ");
      if (ipaRun) outParts.push(ipaRun);
      continue;
    }

    i++;
  }

  return filterToKokoroVocab(outParts.join(" "));
}
