import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../content.js",import.meta.url),"utf8");
async function harness({duration=20,visible=true,ad=true,enabled=true,deferred=false}={}) {
 let tick,message,changed,observer,scheduled,now=10000,completePrefs;
 let writes=0,position=2;
 const marker={getClientRects:()=>visible?[{}]:[],style:{display:"block",visibility:"visible",opacity:"1"}};
 const video={duration,ended:false,currentSrc:"ad-source",get currentTime(){return position;},set currentTime(value){writes++;position=value;}};
 let markers=[{getClientRects:()=>[],style:{display:"none"}},marker];
 const player={classList:{contains:name=>ad&&name==="ad-interrupting"},querySelectorAll:selector=>selector.startsWith(".ytp-ad-player-overlay")?markers:[],querySelector:selector=>selector==="video"?video:marker};
 const env={window:{},document:{querySelector:selector=>selector==="#movie_player"?player:null,addEventListener(){}},URL,location:{href:"https://www.youtube.com/watch?v=demo"},
  Date:class extends Date {static now(){return now;}},performance:{setResourceTimingBufferSize(){}},getComputedStyle:element=>element.style,
  MutationObserver:class {constructor(fn){observer=fn;}observe(){}disconnect(){}},
  setInterval(fn,delay){if(delay===400)tick=fn;},setTimeout(fn){scheduled=fn;},
  chrome:{runtime:{onMessage:{addListener(fn){message=fn;}},sendMessage:()=>deferred?new Promise(resolve=>{completePrefs=resolve;}):Promise.resolve({ok:true,values:{autoSkipAds:enabled}})},storage:{onChanged:{addListener(fn){changed=fn;}}}}};
 vm.runInNewContext(source,env);await Promise.resolve();
 return {tick:()=>tick(),video,player,marker,writes:()=>writes,setAd:value=>{ad=value;},setPosition:value=>{position=value;},advance:ms=>{now+=ms;},
  disable:()=>message({type:"SET_AD_SKIP",enabled:false},{},()=>{}),message,changed,completePrefs,
  mutate:target=>{observer([{target}]);if(scheduled){const run=scheduled;scheduled=null;run();}}};
}
test("confirmed ads without a Skip button seek only the advertising video near its end, independent of subtitles",async()=>{
 const h=await harness();h.tick();assert.equal(h.video.currentTime,19.95);assert.equal(h.writes(),1);
 h.tick();h.advance(3000);h.tick();assert.equal(h.writes(),1);
 h.setAd(false);h.video.currentSrc="main-source";h.setPosition(3);h.tick();assert.equal(h.writes(),1);
});
test("regular videos, stale flags without visible ad UI, unknown or very long media are never fast-forwarded",async()=>{
 for(const options of [{ad:false},{visible:false},{duration:Infinity},{duration:NaN},{duration:0},{duration:240}]){
  const h=await harness(options);h.tick();assert.equal(h.writes(),0,JSON.stringify(options));
 }
 const h=await harness();h.tick();h.video.currentSrc="main-source";h.setPosition(7);h.advance(3000);h.tick();assert.equal(h.writes(),1);
});
test("consecutive ads and a denied seek can retry, while disabling the remembered preference stops all seeks",async()=>{
 const h=await harness();h.tick();h.video.currentSrc="second-ad";h.video.duration=15;h.setPosition(0);h.advance(400);h.tick();assert.equal(h.writes(),2);
 h.setPosition(0);h.tick();assert.equal(h.writes(),2);h.advance(2100);h.tick();assert.equal(h.writes(),3);
 h.disable();h.setPosition(0);h.advance(3000);h.tick();assert.equal(h.writes(),3);
});
test("player changes react immediately without scanning caption mutations",async()=>{
 const h=await harness();h.tick();h.setPosition(0);h.advance(2100);
 h.mutate({closest:()=>null});assert.equal(h.writes(),1);
 h.mutate(h.player);assert.equal(h.writes(),2);
});
test("startup waits for the stored preference; a late initial reply cannot undo a user's new switch",async()=>{
 const h=await harness({deferred:true});h.tick();assert.equal(h.writes(),0);
 h.disable();h.completePrefs({ok:true,values:{autoSkipAds:true}});await Promise.resolve();h.tick();assert.equal(h.writes(),0);
 const off=await harness({enabled:false});off.tick();assert.equal(off.writes(),0);
});
test("ad-interrupting is reported to the subtitle panel so ad time cannot select main-video cues",async()=>{
 const h=await harness();h.message({type:"GET_VIDEO_STATE"},{},value=>assert.equal(value.adShowing,true));
 h.setAd(false);h.message({type:"GET_VIDEO_STATE"},{},value=>assert.equal(value.adShowing,false));
});

test("stale subtitle overlay snapshots cannot enable or disable the independent ad switch",async()=>{
 const h=await harness({deferred:true});
 h.message({type:"SET_OVERLAY",enabled:false,autoSkipAds:false},{},()=>{});
 h.completePrefs({ok:true,values:{autoSkipAds:true}});await Promise.resolve();
 h.tick();assert.equal(h.writes(),1);
 const off=await harness({enabled:false});
 off.message({type:"SET_OVERLAY",enabled:false,autoSkipAds:true},{},()=>{});
 off.tick();assert.equal(off.writes(),0);
});
