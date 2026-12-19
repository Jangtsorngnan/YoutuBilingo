// Google webpage batches contain text only, never the AI Prompt or API credentials.
import { subtitleTranslationText } from "./subtitle-cleanup.js";
export { googleTranslatePage } from "./google-page.js";
export function googleLanguage(value) {
  const text = String(value || "").trim();
  const languages = { "简体中文": "zh-CN", "中文": "zh-CN", "Chinese": "zh-CN", "繁体中文": "zh-TW",
    "English": "en", "英语": "en", "英文": "en", "日本語": "ja", "日语": "ja", "Japanese": "ja",
    "韩语": "ko", "Korean": "ko", "法语": "fr", "French": "fr", "德语": "de", "German": "de",
    "西班牙语": "es", "Spanish": "es", "俄语": "ru", "Russian": "ru", "葡萄牙语": "pt", "Portuguese": "pt" };
  if (languages[text]) return languages[text];
  if (/^[a-z]{2,3}(?:-[a-z]{2,4})?$/iu.test(text)) return text;
  throw new Error("谷歌翻译未识别目标语言；请在翻译设置中填写语言代码，例如 zh-CN、en、ja。");
}

export function planGoogleChunks(cues, positions, settings, requestMarker = "", limit = 4500, coreNumbers = null) {
  const cueText = position => subtitleTranslationText(cues[position], settings).replace(/\s+/gu, " ").trim();
  positions = positions.filter(position => cueText(position));
  const requestedSize = Number(settings.batchSize);
  const maxPerRequest = Number.isSafeInteger(requestedSize) && requestedSize > 0 ? requestedSize : positions.length;
  const chunks = [];
  for (let offset = 0; offset < positions.length;) {
    const remaining = positions.length - offset;
    const maxCount = Math.min(remaining, maxPerRequest);
    let chunk;
    for (let count = 1; count <= maxCount && offset + count <= positions.length; count++) {
      const core = positions.slice(offset, offset + count);
      const before = Array.from({ length: Math.min(settings.contextBefore || 0, core[0]) }, (_, i) => core[0] - Math.min(settings.contextBefore || 0, core[0]) + i);
      const after = Array.from({ length: Math.min(settings.contextAfter || 0, cues.length - core.at(-1) - 1) }, (_, i) => core.at(-1) + 1 + i);
      const marker = requestMarker ? `${requestMarker}-P${chunks.length + 1}` : "";
      const entries = marker ? [{ context: true, marker }] : [];
      const parts = marker ? [marker] : [];
      const beforeText = before.map(cueText).filter(Boolean).join(" ");
      const afterText = after.map(cueText).filter(Boolean).join(" ");
      if (beforeText) {
        entries.push({ context: true, contextStart: "VCT-CB", contextEnd: "VCT-CEB" });
        parts.push("VCT-CB", beforeText, "VCT-CEB");
      }
      for (const [i, position] of core.entries()) {
        const source = cueText(position), number = coreNumbers?.get(position) ?? offset + i + 1;
        entries.push({ position, cueId: cues[position].id, number, sourceLength: source.length,
          context: false, separator: "///", protocol: "google-v2" });
        parts.push(`${number}: ${source}`);
      }
      if (afterText) {
        entries.push({ context: true, contextStart: "VCT-CA", contextEnd: "VCT-CEA" });
        parts.push("VCT-CA", afterText, "VCT-CEA");
      }
      const text = parts.join(" /// ");
      if (text.length > limit && chunk) break;
      chunk = { text, entries, count, marker };
      if (text.length > limit) break;
    }
    chunks.push(chunk);
    offset += chunk.count;
  }
  return chunks;
}

