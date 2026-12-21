import {workflowTasks} from "../shared/workflow.js";
import { normalizeVideoContext, normalizeTranslationInvocation, makeTranslationInvocation } from "../shared/video-context.js";
import { resolveApiTranslationSettings } from "../shared/api-profiles.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import {normalizeSettings as normalizeAllSettings} from "../shared/settings.js";
import { cleanTranslationDisplay, subtitleTranslationIds } from "../shared/subtitle-cleanup.js";
import { translateCues } from "../shared/translator.js";

const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
const fn = name => source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`, "u"))[0];
test("period cleanup is reversible and preserves decimals, abbreviations, punctuation and links", () => {
  const raw = "值为 3.14。Hello. Dr. Li；A.I. https://a.b/test.html 要吗？好！";
  assert.equal(cleanTranslationDisplay(raw, {}), raw);
  assert.equal(cleanTranslationDisplay(raw, { clearTranslationPeriods: true }), "值为 3.14 Hello Dr. Li A.I. https://a.b/test.html 要吗？好！");
  assert.equal(cleanTranslationDisplay(raw, { clearTranslationPeriods: false }), raw);
});
test("API numbered empty reply completes its item without splitting or retrying", async () => {
  let calls = 0;
  const result = await translateCues({ cues: [{ id: 55, text: "Hello" }], settings: normalizeSettings(),
    request: async () => { calls++; return "1: ///"; } });
  assert.equal(calls, 1);
  assert.equal(Object.hasOwn(result.translations, 55), true);
  assert.equal(result.translations[55], "");
  assert.deepEqual(result.failed, []);
});
test("new source resets old API progress, error, preview and timers", () => {
  const controls = new Map();
  const env = vm.createContext({ state: { apiRuns: ["old"] }, apiTimer: 1, apiPreviewTimer: 2,
    clearInterval() {}, clearTimeout() {}, renderApiPreview() {},
    $: id => { if (!controls.has(id)) controls.set(id, { value: 100, textContent: "239 / 239", hidden: false }); return controls.get(id); } });
  vm.runInContext(fn("resetApiPreview") + "\nresetApiPreview();", env);
  assert.equal(controls.get("translate-progress").value, 0);
  assert.equal(controls.get("prepare-status").textContent, "尚未开始");
  assert.equal(controls.get("translate-error").hidden, true);
  assert.equal(env.state.apiRuns.length, 0);
  assert.equal(env.apiTimer, null);
  env.state.site = "youtube";env.resetApiPreview();
  assert.equal(controls.get("prepare-status").textContent, "");
  assert.equal(env.state.apiRunNotice, "尚未开始");
});

test("YouTube progress shows counts and pause but keeps the meter and errors", () => {
  const controls = new Map(), state = { site: "youtube", paused: true };
  const env = vm.createContext({state, $: id => {
    if (!controls.has(id)) controls.set(id, {});
    return controls.get(id);
  }});
  vm.runInContext(fn("updateTranslationProgress"), env);
  env.updateTranslationProgress(1, 3, "连接失败");
  assert.equal(controls.get("prepare-status").textContent, "已处理 1／3 · 已暂停");
  assert.equal(controls.get("translate-progress").value, 33);
  assert.equal(controls.get("translate-progress").hidden, false);
  assert.equal(controls.get("translate-error").textContent, "连接失败");
  assert.equal(controls.get("translate-error").hidden, false);
  state.site = "bilibili";state.paused = false;
  env.updateTranslationProgress(1, 2);
  assert.equal(controls.get("prepare-status").textContent, "1 / 2 条已处理 · 50%");
  assert.equal(controls.get("translate-error").hidden, true);
});

async function runApi({ overwrite = false, stale = false, permission = true, selectedIds = [1, 2, 3] } = {}) {
  const state = { cues: [{ id: 1, text: "One" }, { id: 2, text: "Two" }, { id: 3, text: "Three" }],
    translations: { 1: "网页译文", 2: "" }, corrections: {}, failed: [], cacheKey: "video", translationRecord: { id: "default" },
    settings: normalizeSettings({ apiKey: "test" }) };
  const updates = [];
  let targetIds;
  const env = vm.createContext({ preparationNeeded:()=>false,workflowTasks,state, normalizeVideoContext, normalizeTranslationInvocation, makeTranslationInvocation, resolveApiTranslationSettings, subtitleTranslationIds, AbortController,
    loadSettings: async () => state.settings, cueCacheKey: () => "video", toast() {}, stopDeepseekAutoRead() {},preferenceSite:()=>"youtube",
    ensureManualPlan() {}, selectedBatchCueIds: () => selectedIds,
    deepseekRevision: 0, googleRevision: 0, deepseekAutoSubmit: null, apiTimer: null, apiPreviewTimer: null,
    chrome: { runtime: { sendMessage: async () => ({}) } }, $: () => ({}), resetApiPreview() {},
    renderApiPreview() {}, renderTranslationPanel() {}, clearInterval() {}, clearTimeout() {}, setInterval() {}, renderApiElapsed() {},
    ensureApiHostPermission: async () => permission, startApiDiagnostic: async () => null, recordApiDiagnostic: async () => {},
    updateTranslationProgress: (...args) => updates.push(args), renderList() {}, renderExportPreview() {}, scheduleOverlay() {}, persistTranslations: async () => {},
    translateCues: async options => {
      targetIds = [...options.targetIds];
      if (stale) { state.cues = [{ id: 9, text: "New video" }]; state.cacheKey = "new-video"; state.abortController = null; }
      const result = { translations: { ...options.existing, 3: "API 译文" }, corrections: {}, failed: [] };
      await options.onUpdate({ ...result, completed: 1, total: 1 });
      return result;
    } });
  vm.runInContext(["currentVideoContext","settingsWithVideoContext","rememberTranslationInvocation","startTranslation"].map(fn).join("\n"), env);
  await env.startTranslation(false, overwrite);
  return { state, updates, targetIds };
}
test("API continues webpage results including explicit empty items, with separate overwrite action", async () => {
  const continued = await runApi();
  assert.deepEqual(continued.targetIds, [3]);
  assert.equal(continued.state.translations[1], "网页译文");
  assert.equal(continued.state.translations[2], "");
  assert.deepEqual((await runApi({ overwrite: true })).targetIds, [1, 2, 3]);
});

test("API only continues captions inside the shared selected range", async () => {
  assert.deepEqual((await runApi({ selectedIds: [2, 3] })).targetIds, [3]);
  assert.deepEqual((await runApi({ overwrite: true, selectedIds: [1, 2] })).targetIds, [1, 2]);
});


test("denied API access stops the request while retaining the selected configuration and existing translations",async()=>{
 const result=await runApi({permission:false});assert.equal(result.targetIds,undefined);
 assert.equal(result.state.settings.activeApiProfileId,"default");assert.equal(result.state.translations[1],"网页译文");
 assert.equal(result.state.running,false);
});
test("old API results cannot overwrite a newly selected video's progress or translations", async () => {
  const result = await runApi({ stale: true });
  assert.equal(result.updates.length, 1); // Only the original start update.
  assert.equal(result.state.translations[3], undefined);
});

function normalizeSettings(input={}){return normalizeAllSettings({processingTasks:{translation:true,notes:false},...input});}
