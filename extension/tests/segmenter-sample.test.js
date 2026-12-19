import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseJson3, parseTimedText, buildVtt, buildJson3 } from "../shared/captions.js";
import { segmentEnglishCues } from "../shared/segmenter.js";

// User-provided exports, not untouched YouTube responses. Some blocks have
// timestamps, others have cue timing only. Keep both representations as given.
const json = parseJson3(readFileSync(new URL("fixtures/slow-reading.json", import.meta.url), "utf8"));
const vtt = parseTimedText(readFileSync(new URL("fixtures/slow-reading.vtt", import.meta.url), "utf8"));

test("slow-reading VTT and JSON3 preserve the same complete text and segmentation", () => {
  assert.equal(json.length, 145);
  const results = [vtt, json].map(source => {
    const snapshot = structuredClone(source);
    const result = segmentEnglishCues(source);
    assert.deepEqual(source, snapshot);
    assert.equal(result.map(cue => cue.text).join(" "), source.map(cue => cue.text).join(" "));
    assert.equal(result.reduce((count, cue) => count + cue.text.split(/\s+/u).length, 0), 1504);
    result.forEach((cue, index) => {
      assert.ok(cue.start >= 0 && cue.end > cue.start);
      if (index) assert.ok(cue.start > result[index - 1].start);
      if (index + 1 < result.length) assert.ok(cue.end <= result[index + 1].start);
    });
    // Reconstruction has no semantic model: verify source bounds, not obsolete rule cuts.
    assert.equal(result[0].start,source[0].start);
    assert.ok(result.at(-1).end<=source.at(-1).end);
    for (const parsed of [parseTimedText(buildVtt(result, {}, "original")), parseJson3(buildJson3(result, {}, "original"))]) {
      assert.deepEqual(parsed.map(cue => cue.text), result.map(cue => cue.text));
    }
    return result;
  });
  assert.deepEqual(results[0], results[1]);
});
