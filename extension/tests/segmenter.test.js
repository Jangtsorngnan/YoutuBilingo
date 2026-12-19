import test from "node:test";
import assert from "node:assert/strict";
import { buildSrt, parseJson3 } from "../shared/captions.js";
import { segmentEnglishCues } from "../shared/segmenter.js";

function timedCue(start, end, text) {
  const words = [...text.matchAll(/\S+/gu)];
  return { start, end, text, wordSpans: words.map((match) => ({
    text: match[0],
    start: start + (end - start) * match.index / text.length,
    end: start + (end - start) * (match.index + match[0].length) / text.length
  })) };
}

test("English punctuation groups short commas and cuts sentences", () => {
  const source = [
    timedCue(0, 1, "Well, I think"),
    timedCue(1, 2, "this works, but maybe"),
    timedCue(2, 3, "not yet. Really?")
  ];
  const result = segmentEnglishCues(source);
  assert.deepEqual(result.map((cue) => cue.text), [
    "Well, I think this works, but maybe not yet.", "Really?"
  ]);
  assert.ok(result.every((cue) => cue.end > cue.start));
  assert.deepEqual(result.map((cue) => cue.id), [1, 2]);
  assert.deepEqual(segmentEnglishCues([{ start: 0, end: 2, text: "Oh no? Please continue." }]).map((cue) => cue.text), [
    "Oh no?", "Please continue."
  ]);
});





test("word-level JSON3 offsets survive parsing and drive split times", () => {
  const source = parseJson3({ events: [{
    tStartMs: 1000, dDurationMs: 3000,
    segs: [
      { utf8: "One ", tOffsetMs: 0 },
      { utf8: "two ", tOffsetMs: 500 },
      { utf8: "three. ", tOffsetMs: 1000 },
      { utf8: "Four?", tOffsetMs: 2000 }
    ]
  }] });
  assert.equal(source[0].wordSpans.length, 4);
  const result = segmentEnglishCues(source);
  assert.deepEqual(result.map((cue) => cue.text), ["One two three.", "Four?"]);
  assert.equal(result[0].start, 1);
  assert.equal(result[1].start, 3);
});

test("JSON3 punctuation survives conversion, segmentation, and SRT export", () => {
  const source = parseJson3({ events: [{
    tStartMs: 1000, dDurationMs: 3000,
    segs: [
      { utf8: "Japan isn't perfect. ", tOffsetMs: 0 },
      { utf8: "But why? ", tOffsetMs: 1000 },
      { utf8: "Well, listen!", tOffsetMs: 2000 }
    ]
  }] });
  const result = segmentEnglishCues(source);
  const exported = buildSrt(result, {}, "original");
  assert.match(exported, /perfect\./);
  assert.match(exported, /why\?/);
  assert.match(exported, /Well,/);
  assert.match(exported, /listen!/);
});

test("JSON3 sentence inside a multiword block uses explicitly estimated timing", () => {
  const source = parseJson3({ events: [{
    tStartMs: 1000, dDurationMs: 3000,
    segs: [
      { utf8: "First sentence. Second ", tOffsetMs: 0 },
      { utf8: "sentence.", tOffsetMs: 1700 }
    ]
  }] });
  const result = segmentEnglishCues(source);
  assert.deepEqual(result.map((cue) => cue.text), ["First sentence.", "Second sentence."]);
  assert.equal(result[0].start, 1);
  assert.ok(result[1].start > 1 && result[1].start < 2.7);
  assert.ok(result.every(cue => cue.wordSpans?.length));
  assert.ok(result[0].wordSpans.every(word=>word.estimated));
  assert.equal(result[1].wordSpans.at(-1).start,2.7);
  assert.ok(!result[1].wordSpans.at(-1).estimated);
});





test("plausibly spoken repetition is kept", () => {
  const result = segmentEnglishCues([
    { start: 0, end: 2, text: "I do not I do not agree." }
  ]);
  assert.equal(result.map((cue) => cue.text).join(" "), "I do not I do not agree.");
});



test("short tails are not left behind by the word limit", () => {
  assert.equal(segmentEnglishCues([{ start: 0, end: 20, text: "Two words" }]).length, 1);
  const text = Array.from({ length: 14 }, (_, index) => `word${index + 1}`).join(" ");
  assert.deepEqual(segmentEnglishCues([timedCue(0, 5, text)]).map((cue) => cue.text.split(" ").length), [14]);
});







test("ordinary adjacent speech preserves repeated sentences and shared boundary words", () => {
  const repeated = segmentEnglishCues([
    { start: 0, end: 2, text: "I really like this." },
    { start: 2, end: 4, text: "I really like this." }
  ]);
  assert.deepEqual(repeated.map(cue => cue.text), ["I really like this.", "I really like this."]);
  const shared = segmentEnglishCues([
    { start: 0, end: 2, text: "I love you" },
    { start: 2, end: 4, text: "you are wonderful." }
  ]);
  assert.equal(shared.map(cue => cue.text).join(" "), "I love you you are wonderful.");
});



test("sentence punctuation with closing quotes remains a hard boundary", () => {
  const result = segmentEnglishCues([{ start: 0, end: 4, text: 'He said "go." Then we left.' }]);
  assert.deepEqual(result.map(cue => cue.text), ['He said "go."', 'Then we left.']);
});

