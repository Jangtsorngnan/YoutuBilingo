// 划词提示 · 设置页：API、主插件桥接、触发、Prompt、上下文截取、悬浮窗、配置交换。
// 通过后台消息读写设置（与主扩展 options.js 同款风格，但更精简）。

import { exportProfilesJson, parseProfilesJson, hasOwnApiProfile } from "./shared/bridge.js";

import { API_PRESETS, thinkingOptions, thinkingNote, requestApiHostPermission } from "./shared/api-core.js";

const $ = (id) => document.getElementById(id);
let current = null;
let importedProfiles = [];
let ownProfiles = [], activeOwnId = '';
let voicesReady = false;
$('toggle-api-key').addEventListener('click',()=>{
  const show=$('api-key').type==='password';$('api-key').type=show?'text':'password';
  $('toggle-api-key').textContent=show?'隐藏':'显示';$('toggle-api-key').setAttribute('aria-pressed',String(show));
});
function renderProviderMode(){
  const mode = $('provider-mode').value;
  $('own-api-card').hidden = mode !== 'own';
  $('provider-note').textContent = mode === 'own' ? '' : '使用前请先登录对应网页。';
}
$('provider-mode').addEventListener('change',renderProviderMode);
$('copy-hint-id').addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(chrome.runtime.id);status('Hint ID 已复制，填入字幕插件的允许连接 ID。');}
  catch(error){status(error.message,true);}
});
function showPage(page){
  for(const button of document.querySelectorAll('[data-page]')){
    const active=button.dataset.page===page;button.setAttribute('aria-selected',String(active));
    document.getElementById('page-'+button.dataset.page).hidden=!active;
  }
}
for(const button of document.querySelectorAll('[data-page]'))button.addEventListener('click',()=>{
  showPage(button.dataset.page);chrome.storage.local.set({hintOptionsPage:button.dataset.page});
});
function captureApiProfile() {
  const profile=ownProfiles.find(item=>item.id===activeOwnId);
  if(profile)Object.assign(profile,{name:$('profile-name').value.trim()||'我的 API',apiBaseUrl:$('api-base-url').value.trim(),apiKey:$('api-key').value.trim(),model:$('model').value.trim(),requestTimeoutSeconds:Number($('api-timeout').value),thinkingMode:$('thinking-mode').value,apiExtraBody:$('api-extra-body').value.trim()});
}
function renderApiProfile() {
  $('api-key').type='password';$('toggle-api-key').textContent='显示';$('toggle-api-key').setAttribute('aria-pressed','false');
  $('own-profile').replaceChildren(...ownProfiles.map(profile=>new Option(profile.name,profile.id)));
  $('own-profile').value=activeOwnId;
  const profile=ownProfiles.find(item=>item.id===activeOwnId);
  for(const [id,key] of Object.entries({'profile-name':'name','api-base-url':'apiBaseUrl','api-key':'apiKey',model:'model','api-timeout':'requestTimeoutSeconds'}))$(id).value=profile[key];
  $('api-extra-body').value=profile.apiExtraBody || '';
  renderThinking(profile.thinkingMode);
  $('delete-profile').disabled=ownProfiles.length<2;
  const preset=API_PRESETS.find(item=>item.apiBaseUrl===profile.apiBaseUrl.replace(/\/+$/u,''));
  $('api-service-note').replaceChildren();
  if(preset){const link=document.createElement('a');link.href=preset.link;link.target='_blank';link.rel='noopener';link.textContent='获取密钥';$('api-service-note').append(preset.note+' · ',link);}
}
function renderThinking(mode=$('thinking-mode').value) {
  let options;
  try{options=thinkingOptions({apiBaseUrl:$('api-base-url').value,model:$('model').value,thinkingMode:mode});}catch{options=[{id:'default',name:'模型默认'}];}
  $('thinking-mode').replaceChildren(...options.map(item=>new Option(item.name,item.id)));
  $('thinking-mode').value=options.some(item=>item.id===mode)?mode:'default';
  $('thinking-mode').disabled=false;
  $('thinking-note').textContent=thinkingNote({apiBaseUrl:$('api-base-url').value,model:$('model').value});
}
for(const id of ['api-base-url','model'])$(id).addEventListener('input',()=>renderThinking());
$('api-preset').append(...API_PRESETS.map(preset=>new Option(preset.name,preset.id)),new Option('自定义','custom'));
$('own-profile').addEventListener('change',()=>{captureApiProfile();activeOwnId=$('own-profile').value;renderApiProfile();status('切换后请保存设置。');});
$('api-preset').addEventListener('change',()=>{
  const id=$('api-preset').value;if(!id)return;
  captureApiProfile();
  const preset=API_PRESETS.find(item=>item.id===id);
  let profile=preset&&ownProfiles.find(item=>item.id===`preset-${id}`);
  if(!profile){profile={id:preset?`preset-${id}`:crypto.randomUUID(),name:preset?.name||'自定义',apiBaseUrl:preset?.apiBaseUrl||'',model:preset?.model||'',apiKey:'',requestTimeoutSeconds:300};ownProfiles.push(profile);}
  activeOwnId=profile.id;renderApiProfile();$('api-preset').value='';status('填写配置后保存。');
});
$('delete-profile').addEventListener('click',()=>{if(ownProfiles.length<2)return;ownProfiles=ownProfiles.filter(item=>item.id!==activeOwnId);activeOwnId=ownProfiles[0].id;renderApiProfile();status('配置已移除，保存后生效。');});

