import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createDeepseekBridge, createWebChatBridge, deepseekChatUrl, qwenChatUrl } from "../shared/deepseek-bridge.js";
import { deepseekPage } from "../shared/deepseek-page.js";
import {requestWebChat} from '../shared/web-chat-request.js';
import {parseTranslationResponse} from "../shared/translator.js";
import {workflowMissing} from "../shared/workflow.js";

const marker = "VCT-1234abcd-B1of2";
const message = { site:"youtube", type: "DEEPSEEK_SEND", prompt: `批次标识: ${marker}\n待翻译字幕：\n1: hello`,
  marker, positions: [0], planKey: "video:scope", newChat: false };

test("automatic DeepSeek send and read stay in the background including reused chats", async () => {
  const mock = mockApi();
  mock.api.tabs.update = async () => { throw new Error("Unexpected activation"); };
  mock.api.windows.update = async () => { throw new Error("Unexpected focus"); };
  const bridge = createDeepseekBridge(mock.api);
  assert.equal((await bridge.handle(message)).ok, true);
  await bridge.handle({site:"youtube", type: "DEEPSEEK_READ" });
  assert.equal((await bridge.handle(message)).ok, true);
  assert.ok(mock.created.every(options => options.active === false));
  assert.equal(mock.created.length, 1);
});

for(const provider of ['deepseek','qwen','gemini']) test(`${provider} follows up with only the error in the same translation chat`,async()=>{
  const mock=mockApi(),bridge=createWebChatBridge(mock.api,provider),calls=[];
  mock.api.scripting.executeScript=async call=>{calls.push(call);return [{result:call.args[0]==='read'?{ok:true,text:'[2]补译'}:{ok:true,beforeReplies:[]}}];};
  const type=`${provider.toUpperCase()}_SEND`,start={...message,type,positions:[0,1],lineNumbers:[1,2]};
  const first=await bridge.handle(start),error=`批次标识: ${marker}\n已保存对齐的 1 条，仍缺 1 条（本批编号：2）。`;
  const result=await bridge.handle({...start,prompt:error,positions:[1],lineNumbers:[2],followupJobId:first.job.id,newChat:false});
  assert.equal(result.ok,true);assert.equal(result.job.tabId,first.job.tabId);assert.equal(mock.created.length,1);
  const send=calls.filter(call=>call.args[0]==='send').at(-1);
  assert.equal(send.args[1].prompt,error);assert.equal(send.args[1].followup,true);
  assert.equal((await bridge.handle({site:'youtube',type:`${provider.toUpperCase()}_READ`})).ok,true);
  assert.equal(calls.at(-1).args[1].followup,true);
  const wrong=await bridge.handle({...start,prompt:error,followupJobId:first.job.id});
  assert.equal(wrong.ok,false);assert.equal(mock.created.length,1);
});

test('a closed translation tab is reopened at its saved conversation before sending the error',async()=>{
  const mock=mockApi(),bridge=createDeepseekBridge(mock.api),first=await bridge.handle(message);
  const conversation='https://chat.deepseek.com/a/chat/s/saved-chat';
  mock.tabs.get(first.job.tabId).url=conversation;await bridge.remember(first.job.tabId,{url:conversation});
  mock.tabs.delete(first.job.tabId);
  const result=await bridge.handle({...message,prompt:'仍缺第 2 条。',followupJobId:first.job.id,newChat:false});
  assert.equal(result.ok,true);assert.equal(mock.created.at(-1).url,conversation);
});

test('a closed tab without a saved conversation does not send a context-only error into a new chat',async()=>{
  const mock=mockApi(),bridge=createDeepseekBridge(mock.api),first=await bridge.handle(message);
  mock.tabs.delete(first.job.tabId);
  const result=await bridge.handle({...message,prompt:'仍缺第 2 条。',followupJobId:first.job.id,newChat:false});
  assert.equal(result.ok,false);assert.equal(result.attempted,false);assert.equal(mock.created.length,1);
  assert.equal(mock.local['deepseekJob:youtube'].id,first.job.id);
});

