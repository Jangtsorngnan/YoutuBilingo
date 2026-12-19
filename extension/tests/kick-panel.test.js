import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

test("Kick overlay survives chat collapse, player replacement and fullscreen without recreating the frame",()=>{
  let toggle, host, count=0, video={}, visible=false;
  function element(tag){
    const node={
      style:{},classList:{toggle(){}},
      append(...items){for(const item of items) item.parentElement=this;},
      attachShadow(){return element();},
      getAttribute(key){return this[key];},
      setAttribute(key,value){this[key]=value;},
      addEventListener(key,fn){this[key]=fn;}
    };
    if(tag==="button") toggle=node;
    return node;
  }
  const document={body:{append(node){host=node;node.isConnected=true;}},createElement:element};
  const kick={video:()=>video};
  vm.runInNewContext(readFileSync(new URL("../kick-panel.js",import.meta.url),"utf8"),{window:{__vcKick:kick},document});
  const frame={};
  function render(){kick.mountPanel(visible,next=>{visible=next;render();},()=>{count++;return frame;});}
  render();
  assert.equal(count,0);
  toggle.click();
  video=null;
  for(let i=0;i<5;i++) render();
  assert.equal(frame.hidden,false);
  assert.equal(toggle.textContent,"聊天室");
  assert.notEqual(host.style.display,"none");
  document.fullscreenElement={};
  render();
  assert.equal(host.style.display,"none");
  document.fullscreenElement=null;
  render();
  assert.equal(host.style.display,"block");
  assert.equal(frame.hidden,false);
  toggle.click();
  assert.equal(frame.hidden,true);
  toggle.click();
  assert.equal(frame.hidden,false);
  assert.equal(count,1);
});
