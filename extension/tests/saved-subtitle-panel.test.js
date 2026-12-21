import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createSubtitleLibrary} from '../shared/subtitle-library.js';
import {segmentEnglishCues} from '../shared/segmenter.js';

const script=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
const fn=name=>script.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`,'u'))[0];
function panel() {
  const data={},library=createSubtitleLibrary({get:async keys=>structuredClone(keys===null?data:Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys)?keys:[keys]).filter(k=>data[k]).map(k=>[k,data[k]]))),set:async values=>Object.assign(data,structuredClone(values)),remove:async key=>{delete data[key];}},segmentEnglishCues);
  const track={id:'en',languageCode:'en',kind:'asr',name:'English',baseUrl:'https://captions.invalid'};
  const state={videoId:'demo',site:'youtube',title:'Saved video',loadVersion:0,tracks:[track],trackId:'en',settings:{englishSegmentationEnabled:true},cues:[]};
  let fetches=0,hint='';
  const env={state,subtitleLibrary:library,subtitleContext:()=>({videoId:state.videoId,site:state.site,title:state.title}),
    cancelTranslation(){},setTrackHint(text){hint=text;},renderTrackSelect(){},renderAll(){},
    fetchCaptionTrack:async()=>{fetches++;return {};},
    chooseCaptionSource:()=>({format:'json3',penalty:0,cues:[{id:1,start:0,end:3,text:'First sentence. Next sentence.'}]}),
    applyCueMode:async saved=>{state.cues=saved.snapshot.cues;state.savedSubtitleId=saved.entry.id;state.sourceId=saved.snapshot.sourceId;}};
  vm.runInNewContext(fn('selectTrack'),env);
  return {state,env,library,data,fetches:()=>fetches,hint:()=>hint};
}
test('the actual track-loading entry reopens saved text even when YouTube would return empty',async()=>{
  const h=panel();await h.env.selectTrack('en');
  const text=h.state.cues.map(c=>c.text);
  h.state.cues=[];
  h.env.fetchCaptionTrack=async()=>{throw new Error('site unavailable');};
  h.env.chooseCaptionSource=()=>({cues:[]});
  await h.env.selectTrack('en');
  assert.deepEqual(h.state.cues.map(c=>c.text),text);assert.equal(h.fetches(),1);
});
test('the existing enabled optimization also works for a Japanese caption track',async()=>{
  const h=panel();
  h.state.tracks.push({id:'ja',languageCode:'ja',kind:'',name:'Japanese',baseUrl:'https://captions.invalid'});
  h.env.chooseCaptionSource=()=>({format:'json3',penalty:0,cues:[{id:1,start:0,end:4,text:'今日は晴れです。明日は雨です。'}]});
  await h.env.selectTrack('ja');
  assert.equal(h.state.trackId,'ja');assert.match(h.state.sourceId,/\|smart$/u);
  assert.deepEqual(h.state.cues.map(cue=>cue.text),['今日は晴れです。','明日は雨です。']);
});
test('an empty new language cannot clear the previously loaded text or create a version',async()=>{
  const h=panel();await h.env.selectTrack('en');
  const existing=h.state.cues;
  h.state.tracks.push({id:'fr',languageCode:'fr',baseUrl:'https://captions.invalid'});
  h.env.chooseCaptionSource=()=>({cues:[]});await h.env.selectTrack('fr');
  assert.equal(h.state.cues,existing);assert.equal(h.state.trackId,'en');
  assert.match(h.hint(),/未保存空版本/);
  assert.equal((await h.library.list(h.env.subtitleContext())).entries.length,1);
});
test('a late result can be saved for its own video but cannot replace a newly selected video',async()=>{
  const h=panel();let complete;
  h.env.fetchCaptionTrack=()=>new Promise(resolve=>{complete=resolve;});
  const loading=h.env.selectTrack('en');
  for(let i=0;i<12;i++)await Promise.resolve();
  h.state.videoId='another';h.state.loadVersion++;h.state.cues=[{text:'Current video'}];
  complete({});await loading;
  assert.equal(h.state.cues[0].text,'Current video');
});

test('refresh restores a saved version even when page inspection fails before exposing tracks',async()=>{
  const h=panel();await h.env.selectTrack('en');
  h.state.tabId=1;h.state.loading=false;h.state.inspectionAttempts=0;
  h.state.savedSubtitles={entries:[],activeId:null};h.state.savedSubtitleId=null;h.state.cues=[];
  const nodes=new Map();Object.assign(h.env,{
    $:id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);},
    currentVideoTab:async()=>({id:1,url:'https://www.youtube.com/watch?v=demo',title:'Saved video'}),
    videoContextFromUrl:()=>({site:'youtube',videoId:'demo'}),
    renderSavedSubtitles(){},withSavedTracks:tracks=>[...tracks],inspectYouTubePage(){},
    executeOnPage:async()=>{throw new Error('no page response');}
  });
  vm.runInNewContext(fn('loadCurrentVideo'),h.env);
  await h.env.loadCurrentVideo(true);
  assert.deepEqual(h.state.cues.map(c=>c.text),['First sentence.','Next sentence.']);
  assert.equal(h.fetches(),1);assert.equal(h.state.loading,false);
});

test('YouTube source summary identifies automatic, manual and file input without percentages', () => {
  const env={};
  vm.runInNewContext(fn('youtubeSourceSummary'),env);
  assert.equal(env.youtubeSourceSummary({id:'en',name:'English (auto-generated)',kind:'asr'},300),'English · 自动 · 已导入 300 条');
  assert.equal(env.youtubeSourceSummary({id:'ja',languageCode:'ja',kind:'manual'},2),'ja · 人工 · 已导入 2 条');
  assert.equal(env.youtubeSourceSummary({id:'it',name:'Italian',kind:'unknown'},8),'Italian · 已导入 8 条');
  assert.equal(env.youtubeSourceSummary({id:'local',name:'导入字幕'},8),'导入字幕 · 已导入 8 条');
});

test('track rediscovery cannot change the active selector before a replacement can be read', async () => {
  const h=panel();await h.env.selectTrack('en');
  const kept=h.state.cues;
  const replacement={id:'ja',languageCode:'ja',kind:'manual',baseUrl:'https://replacement.invalid'};
  h.state.tabId=1;h.state.savedSubtitleId=null;h.state.trackSelectionExplicit=false;
  h.state.captionPreference={languageCode:'ja'};
  Object.assign(h.env,{
    chooseYouTubeTrack:(tracks,_,previous)=>tracks.find(t=>t.id===previous)||replacement,
    withSavedTracks:tracks=>tracks,inspectYouTubePage(){},
    executeOnPage:async()=>({videoId:'demo',tracks:[...h.state.tracks,replacement],title:'Saved video'}),
    $:()=>({}),fetchCaptionTrack:async()=>{throw new Error('empty response');}
  });
  vm.runInNewContext(fn('syncCaptionTracks'),h.env);
  await h.env.syncCaptionTracks();
  assert.equal(h.state.trackId,'en');
  assert.equal(h.state.cues,kept);
  assert.match(h.hint(),/^读取失败：empty response；当前字幕已保留$/);
});

test('a failed or obsolete track menu request does not rewrite the next-video language preference', async () => {
  const requests=new Map(),writes=[];
  const state={site:'youtube',trackId:'en',loadVersion:0,captionPreference:{languageCode:'en'},
    tracks:[{id:'fr',languageCode:'fr'},{id:'ja',languageCode:'ja'},{id:'de',languageCode:'de'}]};
  const env={state,renderCaptionPreference(){},renderTrackSelect(){},
    chrome:{storage:{local:{set:async patch=>{writes.push(patch.youtubeCaptionPreference.languageCode);}}}},
    selectTrack(id){
      const rev=++state.loadVersion;
      return new Promise(resolve=>requests.set(id, success=>{
        if(success&&state.loadVersion===rev)state.trackId=id;
        resolve(success);
      }));
    }};
  vm.runInNewContext(fn('selectTrackFromMenu'),env);
  const failed=env.selectTrackFromMenu('de');requests.get('de')(false);await failed;
  const slow=env.selectTrackFromMenu('fr');
  const fast=env.selectTrackFromMenu('ja');requests.get('ja')(true);await fast;
  requests.get('fr')(true);await slow;
  assert.equal(state.captionPreference.languageCode,'ja');
  assert.deepEqual(writes,['ja']);
});
