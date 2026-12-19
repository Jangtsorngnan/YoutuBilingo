import {workflowTasks} from "../shared/workflow.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {normalizeSettings,setTranslationBatchSize} from '../shared/settings.js';
import {resolveApiTranslationSettings} from '../shared/api-profiles.js';
import {planTranslationBatches} from '../shared/translator.js';
import {makeWordPlan} from '../shared/ai-segmentation.js';
import {manualBatchMarker,identifyManualResponse} from '../shared/manual-batches.js';
const source=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
const fn=name=>source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`,'u'))[0];
function harness(){
 const node=()=>({hidden:false,value:'',dataset:{},listeners:{},addEventListener(type,callback){this.listeners[type]=callback;},setAttribute(key,value){this[key]=value;},focus(){env.document.activeElement=this;},select(){this.selected=true;}});
 const controls=new Map();
 for(const id of ['public-batch-size-control','api-batch-size-control']){
  const children=Object.fromEntries(['.batch-size-label','.batch-size-input','.batch-size-select','.batch-size-current'].map(key=>[key,node()]));children['.batch-size-input'].hidden=true;
  controls.set(id,{hidden:false,querySelector:key=>children[key],children});
 }
 for(const id of ['process-repair','process-translation','process-notes','process-word-fix','word-fix-unavailable','prepare-target','prepare-budget','prepare-scope','prepare-provider','prepare-local','processing-route','processing-route-hint','manual-copy','translate-start','deepseek-auto','deepseek-send'])controls.set(id,node());
 const state={panelPreferences:{translationMethod:"api"},rawCues:[],cues:[],settings:normalizeSettings({batchSize:120,apiProfiles:[{id:'ds',name:'DeepSeek'},{id:'gemini',name:'Gemini',independentTranslation:true,translationSettings:{batchSize:30}}],activeApiProfileId:'ds'})};
 const calls=[];
 const env=vm.createContext({workflowTasks,processingSegmentation:()=>false,renderCuttingPanel(){},renderProcessingControls(){},captionEditingLocked:()=>false,state,resolveApiTranslationSettings,$:id=>controls.get(id),document:{activeElement:null},deepseekBusy:false,deepseekAutoSubmit:null,preferenceSite:()=> 'youtube',
  setTranslationBatchSize:async(value,id)=>{calls.push([value,id]);if(id)state.settings.apiProfiles.find(p=>p.id===id).translationSettings.batchSize=value;else state.settings.batchSize=value;},
  loadSettings:async()=>state.settings,withLocalProjectSettings:value=>value,ensureManualPlan(){},rememberBatchSelection(){},toast(){},renderTranslationPanel(){}});
 vm.runInContext(['renderBatchSizeControls','changeBatchSize','initializeBatchSizeControls'].map(fn).join('\n'),env);
 return {state,env,controls,calls};
}
test('inline controls show public values and reveal private values only for independent API',()=>{
 const h=harness();h.env.renderBatchSizeControls();
 h.state.settings.processingTasks={repair:true,translation:true,notes:true};h.env.renderBatchSizeControls();
 h.state.settings.processingTasks={repair:false,translation:true,notes:false};h.env.renderBatchSizeControls();
 assert.equal(h.controls.get('public-batch-size-control').children['.batch-size-select'].value,'120');assert.equal(h.controls.get('api-batch-size-control').hidden,true);
 h.state.settings.activeApiProfileId='gemini';h.env.renderBatchSizeControls();
 const api=h.controls.get('api-batch-size-control');assert.equal(api.hidden,false);assert.equal(api.children['.batch-size-label'].textContent,'Gemini · 每批');assert.equal(api.children['.batch-size-current'].textContent,'30');assert.equal(api.children['.batch-size-select'].value,'30');
 h.state.running=true;h.env.renderBatchSizeControls();assert.equal(api.children['.batch-size-select'].disabled,true);
});
test('preset changes and double-click custom editing route to the current shared or private setting',async()=>{
 const h=harness();h.env.initializeBatchSizeControls();h.env.renderBatchSizeControls();
 await h.env.changeBatchSize(100);assert.deepEqual(h.calls[0],[100,null]);
 h.state.settings.activeApiProfileId='gemini';await h.env.changeBatchSize(80,true);assert.deepEqual(h.calls[1],[80,'gemini']);assert.equal(h.state.settings.batchSize,100);
 h.env.renderBatchSizeControls();const api=h.controls.get('api-batch-size-control');
 api.children['.batch-size-select'].listeners.dblclick();assert.equal(api.children['.batch-size-input'].hidden,false);assert.equal(api.children['.batch-size-input'].selected,true);
 api.children['.batch-size-input'].listeners.keydown({key:'Escape',preventDefault(){}});
 assert.equal(api.children['.batch-size-input'].hidden,true);assert.equal(api.children['.batch-size-select'].hidden,false);
});

test('custom batch sizes persist without a maximum for public and independent API settings',async()=>{
 const oldChrome=globalThis.chrome;
 const values={settings:normalizeSettings({batchSize:100,apiProfiles:[{id:'a',independentTranslation:true,translationSettings:{batchSize:100}}],activeApiProfileId:'a'})};
 globalThis.chrome={storage:{local:{async get(key){return {[key]:structuredClone(values[key])}},async set(patch){Object.assign(values,structuredClone(patch))}}}};
 try{
  await setTranslationBatchSize(300);assert.equal(normalizeSettings(values.settings).batchSize,300);
  await setTranslationBatchSize(1250,'a');assert.equal(resolveApiTranslationSettings(normalizeSettings(values.settings)).batchSize,1250);
  await setTranslationBatchSize(1);assert.equal(normalizeSettings(values.settings).batchSize,1);
  await assert.rejects(setTranslationBatchSize(0),/大于 0 的整数/u);
 }finally{globalThis.chrome=oldChrome;}
});

test('300 subtitles per batch applies to translation and older batch replies',()=>{
 const cues=Array.from({length:601},(_,i)=>({id:i+1,start:i,end:i+1,text:`word${i}`}));
 const old=planTranslationBatches(cues,null,300);
 assert.deepEqual(old.map(batch=>batch.length),[300,300,1]);
 const marker=manualBatchMarker('video',cues,old[1],1,old.length);
 const restored=identifyManualResponse(marker,'video',cues,planTranslationBatches(cues,null,200));
 assert.deepEqual(restored.batch,old[1]);
});

test('custom contexts and segmentation settings retain their selected values',()=>{
 const settings=normalizeSettings({batchSize:300,contextBefore:30,contextAfter:25,cutLongWords:100,cutBatchWords:3500,cutPauseSeconds:12});
 assert.deepEqual([settings.batchSize,settings.contextBefore,settings.contextAfter,settings.cutLongWords,settings.cutBatchWords,settings.cutPauseSeconds],[300,30,25,100,3500,12]);
 const api=normalizeSettings({...settings,apiProfiles:[{id:'a',independentTranslation:true,translationSettings:{batchSize:500,contextBefore:22,contextAfter:18}}],activeApiProfileId:'a'});
 assert.deepEqual([resolveApiTranslationSettings(api).batchSize,resolveApiTranslationSettings(api).contextBefore,resolveApiTranslationSettings(api).contextAfter],[500,22,18]);
});
