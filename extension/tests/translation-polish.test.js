import {editProjectCue} from "../shared/local-project.js";
import {TASK_RULES} from "../shared/workflow.js";
import test from "node:test";
import assert from "node:assert/strict";
import { buildTranslatedBatches, parseManualResponses, manualBatchMarker, translationChangeSummary } from "../shared/manual-batches.js";
import {normalizeSettings} from "../shared/settings.js";
import { normalizeProject } from "../shared/local-project.js";
import { translationOriginCounts } from "../shared/translation-origin.js";

const cues = [{ id: 2, text: "One" }, { id: 5, text: "Two" }, { id: 6, text: "Three" }, { id: 9, text: "Four" }, { id: 12, text: "Five" }];
const batches = [[0, 1], [2, 3], [4]];

test("all translated text keeps existing batch markers and local numbers, including empty completed entries", () => {
  const text = buildTranslatedBatches("video", cues, batches, { 2: "一", 5: "", 9: "四", 12: "五" });
  assert.match(text, /\[1,1,"一"\]\n\[2,2,""\]/u);
  assert.deepEqual(text.split("\n\n")[1].split("\n").map(line=>JSON.parse(line)),[{batch:manualBatchMarker("video",cues,batches[1],1,3)},[2,2,"四"]]);
  const result = parseManualResponses(text, "video", cues, batches);
  assert.deepEqual([...result.mapped], [[2, "一"], [5, ""], [9, "四"], [12, "五"]]);
  assert.equal(result.batchCount, 3);
  assert.equal(result.corrections.size, 0);
});

test("selection preserves local numbers and supports replies from batches in any order", () => {
  const translations = { 2: "一", 5: "二", 6: "三", 9: "四", 12: "五" };
  const text = buildTranslatedBatches("video", cues, batches, translations, [5, 12]);
  assert.match(text, /\[2,2,"二"\]/u); assert.doesNotMatch(text, /\[1,1,"一"\]|三|四/u);
  const reverse = text.split("\n\n").reverse().join("\n\n");
  assert.deepEqual([...parseManualResponses(reverse, "video", cues, batches).mapped], [[12, "五"], [5, "二"]]);
});

test("multi-batch import rejects wrong videos while accepting repeated batches", () => {
  const text = buildTranslatedBatches("video", cues, batches, { 2: "一", 9: "四" });
  assert.throws(() => parseManualResponses(text, "other", cues, batches), /不符/u);
  const first = text.split("\n\n")[0];
  assert.deepEqual([...parseManualResponses(`${first}\n\n${first}`, "video", cues, batches).mapped], [[2,"一"]]);
});



test("import changes use strict text equality and distinguish missing entries from completed blanks", () => {
  const existing = { 1: "相同", 2: "改前", 3: "", 4: "空格 " };
  const incoming = new Map([[1, "相同"], [2, "改后"], [3, ""], [4, "空格"], [5, ""]]);
  assert.equal(translationChangeSummary(existing, incoming), "修改 2 条、未变 2 条、新增 1 条");
  assert.equal(translationChangeSummary(existing, new Map([[1, "相同"], [3, ""]])), "修改 0 条、未变 2 条、新增 0 条");
});

test("local project keeps only the latest before/after text while counting repeated edits once", () => {
  const cue = { id: 1, start: 0, end: 2, text: "Hello" };
  const first = normalizeProject({ cues: [cue], translations: { 1: "你好" },
    versions: [{ id: "default", name: "默认译文", translations: { 1: "你好" } }], activeVersionId: "default" });
  const second = editProjectCue(first,1,{translation:"您好"});
  assert.equal(second.translationOriginals[1], "你好");
  const third = editProjectCue(second,1,{translation:"你好"});
  assert.equal(third.translationOriginals[1], "您好");
  assert.deepEqual(translationOriginCounts(third.translations, third.translationOriginals), { native: 0, modified: 1 });
});





