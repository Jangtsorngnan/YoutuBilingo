import test from 'node:test';
import assert from 'node:assert/strict';
import {segmentEnglishCues,sentenceBoundaryViolations,flattenWords,reconstructWordSegments,prepareWordStream} from '../shared/segmenter.js';
import {parseJson3,parseTimedText,buildVtt} from '../shared/captions.js';

const reported = [
  'and it is helpful to separate these. Ideology is an important',
  'concept for social critique. The question "ideology" seeks to answer',
  'is why people seemingly opted not to act in their best interests.',
  "If we're free, why do we act like we aren't? The reason is school.",
  'School is lauded as this necessary, productive time of personal growth',
  'and development. You are not only learning to read, write,'
];
test('reported ideology passage keeps every sentence end through JSON3, VTT and shared segmentation',()=>{
  const json={events:reported.map((text,i)=>({tStartMs:55000+i*5000,dDurationMs:5000,segs:[{utf8:text}]}))};
  const raw=parseJson3(json);
  for(const cues of [raw,parseTimedText(buildVtt(raw,{},'original'))]){
    const untouched=structuredClone(cues);
    const result=segmentEnglishCues(cues);
    assert.deepEqual(sentenceBoundaryViolations(result),[]);
    assert.equal(result.map(c=>c.text).join(' '),reported.join(' '));
    assert.ok(result.some(c=>c.text.endsWith('these.')));
    assert.ok(result.some(c=>c.text==='The reason is school.'));
    assert.ok(result.some(c=>c.text.endsWith('development.')));
    assert.deepEqual(cues,untouched);
    for(let i=1;i<result.length;i++)assert.ok(result[i].start>=result[i-1].end);
  }
});

test('missing spaces and closing quotes cannot hide sentence ends, domains and decimals stay intact',()=>{
  const text='It works.next comes this. "Keep going."then stop! Visit example.com. The value is 3.14.';
  const result=segmentEnglishCues([{start:0,end:15,text}]);
  assert.deepEqual(result.map(c=>c.text),['It works.','next comes this.','"Keep going."','then stop!','Visit example.com.','The value is 3.14.']);
});
test('saved broken layouts can be diagnosed without renumbering or silently replacing them',()=>{
  const cues=reported.map((text,i)=>({id:10+i,text,start:i*5,end:i*5+5}));
  const before=structuredClone(cues);
  assert.deepEqual(sentenceBoundaryViolations(cues).map(c=>c.id),[10,11,13,15]);
  assert.deepEqual(cues,before);
});

test('adjacent word anchors are not shortened into a blank or made unreliable for KTV',()=>{
 const stream={words:[{text:'One.',start:0,end:1},{text:'Two.',start:1,end:2}],locked:[1,2]};
 const result=reconstructWordSegments(stream,[1,2]);
 assert.equal(result[0].end,result[1].start);
 assert.equal(result[0].wordSpans[0].end,result[0].end);
});
test('roll-up prefix removal keeps existing estimated word positions instead of restarting at cue onset',()=>{
 const previous={start:0,end:2,text:'the first sentence ends'};
 const next={start:1,end:5,text:'the first sentence ends and new words appear now.'};
 const alone=flattenWords([next]),combined=flattenWords([previous,next]);
 const expected=alone.filter(w=>['and','new','words','appear','now.'].includes(w.text));
 const actual=combined.slice(-expected.length);
 assert.deepEqual(actual.map(w=>[w.text,w.start,w.end]),expected.map(w=>[w.text,w.start,w.end]));
});
test('real speech gaps survive without extending the preceding subtitle',()=>{
 const result=reconstructWordSegments({words:[{text:'Wait.',start:0,end:1},{text:'Continue.',start:1.7,end:2.7}],locked:[1,2]},[1,2]);
 assert.deepEqual(result.map(c=>[c.start,c.end]),[[0,1],[1.7,2.7]]);
});

test('coincident and out-of-order source timestamps retain every sentence and get usable timing',()=>{
 const stream={words:[{text:'First.',start:1,end:2},{text:'Second.',start:1,end:3},
  {text:'Third.',start:4,end:5},{text:'Fourth.',start:3.5,end:4.5},{text:'Later.',start:7,end:8}],locked:[1,2,3,4,5]};
 const result=reconstructWordSegments(stream,stream.locked);
 assert.deepEqual(result.map(c=>c.text),stream.words.map(w=>w.text));
 for(let i=0;i<result.length;i++){
  assert.ok(result[i].end>result[i].start);
  if(i)assert.ok(result[i].start>=result[i-1].end);
  for(const word of result[i].wordSpans||[])assert.ok(word.start>=result[i].start && word.end<=result[i].end);
 }
 assert.equal(result.at(-1).start,7);
 assert.ok(result[0].wordSpans[0].estimated);
 assert.equal(result.at(-1).wordSpans[0].estimated,undefined);
});

test('the reported medium-is-the-message passage cannot cross a source sentence end',()=>{
 const texts=[`It's that we communicate, communicate way too much already. That "medium is the message" thing, and the medium`,`itself is anti-social. So sending out more`];
 const cues=parseJson3({events:texts.map((text,i)=>({tStartMs:i*8000,dDurationMs:8000,segs:[{utf8:text}]}))});
 const result=segmentEnglishCues(cues);
 assert.deepEqual(sentenceBoundaryViolations(result),[]);
 assert.ok(result.some(c=>c.text.endsWith('already.')));
 assert.ok(result.some(c=>c.text.endsWith('anti-social.')));
 assert.equal(result.map(c=>c.text).join(' '),texts.join(' '));
});

test('removing a multiword annotation preserves explicit speech anchors',()=>{
 const words=['[Background','music]','First','sentence.','Next','sentence.'];
 const cue={id:1,start:0,end:6,text:words.join(' '),wordSpans:words.map((text,i)=>({text,start:i,end:i+1}))};
 const stream=prepareWordStream([cue],{hideBracketNotes:true});
 assert.deepEqual(stream.words.map(w=>[w.text,w.start,w.end]),[['First',2,3],['sentence.',3,4],['Next',4,5],['sentence.',5,6]]);
 assert.equal(stream.discarded.length,1);
});
test('unmarked annotation removal does not move the estimated first spoken word to cue onset',()=>{
 const cue={id:1,start:0,end:6,text:'[Music] First sentence.'};
 const expected=flattenWords([cue]).slice(1);
 const actual=prepareWordStream([cue],{hideBracketNotes:true}).words;
 assert.deepEqual(actual.map(w=>[w.text,w.start,w.end]),expected.map(w=>[w.text,w.start,w.end]));
});
