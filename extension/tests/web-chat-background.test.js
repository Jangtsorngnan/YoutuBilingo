import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

test("web chat routing accepts extension pages only and keeps Qwen separate from DeepSeek", async () => {
  const calls = [];
  let receive;
  const bridge = provider => ({ remember: async () => {}, handle: async message => { calls.push([provider, message.type]); return { ok: true }; } });
  const chrome = {
    tabs: { onUpdated: { addListener() {} } },
    storage: { local: {} }, permissions: { contains: async () => true },
    runtime: { getURL: path => "chrome-extension://test/" + path, onMessage: { addListener(fn) { receive = fn; } }, onMessageExternal: { addListener() {} },
      onInstalled: { addListener() {} }, onStartup: { addListener() {} } }
  };
  vm.runInNewContext(readFileSync(new URL("../background.js", import.meta.url), "utf8").replace(/^import .*;\r?\n/gmu, ""), {
    chrome, createChatGPTBridge: () => bridge("chatgpt"), createDeepseekBridge: () => bridge("deepseek"), createWebChatBridge: (_, provider) => bridge(provider),
    createGoogleBridge: () => bridge("google"), createAdClickBridge: () => async () => {}, handlePagePreferences() {},
    createCompanionApi: () => async () => ({ ok: false }), loadSettings: async () => ({}), requestTranslation: async () => "", apiEndpoint: url => url
  });
  for (const type of ["QWEN_SEND", "DEEPSEEK_SEND", "CHATGPT_SEND", "CHATGPT_OPEN"]) {
    let denied;
    receive({ type }, { url: "https://chat.qwen.ai/" }, result => { denied = result; });
    assert.equal(denied.ok, false);
    assert.equal(calls.length, 0);
    const result = await new Promise(resolve => receive({ type }, { url: "chrome-extension://test/sidepanel.html" }, resolve));
    assert.equal(result.ok, true);
    assert.deepEqual(calls,[[type.split("_")[0].toLowerCase(),type]]);
    calls.length = 0;
  }
  await new Promise(resolve => receive({ type: "QWEN_READ" }, { url: "chrome-extension://test/sidepanel.html" }, resolve));
  assert.deepEqual(calls, [["qwen", "QWEN_READ"]]);
});
