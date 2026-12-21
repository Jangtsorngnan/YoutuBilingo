import { initializeYoutubeCaptionSettings } from "./shared/youtube-caption-options.js";
import {makeWordPlan,wordPlanPrompt} from './shared/ai-segmentation.js';
import {thinkingOptions} from './shared/api-thinking.js';
import { TASK_RULES, workflowOutputRule, buildWorkflowPrompt } from "./shared/workflow.js";
import { renderHistory, renderTermLibrary, initializeHistoryControls } from "./shared/project-history.js";
import { startApiDiagnostic, recordApiDiagnostic, renderApiDiagnostics, exportApiDiagnostics, clearApiDiagnostics } from "./shared/api-diagnostics.js";
import { apiEndpoint, containsGeneratedBatch, loadSettings, saveSettings } from "./shared/settings.js";
import { requestTranslation } from "./shared/translator.js";
import { selectApiProfile, updateApiProfile, addApiProfile, removeApiProfile, ensureApiHostPermission, resolveApiTranslationSettings } from "./shared/api-profiles.js";
import { getCompanionId, setCompanionId } from "./shared/companion-api.js";
import { YOUTUBE_PANEL_EXPERIENCE_KEY, readYoutubePanelExperience, writeYoutubePanelExperience } from "./shared/youtube-panel-experience.js";

const $ = (id) => document.getElementById(id);
let current;
let activeTask='translation';
function renderThinking(mode=$('thinking-mode').value){
  let options;
  try{options=thinkingOptions({apiBaseUrl:$('api-base-url').value,model:$('model').value});}catch{options=[{id:'default',name:'模型默认'}];}
  $('thinking-mode').replaceChildren(...options.map(item=>new Option(item.name,item.id)));
  $('thinking-mode').value=options.some(item=>item.id===mode)?mode:'default';
  $('thinking-mode').disabled=options.length===1;
  $('thinking-note').textContent=options.length===1?'当前模型使用默认思考设置。':'随当前 API 配置保存，配对的 Hint 调用也使用此设置。';
}
for(const id of ['api-base-url','model'])$(id).addEventListener('input',()=>renderThinking());
$('toggle-api-key').addEventListener('click',()=>{
  const show=$('api-key').type==='password';$('api-key').type=show?'text':'password';
  $('toggle-api-key').textContent=show?'隐藏':'显示';$('toggle-api-key').setAttribute('aria-pressed',String(show));
});

const taskEditors={segmentation:'segmentation',translation:'',polish:'polish',notes:'note',wordFix:'word-fix'};
function taskEditor(key){
  return $((taskEditors[key]?taskEditors[key]+'-':'')+'prompt-template');
}
function previewFields(){
  return {translation:activeTask==='translation'||activeTask==='polish',notes:activeTask==='notes'||activeTask==='translation'&&$('preview-notes').checked,wordFix:activeTask==='wordFix'||activeTask==='translation'&&$('preview-word-fix').checked};
}
function renderOutputFormat(){
  const showMarker=activeTask!=='translation'||$('preview-service').value!=='api';
  $('task-output-rule').textContent=workflowOutputRule(activeTask,previewFields(),showMarker);
  $('prompt-preview').value='';
}
for(const id of ['preview-notes','preview-word-fix','preview-service'])$(id).addEventListener('change',renderOutputFormat);
function clearPromptPreview(){ $('prompt-preview').value=''; }
for(const key of Object.keys(taskEditors))taskEditor(key).addEventListener('input',clearPromptPreview);
for(const id of ['shared-prompt-requirements','api-prompt-template'])$(id).addEventListener('input',clearPromptPreview);

$('preview-prompt').addEventListener('click',()=>{
  try{
    let settings=fromForm();
    if($('preview-service').value==='api')settings=resolveApiTranslationSettings(settings);
    const cues=[{id:1,start:0,end:3,text:'We discussed this idea yesterday.'},{id:2,start:3,end:7,text:'It helps us understand the historical context.'},{id:3,start:7,end:20,text:Array.from({length:50},(_,i)=>['history','culture','philosophy','politics','society'][i%5]).join(' ')}];
    if(activeTask==='segmentation'){
      const plan=makeWordPlan(cues,settings);
      $('prompt-preview').value=plan.batches.length?wordPlanPrompt(plan,plan.batches[0],settings):'示例经本地规则处理后，无需提交 AI 切分。';
    }else{
      const fields=previewFields();
      const marker=activeTask==='translation'&&$('preview-service').value==='api'?undefined:'VCT-1234abcd-B1of1';
      $('prompt-preview').value=buildWorkflowPrompt(cues.slice(0,2),[{positions:[0,1],marker}],settings,'English',activeTask==='polish'?'polish':'translation',{...fields,sourceReference:activeTask==='polish'},{1:'我们昨天聊过这个想法。',2:'它有助于理解历史背景。'});
    }
  }catch(error){status(error.message,true);}
});


