import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { importProject, normalizeProject, applyProjectAnalysis, setProjectSegmentation, importTranslations, editProjectCue, splitProjectCue, mergeProjectCue, serializeProject } from "../shared/local-project.js";
import { buildSrt, buildVtt } from "../shared/captions.js";

const sample = "1\n00:00:00,000 --> 00:00:04,000\nRead slowly and notice every word.\n\n2\n00:00:05,000 --> 00:00:08,000\nTake time to understand the next idea.\n";
test("local import supports timed SRT/VTT/JSON3 and plain scripts without inventing times", () => {
  const project = importProject(sample, "sample.srt");
  assert.equal(project.cues.length, 2);
  assert.equal(project.title, "sample");
  assert.deepEqual(importProject(buildVtt(project.cues, {}, "original"), "sample.vtt").cues, project.cues);
  const plain = importProject("First sentence\nSecond sentence", "sample.txt");
  assert.equal(plain.cues[0].start, null);
  for (const format of ["vtt", "json"]) {
    const fixture = readFileSync(new URL(`./fixtures/slow-reading.${format}`, import.meta.url), "utf8");
    const loaded = importProject(fixture, `slow-reading.${format}`);
    assert.ok(loaded.cues.length > 100);
    assert.ok(loaded.cues.every(cue => cue.end > cue.start));
  }
});
test("editing preserves independent source, clears stale word timing, rejects invalid duration", () => {
  const original = normalizeProject({ cues: [{ id: 1, start: 0, end: 4, text: "Hello world", wordSpans: [{ text: "Hello", start: 0, end: 2 }, { text: "world", start: 2, end: 4 }] }] });
  const edited = editProjectCue(original, 1, { text: "Hello everyone", start: 1, translation: "大家好" });
  assert.equal(edited.originalCues[0].text, "Hello world");
  assert.equal(edited.originalCues[0].start, 0);
  assert.equal(original.cues[0].text, "Hello world");
  assert.equal(edited.cues[0].wordSpans, undefined);
  assert.throws(() => editProjectCue(edited, 1, { end: 0 }), /时间无效/u);
  assert.throws(() => editProjectCue(edited, 1, { start: null }), /时间无效/u);
  const restored = editProjectCue(edited, 1, original.originalCues[0]);
  assert.deepEqual(restored.cues[0].wordSpans, original.cues[0].wordSpans);
});
test("split/merge retain source identity and translations without fabricating alignment", () => {
  const project = importProject(sample, "sample.srt"); project.translations[1] = "慢慢读每个词";
  const split = splitProjectCue(project, 1, 2, 12);
  assert.equal(split.cues.length, 3);
  assert.equal(split.cues[0].end, split.cues[1].start);
  assert.equal(split.cues[1].id, 3);
  assert.equal(split.translations[1], project.translations[1]);
  assert.equal(split.translations[3], undefined);
  assert.deepEqual(split.originalCues, project.originalCues);
  const merged = mergeProjectCue(split, 1);
  assert.equal(merged.cues[0].text, project.cues[0].text);
  assert.deepEqual(merged.cues.map(cue => cue.id), [1, 2]);
  const corrected = normalizeProject({...project,corrections:{1:"Corrected first phrase",2:"Corrected second phrase"}});
  const divided = splitProjectCue(corrected,1,2,10);
  assert.equal(divided.cues[0].text,"Corrected");assert.equal(divided.corrections[1],undefined);
  const joined = mergeProjectCue(corrected,1);
  assert.equal(joined.cues[0].text,"Corrected first phrase Corrected second phrase");assert.equal(joined.corrections[1],undefined);
  assert.deepEqual(joined.originalCues,project.originalCues);
  assert.throws(() => splitProjectCue(project, 1, 0, 12), /字幕内部/u);
  assert.throws(() => splitProjectCue(project, 1, 2, 0), /拆分位置/u);
});
test("translation import aligns actual IDs or strict timestamps and never overwrites source", () => {
  const project = importProject(sample, "sample.srt");
  const translated = importTranslations(project, "1: 慢慢读 ///\n2: ///");
  assert.equal(translated.translations[1], "慢慢读");
  assert.equal(translated.translations[2], "");
  assert.deepEqual(translated.cues, project.cues);
  const repaired = importTranslations(translated,"1: 慢慢读 /// Corrected English");
  assert.equal(repaired.corrections[1],"Corrected English");
  assert.equal(importTranslations(repaired,"1: 慢慢读 ///").corrections[1],"Corrected English");
  assert.deepEqual(repaired.originalCues,project.originalCues);
  const timed = importTranslations(project, buildSrt(project.cues, { 1: "译一", 2: "译二" }, "translation"));
  assert.deepEqual(timed.translations, { 1: "译一", 2: "译二" });
  assert.throws(() => importTranslations(project, sample.replace("00:00:05,000", "00:00:06,000")), /时间轴与原文不一致/u);
  assert.throws(() => importTranslations(project, "Only one unnumbered line"), /行数必须/u);
});
test("local workbench imports separate translation, repair and note sections",()=>{
  const project=normalizeProject({cues:[{id:1,text:'I like slazik.'},{id:2,text:'Hello wurld.'}]});
  const reply='译文：\n[1]我喜欢齐泽克[2]你好\n修复：\n[1]slazik => Žižek\n[2]wurld => world\n备注：\n1:『Žižek』哲学家\n翻译参考：\nŽižek => 齐泽克';
  const result=importTranslations(project,reply);
  assert.equal(result.translations[1],'我喜欢齐泽克');assert.equal(result.translations[2],'你好');
  assert.equal(result.corrections[1],'I like Žižek.');assert.equal(result.corrections[2],'Hello world.');
  assert.equal(result.notes[1],'『Žižek』哲学家');assert.equal(result.translationReferences,'Žižek => 齐泽克');
  assert.equal(project.cues[0].text,'I like slazik.');
  const partial=importTranslations(project,'修复：\n[1]unknown => fixed');
  assert.equal(partial.importUnmatchedRepairs,1);assert.deepEqual(partial.corrections,{});
});
test("local workbench uses saved batch numbering for separate repair sections",()=>{
  const marker='VCT-a93f1112-B2of2';
  const project=normalizeProject({cues:[{id:1,text:'first'},{id:2,text:'Hello wurld.'}],batchRequests:{[marker.toLowerCase()]:{ids:[2]}}});
  const result=importTranslations(project,`${marker}\n修复：\n[1]wurld => world`);
  assert.equal(result.corrections[2],'Hello world.');assert.equal(result.corrections[1],undefined);
});
test("local import retains both conflicting and unrecognized references",()=>{
  const project=normalizeProject({cues:[{id:1,text:'art'}],translationReferences:'art => 艺术'});
  const result=importTranslations(project,'翻译参考：\nart => 美术\n请核对这项');
  assert.equal(result.translationReferences,'art => 艺术\nart => 美术\n请核对这项');
  assert.equal(result.importReferenceConflicts,1);
  assert.equal(result.importUnrecognizedReferences,1);
  assert.deepEqual(result.translations,project.translations);
});
test("saved project round-trips source, edited cues, translation and style without credentials", () => {
  const project = normalizeProject({ ...importProject(sample), apiKey: "secret", apiProfiles: [{ apiKey: "secret" }],
    style: { ktvEnabled: true, learningEnabled: true, overlayHorizontalScale: 70, apiKey: "secret" }, translations: { 1: "译文", 2: "" } });
  const edited = editProjectCue(project, 1, { text: "Edited words" });
  const saved = serializeProject(edited);
  assert.doesNotMatch(saved, /secret|apiKey|apiProfiles/u);
  assert.deepEqual(importProject(saved, "project.json"), edited);
  assert.equal(edited.originalCues[0].text, project.cues[0].text);
});
test("malformed project IDs and unsupported JSON do not silently create a wrong source", () => {
  assert.throws(() => importProject('{"translations":{"1":"译文"}}', "record.json"), /没有源字幕/u);
  assert.throws(() => normalizeProject({ cues: [{ id: 1 }, { id: 1 }] }), /编号无效或重复/u);
  assert.throws(() => importProject("WEBVTT\n\n00:00:00.000 --> bad\nOops", "bad.vtt"), /有效的时间轴/u);
  const script = importProject("[Music]\nHello", "notes.txt");
  assert.equal(script.cues.length, 2);
  const snapshot = normalizeProject({ cues: [{ id: 1, text: "Combined source sentence" }], rawCues: [{ id: 1, text: "Combined" }, { id: 2, text: "source sentence" }] });
  assert.equal(snapshot.originalCues[0].text, "Combined source sentence");
});


