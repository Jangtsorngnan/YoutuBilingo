import {mergeTranslationReferences,splitTranslationReferences} from "../shared/subtitle-notes.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseJson3} from '../shared/captions.js';
import {makeWordPlan,localWordPlan,wordPlanPrompt,wordBatchStatus,wordPlanProgress,restoreWordProgress,importWordReply,failWordBatch,completeWordPlan} from '../shared/ai-segmentation.js';
import {planTranslationBatches,buildMultiBatchPrompt,translateCues} from '../shared/translator.js';
import {sourceCuesForPrompt,cleanSubtitleDisplay,subtitleTranslationText} from '../shared/subtitle-cleanup.js';
import {remapTranslationLayout} from "../shared/translation-record.js";
import {normalizeSettings} from '../shared/settings.js';
import {prepareWordStream} from '../shared/segmenter.js';
import {analyzeLocalCues,segmentationSourceCues} from '../shared/local-segmentation.js';
import {normalizeProject,setProjectSegmentation} from '../shared/local-project.js';
const text='A brief opening statement. '+Array.from({length:22},(_,i)=>`alpha${i}`).join(' ')+'. A brief middle statement. '+Array.from({length:24},(_,i)=>`beta${i}`).join(' ')+'. A brief ending statement.';
const cue=()=>({id:1,start:0,end:30,text});
const reply=(b,split=false)=>`批次标识: ${b.marker}\n`+b.regions.map(r=>split?`${r.first}-${r.first+10}\n${r.first+11}-${r.last}`:`${r.first}-${r.last}`).join('\n');
test('cutting hides speaker markers from AI while retaining the original speaker boundary',()=>{
 const source=[{id:1,start:0,end:2,text:'>> Hello world.'}],settings=normalizeSettings({cutTask:'repair',cutLocalEnabled:false});
 const plan=makeWordPlan(source,settings),batch=plan.batches[0];
 assert.equal(plan.stream.words[0].breakBefore,true);
 assert.doesNotMatch(wordPlanPrompt(plan,batch,settings),/>>/u);
 assert.equal(source[0].text,">> Hello world.");
 assert.match(wordPlanPrompt(plan,batch,{...settings,clearSpeakerMarkers:false}),/>> Hello/u);
});
test('automatic local cutting defaults off and obsolete automatic cutting choices cannot affect processing',()=>{
 const s=normalizeSettings({processingStage:'segmentation',aiSegmentationBeforeTranslation:true,cutBatchWords:5000});
 assert.equal(s.englishSegmentationEnabled,false);assert.equal(s.cutLongWords,20);assert.equal(s.cutBatchWords,5000);
 assert.equal('processingStage' in s,false);assert.equal('aiSegmentationBeforeTranslation' in s,false);
});
test('automatic cutting and the local workbench use the same rules and honor stage selections',async()=>{
 const source=[cue()],settings={cutPauseEnabled:false};
 assert.deepEqual(analyzeLocalCues(source,settings),completeWordPlan(localWordPlan(makeWordPlan(source,settings))).cues);
 const project=await setProjectSegmentation(normalizeProject({cues:source}),true,undefined,settings);
 assert.deepEqual(project.cues,normalizeProject({cues:analyzeLocalCues(source,settings)}).cues);
 const uncut=await setProjectSegmentation(normalizeProject({cues:source}),true,undefined,
  {cutPauseEnabled:false,cutGrammarEnabled:false});
 assert.equal(uncut.cues.length,5);assert.equal(uncut.cues.map(c=>c.text).join(' '),text);
 const off=await setProjectSegmentation(project,false);
 const changed=await setProjectSegmentation(off,true,undefined,{cutPauseEnabled:false,cutGrammarEnabled:false});
 assert.equal(changed.cues.length,5);
 const changedInPlace=await setProjectSegmentation(project,true,undefined,{cutPauseEnabled:false,cutGrammarEnabled:false});
 assert.equal(changedInPlace.cues.length,5);
 const anchored=parseJson3(JSON.parse(readFileSync(new URL('./fixtures/slow-reading.json',import.meta.url),'utf8')));
 const state={rawCues:anchored,baseCues:anchored,sourceSnapshotKey:'original',settings:normalizeSettings(),corrections:{}};
 const env=vm.createContext({wordBatchStatus,wordPlanProgress,restoreWordProgress,structuredClone,state,preparationPlan:null,preparationSource:null,makeWordPlan,prepareWordStream,segmentationSourceCues});
 vm.runInContext([fn('preparationSignature'),fn('currentWordPlan')].join('\n'),env);
 const first=env.currentWordPlan();
 for(const patch of [{},{cutPauseEnabled:false},{cutGrammarEnabled:false},{cutPauseEnabled:true},{cutGrammarEnabled:true}]){
  state.settings={...state.settings,...patch};
  const result=completeWordPlan(localWordPlan(env.currentWordPlan()));
  state.baseCues=normalizeProject({cues:result.cues}).cues;state.sourceSnapshotKey=result.wordPlan.key;
 }
 const restored=env.currentWordPlan();
 assert.deepEqual(restored.preEnds,first.preEnds);
 assert.deepEqual(restored.stream.words.map(w=>[w.text,w.start,w.end,w.endIsNextStart,w.cueGapBefore]),first.stream.words.map(w=>[w.text,w.start,w.end,w.endIsNextStart,w.cueGapBefore]));

});
test('long regions share a budget with global word IDs and continuous article input',()=>{
 const source=[cue()],before=structuredClone(source),plan=makeWordPlan(source);
 assert.equal(plan.batches.length,1);assert.equal(plan.batches[0].regions.length,2);assert.equal(plan.batches[0].wordCount,46);
 assert.deepEqual(source,before);const prompt=wordPlanPrompt(plan,plan.batches[0]);
 assert.match(prompt,/\[5-26\]\n5:alpha0 6:alpha1/);assert.match(prompt,/\[31-54\]\n31:/u);assert.doesNotMatch(prompt,/本批编号/u);assert.match(prompt,/"cut":\[\[1,8\],\s*\[9,16\]\]/);assert.match(prompt,/不改原词/);
 importWordReply(plan,reply(plan.batches[0],true));const result=completeWordPlan(plan);
 assert.equal(result.cues.length,7);assert.equal(result.cues.map(c=>c.text).join(' '),text);
 assert.equal(result.cues[0].start,0);assert.equal(result.cues.at(-1).end,30);
});
test('request budget groups whole regions without creating forced subtitle boundaries',()=>{
 const plan=makeWordPlan([cue()],{cutBatchWords:30});assert.deepEqual(plan.batches.map(b=>b.wordCount),[22,24]);
 const huge=makeWordPlan([{start:0,end:100,text:Array.from({length:800},(_,i)=>`word${i}`).join(' ')}]);
 assert.equal(huge.batches.length,1);assert.equal(huge.batches[0].wordCount,800);assert.equal(completeWordPlan(localWordPlan(huge)).cues.length,1);
});
test('range replies reject gaps, overlap, reversal and extra words atomically',()=>{
 const longText=Array.from({length:52},(_,i)=>`alpha${i}${i===25?',':''}`).join(' ');
 const source=[{id:1,start:0,end:52,text:longText}],flexible=makeWordPlan(source,{cutPauseEnabled:false});
 assert.deepEqual(flexible.regions.map(r=>[r.first,r.last]),[[1,26],[27,52]]);
 const marker=flexible.batches[0].marker;
 const prompt=wordPlanPrompt(flexible,flexible.batches[0]);
 assert.match(prompt,/\[1-52\]/u);assert.doesNotMatch(prompt,/\[1-26\]|\[27-52\]/u);
 importWordReply(flexible,`${marker} 1-20 21-36 37-52`);
 const merged=completeWordPlan(flexible);assert.deepEqual(merged.cues.map(c=>c.wordRange),[[1,20],[21,36],[37,52]]);
 assert.equal(merged.cues.map(c=>c.text).join(' '),longText);
 const hard=makeWordPlan([{...source[0],text:longText.replace(',','.')}],{cutPauseEnabled:false});
 importWordReply(hard,`${hard.batches[0].marker} 1-20 21-36 37-52`);
 assert.deepEqual(completeWordPlan(hard).cues.map(c=>c.wordRange),[[1,20],[21,26],[27,36],[37,52]]);
 const words=longText.replace(',','').split(' ');
 const paused=makeWordPlan([{id:1,start:0,end:54,text:words.join(' '),wordSpans:words.map((text,i)=>({text,start:i+(i>=26?2:0),end:i+(i>=26?2:0)+.8}))}]);
 assert.deepEqual(paused.regions.map(r=>[r.first,r.last]),[[1,26],[27,52]]);
 assert.ok(paused.stream.locked.includes(26));assert.ok(!paused.stream.requiredEnds.includes(26));
 importWordReply(paused,`${paused.batches[0].marker} 1-20 21-36 37-52`);
 assert.deepEqual(completeWordPlan(paused).cues.map(c=>c.wordRange),[[1,20],[21,36],[37,52]]);
 const reported=makeWordPlan([{id:1,start:0,end:1659,text:Array.from({length:1659},(_,i)=>`alpha${i}`).join(' ')}],{cutPauseEnabled:false});
 reported.stream.locked=[1640,1659];reported.stream.requiredEnds=[1659];reported.staticEnds=[1623];
 reported.batches=[{marker:'VCS-448a1369-B1',regions:[{first:1624,last:1640},{first:1641,last:1659}]}];
 importWordReply(reported,'VCS-448a1369-B1 1624-1632 1633-1639 1640-1651 1652-1655 1656-1659');
 assert.deepEqual(reported.results['VCS-448a1369-B1'].ends,[1632,1639,1651,1655,1659]);
 const separate=makeWordPlan(source,{cutPauseEnabled:false,cutBatchWords:30});
 assert.throws(()=>importWordReply(separate,`${separate.batches[0].marker} 1-20 21-36`),/越界/u);
 for(const line of ['5-27','5-14\n14-26','5-26\n28-52','26-5']) {
  const plan=makeWordPlan([cue()]);assert.throws(()=>importWordReply(plan,`批次标识: ${plan.batches[0].marker}\n${line}`));assert.deepEqual(plan.results,{});
 }
 const plan=makeWordPlan([cue()],{cutBatchWords:30}),[a,b]=plan.batches;
 assert.throws(()=>importWordReply(plan,reply(a)+`\n批次标识: ${b.marker}\n${b.first}-${b.last+1}`));assert.deepEqual(plan.results,{});
});
test('failed batches preserve local results and can be retried independently',()=>{
 const plan=makeWordPlan([cue()],{cutBatchWords:30}),[a,b]=plan.batches;
 failWordBatch(plan,a.marker,'bad ranges');importWordReply(plan,reply(b,true));const result=completeWordPlan(plan);
 assert.equal(result.failedCount,1);assert.equal(result.cues.map(c=>c.text).join(' '),text);
 delete plan.results[a.marker];importWordReply(plan,reply(a,true));assert.equal(completeWordPlan(plan).failedCount,0);
 assert.notEqual(completeWordPlan(plan).wordPlan.key,result.wordPlan.key);assert.equal('stream' in result.wordPlan,false);
});
test('all-text AI mode also falls back to conservative local cuts',()=>{
 const plan=makeWordPlan([cue()],{cutLocalEnabled:false});for(const b of plan.batches)failWordBatch(plan,b.marker,'rejected');
 const result=completeWordPlan(plan);assert.equal(result.cues.length,plan.preEnds.length);assert.equal(result.cues.map(c=>c.text).join(' '),text);
});
const script=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
const fn=name=>script.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`,'u'))[0];
function panel(){
 const state={settings:normalizeSettings({cutTask:'segmentation',cutBatchWords:30}),sourceId:'raw',sourceSnapshotKey:'source',rawCues:[cue()],cues:[cue()],manualPlanKey:'old',manualBatches:[0],translations:{1:'old'},running:false};
 state.settings.cutBatchWords=30;
 const plan=makeWordPlan(state.rawCues,state.settings),controls=new Map(),calls=[],records={source:{}};
 const env=vm.createContext({wordBatchStatus,wordPlanProgress,restoreWordProgress,structuredClone,state,readRecords:async key=>({[key]:records[key]}),saveRecord:async(key,value)=>{records[key]=structuredClone(value)},localProject:null,localMode:false,deepseekAutoSubmit:null,deepseekJob:null,deepseekRevision:1,
  $:id=>{if(!controls.has(id))controls.set(id,{value:'reuse',textContent:''});return controls.get(id);},
  ensureManualPlan(){},selectedManualBatchIndices:()=>[],remainingManualPositions:()=>[],currentWordPlan:()=>plan,
  renderTranslationPanel(){},renderCuttingPanel(){},scheduleDeepseekAutoRead(){},runDeepseekOperation:cb=>cb(),
  webChatType:type=>type,webChatProvider:()=> 'deepseek',preferenceSite:()=> 'youtube',wordPlanPrompt,importWordReply,failWordBatch,
  prepareManualBatch:()=>{throw new Error('must not translate');},
  chrome:{runtime:{sendMessage:async payload=>{calls.push(payload);return {ok:true,job:{id:'job',...payload}};}}},
  applyPreparedLayout:async p=>{calls.push({saved:completeWordPlan(p)});return true;},deepseekRequest:async()=>({ok:true})
 });
 vm.runInContext(['selectedPreparationBatches','persistCuttingProgress','submitDeepseekBatch','setWebProcessingStatus','advanceDeepseekSubmission','readPreparationWebReply'].map(fn).join('\n'),env);
 return {env,state,plan,calls,controls};
}
test('web cutting ignores translation completion and stops instead of translating',async()=>{
 const h=panel();h.env.deepseekAutoSubmit={task:'segmentation',planKey:'old',cues:h.state.cues};
 await h.env.advanceDeepseekSubmission(1);assert.equal(h.calls[0].task,'segmentation');
 for(const b of h.plan.batches)importWordReply(h.plan,reply(b));
 h.env.deepseekJob=null;await h.env.advanceDeepseekSubmission(1);
 assert.equal(h.env.deepseekAutoSubmit,null);assert.equal(h.calls.filter(c=>c.prompt).length,1);
});
test('invalid web range falls back for one batch and does not block the next',async()=>{
 const h=panel(),b=h.plan.batches[0];h.env.deepseekJob={id:'job',sourceKey:'source',marker:b.marker};
 h.env.chrome.runtime.sendMessage=async()=>({ok:true,job:h.env.deepseekJob,text:`批次标识: ${b.marker}\n${b.first}-${b.last+1}`});
 assert.equal((await h.env.readPreparationWebReply(1)).saved,true);assert.ok(h.plan.results[b.marker].failed);
 assert.match(h.controls.get('prepare-status').textContent,/未导入.*保留已有/u);
 assert.equal(h.plan.results[h.plan.batches[1].marker],undefined);assert.equal(h.state.sourceSnapshotKey,'source');
});
test('stale web cutting cannot reach import',async()=>{
 const h=panel();h.env.deepseekJob={sourceKey:'another-video',marker:h.plan.batches[0].marker};
 await assert.rejects(h.env.readPreparationWebReply(1),/源字幕已变化/);assert.equal(h.calls.length,0);
});
test('API cutting continues after a malformed reply without starting translation',async()=>{
 const h=panel();let requests=0;
 Object.assign(h.env,{captionEditingLocked:()=>false,loadSettings:async()=>h.state.settings,settingsWithVideoContext:s=>s,
  resolveApiTranslationSettings:s=>({...s,apiKey:'test'}),ensureApiHostPermission:async()=>true,
  googleRevision:0,apiTimer:null,AbortController,resetApiPreview(){},setInterval(){},clearInterval(){},renderApiElapsed(){},renderApiPreview(){},finishApiBatch(){},scheduleApiPreviewText(){},
  requestTranslation:async()=>++requests===1?'bad ranges':reply(h.plan.batches[1])
 });
 vm.runInContext(fn('runPreparationApi'),h.env);await h.env.runPreparationApi();
 assert.equal(requests,2);assert.equal(h.calls.at(-1).saved.failedCount,1);assert.equal(h.state.running,false);
});

test('normal processing never invokes the independent cutting task',async()=>{
 const h=panel();let opened=0;
 h.state.translationRecord={id:'default'};h.state.cacheKey='source';
 Object.assign(h.env,{loadSettings:async()=>h.state.settings,cueCacheKey:()=>h.state.cacheKey,toast(){},
  runPreparationApi:()=>{throw new Error('processing must not cut');}});
 h.env.chrome.runtime.openOptionsPage=()=>{opened++;};
 vm.runInContext(fn('startTranslation'),h.env);await h.env.startTranslation();
 assert.equal(opened,1);assert.equal(h.calls.length,0);
 let repair=false;const routed=[];h.state.panelPreferences={translationMethod:'api'};
 Object.assign(h.env,{processingSegmentation:()=>repair,webChatProvider:()=> 'qwen',persistSettings:async()=>{},
  startTranslation:async(...args)=>routed.push(['api',...args]),startPreparation:async all=>routed.push(['repair',all]),
  deepseekAction:async action=>routed.push(['web',action]),googleAction:async(...args)=>routed.push(['google',...args]),
  copyManualBatch:async()=>routed.push(['manual']),copyPreparationPrompt:async()=>routed.push(['repair-manual'])});
 vm.runInContext(fn('runProcessing'),h.env);
 await h.env.runProcessing(false);await h.env.runProcessing(true);
 assert.deepEqual(routed.splice(0),[['api',false,false,true],['api',false,false,false]]);
 h.state.panelPreferences.translationMethod='web';await h.env.runProcessing(false);await h.env.runProcessing(true);
 assert.deepEqual(routed.splice(0),[['web','send'],['web','auto']]);
 repair=true;
 await h.env.runProcessing(true);assert.equal(h.state.settings.cutProvider,'qwen');assert.equal(h.state.settings.cutRepairTranslate,undefined);
 assert.deepEqual(routed.splice(0),[['repair',true]]);
 h.state.panelPreferences.translationMethod='manual';await h.env.runProcessing(false);
 assert.deepEqual(routed.splice(0),[['repair-manual']]);
});
test('cutting and terminology panels start folded while processing task choices stay visible',()=>{
 const html=readFileSync(new URL('../sidepanel.html',import.meta.url),'utf8');
 assert.match(html,/<details id="prepare-details"[^>]*><summary>切分设置/);
 assert.doesNotMatch(html,/<details id="prepare-details"[^>]*\bopen/);
 assert.match(html,/<summary>术语参考与备注<\/summary>/);
 assert.doesNotMatch(html,/id="processing-stage"|id="prepare-enabled"|id="prepare-repair"/);
 assert.match(html,/id="process-notes"[^>]*checked/);
 assert.match(html,/id="processing-segmentation"[^>]*type="checkbox"/);
 assert.doesNotMatch(html,/id="processing-workflow"|id="prepare-translate"/);
 assert.doesNotMatch(html,/id="process-repair"|id="process-translation"|id="processing-route"/);
});

test('saving a layout retains failed batches even if version restoration redraws and rebuilds the preview',async()=>{
 const h=panel();for(const b of h.plan.batches)failWordBatch(h.plan,b.marker,'bad range');
 h.state.baseCues=h.state.cues;h.state.savedSubtitleId='saved';h.state.translationReferences='meme => 迷因';
 Object.assign(h.env,{completeWordPlan,remapTranslationLayout,preparationPlan:h.plan,preparationSource:'old',preparationSignature:()=>h.state.sourceSnapshotKey,
  selectedTrack:()=>null,mergeTranslationReferences,splitTranslationReferences,persistTranslations:async()=>{},subtitleContext:()=>({}),subtitleLibrary:{saveAnalysis:async()=>({})},renderAll(){},scheduleOverlay(){},
  applyCueMode:async()=>{h.state.translationReferences='';h.state.sourceSnapshotKey='new';h.env.preparationPlan=makeWordPlan([cue()]);return true;}});
 vm.runInContext(fn('applyPreparedLayout'),h.env);assert.equal(await h.env.applyPreparedLayout(h.plan),true);
 assert.equal(h.env.preparationPlan,h.plan);assert.equal(h.env.preparationSource,'new');
 assert.equal(h.state.translationReferences,'meme => 迷因');
 assert.ok(h.env.preparationPlan.results[h.plan.batches[0].marker].failed);
});

test('manual cutting accepts markdown presentation while preserving range validation',()=>{
 const plan=makeWordPlan([cue()]),b=plan.batches[0];
 const ranges=b.regions.map(r=>`- **${r.first}–${r.last}**`).join('\n');
 importWordReply(plan,`\`\`\`text\n**批次标识: ${b.marker}**\n${ranges}\n\`\`\``);
 assert.ok(plan.results[b.marker]);
 const single=makeWordPlan([cue()]),batch=single.batches[0];
 const lines=batch.regions.flatMap(r=>[`${r.first}-${r.last-1}`,String(r.last)]).join('\n');
 importWordReply(single,`"${batch.marker}\n${lines}"`);
 assert.deepEqual(single.results[batch.marker].ends,batch.regions.flatMap(r=>[r.last-1,r.last]));
 for(const separator of [' ','\t','\r\n','\u00a0']){
  const spaced=makeWordPlan([cue()]),spacedBatch=spaced.batches[0];
  const ranges=spacedBatch.regions.flatMap(r=>[`${r.first} - ${r.last-1}`,String(r.last)]).join(separator);
  importWordReply(spaced,`批次标识: ${spacedBatch.marker}${separator}${ranges}`);
  assert.deepEqual(spaced.results[spacedBatch.marker].ends,batch.regions.flatMap(r=>[r.last-1,r.last]));
 }
 const bad=makeWordPlan([cue()]);
 importWordReply(bad,`批次标识: ${b.marker}\n- **5–14**\n- **16–26**`);
 assert.match(bad.results[b.marker].warning,/缺少词号 15-15、31-54/u);
 assert.ok(bad.results[b.marker].ends.includes(14));assert.ok(bad.results[b.marker].ends.includes(15));
 assert.equal(completeWordPlan(bad).cues.map(c=>c.text).join(' '),text);
 const extra=makeWordPlan([cue()]);importWordReply(extra,`批次标识: ${b.marker} 5-14 garbage 15-26`);
 assert.match(extra.results[b.marker].warning,/忽略无法识别/u);
 const reordered=makeWordPlan([cue()]);importWordReply(reordered,`批次标识: ${b.marker} 31-54 15-26 5-14 5-14`);
 assert.equal(reordered.results[b.marker].warning,undefined);
 assert.deepEqual(reordered.results[b.marker].ends,[14,26,54]);
});
test('shared clipboard routes segmentation markers without translation planning',async()=>{
 const js=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
 const start=js.indexOf('async function importManualReply('),end=js.indexOf('async function googleAction(',start);
 let received;const context=vm.createContext({wordBatchStatus,wordPlanProgress,restoreWordProgress,structuredClone,applyPreparationReply:async text=>{received=text},ensureManualPlan:()=>{throw Error('translation planning must not run')}});
 const run=vm.runInContext(`(${js.slice(start,end).trim()})`,context);
 await run('批次标识: VCS-1234abcd-B1\n5-14');assert.match(received,/VCS-/);
 const html=readFileSync(new URL('../sidepanel.html',import.meta.url),'utf8');assert.match(html,/id="manual-paste"/);
 assert.doesNotMatch(js,/readManualClipboard\(applyPreparationReply\)/u);
 assert.match(js,/manual-paste[^\n]+readManualClipboard\(\)/u);
 await run('### **批次标识:** VCS-1234abcd-B1\n1:I 2:am');assert.match(received,/1:I 2:am/u);
});