function copiedBatchInPromptForm() {
  return ["prompt-template", "polish-prompt-template", "note-prompt-template", "word-fix-prompt-template", "segmentation-prompt-template", "api-prompt-template"]
    .some(id => containsGeneratedBatch($(id).value));
}


function fromForm() {
  const profile = current.apiProfiles.find(item => item.id === current.activeApiProfileId);
  let settings = { ...current, targetLanguage: $("target-language").value.trim(),
    batchSize:Number($("batch-size").value),contextBefore:Number($("context-before").value),contextAfter:Number($("context-after").value),context:$("context").value.trim(),
    cutPauseSeconds:Number($("cut-pause-seconds").value),cutGrammarStrategy:$("cut-grammar-strategy").value };
  const changes = { name: $("api-profile-name").value.trim(), apiBaseUrl: $("api-base-url").value.trim(),
    apiKey: $("api-key").value.trim(), model: $("model").value.trim(), requestTimeoutSeconds: Number($("api-timeout").value),
    thinkingMode:$('thinking-mode').value,
    independentTranslation:$("independent-translation").checked,independentPrompt:$("independent-prompt").checked,
    translationSettings:{...profile.translationSettings} };
  if(changes.independentTranslation)Object.assign(changes.translationSettings,{
    batchSize:Number($("api-batch-size").value),contextBefore:Number($("api-context-before").value),contextAfter:Number($("api-context-after").value),context:$("api-context").value.trim()});
  if(changes.independentPrompt)changes.translationSettings.workflowTranslation=$("api-prompt-template").value;

  settings.workflowPrompts={...current.workflowPrompts,shared:$("shared-prompt-requirements").value,
    translation:$("prompt-template").value,polish:$("polish-prompt-template").value,notes:$("note-prompt-template").value,wordFix:$("word-fix-prompt-template").value,
    segmentation:$("segmentation-prompt-template").value};
  return updateApiProfile(settings, current.activeApiProfileId, changes);
}

function fillApiOverrides() {
  const profile=current.apiProfiles.find(item=>item.id===current.activeApiProfileId),values=profile.translationSettings;
  $("independent-translation").checked=profile.independentTranslation;
  $("independent-prompt").checked=profile.independentPrompt;
  $("api-batch-fields").hidden=!profile.independentTranslation;
  $("api-prompt-fields").hidden=!profile.independentPrompt;
  for(const [id,key] of [["api-batch-size","batchSize"],["api-context-before","contextBefore"],["api-context-after","contextAfter"],["api-context","context"]])$(id).value=values[key]??current[key];
  $("api-prompt-template").value=values.workflowTranslation??current.workflowPrompts.translation;
  $("effective-settings").textContent=`${profile.name}：${profile.independentTranslation?'独立':'公共'}分批 · ${profile.independentPrompt?'独立':'公共'}翻译要求`;
}
for(const [id,flag] of [["independent-translation","independentTranslation"],["independent-prompt","independentPrompt"]]){
  $(id).addEventListener('change',event=>{
    const enabled=event.target.checked,profile=current.apiProfiles.find(item=>item.id===current.activeApiProfileId);
    $(id).checked=profile[flag];current=fromForm();
    current=updateApiProfile(current,current.activeApiProfileId,{[flag]:enabled});
    fillApiOverrides();
  });
}

