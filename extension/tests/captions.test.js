import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPlainText, buildSrt, json3ToVtt, parseJson3, parseNumberedTranslation,
  parsePlainText, parseTimedText
} from "../shared/captions.js";

test("SRT import keeps times and multiline text", () => {
  const cues = parseTimedText("1\r\n00:00:01,250 --> 00:00:03,500\r\nHello\r\nworld\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\nNext\r\n");
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], { id: 1, start: 1.25, end: 3.5, text: "Hello\nworld" });
  assert.equal(cues[1].start, 4);
});

test("VTT and YouTube JSON3 captions are read", () => {
  const vtt = parseTimedText("WEBVTT\n\n00:00:01.000 --> 00:00:02.000 align:start\n<c>Hello</c>\n");
  assert.equal(vtt[0].text, "Hello");
  const json3 = parseJson3({ events: [
    { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "Hello" }, { utf8: " world" }] },
    { tStartMs: 3000, dDurationMs: 1000, segs: [{ utf8: "Next" }] }
  ] });
  assert.equal(json3[0].text, "Hello world");
  assert.equal(json3[0].end, 3);
  assert.equal(json3[0].wordSpans, undefined);
});

test("VTT inline word timestamps survive cleaning", () => {
  const cues = parseTimedText("WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<c>Hello</c> <00:00:02.000><c>world.</c>\n");
  assert.equal(cues[0].text, "Hello world.");
  assert.equal(cues[0].wordSpans.length, 2);
  assert.equal(cues[0].wordSpans[0].start, 1);
  assert.equal(cues[0].wordSpans[1].start, 2);
});

test("JSON3 does not mistake repeated offsets for word timing", () => {
  const cues = parseJson3({ events: [{
    tStartMs: 1000, dDurationMs: 2000,
    segs: [{ utf8: "Hello ", tOffsetMs: 0 }, { utf8: "world.", tOffsetMs: 0 }]
  }] });
  assert.equal(cues[0].wordSpans, undefined);
});

test("JSON3 converts millisecond offsets to VTT without losing valid partial offsets", () => {
  const input = { events: [{
    tStartMs: 1234, dDurationMs: 3000,
    segs: [
      { utf8: "We can ", tOffsetMs: 0 },
      { utf8: "start ", tOffsetMs: 567 },
      { utf8: "right ", tOffsetMs: null },
      { utf8: "now.", tOffsetMs: 1456 }
    ]
  }] };
  const vtt = json3ToVtt(input);
  assert.match(vtt, /00:00:01\.234 --> 00:00:04\.234/);
  assert.match(vtt, /We can <00:00:01\.801>start right <00:00:02\.690>now\./);
  const cues = parseJson3(input);
  assert.deepEqual(cues[0].wordSpans.map((word) => word.start), [1.234, 1.234, 1.801, 1.801, 2.69]);
  assert.deepEqual(cues[0].wordSpans.map((word) => word.blockIndex), [0, 0, 1, 1, 2]);
});

test("JSON3 without offsets keeps the cue start and end", () => {
  const vtt = json3ToVtt({ events: [
    { tStartMs: null, dDurationMs: 500, segs: [{ utf8: "skip" }] },
    { tStartMs: 1234, dDurationMs: 1000, segs: [{ utf8: "First. Second." }] }
  ] });
  assert.doesNotMatch(vtt, /skip/);
  const cues = parseTimedText(vtt);
  assert.deepEqual([cues[0].start, cues[0].end, cues[0].wordSpans], [1.234, 2.234, undefined]);
});

test("plain text has no invented time axis", () => {
  const cues = parsePlainText("Hello\nWorld");
  assert.equal(cues[0].start, null);
  assert.equal(cues[0].end, null);
  assert.equal(buildPlainText(cues, {}, "original"), "Hello\nWorld");
  assert.equal(buildSrt(cues, {}, "original"), "");
});

test("SRT and pure text exports keep bilingual order", () => {
  const cues = parseTimedText("1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:02,000 --> 00:00:03,000\nWorld\n");
  const translations = { 1: "你好", 2: "世界" };
  assert.equal(buildPlainText(cues, translations, "bilingual"), "Hello\n你好\nWorld\n世界");
  assert.match(buildSrt(cues, translations, "bilingual"), /00:00:01,000 --> 00:00:02,000\nHello\n你好/);
  const layout = { cues, ranges: { 1: 2 } };
  const merged = { 1: "合写", 2: "合写" };
  assert.equal(buildPlainText(cues, merged, "translation", false, {}, layout), "合写");
  assert.equal(buildPlainText(cues, merged, "bilingual", false, {}, layout), "Hello\n合写\nWorld");
  assert.equal(buildPlainText(cues.slice(1), merged, "translation", true, {2:"注"}, layout), "[0:02] 合写\n[备注] 注");
  assert.equal(buildPlainText(cues, merged, "translation"), "合写\n合写");
});

test("numbered translation parser rejects missing and out-of-range ids", () => {
  const result = parseNumberedTranslation("1: 你好\n3: 世界\n9: extra", 3);
  assert.equal(result.get(1), "你好");
  assert.equal(result.has(2), false);
  assert.equal(result.get(3), "世界");
  assert.equal(result.has(9), false);
});
