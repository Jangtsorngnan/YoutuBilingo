// 划词提示 · 后台（MV3 service worker）
// 职责：持有设置与缓存，构建 Prompt，调用 AI（复用 api-core），向内容脚本推送设置与流式结果；
// 向页面提供查询、配置与朗读。

import { requestCompletion, hasApiHostPermission } from "./shared/api-core.js";
import { extractSentenceContext, hashLookup } from "./shared/sentence-context.js";
import { isLongSelection } from "./shared/word-count.js";
import { resolveTranslationRoute } from "./shared/translation-routing.js";
import { speakWithFallback } from "./shared/speech.js";
import {
  loadLookupSettings, saveLookupSettings, normalizeLookupSettings, buildLookupPrompt, validateLookupPrompt,
  removeKnownLanguageMarkerInstruction, DEFAULT_LOOKUP_SETTINGS
} from "./shared/lookup-settings.js";
import { lookupDictionary } from "./shared/dictionary.js";
import { createTask, resolveProvider } from "./shared/bridge.js";
import { VOCABULARY_KEY, addVocabularyEntry, deleteVocabularyEntry } from "./shared/vocabulary.js";
import {createWebChatBridge} from './shared/deepseek-bridge.js';
import {requestWebChat} from './shared/web-chat-request.js';
import { parseLanguageReply, normalizeLanguage, detectTextLanguage, lookupLanguageName, speechLocale } from './shared/language.js';

const webChats=Object.fromEntries(['deepseek','qwen'].map(provider=>[provider,createWebChatBridge(chrome,provider)]));
chrome.tabs?.onUpdated?.addListener((tabId,change)=>Promise.all(Object.values(webChats).map(bridge=>bridge.remember(tabId,change))).catch(()=>{}));

const CACHE_KEY = "wh:cache";
let vocabularyQueue = Promise.resolve();
async function readVocabulary() {
  const data = await chrome.storage.local.get(VOCABULARY_KEY);
  return Array.isArray(data[VOCABULARY_KEY]) ? data[VOCABULARY_KEY] : [];
}
function updateVocabulary(change) {
  const operation = vocabularyQueue.then(async () => {
    const next = change(await readVocabulary());
    await chrome.storage.local.set({ [VOCABULARY_KEY]: next });
    return next;
  });
  vocabularyQueue = operation.catch(() => {});
  return operation;
}
async function rememberVocabulary({ word, sentence, text, provider }) {
  text = parseLanguageReply(text).text;
  if (!String(text ?? "").trim()) return;
  try {
    await updateVocabulary(entries => addVocabularyEntry(entries, { word, sentence, explanation: text, provider }));
  } catch { /* 生词本写入失败不阻断查词结果 */ }
}

// ---------- 结果缓存（词+句+Prompt+模型哈希，LRU 上限） ----------
let cacheMemory = null;
async function readCache() {
  if (cacheMemory) return cacheMemory;
  const data = await chrome.storage.local.get(CACHE_KEY);
  const raw = data[CACHE_KEY];
  cacheMemory = { entries: raw?.entries && typeof raw.entries === "object" ? raw.entries : {}, order: Array.isArray(raw?.order) ? raw.order : [] };
  return cacheMemory;
}
async function writeCache() {
  if (!cacheMemory) return;
  await chrome.storage.local.set({ [CACHE_KEY]: cacheMemory });
}
async function getCached(hash) {
  const cache = await readCache();
  if (cache.entries[hash]) return cache.entries[hash].result;
  return null;
}
async function putCache(hash, result, max) {
  if (max === 0) return;
  const cache = await readCache();
  cache.entries[hash] = { result, at: Date.now() };
  cache.order = cache.order.filter(item => item !== hash);
  cache.order.push(hash);
  while (cache.order.length > max) {
    const oldest = cache.order.shift();
    delete cache.entries[oldest];
  }
  cacheMemory = cache;
  await writeCache();
}

function configForContent(settings) {
  return Object.fromEntries([
    "lookupHotkeyEnabled", "lookupHotkey", "lookupHotkeyTaps", "translateHotkeyEnabled", "translateHotkey", "translateHotkeyTaps",
    "lookupSelectionButton", "translateSelectionButton", "lookupDoubleClick", "lookupAutoSelect", "translateAutoSelect",
    "ctrlHoldToSpeak", "windowTheme", "rememberPosition", "startPinned"
  ].map(key => [key, settings[key]]));
}

