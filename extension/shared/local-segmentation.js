import {prepareWordStream,wordPauseEvidence,ABBREVIATIONS,reconstructWordSegments,assertAnalyzedLayout,stripSemanticBreaks} from './segmenter.js';
import {englishToken,englishClauseStart,hasEnglishPredicate,protectedEnglishBoundary,englishClauseBoundary} from './english-boundaries.js';

export function localSegmentationSignature(settings={}) {
  return JSON.stringify(['spoken-phrases-v7',settings.cutPauseEnabled!==false,
    settings.cutGrammarEnabled!==false,settings.cutLongWords??20,settings.cutPauseSeconds??1,
    settings.cutGrammarStrategy??'standard',settings.segmentationLanguage??'',Boolean(settings.hideBracketNotes),Boolean(settings.maskCensored)]);
}

const unspacedScript=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
function useEnglishGrammar(cues,settings) {
  const language=String(settings.segmentationLanguage||'').trim();
  if(/^en(?:[-_]|$)/iu.test(language))return true;
  if(language&&!/^(?:auto|automatic|und|local|自动识别|导入字幕)$/iu.test(language))return false;
  const text=cues.slice(0,30).map(cue=>cue.text).join(' ');
  return !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Hangul}]/u.test(text) &&
    /\b(?:the|and|you|your|we|our|they|their|i|he|she|this|that|is|are|was|were|have|has|will|would|what|which)\b/iu.test(text);
}

// Re-cut the original anchors, applying edits from the current layout only once.
export function segmentationSourceCues(rawCues,currentCues=rawCues,corrections={},settings={}) {
  if(!Object.keys(corrections).length && currentCues===rawCues)return rawCues;
  const streamSettings={...settings,usePauseBoundaries:false,usePunctuationBoundaries:false};
  const source=prepareWordStream(rawCues,streamSettings);
  const current=prepareWordStream(currentCues,streamSettings);
  // Word numbers change after insertions/deletions; keep the edited anchors instead.
  if(source.words.length!==current.words.length)return currentCues.map(cue=>
    Object.hasOwn(corrections,cue.id)?{...cue,text:corrections[cue.id]}:cue);
  const sameLayout=rawCues.length===currentCues.length && rawCues.every((cue,i)=>cue.id===currentCues[i].id);
  const ranges=new Map();
  for(const [i,word] of (sameLayout?source:current).words.entries()){
    const range=ranges.get(word.cueIndex)||[i+1,i+1];range[1]=i+1;ranges.set(word.cueIndex,range);
  }
  const edits=currentCues.flatMap((cue,i)=>{
    if(sameLayout && !cue.wordRange && !Object.hasOwn(corrections,cue.id) && cue.text===rawCues[i].text)return [];
    const range=cue.wordRange||ranges.get(i);
    if(!range)return [];
    const original=source.words.slice(range[0]-1,range[1]).map(w=>w.text).join(' ');
    const text=corrections[cue.id]??cue.text;
    return stripSemanticBreaks(original).replace(/\s+([,.;:!?])/gu,'$1')===stripSemanticBreaks(text)?[]:[{range,text}];
  });
  if(!edits.length)return rawCues;
  const ends=new Set(source.words.flatMap((word,i)=>word.cueIndex!==source.words[i+1]?.cueIndex?[i+1]:[]));
  for(const end of source.locked)ends.add(end);
  const editsByStart=new Map();
  for(const edit of edits){
    const [first,last]=edit.range;
    editsByStart.set(first,edit);
    for(let end=first;end<last;end++)ends.delete(end);
    if(first>1)ends.add(first-1);ends.add(last);
  }
  return reconstructWordSegments(source,[...ends].sort((a,b)=>a-b)).map(cue=>{
    const edit=editsByStart.get(cue.wordRange[0]);
    return edit?.range[1]===cue.wordRange[1]?{...cue,text:edit.text}:cue;
  });
}

export function analyzeLocalCues(cues,settings={}) {
  const result=analyzeLocalSegmentation(cues,{...settings,cutLocalEnabled:true});
  return assertAnalyzedLayout(reconstructWordSegments(result.stream,result.preEnds));
}


