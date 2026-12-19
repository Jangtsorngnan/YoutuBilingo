// Text boundaries are independent of caption blocks. Unmarked blocks and
// multiword timestamp blocks use estimated subdivisions; only intact genuine
// single-word timestamps are exported as wordSpans.

export const ABBREVIATIONS = new Set([
  "mr.", "mrs.", "ms.", "dr.", "prof.", "sr.", "jr.", "st.", "vs.",
  "etc.", "e.g.", "i.e."
]);

export const SEGMENTATION_ENGINE = "spoken-phrases-v7";
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

export function hasSemanticBreak(text) {
  return /^[^\s/]+\/$/u.test(String(text).trim());
}

export function stripSemanticBreaks(text) {
  return String(text??'').replace(/(^|\s)\/\\+(?=\s|$)/gu,'$1').replace(/(^|\s)([^\s/]+)\/(?=\s|$)/gu,'$1$2').replace(/(^|\s)\/(?=\s|$)/gu,'$1').trim();
}

export function hasSegmentPause(words,first,last) {
  return [words[first],words[last]].some(word=>word?.pauseBefore?.seconds>=.25);
}

function speechWord(text) {
  return stripSemanticBreaks(text).replace(/[,.;:!?，。？！；：、､｡،؛؟۔।॥።։]+["'”’」』)\]]*$/u, "").toLowerCase();
}

function tokenizeCue(cue) {
  const text = String(cue.text ?? "");
  const matches = [...text.matchAll(/\S+/gu)];
  if (!matches.length) return [];
  const stored = cue.wordSpans;
  if (Array.isArray(stored) && stored.length === matches.length &&
      stored.every((word, index) => speechWord(word.text) === speechWord(matches[index][0]) && Number.isFinite(word.start) && Number.isFinite(word.end))) {
    // A timestamp block can contain several words. Subdivide only that block;
    // its anchors remain intact, but these subdivisions are estimates.
    return sentenceTokens(stored.map((word, index) => {
      let first = index, last = index;
      while (first > 0 && stored[first - 1].start === word.start && stored[first - 1].end === word.end) first--;
      while (last + 1 < stored.length && stored[last + 1].start === word.start && stored[last + 1].end === word.end) last++;
      if (first === last) return { ...word, text:matches[index][0], estimated: Boolean(word.estimated) };
      const group = stored.slice(first, last + 1);
      const total = group.reduce((sum, item) => sum + item.text.length + 1, 0);
      const offset = group.slice(0, index - first).reduce((sum, item) => sum + item.text.length + 1, 0);
      const duration = Math.max(0, word.end - word.start);
      return { ...word, text:matches[index][0], start: word.start + duration * offset / total,
        end: word.start + duration * (offset + word.text.length + 1) / total, estimated: true, anchored: true };
    }));
  }
  if(Array.isArray(stored) && stored.length && UNSPACED_SCRIPT.test(text) && stored.every(word=>Number.isFinite(word.start)&&Number.isFinite(word.end))){
    let cursor=0;
    const aligned=stored.map(word=>{
      const index=text.indexOf(word.text,cursor);
      if(index<0||text.slice(cursor,index).trim())return null;
      const joinPrevious=cursor>0&&index===cursor;cursor=index+word.text.length;
      return {...word,joinPrevious,estimated:Boolean(word.estimated)};
    });
    if(aligned.every(Boolean)&&!text.slice(cursor).trim())return sentenceTokens(aligned);
  }
  const start = Number.isFinite(cue.start) ? cue.start : null;
  const end = Number.isFinite(cue.end) ? cue.end : null;
  const duration = start !== null && end !== null ? Math.max(0, end - start) : 0;
  return sentenceTokens(matches.map((match) => ({
    text: match[0],
    start: start === null ? null : start + duration * match.index / text.length,
    end: end === null ? null : start + duration * (match.index + match[0].length) / text.length,
    estimated: true
  })));
}

function sentenceTokens(words) {
  return words.flatMap(word => {
    if (/:\/\/|@/u.test(word.text) || /^(?:[A-Za-z]\.){2,}/u.test(word.text)) return [word];
    const cuts = [0];
    for (const match of word.text.matchAll(/[?!？！。｡؟۔।॥።։]+["'”’」』)\]]*|\.["'”’」』)\]]*(?=["“‘「『]*[\p{L}])|[,;:，；：、､،؛—–](?=[\p{L}])|--(?=[\p{L}])/gu)) {
      const end = match.index + match[0].length;
      if (match[0] === "." && (/^[A-Z]\.$/u.test(word.text.slice(cuts.at(-1), end)) ||
          /\.(?:com|org|net|edu|gov|io|ai|co)(?=[./:#?]|$)/iu.test(word.text.slice(match.index)))) continue;
      if (end < word.text.length && /^["“‘「『]*[\p{L}\p{N}]/u.test(word.text.slice(end)) &&
          (/[,:;，；：、､،؛—–]/u.test(match[0]) || match[0] === "--" || endsSentence(word.text.slice(cuts.at(-1), end)))) cuts.push(end);
    }
    if (cuts.length === 1) return [word];
    cuts.push(word.text.length);
    return cuts.slice(0, -1).map((start, index) => ({ ...word, joinPrevious:index>0 || Boolean(word.joinPrevious), text: word.text.slice(start, cuts[index + 1]),
      start: Number.isFinite(word.start) ? word.start + (word.end - word.start) * start / word.text.length : null,
      end: Number.isFinite(word.end) ? word.start + (word.end - word.start) * cuts[index + 1] / word.text.length : null,
      estimated: true }));
  });
}

function plainWord(text) {
  return text.trim().toLowerCase().replace(/^[.,?!;:"'“”‘’「」『』。？！、､｡،؛؟۔।॥።։]+|[.,?!;:"'“”‘’「」『』。？！、､｡،؛؟۔।॥።։]+$/gu, "");
}

function speakerSwitchStart(text) {
  return /^(?:<<|>>)(?=\S|$)/u.test(String(text || "").trim());
}

function speakerSwitchOnly(text) {
  return /^(?:<<|>>)$/u.test(String(text || "").trim());
}

function retainSentenceMarks(existing, incoming) {
  if (!existing || !incoming || plainWord(existing.text) !== plainWord(incoming.text) ||
      endsSentence(existing.text)) return;
  // Roll-up revisions may add commas as well as sentence endings. Retain the
  // stronger boundary without changing the original speech timestamp.
  if (!endsSentence(incoming.text) &&
      (!endsConditionalPunctuation(incoming.text) || endsConditionalPunctuation(existing.text))) return;
  const marks = incoming.text.match(/[,;:.!?，；：。？！、､｡،؛؟۔।॥።։]+["'”’」』)\]]*$/u)?.[0];
  if (marks) existing.text = existing.text.replace(/[,.;:!?，。？！；：、､｡،؛؟۔।॥።։]+["'”’」』)\]]*$/u, "")
    .replace(/["'”’」』]+$/u, "") + marks;
}

function wordKeys(tokens) {
  return tokens.map((token) => plainWord(token.text));
}

function collapseCueRepeats(tokens, cue) {
  if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || !tokens.length) return tokens;
  // Roll-up captions can display the same line twice inside one very short cue.
  if (tokens.length / Math.max(0.1, cue.end - cue.start) < 8.5) return tokens;
  let result = tokens;
  for (let pass = 0; pass < 4; pass += 1) {
    const keys = wordKeys(result);
    let best = null;
    for (let first = 0; first < keys.length; first += 1) {
      for (let second = first + 3; second < Math.min(keys.length, first + 18); second += 1) {
        const gap = second - first;
        let length = 0;
        while (length < gap && second + length < keys.length &&
               keys[first + length] && keys[first + length] === keys[second + length]) length += 1;
        const spacing = second - first - length;
        const tailRevision = second + length === keys.length && first === 0 && spacing <= 8;
        if (length < 3 || (spacing > 2 && !tailRevision)) continue;
        if (!best || length > best.length) best = { first, second, length, tailRevision };
      }
    }
    if (!best) break;
    if (best.tailRevision && best.second - best.first - best.length > 2) {
      for (let index = 0; index < best.length; index++) retainSentenceMarks(result[best.first + index], result[best.second + index]);
      result = result.slice(0, best.second);
    } else {
      const replacement = result.slice(best.second, best.second + best.length)
        .map((token, index) => {
          const original = result[best.first + index];
          const retained = { ...token, start: original.start, end: original.end };
          retainSentenceMarks(retained, original);
          return retained;
        });
      result = [...result.slice(0, best.first), ...replacement, ...result.slice(best.second + best.length)];
    }
  }
  return result;
}

function matchingSuffixPrefix(history, incoming, allowSingle) {
  const oldKeys = wordKeys(history);
  const newKeys = wordKeys(incoming);
  for (let length = Math.min(oldKeys.length, newKeys.length); length >= (allowSingle ? 1 : 2); length -= 1) {
    if (newKeys.slice(0, length).every((key, index) => key && key === oldKeys[oldKeys.length - length + index])) return length;
  }
  return 0;
}

function coveredByHistory(history, incoming) {
  const oldKeys = wordKeys(history);
  const newKeys = wordKeys(incoming);
  for (let offset = oldKeys.length - newKeys.length; offset >= 0; offset -= 1) {
    if (newKeys.every((key, index) => key && key === oldKeys[offset + index])) {
      return { offset, trailing: oldKeys.length - offset - newKeys.length };
    }
  }
  return null;
}

function copiedSuffixLength(history, incoming, allowSingle) {
  const oldKeys = wordKeys(history);
  const newKeys = wordKeys(incoming);
  for (let length = Math.min(oldKeys.length, newKeys.length - 2); length >= (allowSingle ? 1 : 3); length -= 1) {
    for (let trailing = 0; trailing <= 2; trailing += 1) {
      const offset = oldKeys.length - trailing - length;
      if (offset < 0) continue;
      if (newKeys.slice(-length).every((key, index) => key && key === oldKeys[offset + index])) return length;
    }
  }
  return 0;
}

function historySuffixInsideCue(history, incoming) {
  const oldKeys = wordKeys(history);
  const newKeys = wordKeys(incoming);
  let best = null;
  for (let start = 1; start <= Math.min(3, newKeys.length - 4); start += 1) {
    for (let length = Math.min(oldKeys.length, newKeys.length - start - 1); length >= 3; length -= 1) {
      if (newKeys.slice(start, start + length)
        .every((key, index) => key && key === oldKeys[oldKeys.length - length + index])) {
        if (!best || length > best.length) best = { start, length };
        break;
      }
    }
  }
  return best;
}

export function flattenWords(cues,{usePauses=true,removeRollup=true}={}) {
  const words = [];
  let previousCue = null;
  const recentCues = [];
  for (const [cueIndex, cue] of cues.entries()) {
    let tokens = (removeRollup&&!cue.rollingCC?collapseCueRepeats(tokenizeCue(cue), cue):tokenizeCue(cue))
      .map((token) => ({ ...token, cueIndex }));
    if (!tokens.length) continue;
    const keys = wordKeys(tokens).join(" ");
    const nearby = previousCue && Number.isFinite(cue.start) && Number.isFinite(previousCue.end) &&
      cue.start <= previousCue.end + 0.16;
    const repeatedSpeech = !cue.rollingCC && nearby && keys === wordKeys(tokenizeCue(previousCue)).join(" ") &&
      cue.start >= previousCue.end - 0.001 && cue.end - cue.start > 0.3;
    const rolling = removeRollup && !cue.rollingCC && nearby && !repeatedSpeech && (cue.start < previousCue.end - 0.03 ||
      tokens.length / Math.max(0.1, cue.end - cue.start) >= 6 || cue.end - cue.start <= 0.3 ||
      previousCue.end - previousCue.start <= 0.3);
    if (rolling && recentCues.some((item) => cue.start - item.end <= 1.5 && item.keys === keys)) {
      const history = words.slice(-Math.max(32, tokens.length));
      const covered = coveredByHistory(history, tokens);
      if (covered) tokens.forEach((token, index) => retainSentenceMarks(history[covered.offset + index], token));
      previousCue = cue;
      continue;
    }
    if (rolling && words.length) {
      const history = words.slice(-32);
      const covered = coveredByHistory(history, tokens);
      if (covered && (tokens.length >= 3 || cue.end - cue.start <= 0.3)) {
        tokens.forEach((token, index) => retainSentenceMarks(history[covered.offset + index], token));
        if (covered.trailing === 1 && cue.end - cue.start <= 0.6 &&
            /^(?:to|of|a|an|the|and|or|but|that)$/u.test(plainWord(words.at(-1).text))) words.pop();
        previousCue = cue;
        recentCues.push({ keys, end: cue.end });
        if (recentCues.length > 8) recentCues.shift();
        continue;
      }
      const rapidRevision = cue.end-cue.start<=.6 || previousCue.end-previousCue.start<=.6;
      const revisionLike = rapidRevision || cue.end-cue.start<=2 || previousCue.end-previousCue.start<=2 || tokens.some(token=>!token.estimated);
      // Overlapping display lifetimes alone do not prove a rolling revision.
      // A single shared article or an internal repeated phrase can be speech.
      const prefix = matchingSuffixPrefix(history, tokens, rapidRevision);
      const suffix = revisionLike ? copiedSuffixLength(history, tokens, rapidRevision) : 0;
      const interior = revisionLike ? historySuffixInsideCue(history, tokens) : null;
      if (suffix > prefix && (!interior || suffix >= interior.length)) {
        const copied = tokens.slice(-suffix);
        const match = coveredByHistory(history, copied);
        if (match) copied.forEach((token, index) => retainSentenceMarks(history[match.offset + index], token));
        tokens = tokens.slice(0, -suffix);
      }
      else if (interior && interior.length > prefix) {
        for (let index = 0; index < interior.length; index++) retainSentenceMarks(history[history.length - interior.length + index], tokens[interior.start + index]);
        tokens = interior.start + interior.length === tokens.length
          ? tokens.slice(0, interior.start)
          : tokens.slice(interior.start + interior.length);
      }
      else {
        for (let index = 0; index < prefix; index++) retainSentenceMarks(history[history.length - prefix + index], tokens[index]);
        tokens = tokens.slice(prefix);
      }
    }
    if (removeRollup && tokens.length && previousCue && Number.isFinite(cue.start) && Number.isFinite(previousCue.end) &&
        cue.start > previousCue.end) tokens[0].cueGapBefore = cue.start - previousCue.end;
    for (const token of tokens) {
      if (speakerSwitchStart(token.text)) token.breakBefore = true;
      const leading = token.text.match(/^([,.;:!?，。？！；：、､｡،؛؟۔।॥።։]+|[—–]|--|\/(?=\s|$))(.*)$/u);
      if (leading && words.length) {
        const previous = words.at(-1);
        previous.text += leading[1];
        if (Number.isFinite(token.end)) previous.end = Math.max(previous.end ?? token.end, token.end);
        if (!leading[2]) continue;
        token.text = leading[2];
      }
      const last = words.at(-1);
      words.push(token);
    }
    recentCues.push({ keys, end: cue.end });
    if (recentCues.length > 8) recentCues.shift();
    previousCue = cue;
  }
  // Speaker markers have no spoken duration. Attach them to the following
  // word so a pause or sentence boundary cannot strand them on the old cue.
  const spoken = [];
  let pendingSpeaker = null;
  for (const word of words) {
    if (speakerSwitchOnly(word.text)) { pendingSpeaker = word; continue; }
    if (pendingSpeaker || speakerSwitchStart(word.text)) {
      // An untimed speaker marker shares its cue's first spoken word. Keep
      // the cue onset before fitting overlapping display lifetimes.
      if(pendingSpeaker&&pendingSpeaker.cueIndex===word.cueIndex&&(!removeRollup||word.estimated&&!word.anchored))
        word.start=pendingSpeaker.start;
      word.text = `>> ${word.text.replace(/^(?:(?:<<|>>)\s*)+/u, "")}`;
      word.breakBefore = true;
      pendingSpeaker = null;
    }
    spoken.push(word);
  }
  // No following speech: retain the original marker rather than inventing it.
  if (pendingSpeaker) spoken.push({ ...words.at(-1), text: ">>", breakBefore: true });
  if(removeRollup)normalizeEstimatedTimes(spoken);
  for (const pause of usePauses?wordPauseEvidence(spoken):[]) {
    spoken[pause.after].pauseBefore = pause;
    if (pause.hard) spoken[pause.after].breakBefore = true;
  }
  return spoken;
}

// Caption lifetimes can overlap even when their fresh speech is sequential.
// After roll-up removal, fit unanchored estimates into the next fresh onset.
// Genuine timestamps and the retained offset of a revised block stay intact.
function normalizeEstimatedTimes(words) {
  const groups = [];
  for (const word of words) {
    const previous = groups.at(-1);
    if (previous && previous.cueIndex === word.cueIndex) previous.words.push(word);
    else groups.push({cueIndex: word.cueIndex, words: [word]});
  }
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index], tokens = group.words;
    if (!tokens.every(word => word.estimated && !word.anchored)) continue;
    const start = tokens[0].start, end = Math.max(...tokens.map(word => word.end));
    const next = groups[index + 1]?.words[0]?.start;
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(next) || next <= start || next >= end) continue;
    const scale = (next - start) / (end - start);
    for (const word of tokens) {
      word.start = start + (word.start - start) * scale;
      word.end = start + (word.end - start) * scale;
    }
  }
}

// JSON3 supplies onsets, not spoken ends. Its intervals are optional cut
// candidates; they are never labelled as measured silence.
export function wordPauseEvidence(words,minimumSeconds=1,{useOnsetIntervals=false}={}) {
  return words.slice(1).flatMap((word,index)=>{
    const previous=words[index];
    let seconds=word.cueGapBefore||0,kind='caption-gap';
    if(!word.estimated&&!previous.estimated&&!previous.endIsNextStart){
      const gap=word.start-previous.end;
      if(gap>seconds){seconds=gap;kind='word-gap';}
    }
    if(useOnsetIntervals&&!word.estimated&&!previous.estimated&&previous.endIsNextStart){
      const interval=word.start-previous.start;
      if(interval>seconds){seconds=interval;kind='word-interval';}
    }
    return seconds>=minimumSeconds?[{after:index+1,seconds,kind,hard:true}]:[];
  });
}

export function endsSentence(text) {
  const value = text.trimEnd().replace(/["'”’」』\)\]]+$/u, "");
  if (/[?!？！。｡؟۔।॥።։]$/u.test(value)) return true;
  return value.endsWith(".") && !ABBREVIATIONS.has(value.toLowerCase()) &&
    !/^(?:[A-Za-z]\.){2,}$/u.test(value);
}

function endsConditionalPunctuation(text) {
  return /[,，:：;；、､،؛]["'”’」』)\]]*$/u.test(text.trimEnd());
}

function joinWords(words) {
  return words.map((word,index) => {
    const previous=words[index-1];
    const compact=word.joinPrevious || previous && previous.cueIndex!==word.cueIndex &&
      (UNSPACED_SCRIPT.test(previous.text) || UNSPACED_SCRIPT.test(word.text));
    return `${index&&!compact?' ':''}${stripSemanticBreaks(word.text)}`;
  }).join("")
    .replace(/\s+([,.;:!?，。？！；：])/gu, "$1")
    .replace(/([([{“‘])\s+/gu, "$1")
    .replace(/\s+([)\]}”’])/gu, "$1")
    .trim();
}

// Inspect saved or edited layouts without renumbering or changing their text.
// Importers can use this to distinguish an old layout from a fresh analysis.
export function sentenceBoundaryViolations(cues) {
  return cues.flatMap(cue => {
    const words = sentenceTokens([...String(cue.text || "").matchAll(/\S+/gu)].map(match => ({text:match[0]})));
    return words.flatMap((word, index) => index + 1 < words.length && endsSentence(word.text)
      ? [{ id: cue.id, after: word.text, next: words[index + 1].text }] : []);
  });
}

// Rebuild only validated boundaries; boundaries come from local rules or AI.
export function segmentEnglishCues(cues, {ends, settings={}} = {}) {
  const stream = prepareWordStream(cues,settings);
  return reconstructWordSegments(stream,ends ?? stream.locked);
}

export function assertAnalyzedLayout(cues,{checkSentenceBoundaries=true}={}) {
  if(!Array.isArray(cues)||!cues.length||cues.some((cue,index)=>!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.end<=cue.start||(index&&(cue.start<=cues[index-1].start||cue.start<cues[index-1].end-.001))))throw new Error('断句时间轴重叠或无效，未应用');
  if(checkSentenceBoundaries&&sentenceBoundaryViolations(cues).length)throw new Error('断句结果跨越句末标点，未保存或应用；原字幕保留');
  return cues;
}

export function prepareWordStream(cues,settings={}) {
  const discarded=[];
  const cleaned=cues.map(cue=>{
    const removed=[];
    const original=String(cue.text??'');
    const text=original.replace(/\[([^\]\n]*)\]|【([^】\n]*)】/gu,(whole,a,b,offset)=>{
      const inner=(a??b).trim();
      const censored=/^(?:[_*\s]+|bleep|beep|censored|哔|消音|脏话)$/iu.test(inner);
      if(censored)return settings.maskCensored?'***':whole;
      if(settings.hideBracketNotes){discarded.push({text:whole,cueId:cue.id,start:cue.start});removed.push([offset,offset+whole.length]);return ' ';}
      return whole;
    });
    // Keep original word anchors when removing labels, rather than reallocating time.
    const matches=[...original.matchAll(/\S+/gu)];
    const anchors=cue.wordSpans || tokenizeCue(cue);
    const wordSpans=anchors.length===matches.length?anchors.filter((word,index)=>!removed.some(([start,end])=>matches[index].index>=start&&matches[index].index<end)):cue.wordSpans;
    return {...cue,text,...(wordSpans?{wordSpans}: {})};
  });
  const words=flattenWords(cleaned,{usePauses:settings.usePauseBoundaries!==false,removeRollup:settings.removeRollup!==false}).map((word,index)=>({...word,number:index+1}));
  const locked=words.flatMap((word,index)=>[
    ...(index && word.breakBefore?[index]:[]),
    ...(settings.usePunctuationBoundaries!==false&&(endsSentence(word.text)||hasSemanticBreak(word.text))?[index+1]:[])
  ]);
  return {words,discarded,pauses:words.flatMap(word=>word.pauseBefore?[word.pauseBefore]:[]),locked:[...new Set([...locked,words.length])].filter(Boolean)};
}

export function validateWordEnds(stream,ends,repairs=[]) {
  const count=stream.words.length;
  if(!Array.isArray(ends)||!ends.length||ends.at(-1)!==count||ends.some((n,i)=>!Number.isInteger(n)||n<1||n>count||(i&&n<=ends[i-1])))throw new Error('切分编号必须升序、完整覆盖全部词，未应用');
  const used=new Set(ends);
  if(stream.locked.some(n=>!used.has(n)))throw new Error('切分跨越句末或换人边界，未应用');
  let last=0;
  for(const {start,end,text} of repairs){
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<=last||end<start||end>count||!String(text).trim()||ends.some(n=>n>=start&&n<end)||stream.locked.some(n=>n>=start&&n<end))throw new Error('原文修复范围重叠、越界或跨越切点，未应用');
    last=end;
  }
}

export function reconstructWordSegments(stream,ends,repairs=[]) {
  if(!stream.words.length)return [];
  validateWordEnds(stream,ends,repairs);
  let first=0;
  const segments=ends.map((end,index)=>{
    const words=stream.words.slice(first,end),startNumber=first+1;
    first=end;
    const pieces=[];
    for(let n=startNumber;n<=end;n++){
      const repair=repairs.find(r=>r.start===n);
      if (repair) {
        const tokens=repair.text.trim().split(/\s+/u), start=stream.words[n-1].start, finish=stream.words[repair.end-1].end;
        const weight=tokens.reduce((sum,text)=>sum+text.length,0);let cursor=start;
        for (const [i,text] of tokens.entries()) {
          const next=i===tokens.length-1?finish:cursor+(finish-start)*text.length/weight;
          pieces.push({text,start:cursor,end:next,estimated:true});cursor=next;
        }
        n=repair.end;
      } else pieces.push(stream.words[n-1]);
    }
    return {id:index+1,start:words[0].start,end:words.at(-1).end,text:joinWords(pieces),wordRange:[startNumber,end],
      ...(pieces.every(w=>Number.isFinite(w.start)&&Number.isFinite(w.end))?{wordSpans:pieces.map(({text,start,end,estimated,endIsNextStart,cueGapBefore})=>({text:stripSemanticBreaks(text),start,end,...(estimated?{estimated:true}:{}),...(endIsNextStart?{endIsNextStart:true}:{}),...(cueGapBefore?{cueGapBefore}: {})}))}:{})};
  });
  // Simultaneous or out-of-order source anchors cannot identify distinct cue
  // starts. Share their available interval in transcript order instead.
  const groups=[];
  for(const cue of segments){
    groups.push({start:cue.start,end:cue.end,cues:[cue]});
    while(groups.length>1&&groups.at(-2).start>=groups.at(-1).start){
      const right=groups.pop(),left=groups.pop();
      groups.push({start:Math.min(left.start,right.start),end:Math.max(left.end,right.end),cues:[...left.cues,...right.cues]});
    }
  }
  const timed=groups.flatMap((group,index)=>{
    if(group.cues.length===1&&group.end>group.start)return group.cues;
    const next=groups[index+1]?.start;
    const end=Number.isFinite(next)?(group.end>group.start?Math.min(group.end,next):next):group.end;
    if(!Number.isFinite(group.start)||!Number.isFinite(end)||end<=group.start)return group.cues;
    const weights=group.cues.map(cue=>Math.max(1,cue.text.length)),total=weights.reduce((a,b)=>a+b,0);
    let cursor=group.start;
    return group.cues.map((cue,i)=>{
      const start=cursor;cursor=i===group.cues.length-1?end:cursor+(end-group.start)*weights[i]/total;
      let wordCursor=start;
      const wordTotal=cue.wordSpans?.reduce((sum,word)=>sum+Math.max(1,word.text.length),0);
      const wordSpans=cue.wordSpans?.map((word,j,words)=>{
        const wordStart=wordCursor;
        wordCursor=j===words.length-1?cursor:wordCursor+(cursor-start)*Math.max(1,word.text.length)/wordTotal;
        const {endIsNextStart,...rest}=word;
        return {...rest,start:wordStart,end:wordCursor,estimated:true};
      });
      return {...cue,start,end:cursor,...(wordSpans?{wordSpans}:{})};
    });
  });
  return timed.map((cue,index,all)=>{
    const next=all[index+1]?.start;
    if(!Number.isFinite(next)||next<=cue.start||next>=cue.end)return cue;
    return {...cue,end:next,wordSpans:cue.wordSpans?.map(word=>({...word,end:Math.min(word.end,next)}))};
  });
}