test('manual cut import takes over a waiting web job and advances without duplicate reading',async()=>{
 const js=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
 const start=js.indexOf('async function applyPreparationReply('),end=js.indexOf('async function readPreparationWebReply(',start);
 const plan=makeWordPlan([cue()],{cutBatchWords:30}),events=[],controls={'manual-response':{value:'reply'},'prepare-status':{textContent:''},'prepare-details':{open:false}};
 const records={source:{}};
 const context=vm.createContext({wordBatchStatus,wordPlanProgress,restoreWordProgress,structuredClone,localMode:false,state:{running:false,googleRunning:false,sourceSnapshotKey:"source"},readRecords:async key=>({[key]:records[key]}),saveRecord:async(key,value)=>{records[key]=structuredClone(value)},deepseekBusy:false,deepseekAutoSubmit:{task:'segmentation'},deepseekJob:{id:'cut-job',task:'segmentation'},deepseekRevision:0,
 currentWordPlan:()=>plan,importWordReply,failWordBatch,$:id=>controls[id],stopDeepseekAutoRead:()=>events.push('stop'),deepseekRequest:async(type,payload)=>events.push([type,payload.id]),renderCuttingPanel:()=>{},copyPreparationPrompt:()=>events.push('next'),applyPreparedLayout:()=>{throw Error('not complete yet')}});
 vm.runInContext(fn("persistCuttingProgress"),context);
 const apply=vm.runInContext(`(${js.slice(start,end).trim()})`,context);
 const incomplete=`批次标识: ${plan.batches[0].marker}\n${plan.batches[0].first}-${plan.batches[0].first+5}\n${plan.batches[0].first+5}-${plan.batches[0].last}`;
 await assert.rejects(apply(incomplete),/重叠/u);
 assert.deepEqual(plan.results,{});assert.equal(controls['manual-response'].value,incomplete);
 assert.match(controls['prepare-status'].textContent,/未导入/u);assert.equal(controls['prepare-details'].open,true);
 assert.deepEqual(events,[]);
 const saveRecord=context.saveRecord;
 context.saveRecord=async()=>{throw Error('storage unavailable')};
 await assert.rejects(apply(reply(plan.batches[0])),/storage unavailable/u);
 assert.deepEqual(plan.results,{});assert.equal(controls['manual-response'].value,reply(plan.batches[0]));assert.deepEqual(events,[]);
 context.saveRecord=async(key,value)=>{await saveRecord(key,value);context.state.sourceSnapshotKey='changed'};
 await assert.rejects(apply(reply(plan.batches[0])),/源字幕已变化/u);
 assert.deepEqual(plan.results,{});assert.equal(context.state.cuttingProgress,undefined);assert.deepEqual(events,[]);
 context.state.sourceSnapshotKey='source';context.saveRecord=saveRecord;
 await apply(reply(plan.batches[0]));
 assert.deepEqual(events,['stop',['DEEPSEEK_RELEASE','cut-job']]);
 assert.equal(context.deepseekAutoSubmit,null);assert.equal(context.deepseekJob,null);assert.equal(context.deepseekRevision,1);
 assert.ok(plan.results[plan.batches[0].marker]);assert.equal(plan.results[plan.batches[1].marker],undefined);
 assert.match(controls['prepare-status'].textContent,/已选中待切分批次/u);
 const reloadState={rawCues:[cue()],baseCues:[cue()],sourceSnapshotKey:'source',settings:{cutBatchWords:30},corrections:{},cuttingProgress:records.source.cuttingProgress};
 reloadState.settings.cutBatchWords=30;
 const reload=vm.createContext({wordBatchStatus,wordPlanProgress,restoreWordProgress,structuredClone,state:reloadState,preparationPlan:null,preparationSource:null,makeWordPlan,prepareWordStream,segmentationSourceCues});
 vm.runInContext([fn('preparationSignature'),fn('currentWordPlan')].join('\n'),reload);
 const resumed=reload.currentWordPlan();assert.ok(resumed.results[plan.batches[0].marker]);assert.equal(resumed.results[plan.batches[1].marker],undefined);
 importWordReply(resumed,reply(resumed.batches[1],true));const completed=completeWordPlan(resumed);
 reloadState.baseCues=completed.cues;reloadState.wordPlan=completed.wordPlan;reloadState.cuttingProgress={key:'obsolete-budget',results:{}};reloadState.sourceSnapshotKey='completed';
 vm.runInContext('preparationPlan=null;preparationSource=null;',reload);
 const finished=reload.currentWordPlan();assert.equal(Object.keys(finished.results).length,2);assert.equal(finished.localApplied,true);
 let applied=0;reload.applyPreparedLayout=async()=>{applied++;return true};vm.runInContext(fn('activateLocalPreparation'),reload);await reload.activateLocalPreparation();assert.equal(applied,0);
 reloadState.settings.cutBatchWords=60;reload.currentWordPlan();await reload.activateLocalPreparation();assert.equal(applied,0);
 reloadState.settings.cutBatchWords=30;assert.equal(Object.keys(reload.currentWordPlan().results).length,2);
 reloadState.settings.cutPauseEnabled=false;const changed=reload.currentWordPlan();assert.equal(Object.keys(changed.results).length,0);assert.notEqual(changed.localApplied,true);
 await reload.activateLocalPreparation();assert.equal(applied,0);
 reload.localWordPlan=localWordPlan;await reload.activateLocalPreparation(true);assert.equal(applied,1);
 reloadState.settings.cutPauseEnabled=true;await reload.activateLocalPreparation(true);assert.equal(applied,2);
});

