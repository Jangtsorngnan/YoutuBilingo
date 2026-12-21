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
      hidden: false, disabled: false, open: false, textContent: "", events: new Map(),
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
    rememberPanelPreference(patch) { Object.assign(state.panelPreferences, patch); effects.push(["mode", patch.translationMethod]); },
    writeYoutubePanelExperience(patch) { effects.push(["saved", patch.preferredMode]); return {...state.youtubePanelExperience, ...patch}; },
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
  assert.deepEqual(effects, [["mode", "api"], ["saved", "api"]]);
  assert.equal(state.panelPreferences.translationMethod, "api");
  state.panelPreferences.translationMethod = "web";
  state.youtubePanelExperience.preferredMode = null;
  effects.length = 0;
  await env.chooseYoutubePanelMode(null);
  assert.deepEqual(effects, [["saved", "manual"]]);
  assert.equal(state.panelPreferences.translationMethod, "web");
});

test("YouTube feature switches alter visibility without dispatching or changing existing modes", () => {
  const {env, state, node, body, effects} = harness();
  state.panelPreferences.translationMethod = "web";
  node("batch-scope-details").open = true;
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

test("compact copy and stop reuse existing controls; reply entry remains in the main panel", () => {
  const {env, state, node, effects} = harness();
  env.initializeYoutubePanelExperience();
  node("youtube-copy").events.get("click")();
  node("youtube-stop").events.get("click")();
  assert.equal(state.activeTab, "translate");
  assert.deepEqual(effects, [["clicked", "manual-copy"], ["clicked", "prepare-stop"]]);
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
