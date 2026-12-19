// Profile preferences for the independent word-hint extension.
import { apiEndpoint as sharedApiEndpoint, requestCompletion as sharedRequestCompletion } from "./api-request.js";
import { thinkingOptions, parseApiExtraBody } from "./hint-thinking.js";
export function apiEndpoint(baseUrl) { return sharedApiEndpoint(baseUrl, { allowQuery: true }); }
export function requestCompletion(prompt, settings, signal, options = {}) {
  const thinking = thinkingOptions(settings).find(item => item.id === settings.thinkingMode)?.parameters || {};
  const extra = parseApiExtraBody(settings.apiExtraBody);
  return sharedRequestCompletion(prompt, { ...settings, thinkingMode: 'default' }, signal, {
    ...options, bodyParameters: { ...thinking, ...extra, ...options.bodyParameters }, allowAnonymous: true, allowQuery: true
  });
}
export { thinkingOptions, thinkingNote, parseApiExtraBody } from "./hint-thinking.js";
const API_FIELDS = ["apiBaseUrl", "apiKey", "model", "requestTimeoutSeconds", "thinkingMode", "apiExtraBody"];
export const DEFAULT_API = { apiBaseUrl: "https://api.deepseek.com", apiKey: "", model: "deepseek-flash", requestTimeoutSeconds: 300, thinkingMode: "default", apiExtraBody: "" };

// Official OpenAI-compatible endpoints; models remain editable.
export const API_PRESETS = [
  {id:'gemini',name:'Gemini',apiBaseUrl:'https://generativelanguage.googleapis.com/v1beta/openai',model:'gemini-3.1-flash-lite',link:'https://aistudio.google.com/api-keys',note:'有免费额度，受地区和配额限制'},
  {id:'glm',name:'智谱 GLM',apiBaseUrl:'https://open.bigmodel.cn/api/paas/v4',model:'glm-4.7-flash',link:'https://open.bigmodel.cn/',note:'Flash 免费模型'},
  {id:'siliconflow',name:'硅基流动',apiBaseUrl:'https://api.siliconflow.cn/v1',model:'Qwen/Qwen2.5-7B-Instruct',link:'https://cloud.siliconflow.cn/account/ak',note:'部分模型免费，以模型广场标价为准'},
  {id:'modelscope',name:'魔搭 ModelScope',apiBaseUrl:'https://api-inference.modelscope.cn/v1',model:'nex-agi/Nex-N2.5-mini',link:'https://modelscope.cn/my/myaccesstoken',note:'模型与额度以魔搭为准'},
  {id:'deepseek',name:'DeepSeek',...DEFAULT_API,link:'https://platform.deepseek.com/api_keys',note:'按量付费'},
];

export function normalizeApiProfiles(input = {}) {
  const used = new Set();
  const source = Array.isArray(input.apiProfiles) ? input.apiProfiles.filter(profile => profile && typeof profile === "object") : [];
  if (!source.length) source.push({ id: "default", name: String(input.apiBaseUrl || DEFAULT_API.apiBaseUrl).includes("deepseek") ? "DeepSeek" : "我的 API",
    ...Object.fromEntries(API_FIELDS.map(field => [field, input[field] ?? DEFAULT_API[field]])) });
  const apiProfiles = source.map((profile, index) => {
    let id = typeof profile.id === "string" && profile.id ? profile.id : `api-${index + 1}`;
    while (used.has(id)) id += "-copy";
    used.add(id);
    return { id, thinkingMode:profile.thinkingMode || "default", name: String(profile.name || `API ${index + 1}`).trim().slice(0, 60) || `API ${index + 1}`,
      ...Object.fromEntries(API_FIELDS.filter(field => field !== "requestTimeoutSeconds" && field !== "thinkingMode").map(field => [field, String(profile[field] ?? "").trim()])),
      requestTimeoutSeconds: Number.isFinite(Number(profile.requestTimeoutSeconds)) && Number(profile.requestTimeoutSeconds) > 0
        ? Math.round(Math.min(900, Math.max(30, Number(profile.requestTimeoutSeconds)))) : 300 };
  });
  const active = apiProfiles.find(profile => profile.id === input.activeApiProfileId) || apiProfiles[0];
  return { apiProfiles, activeApiProfileId: active.id, ...Object.fromEntries(API_FIELDS.map(field => [field, active[field]])) };
}

export function apiPermissionOrigin(baseUrl) {
  const url = new URL(baseUrl);
  if (!/^https?:$/u.test(url.protocol)) throw new Error("API 地址必须是 http 或 https");
  return `${url.protocol}//${url.hostname}/*`;
}

// This must be called directly from the settings page's click handler.
export function requestApiHostPermission(baseUrl) {
  return chrome.permissions.request({ origins: [apiPermissionOrigin(baseUrl)] });
}

// Background work may verify permissions but cannot request them on the user's behalf.
export function hasApiHostPermission(baseUrl) {
  return chrome.permissions.contains({ origins: [apiPermissionOrigin(baseUrl)] });
}


