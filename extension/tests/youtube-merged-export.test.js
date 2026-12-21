import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { buildAss } from "../shared/ass-export.js";
import { buildSrt, buildVtt, buildJson3, coalesceMergedTranslationCues, parseTimedText, parseJson3 } from "../shared/captions.js";
import { expandTranslationRanges, restoreTranslation, saveTranslation, updateTranslationRanges } from "../shared/translation-record.js";
import { prepareMergedSubtitleImport } from "../shared/merged-subtitle-import.js";
import { manualBatchMarker, parseManualResponses } from "../shared/manual-batches.js";

const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
const exportCode = source.slice(source.indexOf("function exportContent()"), source.indexOf("function exportNotice()"));
const cues = [101, 205, 306, 420, 591].map((id, i) => ({ id, start: i * 2, end: i * 2 + 2, text: `Original ${i + 1}` }));
const settings = { style: { backgroundEnabled: false } };
function importAndReload(site) {
  const key = "fixture", batch = [cues.map((_, i) => i)];
  const marker = manualBatchMarker(key, cues, batch[0], 0, 1);
  const result = parseManualResponses(`批次标识: ${marker}\n译文：\n[1-2] 我们先走了，然后再联系。\n[3] 单独一句。\n[4-5] 这里没有任何合适的断点所以保留整段`, key, cues, batch);
  if (site === "youtube") prepareMergedSubtitleImport(result, cues, {}, {});
  const saved = saveTranslation(restoreTranslation(), {
    translations: Object.fromEntries(result.mapped),
    translationRanges: updateTranslationRanges({}, cues, result.mapped.keys(), result.translationRanges),
    mergedSplitBackups: result.splitBackups,
  });
  return restoreTranslation(JSON.parse(JSON.stringify(saved)));
}
function exportFixture({ site = "youtube", localMode = false, format = "srt", language = "translation", selected = cues, record = importAndReload(site) } = {}) {
  const controls = { "export-language": { value: language }, "export-format": { value: format }, "export-include-notes": { checked: false } };
  const env = { window: {}, document: {}, localMode, state: { ...record, site, cues, settings, notes: {} }, $: id => controls[id],
    selectedCues: () => selected,
    displayTranslations: () => expandTranslationRanges(cues, record.translations, record.translationRanges),
    buildSrt, buildVtt, buildJson3, buildAss, coalesceMergedTranslationCues,
    assTextMeasurer: () => text => text.length * 8 };
  for (const file of ["learning-mode.js", "overlay-renderer.js"])
    vm.runInNewContext(readFileSync(new URL("../" + file, import.meta.url), "utf8"), env);
  vm.runInNewContext(exportCode, env);
  return env.exportContent();
}
const fragments = rows => rows.map(({ start, end, text }) => [start, end, text]);
const first = "我们先走了，", second = "然后再联系", fallback = "这里没有任何合适的断点所以保留整段";
const expected = [[0, 2, first], [2, 4, second], [4, 6, "单独一句"], [6, 10, fallback]];
test("YouTube manual import saves and reloads split and held ranges; translation-only timed export coalesces the held range", () => {
  for (const format of ["srt", "vtt", "json3"]) {
    const output = exportFixture({ format });
    assert.deepEqual(fragments(format === "json3" ? parseJson3(output) : parseTimedText(output)), expected, format);
  }
  const ass = exportFixture({ format: "ass" });
  assert.match(ass, /0:00:00\.00,0:00:02\.00,Translation,[^\n]*我们先走了，/u);
  assert.match(ass, /0:00:02\.00,0:00:04\.00,Translation,[^\n]*然后再联系/u);
});
test("YouTube bilingual and Bilibili/local output retain existing cues and boundaries", () => {
  const bilingual = parseTimedText(exportFixture({ language: "bilingual" }));
  assert.deepEqual(bilingual.map(row => [row.start, row.end]), cues.map(cue => [cue.start, cue.end]));
  assert.deepEqual(bilingual.map(row => row.text.split("\n")[0]), cues.map(cue => cue.text));
  assert.ok(bilingual[3].text.endsWith(fallback) && bilingual[4].text.endsWith(fallback));
  for (const opts of [{ site: "bilibili" }, { site: "youtube", localMode: true }]) {
    const record = importAndReload(opts.site === "bilibili" ? "bilibili" : "local");
    assert.deepEqual(record.translationRanges, { 101: 205, 420: 591 });
    const raw = exportFixture({ ...opts, record });
    assert.deepEqual(parseTimedText(raw).map(row => [row.start, row.end]), cues.map(cue => [cue.start, cue.end]));
  }
});
test("YouTube translation export cannot bridge a time gap or change a partial selection", () => {
  const gap = cues.map(cue => cue.id === 591 ? { ...cue, start: 9 } : cue);
  assert.deepEqual(fragments(parseTimedText(exportFixture({ selected: gap }))).slice(-2), [[6, 8, fallback], [9, 10, fallback]]);
  assert.deepEqual(fragments(parseTimedText(exportFixture({ selected: [cues[4]] }))), [[8, 10, fallback]]);
});
