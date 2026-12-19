import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { normalizeProject, likelyEnglish } from "../shared/local-project.js";
import { normalizeVideoContext, normalizeTranslationInvocation } from "../shared/video-context.js";
import {normalizeSettings} from "../shared/settings.js";
import { restoreTranslation } from "../shared/translation-record.js";
import { makeSourceSnapshot, pruneAnalysisSnapshots } from "../shared/history.js";
import { translationCacheKey } from "../shared/translation-cache.js";

const source=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
const fn=name=>source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`,"u"))[0];
test("local adapter loads raw source, shared translation versions and metadata into the actual online panel",async()=>{
  const state={settings:normalizeSettings(),selectedIds:new Set(),panelPreferences:{activeTabs:{}}};
  const records={},sent=[],storageOrder=[]; let tab;
  const env=vm.createContext({structuredClone,state,normalizeProject,likelyEnglish,normalizeVideoContext,normalizeTranslationInvocation,restoreTranslation,makeSourceSnapshot,translationCacheKey,
    persistTranslations:async()=>{storageOrder.push('save-current');},
    pruneAnalysisSnapshots:snapshot=>{storageOrder.push('prune-old');return pruneAnalysisSnapshots(snapshot,{get:async()=>records,remove:async key=>{delete records[key];}});},
    localMode:true,localRevision:0,localProject:null,deepseekRevision:0,googleRevision:0,deepseekAutoSubmit:{},deepseekJob:null,preferenceSite:()=>"local",
    chrome:{storage:{local:{get:async key=>({[key]:records[key]})}},runtime:{sendMessage:async()=>({ok:true})}},
    cancelTranslation(){},stopDeepseekAutoRead(){},renderSubtitleOffset(){},resetApiPreview(){},fillStyleControls(){},renderTrackSelect(){},renderAll(){},setTrackHint(){},
    readRecords:async key=>({[key]:records[key]}),saveRecord:async(key,value)=>{records[key]=structuredClone(value);},activateTab:value=>{tab=value;},$ :()=>({}),
    parent:{postMessage:value=>{sent.push(structuredClone(value));}},location:{origin:"chrome-extension://test"}});
  vm.runInContext(["currentVideoContext","cueCacheKey","loadLocalProject","publishLocalResult","withLocalProjectSettings"].map(fn).join("\n"),env);
  const project=normalizeProject({projectId:"local-demo",title:"Lecture",cues:[{id:1,start:0,end:2,text:"Original"}],rawCues:[{id:1,start:0,end:2,text:"Original"}],translations:{1:""},corrections:{1:"Repaired"},videoContext:{videoTitle:"Wolff",sourceLanguage:"en",targetLanguage:"English",background:"哲学"},versions:[{id:"v",name:"网页译文",translations:{1:""},corrections:{1:"Repaired"}}],activeVersionId:"v"});
  await env.loadLocalProject({revision:3,project});
  assert.deepEqual(storageOrder,['save-current','prune-old']);
  assert.equal(state.site,"local");assert.equal(state.title,"Wolff");assert.equal(state.translationRecord.id,"v");
  assert.equal(state.cues[0].text,"Original");assert.equal(state.corrections[1],"Repaired");assert.equal(Object.hasOwn(state.translations,1),true);
  assert.equal(state.settings.targetLanguage,"English");assert.equal(tab,"translate");assert.equal(state.running,false);
  const saved=Object.values(records)[0];assert.equal(saved.url,"");assert.equal(saved.rawCues[0].text,"Original");
  env.publishLocalResult();assert.equal(sent[0].revision,3);assert.equal(sent[0].project.cues[0].text,"Original");assert.equal(sent[0].project.corrections[1],"Repaired");
  assert.equal(sent[0].project.videoContext.background,"哲学");
  assert.equal(env.withLocalProjectSettings(normalizeSettings()).targetLanguage,"English");
  await env.loadLocalProject({revision:4,project});assert.equal(Object.keys(records).length,1);
});

test("toolbar popup keeps local and settings entries, and package version matches manifest",()=>{
  const manifest=JSON.parse(readFileSync(new URL("../manifest.json",import.meta.url),"utf8"));
  const pkg=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
  assert.equal(manifest.version,pkg.version);assert.equal(manifest.action.default_popup,"launcher.html");
  const popup=readFileSync(new URL("../launcher.html",import.meta.url),"utf8");assert.match(popup,/本地视频／字幕工作台/u);assert.match(popup,/翻译设置／历史记录/u);assert.doesNotMatch(popup,/id="video"|id="status"/u);
  const panel=readFileSync(new URL("../sidepanel.html",import.meta.url),"utf8");
  assert.deepEqual([...panel.matchAll(/data-translation-card="(\w+)"/gu)].map(match=>match[1]),["api","manual","google"]);
  assert.match(panel,/提交本批/u);assert.doesNotMatch(panel,/逐条提交|试用/u);
});

test("standalone workbench bundles translation change tracking used by local edits", () => {
  const bundle = readFileSync(new URL("../player-bundle.js", import.meta.url), "utf8");
  assert.match(bundle, /window\.__vcTranslationOrigin=\{captureTranslationOrigins,translationOriginCounts\}/u);
  assert.match(bundle, /const \{captureTranslationOrigins\}=window\.__vcTranslationOrigin/u);
  const moduleEnd=bundle.indexOf('})();',bundle.indexOf('window.__vcLocalSegmentation='))+5;
  const env={window:{}};vm.runInNewContext(bundle.slice(0,moduleEnd),env);
  const text='we discussed the problem carefully and they wanted a different solution';
  assert.equal(env.window.__vcLocalSegmentation.analyzeLocalCues([{id:1,start:0,end:12,text}],{cutPauseEnabled:false,cutGrammarStrategy:'conservative'}).length,2);
});


test("shared processing workspace has one prompt viewer and reply field, with no duplicate task cards",()=>{
 const panel=readFileSync(new URL("../sidepanel.html",import.meta.url),"utf8");
 for(const id of ["manual-copy","manual-paste","manual-prompt","manual-response","manual-apply","note-references","polish-copy","note-copy"])assert.equal([...panel.matchAll(new RegExp(`id="${id}"`,"gu"))].length,1);
 assert.doesNotMatch(panel,/id="(?:polish|note)-(?:response|prompt|paste|import)"/u);
 const common=panel.slice(panel.indexOf('id="processing-area"'),panel.indexOf('id="translate-sections"'));
 for(const id of ["manual-copy","manual-response","note-references","polish-copy","note-copy"])assert.ok(common.includes(`id="${id}"`));
});

