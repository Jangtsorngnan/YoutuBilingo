import test from "node:test";
import assert from "node:assert/strict";
import { formatEditorTime, parseEditorTime, normalizeSubtitleOffset, shiftCueTimes } from "../shared/timing.js";

test('editor accepts video clock times, fractions, hours and optional total seconds',()=>{
  for (const [input,seconds] of [['20:10.15',1210.15],['1:02:03.005',3723.005],['80:10.5',4810.5],['0:05',5],['1210.15',1210.15]]) assert.equal(parseEditorTime(input),seconds);
  assert.equal(parseEditorTime(' '),null);
  for(const input of ['20:60','1:60:00','-1','abc','20:10.1234','1:2:3:4','Infinity']) assert.throws(()=>parseEditorTime(input),/时间格式/);
});
test('editor formats milliseconds without redundant zeros and carries rounded seconds correctly',()=>{
  assert.equal(formatEditorTime(1210.15),'20:10.15');assert.equal(formatEditorTime(3723.005),'1:02:03.005');
  assert.equal(formatEditorTime(60),'1:00');assert.equal(formatEditorTime(59.9999),'1:00');
  assert.equal(formatEditorTime(0),'0:00');assert.equal(formatEditorTime(null),'');
  for(const seconds of [0,0.001,59.999,60,1210.15,3723.005])assert.equal(parseEditorTime(formatEditorTime(seconds)),seconds);
});

test("subtitle timing offset advances or delays cues without changing text and ids", () => {
  const cues = [{ id: 1, start: 5.427, end: 8.306, text: "because of your brain" }];
  assert.deepEqual(shiftCueTimes(cues, -0.8), [
    { id: 1, start: 4.627, end: 7.506, text: "because of your brain" }
  ]);
  assert.equal(cues[0].start, 5.427);
  assert.equal(shiftCueTimes(cues, 0.2)[0].start, 5.627);
});

test("offset is bounded and never makes cue time negative", () => {
  assert.equal(normalizeSubtitleOffset(-10), -5);
  assert.equal(normalizeSubtitleOffset("bad"), 0);
  const [cue] = shiftCueTimes([{ id: 1, start: 0.3, end: 0.8, text: "Hello" }], -1);
  assert.equal(cue.start, 0);
  assert.ok(cue.end > cue.start);
});