// ---------- 查词请求（端口协议：content → background → content） ----------
// 传输层只接收 prompt 与任务标识，返回 { taskId, text, provider, completedAt } / { taskId, error }；
// 调用方核对 taskId，只把回复应用到当前任务。
function handleLookupPort(port, authorized = Promise.resolve(true)) {
  if (port.name !== "wh-lookup") return;
  let current = null;   // { taskId, word, sentence, controller }
  const controllers = new Set();
  let disconnected = false;
  const post = message => {
    if (disconnected) return;
    if (message.type === "chunk" || message.type === "done") {
      const result = parseLanguageReply(message.text, { streaming: message.type === "chunk" });
      message = { ...message, text: result.text, language: result.language };
    }
    try { port.postMessage(message); } catch { disconnected = true; }
  };
  port.onDisconnect.addListener(() => {
    disconnected = true;
    for (const controller of controllers) controller.abort();
    controllers.clear();
  });

  port.onMessage.addListener(async (message) => {
    if (!await authorized) { port.disconnect(); return; }
    if (message?.type === "hello") {
      const settings = await loadLookupSettings();
      post({ type: "config", config: configForContent(settings) });
      return;
    }
    if (message?.type !== "lookup") return;
    current?.controller.abort();
    for (const previous of controllers) previous.abort();
    let requestTaskId;
    const controller = new AbortController();
    controllers.add(controller);
    try {
      const settings = await loadLookupSettings();
      let word = String(message.text ?? "").replace(/\s+/gu, " ").trim();
      if (!word) throw new Error("没有选中任何文字");
      const context = extractSentenceContext(message.textWindow, message.startOffset, message.endOffset, {
        maxSentenceChars: settings.maxSentenceChars,
        maxContextChars: settings.maxContextChars,
        includeBeforeAfter: settings.includeBeforeAfter
      });
      const translating = message.action === "translate" || message.targetLanguage === "中文" ||
        (settings.translateLongSelection && !message.translateSentence && isLongSelection(word));
      if (settings.dictionaryMode && !translating) {
        if (controller.signal.aborted || disconnected) return;
        requestTaskId = crypto.randomUUID();
        const info = {taskId:requestTaskId, word, dictionary:true};
        current = {...info, controller};
        post({...info, type:"start"});
        const key = hashLookup(word, "", "", "dictionary:en:collins1");
        const cached = settings.cacheMax ? await getCached(key) : null;
        const result = cached || await lookupDictionary(word, controller.signal);
        const {text, provider} = result;
        info.provider = provider;
        if (controller.signal.aborted || disconnected) return;
        if (!cached && settings.cacheMax && provider === "柯林斯") {
          await putCache(key, result, settings.cacheMax).catch(() => {});
        }
        await rememberVocabulary({...info, sentence:context.sentence, text});
        if (!controller.signal.aborted && !disconnected) post({...info, type:"done", text, cached:Boolean(cached)});
        return;
      }
      if (translating && message.translateSentence) word = context.sentence;
      const template = translating ? settings.translationPromptTemplate : settings.promptTemplate;
      const needsLanguage = translating || /\{(?:source_language|lookup_language)\}/u.test(template) || /\{target_language\}/u.test(template);
      const language = needsLanguage ? await detectTextLanguage(word, context.sentence) : "";
      if (controller.signal.aborted || disconnected) return;
      const languageName = ({en:"英语",ja:"日语",ko:"韩语",zh:"中文"})[language.split("-")[0]] || language;
      const route = translating ? resolveTranslationRoute(language, settings.translationLanguage, settings.sameLanguageTargets) : null;
      let prompt = buildLookupPrompt(template, {
        word,
        sentence: context.sentence,
        before: context.before || "无",
        after: context.after || "无",
        context: (settings.context || "").trim() || "无",
        source_language: languageName || message.sourceLanguage || "自动识别",
        lookup_language: lookupLanguageName(language),
        translation_language: route?.language || settings.translationLanguage,
        translation_format: route?.format || "",
        target_language: translating ? route.language : lookupLanguageName(language),
        includeBeforeAfter: settings.includeBeforeAfter
      });
      validateLookupPrompt(template);
      if (route?.format && !/\{translation_format\}/u.test(template)) prompt += `\n\n${route.format}`;

      const task = createTask("word-lookup", prompt, { text: word, sentence: context.sentence });
      requestTaskId=task.taskId;
      const activeProvider = resolveProvider(settings);
      current = { taskId: task.taskId, word, sentence: context.sentence, controller };

      post({ type: "start", taskId: task.taskId, word, sentence: context.sentence, provider: activeProvider });
      const seed = activeProvider === "deepseek" || activeProvider === "qwen"
        ? `web:${activeProvider}:thinking-off`
        : `own:${settings.apiBaseUrl}:${settings.model}:${settings.apiKey}:${settings.thinkingMode}:${settings.apiExtraBody || ''}`;
      const key = hashLookup(word, context.sentence, prompt, seed);
      const cached = settings.cacheMax === 0 ? null : await getCached(key);
      if (cached) {
        if (controller.signal.aborted || disconnected) return;
        await rememberVocabulary({ word, sentence: context.sentence, text: cached });
        post({ type: "done", taskId: task.taskId, text: cached, word, sentence: context.sentence, provider: "缓存", cached: true });
        if (current?.taskId === task.taskId) current = null;
        return;
      }

      const runOwn = async () => {
        let accumulated = "";
        const result = await requestCompletion(prompt, settings, controller.signal, {
          onChunk: (chunk) => {
            if (!chunk.contentDelta) {
              if (chunk.reasoningDelta) post({ type: "reasoning", taskId: task.taskId });
              return;
            }
            accumulated += chunk.contentDelta;
            post({ type: "chunk", taskId: task.taskId, text: accumulated });
          }
        });
        const final = result && accumulated !== result ? result : accumulated;
        return { text: final, providerName: settings.model };
      };
      const outcome = activeProvider === "deepseek" || activeProvider === "qwen"
        ? {text:await requestWebChat(webChats[activeProvider], {...task, provider:activeProvider, signal:controller.signal, timeoutSeconds:settings.requestTimeoutSeconds}), providerName:activeProvider === "qwen" ? "千问网页" : "DeepSeek 网页"}
        : await runOwn();
      if (controller.signal.aborted || disconnected) return;
      if (!parseLanguageReply(outcome.text).text.trim()) throw new Error("模型没有返回正文，请重试");
      try { await putCache(key, outcome.text, settings.cacheMax); }
      catch { /* 缓存故障不应丢掉已经完成的查词结果 */ }
      await rememberVocabulary({ word, sentence: context.sentence, text: outcome.text, provider: outcome.providerName });
      post({ type: "done", taskId: task.taskId, text: outcome.text, word, sentence: context.sentence, provider: outcome.providerName, cached: false });
      if(current?.taskId===task.taskId)current = null;
    } catch (error) {
      if(!controller.signal.aborted&&!disconnected)post({ type: "error", taskId: requestTaskId, message: error?.message || String(error), code: error?.code });
    } finally {
      controllers.delete(controller);
    }
  });
}

