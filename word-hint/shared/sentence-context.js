// 句子上下文算法（纯逻辑，可在 node --test 下测试，内容脚本把文本窗口交给后台使用）。
// 单次换行通常只是排版；空行、段落边界和句末标点才截断。
// 保护规则：缩写（Mr. / e.g. / U.S.）与小数（3.5）中的英文句点不当作句尾。

export const SENTENCE_END_RE = /[\n\r\u2028\u2029\u3002\uff0e\uff1b;!?\uff01\uff1f\u2014\u2013\u2026]/u;

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "miss", "dr", "prof", "rev", "hon", "sr", "jr", "st", "mt", "ft", "blvd", "ave",
  "vs", "etc", "eg", "ie", "cf", "al", "approx", "fig", "no", "inc", "co", "ltd", "dept", "corp",
  "gen", "col", "sgt", "capt", "sen", "rep", "bros", "est", "min", "max", "vol", "ed", "pp", "ch", "sec"
]);

function abbreviationStem(text, dotIndex) {
  // 从 '.' 向前收集字母与内部点号（如 e.g. → eg），转小写
  let i = dotIndex - 1;
  let out = "";
  while (i >= 0) {
    const ch = text[i];
    if (/[A-Za-z]/u.test(ch)) out = ch + out;
    else if (ch === ".") { /* 跳过缩写内部点 */ }
    else break;
    i--;
  }
  return out.toLowerCase();
}

// 判断 text[index] 是否真的是句子边界字符。
export function isSentenceEndAt(text, index) {
  const ch = text[index];
  if (!ch) return true;
  if (/[\n\r\u2028]/u.test(ch)) {
    let left = index, right = index + 1;
    while (left > 0 && /[\s\u2028\u2029]/u.test(text[left - 1])) left--;
    while (right < text.length && /[\s\u2028\u2029]/u.test(text[right])) right++;
    const breaks = text.slice(left, right).match(/\r\n|[\n\r\u2028\u2029]/gu) || [];
    return breaks.length > 1 || breaks.includes('\u2029');
  }
  if (ch === ".") {
    const prev = text[index - 1];
    const next = text[index + 1];
    if (/\d/u.test(prev) && /\d/u.test(next)) return false;      // 小数 3.5
    if (/[A-Za-z]/u.test(next)) return false;                    // 缩写内点 U.S.A / e.g
    if (ABBREVIATIONS.has(abbreviationStem(text, index))) return false; // Mr. Dr. e.g. 等
    // 句点后为空格+大写或结尾 → 句尾；后为空格+小写/数字/符号 → 不视为句尾
    let i = index + 1;
    while (i < text.length && /\s/u.test(text[i])) i++;
    const after = text[i];
    if (i >= text.length) return true;
    if (/[A-Z]/u.test(after)) return true;
    return false;
  }
  return SENTENCE_END_RE.test(ch);
}

