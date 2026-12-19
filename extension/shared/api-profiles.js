import { TASK_RULES } from "./workflow.js";
const API_FIELDS = ["apiBaseUrl", "apiKey", "model", "requestTimeoutSeconds", "thinkingMode"];
export const DEFAULT_API = { apiBaseUrl: "https://api.deepseek.com", apiKey: "", model: "deepseek-flash", requestTimeoutSeconds: 300, thinkingMode: "default" };

export function normalizeApiProfiles(input = {}) {
  const used = new Set();
  const source = Array.isArray(input.apiProfiles) ? input.apiProfiles.filter(profile => profile && typeof profile === "object") : [];
  if (!source.length) source.push({ id: "default", name: String(input.apiBaseUrl || DEFAULT_API.apiBaseUrl).includes("deepseek") ? "DeepSeek" : "我的 API",
    ...Object.fromEntries(API_FIELDS.map(field => [field, input[field] ?? DEFAULT_API[field]])) });
  const apiProfiles = source.map((profile, index) => {
    let id = typeof profile.id === "string" && profile.id ? profile.id : `api-${index + 1}`;
    while (used.has(id)) id += "-copy";
    used.add(id);
    return { id, name: String(profile.name || `API ${index + 1}`).trim() || `API ${index + 1}`,
      ...Object.fromEntries(API_FIELDS.filter(field => field !== "requestTimeoutSeconds"&&field !== "thinkingMode").map(field => [field, String(profile[field] ?? "").trim()])),
      requestTimeoutSeconds: Number.isFinite(Number(profile.requestTimeoutSeconds)) && Number(profile.requestTimeoutSeconds) > 0
        ? Number(profile.requestTimeoutSeconds) : 300,
      thinkingMode:profile.thinkingMode||"default",
      independentTranslation: profile.independentTranslation === true, independentPrompt: profile.independentPrompt === true,
      translationSettings: Object.fromEntries(["batchSize","contextBefore","contextAfter","context","workflowTranslation"].filter(key=>profile.translationSettings?.[key]!==undefined).map(key=>[key,profile.translationSettings[key]])) };
  });
  const active = apiProfiles.find(profile => profile.id === input.activeApiProfileId) || apiProfiles[0];
  return { apiProfiles, activeApiProfileId: active.id, ...Object.fromEntries(API_FIELDS.map(field => [field, active[field]])) };
}

export function selectApiProfile(settings, id) {
  if (!settings.apiProfiles.some(profile => profile.id === id)) throw new Error("API 配置不存在，请重新选择");
  return { ...settings, ...normalizeApiProfiles({ ...settings, activeApiProfileId: id }) };
}

export function updateApiProfile(settings, id, changes) {
  if (!settings.apiProfiles.some(profile => profile.id === id)) throw new Error("API 配置不存在");
  const fields = Object.fromEntries([...API_FIELDS, "name", "independentTranslation", "independentPrompt", "translationSettings"].filter(field => field in changes).map(field => [field, changes[field]]));
  return { ...settings, ...normalizeApiProfiles({ ...settings,
    apiProfiles: settings.apiProfiles.map(profile => profile.id === id ? { ...profile, ...fields } : profile) }) };
}

export function addApiProfile(settings, preset) {
  const profile = { id: crypto.randomUUID(), name: "新 API", apiBaseUrl: "", apiKey: "", model: "" };
  if (preset === "openai") Object.assign(profile, {
    name:"OpenAI", apiBaseUrl:"https://api.openai.com/v1", model:"gpt-4.1-mini"
  });
  return selectApiProfile({ ...settings, apiProfiles: [...settings.apiProfiles, profile] }, profile.id);
}

export function removeApiProfile(settings, id) {
  if (settings.apiProfiles.length < 2) throw new Error("至少保留一个 API 配置");
  return { ...settings, ...normalizeApiProfiles({ ...settings, apiProfiles: settings.apiProfiles.filter(profile => profile.id !== id) }) };
}

export async function ensureApiHostPermission(baseUrl) {
  const url = new URL(baseUrl);
  const origin = `${url.protocol}//${url.hostname}/*`;
  if (origin === "https://api.deepseek.com/*") return true;
  if (await chrome.permissions.contains({ origins: [origin] })) return true;
  return chrome.permissions.request({ origins: [origin] });
}

export function resolveApiTranslationSettings(settings) {
  const profile = settings.apiProfiles?.find(item => item.id === settings.activeApiProfileId);
  const values = profile?.translationSettings || {};
  const resolved = { ...settings,promptTemplate:settings.workflowPrompts?.translation??TASK_RULES.translation };
  if (profile?.independentTranslation) {
    for (const key of ["batchSize", "contextBefore", "contextAfter"]) {
      const value = Number(values[key]), minimum = key === "batchSize" ? 1 : 0;
      if (Number.isSafeInteger(value) && value >= minimum) resolved[key] = value;
    }
    if (typeof values.context === "string") resolved.context = values.context;
  }
  if (profile?.independentPrompt && (settings.workflowPrompts)) { resolved.promptTemplate = values.workflowTranslation ?? TASK_RULES.translation; resolved.independentTaskPrompt = true; }
  return resolved;
}
