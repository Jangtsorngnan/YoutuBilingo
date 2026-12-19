// Cross-extension AI broker. The paired extension may request a completion but never receives API keys.
const PAIR_KEY = "companionExtensionId";
const EXTENSION_ID = /^[a-p]{32}$/u;

export function validExtensionId(value) {
  return typeof value === "string" && EXTENSION_ID.test(value);
}

export async function getCompanionId(storage) {
  const value = (await storage.get(PAIR_KEY))[PAIR_KEY];
  return validExtensionId(value) ? value : "";
}

export async function setCompanionId(storage, value) {
  const id = String(value || "").trim();
  if (id && !validExtensionId(id)) throw new Error("扩展 ID 应为 32 位 a–p 字母");
  if (id) await storage.set({ [PAIR_KEY]: id });
  else await storage.remove(PAIR_KEY);
  return id;
}

export function createCompanionApi({ storage, loadSettings, request, permissionContains, endpoint }) {
  return async (message, sender) => {
    const paired = await getCompanionId(storage);
    if (!paired || sender?.id !== paired) return { ok: false, error: "未配对的扩展" };
    if (!message || message.protocol !== "youtubilingo-ai-v1") return { ok: false, error: "协议版本不匹配" };
    const settings = await loadSettings();
    if (message.type === "profiles") {
      return { ok: true, profiles: settings.apiProfiles.map(({ id, name, apiBaseUrl, model, thinkingMode }) =>
        ({ id, name, apiBaseUrl, model, thinkingMode:thinkingMode||'default', ready: Boolean(apiBaseUrl?.trim() && model?.trim()) })) };
    }
    if (message.type !== "complete") return { ok: false, error: "未知操作" };
    const taskId = message.taskId;
    const prompt = message.prompt;
    if (typeof taskId !== "string" || !/^[\w-]{1,100}$/u.test(taskId)) return { ok: false, error: "任务 ID 无效" };
    if (typeof prompt !== "string" || !prompt.trim()) return { ok: false, taskId, error: "Prompt 为空" };
    const profile = settings.apiProfiles.find(item => item.id === message.profileId);
    if (!profile) return { ok: false, taskId, error: "API 配置不存在" };
    try {
      const url = new URL(endpoint(profile.apiBaseUrl));
      const origin = `${url.protocol}//${url.hostname}/*`;
      if (!(await permissionContains({ origins: [origin] }))) return { ok: false, taskId, error: "主插件尚未获得此 API 地址的访问权限" };
      const text = await request(prompt, profile);
      return { ok: true, taskId, text, provider: profile.name, completedAt: Date.now() };
    } catch (error) {
      const detail = error?.message || String(error);
      return { ok: false, taskId, error: profile.apiKey ? detail.replaceAll(profile.apiKey, "[已隐藏]") : detail };
    }
  };
}
