import test from 'node:test';
import assert from 'node:assert/strict';
import {nextBatchAfterPositions,rememberManualBatch,manualBatchMarker,parseManualResponses} from '../shared/manual-batches.js';
import {planTranslationBatches} from '../shared/translator.js';
import {restoreTranslation,saveTranslation} from '../shared/translation-record.js';
import {normalizeProject} from '../shared/local-project.js';

const cues=Array.from({length:360},(_,index)=>({id:index+11,text:`Source ${index+11}`,start:index,end:index+1}));
const plan=size=>planTranslationBatches(cues,cues.map(c=>c.id),size);
test('150 to 120 and back preserves original local numbers for translation, repairs and notes',()=>{
 const registry={},old=plan(150);
 const marker=rememberManualBatch(registry,'video',cues,old[1],1,old.length);
 const result=parseManualResponses(`批次标识: ${marker}\n1: 译文 /// Corrected source /// [term] note\n150: ///`, 'video',cues,plan(120),registry);
 assert.equal(result.mapped.get(161),'译文');assert.equal(result.mapped.get(310),'');
 assert.equal(result.corrections.get(161),'Corrected source');assert.match(result.notes.get(161),/note/);
 assert.equal(result.replanned,true);
 const second=rememberManualBatch(registry,'video',cues,plan(120)[1],1,3);
 const back=parseManualResponses(`批次标识: ${second}\n120: 末项`, 'video',cues,old,registry);
 assert.equal(back.mapped.get(250),'末项');
});
test('existing marker can prove a prior partition without a saved request',()=>{
 const old=plan(150),marker=manualBatchMarker('video',cues,old[1],1,old.length);
 const result=parseManualResponses(`批次标识: ${marker}\n1: 旧批`, 'video',cues,plan(120));
 assert.equal(result.mapped.get(161),'旧批');
 assert.throws(()=>parseManualResponses(`批次标识: ${marker}\n1: 旧批`, 'other-video',cues,plan(120)),/不符/);
});
test('two small old batches can both fall in one current batch without being rejected as duplicates',()=>{
 const registry={},old=plan(30);
 const a=rememberManualBatch(registry,'video',cues,old[0],0,old.length);
 const b=rememberManualBatch(registry,'video',cues,old[1],1,old.length);
 const result=parseManualResponses(`批次标识: ${a}\n30: A\n批次标识: ${b}\n1://////[term] B`, 'video',cues,plan(120),registry);
 assert.equal(result.mapped.get(40),'A');assert.match(result.notes.get(41),/B/);
 assert.equal(result.batchCount,2);
 const repeated=parseManualResponses(`批次标识: ${a}\n1: A\n批次标识: ${a}\n1: 新 A\n2: B`, 'video',cues,plan(120),registry);
 assert.equal(repeated.mapped.get(11),'新 A');assert.equal(repeated.mapped.get(12),'B');assert.equal(repeated.batchCount,1);
});
test('saved request maps survive version and local project round trip but reject changed source or version',()=>{
 const registry={},old=plan(150),marker=rememberManualBatch(registry,'video',cues,old[0],0,old.length);
 const book=restoreTranslation(null),saved=saveTranslation(book,{batchRequests:registry});
 const project=normalizeProject({...saved,cues});
 const restored=restoreTranslation(JSON.parse(JSON.stringify(project))).batchRequests;
 assert.equal(parseManualResponses(`批次标识: ${marker}\n1: A`,'video',cues,plan(120),restored).mapped.get(11),'A');
 assert.throws(()=>parseManualResponses(`批次标识: ${marker}\n1: A`,'video:another-version',cues,plan(120),restored),/不符/);
 const changed=structuredClone(cues);changed[0].text='Different source';
 assert.throws(()=>parseManualResponses(`批次标识: ${marker}\n1: A`,'video',changed,plan(120),restored),/源字幕不符/);
});

test('polish expected rows and continuation use the original source range after repartitioning',()=>{
 const registry={},old=plan(200),marker=rememberManualBatch(registry,'video',cues,old[0],0,old.length);
 registry[marker.toLowerCase()].polishIds=[cues[0].id,cues[199].id];
 const result=parseManualResponses(`批次标识: ${marker}\n1: A ///\n200: B ///`,'video',cues,plan(80),registry);
 assert.deepEqual(result.polishPositions,[0,199]);
 assert.equal(nextBatchAfterPositions(plan(80),result.requestPositions),2);
 assert.equal(nextBatchAfterPositions(plan(80),result.requestPositions,[0,1,3]),3);
});
