import {containsGeneratedBatch} from "../shared/settings.js";
import test from "node:test";
import assert from "node:assert/strict";
import {manualBatchMarker,rememberManualBatch,parseManualResponses} from "../shared/manual-batches.js";
import {expandTranslationRanges,restoreTranslation,saveTranslation} from "../shared/translation-record.js";
import {parseArticleTranslation} from "../shared/translator.js";
const cues=[{id:11,text:"Original one"},{id:12,text:"Original two"}];
const marker=manualBatchMarker("v",cues,[0,1],0,1);
const read=body=>parseManualResponses(`批次标识: ${marker}\n${body}`,"v",cues,[[0,1]]);

test("article markers alone identify translations independently of punctuation and line breaks",()=>{
 const result=read("[1]第一句。第二句\n接下来，[2]第二条.");
 assert.deepEqual([...result.mapped],[[11,"第一句 第二句 接下来，"],[12,"第二条"]]);
});
test("original/translation areas share numbering without interpreting literal delimiters as notes",()=>{
 const result=read("原文：\n[1]Original one repaired.\n[2]\n译文：\n[1]内容 /// 字符[2]");
 assert.deepEqual([...result.corrections],[[11,"Original one repaired."]]);
 assert.deepEqual([...result.mapped],[[11,"内容 /// 字符"],[12,""]]);assert.equal(result.notes.size,0);
});
test("source-only blank markers preserve all existing content",()=>{
 const result=read("原文：\n[1][2]");assert.equal(result.mapped.size,0);assert.equal(result.corrections.size,0);
});

test("polish blocks import as translations while preserving their task identity across batches",()=>{
 const result=read("润色：\n[1]润色后第一句。[2]润色后第二句");
 assert.deepEqual([...result.mapped],[[11,"润色后第一句"],[12,"润色后第二句"]]);
 assert.equal(result.areas.has("润色"),true);
 assert.equal(result.corrections.size,0);
 const sparse=read('润色：\n[2]只改第二句');
 assert.deepEqual([...sparse.mapped],[[12,'只改第二句']]);
 assert.deepEqual({...{11:'保留第一句',12:'旧第二句'},...Object.fromEntries(sparse.mapped)},{11:'保留第一句',12:'只改第二句'});
 assert.equal(read('润色：无').mapped.size,0);
 const registry={};rememberManualBatch(registry,'v',cues,[0,1],0,1);registry[marker.toLowerCase()].polishIds=[11,12];
 assert.equal(parseManualResponses(`${marker}\n无`,'v',cues,[[0,1]],registry).areas.has('润色'),true);
 const mixed=read("译文：\n[1]旧译文\n润色：\n[1]新译文");
 assert.equal(mixed.mapped.get(11),'新译文');assert.equal(mixed.areas.has('译文'),true);assert.equal(mixed.areas.has('润色'),true);
 assert.equal(read("译文：\n[1]正文\n润色：无修改").mapped.get(11),'正文');
 assert.equal(read("译文：\n[1]一版\n润色：\n[1]二版\n译文：\n[1]最终版").mapped.get(11),'最终版');
});
test("polish cleanup preserves decimal points, links and abbreviations",()=>{
 const result=read("译文：\n[1]Dr. Lee说值是3.14。链接 https://example.com/a.b [2]U.S. 风格.");
 assert.equal(result.mapped.get(11),"Dr. Lee说值是3.14 链接 https://example.com/a.b");
 assert.equal(result.mapped.get(12),"U.S. 风格");
 assert.deepEqual([...read('[[1]]第一条[[2]]第二条').mapped],[...read('[1]第一条[2]第二条').mapped]);
});
test("article IDs align out of order and later repeated translations replace earlier ones",()=>{
 assert.deepEqual([...read('[2]b[1]a').mapped].sort((a,b)=>a[0]-b[0]),[[11,'a'],[12,'b']]);
 assert.deepEqual([...read('[1]a[1]a[2]b').mapped],[[11,'a'],[12,'b']]);
 assert.deepEqual(read('[2]b').missingPositions,[0]);
 assert.deepEqual([...read('译文：\n[1]a\n译文：\n[2]b').mapped],[[11,'a'],[12,'b']]);
 assert.equal(read('译文：\n以下为结果[1]a').mapped.get(11),'a');
 assert.equal(read('[1]a[1]b').mapped.get(11),'b');
 assert.throws(()=>read('[3]bad'));
});

test("later translations replace overlapping ranges without attaching old empty followers to new text",()=>{
 const source=Array.from({length:4},(_,i)=>({id:i+1,text:`line ${i+1}`}));
 const result=parseArticleTranslation(source,[0,1,2,3],'译文：[1-3]旧合译[2]更新的第二句[4]第四句');
 assert.deepEqual([...result.mapped],[[1,'旧合译'],[2,'更新的第二句'],[3,''],[4,'第四句']]);
 assert.equal(result.translationRanges.size,0);
 const replaced=parseArticleTranslation(source,[0,1,2,3],'译文：[1-3]旧合译[2-3]更新的合译[4]第四句');
 assert.equal(replaced.translationRanges.get(2),3);assert.equal(replaced.translationRanges.has(1),false);
});

