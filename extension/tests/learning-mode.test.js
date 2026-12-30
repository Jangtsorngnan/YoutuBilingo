import { subtitleHasDisplayContent } from "../shared/subtitle-cleanup.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildPlainText } from "../shared/captions.js";
const helperSource = readFileSync(new URL("../learning-mode.js", import.meta.url), "utf8");
const context = { window: {} };
runInNewContext(helperSource, context);
const { readingSeconds, revealTime } = context.window.__vcLearningMode;
const visibleTranslation = (cues, translations, time, rate = 1, settings = {}) => context.window.__vcLearningMode.visibleTranslation(cues, translations, time, rate, { learningVariant: "delayed", ...settings });
const cues = [{ id: 1, start: 0, end: 4, text: "Hello world", wordSpans: [{ text: "Hello", start: 0, end: 2 }, { text: "world", start: 2, end: 4 }] }, { id: 2, start: 4, end: 8, text: "Next phrase" }];
const translations = { 1: "一".repeat(15), 2: "二".repeat(20) };

test("reading allowance uses equivalent characters and a configurable rate", () => {
  assert.equal(readingSeconds("一"), 0.2);
  assert.equal(readingSeconds("一".repeat(10)), 0.5);
  assert.equal(readingSeconds("one two three four five"), 0.38);
  assert.equal(readingSeconds("一".repeat(10), { learningSecondsPerFiveWords: 1 }), 1);
  assert.equal(readingSeconds("一".repeat(15)), 0.75);
  assert.equal(readingSeconds("一".repeat(20)), 1);
  assert.equal(readingSeconds("一".repeat(100)), 3);
});
test("translation reveals halfway through the final reliable word with conservative timing fallback", () => {
  assert.equal(revealTime(cues[0]), 3);
  assert.equal(revealTime(cues[1]), 7);
  assert.equal(revealTime({ ...cues[0], wordSpans: [{ text: "wrong", start: 1, end: 4 }] }), 3);
});
test("next cue does not cut short the reading allowance and seeking is deterministic", () => {
  assert.equal(visibleTranslation(cues, translations, 2.99), null);
  assert.equal(visibleTranslation(cues, translations, 3).cue.id, 1);
  assert.equal(visibleTranslation(cues, translations, 3.74).cue.id, 1);
  assert.equal(visibleTranslation(cues, translations, 4), null);
  assert.equal(visibleTranslation(cues, translations, 7).cue.id, 2);
  assert.equal(visibleTranslation(cues, translations, 1), null);
  assert.equal(visibleTranslation(cues, translations, 3).cue.id, 1);
});
test("long gaps clear translation when its reading budget expires and speed preserves wall-time allowance", () => {
  const gap = [cues[0], { ...cues[1], start: 20, end: 24 }];
  assert.equal(visibleTranslation(gap, translations, 3.74).cue.id, 1);
  assert.equal(visibleTranslation(gap, translations, 3.75), null);
  assert.equal(visibleTranslation(cues, translations, 4.4, 2).cue.id, 1);
  assert.equal(visibleTranslation(cues, translations, 7, 2).cue.id, 2);
});
test("missing translations remain blank and a newer translation supersedes old reading text", () => {
  assert.equal(visibleTranslation(cues, {}, 3), null);
  const dense = [{ ...cues[0], end: 1, wordSpans: undefined }, { ...cues[1], start: 1, end: 2 }];
  assert.equal(visibleTranslation(dense, translations, 1.75).cue.id, 2);
  assert.equal(buildPlainText(cues.slice(0, 1), translations, "learning"), `Hello world\n${translations[1]}`);
});

