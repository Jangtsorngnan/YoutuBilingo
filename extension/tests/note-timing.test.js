import {subtitleHasDisplayContent} from "../shared/subtitle-cleanup.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {normalizeSettings} from "../shared/settings.js";
import {normalizeProject} from "../shared/local-project.js";
import {buildAss} from "../shared/ass-export.js";
import {buildSrt,buildVtt,buildJson3,buildPlainText,parseTimedText,parseJson3} from "../shared/captions.js";
import {manualBatchMarker,parseManualResponses} from "../shared/manual-batches.js";
const env={window:{}};
for(const name of ["learning-mode","overlay-renderer"]) vm.runInNewContext(readFileSync(new URL(`../${name}.js`,import.meta.url),"utf8"),env);
const renderer=env.window.__vcOverlayRenderer,learning=env.window.__vcLearningMode;
const cues=[{id:1,start:1,end:2,text:"First"},{id:2,start:2,end:3,text:"Ordinary next sentence"},{id:3,start:6,end:20,text:"Later note"}];
const style=normalizeSettings().style;
test("merged translations bridge only their own gaps without keeping source text",()=>{
 const input=[{id:1,start:0,end:1,text:'one'},{id:2,start:1.3,end:2,text:'two'},{id:3,start:2.3,end:3,text:'three'}];
 const connected=renderer.connectTranslationRanges(input,{1:2});
 assert.equal(renderer.activeCue(connected,1.2).text,'');
 assert.equal(renderer.activeCue(connected,1.2).id,1);
 assert.equal(renderer.activeCue(connected,2.2),null);
 assert.equal(renderer.activeCue(input,1.2),null);
});
test("JSON3 note events keep their exact intervals and never replace captions",()=>{
 const data={events:[{tStartMs:0,dDurationMs:3000,segs:[{utf8:'First'}]},{tStartMs:1000,dDurationMs:5000,vctNote:true,segs:[{utf8:'[备注] Explanation'}]},{tStartMs:3000,dDurationMs:4000,segs:[{utf8:'Second'}]}]};
 const imported=parseJson3(data),note=imported.find(cue=>cue.isNote);
 assert.equal(note.start,1);assert.equal(note.end,6);assert.equal(renderer.activeCue(imported,2).text,'First');
 assert.equal(renderer.visibleNote(imported,{},5,1,style).text,'Explanation');assert.equal(renderer.activeCue(imported,4).text,'Second');
 const exported=JSON.parse(buildJson3(imported,{},'original',renderer.noteTimeline(imported,{},style)));
 assert.equal(exported.events.filter(event=>event.vctNote).length,1);assert.equal(exported.events.filter(event=>!event.vctNote).length,2);
});
test("a note remains visible for its entire long subtitle, including after seeking",()=>{
 const source=[{id:1,start:1,end:15,text:'Long subtitle'}],notes={1:'短注'};
 assert.equal(renderer.visibleNote(source,notes,14,1,style).text,'短注');
 assert.equal(renderer.visibleNote(source,notes,15,1,style),null);
 assert.equal(renderer.visibleNote(source,notes,2,1,style).text,'短注');
});
test("notes use their own reading pace without changing subtitle learning timing",()=>{
  assert.equal(style.noteDurationMode,"auto");
  assert.equal(renderer.noteDuration("短备注",style),4);
  assert.equal(renderer.noteDuration("字".repeat(80),style),16);
  assert.equal(renderer.noteDuration("word ".repeat(40),style),16);
  assert.equal(renderer.noteDuration("word ".repeat(20)+"字".repeat(40),style),16);
  assert.equal(renderer.noteDuration("字".repeat(80),{...style,readingSecondsPerTenChars:1}),16);
  assert.equal(renderer.noteDuration("字".repeat(1000),style),200);
  assert.equal(renderer.noteDuration("字".repeat(1000),{...style,noteDurationMode:"fixed",noteSeconds:4.5}),4.5);
  assert.equal(renderer.noteDuration("短备注",{...style,noteDurationMode:"fixed",noteSeconds:2}),2);
  // Translation learning keeps its original short reading limits.
  assert.equal(learning.readingSeconds("字".repeat(1000),style),3);
});
test("note lifetime crosses the next sentence and silence, expires independently and supports seeking",()=>{
  const notes={1:"字".repeat(80)};
  assert.equal(renderer.visibleNote(cues,notes,.99,1,style),null);
  assert.equal(renderer.visibleNote(cues,notes,2.5,1,style).id,1);
  assert.equal(renderer.activeCue(cues,4),null);
  assert.equal(renderer.visibleNote(cues,notes,4,1,style).id,1);
  assert.equal(renderer.visibleNote(cues,notes,17,1,style),null);
  assert.equal(renderer.visibleNote(cues,notes,1.5,1,style).id,1);
  assert.equal(renderer.visibleNote(cues,notes,1.5,1,{...style,noteEnabled:false}),null);
});
test("overlapping notes display together and expire independently",()=>{
  const notes={1:"字".repeat(200),3:"短备注"},timeline=renderer.noteTimeline(cues,notes,style);
  assert.equal(timeline[0].end,41); assert.equal(timeline[1].end,20);
  assert.equal(renderer.visibleNote(cues,notes,5.99,1,style).id,1);
  assert.equal(renderer.visibleNote(cues,notes,6,1,style).text,notes[1]+'\n\n'+notes[3]);
  assert.equal(renderer.visibleNote(cues,notes,9,1,style).text,notes[1]+'\n\n'+notes[3]);
  assert.equal(renderer.visibleNote(cues,notes,20,1,style).text,notes[1]);
  assert.equal(renderer.visibleNote(cues,notes,41,1,style),null);
  assert.equal(renderer.activeCue(cues,9).id,3);
  assert.equal(renderer.visibleNote(cues,notes,5,1,style).id,1);
});
test("changing speed cannot revive expired notes or interrupt active notes",()=>{
  const notes={1:"字".repeat(80)};
  for (const rate of [1,2,.5,1]) {
    assert.equal(renderer.visibleNote(cues,notes,16.99,rate,style).end,17);
    assert.equal(renderer.visibleNote(cues,notes,17,rate,style),null);
  }
});

