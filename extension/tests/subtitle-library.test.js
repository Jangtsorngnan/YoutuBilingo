import {makeWordPlan,importWordReply,completeWordPlan} from '../shared/ai-segmentation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {segmentEnglishCues} from '../shared/segmenter.js';
import {createSubtitleLibrary,subtitleLibraryKey} from '../shared/subtitle-library.js';

const context={site:'youtube',videoId:'video-one',title:'Video one'};
const track={id:'en|asr|English',languageCode:'en',kind:'asr',name:'English'};
const cues=[{id:1,start:0,end:3,text:'One sentence. Another sentence.'}];
function fixture(analyze=segmentEnglishCues) {
  const data={};
  const storage={get:async keys=>structuredClone(keys===null?data:Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys)?keys:[keys]).filter(k=>k in data).map(k=>[k,data[k]]))),
    set:async values=>Object.assign(data,structuredClone(values)),remove:async key=>{delete data[key];}};
  return {data,storage,library:createSubtitleLibrary(storage,analyze)};
}

test('official and non-English captions can use the chosen optimization and pass their language to it',async()=>{
  const languages=[];
  const h=fixture((source,settings)=>{languages.push(settings.segmentationLanguage);return segmentEnglishCues(source);});
  const manual={...track,kind:'',id:'ja|manual|Japanese',languageCode:'ja'};
  const result=await h.library.load(context,manual,true,async()=>({cues}));
  assert.equal(result.entry.activeLayout,'smart');assert.deepEqual(languages,['ja']);
  assert.equal(result.snapshot.cues.length,2);
  assert.deepEqual((await h.library.load(context,manual,false)).snapshot.cues,cues);
});

