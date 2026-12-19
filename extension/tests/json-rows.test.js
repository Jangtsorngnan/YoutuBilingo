import test from 'node:test';
import assert from 'node:assert/strict';

import {parseTranslationResponse} from '../shared/workflow-parser.js';
import {parseManualResponses,manualBatchMarker} from '../shared/manual-batches.js';
import {makeWordPlan,importWordReply} from '../shared/ai-segmentation.js';
import {splitTranslationReferences} from '../shared/subtitle-notes.js';
import {translateCues} from '../shared/translator.js';
import {readFileSync} from 'node:fs';
const cues=['helo','good','morning'].map((text,i)=>({text,id:i+10,start:i,end:i+1}));
const fields={translation:true,notes:true,wordFix:true};
const rows=(...items)=>items.map(v=>JSON.stringify(v)).join('\n');
test('numeric ranges, fixes, notes and terms round trip via API',async()=>{
 const result=await translateCues({cues,settings:{processingTasks:fields,batchSize:200,targetLanguage:'中文'},request:async prompt=>{
  assert.match(prompt,/JSON 对象/);
  return rows([1,1,'你好'],[2,3,'早安'],{fix:[1,'helo','hello']},{note:[2,3,'good morning','问候']},{term:['morning','早晨']});
 }});
 assert.deepEqual(result.failed,[]);
 assert.equal(result.translations[10],'你好');
 assert.equal(result.translationRanges[11],12);
 assert.equal(result.corrections[10],'hello');
 assert.equal(result.notes[12],'『good morning』问候');
 assert.match(result.translationReferences,/早晨/);
});
test('incomplete rows do not affect adjacent translations',()=>{
 const r=parseTranslationResponse(cues,[0,1,2],'[1,1,"你好"]\n[2,2,"截断\n[3,3,"早安"]');
 assert.deepEqual([...r.mapped],[[10,'你好'],[12,'早安']]);
 assert.deepEqual(r.missingPositions,[1]);
});
test('two JSONL batches with references and polish',()=>{
 const batches=[[0],[1,2]];
 const headers=batches.map((b,i)=>({batch:manualBatchMarker('v',cues,b,i,2)}));
 const {body,references}=splitTranslationReferences(rows(headers[0],[1,1,'你好'],{term:['hello','你好']},headers[1],{polish:[1,2,'早安']}));
 assert.equal(references.length,1);
 const parsed=parseManualResponses(body,'v',cues,batches);
 assert.equal(parsed.batchCount,2);
 assert.deepEqual([...parsed.mapped],[[10,'你好'],[11,'早安'],[12,'']]);
});
test('segmentation reads JSONL',()=>{
 const c=[{id:1,start:0,end:30,text:Array(26).fill('helo').join(' ')}];
 const plan=makeWordPlan(c);
 const b=plan.batches[0];
 importWordReply(plan,rows({batch:b.marker},...b.regions.map(r=>({cut:[r.first,r.last]}))));
 assert.ok(plan.results[b.marker]);
});
test('settings have a single compatibility page and no legacy selector',()=>{
 const html=readFileSync(new URL('../options.html',import.meta.url),'utf8');
 assert.equal(html.match(/id="settings-compatibility"/g).length,1);
 assert.doesNotMatch(html,/translation-format/);
});