for (const site of ["youtube", "bilibili"]) for (const ktvEnabled of [false, true]) test(`${site} learning timing works with KTV ${ktvEnabled}`, () => {
  const element = () => ({ style: {}, children: [], isConnected: false, textContent: "",
    appendChild(child) { this.children.push(child); child.parentElement = this; child.isConnected = true; },
    replaceChildren(...children) { this.children = children; },
    attachShadow() { this.shadow = element(); return this.shadow; }, remove() { this.isConnected = false; } });
  const player = element(); const root = element();
  player.getBoundingClientRect=()=>({width:960,height:540});
  let listener, tick, time = 1, writes = 0, now = 0;
  class Clock extends Date { static now() { return now; } }
  const header = {}, video = { paused: true, ended: false, playbackRate: 1, readyState: 1,
    getBoundingClientRect:()=>({width:1920,height:1080}),
    get currentTime() { return time; }, set currentTime(value) { writes++; time = value; },
    addEventListener() {}, removeEventListener() {} };
  const doc = { documentElement: root, readyState: "complete", createElement: element,
    querySelector(selector) { if (selector === "#biliMainHeader[data-v-app] .bili-header__bar") return header; if (selector === "#movie_player" || selector === "#bilibili-player") return player; if (selector.includes("video")) return video; return null; } };
  const env = { Date: Clock, window: {}, document: doc, location: { href: site === "youtube" ? "https://www.youtube.com/watch?v=demo" : "https://www.bilibili.com/video/BVabc" }, URL,
    chrome: { runtime: { sendMessage: async () => ({ ok: false }), onMessage: { addListener(fn) { listener = fn; } } }, storage: { local: { get: async () => ({}) } } },
    performance: { setResourceTimingBufferSize() {} }, setInterval(fn, ms) { if (ms === (site === "youtube" ? 1000 : 80)) tick = fn; }, setTimeout() {}, requestAnimationFrame() { return 1; }, cancelAnimationFrame() {} };
  runInNewContext(helperSource + "\n" + readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8") + "\n" + readFileSync(new URL(site === "youtube" ? "../content.js" : "../bilibili-content.js", import.meta.url), "utf8"), env);
  const setOverlay = () => listener({ type: "SET_OVERLAY", enabled: true, videoId: site === "youtube" ? "demo" : "bili:bvabc:p1", cues, translations, mode: "learning", style: { ktvEnabled, learningVariant: "delayed", overlayPosition: 100, overlayHorizontalScale: 70, backgroundPaddingX:24, backgroundPaddingY:8 } }, {}, () => {});
  if (site === "bilibili") { setOverlay(); now = 600; }
  setOverlay();
  const host = player.children[0];
  const lines = site === "youtube" ? host.shadow.children[0].children : host.children;
  assert.equal(lines[0].style.padding,"8px 24px");
  listener({type:"GET_VIDEO_STATE"},{},value=>{assert.equal(value.previewWidth,960);assert.equal(value.previewHeight,540);});
  assert.equal(host.style.bottom, "100%");
  assert.equal(host.style.transform, "translateY(100%)");
  assert.equal(lines[0].style.transform, "scaleX(0.7)");
  assert.equal(lines[0].children.length, ktvEnabled ? 2 : 0);
  assert.equal(lines[1].textContent, "");
  const patch = { type:"SET_OVERLAY_STYLE", videoId:site === "youtube" ? "demo" : "bili:bvabc:p1",
    style:{originalSize:30,ktvEnabled,learningVariant:"delayed"} };
  listener(patch,{},()=>{});
  assert.equal(lines[0].style.fontSize,"30px");
  listener({...patch, videoId:"other",style:{originalSize:20}}, {},()=>{});
  assert.equal(lines[0].style.fontSize,"30px");
  time = 2.99; tick();
  assert.equal(lines[1].textContent, "");
  if (ktvEnabled) assert.equal(lines[0].children[1].style.color, "#ffffff");
  time = 3; tick();
  assert.equal(lines[1].textContent, translations[1]);
  time = 4.5; tick();
  assert.equal(lines[1].textContent, "");
  time = 5; tick();
  assert.equal(lines[1].textContent, "");
  assert.equal(writes, 0);
});


test("list translations share the overlay reveal threshold", () => {
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  const original = { dataset: {}, children: [], replaceChildren(...children) { this.children = children; } };
  const translation = { style: {} };
  const row = { dataset: { id: "1" }, querySelector: selector => selector === ".caption-translation" ? translation : original };
  const state = { view: "learning", timedCues: cues, learningTime: 2.99, learningRate: 1, settings: { style: { ktvEnabled: true, learningEnabled: true, learningVariant: "delayed" } } };
  const env = { window: context.window, state, correctedCue: cue => cue, displayTranslations: () => translations,
    $: () => ({ querySelectorAll: () => [row] }),
    document: { createElement: () => ({ dataset: {}, style: {} }) } };
  runInNewContext(source.match(/function updateLearningList\([^]*?(?=\nasync function changeDisplayMode)/u)[0] + "\nupdateLearningList();", env);
  assert.equal(translation.style.visibility, "hidden");
  assert.equal(original.children[1].style.color, "#ffffff");
  assert.equal(original.children.map(span => span.textContent).join(""), cues[0].text);
  assert.equal(translation.hidden, undefined);
  state.learningTime = 3;
  runInNewContext("updateLearningList();", env);
  assert.equal(translation.style.visibility, "visible");
  state.learningTime = 5;
  runInNewContext("updateLearningList();", env);
  assert.equal(translation.style.visibility, "hidden");
});

test("learning timing and KTV remain independent across display modes", async () => {
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  const state = { view: "bilingual", settings: { style: { ktvEnabled: false, learningVariant: "delayed", overlayPosition: 100, overlayHorizontalScale: 70 } } };
  const checkbox = {};
  let saved, sends = 0;
  const env = { state, $: () => checkbox, document: { querySelectorAll: () => [] },
    syncLearningOptions() {}, renderList() {}, scheduleOverlay() { sends++; }, patchUsageSettings: async settings => { saved = settings.displayMode; return settings; } };
  runInNewContext(source.match(/async function persistSettings\([^]*?(?=\n(?:async )?function )/u)[0] + "\n" + source.match(/async function changeDisplayMode\([^]*?(?=\nfunction syncLearningOptions)/u)[0], env);
  state.settings.style.ktvEnabled = true;
  await env.changeDisplayMode("bilingual");
  assert.equal(saved, "bilingual");
  assert.equal(checkbox.checked, false);
  state.settings.style.learningEnabled = true;
  await env.changeDisplayMode("bilingual");
  assert.equal(saved, "learning");
  assert.equal(checkbox.checked, true);
  assert.equal(state.settings.style.ktvEnabled, true);
  assert.equal(sends, 2);
  await env.changeDisplayMode("original");
  assert.equal(state.settings.style.ktvEnabled, true);
  await env.changeDisplayMode("bilingual");
  assert.equal(state.view, "learning");
  state.settings.style.ktvEnabled = false;
  await env.changeDisplayMode("bilingual");
  assert.equal(checkbox.checked, true);
  assert.equal(state.view, "learning");
  assert.equal(state.settings.style.ktvEnabled, false);
});


test("learning mode changes preserve translation, import, version and playback control bindings", () => {
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  const elements = new Map();
  const env = { bindSubtitleDirectory() {}, renderCuttingPanel() {}, openNewCaptionEditor() {}, copySelection() {}, changeWebChatProvider() {}, saveCaptionEditor() {}, restoreCaptionEditorSource() {}, restoreCaptionEditorMerge() {}, backupCurrentProject() {}, renderPolishPanel() {}, document: { querySelectorAll: () => [] },
    $: id => { if (!elements.has(id)) elements.set(id, { handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } }); return elements.get(id); },
    chrome: { storage: { onChanged: { addListener() {} } } }, cancelTranslation() {}, renderList() {}, renderExportPreview() {} };
  runInNewContext(source.match(/function bindEvents\([^]*?(?=\nasync function init)/u)[0] + "\nbindEvents();", env);
  for (const [id, type] of [["prepare-send", "click"], ["manual-copy", "click"], ["prepare-stop", "click"], ["prepare-auto", "click"], ["api-profile-select", "change"], ["overlay-enabled", "change"], ["english-segmentation", "change"], ["import-apply", "click"], ["download-button", "click"], ["download-last-button", "click"], ["ktv-enabled", "change"]]) assert.equal(typeof elements.get(id)?.handlers[type], "function", id);
});


test("bilingual learning has one checkbox and sends delayed mode to the video", () => {
  const html = readFileSync(new URL("../sidepanel.html", import.meta.url), "utf8");
  assert.ok(!html.includes('data-view="learning"'));
  assert.equal((html.match(/id="ktv-enabled"/gu) || []).length, 1);
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  let sent;
  const env = { window:{__vcOverlayRenderer:{connectTranslationRanges:cues=>cues}}, subtitleHasDisplayContent, overlayTimer: null, state: { view: "learning", overlayEnabled: true, videoId: "video", timedCues: cues, settings: { style: {}, hideBracketNotes: false }, translations },
    clearTimeout() {}, setTimeout(fn) { fn(); return 1; }, correctedCue: cue => cue,
    displayTranslations: () => translations, messageToVideo(type, payload) { sent = payload; } };
  runInNewContext(source.match(/function scheduleOverlay\([^]*?(?=\nfunction applyListStyle)/u)[0] + "\nscheduleOverlay();", env);
  assert.equal(sent.mode, "learning");
  assert.equal(sent.enabled, true);
});


test("word highlighting uses solid colors without gradients or text clipping", () => {
  const node = { style: {} };
  context.window.__vcLearningMode.paintWord(node, 2, 4, 1, { ktvActiveColor: "#ffee00", ktvInactiveColor: "#777777" });
  assert.equal(node.style.color, "#777777");
  context.window.__vcLearningMode.paintWord(node, 2, 4, 2.99, { ktvActiveColor: "#ffee00", ktvInactiveColor: "#777777" });
  assert.equal(node.style.color, "#ffee00");
  assert.equal(node.style.backgroundImage, "none");
  assert.equal(node.style.backgroundClip, "");
  assert.equal(node.style.webkitBackgroundClip, "");
});


test("configurable countdown chooses the same word midpoint for overlay and list, clamping short sentences", () => {
  const settings = { learningRevealFromEnd: 2 };
  assert.equal(revealTime(cues[0], settings), 1);
  assert.equal(visibleTranslation(cues, translations, 0.99, 1, settings), null);
  assert.equal(visibleTranslation(cues, translations, 1, 1, settings).cue.id, 1);
  assert.equal(revealTime(cues[1], settings), 5);
  assert.equal(revealTime(cues[0], { learningRevealFromEnd: 20 }), 1);
  assert.equal(revealTime(cues[0], { learningRevealFromEnd: -2 }), 3);
});


test("both learning variants share the same word-count reading allowance", () => {
  const preview = context.window.__vcLearningMode.visibleTranslation;
  assert.equal(preview(cues, translations, 0).cue.id, 1);
  assert.equal(preview(cues, translations, 0.74).cue.id, 1);
  assert.equal(preview(cues, translations, 0.75), null);
  assert.equal(preview(cues, translations, 3), null);
  assert.equal(preview(cues, translations, 4).cue.id, 2);
  assert.equal(preview(cues, translations, 5), null);
  assert.equal(preview(cues, translations, 1.49, 2).cue.id, 1);
  assert.equal(preview(cues, translations, 1.5, 2), null);
  const settings = { learningSecondsPerFiveWords: 1 };
  assert.equal(preview(cues, translations, 1.49, 1, settings).cue.id, 1);
  assert.equal(preview(cues, translations, 1.5, 1, settings), null);
  assert.equal(visibleTranslation(cues, translations, 4.49, 1, settings).cue.id, 1);
  assert.equal(visibleTranslation(cues, translations, 4.5, 1, settings), null);
  const short = [{ ...cues[0], end: 0.3 }];
  assert.equal(preview(short, translations, 0.3), null);
  assert.equal(preview(cues, {}, 0), null);
  assert.equal(preview(cues, translations, 0).cue.id, 1);
});


test("learning settings keep one shared duration control and reveal countdown only for delayed mode", () => {
  const html = readFileSync(new URL("../sidepanel.html", import.meta.url), "utf8");
  assert.equal((html.match(/id="reading-seconds"/gu) || []).length, 1);
  assert.ok(!html.includes("learning-preview-seconds"));
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  const controls = new Map();
  const state = { view: "learning", settings: { style: { ktvEnabled: true, learningEnabled: true, learningVariant: "preview" } } };
  const env = { state, $: id => { if (!controls.has(id)) controls.set(id, {}); return controls.get(id); } };
  runInNewContext(source.match(/function syncLearningOptions\([^]*?(?=\nfunction correctedCue)/u)[0] + "\nsyncLearningOptions();", env);
  assert.equal(controls.get("learning-options").hidden, false);
  assert.equal(controls.get("learning-delayed-fields").hidden, true);
  state.settings.style.learningVariant = "delayed";
  runInNewContext("syncLearningOptions();", env);
  assert.equal(controls.get("learning-delayed-fields").hidden, false);
});


test('mixed word timing preserves exact JSON3 anchors instead of estimating the whole sentence',()=>{
 const cue={start:0,end:6,text:'First middle last',wordSpans:[{text:'First',start:0,end:1},{text:'middle',start:1,end:4,estimated:true},{text:'last',start:5,end:6}]};
 const timeline=context.window.__vcLearningMode.wordTimeline(cue);
 assert.equal(timeline[2].start,5);
 assert.equal(timeline[2].end,6);
 assert.ok(timeline[1].estimated);
 assert.equal(revealTime(cue),5.5);
});

test('multiword JSON3 blocks estimate only inside their original anchors',()=>{
 const cue={start:0,end:6,text:'First two last',wordSpans:[{text:'First',start:0,end:4},{text:'two',start:0,end:4},{text:'last',start:5,end:6}]};
 const timeline=context.window.__vcLearningMode.wordTimeline(cue);
 assert.equal(timeline[0].start,0);
 assert.equal(timeline[1].end,4);
 assert.equal(timeline[2].start,5);
 assert.equal(timeline[0].end,timeline[1].start);
 assert.ok(timeline[0].estimated&&timeline[1].estimated);
 assert.ok(!timeline[2].estimated);
});
