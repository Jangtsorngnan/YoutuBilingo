// 主插件桥接与配置交换测试（AI-INTEROP.md v1 协议）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTask, resolveProvider, exportProfilesJson, parseProfilesJson, INTEROP_FORMAT, INTEROP_VERSION } from "../shared/bridge.js";

test("createTask 生成 v1 任务对象", () => {
  const task = createTask("word-lookup", "prompt 文本", { text: "yyy", sentence: "完整句" });
  assert.equal(task.version, 1);
  assert.equal(task.kind, "word-lookup");
  assert.equal(task.prompt, "prompt 文本");
  assert.equal(task.source.text, "yyy");
  assert.match(task.taskId, /^[0-9a-f-]{36}$/u);
  assert.equal(typeof task.createdAt, "number");
});

test("查询只使用选择的三个渠道，旧渠道回退到 Hint API", () => {
  for (const providerMode of ["own", "deepseek", "qwen"]) assert.equal(resolveProvider({providerMode}), providerMode);
  for (const providerMode of ["auto", "main", "web", "unknown"]) assert.equal(resolveProvider({providerMode}), "own");
});

test("exportProfilesJson：默认不含密钥，可显式包含", () => {
  const settings = { apiBaseUrl: "https://api.deepseek.com", apiKey: "secret-key", model: "deepseek-flash", requestTimeoutSeconds: 300,thinkingMode:'low',apiExtraBody:'{"thinking_budget":1024}' };
  const noKey = JSON.parse(exportProfilesJson(settings));
  assert.equal(noKey.format, INTEROP_FORMAT);
  assert.equal(noKey.version, INTEROP_VERSION);
  assert.equal(noKey.profiles.length, 1);
  assert.equal("apiKey" in noKey.profiles[0], false);
  assert.equal(parseProfilesJson(JSON.stringify(noKey))[0].thinkingMode,'low');
  assert.equal(parseProfilesJson(JSON.stringify(noKey))[0].apiExtraBody,'{"thinking_budget":1024}');
  const withKey = JSON.parse(exportProfilesJson(settings, { includeKey: true }));
  assert.equal(withKey.profiles[0].apiKey, "secret-key");
});

test("parseProfilesJson：合法导入", () => {
  const profiles = parseProfilesJson(JSON.stringify({
    format: INTEROP_FORMAT, version: INTEROP_VERSION,
    profiles: [{ name: "DeepSeek", apiBaseUrl: "https://api.deepseek.com", model: "deepseek-flash", requestTimeoutSeconds: 300, apiKey: "k" }]
  }));
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].apiBaseUrl, "https://api.deepseek.com");
  assert.equal(profiles[0].apiKey, "k");
  assert.equal(profiles[0].requestTimeoutSeconds, 300);
});

test("parseProfilesJson：格式/版本/空列表拒绝", () => {
  assert.throws(() => parseProfilesJson("不是JSON"), /JSON/u);
  assert.throws(() => parseProfilesJson("[]"), /格式不匹配/u); // JSON 合法但缺 format 字段
  assert.throws(() => parseProfilesJson(JSON.stringify({ format: "other", version: 1, profiles: [] })), /格式不匹配/u);
  assert.throws(() => parseProfilesJson(JSON.stringify({ format: INTEROP_FORMAT, version: 2, profiles: [] })), /版本/u);
  assert.throws(() => parseProfilesJson(JSON.stringify({ format: INTEROP_FORMAT, version: 1, profiles: [] })), /为空/u);
  assert.equal(parseProfilesJson(JSON.stringify({ format: INTEROP_FORMAT, version: 1, profiles: Array(21).fill({ apiBaseUrl: "https://a" }) })).length, 21);
});

test("parseProfilesJson：地址安全校验", () => {
  const base = { format: INTEROP_FORMAT, version: 1 };
  assert.doesNotThrow(() => parseProfilesJson(JSON.stringify({ ...base, profiles: [{ apiBaseUrl: "http://192.168.1.20:11434/v1" }] })));
  assert.doesNotThrow(() => parseProfilesJson(JSON.stringify({ ...base, profiles: [{ apiBaseUrl: "http://localhost:11434" }] })));
  assert.doesNotThrow(() => parseProfilesJson(JSON.stringify({ ...base, profiles: [{ apiBaseUrl: "http://127.0.0.1:11434" }] })));
  assert.throws(() => parseProfilesJson(JSON.stringify({ ...base, profiles: [{ apiBaseUrl: "https://user:pass@api.example.com" }] })), /账号/u);
  assert.doesNotThrow(() => parseProfilesJson(JSON.stringify({ ...base, profiles: [{ apiBaseUrl: "https://api.example.com/v1?version=1" }] })));
  assert.equal(parseProfilesJson(JSON.stringify({ ...base, profiles: [{ apiBaseUrl: "https://api.example.com", apiKey:"x".repeat(500) }] }))[0].apiKey.length, 500);
  assert.throws(() => parseProfilesJson(JSON.stringify({ ...base, profiles: [{ apiBaseUrl: "" }] })), /缺少/u);
});
