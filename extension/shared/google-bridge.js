import { googleTranslateUrl, googleTranslatePage, parseGoogleReply } from "./google-translate.js";
import { browserScope } from "./browser-scope.js";

export function createGoogleBridge(api) {
  const bridges=new Map(["youtube","bilibili","kick","local"].map(site=>[site,createGoogleSceneBridge(browserScope(api,site))]));

  return{handle:message=>(bridges.get(message.site)).handle(message)};
}
function createGoogleSceneBridge(api) {
  let revision = 0;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const isGoogle = url => { try { return new URL(url).origin === "https://translate.google.com"; } catch { return false; } };
  async function tabForTranslation(url) {
    const { googleTranslateTabId } = await api.storage.session.get("googleTranslateTabId");
    const existing = googleTranslateTabId && await api.tabs.get(googleTranslateTabId).catch(() => null);
    if (existing && isGoogle(existing.url)) {
      await api.tabs.update(existing.id, { url });
      return api.tabs.get(existing.id);
    }
    const tab = await api.tabs.create({ url, active: false });
    if (!tab?.id) throw new Error("未能打开谷歌翻译后台页面，请重试");
    await api.storage.session.set({ googleTranslateTabId: tab.id });
    return tab;
  }
  return {
    async handle(message) {
      if (message.type === "GOOGLE_STOP") { revision++; return { ok: true }; }
      if (message.type !== "GOOGLE_TRANSLATE") throw new Error("未知谷歌翻译操作");
      const version = ++revision;
      if (!message.entries?.length || typeof message.text !== "string") throw new Error("谷歌批次内容无效");
      const url = googleTranslateUrl(message.text, message.targetLanguage);
      const tab = await tabForTranslation(url);
      if (version !== revision) return { ok: false, canceled: true };
      let lastError;
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        if (version !== revision) return { ok: false, canceled: true };
        const current = await api.tabs.get(tab.id);
        if (!isGoogle(current.url)) throw new Error("谷歌翻译页面需要处理登录或验证，请切换到浏览器中的谷歌后台标签页查看。");
        // Loading analytics/images must not block reading already-rendered results.
        try {
          const [result] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: googleTranslatePage,
            args: [{ text: message.text, targetLanguage: new URL(url).searchParams.get("tl") }] });
          if (version !== revision) return { ok: false, canceled: true };
          let best;
          const texts = result?.result?.texts || (result?.result?.text ? [result.result.text] : []);
          for (const text of texts) {
            try {
              const mapped = parseGoogleReply(text, message.entries, { allowMissing: true });
              if (!best || mapped.size > best.size) best = mapped;
            } catch (error) { lastError = error; }
          }
          // The page reader has already waited for stable output. Save unambiguous
          // entries even when Google drops a label; the panel retries only the gaps.
          if (best?.size) return { ok: true, translations: [...best] };
          if (texts.length && message.entries.some(entry => entry.protocol === "google-v2")) {
            return { ok: true, translations: [], warning: lastError?.message || "谷歌回复缺少正文编号，将缩小该段重新翻译" };
          }
        } catch (error) {
          if (/permission|cannot access|not allowed|permissions|权限/iu.test(error.message || "")) {
            throw new Error("未获得谷歌翻译网页读取权限，请重新加载扩展并确认新增的谷歌权限。");
          }
          lastError = error;
        }
        await pause(1000);
      }
      throw lastError || new Error("未读取到谷歌译文，可直接重试或打开谷歌翻译检查页面。");
    }
  };
}