import {buildWorkflowPrompt} from '../shared/workflow.js';
import {normalizeSettings} from '../shared/settings.js';
import {wordPlanPrompt,completeWordPlan} from '../shared/ai-segmentation.js';
test('old repair preferences revert to cue prompts, including combined tasks on long videos',()=>{
 const settings=normalizeSettings({cutTask:'repair',cutRepairTranslate:true,workflowPrompts:{wordRepair:'old word rules'},processingTasks:fields});
 const source=Array.from({length:1000},(_,i)=>({id:i+1,text:'one two three four five six seven eight nine ten'}));
 const prompt=buildWorkflowPrompt(source,[{positions:[998,999],marker:'VCT-12345678-B10of10'}],settings);
 assert.equal(settings.workflowPrompts.wordRepair,undefined);
 assert.equal(settings.cutTask,undefined);
 assert.doesNotMatch(prompt,/old word rules|"word"|10000:|"cut"|词号/u);
 assert.match(prompt,/\[1\]one two .* ten\n\[2\]one two/u);
 assert.match(prompt,/"fix".*"helo"[^]*"note"[^]*"term"/u);
 assert.match(prompt,/"batch":"VCT-12345678-B10of10"/u);
 assert.equal(prompt.match(/"batch":/gu).length,1);
 assert.doesNotMatch(prompt,/原标识/u);
 const api=buildWorkflowPrompt(source,[{positions:[998,999]}],normalizeSettings({processingTasks:{notes:false,wordFix:false}}));
 assert.doesNotMatch(api,/batch|"note"|"fix"|"cut"|词号/u);
});
test('independent cutting of a 10000 word unpunctuated cue honors batch size and retains all anchors',()=>{
 const text=Array.from({length:10000},(_,i)=>'w'+i).join(' ');
 const plan=makeWordPlan([{id:1,start:0,end:2000,text}],{cutLocalEnabled:false,cutBatchWords:800});
 assert.equal(plan.batches.length,13);
 for(const b of plan.batches){
   const prompt=wordPlanPrompt(plan,b);
   assert.ok(b.wordCount<=800);
   assert.equal(prompt.match(/"batch":/gu).length,1);
   assert.ok(prompt.includes(b.marker));
   assert.equal([...prompt.matchAll(/\d+:w\d+/gu)].length,b.wordCount);
   assert.doesNotMatch(prompt,/"word"|"fix"|"term"/u);
   importWordReply(plan,rows({batch:b.marker},{cut:[b.first,b.last]}));
 }
 const result=completeWordPlan(plan).cues;
 assert.equal(result.map(c=>c.text).join(' '),text);
 assert.equal(result[0].start,0);
 assert.equal(result.at(-1).end,2000);
});

test('each enabled group occurs once in a usable JSON example, with shared terms and context',()=>{
 const source=[{id:1,text:'helo'},{id:2,text:'helo again'}];
 const settings={processingTasks:fields,translationReferences:'helo => 你好',context:'讲座',videoContext:{background:'讲座'}};
 const batches=source.map((_,i)=>({positions:[i],marker:manualBatchMarker('v',source,[i],i,2)}));
 const prompt=buildWorkflowPrompt(source,batches,settings);
 const sample=prompt.split('【输出】\n')[1].split('\n\n')[0];
 const [data]=JSON.parse(sample.slice(sample.indexOf('[')));
 assert.deepEqual(Object.keys(data),['batch','item','fix','note','term']);
 assert.deepEqual(data.item.slice(1,3),[[2],[3]]);
 assert.match(sample,/后续只写编号/u);
 for(const key of ['item','fix','note','term'])assert.equal(sample.split('"'+key+'"').length,2);
 for(const text of ['helo => 你好','讲座'])assert.equal(prompt.split(text).length,2);
 assert.doesNotMatch(prompt,/JSONL|自动识别|无修改|无备注/u);
});
test('grouped API reply applies multiple fixes, notes and terms with compact and merged numbers',async()=>{
 const input=['11 labs','helo','morning'].map((text,i)=>({...cues[i],text}));
 const result=await translateCues({cues:input,settings:{processingTasks:fields,batchSize:200},request:async()=>JSON.stringify({
   term:[['hello','你好'],['morning','早晨']],item:[[1,'十一'],[2,3,'早安']],
   fix:[[1,'11 labs','ElevenLabs'],[2,'helo','hello']],note:[[1,'11 labs','品牌'],[2,3,'hello morning','问候']]
 })});
 assert.deepEqual(result.failed,[]);
 assert.equal(result.corrections[10],'ElevenLabs');
 assert.equal(result.corrections[11],'hello');
 assert.equal(result.translations[10],'十一');
 assert.equal(result.translationRanges[11],12);
 assert.equal(result.notes[10],'『11 labs』品牌');
 assert.equal(result.notes[12],'『hello morning』问候');
 assert.match(result.translationReferences,/hello => 你好\nmorning => 早晨/u);
});
test('manual grouped batches accept reordered keys, merged polish and Markdown fences',()=>{
 const batches=[[0],[1,2]];
 const [a,b]=batches.map((positions,i)=>manualBatchMarker('v',cues,positions,i,2));
 const json=JSON.stringify([{item:[[1,'你好']],batch:a,term:[['hello','你好']]},{batch:b,polish:[[1,2,'早安']]}],null,2);
 const {body,references}=splitTranslationReferences('\x60\x60\x60json\n'+json+'\n\x60\x60\x60');
 const parsed=parseManualResponses(body,'v',cues,batches);
 assert.deepEqual(references,[['hello','你好']]);
 assert.deepEqual([...parsed.mapped],[[10,'你好'],[11,'早安'],[12,'']]);
 assert.equal(parsed.translationRanges.get(11),12);
});
test('an incomplete grouped reply preserves complete rows and never imports a fix as a translation',()=>{
 const text='{"item":[[1,"你好"],\n[2,"缺引号],\n[3,"早安"]],\n"fix":[[1,"helo","hello"]],\n"term":[["morning","早晨"],["x"';
 const {body,references}=splitTranslationReferences(text);
 const result=parseTranslationResponse(cues,[0,1,2],body);
 assert.deepEqual([...result.mapped],[[10,'你好'],[12,'早安']]);
 assert.deepEqual(result.missingPositions,[1]);
 assert.equal(result.repairEntries.size,1);
 assert.deepEqual(references,[['morning','早晨']]);
});
test('standalone empty groups indicate no changes, and grouped cutting preserves word numbers',()=>{
 const batch=manualBatchMarker('v',cues,[0,1,2],0,1);
 for(const key of ['fix','note','polish']){
  const parsed=parseManualResponses(JSON.stringify({batch,[key]:[]}), 'v',cues,[[0,1,2]]);
  assert.equal(parsed.mapped.size,0);
 }
 const plan=makeWordPlan([{id:1,start:0,end:30,text:Array(26).fill('hey').join(' ')}]);
 const b=plan.batches[0];
 importWordReply(plan,JSON.stringify({batch:b.marker,cut:[[1,10],[11,26]]}));
 assert.ok(plan.results[b.marker]);
});