function validate(settings, requireConnection = false) {
  const profile=settings.apiProfiles?.find(item=>item.id===settings.activeApiProfileId);
  const scopes=[settings,...(profile?.independentTranslation?[profile.translationSettings]:[])];
  for(const scope of scopes){
    if (!Number.isSafeInteger(Number(scope.batchSize)) || Number(scope.batchSize) < 1) throw new Error("每批条数请输入大于 0 的整数");
    if (!Number.isSafeInteger(Number(scope.contextBefore)) || Number(scope.contextBefore) < 0) throw new Error("上文条数请输入非负整数");
    if (!Number.isSafeInteger(Number(scope.contextAfter)) || Number(scope.contextAfter) < 0) throw new Error("下文条数请输入非负整数");
  }
  const timeout=Number($("api-timeout").value);
  if(!Number.isFinite(timeout)||timeout<=0)throw new Error("请求超时请输入大于 0 的秒数");
  const pause=Number($("cut-pause-seconds").value);
  if(!Number.isFinite(pause)||pause<0)throw new Error("停顿时间请输入非负秒数");
  settings = resolveApiTranslationSettings(settings);
  if (requireConnection || settings.apiKey) {
    apiEndpoint(settings.apiBaseUrl);
    if (!settings.model) throw new Error("请填写模型名称");
  }
  if (!settings.targetLanguage) throw new Error("请填写目标语言");
  if (!$("prompt-template").value.trim()) throw new Error("翻译规则不能为空");
}

function status(message, error = false) {
  $("status").textContent = message;
  $("status").style.color = error ? "#fca5a5" : "#9fcda7";
}

function fillForm() {
  renderOutputFormat();
  const select = $("api-profile");
  select.replaceChildren();
  for (const profile of current.apiProfiles) select.add(new Option(profile.name, profile.id));
  select.value = current.activeApiProfileId;
  $("api-profile-remove").disabled = current.apiProfiles.length <= 1;
  for (const [id, value] of Object.entries({
    "api-profile-name": current.apiProfiles.find(profile => profile.id === current.activeApiProfileId).name,
    "api-base-url": current.apiBaseUrl,
    "api-key": current.apiKey,
    model: current.model,
    "api-timeout": current.requestTimeoutSeconds,
    "target-language": current.targetLanguage,
    "batch-size": current.batchSize,
    "context-before": current.contextBefore,
    "context-after": current.contextAfter,
    context: current.context,
    "prompt-template": current.workflowPrompts.translation
  })) $(id).value = value;
  
  $("shared-prompt-requirements").value = current.workflowPrompts.shared;
  $("polish-prompt-template").value = current.workflowPrompts?.polish ?? TASK_RULES.polish;
  $("note-prompt-template").value = current.workflowPrompts?.notes ?? TASK_RULES.notes;
  $("word-fix-prompt-template").value = current.workflowPrompts?.wordFix ?? TASK_RULES.wordFix;
  $("segmentation-prompt-template").value = current.workflowPrompts?.segmentation ?? TASK_RULES.segmentation;
  $("cut-pause-seconds").value=current.cutPauseSeconds;
  $("cut-grammar-strategy").value=current.cutGrammarStrategy;
  fillApiOverrides();
  renderThinking(current.thinkingMode);
  $('api-key').type='password';$('toggle-api-key').textContent='显示';$('toggle-api-key').setAttribute('aria-pressed','false');

  $("preview-notes").checked=current.processingTasks.notes;
  $("preview-word-fix").checked=current.processingTasks.wordFix;
  renderOutputFormat();
  $("prompt-preview").value='';
}

async function init() {
  let copiedBatchStored = false;
  if (typeof chrome !== "undefined" && chrome?.storage?.local) {
    const raw = (await chrome.storage.local.get("settings")).settings || {};
    copiedBatchStored = Object.values(raw.workflowPrompts||{}).some(containsGeneratedBatch);
  }
  current = await loadSettings();
  fillForm();
  if (copiedBatchStored) status("Prompt 中疑似包含批次正文；内容原样保留，可自行核对。", true);
  if (typeof chrome !== "undefined" && chrome?.runtime?.id) {
    $("main-extension-id").value = chrome.runtime.id;
    $("companion-extension-id").value = await getCompanionId(chrome.storage.local);
  }
  initializeHistoryControls();
  await Promise.all([renderHistory(), renderTermLibrary(), renderApiDiagnostics(), restoreSettingsTabs()]);
}

$("copy-main-id").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(chrome.runtime.id); $("companion-status").textContent = "已复制本插件 ID。"; }
  catch (error) { $("companion-status").textContent = error.message || String(error); }
});
$("save-companion-id").addEventListener("click", async () => {
  try {
    const id = await setCompanionId(chrome.storage.local, $("companion-extension-id").value);
    $("companion-extension-id").value = id;
    $("companion-status").textContent = id ? "已允许该划词插件调用 API；密钥不会共享。" : "尚未连接。";
  } catch (error) { $("companion-status").textContent = error.message || String(error); }
});
$("clear-companion-id").addEventListener("click", async () => {
  await setCompanionId(chrome.storage.local, "");
  $("companion-extension-id").value = "";
  $("companion-status").textContent = "已断开连接。";
});

