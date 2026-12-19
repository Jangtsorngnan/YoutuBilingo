import test from "node:test";
import assert from "node:assert/strict";
import {createRecordStorage} from "../shared/record-storage.js";
import {translateCues} from "../shared/translator.js";
import {normalizeSettings} from "../shared/settings.js";
import {normalizeProject} from "../shared/local-project.js";
import {saveTranslation,restoreTranslation} from "../shared/translation-record.js";

function stores(error) {
  const primary={},secondary={};
  const api={storage:{local:{get:async keys=>keys===null?structuredClone(primary):Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>k in primary).map(k=>[k,structuredClone(primary[k])])),set:async values=>{if(error)throw error;Object.assign(primary,structuredClone(values));},remove:async key=>{delete primary[key];}}}};
  const backup={get:async keys=>Object.fromEntries(Object.entries(structuredClone(secondary)).filter(([key])=>!keys||keys.includes(key))),set:async values=>Object.assign(secondary,structuredClone(values)),remove:async key=>{delete secondary[key];}};
  return {api,backup,primary,secondary,storage:createRecordStorage(api,backup)};
}
test("quota fallback preserves source and 150 translations across reopened storage and history reads",async()=>{
  const h=stores(new Error("Resource::kQuotaBytes quota exceeded"));
  const values={"source:one":{rawCues:[{id:1,text:"Original"}]},"translation:one":{sourceKey:"source:one",versions:[{id:"default",translations:Object.fromEntries(Array.from({length:150},(_,i)=>[i+1,`译${i+1}`]))}]}};
  await h.storage.set(values);values["source:one"].rawCues[0].text="Modified";
  const reopened=createRecordStorage(h.api,h.backup),loaded=await reopened.get(null);
  assert.equal(loaded["source:one"].rawCues[0].text,"Original");
  assert.equal(Object.keys(loaded["translation:one"].versions[0].translations).length,150);
  h.primary["translation:one"]={stale:true};
  await reopened.set({"translation:one":{versions:[],sourceKey:"source:one"}});
  assert.equal((await reopened.get("translation:one"))["translation:one"].stale,undefined);
  await reopened.remove("translation:one");assert.equal((await reopened.get(null))["translation:one"],undefined);
});
test("ordinary storage failures stay visible and cannot archive settings or credentials",async()=>{
  const h=stores(new Error("disk failure"));
  await assert.rejects(h.storage.set({"translation:one":{}}),error=>error.code==="STORAGE_WRITE"&&/disk failure/u.test(error.message));
  assert.deepEqual(h.secondary,{});
  await assert.rejects(h.storage.set({settings:{apiKey:"secret"}}),/只接受字幕/u);
});

test('delete waits for queued writes and following reads cannot resurrect the record',async()=>{
  const h=stores();let release;
  h.api.storage.local.set=async values=>{await new Promise(resolve=>{release=resolve;});Object.assign(h.primary,values);};
  const writing=h.storage.set({'source:pending':{cues:[1]}});
  for(let i=0;i<8;i++)await Promise.resolve();
  const deleting=h.storage.remove('source:pending');
  const reading=h.storage.get('source:pending');
  release();await writing;await deleting;
  assert.deepEqual(await reading,{});
});
test("received API output closes its batch as save failure and is never resent",async()=>{
  const updates=[],ends=[];let calls=0;
  await assert.rejects(translateCues({cues:[{id:1,text:"One"},{id:2,text:"Two"}],settings:normalizeSettings({processingTasks:{translation:true,notes:false}}),request:async()=>{calls++;return "1: 一 ///\n2: ///";},onUpdate:async update=>{updates.push(update);throw Object.assign(new Error("save failed"),{code:"STORAGE_WRITE"});},onBatchEnd:batch=>ends.push(batch)}),/save failed/u);
  assert.equal(calls,1);assert.equal(ends.length,1);assert.equal(ends[0].saveError,"save failed");assert.equal(ends[0].error,"");
  assert.deepEqual(updates[0].translations,{1:"一",2:""});assert.equal(ends[0].missingCount,0);
});
test("version backup restores translations, repairs and immutable source as a local project",()=>{
  const book=restoreTranslation(null),cues=[{id:1,start:0,end:1,text:"Original"}];
  const project=normalizeProject({cues,originalCues:cues,rawCues:cues,...saveTranslation(book,{translations:{1:""},corrections:{1:"Fixed"},failed:[]})});
  assert.equal(project.translations[1],"");assert.equal(project.corrections[1],"Fixed");assert.equal(project.originalCues[0].text,"Original");
});
