import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { editCaption, applyCueTimingEdits, workingCaptionCues, newCaptionCue, correctedWordSpans } from "../shared/cue-editor.js";
import { formatEditorTime, parseEditorTime, shiftCueTimes } from "../shared/timing.js";
import { restoreTranslation, saveTranslation, updateTranslationRanges } from "../shared/translation-record.js";
import { translationCacheKey } from "../shared/translation-cache.js";
import { validMergedSplitBackups } from "../shared/merged-subtitle-import.js";
import { captureTranslationOrigins } from "../shared/translation-origin.js";

const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
test('word corrections preserve unchanged anchors and share the original slot for multiword replacements',()=>{
 const cue={text:'I like slazik today.',wordSpans:['I','like','slazik','today.'].map((text,index)=>({text,start:index,end:index+1}))};
 const spans=correctedWordSpans(cue,'I like Slavoj Žižek today.');
 assert.deepEqual(spans.map(word=>[word.text,word.start,word.end]),[['I',0,1],['like',1,2],['Slavoj',2,3],['Žižek',2,3],['today.',3,4]]);
 assert.equal(spans[2].estimated,true);assert.equal(spans[4].estimated,undefined);
});
const fn = name => source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`, "u"))[0];
function panel() {
  const baseCues = [{id:7,start:1,end:3,text:"Original",wordSpans:[{text:"Original",start:1,end:3}]}];
  const state = {site:"youtube",videoId:"video",sourceId:"en",baseCues,cues:baseCues,timedCues:baseCues,
    corrections:{},translations:{},translationRanges:{},timingEdits:{},failed:[7],subtitleOffset:0,settings:{targetLanguage:"简体中文"},translationRecord:restoreTranslation(null)};
  const nodes = new Map(), records = {};
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {_value:"",get value(){return this._value;},set value(value){this._value=String(value);},textContent:"",disabled:false,focus(){this.focused=true;},showModal(){this.open=true;},close(){this.open=false;}});
    return nodes.get(id);
  };
  const env = vm.createContext({structuredClone,state,$,formatEditorTime,parseEditorTime,editCaption,applyCueTimingEdits,workingCaptionCues,newCaptionCue,shiftCueTimes,restoreTranslation,saveTranslation,updateTranslationRanges,captureTranslationOrigins,validMergedSplitBackups,
    translationCacheKey,localMode:false,deepseekBusy:false,deepseekAutoSubmit:null,
    messageToVideo:async()=>({time:12.5,adShowing:false}),
    toast(){},renderAll(){},scheduleOverlay(){},renderTranslationPanel(){},
    currentVideoContext:()=>({}),normalizeVideoContext:value=>value,normalizeTranslationInvocation:value=>value,
    saveRecord:async(key,value)=>{records[key]=structuredClone(value);},readRecords:async()=>records});
  vm.runInContext("let captionEditSession=null;\n" + ["cueCacheKey","captionEditingLocked","openCaptionEditor","openNewCaptionEditor","restoreCaptionEditorSource","cueEditorFields","mergedSplitBackupFor","saveCaptionEditor","persistTranslations","restoreTranslations","loadTranslationRecord"].map(fn).join("\n"), env);
  state.cacheKey=env.cueCacheKey();
  return {env,state,$,records};
}

test("YouTube list editor saves text, translation and timeline while preserving source and provider cache identity", async()=>{
  const {env,state,$,records}=panel(), original=structuredClone(state.baseCues), key=state.cacheKey;
  env.openCaptionEditor(7);
  assert.equal($("cue-edit-dialog").open,true);
  $("cue-edit-original").value="Corrected";$("cue-edit-translation").value="译文";
  $("cue-edit-start").value="2";$("cue-edit-end").value="4";
  state.subtitleOffset=0.5;
  await env.saveCaptionEditor();
  assert.deepEqual(state.baseCues,original);assert.equal(env.cueCacheKey(),key);
  assert.equal(state.corrections[7],"Corrected");assert.equal(state.translations[7],"译文");assert.equal(state.failed.length,0);
  assert.equal(state.cues[0].start,2.5);assert.equal(state.cues[0].end,4.5);assert.equal(state.cues[0].wordSpans,undefined);
  assert.equal(records[key].timingEdits[7].start,2);assert.equal(records[key].corrections[7],"Corrected");
  state.corrections={};state.translations={};state.cues=state.baseCues;
  await env.restoreTranslations();
  assert.equal(state.corrections[7],"Corrected");assert.equal(state.cues[0].start,2.5);
  env.openCaptionEditor(7);env.restoreCaptionEditorSource();await env.saveCaptionEditor();
  assert.equal(state.corrections[7],undefined);assert.equal(state.timingEdits[7],undefined);
  assert.equal(state.cues[0].start,1.5);assert.equal(state.translations[7],"译文");
});

test("source-only edits do not mark missing translations complete, and existing empty translations remain complete",async()=>{
  const {env,state,$}=panel();env.openCaptionEditor(7);$("cue-edit-original").value="Fixed";await env.saveCaptionEditor();
  assert.equal(Object.hasOwn(state.translations,7),false);assert.deepEqual(state.failed,[7]);
  state.translations[7]="";env.openCaptionEditor(7);await env.saveCaptionEditor();
  assert.equal(Object.hasOwn(state.translations,7),true);assert.equal(state.translations[7],"");
});

test('caption editor displays video clock time, accepts minute fractions and preserves untouched source precision',async()=>{
  const {env,state,$}=panel();state.baseCues[0].start=1210.151234;state.baseCues[0].end=1213.56789;
  env.openCaptionEditor(7);assert.equal($("cue-edit-start").value,'20:10.151');assert.equal($("cue-edit-end").value,'20:13.568');
  $("cue-edit-original").value='Text-only edit';await env.saveCaptionEditor();
  assert.equal(state.cues[0].start,1210.151234);assert.equal(state.cues[0].end,1213.56789);assert.equal(state.timingEdits[7],undefined);
  env.openCaptionEditor(7);$("cue-edit-start").value='20:10.15';$("cue-edit-end").value='20:14.005';await env.saveCaptionEditor();
  assert.equal(state.timingEdits[7].start,1210.15);assert.equal(state.timingEdits[7].end,1214.005);
});

test("invalid times and stale source/version edits cannot overwrite the active project",async()=>{
  const {env,state,$}=panel();env.openCaptionEditor(7);
  $("cue-edit-start").value="4";$("cue-edit-end").value="2";await env.saveCaptionEditor();
  assert.match($("cue-edit-error").textContent,/结束必须晚于开始/u);assert.equal(Object.keys(state.timingEdits).length,0);
  $("cue-edit-start").value="";await env.saveCaptionEditor();assert.match($("cue-edit-error").textContent,/同时填写/u);
  env.openCaptionEditor(7);state.translationRecord.id="another";$("cue-edit-original").value="Wrong version";
  await env.saveCaptionEditor();assert.match($("cue-edit-error").textContent,/版本已切换/u);assert.equal(state.corrections[7],undefined);
});

test("all translating providers lock edits; failed persistence keeps the user's draft and in-memory edits for retry",async()=>{
  const {env,state,$}=panel();
  for(const field of ["running","googleRunning"]){state[field]=true;env.openCaptionEditor(7);assert.notEqual($("cue-edit-dialog").open,true);state[field]=false;}
  env.deepseekBusy=true;env.openCaptionEditor(7);assert.notEqual($("cue-edit-dialog").open,true);env.deepseekBusy=false;
  env.openCaptionEditor(7);$("cue-edit-translation").value="保留我的修改";
  env.saveRecord=async()=>{throw new Error("保存失败");};await env.saveCaptionEditor();
  assert.equal($("cue-edit-dialog").open,true);assert.equal(state.translations[7],"保留我的修改");
  assert.match($("cue-edit-error").textContent,/保存失败/u);assert.equal($("cue-edit-save").disabled,false);
});

test("edited timelines remain ordered, accept untimed cues and ignore corrupt persisted timing overrides",()=>{
  const cues=[{id:1,start:1,end:2,text:"a"},{id:2,start:3,end:4,text:"b"}];
  const edits=editCaption({cues},1,{start:5,end:6,text:"a"});
  assert.deepEqual(applyCueTimingEdits(cues,edits.timingEdits).map(cue=>cue.id),[2,1]);
  assert.equal(applyCueTimingEdits(cues,{1:{start:-1,end:2}})[0].start,1);
  assert.equal(applyCueTimingEdits(cues,{1:{start:null,end:null}})[1].start,null);
  assert.deepEqual(cues.map(cue=>cue.start),[1,3]);
});


test("adding at playback time saves a separate cue and restores it without renumbering captured subtitles", async()=>{
  const {env,state,$,records}=panel(), key=state.cacheKey, source=structuredClone(state.baseCues);
  state.subtitleOffset=.5;
  await env.openNewCaptionEditor();
  assert.equal($("cue-edit-start").value,"0:12");
  assert.equal($("cue-edit-end").value,"0:15");
  assert.equal($("cue-edit-original").value,"");
  $("cue-edit-original").value="New source";$("cue-edit-translation").value="新增译文";$("cue-edit-note").value="备注";
  await env.saveCaptionEditor();
  assert.deepEqual(state.baseCues,source);assert.equal(env.cueCacheKey(),key);
  assert.deepEqual(Array.from(state.cues,cue=>cue.id),[7,8]);
  assert.equal(state.cues[1].start,12.5);assert.equal(records[key].addedCues[0].id,8);
  assert.equal(state.notes[8],"备注");assert.equal(state.translations[8],"新增译文");
  state.addedCues=[];state.cues=state.baseCues;await env.restoreTranslations();
  assert.equal(state.cues[1].text,"New source");assert.equal(state.translations[8],"新增译文");
  env.openCaptionEditor(8);$("cue-edit-original").value="Edited custom";await env.saveCaptionEditor();
  assert.equal(state.corrections[8],"Edited custom");
});

test("cancelled/empty additions do not change the timeline, and persistence retry never duplicates an addition",async()=>{
  const {env,state,$}=panel();await env.openNewCaptionEditor();
  assert.equal(state.cues.length,1);await env.saveCaptionEditor();
  assert.match($("cue-edit-error").textContent,/填写原文、译文或备注/u);assert.equal(state.cues.length,1);
  $("cue-edit-translation").value="Only translation";
  const save=env.saveRecord;env.saveRecord=async()=>{throw new Error("保存失败");};
  await env.saveCaptionEditor();assert.equal(state.cues.length,2);assert.equal($("cue-edit-dialog").open,true);
  env.saveRecord=save;await env.saveCaptionEditor();assert.equal(state.cues.length,2);assert.equal($("cue-edit-dialog").open,false);
  assert.equal(state.addedCues.length,1);assert.equal(state.translations[8],"Only translation");
});


test("a video with no subtitles can start a saved custom source at its current playback time",async()=>{
  const {env,state,$,records}=panel();state.baseCues=[];state.cues=[];state.cacheKey=null;
  env.renderTrackSelect=()=>{};
  env.selectTrack=async id=>{
    state.trackId=id;state.rawCues=state.importedCues;state.baseCues=state.importedCues;state.cues=state.baseCues;
    state.cacheKey=env.cueCacheKey();
  };
  await env.openNewCaptionEditor();$("cue-edit-original").value="First sentence. Second sentence.";
  await env.saveCaptionEditor();
  assert.equal($("cue-edit-error").textContent,"");assert.equal(state.cues.length,1);
  assert.equal(state.cues[0].start,12.5);assert.equal(state.cues[0].text,"First sentence. Second sentence.");
  assert.equal(records["import:video"].custom,true);assert.equal(state.importedIsCustom,true);
  assert.equal(Object.hasOwn(records,state.cacheKey),true);
});

test("the local iframe can add its first cue and publish it to the workbench",async()=>{
  const {env,state,$}=panel();state.baseCues=[];state.cues=[];state.cacheKey=null;env.localMode=true;
  let published=false;env.publishLocalResult=()=>{published=true;};
  await env.openNewCaptionEditor();$("cue-edit-original").value="Local first";await env.saveCaptionEditor();
  assert.equal($("cue-edit-error").textContent,"");assert.equal(state.cues[0].id,1);assert.equal(published,true);
});


test("a standalone note can be added, saved and restored without creating a completed translation",async()=>{
  const {env,state,$,records}=panel(), key=state.cacheKey;
  $("search-input").value="unrelated search";
  await env.openNewCaptionEditor();$("cue-edit-note").value="[concept] Short note";await env.saveCaptionEditor();
  assert.equal($("cue-edit-error").textContent,"");assert.equal($("cue-edit-dialog").open,false);
  assert.equal(state.cues[1].text,"");assert.equal(state.notes[8],"[concept] Short note");
  assert.equal(Object.hasOwn(state.translations,8),false);assert.equal($("search-input").value,"");
  assert.equal(records[key].addedCues[0].id,8);
  state.notes={};state.addedCues=[];state.cues=state.baseCues;await env.restoreTranslations();
  assert.equal(state.notes[8],"[concept] Short note");assert.equal(state.cues[1].id,8);
});
