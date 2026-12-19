import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdClickBridge,findAdSkipTarget} from '../shared/ad-click.js';
import {runInNewContext} from 'node:vm';

test('skip coordinates are denied for hidden, disabled, covered controls and normal playback',()=>{
 function locate({ad=true,hidden=false,disabled=false,covered=false,domain='www.youtube.com'}={}){
  const video={ended:false,duration:23,currentSrc:'ad'};
  const button={isConnected:true,disabled,style:{display:hidden?'none':'flex',visibility:'visible',opacity:'1',pointerEvents:'auto'},getAttribute:()=>null,closest:()=>null,getBoundingClientRect:()=>({left:20,top:30,width:80,height:36}),contains:()=>false};
  const player={classList:{contains:()=>ad},querySelector:()=>video,querySelectorAll:()=>[button]};
  button.parentElement=player;player.style={};
  return runInNewContext(`(${findAdSkipTarget.toString()})()`,{location:{protocol:'https:',hostname:domain,href:`https://${domain}/watch?v=video`},URL,innerWidth:800,innerHeight:600,getComputedStyle:node=>node.style,document:{querySelector:()=>player,elementFromPoint:()=>covered?{}:button}});
 }
 assert.equal(locate().x,60);
 for(const opts of [{ad:false},{hidden:true},{disabled:true},{covered:true},{domain:'example.com'}]) assert.equal(locate(opts),null);
});

function harness({permission=true,enabled=true,targets,failAttach=false,failInput=false,navigate=false}={}) {
 const calls=[], point={x:80,y:90,source:'ad',duration:23,videoId:'video'};
 let read=0,clock=10000;
 const api={permissions:{contains:async()=>permission},tabs:{get:async()=>({url:navigate?'https://example.com/':'https://www.youtube.com/watch?v=video'})},
  storage:{local:{get:async()=>({'settings:youtube':{autoSkipAds:enabled}})}},
  scripting:{executeScript:async options=>{assert.equal(options.func,findAdSkipTarget);calls.push('read');return [{result:targets?targets[read++]:point}];}},
  debugger:{attach:async()=>{calls.push('attach');if(failAttach)throw Error('busy');},detach:async()=>{calls.push('detach');},sendCommand:async(_target,command,args)=>{calls.push([command,args]);if(failInput)throw Error('closed');}}
 };
 const click=createAdClickBridge(api,()=>clock);
 const sender={frameId:0,url:'https://www.youtube.com/watch?v=video',tab:{id:5}};
 return {calls,click:()=>click(sender),sender,raw:click,advance:()=>{clock+=2000;}};
}
test('browser ad click requires declared permission, enabled setting and authenticated top-frame YouTube sender',async()=>{
 for(const opts of [{permission:false},{enabled:false},{navigate:true}]){
  const h=harness(opts);assert.equal((await h.click()).ok,false);assert.equal(h.calls.length,0);
 }
 const h=harness();
 for(const sender of [{...h.sender,frameId:1},{...h.sender,url:'chrome-extension://id/sidepanel.html'},{...h.sender,tab:{id:'5'}}]) assert.equal((await h.raw(sender)).reason,'invalid-sender');
 assert.equal(h.calls.length,0);
});
test('visible Skip is verified again after attach; only a press and release are sent, then detached',async()=>{
 const h=harness();assert.equal((await h.click()).clicked,true);
 assert.deepEqual(h.calls.map(c=>Array.isArray(c)?c[1].type:c),['read','attach','read','mousePressed','mouseReleased','detach']);
 assert.ok(h.calls.filter(Array.isArray).every(c=>c[0]==='Input.dispatchMouseEvent'&&c[1].x===80&&c[1].y===90));
 assert.equal((await h.click()).reason,'throttled');
});
test('disappeared Skip or changed ad never clicks stale coordinates; owned attachment is always released',async()=>{
 const point={x:80,y:90,source:'ad',duration:23,videoId:'video'};
 for(const next of [null,{...point,source:'main'},{...point,duration:694},{...point,videoId:'new-video'}]){
  const h=harness({targets:[point,next]});assert.equal((await h.click()).reason,'ad-changed');assert.ok(!h.calls.some(Array.isArray));assert.equal(h.calls.at(-1),'detach');
 }
 const missing=harness({targets:[null]});assert.equal((await missing.click()).reason,'skip-unavailable');assert.deepEqual(missing.calls,['read']);
});
test('failed attachment does not detach another debugger; failed input detaches our own debugger',async()=>{
 const busy=harness({failAttach:true});assert.equal((await busy.click()).ok,false);assert.ok(!busy.calls.includes('detach'));
 const failed=harness({failInput:true});assert.equal((await failed.click()).ok,false);assert.equal(failed.calls.at(-1),'detach');
});
