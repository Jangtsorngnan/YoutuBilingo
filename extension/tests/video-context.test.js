import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { normalizeVideoContext, normalizeTranslationInvocation, makeTranslationInvocation, videoContextPrompt } from "../shared/video-context.js";
import {normalizeSettings} from "../shared/settings.js";
import { resolveApiTranslationSettings } from "../shared/api-profiles.js";
import { buildPrompt } from "../shared/translator.js";
import { importProject, normalizeProject, projectCues, setProjectSegmentation, serializeProject } from "../shared/local-project.js";
import { parseTimedText } from "../shared/captions.js";
import { segmentEnglishCues } from "../shared/segmenter.js";

test("video environment whitelist and invocation snapshot never copy credentials or mutable settings", () => {
  const source = { videoTitle:"Lecture",videoUrl:"https://user:pass@youtube.com/watch?v=abc&token=secret#x", background:"哲学",sourceLanguage:"en",apiKey:"private",site:"youtube" };
  const safe=normalizeVideoContext(source);
  assert.equal(safe.videoUrl,"https://youtube.com/watch?v=abc");assert.equal(safe.apiKey,undefined);
  const settings=normalizeSettings({apiKey:"private",context:"共有术语"});
  const invocation=makeTranslationInvocation("api",settings,source,25);
  source.background="Changed";settings.context="Changed";
  assert.equal(invocation.videoContext.background,"哲学");assert.equal(invocation.sharedContext,"共有术语");
  assert.doesNotMatch(JSON.stringify(invocation),/private|secret|pass@/u);
  assert.equal(normalizeTranslationInvocation(null),null);
  assert.equal(makeTranslationInvocation("google",settings,safe,20).batchSize,25);
  assert.equal(makeTranslationInvocation("google",settings,safe,20).sharedContext,"");
});

test("video title and background join the effective public or private context in the existing Prompt", () => {
  const settings=normalizeSettings({context:"公共术语",videoContext:{}});
  settings.videoContext={videoTitle:"Robert Paul Wolff",background:"ideological critique：意识形态批判"};
  const text=buildPrompt([{id:1,text:"Ideological critique."}],[0],settings);
  assert.match(text,/公共术语/u);assert.match(text,/Robert Paul Wolff/u);assert.match(text,/意识形态批判/u);
  const privateSettings=resolveApiTranslationSettings({...settings,apiProfiles:[{id:"private",independentTranslation:true,translationSettings:{batchSize:30,context:"私有术语"}}],activeApiProfileId:"private"});
  assert.match(videoContextPrompt(privateSettings),/私有术语/u);
  assert.match(videoContextPrompt(privateSettings),/Robert Paul Wolff/u);
  assert.doesNotMatch(videoContextPrompt({...privateSettings,translationReferences:"touch grass => 回到现实"}),/touch grass/u);
  assert.match(buildPrompt([{id:1,text:"touch grass"}],[0],{...privateSettings,translationReferences:"touch grass => 回到现实"}),/已有术语[^]*touch grass => 回到现实/u);
  assert.match(buildPrompt([{id:1,text:"touch grass"}],[0],{...privateSettings,promptTemplate:"字幕：{subtitles}",translationReferences:"touch grass => 回到现实"}),/已有术语：\ntouch grass => 回到现实/u);
});

test("Wolff timestamped VTT keeps each layout's edits and translations while switching", async () => {
  const text=readFileSync(new URL("fixtures/wolff-excerpt.vtt",import.meta.url),"utf8");
  const project=importProject(text,"Wolff.vtt"),raw=projectCues(parseTimedText(text));
  assert.equal(project.segmentationEnabled,false);
  assert.deepEqual(project.cues,raw);
  Object.assign(project,await setProjectSegmentation(project,true,segmentEnglishCues));
  assert.equal(project.segmentationEnabled,true);
  assert.deepEqual(project.cues,projectCues(segmentEnglishCues(raw)));
  assert.ok(project.cues.length>0);assert.ok(project.cues.some(cue=>cue.wordSpans?.length));
  project.translations[1]="";project.corrections[1]="Repair";
  project.versions=[{id:"a",name:"A",translations:{1:""},corrections:{1:"Repair"}},{id:"b",name:"B",translations:{1:"另译"}}];project.activeVersionId="a";
  const unsplit=await setProjectSegmentation(project,false);assert.deepEqual(unsplit.cues,raw);assert.deepEqual(unsplit.translations,{});
  unsplit.cues[0].text="Edited raw";unsplit.translations[1]="原始切片译文";
  const restored=await setProjectSegmentation(unsplit,true);assert.deepEqual(restored.translations,{1:""});assert.equal(restored.versions,undefined);assert.deepEqual(restored.corrections,{1:"Repair"});
  const roundTrip=normalizeProject(JSON.parse(serializeProject(restored)));
  const back=await setProjectSegmentation(roundTrip,false);assert.equal(back.cues[0].text,'Edited raw');assert.equal(back.translations[1],'原始切片译文');
  assert.deepEqual(roundTrip.rawCues,raw);
});

test("metadata stays with the current translation version and independent source through project export", () => {
  const project=normalizeProject({cues:[{id:1,start:0,end:1,text:"Source"}],originalCues:[{id:1,start:0,end:1,text:"Original"}],translations:{1:"译文"},videoContext:{videoTitle:"Video",background:"Background"},lastInvocation:makeTranslationInvocation("deepseek",normalizeSettings(),{videoTitle:"Video"},1),versions:[{id:"one",name:"A",translations:{1:"stale"},apiKey:"secret"}],activeVersionId:"one"});
  const exported=JSON.parse(serializeProject(project));
  assert.equal(exported.translations[1],"译文");assert.equal(exported.videoContext.background,"Background");
  assert.equal(exported.originalCues[0].text,"Original");assert.equal(exported.lastInvocation.provider,"deepseek");assert.equal(Object.hasOwn(exported,"translations"),true);assert.equal(normalizeProject(exported).translations[1],"译文");assert.doesNotMatch(JSON.stringify(exported),/secret/u);
});

test("every submission persists a video snapshot using the existing save path",async()=>{
  const panel=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
  const fn=name=>panel.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`,"u"))[0];
  const state={site:"youtube",videoId:"abc",title:"Wolff",sourceLanguage:"English",videoContext:{background:"哲学"},settings:normalizeSettings(),cues:[{}]};
  let saved;
  const env=vm.createContext({state,normalizeVideoContext,makeTranslationInvocation,persistTranslations:async()=>{saved=structuredClone(state.lastInvocation);}});
  vm.runInContext(["currentVideoContext","rememberTranslationInvocation"].map(fn).join("\n"),env);
  await env.rememberTranslationInvocation("manual",state.settings,1);
  assert.equal(saved.videoContext.videoUrl,"https://www.youtube.com/watch?v=abc");assert.equal(saved.videoContext.background,"哲学");
  state.videoContext.background="Changed";assert.equal(saved.videoContext.background,"哲学");
});
