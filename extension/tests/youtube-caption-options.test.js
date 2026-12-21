import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { loadSettings, patchUsageSettings, YOUTUBE_CAPTION_BEHAVIOR_FIELDS, YOUTUBE_CAPTION_BEHAVIOR_STYLE_FIELDS } from "../shared/settings.js";
import { loadPanelPreferences } from "../shared/panel-preferences.js";
import { initializeYoutubeCaptionSettings } from "../shared/youtube-caption-options.js";
import { formatClock } from "../shared/captions.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const source = read("../sidepanel.js");
const options = read("../options.html");
const panel = read("../sidepanel.html");

function harness(initial = {}) {
  const data = structuredClone(initial);
  const controls = new Map();
  const listeners = [];
  const node = id => {
    if (!controls.has(id)) controls.set(id, {
      handlers: {}, textContent: "", disabled: true, hidden: true,
      addEventListener(event, handler) { this.handlers[event] = handler; },
    });
    return controls.get(id);
  };
  const storage = {
    onChanged: { addListener: listener => listeners.push(listener) },
    local: {
      async get(keys) {
        return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(data[key])]));
      },
      async set(values) {
        const changes = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { oldValue: data[k], newValue: structuredClone(v) }]));
        Object.assign(data, structuredClone(values));
        for (const listener of listeners) listener(changes, "local");
      },
      async remove(key) {
        const oldValue = data[key]; delete data[key];
        for (const listener of listeners) listener({ [key]: { oldValue } }, "local");
      },
    },
  };
  const dom = { getElementById: node };
  const control = name => node(`youtube-caption-${name}`);
  async function change(name, props) {
    assert.match(options, new RegExp(`id="youtube-caption-${name}"`));
    const target = control(name); Object.assign(target, props);
    await target.handlers.change({ target });
  }
  return { data, node, storage, dom, control, change };
}

test("caption settings open from the real Options tabs, preserving values, style, scopes and language", async () => {
  const h = harness({
    settings: { overlayEnabled: true, style: { listSize: 22 }, clearSpeakerMarkers: true },
    "panelPreferences:youtube": { autoScroll: true, activeTabs: { youtube: "style" } },
    "subtitleOffset:old-video": 2.4, youtubeCaptionPreference: { languageCode: "ja" },
  });
  globalThis.chrome = { storage: h.storage }; globalThis.document = h.dom;
  try {
    assert.match(options, /data-settings-tab="captions"/);
    assert.match(panel, /data-tab="style"/);
    await initializeYoutubeCaptionSettings();
    assert.equal(h.control("settings").disabled, false);
    assert.equal(h.control("language").textContent, "字幕语言偏好：ja");
    await Promise.all([
      h.change("overlay", { checked: false }),
      h.change("follow", { checked: false }),
      h.change("annotations", { checked: true }),
      h.change("learning", { checked: true }),
      h.change("learning-variant", { value: "delayed" }),
      h.change("learning-reveal", { valueAsNumber: 4 }),
    ]);
    let yt = await loadSettings("youtube");
    assert.deepEqual([yt.overlayEnabled, yt.hideBracketNotes, yt.displayMode, yt.style.learningRevealFromEnd, yt.style.listSize],
      [false, true, "learning", 4, 22]);
    assert.equal(h.control("reveal-row").hidden, false);
    await h.change("learning-reveal", { valueAsNumber: 21 });
    assert.equal((await loadSettings("youtube")).style.learningRevealFromEnd, 4);
    assert.equal(h.control("learning-reveal").value, 4);
    assert.equal((await loadPanelPreferences("youtube")).autoScroll, false);
    assert.equal((await loadPanelPreferences("youtube")).activeTabs.youtube, "style");
    assert.equal((await loadPanelPreferences("bilibili")).autoScroll, true);
    for (const site of ["bilibili", "kick", "local"]) {
      const settings = await loadSettings(site);
      assert.equal(settings.overlayEnabled, true);
      assert.equal(Boolean(settings.hideBracketNotes), false);
      assert.equal(settings.style.learningEnabled, false);
    }

    // Exercise the real panel write with a stale style/options snapshot.
    const state = { site: "youtube", youtubePanelExperience: {}, settings: structuredClone(yt) };
    const scope = { state, patchUsageSettings, YOUTUBE_CAPTION_BEHAVIOR_FIELDS, YOUTUBE_CAPTION_BEHAVIOR_STYLE_FIELDS };
    runInNewContext(source.match(/async function persistSettings\([^]*?(?=\nasync function changeApiProfile)/u)[0], scope);
    await h.change("overlay", { checked: true });
    await h.change("learning-variant", { value: "preview" });
    state.settings.style.listSize = 24;
    await scope.persistSettings();
    yt = await loadSettings("youtube");
    assert.deepEqual([yt.overlayEnabled, yt.style.learningVariant, yt.style.listSize], [true, "preview", 24]);

    await h.control("clear-language").handlers.click();
    assert.equal(h.control("clear-language").disabled, true);
    assert.equal(h.data.youtubeCaptionPreference, undefined);
    assert.equal(h.data["subtitleOffset:old-video"], 2.4);
  } finally {
    delete globalThis.chrome; delete globalThis.document;
  }
});

test("video progress follows content, freezes across ads or seek transitions, and does not poll anew", async () => {
  const h = harness();
  let sample = {};
  let polls = 0;
  const state = { site: "youtube", videoId: "lesson", cues: [], timedCues: [], activeTab: "captions",
    settings: { style: {} } };
  const scope = { state, videoSyncBusy: false, $: h.node, formatClock,
    messageToVideo: async () => { polls++; return { videoId: "lesson", duration: 180, ...sample }; },
    findActiveCue: () => null };
  runInNewContext(source.slice(source.indexOf("function renderYoutubePlaybackProgress"), source.indexOf("function updateLearningList")), scope);
  sample = { time: 11.9 }; await scope.syncVideoTime();
  assert.equal(h.node("youtube-playback").hidden, false);
  assert.equal(h.node("youtube-playback-progress").value, 11);
  assert.equal(h.node("youtube-playback-clock").textContent, "0:11 / 3:00");
  sample = { time: 22, duration: 30, adShowing: true }; await scope.syncVideoTime();
  sample = { time: 31, seeking: true }; await scope.syncVideoTime();
  assert.equal(h.node("youtube-playback-progress").value, 11);
  sample = { time: 39, duration: Infinity }; await scope.syncVideoTime();
  assert.equal(h.node("youtube-playback-progress").hidden, true);
  assert.equal(h.node("youtube-playback-clock").textContent, "0:39");
  sample = { time: 120 }; await scope.syncVideoTime();
  assert.equal(h.node("youtube-playback-progress").hidden, false);
  assert.equal(h.node("youtube-playback-progress").value, 120);
  state.site = "bilibili"; await scope.syncVideoTime();
  assert.equal(polls, 5);
});