$("api-profile").addEventListener("change", async event => {
  try {
    const warnAboutPrompt = copiedBatchInPromptForm();
    const settings = selectApiProfile(fromForm(), event.target.value);
    if (settings.apiKey && !(await ensureApiHostPermission(settings.apiBaseUrl))) throw new Error("未授予该 API 网站的访问权限");
    current = await saveSettings(settings);
    fillForm();
    status(warnAboutPrompt ? "已切换配置；Prompt 已原样保留，其中似乎有批次正文，请核对。" : "已切换配置并保存修改。", warnAboutPrompt);
  } catch (error) { $("api-profile").value = current.activeApiProfileId; status(error.message, true); }
});

async function createProfile(preset) {
  try {
    const warnAboutPrompt = copiedBatchInPromptForm();
    current = await saveSettings(addApiProfile(fromForm(),preset));
    fillForm();
    if (preset === "openai") {
      $("api-key").focus();
      status("已添加 OpenAI。请填入 API 密钥后保存。API 与 ChatGPT 订阅分开计费。");
      return;
    }
    $("api-profile-name").focus();
    $("api-profile-name").select();
    status(warnAboutPrompt ? "已添加；Prompt 已原样保留，其中似乎有批次正文，请核对。" : "已添加，请填写名称、地址、模型和密钥后保存。", warnAboutPrompt);
  } catch (error) { status(error.message, true); }
}
$("api-profile-add").addEventListener("click", () => createProfile());
$("api-profile-openai").addEventListener("click", () => createProfile("openai"));

$("api-profile-remove").addEventListener("click", async () => {
  try {
    const warnAboutPrompt = copiedBatchInPromptForm();
    current = await saveSettings(removeApiProfile(fromForm(), current.activeApiProfileId));
    fillForm();
    status(warnAboutPrompt ? "已删除配置；Prompt 已原样保留，其中似乎有批次正文，请核对。" : "已删除当前配置。", warnAboutPrompt);
  } catch (error) { status(error.message, true); }
});


$("save").addEventListener("click", async () => {
  try {
    const warnAboutPrompt = copiedBatchInPromptForm();
    const settings = fromForm();
    validate(settings);
    if (settings.apiKey && !(await ensureApiHostPermission(settings.apiBaseUrl))) throw new Error("未授予该 API 网站的访问权限");
    current = await saveSettings(settings);
    fillForm();
    status(warnAboutPrompt ? "已原样保存 Prompt；其中似乎有批次正文，请核对。" : "已保存，后续任务默认使用当前设置。", warnAboutPrompt);
  } catch (error) {
    status(error.message || String(error), true);
  }
});

$("test-api").addEventListener("click", async () => {
  const button = $("test-api");
  button.disabled = true;
  status("正在测试连接…");
  let diagnostic = null;
  const log = event => recordApiDiagnostic(diagnostic, event).catch(() => {});
  try {
    const settings = fromForm();
    validate(settings, true);
    if (!(await ensureApiHostPermission(settings.apiBaseUrl))) throw new Error("未授予该 API 网站的访问权限");
    diagnostic = await startApiDiagnostic(settings, { kind: "connection-test" }).catch(() => null);
    const result = await requestTranslation("请只回复：连接成功", settings, undefined, { onDiagnostic: log });
    await log({ type: "run-end", status: "completed" });
    status(`连接成功：${result.slice(0, 60)}`);
  } catch (error) {
    await log({ type: "run-end", status: "failed", error: error.message || String(error) });
    status(error.message || String(error), true);
  } finally {
    button.disabled = false;
    await renderApiDiagnostics();
  }
});

$("history-refresh").addEventListener("click", () => renderHistory().catch(error => status(error.message, true)));

$("api-log-refresh").addEventListener("click", () => renderApiDiagnostics().catch(error => status(error.message, true)));
$("api-log-export").addEventListener("click", () => exportApiDiagnostics().catch(error => status(error.message, true)));
$("api-log-clear").addEventListener("click", async () => {
  try { await clearApiDiagnostics(); await renderApiDiagnostics(); }
  catch (error) { status(error.message, true); }
});




