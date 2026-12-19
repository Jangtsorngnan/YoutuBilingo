// Generated from extension/shared/deepseek-page.js; edit the shared source.
// Executed only in the managed chat tab; ordinary DOM input/read, no private endpoints or login data.
export async function deepseekPage(action, payload, provider = "deepseek") {
  const qwen = provider === "qwen", name = qwen ? "千问" : "DeepSeek";
  const cancelKey = qwen ? "__vctQwenCanceled" : "__vctDeepseekCanceled";
  const draftKey = qwen ? "__vctQwenDraft" : "__vctDeepseekDraft";
  const replyKey = qwen ? "__vctQwenBeforeReplies" : "__vctDeepseekBeforeReplies";
  const previousReplies = globalThis[replyKey] ||= new Map();
  const canceled = globalThis[cancelKey] ||= new Set();
  if (action === "cancel") { canceled.add(payload.id);previousReplies.delete(payload.id); return { ok: true }; }
  const checkCanceled = () => {
    if (canceled.has(payload.id)) throw new Error("操作已停止");
  };
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (element) => element && element.isConnected !== false && element.getClientRects().length > 0;
  const blocks = () => [...document.querySelectorAll(qwen ? '.response-message-content, .custom-qwen-markdown, .qwen-markdown, .qwen-chat-message-assistant, .qwen-chat-message-bot, .chat-assistant-message-container-wrapper, [data-message-author-role="assistant"]' : '.ds-markdown, [data-message-author-role="assistant"]')];
  const textOf = (element) => (element.innerText || element.textContent || "").trim();
  // Normalize presentation only; range coverage is still validated by the importer.
  const cutText = (text) => text.replace(/^\s*```[^\n]*$/gmu, "").replace(/\*\*|__/gu, "")
    .replace(/^\s*[-*+]\s+(?=\d+\s*[-–—])/gmu, "").replace(/(?<=\d)\s*[–—]\s*(?=\d)/gu, "-").trim();
  const replyText = (element) => payload.expectedArea === "切分" ? cutText(textOf(element)) : textOf(element);
  const normalize = (text) => text.replace(/\s+/gu, " ").trim();
  const blockingNotice = () => {
    if (!qwen) return "";
    const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog, .ant-modal, .ant-modal-wrap')]
      .filter(visible);
    for (const dialog of dialogs) {
      const content = textOf(dialog);
      if (/年龄|出生于哪一年|出生年份|confirm your age|date of birth|birth year/iu.test(content))
        return "千问需要在网页确认年龄；请自行完成后点“继续翻译”。";
      if (/登录|注册|验证|安全检查|log in|sign in|captcha|verify/iu.test(content))
        return "千问网页需要登录或验证；请在网页处理后点“继续翻译”。";
      return "千问网页有待处理的弹窗；请在网页处理后点“继续翻译”。";
    }
    // Some Qwen overlays have no dialog role; match only the site's short gate labels.
    if ([...document.querySelectorAll('h1, h2, h3, p, label, span')].some((element) => visible(element) &&
      /^(?:请确认你的年龄以继续|你出生于哪一年[？?]?|confirm your age|what year were you born[？?]?)$/iu.test(textOf(element))))
      return "千问需要在网页确认年龄；请自行完成后点“继续翻译”。";
    return "";
  };
  const stopButton = () => [...document.querySelectorAll('button, [role="button"], .ds-icon-button')].some((element) =>
    visible(element) && ((qwen && element.classList?.contains("stop-button")) || /^(?:停止生成|停止回答|停止|Stop|Stop generating|Stop response)$/iu.test(
      (element.getAttribute("aria-label") || element.getAttribute("title") || textOf(element)).trim())));
  const markedReplies = (marker) => blocks().filter((element) => {
    const text = replyText(element).replace(/\[\[(\d+(?:\s*[-–—]\s*\d+)?)\]\]/gu,"[$1]");
    if (!visible(element)) return false;
    const header = text.replace(/^```[^\n]*\n/u, "").split("\n")[0]
      .replace(/^\s*(?:>\s*|#{1,6}\s+)/u, "").replace(/\*\*|__|`/gu, "").trim()
      .replace(/^批次标识\s*[:：]\s*/u, "").replace(/^\{\s*"batch"\s*:\s*"([^"]+)"\s*\}$/u,"$1");
    const grouped=/^\s*(?:\x60{3}[^\n]*\n\s*)?\[?\s*\{/u.test(text);
    const replyMarker=(grouped&&text.match(/"batch"\s*:\s*"(VC[TS]-[a-f0-9]{8}-B\d+(?:of\d+)?)"/iu)?.[1])||header.match(/^VC[TS]-[a-f0-9]{8}-B\d+(?:of\d+)?\b/iu)?.[0];
    if(payload.followup){
      const markers=text.match(/\bVCT-[a-f0-9]{8}-B\d+of\d+\b/giu)||[];
      if(markers.length&&!markers.some(value=>value.toLowerCase()===marker.toLowerCase()))return false;
    }else if(replyMarker?.toLowerCase()!==marker.toLowerCase())return false;
    if (!payload.followup && (text.includes("待翻译字幕") || text.includes("回复第一行必须原样写"))) return false;
    if (element.closest('[class*="thinking"], [class*="reasoning"], [class*="think-content"], [class*="user-message"], .qwen-chat-message-user, .chat-user-message-container-wrapper, [data-message-author-role="user"]')) return false;
    if(payload.followup)return Boolean(text);
    return (grouped&&/"(?:item|translation|cut|polish|note|fix)"\s*:\s*\[/u.test(text))||/(?:^|\n)\s*\[\s*\d+\s*,/u.test(text)||payload.expectedArea==='查词' || (payload.expectedArea==="切分" && /(?:^|\n)\s*\d+\s*-\s*\d+\s*(?:\n|$)/u.test(text)) || /(?:^|\n)\s*(?:\*\*)?\d+\s*[:：]/u.test(text) || /\[\d+(?:\s*[-–—]\s*\d+)?\]/u.test(text) || /(?:^|\n)\s*(?:备注|修复)\s*[:：]\s*无/u.test(text);
  });
  if (action === "read") {
    const blocked = blockingNotice();
    if (blocked) return { ok: false, blocked: true, error: blocked };
    if (stopButton()) return { ok: false, pending: true, error: `${name} 正在生成回复` };
    const before = new Set(payload.beforeReplies || []);
    const selectReply = () => {
      const replies=markedReplies(payload.marker),saved=previousReplies.get(payload.id);
      return replies.filter((element,index)=>saved?(!saved.has(element)||saved.get(element)!==normalize(textOf(element))):index>=(payload.beforeReplies?.length||0)||!before.has(normalize(textOf(element)))).at(-1);
    };
    const reply = selectReply();
    const text = reply ? replyText(reply) : "";
    if (!text) return { ok: false, pending: true, error: "等待带本批标识的回复" };
    await pause(800);
    checkCanceled();
    const laterBlocked = blockingNotice();
    if (laterBlocked) return { ok: false, blocked: true, error: laterBlocked };
    if (stopButton() || !reply.isConnected || text !== replyText(reply)) {
      return { ok: false, pending: true, error: "回复仍在生成" };
    }
    return { ok: true, text };
  }
  let attempted = false;
  try {
    const blocked = blockingNotice();
    if (blocked) return { ok: false, blocked: true, attempted: false, error: blocked };
    if (stopButton()) throw new Error(`${name} 正在生成上一条回复，请等待完成。`);
    checkCanceled();
    const findInput = () => [...document.querySelectorAll(qwen ? 'textarea.message-input-textarea' : 'textarea#chat-input, textarea[placeholder*="DeepSeek"]')].find(visible)
      || (!qwen && document.querySelector("textarea#chat-input"));
    // An old chat can finish loading its document before its editor is mounted.
    let input;
    for (let i = 0; i < 32; i++) {
      checkCanceled();
      input = findInput();
      if (visible(input) && !input.disabled && !input.readOnly) break;
      await pause(250);
    }
    if (!visible(input)) throw new Error(`未找到 ${name} 输入框，请打开聊天完成登录或验证后重试。`);
    if (input.disabled || input.readOnly) throw new Error(`${name} 输入框暂时不可用，请打开聊天检查。`);
    if(payload.thinking===false){
      const controls=()=>[...document.querySelectorAll('button, [role="button"], [role="switch"], [role="option"], [role="menuitem"]')].filter(visible);
      const label=element=>(element.getAttribute('aria-label')||element.getAttribute('title')||textOf(element)).trim();
      const state=element=>{
        const explicit=element.getAttribute('aria-pressed')??element.getAttribute('aria-checked')??element.getAttribute('data-state')??element.getAttribute('data-active');
        if(/^(?:true|on|checked|active)$/u.test(explicit||''))return true;
        if(/^(?:false|off|unchecked|inactive)$/u.test(explicit||''))return false;
        const classes=element.getAttribute('class')||'';
        if(/(?:^|[\s_-])(?:active|selected|checked)(?:[\s_-]|$)/u.test(classes))return true;
        if(/(?:^|\s)ds-toggle-button(?:\s|$)/u.test(classes))return false;
        if(/关闭|turn off|disable/iu.test(label(element)))return true;
        if(/开启|打开|turn on|enable/iu.test(label(element)))return false;
        return null;
      };
      const thinking=controls().find(element=>/^(?:深度思考|深度思索|思考|思考模式|DeepThink|Thinking)(?:\s*\([^)]*\))?$/iu.test(label(element)));
      if(thinking&&state(thinking)!==false){
        if(state(thinking)===true)thinking.click();
        else{
          thinking.click();await pause(100);checkCanceled();
          const fast=controls().find(element=>/^(?:快速|快答|非思考|不思考|关闭思考|Fast|Instant|Thinking off)$/iu.test(label(element)));
          if(!fast)throw new Error('无法确认网页思考模式已关闭，请在查词聊天中关闭思考后重试');
          fast.click();
        }
        await pause(100);checkCanceled();
        if(state(thinking)===true)throw new Error('网页思考模式未关闭，未发送查词');
      }
    }
    const draft = globalThis[draftKey];
    const ownDraft = input.value === payload.prompt && (qwen || (draft && draft.prompt === payload.prompt));
    if (input.value.trim() && !ownDraft) throw new Error(`${name} 输入框里已有文字，请先处理草稿，再提交批次。`);
    const existingReplies=markedReplies(payload.marker);
    const beforeReplies = existingReplies.map((element) => normalize(textOf(element)));
    previousReplies.set(payload.id,new Map(existingReplies.map(element=>[element,normalize(textOf(element))])));
    const userSelector = qwen ? '.qwen-chat-message-user, .chat-user-message-container-wrapper, [data-message-author-role="user"]' : '[data-message-author-role="user"]';
    const userMessages = () => [...document.querySelectorAll(userSelector)].filter(visible).map((element) => normalize(textOf(element)));
    // A previous click may have reached the chat even if its acknowledgement was lost.
    if (qwen && !payload.followup && userMessages().some((text) => text.includes(normalize(payload.prompt)))){
      previousReplies.delete(payload.id);
      return { ok: true, alreadyPosted: true, beforeReplies: [] };
    }
    const beforeUsers = new Set(userMessages());
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    input.focus?.();
    setter.call(input, payload.prompt);
    globalThis[draftKey] = { prompt: payload.prompt };
    const inputEvent = typeof InputEvent === "function"
      ? new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: payload.prompt })
      : new Event("input", { bubbles: true, composed: true });
    input.dispatchEvent(inputEvent);
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    await pause(250);
    if (findInput()?.value !== payload.prompt) throw new Error(`${name} 未保留填入的正文，请打开聊天检查登录或页面状态；未点击发送。`);
    const afterFillBlocked = blockingNotice();
    if (afterFillBlocked) return { ok: false, blocked: true, attempted: false, beforeReplies, error: afterFillBlocked };
    // Prefer controls beside the editor, avoiding historical message actions.
    const scopes = [];
    for (let parent = input.parentElement, depth = 0; parent && depth < 6; parent = parent.parentElement, depth++) scopes.push(parent);
    scopes.push(document);
    const findCandidates = (scope) => {
      const labelled = [...scope.querySelectorAll('button, [role="button"], .ds-icon-button')].filter((element) => visible(element) &&
        /^(?:发送|发送消息|Send|Send message)$/iu.test((element.getAttribute("aria-label") || element.getAttribute("title") || textOf(element)).trim()));
      const iconButtons = qwen ? [] : [...scope.querySelectorAll('svg[viewBox="0 0 14 16"]')]
        .map((icon) => icon.closest('button, [role="button"], .ds-icon-button, .ds-button'));
      const sendControls = [...scope.querySelectorAll(qwen ? 'button.send-button' : '.ds-button--primary.ds-button--circle, .ds-icon-button._52c986b, .ds-button._52c986b')];
      return [...new Set([...labelled, ...iconButtons, ...sendControls])].filter((element) => {
        const classes = (element?.getAttribute("class") || "").split(/\s+/u);
        const style = element && typeof getComputedStyle === "function" ? getComputedStyle(element) : null;
        return visible(element) && !element.disabled && element.getAttribute("aria-disabled") !== "true" &&
          !element.hasAttribute?.("disabled") && !element.hasAttribute?.("data-disabled") &&
          !classes.some(name => name === "disabled" || name.endsWith("--disabled")) && style?.pointerEvents !== "none";
      });
    };
    let candidates = [];
    for (let i = 0; i < 20; i++) {
      checkCanceled();
      candidates = [];
      for (const scope of scopes) {
        candidates = findCandidates(scope);
        if (candidates.length) break;
      }
      if (candidates.length === 1) break;
      await pause(150);
    }
    if (candidates.length !== 1) return { ok: false, attempted: false, beforeReplies, error: "未找到可用的发送按钮。正文已填入聊天，可直接重试或在网页点击发送；随后点“检查回复”。" };
    checkCanceled();
    const beforeClickBlocked = blockingNotice();
    if (beforeClickBlocked) return { ok: false, blocked: true, attempted: false, beforeReplies, error: beforeClickBlocked };
    attempted = true;
    candidates[0].click();
    for (let i = 0; i < 20; i++) {
      await pause(150);
      checkCanceled();
      const posted = userMessages().some((text) => !beforeUsers.has(text) && text.includes(normalize(payload.prompt)));
      if (posted) {
        globalThis[draftKey] = null;
        return { ok: true, beforeReplies };
      }
      const afterClickBlocked = blockingNotice();
      if (afterClickBlocked) return { ok: false, blocked: true, attempted: true, beforeReplies, error: afterClickBlocked };
      if (!qwen && ((visible(findInput()) && !findInput().value.trim()) || stopButton())) {
        globalThis[draftKey] = null;
        return { ok: true, beforeReplies };
      }
    }
    return { ok: false, attempted: true, beforeReplies, error: "已点击发送，暂未检测到提交成功。可以直接检查回复或重试。" };
  } catch (error) { return { ok: false, attempted, error: error.message || String(error) }; }
}
