// 与页面划词使用相同的分词方式；只需要判断是否超过四个词。
const segmenter = typeof Intl !== "undefined" && Intl.Segmenter
  ? new Intl.Segmenter(undefined, {granularity:"word"}) : null;

export function isLongSelection(value) {
  const text = String(value ?? "");
  let words = 0;
  if (segmenter) {
    for (const segment of segmenter.segment(text)) if (segment.isWordLike && ++words > 4) return true;
  } else {
    for (const _match of text.matchAll(/[\p{L}\p{N}]+(?:['’‐-][\p{L}\p{N}]+)*/gu)) if (++words > 4) return true;
  }
  return false;
}