function status(message, error = false) {
  $("status").textContent = message;
  $("status").className = error ? "error" : "";
}

const modifiers = new Set(["Control", "Alt", "Shift", "Meta"]);
let shortcutDraft = {}, recording = null;
function shortcutFromEvent(event) {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return {key, ctrlKey:key !== "Control" && event.ctrlKey, altKey:key !== "Alt" && event.altKey,
    shiftKey:key !== "Shift" && event.shiftKey, metaKey:key !== "Meta" && event.metaKey};
}
function shortcutLabel(shortcut) {
  return [shortcut.ctrlKey && "Ctrl", shortcut.altKey && "Alt", shortcut.shiftKey && "Shift",
    shortcut.metaKey && "Win", shortcut.key === "Control" ? "Ctrl" : shortcut.key === "Meta" ? "Win" : shortcut.key === " " ? "Space" : shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key]
    .filter(Boolean).join(" + ");
}
function renderShortcut(action) {
  const button = $(`${action}-hotkey`);
  button.textContent = recording?.action === action ? "请按下按键…" : shortcutLabel(shortcutDraft[action]);
  button.classList.toggle("recording", recording?.action === action);
  button.disabled = !$(`${action}-hotkey-enabled`).checked;
  $(`${action}-hotkey-taps`).disabled = button.disabled;
}
function finishRecording(shortcut) {
  if (!recording) return;
  const action = recording.action;
  if (shortcut) shortcutDraft[action] = shortcut;
  recording = null;
  renderShortcut(action);
}
for (const action of ["lookup", "translate"]) {
  $(`${action}-hotkey-enabled`).addEventListener("change", () => {
    if (recording?.action === action) finishRecording();
    renderShortcut(action);
  });
  $(`${action}-hotkey`).addEventListener("click", () => {
    finishRecording();
    recording = {action, pending:null};
    renderShortcut(action);
  });
}
window.addEventListener("pointerdown", event => {
  if (recording && event.target !== $(`${recording.action}-hotkey`)) finishRecording();
}, true);
window.addEventListener("blur", () => finishRecording());
window.addEventListener("keydown", event => {
  if (!recording) return;
  event.preventDefault(); event.stopImmediatePropagation();
  if (event.repeat) return;
  if (event.key === "Escape") { finishRecording(); return; }
  const shortcut = shortcutFromEvent(event);
  if (modifiers.has(event.key)) recording.pending = shortcut;
  else finishRecording(shortcut);
}, true);
window.addEventListener("keyup", event => {
  if (!recording || !recording.pending || event.key !== recording.pending.key) return;
  event.preventDefault(); event.stopImmediatePropagation();
  finishRecording(recording.pending);
}, true);

