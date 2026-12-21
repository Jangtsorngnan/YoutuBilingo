import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  YOUTUBE_PANEL_EXPERIENCE_KEY as key,
  readYoutubePanelExperience,
  writeYoutubePanelExperience,
  youtubePanelExperienceDefaults,
} from "../shared/youtube-panel-experience.js";

function fakeStorage(t, initial = {}) {
  const data = structuredClone(initial);
  const writes = [];
  const chromeWas = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  globalThis.chrome = { storage: { local: {
    async get(asked) { return Object.fromEntries([asked].flat().map(name => [name, structuredClone(data[name])])); },
    async set(values) { writes.push(values); Object.assign(data, structuredClone(values)); },
  } } };
  t.after(() => {
    if (chromeWas) Object.defineProperty(globalThis, "chrome", chromeWas);
    else delete globalThis.chrome;
  });
  return { data, writes };
}

test("YouTube defaults are compact and inspecting the options does not store or choose anything", async t => {
  const { writes } = fakeStorage(t);
  const defaults = youtubePanelExperienceDefaults();
  assert.deepEqual(defaults, {
    preferredMode: null, simpleMode: false, optimizeImport: true, showWebAuto: false, showBatchTools: true,
    showWorkflowTools: false, showSubtitleTools: false,
  });
  assert.deepEqual(await readYoutubePanelExperience(), defaults);
  assert.deepEqual(writes, []);
  defaults.showWebAuto = true;
  assert.equal(youtubePanelExperienceDefaults().showWebAuto, false);
});

test("existing visibility choices win over defaults and survive both modes", async t => {
  const saved = {optimizeImport:false, showBatchTools:false, showWebAuto:true, showWorkflowTools:false, showSubtitleTools:true};
  fakeStorage(t, { [key]: saved });
  assert.equal((await readYoutubePanelExperience()).simpleMode, false);
  for (const simpleMode of [true, false]) {
    await writeYoutubePanelExperience({ simpleMode });
    assert.deepEqual(await readYoutubePanelExperience(), {preferredMode:null, simpleMode, ...saved});
  }
});

test("rapid changes merge into native storage and reopening preserves settings and API configs", async t => {
  const settings = { activeApiProfileId: "existing" };
  const webSettings = { configured: true, provider: "deepseek" };
  const { data, writes } = fakeStorage(t, { settings, "webPreferences:youtube": webSettings });
  await Promise.all([
    writeYoutubePanelExperience({ preferredMode: "api" }),
    writeYoutubePanelExperience({ showWebAuto: true }),
    writeYoutubePanelExperience({ showWorkflowTools: true, showBatchTools: true }),
  ]);
  await writeYoutubePanelExperience({ showWebAuto: false, showSubtitleTools: true });
  const reopened = await import("../shared/youtube-panel-experience.js?reopen");
  assert.deepEqual(await reopened.readYoutubePanelExperience(), {
    preferredMode: "api", simpleMode: false, optimizeImport: true, showWebAuto: false, showBatchTools: true,
    showWorkflowTools: true, showSubtitleTools: true,
  });
  assert.deepEqual(data.settings, settings);
  assert.deepEqual(data["webPreferences:youtube"], webSettings);
  assert.ok(writes.every(update => Object.keys(update).length === 1 && key in update));
});

test("invalid values cannot select a mode or turn on visibility", async t => {
  fakeStorage(t, { [key]: { preferredMode: "auto", showWebAuto: "true", oldControl: true } });
  assert.deepEqual(await readYoutubePanelExperience(), youtubePanelExperienceDefaults());
  const written = await writeYoutubePanelExperience({ preferredMode: "manual", showWebAuto: 1 });
  assert.equal(written.preferredMode, "manual");
  assert.equal(written.showWebAuto, false);
  assert.equal("oldControl" in written, false);
});

test("YouTube settings expose opt-in controls under Processing", () => {
  const html = readFileSync(new URL("../options.html", import.meta.url), "utf8");
  const section = html.split('id="settings-processing"')[1].split('id="translation-heading"')[0];
  assert.match(section, /id="youtube-panel-settings"[^>]*disabled/);
  for (const flag of ["web-auto","batch-tools","workflow-tools","subtitle-tools"]) {
    assert.match(section, new RegExp('id="youtube-show-' + flag + '" type="checkbox"'));
  }
  assert.match(section, /value="manual"[\s\S]*value="api"/);
});

