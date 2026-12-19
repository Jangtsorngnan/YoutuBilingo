import { projectCues } from "./local-project.js";

const alignedWordCache=new WeakMap();
// Keep original anchors for unchanged words and use the replaced span for new words.
export function correctedWordSpans(cue,text){
  const cached=alignedWordCache.get(cue);
  if(cached?.text===text)return cached.spans;
  const old=cue.text.match(/\S+/gu)||[],words=text.match(/\S+/gu)||[],source=cue.wordSpans;
  if(!source?.length||source.length!==old.length||!words.length)return undefined;
  const rows=Array.from({length:old.length+1},()=>new Uint32Array(words.length+1));
  for(let i=old.length-1;i>=0;i--)for(let j=words.length-1;j>=0;j--)
    rows[i][j]=old[i]===words[j]?rows[i+1][j+1]+1:Math.max(rows[i+1][j],rows[i][j+1]);
  const matches=[];let i=0,j=0;
  while(i<old.length&&j<words.length){
    if(old[i]===words[j]){matches.push([i++,j++]);continue;}
    if(rows[i+1][j]>=rows[i][j+1])i++;else j++;
  }
  const spans=[];let oldStart=0,newStart=0;
  for(const [oldEnd,newEnd] of [...matches,[old.length,words.length]]){
    const oldCount=oldEnd-oldStart,newCount=newEnd-newStart;
    const first=source[oldStart]||source[oldStart-1],last=oldCount?source[oldEnd-1]:first;
    for(let k=0;k<newCount;k++){
      const anchor=oldCount===newCount?source[oldStart+k]:first;
      spans.push({...anchor,text:words[newStart+k],...(oldCount===newCount?{}:{end:last.end,estimated:true})});
    }
    if(oldEnd<old.length)spans.push({...source[oldEnd],text:words[newEnd]});
    oldStart=oldEnd+1;newStart=newEnd+1;
  }
  alignedWordCache.set(cue,{text,spans});return spans;
}

export function workingCaptionCues(cues, addedCues = []) {
  if (!addedCues.length) return cues;
  return projectCues([...cues, ...addedCues]);
}

export function newCaptionCue(cues, start, end, text) {
  return projectCues([{id: Math.max(0, ...cues.map(cue => cue.id)) + 1, start, end, text}])[0];
}

// Timing edits belong to the working timeline; the captured source stays untouched.
export function applyCueTimingEdits(cues, edits = {}) {
  if (!Object.keys(edits).length) return cues;
  return cues.map(cue => {
    const edit = edits[cue.id];
    if (!edit) return cue;
    try {
      const [changed] = projectCues([{ ...cue, start: edit.start, end: edit.end }]);
      if (changed.start === cue.start && changed.end === cue.end) return cue;
      delete changed.wordSpans;
      return changed;
    } catch { return cue; }
  }).sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
}

export function editCaption({ cues, corrections = {}, translations = {}, timingEdits = {} }, id, changes) {
  const source = cues.find(cue => cue.id === id);
  if (!source) throw new Error("字幕已不存在");
  const text = String(changes.text ?? corrections[id] ?? source.text);
  const [validated] = projectCues([{ ...source, text,
    start: changes.start === undefined ? source.start : changes.start,
    end: changes.end === undefined ? source.end : changes.end }]);
  const nextCorrections = { ...corrections }, nextTranslations = { ...translations }, nextTiming = { ...timingEdits };
  if (text === source.text) delete nextCorrections[id];
  else nextCorrections[id] = text;
  if (changes.translation !== undefined) nextTranslations[id] = String(changes.translation);
  if (validated.start !== source.start || validated.end !== source.end) nextTiming[id] = { start: validated.start, end: validated.end };
  else delete nextTiming[id];
  return { corrections: nextCorrections, translations: nextTranslations, timingEdits: nextTiming };
}
