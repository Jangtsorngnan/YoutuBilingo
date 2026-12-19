import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {parseJson3} from '../shared/captions.js';
import {prepareWordStream,wordPauseEvidence,assertAnalyzedLayout} from '../shared/segmenter.js';
import {makeWordPlan,localWordPlan,completeWordPlan,importWordReply,wordPlanPrompt} from '../shared/ai-segmentation.js';

const env={window:{}};
vm.runInNewContext(fs.readFileSync(new URL('../overlay-renderer.js',import.meta.url),'utf8'),env);
const renderer=env.window.__vcOverlayRenderer;
const cue=(text,end=15)=>({id:1,start:0,end,text});
const reply=(batch,ranges)=>`${batch.marker}\n${ranges.map(([first,last])=>`${first}-${last}`).join('\n')}`;

test('overlapping JSON3 block lifetimes retain all fresh words and every rebuilt cue is selectable',()=>{
  const raw={events:[
    {tStartMs:274470,dDurationMs:7830,segs:[{utf8:"given moment rather than dire chronically and that's studying the"}]},
    {tStartMs:279000,dDurationMs:7410,segs:[{utf8:'history of a word Nietzsche had argued that if you wanted to understand the'}]},
    {tStartMs:283770,dDurationMs:7080,segs:[{utf8:"word Liberty for example you wouldn't be able to just by looking it up in a"}]}
  ]};
  const source=parseJson3(raw),before=structuredClone(source),plan=makeWordPlan(source);
  const result=completeWordPlan(localWordPlan(plan)).cues;
  assert.deepEqual(source,before);
  assert.equal(plan.stream.words.map(w=>w.text).join(' '),source.map(c=>c.text).join(' '));
  for(const c of result){assert.ok(c.end-c.start>=.8);assert.equal(renderer.activeCue(result,(c.start+c.end)/2).id,c.id);}
  assert.ok(result.some(c=>c.text.includes('history of a word')));
  for(let i=1;i<plan.stream.words.length;i++)assert.ok(plan.stream.words[i].start>plan.stream.words[i-1].start);
});

test('a shared article and repeated phrases in ordinary overlapping blocks are speech, not revisions',()=>{
  const source=[{start:0,end:8,text:'we wanted to understand the'},
    {start:5,end:13,text:'word Liberty for example we studied the'},
    {start:10,end:18,text:'history of the word and the end of the linear dimension of discourse'}];
  assert.equal(prepareWordStream(source).words.map(w=>w.text).join(' '),source.map(c=>c.text).join(' '));
});

test('estimated word subdivisions never manufacture intra-block pause evidence',()=>{
  const stream=prepareWordStream([cue('we can explain this difficult argument if we consider the complete historical context',40)]);
  assert.equal(stream.pauses.length,0);
  assert.ok(stream.words.every(w=>w.estimated));
});

test('ordinary local cutting ignores timing gaps while pauses are disabled',()=>{
  const text='alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima';
  const wordSpans=text.split(' ').map((text,index)=>{const start=index*.35+(index>=6?1.2:0);return {text,start,end:start+.3};});
  const source=[{start:0,end:5,text,wordSpans}];
  const plan=makeWordPlan(source,{cutPauseEnabled:false});
  assert.deepEqual(plan.preEnds,[12]);assert.equal(plan.batches.length,0);
  assert.equal(plan.stream.pauses.length,0);
  assert.equal(completeWordPlan(localWordPlan(plan)).cues.length,1);
  assert.deepEqual(makeWordPlan(source,{cutPauseEnabled:true}).preEnds,[6,12]);
  assert.deepEqual(makeWordPlan(source,{cutPauseEnabled:true,cutPauseSeconds:2}).preEnds,[12]);
});