test("a closing note reference keeps one continuous display and starts reading time at the last subtitle",()=>{
 const source=Array.from({length:5},(_,i)=>({id:11+i*10,start:i*4,end:i*4+1,text:`Sentence ${i+1}`}));
 const positions=source.map((_,i)=>i),marker=manualBatchMarker('notes',source,positions,0,1);
 const result=parseManualResponses(`批次标识: ${marker}\n备注：\n[1][sequence] 序列说明\n[5][1]`,'notes',source,[positions]);
 assert.equal(result.notes.get(51),'[11]');
 const notes=Object.fromEntries(result.notes),timeline=renderer.noteTimeline(source,notes,style);
 assert.equal(timeline.length,1);assert.equal(timeline[0].start,0);assert.equal(timeline[0].end,20);
 for(const time of [0,3.5,7.9,12,15.9,16,18.99]){
  const visible=renderer.visibleNote(source,notes,time,1,style);
  assert.equal(visible.id,11);assert.equal(visible.text,'[sequence] 序列说明');assert.equal(visible.end,20);
 }
 assert.equal(renderer.visibleNote(source,notes,20,1,style),null);
 assert.equal(renderer.visibleNote(source,notes,23.9,2,style),null);
 assert.equal(renderer.visibleNote(source,notes,1,1,style).id,11);
 const repeated=Object.fromEntries(source.map(c=>[c.id,'[sequence] 序列说明']));
 assert.equal(renderer.noteTimeline(source,repeated,style).length,1);
 assert.equal(renderer.visibleNote(source,repeated,18.99,1,style).id,11);
 // A new explanation inside the extended range must not interrupt its note.
 notes[31]='[extra] 第3条的说明';
 const overlapping=renderer.noteTimeline(source,notes,style);
 assert.equal(overlapping[0].end,20);assert.equal(overlapping[1].end,12);
 assert.equal(renderer.visibleNote(source,notes,8,1,style).text,'[sequence] 序列说明\n\n[extra] 第3条的说明');
 assert.equal(renderer.visibleNote(source,notes,12,1,style).text,'[sequence] 序列说明');
 assert.equal(renderer.visibleNote(source,notes,9,1,style).text,'[sequence] 序列说明\n\n[extra] 第3条的说明');
 const timed=parseTimedText(buildVtt(source,{},'original',overlapping)).filter(cue=>cue.text.startsWith('[备注]'));
 assert.equal(timed[0].end,20);assert.equal(timed[1].end,12);
 const ass=buildAss({cues:source,notes,style,language:'original',learning,renderer,measureText:text=>text.length*8});
 const concurrent=ass.split('\n').filter(line=>line.startsWith('Dialogue: 3,0:00:08.00,0:00:12.00'));
 assert.ok(concurrent.some(line=>line.includes('[sequence]')));assert.ok(concurrent.some(line=>line.includes('[extra]')));
 const positionsInAss=concurrent.filter(line=>line.includes('[sequence]')||line.includes('[extra]')).map(line=>line.match(/\\pos\(([^)]+)\)/u)[1]);
 assert.equal(new Set(positionsInAss).size,2);
 const mixed=parseManualResponses(`批次标识: ${marker}\n备注：[1][sequence] 序列说明[5][1][5][extra] 第5条的新备注`,'notes',source,[positions]);
 const mixedNotes=Object.fromEntries(mixed.notes),mixedTimeline=renderer.noteTimeline(source,mixedNotes,style);
 assert.equal(mixedTimeline.length,2);assert.equal(mixedTimeline[0].end,20);
 assert.equal(renderer.visibleNote(source,mixedNotes,16,1,style).text,'[sequence] 序列说明\n\n[extra] 第5条的新备注');
 assert.doesNotMatch(renderer.visibleNote(source,mixedNotes,16,1,style).text,/\[\d+\]/u);
 const intersect=parseManualResponses(`批次标识: ${marker}\n备注：[1-5][sequence] 序列说明[3][extra] 第3条的新备注`,'notes',source,[positions]);
 const intersectNotes=Object.fromEntries(intersect.notes);
 assert.equal(renderer.noteTimeline(source,intersectNotes,style)[0].end,20);
 assert.equal(renderer.visibleNote(source,intersectNotes,8,1,style).text,'[sequence] 序列说明\n\n[extra] 第3条的新备注');
 assert.throws(()=>parseManualResponses(`批次标识: ${marker}\n备注：\n[5][5]`,'notes',source,[positions]),/前面/u);
});
test("note duration settings survive project normalization and old settings use auto timing",()=>{
  const settings=normalizeSettings({style:{noteDurationMode:"fixed",noteSeconds:4.5}});
  assert.equal(normalizeProject({cues,style:settings.style}).style.noteSeconds,4.5);
  assert.equal(normalizeProject({cues,style:settings.style}).style.noteDurationMode,"fixed");
  assert.equal(normalizeProject({cues}).style.noteDurationMode,"auto");
  assert.equal(normalizeSettings({style:{noteDurationMode:"auto",noteSeconds:3}}).style.noteSeconds,4);
  assert.equal(normalizeProject({cues,style:{noteDurationMode:"auto",noteSeconds:3}}).style.noteSeconds,4);
  assert.equal(normalizeSettings({style:{noteDurationMode:"fixed",noteSeconds:2}}).style.noteSeconds,2);
});
test("standard timed formats add independent note records without extending original cues",()=>{
  const notes={1:"字".repeat(80)},timeline=renderer.noteTimeline(cues,notes,style);
  for(const build of [buildSrt,buildVtt]) {
    const rows=parseTimedText(build(cues,{},"original",timeline));
    const note=rows.find(cue=>cue.text.startsWith("[备注]"));
    assert.equal(note.start,1);assert.equal(note.end,17);
    assert.equal(rows.find(cue=>cue.text==="First").end,2);
    assert.ok(!build(cues,{},"original").includes("[备注]"));
  }
  const json=JSON.parse(buildJson3(cues,{},"original",timeline)),note=json.events.find(event=>event.vctNote);
  assert.equal(note.sourceCueId,1);assert.equal(note.tStartMs,1000);assert.equal(note.dDurationMs,16000);
  assert.match(buildPlainText(cues,{},"translation",false,notes),/\[备注\]/u);
  assert.equal(buildPlainText(cues,{},"translation"),"");
});
test("ASS notes retain their own start, reading interval and top corner styling",()=>{
  const notes={1:"[meme] <text> {\\pos(0,0)}"};
  const args={cues,notes,style,language:"original",learning,renderer,measureText:text=>text.length*8};
  const ass=buildAss(args),line=ass.split("\n").find(line=>line.startsWith("Dialogue: 3,"));
  assert.match(line,/0:00:01\.00,0:00:05\.00,Note/u);
  assert.ok(line.includes("{\\an4\\pos("));assert.ok(!line.includes("\\\\an4"));
  assert.ok(!line.includes("{\\pos(0,0)}"));
  assert.ok(!buildAss({...args,includeNotes:false}).includes("Dialogue: 3,"));
  // Preview display visibility and export inclusion are separate controls.
  assert.ok(buildAss({...args,style:{...style,noteEnabled:false}}).includes("Dialogue: 3,"));
});

