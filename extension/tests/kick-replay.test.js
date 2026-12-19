import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {normalizeRollingCues} from '../shared/rolling-captions.js';
import {analyzeLocalCues} from '../shared/local-segmentation.js';
import {replayTracks,readReplay} from '../shared/kick-replay.js';

const master='https://stream.kick.com/recording/master.m3u8';
const index='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio.m3u8"\n#EXT-X-MEDIA:TYPE=SUBTITLES,NAME="English, CC",LANGUAGE="en",URI="en/sub.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvideo.m3u8';
const signal=new AbortController().signal;
const vtt=(ticks,text)=>'WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:'+ticks+'\n\n00:00:00.000 --> 00:00:01.000\n'+text+'\n';
test('Kick loads subtitles only, aligns wrapped MPEGTS, reuses old fragments and refreshes the tail',async()=>{
  const calls=[],cache=new Map();
  let count=2;
  const fetcher=async(url,options)=>{
    calls.push(url);
    assert.equal(options.credentials,'omit');
    if(url===master)return new Response(index);
    if(url.endsWith('/en/sub.m3u8'))return new Response('#EXTM3U\n'+Array.from({length:count},(_,i)=>'#EXTINF:10,\n'+i+'.vtt\n').join('')+'#EXT-X-ENDLIST');
    const i=Number(url.match(/en\/(\d+)\.vtt$/)[1]);
    return new Response(vtt((2**33-90000+i*900000)%2**33,'row '+count+' '+i));
  };
  const tracks=await replayTracks(master,signal,fetcher);
  assert.deepEqual(tracks,[{name:'English, CC',languageCode:'en',url:'https://stream.kick.com/recording/en/sub.m3u8'}]);
  const read=async()=>readReplay(tracks[0],{signal,cache,fetcher});
  assert.deepEqual((await read()).rows.map(c=>c.start),[0,10]);
  count=3;
  const {rows}=await read();
  assert.deepEqual(rows.map(c=>[c.id,c.start,c.text]),[[1,0,'row 2 0'],[2,10,'row 3 1'],[3,20,'row 3 2']]);
  assert.equal(calls.filter(s=>s.endsWith('0.vtt')).length,1);
  assert.equal(calls.filter(s=>s.endsWith('1.vtt')).length,2);
});
test('stopping a replay read does not import partial captions',async()=>{
  const controller=new AbortController();
  const fetcher=async()=>{controller.abort();return new Response('#EXTM3U\n#EXTINF:5,\n0.vtt\n');};
  await assert.rejects(readReplay({url:master},{signal:controller.signal,fetcher}),{name:'AbortError'});
  await assert.rejects(readReplay({url:master},{signal,fetcher:async url=>new Response(url===master?'#EXTM3U\n#EXTINF:5,\n0.vtt\n':'invalid')}),/第 1 段/);
});
const screen=(text,start,end)=>({text,start,end});
test('CC keeps repeated words but removes repaints, transient resets and line roll-ups',()=>{
  const frames=[screen('we',0,.2),screen('we need',0,.3),screen('we need to',.3,.5),
    screen('we need to',.5,.7),screen('we need',.7,.8),screen('we need to\ntry',.8,1),
    screen('try',1,1.15),screen('try try',1.15,1.4),screen('try try again',1.4,2),
    screen('again',5,6),screen('again tomorrow',6,7)];
  const rows=normalizeRollingCues(frames);
  assert.equal(rows.map(c=>c.text).join(' '),'we need to try try again again tomorrow');
  assert.equal(rows[0].start,0);
  assert.equal(rows.at(-1).start,5);
  assert.equal(normalizeRollingCues(rows),rows);
  assert.equal(analyzeLocalCues(rows,{segmentationLanguage:'en'}).map(c=>c.text).join(' '),'we need to try try again again tomorrow');
});
test('multi-line CC retains the last line across a gap without inserting it twice',()=>{
  const rows=normalizeRollingCues([screen('go to the\nstore',0,1),screen('store',4,4.2),screen('store now',4.2,5)]);
  assert.equal(rows.map(c=>c.text).join(' '),'go to the store now');
  assert.equal(rows.at(-1).start,4.2);
});
test('slow first updates and scripts without word spaces preserve all new text',()=>{
  const slow=normalizeRollingCues([screen('Hello',0,1),screen('Hello everyone',1,2)]);
  assert.equal(slow[0].text,'Hello everyone');
  const lines=['今天我们来到海边','这里有一座小房子','旁边还有一个码头','我们先去那里看看'];
  const frames=lines.map((line,i)=>screen(i?lines[i-1]+'\n'+line:line,i*2,i*2+2));
  const cut=analyzeLocalCues(normalizeRollingCues(frames),{segmentationLanguage:'zh'});
  assert.equal(cut.map(c=>c.text).join(''),lines.join(''));
  assert.ok(cut.length>1);
});
test('Kick rolling and YouTube timestamped English choose matching phrase boundaries',()=>{
  const expected=['we finished recording all the music','but I need to get a designer to do the visuals','now we can start working on the next scene'];
  const text=expected.join(' '),tokens=text.split(' ');
  const wordSpans=tokens.map((text,i)=>({text,start:i*.32,end:(i+1)*.32,endIsNextStart:true}));
  const cc=normalizeRollingCues(wordSpans.map(({start,end},i)=>screen(tokens.slice(Math.max(0,i-8),i+1).join(' '),start,end)));
  for(const input of [cc,[{text,start:0,end:wordSpans.at(-1).end,wordSpans}]]){
    const cut=analyzeLocalCues(input,{segmentationLanguage:'en'});
    assert.deepEqual(cut.map(c=>c.text),expected);
    assert.equal(cut[1].start,wordSpans[6].start);
    assert.equal(cut.at(-1).end,wordSpans.at(-1).end);
  }
});
test('titles, numbers and fixed combinations remain intact across CC line changes',()=>{
  const text='we are walking over to see Mr. Huang now he wants to give me 20 dollars so I am going to find out why';
  const frames=text.split(' ').map((w,i,a)=>screen(a.slice(0,i+1).join('\n'),i*.29,(i+1)*.29));
  const cut=analyzeLocalCues(normalizeRollingCues(frames),{segmentationLanguage:'en'});
  assert.equal(cut.map(c=>c.text).join(' '),text);
  for(const phrase of ['Mr. Huang','20 dollars','going to','find out'])assert.ok(cut.some(c=>c.text.includes(phrase)),phrase);
});
test('Kick page setup is passive and a route change discards the pending import',async()=>{
  const source=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
  const ui={},state={videoId:'kick:/user/videos/123',tracks:[],settings:{}};
  let reads=0,resolve;
  const context={state,AbortController,Option:class {},$:id=>ui[id]??={replaceChildren(){}},
    replayTracks:async()=>[{name:'English',languageCode:'en'}],
    readReplay:()=>{reads++;return new Promise(done=>{resolve=done;});}};
  vm.runInNewContext(source.slice(source.indexOf('let kickReplay;'),source.indexOf('async function loadCurrentVideo(')),context);
  context.setupKickReplay({videoId:state.videoId,master});
  assert.equal(ui['kick-replay'].hidden,false);
  assert.equal(reads,0);
  const pending=context.readKickReplay();
  await new Promise(done=>setImmediate(done));
  assert.equal(reads,1);
  context.setupKickReplay({videoId:'kick:/user#live-1'});
  resolve({rows:[screen('hello',0,1)]});
  await pending;
  assert.equal(ui['kick-replay'].hidden,true);
  assert.deepEqual(state.tracks,[]);
});
test('replay action activates segmentation for Kick, retains earlier versions and persists the mode',async()=>{
  const source=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
  const ui={},state={videoId:'kick:/user/videos/123',tracks:[{id:'prior'}],settings:{englishSegmentationEnabled:false}};
  let saved;
  const context={state,crypto,TextEncoder,AbortController,normalizeRollingCues,formatClock:()=> '0:02',
    Option:class {},$:id=>ui[id]??={replaceChildren(){}},
    replayTracks:async()=>[{name:'French',languageCode:'fr'},{name:'English',languageCode:'en'}],
    readReplay:async track=>({rows:[screen(track.name,0,1),screen(track.name+' captions',1,2)]}),
    selectTrack:async id=>{
      assert.equal(state.settings.englishSegmentationEnabled,true);
      assert.equal(state.tracks[0].cues[0].text,'English captions');
      state.trackId=id;
    },
    patchUsageSettings:async(changes,site)=>{saved=[changes.englishSegmentationEnabled,site];}};
  vm.runInNewContext(source.slice(source.indexOf('let kickReplay;'),source.indexOf('async function loadCurrentVideo(')),context);
  context.setupKickReplay({videoId:state.videoId,master});
  await context.readKickReplay();
  assert.deepEqual(saved,[true,'kick']);
  assert.match(state.trackId,/^replay-en-/);
  assert.equal(state.tracks[1].id,'prior');
  assert.equal(ui['kick-read'].disabled,false);
});