test('truncated compact JSON with a marker retains the first translation and both valid fixes',()=>{
 const marker=manualBatchMarker('v',cues,[0,1,2],0,1);
 const text='{"batch":"'+marker+'","item":[[1,"一"],[2,"二"]],"fix":[[1,"helo","hello"],\n[2,"damaged],\n[3,"morning","Morning"],';
 const result=parseManualResponses(text,'v',cues,[[0,1,2]]);
 assert.deepEqual([...result.mapped],[[10,'一'],[11,'二']]);
 assert.deepEqual([...result.repairEntries.keys()],[10,12]);
 assert.deepEqual(result.missingPositions,[2]);
});

test('previous-number links form one range through API and manual imports, without copying text',async()=>{
 const source=Array.from({length:135},(_,i)=>({id:i+501,text:'word '+i,start:i,end:i+1}));
 const positions=source.map((_,i)=>i);
 const item=[[132,'合并译文'],[133,132],[134,133],[135,'下一条']];
 const batch=manualBatchMarker('v',source,positions,0,1);
 const parsed=parseManualResponses(JSON.stringify({batch,item}),'v',source,[positions]);
 assert.deepEqual([...parsed.mapped],[[632,'合并译文'],[633,''],[634,''],[635,'下一条']]);
 assert.deepEqual([...parsed.translationRanges],[[632,634]]);
 const result=await translateCues({cues:source.slice(131),settings:{batchSize:4},request:async()=>JSON.stringify({item:[[1,'合并译文'],[2,1],[3,2],[4,'下一条']]})});
 assert.deepEqual(result.failed,[]);
 assert.equal(result.translationRanges[632],634);
 assert.equal(result.translations[635],'下一条');
});
test('a quoted number is text, a missing number remains missing and links cannot cross a gap',()=>{
 const result=parseTranslationResponse(cues,[0,1,2],JSON.stringify({item:[[1,'123'],[3,1]]}));
 assert.deepEqual([...result.mapped],[[10,'123']]);
 assert.deepEqual(result.missingPositions,[1,2]);
 const broken=parseTranslationResponse(cues,[0,1,2],JSON.stringify({item:[[1,'123'],[3,2]]}));
 assert.deepEqual(broken.missingPositions,[1,2]);
});

test('number-only continuations and loose trailing commas extend the same subtitle',()=>{
 for(const tail of ['[2],[3]','[2,],[3, ]','[2,""],[3,""]','[2,1],[3]']){
  const input='{"item":[[1,"保留 [9,]"],'+tail+']}';
  const parsed=parseTranslationResponse(cues,[0,1,2],input);
  assert.deepEqual([...parsed.mapped],[[10,'保留 [9,]'],[11,''],[12,'']]);
  assert.deepEqual([...parsed.translationRanges],[[10,12]]);
 }
 const partial=parseTranslationResponse(cues,[0,1,2],'{"item":[[1,"甲"],[3]]}');
 assert.deepEqual(partial.missingPositions,[1,2]);
});

test('a bare note number continues the prior note independently of translation ranges',()=>{
 const input={item:[[1,'甲'],[2,'乙'],[3]],note:[[1,'one','说明'],[2]]};
 const result=parseTranslationResponse(cues,[0,1,2],JSON.stringify(input));
 assert.deepEqual([...result.notes],[[10,'『one』说明'],[11,'『one』说明']]);
 assert.deepEqual([...result.translationRanges],[[11,12]]);
});
