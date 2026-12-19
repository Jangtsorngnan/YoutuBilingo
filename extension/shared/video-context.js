function contextText(value) { return String(value ?? "").trim(); }

export function normalizeVideoContext(input = {}) {
  input = input && typeof input === "object" ? input : {};
  let videoUrl = "";
  try {
    const url = new URL(input.videoUrl || input.url);
    if (/^https?:$/u.test(url.protocol)) {
      url.username = ""; url.password = ""; url.hash = "";
      for (const key of [...url.searchParams.keys()]) if (/key|token|secret|auth|password/iu.test(key)) url.searchParams.delete(key);
      videoUrl = url.href;
    }
  } catch { /* Offline projects need no remote URL. */ }
  const result = { videoTitle: contextText(input.videoTitle), videoUrl, videoId: contextText(input.videoId),
    site: ["youtube", "bilibili", "kick", "local"].includes(input.site) ? input.site : "local",
    sourceLanguage: contextText(input.sourceLanguage), targetLanguage: contextText(input.targetLanguage),
    sourceName: contextText(input.sourceName), background: contextText(input.background), mediaName: contextText(input.mediaName) };
  for (const key of ["duration", "videoWidth", "videoHeight"]) if (typeof input[key] === "number" && Number.isFinite(input[key]) && input[key] >= 0) result[key] = input[key];
  return result;
}

export function videoContextPrompt(settings) {
  const environment = normalizeVideoContext(settings.videoContext);
  const context=contextText(settings.context);
  return [context, environment.videoTitle && environment.videoTitle!==context ? `视频标题：${environment.videoTitle}` : "",
    environment.background && environment.background!==context && environment.background!==environment.videoTitle ? `本视频背景／术语：${environment.background}` : ""].filter(Boolean).join("\n") || "无";
}

export function normalizeTranslationInvocation(input) {
  if (!input || !["api", "deepseek", "qwen", "gemini", "chatgpt", "manual", "google"].includes(input.provider)) return null;
  const result = { provider: input.provider, providerName: contextText(input.providerName), model: contextText(input.model),
    videoContext: normalizeVideoContext(input.videoContext), sharedContext: contextText(input.sharedContext),
    batchScope: input.batchScope === "private" ? "private" : "public", promptScope: input.promptScope === "private" ? "private" : "public" };
  for (const key of ["startedAt", "batchSize", "contextBefore", "contextAfter", "cueCount"]) if (typeof input[key] === "number" && Number.isFinite(input[key]) && input[key] >= 0) result[key] = input[key];
  return result;
}

export function makeTranslationInvocation(provider, settings, videoContext, cueCount = 0) {
  const profile = settings.apiProfiles?.find(profile => profile.id === settings.activeApiProfileId);
  return normalizeTranslationInvocation({ provider, providerName: provider === "api" ? profile?.name || "API" : { deepseek: "DeepSeek 网页", qwen: "千问网页", gemini: "Gemini 网页", chatgpt: "ChatGPT 网页", manual: "手动网页", google: "谷歌翻译" }[provider],
    model: provider === "api" ? settings.model : "", startedAt: Date.now(), videoContext,
    sharedContext: provider === "google" ? "" : settings.context, batchSize: provider === "google" ? 25 : settings.batchSize,
    contextBefore: settings.contextBefore, contextAfter: settings.contextAfter, cueCount,
    batchScope: provider === "api" && profile?.independentTranslation ? "private" : "public",
    promptScope: provider === "api" && profile?.independentPrompt ? "private" : "public" });
}

export function translationInvocationSummary(input) {
  const invocation = normalizeTranslationInvocation(input);
  if (!invocation) return "尚无提交记录";
  const at = invocation.startedAt ? new Date(invocation.startedAt).toLocaleString() : "";
  return [at, invocation.providerName, invocation.model, `本次 ${invocation.cueCount || 0} 条`, `${invocation.batchSize || 0} 条／批`,
    `上下文 ${invocation.contextBefore || 0}／${invocation.contextAfter || 0}`, invocation.provider === "google" ? "独立分批" :
      `${invocation.batchScope === "private" ? "独立" : "公共"}分批 · ${invocation.promptScope === "private" ? "独立" : "公共"} Prompt`].filter(Boolean).join(" · ");
}