function mockApi() {
  const local = {}, session = {}, tabs = new Map(), created = [];
  const storage = (data) => ({
    async get(key) { return Object.fromEntries((Array.isArray(key)?key:[key]).map(value=>[value,data[value]])); },
    async set(value) { Object.assign(data, value); },
    async remove(key) { delete data[key]; }
  });
  const api = {
    storage: { local: storage(local), session: storage(session) },
    tabs: {
      async get(id) { if (!tabs.has(id)) throw new Error("Tab closed"); return tabs.get(id); },
      async create(options) { const tab = { ...options, id: tabs.size + 1, status: "complete", windowId: 1 }; tabs.set(tab.id, tab); created.push(options); return tab; },
      async update(id, options) { Object.assign(tabs.get(id), options); }
    },
    windows: { async update() {} },
    scripting: { async executeScript({ args }) { return [{ result: args[0] === "send" ? { ok: true } : { ok: true, text: `批次标识: ${marker}\n1: 你好 ///` } }]; } }
  };
  return { api, local, session, tabs, created };
}
test("three scenes keep separate managed chats and jobs; releasing one leaves its siblings",async()=>{
  const mock=mockApi(),bridge=createDeepseekBridge(mock.api);
  for(const site of ["youtube","bilibili","local"]) assert.equal((await bridge.handle({site:"youtube",...message,site})).ok,true);
  assert.equal(mock.created.length,3);
  assert.notEqual(mock.session["deepseekTabId:youtube"],mock.session["deepseekTabId:local"]);
  const b=(await bridge.handle({site:"youtube",type:"DEEPSEEK_STATUS",site:"bilibili"})).job;
  const local=(await bridge.handle({site:"youtube",type:"DEEPSEEK_STATUS",site:"local"})).job;
  await bridge.handle({site:"youtube",type:"DEEPSEEK_RELEASE",site:"youtube"});
  assert.equal((await bridge.handle({site:"youtube",type:"DEEPSEEK_STATUS",site:"youtube"})).job,null);
  assert.equal((await bridge.handle({site:"youtube",type:"DEEPSEEK_STATUS",site:"bilibili"})).job.id,b.id);
  assert.equal((await bridge.handle({site:"youtube",type:"DEEPSEEK_STATUS",site:"local"})).job.id,local.id);
  await bridge.remember(mock.session["deepseekTabId:local"],{url:"https://chat.deepseek.com/a/chat/s/localchat"});
  assert.equal(mock.local["deepseekSessionUrl:local"],"https://chat.deepseek.com/a/chat/s/localchat");
  assert.equal(mock.local["deepseekSessionUrl:bilibili"],"https://chat.deepseek.com/");
  for(const provider of ['deepseek','qwen','gemini']){
    const separate=mockApi(),service=createWebChatBridge(separate.api,provider),prefix=provider.toUpperCase();
    const normal={...message,type:`${prefix}_SEND`};
    await service.handle(normal);
    const translationTab=separate.local[`${provider}Job:youtube`].tabId;
    const repair={...normal,task:'segmentation',marker:'VCS-1234abcd-B1',prompt:'VCS-1234abcd-B1 1:word'};
    await service.handle(repair);
    const repairTab=separate.local[`${provider}Job:youtube`].tabId;
    assert.notEqual(repairTab,translationTab);
    const home=provider==='gemini'?'https://gemini.google.com/app/':provider==='qwen'?'https://chat.qwen.ai/c/':'https://chat.deepseek.com/a/chat/s/';
    for(const [tab,suffix] of [[translationTab,'translation'],[repairTab,'repair']]){
      separate.tabs.get(tab).url=home+suffix;
      await service.remember(tab,{url:home+suffix});
    }
    assert.equal(separate.local[`${provider}SessionUrl:youtube`],home+'translation');
    assert.equal(separate.local[`${provider}RepairSessionUrl:youtube`],home+'repair');
    await service.handle(normal);assert.equal(separate.local[`${provider}Job:youtube`].tabId,translationTab);
    await service.handle(repair);assert.equal(separate.local[`${provider}Job:youtube`].tabId,repairTab);
    separate.tabs.delete(repairTab);
    const restored=createWebChatBridge(separate.api,provider);
    await restored.handle(repair);
    assert.equal(separate.created.at(-1).url,home+'repair');
    await restored.handle(normal);assert.equal(separate.local[`${provider}Job:youtube`].tabId,translationTab);
  }
});

test("DeepSeek keeps its managed conversation and creates new chats without navigating the old one", async () => {
  const mock = mockApi();
  const bridge = createDeepseekBridge(mock.api);
  await bridge.handle(message);
  const first = mock.local["deepseekJob:youtube"];
  const chatUrl = "https://chat.deepseek.com/a/chat/s/abc123";
  mock.tabs.get(first.tabId).url = chatUrl;
  await bridge.remember(first.tabId, { url: chatUrl });
  assert.equal(mock.created[0].active, false);
  assert.equal((await bridge.handle(message)).ok, true);
  assert.notEqual(mock.local["deepseekJob:youtube"].id, first.id);
  await bridge.handle({site:"youtube", type: "DEEPSEEK_RELEASE", id: mock.local["deepseekJob:youtube"].id });
  await bridge.handle(message);
  assert.equal(mock.created.length, 1);
  await bridge.handle({site:"youtube", type: "DEEPSEEK_RELEASE", id: mock.local["deepseekJob:youtube"].id });
  await bridge.handle({site:"youtube", ...message, newChat: true });
  assert.equal(mock.created.length, 2);
  assert.equal(mock.tabs.get(first.tabId).url, chatUrl);
  assert.equal(mock.created[1].url, "https://chat.deepseek.com/");
  assert.equal(mock.local["deepseekMode:youtube"], "reuse");
  await bridge.handle(message);
  assert.equal(mock.created.length, 2);
});

test("DeepSeek restores the saved chat after its tab closes and ignores foreign URLs", async () => {
  const mock = mockApi();
  mock.local["deepseekSessionUrl:youtube"] = "https://chat.deepseek.com/a/chat/s/saved";
  mock.session["deepseekTabId:youtube"] = 99;
  const bridge = createDeepseekBridge(mock.api);
  await bridge.handle(message);
  assert.equal(mock.created[0].url, mock.local["deepseekSessionUrl:youtube"]);
  assert.equal(deepseekChatUrl("https://chat.deepseek.com.evil.test/a/chat/s/saved"), null);
  assert.equal(deepseekChatUrl("https://chat.deepseek.com/sign_in"), null);
});