test("sentence and pause boundaries are never undone by short-segment merging", () => {
  const result = segmentEnglishCues([
    { start: 0, end: 1, text: "Go." },
    { start: 1, end: 2, text: "And wait." },
    { start: 4, end: 5, text: "Then" },
    { start: 5, end: 6, text: "leave." }
  ]);
  assert.deepEqual(result.map(cue => cue.text), ["Go.", "And wait.", "Then leave."]);
  assert.equal(result[1].end, 2);
});

test("segmentation keeps subtitle end times instead of extending them to the next sentence", () => {
  const result = segmentEnglishCues([
    { start: 0, end: 1, text: "This sentence ends." },
    { start: 1.7, end: 2.7, text: "The next sentence starts." },
    { start: 8, end: 9, text: "The last sentence ends." }
  ]);
  assert.deepEqual(result.map(cue => [cue.start, cue.end]), [[0, 1], [1.7, 2.7], [8, 9]]);
});

test("explicit word-level silence inside a cue is a hard boundary even for short fragments", () => {
  const result = segmentEnglishCues([{ start: 0, end: 5, text: "wait then continue",
    wordSpans: [
      { text: "wait", start: 0, end: 0.5 },
      { text: "then", start: 3, end: 3.5 },
      { text: "continue", start: 3.5, end: 5 }
    ] }]);
  assert.deepEqual(result.map(cue => cue.text), ["wait", "then continue"]);
  assert.equal(result[0].end, 0.5);
  assert.equal(result[1].start, 3);
});

test("genuine single-word onsets do not invent a speech-end or pause", () => {
  const result = segmentEnglishCues(parseJson3({ events: [{ tStartMs: 0, dDurationMs: 5000,
    segs: [{ utf8: "wait ", tOffsetMs: 0 }, { utf8: "then ", tOffsetMs: 3000 },
      { utf8: "continue", tOffsetMs: 3500 }] }] }));
  assert.deepEqual(result.map(cue => cue.text), ["wait then continue"]);
  assert.equal(result[0].start, 0);
});

test("period boundaries cannot be undone by merging one-word or connector-led sentences", () => {
  for (const cue of [
    { start: 0, end: 2, text: "Stop. And go. Yes. Then wait." },
    timedCue(0, 2, "Stop. And go. Yes. Then wait.")
  ]) {
    assert.deepEqual(segmentEnglishCues([cue]).map(item => item.text),
      ["Stop.", "And go.", "Yes.", "Then wait."]);
  }
  const source = parseJson3({ events: [{ tStartMs: 0, dDurationMs: 4000,
    segs: [{ utf8: "Stop. And go. ", tOffsetMs: 0 }, { utf8: "Yes. Then wait.", tOffsetMs: 2000 }] }] });
  assert.deepEqual(segmentEnglishCues(source).map(item => item.text),
    ["Stop.", "And go.", "Yes.", "Then wait."]);
});



test("embedded pronoun-be clauses remain with their conjunction or complement verb", () => {
  for (const phrase of ["because it is", "that he was", "think she is", "whether they are"]) {
    const text = `we have discussed the entire project today ${phrase} ready to begin the next stage`;
    const result = segmentEnglishCues([{ start: 0, end: 8, text }]);
    assert.ok(result.some(cue => cue.text.includes(phrase)), phrase);
    assert.equal(result.map(cue => cue.text).join(" "), text);
  }
});

test("unpunctuated text keeps modifiers, auxiliaries and fixed comparisons with their heads", () => {
  for (const phrase of ["a big impact", "my own pocket", "i typically read", "you can find",
    "as little time as possible", "more and more people", "Dark Ages", "voice and tongue"]) {
    const text = `we have discussed this topic at great length today ${phrase} and then we should continue the discussion tomorrow`;
    const result = segmentEnglishCues([{ start: 0, end: 12, text }]);
    assert.ok(result.some(cue => cue.text.includes(phrase)), phrase);
    assert.equal(result.map(cue => cue.text).join(" "), text);
    assert.ok(result.every(cue => cue.end > cue.start));
  }
});

test("period priority survives grammatical protections, abbreviations and decimal values", () => {
  const text = "Dr. Smith is ready. It is 3.14 today. And we are done.";
  assert.deepEqual(segmentEnglishCues([{ start: 0, end: 8, text }]).map(cue => cue.text),
    ["Dr. Smith is ready.", "It is 3.14 today.", "And we are done."]);
});





test("speaker switch markers start a new segment and stay with the new speaker", () => {
  for (const mark of ["<<", ">>"]) {
    const source = [{ start: 0, end: 4, text: `I agree with this ${mark} But she disagrees with that` }];
    assert.deepEqual(segmentEnglishCues(source).map(item => item.text), [
      "I agree with this", ">> But she disagrees with that"
    ]);
  }
  assert.deepEqual(segmentEnglishCues([
    { start: 0, end: 1, text: "I agree" }, { start: 1, end: 1.2, text: ">>" },
    { start: 1.2, end: 2, text: "I disagree" }
  ]).map(item => item.text), ["I agree", ">> I disagree"]);
});



test("complement infinitives, auxiliaries, participle modifiers and tight coordination stay intact", () => {
  for (const phrase of ["want to learn", "decided to study", "trying to explain", "a way to learn", "harder to learn",
    "was working", "has finished", "the detailed report", "the complicated system",
    "reading and writing", "salt and pepper", "between teachers and students", "both reading and writing"]) {
    const text = `we discussed this topic in detail today ${phrase} and then we continued our work together`;
    const result = segmentEnglishCues([{ start: 0, end: 12, text }]);
    assert.ok(result.some(cue => cue.text.includes(phrase)), phrase);
    assert.equal(result.map(cue => cue.text).join(" "), text);
  }
});


