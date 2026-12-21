// Generated from word-hint/content.js; edit that source.
// 划词提示 · 内容脚本（经典脚本，IIFE；页面侧逻辑都在这里）
// 职责：捕获选区 → 计算“文本窗口 + 选中偏移”发给后台 → 渲染 Shadow DOM 悬浮窗（可拖动/可钉住/复制/重查/流式）。
// 断句、Prompt 与 API 调用都在后台（background.js）完成，这里只负责页面与 UI。

(async () => {
  "use strict";

  const embedded = location.protocol === 'chrome-extension:' && Boolean(document.currentScript?.src.endsWith('/word-hint-client.js'));
  const companionId = embedded ? (await chrome.storage.local.get('companionExtensionId')).companionExtensionId : '';
  if (embedded && !companionId) return;
  const HOST_ID = "wh-hint-host";
  const STORAGE_KEY = "wh:settings";
  const POSITION_KEY = "wh:window";

  // ---------- 配置（启动时读取，后续由消息更新） ----------
  const defaultHotkey = {key:"Alt", ctrlKey:false, altKey:false, shiftKey:false, metaKey:false};
  let config = {
    lookupHotkeyEnabled:true, lookupHotkey:defaultHotkey, lookupHotkeyTaps:1,
    translateHotkeyEnabled:true, translateHotkey:defaultHotkey, translateHotkeyTaps:2,
    lookupSelectionButton:false, translateSelectionButton:false, lookupDoubleClick:false,
    lookupAutoSelect:false, translateAutoSelect:false, ctrlHoldToSpeak:true,
    windowTheme:"dark", rememberPosition:true, startPinned:false
  };
  async function loadConfig() {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      const settings = embedded
        ? (await chrome.runtime.sendMessage(companionId, {type:'wh:config'})).config
        : data[STORAGE_KEY] || {};
      config = {
        lookupHotkeyEnabled: settings.lookupHotkeyEnabled ?? settings.altOnSelect ?? true,
        lookupHotkey: settings.lookupHotkey || defaultHotkey,
        lookupHotkeyTaps: Number(settings.lookupHotkeyTaps) === 2 ? 2 : 1,
        translateHotkeyEnabled: settings.translateHotkeyEnabled ?? settings.altOnSelect ?? true,
        translateHotkey: settings.translateHotkey || defaultHotkey,
        translateHotkeyTaps: Number(settings.translateHotkeyTaps) === 1 ? 1 : 2,
        lookupSelectionButton: settings.lookupSelectionButton ?? settings.showQuickButton ?? false,
        translateSelectionButton: settings.translateSelectionButton === true,
        lookupDoubleClick: settings.lookupDoubleClick ?? settings.onDoubleClick ?? false,
        lookupAutoSelect: settings.lookupAutoSelect ?? settings.autoOnSelect ?? false,
        translateAutoSelect: settings.translateAutoSelect === true,
        ctrlHoldToSpeak: settings.ctrlHoldToSpeak !== false,
        windowTheme: settings.windowTheme === "light" ? "light" : "dark",
        rememberPosition: settings.rememberPosition !== false,
        startPinned: Boolean(settings.startPinned)
      };
    } catch { /* 使用默认值 */ }
    return config;
  }
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "wh:config" && message.config) {
      config = { ...config, ...message.config };
      if (root) applyTheme();
    }
  });

  // ---------- 工具 ----------
  function isFormControlTarget(node) {
    let el = node;
    if (el && el.nodeType === Node.TEXT_NODE) el = el.parentElement;
    return Boolean(el?.closest?.("input, textarea, select"));
  }

  const BLOCK_DISPLAYS = new Set(["block", "list-item", "table", "table-cell", "flex", "grid"]);
  function isPositionedTextRun(el, style = null) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    try {
      style ||= getComputedStyle(el);
      if (style.position !== 'absolute') return false;
      if (el.tagName === 'SPAN') return true;
      const layer = el.parentElement?.closest?.('.textLayer, .text-layer, [class*="textLayer"], [class*="text-layer"]');
      return Boolean(layer);
    } catch { return false; }
  }
  function isBlockElement(el) {
    if (!el || el === document.body || el === document.documentElement) return true;
    try {
      const style = getComputedStyle(el);
      return !isPositionedTextRun(el, style) && BLOCK_DISPLAYS.has(style.display);
    } catch {
      return el.tagName === "DIV" || el.tagName === "P" || el.tagName === "LI";
    }
  }
  function elementFrom(node) {
    return node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  }

  function readSelectedRange(surface) {
    const selection = surface?.getSelection?.();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    return range && !range.collapsed && range.toString().trim() ? range : null;
  }

  function getActiveRange(pointRange = null) {
    const pageRange = pointRange || readSelectedRange(window);
    if (pageRange) return pageRange;
    // 支持读取字幕浮层 (Shadow DOM) 及其他自定义组件内的选区
    const overlay = document.querySelector?.('#vct-bilingual-overlay');
    const overlayRange = readSelectedRange(overlay?.shadowRoot);
    if (overlayRange) return overlayRange;
    let active = document.activeElement;
    while (active?.shadowRoot) {
      const range = readSelectedRange(active.shadowRoot);
      if (range) return range;
      active = active.shadowRoot.activeElement;
    }
    if (pointer) {
      let el = document.elementFromPoint?.(pointer.x, pointer.y);
      while (el) {
        const shadow = el.shadowRoot || el.getRootNode?.();
        const range = shadow !== document && readSelectedRange(shadow);
        if (range) return range;
        const inner = el.shadowRoot?.elementFromPoint?.(pointer.x, pointer.y);
        if (!inner || inner === el || !(shadow.contains(inner) || el.contains(inner))) break;
        el = inner;
      }
    }
    return null;
  }

  // 计算选区所在的“文本窗口”与选中偏移：向上找到包含整个选区的块级容器，
  // 保留换行并同步记录选区偏移，再围绕选区裁剪出前后各 1000 字的窗口。
  function getSelectionWindow(pointRange = null, expandPointed = false) {
    // 输入框的文字选区不进入 window.getSelection()；只读取普通文本框，避开密码等敏感字段。
    let field = document.activeElement;
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
    if (!pointRange && field?.matches?.('textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="tel"]')) {
      const start = field.selectionStart;
      const end = field.selectionEnd;
      if (Number.isInteger(start) && Number.isInteger(end) && end > start) {
        const fullText = field.value || "";
        const word = fullText.slice(start, end).replace(/\s+/gu, " ").trim();
        if (word) {
          const windowStart = Math.max(0, start - 1000);
          return {
            word, textWindow: fullText.slice(windowStart, Math.min(fullText.length, end + 1000)), formSelection: true,
            startOffset: start - windowStart, endOffset: end - windowStart,
            rect: field.getBoundingClientRect(),
            sourceLanguage: /^[A-Za-z][A-Za-z''’-]*$/u.test(word) ? "英语" : "自动识别"
          };
        }
      }
    }

    const range = getActiveRange(pointRange);
    if (!range || range.collapsed) return null;
    const word = range.toString().replace(/\s+/gu, " ").trim();
    if (!word) return null;

    const startContainer = elementFrom(range.startContainer);
    const endContainer = elementFrom(range.endContainer);
    if (!startContainer || !endContainer) return null;
    // GPT 等阅读/写作区常用 contenteditable 渲染正文；Range 仍可安全读取选中的文字。
    if (isFormControlTarget(range.startContainer) || isFormControlTarget(range.endContainer)) return null;

    // 找包含整个选区的块级祖先（若在 Shadow DOM 内部，避免跨出自身 Shadow 边界导致匹配失败）
    const rootNode = startContainer.getRootNode?.() || document;
    const rootBoundary = rootNode === document ? document.body : rootNode;
    const parentWithinRoot = node => node?.parentElement || (node?.parentNode === rootBoundary ? rootBoundary : null);
    let block = startContainer;
    while (block && block !== rootBoundary && block !== document.body && !isBlockElement(block)) block = parentWithinRoot(block);
    if (!block || !block.contains(range.endContainer)) {
      let common = elementFrom(range.commonAncestorContainer) || rootBoundary;
      while (common && common !== rootBoundary && common !== document.body && !isBlockElement(common)) common = parentWithinRoot(common);
      block = common || rootBoundary;
    }

    // 大容器降级：文本过长时改用选中点附近的文本节点区域，避免整页扫描
    let blockRange = document.createRange();
    blockRange.selectNodeContents(block);
    let fullText = blockRange.toString();
    if (fullText.length > 30000) {
      let narrowed = startContainer;
      while (narrowed && narrowed !== block && narrowed.parentElement !== block) narrowed = narrowed.parentElement;
      if (narrowed && narrowed !== block && narrowed.textContent && narrowed.textContent.length <= 30000) {
        block = narrowed;
        blockRange = document.createRange();
        blockRange.selectNodeContents(block);
        fullText = blockRange.toString();
      }
    }

    // Range.toString() 会吞掉 <br> 和段落边界；正文与选区偏移一起读取。
    let startOffset, endOffset;
    const textRuns = expandPointed ? [] : null;
    fullText='';
    const paragraph=()=>{if(fullText&&!fullText.endsWith('\u2029'))fullText+='\u2029';};
    let previousRunRect = null;
    function readNode(node){
      if(node.nodeType===Node.TEXT_NODE){
        if(node===range.startContainer)startOffset=fullText.length+range.startOffset;
        if(node===range.endContainer)endOffset=fullText.length+range.endOffset;
        if(textRuns && node.data)textRuns.push({node,start:fullText.length,end:fullText.length+node.data.length});
        fullText+=node.data;return;
      }
      if(node.nodeType!==Node.ELEMENT_NODE && node.nodeType!==11)return;
      if(node.tagName==='BR'){fullText+='\n';return;}
      // PDF 文字层通常将一行拆成多个绝对定位的片段；同一行拼接，换行时补空白。
      if(node!==block&&isPositionedTextRun(node)){
        const rect=node.getBoundingClientRect?.();
        if(rect?.height>0&&previousRunRect?.height>0&&
          rect.top>=previousRunRect.bottom-Math.min(rect.height,previousRunRect.height)*0.25&&
          fullText&&!/[\s\u2029]$/u.test(fullText))fullText+='\n';
        if(rect?.height>0)previousRunRect=rect;
      }
      const boundary=node!==block&&node.nodeType===Node.ELEMENT_NODE&&isBlockElement(node);
      if(boundary)paragraph();
      for(let i=0;i<=node.childNodes.length;i++){
        if(node===range.startContainer&&range.startOffset===i)startOffset=fullText.length;
        if(node===range.endContainer&&range.endOffset===i)endOffset=fullText.length;
        if(i<node.childNodes.length)readNode(node.childNodes[i]);
      }
      if(boundary)paragraph();
    }
    readNode(block);
    if(startOffset===undefined||endOffset===undefined){
      const payload = { word, textWindow: word, startOffset: 0, endOffset: word.length,
        rect: range.getBoundingClientRect(), sourceLanguage: /^[A-Za-z][A-Za-z''’-]*$/u.test(word) ? "英语" : "自动识别" };
      return expandPointed ? expandPointedWord(payload, range, [], 0) : payload;
    }

    // 裁剪窗口：前后各留 1000 字符，偏移随裁剪平移
    const margin = 1000;
    const windowStart = Math.max(0, startOffset - margin);
    const windowEnd = Math.min(fullText.length, endOffset + margin);
    const textWindow = fullText.slice(windowStart, windowEnd);
    const payload = {
      word,
      textWindow,
      startOffset: startOffset - windowStart,
      endOffset: endOffset - windowStart,
      rect: range.getBoundingClientRect(),
      sourceLanguage: /^[A-Za-z][A-Za-z''’-]*$/u.test(word) ? "英语" : "自动识别"
    };
    return expandPointed ? expandPointedWord(payload, range, textRuns, windowStart) : payload;
  }

  const wordSegmenter = typeof Intl !== "undefined" && Intl.Segmenter
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

  function expandPointedWord(payload, range, textRuns, windowStart) {
    const normalizeLigatures = text => text.replace(/[\uFB00-\uFB06]/gu, char => char.normalize("NFKC"));
    const makePayload = (word, startOffset = payload.startOffset, endOffset = payload.endOffset) => {
      word = normalizeLigatures(word);
      return {...payload, word, startOffset, endOffset,
        sourceLanguage:/^[A-Za-z][A-Za-z''’-]*$/u.test(word) ? "英语" : "自动识别"};
    };
    const node = range.startContainer;
    if (node !== range.endContainer || node?.nodeType !== Node.TEXT_NODE ||
        (range.startOffset > 0 && range.endOffset < node.data.length)) return makePayload(payload.word);

    let segment;
    if (wordSegmenter) {
      const match = wordSegmenter.segment(payload.textWindow).containing(payload.startOffset);
      if (match?.isWordLike) segment = {start:match.index, end:match.index + match.segment.length};
    } else {
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(payload.word)) return makePayload(payload.word);
      for (const match of payload.textWindow.matchAll(/[\p{L}\p{M}]+(?:['’‐-][\p{L}\p{M}]+)*/gu)) {
        if (match.index <= payload.startOffset && match.index + match[0].length > payload.startOffset) {
          segment = {start:match.index, end:match.index + match[0].length};
          break;
        }
      }
    }
    if (!segment || segment.start > payload.startOffset || segment.end < payload.endOffset ||
        (segment.start === payload.startOffset && segment.end === payload.endOffset)) return makePayload(payload.word);

    const from = windowStart + segment.start, to = windowStart + segment.end;
    const pieces = textRuns.filter(run => run.end > from && run.start < to);
    if (pieces.length < 2) return makePayload(payload.word);
    const boundaryRect = (run, offset) => {
      const rectFor = (start, end) => {
        const part = document.createRange();
        part.setStart(run.node, start);
        part.setEnd(run.node, end);
        return [...part.getClientRects()].find(rect => rect.width > 0 && rect.height > 0);
      };
      // A glyph ligature can give a zero-width rectangle for one character.
      return rectFor(offset, offset + 1) || rectFor(Math.max(from, run.start) - run.start, Math.min(to, run.end) - run.start);
    };
    try {
      for (let i = 1; i < pieces.length; i++) {
        const left = pieces[i - 1], right = pieces[i];
        const a = boundaryRect(left, Math.min(left.end, to) - left.start - 1);
        const b = boundaryRect(right, Math.max(right.start, from) - right.start);
        if (!a || !b) return makePayload(payload.word);
        const height = Math.min(a.height, b.height);
        const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        const gap = b.left - a.right;
        if (overlap < height * 0.5 || gap > Math.max(2, height * 0.3) || gap < -Math.max(2, height * 0.75)) return makePayload(payload.word);
      }
    } catch { return makePayload(payload.word); }
    return makePayload(payload.textWindow.slice(segment.start, segment.end), segment.start, segment.end);
  }

  function* iterateWordRanges(node) {
    const text = node.data;
    if (wordSegmenter) {
      for (const seg of wordSegmenter.segment(text)) {
        if (!seg.isWordLike) continue;
        const w = seg.segment.trim();
        if (!w) continue;
        const range = document.createRange();
        range.setStart(node, seg.index);
        range.setEnd(node, seg.index + seg.segment.length);
        yield range;
      }
    } else {
      for (const match of text.matchAll(/[\p{L}\p{M}]+(?:['’‐-][\p{L}\p{M}]+)*/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        yield range;
      }
    }
  }

  let pointer = null;
  const trackPointer=event=>{
    pointer={x:event.clientX,y:event.clientY};
    // Focusing the player or returning to the tab can leave Alt in the parent
    // while the mouse is already inside the caption iframe (no new pointerenter).
    if(embedded&&event.isTrusted&&event.pointerType==="mouse"&&event.buttons===0&&
      document.visibilityState!=="hidden"&&!document.hasFocus()&&
      event.target?.closest?.("#caption-list :is(.caption-original,.caption-translation,.article-segment)")) {
      window.focus();
    }
  };
  for(const type of ['pointerover','pointermove','pointerdown'])document.addEventListener(type,trackPointer,{passive:true,capture:true});
  document.addEventListener('pointerout', event => { if (!event.relatedTarget) pointer=null; });
  function pointedWord() {
    if (!pointer) return null;
    const visited = new Set();
    const wordInNode = node => {
      if (!node || node.nodeType !== Node.TEXT_NODE || visited.has(node) || isFormControlTarget(node)) return null;
      const element = elementFrom(node);
      if (element?.getRootNode?.().host === host || element?.closest?.('#wh-hint-quick')) return null;
      visited.add(node);
      for (const range of iterateWordRanges(node)) {
        if ([...range.getClientRects()].some(rect=>pointer.x>=rect.left&&pointer.x<=rect.right&&pointer.y>=rect.top&&pointer.y<=rect.bottom)) return getSelectionWindow(range, true);
      }
      return null;
    };
    // The bilingual overlay ignores pointer events so YouTube controls stay clickable.
    const subtitles = document.getElementById?.("vct-bilingual-overlay")?.shadowRoot;
    if (subtitles) {
      const walker = document.createTreeWalker(subtitles, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (getComputedStyle(node.parentElement).visibility !== "visible") continue;
        const result = wordInNode(node);
        if (result) return result;
      }
    }
    try {
      const caret = document.caretPositionFromPoint?.(pointer.x,pointer.y)?.offsetNode ||
        document.caretRangeFromPoint?.(pointer.x,pointer.y)?.startContainer;
      const result = wordInNode(caret);
      if (result) return result;
    } catch { /* 有的网站不支持光标定位，继续查找鼠标下的元素。 */ }
    const elements = document.elementsFromPoint?.(pointer.x,pointer.y) || [document.elementFromPoint?.(pointer.x,pointer.y)];
    for (let element of elements) {
      while (element?.shadowRoot) {
        const inner=element.shadowRoot.elementFromPoint?.(pointer.x,pointer.y);
        if (!inner || inner===element) break;
        element=inner;
      }
      if (!element || element===document.body || element===document.documentElement || isFormControlTarget(element) ||
          element.getRootNode?.().host===host || element.closest?.('#wh-hint-quick')) continue;
      const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
      for (let node=walker.nextNode();node;node=walker.nextNode()) {
        const result = wordInNode(node);
        if (result) return result;
      }
    }
    return null;
  }

  // ---------- 悬浮窗（Shadow DOM） ----------
  const WINDOW_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wh-root { position: fixed; z-index: 2147483000; width: 340px; max-width: calc(100vw - 24px);
      background: var(--bg, #1e2430); color: var(--fg, #e6e9ef); border: 1px solid var(--border, #39404f);
      border-radius: 12px; box-shadow: 0 10px 32px rgba(0,0,0,.35); font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
      font-size: 13px; line-height: 1.6; overflow: hidden; display: flex; flex-direction: column;
      max-height: min(65vh, 440px); }
    .wh-header { display: flex; align-items: center; gap: 6px; padding: 8px 10px; cursor: move; user-select: none;
      background: var(--header-bg, #161b26); border-bottom: 1px solid var(--border, #39404f); }
    .wh-word { flex: 1; min-width: 0; font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .wh-btn { border: 0; background: transparent; color: var(--fg-muted, #9aa3b2); cursor: pointer; font-size: 14px; line-height: 1;
      padding: 4px 6px; border-radius: 6px; }
    .wh-btn:hover { background: var(--hover, #2a3242); color: var(--fg, #e6e9ef); }
    .wh-btn.active { color: #f5c453; }
    .wh-body { overflow-y: auto; padding: 9px 11px; min-height: 40px;
      font-size: 12.5px; line-height: 1.5; }
    .wh-preview { color: var(--fg-muted, #9aa3b2); font-size: 11.5px; line-height: 1.5;
      margin-bottom: 8px; }
    .wh-context-label { display: block; margin-bottom: 3px; font-size: 10px; letter-spacing: .04em; opacity: .8; }
    .wh-preview .wh-pw-sentence { overflow-wrap: anywhere; }
    .wh-result { min-height: 32px; }
    .wh-answer strong { color: var(--accent, #7aa2f7); font-weight: 650; }
    .wh-answer blockquote, .wh-answer small { color: var(--fg-muted, #9aa3b2); font-size: .9em; }
    .wh-answer .wh-small { color: var(--fg-muted, #9aa3b2); font-size: .9em; }
    .wh-answer blockquote { margin: 2px 0 7px; }
    .wh-answer a { color: var(--accent, #7aa2f7); text-decoration: underline; }
    .wh-dict summary { cursor: pointer; color: var(--accent); font-size: .87em; margin: 8px 0; }
    .wh-dict blockquote { font-style: italic; margin: 6px 0; }
    .wh-dict footer { font-size: .78em; margin-top: 10px; }
    .wh-dict footer a { color: var(--fg-muted); text-decoration: none; }
    .wh-dict footer a:hover { text-decoration: underline; }
    .wh-answer hr { border: 0; border-top: 1px solid var(--border, #39404f); margin: 8px 0; }
    .wh-answer > :last-child { margin-bottom: 0; }
    .wh-body p { margin: 0 0 6px; }
    .wh-body h1, .wh-body h2, .wh-body h3, .wh-body h4, .wh-body h5, .wh-body h6 { font-size: 12.5px; margin: 6px 0 4px; color: var(--accent, #7aa2f7); }
    .wh-body ul, .wh-body ol { margin: 4px 0 8px; padding-left: 20px; }
    .wh-body li { margin: 2px 0; }
    .wh-body code { background: var(--code-bg, #0f1420); padding: 1px 5px; border-radius: 4px; font-family: Consolas, Monaco, monospace; font-size: 12px; }
    .wh-body pre { background: var(--code-bg, #0f1420); padding: 8px 10px; border-radius: 8px; overflow-x: auto; margin: 6px 0; }
    .wh-body pre code { background: transparent; padding: 0; }
    .wh-body strong { font-weight: 650; }
    .wh-placeholder { color: var(--fg-muted, #9aa3b2); font-size: 12px; }
    .wh-error { color: #f78b8b; white-space: pre-wrap; }
    .wh-footer { display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-top: 1px solid var(--border, #39404f); }
    .wh-status { flex: 1; min-width: 0; font-size: 11px; color: var(--fg-muted, #9aa3b2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .wh-pin { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; }
    .wh-pin svg { width: 16px; height: 16px; transform: rotate(-38deg); transform-origin: 50% 50%;
      transition: transform 180ms ease, color 180ms ease; }
    .wh-root[data-pinned="true"] .wh-pin { color: #f5c453; }
    .wh-root[data-pinned="true"] .wh-pin svg { transform: rotate(0deg); }
    @media (prefers-reduced-motion: reduce) { .wh-pin svg { transition: none; } }
    .wh-root[data-theme="light"] { --bg: #ffffff; --fg: #24292f; --border: #d8dee4; --header-bg: #f6f8fa; --hover: #eef1f4;
      --fg-muted: #6e7781; --accent: #0969da; --code-bg: #f0f2f5; }
    .wh-root[data-theme="dark"] { --bg: #1e2430; --fg: #e6e9ef; --border: #39404f; --header-bg: #161b26; --hover: #2a3242;
      --fg-muted: #9aa3b2; --accent: #7aa2f7; --code-bg: #0f1420; }
  `;

  const ICONS = {
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 2h6l-.8 6 2.8 2.8V13H7v-2.2L9.8 8 9 2Z"/><path d="M12 13v9"/></svg>',
    close: "✕",
    copy: "⧉",
    reload: "↻"
  };

  let host = null, root = null, windowState = { pinned: false, x: null, y: null };
  let busy = false, lastPayload = null, lastSpokenText = "", renderPending = false, latestRenderText = "";

  function ensureHost() {
    if (host) return host;
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.left = "0";
    host.style.top = "0";
    host.style.zIndex = "2147483000";
    host.style.display = "none";
    document.documentElement.appendChild(host);
    root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = WINDOW_CSS;
    root.appendChild(style);
    root.innerHTML += `
      <div class="wh-root" data-theme="${config.windowTheme}" data-pinned="false">
        <div class="wh-header">
          <span class="wh-word" title="选中词">查词</span>
          <button class="wh-btn wh-speak" type="button" title="发音（浏览器朗读）" aria-label="发音" disabled>🔊</button>
          <button class="wh-btn wh-pin" type="button" aria-label="钉住窗口" aria-pressed="false">${ICONS.pin}</button>
          <button class="wh-btn wh-close" title="关闭 (Esc)">${ICONS.close}</button>
        </div>
        <div class="wh-body">
          <div class="wh-preview" style="display:none"><span class="wh-context-label">原句</span><span class="wh-pw-sentence"></span></div>
          <div class="wh-result"><p class="wh-placeholder">指向或选中文字后，使用设置的触发方式。</p></div>
        </div>
        <div class="wh-footer">
          <span class="wh-status"></span>
          <button class="wh-btn wh-copy" title="复制结果">${ICONS.copy}</button>
          <button class="wh-btn wh-reload" title="重新查询">${ICONS.reload}</button>
        </div>
      </div>`;
    // 钉住状态：优先记忆值，其次设置里的默认钉住
    applyTheme();
    applyPinned();
    bindWindowEvents();
    return host;
  }

  function applyTheme() {
    const panel = root?.querySelector(".wh-root");
    if (panel) panel.dataset.theme = config.windowTheme;
  }
  function applyPinned() {
    const panel = root?.querySelector(".wh-root");
    if (!panel) return;
    panel.dataset.pinned = String(windowState.pinned);
    const pin = root?.querySelector(".wh-pin");
    if (pin) {
      pin.setAttribute("aria-pressed", String(windowState.pinned));
      pin.setAttribute("aria-label", windowState.pinned ? "取消钉住" : "钉住窗口");
    }
    if (windowState.pinned && windowState.x != null) {
      panel.style.left = windowState.x + "px";
      panel.style.top = windowState.y + "px";
    }
  }
  async function loadStoredPosition() {
    try {
      const data = await chrome.storage.local.get(POSITION_KEY);
      const position = data[POSITION_KEY];
      if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
        windowState.x = position.x;
        windowState.y = position.y;
        windowState.pinned = Boolean(position.pinned);
        if (root) applyPinned();
      }
    } catch { /* 忽略 */ }
  }
  async function persistPosition() {
    if (!config.rememberPosition) return;
    const panel = root?.querySelector(".wh-root");
    if (!panel) return;
    windowState.x = parseInt(panel.style.left, 10) || 0;
    windowState.y = parseInt(panel.style.top, 10) || 0;
    try {
      await chrome.storage.local.set({ [POSITION_KEY]: { x: windowState.x, y: windowState.y, pinned: windowState.pinned } });
    } catch { /* 忽略 */ }
  }

  function bindWindowEvents() {
    const panel = root.querySelector(".wh-root");
    const header = root.querySelector(".wh-header");
    const pinBtn = root.querySelector(".wh-pin");
    const closeBtn = root.querySelector(".wh-close");
    const copyBtn = root.querySelector(".wh-copy");
    const reloadBtn = root.querySelector(".wh-reload");
    root.querySelector('.wh-speak').addEventListener('click',async event=>{
      event.stopPropagation();
      if(!lastSpokenText)return;
      const message={type:'WH_SPEAK',text:lastSpokenText,textWindow:lastPayload?.textWindow,
        startOffset:lastPayload?.startOffset,endOffset:lastPayload?.endOffset};
      try{
        const reply=embedded?await chrome.runtime.sendMessage(companionId,message):await chrome.runtime.sendMessage(message);
        if(!reply?.ok)updateStatus(`朗读失败：${reply?.error||'无法播放'}`);
        else if(reply.fallback)updateStatus('已切换本地语音');
      }catch(error){updateStatus(`朗读失败：${error.message}`);}
    });

    pinBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      windowState.pinned = !windowState.pinned;
      applyPinned();
      await persistPosition();
    });
    closeBtn.addEventListener("click", (event) => { event.stopPropagation(); hideWindow(); });
    copyBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      const result = getResultText();
      if (!result) { updateStatus("还没有结果可复制"); return; }
      try { await navigator.clipboard.writeText(result); updateStatus("已复制"); }
      catch { copyFallback(result); }
    });
    reloadBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      if (lastPayload) startLookup(lastPayload, true);
    });
    // 拖动：按住标题栏拖动，松手保存位置
    let dragging = false;
    header.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest(".wh-btn")) return;
      dragging = true;
      header.setPointerCapture?.(event.pointerId);
      const panelRect = panel.getBoundingClientRect();
      const offsetX = event.clientX - panelRect.left;
      const offsetY = event.clientY - panelRect.top;
      const onMove = (moveEvent) => {
        if (!dragging) return;
        panel.style.left = clampX(moveEvent.clientX - offsetX, panel.offsetWidth) + "px";
        panel.style.top = clampY(moveEvent.clientY - offsetY, panel.offsetHeight) + "px";
      };
      const onUp = (upEvent) => {
        if (!dragging) return;
        dragging = false;
        header.releasePointerCapture?.(upEvent.pointerId);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        persistPosition();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      event.preventDefault();
    });

    // Esc 关闭（钉住时不自动关）；点击窗外（未钉住时）关闭
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !windowState.pinned && host && host.style.display !== "none") hideWindow();
    }, true);
    document.addEventListener("mousedown", (event) => {
      if (!host || host.style.display === "none") return;
      if (host.contains(event.target)) return;
      if (windowState.pinned) return;
      hideWindow();
    }, true);
  }

  function clampX(value, width) { return Math.max(8, Math.min(value, window.innerWidth - width - 8)); }
  function clampY(value, height) { return Math.max(8, Math.min(value, window.innerHeight - height - 8)); }

  function positionNear(rect) {
    const panel = root.querySelector(".wh-root");
    panel.style.display = "flex";
    const width = panel.offsetWidth || 380;
    const height = panel.offsetHeight || 240;
    let left = rect ? rect.right + 10 : 16;
    let top = rect ? rect.bottom + 10 : 16;
    if (left + width > window.innerWidth - 8) left = Math.max(8, (rect ? rect.left : window.innerWidth / 2) - width - 10);
    if (top + height > window.innerHeight - 8) top = Math.max(8, (rect ? rect.top : window.innerHeight / 2) - height - 10);
    panel.style.left = clampX(left, width) + "px";
    panel.style.top = clampY(top, height) + "px";
    if (config.rememberPosition) persistPosition();
  }

  function showWindow(rect, word, sentence) {
    ensureHost();
    host.style.display = "block";
    root.querySelector(".wh-word").textContent = word || "查词";
    root.querySelector(".wh-word").title = word || "查词";
    root.querySelector('.wh-speak').disabled=!word;
    const panel = root.querySelector(".wh-root");
    if (!windowState.pinned) positionNear(rect);
    else if (windowState.x != null) {
      panel.style.left = windowState.x + "px";
      panel.style.top = windowState.y + "px";
    }
  }
  function hideWindow() {
    if (!host) return;
    host.style.display = "none";
    busy = false;
    closePort();
  }
  function setResult(html, className = "") {
    const result = root.querySelector(".wh-result");
    result.innerHTML = html;
    result.className = "wh-result " + className;
  }
  function showPreview(_word, sentence) {
    const preview = root.querySelector(".wh-preview");
    if (!preview) return;
    preview.style.display = "block";
    const sentenceNode = preview.querySelector(".wh-pw-sentence");
    sentenceNode.textContent = sentence || "（未能截取完整句子）";
    sentenceNode.title = sentence || "";
  }
  function hidePreview() {
    const preview = root.querySelector(".wh-preview");
    if (preview) preview.style.display = "none";
  }
  function updateStatus(text) {
    root.querySelector(".wh-status").textContent = text || "";
  }
  function getResultText() {
    const node = root.querySelector(".wh-result");
    if (!node) return "";
    if (node.classList.contains("wh-error") || node.classList.contains("wh-placeholder")) return "";
    return node.textContent.trim();
  }
  function copyFallback(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try { document.execCommand("copy"); updateStatus("已复制"); } catch { updateStatus("复制失败，请手动选择"); }
    textarea.remove();
  }

  // ---------- 轻量 Markdown 渲染（先转义再结构化，杜绝 XSS） ----------
  function escapeHtml(text) {
    return String(text ?? "").replace(/[&<>"']/gu, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }
  function inline(text) {
    const tokens = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*([^*\n]+)\*|(?<![\p{L}\p{N}])_([^_\n]+)_(?![\p{L}\p{N}])|&lt;(small|smail)&gt;([\s\S]*?)&lt;\/\7&gt;|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/giu;
    return text.replace(tokens, (_match, code, boldStar, boldUnder, strike, italicStar, italicUnder, _tag, small, label, url) => {
      if (code !== undefined) return `<code>${code}</code>`;
      if (boldStar !== undefined || boldUnder !== undefined) return `<strong>${inline(boldStar ?? boldUnder)}</strong>`;
      if (strike !== undefined) return `<del>${inline(strike)}</del>`;
      if (italicStar !== undefined || italicUnder !== undefined) return `<em>${inline(italicStar ?? italicUnder)}</em>`;
      if (small !== undefined) return `<small>${inline(small)}</small>`;
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${inline(label)}</a>`;
    });
  }
  function renderMarkdown(text) {
    const lines = escapeHtml(text).replace(/\r\n?/gu, "\n").split("\n");
    const html = [];
    let inCode = false, codeBuf = [], paragraph = [], quote = [], listTag = null;
    const smallBlocks = [];
    const flushParagraph = () => {
      if (paragraph.length) { html.push(`<p>${inline(paragraph.join("<br>"))}</p>`); paragraph = []; }
    };
    const flushQuote = () => {
      if (quote.length) { html.push(`<blockquote>${inline(quote.join("<br>"))}</blockquote>`); quote = []; }
    };
    const closeList = () => { if (listTag) { html.push(`</${listTag}>`); listTag = null; } };
    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+$/u, "");
      if (/^\s{0,3}```/u.test(line)) {
        if (inCode) {
          html.push(`<pre><code>${codeBuf.join("\n")}</code></pre>`);
          codeBuf = [];
          inCode = false;
        } else {
          flushParagraph(); flushQuote(); closeList(); inCode = true;
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      const smallOpen = line.match(/^\s*&lt;(small|smail)&gt;\s*$/iu);
      const smallClose = line.match(/^\s*&lt;\/(small|smail)&gt;\s*$/iu);
      if (smallOpen) {
        flushParagraph(); flushQuote(); closeList();
        smallBlocks.push(smallOpen[1].toLowerCase());
        html.push('<div class="wh-small">');
        continue;
      }
      if (smallClose && smallBlocks.at(-1) === smallClose[1].toLowerCase()) {
        flushParagraph(); flushQuote(); closeList();
        smallBlocks.pop();
        html.push('</div>');
        continue;
      }
      const quoted = line.match(/^\s{0,3}&gt;[ \t]?(.*)$/u);
      if (quoted) {
        flushParagraph(); closeList(); quote.push(quoted[1]);
        continue;
      }
      flushQuote();
      const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/u);
      if (heading) {
        flushParagraph(); closeList(); html.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
        continue;
      }
      if (/^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/u.test(line)) {
        flushParagraph(); closeList(); html.push("<hr>"); continue;
      }
      const bullet = /^\s{0,3}[-*+]\s+/u.test(line), numbered = /^\s{0,3}\d+[.)]\s+/u.test(line);
      if (bullet || numbered) {
        flushParagraph();
        const nextTag = bullet ? "ul" : "ol";
        if (listTag !== nextTag) { closeList(); listTag = nextTag; html.push(`<${listTag}>`); }
        const item = line.replace(bullet ? /^\s{0,3}[-*+]\s+(?:\d+[.)]\s+)?/u : /^\s{0,3}\d+[.)]\s+/u, "");
        html.push(`<li>${inline(item)}</li>`);
        continue;
      }
      closeList();
      if (/^\s*$/u.test(line)) { flushParagraph(); continue; }
      paragraph.push(line);
    }
    flushParagraph(); flushQuote(); closeList();
    if (inCode) html.push(`<pre><code>${codeBuf.join("\n")}</code></pre>`);
    while (smallBlocks.length) { smallBlocks.pop(); html.push('</div>'); }
    return html.join("");
  }

  // ---------- 查词流程 ----------
  let port = null;
  let currentTaskId = null;
  function closePort() {
    if (port) { try { port.disconnect(); } catch { /* 已断开 */ } port = null; }
  }
  function startLookup(payload, isReload = false) {
    if (busy) closePort();
    closePort();
    ensureHost();
    host.style.display = "block";
    busy = true;
    lastPayload = payload;
    lastSpokenText = payload.word || "";
    currentTaskId = null;
    showWindow(payload.rect, payload.word, payload.sentence || "");
    hidePreview();
    setResult('<p class="wh-placeholder">正在连接…</p>');
    updateStatus("等待查询开始");

    try {
      port = embedded ? chrome.runtime.connect(companionId, { name: "wh-lookup" }) : chrome.runtime.connect({ name: "wh-lookup" });
    } catch {
      setResult('<p class="wh-error">Hint 连接已断开，请刷新当前网页后重试。</p>');
      updateStatus("连接断开");
      busy = false;
      return;
    }
    let accumulated = "";

    port.onMessage.addListener((message) => {
      if (message.type === "config") {
        config = { ...config, ...message.config };
        applyTheme();
        return;
      }
      if (message.type === "start") {
        currentTaskId = message.taskId || null;
        accumulated = "";
        lastSpokenText = message.word || payload.word || "";
        if (message.dictionary) hidePreview();
        else showPreview(message.word || payload.word, message.sentence || "");
        setResult(message.dictionary ? "正在查词典…" : '<p class="wh-placeholder">等待模型首段回复…</p>');
        updateStatus("收到内容后显示");
        return;
      }
      if (message.type === "chunk") {
        if (message.taskId && currentTaskId && message.taskId !== currentTaskId) return;
        accumulated = message.text || "";
        if (accumulated) scheduleRender(accumulated);
        updateStatus("正在输出…");
        return;
      }
      if (message.type === "reasoning") {
        if (message.taskId && currentTaskId && message.taskId !== currentTaskId) return;
        updateStatus("模型正在思考，等待正文…");
        return;
      }
      if (message.type === "done") {
        if (message.taskId && currentTaskId && message.taskId !== currentTaskId) return;
        lastSpokenText = message.word || lastSpokenText;
        accumulated = message.text || accumulated;
        if (message.dictionary) hidePreview();
        else showPreview(message.word || payload.word, message.sentence || "");
        scheduleRender(accumulated, message.dictionary);
        updateStatus(message.cached ? "已缓存结果" : (message.provider ? `完成 · ${message.provider}` : "完成"));
        busy = false;
        closePort();
        return;
      }
      if (message.type === "error") {
        if (message.taskId && currentTaskId && message.taskId !== currentTaskId) return;
        if (message.dictionary) hidePreview();
        else showPreview(message.word || payload.word, message.sentence || "");
        setResult(`<p class="wh-error">${escapeHtml(message.message || "查询失败")}</p>`);
        updateStatus("失败");
        busy = false;
        closePort();
      }
    });
    port.onDisconnect.addListener(() => {
      if (busy && !accumulated) {
        setResult('<p class="wh-error">连接已断开，请重试</p>');
        busy = false;
      }
    });

    port.postMessage({ type: "hello" });
    port.postMessage({
      type: "lookup",
      text: payload.word,
      textWindow: payload.textWindow,
      startOffset: payload.startOffset,
      endOffset: payload.endOffset,
      sourceLanguage: payload.sourceLanguage,
      action: payload.action, translateSentence: payload.translateSentence
    });
  }

  function renderDictionary(text) {
    const lines = text.trim().split("\n");
    const sources = lines.pop();
    const [main, more] = lines.join("\n").split("\n更多释义\n");
    const details = more ? `<details><summary>更多释义</summary>${renderMarkdown(more)}</details>` : "";
    return renderMarkdown(main) + details + `<footer>${renderMarkdown(sources)}</footer>`;
  }

  let latestDictionary = false;
  function scheduleRender(text, dictionary = false) {
    latestDictionary = dictionary;
    latestRenderText = text;
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => {
      if (!renderPending) return;
      renderPending = false;
      if (latestDictionary) setResult(renderDictionary(latestRenderText), "wh-answer wh-dict");
      else setResult(renderMarkdown(latestRenderText), "wh-answer");
    });
  }

  // ---------- 触发逻辑 ----------
  const DOUBLE_DELAY = 300;
  let keyPress = null, pendingTap = null, selectionTimer = null;
  let forceSelectionStyle = null;
  function setForceSelection(enabled) {
    if (!enabled) { forceSelectionStyle?.remove(); forceSelectionStyle = null; return; }
    if (forceSelectionStyle || !document.documentElement) return;
    forceSelectionStyle = document.createElement("style");
    forceSelectionStyle.textContent = `:root *:not(input):not(textarea):not(select):not(button) {
      user-select: text !important; -webkit-user-select: text !important;
    }`;
    document.documentElement.appendChild(forceSelectionStyle);
  }
  function captureSelection() {
    return getSelectionWindow();
  }
  function shortcutPayload(target) {
    const selected = captureSelection();
    if (selected && (!isFormControlTarget(target) || selected.formSelection)) return selected;
    const pointed = pointedWord();
    return pointed ? {...pointed, translateSentence:true} : null;
  }
  function runAction(action, payload) {
    if (!payload) return;
    if (action === "speak") {
      sendSpeech({type:"WH_SPEAK", text:payload.word, textWindow:payload.textWindow,
        startOffset:payload.startOffset, endOffset:payload.endOffset}).then(reply => {
        if (!host || host.style.display === "none") return;
        if (!reply?.ok) updateStatus(`朗读失败：${reply?.error || "无法播放"}`);
        else if (reply.fallback) updateStatus("已切换本地语音");
      }).catch(() => {});
      return;
    }
    hideQuickButton();
    startLookup(action === "translate" ? {...payload, action} : payload);
  }
  // 显示在选区旁的独立查词、翻译按钮，使用鼠标松开时捕获的选区。
  let quickHost = null, quickPayload = null;
  function ensureQuickButton() {
    if (quickHost) return quickHost;
    quickHost = document.createElement("div");
    quickHost.id = "wh-hint-quick";
    quickHost.style.all = "initial";
    quickHost.style.position = "fixed";
    quickHost.style.zIndex = "2147482999";
    const shadow = quickHost.attachShadow({mode:"open"});
    shadow.innerHTML = `<style>
      .actions { display:inline-flex; gap:4px; padding:4px; border-radius:10px; background:#1e2430;
        border:1px solid #39404f; box-shadow:0 4px 14px rgba(0,0,0,.3); }
      button { border:0; border-radius:6px; padding:4px 9px; background:transparent; color:#e6e9ef;
        font:12px system-ui,sans-serif; white-space:nowrap; cursor:pointer; }
      button:hover { background:#384254; } button[hidden] { display:none; }
    </style><div class="actions"><button type="button" data-action="lookup">查词</button><button type="button" data-action="translate">翻译</button></div>`;
    for (const button of shadow.querySelectorAll("button")) {
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => runAction(button.dataset.action, quickPayload));
    }
    document.documentElement.appendChild(quickHost);
    return quickHost;
  }
  function showQuickButton(payload) {
    if (!config.lookupSelectionButton && !config.translateSelectionButton) { hideQuickButton(); return; }
    const button = ensureQuickButton(), rect = payload.rect;
    quickPayload = payload;
    button.shadowRoot.querySelector('[data-action="lookup"]').hidden = !config.lookupSelectionButton;
    button.shadowRoot.querySelector('[data-action="translate"]').hidden = !config.translateSelectionButton;
    button.style.display = "block";
    const width = button.offsetWidth || 70, height = button.offsetHeight || 28;
    let left = rect ? rect.left : 16, top = rect ? rect.bottom + 8 : 16;
    if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
    if (top + height > window.innerHeight - 8) top = Math.max(8, (rect ? rect.top : 16) - height - 8);
    button.style.left = Math.max(8, left) + "px";
    button.style.top = Math.max(8, top) + "px";
  }
  function hideQuickButton() { if (quickHost) quickHost.style.display = "none"; }
  function selectionWordCount(text, limit) {
    const segments = wordSegmenter
      ? wordSegmenter.segment(text)
      : text.matchAll(/[\p{L}\p{N}]+(?:['’‐-][\p{L}\p{N}]+)*/gu);
    let count = 0;
    for (const segment of segments) {
      if (wordSegmenter && !segment.isWordLike) continue;
      if (++count === limit) break;
    }
    return count;
  }
  function cancelSelectionTimer() {
    if (selectionTimer !== null) clearTimeout(selectionTimer);
    selectionTimer = null;
  }
  document.addEventListener("mouseup", event => {
    if (host?.contains(event.target) || quickHost?.contains(event.target)) return;
    if (keyPress) return;
    cancelSelectionTimer();
    const autoSelect = config.lookupAutoSelect || config.translateAutoSelect;
    if (!autoSelect && !config.lookupSelectionButton && !config.translateSelectionButton) {
      hideQuickButton();
      return;
    }
    const payload = captureSelection();
    if (!payload) { hideQuickButton(); return; }
    showQuickButton(payload);
    if (!autoSelect) return;
    const count = selectionWordCount(payload.word, 5);
    const action = count > 4 ? (config.translateAutoSelect ? "translate" : null)
      : count > 0 && config.lookupAutoSelect ? "lookup" : null;
    if (action) selectionTimer = setTimeout(() => {
      selectionTimer = null;
      if (config[`${action}AutoSelect`]) runAction(action, payload);
    }, DOUBLE_DELAY);
  }, true);
  document.addEventListener("dblclick", event => {
    if (host?.contains(event.target) || quickHost?.contains(event.target) || !config.lookupDoubleClick) return;
    const payload = captureSelection();
    if (!payload || selectionWordCount(payload.word, 2) !== 1) return;
    cancelSelectionTimer();
    runAction("lookup", payload);
  }, true);

  function sendSpeech(message) {
    return embedded ? chrome.runtime.sendMessage(companionId, message) : chrome.runtime.sendMessage(message);
  }
  function cancelPendingTap() {
    if (pendingTap) clearTimeout(pendingTap.timer);
    pendingTap = null;
  }
  function eventShortcut(event) {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    return {key, ctrlKey:key !== "Control" && Boolean(event.ctrlKey), altKey:key !== "Alt" && Boolean(event.altKey),
      shiftKey:key !== "Shift" && Boolean(event.shiftKey), metaKey:key !== "Meta" && Boolean(event.metaKey)};
  }
  function sameShortcut(a, b) {
    return Boolean(a && b && a.key === b.key && ["ctrlKey", "altKey", "shiftKey", "metaKey"].every(key => Boolean(a[key]) === Boolean(b[key])));
  }
  function actionFor(shortcut, taps) {
    if (config.ctrlHoldToSpeak && taps === 2 && sameShortcut(shortcut, {key:"Control"})) return "speak";
    return ["lookup", "translate"].find(action => config[`${action}HotkeyEnabled`] &&
      Number(config[`${action}HotkeyTaps`]) === taps && sameShortcut(config[`${action}Hotkey`], shortcut));
  }
  window.addEventListener("keydown", event => {
    const eventKey = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (keyPress && eventKey !== keyPress.shortcut.key) keyPress.used = true;
    if (event.repeat) return;
    const shortcut = eventShortcut(event);
    if (pendingTap && !sameShortcut(pendingTap.shortcut, shortcut)) cancelPendingTap();
    if (!actionFor(shortcut, 1) && !actionFor(shortcut, 2)) return;
    const editable = isFormControlTarget(event.target) || event.target?.isContentEditable ||
      event.target?.closest?.('[contenteditable]:not([contenteditable="false"])');
    if (editable && shortcut.key.length === 1 && !shortcut.ctrlKey && !shortcut.altKey && !shortcut.metaKey) return;
    const first = pendingTap;
    cancelPendingTap();
    const payload = shortcutPayload(event.target) || first?.payload ||
      (shortcut.key === "Control" && host && host.style.display !== "none" && lastSpokenText ? {...lastPayload, word:lastSpokenText} : null);
    if (!payload) return;
    keyPress = {shortcut, payload, first, used:false};
    event.preventDefault();
  }, true);
  window.addEventListener("keyup", event => {
    const eventKey = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (!keyPress || eventKey !== keyPress.shortcut.key) return;
    const press = keyPress;
    keyPress = null;
    if (event.key === "Alt") setForceSelection(false);
    if (press.used) return;
    const single = actionFor(press.shortcut, 1), double = actionFor(press.shortcut, 2);
    if (press.first) {
      if (double) runAction(double, press.payload);
      return;
    }
    if (!double) { if (single) runAction(single, press.payload); return; }
    pendingTap = {shortcut:press.shortcut, payload:press.payload, timer:setTimeout(() => {
      const queued = pendingTap;
      pendingTap = null;
      const action = queued && actionFor(queued.shortcut, 1);
      if (action) runAction(action, queued.payload);
    }, DOUBLE_DELAY)};
  }, true);
  window.addEventListener("blur", () => {
    keyPress = null; cancelPendingTap(); cancelSelectionTimer(); setForceSelection(false);
  }, true);
  window.addEventListener("selectstart", event => {
    if (!keyPress || keyPress.shortcut.key !== "Alt" || isFormControlTarget(event.target) || host?.contains(event.target)) return;
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener("mousedown", event => {
    if (quickHost?.contains(event.target) || host?.contains(event.target)) return;
    cancelSelectionTimer(); cancelPendingTap();
    if (!keyPress) return;
    keyPress.used = true;
    if (!event.altKey || keyPress.shortcut.key !== "Alt" || isFormControlTarget(event.target)) return;
    setForceSelection(true);
  }, true);

  // 页面隐藏时收起
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hideQuickButton();
  });

  // 页面加载只读取轻量设置；真正查词时才创建悬浮窗，避免首屏闪现与无用 DOM。
  loadConfig().then(async (cfg) => {
    await loadStoredPosition();
    if (cfg.startPinned) {
      windowState.pinned = true;
      if (root) applyPinned();
    }
  }).catch(() => {});
})();
