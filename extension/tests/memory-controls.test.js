import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {loadSettings,normalizeSettings,patchUsageSettings} from "../shared/settings.js";
import {resolveApiTranslationSettings} from "../shared/api-profiles.js";

const source=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
const fn=name=>source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`,"u"))[0];
function store(){
 const data={settings:normalizeSettings({batchSize:150,apiProfiles:[{id:"ds",name:"DeepSeek",model:"ds-model",apiKey:"ds-secret"},{id:"gem",name:"Gemini",model:"gem-model",apiKey:"gem-secret",independentTranslation:true,independentPrompt:true,translationSettings:{batchSize:30,promptTemplate:"独立 Prompt",workflowTranslation:"独立 Prompt"}},{id:"other",name:"其他",model:"other-model"}],activeApiProfileId:"ds"})};
 globalThis.chrome={storage:{local:{get:async keys=>Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys)?keys:[keys]).map(key=>[key,structuredClone(data[key])])),set:async values=>Object.assign(data,structuredClone(values))}}};return data;
}
function panel(settings,site="youtube",extra={}){
 const state={settings,site,running:false};
 const env=vm.createContext({state,patchUsageSettings,preferenceSite:()=>state.site,renderTranslationPanel(){},withLocalProjectSettings:value=>value,toast(){},...extra});
 vm.runInContext(fn("changeApiProfile")+"\n"+fn("persistSettings"),env);return env;
}
test("actual API selector remembers three scene choices and restores effective private batching and prompt",async()=>{
 const data=store();try{
  for(const [site,id] of [["youtube","gem"],["bilibili","ds"],["local","other"]]){
   const env=panel(await loadSettings(site),site,{ensureApiHostPermission(){throw new Error("selection must not request access");}});
   await env.changeApiProfile(id);assert.equal(env.state.settings.activeApiProfileId,id);
  }
  assert.equal((await loadSettings("youtube")).model,"gem-model");
  assert.equal((await loadSettings("bilibili")).model,"ds-model");
  assert.equal((await loadSettings("local")).model,"other-model");
  const effective=resolveApiTranslationSettings(await loadSettings("youtube"));assert.equal(effective.batchSize,30);assert.equal(effective.promptTemplate,"独立 Prompt");
  assert.equal((await loadSettings("bilibili")).batchSize,150);assert.equal(data.settings.activeApiProfileId,"ds");
  for(const site of ["youtube","bilibili","local"])assert.doesNotMatch(JSON.stringify(data[`settings:${site}`]),/secret|apiProfiles/u);
 }finally{delete globalThis.chrome;}
});
test("a stale style save cannot reset a more recent API choice",async()=>{
 store();try{
  const env=panel(await loadSettings("youtube"));env.state.settings.style.listSize=23;
  await patchUsageSettings({activeApiProfileId:"gem"},"youtube");
  await env.persistSettings();const restored=await loadSettings("youtube");
  assert.equal(restored.activeApiProfileId,"gem");assert.equal(restored.style.listSize,23);
  assert.equal(env.state.settings.activeApiProfileId,"gem");
 }finally{delete globalThis.chrome;}
});
test("API selection captures its original scene and cannot replace a new scene after delayed saving",async()=>{
 let finish,where;const initial=normalizeSettings(),next=normalizeSettings({style:{listSize:22}});
 const env=panel(initial,"youtube",{patchUsageSettings:async(changes,site)=>{where=site;return new Promise(resolve=>{finish=()=>resolve(initial);});}});
 const pending=env.changeApiProfile("default");env.state.site="bilibili";env.state.settings=next;finish();await pending;
 assert.equal(where,"youtube");assert.equal(env.state.settings,next);assert.equal(env.state.apiProfileChanging,false);
});
test("style saves do not update the next scene's UI after switching during a write",async()=>{
 let finish;const next=normalizeSettings({style:{listSize:22}});
 const env=panel(normalizeSettings(),"youtube",{patchUsageSettings:async()=>new Promise(resolve=>{finish=()=>resolve(normalizeSettings());})});
 const pending=env.persistSettings();env.state.site="bilibili";env.state.settings=next;finish();await pending;
 assert.equal(env.state.settings,next);
});
