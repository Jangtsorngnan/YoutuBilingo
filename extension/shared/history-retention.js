import {restoreTranslation} from "./translation-record.js";
import {projectGroups} from './project-history.js';

// Keep the selected version, including corrections, notes and pending work.
export function currentHistoryRecord(value) {
  const next=structuredClone(value);
  if(next.versions?.length){
    Object.assign(next,restoreTranslation(next));delete next.versions;delete next.activeVersionId;
  }
  delete next.sourceLayouts;
  return next;
}

export function currentHistoryPlan(data) {
  const updates={},remove=[];
  for(const group of projectGroups(data)){
    const indexKey=group.indexKeys[0],index=data[indexKey];
    const entry=index?.entries?.find(item=>item.id===index.activeId)||index?.entries?.at(-1);
    const layouts=Object.entries(entry?.layouts||{});
    const selected=layouts.find(([mode])=>mode===entry.activeLayout)||layouts.at(-1);
    const latest=group.entries[0],latestSource=latest?.value.sourceKey||latest?.key;
    const imported=data[latestSource]&&/^(source|import):/u.test(latestSource)&&!index?.entries?.some(item=>Object.values(item.layouts||{}).includes(latestSource));
    const sourceKey=imported?latestSource:selected?.[1]||group.entries.find(item=>item.key.startsWith('source:')||item.key.startsWith('import:'))?.key;
    const keptLayouts=selected&&!imported?Object.fromEntries(layouts.filter(([mode])=>mode===selected[0]||mode==='raw'||mode==='smart')):{};
    const sourceKeys=new Set([sourceKey,...Object.values(keptLayouts)]);
    const keep=new Set([...sourceKeys,...group.entries.filter(item=>item.key.startsWith('translation:')&&sourceKeys.has(item.value.sourceKey)).map(item=>item.key)]);
    if(selected&&!imported){
      updates[indexKey]={...index,entries:[{...entry,activeLayout:selected[0],layouts:keptLayouts}],activeId:entry.id};
    }
    else if(indexKey)remove.push(indexKey);
    for(const item of group.entries){
      if(keep.has(item.key)||item.key.startsWith('local-project:'))updates[item.key]=currentHistoryRecord(item.value);
      else remove.push(item.key);
    }
  }
  return {updates,remove};
}

export async function clearOldHistory(records,local) {
  const data={...await records.get(null),...await local.read()};
  const {updates,remove}=currentHistoryPlan(data),project=updates['local-project:current'];
  delete updates['local-project:current'];
  // Publish the retained records/index before removing their old siblings.
  if(Object.keys(updates).length)await records.set(updates);
  if(project)await local.save(project);
  for(const key of remove)await records.remove(key);
  return remove.length;
}
