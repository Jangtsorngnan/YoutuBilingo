import { normalizeArticleTranslation } from "./workflow-parser.js";

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const units = text => text.match(/[\p{L}\p{N}]/gu)?.length || 0;
const sourceUnits = text => text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}]+/gu)?.length || 0;
const pairs = {"“":"”","‘":"’","「":"」","『":"』","（":"）","(":")","【":"】","[":"]","《":"》","〈":"〉","{":"}"};
const closers = new Set(Object.values(pairs));

function boundaries(text) {
  const excluded=[...text.matchAll(/https?:\/\/[^\s，。！？；、”」』）]+|www\.[^\s，。！？；、”」』）]+|\b(?:[A-Za-z]\.){2,}|\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|etc)\./giu)]
    .map(m=>[m.index,m.index+m[0].length]);
  const cuts=[], stack=[];
  let excludedIndex=0;
  for(let i=0;i<text.length;i++){
    const ch=text[i], before=text[i-1]||"", after=text[i+1]||"";
    if(excluded[excludedIndex]?.[0]===i){
      i=excluded[excludedIndex++][1]-1;
      continue;
    }
    if((ch==="'"||ch==="’")&&/[\p{L}\p{N}]/u.test(before)&&/[\p{L}\p{N}]/u.test(after)&&ch!==stack.at(-1))continue;
    if(ch===stack.at(-1)){stack.pop();continue;}
    if(pairs[ch]||ch==='"'||ch==="'"||ch.charCodeAt(0)===96){stack.push(pairs[ch]||ch);continue;}
    if(closers.has(ch))return [];
    if(stack.length||!/[。！？!?；;，,.]/u.test(ch))continue;
    if(/[,.]/u.test(ch)&&after&&!/\s/u.test(after)&&!(cjk.test(before)&&cjk.test(after)))continue;
    if(/[。！？!?；;，,.]/u.test(after)||(ch==="."&&before==="."))continue;
    const weak=/[，,]/u.test(ch);
    cuts.push({at:i+1,weak,penalty:weak?.09:/[；;]/u.test(ch)?.035:0});
  }
  return stack.length?[]:cuts;
}

function weights(cues) {
  const lengths=cues.map(c=>sourceUnits(String(c.text??""))), times=cues.map(c=>c.end-c.start);
  const size=lengths.reduce((a,b)=>a+b,0), span=times.reduce((a,b)=>a+b,0);
  const timed=cues.every((c,i)=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&times[i]>0);
  return lengths.map((n,i)=>size?(timed?.8*n/size+.2*times[i]/span:n/size):(timed?times[i]/span:1/cues.length));
}

export function splitMergedTranslation(raw,cues) {
  if(cues.length<2)return null;
  const text=raw.trim(), total=units(text);
  if(!total)return null;
  const cuts=boundaries(text);
  let cursor=0, chars=0;
  for(const cut of cuts){
    chars+=units(text.slice(cursor,cut.at));
    cut.chars=chars;
    cursor=cut.at;
  }
  while(cuts.length && cuts.at(-1).chars===total)cuts.pop();
  if(cuts.length<cues.length-1)return null;
  // With exactly one part per cue, even short CJK replies can be aligned.
  const exactCuts=cuts.length===cues.length-1 && cjk.test(text);
  if(!exactCuts&&cuts.length>=2&&cuts.every(c=>c.weak)){
    const edges=[0,...cuts.map(c=>c.at),text.length];
    if(edges.slice(1).every((end,i)=>{
      const item=text.slice(edges[i],end);
      return cjk.test(item)?units(item)<=4:sourceUnits(item)<=2;
    }))return null;
  }
  const points=[{at:0,chars:0},...cuts,{at:text.length,chars:total,penalty:0}], targets=weights(cues);
  // Keep only the best two alternatives per boundary so ties remain detectable.
  let previous=new Map([[0,[{cost:0,index:0}]]]);
  for(let part=0;part<cues.length;part++){
    const next=new Map();
    const finalPart=part===cues.length-1;
    const lastPoint=points.length-cues.length+part;
    for(const [i,paths] of previous)for(let j=finalPart?lastPoint:i+1;j<=lastPoint;j++){
      const a=points[i],b=points[j],length=b.chars-a.chars, weight=targets[part], ratio=length/total;
      if(ratio>2.1*weight||ratio-weight>.22)break;
      if(!length||ratio<.42*weight||weight-ratio>.22)continue;
      if(!exactCuts&&length<((a.weak||b.weak)?3:2))continue;
      const candidates=next.get(j)||[];
      for(const p of paths)candidates.push({cost:p.cost+Math.abs(ratio-weight)+(b.penalty??0),index:j,parent:p});
      next.set(j,candidates.sort((p,q)=>p.cost-q.cost).slice(0,2));
    }
    if(!next.size)return null;
    previous=next;
  }
  const [best,runner]=previous.get(points.length-1)||[];
  if(!best||best.cost>.11*(cues.length-1)+.18||(runner&&runner.cost-best.cost<.018))return null;
  const path=[];
  for(let p=best;p;p=p.parent)path.push(p.index);
  path.reverse();
  const pieces=path.slice(1).map((end,i)=>normalizeArticleTranslation(text.slice(points[path[i]].at,points[end].at).replace(/\s*\r?\n\s*/gu," ")));
  return pieces.every(piece=>units(piece)>0)?pieces:null;
}

