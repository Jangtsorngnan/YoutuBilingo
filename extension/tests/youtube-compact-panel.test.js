import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

const load = path => readFileSync(new URL(path, import.meta.url), "utf8");
const source = load("../sidepanel.js");
const html = load("../sidepanel.html");
const css = load("../sidepanel.css");
const start = source.indexOf("function youtubePanelActive()");
const end = source.indexOf("async function chatGPTAction");
const functions = source.slice(start, end);

function harness() {
  const effects = [], nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: false, disabled: false, open: false, textContent: "", value: "", events: new Map(),
      setAttribute(name, value) { this[name] = value; },
      close() { this.open = false; },
      showModal() { this.open = true; },
      addEventListener(type, listener) { this.events.set(type, listener); },
      click() { effects.push(["clicked", id]); }
    });
    return nodes.get(id);
  };
  const body = { dataset: {}, classList: { toggle(name, enabled) { body[name] = enabled; } } };
  const state = {
    activeTab: "captions", site: "youtube", cues: [{id: 1}], settings: {apiKey: ""},
    panelPreferences: {translationMethod: "manual"},
    youtubePanelExperience: {
      preferredMode: "manual", showBatchTools: false, showSubtitleTools: false, showWorkflowTools: false, showWebAuto: false
    }
  };
  const env = vm.createContext({
    localMode: false, state, $: node, document: {body}, captionEditingLocked: () => !!state.running,
    runProcessing(continuous) { effects.push(["run", continuous]); },
    toast(message) { effects.push(["toast", message]); },
    activateTab(name) { state.activeTab = name; },
    MutationObserver: class { observe() {} }, chrome: {storage: {onChanged: {addListener() {}}}},
    savedPanelMode: "manual",
    loadPanelPreferences() { return {translationMethod: env.savedPanelMode}; },
    processingSegmentation: () => false,
    copyManualBatch() { effects.push(["copied"]); },
    writeYoutubePanelExperience(patch, {applyPreferredMode} = {}) {
      effects.push(["saved", patch.preferredMode, applyPreferredMode]);
      if (applyPreferredMode) env.savedPanelMode = patch.preferredMode;
      return {...state.youtubePanelExperience, ...patch};
    },
    renderTranslationPanel() { env.renderYoutubePanelExperience(); }
  });
  vm.runInContext(functions, env);
  return {env, state, effects, node, body};
}

test("manual and unconfigured API never copy or dispatch through the compact submit button", async () => {
  const {env, state, effects} = harness();
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects.map(effect => effect[0]), ["toast"]);
  state.panelPreferences.translationMethod = "api";
  effects.length = 0;
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects.map(effect => effect[0]), ["toast"]);
  state.settings.apiKey = "configured";
  effects.length = 0;
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects, [["run", false]]);
});

test("first-run selection and dismissal persist once without dispatching", async () => {
  const {env, state, node, effects} = harness();
  state.youtubePanelExperience.preferredMode = null;
  env.renderYoutubePanelExperience();
  assert.equal(node("youtube-first-run").open, true);
  await env.chooseYoutubePanelMode("api");
  assert.equal(node("youtube-first-run").open, false);
  assert.deepEqual(effects, [["saved", "api", true]]);
  assert.equal(state.panelPreferences.translationMethod, "api");
  state.panelPreferences.translationMethod = "web";
  state.youtubePanelExperience.preferredMode = null;
  effects.length = 0;
  await env.chooseYoutubePanelMode(null);
  assert.deepEqual(effects, [["saved", "manual", false]]);
  assert.equal(state.panelPreferences.translationMethod, "web");
});

test("YouTube feature switches alter visibility without dispatching or changing existing modes", () => {
  const {env, state, node, body, effects} = harness();
  state.panelPreferences.translationMethod = "web";
  node("batch-scope-details").open = true;
  env.renderYoutubePanelExperience();
  assert.equal(node("youtube-quick-actions").hidden, true);
  state.activeTab = "translate";
  env.renderYoutubePanelExperience();
  assert.equal(node("youtube-quick-actions").hidden, false);
  assert.equal(node("batch-scope-details").open, false);
  assert.equal(body["youtube-compact"], true);
  assert.equal(body.dataset.youtubeWeb, "false");
  state.youtubePanelExperience.showWebAuto = true;
  env.renderYoutubePanelExperience();
  assert.equal(body.dataset.youtubeWeb, "true");
  assert.equal(state.panelPreferences.translationMethod, "web");
  for (const site of [null, "bilibili", "kick", "local"]) {
    state.site = site;
    env.renderYoutubePanelExperience();
    assert.equal(node("youtube-quick-actions").hidden, true);
    assert.equal(body["youtube-compact"], false);
  }
  assert.deepEqual(effects, []);
});

test("processing owns batch actions and mode changes keep the open selection and configured tools", async () => {
  const {env, state, node, body, effects} = harness();
  const panel = html.split('id="tab-translate"')[1].split("</section>")[0];
  const manual = panel.split('id="manual-actions"')[1].split("</div>")[0];
  assert.match(manual, /id="youtube-copy".*id="manual-paste"/s);
  assert.ok(panel.indexOf('id="youtube-submit"') < panel.indexOf('id="manual-tools"'));
  for (const id of ["youtube-mode", "youtube-quick-actions", "youtube-copy", "youtube-submit", "manual-batch-select", "batch-scope-details"]) {
    assert.ok(panel.includes('id="' + id + '"'));
    assert.equal(html.split('id="' + id + '"').length, 2);
  }
  assert.ok(html.includes('<div class="processing-batches">'));
  assert.ok(css.includes('[data-youtube-tools="batch"]:not([open])'));
  state.activeTab = "translate";
  Object.assign(state.youtubePanelExperience, {showBatchTools: true, showWebAuto: true});
  node("batch-scope-details").open = true;
  env.initializeYoutubePanelExperience();
  env.renderYoutubePanelExperience();
  for (const [mode, visible] of [["advanced","true"], ["simple","false"], ["advanced","true"]]) {
    await node("youtube-" + mode).events.get("click")();
    assert.equal(node("youtube-" + mode)["aria-pressed"], "true");
    assert.equal(body.dataset.youtubeBatch, visible);
    assert.equal(body.dataset.youtubeWeb, visible);
    assert.equal(body.dataset.youtubeWorkflow, "false");
    assert.equal(node("batch-scope-details").open, true);
  }
  assert.ok(effects.every(([action]) => action === "saved"));
});