let speechVersion = 0, currentSpeechId = "", activeSpeech = null;
const cancelledSpeechIds = new Set();

async function speakSelection(message, preview = false) {
  const text = String(message.text || "").trim();
  if (!text) throw new Error("没有可朗读的内容");
  const speechId = String(message.speechId || "");
  if (speechId && cancelledSpeechIds.delete(speechId)) return {ok:true};
  const version = ++speechVersion;
  currentSpeechId = speechId;
  activeSpeech?.abort();
  const controller = new AbortController();
  activeSpeech = controller;
  try {
    const settings = await loadLookupSettings();
    const sentence = message.textWindow ? extractSentenceContext(message.textWindow, message.startOffset, message.endOffset, {includeBeforeAfter:false}).sentence : "";
    const language = normalizeLanguage(message.language) || await detectTextLanguage(text, sentence);
    const base = language.split("-")[0];
    let preferredVoice = null;
    try {
      preferredVoice = preview ? (message.voice || null) : JSON.parse(settings.speechVoices[base] || settings.speechVoice || "null");
    } catch { /* 设置中的声音失效时交由浏览器选择 */ }
    if (version !== speechVersion || controller.signal.aborted) return {ok:true};
    const previewRate = Number(message.rate);
    const rate = preview && Number.isFinite(previewRate) && previewRate >= 0.1 && previewRate <= 10 ? previewRate : settings.speechRate;
    return await speakWithFallback({tts:chrome.tts, text, language:speechLocale(language), rate, preferredVoice, signal:controller.signal});
  } finally {
    if (activeSpeech === controller) activeSpeech = null;
  }
}

