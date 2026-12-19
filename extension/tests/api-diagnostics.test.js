import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { startApiDiagnostic, recordApiDiagnostic, loadApiDiagnostics, clearApiDiagnostics } from "../shared/api-diagnostics.js";
import {normalizeSettings as normalizeAllSettings} from "../shared/settings.js";
import { apiEndpoint, requestCompletion } from "../shared/api-request.js";
import {thinkingOptions} from '../shared/api-thinking.js';
import { requestTranslation, translateCues } from "../shared/translator.js";
import { selectApiProfile } from "../shared/api-profiles.js";

test("local diagnostics persist, merge concurrent events, redact credentials, bound retention and clear", async () => {
  const data = {};
  globalThis.chrome = { storage: { local: {
    async get(key) { return structuredClone({ [key]: data[key] }); },
    async set(values) { Object.assign(data, structuredClone(values)); }
  } } };
  const settings = normalizeSettings({ apiKey: "private-test-key" });
  const run = await startApiDiagnostic(settings, { title: "Demo", videoContext: {videoTitle:"Lecture",videoUrl:"https://www.youtube.com/watch?v=demo&key=private-test-key",background:"Bearer abc",apiKey:"private-test-key",sourceLanguage:"en"} });
  await Promise.all([recordApiDiagnostic(run, { type: "response", status: 200, headers: { Authorization: "private-test-key" } }),
    recordApiDiagnostic(run, { type: "batch-end", error: "private-test-key Bearer abc", missingIds: [1, 2], outputExcerpt: "reply" }),
    recordApiDiagnostic(run, { type: "run-end", status: "failed", prompt: "full private prompt" })]);
  let runs = await loadApiDiagnostics();
  assert.equal(runs[0].events.length, 3);
  assert.equal(runs[0].status, "failed");
  assert.equal(runs[0].videoContext.videoTitle,"Lecture");
  assert.equal(runs[0].videoContext.videoUrl,"https://www.youtube.com/watch?v=demo");
  assert.deepEqual(runs[0].events[1].missingIds, [1, 2]);
  assert.doesNotMatch(JSON.stringify(runs), /private-test-key|full private prompt|Authorization|Bearer abc/);
  for (let i = 0; i < 22; i++) await startApiDiagnostic(settings);
  assert.equal((await loadApiDiagnostics()).length, 20);
  const large = await startApiDiagnostic(settings);
  for (let i=0;i<160;i++) await recordApiDiagnostic(large,{type:"batch-end",outputExcerpt:"译".repeat(1600),error:"错".repeat(1600),saveError:"盘".repeat(1600)});
  runs=await loadApiDiagnostics();
  assert.ok(new TextEncoder().encode(JSON.stringify(runs)).length<=256*1024);
  assert.equal(runs.at(-1).id,large.id);
  assert.equal(runs.at(-1).events.at(-1).saveError,"盘".repeat(1600));
  await clearApiDiagnostics();
  assert.deepEqual(await loadApiDiagnostics(), []);
});

test("API timeout belongs to its service and old profiles receive the 300-second default", () => {
  let settings = normalizeSettings({ apiProfiles: [{ id: "one", model: "m", requestTimeoutSeconds: 600 }, { id: "two", model: "n" }], activeApiProfileId: "one" });
  assert.equal(settings.requestTimeoutSeconds, 600);
  settings = selectApiProfile(settings, "two");
  assert.equal(settings.requestTimeoutSeconds, 300);
  assert.equal(selectApiProfile(settings, "one").requestTimeoutSeconds, 600);
});

for (const phase of ["waiting-response", "reading-response"]) test(`timeout logs ${phase} without waiting for a real timer`, async () => {
  const source = readFileSync(new URL("../shared/api-request.js", import.meta.url), "utf8");
  const request = source.slice(source.indexOf("export async function requestCompletion")).replace("export ", "");
  let trigger, duration, requestSignal;
  const diagnostics = [];
  const hang = () => new Promise((resolve, reject) => {
    requestSignal.addEventListener("abort", () => reject(requestSignal.reason), { once: true });
    queueMicrotask(trigger);
  });
  const env = { AbortController, thinkingOptions, apiEndpoint: () => "https://example.com/chat/completions", fetch() {},
    setTimeout(callback, ms) { trigger = callback; duration = ms; return 1; }, clearTimeout() {} };
  vm.runInNewContext(request, env);
  await assert.rejects(env.requestCompletion("text", { apiBaseUrl:'https://example.com',apiKey: "test", model: "model", requestTimeoutSeconds: 600 }, undefined, {
    fetchImpl: async (url, init) => {
      requestSignal = init.signal;
      if (phase === "waiting-response") return hang();
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: hang };
    }, onDiagnostic: event => diagnostics.push(event)
  }), error => error.code === "API_TIMEOUT" && /600 秒/u.test(error.message));
  assert.equal(duration, 600000);
  assert.equal(diagnostics.at(-1).phase, phase);
});