test('switching layouts preserves saved translations and restores them when switching back',async()=>{
  const h=fixture();
  const manual={...track,kind:'',id:'en|manual|English'};
  const raw=await h.library.load(context,manual,false,async()=>({cues}));
  h.data['translation:raw']={sourceKey:raw.sourceKey,translations:{1:'已有译文'}};
  const smart=await h.library.load(context,manual,true,()=>{throw new Error('must not fetch');});
  h.data['translation:smart']={sourceKey:smart.sourceKey,translations:{1:'断句译文'}};
  const restored=await h.library.load(context,manual,false);
  assert.equal(restored.sourceKey,raw.sourceKey);assert.equal(h.data['translation:raw'].translations[1],'已有译文');
  assert.equal((await h.library.load(context,manual,true)).sourceKey,smart.sourceKey);
  assert.equal(h.data['translation:smart'].translations[1],'断句译文');
});
test('saved captions and analysis survive reopen without fetch or reanalysis, including engine updates',async()=>{
  let reads=0,analysis=0;
  const h=fixture(source=>{analysis++;return segmentEnglishCues(source);});
  const fetch=async()=>{reads++;return {cues,format:'json3'};};
  const first=await h.library.load(context,track,true,fetch);
  const reopened=createSubtitleLibrary(h.storage,()=>{throw new Error('must not reanalyze');});
  const restored=await reopened.load(context,{...track,id:'en|asr|en',name:'renamed'},true,()=>{throw new Error('must not fetch');});
  assert.deepEqual(restored,first);assert.equal(reads,1);assert.equal(analysis,1);
  restored.snapshot.rawCues[0].text='edited';
  assert.equal((await reopened.load(context,track,true)).snapshot.rawCues[0].text,cues[0].text);
});
test('raw and optimized layouts are reused instead of being repeatedly rebuilt',async()=>{
  let analysis=0;
  const h=fixture(source=>{analysis++;return segmentEnglishCues(source);});
  const raw=await h.library.load(context,track,false,async()=>({cues}));
  const smart=await h.library.load(context,track,true);
  assert.notEqual(raw.sourceKey,smart.sourceKey);
  assert.equal(raw.entry.id,smart.entry.id);
  assert.deepEqual((await h.library.load(context,track,false)).snapshot.cues,cues);
  await h.library.load(context,track,true);assert.equal(analysis,1);
  assert.equal(Object.keys((await h.library.list(context)).entries[0].layouts).length,2);
});
test('empty responses, invalid timing, failures and empty model output never publish a saved version',async()=>{
  for(const response of [[],[{id:1,start:0,end:1,text:''}],[{id:1,start:2,end:1,text:'invalid'}]]) {
    const h=fixture();await assert.rejects(h.library.load(context,track,true,async()=>({cues:response})),/未读取到有效字幕/);
    assert.deepEqual(h.data,{});
  }
  const h=fixture(()=>[]);
  await assert.rejects(h.library.load(context,track,true,async()=>({cues})),/未读取到有效字幕/);
  await assert.rejects(h.library.load(context,track,true,async()=>{throw new Error('network');}),/network/);
  assert.deepEqual(h.data,{});
});
test('deletion removes only this caption version and its translations, then allows a fresh capture',async()=>{
  const h=fixture();const first=await h.library.load(context,track,true,async()=>({cues}));
  const second=await h.library.load(context,{...track,id:'fr',languageCode:'fr'},false,async()=>({cues}));
  h.data[first.sourceKey].wordPlan={sourceRepaired:true,repairCount:2};
  h.data['translation:one']={sourceKey:first.sourceKey,versions:[{translations:{1:'译文'},translationRanges:{1:2},translationOriginals:{1:'润色前'},notes:{1:'备注'},corrections:{1:'修复原文'},translationReferences:'term => 术语'}]};
  h.data['translation:other']={sourceKey:second.sourceKey,versions:[]};
  const sourceBefore=structuredClone(h.data[first.sourceKey]),otherBefore=structuredClone(h.data['translation:other']);
  const translatedBefore=structuredClone(h.data['translation:one']);
  await h.library.clearContent(context,first.entry.id,'notes');
  assert.deepEqual(h.data['translation:one'].notes,{});
  assert.deepEqual(h.data['translation:one'].translations,{1:'译文'});
  assert.deepEqual(h.data['translation:one'].translationRanges,{1:2});
  assert.deepEqual(h.data['translation:one'].translationOriginals,{1:'润色前'});
  assert.deepEqual(h.data['translation:one'].corrections,{1:'修复原文'});
  assert.equal(h.data['translation:one'].translationReferences,'term => 术语');
  assert.deepEqual(h.data[first.sourceKey],sourceBefore);assert.deepEqual(h.data['translation:other'],otherBefore);
  h.data['translation:one']=translatedBefore;
  await h.library.clearContent(context,first.entry.id,'translations');
  assert.deepEqual(h.data[first.sourceKey],sourceBefore);
  assert.deepEqual(h.data['translation:one'].translations,{});assert.deepEqual(h.data['translation:one'].translationRanges,{});
  assert.deepEqual(h.data['translation:one'].translationOriginals,{});assert.equal(h.data['translation:one'].versions,undefined);
  assert.deepEqual(h.data['translation:one'].notes,{1:'备注'});assert.deepEqual(h.data['translation:one'].corrections,{1:'修复原文'});
  assert.equal(h.data['translation:one'].translationReferences,'term => 术语');
  assert.deepEqual(h.data['translation:other'],otherBefore);
  assert.equal((await h.library.load(context,track,true)).entry.id,first.entry.id);
  await h.library.remove(context,first.entry.id);
  assert.equal(h.data[first.sourceKey],undefined);assert.equal(h.data['translation:one'],undefined);
  assert.ok(h.data[second.sourceKey]);assert.ok(h.data['translation:other']);
  const next=await h.library.load(context,track,true,async()=>({cues:[{...cues[0],text:'Fresh source.'}]}));
  assert.notEqual(next.entry.id,first.entry.id);assert.equal(next.snapshot.rawCues[0].text,'Fresh source.');
});
test('concurrent panels publish only one capture and cannot redirect it to a newly navigated video',async()=>{
  const h=fixture(),mutable={...context};let reads=0;
  const fetch=async()=>{reads++;return {cues};};
  const pending=h.library.load(mutable,track,true,fetch);mutable.videoId='different';
  const sibling=createSubtitleLibrary(h.storage,segmentEnglishCues);
  const [a,b]=await Promise.all([pending,sibling.load(context,track,true,fetch)]);
  assert.equal(a.entry.id,b.entry.id);assert.equal(reads,1);
  assert.equal(h.data[subtitleLibraryKey(mutable)],undefined);
});
test('failed persistence cannot advertise an empty or half-written version',async()=>{
  const h=fixture();h.storage.set=async()=>{throw new Error('disk full');};
  await assert.rejects(createSubtitleLibrary(h.storage,segmentEnglishCues).load(context,track,true,async()=>({cues})),/disk full/);
  assert.equal((await h.library.list(context)).entries.length,0);
});

