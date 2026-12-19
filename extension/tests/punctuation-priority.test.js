import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentEnglishCues, prepareWordStream, reconstructWordSegments } from '../shared/segmenter.js';
import { analyzeLocalSegmentation } from '../shared/local-segmentation.js';

function analyze(source) {
  const {stream,preEnds}=analyzeLocalSegmentation(source,{cutLongWords:10,cutPauseEnabled:false});
  return reconstructWordSegments(stream,preEnds);
}

test('non-English punctuation cuts naturally without inserting spaces into CJK text',()=>{
  for(const [language,text,expected] of [
    ['zh','今天天气真的很好，我们一起走到美丽的公园。然后高高兴兴回家。',['今天天气真的很好，','我们一起走到美丽的公园。','然后高高兴兴回家。']],
    ['ja','今日はとてもいい天気ですね、みんなで公園に行きましょう。明日も楽しみです。',['今日はとてもいい天気ですね、','みんなで公園に行きましょう。','明日も楽しみです。']],
    ['es','La primera parte contiene varias palabras, y la segunda explica claramente el contexto. Después continúa.',['La primera parte contiene varias palabras,','y la segunda explica claramente el contexto.','Después continúa.']]
  ]){
    const result=analyzeLocalSegmentation([{start:0,end:20,text}],{segmentationLanguage:language,cutLongWords:12,cutPauseEnabled:false});
    assert.deepEqual(reconstructWordSegments(result.stream,result.preEnds).map(cue=>cue.text),expected);
  }
  const source='短い挨拶、続く言葉です。';
  const result=analyzeLocalSegmentation([{start:0,end:4,text:source}],{segmentationLanguage:'ja',cutLongWords:100,cutPauseEnabled:false});
  assert.equal(reconstructWordSegments(result.stream,result.preEnds)[0].text,source);
  const arabic=analyzeLocalSegmentation([{start:0,end:10,text:'كيف حالك؟نلتقي غدًا۔'}],{segmentationLanguage:'ar',cutPauseEnabled:false});
  assert.deepEqual(reconstructWordSegments(arabic.stream,arabic.preEnds).map(cue=>cue.text),['كيف حالك؟','نلتقي غدًا۔']);
});

test('time gaps split non-English speech when pause detection is enabled',()=>{
  const cues=[{start:0,end:1,text:'すみません'},{start:3,end:4,text:'お願いします'}];
  const on=analyzeLocalSegmentation(cues,{segmentationLanguage:'ja',cutPauseEnabled:true,cutPauseSeconds:1});
  assert.deepEqual(reconstructWordSegments(on.stream,on.preEnds).map(cue=>cue.text),['すみません','お願いします']);
  const off=analyzeLocalSegmentation(cues,{segmentationLanguage:'ja',cutPauseEnabled:false});
  assert.deepEqual(reconstructWordSegments(off.stream,off.preEnds).map(cue=>cue.text),['すみませんお願いします']);
});

test('Japanese JSON3 timestamps retain pauses inside text without spaces',()=>{
  const source=parseJson3({events:[{tStartMs:0,dDurationMs:5000,segs:[
    {utf8:'こんにちは',tOffsetMs:0},{utf8:'よろしくお願いします',tOffsetMs:2500}
  ]}]});
  assert.equal(source[0].text,'こんにちはよろしくお願いします');
  assert.deepEqual(source[0].wordSpans.map(word=>word.start),[0,2.5]);
  const result=analyzeLocalSegmentation(source,{segmentationLanguage:'ja',cutPauseEnabled:true,cutPauseSeconds:1});
  const cues=reconstructWordSegments(result.stream,result.preEnds);
  assert.deepEqual(cues.map(cue=>cue.text),['こんにちは','よろしくお願いします']);
  assert.equal(cues[1].start,2.5);
});
import { parseJson3, parseTimedText, buildVtt } from '../shared/captions.js';
import { sentenceBoundaryViolations } from '../shared/segmenter.js';

