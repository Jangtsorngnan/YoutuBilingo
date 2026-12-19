import test from "node:test";
import assert from "node:assert/strict";
import { captionSourcePenalty, chooseCaptionSource } from "../shared/caption-source.js";
import { parseTimedText } from "../shared/captions.js";

const badVtt = `WEBVTT

00:00:01.000 --> 00:00:01.100
We are learning a language We are learning a language

00:00:01.100 --> 00:00:01.200
We are learning a language We are learning a language
`;
const cleanVtt = `WEBVTT

00:00:01.000 --> 00:00:03.000
We are <00:00:02.000>learning a language.
`;
const cleanJson3 = JSON.stringify({ events: [{
  tStartMs: 1000, dDurationMs: 2000,
  segs: [{ utf8: "We are ", tOffsetMs: 0 }, { utf8: "learning a language.", tOffsetMs: 900 }]
}] });

test("obviously duplicated rapid VTT loses to clean JSON3", () => {
  const selected = chooseCaptionSource([
    { format: "vtt", text: badVtt }, { format: "json3", text: cleanJson3 }
  ], "asr");
  assert.equal(selected.format, "json3");
  assert.ok(captionSourcePenalty(parseTimedText(badVtt)) > selected.penalty);
});

test("JSON3 is preferred when both source formats are readable", () => {
  const selected = chooseCaptionSource([
    { format: "vtt", text: cleanVtt }, { format: "json3", text: cleanJson3 }
  ], "manual");
  assert.equal(selected.format, "json3");
});

test("broken format is skipped without discarding the other track", () => {
  assert.equal(chooseCaptionSource([
    { format: "json3", text: "{" }, { format: "vtt", text: cleanVtt }
  ], "asr").format, "vtt");
});

test("valid JSON3 remains the primary subtitle source", () => {
  const full = `WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nWe are learning a language.\n\n00:01:00.000 --> 00:01:03.000\nNow we can continue.\n`;
  const short = JSON.stringify({ events: [{
    tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "We are learning a language." }]
  }] });
  assert.equal(chooseCaptionSource([
    { format: "vtt", text: full }, { format: "json3", text: short }
  ], "asr").format, "json3");
});
