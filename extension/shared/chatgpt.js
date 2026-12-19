// Runs in the managed ChatGPT tab. Only interact with the composer.
export async function submitChatGPTText(prompt) {
  if (location.origin !== "https://chatgpt.com") return {ok:false,error:"请打开 ChatGPT 聊天页后提交。"};
  const wait = () => new Promise(resolve => setTimeout(resolve, 150));
  const editor = () => document.querySelector('#prompt-textarea[contenteditable="true"]')
    || document.querySelector('textarea#prompt-textarea, textarea[name="prompt-textarea"]');
  const read = node => (node.value ?? node.innerText ?? "").replace(/\s+/gu, " ").trim();
  const busy = () => document.querySelector('[data-testid="stop-button"]');
  let input;
  for (let i=0; i<80; i++) {
    if (document.querySelector('button[data-testid="login-button"]')) return {ok:false,error:"请先登录 ChatGPT，再提交。"};
    input = editor();
    if (input && input.getClientRects().length) break;
    await wait();
  }
  if (!input?.getClientRects().length) return {ok:false,error:"请在 ChatGPT 登录或打开聊天，然后重新提交。"};
  if (busy()) return {ok:false,error:"ChatGPT 正在回复，完成后再提交即可。"};
  const expected = prompt.replace(/\s+/gu, " ").trim();
  if (read(input) && read(input) !== expected) return {ok:false,error:"ChatGPT 输入框里有草稿，已保留。可选择新建聊天。"};
  if (!read(input)) {
    input.focus();
    if (input.isContentEditable) {
      // Chrome creates a separate paragraph for each newline with insertText.
      // Escape all user text before adding explicit line breaks.
      const plain = document.createElement("div");
      plain.textContent = prompt.replace(/\r\n?/gu,"\n");
      document.execCommand("insertHTML", false, plain.innerHTML.replaceAll("\n","<br>"));
    } else {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,prompt);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    }
  }
  for (let i=0; i<40; i++) {
    await wait();
    if (busy()) break;
    const button = document.querySelector('button[data-testid="send-button"], button#composer-submit-button[aria-label*="Send"], button#composer-submit-button[aria-label*="发送"]');
    if (!button || button.disabled || button.getAttribute("aria-disabled")==="true" || !button.getClientRects().length) continue;
    if (read(editor() || {}) !== expected) break;
    button.click();
    for (let j=0; j<20; j++) {
      await wait();
      const field = editor();
      if (busy() || (field && !read(field))) return {ok:true};
    }
    return {ok:false,error:"已经点击发送，请在 ChatGPT 确认。插件不会重复发送。"};
  }
  return {ok:false,error:"请在 ChatGPT 核对输入框并手动发送。"};
}

export function chatGPTUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin !== "https://chatgpt.com" || url.username || url.password) return null;
    if (!/^\/(?:c\/[\w-]+|g\/[\w-]+(?:\/(?:project|c\/[\w-]+))?)?\/?$/u.test(url.pathname)) return null;
    return url.origin + url.pathname;
  } catch { return null; }
}

export function createChatGPTBridge(api) {
  const home = "https://chatgpt.com/";
  const pending = new Set();
  const keyFor = (site, task) => "chatgpt" + (task === "segmentation" ? "Repair" : "") + ":" + site;
  async function remember(id, change) {
    const url = chatGPTUrl(change.url);
    if (!url) return;
    const tabs = (await api.storage.session.get("chatgptTabs")).chatgptTabs || {};
    for (const [key, tabId] of Object.entries(tabs)) {
      if (tabId === id) await api.storage.local.set({[key]:url});
    }
  }
  async function handle({type, site, task, prompt, newChat}) {
    const send = type === "CHATGPT_SEND";
    if (!["youtube","bilibili","kick","local"].includes(site) || (!send && type !== "CHATGPT_OPEN")) throw new Error("未知 ChatGPT 操作");
    if (send && (typeof prompt !== "string" || !prompt.trim())) throw new Error("请先输入内容");
    const key = keyFor(site,task);
    if (pending.has(key)) throw new Error("正在打开 ChatGPT，请稍候。");
    pending.add(key);
    try {
      const tabs = (await api.storage.session.get("chatgptTabs")).chatgptTabs || {};
      let tab = !newChat && tabs[key] && await api.tabs.get(tabs[key]).catch(()=>null);
      if (!chatGPTUrl(tab?.url)) {
        const url = newChat ? home : chatGPTUrl((await api.storage.local.get(key))[key]) || home;
        tab = await api.tabs.create({active:true,url});
        await api.storage.session.set({chatgptTabs:{...tabs,[key]:tab.id}});
        await api.storage.local.set({[key]:url});
      } else {
        await api.tabs.update(tab.id,{active:true});
        await remember(tab.id,{url:tab.url});
      }
      await api.windows.update(tab.windowId,{focused:true});
      if (!send) return {ok:true};
      for (let i=0; i<80; i++) {
        const current = await api.tabs.get(tab.id);
        if (current.status === "complete" && chatGPTUrl(current.url)) {
          const [entry] = await api.scripting.executeScript({target:{tabId:tab.id},func:submitChatGPTText,args:[prompt]});
          return entry?.result || {ok:false,error:"请在 ChatGPT 确认是否已发送。"};
        }
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw new Error("请等 ChatGPT 加载完成并登录后再提交。");
    } finally { pending.delete(key); }
  }
  return {handle,remember};
}
