import test from 'node:test';
import assert from 'node:assert/strict';
import {currentHistoryRecord,currentHistoryPlan,clearOldHistory} from '../shared/history-retention.js';
import {createRecordStorage} from '../shared/record-storage.js';

const source=(videoId,createdAt)=>({videoId,url:`https://www.youtube.com/watch?v=${videoId}`,title:videoId,createdAt,rawCues:[{text:'original'}],cues:[{text:'current'}]});
const book=(sourceKey,updatedAt)=>({sourceKey,updatedAt,activeVersionId:'selected',timingEdits:{1:{start:2}},versions:[
  {id:'old',translations:{1:'旧译文'}},
  {id:'selected',translations:{1:'当前译文'},corrections:{1:'repair'},notes:{1:'note'},failed:[2],batchRequests:{pending:'keep'}}
]});
function fixture(){return {
  settings:{apiKey:'private',workflowPrompts:{shared:'custom'}},sharedTranslationTerms:'keep terms',
  'subtitle:youtube:a':{activeId:'a',entries:[{id:'a',activeLayout:'ai-new',layouts:{raw:'source:old-a','ai-new':'source:new-a'}},{id:'older-track',layouts:{raw:'source:other-track'}}]},
  'source:old-a':source('a',1),'source:other-track':source('a',2),'source:new-a':source('a',3),
  'translation:old-a':book('source:old-a',2),'translation:new-a':book('source:new-a',4),
  'source:old-b':source('b',1),'source:new-b':source('b',3),
  'translation:old-b':book('source:old-b',2),'translation:new-b':book('source:new-b',4)
};}

test('update-time cleanup keeps current source and selected translation for every video',()=>{
  const data=fixture(),before=structuredClone(data),{updates,remove}=currentHistoryPlan(data);
  assert.deepEqual(remove.sort(),['source:other-track','source:old-b','translation:old-b'].sort());
  assert.deepEqual(updates['subtitle:youtube:a'].entries[0].layouts,{raw:'source:old-a','ai-new':'source:new-a'});
  assert.ok(updates['translation:old-a']);
  assert.equal(updates['subtitle:youtube:a'].entries.length,1);
  for(const video of ['a','b']){
    assert.deepEqual(updates[`source:new-${video}`],data[`source:new-${video}`]);
    const kept=updates[`translation:new-${video}`];assert.equal(kept.versions,undefined);
    assert.equal(kept.id,'selected');assert.deepEqual(kept.translations,data[`translation:new-${video}`].versions[1].translations);
    assert.deepEqual(kept.timingEdits,{1:{start:2}});
  }
  assert.equal(updates.settings,undefined);assert.deepEqual(data,before);
});

test('upgrade cleanup preserves both raw and optimized subtitle layouts and their translations',()=>{
  const data=fixture();
  data['subtitle:youtube:a'].entries[0].activeLayout='smart';
  data['subtitle:youtube:a'].entries[0].layouts={raw:'source:old-a',smart:'source:new-a'};
  const {updates,remove}=currentHistoryPlan(data);
  assert.deepEqual(updates['subtitle:youtube:a'].entries[0].layouts,{raw:'source:old-a',smart:'source:new-a'});
  for(const key of ['source:old-a','source:new-a','translation:old-a','translation:new-a']){
    assert.ok(updates[key]);assert.ok(!remove.includes(key));
  }
});

test('cleanup removes local archived layouts while preserving current subtitles, translation, notes and pending work',()=>{
  const project={projectId:'p',cues:[{text:'keep'}],...book('source:local',4),sourceLayouts:{raw:{translations:{1:'old'}}}};
  const next=currentHistoryRecord(project);
  assert.deepEqual(next.cues,project.cues);assert.deepEqual(next.translations,project.versions[1].translations);assert.equal(next.sourceLayouts,undefined);
  assert.deepEqual(next.timingEdits,project.timingEdits);
});

test('the latest imported source remains current when it supersedes a website capture',()=>{
  const data=fixture();data['import:a']={...source('a',10),site:'youtube'};
  data['translation:import-a']=book('import:a',11);
  const plan=currentHistoryPlan(data);
  assert.ok(plan.updates['import:a']);assert.ok(plan.updates['translation:import-a']);
  assert.ok(plan.remove.includes('subtitle:youtube:a'));assert.ok(plan.remove.includes('source:new-a'));
});

test('cleanup commits retained records before deleting old data from both storage locations',async()=>{
  const initial=fixture(),primary=structuredClone(initial),secondary={'source:old-b':primary['source:old-b'],'translation:new-b':primary['translation:new-b']};
  delete primary['source:old-b'];delete primary['translation:new-b'];
  const events=[];
  const get=data=>async keys=>structuredClone(keys===null?data:Object.fromEntries(keys.filter(key=>key in data).map(key=>[key,data[key]])));
  const records=createRecordStorage({storage:{local:{get:get(primary),set:async values=>{events.push('write');Object.assign(primary,values);},remove:async key=>{events.push(`delete:${key}`);delete primary[key];}}}},
    {get:get(secondary),set:async values=>{events.push('archive-write');Object.assign(secondary,values);},remove:async key=>{delete secondary[key];}});
  const local={'local-project:current':{projectId:'p',cues:[{text:'keep'}],...book('',1),sourceLayouts:{raw:{}}}};let current;
  assert.equal(await clearOldHistory(records,{read:async()=>local,save:async value=>{current=value;events.push('local-write');}}),3);
  const result=await records.get(null);
  assert.equal(result['source:old-b'],undefined);assert.ok(result['translation:old-a']);
  assert.deepEqual(result.settings,initial.settings);assert.equal(result.sharedTranslationTerms,'keep terms');
  assert.equal(result['translation:new-b'].translations[1],'当前译文');assert.equal(current.notes[1],'note');
  assert.ok(events.indexOf('local-write')<events.findIndex(event=>event.startsWith('delete:')));
  assert.deepEqual(currentHistoryPlan(result).remove,[]);
});