test('bare cutting batch markers import through the shared clipboard entry and still reject foreign batches',async()=>{
 const plan=makeWordPlan([cue()]),batch=plan.batches[0];
 const text=reply(batch).replace(`批次标识: ${batch.marker}`,batch.marker);
 importWordReply(plan,text);assert.ok(plan.results[batch.marker]);
 assert.throws(()=>importWordReply(makeWordPlan([cue()]),text.replace(batch.marker,'VCS-156cee31-B1')),/不匹配/);
 const js=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8'),start=js.indexOf('async function importManualReply('),end=js.indexOf('async function googleAction(',start);
 let received;const context=vm.createContext({wordBatchStatus,wordPlanProgress,restoreWordProgress,structuredClone,applyPreparationReply:async text=>{received=text},ensureManualPlan:()=>{throw Error('wrong task')}});
 await vm.runInContext(`(${js.slice(start,end).trim()})`,context)(text);assert.equal(received,text);
});

test('cutting prompt contains only writable regions and allows soft-cut repair',()=>{
 const plan=makeWordPlan([cue()]),batch=plan.batches[0],prompt=wordPlanPrompt(plan,batch);
 assert.doesNotMatch(prompt,/只读上文|只读下文|复核/u);
 assert.match(prompt,/按语义调整切点/);
 assert.match(prompt,/5:alpha0 6:alpha1/u);
 for(const region of batch.regions){
  assert.ok(prompt.includes(`[${region.first}-${region.last}]`));
  assert.ok(prompt.includes(plan.stream.words.slice(region.first-1,region.last).map((word,index)=>`${region.first+index}:${word.text}`).join(' ')));
 }
 assert.match(prompt,/相邻片段可合并/u);assert.match(prompt,/不跨空档或指定句末/u);assert.doesNotMatch(prompt,/每个正文范围独立|不跨段/u);
 const custom=wordPlanPrompt(plan,batch,{workflowPrompts:{segmentation:'我保存的切分规则'}});
 assert.ok(custom.startsWith('我保存的切分规则\n'));
 assert.doesNotMatch(custom,/按语义调整切点/u);
 assert.match(custom,/5:alpha0 6:alpha1/u);
});

test('cutting sees displayed source repairs and invalidates cached boundaries when repairs change',()=>{
 const raw=[{id:1,start:0,end:10,text:'often depicted on television Tonight on The Bachelor'}];
 const state={sourceSnapshotKey:'same',baseCues:raw,rawCues:raw,settings:normalizeSettings({}),corrections:{}};
 const env=vm.createContext({wordBatchStatus,wordPlanProgress,restoreWordProgress,structuredClone,state,preparationPlan:null,preparationSource:null,makeWordPlan,prepareWordStream,sourceCuesForPrompt,segmentationSourceCues});
 vm.runInContext([fn('preparationSignature'),fn('currentWordPlan')].join('\n'),env);
 const before=env.currentWordPlan();
 state.corrections[1]='often depicted on television. Tonight on The Bachelor';
 const after=env.currentWordPlan();assert.notEqual(after,before);assert.ok(after.preEnds.includes(4));
 assert.equal(after.stream.words[3].text,'television.');assert.equal(raw[0].text,'often depicted on television Tonight on The Bachelor');
 for(const repaired of ['often depicted frequently on television. Tonight on The Bachelor','depicted on television. Tonight on The Bachelor']){
  let cues=raw,corrections={1:repaired};
  for(let i=0;i<3;i++){
   const plan=makeWordPlan(segmentationSourceCues(raw,cues,corrections));
   cues=completeWordPlan(localWordPlan(plan)).cues;corrections={};
   assert.equal(cues.map(cue=>cue.text).join(' '),repaired);
  }
 }
});
test('reported passages split repeatedly at sentence and clause boundaries without losing words',()=>{
 const examples=[
 'which many postmodern philosophers deny. Marxism',
 'which many postmodern philosophers again deny. Marxists',
 'often depicted on television. Tonight on The Bachelor',
 'who is a bachelor on the TV show The Bachelor. If you have not watched it, do not. This is not a recommendation video',
 'its most committed fans know this and yet indulge in it anyway. So this makes it a compelling object for critical analysis'
 ];
 for(const text of examples){
  const plan=makeWordPlan([{id:1,start:0,end:20,text}]),result=completeWordPlan(localWordPlan(plan));
  for(const cue of result.cues)assert.doesNotMatch(cue.text,/\.\s+[A-Z]/);
  assert.equal(result.cues.map(c=>c.text).join(' '),text);
 }
 for(const text of ['First sentence. Next sentence.','First sentence . Next sentence .','First sentence.Next sentence.']){
  const plan=makeWordPlan([{id:1,start:0,end:10,text}]);
  assert.deepEqual(completeWordPlan(localWordPlan(plan)).cues.map(c=>c.text),['First sentence.','Next sentence.']);
  assert.deepEqual(plan.stream.words.map(w=>w.number),[1,2,3,4]);
 }
 const disabled=makeWordPlan([{id:1,start:0,end:10,text:'First sentence. Next sentence.'}],
  {cutPunctuationEnabled:false,cutPauseEnabled:false,cutGrammarEnabled:false});
 assert.equal(completeWordPlan(localWordPlan(disabled)).cues.length,2);
 const connected='I know the answer and you know the reason but we need more time because they want clear evidence';
 const conservative={cutPauseEnabled:false,cutGrammarStrategy:'conservative',cutLongWords:50};
 const structural=[
  ["that there are people circle- jerking about how to study Japanese on Reddit at this very moment that won't make as much progress as I have made in the same time frame.",[
   'that there are people circle- jerking about how to study Japanese on Reddit at this very moment',"that won't make as much progress as I have made in the same time frame."]],
  ["You might spend half your valuable time studying something or thinking about how to study it correctly only to realize you've been incorrect about your assumptions.",[
   'You might spend half your valuable time studying something','or thinking about how to study it correctly',"only to realize you've been incorrect about your assumptions."]],
  ["We met a writer who described a community which didn't share their views because they wanted a different future",[
   'We met a writer','who described a community',"which didn't share their views",'because they wanted a different future']]
 ];
 for(const [text,expected] of structural)for(const strategy of ['conservative','standard']){
  const settings={...conservative,cutGrammarStrategy:strategy};
  const cut=analyzeLocalCues([{id:1,start:0,end:20,text}],settings);
  assert.deepEqual(cut.map(c=>c.text),expected);
  assert.deepEqual(analyzeLocalCues(cut,settings).map(c=>c.text),expected);
 }
 for(const text of ["We believe that they won't change their minds today",'We want to study the language carefully every day','We discussed the design of the running machine today'])
  assert.equal(analyzeLocalCues([{id:1,start:0,end:20,text}],conservative).length,1);
 const clauses=analyzeLocalCues([{id:1,start:0,end:20,text:connected}],conservative);
 assert.deepEqual(clauses.map(c=>c.text),['I know the answer','and you know the reason','but we need more time','because they want clear evidence']);
 assert.deepEqual(analyzeLocalCues(clauses,conservative).map(c=>c.text),clauses.map(c=>c.text));
 assert.equal(analyzeLocalCues([{id:1,start:0,end:20,text:connected}],{...conservative,cutGrammarEnabled:false}).length,1);
 const speech="the last episode in this series was about leftist media Liberation field the neo-marxist idea that mass and social media are at the center of today's society and that they must be liberated this is to say media need to be expropriated from the corporations or the government and become a public forum where everybody can be free I talked about an essay by the German writer Hans Magnus ensensberger who envisioned a media Revolution this Revolution was supposed to result in an anarchist or socialist media Network owned by no one or by everyone mass and social media were envisioned as a new life world of equality an open sphere of political activism the French philosopher jean-bodria replied";
 const source=[{id:1,start:0,end:100,text:speech}];
 for(const cutGrammarStrategy of ['standard','conservative']){
  const settings={cutPauseEnabled:false,cutGrammarStrategy};
  const plan=makeWordPlan(source,settings),cues=completeWordPlan(localWordPlan(plan)).cues;
  assert.equal(cues.map(c=>c.text).join(' '),speech);
  if(cutGrammarStrategy==='standard'){
   assert.ok(cues.every(c=>c.text.split(' ').length<=20));
   for(const start of ['this is to say','I talked about','this Revolution was','mass and social media were','the French philosopher'])assert.ok(cues.some(c=>c.text.startsWith(start)),start);
   assert.equal(cues.filter(c=>c.text.includes('mass and social media')).length,2);
  }else assert.ok(plan.batches.length>0);
  assert.deepEqual(makeWordPlan(segmentationSourceCues(source,cues,{},settings),settings).preEnds,plan.preEnds);
  assert.equal(completeWordPlan(localWordPlan(makeWordPlan(source,{...settings,cutGrammarEnabled:false}))).cues.length,1);
 }
 const unsplittable='I know they want to carefully explain the complicated relationship between the government and the very large international media corporations around the world';
 const safe=completeWordPlan(localWordPlan(makeWordPlan([{id:1,start:0,end:20,text:unsplittable}],{cutPauseEnabled:false})));
 assert.equal(safe.cues.length,1);assert.equal(safe.cues[0].text,unsplittable);assert.equal(safe.wordPlan.remainingLongCount,1);
});
test('punctuation-only repairs keep genuine word anchors through cutting',()=>{
 const words='often depicted on television Tonight on The Bachelor'.split(' ');
 const wordSpans=words.map((text,i)=>({text,start:i*.5,end:i*.5+.45}));
 const cues=sourceCuesForPrompt([{id:1,text:words.join(' '),start:0,end:16,wordSpans}],{1:'often depicted on television. Tonight on The Bachelor'});
 const plan=makeWordPlan(cues),result=completeWordPlan(localWordPlan(plan));
 assert.equal(result.cues[0].end,1.95);assert.equal(result.cues[1].start,2);
 assert.deepEqual(plan.stream.words.map(w=>[w.start,w.end]),wordSpans.map(w=>[w.start,w.end]));
 assert.equal(plan.stream.words[3].text,'television.');
 const semantic=sourceCuesForPrompt([{id:1,text:words.join(' '),start:0,end:16,wordSpans}],{1:'often depicted on television/ Tonight on The Bachelor'});
 const settings={cutPauseEnabled:false,cutGrammarEnabled:false};
 const marked=makeWordPlan(semantic,settings),cut=completeWordPlan(localWordPlan(marked));
 assert.deepEqual(cut.cues.map(c=>c.text),['often depicted on television','Tonight on The Bachelor']);
 assert.deepEqual(marked.stream.words.map(w=>[w.start,w.end]),wordSpans.map(w=>[w.start,w.end]));
 assert.ok(cut.cues.every(c=>c.wordSpans.every(w=>!w.text.endsWith('/'))));
 assert.deepEqual(makeWordPlan(segmentationSourceCues(semantic,cut.cues,{},settings),settings).preEnds,marked.preEnds);
 assert.equal(cleanSubtitleDisplay('today/ and/or 1/2 https://example.com/'),'today and/or 1/2 https://example.com/');
 assert.equal(subtitleTranslationText({text:'today/ tomorrow'},{}),'today tomorrow');
 const detached=makeWordPlan([{id:1,start:0,end:4,text:'today / tomorrow'}],settings);
 assert.equal(detached.stream.words.length,2);assert.deepEqual(detached.preEnds,[1,2]);
});


test('direct translation never prepares the word stream on redraw',()=>{
 const env=vm.createContext({processingSegmentation:()=>false,renderTranslationMethod(){},
   preparationSignature(){throw Error('unexpected segmentation work')},
   currentWordPlan(){throw Error('unexpected word plan')}});
 vm.runInContext(fn('renderCuttingPanel'),env);
 env.renderCuttingPanel();
});
