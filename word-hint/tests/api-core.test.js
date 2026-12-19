// Request behavior is covered once in the main extension; this checks the standalone package.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { requestCompletion, apiEndpoint, thinkingOptions, parseApiExtraBody, normalizeApiProfiles, apiPermissionOrigin, requestApiHostPermission, hasApiHostPermission } from "../shared/api-core.js";
import * as bundled from "../shared/api-request.js";

test("standalone API package matches the shared source and exposes its request functions", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.equal(read("../shared/api-request.js"), "// Generated from extension/shared/api-request.js; edit the shared source.\n" + read("../../extension/shared/api-request.js"));
  assert.equal(read('../shared/api-thinking.js'),'// Generated from extension/shared/api-thinking.js; edit the shared source.\n'+read('../../extension/shared/api-thinking.js'));
  assert.equal(typeof requestCompletion, "function");
  assert.equal(apiEndpoint("https://api.example.com/v1"), bundled.apiEndpoint("https://api.example.com/v1"));
});

test("Hint 支持无密钥的本地服务和带查询参数的 API 地址", async () => {
  let sent;
  const answer = await requestCompletion("Hi", { apiBaseUrl:"http://192.168.1.20:11434/v1?version=2", apiKey:"", model:"local", requestTimeoutSeconds:30 }, null, {
    fetchImpl: async (url, init) => {
      sent = {url, headers:init.headers};
      return new Response(JSON.stringify({choices:[{message:{content:"ok"}}]}), {headers:{"content-type":"application/json"}});
    }
  });
  assert.equal(answer, "ok");
  assert.equal(sent.url, "http://192.168.1.20:11434/v1/chat/completions?version=2");
  assert.equal(sent.headers.Authorization, undefined);
  assert.equal(bundled.apiEndpoint("https://api.example.com/v1?version=2"),'https://api.example.com/v1/chat/completions?version=2');
});

test("网站权限在点击时立即申请，后台只检查权限", async () => {
  const previous = globalThis.chrome;
  const calls = [];
  globalThis.chrome = {permissions:{
    request(value) { calls.push(["request", value]); return Promise.resolve(true); },
    contains(value) { calls.push(["contains", value]); return Promise.resolve(false); }
  }};
  try {
    const origin = "https://api-inference.modelscope.cn/*";
    const requested = requestApiHostPermission("https://api-inference.modelscope.cn/v1");
    assert.deepEqual(calls, [["request", {origins:[origin]}]]);
    assert.equal(await requested, true);
    assert.equal(await hasApiHostPermission("https://api-inference.modelscope.cn/v1"), false);
    assert.deepEqual(calls[1], ["contains", {origins:[origin]}]);
    assert.equal(apiPermissionOrigin("http://localhost:8080/v1"), "http://localhost/*");
    assert.throws(() => apiPermissionOrigin("file:///secret"), /http 或 https/u);
  } finally { globalThis.chrome = previous; }
});

