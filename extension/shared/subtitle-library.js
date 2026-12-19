import { SEGMENTATION_ENGINE, assertAnalyzedLayout } from './segmenter.js';
import { analyzeLocalCues } from './local-segmentation.js';
import { removeSourceRecords } from './history.js';
import { clearTranslationPart } from './translation-record.js';

// One saved capture per website track. A saved layout is authoritative until
// its capture is deleted, even when the app or the analysis engine changes.
export function subtitleLibraryKey({site,videoId}) {
  if (!['youtube','bilibili','kick'].includes(site) || !videoId) throw new Error('没有可保存的视频');
  return `subtitle:${site}:${encodeURIComponent(videoId)}`;
}

function trackKey(site,track) {
  return site === 'youtube' ? `${track.languageCode}|${track.kind || 'manual'}` : track.id;
}
function requireCues(cues) {
  if (!Array.isArray(cues) || !cues.length || !cues.some(c=>String(c.text || '').trim()) ||
      cues.some(c=>typeof c.text !== 'string' || !Number.isFinite(c.start) || !Number.isFinite(c.end) || c.end <= c.start)) {
    throw new Error('未读取到有效字幕，未保存空版本；请稍后重试或导入字幕');
  }
}
function requireAnalyzedCues(cues) {
  requireCues(cues);
  assertAnalyzedLayout(cues);
}
const queues=new Map();
function serialize(key,action) {
  if(globalThis.navigator?.locks?.request) return navigator.locks.request(key,action);
  const work=(queues.get(key) || Promise.resolve()).catch(()=>{}).then(action);
  queues.set(key,work);
  work.finally(()=>{if(queues.get(key)===work)queues.delete(key);}).catch(()=>{});
  return work;
}
export function createSubtitleLibrary(storage, analyze=analyzeLocalCues, analysisSettings=()=>({})) {
  const readIndex=async context=> {
    const saved=(await storage.get(subtitleLibraryKey(context)))[subtitleLibraryKey(context)];
    return Array.isArray(saved?.entries)?saved:{entries:[],activeId:null};
  };
  async function resolve(context,index,entry,smart) {
    const mode=entry.activeLayout?.startsWith('ai-')?entry.activeLayout:smart?'smart':'raw';
    const keys=Object.values(entry.layouts);
    const data=await storage.get(keys);
    const existing=data[entry.layouts[mode]];
    const source=existing || keys.map(key=>data[key]).find(Boolean);
    if(!source) throw new Error('已保存字幕无法读取，请在字幕版本中删除后重新读取');
    requireCues(source.rawCues);
    let snapshot=existing,sourceKey=entry.layouts[mode];
    if(!snapshot) {
      const cues=smart?await analyze(structuredClone(source.rawCues),{...analysisSettings(),segmentationLanguage:entry.track?.languageCode}):source.rawCues;
      if(smart)requireAnalyzedCues(cues);else requireCues(cues);
      sourceKey=`source:subtitle:${entry.id}:${mode}`;
      snapshot={...source,sourceId:`${entry.id}|${mode}`,cues,analysis:smart?SEGMENTATION_ENGINE:'raw'};
      await storage.set({[sourceKey]:snapshot});
      entry.layouts[mode]=sourceKey;
    }
    requireCues(snapshot.cues);
    if(index.activeId!==entry.id || !existing || entry.activeLayout!==mode) {
      index.activeId=entry.id;entry.activeLayout=mode;entry.layouts={...entry.layouts,[mode]:sourceKey};
      try {await storage.set({[subtitleLibraryKey(context)]:index});}
      catch(error) {if(!existing)await storage.remove(sourceKey).catch(()=>{});throw error;}
    }
    return {entry:structuredClone(entry),snapshot:structuredClone(snapshot),sourceKey};
  }
  return {
    list:readIndex,
    saveAnalysis(context,id,analysis) {
      context=structuredClone(context);analysis=structuredClone(analysis);
      return serialize(subtitleLibraryKey(context),async()=>{
        const index=await readIndex(context),entry=index.entries.find(item=>item.id===id);
        if(!entry)throw new Error('源字幕版本已删除，未应用分析');
        requireAnalyzedCues(analysis.cues);
        const mode=`ai-${analysis.wordPlan.key}`;
        const sourceKey=`source:subtitle:${entry.id}:${mode}`;
        const snapshot={...analysis,sourceId:`${entry.id}|ai:${analysis.wordPlan.key}`,createdAt:Date.now(),analysis:'ai-word-boundaries-v1'};
        const previous=await storage.get(sourceKey),obsolete=Object.entries(entry.layouts)
          .filter(([key])=>key!==mode&&key!=='raw'&&key!=='smart').map(([,key])=>key);
        await storage.set({[sourceKey]:snapshot});
        entry.layouts=Object.fromEntries(Object.entries(entry.layouts).filter(([key])=>key==='raw'||key==='smart'));
        entry.layouts[mode]=sourceKey;entry.activeLayout=mode;
        try {await storage.set({[subtitleLibraryKey(context)]:index});}
        catch(error){
          if(previous[sourceKey])await storage.set({[sourceKey]:previous[sourceKey]});
          else await storage.remove(sourceKey);
          throw error;
        }
        await removeSourceRecords(storage,obsolete);
        return {entry:structuredClone(entry),snapshot,sourceKey};
      });
    },
    removeAll(context) {
      context=structuredClone(context);
      return serialize(subtitleLibraryKey(context),async()=>{
        const index=await readIndex(context),all=await storage.get(null);
        const sources=new Set(index.entries.flatMap(entry=>Object.values(entry.layouts || {})));
        for(const [key,value] of Object.entries(all)) if(key.startsWith('translation:') && sources.has(value?.sourceKey)) await storage.remove(key);
        for(const key of sources) await storage.remove(key);
        await storage.remove(subtitleLibraryKey(context));
      });
    },
    load(context,track,smart,fetchSource) {
      // Capture the context now; navigation must not redirect an in-flight save.
      context=structuredClone(context);track=structuredClone(track);
      smart=Boolean(smart);
      return serialize(subtitleLibraryKey(context),async()=>{
        const index=await readIndex(context),key=trackKey(context.site,track);
        let entry=index.entries.find(item=>item.trackKey===key);
        if(entry) return resolve(context,index,entry,smart);
        if(!fetchSource) return null;
        const supplied=await fetchSource();
        requireCues(supplied.cues);
        const rawCues=structuredClone(supplied.cues);
        const cues=smart?await analyze(structuredClone(rawCues),{...analysisSettings(),segmentationLanguage:track.languageCode}):rawCues;
        if(smart)requireAnalyzedCues(cues);else requireCues(cues);
        const id=crypto.randomUUID(),mode=smart?'smart':'raw',sourceKey=`source:subtitle:${id}:${mode}`;
        const sourceId=`${id}|${mode}`;
        const url=context.site==='kick'?'https://kick.com'+context.videoId.slice(5).split('#')[0]:context.site==='youtube'?`https://www.youtube.com/watch?v=${encodeURIComponent(context.videoId)}`:
          `https://www.bilibili.com/video/${context.videoId.split(':')[1]}?p=${context.videoId.split(':p')[1] || 1}`;
        const snapshot={videoId:context.videoId,sourceId,rawCues,cues,title:context.title,url,createdAt:Date.now(),analysis:smart?SEGMENTATION_ENGINE:'raw'};
        entry={id,trackKey:key,track:{id:track.id,name:track.name,languageCode:track.languageCode,kind:track.kind || ''},
          layouts:{[mode]:sourceKey},activeLayout:mode,format:supplied.format || '',qualityWarning:Boolean(supplied.qualityWarning),createdAt:snapshot.createdAt};
        // Commit the complete payload first. A failed write never publishes an
        // empty/half-written version in the index or replaces another capture.
        await storage.set({[sourceKey]:snapshot});
        index.entries.push(entry);index.activeId=id;
        try {await storage.set({[subtitleLibraryKey(context)]:index});}
        catch(error) {await storage.remove(sourceKey).catch(()=>{});throw error;}
        return {entry:structuredClone(entry),snapshot:structuredClone(snapshot),sourceKey};
      });
    },
    clearContent(context,id,part) {
      context=structuredClone(context);
      return serialize(subtitleLibraryKey(context),async()=>{
        const index=await readIndex(context),entry=index.entries.find(item=>item.id===id);
        if(!entry)throw new Error('字幕版本已删除');
        const sourceKeys=new Set(Object.values(entry.layouts)),all=await storage.get(null),updates={};
        for(const [key,value] of Object.entries(all))if(key.startsWith('translation:')&&sourceKeys.has(value?.sourceKey))updates[key]=clearTranslationPart(value,part);
        if(Object.keys(updates).length)await storage.set(updates);
      });
    },
    remove(context,id) {
      context=structuredClone(context);
      return serialize(subtitleLibraryKey(context),async()=>{
        const index=await readIndex(context),entry=index.entries.find(item=>item.id===id);
        if(!entry)return;
        const sourceKeys=new Set(Object.values(entry.layouts));
        const all=await storage.get(null);
        // Translations, corrections, notes and timing edits belong to the same
        // saved caption layout and are removed only by this explicit action.
        for(const [key,value] of Object.entries(all)) if(key.startsWith('translation:') && sourceKeys.has(value?.sourceKey)) await storage.remove(key);
        for(const key of sourceKeys) await storage.remove(key);
        index.entries=index.entries.filter(item=>item.id!==id);
        if(index.activeId===id)index.activeId=index.entries.at(-1)?.id || null;
        if(index.entries.length)await storage.set({[subtitleLibraryKey(context)]:index});
        else await storage.remove(subtitleLibraryKey(context));
      });
    }
  };
}
