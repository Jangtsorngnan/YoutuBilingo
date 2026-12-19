// 划词查词设置：默认值、归一化、读写与 Prompt 填充。
// 沿用主扩展（extension/shared/settings.js）的 normalize / load / save 风格与 API 归一化。

import { DEFAULT_API, normalizeApiProfiles } from "./api-core.js";
import { PROVIDER_MODES } from "./bridge.js";

export const DEFAULT_LOOKUP_PROMPT = `<selected>{word}</selected>
<sentence>{sentence}</sentence>
<context>{include_context}</context>

Write in {lookup_language}:

**{word}** /IPA/ [If Japanese: **{word}**（かな・romaji）]
**Meaning:** Brief general meaning (1–3 synonyms in parentheses). [If Japanese: **意味：** 簡潔な一般的な意味（同義語1〜3語）。]
**Here:** Meaning in this sentence (1–3 synonyms in parentheses). [If Japanese: **文脈：** この文での意味（同義語1〜3語）。]
**Examples:** Two short examples. [If Japanese: **例文：** 短い例文を二つ。]

Markdown formatting is supported.`;

export const DEFAULT_TRANSLATION_PROMPT = `将 <selected> 译成{translation_language}，按语境准确、自然、简洁地表达，只输出译文。
<selected>{word}</selected>
<sentence>{sentence}</sentence>
<context>{include_context}</context>
{translation_format}`;

const LANGUAGE_MARKER_INSTRUCTIONS = new Set([
  "First line: [Lang:XX], where XX is the identified language code, such as EN or JA.",
  "第一行只输出 [Lang:XX]，XX 是原文语言代码，如 EN 或 JA。",
  "第一行先输出 [Lang:XX]，XX 是结合原句判断出的原文语言代码（如 EN 或 JA）；从第二行开始按上述要求输出。"
]);

// Only remove previously shipped metadata instructions; leave user wording and formatting alone.
export function removeKnownLanguageMarkerInstruction(prompt) {
  if (typeof prompt !== "string") return prompt;
  let removed = false;
  const lines = prompt.split("\n").filter(line => {
    if (!LANGUAGE_MARKER_INSTRUCTIONS.has(line.trim())) return true;
    removed = true;
    return false;
  });
  if (!removed) return prompt;
  return lines.map(line => line.replace(/^(\s*)从第二行开始，将 <selected> 译成简体中文/u, "$1将 <selected> 译成简体中文")).join("\n");
}

// 升级时只调整语言指令，其他自定义内容保持原样；之后用户可自由编辑。
export function migrateLanguagePrompts(settings) {
  let lookup = String(settings.promptTemplate ?? "");
  if (lookup.trim() && !/\{(?:lookup_language|target_language)\}/u.test(lookup)) {
    let updated = lookup.replace(/write in the identified language/iu, "Write in {lookup_language}");
    if (updated === lookup) {
      updated = lookup.replace(/(Explain the selected word or phrase) in its language/iu, "$1 in {lookup_language}");
    }
    lookup = updated === lookup ? `Write in {lookup_language}.\n\n${lookup}` : updated;
    lookup = lookup.replace(/^Identify the language of <selected> using <sentence> as context\.[ \t]*\r?\n(?:\r?\n)?/iu, "");
  }
  let translation = String(settings.translationPromptTemplate ?? "");
  let translationLanguage = settings.translationLanguage || "简体中文";
  if (translation.trim() && !/\{(?:translation_language|target_language)\}/u.test(translation)) {
    const chinese = /(翻译成|翻译为|译成|译为)(\s*)(简体中文|繁体中文|中文|英语|英文|日语|日文|韩语|韩文|法语|法文|德语|德文|西班牙语|俄语|葡萄牙语|意大利语|阿拉伯语)/u;
    const english = /(translate\b[^\n]*?\b(?:to|into)\s+)(simplified chinese|traditional chinese|chinese|english|japanese|korean|french|german|spanish|russian|portuguese|italian|arabic)\b/iu;
    const cnMatch = translation.match(chinese), enMatch = translation.match(english);
    if (cnMatch) {
      translation = translation.replace(chinese, "$1$2{translation_language}");
      if (translationLanguage === "简体中文") translationLanguage = cnMatch[3];
    } else if (enMatch) {
      translation = translation.replace(english, "$1{translation_language}");
      if (translationLanguage === "简体中文") translationLanguage = enMatch[2];
    } else {
      translation = `翻译目标语言：{translation_language}。\n\n${translation}`;
    }
  }
  return {...settings, translationLanguage, promptTemplate:lookup, translationPromptTemplate:translation};
}