test('failed index commit rolls back the newly created payload',async()=>{
  const h=fixture(),write=h.storage.set;
  h.storage.set=async values=>{if(Object.hasOwn(values,subtitleLibraryKey(context)))throw new Error('index failed');await write(values);};
  await assert.rejects(createSubtitleLibrary(h.storage,segmentEnglishCues).load(context,track,true,async()=>({cues})),/index failed/);
  assert.deepEqual(h.data,{});
});

test('cutting saves roll back failures and keep only the current AI result and its translations',async()=>{
 const h=fixture(),raw=await h.library.load(context,track,false,async()=>({cues}));
 const analysis=key=>({rawCues:cues,cues:segmentEnglishCues(cues),wordPlan:{key}});
 const first=await h.library.saveAnalysis(context,raw.entry.id,analysis('11111111'));
 h.data['translation:old']={sourceKey:first.sourceKey,translations:{1:'旧译文'}};
 const write=h.storage.set;
 h.storage.set=async values=>{if(Object.hasOwn(values,subtitleLibraryKey(context)))throw Error('index failed');await write(values);};
 await assert.rejects(()=>h.library.saveAnalysis(context,raw.entry.id,analysis('22222222')),/index failed/u);
 assert.equal(Object.keys(h.data).filter(key=>key.endsWith(':ai-22222222')).length,0);
 assert.ok(h.data[first.sourceKey]);assert.ok(h.data['translation:old']);
 const before=structuredClone(h.data[first.sourceKey]);
 await assert.rejects(()=>h.library.saveAnalysis(context,raw.entry.id,{...analysis('11111111'),title:'Changed'}),/index failed/u);
 assert.deepEqual(h.data[first.sourceKey],before);
 h.storage.set=write;
 const next=await h.library.saveAnalysis(context,raw.entry.id,analysis('22222222'));
 assert.equal(h.data[first.sourceKey],undefined);assert.equal(h.data['translation:old'],undefined);
 assert.ok(h.data[raw.sourceKey]);assert.ok(h.data[next.sourceKey]);
 assert.deepEqual(h.data[next.sourceKey].rawCues,cues);
 assert.equal(Object.keys((await h.library.list(context)).entries[0].layouts).filter(key=>key.startsWith('ai-')).length,1);
});

test('a faulty analyzer cannot save unsplit sentence punctuation as a successful smart layout',async()=>{
 const h=fixture(source=>source);
 await assert.rejects(h.library.load(context,track,true,async()=>({cues})),/跨越句末标点/);
 assert.deepEqual(h.data,{});
});


test('a manually saved layout reopens independently of the automatic local toggle',async()=>{
 for(const site of ['youtube','bilibili']){
  const h=fixture(()=>{throw Error('automatic analysis must not run');});
  const video={...context,site,videoId:site==='bilibili'?'bilibili:BV1test:p1':context.videoId};
  const raw=await h.library.load(video,track,false,async()=>({cues}));
  const plan=makeWordPlan(cues,{cutLocalEnabled:false});
  for(const batch of plan.batches)importWordReply(plan,batch.marker+'\n'+batch.regions.map(r=>r.first+'-'+r.last).join('\n'));
  const analyzed=completeWordPlan(plan);
  const saved=await h.library.saveAnalysis(video,raw.entry.id,{rawCues:cues,cues:analyzed.cues,wordPlan:analyzed.wordPlan});
  const restored=await createSubtitleLibrary(h.storage).load(video,track,false,()=>{throw Error('must not fetch');});
  assert.equal(restored.sourceKey,saved.sourceKey);
  assert.deepEqual(restored.snapshot.cues,analyzed.cues);
  assert.deepEqual(restored.snapshot.wordPlan.progress,analyzed.wordPlan.progress);
 }
});