function activateTab(selector, key, prefix) {
  if(prefix==='task-'){
    activeTask=key;renderOutputFormat();
    $('shared-style-card').hidden=key!=='polish';

    $('preview-notes-field').hidden=key!=='translation';$('preview-word-fix-field').hidden=key!=='translation';$('prompt-preview').value='';
  }
  for (const button of document.querySelectorAll(selector)) {
    const active = (button.dataset.settingsTab || button.dataset.task) === key;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    button.setAttribute("aria-controls", `${prefix}${button.dataset.settingsTab || button.dataset.task}`);
    $(`${prefix}${button.dataset.settingsTab || button.dataset.task}`).hidden = !active;
  }
}
async function restoreSettingsTabs() {
  const view = (await chrome.storage.local.get("optionsView")).optionsView || {};
  for(const [selector,key,fallback,prefix] of [["[data-settings-tab]",view.page,"services","settings-"],["[data-task]",view.task,"translation","task-"]]){
    const available=[...document.querySelectorAll(selector)].map(button=>button.dataset.settingsTab||button.dataset.task);
    activateTab(selector,available.includes(key)?key:fallback,prefix);
  }
}
let tabPreferenceWrites = Promise.resolve();
for (const [selector, field, prefix] of [["[data-settings-tab]", "page", "settings-"], ["[data-task]", "task", "task-"]]) {
  const buttons = [...document.querySelectorAll(selector)];
  for (const button of buttons) {
    button.addEventListener("click", async () => {
      const key = button.dataset.settingsTab || button.dataset.task;
      activateTab(selector, key, prefix);
      try {
        tabPreferenceWrites = tabPreferenceWrites.catch(() => {}).then(async () => {
          const view = (await chrome.storage.local.get("optionsView")).optionsView || {};
          await chrome.storage.local.set({ optionsView: { ...view, [field]: key } });
        });
        await tabPreferenceWrites;
      } catch (error) { status(error.message, true); }
    });
    button.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (buttons.indexOf(button) + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[index].click(); buttons[index].focus();
    });
  }
}

const youtubeVisibilityControls = {
  "youtube-optimize-import": "optimizeImport",
  "youtube-show-web-auto": "showWebAuto",
  "youtube-show-batch-tools": "showBatchTools",
  "youtube-show-workflow-tools": "showWorkflowTools",
  "youtube-show-subtitle-tools": "showSubtitleTools",
};

function renderYoutubePanelSettings(settings) {
  $("youtube-preferred-mode").value = settings.preferredMode || "";
  for (const [id, key] of Object.entries(youtubeVisibilityControls)) $(id).checked = settings[key];
}

async function initializeYoutubePanelSettings() {
  const fieldset = $("youtube-panel-settings");
  const message = $("youtube-panel-settings-status");
  let pending = 0;
  let renderId = 0;
  async function refresh() {
    const id = ++renderId;
    const settings = await readYoutubePanelExperience();
    if (!pending && id === renderId) renderYoutubePanelSettings(settings);
  }

  async function save(patch) {
    ++pending;
    try {
      await writeYoutubePanelExperience(patch, { applyPreferredMode: true });
      message.textContent = "YouTube 面板设置已保存。";
    } catch {
      message.textContent = "未能保存 YouTube 面板设置，请重试。";
    } finally {
      --pending;
      // Changes from other windows may have arrived while our save was pending.
      if (!pending) await refresh().catch(() => {});
    }
  }

  await refresh();
  $("youtube-preferred-mode").addEventListener("change", event => save({ preferredMode: event.target.value }));
  for (const [id, key] of Object.entries(youtubeVisibilityControls)) {
    $(id).addEventListener("change", event => save({ [key]: event.target.checked }));
  }
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (!pending && area === "local" && changes[YOUTUBE_PANEL_EXPERIENCE_KEY]) refresh().catch(() => {});
  });
  fieldset.disabled = false;
}
initializeYoutubePanelSettings().catch(() => {
  $("youtube-panel-settings-status").textContent = "未能读取 YouTube 面板设置，请刷新重试。";
});
initializeYoutubeCaptionSettings().catch(() => {
  $("youtube-caption-settings-status").textContent = "未能读取字幕设置，请刷新重试。";
});
init().catch((error) => status(error.message, true));
