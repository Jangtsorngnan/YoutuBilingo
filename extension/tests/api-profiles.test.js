import {initializePromptSettings} from '../shared/prompt-settings.js';
import {makeWordPlan,wordPlanPrompt} from '../shared/ai-segmentation.js';
import {thinkingOptions} from '../shared/api-thinking.js';
import {SHARED_RULES,TASK_RULES,TRANSLATION_REFERENCE_RULE,workflowOutputRule,buildWorkflowPrompt} from "../shared/workflow.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import {normalizeSettings,containsGeneratedBatch} from "../shared/settings.js";
import { selectApiProfile, updateApiProfile, addApiProfile, removeApiProfile, resolveApiTranslationSettings } from "../shared/api-profiles.js";
import { requestTranslation } from "../shared/translator.js";

const legacy = { apiBaseUrl: "https://api.deepseek.com/v1", apiKey: "fake-old-key", model: "saved-model",
  workflowPrompts:{shared:SHARED_RULES,translation:"My custom instruction"}, batchSize: 120, style: { listSize: 19 } };

function twoProfiles() {
  return normalizeSettings({ ...legacy, apiProfiles: [
    { id: "one", name: "我的 DeepSeek", apiBaseUrl: legacy.apiBaseUrl, apiKey: legacy.apiKey, model: legacy.model },
    { id: "two", name: "另一家模型", apiBaseUrl: "https://other.example/v1", apiKey: "fake-other-key", model: "other-model" }
  ], activeApiProfileId: "one" });
}

test("legacy API configuration migrates without losing credentials, prompt, batching or style", () => {
  const settings = normalizeSettings(legacy);
  assert.equal(settings.apiProfiles.length, 1);
  assert.equal(settings.apiProfiles[0].name, "DeepSeek");
  for (const key of ["apiBaseUrl", "apiKey", "model", "batchSize"]) assert.equal(settings[key], legacy[key]);
  assert.equal(settings.style.listSize, 19);
  assert.deepEqual(normalizeSettings(settings), settings);
});

test("selecting and renaming a profile keeps each service's model and credentials independent", () => {
  const original = twoProfiles();
  let selected = selectApiProfile(original, "two");
  assert.equal(selected.apiBaseUrl, "https://other.example/v1");
  assert.equal(selected.apiKey, "fake-other-key");
  assert.equal(selected.model, "other-model");
  selected = updateApiProfile(selected, "two", { name: "自定义名称", apiKey: "fake-updated-key",thinkingMode:'low' });
  assert.equal(selected.apiProfiles[1].name, "自定义名称");
  assert.equal(selected.apiKey, "fake-updated-key");
  selected = selectApiProfile(normalizeSettings(selected), "one");
  assert.equal(selected.apiKey, legacy.apiKey);
  assert.equal(selected.model, legacy.model);
  assert.equal(selected.thinkingMode,'default');
  assert.equal(selectApiProfile(selected,'two').thinkingMode,'low');
  assert.equal(selected.workflowPrompts.translation, legacy.workflowPrompts.translation);
  assert.equal(original.apiProfiles[1].apiKey, "fake-other-key");
});

test("adding an API starts with empty credentials; deleting it restores the surviving profile", () => {
  const first = normalizeSettings(legacy);
  const added = addApiProfile(first);
  assert.equal(added.apiProfiles.length, 2);
  assert.notEqual(added.activeApiProfileId, first.activeApiProfileId);
  assert.equal(added.apiKey, "");
  assert.equal(added.apiBaseUrl, "");
  assert.equal(added.model, "");
  const removed = removeApiProfile(added, added.activeApiProfileId);
  assert.equal(removed.apiKey, legacy.apiKey);
  assert.equal(removed.activeApiProfileId, first.activeApiProfileId);
  assert.throws(() => removeApiProfile(removed, removed.activeApiProfileId), /保留/u);
});