const segment = text => analyze([{start:0,end:text.split(/\s+/u).length * .35,text}]);
const texts = cues => cues.map(c=>c.text);

test('dashes and commas cut long clauses before optional pause and grammar rules',()=>{
  const ending='then the debate changed when new evidence finally emerged in public.';
  for(const [mark,attached] of [['—','—'],[' — ','—'],[' – ','–'],['--','--'],[', ', ','],['; ',';'],[': ',':'],['，','，'],['；','；'],['：','：']]) {
    const source=[{start:0,end:15,text:`We studied the historical causes for many years${mark}${ending}`}];
    const settings={cutLongWords:12,cutPauseEnabled:false,cutGrammarEnabled:false};
    const result=analyzeLocalSegmentation(source,settings);
    assert.deepEqual(texts(reconstructWordSegments(result.stream,result.preEnds)),
      [`We studied the historical causes for many years${attached}`,ending]);
    for(const disabled of [{cutGrammarEnabled:false},{cutPauseEnabled:false},{cutPunctuationEnabled:false}]) {
      const whole=analyzeLocalSegmentation(source,{...settings,...disabled});
      assert.equal(whole.preEnds.length,2);
    }
  }
  const short=analyzeLocalSegmentation([{start:0,end:3,text:'We tried—and it worked.'}],
    {cutLongWords:12,cutPauseEnabled:false});
  assert.equal(short.preEnds.length,1);
  const compact=analyzeLocalSegmentation([{start:0,end:15,text:`We studied the historical causes for many years,then the debate changed when new evidence finally emerged in public.`}],
    {cutLongWords:12,cutPauseEnabled:false,cutGrammarEnabled:false});
  assert.deepEqual(texts(reconstructWordSegments(compact.stream,compact.preEnds)),
    ['We studied the historical causes for many years,','then the debate changed when new evidence finally emerged in public.']);
});

test('five-word comma floor also applies to later grammar cuts and short lead-ins',()=>{
  const examples=[
    'At the Academy, students were not expected to tackle figures like Lucifer in such monumental compositions.',
    'His musculature, posture, and expression made him look more like a tragic hero than a demonic entity.',
    'Things may get me into trouble but especially for example with regard to feminism, and the rest follows.'
  ];
  for(const text of examples) {
    const result=segmentEnglishCues([{start:0,end:10,text}],{minWordsForComma:3});
    for(let i=0;i<result.length-1;i++) if(result[i].text.endsWith(',')) {
      assert.ok(result[i].text.split(/\s+/u).length>=5);
      assert.ok(result[i+1].text.split(/\s+/u).length>=5);
    }
    assert.deepEqual(sentenceBoundaryViolations(result),[]);
    assert.equal(texts(result).join(' '),text);
    assert.ok(!texts(result).includes('At the Academy,'));
    assert.ok(!texts(result).includes('His musculature, posture,'));
  }
});

test('the reported Cabanel passage retains punctuation and exact first/last genuine word anchors',()=>{
  const text="was unusual, especially coming from a young artist of just 24 years old. At the Academy, students were not expected to tackle figures like Lucifer in such monumental compositions. A theme this ambitious was supposed to come from an established artist, not from a newcomer still building his reputation. Furthermore, Cabanel's depiction of Lucifer defied the expectations of the time. His body, far from being monstrous or grotesque, had the idealized perfection of a Greek god. His musculature, posture, and expression made him look more like a tragic hero than a demonic entity. Many critics asked: how could the devil be so beautiful? Cabanel,";
  const words=text.split(/\s+/u);
  const wordSpans=words.map((text,index)=>({text,start:20+index*.4,end:20+index*.4+.3}));
  const input={start:20,end:wordSpans.at(-1).end,text,wordSpans};
  const original=structuredClone(input);
  const result=segmentEnglishCues([input]);
  assert.deepEqual(sentenceBoundaryViolations(result),[]);
  assert.equal(texts(result).join(' '),text);
  assert.deepEqual(input,original);
  for(const cue of result) {
    assert.equal(cue.start,cue.wordSpans[0].start);
    assert.equal(cue.end,cue.wordSpans.at(-1).end);
  }
});