function fillForm(settings) {
  ownProfiles=structuredClone(settings.apiProfiles);activeOwnId=settings.activeApiProfileId;
  for (const [id, key] of Object.entries({
    "api-base-url": "apiBaseUrl", "api-key": "apiKey", model: "model", "api-timeout": "requestTimeoutSeconds",
    "prompt-template": "promptTemplate", "translation-prompt-template": "translationPromptTemplate", "translation-language": "translationLanguage", "same-language-targets": "sameLanguageTargets", context: "context",
    "max-sentence-chars": "maxSentenceChars", "max-context-chars": "maxContextChars", "cache-max": "cacheMax",
    "speech-rate": "speechRate"
  })) $(id).value = settings[key];
  $("main-extension-id").value = settings.mainExtensionId;
  $("provider-mode").value = settings.providerMode;
  shortcutDraft = {lookup:structuredClone(settings.lookupHotkey), translate:structuredClone(settings.translateHotkey)};
  for (const action of ["lookup", "translate"]) {
    $(`${action}-hotkey-enabled`).checked = settings[`${action}HotkeyEnabled`];
    $(`${action}-hotkey-taps`).value = String(settings[`${action}HotkeyTaps`]);
    $(`${action}-selection-button`).checked = settings[`${action}SelectionButton`];
    $(`${action}-auto-select`).checked = settings[`${action}AutoSelect`];
    renderShortcut(action);
  }
  $("lookup-double-click").checked = settings.lookupDoubleClick;
  $("dictionary-mode").checked = settings.dictionaryMode;
  $("translate-long-selection").checked = settings.translateLongSelection;
  $("ctrl-hold-to-speak").checked = settings.ctrlHoldToSpeak;
  $("include-before-after").checked = settings.includeBeforeAfter;
  $("remember-position").checked = settings.rememberPosition;
  $("start-pinned").checked = settings.startPinned;
  $("window-theme").value = settings.windowTheme;
  renderApiProfile();
  renderProviderMode();
  renderVoices(settings.speechVoices, settings.speechVoice).catch(error => status(error.message, true));
}

const speechLanguages = { en: ["en-US", "Hello, this is a voice preview."], ja: ["ja-JP", "こんにちは。音声のテストです。"], ko: ["ko-KR", "안녕하세요. 음성 테스트입니다."], zh: ["zh-CN", "你好，这是一段语音试听。你可以调整语速，选择适合自己的朗读声音。"] };
function readSpeechRate() {
  const value = String($("speech-rate").value).trim();
  const rate = Number(value);
  if (!value || !Number.isFinite(rate) || rate < 0.1 || rate > 10) throw new Error("语速请填写 0.1 到 10 之间的倍数。");
  return rate;
}
async function renderVoices(selectedVoices = {}, legacyVoice = "") {
  voicesReady = false;
  const voices = await chrome.tts.getVoices();
  for (const language of ["", ...Object.keys(speechLanguages)]) {
    const select = $(language ? `speech-voice-${language}` : "speech-voice");
    const selected = language ? (selectedVoices?.[language] || "") : (legacyVoice || "");
    const options = voices.filter(v => v.voiceName && (!language || v.lang?.toLowerCase().split(/[-_]/u)[0] === language)).map(v => {
      const value = JSON.stringify({name:v.voiceName, extensionId:v.extensionId || ""});
      return new Option(`${v.voiceName}${v.lang ? ` · ${v.lang}` : ""}${v.remote ? " · 在线" : ""}`, value);
    });
    select.replaceChildren(new Option("浏览器自动选择", ""), ...options);
    if (selected && !options.some(o => o.value === selected)) select.add(new Option("已保存的声音（当前不可用）", selected));
    select.value = selected;
  }
  voicesReady = true;
}
for (const button of document.querySelectorAll("[data-preview-voice]")) button.addEventListener("click", async () => {
  try {
    const language = button.dataset.previewVoice;
    const rate = readSpeechRate();
    const value = $(language ? `speech-voice-${language}` : "speech-voice").value;
    const voice = value ? JSON.parse(value) : null;
    let voices = [];
    try { voices = await chrome.tts.getVoices(); } catch { /* 仍尝试浏览器或本地语音 */ }
    const match = voice && voices.find(v => v.voiceName === voice.name && (v.extensionId || "") === voice.extensionId);
    const base = language || match?.lang?.toLowerCase().split(/[-_]/u)[0] || "en";
    const [locale, text] = speechLanguages[base] || speechLanguages.en;
    const result = await send({type:"WH_PREVIEW_SPEECH", text, language:match?.lang || locale, voice, rate});
    if (result.fallback) status("已切换到本地语音。");
  } catch (error) { status(error.message, true); }
});

