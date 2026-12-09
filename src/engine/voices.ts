import type { LanguageCode, PrimaryLanguage } from "../g2p/vocab";

export interface VoiceOption {
  id: string;
  name: string;
  vibe: string;
  language: LanguageCode;
  primaryLanguage: PrimaryLanguage;
  accentLabel: string;
}

const VOICE_CATALOG: readonly VoiceOption[] = [
  { id: "af_heart", name: "Heart", vibe: "Warm · Natural", language: "en-us", primaryLanguage: "en", accentLabel: "US English" },
  { id: "af_bella", name: "Bella", vibe: "Clear · Storyteller", language: "en-us", primaryLanguage: "en", accentLabel: "US English" },
  { id: "af_nova", name: "Nova", vibe: "Crisp · Bright", language: "en-us", primaryLanguage: "en", accentLabel: "US English" },
  { id: "am_adam", name: "Adam", vibe: "Deep · Calm", language: "en-us", primaryLanguage: "en", accentLabel: "US English" },
  { id: "bf_emma", name: "Emma", vibe: "Refined · Clear", language: "en-gb", primaryLanguage: "en", accentLabel: "UK English" },
  { id: "bm_george", name: "George", vibe: "Steady · Editorial", language: "en-gb", primaryLanguage: "en", accentLabel: "UK English" },
  { id: "hf_alpha", name: "Ananya", vibe: "Warm · Expressive", language: "hi", primaryLanguage: "hi", accentLabel: "Hindi" },
  { id: "hf_beta", name: "Kavya", vibe: "Clear · Natural", language: "hi", primaryLanguage: "hi", accentLabel: "Hindi" },
  { id: "hm_omega", name: "Aarav", vibe: "Calm · Narrative", language: "hi", primaryLanguage: "hi", accentLabel: "Hindi" },
  { id: "hm_psi", name: "Rohan", vibe: "Crisp · Modern", language: "hi", primaryLanguage: "hi", accentLabel: "Hindi" },
  { id: "zf_xiaobei", name: "Xiaobei", vibe: "Warm · Conversational", language: "zh", primaryLanguage: "zh", accentLabel: "Mandarin" },
  { id: "zf_xiaoxiao", name: "Xiaoxiao", vibe: "Clear · Studio", language: "zh", primaryLanguage: "zh", accentLabel: "Mandarin" },
  { id: "zm_yunxi", name: "Yunxi", vibe: "Steady · Calm", language: "zh", primaryLanguage: "zh", accentLabel: "Mandarin" },
  { id: "zm_yunjian", name: "Yunjian", vibe: "Deep · Broadcast", language: "zh", primaryLanguage: "zh", accentLabel: "Mandarin" },
];

export const LANGUAGE_TABS: readonly { id: PrimaryLanguage; label: string; nativeLabel: string }[] = [
  { id: "en", label: "English", nativeLabel: "English" },
  { id: "hi", label: "Hindi", nativeLabel: "हिन्दी" },
  { id: "zh", label: "Mandarin", nativeLabel: "中文" },
];

export const STARTER_PASSAGES: Record<PrimaryLanguage, string> = {
  en: `Good engineering disappears so the voice takes center stage. Paste any article, book chapter, or study notes up to 10,000 words here and press Speak to hear it immediately in natural studio speech.

Everything runs privately right inside your browser with zero cloud servers and zero tracking. Audio streams smoothly from the very first sentence while upcoming sections prepare quietly in the background.

Tap any paragraph while listening to jump straight there, adjust the pace anytime, or save the complete recording directly to your device when ready.`,
  hi: `बेहतर तकनीक वही है जो बिल्कुल सहज लगे। यहाँ दस हज़ार शब्दों तक कोई भी लेख, कहानी या नोट्स पेस्ट करें और सीधे अपने ब्राउज़र में साफ़ और प्राकृतिक आवाज़ सुनें।

यह स्टूडियो आवाज़ बिना किसी सर्वर के आपके डिवाइस पर पूरी तरह निजी रूप से चलती है। ऑडियो पहले ही वाक्य से तुरंत शुरू होता है और आगे के हिस्से चुपचाप तैयार होते रहते हैं।

सुनते समय किसी भी पैराग्राफ़ पर क्लिक करके सीधे वहाँ पहुँचें, गति बदलें, या पूरी रिकॉर्डिंग डाउनलोड करें।`,
  zh: `好的工程设计会悄然隐去，只留下自然流畅的声音。在这里粘贴最多一万字的文章、章节或笔记，点击播放即可在浏览器中聆听清晰自然的人声。

整个语音引擎完全在你的设备本地运行，无需云端服务器，也没有隐私顾虑。音频从第一句开始快速流式播放，后续内容会在后台平稳缓冲。

聆听时点击任意段落即可立即跳转，随时调节语速，或将完整录音直接保存到本地设备。`,
};

export function voicesForLanguage(lang: PrimaryLanguage): VoiceOption[] {
  return VOICE_CATALOG.filter((v) => v.primaryLanguage === lang);
}

export function getVoiceById(id: string): VoiceOption {
  return VOICE_CATALOG.find((v) => v.id === id) ?? VOICE_CATALOG[0];
}

export function assertValidVoiceId(id: string): string {
  if (!/^[a-z]{2}_[a-z0-9_]+$/.test(id) || !VOICE_CATALOG.some((v) => v.id === id)) {
    throw new Error(`Unsupported voice identifier: ${id}`);
  }
  return id;
}