// Score a sequence of boundaries together. A good cut must leave readable
// speech on both sides, including at the end of a long unpunctuated run.
function speechEnds(stream,text,first,last,threshold,useTime) {
  const words=stream.words;
  const limit=Math.min(13,Math.max(6,threshold));
  const candidates=[{at:first,cost:0}];
  for(let cut=first+1;cut<last;cut++){
    // A fixed context avoids copying the entire transcript for every word.
    const begin=Math.max(first,cut-24),context=text.slice(begin,Math.min(last,cut+16)),k=cut-begin;
    const left=englishToken(text[cut-1]),next=englishToken(text[cut]);
    const right=englishToken(text[cut+1]);
    if(ABBREVIATIONS.has(text[cut-1].toLowerCase()))continue;
    const prev=words[cut-1],word=words[cut];
    const gap=useTime?Math.max(word.cueGapBefore||0,word.start-prev.end):0;
    const onset=useTime&&!prev.estimated&&prev.endIsNextStart?word.start-prev.start:0;
    const pause=gap>=.35 || onset>=.75;
    const transition=/^(okay|ok|anyway|alright|well|wait|listen|look|now|then|actually|basically|yeah|maybe|so|but|because|unless|when|if|why|what|how|where|where's|let's|here's|that's|there's)$/u.test(next);
    const personal=/^(i|you|he|she|it|they|we)(?:'m|'re|'s|'ll|'ve|'d)?$/u.test(next);
    const starts=transition||personal||/^(and|or|the|this|that|these|those|a|an|your|my|our|their|his|her|in|from|with|for|on|at|after|before|while|since|during|without|until|who|which|also|uh|um|oh)$/u.test(next);
    if(!starts&&!pause&&!word.ccLine&&!word.ccOnset&&word.cueIndex===prev.cueIndex&&!/[,;:]$/.test(prev.text))continue;
    if(protectedEnglishBoundary(context,k))continue;
    if(/^(uh|um|oh|okay|actually|anyway|maybe|really|very|gonna|wanna|let|let's|every|each|other|some|any|more|much|many|such|then|also|please)$/u.test(left)&&!pause)continue;
    if(left==='of'||left==='to'||left==='the'||left==='a')continue;
    const clause=englishClauseBoundary(context,k);
    const subject=personal&&englishClauseStart(context.slice(k));
    let score=clause||subject?5:transition?4:personal?2:starts?1:0;
    if(/[,;:]$/u.test(prev.text))score+=5;
    if(/^(and|but|so|because|then|now|when|if)$/u.test(next)&&!clause&&/^(i|you|he|she|it|they|we|then)$/u.test(right))score+=2;
    if(/^(right|there|here|again|today|now|okay|whatever|it|them|too|yeah|done)$/u.test(left))score+=1;
    if(left===next || /^(and|or|but|because|so|if|when)$/u.test(left))score-=4;
    if(word.ccOnset || word.cueIndex!==prev.cueIndex)score+=.5;
    if(word.ccLine)score+=.5;
    if(pause)score+=2;
    if(score<=0)continue;
    candidates.push({at:cut,penalty:6-Math.min(7,score)});
  }
  candidates.push({at:last,penalty:0});
  for(let j=1;j<candidates.length;j++){
    const target=candidates[j],end=target.at;
    target.cost=Infinity;
    for(let i=j-1;i>=0;i--){
      const prev=candidates[i],start=prev.at,len=end-start;
      const seconds=useTime?words[end-1].end-words[start].start:0;
      const long=Math.max(0,len-limit),short=Math.max(0,4-len);
      let cost=prev.cost+target.penalty+short*short*3+long*long*.55;
      if(useTime)cost+=Math.max(0,1.2-seconds)**2*7+Math.max(0,seconds-5.5)**2*.6;
      if(cost<target.cost){target.cost=cost;target.prev=prev;}
      if(len>limit*2)break;
    }
  }
  const ends=[];
  for(let node=candidates.at(-1);node.prev;node=node.prev)ends.push(node.at);
  return ends.reverse();
}

// Punctuation runs first; optional pauses and grammar only add cuts.
export function analyzeLocalSegmentation(cues,settings={}) {
  const localEnabled=settings.cutLocalEnabled!==false;
  const stream=prepareWordStream(cues,{...settings,usePauseBoundaries:false,usePunctuationBoundaries:true});
  stream.requiredEnds=[...stream.locked];
  if(!stream.words.length)throw new Error('清理后没有可处理的原文');
  const threshold=Number(settings.cutLongWords)||20;
  const text=stream.words.map(word=>word.text);
  const simple=settings.cutGrammarStrategy==='simple';
  const english=useEnglishGrammar(cues,settings);
  const protectedBoundary=(cut,pause=false)=>simple||!english
    ? ABBREVIATIONS.has(text[cut-1].replace(/["'”’」』)\]]+$/u,'').toLowerCase())
    : ABBREVIATIONS.has(text[cut-1].toLowerCase()) ||
      protectedEnglishBoundary(text.slice(Math.max(0,cut-24),cut+16),Math.min(24,cut),{pause});
  // Prefix counts keep comparisons constant-time on long scripts without spaces.
  const chars=[0],unspaced=[0];
  if(!english)for(const value of text){
    chars.push(chars.at(-1)+Array.from(value).length);
    unspaced.push(unspaced.at(-1)+Number(unspacedScript.test(value)));
  }
  const compact=(first,last)=>!english&&unspaced[last]>unspaced[first];
  const size=(first,last)=>compact(first,last)?chars[last]-chars[first]:last-first;
  const rolling=cues.some(cue=>cue.rollingCC);
  const timedSpeech=rolling||cues.length>1||cues.some(cue=>cue.wordSpans?.length);
  const ends=new Set(stream.locked);
  if(localEnabled){
    let start=0;
    for(const end of [...ends].sort((a,b)=>a-b)){
      const pending=[[start,end]];
      while(pending.length){
        const [first,last]=pending.pop();
        if(!simple&&size(first,last)<=threshold)continue;
        const candidates=[];
        const margin=simple||compact(first,last)?1:4;
        for(let cut=first+margin;cut<=last-margin;cut++){
          if(!/(?:[,，;；:：、､،؛]|[—–]|--)["'”’」』)\]]*$/u.test(text[cut-1]))continue;
          if(!simple&&compact(first,last)&&(size(first,cut)<4||size(cut,last)<4))continue;
          if(protectedBoundary(cut))continue;
          candidates.push(cut);
        }
        if(!candidates.length)continue;
        const midpoint=(first+last)/2;
        const best=candidates.reduce((chosen,cut)=>Math.abs(cut-midpoint)<Math.abs(chosen-midpoint)?cut:chosen);
        ends.add(best);
        pending.push([first,best],[best,last]);
      }
      start=end;
    }
  }
  if(localEnabled&&settings.cutPauseEnabled!==false){
    for(const pause of wordPauseEvidence(stream.words,settings.cutPauseSeconds??1,
      {useOnsetIntervals:true})){
      if(ABBREVIATIONS.has(text[pause.after-1].replace(/["'”’」』)\]]+$/u,'').toLowerCase()))continue;
      if(rolling&&english&&!simple&&pause.seconds<3&&/^(?:the|an?|to|of|for|with|and|but|in|on|my|your)$/iu.test(text[pause.after-1]))continue;
      if(protectedBoundary(pause.after,true))continue;
      ends.add(pause.after);stream.words[pause.after].pauseBefore=pause;
      stream.pauses.push(pause);
    }
    stream.locked=[...ends].sort((a,b)=>a-b);
  }
  const preEnds=[];let start=0;
  for(const end of [...ends].sort((a,b)=>a-b)){
    // With no English syntax model, use the original CC lines as soft
    // boundaries instead of combining pages of unpunctuated speech.
    if(localEnabled&&rolling&&!english&&size(start,end)>threshold){
      let lineStart=start;
      for(let i=start+1;i<end;i++){
        if(!stream.words[i].ccLine && stream.words[i].cueIndex===stream.words[i-1].cueIndex)continue;
        if(size(lineStart,i)<threshold*.6 || size(i,end)<4)continue;
        preEnds.push(i);
        lineStart=i;
      }
      preEnds.push(end);
      start=end;
      continue;
    }
    if(localEnabled&&english&&settings.cutGrammarEnabled!==false&&!simple&&settings.cutGrammarStrategy!=='conservative'&&
       (rolling || timedSpeech && end-start>=Math.max(14,threshold+1))){
      const cuts=speechEnds(stream,text,start,end,threshold,settings.cutPauseEnabled!==false);
      for(const cut of cuts)preEnds.push(cut);
      start=end;
      continue;
    }
    const pending=[[start,end]];
    while(pending.length){
      const [first,last]=pending.pop();let best=0,distance=Infinity;
      if(localEnabled&&english&&settings.cutGrammarEnabled!==false){
        for(let cut=first+4;cut<=last-4;cut++){
          if(protectedBoundary(cut))continue;
          const predicate=hasEnglishPredicate(text.slice(first,cut));
          const base=Math.max(0,cut-24),window=text.slice(base,Math.min(cut+16,last));
          const clause=(simple||predicate)&&englishClauseBoundary(window,cut-base,{simple});
          const sentence=predicate&&englishClauseStart(window.slice(cut-base))&&
            (!simple||!englishClauseBoundary(window,cut-base-1,{simple}));
          if(!clause&&(settings.cutGrammarStrategy==="conservative"||!sentence))continue;
          const delta=Math.abs(cut-(first+last)/2);
          if(delta<distance){best=cut;distance=delta;}
        }
      }
      if(best)pending.push([best,last],[first,best]);else preEnds.push(last);
    }
    start=end;
  }
  if(!localEnabled){
    const existing=new Set(preEnds);
    for(let index=0;index<stream.words.length;index++){
      if(stream.words[index].cueIndex!==stream.words[index+1]?.cueIndex&&!existing.has(index+1))preEnds.push(index+1);
    }
    preEnds.sort((a,b)=>a-b);
  }
  return {stream,preEnds,threshold,localEnabled,rawCount:cues.length,
    longCount:preEnds.filter((last,index)=>size(preEnds[index-1]||0,last)>threshold).length};
}
