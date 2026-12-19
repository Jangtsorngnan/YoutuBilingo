// The model's first line is metadata, not part of the displayed answer.
export function normalizeLanguage(value) {
  const raw = String(value ?? "").trim().replace(/_/gu, "-");
  const aliases = { english: "en", japanese: "ja", korean: "ko", chinese: "zh", "日本語": "ja", "한국어": "ko", "中文": "zh" };
  if (Object.hasOwn(aliases, raw.toLowerCase())) return aliases[raw.toLowerCase()];
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/iu.test(raw)) return "";
  const parts = raw.split("-");
  let base = parts.shift().toLowerCase();
  if (base === "jp") base = "ja";
  if (base === "kr") base = "ko";
  if (base === "xx" || base === "und") return "";
  return [base, ...parts.map(part => part.length === 2 ? part.toUpperCase() : part)].join("-");
}

export function parseLanguageReply(value, { streaming = false } = {}) {
  const text = String(value ?? "");
  // Tolerate common Markdown wrapping, without removing ordinary answer content.
  const marker = text.match(/^\uFEFF?\s*(?:\*\*|`)?\[Lang\s*:\s*([^\]\r\n]{1,40})\](?:\*\*|`)?[ \t]*(?:\r?\n)?/iu);
  if (marker) return { language: normalizeLanguage(marker[1]), text: text.slice(marker[0].length) };
  if (streaming && text.length < 80) {
    const prefix = text.replace(/^\uFEFF?\s*(?:\*\*|`)?/u, "");
    const compact = prefix.toLowerCase().replace(/[ \t]/gu, "");
    if (!/[\r\n]/u.test(prefix) && (!prefix || prefix === "*" || "[lang:".startsWith(compact) || compact.startsWith("[lang:"))) {
      return { language: "", text: "" };
    }
  }
  return { language: "", text };
}

export function fallbackLanguage(text, context = "") {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
  if (/\p{Script=Hangul}/u.test(text)) return "ko";
  if (/\p{Script=Han}/u.test(text)) {
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(context)) return "ja";
    if (/\p{Script=Hangul}/u.test(context)) return "ko";
    return "zh";
  }
  if (/[a-z]/iu.test(text)) return "en";
  return "";
}

export async function detectTextLanguage(text, context = "", detect = globalThis.chrome?.i18n?.detectLanguage?.bind(globalThis.chrome.i18n)) {
  text = String(text ?? "").trim();
  context = String(context ?? "").trim();
  if (!text) return "";
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "ja";
  if (/\p{Script=Hangul}/u.test(text)) return "ko";
  const hasHan = /\p{Script=Han}/u.test(text);
  if (hasHan && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(context)) return "ja";
  if (hasHan && /\p{Script=Hangul}/u.test(context)) return "ko";

  const latinSelection = !hasHan && /\p{Script=Latin}/u.test(text);
  const eastAsianContext = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(context);
  const samples = latinSelection && eastAsianContext ? [text]
    : [...new Set(text.length >= 20 ? [text, context] : [context, text])];
  if (typeof detect === "function") {
    for (const sample of samples.filter(Boolean)) {
      try {
        const result = await detect(sample);
        const best = result?.languages?.[0];
        const language = result?.isReliable && best?.percentage >= 60 ? normalizeLanguage(best.language) : "";
        if (language && (!hasHan || /^(?:zh|ja|ko)(?:-|$)/u.test(language)) &&
            (!latinSelection || !/^(?:zh|ja|ko)(?:-|$)/u.test(language))) return language;
      } catch { /* Chrome detection is unavailable; use script-based fallback. */ }
    }
  }
  return fallbackLanguage(text, context);
}

// 查词 Prompt 使用英文语言名称，识别失败时沿用英语作为默认值。
export function lookupLanguageName(language) {
  const code = normalizeLanguage(language).split("-")[0];
  if (!code) return "English";
  try { return new Intl.DisplayNames(["en"], {type:"language"}).of(code) || code; }
  catch { return ({en:"English", ja:"Japanese", ko:"Korean", zh:"Chinese"})[code] || code; }
}

export function speechLocale(language) {
  const code = normalizeLanguage(language);
  if (!code) return "";
  return ({ en: "en-US", ja: "ja-JP", ko: "ko-KR", zh: "zh-CN" })[code] || code;
}
