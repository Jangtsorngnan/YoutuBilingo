(() => {
if (window.__vcLearningMode) return;
function readingConfig(settings = {}) {
  const bound = (value,min,max,fallback) => Number.isFinite(Number(value)) ? Math.min(max,Math.max(min,Number(value))) : fallback;
  return {unit: Number(settings.readingUnitChars) === 1 ? 1 : 10,
    secondsPerTenChars: bound(settings.readingSecondsPerTenChars ?? settings.learningSecondsPerFiveWords,.1,20,.5),
    lettersPerHan: bound(settings.readingLettersPerHan,1,10,2.5)};
}
function readingSeconds(text, settings = {}, limits = {}) {
  const config = readingConfig(settings), value = String(text ?? "");
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
  const characters = (value.match(cjk) || []).length;
  const letters = (value.replace(cjk, "").match(/[\p{L}\p{N}]/gu) || []).length;
  const equivalentChars = characters + letters / config.lettersPerHan;
  return Math.min(limits.max ?? 3, Math.max(limits.min ?? .2, equivalentChars / 10 * config.secondsPerTenChars));
}
function readingDescription(settings = {}) {
  const config=readingConfig(settings), seconds=Number((config.secondsPerTenChars*config.unit/10).toFixed(3));
  return `等效字数＝汉字数＋外文字母数÷${config.lettersPerHan}（数字计入，空格、标点不计）\n停留＝等效字数÷${config.unit}×${seconds}秒`;
}
function wordTimeline(cue) {
  const tokens = [...String(cue.text).matchAll(/[\p{Script=Han}]|[^\s\p{Script=Han}]+/gu)];
  const duration = Math.max(0.01, cue.end - cue.start),spans=cue.wordSpans;
  const valid=Array.isArray(spans)&&spans.length===tokens.length&&spans.length&&spans.every((word,index)=>
    word.text===tokens[index][0]&&Number.isFinite(word.start)&&Number.isFinite(word.end)&&
    word.start>=cue.start&&word.end>word.start&&word.end<=cue.end&&(!index||word.start>=spans[index-1].start));
  return tokens.map((token,index)=>{
    if(!valid)return {text:token[0],index:token.index,start:cue.start+duration*index/tokens.length,end:cue.start+duration*(index+1)/tokens.length,estimated:true};
    let first=index,last=index;
    while(first>0&&spans[first-1].start===spans[index].start&&spans[first-1].end===spans[index].end)first--;
    while(last+1<spans.length&&spans[last+1].start===spans[index].start&&spans[last+1].end===spans[index].end)last++;
    const group=spans.slice(first,last+1),total=group.reduce((sum,w)=>sum+w.text.length+1,0);
    const offset=group.slice(0,index-first).reduce((sum,w)=>sum+w.text.length+1,0),word=spans[index],blockDuration=word.end-word.start;
    return {text:token[0],index:token.index,start:word.start+blockDuration*offset/total,
      end:word.start+blockDuration*(offset+word.text.length+1)/total,estimated:Boolean(word.estimated)||first!==last};
  });
}
const revealCache = new WeakMap();
const readingCache = new WeakMap();

function revealTime(cue, settings = {}) {
  const value = Number(settings.learningRevealFromEnd ?? 1);
  const count = Number.isFinite(value) ? Math.max(1, Math.min(20, Math.round(value))) : 1;
  const { text, start, end, wordSpans } = cue;
  const revealCache = revealTime.cache ||= new WeakMap();
  let cached = revealCache.get(cue);
  if (!cached || cached.text !== text || cached.start !== start || cached.end !== end || cached.wordSpans !== wordSpans) {
    cached = { text, start, end, wordSpans, timeline: wordTimeline(cue) };
    revealCache.set(cue, cached);
  }
  const last = cached.timeline[Math.max(0, cached.timeline.length - count)];
  return last ? (last.start + last.end) / 2 : start;
}
function paintWord(node, start, end, time, style = {}) {
  if (node.style.backgroundImage !== "none") node.style.backgroundImage = "none";
  if (node.style.backgroundClip !== "") node.style.backgroundClip = "";
  if (node.style.webkitBackgroundClip !== "") node.style.webkitBackgroundClip = "";
  const color = time >= start ? style.ktvActiveColor || "#ffffff" : style.ktvInactiveColor || "#9ca3af";
  // CSS normalizes hex colors to rgb(). Track the requested color separately
  // so identical animation frames do not keep writing the same style.
  if (node.__vcWordColor !== color) {
    node.style.color = color;
    node.__vcWordColor = color;
  }
}

function cueReadingSeconds(cue, text, settings) {
  const pace = settings.readingSecondsPerTenChars ?? settings.learningSecondsPerFiveWords;
  const ratio = settings.readingLettersPerHan;
  const readingCache = cueReadingSeconds.cache ||= new WeakMap();
  const saved = readingCache.get(cue);
  if (saved && saved.text === text && saved.pace === pace && saved.ratio === ratio) return saved.duration;
  const duration = readingSeconds(text, settings);
  readingCache.set(cue, { text, pace, ratio, duration });
  return duration;
}

function visibleTranslation(cues, translations, time, playbackRate = 1, settings = {}) {
  const rate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  let low = 0, high = cues.length - 1, candidate = -1;
  while (low <= high) { const mid = (low + high) >> 1; if (cues[mid].start <= time) { candidate = mid; low = mid + 1; } else high = mid - 1; }
  while (candidate >= 0 && !String(cues[candidate].text ?? "").trim() && !translations[cues[candidate].id]) candidate--;
  if (settings.learningVariant !== "delayed") {
    const cue = candidate >= 0 ? cues[candidate] : null;
    const text = cue ? translations[cue.id] : "";
    if (!text) return null;
    const duration = cueReadingSeconds(cue, text, settings);
    let next = candidate + 1;
    while (next < cues.length && !String(cues[next].text ?? "").trim() && !translations[cues[next].id]) next++;
    const hide = cue ? Math.min(cue.end, cues[next]?.start ?? cue.end, cue.start + duration * rate) : 0;
    return cue && text && time < hide ? { cue, text, reveal: cue.start, hide } : null;
  }
  for (let index = candidate; index >= 0; index--) {
    const cue = cues[index];
    if (!String(cue.text ?? "").trim() && !translations[cue.id]) continue;
    if (cue.end + 3 * rate <= time) break;
    const text = translations[cue.id];
    if (!text || !Number.isFinite(cue.end)) continue;
    const reveal = revealTime(cue, settings);
    if (time < reveal) continue;
    const hide = reveal + cueReadingSeconds(cue, text, settings) * rate;
    if (time < hide) return { cue, text, reveal, hide, estimated: !Array.isArray(cue.wordSpans) || !cue.wordSpans.length };
    // Never bring back an older translation after a newer one has expired.
    return null;
  }
  return null;
}
window.__vcLearningMode = { readingConfig, readingSeconds, readingDescription, wordTimeline, paintWord, revealTime, cueReadingSeconds, visibleTranslation };
})();
