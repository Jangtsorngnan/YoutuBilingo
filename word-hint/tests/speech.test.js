import { test } from "node:test";
import assert from "node:assert/strict";
import { speakWithFallback } from "../shared/speech.js";

const onlineVoice = {voiceName:"Online English",extensionId:"cloud",lang:"en-US",remote:true,eventTypes:["start","error"]};
const localEnglish = {voiceName:"Local English",lang:"en-US",remote:false,eventTypes:["start","error"]};
const localJapanese = {voiceName:"Local Japanese",lang:"ja-JP",remote:false,eventTypes:["start","error"]};
const preferredVoice = {name:"Online English",extensionId:"cloud"};
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));

test("在线语音报错时改用同语言本地语音，保留语速", async () => {
  const calls=[];
  const tts={async getVoices(){return [onlineVoice,localJapanese,localEnglish];},speak(text,options){
    calls.push({text,options});
    queueMicrotask(()=>options.onEvent(options.voiceName===onlineVoice.voiceName ? {type:"error",errorMessage:"network error"} : {type:"start"}));
    return Promise.resolve();
  }};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1.35,preferredVoice,timeoutMs:40});
  assert.equal(result.fallback,true);
  assert.deepEqual(calls.map(item=>item.options.voiceName),["Online English","Local English"]);
  assert.equal(calls[1].options.lang,"en-US");assert.equal(calls[1].options.rate,1.35);assert.equal(calls[1].options.enqueue,false);
});

test("网络声音一直未开始时，超时切换本地声音", async () => {
  const calls=[];
  const tts={async getVoices(){return [onlineVoice,localEnglish];},speak(_text,options){
    calls.push(options);
    if(options.voiceName===localEnglish.voiceName)queueMicrotask(()=>options.onEvent({type:"start"}));
    return Promise.resolve();
  }};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,timeoutMs:20});
  assert.equal(result.fallback,true);
  assert.deepEqual(calls.map(call=>call.voiceName),["Online English","Local English"]);
  calls[0].onEvent({type:"error",errorMessage:"late"});
  await sleep(30);assert.equal(calls.length,2);
});

test("离线时直接使用同语言本地语音，优先相同地区", async () => {
  const calls=[];
  const tts={async getVoices(){return [onlineVoice,{voiceName:"Local UK",lang:"en-GB",remote:false},localEnglish,localJapanese];},speak(_text,options){
    calls.push(options);queueMicrotask(()=>options.onEvent({type:"start"}));return Promise.resolve();
  }};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,online:false,timeoutMs:40});
  assert.equal(result.fallback,true);assert.equal(calls.length,1);assert.equal(calls[0].voiceName,"Local English");
});

test("未安装同语言本地声音时不使用错误语言，也不无限重试", async () => {
  const calls=[];
  const tts={async getVoices(){return [onlineVoice,localJapanese];},speak(_text,options){
    calls.push(options.voiceName);queueMicrotask(()=>options.onEvent({type:"error",errorMessage:"network unavailable"}));return Promise.resolve();
  }};
  await assert.rejects(speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,timeoutMs:40}),/network unavailable/u);
  assert.deepEqual(calls,["Online English"]);
});

test("用户中断或新的朗读到来时，不触发旧请求的备用朗读", async () => {
  const calls=[];let started;
  const startedCall=new Promise(resolve=>{started=resolve;});
  const tts={async getVoices(){return [onlineVoice,localEnglish];},speak(_text,options){calls.push(options);started();return Promise.resolve();}};
  const controller=new AbortController();
  const pending=speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,signal:controller.signal,timeoutMs:30});
  await startedCall;controller.abort();
  assert.equal((await pending).cancelled,true);
  calls[0].onEvent({type:"error",errorMessage:"late"});
  await sleep(50);assert.equal(calls.length,1);
});

test("声音开始后收到迟到的错误，不重复朗读", async () => {
  const calls=[];
  const tts={async getVoices(){return [onlineVoice,localEnglish];},speak(_text,options){
    calls.push(options);queueMicrotask(()=>options.onEvent({type:"start"}));return Promise.resolve();
  }};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,timeoutMs:30});
  assert.equal(result.fallback,false);calls[0].onEvent({type:"error"});await sleep(40);assert.equal(calls.length,1);
});

test("不报告事件但正在播放时不重复朗读", async () => {
  const calls=[];
  const quietRemote={...onlineVoice,eventTypes:[]};
  const tts={async getVoices(){return [quietRemote,localEnglish];},async isSpeaking(){return true;},speak(_text,options){calls.push(options);return Promise.resolve();}};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,timeoutMs:20});
  assert.equal(result.fallback,false);assert.equal(calls.length,1);
});

test("语音不报告事件且持续没有播放时使用本地声音", async () => {
  const calls=[];
  const quietRemote={...onlineVoice,eventTypes:[]};
  const tts={async getVoices(){return [quietRemote,localEnglish];},async isSpeaking(){return false;},speak(_text,options){
    calls.push(options);if(options.voiceName===localEnglish.voiceName)queueMicrotask(()=>options.onEvent({type:"start"}));return Promise.resolve();
  }};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,timeoutMs:20});
  assert.equal(result.fallback,true);assert.deepEqual(calls.map(call=>call.voiceName),["Online English","Local English"]);
});

test("选择的声音消失时使用同语言本地声音，不更改设置", async () => {
  const calls=[];
  const tts={async getVoices(){return [localJapanese,localEnglish];},speak(_text,options){calls.push(options);queueMicrotask(()=>options.onEvent({type:"start"}));return Promise.resolve();}};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,timeoutMs:40});
  assert.equal(result.fallback,true);assert.equal(calls[0].voiceName,"Local English");
  assert.deepEqual(preferredVoice,{name:"Online English",extensionId:"cloud"});
});

test("浏览器自动选声失败后，也会改用同语言本地声音", async () => {
  const calls=[];
  const tts={async getVoices(){return [localJapanese,localEnglish];},speak(_text,options){
    calls.push(options);queueMicrotask(()=>options.onEvent(options.voiceName?{type:"start"}:{type:"error",errorMessage:"network unavailable"}));return Promise.resolve();
  }};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,timeoutMs:30});
  assert.equal(result.fallback,true);
  assert.equal(calls.length,2);assert.equal(calls[0].voiceName,undefined);assert.equal(calls[1].voiceName,"Local English");
});

test("被其他朗读打断时不重新尝试", async () => {
  const calls=[];
  const tts={async getVoices(){return [onlineVoice,localEnglish];},speak(_text,options){
    calls.push(options);queueMicrotask(()=>options.onEvent({type:"interrupted"}));return Promise.resolve();
  }};
  const result=await speakWithFallback({tts,text:"hello",language:"en-US",rate:1,preferredVoice,timeoutMs:30});
  assert.equal(result.cancelled,true);assert.equal(calls.length,1);
});

test("在线声音漏报开始但实际在播放时不叠加本地声音", async () => {
  const calls = [];
  const tts = {
    async getVoices() { return [onlineVoice, localEnglish]; },
    async isSpeaking() { return true; },
    async speak(text, options) { calls.push(options.voiceName); }
  };
  await speakWithFallback({tts, text:"hello", language:"en-US", rate:1, preferredVoice, timeoutMs:20});
  assert.deepEqual(calls, [onlineVoice.voiceName]);
});