test("uncertain submission can be directly retried without an extra unlock step", async () => {
  const mock = mockApi();
  mock.api.scripting.executeScript = async () => { throw new Error("Page disconnected"); };
  const bridge = createDeepseekBridge(mock.api);
  await assert.rejects(bridge.handle(message), /Page disconnected/u);
  assert.equal(mock.local["deepseekJob:youtube"].status, "uncertain");
  mock.api.scripting.executeScript = async () => [{ result: { ok: true } }];
  assert.equal((await bridge.handle(message)).ok, true);
  await bridge.handle({site:"youtube", type: "DEEPSEEK_RELEASE", id: "wrong" });
  assert.equal(mock.local["deepseekJob:youtube"].status, "sent");
});

test("DeepSeek honors the page generation state without keeping stale reply candidates", async () => {
  const mock = mockApi();
  const bridge = createDeepseekBridge(mock.api);
  await bridge.handle(message);
  assert.equal((await bridge.handle({site:"youtube", type: "DEEPSEEK_READ" })).ok, true);
  mock.api.scripting.executeScript = async () => [{ result: { ok: false, pending: true, error: "正在生成" } }];
  assert.equal((await bridge.handle({site:"youtube", type: "DEEPSEEK_READ" })).pending, true);
  assert.equal(mock.local["deepseekJob:youtube"].replyCandidate, undefined);
  mock.api.scripting.executeScript = async () => [{ result: { ok: true, text: `批次标识: ${marker}\n1: 你好 ///` } }];
  assert.equal((await bridge.handle({site:"youtube", type: "DEEPSEEK_READ" })).ok, true);
});

function pageHarness(provider = "deepseek", onWait) {
  class Textarea {
    constructor() { this.current = ""; this.isConnected = true; }
    get value() { return this.current; }
    set value(value) { this.current = value; }
    getClientRects() { return [{}]; }
    dispatchEvent() {}
  }
  const input = new Textarea();
  let clicks = 0;
  const users = [], dialogs = [], gateLabels = [];
  const button = {
    innerText: "", getClientRects: () => [{}],
    getAttribute: (name) => name === "aria-label" ? "发送" : null,
    click() { clicks++; users.push({ innerText: input.value, getClientRects: () => [{}] }); input.value = ""; }
  };
  const replies = [], waits=[],modes=[];
  const context = vm.createContext({
    HTMLTextAreaElement: Textarea, Event: class { constructor(type, init) { this.type = type; Object.assign(this, init); } }, InputEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } }, setTimeout: (fn,ms) => {waits.push(ms);onWait?.(ms);fn();},
    document: {
      querySelector: (selector) => selector === "textarea#chat-input" ? input : null,
      querySelectorAll: (selector) => (selector.startsWith(".ds-markdown") || selector.startsWith(".response-message-content")) ? replies
        : selector.startsWith('[role="dialog"]') ? dialogs
        : selector.startsWith('h1, h2, h3') ? gateLabels
        : selector.startsWith('.qwen-chat-message-user') || selector === '[data-message-author-role="user"]' ? users
        : selector.startsWith('button, [role="button"]') ? [button,...modes] : selector === "textarea.message-input-textarea" ? [input] : []
    }
  });
  const run = vm.runInContext(`(${deepseekPage.toString()})`, context);
  const reply = (text) => ({ innerText: text, isConnected: true, getClientRects: () => [{}], closest: () => null });
  return { run: (action, payload) => run(action, payload, provider), input, button, replies, users, dialogs, gateLabels, reply, waits,modes, clicks: () => clicks };
}

for(const provider of ['deepseek','qwen']) test(`${provider} reads a new markerless follow-up instead of an old reply`,async()=>{
  const page=pageHarness(provider),error=`批次标识: ${marker}\n已保存对齐的 1 条，仍缺 1 条（本批编号：2）。`;
  page.replies.push(page.reply(`批次标识: ${marker}\n[1]旧译`),page.reply('较早的说明'));
  const sent=await page.run('send',{id:'followup',marker,prompt:error,followup:true});
  assert.equal(sent.ok,true);assert.equal(page.clicks(),1);
  const payload={id:'followup',marker,beforeReplies:sent.beforeReplies,followup:true};
  assert.equal((await page.run('read',payload)).pending,true);
  page.replies.push(page.reply('批次标识: VCT-12345678-B1of2\n[2]其他批次'));
  assert.equal((await page.run('read',payload)).pending,true);
  page.replies.push(page.reply('刚才遗漏了。\n[2]补译'));
  assert.equal((await page.run('read',payload)).text,'刚才遗漏了。\n[2]补译');
});

for(const provider of ['deepseek','qwen']) test(`${provider} accepts a repair section with no changes`,async()=>{
  const page=pageHarness(provider);
  page.replies.push(page.reply(`批次标识: ${marker}\n修复：无`));
  const result=await page.run('read',{id:'repair-only',marker,beforeReplies:[],expectedArea:'修复'});
  assert.equal(result.ok,true);assert.match(result.text,/修复：无/u);
});

test("DeepSeek adapter preserves a user's existing draft", async () => {
  const page = pageHarness();
  page.input.value = "我的草稿";
  const result = await page.run("send", { id: "job", marker, prompt: message.prompt });
  assert.equal(result.ok, false);
  assert.equal(result.attempted, false);
  assert.equal(page.input.value, "我的草稿");
  assert.equal(page.clicks(), 0);
});

