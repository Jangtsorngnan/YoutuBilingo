import { parseJson3, parseTimedText } from "./captions.js";

function tokens(value) {
  return String(value).toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

function repeatedBlock(words) {
  let longest = 0;
  for (let first = 0; first < words.length; first += 1) {
    for (let second = first + 3; second < Math.min(words.length, first + 18); second += 1) {
      let length = 0;
      while (length < second - first && second + length < words.length &&
             words[first + length] === words[second + length]) length += 1;
      longest = Math.max(longest, length);
    }
  }
  return longest >= 3 ? longest : 0;
}

export function captionSourcePenalty(cues) {
  if (!cues.length) return Number.POSITIVE_INFINITY;
  const first = cues.find((cue) => Number.isFinite(cue.start))?.start ?? 0;
  const sample = cues.filter((cue) => cue.start === null || cue.start < first + 90).slice(0, 180);
  let penalty = 0;
  let wordCount = 0;
  const recent = [];
  for (const cue of sample) {
    const words = tokens(cue.text);
    wordCount += words.length;
    const duration = Math.max(0.1, (cue.end ?? 0) - (cue.start ?? 0));
    if (words.length >= 4) penalty += Math.max(0, words.length / duration - 6) * 0.3;
    if (duration <= 0.15 && words.length >= 3) penalty += 3;
    penalty += repeatedBlock(words) * 0.7;
    const key = words.join(" ");
    if (key && recent.some((item) => item.key === key && cue.start - item.end <= 1.5)) penalty += Math.min(6, words.length);
    recent.push({ key, end: cue.end ?? cue.start ?? 0 });
    if (recent.length > 6) recent.shift();
  }
  return penalty / Math.max(1, wordCount);
}

export function chooseCaptionSource(formats) {
  for (const format of ["json3", "vtt"]) {
    const item = formats?.find((entry) => entry.format === format);
    if (!item) continue;
    try {
      const cues = format === "json3" ? parseJson3(item.text) : parseTimedText(item.text);
      if (!cues.length) continue;
      return { ...item, cues, penalty: captionSourcePenalty(cues) };
    } catch { /* 单个格式损坏时尝试另一个格式 */ }
  }
  throw new Error("字幕轨道没有可读取的文字");
}
