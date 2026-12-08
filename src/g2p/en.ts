import { appendPunctuation, filterToKokoroVocab } from "./vocab";

/**
 * Strictly permissive English G2P producing Kokoro-82M / Misaki IPA tokens
 * (including Misaki compressed diphthongs A/I/O/W/Y/Q/T).
 */

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function intToWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const r = n % 10;
    return r === 0 ? TENS[t] : `${TENS[t]} ${ONES[r]}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const r = n % 100;
    return r === 0 ? `${ONES[h]} hundred` : `${ONES[h]} hundred ${intToWords(r)}`;
  }
  if (n < 1_000_000) {
    const k = Math.floor(n / 1000);
    const r = n % 1000;
    return r === 0 ? `${intToWords(k)} thousand` : `${intToWords(k)} thousand ${intToWords(r)}`;
  }
  return String(n).split("").map((d) => ONES[Number(d)] ?? d).join(" ");
}

export function normalizeEnglishText(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\bDr\./gi, "doctor")
    .replace(/\bMr\./gi, "mister")
    .replace(/\bMrs\./gi, "missus")
    .replace(/\bMs\./gi, "miz")
    .replace(/\bvs\./gi, "versus")
    .replace(/\betc\./gi, "et cetera")
    .replace(/\bWebGPU\b/g, "web G P U")
    .replace(/\bGPU\b/g, "G P U")
    .replace(/\bCPU\b/g, "C P U")
    .replace(/\bTTS\b/g, "T T S")
    .replace(/\bAI\b/g, "A I")
    .replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (_, n) => String(n).replace(/,/g, ""))
    .replace(/([$£])(\d+)(?:\.(\d{1,2}))?/g, (_, sym, whole, frac) => {
      const unit = sym === "$" ? "dollar" : "pound";
      const sub = sym === "$" ? "cent" : "pence";
      const w = Number(whole);
      const wPart = `${intToWords(w)} ${unit}${w === 1 ? "" : "s"}`;
      if (!frac) return wPart;
      const c = Number(frac.padEnd(2, "0"));
      return c === 0 ? wPart : `${wPart} and ${intToWords(c)} ${sub}${c === 1 || sub === "pence" ? "" : "s"}`;
    })
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, hStr, mStr) => {
      const h = Number(hStr);
      const m = Number(mStr);
      if (m === 0) return `${intToWords(h)} o'clock`;
      if (m < 10) return `${intToWords(h)} oh ${intToWords(m)}`;
      return `${intToWords(h)} ${intToWords(m)}`;
    })
    .replace(/\b(\d+)\.(\d+)\b/g, (_, a, b) => {
      const digits = String(b).split("").map((d) => ONES[Number(d)] ?? d).join(" ");
      return `${intToWords(Number(a))} point ${digits}`;
    })
    .replace(/\b(\d+)%/g, (_, n) => `${intToWords(Number(n))} percent`)
    .replace(/\b(1[1-9]|20)(\d{2})\b/g, (_, hi, lo) => {
      const loNum = Number(lo);
      if (hi === "20" && loNum === 0) return "two thousand";
      if (loNum === 0) return `${intToWords(Number(hi))} hundred`;
      if (loNum < 10) return `${intToWords(Number(hi))} oh ${intToWords(loNum)}`;
      return `${intToWords(Number(hi))} ${intToWords(loNum)}`;
    })
    .replace(/\b(\d+)\b/g, (_, n) => intToWords(Number(n)));
}

/**
 * Curated core English lexicon using Kokoro-82M Misaki IPA conventions:
 * A = eɪ, I = aɪ, O = oʊ (US) / Q = əʊ (GB), W = aʊ, Y = ɔɪ, T = ɾ (US flap)
 */
