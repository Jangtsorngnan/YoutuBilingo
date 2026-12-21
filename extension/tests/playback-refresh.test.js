import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
const refresh = source.slice(source.indexOf("function updateLearningList()"), source.indexOf("async function changeDisplayMode("));

test('YouTube and Bilibili follow playback with the picture overlay disabled',async()=>{
 const functions=source.slice(source.indexOf('function scrollToActiveCue()'),source.indexOf('function updateLearningList()'));
 for(const site of ['youtube','bilibili'])for(const autoScroll of [true,false]){
  let centered=0;
  const row={classList:{add(){},remove(){}}};
  const context={videoSyncBusy:false,state:{site,videoId:'video',cues:[{}],timedCues:[{}],autoScroll,overlayEnabled:false,activeTab:'captions',currentCueId:null,view:'original',settings:{style:{ktvEnabled:false}}},
   $:()=>({querySelector:()=>row}),messageToVideo:async()=>({videoId:'video',time:12}),findActiveCue:()=>({id:2}),centerSubtitleRow:()=>{centered++;}};
  runInNewContext(functions,context);await context.syncVideoTime();
  assert.equal(context.state.currentCueId,2);assert.equal(centered,autoScroll?1:0,site);
 }
});

test("long translated lists only clean the active and previously highlighted rows", () => {
  const cues = Array.from({ length: 1500 }, (_, index) => ({ id: index + 1, start: index, end: index + 1, text: "original" }));
  let cleaned = 0, fullMaps = 0;
  const rows = cues.map(cue => {
    const translation = { style: {}, dataset: {}, children: [], textContent: "translated" };
    if (cue.id === 500 || cue.id === 501) translation.dataset.learningWords = "1";
    return { dataset: { id: String(cue.id) }, translation, querySelector(selector) { return selector === ".caption-translation" ? translation : null; } };
  });
  const context = { state: { view: "translation", settings: { style: { ktvEnabled: true } }, timedCues: cues,
    translations: Object.fromEntries(cues.map(cue => [cue.id, "translated"])), learningTime: 500.5 },
    $: () => ({ querySelectorAll: () => rows }),
    displayTranslations() { fullMaps++; return {}; },
    cleanTranslationDisplay(value) { cleaned++; return value; },
    window: { __vcLearningMode: { paintWord() {} } } };
  runInNewContext(refresh + "\nupdateLearningList();", context);
  assert.equal(fullMaps, 0);
  assert.equal(cleaned, 2);
  assert.equal(rows[499].translation.dataset.learningWords, undefined);
  assert.equal(rows[500].translation.dataset.learningWords, "1");
});

test("learning playback reuses rows and translations through pauses and seeks", () => {
  let scans=0, builds=0, reads=0;
  const cues=Array.from({length:1500},(_,i)=>({id:i+1,start:i,end:i+1}));
  const rows=cues.map(cue=>({dataset:{id:String(cue.id)},target:{style:{}},
    querySelector(selector){reads++;return selector===".caption-translation"?this.target:null;}}));
  const list={querySelectorAll(){scans++;return rows;}};
  const state={timedCues:cues,view:"learning",learningTime:0,settings:{style:{}}};
  const env={state,$:()=>list,correctedCue:cue=>cue,displayTranslations(){builds++;return {};},
    window:{__vcLearningMode:{visibleTranslation:(items,_,time)=>({cue:items[time]})}}};
  runInNewContext(refresh+"\nupdateLearningList();",env);
  reads=0;
  for (const time of [0,1200,5]) {state.learningTime=time;env.updateLearningList();}
  assert.equal(scans,1);assert.equal(builds,1);assert.ok(reads<=12);
  assert.equal(rows[1200].target.style.visibility,"hidden");
  assert.equal(rows[5].target.style.visibility,"visible");
});
test("KTV styling writes only when the word state or color changes", () => {
  const context = { window: {} };
  runInNewContext(readFileSync(new URL("../learning-mode.js", import.meta.url), "utf8"), context);
  let writes = 0;
  const style = new Proxy({}, { set(target, key, value) { writes++; target[key] = value; return true; } });
  const node = { style };
  const { paintWord } = context.window.__vcLearningMode;
  paintWord(node, 1, 2, 0);
  const firstWrites = writes;
  for (let tick = 0; tick < 60; tick++) paintWord(node, 1, 2, tick / 100);
  assert.equal(writes, firstWrites);
  paintWord(node, 1, 2, 1);
  assert.equal(writes, firstWrites + 1);
  paintWord(node, 1, 2, 1.5, { ktvActiveColor: "#ff0000" });
  assert.equal(writes, firstWrites + 2);
});

