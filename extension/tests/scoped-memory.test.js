import {TASK_RULES} from "../shared/workflow.js";
import test from "node:test";
import assert from "node:assert/strict";
import {setTranslationBatchSize,loadSettings,saveSettings,normalizeSettings} from "../shared/settings.js";
import {selectApiProfile} from "../shared/api-profiles.js";
import {loadPanelPreferences,savePanelPreferences} from "../shared/panel-preferences.js";
import {loadScopedPreference,saveScopedPreference,copyWindowPreferences} from "../shared/scoped-preferences.js";
import {handlePagePreferences} from "../shared/page-preferences.js";
function storage(initial={}) {
  const data=structuredClone(initial);const local={async get(keys){return Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys)?keys:[keys]).map(key=>[key,structuredClone(data[key])]));},async set(values){Object.assign(data,structuredClone(values));}};
  globalThis.chrome={storage:{local}};return{data,local};
}
const seed=()=>normalizeSettings({apiProfiles:[{id:"ds",name:"DeepSeek",apiKey:"secret-ds"},{id:"gemini",name:"Gemini",apiKey:"secret-gemini"}],activeApiProfileId:"gemini",style:{listSize:19},displayMode:"bilingual"});



test("web provider and each service's chat mode persist independently across scenes", async () => {
  storage({deepseekMode:"new"});
  try {
    await saveScopedPreference("webChatProvider", "youtube", "qwen");
    await saveScopedPreference("qwenMode", "youtube", "new");
    assert.equal(await loadScopedPreference("webChatProvider", "youtube"), "qwen");
    assert.equal(await loadScopedPreference("webChatProvider", "bilibili"), "deepseek");
    assert.equal(await loadScopedPreference("qwenMode", "local"), "reuse");
    assert.equal(await loadScopedPreference("qwenMode", "youtube"), "new");
    assert.equal(await loadScopedPreference("deepseekMode", "youtube"), "new");
  } finally { delete globalThis.chrome; }
});
test("legacy preferences seed three memories once; scene edits never copy keys or change shared settings",async()=>{
  const s=storage({settings:seed()});
  try {
    const yt=await loadSettings("youtube");await saveSettings({...yt,style:{...yt.style,listSize:24},displayMode:"original",autoSkipAds:false},"youtube");
    const b=await loadSettings("bilibili");await saveSettings({...selectApiProfile(b,"ds"),style:{...b.style,listSize:12}},"bilibili");
    const local=await loadSettings("local");await saveSettings({...local,style:{...local.style,fontFamily:"SimSun"}},"local");
    assert.equal((await loadSettings("youtube")).style.listSize,24);assert.equal((await loadSettings("bilibili")).style.listSize,12);
    assert.equal((await loadSettings("local")).style.listSize,19);assert.equal((await loadSettings("local")).style.fontFamily,"SimSun");
    assert.equal((await loadSettings("youtube")).activeApiProfileId,"gemini");assert.equal((await loadSettings("bilibili")).activeApiProfileId,"ds");
    assert.equal(s.data.settings.style.listSize,19);assert.equal(s.data.settings.activeApiProfileId,"gemini");
    for(const site of ["youtube","bilibili","local"]) assert.doesNotMatch(JSON.stringify(s.data[`settings:${site}`]),/secret-|apiProfiles|promptTemplate/u);
    const page=await handlePagePreferences({storage:{local:s.local}},{type:"PAGE_PREFERENCES_GET"},{url:"https://www.youtube.com/watch?v=x",tab:{id:1}});
    assert.equal(page.values.autoSkipAds,false);
  }finally{delete globalThis.chrome;}
});
test("shared API updates preserve each scene selection and deleted selections fall back safely",async()=>{
  storage({settings:seed()});try{
    await loadSettings("youtube");await saveSettings(selectApiProfile(await loadSettings("local"),"ds"),"local");
    const shared=await loadSettings();shared.apiProfiles[0].model="new-model";shared.batchSize=25;await saveSettings(shared);
    assert.equal((await loadSettings("local")).activeApiProfileId,"ds");assert.equal((await loadSettings("local")).model,"new-model");
    assert.equal((await loadSettings("youtube")).activeApiProfileId,"gemini");assert.equal((await loadSettings("bilibili")).batchSize,25);
    await saveSettings({...shared,apiProfiles:shared.apiProfiles.filter(profile=>profile.id!=="gemini")});
    assert.equal((await loadSettings("youtube")).activeApiProfileId,"ds");
  }finally{delete globalThis.chrome;}
});
test("Bilibili starts with its overlay off and keeps its display and tab choices separate from YouTube",async()=>{
  storage();try{
    const youtube=await loadSettings('youtube'),bilibili=await loadSettings('bilibili');
    assert.equal(youtube.overlayEnabled,true);assert.equal(bilibili.bilibiliOverlayEnabled,false);
    assert.equal((await loadPanelPreferences('bilibili')).activeTabs.bilibili,undefined);
    await saveSettings({...bilibili,bilibiliOverlayEnabled:true},'bilibili');
    await savePanelPreferences({activeTabs:{bilibili:'translate'}},'bilibili');
    await saveSettings({...youtube,overlayEnabled:false},'youtube');
    await savePanelPreferences({activeTabs:{youtube:'style'}},'youtube');
    assert.equal((await loadSettings('bilibili')).bilibiliOverlayEnabled,true);
    assert.equal((await loadSettings('youtube')).overlayEnabled,false);
    assert.equal((await loadPanelPreferences('bilibili')).activeTabs.bilibili,'translate');
    assert.equal((await loadPanelPreferences('youtube')).activeTabs.youtube,'style');
  }finally{delete globalThis.chrome;}
});
test("export, follow, layout, webpage mode and card order reopen independently in all scenes",async()=>{
  storage({panelPreferences:{exportFormat:"ass",autoScroll:false},deepseekMode:"new",translationCardOrder:["google","api","manual"]});try{
    await loadPanelPreferences("youtube");await savePanelPreferences({exportFormat:"vtt",layout:"article"},"youtube");
    await savePanelPreferences({exportFormat:"srt",autoScroll:true},"bilibili");
    await saveScopedPreference("deepseekMode","youtube","reuse");await saveScopedPreference("translationCardOrder","local",["manual","google","api"]);
    assert.equal((await loadPanelPreferences("local")).exportFormat,"ass");assert.equal((await loadPanelPreferences("youtube")).exportFormat,"vtt");
    assert.equal((await loadPanelPreferences("bilibili")).autoScroll,true);assert.equal((await loadPanelPreferences("local")).autoScroll,false);
    assert.equal(await loadScopedPreference("deepseekMode","youtube"),"reuse");assert.equal(await loadScopedPreference("deepseekMode","bilibili"),"new");
    assert.deepEqual(await loadScopedPreference("translationCardOrder","local"),["manual","google","api"]);assert.deepEqual(await loadScopedPreference("translationCardOrder","youtube"),["google","api","manual"]);
  }finally{delete globalThis.chrome;}
});
test("window preferences retain separate stored dimensions and explicit copies map supported axes",async()=>{
  const s=storage({captionPanelSize:{width:900,height:800},captionPanelVisible:false,bilibiliPanelHeight:420,localPanelSize:{width:330,height:600}});try{
    await handlePagePreferences({storage:{local:s.local}},{type:"PAGE_PREFERENCES_SET",values:{bilibiliPanelHeight:700,captionPanelSize:{width:400,height:300}}},{url:"https://www.bilibili.com/video/BVdemo",tab:{id:2}});
    assert.equal(s.data.captionPanelSize.width,900);assert.equal(s.data.bilibiliPanelHeight,700);assert.equal(s.data.localPanelSize.height,600);
    await copyWindowPreferences("youtube","local");assert.deepEqual(s.data.localPanelSize,{width:700,height:800});assert.equal(s.data.bilibiliPanelHeight,700);
  }finally{delete globalThis.chrome;}
});
