import {TASK_RULES} from "../shared/workflow.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { parseBatchTranslation } from "../shared/translator.js";
import { manualBatchMarker, parseManualResponses } from "../shared/manual-batches.js";
import { splitNoteField, splitTranslationReferences, mergeTranslationReferences, translationReferencesForCues, translationReferenceConflicts, updateSubtitleNotes, normalizeManualReply } from "../shared/subtitle-notes.js";
import { normalizeProject, storedProject, importTranslations, setProjectSegmentation } from "../shared/local-project.js";
import { restoreTranslation, saveTranslation, clearTranslation } from "../shared/translation-record.js";
import {normalizeSettings} from "../shared/settings.js";

const cues = [{id:7,text:"touch grass",start:0,end:2},{id:9,text:"hello",start:3,end:5},{id:10,text:"world",start:5,end:7}];
test("note reference footer is separate from batch replies and merges by source expression", () => {
  const text = "批次标识: VCT-12345678-B1of1\n1://////[touch grass] 网语\n翻译参考:\ntouch grass => 回到现实\nworld => 世界";
  const { body, references } = splitTranslationReferences(text);
  assert.match(body, /1:\/\/\/\/\/\//u);
  assert.deepEqual(references, [["touch grass", "回到现实"], ["world", "世界"]]);
  assert.equal(mergeTranslationReferences("Touch Grass => 接点地气", references), "Touch Grass => 接点地气\ntouch grass => 回到现实\nworld => 世界");
  assert.deepEqual(translationReferenceConflicts("Touch Grass => 接点地气", references), [["touch grass", "回到现实"]]);
  assert.deepEqual(translationReferenceConflicts("Touch Grass => 接点地气\ntouch grass => 回到现实", [["TOUCH GRASS", "接点地气"]]), []);
  assert.deepEqual(splitTranslationReferences("批次标识: VCT-12345678-B1of1\n无备注\n**翻译参考：**\n- touch grass => 回到现实").references, [["touch grass", "回到现实"]]);
  assert.deepEqual(splitTranslationReferences("1: 你好\n翻译参考: 无").references, []);
  assert.deepEqual(splitTranslationReferences("1: 你好\n翻译参考: touch grass => 回到现实").references, [["touch grass", "回到现实"]]);
  const perBatch = splitTranslationReferences("批次标识: VCT-12345678-B1of2\n1://////[touch grass] 网语\n翻译参考建议:\ntouch grass => 回到现实\n批次标识: VCT-12345678-B2of2\n1://////[The Line] 地名\n翻译参考:\nThe Line => 线峰");
  assert.equal((perBatch.body.match(/批次标识:/gu) || []).length, 2);
  assert.deepEqual(perBatch.references, [["touch grass", "回到现实"], ["The Line", "线峰"]]);
  assert.equal(translationReferencesForCues("touch grass => 回到现实\nThe Line => 线峰", [{text:"Touch grass!"},{text:"A scene about The Line."}], [0]), "touch grass => 回到现实");
  assert.equal(translationReferencesForCues("touch grass => 回到现实\nThe Line => 线峰", [{text:"Touch grass!"},{text:"A scene about The Line."}], [1]), "The Line => 线峰");
  assert.equal(translationReferencesForCues("C++ => C++语言\nAI => 人工智能", [{text:"Learning C++"},{text:"I said so"}], [1]), "");
  assert.deepEqual(splitTranslationReferences("翻译参考:\n没有分隔符").unrecognized, ["没有分隔符"]);
});
test("pure remarks never mark missing or empty translations complete", () => {
  const parsed = parseBatchTranslation(cues,[0,1,2],"1: /*[touch grass] 回到现实*/\n3: /**/",{allowEmpty:true});
  assert.equal(parsed.mapped.size,0);
  assert.equal(parsed.corrections.size,0);
  assert.equal(parsed.notes.get(7),"[touch grass] 回到现实");
  assert.equal(parsed.notes.get(10),"");
});
test("optional correction fields preserve blanks and exclude remark text from the original", () => {
  const parsed = parseBatchTranslation(cues,[0,1,2],"1: 去接触现实 /// Touch grass /*[touch grass] 网络调侃*/\n2: /// Hello /**/",{allowEmpty:true});
  assert.equal(parsed.mapped.get(7),"去接触现实");
  assert.equal(parsed.mapped.has(9),false);
  assert.equal(parsed.corrections.get(7),"Touch grass");
  assert.equal(parsed.corrections.get(9),"Hello");
  assert.equal(parsed.notes.get(7),"[touch grass] 网络调侃");
});
test("sparse remarks preserve batch-local numbers and repeated numbers across different batches", () => {
  const batches=[[0,1],[2]], key="video", a=manualBatchMarker(key,cues,batches[0],0,2), b=manualBatchMarker(key,cues,batches[1],1,2);
  const result=parseManualResponses(`批次标识: ${a}\n2: /*[hello] 备注一*/\n批次标识: ${b}\n1: /*[world] 备注二*/`,key,cues,batches);
  assert.equal(result.mapped.size,0);assert.equal(result.notes.get(9),"[hello] 备注一");assert.equal(result.notes.get(10),"[world] 备注二");
  assert.throws(()=>parseManualResponses(`批次标识: ${a}\n1: /*备注*/`,'other-video',cues,batches),/不符/u);
});
for(const text of ["1: /*未闭合", "4: /*越界*/", "1: /*外 /*内*/"]){
  test(`malformed remarks are rejected without applying partial changes: ${text}`,()=>assert.throws(()=>parseBatchTranslation(cues,[0,1,2],text,{allowEmpty:true})));
}
test("omitted/empty remarks preserve old notes, and exact equality is not a modification",()=>{
  const result=updateSubtitleNotes({7:"旧备注",9:"相同"},new Map([[7,""],[9,"相同"],[10,"新备注"]]));
  assert.deepEqual(result.notes,{7:"旧备注",9:"相同",10:"新备注"});assert.equal(result.summary,"备注新增 1 条、修改 0 条、未变 1 条");
  assert.equal(splitNoteField("译文 /// English /**/").body,"译文 /// English");
});
test("notes persist with the current version, backups and local workbench without duplicate mirrors",()=>{
  const book=restoreTranslation(null);
  const saved=saveTranslation(book,{translations:{7:"译文"},corrections:{},notes:{7:"[touch grass] 备注"},translationReferences:"touch grass => 回到现实",failed:[]});
  const project=normalizeProject({cues,...saved,style:{notePosition:"top-right",noteSize:18}});
  assert.equal(project.notes[7],"[touch grass] 备注");assert.equal(project.style.notePosition,"top-right");
  assert.equal(project.translationReferences,"touch grass => 回到现实");
  const stored=storedProject(project);assert.equal(Object.hasOwn(stored,"notes"),true);assert.equal(Object.hasOwn(stored,"translationReferences"),true);
  assert.equal(normalizeProject(stored).notes[7],project.notes[7]);
  assert.equal(normalizeProject(stored).translationReferences,"touch grass => 回到现实");
  assert.equal(restoreTranslation(saved).versions,undefined);
});
test("standalone workbench numbered remarks retain translations and source snapshots",()=>{
  const project=normalizeProject({cues,translations:{7:"旧译"}}), result=importTranslations(project,"7: /*[touch grass] 备注*/");
  assert.equal(result.translations[7],"旧译");assert.equal(result.notes[7],"[touch grass] 备注");assert.deepEqual(result.originalCues,project.originalCues);
});
test("remark style defaults and normalization remain separate from subtitle position",()=>{
  const settings=normalizeSettings({style:{overlayPosition:90,noteSize:100,noteWidth:0,notePosition:"bogus"}});
  assert.equal(settings.style.notePosition,"top-left");assert.equal(settings.style.noteSize,30);assert.equal(settings.style.noteWidth,20);assert.equal(settings.style.overlayPosition,90);
  assert.equal(settings.workflowPrompts.notes,TASK_RULES.notes);
});
test("remark renderer uses plain text and its own corner, follows gaps, reuses its node",()=>{
  const parent={appendChild(node){node.parentElement=this;}}, window={}, document={createElement:()=>({style:{},textContent:"",remove(){this.parentElement=null;}})};
  vm.runInNewContext(readFileSync(new URL('../overlay-renderer.js',import.meta.url),'utf8'),{window,document});
  const render=window.__vcOverlayRenderer.renderNote;
  const node=render(parent,"[x] <img src=x>",{notePosition:"top-left"});
  assert.equal(node.textContent,"[x] <img src=x>");assert.equal(node.style.left,"2%");assert.equal(node.style.top,"3%");
  assert.equal(render(parent,"",{},node),node);assert.equal(node.style.display,"none");
  render(parent,"备注",{noteEnabled:false,notePosition:"bottom-right"},node);
  assert.equal(node.style.display,"none");assert.equal(node.style.right,"2%");assert.equal(node.style.bottom,"3%");
});


test("compact third-field notes separate corrections and retain blank fields", () => {
  const result = parseBatchTranslation(cues, [0,1,2], "1: /// /// [touch grass｜回归现实] 网络调侃\n2: 改译 /// Hello /// [hello｜你好] 问候\n3: /// ///", {allowEmpty:true});
  assert.equal(result.notes.get(7), "[touch grass｜回归现实] 网络调侃");
  assert.equal(result.mapped.has(7), false); assert.equal(result.corrections.has(7), false);
  assert.equal(result.mapped.get(9), "改译"); assert.equal(result.corrections.get(9), "Hello");
  assert.equal(result.notes.get(9), "[hello｜你好] 问候");
  assert.equal(result.notes.get(10), ""); assert.equal(result.mapped.has(10), false);
});

test("chat Markdown wrappers and line-ending backslashes retain the old comment fields", () => {
  const text = "```text\n> **1:** `/*[touch grass] 解释*/`\\\n- **2: /// /**/**\\\n3: /// /// [world｜世界] 解释\n```";
  const result = parseBatchTranslation(cues, [0,1,2], text, {allowEmpty:true});
  assert.equal(result.mapped.size, 0);
  assert.equal(result.notes.get(7), "[touch grass] 解释");
  assert.equal(result.notes.get(9), ""); assert.equal(result.notes.get(10), "[world｜世界] 解释");
  assert.equal(normalizeManualReply("1: /**/"), "1: /**/");
  assert.equal(normalizeManualReply("1: /// /// 一\\2: /// /// 二"), "1: /// /// 一\n2: /// /// 二");
});

test("the reported sparse eight-batch layout imports notes despite an empty third heading", () => {
  const source = Array.from({length:800}, (_,index) => ({id:index+1,text:`English ${index+1}`}));
  const batches = Array.from({length:8}, (_,index) => Array.from({length:100}, (_,offset) => index*100+offset));
  const marker = index => manualBatchMarker("video", source, batches[index], index, 8);
  const first = [11,14,59,64,74,87].map(number => `${number}: /*[English] 说明*/\\`).join("\n");
  const second = [64,84].map(number => `${number}: /*[English] 说明*/\\`).join("\n");
  const reply = `批次标识: ${marker(0)}\\\n${first}\n批次标识: ${marker(1)}\\\n${second}\n批次标识: ${marker(2)}`;
  const result = parseManualResponses(reply, "video", source, batches);
  assert.equal(result.notes.size, 8); assert.equal(result.mapped.size, 0);
  assert.deepEqual([...result.notes.keys()], [11,14,59,64,74,87,164,184]);
  assert.equal(result.batchIndex, 1); assert.equal(result.batchCount, 2);
  assert.throws(() => parseManualResponses(reply.replace(marker(2),"VCT-deadbeef-B3of8"), "video", source, batches), /不符/);
});

test("empty and no-notes sections never complete translations and still validate their markers", () => {
  const batches = [[0,1],[2]], key="video";
  const a=manualBatchMarker(key,cues,batches[0],0,2), b=manualBatchMarker(key,cues,batches[1],1,2);
  const result=parseManualResponses(`## 备注\n**批次标识: ${a}**\n无备注\n批次标识: ${b}`,key,cues,batches);
  assert.equal(result.mapped.size,0); assert.equal(result.notes.size,0);
  assert.throws(()=>parseManualResponses(`1: /// /// 未归属\n批次标识: ${a}\n1: /// /// 正文`,key,cues,batches), /缺少批次/);
});



test("formatted notes accept repeated and unordered numbers while rejecting out-of-range numbers", () => {
  const repeated=parseBatchTranslation(cues,[0,1,2],"- **1:** /// /// 一\n- **1:** /// /// 二",{allowEmpty:true});
  assert.equal(repeated.notes.get(7),'二');
  const unordered=parseBatchTranslation(cues,[0,1,2],"2: /// /// 二\n1: /// /// 一",{allowEmpty:true});
  assert.equal(unordered.notes.size,2);
  assert.throws(()=>parseBatchTranslation(cues,[0,1,2],"**4: /// /// 越界**",{allowEmpty:true}),/编号/);
  assert.equal(splitNoteField("这条译文提到「备注:」但不是备注协议").hasNote,false);
});


test("ordinary two-field empty translations still complete, while extra separators are rejected",()=>{
  const ordinary=parseBatchTranslation(cues,[0,1,2],"1: ///",{allowEmpty:true});
  assert.equal(ordinary.mapped.get(7),"");assert.equal(ordinary.notes.size,0);
  assert.throws(()=>parseBatchTranslation(cues,[0,1,2],"1: 译文 /// English /// 备注 /// 多余",{allowEmpty:true}),/字段内/);
});



test("source repair and note output may be sparse without replacing a translation", () => {
  const batches = [[0, 1], [2]], key = "video";
  const a = manualBatchMarker(key, cues, batches[0], 0, 2);
  const b = manualBatchMarker(key, cues, batches[1], 1, 2);
  const result = parseManualResponses(`批次标识: ${a}\n1: /// Touch grass! ///\n2://////[hello] 寒暄\n批次标识: ${b}\n无修复或备注`, key, cues, batches);
  assert.equal(result.corrections.get(7), "Touch grass!");
  assert.equal(result.notes.get(9), "[hello] 寒暄");
  assert.equal(result.mapped.size, 0);
  assert.deepEqual([...result.missingPositions], [0, 1]);
  assert.deepEqual([...result.batchIndices], [0, 1]);
});

test("handles multi-batch reply with mid-batch and trailing translation references and range markers", () => {
  const testCues = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, text: `cue ${i + 1}` }));
  const testBatches = [[0, 1, 2, 3], [4, 5, 6, 7]], key = "video-test";
  const b1Marker = manualBatchMarker(key, testCues, testBatches[0], 0, 2);
  const b2Marker = manualBatchMarker(key, testCues, testBatches[1], 1, 2);

  const reply = `批次标识: ${b1Marker}
译文：
[1] 第一条译文
[2～3] 合并译文二三
[4] 第四条译文

备注：
[1] 「彩度」レイヤー：图层混合模式。

翻译参考:
彩度 => 饱和度
「彩度」レイヤー => 「饱和度」图层

---

批次标识: ${b2Marker}

译文：
[1] 第五条
[2-3] 第六七条
[4] 第八条

备注：
无

翻译参考:
无`;

  const { body, references } = splitTranslationReferences(reply);
  assert.equal(references.length, 2);
  assert.deepEqual(references[0], ["彩度", "饱和度"]);

  const result = parseManualResponses(body, key, testCues, testBatches);
  assert.equal(result.mapped.size, 8);
  assert.equal(result.notes.size, 1);
  assert.equal(result.notes.get(1), "「彩度」レイヤー：图层混合模式。");
  assert.equal(result.mapped.get(1), "第一条译文");
  assert.equal(result.mapped.get(2), "合并译文二三");
  assert.equal(result.mapped.get(3), "");
  assert.equal(result.mapped.get(5), "第五条");
  assert.equal(result.mapped.get(6), "第六七条");
  assert.equal(result.mapped.get(7), "");
});

test("recovers preamble content as preceding batch when first batch marker was omitted", () => {
  const testCues = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, text: `cue ${i + 1}` }));
  const testBatches = [[0, 1, 2], [3, 4, 5]], key = "video-preamble";
  const b2Marker = manualBatchMarker(key, testCues, testBatches[1], 1, 2);

  const replyWithoutB1Marker = `译文：
[1] 第一批第一句
[2-3] 第一批第二三句
备注：
[1] 「术语」：解释说明

翻译参考:
术语 => 解释

批次标识: ${b2Marker}
译文：
[1] 第二批第一句
[2-3] 第二批第二三句
备注：
无
翻译参考:
无`;

  const { body, references } = splitTranslationReferences(replyWithoutB1Marker);
  assert.equal(references.length, 1);
  const result = parseManualResponses(body, key, testCues, testBatches);
  assert.equal(result.mapped.size, 6);
  assert.equal(result.notes.get(1), "「术语」：解释说明");
  assert.equal(result.mapped.get(1), "第一批第一句");
  assert.equal(result.mapped.get(4), "第二批第一句");
});