test("invalid active id and duplicated stored ids recover without mixing credentials", () => {
  const input = twoProfiles();
  input.apiProfiles[1].id = "one";
  input.activeApiProfileId = "missing";
  const settings = normalizeSettings(input);
  assert.equal(settings.activeApiProfileId, "one");
  assert.equal(new Set(settings.apiProfiles.map(profile => profile.id)).size, 2);
  assert.equal(settings.apiProfiles[1].apiKey, "fake-other-key");
  assert.throws(() => selectApiProfile(settings, "missing"), /不存在/u);
});

test("a translation request uses only the selected API endpoint, model and key", async () => {
  const settings = selectApiProfile(twoProfiles(), "two");
  let sent;
  const result = await requestTranslation("Translate", settings, undefined, { fetchImpl: async (url, init) => {
    sent = { url, init };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "译文" } }] }) };
  } });
  assert.equal(result, "译文");
  assert.equal(sent.url, "https://other.example/v1/chat/completions");
  assert.equal(sent.init.headers.Authorization, "Bearer fake-other-key");
  assert.equal(JSON.parse(sent.init.body).model, "other-model");
  assert.ok(!sent.init.body.includes(legacy.apiKey));
});

function optionsHarness() {
  const source = readFileSync(new URL("../options.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gmu, "").replace(/init\(\)\.catch\([^]*$/u, "");
  const elements = new Map();
  let saved = twoProfiles();
  const context = vm.createContext({thinkingOptions,SHARED_RULES,TASK_RULES,TRANSLATION_REFERENCE_RULE,workflowOutputRule,buildWorkflowPrompt,makeWordPlan,wordPlanPrompt,chrome:{storage:{local:{get:async()=>({})}}}, normalizeSettings, containsGeneratedBatch, selectApiProfile, updateApiProfile, addApiProfile, removeApiProfile,
    renderHistory: async () => {}, renderTermLibrary: async () => {}, initializeHistoryControls() {}, resolveApiTranslationSettings,  apiEndpoint() {}, ensureApiHostPermission: async () => true,
    initializeYoutubeCaptionSettings: async () => {},
    requestTranslation: async () => "连接成功", renderApiDiagnostics: async () => {}, Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    loadSettings: async () => normalizeSettings(saved),
    loadPanelPreferences:async()=>({repairTranslationOrder:'batch'}),savePanelPreferences:async()=>{},
    saveSettings: async settings => { saved = normalizeSettings(settings); return saved; },
    document: { querySelectorAll: () => [], getElementById(id) {
      if (!elements.has(id)) elements.set(id, { value: "", style: {}, handlers: {},
        addEventListener(type, fn) { this.handlers[type] = fn; }, setAttribute(name,value){this[name]=value;}, replaceChildren() {}, add() {}, focus() {}, select() {} });
      return elements.get(id);
    } }
  });
  vm.runInContext(source, context);
  return { context, elements, saved: () => saved };
}

test("OpenAI quick setup keeps other keys separate and starts with an empty key", async () => {
  const h=optionsHarness();
  await h.context.init();
  h.elements.get("api-key").value="previous-test-key";
  await h.elements.get("api-profile-openai").handlers.click();
  assert.equal(h.saved().apiProfiles[0].apiKey,"previous-test-key");
  assert.equal(h.saved().apiKey,"");
  assert.equal(h.saved().apiBaseUrl,"https://api.openai.com/v1");
  assert.equal(h.saved().model,"gpt-4.1-mini");
});

test("options switches API profiles while preserving unsaved edits to the previous profile", async () => {
  const h = optionsHarness();
  await h.context.init();
  h.elements.get("api-profile-name").value = "我的专用 API";
  h.elements.get("api-key").value = "fake-edited-key";
  h.elements.get("api-profile").value = "two";
  await h.elements.get("api-profile").handlers.change({ target: h.elements.get("api-profile") });
  assert.equal(h.saved().activeApiProfileId, "two");
  assert.equal(h.saved().apiProfiles[0].name, "我的专用 API");
  assert.equal(h.saved().apiProfiles[0].apiKey, "fake-edited-key");
  assert.equal(h.elements.get("api-key").value, "fake-other-key");
  await h.elements.get("api-profile-add").handlers.click();
  assert.equal(h.saved().apiProfiles.length, 3);
  assert.equal(h.elements.get("api-key").value, "");
});

test("options saves the current polishing prompt across API changes", async () => {
  const h = optionsHarness();
  await h.context.init();
  h.elements.get("polish-prompt-template").value = "我的润色要求：简洁流畅，核对漏译";
  h.elements.get("api-profile").value = "two";
  await h.elements.get("api-profile").handlers.change({ target: h.elements.get("api-profile") });
  assert.equal(h.saved().workflowPrompts.polish, "我的润色要求：简洁流畅，核对漏译");
  assert.equal(h.elements.get("polish-prompt-template").value, "我的润色要求：简洁流畅，核对漏译");
  assert.ok(h.elements.get("task-output-rule").textContent.includes(TRANSLATION_REFERENCE_RULE));
  await h.elements.get("save").handlers.click();
  assert.equal(h.saved().workflowPrompts.polish, "我的润色要求：简洁流畅，核对漏译");
});

test("word-fix instructions are editable without overwriting the saved cultural notes prompt",async()=>{
  const h=optionsHarness();await h.context.init();
  h.elements.get('note-prompt-template').value='我的文化备注要求';
  h.elements.get('word-fix-prompt-template').value='我的错词要求';
  await h.elements.get('save').handlers.click();
  assert.equal(h.saved().workflowPrompts.notes,'我的文化备注要求');assert.equal(h.saved().workflowPrompts.wordFix,'我的错词要求');
});

test('shared rules can be saved while a newly added API configuration is still an empty draft', async () => {
  const h = optionsHarness(); await h.context.init();
  await h.elements.get('api-profile-add').handlers.click();
  h.elements.get('shared-prompt-requirements').value = '用户自定义共享规则';
  await h.elements.get('save').handlers.click();
  assert.equal(h.saved().workflowPrompts.shared, '用户自定义共享规则');
  assert.equal(h.saved().apiKey, ''); assert.equal(h.saved().apiBaseUrl, '');
  assert.match(h.elements.get('status').textContent, /已保存/u);
});

test("switching API profiles never silently replaces a custom Prompt", async () => {
  const h = optionsHarness();
  await h.context.init();
  const copied = "润色规则\n批次标识: VCT-1234abcd-B1of2\n本批润色前译文：\n1: 旧译 ///";
  h.elements.get("polish-prompt-template").value = copied;
  h.elements.get("api-profile").value = "two";
  await h.elements.get("api-profile").handlers.change({ target: h.elements.get("api-profile") });
  assert.equal(h.saved().workflowPrompts.polish, copied);
  assert.equal(h.elements.get("polish-prompt-template").value, copied);
  assert.match(h.elements.get("status").textContent, /原样保留/u);
});


test("API translation and prompt overrides are independent and leave shared settings intact", () => {
  const shared = twoProfiles();
  let settings = updateApiProfile(shared, "one", { independentTranslation: true,
    translationSettings: { batchSize: 25, contextBefore: 4, context: "API context", workflowTranslation: "Independent instruction" } });
  assert.equal(resolveApiTranslationSettings(settings).batchSize, 25);
  assert.equal(resolveApiTranslationSettings(settings).promptTemplate, shared.workflowPrompts.translation);
  assert.equal(settings.batchSize, 120);
  settings = updateApiProfile(settings, "one", { independentTranslation: false, independentPrompt: true });
  assert.equal(resolveApiTranslationSettings(settings).batchSize, 120);
  assert.equal(resolveApiTranslationSettings(settings).promptTemplate, "Independent instruction");
  assert.equal(resolveApiTranslationSettings(selectApiProfile(settings, "two")).promptTemplate, shared.workflowPrompts.translation);
  assert.equal(normalizeSettings(settings).apiProfiles[0].translationSettings.batchSize, 25);
});

test("public settings stay fixed while API overrides are edited and switched", async () => {
  const h = optionsHarness();
  await h.context.init();
  const checkbox = h.elements.get("independent-translation");
  checkbox.checked = true;
  checkbox.handlers.change({ target: checkbox });
  h.elements.get("api-batch-size").value = "30";
  checkbox.checked = false;
  checkbox.handlers.change({ target: checkbox });
  assert.equal(Number(h.elements.get("batch-size").value), 120);
  h.elements.get("batch-size").value = "100";
  checkbox.checked = true;
  checkbox.handlers.change({ target: checkbox });
  assert.equal(Number(h.elements.get("batch-size").value), 100);
  assert.equal(Number(h.elements.get("api-batch-size").value), 30);
  await h.elements.get("save").handlers.click();
  assert.equal(h.saved().batchSize, 100);
  assert.equal(h.saved().apiProfiles[0].translationSettings.batchSize, 30);
  assert.match(h.elements.get("effective-settings").textContent, /独立分批/u);
  const select = h.elements.get("api-profile");
  select.value = "two";
  await select.handlers.change({ target: select });
  assert.equal(Number(h.elements.get("batch-size").value), 100);
  select.value = "one";
  await select.handlers.change({ target: select });
  assert.equal(Number(h.elements.get("batch-size").value), 100);
  assert.equal(Number(h.elements.get("api-batch-size").value), 30);
  const prompt = h.elements.get("independent-prompt");
  prompt.checked = true;
  prompt.handlers.change({ target: prompt });
  h.elements.get("api-prompt-template").value = "Private {subtitles}";
  prompt.checked = false;
  prompt.handlers.change({ target: prompt });
  assert.equal(h.elements.get("prompt-template").value, "My custom instruction");
  prompt.checked = true;
  prompt.handlers.change({ target: prompt });
  assert.equal(h.elements.get("prompt-template").value, "My custom instruction");
  assert.equal(h.elements.get("api-prompt-template").value, "Private {subtitles}");
  h.context.document.getElementById('preview-service').value='api';
  h.elements.get('preview-prompt').handlers.click();
  assert.match(h.elements.get('prompt-preview').value,/Private \{subtitles\}/u);
  h.context.document.getElementById('preview-service').value='public';
  h.elements.get('preview-prompt').handlers.click();
  assert.match(h.elements.get('prompt-preview').value,/My custom instruction/u);
  assert.doesNotMatch(h.elements.get('prompt-preview').value,/Private \{subtitles\}/u);
});




test('all five task previews share their actual output rules and saved prompts stay active',async()=>{
 const h=optionsHarness();await h.context.init();
 const el=id=>h.context.document.getElementById(id);
 const fields={segmentation:'cut',translation:'term',wordFix:'fix',notes:'note',polish:'polish'};
 for(const [task,key] of Object.entries(fields)){
   h.context.activateTab('[data-task]',task,'task-');
   el('preview-prompt').handlers.click();
   const prompt=el('prompt-preview').value;
   assert.ok(prompt.includes('"'+key+'"'),task+' '+prompt);
   assert.ok(prompt.replace(/VC[TS]-[\da-f]{8}-B\d+(?:of\d+)?/giu,'原标识').includes(el('task-output-rule').textContent),task);
   assert.equal(prompt.split('【输出】').length,2);
   assert.doesNotMatch(prompt,/原文换行仅供参考且有待修正|每条核心含义|日常表达口语化/u);
 }
 el('polish-prompt-template').value='自定义润色';
 h.context.activateTab('[data-task]','notes','task-');
 el('note-prompt-template').value='自定义备注';
 await el('save').handlers.click();
 await h.context.init();
 assert.doesNotMatch(readFileSync(new URL('../options.html',import.meta.url),'utf8'),/restore-translation|恢复当前任务默认值/u);
 assert.equal(el('note-prompt-template').value,'自定义备注');
 assert.equal(el('polish-prompt-template').value,'自定义润色');
});

test('the JSON example excludes editable rules while the actual prompt includes them exactly once',async()=>{
 const h=optionsHarness();await h.context.init();
 const el=id=>h.context.document.getElementById(id);
 el('preview-notes').checked=true;
 el('preview-word-fix').checked=true;
 el('note-prompt-template').value='只解释电视剧典故。';
 el('word-fix-prompt-template').value='核对人名。';
 h.context.activateTab('[data-task]','translation','task-');
 el('preview-prompt').handlers.click();
 const [rules,output]=el('prompt-preview').value.split('【输出】');
 for(const rule of ['只解释电视剧典故。','核对人名。']){
  assert.equal(rules.split(rule).length,2);
  assert.ok(!output.includes(rule));
  assert.ok(!el('task-output-rule').textContent.includes(rule));
 }
 assert.doesNotMatch(rules,/每号一行|照抄|编号|JSON/u);
 assert.match(output,/照抄错词/u);
 assert.match(output,/每号一行/u);
});

test('private and public custom prompts survive normalization after the upgrade',()=>{
 const settings=normalizeSettings({promptRevision:3,workflowPrompts:{translation:'公共要求。'},apiProfiles:[{id:'private',independentPrompt:true,translationSettings:{workflowTranslation:'保留梗。'}}]});
 assert.equal(settings.workflowPrompts.translation,'公共要求。');
 const api=resolveApiTranslationSettings(settings);
 assert.equal(api.promptTemplate,'保留梗。');
 const text=buildWorkflowPrompt([{id:1,text:'hi'}],[{positions:[0]}],api);
 assert.equal(text.split('每号一行').length,2);
 assert.match(text,/保留梗。/u);
 assert.doesNotMatch(text,/"batch"/u);
});

test('a customized pre-JSON prompt is cleaned in both editors, the private profile and the sent prompt',async()=>{
 const h=optionsHarness(),saved=h.saved();
 const translation=[
  '自然流畅、简洁直观优先；准确其次；保留语气风格（有网感，会玩中文梗）。',
  '单个编号输出；相邻编号若单独成条过短（无法单独翻译），或共同构成一个逗号/句号语义单位，才合并为[起编号-末编号]。合并以逗号/句号为界，不跨多个语义单位合成大段（尽量保持简短、单个编号独个一段）。',
  '编号须连续覆盖，不遗漏不重复。',
  '引语/强调用『』，嵌套用「」；非必要不用分号、破折号。'
 ].join('\n');
 const wordFix='原文有明显错词或专名错误时，在修复中写：\n[编号]原文 => 修正\n禁止有任何备注。';
 Object.assign(saved.workflowPrompts,{translation,wordFix});
 saved.publicTranslationRevision=2;
 saved.apiProfiles[0].independentPrompt=true;
 saved.apiProfiles[0].translationSettings.workflowTranslation='独立风格。\n'+translation;
 saved.processingTasks={translation:true,notes:false,wordFix:true};
 await initializePromptSettings({get:async()=>({settings:structuredClone(saved)}),set:async data=>Object.assign(saved,data.settings)});
 await h.context.init();
 const el=id=>h.context.document.getElementById(id);
 const clean=el('prompt-template').value;
 assert.doesNotMatch(clean,/编号|末号/u);
 assert.match(clean,/有网感，会玩中文梗/u);
 assert.match(clean,/无法单独翻译/u);
 assert.match(clean,/逗号或句号/u);
 assert.match(clean,/引语和强调用『』/u);
 assert.equal(el('api-prompt-template').value,'独立风格。\n'+clean);
 assert.equal(el('word-fix-prompt-template').value,TASK_RULES.wordFix);
 for(const service of ['public','api']){
   el('preview-service').value=service;
   el('preview-prompt').handlers.click();
   const prompt=el('prompt-preview').value;
   assert.doesNotMatch(prompt,/\[起编号|\[编号\]|=>|在修复中写/u);
   assert.match(prompt,/修错不附备注。/u);
   assert.equal(prompt.split('"fix"').length,2);
   assert.equal(prompt.split('"item"').length,2);
 }
});
