// Old projects are flattened on read; new saves contain only the current record.
export function restoreTranslation(saved) {
  const current=saved?.versions?.find(item=>item.id===saved.activeVersionId)??saved?.versions?.[0]??saved??{};
  const fields=['batchSelection','batchRequests','translationOriginals','mergedSplitBackups','videoContext','lastInvocation','updatedAt'];
  return structuredClone({id:current.id??'default',name:current.name??'当前译文',
    translations:current.translations??{},translationRanges:current.translationRanges??{},notes:current.notes??{},translationReferences:current.translationReferences??'',corrections:current.corrections??{},failed:current.failed??[],
    ...Object.fromEntries(fields.filter(key=>current[key]!==undefined).map(key=>[key,current[key]]))});
}
export function saveTranslation(current,changes){return {...current,...structuredClone(changes),updatedAt:Date.now()};}
export function clearTranslation(){return restoreTranslation(null);}
export function clearTranslationPart(saved,part){
  const {versions,activeVersionId,...record}=saved;
  const next={...record,...restoreTranslation(saved),updatedAt:Date.now()};
  if(part==='notes')next.notes={};
  else if(part==='translations')Object.assign(next,{translations:{},translationRanges:{},translationOriginals:{},mergedSplitBackups:{},failed:[],batchRequests:{}});
  else throw new Error('未知清理内容');
  return next;
}

export function remapTranslationLayout(previous,cues){
  const key=cue=>JSON.stringify([cue.text,cue.start,cue.end]);
  const next=new Map(cues.map((cue,index)=>[key(cue),{id:cue.id,index}]));
  const ids=new Map(previous.cues.flatMap(cue=>next.has(key(cue))?[[String(cue.id),next.get(key(cue))]]:[]));
  const invalid=new Set();
  const remap=(values,excluded=new Set())=>Object.fromEntries(Object.entries(values||{}).flatMap(([id,text])=>ids.has(id)&&!excluded.has(id)?[[ids.get(id).id,text]]:[]));
  const ranges={};
  const positions=new Map(previous.cues.map((cue,index)=>[String(cue.id),index]));
  for(const [first,last] of Object.entries(previous.translationRanges||{})){
    const start=positions.get(first),end=positions.get(String(last));
    if(start===undefined||end===undefined||end<=start)continue;
    const mapped=previous.cues.slice(start,end+1).map(cue=>ids.get(String(cue.id)));
    if(mapped.every((item,index)=>item&&(!index||item.index===mapped[index-1].index+1)))ranges[mapped[0].id]=mapped.at(-1).id;
    else for(const cue of previous.cues.slice(start,end+1))invalid.add(String(cue.id));
  }
  return {translations:remap(previous.translations,invalid),corrections:remap(previous.corrections),notes:remap(previous.notes),translationOriginals:remap(previous.translationOriginals,invalid),translationRanges:ranges};
}

export function expandTranslationRanges(cues, translations, ranges = {}) {
  const result = { ...translations }, positions = new Map(cues.map((cue, index) => [String(cue.id), index]));
  for (const [startId, endId] of Object.entries(ranges)) {
    const first = positions.get(startId), last = positions.get(String(endId));
    if (first === undefined || last === undefined || last <= first || !Object.hasOwn(translations, startId)) continue;
    for (let index = first + 1; index <= last; index++) result[cues[index].id] = translations[startId];
  }
  return result;
}

export function updateTranslationRanges(existing, cues, changedIds, incoming = new Map(), translations) {
  const positions = new Map(cues.map((cue, index) => [String(cue.id), index]));
  const changed = new Set([...changedIds].map(String));
  const ranges = Object.fromEntries(Object.entries(existing || {}).filter(([firstId, lastId]) => {
    const first = positions.get(firstId), last = positions.get(String(lastId));
    if (first === undefined || last === undefined || last <= first) return false;
    const members = cues.slice(first, last + 1);
    if (!members.some(cue => changed.has(String(cue.id)))) return true;
    if (translations) for (const cue of members) if (!changed.has(String(cue.id))) delete translations[cue.id];
    return false;
  }));
  for (const [firstId, lastId] of incoming) ranges[firstId] = lastId;
  return ranges;
}