test('commas establish readable units before speculative grammar cuts', () => {
  const cases = [
    ['They examined the original painting in the museum, comparing its colors and studying its history carefully.',
      ['They examined the original painting in the museum,','comparing its colors and studying its history carefully.']],
    ['The original artworks are being endlessly reproduced, therefore softened, diluted until the substance is completely rinsed out.',
      ['The original artworks are being endlessly reproduced, therefore softened,','diluted until the substance is completely rinsed out.']],
    ['We have studied this important question for many years, but, we still cannot explain the results clearly.',
      ['We have studied this important question for many years,','but, we still cannot explain the results clearly.']],
    ['We watched the whole movie together, "then we discussed all the characters," before deciding to watch it again.',
      ['We watched the whole movie together,','"then we discussed all the characters,"','before deciding to watch it again.']],
  ];
  for (const [text, expected] of cases) {
    const result = segment(text);
    assert.deepEqual(texts(result), expected);
    assert.equal(texts(result).join(' '),text);
    result.forEach((cue,i)=> {
      assert.ok(cue.end > cue.start);
      if(i) assert.ok(cue.start >= result[i-1].end);
    });
  }
});

test('short comma lead-ins and short lists do not become standalone scraps', () => {
  for(const text of ['But, this is still worth considering.', 'Well, we should examine the evidence.',
    'I like games, movies, TV shows, and music.']) {
    assert.deepEqual(texts(segment(text)), [text]);
  }
});

test('un-timed text receives the same readable comma priority', () => {
  const text = 'I watched the entire movie, and then I discussed it with friends.';
  assert.deepEqual(texts(analyze([{text,start:null,end:null}])),
    ['I watched the entire movie,','and then I discussed it with friends.']);
});

test('roll-up comma revisions survive without moving the original word times', () => {
  const source = [{start:0,end:3,text:'We watched the whole movie together'},
    {start:.1,end:3.1,text:'We watched the whole movie together,'},
    {start:3.1,end:6,text:'then we discussed all the characters.'}];
  const snapshot = structuredClone(source);
  const result = analyze(source);
  assert.deepEqual(texts(result), ['We watched the whole movie together,','then we discussed all the characters.']);
  assert.equal(result[0].start,0);
  assert.ok(result[0].end <=3);
  assert.equal(result[1].start,3.1);
  assert.deepEqual(source,snapshot);
});

test('sentence endings always outrank comma grouping, short-unit merging and grammar', () => {
  const text = 'Dr. Smith agrees. however, we still need more evidence. Why? nobody knows! "Keep going." The value is 3.14.';
  const expected = ['Dr. Smith agrees.','however, we still need more evidence.','Why?','nobody knows!',
    '"Keep going."','The value is 3.14.'];
  const json = { events:[{tStartMs:0,dDurationMs:12000,segs:[{utf8:text}]}] };
  const parsed = parseJson3(json);
  for(const source of [parsed,parseTimedText(buildVtt(parsed,{},'original'))]) {
    assert.deepEqual(texts(segmentEnglishCues(source)),expected);
  }
});

test('duplicate text inside a roll-up cannot erase an existing period or comma', () => {
  for (const mark of ['.', ',']) {
    const result = segmentEnglishCues([{start:0,end:1,
      text:`We watched the movie${mark} We watched the movie Then we discussed the ending.`}]);
    assert.equal(texts(result).join(' '),`We watched the movie${mark} Then we discussed the ending.`);
    if(mark==='.') assert.deepEqual(texts(result),['We watched the movie.','Then we discussed the ending.']);
  }
});