test("unsent batches remain readable after a manual webpage send and permit direct retry", async () => {
  const mock = mockApi();
  mock.api.scripting.executeScript = async () => [{result:{ok:false,attempted:false,error:'Editor loading'}}];
  const bridge = createDeepseekBridge(mock.api);
  assert.equal((await bridge.handle(message)).ok,false);
  assert.equal(mock.local["deepseekJob:youtube"].status,"not_sent");
  mock.api.scripting.executeScript = async () => [{result:{ok:true}}];
  assert.equal((await bridge.handle(message)).ok,true);
});

test("reply checks can start without a recorded successful submission", async () => {
  const mock = mockApi();
  const bridge = createDeepseekBridge(mock.api);
  assert.equal((await bridge.handle({site:"youtube", ...message, type: "DEEPSEEK_READ" })).ok, true);
  assert.equal(mock.local["deepseekJob:youtube"].status, "watching");
  assert.equal((await bridge.handle({site:"youtube", type: "DEEPSEEK_READ" })).ok, true);
});

test("release remains available during a pending page action and discards its late result", async () => {
  const mock = mockApi();
  let finish, started;
  const waiting = new Promise(resolve => { started = resolve; });
  mock.api.scripting.executeScript = async ({ args }) => {
    if (args[0] === "cancel") return [{ result: { ok: true } }];
    started();
    return new Promise(resolve => { finish = () => resolve([{ result: { ok: true } }]); });
  };
  const bridge = createDeepseekBridge(mock.api);
  const send = bridge.handle(message);
  await waiting;
  assert.equal((await bridge.handle({site:"youtube", type: "DEEPSEEK_RELEASE" })).ok, true);
  finish();
  assert.equal((await send).canceled, true);
  assert.equal(mock.local["deepseekJob:youtube"], undefined);
});

test("release during a reply check does not restore stale job state", async () => {
  const mock = mockApi();
  const bridge = createDeepseekBridge(mock.api);
  await bridge.handle(message);
  let finish, started;
  const waiting = new Promise(resolve => { started = resolve; });
  mock.api.scripting.executeScript = async ({ args }) => {
    if (args[0] === "cancel") return [{ result: { ok: true } }];
    started();
    return new Promise(resolve => { finish = () => resolve([{ result: { ok: true, text: "late" } }]); });
  };
  const read = bridge.handle({site:"youtube", type: "DEEPSEEK_READ" });
  await waiting;
  await bridge.handle({site:"youtube", type: "DEEPSEEK_RELEASE" });
  finish();
  assert.equal((await read).canceled, true);
  assert.equal(mock.local["deepseekJob:youtube"], undefined);
});

test("unsent plugin draft can be retried but an edited draft is preserved", async () => {
  const page = pageHarness();
  page.button.disabled = true;
  assert.equal((await page.run('send',{id:'a',marker,prompt:message.prompt})).attempted,false);
  assert.equal(page.input.value,message.prompt);
  page.button.disabled = false;
  assert.equal((await page.run('send',{id:'b',marker,prompt:message.prompt})).ok,true);
  assert.equal(page.clicks(),1);
  page.input.value = '用户修改的草稿';
  assert.equal((await page.run('send',{id:'c',marker,prompt:message.prompt})).attempted,false);
  assert.equal(page.input.value,'用户修改的草稿');
});

test("editor disappearing does not falsely confirm submission", async () => {
  const page = pageHarness();
  page.button.click = () => { page.input.isConnected = false; };
  const result = await page.run('send',{id:'a',marker,prompt:message.prompt});
  assert.equal(result.ok,false);
  assert.equal(result.attempted,true);
});

test("DeepSeek reads a new marked answer but excludes old answers and the submitted prompt", async () => {
  const page = pageHarness();
  page.replies.push(page.reply(`批次标识: ${marker}\n1: 旧回复 ///`));
  const sent = await page.run("send", { id: "job", marker, prompt: message.prompt });
  assert.equal(sent.ok, true);
  const readPayload = { id: "job", marker, beforeReplies: sent.beforeReplies };
  assert.equal(page.clicks(), 1);
  page.replies.push(page.reply(message.prompt));
  assert.equal((await page.run("read", readPayload)).pending, true);
  const identical=`批次标识: ${marker}\n1: 旧回复 ///`;
  page.replies.push(page.reply(identical));
  assert.equal((await page.run('read',readPayload)).text,identical);
  const expected = `批次标识: ${marker}\n1: 新回复 ///`;
  page.replies.push(page.reply(expected));
  assert.equal((await page.run("read", readPayload)).text, expected);
  assert.equal((await page.run("read", { ...readPayload, id: "other-job" })).text, expected);
});

test("DeepSeek keeps reply detection across a chat page navigation", async () => {
  const oldPage = pageHarness();
  oldPage.replies.push(oldPage.reply(`批次标识: ${marker}\n1: 旧回复 ///`));
  const sent = await oldPage.run("send", { id: "job", marker, prompt: message.prompt });
  const newPage = pageHarness();
  newPage.replies.push(newPage.reply(`批次标识: ${marker}\n1: 旧回复 ///`));
  assert.equal((await newPage.run("read", { marker, beforeReplies: sent.beforeReplies })).pending, true);
  newPage.replies.push(newPage.reply(`批次标识: ${marker}\n1: 新回复 ///`));
  assert.equal((await newPage.run("read", { marker, beforeReplies: sent.beforeReplies })).ok, true);
});

