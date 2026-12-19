import test from "node:test";
import assert from "node:assert/strict";
import {SHARED_RULES,TASK_RULES,CONTENT_FORMAT_RULE,workflowOutputRule,buildWorkflowPrompt,selectWorkflowTasks} from "../shared/workflow.js";
import {buildPrompt,buildMultiBatchPrompt,translateCues} from "../shared/translator.js";
import {manualBatchMarker,parseManualResponses} from "../shared/manual-batches.js";
import {splitTranslationReferences} from "../shared/subtitle-notes.js";
import {loadSettings,patchUsageSettings} from "../shared/settings.js";
import {resolveApiTranslationSettings} from "../shared/api-profiles.js";
const cues=[{id:11,text:"one original"},{id:12,text:"two original"},{id:13,text:"three original"}];
const settings={processingTasks:{translation:true,notes:true},workflowPrompts:{shared:SHARED_RULES,...TASK_RULES},batchSize:100,targetLanguage:"中文",contextBefore:1,contextAfter:1,sourceCorrections:{11:"one repaired"},translationReferences:"term => 术语"};
test("translation, notes, format and information are clear and batches retain their numbered source",()=>{
 const batches=[[0,1],[2]].map((positions,i)=>({positions,marker:manualBatchMarker("video",cues,positions,i,2)}));
 const text=buildMultiBatchPrompt(cues,batches,settings,"English");assert.ok(text.startsWith('自然流畅'));assert.ok(text.indexOf("源语言：")>text.indexOf("【输出】"));assert.ok(text.indexOf("源语言：")<text.indexOf("共2条"));assert.match(text,/共2条/u);assert.doesNotMatch(text,/贴合语境与语气|每条核心含义/u);
 assert.match(text,/每号一行[^]*"item"[^]*"note"/u);assert.match(text,/自然流畅、简洁直观优先，准确其次/u);assert.match(text,/引语和强调用『』，嵌套用「」/u);assert.match(text,/\[1\]one repaired\n\[2\]two original/u);assert.match(text,/\[1\]three original/u);assert.doesNotMatch(text,/term => 术语|按勾选|按要求输出/u);
 assert.equal(text.split(CONTENT_FORMAT_RULE).length,2);assert.match(text,/"note"/u);assert.match(text,/1,"原文","注解"\],\s*\[2\]/u);
 const format=workflowOutputRule('translation',{translation:true,notes:true});assert.doesNotMatch(format,/无法分译|语境内意思|核心含义|只列相关/u);
 const custom=buildPrompt(cues,[0],{...settings,workflowPrompts:{shared:'我的共享要求',translation:'我的翻译要求',notes:'我的备注要求'}});assert.doesNotMatch(custom,/无法分译|语境内意思|核心含义/u);
 assert.match(text,/原文：\n\[1\]/u);assert.doesNotMatch(text,/上文（仅参考）：|下文（仅参考）：/u);
});
test("only source expressions present in selected batches inherit terminology",()=>{
 const chosen={...settings,translationReferences:"one => 一；term => 术语\ntwo original => 原文二"};
 const prompt=buildPrompt(cues,[0],chosen,"English");
 assert.match(prompt,/one => 一/u);
 assert.doesNotMatch(prompt,/term => 术语|two original => 原文二/u);
 const batches=[[0],[1]].map(positions=>({positions}));
 const multi=buildMultiBatchPrompt(cues,batches,chosen,"English");
 assert.match(multi,/one => 一\ntwo original => 原文二/u);
 assert.doesNotMatch(multi,/term => 术语/u);
 assert.equal(multi.match(/已有术语/g).length,1);
});
test("polish translation-only excludes original from input and neighboring context",()=>{
 const text=buildWorkflowPrompt(cues,[{positions:[1]}],settings,"English","polish",{repair:false,translation:true,notes:false},{12:"译文二"});
 assert.match(text,/译文：\n\[1\]译文二/u);assert.doesNotMatch(text,/one original|one repaired|two original|three original/u);assert.doesNotMatch(text,/网上冲浪大手子/u);
});