test("explicit mode updates preference and actual YouTube mode atomically, without migrating other sites", async t => {
  const globalPrefs = { translationMethod: "web", autoScroll: false, layout: "article" };
  const bilibiliPrefs = { translationMethod: "google", layout: "list" };
  const { data, writes } = fakeStorage(t, {
    panelPreferences: globalPrefs, "panelPreferences:bilibili": bilibiliPrefs,
  });
  await writeYoutubePanelExperience({ preferredMode: "api" }, { applyPreferredMode: true });
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(writes[0]).sort(), ["panelPreferences:youtube", key]);
  assert.deepEqual(data["panelPreferences:youtube"], { ...globalPrefs, translationMethod: "api" });
  assert.deepEqual(data["panelPreferences:bilibili"], bilibiliPrefs);
  assert.deepEqual(data.panelPreferences, globalPrefs);
  data["panelPreferences:youtube"].translationMethod = "web";
  await writeYoutubePanelExperience({ showWebAuto: true }, { applyPreferredMode: true });
  await writeYoutubePanelExperience({ showWebAuto: false }, { applyPreferredMode: true });
  assert.deepEqual(Object.keys(writes[2]), [key]);
  assert.equal(data["panelPreferences:youtube"].translationMethod, "web");
  assert.equal((await readYoutubePanelExperience()).preferredMode, "api");
});

test("a failed combined save cannot persist a preferred mode without its effective mode", async t => {
  const { data } = fakeStorage(t, {
    [key]: { preferredMode: "manual" }, "panelPreferences:youtube": { translationMethod: "manual" },
  });
  globalThis.chrome.storage.local.set = async () => { throw new Error("storage unavailable"); };
  await assert.rejects(writeYoutubePanelExperience({ preferredMode: "api" }, { applyPreferredMode: true }), /unavailable/);
  assert.equal(data[key].preferredMode, "manual");
  assert.equal(data["panelPreferences:youtube"].translationMethod, "manual");
});

test("two options windows can update flags and mode without overwriting each other", async t => {
  const { data } = fakeStorage(t);
  const navigatorWas = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let lockQueue = Promise.resolve();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: {
    request(lockKey, callback) {
      assert.equal(lockKey, key);
      const result = lockQueue.then(callback);
      lockQueue = result.catch(() => {});
      return result;
    }
  } } });
  t.after(() => {
    if (navigatorWas) Object.defineProperty(globalThis, "navigator", navigatorWas);
    else delete globalThis.navigator;
  });
  const other = await import("../shared/youtube-panel-experience.js?second-options-window");
  await Promise.all([
    writeYoutubePanelExperience({ preferredMode: "api", showWebAuto: true }, { applyPreferredMode: true }),
    other.writeYoutubePanelExperience({ preferredMode: "manual", showBatchTools: true }, { applyPreferredMode: true }),
  ]);
  assert.equal(data[key].preferredMode, "manual");
  assert.equal(data["panelPreferences:youtube"].translationMethod, "manual");
  assert.equal(data[key].showWebAuto, true);
  assert.equal(data[key].showBatchTools, true);
});

test("options redraws changes from a second window after its own pending edit finishes", async () => {
  const source = readFileSync(new URL("../options.js", import.meta.url), "utf8")
    .split("const youtubeVisibilityControls =")[1].split("initializeYoutubePanelSettings().catch")[0];
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, { addEventListener(event, handler) { this[event] = handler; } });
    return elements.get(id);
  };
  let observer, finishWrite;
  const settings = youtubePanelExperienceDefaults();
  const result = runInNewContext("const youtubeVisibilityControls =" + source + "\ninitializeYoutubePanelSettings();", {
    $: get,
    YOUTUBE_PANEL_EXPERIENCE_KEY: key,
    chrome: { storage: { onChanged: { addListener(callback) { observer = callback; } } } },
    readYoutubePanelExperience: async () => ({ ...settings }),
    writeYoutubePanelExperience: patch => new Promise(resolve => {
      finishWrite = () => { Object.assign(settings, patch); resolve(); };
    }),
  });
  await result;
  const pending = get("youtube-show-web-auto").change({ target: { checked: true } });
  settings.showWorkflowTools = true;
  observer({ [key]: { newValue: { ...settings } } }, "local");
  finishWrite();
  await pending;
  assert.equal(get("youtube-show-web-auto").checked, true);
  assert.equal(get("youtube-show-workflow-tools").checked, true);
});
