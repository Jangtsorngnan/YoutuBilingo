import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { chooseYouTubeTrack } from "../shared/track-preference.js";
const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
const loader = source.match(/async function loadCurrentVideo\([^]*?(?=\nasync function syncCaptionTracks)/u)[0];

for (const unavailable of [true, false]) test(`video state survives ${unavailable ? "unavailable tab" : "same-video inspection"}`, async () => {
  const state = { loading: false, tabId: 1, videoId: "demo", site: "youtube", tracks: [{ id: "en" }],
    cues: [{ id: 1, text: "existing" }], translations: { 1: "译文" }, running: true };
  const snapshot = JSON.stringify(state);
  const button = {};
  const context = vm.createContext({ state, $: () => button, renderSavedSubtitles() {},
    currentVideoTab: async () => unavailable ? null : { id: 1, url: "https://www.youtube.com/watch?v=demo&t=30" },
    videoContextFromUrl: () => ({ site: "youtube", videoId: "demo" }) });
  vm.runInContext(loader, context);
  await context.loadCurrentVideo();
  assert.equal(JSON.stringify(state), snapshot);
  assert.equal(button.disabled, false);
});

test("tab activation and same-video URL updates do not force subtitle reloads", () => {
  assert.match(source, /onActivated\.addListener\(\(\) => loadCurrentVideo\(\)/u);
  assert.match(source, /tabId === state\.tabId && info\.url\) loadCurrentVideo\(\)/u);
});

test("switching websites restores each site's overlay and tab, with Bilibili off and export by default", async () => {
  const settings={youtube:{overlayEnabled:true,bilibiliOverlayEnabled:false},bilibili:{overlayEnabled:true,bilibiliOverlayEnabled:false}};
  const preferences={youtube:{activeTabs:{youtube:'captions'}},bilibili:{activeTabs:{}}};
  const controls=new Map(),scheduled=[];
  let tab={id:1,url:'https://www.bilibili.com/video/BVdemo',title:'Bili'};
  const state={site:'youtube',videoId:'old',tabId:1,loading:false,running:false,selectedIds:new Set(),tracks:[],cues:[],timedCues:[],settings:settings.youtube,panelPreferences:preferences.youtube,overlayEnabled:true};
  const context=vm.createContext({state,deepseekRevision:0,deepseekAutoSubmit:null,googleRevision:0,
    $:id=>{if(!controls.has(id))controls.set(id,{setAttribute(){}});return controls.get(id);},
    chrome:{storage:{local:{get:async()=>({})}},tabs:{sendMessage:async()=>{}}},
    currentVideoTab:async()=>tab,videoContextFromUrl:url=>url.includes('bilibili')?{site:'bilibili',videoId:'bili:demo:p1'}:{site:'youtube',videoId:'new'},
    loadSettings:async site=>settings[site],loadPanelPreferences:async site=>preferences[site],
    stopDeepseekAutoRead(){},restorePanelControls(){},fillStyleControls(){},fillMemoryControls(){},restoreWebChatPreference:async()=>{},
    normalizeSubtitleOffset:()=>0,renderSubtitleOffset(){},renderCaptionPreference(){},resetVideoCuesAndTranslations(){state.cues=[];},resetApiPreview(){},
    scheduleOverlay(){scheduled.push([state.site,state.overlayEnabled]);},renderAll(){},renderSavedSubtitles(){},renderTrackSelect(){},setTrackHint(){},
    activateTab:name=>{state.activeTab=name;},document:{querySelectorAll:()=>[]},
    subtitleLibrary:{list:async()=>({entries:[],activeId:null})},subtitleContext:()=>({site:state.site,videoId:state.videoId}),inspectBilibiliPage(){},inspectYouTubePage(){},
    executeOnPage:async()=>({videoId:state.videoId,tracks:[],currentLanguage:''}),withSavedTracks:tracks=>tracks,
    readRecords:async()=>({}),chooseYouTubeTrack:()=>null
  });
  const restore=source.match(/function restoreOverlayPreference\([^]*?(?=\nfunction )/u)[0];
  vm.runInContext(restore+'\n'+loader,context);
  await context.loadCurrentVideo();
  assert.equal(state.overlayEnabled,false);assert.equal(controls.get('overlay-enabled').checked,false);assert.equal(state.activeTab,'export');
  assert.deepEqual(scheduled.at(-1),['bilibili',false]);
  settings.bilibili.bilibiliOverlayEnabled=true;preferences.bilibili.activeTabs.bilibili='translate';
  tab={id:1,url:'https://www.youtube.com/watch?v=new',title:'YouTube'};
  await context.loadCurrentVideo();assert.equal(state.overlayEnabled,true);assert.equal(state.activeTab,'captions');
  tab={id:1,url:'https://www.bilibili.com/video/BVdemo',title:'Bili'};
  await context.loadCurrentVideo();assert.equal(state.overlayEnabled,true);assert.equal(state.activeTab,'translate');
  settings.youtube.overlayEnabled=false;
  tab={id:1,url:'https://www.youtube.com/watch?v=new',title:'YouTube'};
  await context.loadCurrentVideo();assert.equal(state.overlayEnabled,false);assert.equal(settings.bilibili.bilibiliOverlayEnabled,true);
});

test("track additions and reordering keep the loaded track and subtitle rows", async () => {
  const track = { id: "en", languageCode: "en", baseUrl: "old" };
  const state = { videoId: "demo", tabId: 1, site: "youtube", tracks: [track], trackId: "en",
    cues: [{ id: 1, text: "Existing caption" }], translations: { 1: "已有译文" } };
  const cues = state.cues;
  let reloads = 0, renders = 0;
  const env = { state, withSavedTracks:tracks=>tracks, inspectYouTubePage() {},
    executeOnPage: async () => ({ videoId: "demo", tracks: [{ id: "fr" }, { ...track, baseUrl: "renewed" }] }),
    chooseYouTubeTrack: (tracks, preference, selected) => tracks.find(track => track.id === selected) || tracks[0],
    renderTrackSelect() { renders++; }, async selectTrack() { reloads++; },
    selectedTrack: () => state.tracks.find(track => track.id === state.trackId) };
  vm.runInNewContext(source.match(/async function syncCaptionTracks\([^]*?(?=\nfunction findActiveCue)/u)[0], env);
  await env.syncCaptionTracks();
  await env.syncCaptionTracks();
  assert.equal(reloads, 0);
  assert.equal(renders, 1);
  assert.equal(state.cues, cues);
  assert.equal(state.translations[1], "已有译文");
  assert.equal(state.tracks[1].baseUrl, "renewed");
});

test("late YouTube metadata updates the title without reloading subtitles", async () => {
  const track={id:'en',baseUrl:'url'}, title={};
  const state={videoId:'new',tabId:1,site:'youtube',title:'Previous video',tracks:[track],trackId:'en',cues:[{id:1,text:'Current'}]};
  const env={state,$:()=>title,withSavedTracks:tracks=>tracks,inspectYouTubePage(){},
    executeOnPage:async()=>({videoId:'new',title:'Current video',tracks:[track]}),selectedTrack:()=>track};
  vm.runInNewContext(source.match(/async function syncCaptionTracks\([^]*?(?=\nfunction findActiveCue)/u)[0],env);
  await env.syncCaptionTracks();
  assert.equal(state.title,'Current video');assert.equal(title.textContent,'Current video');assert.equal(state.cues[0].text,'Current');
});

test("unchanged list rendering preserves its DOM and scroll position during settings refresh", () => {
  let clears = 0;
  const list = { scrollTop: 170, replaceChildren() { clears++; }, appendChild() {} };
  const elements = new Map([["caption-list", list]]);
  const state = { view: "bilingual", layout: "list", videoId: "demo", cues: [], translations: {}, corrections: {}, failed: [],
    selectedIds: new Set(), settings: { style: { ktvEnabled: false } } };
  let styles = 0;
  const env = { state, $: id => { if (!elements.has(id)) elements.set(id, {}); return elements.get(id); },
    filteredCues: () => [], syncLearningOptions() {}, updateSelectionCopyButton() {}, applyListStyle() { styles++; },
    document: { createElement: () => ({}) } };
  vm.runInNewContext(source.match(/function renderList\([^]*?(?=\nfunction renderArticle)/u)[0], env);
  env.renderList();
  env.renderList();
  assert.equal(clears, 1);
  assert.equal(styles, 1);
  assert.equal(list.scrollTop, 170);
  state.view = "translation";
  env.renderList();
  assert.equal(clears, 2);
});

test("note additions, edits and removal refresh the time marker while identical notes preserve the list",()=>{
  let clears=0;
  const element=()=>({children:[],style:{},dataset:{},classList:{toggle(){}},
    get firstChild(){return this.children[0]||null;},
    get nextSibling(){return this.parent?.children[this.parent.children.indexOf(this)+1]||null;},
    remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);},
    insertBefore(item,before){item.remove();item.parent=this;this.children.splice(before?this.children.indexOf(before):this.children.length,0,item);},
    append(...items){for(const item of items)this.insertBefore(item,null);},
    appendChild(item){this.append(...(item.fragment?[...item.children]:[item]));},
    addEventListener(){},setAttribute(){},replaceChildren(){this.children=[];clears++;}});
  const list=element(),elements=new Map([["caption-list",list]]);
  const state={view:"original",layout:"list",videoId:"demo",cues:[{id:1,start:1,end:2,text:"Original"}],notes:{},translations:{},corrections:{},failed:[],selectedIds:new Set(),settings:{style:{ktvEnabled:false}}};
  const env={state,$:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);},filteredCues:()=>state.cues,
    formatClock:()=>"00:01",cleanTranslationDisplay:value=>value||"",syncLearningOptions(){},updateSelectionCopyButton(){},applyListStyle(){},scrollToActiveCue(){},
    document:{createElement:element,createDocumentFragment:()=>({...element(),fragment:true})}};
  vm.runInNewContext(source.match(/function renderList\([^]*?(?=\nfunction renderArticle)/u)[0],env);
  const find=(node,cls)=>node.className===cls?node:node.children.map(child=>find(child,cls)).find(Boolean);
  env.renderList();assert.equal(find(list,"caption-time").textContent,"00:01");
  assert.deepEqual(find(list,"caption-actions").children.map(button=>button.textContent),["编辑","复制"]);
  state.notes[1]="备注一";env.renderList();assert.match(find(list,"caption-time").textContent,/ⓘ/u);
  assert.match(elements.get("list-count").textContent,/1 条备注/u);
  assert.equal(find(list,"caption-time").title,"备注一");assert.equal(clears,1);
  env.renderList();assert.equal(clears,1);
  state.notes[1]="备注二";env.renderList();assert.equal(find(list,"caption-time").title,"备注二");
  delete state.notes[1];env.renderList();assert.equal(find(list,"caption-time").textContent,"00:01");assert.equal(clears,1);
  assert.doesNotMatch(elements.get("list-count").textContent,/条备注/u);
});

for(const explicit of [false,true]) test(`late official English captions ${explicit?'preserve the manually selected automatic track':'replace an automatic fallback without following alphabetical order'}`,async()=>{
  const automatic={id:'en-asr',languageCode:'en',kind:'asr'},official={id:'en-manual',languageCode:'en-US'};
  const state={videoId:'demo',tabId:1,site:'youtube',tracks:[automatic],trackId:automatic.id,captionPreference:{languageCode:'en',kind:'asr'},trackSelectionExplicit:explicit,cues:[{id:1,text:'Existing'}]};
  const selected=[];
  const env={state,withSavedTracks:tracks=>tracks,chooseYouTubeTrack,inspectYouTubePage(){},executeOnPage:async()=>({videoId:'demo',tracks:[{id:'ar',languageCode:'ar'},automatic,official]}),renderTrackSelect(){},selectTrack:async id=>{selected.push(id);state.trackId=id;return true;},selectedTrack:()=>state.tracks.find(t=>t.id===state.trackId)};
  vm.runInNewContext(source.match(/async function syncCaptionTracks\([^]*?(?=\nfunction findActiveCue)/u)[0],env);
  await env.syncCaptionTracks();await env.syncCaptionTracks();
  assert.equal(state.trackId,explicit?automatic.id:official.id);
  assert.deepEqual(selected,explicit?[]:[official.id]);
});