function normalizeContext(text) {
  return text
    // 书籍排版常在词中插入断行或拆开撇号缩写。
    .replace(/([\p{L}\p{M}])[-\u00ad]\s*(?:\r\n|[\n\r\u2028])\s*(?=[\p{Ll}\p{M}])/gu, '$1')
    .replace(/(['’])\s*(?:\r\n|[\n\r\u2028])\s*(?=[\p{L}\p{M}])/gu, '$1')
    .replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])\s*(?:\r\n|[\n\r\u2028])\s*(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu, '$1')
    .replace(/\s+/gu, ' ').trim();
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

// 从文本窗口（text）中，以 [from, to) 为选中区间，向前/向后找断句符，返回完整句与前后文。
// 找不到断句符时以窗口边界为硬边界；按 maxSentenceChars / maxContextChars 截断。
export function extractSentenceContext(text, from, to, options = {}) {
  const maxSentenceChars = clamp(options.maxSentenceChars, 20, 4000, 600);
  const maxContextChars = clamp(options.maxContextChars, 0, 2000, 200);
  const includeBeforeAfter = options.includeBeforeAfter !== false;
  const source = String(text ?? "");
  const start = Math.max(0, Math.min(source.length, Math.floor(Number(from) || 0)));
  const end = Math.max(start, Math.min(source.length, Math.floor(Number(to) || start)));

  // 向前找句首：从选中起点向前，遇断句符停（断句符之后一个字符作为句首）
  let sentenceStart = start;
  while (sentenceStart > 0) {
    const idx = sentenceStart - 1;
    if (isSentenceEndAt(source, idx)) break;
    sentenceStart--;
  }
  // 向后找句尾：从选中终点向后，遇断句符停（包含该断句符）
  let sentenceEnd = end;
  while (sentenceEnd < source.length) {
    if (isSentenceEndAt(source, sentenceEnd)) { sentenceEnd++; break; }
    sentenceEnd++;
  }
  // 再向前找上一句的起点（用于 {before}）：跳过紧邻当前句的断句符，再找更早的断句符
  let beforeStart = sentenceStart;
  if (beforeStart > 0) {
    let cursor = beforeStart - 1;
    while (cursor >= 0 && isSentenceEndAt(source, cursor)) cursor--;       // 跳过 boundary1
    while (cursor >= 0 && !isSentenceEndAt(source, cursor)) cursor--;      // 找 boundary0
    beforeStart = cursor < 0 ? 0 : cursor + 1;
  }
  // 再向后找下一句的终点（用于 {after}）：从当前句尾向后找下一个断句符
  let afterEnd = sentenceEnd;
  while (afterEnd < source.length) {
    if (isSentenceEndAt(source, afterEnd)) { afterEnd++; break; }
    afterEnd++;
  }

  // 长句截断：句子过长时以选中词为中心保留 maxSentenceChars
  const rawSentence = source.slice(sentenceStart, sentenceEnd);
  let sentence = normalizeContext(rawSentence);
  if (sentence.length > maxSentenceChars) {
    const relFrom = Math.max(0, start - sentenceStart);
    const relTo = Math.min(rawSentence.length, end - sentenceStart);
    let cutFrom = Math.max(0, relFrom - Math.floor(maxSentenceChars / 2));
    let cutTo = Math.min(rawSentence.length, relTo + Math.floor(maxSentenceChars / 2));
    if (cutTo - cutFrom > maxSentenceChars) cutTo = cutFrom + maxSentenceChars;
    sentence = normalizeContext(rawSentence.slice(cutFrom, cutTo));
    if (cutFrom > 0) sentence = "…" + sentence.replace(/^[\s\u2026]+/u, "");
    if (cutTo < rawSentence.length) sentence = sentence.replace(/[\s\u2026]+$/u, "") + "…";
    sentence = sentence.trim();
  }

  const before = includeBeforeAfter ? normalizeContext(source.slice(beforeStart, sentenceStart))
    .replace(/[\s\u2014\u2013\u2026]+$/u, "").trim() : "";
  const after = includeBeforeAfter ? normalizeContext(source.slice(sentenceEnd, afterEnd)) : "";
  const trimmedBefore = before.length > maxContextChars ? before.slice(-maxContextChars).replace(/^[\s\u2026]+/u, "") : before;
  const trimmedAfter = after.length > maxContextChars ? after.slice(0, maxContextChars).replace(/[\s\u2026]+$/u, "") : after;

  return {
    sentence: sentence || normalizeContext(source.slice(Math.max(0, start - 60), Math.min(source.length, end + 60))) || "（未能截取完整句子）",
    before: trimmedBefore,
    after: trimmedAfter,
    sentenceStart,
    sentenceEnd
  };
}

export function hashLookup(word, sentence, promptTemplate, model) {
  // djb2 字符串哈希，用于结果缓存键
  let hash = 5381;
  for (const part of [word, sentence, promptTemplate, model]) {
    const value = String(part ?? "");
    for (let i = 0; i < value.length; i++) {
      hash = ((hash << 5) + hash + value.charCodeAt(i)) >>> 0;
    }
    hash = ((hash << 5) + hash + 0x7e) >>> 0;
  }
  return hash.toString(36);
}