function followHarness(site = "youtube") {
  const contentCues = [
    { id: 1, start: 1, end: 3, text: "First content line" },
    { id: 2, start: 5, end: 8, text: "Second content line" },
    { id: 3, start: 12, end: 14, text: "Third content line" }
  ];
  const active = new Set();
  const centered = [];
  const hidden = new Set();
  const state = { site, tabId: 1, videoId: "video-a", trackId: "en", loadVersion: 1,
    cues: contentCues, timedCues: contentCues, autoScroll: true, activeTab: "captions",
    currentCueId: null, view: "bilingual", settings: { style: {} } };
  const list = { querySelector(selector) {
    const id = Number(selector.match(/data-id="(\d+)"/)[1]);
    if (hidden.has(id)) return null;
    return { id, classList: { add: () => active.add(id), remove: () => active.delete(id) } };
  } };
  let response;
  const context = { state, videoSyncBusy: false, window: {}, $: () => list,
    messageToVideo: async () => response, centerSubtitleRow: (_, row) => centered.push(row.id) };
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8"), context);
  runInNewContext(source.slice(source.indexOf("function findActiveCue(time)"), source.indexOf("function updateLearningList()")), context);
  function sample(video = {}) {
    response = { videoId: state.videoId, ...video };
    return context.syncVideoTime();
  }
  return { state, active, centered, hidden, sample,
    queue(promise) { response = promise; return context.syncVideoTime(); } };
}

test("YouTube focus stays on the last content row through ad playback and the following gap", async () => {
  const h = followHarness();
  await h.sample({ time: 2.5 });
  assert.deepEqual([...h.active], [1]);
  await h.sample({ time: 6, adShowing: true }); // Ad clock overlaps cue 2.
  await h.sample({ time: 11.9, adShowing: true });
  assert.equal(h.state.learningTime, 2.5);
  await h.sample({ time: 2.9 }); // First post-ad sample can still be on cue 1.
  await h.sample({ time: 3.1 }); // Gap must not clear the list selection.
  assert.equal(h.state.learningTime, 3.1);
  assert.deepEqual([...h.active], [1]);
  assert.deepEqual(h.centered, [1]);
  await h.sample({ time: 5.1 });
  assert.deepEqual([...h.active], [2]);
  assert.deepEqual(h.centered, [1, 2]);
});

test("YouTube focus ignores transient seek or missing clocks, then follows valid content", async () => {
  const h = followHarness();
  await h.sample({ time: 12.1 });
  await h.sample({ time: 1.5, seeking: true });
  await h.sample({ time: null });
  await h.sample({ time: 4.8 });
  assert.equal(h.state.currentCueId, 3);
  assert.deepEqual(h.centered, [3]);
  await h.sample({ time: 1.5 });
  assert.equal(h.state.currentCueId, 1);
  assert.deepEqual(h.centered, [3, 1]);
});

test("a pending YouTube clock cannot set the new tab, track, or video focus", async () => {
  for (const change of [{ tabId: 2 }, { trackId: "ja" }, { videoId: "video-b" }, { loadVersion: 2 }]) {
    const h = followHarness();
    let resolve;
    const pending = h.queue(new Promise(done => { resolve = done; }));
    Object.assign(h.state, change);
    h.state.currentCueId = null;
    resolve({ videoId: "video-a", time: 2 });
    await pending;
    assert.equal(h.state.currentCueId, null);
    assert.deepEqual(h.centered, []);
    await h.sample({ time: 7 });
    assert.deepEqual([...h.active], [2]);
  }
});

test("Bilibili and Kick still clear the focused row when entering a gap", async () => {
  for (const site of ["bilibili", "kick"]) {
    const h = followHarness(site);
    await h.sample({ time: 2.5 });
    await h.sample({ time: 4 });
    assert.equal(h.state.currentCueId, null);
    assert.deepEqual([...h.active], []);
  }
});

test("a source annotation hidden from the YouTube list cannot steal caption focus", async () => {
  const h = followHarness();
  h.state.timedCues[1].text = "[Music]";
  h.hidden.add(2);
  await h.sample({ time: 2 });
  await h.sample({ time: 6 });
  assert.equal(h.state.currentCueId, 1);
  assert.deepEqual([...h.active], [1]);
  assert.deepEqual(h.centered, [1]);
  await h.sample({ time: 13 });
  assert.deepEqual([...h.active], [3]);
  assert.deepEqual(h.centered, [1, 3]);
});
