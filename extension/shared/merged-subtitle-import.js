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
  for(let i=0;i<text.length;i++){
    const ch=text[i], before=text[i-1]||"", after=text[i+1]||"";
    if(excluded.some(([a,b])=>i>=a&&i<b))continue;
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
  if(cues.length<2||cues.length>6||raw.length>1500)return null;
  const text=raw.trim(), total=units(text);
  if(!total)return null;
  const cuts=boundaries(text).filter(c=>units(text.slice(c.at))>0);
  if(cuts.length<cues.length-1||cuts.length>64)return null;
  if(cuts.length>=2&&cuts.every(c=>c.weak)){
    const edges=[0,...cuts.map(c=>c.at),text.length];
    if(edges.slice(1).every((end,i)=>{
      const item=text.slice(edges[i],end);
      return cjk.test(item)?units(item)<=4:sourceUnits(item)<=2;
    }))return null;
  }
  const points=[{at:0},...cuts,{at:text.length,penalty:0}], targets=weights(cues);
  for(const p of points)p.chars=units(text.slice(0,p.at));
  let previous=new Map([[0,[{cost:0,path:[0]}]]]);
  for(let part=0;part<cues.length;part++){
    const next=new Map();
    for(const [i,paths] of previous)for(let j=i+1;j<points.length;j++){
      if((j===points.length-1)!==(part===cues.length-1)||points.length-j-1<cues.length-part-1)continue;
      const a=points[i],b=points[j],length=b.chars-a.chars, weight=targets[part], ratio=length/total;
      if(length<2||ratio<.42*weight||ratio>2.1*weight||Math.abs(ratio-weight)>.22||((a.weak||b.weak)&&length<3))continue;
      const candidates=next.get(j)||[];
      for(const p of paths)candidates.push({cost:p.cost+Math.abs(ratio-weight)+(b.penalty??0),path:[...p.path,j]});
      next.set(j,candidates.sort((p,q)=>p.cost-q.cost).slice(0,2));
    }
    previous=next;
  }
  const [best,runner]=previous.get(points.length-1)||[];
  if(!best||best.cost>.11*(cues.length-1)+.18||(runner&&runner.cost-best.cost<.018))return null;
  const pieces=best.path.slice(1).map((end,i)=>normalizeArticleTranslation(text.slice(points[best.path[i]].at,points[end].at).replace(/\s*\r?\n\s*/gu," ")));
  return pieces.every(piece=>units(piece)>0)?pieces:null;
}

export function prepareMergedSubtitleImport(result,cues,existing={},existingRanges={}) {
  if(result.mergePrepared)return result;
  result.mergePrepared=true;
  if(result.polishReply||!result.areas?.has("译文")||result.areas.has("润色"))return result;
  const positions=new Map(cues.map((cue,i)=>[String(cue.id),i]));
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
    const exactExisting=String(existingRanges[head])===String(end)&&ids.slice(1).every(id=>!String(existing[id]??"").trim());
    const overlap=Object.entries(existingRanges).some(([a,b])=>{
      const first=positions.get(a), final=positions.get(String(b));
      return first<=last&&final>=start&&(first!==start||final!==last);
    });
    if(overlap||(!exactExisting&&ids.some(id=>String(existing[id]??"").trim()))){
      for(const id of ids)removeWrite(id);
      result.translationRanges.delete(head);
      for(const id of ids)(result.protectedMergedIds??=new Set()).add(id);
      continue;
    }
    const raw=result.rawMergedTranslations?.get(head);
    const pieces=raw&&ids.every(id=>result.mapped.has(id))?splitMergedTranslation(raw,group):null;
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
    if(result.mapped.get(id)!==""||!String(existing[id]??"").trim())continue;
    removeWrite(id);
    (result.protectedMergedIds??=new Set()).add(id);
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
    return start!==undefined&&Array.isArray(g?.ids)&&g.ids.length>=2&&g.ids.length<=6&&
      Array.isArray(g.pieces)&&g.pieces.length===g.ids.length&&typeof g.text==="string"&&
      g.ids.every((id,i)=>cues[start+i]&&String(cues[start+i].id)===String(id)&&translations[id]===g.pieces[i]&&ranges[id]===undefined&&JSON.stringify(g.source?.[i])===JSON.stringify([cues[start+i].text,cues[start+i].start,cues[start+i].end]));
  }));
}
