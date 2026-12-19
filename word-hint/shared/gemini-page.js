// Generated from extension/shared/gemini-page.js; edit the shared source.
// Runs in the user's Gemini tab using its normal editor and visible controls.
export async function geminiPage(action, payload) {
  const canceled = globalThis.__vctGeminiCanceled ||= new Set();
  const previous = globalThis.__vctGeminiReplies ||= new Map();
  if (action === 'cancel') { canceled.add(payload.id); previous.delete(payload.id); return {ok:true}; }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => el && el.isConnected !== false && el.getClientRects().length > 0;
  const text = el => (el?.innerText || el?.textContent || '').trim();
  const label = el => (el.getAttribute('aria-label') || el.getAttribute('title') || text(el)).trim();
  const buttons = () => [...document.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"]')].filter(visible);
  const blocked = () => [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog')].filter(visible).some(el => /验证|登录|captcha|verify|sign in|log in/iu.test(text(el)));
  const generating = () => buttons().some(el => /^(?:停止生成|停止回答|停止|Stop generating|Stop response|Stop model response)$/iu.test(label(el)));
  const replyContent = '.markdown, .response-content, .model-response-text, message-content';
  const replies = () => [...document.querySelectorAll(`model-response .markdown, model-response .response-content, model-response .model-response-text, .model-response-text, model-response message-content, model-response`)]
    .filter(el => visible(el) && !el.closest?.('[class*="thinking"], [class*="reasoning"], [class*="thought"]') &&
      !(el.matches?.('model-response') && el.querySelector?.(replyContent)));
  const normalized = value => value.replace(/\s+/gu, ' ').trim();
  if (blocked()) return {ok:false,blocked:true,attempted:false,error:'Gemini 需要登录或验证，请在网页处理后重试。'};
  if (action === 'read') {
    if (generating()) return {ok:false,pending:true,error:'Gemini 正在生成回复'};
    const before = previous.get(payload.id), old = new Set(payload.beforeReplies || []);
    const candidates = replies();
    const reply = candidates.filter((el, index) => {
      const value = text(el);
      const markers = value.match(/\bVC[TS]-[a-f0-9]{8}-B\d+(?:of\d+)?\b/giu) || [];
      return (markers.some(marker => marker.toLowerCase() === String(payload.marker).toLowerCase()) || payload.followup && !markers.length) && (before ? !before.has(el) || before.get(el) !== normalized(value) : index >= (payload.beforeReplies?.length || 0) || !old.has(normalized(value)));
    }).at(-1);
    const value = text(reply);
    if (!value) {
      const found = candidates.flatMap(el => text(el).match(/\bVC[TS]-[a-f0-9]{8}-B\d+(?:of\d+)?\b/giu) || []).at(-1);
      return {ok:false,pending:true,error:found && found.toLowerCase() !== String(payload.marker).toLowerCase()
        ? `等待 ${payload.marker}，当前回复标识为 ${found}` : candidates.length ? `等待带 ${payload.marker} 的新回复` : '等待 Gemini 回复正文'};
    }
    await pause(800);
    if (canceled.has(payload.id)) return {ok:false,canceled:true,error:'操作已停止'};
    if (generating() || !reply.isConnected || text(reply) !== value) return {ok:false,pending:true,error:'回复仍在生成'};
    return {ok:true,text:value};
  }
  if (generating()) return {ok:false,attempted:false,error:'Gemini 正在生成上一条回复，请等待完成。'};
  let editor;
  for (let i=0;i<32;i++) { editor=[...document.querySelectorAll('rich-textarea .ql-editor[contenteditable="true"], div.ql-editor[contenteditable="true"]')].find(visible); if(editor)break; await pause(250); }
  if (!editor) return {ok:false,attempted:false,error:'未找到 Gemini 输入框，请打开聊天完成登录后重试。'};
  const draft = globalThis.__vctGeminiDraft;
  if (text(editor) && !(draft === payload.prompt && normalized(text(editor)) === normalized(payload.prompt))) return {ok:false,attempted:false,error:'Gemini 输入框已有草稿，请先处理后重试。'};
  const levelPattern = /^(?:Medium|中等|中)(?:\s|$)/iu;
  const modelPattern = /^(?:Everyday help|日常(?:帮助|协助)|(?:Gemini\s*)?(?:[\d.]+\s*)?(?:Hydrogen|Flash(?![-\s]Lite)))(?:\s|$)/iu;
  const modelOpener = /模型|model|快速|fast|flash|thinking|\bpro\b|hydrogen|everyday|日常|quick answers/iu;
  const combinedSelection = () => buttons().some(el => {
    const value = `${text(el)} ${label(el)}`;
    return /(?:^|\s)(?:Hydrogen|Flash(?![-\s]Lite))(?:\s|$)/iu.test(value) && (/(?:^|\s)(?:Medium|中等)(?:\s|$)/iu).test(value);
  });
  // The editor can appear before its model selector finishes loading.
  for (let i=0;i<8;i++) {
    if (buttons().some(el => modelOpener.test(`${text(el)} ${label(el)}`))) break;
    if (canceled.has(payload.id)) return {ok:false,canceled:true,error:'操作已停止'};
    await pause(250);
  }
  // Model and thinking choices vary by account; only click options the page actually exposes.
  const choose = async (option, opener, submenu) => {
    const matches = el => option.test(text(el)) || option.test(label(el));
    let found = buttons().find(matches), opened = false, trigger;
    if (!found) {
      trigger=buttons().find(el => opener.test(label(el)) || opener.test(text(el)));
      if (!trigger) return false;
      trigger.click(); opened=true;
      let enteredSubmenu = false;
      for (let i=0;i<20 && !found && !canceled.has(payload.id);i++) {
        await pause(150);
        found=buttons().find(matches);
        if (!found && submenu && !enteredSubmenu) {
          const entry=buttons().find(el=>el!==trigger && (submenu.test(text(el)) || submenu.test(label(el))));
          if (entry) { entry.click(); enteredSubmenu=true; }
        }
      }
    }
    if (!found) { if (opened) trigger.click(); return false; }
    const role = found.getAttribute('role') || '';
    const inMenu = opened || /^(?:menuitem|option|menuitemradio)$/u.test(role) || Boolean(found.closest?.('[role="menu"], [role="listbox"]'));
    if (inMenu && found.getAttribute('aria-selected') !== 'true' && found.getAttribute('aria-checked') !== 'true') { found.click(); await pause(150); }
    return true;
  };
  await choose(modelPattern,modelOpener);
  const thinkingOpener = buttons().some(el => /思考|thinking|推理/iu.test(`${text(el)} ${label(el)}`)) ? /思考|thinking|推理/iu : /flash|hydrogen|everyday|日常/iu;
  if (!combinedSelection()) await choose(levelPattern,thinkingOpener,/^(?:Thinking level|思考强度|思考程度|推理强度)(?:\s|$)/iu);
  if (canceled.has(payload.id)) return {ok:false,canceled:true,error:'操作已停止'};
  const before = replies();
  const beforeReplies = before.map(el => normalized(text(el)));
  previous.set(payload.id,new Map(before.map(el=>[el,normalized(text(el))])));
  editor.focus();
  const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(editor); selection.removeAllRanges(); selection.addRange(range);
  const inserted = document.execCommand('insertText',false,payload.prompt);
  globalThis.__vctGeminiDraft = payload.prompt;
  editor.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:payload.prompt}));
  await pause(250);
  if (!inserted || normalized(text(editor)) !== normalized(payload.prompt)) return {ok:false,attempted:false,beforeReplies,error:'Gemini 未接受正文，请打开聊天检查草稿。'};
  const send = buttons().find(el => /^(?:发送|发送消息|发送提示|Send|Send message|Send prompt)$/iu.test(label(el)) || el.classList?.contains('send-button'));
  if (!send || send.disabled || send.getAttribute('aria-disabled') === 'true') return {ok:false,attempted:false,beforeReplies,error:'未找到可用的 Gemini 发送按钮；正文已保留在网页。'};
  if (blocked() || canceled.has(payload.id)) return {ok:false,blocked:true,attempted:false,beforeReplies,error:'Gemini 需要处理页面提示，未发送。'};
  send.click();
  for (let i=0;i<20;i++) { await pause(150); if (generating() || !text(editor)) { globalThis.__vctGeminiDraft=null; return {ok:true,beforeReplies}; } }
  return {ok:false,attempted:true,beforeReplies,error:'已点击发送，但尚未确认成功；请检查网页回复。'};
}
