// 根据原文语言决定翻译目标；语言名称和代码都可以在设置中使用。
import { normalizeLanguage } from "./language.js";

const DEFAULT_FALLBACK = ["英语", "日语"];
const aliases = new Map(Object.entries({
  "中文":"zh", "汉语":"zh", "漢語":"zh", "普通话":"zh", "普通話":"zh", "国语":"zh", "國語":"zh",
  "简体中文":"zh", "繁体中文":"zh", "簡體中文":"zh", "繁體中文":"zh", "简中":"zh", "繁中":"zh",
  "中国語":"zh", "chinese":"zh", "mandarin":"zh", "simplified chinese":"zh", "traditional chinese":"zh",
  "英语":"en", "英文":"en", "英語":"en", "english":"en", "英式英语":"en", "美式英语":"en",
  "日语":"ja", "日文":"ja", "日本語":"ja", "japanese":"ja", "jp":"ja",
  "韩语":"ko", "韩文":"ko", "韓語":"ko", "韓国語":"ko", "한국어":"ko", "korean":"ko", "kr":"ko",
  "eng":"en", "jpn":"ja", "zho":"zh", "chi":"zh", "cmn":"zh", "kor":"ko", "fra":"fr", "fre":"fr", "deu":"de", "ger":"de"
}));
let languageNames;
const keyFor = value => String(value ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

function localizedLanguageNames() {
  if (languageNames) return languageNames;
  languageNames = new Map();
  try {
    const displays = ["zh-CN", "en", "ja", "ko", "de", "fr", "es"].map(locale => new Intl.DisplayNames([locale], {type:"language"}));
    for (let first = 97; first <= 122; first++) for (let second = 97; second <= 122; second++) {
      const code = String.fromCharCode(first, second);
      for (const display of displays) {
        const name = keyFor(display.of(code));
        if (!name || name === code) continue;
        if (!languageNames.has(name)) languageNames.set(name, code);
        if (name.endsWith("语")) languageNames.set(name.slice(0,-1) + "文", code);
      }
    }
  } catch { /* 不支持时仍可使用常见别名和语言代码 */ }
  return languageNames;
}

export function translationLanguageCode(value) {
  let name = keyFor(value);
  if (!name) return "";
  name = name.replace(/\s*[（(][^（）()]*[）)]/gu, "").trim();
  if (aliases.has(name)) return aliases.get(name);
  if (/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/iu.test(name)) {
    const code = normalizeLanguage(name).split("-")[0];
    return aliases.get(code) || code;
  }
  return localizedLanguageNames().get(name) || "";
}

function languageLabel(code, name) {
  if (!code) return name;
  return ({en:"EN", ja:"JP", ko:"KR", zh:"ZH"})[code] || code.toUpperCase();
}

function targetsFrom(value, source, primary) {
  const tokens = Array.isArray(value) ? value : String(value ?? "").split(/[,，、;；/\n]|\s+and\s+|[和与與及]/iu);
  const seen = new Set(), targets = [];
  for (const part of tokens) {
    const name = String(part ?? "").trim();
    if (!name) continue;
    const code = translationLanguageCode(name);
    const key = code || keyFor(name);
    if ((code && code === source) || keyFor(name) === keyFor(primary) || seen.has(key)) continue;
    seen.add(key);
    targets.push({name, code, label:languageLabel(code, name)});
  }
  return targets;
}

export function resolveTranslationRoute(sourceLanguage, primaryLanguage, fallbackLanguages) {
  const primary = String(primaryLanguage ?? "").trim() || "简体中文";
  const source = translationLanguageCode(sourceLanguage);
  const target = translationLanguageCode(primary);
  if (!source || !target || source !== target) return {language:primary, format:"", usedFallback:false};
  let targets = targetsFrom(fallbackLanguages, source, primary);
  if (!targets.length) targets = targetsFrom(DEFAULT_FALLBACK, source, primary);
  const language = targets.map(item => item.name).join("、");
  const format = targets.length > 1
    ? `分别翻译成以上语言，严格按以下格式分行输出，仅输出译文：\n${targets.map(item => `${item.label}：<${item.name}译文>`).join("\n")}`
    : "";
  return {language, format, usedFallback:true};
}