test('manual AI layouts survive project serialization and discard superseded layouts and translations',async()=>{
 const original=normalizeProject({cues:[{id:1,start:0,end:4,text:'First sentence. Next sentence.'}],translations:{1:'旧译文'},notes:{1:'旧备注'}});
 const cuts=[{id:1,start:0,end:2,text:'First sentence.'},{id:2,start:2,end:4,text:'Next sentence.'}];
 const cut=applyProjectAnalysis(original,cuts,{key:'12345678',localOnly:false,unresolvedCount:0});
 assert.deepEqual(cut.translations,{});assert.deepEqual(cut.notes,{});
 const restored=normalizeProject(JSON.parse(serializeProject(cut)));
 assert.equal(restored.aiWordPlan.key,'12345678');assert.equal('sourceLayouts' in restored,false);
 const raw=await setProjectSegmentation(restored,false);
 assert.equal(raw.aiWordPlan,undefined);assert.deepEqual(raw.translations,{});assert.deepEqual(raw.notes,{});
 assert.equal('sourceLayouts' in raw,false);
});

test('Japanese timed captions can be optimized without losing either layout’s work',async()=>{
 const raw=[{id:1,start:0,end:4,text:'今日は晴れです。明日は雨です。'}];
 const original=normalizeProject({cues:raw,translations:{1:'原来的译文'}});
 const optimized=await setProjectSegmentation(original,true);
 assert.equal(optimized.segmentationEnabled,true);assert.equal(optimized.cues.length,2);
 optimized.translations[1]='优化后的译文';
 const restored=await setProjectSegmentation(optimized,false);
 assert.equal(restored.translations[1],'原来的译文');
 const again=await setProjectSegmentation(normalizeProject(JSON.parse(serializeProject(restored))),true);
 assert.equal(again.translations[1],'优化后的译文');assert.deepEqual(again.rawCues,original.rawCues);
});