test("online export keeps cleaned-out source anchors for notes and obeys the inclusion checkbox",()=>{
  const source=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
  const fn=name=>source.match(new RegExp(`function ${name}\\([^]*?(?=\\nfunction )`,"u"))[0];
  const controls={"export-include-notes":{checked:true},"export-language":{value:"original"},"export-format":{value:"srt"}};
  const state={cues:[{id:1,start:1,end:2,text:""},{id:2,start:3,end:4,text:"Visible"}],notes:{1:"字".repeat(80)},translations:{},settings:{style,hideBracketNotes:true},selectedIds:new Set()};
  const context={subtitleHasDisplayContent,state,$:id=>controls[id],correctedCue:cue=>cue,displayTranslations:()=>({}),buildSrt,buildVtt,buildJson3,buildPlainText,window:env.window};
  vm.runInNewContext(fn("selectedCues")+"\n"+fn("exportContent"),context);
  assert.equal(context.selectedCues().length,2);
  const result=parseTimedText(context.exportContent());assert.equal(result.find(row=>row.text.startsWith("[备注]")).end,17);
  controls["export-include-notes"].checked=false;
  assert.equal(context.selectedCues().length,1);assert.ok(!context.exportContent().includes("[备注]"));
});


test("standalone note anchors do not hide an overlapping caption or its learning translation",()=>{
  const cues=[{id:1,start:0,end:10,text:"Spoken caption"},{id:2,start:2,end:5,text:""}];
  const translations={1:"译文"};
  assert.equal(renderer.activeCue(cues,3,translations).id,1);
  assert.equal(renderer.visibleNote(cues,{2:"备注"},3,1,style).id,2);
  const shown=learning.visibleTranslation(cues,translations,2.5,1,{learningVariant:"preview",readingSecondsPerTenChars:20});
  assert.equal(shown.cue.id,1);
  const translationOnly=[{id:3,start:2,end:5,text:""}];
  assert.equal(renderer.activeCue(translationOnly,3,{3:"译文"}).id,3);
});