test('missing punctuation and visual width alone do not send locally readable segments to AI',()=>{
  const text=Array.from({length:8},()=> 'we discussed this argument carefully and we can use it tomorrow').join(' and ');
  const plan=makeWordPlan([cue(text,120)]);
  assert.ok(plan.stream.words.length>20);assert.ok(plan.preEnds.length>1);
  assert.ok(plan.preEnds.every((last,index)=>last-(plan.preEnds[index-1]||0)<=20));
  assert.equal(plan.batches.length,0);
  const disabled=makeWordPlan([cue(text,120)],{cutGrammarEnabled:false,cutPauseEnabled:false});
  assert.equal(disabled.preEnds.length,1);assert.equal(disabled.batches.length,1);
  const commaText='we discussed the historical context and the political causes, including the social conditions and the changing economic pressures in the country';
  const standard=makeWordPlan([cue(commaText,20)],{cutLongWords:14,cutGrammarStrategy:'standard'});
  const conservative=makeWordPlan([cue(commaText,20)],{cutLongWords:14,cutGrammarStrategy:'conservative'});
  assert.deepEqual(standard.preEnds,conservative.preEnds);
  const unpunctuated='the last episode in this series was about leftist media Liberation field the neo-marxist idea that mass and social media are at the center of today society and that they must be liberated';
  const regular=makeWordPlan([cue(unpunctuated,30)],{cutLongWords:14,cutPauseEnabled:false,cutGrammarStrategy:'standard'});
  const careful=makeWordPlan([cue(unpunctuated,30)],{cutLongWords:14,cutPauseEnabled:false,cutGrammarStrategy:'conservative'});
  assert.deepEqual(regular.preEnds,careful.preEnds);
  assert.ok(careful.preEnds.length>1);
  const separate='we discussed the argument carefully they wanted a completely different answer';
  assert.ok(makeWordPlan([cue(separate)],{cutPauseEnabled:false,cutGrammarStrategy:'standard'}).preEnds.length>
    makeWordPlan([cue(separate)],{cutPauseEnabled:false,cutGrammarStrategy:'conservative'}).preEnds.length);
  for(const [text,boundary] of [
    ['that the workers strike in its gains were the real center of the events of may now this became a big sore spot for the younger generation of intellectuals','now'],
    ['and naivety and the conspiracy myths of fascism that came with it also the questions left unanswered by the aborted revolution in may 68 developed in a counterpoint','also'],
    ['we discussed the argument carefully then the committee made a different decision','then'],
    ['we discussed the argument carefully now there are several different answers','now'],
  ]){
    const plan=makeWordPlan([cue(text)],{cutPauseEnabled:false,cutGrammarStrategy:'conservative'});
    const result=completeWordPlan(localWordPlan(plan)).cues;
    assert.ok(result.some(c=>c.text.startsWith(boundary+' ')),text);
    assert.equal(result.map(c=>c.text).join(' '),text);
    assertAnalyzedLayout(result);
  }
  for(const text of ['we can now explain the entire argument in clear terms','we should also consider the entire historical context before deciding']){
    assert.equal(makeWordPlan([cue(text)],{cutPauseEnabled:false,cutGrammarStrategy:'conservative'}).preEnds.length,1);
  }
});

test('short fast speech does not create scores or an AI task',()=>{
  const plan=makeWordPlan([cue('these complicated philosophical concepts require considerable attention from the listener',1.5)]);
  assert.equal('quality' in plan,false);assert.equal(plan.batches.length,0);
});

function shortReplySource(opening,gap=1.1) {
  const words=opening.split(' '),rest='we can explain this idea carefully now'.split(' ');
  const wordSpans=words.map((text,index)=>({text,start:index*.15,end:(index+1)*.15}));
  const start=words.length*.15+gap;
  wordSpans.push(...rest.map((text,index)=>({text,start:start+index*.35,end:start+(index+1)*.35})));
  return [{text:[...words,...rest].join(' '),start:0,end:wordSpans.at(-1).end,wordSpans}];
}