test("thinking controls follow provider support, reach request body and survive profile selection", async()=>{
  const cases=[
    ['https://generativelanguage.googleapis.com/v1beta/openai','gemini-3.1-flash-lite','minimal',{reasoning_effort:'minimal'}],
    ['https://open.bigmodel.cn/api/paas/v4','glm-4.7-flash','off',{thinking:{type:'disabled'}}],
    ['https://api.siliconflow.cn/v1','Qwen/Qwen3-8B','low',{enable_thinking:true,thinking_budget:1024}],
    ['https://api.siliconflow.cn/v1','Qwen/Qwen2.5-7B-Instruct','high',{}],
    ['https://api-inference.modelscope.cn/v1','nex-agi/Nex-N2.5-mini','none',{reasoning_effort:'none'}],
    ['https://api-inference.modelscope.cn/v1','nex-agi/Nex-N2.5-mini','medium',{reasoning_effort:'medium'}],
    ['https://api-inference.modelscope.cn/v1','nex-agi/Nex-N2.5-mini','high',{reasoning_effort:'high'}],
    ['https://api-inference.modelscope.cn/v1','Qwen/Qwen3.8-27B','effort:xhigh',{reasoning_effort:'xhigh'}],
    ['https://api-inference.modelscope.cn/v1','Qwen/Qwen3.8-Flash-Next','effort:medium',{reasoning_effort:'medium'}],
    ['https://api-inference.modelscope.cn/v1','deepseek-ai/DeepSeek-V4.1-Flash','effort:low',{reasoning_effort:'low'}],
    ['https://api-inference.modelscope.cn/v1','ZhipuAI/GLM-5.2','effort:high',{reasoning_effort:'high'}],
    ['https://api-inference.modelscope.cn/v1','ZhipuAI/GLM-5.3-Flash','effort:max',{reasoning_effort:'max'}],
    ['https://api.deepseek.com','deepseek-flash','max',{reasoning_effort:'max'}],
    ['https://dashscope.aliyuncs.com/compatible-mode/v1','qwen3.5-flash','medium',{enable_thinking:true,thinking_budget:4096}],
    ['https://dashscope.aliyuncs.com/compatible-mode/v1','qwen3.8-max','xhigh',{reasoning_effort:'xhigh'}],
    ['https://api.siliconflow.cn/v1','Pro/deepseek-ai/DeepSeek-V4','max',{reasoning_effort:'max'}],
    ['https://example.com/v1','unknown','effort:low',{reasoning_effort:'low'}]
  ];
  for(const [apiBaseUrl,model,thinkingMode,expected] of cases){
    let sent;
    const settings=normalizeApiProfiles({apiBaseUrl,model,apiKey:'test-key',thinkingMode});
    assert.equal(settings.thinkingMode,thinkingMode);
    await requestCompletion('Explain',settings,null,{fetchImpl:async(url,init)=>{
      sent=JSON.parse(init.body);
      return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}),{headers:{'content-type':'application/json'}});
    }});
    for(const key of ['reasoning_effort','thinking','enable_thinking','thinking_budget'])assert.deepEqual(sent[key],expected[key]);
  }
  assert.equal(thinkingOptions({apiBaseUrl:'https://example.com/v1',model:'unknown'}).find(item=>item.id==='effort:low').parameters.reasoning_effort,'low');
  assert.deepEqual(thinkingOptions({apiBaseUrl:'https://api-inference.modelscope.cn/v1',model:'nex-agi/Nex-N2.5-mini'}).map(item=>item.id),['default','none','medium','high']);
  const qwen={apiBaseUrl:'https://api-inference.modelscope.cn/v1',model:'Qwen/Qwen3.8-27B'};
  assert.deepEqual(thinkingOptions(qwen).map(item=>item.id),['default','effort:low','effort:medium','effort:xhigh']);
  const previous=thinkingOptions({...qwen,thinkingMode:'effort:high'}).find(item=>item.id==='effort:high');
  assert.match(previous.name,/已保存/u);assert.deepEqual(previous.parameters,{reasoning_effort:'high'});
});

test('自定义参数按配置保存，覆盖预设并进入真实请求', async () => {
  const settings=normalizeApiProfiles({apiProfiles:[
    {id:'one',apiBaseUrl:'https://api-inference.modelscope.cn/v1',model:'nex-agi/Nex-N2.5-mini',thinkingMode:'high',apiExtraBody:'{"reasoning_effort":"none","thinking_budget":256}'},
    {id:'two',apiBaseUrl:'https://example.com/v1',model:'other',apiExtraBody:'{"enable_thinking":false}'}
  ],activeApiProfileId:'one'});
  assert.equal(settings.apiProfiles[1].apiExtraBody,'{"enable_thinking":false}');
  let sent;
  await requestCompletion('test',settings,null,{fetchImpl:async(_url,init)=>{
    sent=JSON.parse(init.body);
    return new Response(JSON.stringify({choices:[{message:{content:'ok'}}]}),{headers:{'content-type':'application/json'}});
  }});
  assert.equal(sent.reasoning_effort,'none');
  assert.equal(sent.thinking_budget,256);
  assert.equal(sent.messages[0].content,'test');
  assert.deepEqual(parseApiExtraBody(''),{});
  assert.throws(()=>parseApiExtraBody('{oops}'),/JSON/u);
  assert.throws(()=>parseApiExtraBody('[]'),/JSON 对象/u);
});