test("partial results survive a failed repair request and timeout does not split into more requests", async () => {
  const updates = [];
  let calls = 0;
  await assert.rejects(translateCues({ cues: [{ id: 1, text: "One" }, { id: 2, text: "Two" }], settings: normalizeSettings(),
    onUpdate: progress => updates.push(progress), request: async () => {
      calls++;
      if (calls === 1) return "1: 一 ///";
      throw Object.assign(new Error("timeout"), { code: "API_TIMEOUT" });
    }
  }), /timeout/);
  assert.equal(calls, 2);
  assert.equal(updates[0].translations[1], "一");
  assert.equal(updates.at(-1).translations[1], "一");
  assert.deepEqual(updates.at(-1).failed, [2]);
});

test("stream errors retain the server message instead of becoming an empty-translation error", async () => {
  const events = [];
  await assert.rejects(requestTranslation("translate", normalizeSettings({ apiKey: "test" }), undefined, {
    onDiagnostic: event => events.push(event), fetchImpl: async () => ({ ok: true, status: 200,
      headers: { get: () => "text/event-stream" }, body: new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"error":{"message":"quota exceeded"}}\n\n')); controller.close();
      } }) })
  }), /quota exceeded/);
  assert.equal(events.at(-1).type, "request-error");
  assert.match(events.at(-1).error, /quota exceeded/);
  for(const network of [false,true]){
    let calls=0;const endings=[],updates=[];
    const frames=[
      'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"译文：\\n[1]一[2]尚未完成"}}]}\n\n',
      'data: [{"error":{"code":503,"message":"high demand","status":"UNAVAILABLE"}}]\n\n'
    ];
    await assert.rejects(translateCues({
      cues:Array.from({length:100},(_,i)=>({id:i+1,text:'word '+i})),settings:normalizeSettings({apiKey:'test',batchSize:100}),
      onBatchEnd:batch=>endings.push(batch),onUpdate:progress=>updates.push(progress),
      request:(prompt,settings,signal,options)=>requestTranslation(prompt,settings,signal,{...options,fetchImpl:async()=>{
        calls++;let index=0;
        return {ok:true,status:200,headers:{get:()=> 'text/event-stream'},body:new ReadableStream({pull(controller){
          if(network&&index===2){controller.error(Object.assign(new Error('connection reset'),{code:'ECONNRESET'}));return;}
          if(index<frames.length)controller.enqueue(new TextEncoder().encode(frames[index++]));else controller.close();
        }})};
      }})
    }),error=>{
      assert.equal(error.code,'API_REQUEST_FAILED');assert.match(error.partialContent,/\[1\]一/u);assert.equal(error.receivedReasoning,true);
      if(!network)assert.equal(error.status,503);return true;
    });
    assert.equal(calls,1);assert.equal(endings.length,1);assert.equal(endings[0].count,100);
    assert.match(endings[0].output,/尚未完成/u);assert.equal(updates.at(-1).failed.length,100);
    assert.deepEqual(updates.at(-1).translations,{});
  }
  for(const reason of ['length','content_filter'])for(const stream of [false,true]){
    const choice={finish_reason:reason,message:{content:'[1]部分正文'},delta:{content:'[1]部分正文'}};
    await assert.rejects(requestTranslation('translate',normalizeSettings({apiKey:'test'}),undefined,{
      fetchImpl:async()=>stream?new Response(new ReadableStream({start(controller){
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({choices:[choice]})}\n\n`));controller.close();
      }}),{headers:{'content-type':'text/event-stream'}}):new Response(JSON.stringify({choices:[choice]}),{headers:{'content-type':'application/json'}})
    }),error=>{
      assert.equal(error.code,'API_REQUEST_FAILED');assert.equal(error.partialContent,'[1]部分正文');
      assert.match(error.message,reason==='length'?/长度上限/u:/内容过滤/u);return true;
    });
  }
});


test("shared API endpoint accepts optional credentials and reports HTTP errors", async () => {
  const SETTINGS = { apiBaseUrl: "https://api.deepseek.com", apiKey: "k", model: "m", requestTimeoutSeconds: 30 };
  assert.equal(apiEndpoint("https://api.deepseek.com"), "https://api.deepseek.com/chat/completions");
  assert.equal(apiEndpoint("https://x.com/v1"), "https://x.com/v1/chat/completions");
  assert.equal(apiEndpoint("https://x.com/v1/"), "https://x.com/v1/chat/completions");
  assert.equal(apiEndpoint("https://x.com/v1/chat/completions"), "https://x.com/v1/chat/completions");
  let headers;
  const anonymous=await requestCompletion("x", { ...SETTINGS, apiKey: "" }, undefined, {fetchImpl:async(url,init)=>{
    headers=init.headers;return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}),{headers:{'content-type':'application/json'}});
  }});
  assert.equal(anonymous,'ok');assert.equal(headers.Authorization,undefined);
  assert.equal(apiEndpoint('https://example.com/v1?version=2'),'https://example.com/v1/chat/completions?version=2');
  await assert.rejects(() => requestCompletion("x", { ...SETTINGS, model: "" }, undefined), /模型名称/u);
  await assert.rejects(
    () => requestCompletion("x", SETTINGS, undefined, { fetchImpl: async () => new Response("unauthorized", { status: 401 }) }),
    (error) => error.status === 401
  );
});

function normalizeSettings(input={}){return normalizeAllSettings({processingTasks:{translation:true,notes:false},...input});}
