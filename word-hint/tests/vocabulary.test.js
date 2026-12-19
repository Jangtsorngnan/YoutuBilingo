import { test } from "node:test";
import assert from "node:assert/strict";
import { addVocabularyEntry, deleteVocabularyEntry, vocabularyId } from "../shared/vocabulary.js";

test("同一个词不重复建条目，更新原句、释义和查询次数", () => {
  const first = addVocabularyEntry([], { word: "Rationality", sentence: "Use rationality.", explanation: "reason" }, 100);
  const second = addVocabularyEntry(first, { word: " rationality ", sentence: "I value rationality.", explanation: "clear thinking" }, 200);
  assert.equal(second.length, 1);
  assert.equal(second[0].firstSeen, 100);
  assert.equal(second[0].lastSeen, 200);
  assert.equal(second[0].lookups, 2);
  assert.equal(second[0].sentence, "I value rationality.");
  assert.equal(second[0].explanation, "clear thinking");
  assert.equal(vocabularyId("ＲＡＴＩＯＮＡＬＩＴＹ"), "rationality");
});

test("删除只影响所选词，空回复不覆盖已有解释", () => {
  let entries = addVocabularyEntry([], { word: "word", explanation: "meaning" }, 100);
  entries = addVocabularyEntry(entries, { word: "word", explanation: "" }, 200);
  entries = addVocabularyEntry(entries, { word: "another" }, 300);
  assert.equal(entries.find(entry => entry.id === "word").explanation, "meaning");
  assert.deepEqual(deleteVocabularyEntry(entries, "another").map(entry => entry.word), ["word"]);
});

test("长选区和较长回复不会被静默截断", () => {
  const word = "selected ".repeat(100).trim();
  const explanation = "answer ".repeat(2000).trim();
  const [entry] = addVocabularyEntry([], {word, explanation});
  assert.equal(entry.word, word);
  assert.equal(entry.explanation, explanation);
});