// 为同语言时的多语言结果保留可见的格式变量，不覆盖提示词其他内容。
export function migrateTranslationFormat(settings) {
  let translation = String(settings.translationPromptTemplate ?? "");
  if (!translation.trim()) return settings;
  let translationLanguage = settings.translationLanguage || "简体中文";
  if (!/\{(?:translation_language|target_language)\}/u.test(translation)) {
    const migrated = migrateLanguagePrompts({...settings, promptTemplate:"{lookup_language}"});
    translation = migrated.translationPromptTemplate;
    translationLanguage = migrated.translationLanguage;
  }
  if (!/\{translation_format\}/u.test(translation)) {
    translation = translation.replace(/不输出(?:任何|其他|额外)?标签/gu, "不输出 XML 标签")
      .replace(/do not (?:output|include|use) (?:any )?labels/giu, "do not output XML tags");
    translation = translation.replace(/\s+$/u, "") + "\n\n{translation_format}";
  }
  return {...settings, translationLanguage, translationPromptTemplate:translation};
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export const DEFAULT_LOOKUP_SETTINGS = {
  apiBaseUrl: DEFAULT_API.apiBaseUrl,
  apiKey: "",
  model: DEFAULT_API.model,
  requestTimeoutSeconds: DEFAULT_API.requestTimeoutSeconds,
  translationLanguage: "简体中文",
  sameLanguageTargets: "英语、日语",
  promptTemplate: DEFAULT_LOOKUP_PROMPT,
  translationPromptTemplate: DEFAULT_TRANSLATION_PROMPT,
  context: "",
  includeBeforeAfter: true,
  maxSentenceChars: 600,
  maxContextChars: 200,
  lookupHotkeyEnabled: true,
  lookupHotkey: { key: "Alt", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
  lookupHotkeyTaps: 1,
  translateHotkeyEnabled: true,
  translateHotkey: { key: "Alt", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
  translateHotkeyTaps: 2,
  lookupSelectionButton: false,
  translateSelectionButton: false,
  lookupDoubleClick: false,
  dictionaryMode: false,
  translateLongSelection: true,
  lookupAutoSelect: false,
  translateAutoSelect: false,
  ctrlHoldToSpeak: true,
  providerMode: "own",
  mainExtensionId: "",   // 主插件 ID（在 YoutuBilingo 设置页复制）
  windowTheme: "dark",
  rememberPosition: true,
  startPinned: false,
  speechVoice: "",
  speechVoices: {},
  speechRate: 1,
  cacheMax: 200
};

function normalizeHotkey(value) {
  const shortcut = value && typeof value === "object" ? value : {};
  const rawKey = String(shortcut.key || "Alt");
  const key = rawKey.length === 1 ? rawKey.toLowerCase() : rawKey;
  return { key, ctrlKey: key !== "Control" && Boolean(shortcut.ctrlKey),
    altKey: key !== "Alt" && Boolean(shortcut.altKey),
    shiftKey: key !== "Shift" && Boolean(shortcut.shiftKey),
    metaKey: key !== "Meta" && Boolean(shortcut.metaKey) };
}

export function normalizeLookupSettings(input = {}) {
  const settings = { ...DEFAULT_LOOKUP_SETTINGS, ...input };
  Object.assign(settings, normalizeApiProfiles(input));
  settings.translationLanguage = String(settings.translationLanguage ?? "").trim() || "简体中文";
  settings.sameLanguageTargets = String(settings.sameLanguageTargets ?? "").trim() || "英语、日语";
  settings.requestTimeoutSeconds = clamp(settings.requestTimeoutSeconds, 30, 900, 300);
  settings.maxSentenceChars = clamp(settings.maxSentenceChars, 20, 4000, 600);
  settings.maxContextChars = clamp(settings.maxContextChars, 0, 2000, 200);
  settings.cacheMax = clamp(settings.cacheMax, 0, 5000, 200);
  settings.lookupHotkeyEnabled = input.lookupHotkeyEnabled ?? input.altOnSelect ?? true;
  settings.translateHotkeyEnabled = input.translateHotkeyEnabled ?? input.altOnSelect ?? true;
  settings.lookupSelectionButton = input.lookupSelectionButton ?? input.showQuickButton ?? false;
  settings.lookupDoubleClick = input.lookupDoubleClick ?? input.onDoubleClick ?? false;
  settings.lookupAutoSelect = input.lookupAutoSelect ?? input.autoOnSelect ?? false;
  for (const key of ["includeBeforeAfter", "lookupHotkeyEnabled", "translateHotkeyEnabled", "lookupSelectionButton", "translateSelectionButton", "lookupDoubleClick", "dictionaryMode", "translateLongSelection", "lookupAutoSelect", "translateAutoSelect", "ctrlHoldToSpeak", "rememberPosition", "startPinned"]) {
    settings[key] = Boolean(settings[key]);
  }
  for (const action of ["lookup", "translate"]) {
    settings[`${action}Hotkey`] = normalizeHotkey(settings[`${action}Hotkey`]);
    settings[`${action}HotkeyTaps`] = Number(settings[`${action}HotkeyTaps`]) === 2 ? 2 : 1;
  }
  for (const key of ["autoOnSelect", "altOnSelect", "onDoubleClick", "showQuickButton"]) delete settings[key];
  settings.speechVoice = String(settings.speechVoice ?? "").slice(0, 500);
  const voiceMap = input.speechVoices && typeof input.speechVoices === "object" ? input.speechVoices : {};
  settings.speechVoices = Object.fromEntries(["en", "ja", "ko", "zh"].map(lang => [lang, String(voiceMap[lang] ?? "").slice(0, 500)]));
  const speechRate = Number(settings.speechRate);
  settings.speechRate = Number.isFinite(speechRate) && speechRate >= 0.1 && speechRate <= 10 ? speechRate : 1;
  settings.providerMode = PROVIDER_MODES.includes(settings.providerMode) ? settings.providerMode : "own";
  settings.mainExtensionId = String(settings.mainExtensionId ?? "").trim().slice(0, 64);
  delete settings.mainProfileId;
  delete settings.targetLanguage;
  if (settings.windowTheme !== "light") settings.windowTheme = "dark";
  delete settings.lookupPromptVersion;
  delete settings.expressionPromptTemplate;
  delete settings.ctrlOnSelect;
  delete settings.multilingualPromptRevision;
  delete settings.visibleLanguagePromptRevision;
  return settings;
}

const STORAGE_KEY = "wh:settings";
const LANGUAGE_PROMPT_REVISION = 1;
const MARKDOWN_PROMPT_REVISION = 1;
const TRANSLATION_FORMAT_REVISION = 1;
let settingsQueue = Promise.resolve();
function serializeSettings(operation) {
  const next = settingsQueue.then(operation);
  settingsQueue = next.catch(() => {});
  return next;
}
function prepareSettings(input) {
  const raw = input && typeof input === "object" ? input : {};
  const initial = normalizeLookupSettings(raw);
  let stored = { ...raw, promptTemplate: initial.promptTemplate,
    translationPromptTemplate: initial.translationPromptTemplate, translationLanguage: initial.translationLanguage };
  let changed = false;
  if (raw.languagePromptRevision !== LANGUAGE_PROMPT_REVISION) {
    stored = migrateLanguagePrompts(stored);
    stored.languagePromptRevision = LANGUAGE_PROMPT_REVISION;
    changed = true;
  }
  if (raw.markdownPromptRevision !== MARKDOWN_PROMPT_REVISION) {
    const prompt = String(stored.promptTemplate ?? "");
    if (prompt.trim() && !/\bmarkdown\b/iu.test(prompt)) {
      stored.promptTemplate = prompt.replace(/\s+$/u, "") + "\n\nMarkdown formatting is supported.";
    }
    stored.markdownPromptRevision = MARKDOWN_PROMPT_REVISION;
    changed = true;
  }
  if (raw.translationFormatRevision !== TRANSLATION_FORMAT_REVISION) {
    stored = migrateTranslationFormat(stored);
    stored.translationFormatRevision = TRANSLATION_FORMAT_REVISION;
    changed = true;
  }
  return {settings:normalizeLookupSettings(stored), stored:changed ? stored : null};
}

export function loadLookupSettings() {
  return serializeSettings(async () => {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    const {settings, stored} = prepareSettings(data[STORAGE_KEY]);
    if (stored) await chrome.storage.local.set({[STORAGE_KEY]:stored});
    return settings;
  });
}

export function saveLookupSettings(input) {
  return serializeSettings(async () => {
    const {settings} = prepareSettings(input);
    await chrome.storage.local.set({[STORAGE_KEY]:settings});
    return settings;
  });
}

export function validateLookupPrompt(template) {
  if (!String(template ?? "").trim()) throw new Error("Prompt 不能为空");
}

export function fillLookupPrompt(template, values) {
  const value = (key) => values[key] ??
    (key === "selection" ? values.word : key === "section" ? values.sentence : "") ?? "";
  return String(template ?? "").replace(/\{(word|selection|sentence|section|before|after|context|source_language|target_language|lookup_language|translation_language|translation_format|include_context)\}/gu, (_, key) => value(key));
}

export function buildLookupPrompt(template, values) {
  const comparable = value => String(value ?? "").replace(/\s+/gu, " ").trim();
  const sentence = comparable(values.sentence);
  const contextBlock = [
    ...(values.includeBeforeAfter === false ? [] : [["上文", values.before], ["下文", values.after]]),
    ["背景/术语", values.context]
  ]
    .filter(([, value]) => {
      const text = comparable(value);
      return text && text !== "无" && (!sentence || text !== sentence);
    })
    .map(([label, value]) => `${label}：${String(value).trim()}`).join("\n");
  let prompt = fillLookupPrompt(template, { ...values, include_context: contextBlock });
  if (!/\{(word|selection)\}/u.test(template)) prompt += `\n\n<selected>${values.word ?? ""}</selected>`;
  if (!/\{(sentence|section)\}/u.test(template)) prompt += `\n<sentence>${values.sentence ?? ""}</sentence>`;
  return prompt;
}
