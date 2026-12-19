// Generated from extension/shared/deepseek-bridge.js; edit the shared source.
import { deepseekPage } from "./deepseek-page.js";
import { geminiPage } from "./gemini-page.js";
import { browserScope } from "./browser-scope.js";

const HOME = "https://chat.deepseek.com/";
export function deepseekChatUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === "https://chat.deepseek.com" && !url.username && !url.password &&
      (url.pathname === "/" || /^\/a\/chat\/s\/[\w-]+\/?$/u.test(url.pathname)) ? url.href : null;
  } catch { return null; }
}

export function qwenChatUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === "https://chat.qwen.ai" && !url.username && !url.password &&
      (url.pathname === "/" || /^\/c\/[\w-]+\/?$/u.test(url.pathname)) ? url.href : null;
  } catch { return null; }
}

export function geminiChatUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === "https://gemini.google.com" && !url.username && !url.password && /^\/(?:u\/\d+\/)?app(?:\/[\w-]+)?\/?$/u.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

export function createDeepseekBridge(api) { return createWebChatBridge(api, "deepseek"); }
export function createWebChatBridge(api, provider = "deepseek") {
  if (!["deepseek", "qwen", "gemini"].includes(provider)) throw new Error("未知网页翻译服务");
  const bridges=new Map();

  return{handle:message=>{
    if(!["youtube","bilibili","kick","local","hint"].includes(message.site))throw new Error("缺少站点信息");
    if(!bridges.has(message.site)) bridges.set(message.site,createDeepseekSceneBridge(browserScope(api,message.site), provider));
    return bridges.get(message.site).handle(message);
  },remember:async(tabId,change)=>{await Promise.all([...bridges.values()].map(bridge=>bridge.remember(tabId,change)));}};
}
function createDeepseekSceneBridge(api, provider) {
  const name = provider === "gemini" ? "Gemini" : provider === "qwen" ? "千问" : "DeepSeek";
  const home = provider === "gemini" ? "https://gemini.google.com/app" : provider === "qwen" ? "https://chat.qwen.ai/" : HOME;
  const chatUrl = provider === "gemini" ? geminiChatUrl : provider === "qwen" ? qwenChatUrl : deepseekChatUrl;
  const page = provider === "gemini" ? geminiPage : deepseekPage;
  const jobKey = `${provider}Job`, modeKey = `${provider}Mode`;
  const chatKeys=task=>{
    const prefix=provider+(task==='segmentation'?'Repair':task==='lookup'?'Lookup':'');
    return {tabKey:`${prefix}TabId`,urlKey:`${prefix}SessionUrl`};
  };
  let revision = 0, sending = false;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const getJob = async () => (await api.storage.local.get(jobKey))[jobKey];
  async function managedTab(newChat = false, task) {
    const {tabKey,urlKey}=chatKeys(task);
    const deepseekTabId = (await api.storage.session.get(tabKey))[tabKey];
    if (!newChat && deepseekTabId) {
      const existing = await api.tabs.get(deepseekTabId).catch(() => null);
      if (existing && chatUrl(existing.url)) return existing;
    }
    const deepseekSessionUrl = (await api.storage.local.get(urlKey))[urlKey];
    const tab = await api.tabs.create({ active: false, url: newChat ? home : chatUrl(deepseekSessionUrl) || home });
    await api.storage.session.set({ [tabKey]: tab.id });
    // A newly requested conversation must also replace the previously saved URL.
    await api.storage.local.set({ [urlKey]: tab.url || (newChat ? home : deepseekSessionUrl) || home });
    return tab;
  }
  async function runPage(tabId, action, payload) {
    let tab;
    try {
      for (let i = 0; i < 60; i++) {
        tab = await api.tabs.get(tabId);
        if (tab.status === "complete") break;
        await pause(250);
      }
      if (!tab || !chatUrl(tab.url)) throw new Error(`请打开 ${name} 完成登录，再提交批次。`);
      if (tab.status !== "complete") throw new Error(`${name} 页面加载较慢，请稍后重试。`);
    } catch (error) {
      if (action === "send") return { ok: false, attempted: false, error: error.message || String(error) };
      throw error;
    }
    if (payload.id && (await getJob())?.id !== payload.id) return { ok: false, canceled: true, error: "操作已停止" };
    const results = await api.scripting.executeScript({ target: { tabId }, func: page, args: [action, payload, provider] });
    if (!results?.[0]?.result) throw new Error(`无法读取 ${name} 页面，请打开聊天检查。`);
    return results[0].result;
  }
  async function cancelJob(job) {
    if (!job) return;
    if ((await getJob())?.id !== job.id) return;
    // Stop an in-flight editor wait as well as reply polling; never stop webpage generation.
    await api.storage.local.remove(jobKey);
    const tab = await api.tabs.get(job.tabId).catch(() => null);
    if (!tab || !chatUrl(tab.url)) return;
    await api.scripting.executeScript({ target: { tabId: job.tabId }, func: page,
      args: ["cancel", { id: job.id }, provider] }).catch(() => {});
  }
  const handler = {
    async remember(tabId, change) {
      if (!chatUrl(change.url)) return;
      for(const task of ['processing','segmentation','lookup']){
        const {tabKey,urlKey}=chatKeys(task);
        const saved = await api.storage.session.get(tabKey);
        if (saved[tabKey] === tabId) await api.storage.local.set({ [urlKey]: change.url });
      }
    },
    async handle(message) {
      const prefix = provider === "gemini" ? "GEMINI_" : provider === "qwen" ? "QWEN_" : "DEEPSEEK_";
      if (!message.type?.startsWith(prefix)) throw new Error("网页翻译服务不匹配");
      message = { ...message, type: message.type.replace(prefix, "DEEPSEEK_") };
      if (message.type === "DEEPSEEK_STATUS") return { ok: true, job: await getJob() || null };
      if (message.type === "DEEPSEEK_OPEN") {
        const tab = await managedTab(false,message.task);
        await api.tabs.update(tab.id, { active: true });
        await api.windows.update(tab.windowId, { focused: true });
        return { ok: true };
      }
      if (message.type === "DEEPSEEK_RELEASE") {
        const job = await getJob();
        if (message.id && job && job.id !== message.id) return { ok: true };
        revision++;
        await cancelJob(job);
        return { ok: true };
      }
      if (message.type === "DEEPSEEK_READ") {
        const readRevision = revision;
        let job = await getJob();
        if (!job) {
          if (!(message.task==='segmentation'?/^VCS-[0-9a-f]{8}-B\d+$/iu:/^VCT-[0-9a-f]{8}-B\d+of\d+$/iu).test(message.marker || "")) throw new Error("请先读取字幕并选择批次");
          const tab = await managedTab(false,message.task);
          if (readRevision !== revision) return { ok: false, canceled: true, error: "操作已停止" };
          job = { id: crypto.randomUUID(), tabId: tab.id, marker: message.marker,
            task:message.task,sourceKey:message.sourceKey,planKey: message.planKey, positions: message.positions, lineNumbers: message.lineNumbers,
            expectedArea:message.expectedArea,
            createdAt: Date.now(), status: "watching" };
          await api.storage.local.set({ [jobKey]: job });
        }
        const result = await runPage(job.tabId, "read", {
          id: job.id, marker: job.marker, beforeReplies: job.beforeReplies || [],
          expectedArea:job.expectedArea || message.expectedArea,followup:Boolean(job.followup)
        });
        if ((await getJob())?.id !== job.id) return { ok: false, canceled: true, error: "操作已停止" };
        return { ...result, job };
      }
      if (message.type !== "DEEPSEEK_SEND") throw new Error(`未知 ${name} 操作`);
      const oldJob=await getJob(),followup=Boolean(message.followupJobId);
      if (followup && (!oldJob || oldJob.id!==message.followupJobId || oldJob.marker!==message.marker || oldJob.task==='segmentation'))
        return {ok:false,attempted:false,error:'原网页翻译任务已变化，无法继续该聊天。'};
      if (typeof message.prompt !== "string" || !message.prompt.trim() || (!followup && !message.prompt.includes(message.marker)) ||
          !(message.task==='segmentation'?/^VCS-[0-9a-f]{8}-B\d+$/iu:/^VCT-[0-9a-f]{8}-B\d+of\d+$/iu).test(message.marker || "")) throw new Error("批次信息无效");
      const currentRevision = ++revision;
      let tab;
      if(followup){
        tab=await api.tabs.get(oldJob.tabId).catch(()=>null);
        if(!tab || !chatUrl(tab.url)){
          const {urlKey}=chatKeys(oldJob.task),url=(await api.storage.local.get(urlKey))[urlKey];
          if(!chatUrl(url)||new URL(url).pathname.replace(/\/$/u,'')===new URL(home).pathname.replace(/\/$/u,''))
            return {ok:false,attempted:false,error:'原网页聊天已关闭，无法继续该对话。'};
          tab=await managedTab(false,oldJob.task);
        }
      }
      await cancelJob(oldJob);
      if(!tab)tab=await managedTab(Boolean(message.newChat),message.task);
      if (currentRevision !== revision) return { ok: false, canceled: true, error: "操作已停止" };
      if (message.newChat) await api.storage.local.set({ [modeKey]: "reuse" });
      const job = { id: crypto.randomUUID(), tabId: tab.id, marker: message.marker,
        task:message.task,sourceKey:message.sourceKey,planKey: message.planKey, positions: message.positions, lineNumbers: message.lineNumbers,
        expectedArea:message.expectedArea,replaceExisting:Boolean(message.replaceExisting),
        ...(followup?{followup:true,retryPrompt:message.prompt}:{}),
        createdAt: Date.now(), status: "checking" };
      await api.storage.local.set({ [jobKey]: job });
      let result;
      try { result = await runPage(tab.id, "send", { id: job.id, marker: job.marker, prompt: message.prompt,expectedArea:job.expectedArea,thinking:message.thinking,followup }); }
      catch (error) {
        if ((await getJob())?.id !== job.id) return { ok: false, canceled: true, error: "操作已停止" };
        job.status = "uncertain";
        await api.storage.local.set({ [jobKey]: job });
        throw error;
      }
      if ((await getJob())?.id !== job.id) return { ok: false, canceled: true, error: "操作已停止" };
      job.status = result.ok ? "sent" : result.blocked ? "blocked" : result.attempted ? "needs_attention" : "not_sent";
      job.beforeReplies = result.beforeReplies || [];
      await api.storage.local.set({ [jobKey]: job });
      return { ...result, job };
    }
  };
  return {
    remember: handler.remember,
    async handle(message) {
      const send = message.type === (provider === "gemini" ? "GEMINI_SEND" : provider === "qwen" ? "QWEN_SEND" : "DEEPSEEK_SEND");
      if (send && sending) return { ok: false, pending: true, error: "正在提交批次，请等待完成或检查回复。" };
      if (send) sending = true;
      try { return await handler.handle(message); }
      finally { if (send) sending = false; }
    }
  };
}