test('simple cutting shares the timeline but applies only basic protection across all stages',()=>{
  const settings={cutGrammarStrategy:'simple',cutPauseEnabled:false};
  const apply=(source,options=settings)=>completeWordPlan(localWordPlan(makeWordPlan(source,options))).cues;
  assert.deepEqual(apply([cue('Mr. Smith paid 3.14 dollars, then left.')]).map(c=>c.text),
    ['Mr. Smith paid 3.14 dollars,','then left.']);
  const text='I know that you wanted to explain why this matters and we can discuss it tomorrow';
  const result=apply([cue(text)]);
  assert.deepEqual(result.map(c=>c.text),['I know that you wanted to explain','why this matters and we can discuss it tomorrow']);
  assert.ok(result.every(c=>c.text.split(/\s+/u).length>=4));
  assert.equal(result.map(c=>c.text).join(' '),text);assertAnalyzedLayout(result);
  assert.equal(apply([cue(text)],{...settings,cutGrammarEnabled:false}).length,1);
  const independent='we discussed the argument carefully they wanted a completely different answer';
  const standard=apply([cue(independent)],{...settings,cutGrammarStrategy:'standard'});
  assert.deepEqual(apply([cue(independent)]).map(c=>c.text),standard.map(c=>c.text));
  assert.equal(standard.length,2);
  assert.deepEqual(apply([cue('we think that they know that she said that it was a good idea')]).map(c=>c.text),
    ['we think that they know that she said','that it was a good idea']);
  assert.deepEqual(apply([cue('I know that we discussed this important argument and they wanted a different answer')]).map(c=>c.text),
    ['I know that we discussed this important argument','and they wanted a different answer']);
  assert.deepEqual(apply([cue('we explained the argument clearly because they asked and we can discuss another important question tomorrow')]).map(c=>c.text),
    ['we explained the argument clearly because they asked','and we can discuss another important question tomorrow']);
  assert.deepEqual(apply([cue('we believe the argument that they explained the problem that she described the result that it was a good idea')]).map(c=>c.text),
    ['we believe the argument','that they explained the problem','that she described the result','that it was a good idea']);
  const pauseSource=shortReplySource('we can discuss the');
  assert.equal(apply(pauseSource,{...settings,cutPauseEnabled:true,cutGrammarEnabled:false})[0].text,'we can discuss the');
  assert.equal(apply(pauseSource,{cutPauseEnabled:true,cutGrammarEnabled:false}).length,1);
  assert.equal(apply(shortReplySource('Mr.'),{...settings,cutPauseEnabled:true,cutGrammarEnabled:false}).length,1);
  assert.equal(apply(shortReplySource('yes'),{...settings,cutPauseEnabled:true})[0].text,'yes');
});

test('short punctuated replies survive local splitting regardless of word count',()=>{
  for(const opening of ['yes','of course','not at all']){
    const plan=makeWordPlan(shortReplySource(opening+'.')),result=completeWordPlan(localWordPlan(plan));
    assert.equal(result.cues[0].text,opening+'.');assert.ok(result.cues[0].end-result.cues[0].start<.8);
    assert.equal(plan.batches.length,0);
  }
});

test('untimed speaker markers cannot make the next anchored sentence precede a local cut',()=>{
 const source=[{id:1,start:118.479,end:121.52,text:'>> Burn.'},
  {id:2,start:119.119,end:120.799,text:'>> Recently, there was a skirmish.',wordSpans:[
   {text:'>>',start:119.119,end:119.52},{text:'Recently,',start:119.119,end:119.52},
   {text:'there',start:119.52,end:119.68},{text:'was',start:119.68,end:119.84},
   {text:'a',start:119.84,end:120},{text:'skirmish.',start:120,end:120.799}]}];
 const result=completeWordPlan(localWordPlan(makeWordPlan(source))).cues;
 assert.equal(result[0].text,'>> Burn.');assert.equal(result[1].text,'>> Recently, there was a skirmish.');
 assert.ok(result[0].start<result[1].start);assert.ok(result[0].end<=result[1].start);
});