// A new group may replace an entire saved group but should not cut it in half.
// Each index represents the boundary before a source cue, not a cue's coverage.
function savedRangeBoundaries(positions, ranges) {
  const entries=Object.entries(ranges);
  if(!entries.length)return null;
  const boundaries=new Int32Array(positions.size+1);
  for(const [head,end] of entries){
    const a=positions.get(head), b=positions.get(String(end));
    if(a===undefined||b===undefined||b<=a)continue;
    boundaries[a+1]++;
    boundaries[b+1]--;
  }
  for(let i=1;i<boundaries.length;i++)boundaries[i]+=boundaries[i-1];
  return boundaries;
}

export function prepareMergedSubtitleImport(result,cues,existing={},existingRanges={},optimizeImport=true,allowOverwrite=true) {
  if(result.mergePrepared)return result;
  result.mergePrepared=true;
  if(result.polishReply||!result.areas?.has("译文")||result.areas.has("润色"))return result;
  const positions=new Map(cues.map((cue,i)=>[String(cue.id),i]));
  const boundaries=result.translationRanges?.size ? savedRangeBoundaries(positions,existingRanges) : null;
  const missing=new Set(result.missingPositions||[]), retainedContinuations=new Set();
  function removeWrite(id){
    result.mapped.delete(id);
    missing.add(positions.get(String(id)));
  }
  for(const [head,originalEnd] of result.translationRanges||[]){
    const start=positions.get(String(head)), formerLast=positions.get(String(originalEnd));
    if(start===undefined||formerLast===undefined||formerLast<=start)continue;
    const limit=result.implicitMergeLimits?.get(head),end=limit??originalEnd;
    const last=positions.get(String(end));
    if(limit!==undefined){
      for(let i=last+1;i<=formerLast;i++)if(result.mapped.get(cues[i].id)==="")removeWrite(cues[i].id);
      if(last===start){result.translationRanges.delete(head);continue;}
      result.translationRanges.set(head,end);
    }
    const group=cues.slice(start,last+1), ids=group.map(cue=>cue.id);
    if(!String(result.mapped.get(head)??"").trim()||ids.slice(1).some(id=>result.mapped.get(id)!=="")){
      result.translationRanges.delete(head);
      continue;
    }
    const cutsSavedGroup=Boolean(boundaries?.[start]||boundaries?.[last+1]);
    // A normal asynchronous fill must still preserve translations completed
    // while it was waiting. Explicit imports and retranslation replace them.
    if(cutsSavedGroup||(!allowOverwrite&&ids.some(id=>Object.hasOwn(existing,id)))){
      for(const id of ids)removeWrite(id);
      result.translationRanges.delete(head);
      for(const id of ids)(result.protectedMergedIds??=new Set()).add(id);
      continue;
    }
    const raw=result.rawMergedTranslations?.get(head);
    const pieces=optimizeImport&&raw&&ids.every(id=>result.mapped.has(id))?splitMergedTranslation(raw,group):null;
    if(!pieces){
      ids.slice(1).forEach(id=>retainedContinuations.add(id));
      continue;
    }
    ids.forEach((id,index)=>result.mapped.set(id,pieces[index]));
    result.translationRanges.delete(head);
    (result.splitBackups??={})[head]={ids,text:raw,pieces,source:group.map(cue=>[cue.text,cue.start,cue.end])};
  }
  // Overlapping range syntax can leave a superseded continuation with no owner.
  // Such a blank may not erase a saved subtitle even when no surviving range claims it.
  for(const id of result.mergedBlankIds||[]){
    if(retainedContinuations.has(id)||result.mapped.get(id)!=="")continue;
    removeWrite(id);
    if(String(existing[id]??"").trim())(result.protectedMergedIds??=new Set()).add(id);
  }
  for(const id of result.standaloneBlankIds||[]){
    if(retainedContinuations.has(id)||result.mapped.get(id)!=="")continue;
    removeWrite(id);
  }
  result.missingPositions=[...missing].sort((a,b)=>a-b);
  return result;
}