export function parseGoogleReply(text, entries, { allowMissing = false } = {}) {
  const translations = new Map();
  const numbered = new Map();
  const ambiguous = new Set();
  let normalized = String(text || "").replace(/[０-９]/gu, char => String(char.charCodeAt(0) - 0xff10))
    .replace(/[\/／]\s*[\/／]\s*[\/／]/gu, "///")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, "");
  const marker = entries.find(entry => entry.marker)?.marker;
  if (marker && !normalized.replace(/\s+/gu, "").toLowerCase().includes(marker.toLowerCase())) {
    throw new Error("谷歌回复仍是旧批次，等待当前批次译文");
  }
  // Context is unnumbered and removed BEFORE finding body labels. In particular,
  // the trailing context must never become part of the last caption's translation.
  const tokenPattern = token => [...token].map(char => char.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("\\s*");
  for (const start of new Set(entries.filter(entry => entry.contextStart).map(entry => entry.contextStart))) {
    const end = entries.find(entry => entry.contextStart === start).contextEnd;
    const block = new RegExp(`(?:///\\s*)?${tokenPattern(start)}[\\s\\S]*?${tokenPattern(end)}(?:\\s*///)?`, "giu");
    if (!block.test(normalized)) throw new Error("谷歌前后文边界尚未完整返回，等待完整译文");
    normalized = normalized.replace(block, " /// ");
  }
  if (entries.some(entry => entry.protocol === "google-v2")) {
    const core = new Map(entries.filter(entry => !entry.context).map(entry => [entry.number, entry]));
    if (marker) normalized = normalized.replace(new RegExp(tokenPattern(marker), "giu"), "");
    let current;
    // Only ///-delimited numbered body fields are eligible. Never infer labels
    // from a run of digits or divide an unnumbered paragraph by position.
    for (const part of normalized.split("///")) {
      const field = part.trim().match(/^(\d[\d,\u00a0\u202f]*)\s*[:：]\s*([\s\S]*)$/u);
      if (!field) {
        if (current !== undefined && part.trim()) numbered.set(current, numbered.get(current) + " /// " + part.trim());
        continue;
      }
      const number = Number(field[1].replace(/[,\u00a0\u202f]/gu, ""));
      const entry = core.get(number);
      if (!entry) throw new Error("谷歌回复编号不属于当前文本，未写入译文");
      if (numbered.has(number)) throw new Error("谷歌回复出现重复编号，将重新拆分该段翻译");
      numbered.set(number, field[2].replace(/\s+/gu, " ").trim());
      current = number;
    }
    for (const [number, value] of numbered) {
      const entry = core.get(number);
      if (/(?:\d+\s*[:：]\s*){3,}/u.test(value) || /(?:^|\s)\d+\s*[:：]\s+(?!\d)/u.test(value)) {
        throw new Error("谷歌回复混入编号或缺少条目分隔，将重新拆分该段翻译");
      }
      if (value.length > Math.max(120, entry.sourceLength * 3)) {
        throw new Error("谷歌回复疑似把多条字幕合成一段，将重新拆分该段翻译");
      }
      if (value) translations.set(entry.cueId, value);
    }
    if (!allowMissing && translations.size !== core.size) throw new Error("谷歌回复缺少正文编号，未写入译文");
    return translations;
  }
  const numberedEntries = entries.filter(entry => Number.isFinite(entry.number));
  const expected = new Set(numberedEntries.map(entry => entry.number));
  for (const match of normalized.matchAll(/(?:^|\n|\/\/\/)\s*(\d[\d,\u00a0\u202f]*)\s*[:：]/gu)) {
    if (!expected.has(Number(match[1].replace(/[,\u00a0\u202f]/gu, "")))) throw new Error("谷歌回复编号不属于当前文本，未写入译文");
  }
  const labels = numberedEntries.map(entry => String(entry.number).split("").join("[,\\u00a0\\u202f]?")).join("|");
  // A webpage may render several numbered paragraphs on one DOM text line.
  const lineMatches = [...normalized.matchAll(new RegExp(`^\\s*(${labels})\\s*[:：]\\s*`, "gmu"))];
  const lineNumbers = new Set(lineMatches.map(match => Number(match[1].replace(/[,\u00a0\u202f]/gu, ""))));
  const boundaryMatches = [...normalized.matchAll(new RegExp(`(?:^|\\n|///)\\s*(${labels})\\s*[:：]\\s*`, "gu"))];
  const boundaryNumbers = new Set(boundaryMatches.map(match => Number(match[1].replace(/[,\u00a0\u202f]/gu, ""))));
  const core = entries.filter(entry => !entry.context);
  // Google uses /// BETWEEN entries. AI's /// English repair format is parsed elsewhere.
  const matches = entries.some(entry => entry.separator === "///") && core.some(entry => boundaryNumbers.has(entry.number)) ? boundaryMatches
    : core.some(entry => lineNumbers.has(entry.number)) && lineMatches.length > 1 ? lineMatches
    : [...normalized.matchAll(new RegExp(`(?<![\\d,])(${labels})\\s*[:：]\\s*`, "gu"))];
  for (const [index, match] of matches.entries()) {
    const number = Number(match[1].replace(/[,\u00a0\u202f]/gu, ""));
    if (numbered.has(number) || ambiguous.has(number)) {
      if (!allowMissing) throw new Error("谷歌回复出现重复编号，未写入译文");
      ambiguous.add(number);
      numbered.delete(number);
      continue;
    }
    numbered.set(number, normalized.slice(match.index + match[0].length, matches[index + 1]?.index).replace(/\s+/gu, " ").trim());
  }
  for (const entry of entries.filter(entry => !entry.context)) {
    const value = numbered.get(entry.number);
    if (!value) {
      if (allowMissing) continue;
      throw new Error("谷歌回复缺少正文编号，未写入译文；可打开谷歌翻译查看。");
    }
    translations.set(entry.cueId, value);
  }
  return translations;
}

export function googleTranslateUrl(text, target) {
  const url = new URL("https://translate.google.com/");
  url.search = new URLSearchParams({ sl: "auto", tl: googleLanguage(target), text, op: "translate" }).toString();
  return url.href;
}