test("polish uses its own output block and treats supplied source as reference without changing saved prompts",()=>{
 const before=structuredClone(settings);
 const prompt=buildWorkflowPrompt(cues,[{positions:[0,1]}],settings,"English","polish",{sourceReference:true,translation:true,notes:false},{11:"译一",12:"译二"});
 assert.match(prompt,/"polish"/u);
 assert.match(prompt,/原文：\n\[1\]one repaired/u);
 assert.doesNotMatch(prompt,/【原文修复】|【文化备注】/u);
 assert.deepEqual(settings,before);
 const batches=[[0,1],[2]];
 const markers=batches.map((batch,i)=>manualBatchMarker("video",cues,batch,i,2));
 const reply=markers.map((marker,i)=>`批次标识: ${marker}\n润色：\n${batches[i].map((position,j)=>`[${j+1}]润色${position}`).join("")}`).join("\n");
 const result=parseManualResponses(reply,"video",cues,batches);
 assert.equal(result.areas.has("润色"),true);
 assert.equal(result.mapped.size,3);
});
test("single-task copy excludes unselected instructions without altering saved prompts",()=>{
 const before=structuredClone(settings);const text=buildPrompt(cues,[0,1],{...settings,processingTasks:{repair:false,translation:false,notes:true}},"English");
 assert.match(text,/"note"/u);assert.match(text,/文化梗或专业背景/u);assert.doesNotMatch(text,/将English字幕译为/u);assert.deepEqual(settings,before);
});
test("translation ignores unsolicited source edits and preserves prior repairs, notes and terminology",async()=>{
 const result=await translateCues({cues:cues.slice(0,2),settings,sourceLanguage:"English",existingCorrections:{11:"prior repair"},existingNotes:{13:"[old] old note"},request:async()=>"原文：\n[1]one repaired[2]two original\n译文：\n[1-2]合写译文\n备注：\n[1-2]「1984」此处引用小说\n[2]「term」另一条说明\n翻译参考:\nterm => 术语"});
 assert.deepEqual(result.failed,[]);assert.equal(result.corrections[11],"prior repair");assert.equal(result.translations[11],"合写译文");assert.equal(result.translations[12],"");assert.equal(result.translationRanges[11],12);assert.equal(result.notes[11],"「1984」此处引用小说");assert.equal(result.notes[12],"「1984」此处引用小说\n「term」另一条说明");assert.equal(result.notes[13],"[old] old note");
});
test("notes-only empty reply completes once and preserves translations and repairs",async()=>{
 let count=0;const result=await translateCues({cues:cues.slice(0,2),settings:{...settings,processingTasks:{repair:false,translation:false,notes:true}},existing:{11:"已有译文"},existingCorrections:{11:"earlier repair"},request:async()=>{count++;return "备注：\n无\n翻译参考:\n无";}});
 assert.equal(count,1);assert.deepEqual(result.failed,[]);assert.equal(result.translations[11],"已有译文");assert.equal(result.corrections[11],"earlier repair");
});
test("legacy source-only task cannot repair source during translation",async()=>{
 const result=await translateCues({cues:cues.slice(0,2),settings:{...settings,processingTasks:{repair:true,translation:false,notes:false}},request:async()=>"原文：\n[1]one repaired[2]two original"});
 assert.deepEqual(result.corrections,{});assert.deepEqual(result.translations,{});
});
test("complete translation accepts omitted remarks without retry",async()=>{
 let calls=0;const result=await translateCues({cues:cues.slice(0,1),settings,request:async()=>{calls++;return "译文：\n[1]译文";}});assert.deepEqual(result.failed,[]);assert.equal(calls,1);
});
test("translation, repairs and cultural notes use separate sections and keep their results separate",async()=>{
 const input=[{id:21,text:'I like slazik and fachism.'},{id:22,text:'Hello wurld.'}];
 const options={...settings,processingTasks:{translation:true,notes:true,wordFix:true},sourceCorrections:{}};
 let prompt='';
 const result=await translateCues({cues:input,settings:options,request:async text=>{
  prompt=text;
  return '译文：\n[1]我喜欢齐泽克[2]你好\n修复：\n1:slazik => Žižek\n1:fachism => fascism\n[2]wurld => world\n备注：\n1:『Žižek』哲学家';
 }});
 assert.match(prompt,/"item"[^]*"fix"[^]*"note"/u);
 assert.match(prompt,/"fix":\[\[1,"helo","hello"\]\]/u);
 assert.doesNotMatch(prompt,/在备注中写|编号:\[修复\]/u);
 assert.equal(result.translations[21],'我喜欢齐泽克');assert.equal(result.translations[22],'你好');
 assert.equal(result.corrections[21],'I like Žižek and fascism.');assert.equal(result.corrections[22],'Hello world.');
 assert.equal(result.notes[21],'『Žižek』哲学家');assert.deepEqual(result.unmatchedRepairs,[]);
});
test("repair-only tasks accept no changes and repair entries without adding notes",async()=>{
 const input=[{id:21,text:'Hello wurld.'}],options={...settings,processingTasks:{translation:false,notes:false,wordFix:true},sourceCorrections:{}};
 let calls=0;
 const corrected=await translateCues({cues:input,settings:options,request:async()=>{calls++;return '修复：\n[1]wurld => world';}});
 assert.equal(calls,1);assert.equal(corrected.corrections[21],'Hello world.');assert.deepEqual(corrected.notes,{});
 const unchanged=await translateCues({cues:input,settings:options,request:async()=> '修复：无'});
 assert.deepEqual(unchanged.failed,[]);assert.deepEqual(unchanged.corrections,{});
});
test("repair sections from multiple batches follow their own numbering",()=>{
 const input=[{id:21,text:'one mistak'},{id:22,text:'two mistak'}],batches=[[0],[1]];
 const markers=batches.map((batch,i)=>manualBatchMarker('video',input,batch,i,2));
 const reply=markers.map(marker=>`${marker}\n修复：\n[1]mistak => mistake`).join('\n');
 const parsed=parseManualResponses(reply,'video',input,batches);
 selectWorkflowTasks(parsed,{translation:false,notes:false,wordFix:true},input,{});
 assert.deepEqual([...parsed.corrections],[[21,'one mistake'],[22,'two mistake']]);assert.equal(parsed.notes.size,0);
});
test("translation can correct words in the notes section without requesting cultural notes or another call",async()=>{
 const input=[{id:21,text:'I like slazik and fachism.'}],options={...settings,processingTasks:{translation:true,notes:false,wordFix:true},workflowPrompts:{...settings.workflowPrompts,notes:'我的文化备注要求',wordFix:'仅修错词：[编号][修复]原文 => 修正'}};
 const prompt=buildPrompt(input,[0],options,'English');assert.match(prompt,/仅修错词/u);assert.doesNotMatch(prompt,/我的文化备注要求/u);
 let calls=0;const result=await translateCues({cues:input,settings:options,request:async()=>{calls++;return '译文：\n[1]我喜欢齐泽克。\n备注：\n[1][修复]slazik => Slavoj Žižek\n[1][修复]fachism => fascism\n[1]「art」文化备注';}});
 assert.equal(calls,1);assert.equal(result.corrections[21],'I like Slavoj Žižek and fascism.');assert.deepEqual(result.notes,{});assert.deepEqual(result.failed,[]);
 const noNotes=await translateCues({cues:input,settings:options,request:async()=> '译文：\n[1]译文'});assert.deepEqual(noNotes.corrections,{});assert.deepEqual(noNotes.failed,[]);
});
test("corrections coexist with cultural notes and unmatched repairs do not block translations",async()=>{
 const input=[{id:21,text:'I like slazik.'}],options={...settings,processingTasks:{translation:true,notes:true,wordFix:true}};
 const result=await translateCues({cues:input,settings:options,request:async()=> '译文：\n[1]我喜欢齐泽克。\n备注：\n[1][修复]slazik => Slavoj Žižek\n[1][修复]missing => found\n[1]「Žižek」哲学家'});
 assert.equal(result.translations[21],'我喜欢齐泽克');assert.equal(result.corrections[21],'I like Slavoj Žižek.');assert.equal(result.notes[21],'「Žižek」哲学家');assert.equal(result.unmatchedRepairs.length,1);assert.deepEqual(result.failed,[]);
});
test("approved single and range notes coexist with word fixes",async()=>{
 const input=[{id:21,text:'I like slazik.'},{id:22,text:'another sentence'},{id:23,text:'continues here'}];
 const result=await translateCues({cues:input,settings:{...settings,processingTasks:{translation:true,notes:true,wordFix:true}},request:async()=>
  '译文：\n[1]我喜欢齐泽克[2]另一句[3]接着说\n备注：\n1:『slazik』哲学家齐泽克\n[2-3]『another sentence』同一段背景\n1:[修复]slazik => Žižek'});
 assert.equal(result.notes[21],'『slazik』哲学家齐泽克');
 assert.equal(result.notes[22],'『another sentence』同一段背景');assert.equal(result.notes[23],result.notes[22]);
 assert.equal(result.corrections[21],'I like Žižek.');assert.deepEqual(result.failed,[]);
});
test("one paste imports several triple-task batches plus one terminology footer",()=>{
 const batches=[[0,1],[2]],markers=batches.map((b,i)=>manualBatchMarker("video",cues,b,i,2));
 const reply=`批次标识: ${markers[0]}\n原文：\n[1]one repaired[2]two original\n译文：\n[1]译一[2]译二\n备注：\n[2][term] 说明\n批次标识: ${markers[1]}\n原文：\n[1]three original\n译文：\n[1]译三\n备注：\n无\n翻译参考:\nterm => 术语`;
 const {body,references}=splitTranslationReferences(reply);const result=parseManualResponses(body,"video",cues,batches);assert.equal(result.mapped.size,3);assert.equal(result.notes.size,1);assert.equal(references.length,1);
});
test("0.9 task choices persist separately by scene while shared rule edits stay shared",async()=>{
 const data={};globalThis.chrome={storage:{local:{get:async keys=>Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys)?keys:[keys]).map(key=>[key,structuredClone(data[key])])),set:async values=>Object.assign(data,structuredClone(values))}}};
 try{assert.equal((await loadSettings("youtube")).cutLocalEnabled,false);await patchUsageSettings({cutLocalEnabled:true,processingTasks:{translation:true,notes:false,wordFix:true}},"youtube");assert.equal((await loadSettings("youtube")).processingTasks.wordFix,true);assert.equal((await loadSettings("youtube")).cutLocalEnabled,true);assert.equal((await loadSettings("local")).cutLocalEnabled,false);assert.equal((await loadSettings("local")).processingTasks.notes,true);
 }finally{delete globalThis.chrome;}
});
test("private API task rules override translation while retaining selected note instructions",()=>{
 const resolved=resolveApiTranslationSettings({...settings,apiProfiles:[{id:"private",independentPrompt:true,translationSettings:{promptTemplate:"ARCHIVED",workflowTranslation:"MY TASK"}}],activeApiProfileId:"private"});
 const text=buildPrompt(cues,[0],resolved);assert.match(text,/MY TASK/u);assert.match(text,/文化梗或专业背景/u);assert.doesNotMatch(text,/ARCHIVED/u);
});

test("translation and notes use existing repaired source without requesting another repair",()=>{
 const all=buildPrompt(cues,[0],settings);assert.match(all,/不跨分句/u);assert.doesNotMatch(all,/【原文修复】/u);assert.ok(all.indexOf("自然流畅")<all.indexOf('"note"'));
 const notes=buildPrompt(cues,[0],{...settings,processingTasks:{repair:false,translation:false,notes:true}});assert.match(notes,/"note"/u);assert.doesNotMatch(notes,/【原文修复】|【翻译原则】/u);
});