export function validMergedSplitBackups(backups,cues,translations,ranges={}) {
  if(!Object.keys(backups||{}).length)return {};
  const positions=new Map(cues.map((cue,i)=>[String(cue.id),i]));
  return Object.fromEntries(Object.entries(backups).filter(([head,g])=>{
    const start=positions.get(head);
    return start!==undefined&&Array.isArray(g?.ids)&&g.ids.length>=2&&g.ids.length<=cues.length-start&&
      Array.isArray(g.pieces)&&g.pieces.length===g.ids.length&&typeof g.text==="string"&&
      g.ids.every((id,i)=>cues[start+i]&&String(cues[start+i].id)===String(id)&&translations[id]===g.pieces[i]&&ranges[id]===undefined&&JSON.stringify(g.source?.[i])===JSON.stringify([cues[start+i].text,cues[start+i].start,cues[start+i].end]));
  }));
}

// Rail segments are presentation only. Both optimized splits and retained ranges
// already have a persisted grouping; filtered-out rows must not join two segments.
export function captionMergeRails(cues,visible,translations,ranges={},backups={}) {
  const rails=new Map();
  const retained=Object.entries(ranges), split=Object.entries(validMergedSplitBackups(backups,cues,translations,ranges));
  if(!visible.length||(!retained.length&&!split.length))return rails;
  const positions=new Map(cues.map((cue,index)=>[String(cue.id),index]));
  const intervals=[];
  const add=(head,end,isSplit)=>{
    const first=positions.get(head),last=positions.get(String(end));
    if(first!==undefined&&last!==undefined&&first<last)intervals.push({first,last,isSplit});
  };
  for(const [head,end] of retained)if(String(translations[head]??"").trim())add(head,end,false);
  for(const [head,group] of split)add(head,group.ids.at(-1),true);
  intervals.sort((a,b)=>a.first-b.first);
  const groups=[];
  for(let i=0;i<intervals.length;){
    const group=intervals[i];
    let end=group.last,next=i+1;
    while(next<intervals.length&&intervals[next].first<=end)end=Math.max(end,intervals[next++].last);
    // Never draw ambiguous overlapping groups found in imported or older data.
    if(next===i+1&&(group.isSplit||!cues.slice(group.first+1,group.last+1).some(cue=>String(translations[cue.id]??"").trim())))groups.push(group);
    i=next;
  }
  const visiblePositions=visible.map(cue=>cue.isNote?undefined:positions.get(String(cue.id)));
  let g=0;
  for(let i=0;i<visible.length&&g<groups.length;i++){
    const position=visiblePositions[i];
    if(position===undefined)continue;
    while(g<groups.length&&groups[g].last<position)g++;
    const group=groups[g];
    if(!group||position<group.first)continue;
    const before=position>group.first&&visiblePositions[i-1]===position-1;
    const after=position<group.last&&visiblePositions[i+1]===position+1;
    if(before||after)rails.set(visible[i].id,{start:!before,end:!after});
  }
  return rails;
}