test("multiple notes for one article number merge without rejecting or overwriting its translation",()=>{
 const result=read("原文：\n[1]Original one[2]Original two\n译文：\n[1]译文一[2]译文二\n备注：\n[2][Pandemonium] 《万魔殿》\n[2][John Martin] 约翰·马丁\n[2][John Martin] 约翰·马丁");
 assert.equal(result.mapped.get(12),"译文二");
 assert.equal(result.notes.get(12),"[Pandemonium] 《万魔殿》\n[John Martin] 约翰·马丁");
 assert.equal(result.notes.size,1);
 const reordered=read("备注：\n[2]备注二[1]备注一[2]补充备注二");
 assert.equal(reordered.notes.get(11),"备注一");assert.equal(reordered.notes.get(12),"备注二\n补充备注二");
 assert.throws(()=>read("备注：\n[3]越界备注"),/越界/u);
 assert.equal(read("原文：\n[1]Original one[1]Original one changed").corrections.get(11),'Original one changed');
 assert.equal(read("润色：\n[1]润色一[1]润色二").mapped.get(11),'润色二');
});


test("copied article batches cannot be mistaken for a reusable default template",()=>{
 assert.equal(containsGeneratedBatch(`批次标识: ${marker}\n译文：\n[1]正文[2]正文`),true);
 assert.equal(containsGeneratedBatch("各区域使用 [编号]内容，批次标识按原样返回"),false);
});

test("note ranges cover batch subtitle IDs and merge overlapping single notes without changing translations",()=>{
 const source=Array.from({length:100},(_,i)=>({id:11+i*3,text:`Source ${i+1}`}));
 const batch=source.map((_,i)=>i),key=manualBatchMarker('range-video',source,batch,0,1);
 const readRange=body=>parseManualResponses(`批次标识: ${key}\n${body}`,'range-video',source,[batch]);
 const result=readRange('备注：\n[14-16][sequence] 序列，《诡秘之主》非凡者等级体系。\n[15][term] 补充。\n[40–42][Divination] 占卜，克莱恩的能力。\n[51-53][Daxter] 达克斯特，心理炼金术士。');
 for(const number of [14,16])assert.equal(result.notes.get(source[number-1].id),'[sequence] 序列，《诡秘之主》非凡者等级体系。');
 assert.equal(result.notes.get(source[14].id),'[sequence] 序列，《诡秘之主》非凡者等级体系。\n[term] 补充。');
 assert.equal(result.notes.size,9);assert.equal(result.mapped.size,0);assert.equal(result.corrections.size,0);
 for(const range of ['0-2','16-14','99-101'])assert.throws(()=>readRange(`备注：\n[${range}]越界`),/越界/u);
 const merged=readRange('译文：\n[14-16]合并译文');
 assert.equal(merged.mapped.get(source[13].id),'合并译文');
 assert.equal(merged.mapped.get(source[14].id),'');
 assert.equal(merged.mapped.get(source[15].id),'');
 assert.equal(merged.translationRanges.get(source[13].id),source[15].id);
});

test('explicit blank followers share a translation across playback and persisted records without bridging missing IDs',()=>{
 const source=Array.from({length:62},(_,i)=>({id:i+34,text:`Source ${i+1}`}));
 const positions=source.map((_,i)=>i);
 const result=parseArticleTranslation(source,positions,'[36]人类第一次从太空拍摄地球照片\n[37]\n[38]是在1946年，\n[59]所以，我不知道按时间线我们讲到哪了\n[60]\n[61]好了，理论时间到。');
 assert.deepEqual([...result.translationRanges],[[69,70],[92,93]]);
 assert.equal(result.mapped.get(70),'');assert.equal(result.mapped.has(71),true);
 const record=restoreTranslation(JSON.parse(JSON.stringify(saveTranslation(restoreTranslation(null),{translations:Object.fromEntries(result.mapped),translationRanges:Object.fromEntries(result.translationRanges)}))));
 const display=expandTranslationRanges(source,record.translations,record.translationRanges);
 assert.equal(display[69],display[70]);assert.equal(display[92],display[93]);assert.notEqual(display[70],display[71]);
 const leading=read('[1][2]正文');assert.equal(leading.translationRanges.size,0);
 const missing=read('[1]正文');assert.equal(missing.translationRanges.size,0);assert.deepEqual(missing.missingPositions,[1]);
 const gap=parseArticleTranslation(source,[0,2],'[1]正文[2]');assert.equal(gap.translationRanges.size,0);
 const extended=parseArticleTranslation(source,positions,'润色：[1-2]正文[3][4]下一条');assert.deepEqual([...extended.translationRanges],[[34,36]]);
 const punctuation=read('[1]正文[2]。');assert.equal(punctuation.translationRanges.size,0);
});
