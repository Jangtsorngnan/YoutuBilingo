// 查询渠道与 API 配置交换。
export const PROVIDER_MODES = ["own", "deepseek", "qwen"];
export const INTEROP_FORMAT = "youtubilingo-ai-profiles";
export const INTEROP_VERSION = 1;
// ---------- 通用任务对象（v1） ----------
export function createTask(kind, prompt, source = {}) {
  return {
    version: 1,
    taskId: crypto.randomUUID(),
    kind,
    prompt,
    source: { ...source },
    createdAt: Date.now()
  };
}

// ---------- 传输方式决策 ----------
export function hasOwnApiProfile(settings) {
  if (!settings.model?.trim()) return false;
  if (settings.apiKey?.trim()) return true;
  const base = String(settings.apiBaseUrl || "").trim().replace(/\/+$/u, "");
  return Boolean(base && base !== "https://api.deepseek.com");
}

export function resolveProvider(settings) {
  return PROVIDER_MODES.includes(settings.providerMode) ? settings.providerMode : "own";
}

// ---------- 手动配置交换（interop JSON） ----------
function validateProfileBaseUrl(apiBaseUrl) {
  let parsed;
  try { parsed = new URL(apiBaseUrl); } catch { throw new Error("API 地址无效"); }
  if (!/^https?:$/u.test(parsed.protocol)) throw new Error("API 地址必须是 http 或 https");
  if (parsed.username || parsed.password || parsed.hash) throw new Error("API 地址不能包含账号或锚点");
}

const clampTimeout = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(900, Math.max(30, Math.round(number))) : 300;
};

export function exportProfilesJson(settings, { includeKey = false } = {}) {
  const active = settings.apiProfiles?.find(profile => profile.id === settings.activeApiProfileId);
  const profile = {
    name: active?.name || "我的 API",
    apiBaseUrl: settings.apiBaseUrl,
    model: settings.model,
    requestTimeoutSeconds: clampTimeout(settings.requestTimeoutSeconds),
    thinkingMode:settings.thinkingMode||'default',
    apiExtraBody:settings.apiExtraBody||''
  };
  if (includeKey && settings.apiKey?.trim()) profile.apiKey = settings.apiKey;
  return JSON.stringify({ format: INTEROP_FORMAT, version: INTEROP_VERSION, profiles: [profile] }, null, 2);
}

export function parseProfilesJson(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("不是有效的 JSON"); }
  if (data?.format !== INTEROP_FORMAT) throw new Error("配置格式不匹配（应为 youtubilingo-ai-profiles）");
  if (data.version !== INTEROP_VERSION) throw new Error(`不支持的配置版本：${data.version}`);
  if (!Array.isArray(data.profiles) || !data.profiles.length) throw new Error("profiles 为空");
  return data.profiles.map((profile, index) => {
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) throw new Error(`第 ${index + 1} 个配置不是对象`);
    const apiBaseUrl = String(profile.apiBaseUrl ?? "").trim();
    const model = String(profile.model ?? "").trim();
    const name = String(profile.name ?? `API ${index + 1}`).trim().slice(0, 60) || `API ${index + 1}`;
    if (!apiBaseUrl) throw new Error(`第 ${index + 1} 个配置缺少 API 地址`);
    validateProfileBaseUrl(apiBaseUrl);
    return {
      name,
      apiBaseUrl,
      model,
      requestTimeoutSeconds: clampTimeout(profile.requestTimeoutSeconds),
      thinkingMode:String(profile.thinkingMode||'default'),
      apiExtraBody:String(profile.apiExtraBody||''),
      apiKey: typeof profile.apiKey === "string" ? profile.apiKey.trim() : ""
    };
  });
}