function fromForm() {
  captureApiProfile();
  const read = (id) => $(id).value.trim();
  return {
    apiProfiles:structuredClone(ownProfiles),activeApiProfileId:activeOwnId,
    apiBaseUrl: read("api-base-url") || "https://api.deepseek.com",
    apiKey: read("api-key"),
    thinkingMode:$("thinking-mode").value,
    apiExtraBody:$("api-extra-body").value.trim(),
    model: read("model"),
    requestTimeoutSeconds: Number($("api-timeout").value),
    translationLanguage: read("translation-language") || "简体中文",
    sameLanguageTargets: read("same-language-targets") || "英语、日语",
    translationFormatRevision: current?.translationFormatRevision,
    languagePromptRevision: current?.languagePromptRevision,
    markdownPromptRevision: current?.markdownPromptRevision,
    promptTemplate: $("prompt-template").value,
    translationPromptTemplate: $("translation-prompt-template").value,
    context: read("context"),
    includeBeforeAfter: $("include-before-after").checked,
    maxSentenceChars: Number($("max-sentence-chars").value),
    maxContextChars: Number($("max-context-chars").value),
    cacheMax: Number($("cache-max").value),
    mainExtensionId: read("main-extension-id"),
    providerMode: $("provider-mode").value,
    lookupHotkeyEnabled: $("lookup-hotkey-enabled").checked,
    lookupHotkey: shortcutDraft.lookup,
    lookupHotkeyTaps: Number($("lookup-hotkey-taps").value),
    translateHotkeyEnabled: $("translate-hotkey-enabled").checked,
    translateHotkey: shortcutDraft.translate,
    translateHotkeyTaps: Number($("translate-hotkey-taps").value),
    lookupSelectionButton: $("lookup-selection-button").checked,
    translateSelectionButton: $("translate-selection-button").checked,
    lookupDoubleClick: $("lookup-double-click").checked,
    dictionaryMode: $("dictionary-mode").checked,
    translateLongSelection: $("translate-long-selection").checked,
    lookupAutoSelect: $("lookup-auto-select").checked,
    translateAutoSelect: $("translate-auto-select").checked,
    ctrlHoldToSpeak: $("ctrl-hold-to-speak").checked,
    windowTheme: $("window-theme").value,
    rememberPosition: $("remember-position").checked,
    speechVoice: voicesReady ? $("speech-voice").value : current?.speechVoice || "",
    speechVoices: voicesReady ? Object.fromEntries(Object.keys(speechLanguages).map(language => [language, $(`speech-voice-${language}`).value])) : current?.speechVoices || {},
    speechRate: readSpeechRate(),
    startPinned: $("start-pinned").checked
  };
}

function send(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if (!response?.ok) reject(new Error(response?.error || "操作失败"));
      else resolve(response);
    });
  });
}

$("save").addEventListener("click", async () => {
  try {
    const settings = fromForm();
    if (settings.lookupHotkeyEnabled && settings.translateHotkeyEnabled &&
        JSON.stringify(settings.lookupHotkey) === JSON.stringify(settings.translateHotkey) &&
        settings.lookupHotkeyTaps === settings.translateHotkeyTaps) {
      throw new Error("查词和翻译不能使用相同的按键和按键次数。");
    }
    let permission, permissionError = "";
    try {
      if (settings.providerMode === "own" && hasOwnApiProfile(settings)) {
        permission = requestApiHostPermission(settings.apiBaseUrl);
      }
    } catch (error) { permissionError = `API 地址无法申请访问：${error.message}`; }
    if (permission) {
      try { if (!(await permission)) permissionError = "未授予 API 网站访问权限，使用该服务前请重新点击保存或测试连接。"; }
      catch (error) { permissionError = `API 网站权限申请失败：${error.message}`; }
    }
    const result = await send({ type: "WH_SAVE_SETTINGS", settings });
    current = result.settings;
    fillForm(current);
    status(permissionError ? `设置已保存。${permissionError}` : "已保存。已打开的页面将即时生效。", Boolean(permissionError));
  } catch (error) {
    status(error.message || String(error), true);
  }
});