async function stopSpeech(message) {
  const speechId = String(message.speechId || "");
  if (speechId && speechId !== currentSpeechId) {
    cancelledSpeechIds.add(speechId);
    if (cancelledSpeechIds.size > 100) cancelledSpeechIds.delete(cancelledSpeechIds.values().next().value);
    return {ok:true};
  }
  ++speechVersion;
  currentSpeechId = "";
  activeSpeech?.abort();
  activeSpeech = null;
  await chrome.tts.stop();
  return {ok:true};
}

// ---------- 设置页消息 ----------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if(message?.type==='WH_SPEAK' || message?.type==='WH_PREVIEW_SPEECH'){
    speakSelection(message, message.type === 'WH_PREVIEW_SPEECH').then(sendResponse,error=>sendResponse({ok:false,error:error.message}));return true;
  }
  if(message?.type==='WH_STOP_SPEAK'){
    stopSpeech(message).then(sendResponse,error=>sendResponse({ok:false,error:error.message}));return true;
  }
  if (message?.type === "WH_VOCAB_LIST") {
    vocabularyQueue.then(readVocabulary).then(entries => sendResponse({ ok: true, entries }),
      error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "WH_VOCAB_DELETE") {
    updateVocabulary(entries => deleteVocabularyEntry(entries, String(message.id ?? "")))
      .then(entries => sendResponse({ ok: true, entries }), error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "WH_VOCAB_CLEAR") {
    updateVocabulary(() => [])
      .then(() => sendResponse({ ok: true }), error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "WH_GET_SETTINGS") {
    loadLookupSettings().then(settings => sendResponse({ ok: true, settings }), error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "WH_SAVE_SETTINGS") {
    Promise.resolve().then(async () => {
      const saved = await saveLookupSettings(message.settings);
      return { ok: true, settings: saved };
    }).then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "WH_TEST_API") {
    Promise.resolve().then(async () => {
      const settings = normalizeLookupSettings(message.settings); // 测试不修改用户已保存的 Prompt 和设置
      if (!(await hasApiHostPermission(settings.apiBaseUrl))) throw new Error("未授予该 API 网站的访问权限，请在设置页重新点击测试连接");
      const result = await requestCompletion("请只回复：连接成功", settings, undefined);
      return { ok: true, reply: result.slice(0, 120) };
    }).then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "WH_GET_DEFAULTS") {
    sendResponse({ ok: true, defaults: { ...DEFAULT_LOOKUP_SETTINGS, apiKey: "" } });
    return false;
  }
});

// 设置变化后，向已打开的页面推送最新配置
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[Object.keys(changes)[0]]) return;
  if (!("wh:settings" in changes)) return;
  loadLookupSettings().then(async settings => {
    const config = configForContent(settings);
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id) continue;
      try { await chrome.tabs.sendMessage(tab.id, { type: "wh:config", config }); } catch { /* 未注入的页面 */ }
    }
  }).catch(() => {});
});

// 读取时完成一次提示词升级；保留旧版语言标记的专项清理。
chrome.runtime.onInstalled.addListener(async (details) => {
  const settings = await loadLookupSettings();
  if (details.reason === "update" && details.previousVersion === "0.1.39") {
    settings.promptTemplate = removeKnownLanguageMarkerInstruction(settings.promptTemplate);
    settings.translationPromptTemplate = removeKnownLanguageMarkerInstruction(settings.translationPromptTemplate);
    await saveLookupSettings(settings);
  }
});

chrome.runtime.onConnect.addListener(handleLookupPort);
chrome.runtime.onConnectExternal.addListener(port => {
  handleLookupPort(port, loadLookupSettings().then(settings => Boolean(settings.mainExtensionId) && port.sender?.id === settings.mainExtensionId));
});
chrome.runtime.onMessageExternal.addListener((message,sender,reply)=>{
  if(!['wh:config','WH_SPEAK','WH_STOP_SPEAK'].includes(message?.type))return;
  loadLookupSettings().then(async settings=>{
    if(!settings.mainExtensionId||sender.id!==settings.mainExtensionId)return {error:'未配对的扩展'};
    if(message.type==='WH_SPEAK')return speakSelection(message);
    if(message.type==='WH_STOP_SPEAK')return stopSpeech(message);
    return {config:configForContent(settings)};
  }).then(reply,error=>reply({ok:false,error:error.message}));
  return true;
});