const BUILTIN_EN_LEXICON: Record<string, string> = {
  a: "ə",
  about: "əbˈWt",
  above: "əbˈʌv",
  across: "əkɹˈɔs",
  active: "ˈæktɪv",
  after: "ˈæftɚ",
  again: "əɡˈɛn",
  ahead: "əhˈɛd",
  all: "ˈɔl",
  almost: "ˈɔlmOst",
  aloud: "əlˈWd",
  already: "ɔlɹˈɛdi",
  also: "ˈɔlsO",
  always: "ˈɔlwAz",
  am: "ˈæm",
  an: "æn",
  and: "ænd",
  another: "ənˈʌðɚ",
  any: "ˈɛni",
  anything: "ˈɛniθɪŋ",
  app: "ˈæp",
  are: "ˈɑɹ",
  around: "əɹˈWnd",
  article: "ˈɑɹTɪkəl",
  as: "æz",
  at: "æt",
  audio: "ˈɔdiO",
  back: "bˈæk",
  be: "bi",
  because: "bɪkˈʌz",
  been: "bˈɪn",
  before: "bɪfˈɔɹ",
  begin: "bɪɡˈɪn",
  begins: "bɪɡˈɪnz",
  being: "bˈiɪŋ",
  below: "bɪlˈO",
  best: "bˈɛst",
  better: "bˈɛTɚ",
  between: "bɪtwˈin",
  book: "bˈʊk",
  both: "bˈOθ",
  browser: "bɹˈWzɚ",
  build: "bˈɪld",
  built: "bˈɪlt",
  but: "bʌt",
  button: "bˈʌʔən",
  by: "bˈI",
  c: "sˈi",
  calm: "kˈɑm",
  can: "kæn",
  cannot: "kˈænɑt",
  card: "kˈɑɹd",
  cent: "sˈɛnt",
  cents: "sˈɛnts",
  change: "ʧˈAnʤ",
  chapter: "ʧˈæptɚ",
  chinese: "ʧInˈiz",
  choose: "ʧˈuz",
  clean: "klˈin",
  clear: "klˈɪɹ",
  click: "klˈɪk",
  cloud: "klˈWd",
  code: "kˈOd",
  come: "kˈʌm",
  complete: "kəmplˈit",
  computer: "kəmpjˈuTɚ",
  control: "kəntɹˈOl",
  controls: "kəntɹˈOlz",
  convert: "kənvˈɜɹt",
  could: "kˈʊd",
  count: "kˈWnt",
  cpu: "sˌi pˌi jˈu",
  create: "kɹiˈAt",
  crisp: "kɹˈɪsp",
  custom: "kˈʌstəm",
  data: "dˈATə",
  day: "dˈA",
  deep: "dˈip",
  design: "dɪzˈIn",
  device: "dɪvˈIs",
  different: "dˈɪfɹənt",
  directly: "dɪɹˈɛktli",
  do: "dˈu",
  doctor: "dˈɑktɚ",
  document: "dˈɑkjəmənt",
  does: "dˈʌz",
  dollar: "dˈɑlɚ",
  dollars: "dˈɑlɚz",
  down: "dˈWn",
  download: "dˈWnlOd",
  drop: "dɹˈɑp",
  each: "ˈiʧ",
  easily: "ˈizəli",
  easy: "ˈizi",
  edit: "ˈɛdɪt",
  eight: "ˈAt",
  eighteen: "Atˈin",
  eighty: "ˈATi",
  eleven: "ɪlˈɛvən",
  engine: "ˈɛnʤən",
  english: "ˈɪŋɡlɪʃ",
  enough: "ɪnˈʌf",
  even: "ˈivən",
  every: "ˈɛvɹi",
  everything: "ˈɛvɹiθɪŋ",
  fast: "fˈæst",
  feel: "fˈil",
  fifteen: "fɪftˈin",
  fifty: "fˈɪfti",
  file: "fˈIl",
  find: "fˈInd",
  finished: "fˈɪnɪʃt",
  first: "fˈɜɹst",
  five: "fˈIv",
  fluid: "flˈuɪd",
  fluidly: "flˈuɪdli",
  for: "fɔɹ",
  forty: "fˈɔɹTi",
  four: "fˈɔɹ",
  fourteen: "fɔɹtˈin",
  from: "fɹʌm",
  full: "fˈʊl",
  g: "ʤˈi",
  generate: "ʤˈɛnɚAt",
  gently: "ʤˈɛntli",
  get: "ɡˈɛt",
  give: "ɡˈɪv",
  go: "ɡˈO",
  good: "ɡˈʊd",
  gpu: "ʤˌi pˌi jˈu",
  great: "ɡɹˈAt",
  has: "hæz",
  have: "hæv",
  he: "hi",
  hear: "hˈɪɹ",
  heart: "hˈɑɹt",
  hello: "həlˈO",
  help: "hˈɛlp",
  her: "hɚ",
  here: "hˈɪɹ",
  high: "hˈI",
  highlight: "hˈIlIt",
  hindi: "hˈɪndi",
  his: "hɪz",
  how: "hˈW",
  human: "hjˈumən",
  hundred: "hˈʌndɹəd",
  i: "ˈI",
  if: "ɪf",
  immediately: "ɪmˈidiətli",
  in: "ɪn",
  inference: "ˈɪnfɚəns",
  instant: "ˈɪnstənt",
  instantly: "ˈɪnstəntli",
  into: "ˈɪntu",
  is: "ɪz",
  it: "ɪt",
  its: "ɪts",
  jump: "ʤˈʌmp",
  just: "ʤˈʌst",
  keep: "kˈip",
  know: "nˈO",
  kokoro: "kOkˈɔɹO",
  language: "lˈæŋɡwɪʤ",
  languages: "lˈæŋɡwɪʤɪz",
  laptop: "lˈæptɑp",
  large: "lˈɑɹʤ",
  last: "lˈæst",
  latency: "lˈAtənsi",
  left: "lˈɛft",
  less: "lˈɛs",
  let: "lˈɛt",
  light: "lˈIt",
  like: "lˈIk",
  limit: "lˈɪmɪt",
  line: "lˈIn",
  listen: "lˈɪsən",
  listening: "lˈɪsənɪŋ",
  little: "lˈɪTəl",
  live: "lˈIv",
  load: "lˈOd",
  local: "lˈOkəl",
  locally: "lˈOkəli",
  long: "lˈɔŋ",
  look: "lˈʊk",
  loss: "lˈɔs",
  low: "lˈO",
  machine: "məʃˈin",
  make: "mˈAk",
  mandarin: "mˈændɚɪn",
  many: "mˈɛni",
  may: "mˈA",
  me: "mi",
  memory: "mˈɛmɚi",
  minute: "mˈɪnɪt",
  minutes: "mˈɪnɪts",
  mode: "mˈOd",
  model: "mˈɑdəl",
  modern: "mˈɑdɚn",
  more: "mˈɔɹ",
  most: "mˈOst",
  much: "mˈʌʧ",
  my: "mˈI",
  name: "nˈAm",
  natural: "nˈæʧɚəl",
  need: "nˈid",
  needed: "nˈidəd",
  neural: "njˈʊɹəl",
  never: "nˈɛvɚ",
  new: "njˈu",
  next: "nˈɛkst",
  nice: "nˈIs",
  nine: "nˈIn",
  nineteen: "nIntˈin",
  ninety: "nˈInTi",
  no: "nˈO",
  not: "nˈɑt",
  notes: "nˈOts",
  nothing: "nˈʌθɪŋ",
  now: "nˈW",
  number: "nˈʌmbɚ",
  o: "ˈO",
  "o'clock": "əklˈɑk",
  of: "ʌv",
  off: "ˈɔf",
  offline: "ɔflˈIn",
  oh: "ˈO",
  on: "ɑn",
  once: "wˈʌns",
  one: "wˈʌn",
  only: "ˈOnli",
  open: "ˈOpən",
  or: "ɔɹ",
  other: "ˈʌðɚ",
  our: "ˈWɚ",
  out: "ˈWt",
  over: "ˈOvɚ",
  own: "ˈOn",
  p: "pˈi",
  pace: "pˈAs",
  page: "pˈAʤ",
  paragraph: "pˈæɹəɡɹæf",
  paragraphs: "pˈæɹəɡɹæfs",
  part: "pˈɑɹt",
  paste: "pˈAst",
  pause: "pˈɔz",
  people: "pˈipəl",
  percent: "pɚsˈɛnt",
  phone: "fˈOn",
  pick: "pˈɪk",
  play: "plˈA",
  playback: "plˈAbæk",
  playing: "plˈAɪŋ",
  please: "plˈiz",
  point: "pˈYnt",
  pound: "pˈWnd",
  pounds: "pˈWndz",
  power: "pˈWɚ",
  press: "pɹˈɛs",
  private: "pɹˈIvət",
  progress: "pɹˈɑɡɹɛs",
  quality: "kwˈɑləTi",
  quick: "kwˈɪk",
  quickly: "kwˈɪkli",
  quiet: "kwˈIət",
  quietly: "kwˈIətli",
  ram: "ɹˈæm",
  read: "ɹˈid",
  reader: "ɹˈidɚ",
  reading: "ɹˈidɪŋ",
  ready: "ɹˈɛdi",
  real: "ɹˈil",
  really: "ɹˈɪli",
  recording: "ɹɪkˈɔɹdɪŋ",
  rest: "ɹˈɛst",
  right: "ɹˈIt",
  run: "ɹˈʌn",
  running: "ɹˈʌnɪŋ",
  runs: "ɹˈʌnz",
  s: "ˈɛs",
  same: "sˈAm",
  sample: "sˈæmpəl",
  save: "sˈAv",
  say: "sˈA",
  screen: "skɹˈin",
  second: "sˈɛkənd",
  seconds: "sˈɛkəndz",
  see: "sˈi",
  select: "səlˈɛkt",
  sentence: "sˈɛntəns",
  server: "sˈɜɹvɚ",
  seven: "sˈɛvən",
  seventeen: "sɛvəntˈin",
  seventy: "sˈɛvənTi",
  she: "ʃi",
  should: "ʃˈʊd",
  show: "ʃˈO",
  simple: "sˈɪmpəl",
  six: "sˈɪks",
  sixteen: "sɪkstˈin",
  sixty: "sˈɪksti",
  skip: "skˈɪp",
  small: "smˈɔl",
  smooth: "smˈuð",
  smoothly: "smˈuðli",
  so: "sˈO",
  some: "sˈʌm",
  sound: "sˈWnd",
  space: "spˈAs",
  speak: "spˈik",
  speaking: "spˈikɪŋ",
  speech: "spˈiʧ",
  speed: "spˈid",
  spoken: "spˈOkən",
  start: "stˈɑɹt",
  starts: "stˈɑɹts",
  stay: "stˈA",
  stays: "stˈAz",
  still: "stˈɪl",
  stop: "stˈɑp",
  story: "stˈɔɹi",
  stream: "stɹˈim",
  streaming: "stɹˈimɪŋ",
  streams: "stɹˈimz",
  studio: "stˈudiO",
  stutter: "stˈʌTɚ",
  stutters: "stˈʌTɚz",
  super: "sˈupɚ",
  support: "səpˈɔɹt",
  swiftly: "swˈɪftli",
  switch: "swˈɪʧ",
  system: "sˈɪstəm",
  t: "tˈi",
  take: "tˈAk",
  takes: "tˈAks",
  tap: "tˈæp",
  ten: "tˈɛn",
  text: "tˈɛkst",
  than: "ðæn",
  that: "ðæt",
  the: "ðə",
  their: "ðˈɛɹ",
  them: "ðɛm",
  then: "ðˈɛn",
  there: "ðˈɛɹ",
  these: "ðˈiz",
  they: "ðˈA",
  thing: "θˈɪŋ",
  think: "θˈɪŋk",
  third: "θˈɜɹd",
  thirteen: "θɜɹtˈin",
  thirty: "θˈɜɹTi",
  this: "ðˈɪs",
  those: "ðˈOz",
  thousand: "θˈWzənd",
  three: "θɹˈi",
  through: "θɹˈu",
  time: "tˈIm",
  to: "tu",
  today: "tədˈA",
  too: "tˈu",
  top: "tˈɑp",
  try: "tɹˈI",
  turn: "tˈɜɹn",
  twelve: "twˈɛlv",
  twenty: "twˈɛnTi",
  two: "tˈu",
  type: "tˈIp",
  u: "jˈu",
  under: "ˈʌndɚ",
  up: "ˈʌp",
  us: "ʌs",
  use: "jˈuz",
  user: "jˈuzɚ",
  users: "jˈuzɚz",
  using: "jˈuzɪŋ",
  very: "vˈɛɹi",
  voice: "vˈYs",
  voices: "vˈYsɪz",
  wait: "wˈAt",
  want: "wˈɑnt",
  warm: "wˈɔɹm",
  was: "wʌz",
  way: "wˈA",
  we: "wi",
  web: "wˈɛb",
  well: "wˈɛl",
  were: "wɚ",
  what: "wˈʌt",
  when: "wˈɛn",
  where: "wˈɛɹ",
  which: "wˈɪʧ",
  while: "wˈIl",
  who: "hˈu",
  whole: "hˈOl",
  why: "wˈI",
  will: "wˈɪl",
  with: "wɪð",
  without: "wɪðˈWt",
  word: "wˈɜɹd",
  words: "wˈɜɹdz",
  work: "wˈɜɹk",
  working: "wˈɜɹkɪŋ",
  works: "wˈɜɹks",
  world: "wˈɜɹld",
  would: "wˈʊd",
  write: "ɹˈIt",
  you: "jˈu",
  your: "jˈɔɹ",
  zero: "zˈɪɹO",
  // Additional high-frequency & starter-passage entries
  adjust: "əʤˈʌst",
  anytime: "ˈɛnitˌIm",
  background: "bˈækɡɹˌWnd",
  center: "sˈɛntɚ",
  clause: "klˈɔz",
  disappears: "dˌɪsəpˈɪɹz",
  engineering: "ˌɛnʤənˈɪɹɪŋ",
  inside: "ˌɪnsˈId",
  prepare: "pɹɪpˈɛɹ",
  sections: "sˈɛkʃənz",
  servers: "sˈɜɹvɚz",
  stage: "stˈAʤ",
  straight: "stɹˈAt",
  study: "stˈʌdi",
  tracking: "tɹˈækɪŋ",
  upcoming: "ˌʌpkˈʌmɪŋ",
};