test('AI short replies with supporting pauses are neither merged nor needlessly reviewed',()=>{
  const plan=makeWordPlan(shortReplySource('not at all'),{cutLocalEnabled:false}),batch=plan.batches[0];
  importWordReply(plan,reply(batch,[[1,3],[4,plan.stream.words.length]]));
  assert.equal(plan.batches.length,1);
  const result=completeWordPlan(plan);assert.equal(result.cues[0].text,'not at all');assert.equal(plan.batches.length,1);
  assert.match(wordPlanPrompt(plan,batch),/短答可单列/);
});

test('a short complete punctuated sentence does not start a fragmentation review',()=>{
  const plan=makeWordPlan([cue('not at all.',.45)],{cutLocalEnabled:false}),batch=plan.batches[0];
  importWordReply(plan,reply(batch,[[1,3]]));assert.equal(plan.batches.length,1);
  assert.equal(completeWordPlan(plan).cues[0].text,'not at all.');
});



test('default AI input contains only the remaining long region without read-only neighbors',()=>{
  const opening='we can explain the idea clearly.',long=Array.from({length:24},(_,i)=>`alpha${i}`).join(' ')+'.',ending='we can discuss it tomorrow.';
  const plan=makeWordPlan([cue(`${opening} ${long} ${ending}`,40)]),batch=plan.batches[0];
  assert.equal(batch.wordCount,24);assert.equal(plan.regions.length,1);
  const prompt=wordPlanPrompt(plan,batch);
  assert.doesNotMatch(prompt,/只读|\{1\}|we can explain/);assert.doesNotMatch(prompt,/时间参考|之后约|秒间隔|本地建议切点/);
  importWordReply(plan,reply(batch,[[7,18],[19,30]]));
  const result=completeWordPlan(plan);assert.equal(result.cues[0].text,opening);assert.equal(result.cues.at(-1).text,ending);
  assert.equal(result.cues.map(c=>c.text).join(' '),`${opening} ${long} ${ending}`);
});

test('only explicit gaps of at least one second supply pause boundaries',()=>{
 for(const gap of [.2,.6,.9,1,1.1]){
  const pauses=wordPauseEvidence([{text:'ready',start:0,end:.5},{text:'now',start:.5+gap,end:3}]);
  assert.equal(pauses.length>0,gap>=1);
  if(pauses.length){assert.equal(pauses[0].kind,'word-gap');assert.equal(pauses[0].hard,true);}
 }
 const text='we discussed real bodies carefully afterwards';
 const spans=text.split(' ').map((text,index)=>({text,start:index*.3+(index>=3?1.2:0),end:(index+1)*.3+(index>=3?1.2:0)}));
 const plan=makeWordPlan([{text,start:0,end:4,wordSpans:spans}]);
 assert.ok(plan.preEnds.includes(3));
 for(const [text,cut,protectedCut] of [
  ['I think we should reconsider this decision',2,false],
  ['We discussed a difficult topic that nobody understood',5,false],
  ['We are ready to leave',1,true],
  ['We met Mr. Smith yesterday',3,true],
  ['We can give up the plan tomorrow',3,true],
  ['We need twenty 20 dollars today',4,true]
 ]){
  const wordSpans=text.split(' ').map((text,i)=>({text,start:i*.3+(i>=cut?1.2:0),end:i*.3+.2+(i>=cut?1.2:0)}));
  const result=makeWordPlan([{text,start:0,end:8,wordSpans}],{cutGrammarEnabled:false});
  assert.equal(result.preEnds.includes(cut),!protectedCut,text);
 }
});

