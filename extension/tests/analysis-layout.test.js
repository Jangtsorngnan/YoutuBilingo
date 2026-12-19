import test from 'node:test';
import assert from 'node:assert/strict';
import {makeWordPlan,importWordReply,completeWordPlan} from '../shared/ai-segmentation.js';
import {setProjectSegmentation,importProject} from '../shared/local-project.js';
test('AI cutting refuses rewritten text',()=>{
 const plan=makeWordPlan([{start:0,end:4,text:Array.from({length:24},(_,i)=>`word${i}`).join(' ')}]);
 assert.throws(()=>importWordReply(plan,`批次标识: ${plan.batches[0].marker}\n1-24: Repaired sentence.`),/无法识别切分项/);
 assert.deepEqual(plan.results,{});
});
test('local explicit analysis rejects an invalid layout before changing the source',async()=>{
 const project=importProject('1\n00:00:00,000 --> 00:00:03,000\nFirst sentence. Second sentence.\n','input.srt');
 const before=structuredClone(project);
 await assert.rejects(setProjectSegmentation(project,true,async raw=>raw),/跨越句末标点/);
 assert.deepEqual(project,before);
});
