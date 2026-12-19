import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import {normalizeSettings,loadSettings,saveSettings} from "../shared/settings.js";
import { loadPanelPreferences, savePanelPreferences, normalizePanelPreferences } from "../shared/panel-preferences.js";
import { handlePagePreferences } from "../shared/page-preferences.js";
import { selectApiProfile, resolveApiTranslationSettings } from "../shared/api-profiles.js";

const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
const panelFunction = name => source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`, "u"))[0];
const storage = (initial = {}) => {
  const data = structuredClone(initial);
  return { data, local: {
    async get(keys) { return Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(data[key])])); },
    async set(values) { Object.assign(data, structuredClone(values)); }
  } };
};

test("selected API, independent batch, HTML export and separate KTV/learning switches reopen unchanged", async () => {
  const store = storage(); globalThis.chrome = { storage: store };
  try {
    const settings = normalizeSettings({ apiProfiles: [
      { id: "ds", name: "DeepSeek" }, { id: "gemini", name: "Gemini", independentTranslation: true,
        translationSettings: { batchSize: 30 } }
    ], style: { ktvEnabled: true, learningEnabled: false }, clearTranslationPeriods: true });
    await saveSettings(selectApiProfile(settings, "gemini"));
    await savePanelPreferences({ exportFormat: "html", exportLanguage: "bilingual", exportIncludeTime: true });
    const reopened = await loadSettings();
    assert.equal(reopened.activeApiProfileId, "gemini");
    assert.equal(resolveApiTranslationSettings(reopened).batchSize, 30);
    assert.equal(reopened.style.ktvEnabled, true);
    assert.equal(reopened.style.learningEnabled, false);
    assert.equal(reopened.clearTranslationPeriods, true);
    assert.equal((await loadPanelPreferences()).exportFormat, "html");
    await saveSettings({ ...reopened, style: { ...reopened.style, ktvEnabled: false, learningEnabled: true }, displayMode: "learning" });
    assert.equal((await loadSettings()).style.ktvEnabled, false);
    assert.equal((await loadSettings()).displayMode, "learning");
  } finally { delete globalThis.chrome; }
});

test("note exports default on and remember independent choices in YouTube, Bilibili and local scenes",async()=>{
  const store=storage();globalThis.chrome={storage:store};
  try {
    assert.equal(normalizePanelPreferences().exportIncludeNotes,true);
    await savePanelPreferences({exportIncludeNotes:false},"youtube");
    assert.equal((await loadPanelPreferences("youtube")).exportIncludeNotes,false);
    assert.equal((await loadPanelPreferences("bilibili")).exportIncludeNotes,true);
    await savePanelPreferences({processingPanels:{repair:true}},'youtube');
    await savePanelPreferences({processingWorkflow:'repair'},'youtube');
    assert.deepEqual((await loadPanelPreferences('youtube')).processingPanels,{repair:true});
    assert.equal((await loadPanelPreferences('youtube')).processingWorkflow,'direct');
    await savePanelPreferences({processingWorkflow:'segmentation'},'youtube');
    assert.equal((await loadPanelPreferences('youtube')).processingWorkflow,'segmentation');
    assert.deepEqual((await loadPanelPreferences('bilibili')).processingPanels,{repair:false});
    assert.equal((await loadPanelPreferences('bilibili')).processingWorkflow,'direct');
    assert.equal((await loadPanelPreferences("local")).exportIncludeNotes,true);
    await savePanelPreferences({exportIncludeNotes:false},"local");
    assert.equal((await loadPanelPreferences("bilibili")).exportIncludeNotes,true);
  } finally {delete globalThis.chrome;}
});

test("list size, font weight, spacing, scaling and learning controls survive reopening", async () => {
  const store = storage(); globalThis.chrome = { storage: store };
  try {
    const settings = normalizeSettings({ style: { listSize: 21, listWeight: 700, listLineHeight: 1.8,
      panelFontSize: 14, overlayPosition: 100, overlayHorizontalScale: 70, originalSize: 30,
      translationSize: 35, ktvEnabled: true, learningVariant: "delayed", learningRevealFromEnd: 3,
      learningSecondsPerFiveWords: 0.7 }, displayMode: "learning" });
    await saveSettings(settings);
    const reopened = await loadSettings();
    assert.deepEqual(reopened.style, settings.style);
    assert.equal(reopened.displayMode, "learning");
    const controls = new Map();
    const context = vm.createContext({ state: { settings: reopened }, document: { documentElement: { style: { setProperty() {} } } },
      $: id => { if (!controls.has(id)) controls.set(id, { style: {} }); return controls.get(id); } });
    vm.runInContext(panelFunction("applyListStyle"), context);
    context.applyListStyle();
    assert.equal(controls.get("caption-list").style.fontSize, "21px");
    assert.equal(controls.get("caption-list-size").value, 21);
    assert.equal(controls.get("list-size").value, 21);
  } finally { delete globalThis.chrome; }
});

test("rapid font adjustments do not let an earlier save roll the UI back", async () => {
  const elements = new Map(), pending = [];
  const context = vm.createContext({ state: { settings: normalizeSettings() },
    document: { documentElement: { style: { setProperty() {} } } },
    $: id => { if (!elements.has(id)) elements.set(id, { style: {} }); return elements.get(id); },
    patchUsageSettings(settings) { const value = structuredClone(settings); return new Promise(resolve => pending.push(() => resolve(value))); } });
  vm.runInContext(["applyListStyle", "persistSettings", "changeListFontSize"].map(panelFunction).join("\n"), context);
  const first = context.changeListFontSize(18), last = context.changeListFontSize(23);
  pending[0](); await first;
  assert.equal(context.state.settings.style.listSize, 23);
  pending[1](); await last;
  assert.equal(context.state.settings.style.listSize, 23);
  assert.equal(elements.get("caption-list-size").value, 23);
});

test("independent UI adjustments merge and restore without resetting API settings", async () => {
  const store = storage({ settings: { apiKey: "private-key" } }); globalThis.chrome = { storage: store };
  try {
    await Promise.all([
      savePanelPreferences({ layout: "article", autoScroll: false }),
      savePanelPreferences({ exportLanguage: "bilingual", exportFormat: "vtt", exportIncludeTime: true }),
      savePanelPreferences({ activeTabs: { youtube: "style" } }),
      savePanelPreferences({ activeTabs: { bilibili: "translate" } })
    ]);
    const reopened = await loadPanelPreferences();
    assert.equal(reopened.layout, "article"); assert.equal(reopened.autoScroll, false);
    assert.equal(reopened.exportFormat, "vtt"); assert.equal(reopened.exportLanguage, "bilingual");
    assert.deepEqual(reopened.activeTabs, { youtube: "style", bilibili: "translate" });
    assert.equal(store.data.settings.apiKey, "private-key");
    const controls = new Map();
    const context = vm.createContext({ state: { panelPreferences: reopened },
      $: id => { if (!controls.has(id)) controls.set(id, {}); return controls.get(id); } });
    vm.runInContext(panelFunction("restorePanelControls"), context); context.restorePanelControls();
    assert.equal(controls.get("auto-scroll").checked, false);
    assert.equal(controls.get("export-format").value, "vtt");
    assert.equal(controls.get("export-include-time").checked, true);
  } finally { delete globalThis.chrome; }
});

test("video scripts persist only permitted panel preferences without accessing credentials", async () => {
  const store = storage({ settings: { apiKey: "private-key", apiProfiles: [{ apiKey: "other-secret" }], autoSkipAds: false } });
  const api = { storage: store }, youtube = { url: "https://www.youtube.com/watch?v=demo", tab: { id: 1 } },
    bilibili = { url: "https://www.bilibili.com/video/BVdemo", tab: { id: 2 } };
  await handlePagePreferences(api, { type: "PAGE_PREFERENCES_SET", values: {
    captionPanelSize: { width: 450, height: 620 }, captionPanelVisible: false, settings: { apiKey: "overwrite" }
  } }, youtube);
  await handlePagePreferences(api, { type: "PAGE_PREFERENCES_SET", values: { bilibiliPanelHeight: 720, bilibiliPanelVisible: false } }, bilibili);
  const y = (await handlePagePreferences(api, { type: "PAGE_PREFERENCES_GET" }, youtube)).values;
  const b = (await handlePagePreferences(api, { type: "PAGE_PREFERENCES_GET" }, bilibili)).values;
  assert.deepEqual(y.captionPanelSize, { width: 450, height: 620 });
  assert.equal(y.captionPanelVisible, false); assert.equal(y.autoSkipAds, false);
  assert.equal(b.bilibiliPanelHeight, 720); assert.equal(b.bilibiliPanelVisible, false);
  assert.equal(b.captionPanelSize, undefined);
  assert.ok(!JSON.stringify([y, b]).includes("private-key"));
  assert.equal(store.data.settings.apiKey, "private-key");
  await assert.rejects(handlePagePreferences(api, { type: "PAGE_PREFERENCES_GET" }, { ...youtube, url: "https://other.example/" }), /不允许/u);
  assert.deepEqual(normalizePanelPreferences({ layout: "invalid", activeTabs: { youtube: "invalid" } }).activeTabs, {});
});

for (const site of ["youtube", "bilibili"]) test(`${site} restores panel size and collapsed state through the background with direct storage blocked`, async () => {
  const element = () => ({ style: {}, children: [], handlers: {}, isConnected: true,
    addEventListener(type, callback) { this.handlers[type] = callback; }, setAttribute() {},
    appendChild(child) { this.children.push(child); child.parentElement = this; },
    getBoundingClientRect() { return { width: 400 }; } });
  const root = element(), player = element(), sidebar = element(), header = element(), video = { readyState: 1 }; root.appendChild(player);
  let now = 0, mountBilibili;
  class Clock extends Date { static now() { return now; } }
  const writes = [];
  const preferences = site === "youtube" ? { captionPanelSize: { width: 450, height: 620 }, captionPanelVisible: false }
    : { bilibiliPanelHeight: 720, bilibiliPanelVisible: false };
  const env = { Date: Clock, window: { innerWidth: 1600, __vcPanelLayout: {
    place(panel, target, options) { if (!panel.parentElement) root.appendChild(panel); panel.style.width = options.width || "100%"; }, hide() {}
  } }, location: { href: site === "youtube" ? "https://www.youtube.com/watch?v=demo" : "https://www.bilibili.com/video/BVdemo" }, URL,
    document: { documentElement: root, readyState: "complete", createElement: element,
      querySelector(selector) {
        if (selector === "ytd-watch-flexy #secondary") return sidebar;
        if (selector === "#bilibili-player") return player;
        if (selector === "#biliMainHeader[data-v-app] .bili-header__bar") return header;
        if (selector === "#bilibili-player video") return video;
        return null;
      } }, chrome: { storage: { local: { async get() { throw new Error("TRUSTED_CONTEXTS"); },
        async set() { throw new Error("TRUSTED_CONTEXTS"); } } }, runtime: {
      getURL: path => `chrome-extension://test/${path}`, onMessage: { addListener() {} },
      async sendMessage(message) {
        if (message.type === "PAGE_PREFERENCES_SET") writes.push(message.values);
        return { ok: true, values: preferences };
      }
    } }, performance: { setResourceTimingBufferSize() {} }, setInterval(callback, delay) { if (delay === 1000) mountBilibili = callback; }, setTimeout() {} };
  const file = site === "youtube" ? "content.js" : "bilibili-content.js";
  vm.runInNewContext(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), env);
  await Promise.resolve(); await Promise.resolve();
  if (site === "bilibili") { now += 1000; mountBilibili(); }
  const panel = root.children.find(node => node.id === (site === "youtube" ? "youtube-bilingual-panel" : "bilibili-captions-panel"));
  assert.ok(panel);
  assert.equal(panel.style.height, "46px");
  panel.children.find(node => node.type === "button").handlers.click();
  assert.equal(panel.style.height, site === "youtube" ? "620px" : "720px");
  if (site === "youtube") assert.equal(panel.style.width, "450px");
  assert.equal(writes.at(-1)[site === "youtube" ? "captionPanelVisible" : "bilibiliPanelVisible"], true);
  if(site==='youtube'){
    const lateRoot=element();let resolvePreferences;
    const lateEnv={...env,window:{...env.window,__youtubeBilingualContentLoaded:false,__vcPanelLayout:{place(panel,target,options){if(!panel.parentElement)lateRoot.appendChild(panel);panel.style.width=options.width||'100%';},hide(){}}},
      document:{...env.document,documentElement:lateRoot},chrome:{...env.chrome,runtime:{...env.chrome.runtime,sendMessage:message=>message.type==='PAGE_PREFERENCES_GET'?new Promise(resolve=>{resolvePreferences=resolve;}):Promise.resolve({ok:true})}}};
    vm.runInNewContext(readFileSync(new URL('../content.js',import.meta.url),'utf8'),lateEnv);
    const latePanel=lateRoot.children.find(node=>node.id==='youtube-bilingual-panel');
    latePanel.children.find(node=>node.type==='button').handlers.click();
    resolvePreferences({ok:true,values:{captionPanelVisible:true,captionPanelSize:{height:620}}});
    await Promise.resolve();await Promise.resolve();
    assert.equal(latePanel.style.height,'46px');
    latePanel.children.find(node=>node.type==='button').handlers.click();
    assert.equal(latePanel.style.height,'620px');assert.equal(latePanel.style.width,'100%');
  }
});
