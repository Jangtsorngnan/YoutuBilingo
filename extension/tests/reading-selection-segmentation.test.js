import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { segmentEnglishCues } from "../shared/segmenter.js";
import { normalizePanelPreferences, savePanelPreferences, loadPanelPreferences } from "../shared/panel-preferences.js";
import {normalizeSettings} from "../shared/settings.js";
import { normalizeProject } from "../shared/local-project.js";
import { buildPlainText } from "../shared/captions.js";
import { compactImportSummary } from "../shared/manual-batches.js";

const panel = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
const fn = name => panel.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`, "u"))[0];
const learning = { window: {} };
vm.runInNewContext(readFileSync(new URL("../learning-mode.js", import.meta.url), "utf8"), learning);
const L = learning.window.__vcLearningMode;

test("reading measures letters, CJK characters and numbers without counting spaces or punctuation", () => {
  assert.equal(L.readingSeconds("一".repeat(10) + "a".repeat(25), {}, { max: 15 }), 1);
  assert.equal(L.readingSeconds("a".repeat(25), {}, { max: 15 }), .5);
  assert.equal(L.readingSeconds("a ".repeat(25) + "「」…，。?!", {}, { max: 15 }), .5);
  assert.equal(L.readingSeconds("12345".repeat(5), {}, { max: 15 }), .5);
  assert.equal(L.readingSeconds("a".repeat(25), { readingLettersPerHan: 5 }), .25);
  assert.equal(L.readingSeconds("一".repeat(1000), {}, { min: 3, max: 15 }), 15);
});

test("reading unit changes how the rate is shown, keeps actual speed and migrates old settings", () => {
  const a = normalizeSettings({ style: { learningSecondsPerFiveWords: .8 } }).style;
  const b = normalizeSettings({ style: { ...a, readingUnitChars: 1 } }).style;
  assert.equal(a.readingSecondsPerTenChars, .8);
  assert.equal(a.learningSecondsPerFiveWords, undefined);
  assert.equal(L.readingSeconds("一".repeat(10), a), L.readingSeconds("一".repeat(10), b));
  assert.match(L.readingDescription(b), /÷1×0.08秒/u);
  assert.equal(normalizeProject({ style: { learningSecondsPerFiveWords: .8 } }).style.readingSecondsPerTenChars, .8);
  assert.equal(normalizeSettings({ style: { readingLettersPerHan: -1, readingSecondsPerTenChars: 99 } }).style.readingLettersPerHan, 1);
});

test("import summary displays meaningful counts while retaining unchanged counts", () => {
  assert.equal(compactImportSummary("修改 0 条、未变 3 条、新增 0 条；备注新增 0 条、修改 2 条、未变 1 条"), "译文：未变 3；备注：修改 2 · 未变 1");
  assert.equal(compactImportSummary("修改 0 条、未变 0 条、新增 0 条；备注新增 0 条、修改 0 条"), "内容相同，无变动");
});

test("copy selection defaults to chronological bilingual plain text and does not copy unselected cues", async () => {
  const state = { selectedIds: new Set([3, 1]), panelPreferences: normalizePanelPreferences(),
    cues: [{ id: 1, start: 2, text: "One" }, { id: 2, start: 3, text: "Two" }, { id: 3, start: 4, text: "Three" }], notes: { 1: "注" } };
  let copied = "";
  const env = { state, buildPlainText, correctedCue: cue => ({ ...cue, text: cue.id === 1 ? "Corrected one" : cue.text }),
    displayTranslations: () => ({ 1: "一", 3: "三" }), copyToClipboard: async value => { copied = value; }, toast() {} };
  vm.runInNewContext(fn("copySelection"), env);
  await env.copySelection();
  assert.equal(copied, "Corrected one\n一\nThree\n三");
  state.panelPreferences.selectionCopyTime = true; state.panelPreferences.selectionCopyNotes = true;
  await env.copySelection(); assert.match(copied, /\[0:02\]/u); assert.match(copied, /\[备注\] 注/u);
  state.selectedIds.clear(); copied = "untouched"; await env.copySelection(); assert.equal(copied, "untouched");
});

test("selection copy memories reopen independently for YouTube, Bilibili and local tools", async () => {
  const data = {};
  globalThis.chrome = { storage: { local: {
    async get(keys) { return Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys) ? keys : [keys]).map(k => [k, data[k]])); },
    async set(values) { Object.assign(data, structuredClone(values)); }
  } } };
  try {
    await savePanelPreferences({ selectionCopyOriginal: false, selectionCopyTime: true }, "youtube");
    await savePanelPreferences({ selectionCopyNotes: true }, "local");
    assert.equal((await loadPanelPreferences("youtube")).selectionCopyOriginal, false);
    assert.equal((await loadPanelPreferences("youtube")).selectionCopyTime, true);
    assert.equal((await loadPanelPreferences("bilibili")).selectionCopyTime, false);
    assert.equal((await loadPanelPreferences("local")).selectionCopyNotes, true);
    assert.equal((await loadPanelPreferences("local")).selectionCopyOriginal, true);
  } finally { delete globalThis.chrome; }
});

test("hard punctuation includes closing corner quotes and missing spaces, without splitting initials or decimals", () => {
  const result = segmentEnglishCues([{ start: 0, end: 15,
    text: 'Why now?Today it works.「Really?」Yes!Next visit Dr.Smith and A.Jones in the U.S.A. for 3.14 dollars.' }]);
  assert.deepEqual(result.slice(0, 2).map(c => c.text), ["Why now?", "Today it works."]);
  assert.ok(result.some(c => c.text === "「Really?」"));
  assert.ok(result.some(c => c.text === "Yes!"));
  const text = result.map(c => c.text).join(" ");
  assert.match(text, /Dr\.Smith and A\.Jones/u); assert.match(text, /U\.S\.A\./u); assert.match(text, /3\.14/u);
});

const sampleTexts = [
  "and Leni Riefenstahl is to this day being taught at film schools.",
  "where are far-right artists now? Today the same", "reproduction of politicized art can be made at mass scale",
  "without the use of any artists whatsoever. The right-wing aesthetic project", "is to flood the zone with [__] in order to",
  "erode the intellectual foundations for resisting political cruelty. AI co-opts art",
  "and is perverting it, the ultimate weapon of aestheticization. The original",
  "artworks the AI models are trained on are being endlessly", "and endlessly reproduced, therefore softened,",
  "diluted until the substance of the original piece is completely rinsed out.",
  "Historical events, fascist ideologies,", "even war crimes or genocidal",
  "fantasies are being transformed into superficial aestheticized content."
];
const sampleTimes = [1566,1571,1575,1578,1583,1586,1591,1596,1600,1603,1610,1612,1614,1619];
const sampleCues = sampleTexts.map((text, i) => ({ id: i + 1, text, start: sampleTimes[i], end: sampleTimes[i + 1] }));

test("reported sample keeps hard sentence boundaries and mass scale / genocidal fantasies intact", () => {
  const cues = segmentEnglishCues(sampleCues);
  assert.ok(cues.some(c => c.text === "where are far-right artists now?"));
  assert.ok(cues.some(c => c.text.includes("mass scale")));
  assert.ok(cues.some(c => c.text.includes("genocidal fantasies")));
  for (const c of cues) assert.doesNotMatch(c.text, /[.?!]\s+\S/u);
  assert.equal(cues.map(c => c.text).join(" "), sampleTexts.join(" "));
  cues.forEach((c, i) => { assert.ok(c.end > c.start); if (i) assert.ok(c.start >= cues[i - 1].end); });
});

test("roll-up duplicates retain question marks supplied later by the source, without repeating text or delaying time", () => {
  for (const ending of ["now", "now,"]) {
    const source = [{start:0,end:2,text:`where are the artists ${ending}`},
      {start:.1,end:2.1,text:"where are the artists now?"},
      {start:2.1,end:4,text:"Today the same reproduction continues"}];
    const snapshot = structuredClone(source), result = segmentEnglishCues(source);
    assert.deepEqual(result.map(c => c.text), ["where are the artists now?", "Today the same reproduction continues"]);
    assert.ok(result[0].end <= 2); assert.equal(result[1].start, 2.1);
    assert.deepEqual(source, snapshot);
  }
});

test("overlapping suffix/prefix roll-up retains a period before the next sentence", () => {
  const source = [{start:0,end:2,text:"we do not need any artists whatsoever"},
    {start:1,end:3,text:"any artists whatsoever. The right-wing aesthetic project is growing"}];
  const result = segmentEnglishCues(source);
  assert.equal(result[0].text, "we do not need any artists whatsoever.");
  assert.equal(result[1].text, "The right-wing aesthetic project is growing");
  assert.equal(result.map(c => c.text).join(" "), "we do not need any artists whatsoever. The right-wing aesthetic project is growing");
});

test("a rolled-up sentence inside a longer block preserves later strong punctuation", () => {
  const result = segmentEnglishCues([{ start:0,end:1,text:"we all agree this works" },
    { start:.2,end:1.4,text:"well we all agree this works. Here is a new example" }]);
  assert.ok(result.some(c => c.text === "we all agree this works."));
  assert.ok(result.some(c => c.text === "Here is a new example"));
});