test("Qwen and DeepSeek isolate managed chats and jobs across providers and scenes", async () => {
  const mock = mockApi(), ds = createDeepseekBridge(mock.api), qwen = createWebChatBridge(mock.api, "qwen");
  await ds.handle({site:"youtube", ...message, site: "youtube" });
  const original = mock.local["deepseekJob:youtube"];
  for (const site of ["youtube", "bilibili", "local"]) {
    assert.equal((await qwen.handle({site:"youtube", ...message, type: "QWEN_SEND", site })).ok, true);
    assert.equal(mock.tabs.get(mock.local[`qwenJob:${site}`].tabId).url, "https://chat.qwen.ai/");
  }
  assert.equal(mock.created.length, 4);
  assert.ok(mock.created.every(tab => tab.active === false));
  await qwen.handle({site:"youtube", type: "QWEN_RELEASE", site: "youtube" });
  assert.equal(mock.local["qwenJob:youtube"], undefined);
  assert.equal(mock.local["deepseekJob:youtube"].id, original.id);
  assert.ok(mock.local["qwenJob:local"]);
  await assert.rejects(qwen.handle(message), /服务不匹配/u);
});

test("Gemini keeps separate repair and translation chats and shares the batch lifecycle", async () => {
  const mock=mockApi(), gemini=createWebChatBridge(mock.api,'gemini');
  const calls=[]; mock.api.scripting.executeScript=async ({func,args})=>{calls.push({name:func.name,action:args[0]});return [{result:args[0]==='read'?{ok:true,text:`${marker}\n译文：[1]你好`}:{ok:true,beforeReplies:[]}}];};
  assert.equal((await gemini.handle({...message,type:'GEMINI_SEND',task:'processing',replaceExisting:true})).ok,true);
  assert.equal(mock.local['geminiJob:youtube'].replaceExisting,true);
  assert.equal((await gemini.handle({site:'youtube',type:'GEMINI_READ'})).ok,true);
  const first=mock.local['geminiJob:youtube'].tabId;
  const repairMarker='VCS-1234abcd-B1';
  assert.equal((await gemini.handle({...message,type:'GEMINI_SEND',task:'segmentation',marker:repairMarker,prompt:`${repairMarker}\n1:hello`})).ok,true);
  assert.notEqual(mock.local['geminiJob:youtube'].tabId,first);
  assert.equal(mock.created.length,2);assert.ok(mock.created.every(tab=>tab.url==='https://gemini.google.com/app'&&!tab.active));
  assert.ok(calls.every(call=>call.name==='geminiPage'));assert.deepEqual(calls.map(call=>call.action),['send','read','cancel','send']);
});

test("Qwen remembers its conversation URL and reopens it after closing the tab", async () => {
  const mock = mockApi(), qwen = createWebChatBridge(mock.api, "qwen");
  const send = { ...message, type: "QWEN_SEND", site: "youtube" };
  await qwen.handle(send);
  const id = mock.session["qwenTabId:youtube"], url = "https://chat.qwen.ai/c/1234-abcd";
  mock.tabs.get(id).url = url;
  await qwen.remember(id, { url });
  mock.tabs.delete(id);
  await qwen.handle(send);
  assert.equal(mock.created.at(-1).url, url);
  await qwen.handle({site:"youtube", ...send, newChat: true });
  assert.equal(mock.created.at(-1).url, "https://chat.qwen.ai/");
  assert.equal(mock.local["qwenMode:youtube"], "reuse");
  assert.equal(mock.local["qwenSessionUrl:youtube"], "https://chat.qwen.ai/");
});

test("chat URLs reject lookalike domains, credential URLs and non-chat routes", () => {
  assert.equal(qwenChatUrl("https://chat.qwen.ai.evil.test/c/abc"), null);
  assert.equal(qwenChatUrl("https://evil.test/?url=https://chat.qwen.ai/"), null);
  assert.equal(qwenChatUrl("https://user:password@chat.qwen.ai/c/abc"), null);
  assert.equal(qwenChatUrl("https://chat.qwen.ai/auth"), null);
  assert.equal(deepseekChatUrl("https://user:password@chat.deepseek.com/"), null);
  assert.equal(qwenChatUrl("https://chat.qwen.ai/c/abc"), "https://chat.qwen.ai/c/abc");
});

test("Qwen sends once through the visible editor and preserves user drafts", async () => {
  const page = pageHarness("qwen");
  page.input.value = "用户自己的草稿";
  assert.equal((await page.run("send", { id: "draft", marker, prompt: message.prompt })).attempted, false);
  assert.equal(page.clicks(), 0);
  assert.equal(page.input.value, "用户自己的草稿");
  page.input.value = "";
  assert.equal((await page.run("send", { id: "send", marker, prompt: message.prompt })).ok, true);
  assert.equal(page.clicks(), 1);
});

test("Qwen reads only stable marked replies, excluding prompts, hidden blocks, thinking and user text", async () => {
  const page = pageHarness("qwen"), payload = { id: "read", marker };
  const text = `批次标识: ${marker}\n1: 译文 ///`;
  const thinking = page.reply(text); thinking.closest = () => ({});
  const hidden = page.reply(text); hidden.getClientRects = () => [];
  page.replies.push(page.reply(message.prompt), thinking, hidden);
  assert.equal((await page.run("read", payload)).pending, true);
  page.replies.push(page.reply(text));
  assert.equal((await page.run("read", payload)).text, text);
  page.button.classList = { contains: name => name === "stop-button" };
  assert.equal((await page.run("read", payload)).pending, true);
  assert.equal((await page.run("send", { ...payload, prompt: message.prompt })).attempted, false);
});

