import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("YouTube KTV paint can skip repeated caption layout reads after fitting without changing word colors", () => {
  const window = {};
  let styleReads = 0;
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8"), {
    window,
    getComputedStyle(node) { styleReads++; return node.style; }
  });
  const renderer = window.__vcOverlayRenderer;
  const style = { ktvActiveColor: "#f00", ktvInactiveColor: "#999" };
  const track = () => {
    const line = { style: { fontSize: "22px" }, __vcLayoutText: "one two",
      __vcLayoutKey: "240|600 22px Arial|one two|undefined",
      parentElement: { clientWidth: 240, style: {} } };
    return { lastActive: -2, nodes: [0, 1].map(start => ({ start, node: { parentElement: line, style: {} } })) };
  };
  const samples = Array.from({ length: 120 }, (_, i) => i / 60);
  const baseline = track();
  const snapshots = () => samples.map(time => {
    renderer.paintKtv(baseline, time, style);
    return baseline.nodes.map(entry => entry.node.style.color);
  });
  const expected = snapshots();
  assert.equal(styleReads, 240, "baseline performs 2 style reads per frame");
  const optimized = track();
  styleReads = 0;
  const actual = samples.map(time => {
    renderer.paintKtv(optimized, time, style, { layout: false });
    return optimized.nodes.map(entry => entry.node.style.color);
  });
  assert.equal(styleReads, 0, "fitted path performs no duplicate style reads");
  assert.deepEqual(actual, expected);
  assert.match(readFileSync(new URL("../content.js", import.meta.url), "utf8"), /paintKtv\(line, time, overlayState\.style, \{ layout: false \}\)/u);
});

test("long corrected YouTube lists attach original tooltips with a single indexed pass", () => {
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  const makeElement = () => ({
    children: [], style: {}, dataset: {}, append(...items) { this.children.push(...items); },
    appendChild(item) { this.append(item); }, addEventListener() {}, setAttribute() {},
    replaceChildren() { this.children = []; }
  });
  const count = 4000;
  let indexed = 0, scanned = 0;
  const cues = Array.from({ length: count }, (_, i) => ({ id: i + 1, start: i, end: i + 1, text: `original ${i + 1}` }));
  const visible = cues.map(cue => cue.id % 10 ? cue : { ...cue, text: `corrected ${cue.id}` });
  const corrections = Object.fromEntries(visible.filter(cue => cue.id % 10 === 0).map(cue => [cue.id, cue.text]));
  const countScans = cues.find.bind(cues);
  cues.find = predicate => countScans(cue => { scanned++; return predicate(cue); });
  const countMap = cues.map.bind(cues);
  cues.map = callback => countMap(cue => { indexed++; return callback(cue); });
  const list = makeElement();
  const elements = new Map([["caption-list", list]]);
  const state = { site: "youtube", view: "original", layout: "list", videoId: "long-lecture", cues, corrections,
    translations: {}, notes: {}, failed: [], selectedIds: new Set(), settings: { style: { ktvEnabled: false } } };
  const context = { state, $: id => elements.get(id) || elements.set(id, makeElement()).get(id),
    filteredCues: () => visible, translationContinuation: () => false, formatClock: time => String(time), cleanTranslationDisplay: value => value || "",
    syncLearningOptions() {}, updateSelectionCopyButton() {}, applyListStyle() {}, scrollToActiveCue() {},
    document: { createElement: makeElement, createDocumentFragment: makeElement } };
  runInNewContext(source.match(/function renderList\([^]*?(?=\nfunction renderArticle)/u)[0], context);
  context.renderList();
  assert.deepEqual({ indexed, scanned }, { indexed: count, scanned: 0 });
  const rows = list.children[0].children;
  for (const id of [1, 10, count]) {
    const original = rows[id - 1].children[1].children.find(node => node.className === "caption-original");
    assert.equal(original.textContent, id % 10 ? `original ${id}` : `corrected ${id}`);
    assert.equal(original.title, id % 10 ? undefined : `修改前：original ${id}`);
  }
  // An idle refresh neither indexes the cues nor recreates the DOM.
  context.renderList();
  assert.deepEqual({ indexed, scanned }, { indexed: count, scanned: 0 });
  assert.equal(list.children[0].children, rows);
});

test("idle YouTube status polls preserve the focused row and avoid repeated text mutations", async () => {
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  const cues = Array.from({ length: 4000 }, (_, i) => ({ id: i + 1, start: i, end: i + 1, text: `cue ${i + 1}` }));
  let polls = 0, statusWrites = 0, activeWrites = 0, scrolls = 0;
  const adStatus = {
    value: "",
    get textContent() { return this.value; },
    set textContent(value) { this.value = value; statusWrites++; }
  };
  const row = { classList: { add() { activeWrites++; }, remove() { activeWrites++; } } };
  const context = {
    videoSyncBusy: false, window: {},
    state: { site: "youtube", tabId: 1, videoId: "lecture", trackId: "en", loadVersion: 1,
      cues, timedCues: cues, currentCueId: null, activeTab: "captions", view: "original", autoScroll: true,
      settings: { style: { ktvEnabled: false } } },
    $: id => id === "ad-skip-status" ? adStatus : { querySelector: () => row },
    messageToVideo: async () => { polls++; return { videoId: "lecture", time: 1200.5, paused: true,
      adSkip: { enabled: true, buttonFound: false } }; },
    centerSubtitleRow() { scrolls++; }
  };
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8"), context);
  runInNewContext(source.slice(source.indexOf("function findActiveCue(time)"), source.indexOf("function updateLearningList()")), context);
  for (let i = 0; i < 600; i++) await context.syncVideoTime();
  assert.deepEqual({ polls, statusWrites, activeWrites, scrolls }, { polls: 600, statusWrites: 1, activeWrites: 1, scrolls: 1 });
  assert.equal(context.state.currentCueId, 1201);
});

test("indexed note lookups preserve overlap order and exact boundaries after seeks", () => {
  const window = {};
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url),"utf8"),{window});
  const {visibleNote,noteTimeline}=window.__vcOverlayRenderer;
  const cues=[[5,9],[0,12],[2,4],[4,8],[9,10]].map(([start,end],id)=>({id,start,end,isNote:true,text:String(id)}));
  const notes=Object.freeze({});
  const timeline=noteTimeline(cues,notes);
  for(const t of [9,8,7,2,0,4,5,10,12,11,3,-1,7.9]){
    const expected=timeline.filter(n=>n.start<=t&&t<n.end).map(n=>n.text).join("\n\n");
    assert.equal(visibleNote(cues,notes,t)?.text||"",expected);
  }
});