test("YouTube startup clears a pre-site idle label without hiding real status", () => {
  const {env, state, node} = harness();
  const status = node("prepare-status");
  state.site = null;status.textContent = "尚未开始";env.renderYoutubePanelExperience();
  assert.equal(status.textContent, "尚未开始");
  state.site = "youtube";env.renderYoutubePanelExperience();
  assert.equal(status.textContent, "");
  assert.match(css, /#prepare-status:empty\{display:none\}/u);
  status.textContent = "本批仍缺 3 条";env.renderYoutubePanelExperience();
  assert.equal(status.textContent, "本批仍缺 3 条");
});

test("compact copy and stop reuse existing flows; reply entry remains in the main panel", async () => {
  const {env, state, node, effects} = harness();
  env.initializeYoutubePanelExperience();
  await node("youtube-copy").events.get("click")();
  node("youtube-stop").events.get("click")();
  assert.equal(state.activeTab, "translate");
  assert.deepEqual(effects, [["copied"], ["clicked", "prepare-stop"]]);
  assert.match(html, /id="manual-response"/u);
  assert.match(html, /id="manual-paste"/u);
  assert.match(css, /body\.youtube-compact\[data-youtube-web="false"\]/u);
});

test("compact submit ignores another click while the first request is preparing", async () => {
  const {env, state, effects} = harness();
  state.panelPreferences.translationMethod = "api";
  state.settings.apiKey = "configured";
  let resolve;
  env.runProcessing = continuous => {
    effects.push(["run", continuous]);
    return new Promise(ready => { resolve = ready; });
  };
  const first = env.submitYoutubeCurrentBatch();
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects, [["run", false]]);
  resolve();
  await first;
  assert.equal(state.youtubeSubmitPending, false);
});

test("clipboard and submit clicks cannot overlap", async () => {
  const {env, state, effects} = harness();
  state.panelPreferences.translationMethod = "api";
  state.settings.apiKey = "configured";
  let resolve;
  env.copyManualBatch = () => {
    effects.push(["copied"]);
    return new Promise(ready => { resolve = ready; });
  };
  const first = env.copyYoutubeCurrentBatch();
  await env.copyYoutubeCurrentBatch();
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects, [["copied"]]);
  resolve();
  await first;
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects, [["copied"], ["run", false]]);
});

test("quick web submit does not replace a pending manual reply", async () => {
  const {env, state, effects, node} = harness();
  state.panelPreferences.translationMethod = "web";
  state.youtubePanelExperience.showWebAuto = true;
  node("manual-response").value = "1: 草稿";
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects.map(effect => effect[0]), ["toast"]);
  assert.equal(node("manual-response").value, "1: 草稿");
  node("manual-response").value = "";
  effects.length = 0;
  await env.submitYoutubeCurrentBatch();
  assert.deepEqual(effects, [["run", false]]);
});

test("navigation during API settings load cannot update the new video's state or dispatch", async () => {
  const draft = {site: "youtube", videoId: "old", tabId: 2, loadVersion: 4, cues: [{id:1}],
    translationRecord: {id:"initial"}, settings:{apiKey:"first"}, panelPreferences:{translationMethod:"api"}};
  const replacement = {apiKey:"new"};
  let resume;
  const env = vm.createContext({
    state: draft, preferenceSite: () => draft.site, loadSettings: () => new Promise(resolve => { resume = resolve; }),
    chrome: {runtime: {sendMessage: () => { throw new Error("unexpected dispatch"); } }}
  });
  const start = source.indexOf("async function startTranslation(");
  const end = source.indexOf("\nfunction openImport(", start);
  vm.runInContext(source.slice(start, end), env);
  const submission = env.startTranslation(false, false, true);
  draft.videoId = "new";
  draft.loadVersion += 1;
  draft.settings = replacement;
  resume({apiKey:"old"});
  await submission;
  assert.equal(draft.settings, replacement);
  assert.equal(draft.running, undefined);
});

test("compact and existing manual copy share translation or segmentation dispatch", async () => {
  const {env, effects} = harness();
  env.copyPreparationPrompt = () => effects.push(["copied segmentation"]);
  await env.copyYoutubeCurrentBatch();
  env.processingSegmentation = () => true;
  await env.copyYoutubeCurrentBatch();
  assert.deepEqual(effects, [["copied"], ["copied segmentation"]]);
  assert.match(source, /\$\("manual-copy"\)\.addEventListener\("click",\s*\(\)\s*=>\s*copyCurrentWorkflowPrompt\(\)/u);
});

test("import optimization stays off when switching panel modes", async () => {
  const {env, state, node} = harness();
  env.initializeYoutubePanelExperience();
  const toggle = node("youtube-optimize-import");
  await toggle.events.get("change")({target:{checked:false}});
  await node("youtube-simple").events.get("click")();
  assert.equal(state.youtubePanelExperience.optimizeImport, false);
  assert.equal(toggle.checked, false);
});
