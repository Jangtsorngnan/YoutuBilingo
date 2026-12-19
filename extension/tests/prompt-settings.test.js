import test from 'node:test';
import assert from 'node:assert/strict';
import {initializePromptSettings} from '../shared/prompt-settings.js';
import {TASK_RULES} from '../shared/workflow.js';
function storage(seed){const data=structuredClone(seed);return {data,async get(keys){return keys==null?structuredClone(data):Object.fromEntries(keys.map(key=>[key,structuredClone(data[key])]))},async set(values){Object.assign(data,structuredClone(values));},async remove(keys){for(const key of keys)delete data[key];}};}

test('all five tasks are replaced together for 0.11.3, preserving separate style and profile settings',async()=>{
 const old={translation:'旧译文',wordFix:'旧修错',polish:'旧润色',notes:'旧备注',segmentation:'旧切分',shared:'自定义风格',wordRepair:'淘汰',batch:'旧格式'};
 const profiles=[{id:'private',translationSettings:{workflowTranslation:'独立 API 提示词'}}];
 const store=storage({settings:{workflowPrompts:old,apiProfiles:profiles,subtitlePromptRevision:1,publicTranslationRevision:2,wordPromptFormat:'user-prompts',taskRuleLayout:true}});
 await initializePromptSettings(store);
 assert.deepEqual(store.data.settings.workflowPrompts,{...TASK_RULES,shared:'自定义风格'});
 assert.deepEqual(store.data.previousWorkflowPrompts,old);
 assert.deepEqual(store.data.settings.apiProfiles,profiles);
 for(const rule of Object.values(TASK_RULES))assert.doesNotMatch(rule,/编号|=>|JSON|格式|批次标识/u);
});

test('no second rewrite of any edited prompt',async()=>{
 const store=storage({settings:{workflowPrompts:{translation:'旧翻译'}}});
 await initializePromptSettings(store);
 const custom=Object.fromEntries(Object.keys(TASK_RULES).map(k=>[k,k+'自定义内容']));
 store.data.settings.workflowPrompts=custom;
 store.set=async()=>assert.fail('unexpected overwrite');
 await initializePromptSettings(store);
 assert.deepEqual(store.data.settings.workflowPrompts,custom);
 assert.equal(store.data.previousWorkflowPrompts.translation,'旧翻译');
});

test('legacy bank is removed, with active and fallback prompts archived locally',async()=>{
 const store=storage({settings:{workflowPrompts:{translation:'当前译法'}},promptDefaults:{translation:'旧译法',wordRepair:'我设定的修复'},'developerPromptDefault:translation':'更旧默认'});
 await initializePromptSettings(store);
 assert.deepEqual(store.data.previousWorkflowPrompts,{translation:'当前译法',wordRepair:'我设定的修复'});
 assert.equal(store.data.settings.workflowPrompts.wordRepair,undefined);
 assert.equal('promptDefaults' in store.data,false);
 assert.equal('developerPromptDefault:translation' in store.data,false);
});

test('new installs use fresh templates without an empty archive',async()=>{
 const store=storage({});
 await initializePromptSettings(store);
 assert.deepEqual(store.data.settings.workflowPrompts,{...TASK_RULES,shared:''});
 assert.equal('previousWorkflowPrompts' in store.data,false);
});

test('the old repair and notes formats are archived, not embedded in task rules',async()=>{
 const old={notes:'旧备注\n单条：编号:『原文』简短注解\n跨相邻字幕：[起编号-末编号]『原文』简短注解',wordFix:'原文有明显错词或专名错误时，在备注中写：\n编号:[修复]原文 => 修正'};
 const store=storage({settings:{workflowPrompts:old}});
 await initializePromptSettings(store);
 assert.deepEqual(store.data.previousWorkflowPrompts,old);
 assert.equal(store.data.settings.workflowPrompts.notes,TASK_RULES.notes);
 assert.equal(store.data.settings.workflowPrompts.wordFix,TASK_RULES.wordFix);
});

test('legacy single-task keys are removed after archiving and translation copies follow the new public prompt',async()=>{
 const store=storage({settings:{promptTemplate:'旧版翻译',polishPromptTemplate:'旧版润色',apiProfiles:[{translationSettings:{workflowTranslation:'旧版翻译',batchSize:500}}]}});
 await initializePromptSettings(store);
 assert.deepEqual(store.data.previousWorkflowPrompts,{translation:'旧版翻译',polish:'旧版润色'});
 assert.equal(store.data.settings.promptTemplate,undefined);
 assert.equal(store.data.settings.polishPromptTemplate,undefined);
 assert.deepEqual(store.data.settings.apiProfiles[0].translationSettings,{workflowTranslation:TASK_RULES.translation,batchSize:500});
});
