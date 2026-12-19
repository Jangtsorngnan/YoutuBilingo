import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {chatGPTUrl,createChatGPTBridge,submitChatGPTText} from "../shared/chatgpt.js";

test("ChatGPT only reuses direct conversations and project routes",()=>{
  for(const path of ["/","/c/test","/g/g-p-example/project","/g/g-p-example/c/test"]) {
    assert.equal(chatGPTUrl("https://chatgpt.com"+path+"?temporary-chat=true"),"https://chatgpt.com"+path);
  }
  for(const other of ["https://chatgpt.com.example/","https://chatgpt.com/share/id","https://chatgpt.com/auth/login","https://user@chatgpt.com/"]) assert.equal(chatGPTUrl(other),null);
});

function composer(draft="", options={}) {
  let clicks=0, sent;
  const input={isContentEditable:true,innerText:draft,focus(){},getClientRects:()=>[{}]};
  const button={getClientRects:()=>[{}], getAttribute:()=>null,click(){
    clicks++;sent=input.innerText;
    if(!options.uncertain) input.innerText="";
  }};
  const submit=vm.runInNewContext("("+submitChatGPTText.toString()+")",{
    location:{origin:"https://chatgpt.com"},setTimeout:fn=>fn(),
    document:{
      createElement:()=>({get innerHTML(){return this.textContent.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");}}),
      querySelector(selector) {
        if(selector.includes("login-button"))return options.login;
        if(selector.includes("stop-button"))return options.busy;
        if(selector.includes("send-button"))return button;
        if(selector.includes("prompt-textarea"))return input;
        throw Error("unexpected page read");
      },
      execCommand(command,ui,text) {
        assert.equal(command,"insertHTML");
        assert.doesNotMatch(text,/<(?!br>)/u);
        input.innerText=options.truncate?text.slice(0,5):text.replaceAll("<br>","\n").replaceAll("&gt;",">").replaceAll("&lt;","<").replaceAll("&amp;","&");
      }
    }
  });
  return async prompt=>({ok:(await submit(prompt)).ok,clicks,sent,draft:input.innerText});
}
test("long multiline prompts are sent once without reading any replies",async()=>{
  const text="VCT-00000001-B1of1\n"+"[1] 多行内容 & <>\n".repeat(500);
  assert.deepEqual(await composer()(text),{ok:true,sent:text,clicks:1,draft:""});
  const unknown=await composer("",{uncertain:true})(text);
  assert.equal(unknown.ok,false);
  assert.equal(unknown.clicks,1);
});
test("never sends unrelated drafts or incomplete text",async()=>{
  const draft=await composer("unsent")("next message");
  assert.equal(draft.draft,"unsent");
  assert.equal(draft.clicks,0);
  for(const options of [{truncate:true},{login:true},{busy:true}]) {
    assert.equal((await composer("",options)("next message")).clicks,0);
  }
});
test("managed chat remembers the selected project and isolates repair and new chats",async()=>{
  const tabs=new Map(), storage=()=>{const values={};return {get:async k=>({[k]:values[k]}),set:async data=>Object.assign(values,data)};};
  const messages=[];
  let id=0;
  const bridge=createChatGPTBridge({storage:{session:storage(),local:storage()},
    tabs:{async create({url}){const tab={id:++id,url,windowId:1,status:"complete"};tabs.set(id,tab);return tab;},
      get:async id=>tabs.get(id),update:async()=>{}},windows:{update:async()=>{}},
    scripting:{async executeScript({target,args}){messages.push([target.tabId,...args]);return [{result:{ok:true}}];}}
  });
  const options={site:"local",type:"CHATGPT_SEND",prompt:"hello"};
  await bridge.handle({...options,type:"CHATGPT_OPEN"});
  const url="https://chatgpt.com/g/g-p-example/c/test";
  tabs.get(1).url=url;
  await bridge.remember(1,{url});
  await bridge.handle(options);
  tabs.delete(1);
  await bridge.handle(options);
  assert.equal(tabs.get(2).url,url);
  await bridge.handle({...options,task:"segmentation"});
  await bridge.handle({...options,newChat:true});
  assert.equal(tabs.get(4).url,"https://chatgpt.com/");
  assert.deepEqual(messages.map(m=>m[0]),[1,2,3,4]);
  await assert.rejects(bridge.handle({...options,type:"CHATGPT_READ"}));
});
test("the panel sends custom text alone and imports on explicit clipboard action",async()=>{
  const source=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
  const calls=[], state={settings:{}};
  const env={state,chrome:{permissions:{request:async()=>true},runtime:{sendMessage:async({type,prompt})=>{calls.push([type,prompt]);return {ok:true};}}},deepseekBusy:false,preferenceSite:()=>"local",
    deepseekRevision:1,processingSegmentation:()=>false,readManualClipboard:()=>calls.push("paste"),
    $:id=>({value:id==="chatgpt-text"?"user text":"reuse"}),runDeepseekOperation:fn=>fn(),
    setWebProcessingStatus(){},
    prepareManualBatch:()=>({prompt:"batch",positions:[0]}),rememberTranslationInvocation:async()=>{}};
  vm.runInNewContext(source.slice(source.indexOf("async function chatGPTAction("),source.indexOf("async function runProcessing(")),env);
  for(const action of ["custom","send","read"])await env.chatGPTAction(action);
  assert.deepEqual(calls,[["CHATGPT_SEND","user text"],["CHATGPT_SEND","batch"],"paste"]);
});
