import { createDeepseekBridge, createWebChatBridge } from "./shared/deepseek-bridge.js";
import { createChatGPTBridge } from "./shared/chatgpt.js";
import { createGoogleBridge } from "./shared/google-bridge.js";
import { handlePagePreferences } from "./shared/page-preferences.js";
import { createAdClickBridge } from "./shared/ad-click.js";
import { createCompanionApi } from "./shared/companion-api.js";
import { loadSettings, apiEndpoint } from "./shared/settings.js";
import { requestTranslation } from "./shared/translator.js";
import { readRecords, removeRecord } from "./shared/record-storage.js";
import { clearHistoricalRecords } from "./shared/history.js";
import { clearRequestedHistory } from "./shared/online-history.js";

const deepseek = createDeepseekBridge(chrome);
const qwen = createWebChatBridge(chrome, "qwen");
const gemini = createWebChatBridge(chrome, "gemini");
const chatgpt = createChatGPTBridge(chrome);
const google = createGoogleBridge(chrome);
const trustedAdClick = createAdClickBridge(chrome);
const companionApi = createCompanionApi({ storage: chrome.storage.local, loadSettings,
  request: requestTranslation, permissionContains: details => chrome.permissions.contains(details), endpoint: apiEndpoint });
chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  companionApi(message, sender).then(sendResponse, error => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});
chrome.tabs.onUpdated.addListener((tabId, change) => Promise.all([deepseek.remember(tabId, change), qwen.remember(tabId, change), gemini.remember(tabId, change), chatgpt.remember(tabId, change)]).catch(() => {}));

async function initializeStorage(details) {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  // The history manager enumerates records directly; this old eviction index is unused.
  await chrome.storage.local.remove("cacheIndex");
  await clearRequestedHistory(chrome, details, { get: readRecords, remove: removeRecord }, async () => {
    // This opt-in file is deliberately excluded from the release whitelist.
    const response = await fetch(chrome.runtime.getURL("cleanup.local.json")).catch(() => null);
    return response?.ok ? response.json() : null;
  });
  // Migrate legacy layout/version records once, outside the playback path.
  if (details?.reason === "update" && !(await chrome.storage.local.get("legacyLayoutsMigrated")).legacyLayoutsMigrated) {
    await clearHistoricalRecords();
    await chrome.storage.local.set({legacyLayoutsMigrated:true});
  }
}
chrome.runtime.onInstalled.addListener(initializeStorage);
chrome.runtime.onStartup.addListener(initializeStorage);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "YOUTUBE_TRUSTED_AD_CLICK") {
    trustedAdClick(sender).then(sendResponse, () => sendResponse({ok:false,reason:"browser-input-failed"}));
    return true;
  }
  if (["PAGE_PREFERENCES_GET", "PAGE_PREFERENCES_SET"].includes(message.type)) {
    handlePagePreferences(chrome, message, sender).then(sendResponse,
      error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === "GET_EMBEDDED_TAB") sendResponse({ tabId: sender.tab?.id ?? null });
  if (message.type === "CHATGPT_SEND" || message.type === "CHATGPT_OPEN") {
    if (sender.url?.split(/[?#]/u)[0] !== chrome.runtime.getURL("sidepanel.html")) {
      sendResponse({ok:false,error:"请从字幕面板操作 ChatGPT"});
      return;
    }
    chatgpt.handle(message).then(sendResponse,error=>sendResponse({ok:false,error:error.message}));
    return true;
  }
  if (message.type?.startsWith("GOOGLE_")) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(""))) {
      sendResponse({ ok: false, error: "请从插件翻译页操作谷歌翻译" });
      return;
    }
    google.handle(message).then(sendResponse, error => sendResponse({ ok: false, error: error.message || String(error) }));
    return true;
  }
  if (message.type?.startsWith("DEEPSEEK_") || message.type?.startsWith("QWEN_") || message.type?.startsWith("GEMINI_")) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(""))) {
      sendResponse({ ok: false, error: "请从插件翻译页操作网页翻译" });
      return;
    }
    (message.type.startsWith("GEMINI_") ? gemini : message.type.startsWith("QWEN_") ? qwen : deepseek).handle(message).then(sendResponse, (error) => sendResponse({ ok: false, error: error.message || String(error) }));
    return true;
  }
});