test('JSON3 onsets alone do not fabricate a pause and word-end convention survives reconstruction',()=>{
  const source=parseJson3({events:[{tStartMs:0,dDurationMs:3500,segs:[
    {utf8:'we ',tOffsetMs:0},{utf8:'are ',tOffsetMs:300},{utf8:'ready ',tOffsetMs:600},
    {utf8:'but ',tOffsetMs:1600},{utf8:'we ',tOffsetMs:1900},{utf8:'wait',tOffsetMs:2200}
  ]}]});
  const stream=prepareWordStream(source),pause=stream.pauses.find(p=>p.after===3);
  assert.equal(pause,undefined);assert.ok(stream.words[2].endIsNextStart);
  const settings={cutPunctuationEnabled:false,cutGrammarEnabled:false};
  assert.ok(makeWordPlan(source,{...settings,cutPauseEnabled:true}).preEnds.includes(3));
  assert.ok(!makeWordPlan(source,{...settings,cutPauseEnabled:false}).preEnds.includes(3));
  const result=completeWordPlan(localWordPlan(makeWordPlan(source))).cues;
  assert.ok(result.flatMap(c=>c.wordSpans).every(w=>w.endIsNextStart));
});

test('a long spoken word with an explicit end is not confused with a long pause',()=>{
  assert.deepEqual(wordPauseEvidence([{text:'extraordinary',start:0,end:2.9},{text:'indeed',start:3,end:3.5}]),[]);
  const pause=wordPauseEvidence([{text:'wait',start:0,end:.5},{text:'continue',start:3,end:3.5}])[0];
  assert.equal(pause.kind,'word-gap');assert.equal(pause.seconds,2.5);
  const source=parseJson3({events:[{tStartMs:0,dDurationMs:4000,segs:[
    {utf8:'Mr. ',tOffsetMs:0},{utf8:'Smith ',tOffsetMs:1600},{utf8:'waits.',tOffsetMs:1800}]}]});
  const plan=makeWordPlan(source);
  assert.ok(!plan.preEnds.includes(1));
});

test('nominal heads, possessives and participle modifiers stay inside their natural words groups',()=>{
  for(const phrase of ['real bodies','real food','real pleasure','this strange new world',"man's history",'pleasure perfectly calibrated to your own tastes']){
    const text=`we discussed the entire argument carefully ${phrase} and we can reconsider it tomorrow`;
    const result=completeWordPlan(localWordPlan(makeWordPlan([cue(text)]))).cues;
    assert.ok(result.some(c=>c.text.includes(phrase)),phrase);
    assert.equal(result.map(c=>c.text).join(' '),text);
  }
});

test('disabling local rules submits all words and imports once without extra reviews',()=>{
 const text='we have discussed this approach before and we can use it again today';
 const plan=makeWordPlan([cue(text)],{cutLocalEnabled:false}),batch=plan.batches[0];
 assert.equal(plan.batches.reduce((n,b)=>n+b.wordCount,0),plan.stream.words.length);
 assert.equal(plan.localEnabled,false);
 assert.doesNotMatch(wordPlanPrompt(plan,batch),/只读|复核|评分|时间参考/u);
 importWordReply(plan,reply(batch,[[1,plan.stream.words.length]]));
 assert.equal(plan.batches.length,1);assert.equal(completeWordPlan(plan).cues.length,1);
 assert.throws(()=>importWordReply(plan,reply(batch,[[0,plan.stream.words.length]])),/越界/);
});

test('analyzed layouts reject invisible same-onset segments and temporal overlaps',()=>{
  assert.throws(()=>assertAnalyzedLayout([{start:0,end:.01,text:'words'},{start:0,end:2,text:'next'}]),/重叠/);
  assert.throws(()=>assertAnalyzedLayout([{start:0,end:2,text:'words'},{start:1,end:3,text:'next'}]),/重叠/);
});

