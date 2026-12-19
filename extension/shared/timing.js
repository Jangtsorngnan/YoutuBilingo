export function formatEditorTime(value) {
  if (!Number.isFinite(value) || value < 0) return "";
  const millis = Math.round(value * 1000), total = Math.floor(millis / 1000);
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
  const seconds = String(total % 60).padStart(2, "0");
  const fraction = millis % 1000 ? "." + String(millis % 1000).padStart(3, "0").replace(/0+$/u, "") : "";
  return `${hours ? hours + ":" + String(minutes).padStart(2, "0") : minutes}:${seconds}${fraction}`;
}

export function parseEditorTime(value) {
  const text = String(value).trim();
  if (!text) return null;
  let total;
  if (/^\d+(?:\.\d{1,3})?$/u.test(text)) total = Number(text);
  else {
    const match = text.match(/^(?:(\d+):)?(\d+):(\d{1,2})(?:\.(\d{1,3}))?$/u);
    if (match && Number(match[3]) < 60 && (!match[1] || Number(match[2]) < 60)) {
      total = Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number("0." + (match[4] || "0"));
    }
  }
  if (!Number.isFinite(total) || total < 0) throw new Error("时间格式应为 分:秒，例如 20:10.15；也可填 时:分:秒 或总秒数");
  return total;
}

export function normalizeSubtitleOffset(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(Math.max(-5, Math.min(5, number)) * 10) / 10 : 0;
}

export function shiftCueTimes(cues, offset) {
  const shift = normalizeSubtitleOffset(offset);
  if (!shift) return cues;
  const milliseconds = (seconds) => Math.round(seconds * 1000) / 1000;
  return cues.map((cue) => {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end)) return cue;
    const start = milliseconds(Math.max(0, cue.start + shift));
    const end = milliseconds(Math.max(start + 0.1, cue.end + shift));
    const wordSpans = Array.isArray(cue.wordSpans) ? cue.wordSpans.map((word) => ({
      ...word,
      start: Number.isFinite(word.start) ? milliseconds(Math.max(0, word.start + shift)) : word.start,
      end: Number.isFinite(word.end) ? milliseconds(Math.max(0, word.end + shift)) : word.end
    })) : cue.wordSpans;
    return { ...cue, start, end, ...(wordSpans ? { wordSpans } : {}) };
  });
}
