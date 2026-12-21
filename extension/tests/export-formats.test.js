import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSrt, buildVtt, buildJson3, parseJson3, parseTimedText, alignPartialTimedTranslations } from '../shared/captions.js';
import { shiftCueTimes } from '../shared/timing.js';

const cues = [{
  id: 1, start: 1.25, end: 3.5, text: 'Hello world',
  wordSpans: [
    { text: 'Hello', start: 1.25, end: 2.0 },
    { text: 'world', start: 2.0, end: 3.5 }
  ]
}, { id: 2, start: 4, end: 5, text: 'Next line' }];

test('all timed export formats skip invalid intervals consistently', () => {
  const sample = [
    {id:1,start:undefined,end:2,text:'Missing start'},
    {id:2,start:2,end:NaN,text:'Invalid end'},
    {id:3,start:3,end:3,text:'Zero duration'},
    {id:4,start:5,end:4,text:'Reversed'},
    {id:5,start:6,end:7,text:'Valid'}
  ];
  const srt = buildSrt(sample, {}, 'original');
  assert.match(srt, /^1\n00:00:06,000 --> 00:00:07,000\nValid/u);
  assert.equal(parseTimedText(srt).length, 1);
  assert.equal(parseTimedText(buildVtt(sample, {}, 'original')).length, 1);
  assert.equal(parseJson3(buildJson3(sample, {}, 'original')).length, 1);
});

test('original VTT and JSON3 preserve available word timing and round trip', () => {
  const vtt = buildVtt(cues, {}, 'original');
  assert.match(vtt, /WEBVTT/);
  assert.match(vtt, /<00:00:02\.000>/);
  assert.deepEqual(parseTimedText(vtt).map(c => c.text), ['Hello world', 'Next line']);
  const json = buildJson3(cues, {}, 'original');
  assert.equal(JSON.parse(json).events[0].segs[1].tOffsetMs, 750);
  assert.deepEqual(parseJson3(json).map(c => c.text), ['Hello world', 'Next line']);
  assert.equal(parseJson3(json)[0].wordSpans[1].start, 2);
});

test('translated formats retain cue boundaries without inventing word timing', () => {
  const translated = { 1: '你好世界' };
  const vtt = buildVtt(cues, translated, 'translation');
  assert.equal(parseTimedText(vtt).length, 1);
  assert.doesNotMatch(vtt, /<00:00:02\.000>/);
  const json = JSON.parse(buildJson3(cues, translated, 'translation'));
  assert.deepEqual(json.events[0].segs, [{ utf8: '你好世界' }]);
  assert.equal(json.events.length, 1);
  const bilingual = parseTimedText(buildVtt(cues, translated, 'bilingual'));
  assert.equal(bilingual[0].text, 'Hello world\n你好世界');
  assert.equal(bilingual[1].text, 'Next line');
});

test('time offset moves cue and word timestamps together', () => {
  const shifted = shiftCueTimes(cues, -0.2);
  const json = JSON.parse(buildJson3(shifted, {}, 'original'));
  assert.equal(json.events[0].tStartMs, 1050);
  assert.equal(json.events[0].segs[1].tOffsetMs, 750);
});

test('edited original falls back to cue timing instead of stale word timing', () => {
  const edited = [{...cues[0], text:'Hello again'}];
  const json = JSON.parse(buildJson3(edited, {}, 'original'));
  assert.deepEqual(json.events[0].segs, [{ utf8:'Hello again' }]);
  assert.doesNotMatch(buildVtt(edited, {}, 'original'), /<00:00:02\.000>/);
});

test('partial timed translation prefers exact starts and never guesses duplicate or tied targets', () => {
  const source = [0, .25, .5, 1.25, 2.5, 2.5, 4].map((start, id) => ({ id, start }));
  const rows = [
    { start: .25, text: '站台换到了北侧' },
    { start: .5, text: '等下一班车' },
    { start: .51, text: '不要覆盖精确匹配' },
    { start: 1.4, text: '这是唯一的近邻' },
    { start: .125, text: '刚好夹在中间' },
    { start: 2.5, text: '多个源字幕同一时刻' },
    { start: 6, text: '没有邻近原文' },
  ];
  for (const input of [rows, [...rows].reverse()]) {
    const result=alignPartialTimedTranslations(source,input);
    assert.deepEqual(Object.fromEntries(result.mapped),{1:'站台换到了北侧',2:'等下一班车',3:'这是唯一的近邻'});
    assert.equal(result.unmatched,4);
  }
  const collided=alignPartialTimedTranslations(source,[{start:3.9,text:'较早的一条'},{start:4.1,text:'较晚的一条'}]);
  assert.equal(collided.mapped.size,0);
  assert.equal(collided.unmatched,2);
});
