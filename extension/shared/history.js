import {restoreTranslation} from "./translation-record.js";
import { fingerprint } from "./captions.js";
import { readRecords, writeRecords, removeRecord } from "./record-storage.js";

export async function removeSourceRecords(storage,sourceKeys,records) {
  if(!sourceKeys.length)return;
  const obsolete=new Set(sourceKeys),data=records ?? await storage.get(null);
  for(const [key,value] of Object.entries(data))if(key.startsWith('translation:')&&obsolete.has(value?.sourceKey))await storage.remove(key);
  for(const key of obsolete)await storage.remove(key);
}

export async function pruneAnalysisSnapshots(snapshot,storage={get:readRecords,remove:removeRecord}) {
  const {videoId,sourceId}=snapshot.value;
  const source=sourceId.split('|ai:')[0],data=await storage.get(null);
  const obsolete=Object.entries(data).filter(([key,value])=>key.startsWith('source:')&&key!==snapshot.key&&
    value?.videoId===videoId&&value.sourceId?.includes('|ai:')&&value.sourceId.split('|ai:')[0]===source).map(([key])=>key);
  await removeSourceRecords(storage,obsolete,data);
}

export function makeSourceSnapshot({ videoId, sourceId, rawCues, cues, title, site }) {
  const payload = structuredClone({ videoId, sourceId, rawCues, cues });
  const key = `source:${fingerprint(payload)}`;
  const url = site==="kick"?"https://kick.com"+videoId.slice(5).split("#")[0]: site === "bilibili"  ? `https://www.bilibili.com/video/${videoId.split(":")[1]}?p=${videoId.split(":p")[1] || 1}` : site === "local" ? "" : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  return { key, value: { ...payload, title, url, createdAt: Date.now() } };
}

export function historyEntries(data) {
  return Object.entries(data).filter(([key, value]) => /^(?:source|translation|import):/u.test(key) && value && typeof value === 'object').map(([key, value]) => ({
    key, value, kind: key.startsWith("source:") ? "源字幕" : key.startsWith("import:") ? "导入字幕" : "译文",
    bytes: new TextEncoder().encode(JSON.stringify(value)).length
  })).sort((a, b) => (b.value.updatedAt || b.value.createdAt || 0) - (a.value.updatedAt || a.value.createdAt || 0));
}

export async function deleteHistoryItem(key) {
  if (!/^(?:source|translation|import):/u.test(key)) throw new Error("不允许删除该数据");
  if (key.startsWith('source:subtitle:')) throw new Error('请在对应视频的“字幕版本”中删除，避免留下失效版本');
  const data = await readRecords(null);
  if (key.startsWith("source:") && historyEntries(data).some(item => item.value.sourceKey === key)) throw new Error("该源字幕仍被译文引用，请先删除对应译文");
  await removeRecord(key);
}


// Preserve the raw and optimized layouts while dropping superseded AI layouts.
export async function clearHistoricalRecords(storage={get:readRecords,set:writeRecords,remove:removeRecord}) {
  const data=await storage.get(null),updates={},obsolete=new Set();
  for(const [key,value] of Object.entries(data)) {
    if(key.startsWith('subtitle:')&&Array.isArray(value?.entries)) {
      const index=structuredClone(value);let changed=false;
      for(const entry of index.entries) {
        const modes=Object.keys(entry.layouts||{}),mode=modes.includes(entry.activeLayout)?entry.activeLayout:modes.at(-1);
        const keep=modes.filter(item=>item===mode||item==='raw'||item==='smart');
        if(keep.length===modes.length)continue;
        for(const other of modes)if(!keep.includes(other))obsolete.add(entry.layouts[other]);
        entry.layouts=Object.fromEntries(keep.map(item=>[item,entry.layouts[item]]));entry.activeLayout=mode;changed=true;
      }
      if(changed)updates[key]=index;
    }
    if(key.startsWith('translation:')&&value?.versions) {
      const {versions,activeVersionId,...record}=value;
      updates[key]={...record,...restoreTranslation(value)};
    }
  }
  if(Object.keys(updates).length)await storage.set(updates);
  await removeSourceRecords(storage,[...obsolete],data);
}