/**
 * Deterministic rule-based English letter-to-sound OOV phonemizer emitting
 * Kokoro/Misaki IPA tokens.
 */
function oovEnglishWordToIpa(word: string): string {
  const w = word.toLowerCase().replace(/[^a-z']/g, "");
  if (!w) return "";

  const out: string[] = [];
  let i = 0;
  const len = w.length;
  const isVowel = (ch: string | undefined) => !!ch && "aeiouy".includes(ch);

  while (i < len) {
    const rest = w.slice(i);
    // Common multi-letter suffixes & clusters
    if (rest === "tion" || rest === "sion") {
      out.push("ʃən");
      break;
    }
    if (rest === "ing" && i > 0) {
      out.push("ɪŋ");
      break;
    }
    if (rest === "ment" && i > 1) {
      out.push("mənt");
      break;
    }
    if (rest === "ness" && i > 1) {
      out.push("nəs");
      break;
    }
    if (rest === "able" && i > 1) {
      out.push("əbəl");
      break;
    }
    if (rest === "ight") {
      out.push("It");
      break;
    }
    if (rest.startsWith("igh")) {
      out.push("I");
      i += 3;
      continue;
    }
    if (rest.startsWith("tch")) {
      out.push("ʧ");
      i += 3;
      continue;
    }
    if (rest.startsWith("sh")) {
      out.push("ʃ");
      i += 2;
      continue;
    }
    if (rest.startsWith("ch")) {
      out.push("ʧ");
      i += 2;
      continue;
    }
    if (rest.startsWith("th")) {
      out.push(i === 0 ? "θ" : "ð");
      i += 2;
      continue;
    }
    if (rest.startsWith("ph")) {
      out.push("f");
      i += 2;
      continue;
    }
    if (rest.startsWith("wh")) {
      out.push("w");
      i += 2;
      continue;
    }
    if (rest.startsWith("ng")) {
      out.push("ŋ");
      i += 2;
      continue;
    }
    if (rest.startsWith("ck")) {
      out.push("k");
      i += 2;
      continue;
    }
    if (rest.startsWith("qu")) {
      out.push("kw");
      i += 2;
      continue;
    }
    if (rest.startsWith("kn") && i === 0) {
      out.push("n");
      i += 2;
      continue;
    }
    if (rest.startsWith("wr") && i === 0) {
      out.push("ɹ");
      i += 2;
      continue;
    }
    // Vowel digraphs
    if (rest.startsWith("ee") || rest.startsWith("ea")) {
      out.push("i");
      i += 2;
      continue;
    }
    if (rest.startsWith("oo")) {
      out.push("u");
      i += 2;
      continue;
    }
    if (rest.startsWith("ai") || rest.startsWith("ay")) {
      out.push("A");
      i += 2;
      continue;
    }
    if (rest.startsWith("oa") || rest.startsWith("ow")) {
      out.push("O");
      i += 2;
      continue;
    }
    if (rest.startsWith("ou")) {
      out.push("W");
      i += 2;
      continue;
    }
    if (rest.startsWith("oi") || rest.startsWith("oy")) {
      out.push("Y");
      i += 2;
      continue;
    }
    if (rest.startsWith("au") || rest.startsWith("aw")) {
      out.push("ɔ");
      i += 2;
      continue;
    }
    if (rest.startsWith("er") || rest.startsWith("ir") || rest.startsWith("ur")) {
      out.push("ɚ");
      i += 2;
      continue;
    }
    if (rest.startsWith("ar")) {
      out.push("ɑɹ");
      i += 2;
      continue;
    }
    if (rest.startsWith("or")) {
      out.push("ɔɹ");
      i += 2;
      continue;
    }

    const ch = w[i];
    const next = w[i + 1];
    const next2 = w[i + 2];
    const silentE = i + 2 === len - 1 && !isVowel(next) && next2 === "e";

    // Skip double consonants
    if (!isVowel(ch) && ch === next) {
      i++;
      continue;
    }

    switch (ch) {
      case "a":
        out.push(silentE ? "A" : "æ");
        break;
      case "e":
        if (i === len - 1 && len > 2) break;
        out.push(silentE ? "i" : "ɛ");
        break;
      case "i":
        out.push(silentE ? "I" : "ɪ");
        break;
      case "o":
        out.push(silentE ? "O" : "ɑ");
        break;
      case "u":
        out.push(silentE ? "ju" : "ʌ");
        break;
      case "y":
        out.push(i === 0 ? "j" : i === len - 1 ? "i" : "ɪ");
        break;
      case "c":
        out.push(next === "e" || next === "i" || next === "y" ? "s" : "k");
        break;
      case "g":
        out.push(next === "e" || next === "i" || next === "y" ? "ʤ" : "ɡ");
        break;
      case "j":
        out.push("ʤ");
        break;
      case "q":
        out.push("k");
        break;
      case "r":
        out.push("ɹ");
        break;
      case "x":
        out.push("ks");
        break;
      case "'":
        break;
      default:
        out.push(ch);
    }
    i++;
  }

  const raw = out.join("");
  if (!raw) return "";
  return raw.includes("ˈ") ? raw : `ˈ${raw}`;
}

function adaptToBritish(ipa: string): string {
  return ipa
    .replace(/O/g, "Q")
    .replace(/T/g, "t")
    .replace(/ɚ/g, "ə");
}

export function phonemizeEnglish(
  text: string,
  british = false,
  externalDict?: ReadonlyMap<string, string>
): string {
  const normalized = normalizeEnglishText(text);
  const tokens = normalized.match(/[A-Za-z']+|[,.;:!?—…()"]/g) ?? [];
  const parts: string[] = [];

  for (const tok of tokens) {
    if (appendPunctuation(parts, tok)) continue;

    const lower = tok.toLowerCase();
    let ipa = externalDict?.get(lower) ?? BUILTIN_EN_LEXICON[lower];

    if (!ipa && lower.endsWith("s") && lower.length > 3) {
      const stem = externalDict?.get(lower.slice(0, -1)) ?? BUILTIN_EN_LEXICON[lower.slice(0, -1)];
      if (stem) {
        const last = stem.at(-1) ?? "";
        ipa = "ptkfθ".includes(last) ? `${stem}s` : `${stem}z`;
      }
    }
    if (!ipa && lower.endsWith("ed") && lower.length > 4) {
      const stem = externalDict?.get(lower.slice(0, -2)) ?? BUILTIN_EN_LEXICON[lower.slice(0, -2)];
      if (stem) ipa = `${stem}d`;
    }
    if (!ipa) {
      ipa = oovEnglishWordToIpa(lower);
    }

    if (british) {
      ipa = adaptToBritish(ipa);
    }
    if (ipa) parts.push(ipa);
  }

  return filterToKokoroVocab(parts.join(" "));
}