test("completed webpage replies do not wait for a missing reference footer or missing numbers", async () => {
 for(const provider of ['deepseek','qwen']){
  let duringWait;
  const page=pageHarness(provider,()=>duringWait?.()),text=`批次标识: ${marker}\n译文：\n[2]第一条`;
  const reply=page.reply(text);page.replies.push(reply);
  const payload={id:'partial',marker,expectedArea:'译文'};
  assert.equal((await page.run('read',payload)).text,text);
  page.button.getAttribute=()=> '停止生成';
  assert.equal((await page.run('read',payload)).pending,true);
  page.button.getAttribute=()=> '发送';
  assert.equal((await page.run('read',payload)).ok,true);
  duringWait=()=>{reply.innerText+='[4]第二条';};assert.equal((await page.run('read',payload)).pending,true);
  duringWait=undefined;assert.equal((await page.run('read',payload)).text,reply.innerText);
  duringWait=()=>{reply.isConnected=false;};assert.equal((await page.run('read',payload)).pending,true);
 }
});

test("web jobs keep generation pending and retain batch identity without another content timer",async()=>{
 const mock=mockApi(),bridge=createWebChatBridge(mock.api,'qwen');let complete=false;
 mock.api.scripting.executeScript=async({args})=>[{result:args[0]==='send'?{ok:true,beforeReplies:[]}:complete?{ok:true,text:`批次标识: ${marker}\n[2]第一条`}:{ok:false,pending:true,error:'仍在生成'}}];
 await bridge.handle({...message,type:'QWEN_SEND',lineNumbers:[2,4]});
 assert.deepEqual(mock.local['qwenJob:youtube'].lineNumbers,[2,4]);
 for(let attempt=0;attempt<2;attempt++)assert.equal((await bridge.handle({site:'youtube',type:'QWEN_READ'})).pending,true);
 complete=true;assert.equal((await bridge.handle({site:'youtube',type:'QWEN_READ'})).ok,true);
});

test("release avoids injecting cancellation into a managed tab navigated to another site", async () => {
  const mock = mockApi(), bridge = createDeepseekBridge(mock.api);
  await bridge.handle(message);
  mock.tabs.get(mock.local["deepseekJob:youtube"].tabId).url = "https://example.com/";
  mock.api.scripting.executeScript = async () => { throw new Error("Must not inject into unrelated site"); };
  await bridge.handle({site:"youtube", type: "DEEPSEEK_RELEASE" });
  assert.equal(mock.local["deepseekJob:youtube"], undefined);
});

test("concurrent submissions cannot click the same service's editor twice", async () => {
  const mock = mockApi(), bridge = createWebChatBridge(mock.api, "qwen");
  let finish, entered;
  const started = new Promise(resolve => { entered = resolve; });
  mock.api.scripting.executeScript = async ({ args }) => {
    if (args[0] !== "send") return [{ result: { ok: true } }];
    entered();
    return new Promise(resolve => { finish = () => resolve([{ result: { ok: true } }]); });
  };
  const first = bridge.handle({site:"youtube", ...message, type: "QWEN_SEND" });
  await started;
  const second = await bridge.handle({site:"youtube", ...message, type: "QWEN_SEND" });
  assert.equal(second.ok, false);
  assert.equal(second.pending, true);
  finish();
  assert.equal((await first).ok, true);
});


test("Qwen notifies its editor with composed input and change events before clicking", async () => {
  const page = pageHarness("qwen"), events = [];
  page.input.dispatchEvent = event => events.push(event);
  const result = await page.run("send", { id: "input", marker, prompt: message.prompt });
  assert.equal(result.ok, true);
  assert.deepEqual(events.map(event => event.type), ["input", "change"]);
  assert.equal(events[0].inputType, "insertText");
  assert.equal(events[0].data, message.prompt);
  assert.ok(events.every(event => event.bubbles && event.composed));
  assert.equal(page.clicks(), 1);
  for(const provider of ['deepseek','qwen']){
    const lookup=pageHarness(provider);let thinking=true;
    lookup.modes.push({getClientRects:()=>[{}],getAttribute:key=>key==='aria-label'?'深度思考':key==='aria-pressed'?String(thinking):null,click:()=>{thinking=!thinking;}});
    assert.equal((await lookup.run('send',{id:'lookup',marker,prompt:message.prompt,thinking:false,expectedArea:'查词'})).ok,true);
    assert.equal(thinking,false);assert.equal(lookup.clicks(),1);
    const stuck=pageHarness(provider);
    stuck.modes.push({getClientRects:()=>[{}],getAttribute:key=>key==='aria-label'?'深度思考':key==='aria-pressed'?'true':null,click(){}});
    assert.equal((await stuck.run('send',{id:'stuck',marker,prompt:message.prompt,thinking:false})).ok,false);
    assert.equal(stuck.clicks(),0);
    lookup.replies.push(lookup.reply(marker+'\nA short explanation.'));
    assert.equal((await lookup.run('read',{id:'lookup',marker,expectedArea:'查词'})).ok,true);
    const mock=mockApi(),service=createWebChatBridge(mock.api,provider),requests=[];
    mock.api.scripting.executeScript=async({args})=>{requests.push(args);return [{result:args[0]==='read'?{ok:true,text:args[1].marker+'\nA short explanation.'}:{ok:true}}]};
    assert.equal(await requestWebChat(service,{taskId:'1234abcd-1234-1234-1234-123456789012',prompt:'Explain a word',provider}), 'A short explanation.');
    assert.equal(requests.find(args=>args[0]==='send')[1].thinking,false);
    assert.ok(mock.session[`${provider}LookupTabId:hint`]);
    assert.equal(mock.local[`${provider}Job:hint`],undefined);
  }
});