test('pixel-width line selection preserves all words and protects tight English groups',()=>{
  for(const text of ['what happens when real bodies can be replaced by holograms',
    'we should figure out the meaning before discussing it', 'Jean Baudrillard was born in Reims France in 1929',
    'the conspiracy myths of fascism that came with it were influential']){
    const lines=renderer.captionLineRanges(text,34,value=>value.length);
    assert.equal(lines.map(line=>line.text).join(''),text);
    for(const line of lines)assert.equal(text.slice(line.index,line.index+line.text.length),line.text);
    const displayed=lines.map(line=>line.text.trimEnd()).join('\n');
    assert.doesNotMatch(displayed,/real\nbodies|can\nbe|figure\nout|Jean\nBaudrillard|that\ncame|came\nwith/);
  }
  const text='中文字幕不应丢失内容，窄屏也要完整显示';
  assert.equal(renderer.captionLineRanges(text,8,value=>value.length).map(line=>line.text).join(''),text);
  const commaText='aaaaaaaaaaaaaaa,bbbbbbbbbbbbbbb,ccccccccccccccc';
  for (const preferComma of [false,true]) {
    const lines=renderer.captionLineRanges('Could it be because Mr. Huang donated a million dollars',23,value=>value.length,preferComma);
    assert.ok(lines.some(line=>line.text.includes('Mr. Huang')));
  }
  const commaLines=renderer.captionLineRanges(commaText,32,value=>value.length,true);
  assert.equal(commaLines.map(line=>line.text).join(''),commaText);
  assert.equal(commaLines.length,2);assert.ok(commaLines[0].text.endsWith(','));
  assert.equal(renderer.captionLineRanges('Yes, of course, I agree.',32,value=>value.length,true).length,1);
  assert.equal(renderer.captionLineRanges('The total is 1,000,000, and we agree.',26,value=>value.length,true).map(line=>line.text.trimEnd()).join('\n').includes('1,000,000'),true);
});

test('narrow video fitting keeps KTV word identities and times and restores the configured size',()=>{
  const element=()=>({style:{},dataset:{},textContent:'',replaceChildren(...nodes){this.children=nodes;for(const node of nodes)node.parentElement=this;}});
  const context={window:{},document:{createElement:element}};
  vm.runInNewContext(fs.readFileSync(new URL('../learning-mode.js',import.meta.url),'utf8'),context);
  vm.runInNewContext(fs.readFileSync(new URL('../overlay-renderer.js',import.meta.url),'utf8'),context);
  const r=context.window.__vcOverlayRenderer,original=element(),translation=element();
  const parent={clientWidth:300,clientHeight:169},host={style:{},clientWidth:270,parentElement:parent};
  for(const line of [original,translation])line.parentElement=host;
  host.getBoundingClientRect=()=>({height:[original,translation].reduce((n,line)=>n+line.textContent.split('\n').length*(parseFloat(line.style.fontSize)||22)*1.35,0)});
  const style={originalSize:48,translationSize:38,scaleWithPlayer:false};r.applyStyle(host,original,translation,style);
  const text='what happens when real bodies can be replaced by holograms';
  const ktv=r.createKtvLine(original,text,{start:0,end:8},[]);
  Object.defineProperty(original,'textContent',{get(){return this.children.map(node=>node.textContent).join('');}});
  r.setCaptionText(translation,'当真实的身体可以被全息影像替代时，会发生什么？');
  const identities=ktv.nodes.map(item=>item.node),times=ktv.nodes.map(item=>[item.start,item.end]);
  r.fitCaptionOverlay(host,original,translation,style);
  assert.ok(parseFloat(original.style.fontSize)<48);assert.ok(host.getBoundingClientRect().height<=parent.clientHeight+.5);
  assert.equal(original.textContent.replace(/\s+/gu,' ').trim(),text);
  r.paintKtv(ktv,4,style);const colors=ktv.nodes.map(item=>item.node.style.color);
  parent.clientWidth=980;parent.clientHeight=551;host.clientWidth=882;
  r.fitCaptionOverlay(host,original,translation,style);r.paintKtv(ktv,4,style);
  assert.equal(original.style.fontSize,'48px');assert.deepEqual(ktv.nodes.map(item=>item.node),identities);
  assert.deepEqual(ktv.nodes.map(item=>[item.start,item.end]),times);assert.deepEqual(ktv.nodes.map(item=>item.node.style.color),colors);
});