$("test-api").addEventListener("click", async () => {
  const button = $("test-api");
  button.disabled = true;
  status("正在测试连接…");
  try {
    const settings = fromForm();
    if (!settings.model) throw new Error("请先填写模型名称");
    const permission = requestApiHostPermission(settings.apiBaseUrl);
    if (!(await permission)) throw new Error("未授予该 API 网站的访问权限，无法测试连接。");
    const result = await send({ type: "WH_TEST_API", settings });
    status(`连接成功：${result.reply}`);
  } catch (error) {
    status(error.message || String(error), true);
  } finally {
    button.disabled = false;
  }
});

$("reset-prompt").addEventListener("click", async () => {
  if ($("reset-prompt").hidden) return;
  try {
    const result = await send({ type: "WH_GET_DEFAULTS" });
    $("prompt-template").value = result.defaults.promptTemplate;
    $("translation-prompt-template").value = result.defaults.translationPromptTemplate;
  } catch (error) { status(error.message, true); }
});

async function configureResetVisibility() {
  const button = $("reset-prompt");
  button.hidden = true;
  try {
    const self = await chrome.management.getSelf();
    if (self?.installType && self.installType !== "development") button.hidden = false;
  } catch { /* 无法判断安装类型时保持隐藏 */ }
}
configureResetVisibility();

// ---------- 配置交换（备用） ----------
function copyText(text) {
  return navigator.clipboard.writeText(text).catch(() => {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  });
}

async function exportExchange(includeKey) {
  try {
    const settings = fromForm();
    const json = exportProfilesJson(settings, { includeKey });
    $("exchange-json").value = json;
    await copyText(json);
    status(includeKey ? "已导出（含密钥）并复制到剪贴板，请勿外泄。" : "已导出（不含密钥）并复制到剪贴板。");
  } catch (error) { status(error.message || String(error), true); }
}

$("exchange-export-no-key").addEventListener("click", () => exportExchange(false));
$("exchange-export-with-key").addEventListener("click", () => {
  const confirmed = confirm("导出将包含 API 密钥并写入剪贴板。请确认剪贴板安全，且只发送给你信任的接收方。继续？");
  if (confirmed) exportExchange(true);
});

$("exchange-import").addEventListener("click", () => {
  try {
    importedProfiles = parseProfilesJson($("exchange-json").value);
    $("exchange-preview").textContent = `将导入 ${importedProfiles.length} 个配置：` +
      importedProfiles.map((profile, index) => `${index + 1}. ${profile.name}（${profile.apiBaseUrl} · ${profile.model || "未填模型"}${profile.apiKey ? " · 含密钥" : ""}）`).join("；") +
      "。点「应用导入到表单」后仍需点「保存设置」。";
  } catch (error) { status(error.message || String(error), true); }
});

$("exchange-apply").addEventListener("click", () => {
  try {
    if (!importedProfiles.length) {
      const parsed = parseProfilesJson($("exchange-json").value);
      importedProfiles = parsed;
    }
    captureApiProfile();
    const incoming=importedProfiles.map(profile=>({...profile,id:crypto.randomUUID()}));
    ownProfiles.push(...incoming);activeOwnId=incoming[0].id;renderApiProfile();
    const profile = incoming[0];
    $("api-base-url").value = profile.apiBaseUrl;
    $("model").value = profile.model;
    $("api-timeout").value = profile.requestTimeoutSeconds;
    $("api-key").value = profile.apiKey || "";
    $("exchange-preview").textContent = `已填入表单：${profile.name}（${profile.apiBaseUrl} · ${profile.model || "未填模型"}${profile.apiKey ? " · 含密钥" : ""}）。请点击「保存设置」生效。`;
  } catch (error) { status(error.message || String(error), true); }
});

init().catch((error) => status(error.message, true));

async function init() {
  const result = await send({ type: "WH_GET_SETTINGS" });
  current = result.settings;
  fillForm(current);
  const page=(await chrome.storage.local.get('hintOptionsPage')).hintOptionsPage;
  showPage(['services','lookup','prompts'].includes(page)?page:'services');
  status("已加载设置。");
}