test("Qwen does not click when the page rejects or replaces its input", async () => {
  const page = pageHarness("qwen");
  page.input.dispatchEvent = () => { page.input.value = ""; };
  const result = await page.run("send", { id: "reset", marker, prompt: message.prompt });
  assert.equal(result.attempted, false);
  assert.match(result.error, /未保留填入的正文/);
  assert.equal(page.clicks(), 0);
});

test("Qwen pauses for an age dialog and resumes the same batch after the user handles it", async () => {
  const page = pageHarness("qwen");
  page.dialogs.push({ innerText: "请确认你的年龄以继续\n你出生于哪一年？", getClientRects: () => [{}] });
  const blocked = await page.run("send", { id: "age", marker, prompt: message.prompt });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.attempted, false);
  assert.match(blocked.error, /年龄/u);
  assert.equal(page.clicks(), 0);
  assert.equal((await page.run("read", { id: "age", marker })).blocked, true);
  page.dialogs.pop();
  assert.equal((await page.run("send", { id: "resume", marker, prompt: message.prompt })).ok, true);
  assert.equal(page.clicks(), 1);
  page.replies.push(page.reply(`批次标识: ${marker}\n1: 已完成回复 ///`));
  const retry = await page.run("send", { id: "retry", marker, prompt: message.prompt });
  assert.equal(retry.alreadyPosted, true);
  assert.equal(page.clicks(), 1);
  assert.equal((await page.run('read',{id:'retry',marker,beforeReplies:retry.beforeReplies})).ok,true);
});

test("Qwen keeps a blocked job retryable and does not treat it as submitted", async () => {
  const mock = mockApi(), bridge = createWebChatBridge(mock.api, "qwen");
  const send = { ...message, type: "QWEN_SEND", site: "youtube" };
  mock.api.scripting.executeScript = async ({ args }) => [{ result: args[0] === "send"
    ? { ok: false, blocked: true, attempted: false, error: "请在网页确认年龄" } : { ok: true } }];
  const blocked = await bridge.handle(send);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.job.status, "blocked");
  mock.api.scripting.executeScript = async () => [{ result: { ok: true, alreadyPosted: true, beforeReplies: [] } }];
  const resumed = await bridge.handle(send);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.job.status, "sent");
});

test("Qwen does not treat an emptied editor as proof that a batch was posted", async () => {
  const page = pageHarness("qwen");
  page.button.click = () => { page.input.value = ""; };
  const result = await page.run("send", { id: "uncertain", marker, prompt: message.prompt });
  assert.equal(result.ok, false);
  assert.equal(result.attempted, true);
});

test("Qwen blocks sending if its dialog appears after the prompt was filled", async () => {
  const page = pageHarness("qwen");
  page.input.dispatchEvent = () => page.dialogs.push({ innerText: "请确认你的年龄以继续", getClientRects: () => [{}] });
  const result = await page.run("send", { id: "late-age", marker, prompt: message.prompt });
  assert.equal(result.blocked, true);
  assert.equal(page.clicks(), 0);
  assert.equal(page.input.value, message.prompt);
});

test("Qwen recognizes its age prompt even when the overlay lacks a dialog role", async () => {
  const page = pageHarness("qwen");
  page.gateLabels.push({ innerText: "请确认你的年龄以继续", getClientRects: () => [{}] });
  const result = await page.run("send", { id: "unmarked-age", marker, prompt: message.prompt });
  assert.equal(result.blocked, true);
  assert.equal(page.clicks(), 0);
});


test("web reading leaves content completeness to the shared importer",async()=>{
 for(const provider of ['qwen','deepseek']){
  const page=pageHarness(provider),payload={id:'article',marker,expectedArea:'译文'};
  const reply=page.reply(`${marker}\n原文：\n[1]one[2]two`);page.replies.push(reply);
  const source=[{id:1,text:'one'},{id:2,text:'two'}],positions=[0,1],tasks={translation:true,notes:false};
  let output=await page.run('read',payload);
  assert.equal(output.ok,true);assert.deepEqual(workflowMissing(parseTranslationResponse(source,positions,output.text),source,positions,tasks),[0,1]);
  reply.innerText+='\n译文：\n[1]一';output=await page.run('read',payload);
  assert.equal(output.ok,true);assert.deepEqual(workflowMissing(parseTranslationResponse(source,positions,output.text),source,positions,tasks),[1]);
  reply.innerText+='[2]二';assert.equal((await page.run('read',payload)).ok,true);
  const body=reply.innerText.slice(marker.length);
  for(const header of [`**${marker}**`,`\`${marker}\``,`批次标识： ${marker}`,`### ${marker}`]){
   reply.innerText=header+body;assert.equal((await page.run('read',payload)).ok,true);
  }
  reply.innerText='VCT-deadbeef-B1of2'+body;assert.equal((await page.run('read',payload)).pending,true);
 }
});

test("web reading accepts source-only and sparse empty-note areas in the unified workflow",async()=>{
 const page=pageHarness("qwen");page.replies.push(page.reply(`批次标识: ${marker}\n原文：\n[1]original\n翻译参考:\n无`));
 assert.equal((await page.run("read",{id:"source",marker,expectedArea:"原文"})).ok,true);
 page.replies.push(page.reply(`批次标识: ${marker}\n备注：\n无\n翻译参考:\n无`));
 assert.equal((await page.run("read",{id:"notes",marker,expectedArea:"备注"})).ok,true);
});


for(const provider of ['deepseek','qwen'])test(`${provider} completed partial segmentation replies reach the importer`,async()=>{
 const page=pageHarness(provider),marker='VCS-1234abcd-B1';
 const payload={id:'cut',marker,expectedArea:'切分'};
 page.replies.push(page.reply(`批次标识: ${marker}\n5-14`));
 assert.equal((await page.run('read',payload)).ok,true);
 page.replies.push(page.reply(`批次标识: ${marker}\n5-14\n15-`));
 assert.equal((await page.run('read',payload)).ok,true);
 const text=`批次标识: ${marker}\n5-14\n15-28`;
 page.replies.push(page.reply(text));
 assert.equal((await page.run('read',payload)).text,text);
});

test('managed webpage segmentation retains task identity and source independently of translation',async()=>{
 const mock=mockApi(),bridge=createDeepseekBridge(mock.api),marker='VCS-1234abcd-B1';
 const payload={...message,task:'segmentation',marker,prompt:`批次标识: ${marker}\n正文词编号 5–28`,sourceKey:'saved:source',lineNumbers:[5,28],expectedArea:'切分'};
 assert.equal((await bridge.handle(payload)).ok,true);
 const job=(await bridge.handle({site:"youtube",type:'DEEPSEEK_STATUS'})).job;
 assert.equal(job.task,'segmentation');
 assert.equal(job.sourceKey,'saved:source');
 assert.deepEqual(job.lineNumbers,[5,28]);
 assert.equal(Object.hasOwn(job,"expectRepair"),false);
});

for (const provider of ['deepseek','qwen']) test(`${provider} reads completed cutting ranges inside markdown without a second stability timer`,async()=>{
 const page=pageHarness(provider),cutMarker='VCS-1234abcd-B1';
 page.replies.push(page.reply(`\`\`\`text\n**批次标识: ${cutMarker}**\n- **5–14**\n- **15—28**\n\`\`\``));
 const result=await page.run('read',{id:'formatted-cut',marker:cutMarker,expectedArea:'切分'});
 assert.equal(result.ok,true);
 assert.equal(result.text,`批次标识: ${cutMarker}\n5-14\n15-28`);
});
test('bridge imports page-verified replies immediately for translation and segmentation',async()=>{
 for(const task of ['translation','segmentation']){
  const mock=mockApi(),bridge=createDeepseekBridge(mock.api),cutMarker='VCS-1234abcd-B1';
  if(task==='segmentation'){
   await bridge.handle({site:"youtube",...message,task,marker:cutMarker,prompt:`批次标识: ${cutMarker}`,expectedArea:'切分',lineNumbers:[5,28]});
   mock.api.scripting.executeScript=async()=>[{result:{ok:true,text:`批次标识: ${cutMarker}\n5-14\n15-28`}}];
  }else await bridge.handle(message);
  for(let attempt=0;attempt<2;attempt++){
   const result=await bridge.handle({site:"youtube",type:'DEEPSEEK_READ'});
   assert.equal(result.ok,true);
   assert.match(result.text,task==='segmentation'?/5-14\n15-28/u:/你好/u);
   assert.equal(mock.local["deepseekJob:youtube"].replySeenAt,undefined);
  }
 }
});

for(const provider of ['deepseek','qwen'])test(`${provider} recognizes a bare cutting batch marker but rejects another batch`,async()=>{
 const page=pageHarness(provider),marker='VCS-156cee31-B1',payload={id:'bare',marker,expectedArea:'切分'};
 page.replies.push(page.reply('VCS-156cee31-B2\n97-101\n102-1181'));
 assert.equal((await page.run('read',payload)).pending,true);
 page.replies.push(page.reply(`${marker}\n97-101\n102-1181`));
 const result=await page.run('read',payload);assert.equal(result.ok,true);
 assert.equal(result.text,`${marker}\n97-101\n102-1181`);
 const subtitlePage=pageHarness(provider),subtitleMarker='VCT-156cee31-B1of1';
 subtitlePage.replies.push(subtitlePage.reply(`${subtitleMarker} [1-2]合写译文[3]第三条`));
 const subtitle=await subtitlePage.run('read',{id:'single-brackets',marker:subtitleMarker,expectedArea:'译文'});
 assert.equal(subtitle.ok,true);

});

for(const provider of ['deepseek','qwen'])test(provider+' recognizes grouped JSON by batch even when the key is last',async()=>{
 const page=pageHarness(provider);
 const text=JSON.stringify({item:[[1,'你好']],batch:marker},null,2);
 page.replies.push(page.reply(text),page.reply('{"batch":"VCT-00000000-B1of1","item":[[1,"其他"]]}'));
 const result=await page.run('read',{id:'grouped',marker,beforeReplies:[]});
 assert.equal(result.text,text);
});
