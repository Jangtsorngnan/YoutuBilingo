(() => {
if (window.__bilibiliCaptionsContentLoaded) return;
window.__bilibiliCaptionsContentLoaded = true;

const kick=window.__vcKick;
const visibleKey=kick?'kickPanelVisible':'bilibiliPanelVisible';
const heightKey=kick?'kickPanelHeight':'bilibiliPanelHeight';
let panel;
let frame;
let toggle;
let grip;
let panelVisible = !kick;
let panelHeight = 550;
let panelPreferencesReady = false;
let overlay;
let originalLine;
let ktvOriginal;
let ktvTranslation;
let translatedLine;
let nativeCaptionStyle;
let noteHost = null;
let overlayState = { enabled: false, cues: [], translations: {}, mode: "bilingual", style: {}, videoId: null };
let lastOverlayId = null;
let readyCandidate = null;
let startupRetry = null;

function videoId() {
  if(kick)return kick.context()?.videoId;
  const url = new URL(location.href);
  const match = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
  if (!match) return null;
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("p")) || 1));
  return `bili:${match[1].toLowerCase()}:p${page}`;
}

function videoElement() {
  if(kick)return kick.video();
  return document.querySelector("#bilibili-player video") ||
    document.querySelector(".bpx-player-video-wrap video") || document.querySelector("video");
}

function pageReady() {
  if(kick)return Boolean(videoElement()?.readyState);
  const header = document.querySelector("#biliMainHeader[data-v-app] .bili-header__bar");
  const video = document.querySelector("#bilibili-player video");
  if (document.readyState !== "complete" || !header || !video || video.readyState < 1) {
    readyCandidate = null;
    return false;
  }
  if (!readyCandidate || readyCandidate.header !== header || readyCandidate.video !== video) {
    readyCandidate = { header, video, since: Date.now() };
  }
  const remaining = 600 - (Date.now() - readyCandidate.since);
  if (remaining > 0) { retryStartup(remaining); return false; }
  return true;
}

function retryStartup(delay) {
  if (panel || startupRetry !== null) return;
  startupRetry = setTimeout(() => { startupRetry = null; mountPanel(); }, delay);
}

function makePanelFrame() {
  const element = document.createElement("iframe");
  // Keyboard shortcuts follow focus, while the hovered word belongs to the frame.
  element.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse" && document.hasFocus() && document.activeElement !== element)
      element.focus({ preventScroll: true });
  });
  element.src = chrome.runtime.getURL("sidepanel.html?embedded=1");
  element.allow = "clipboard-read; clipboard-write";
  element.title = kick ? "Kick 字幕" : "B 站字幕复制与翻译";
  return element;
}

function setPanelVisible(visible) {
  panelVisible = visible;
  mountPanel();
  chrome.runtime.sendMessage?.({ type: "PAGE_PREFERENCES_SET", values: { [visibleKey]: visible } })?.catch(() => {});
}

function mountPanel() {
  if (!videoId()) { kick?.hidePanel(); window.__vcPanelLayout?.hide(panel); clearOverlay(); return; }
  if (!panelPreferencesReady) return;
  if (kick) {
    kick.mountPanel(panelVisible,setPanelVisible,makePanelFrame);
    return;
  }
  if (!pageReady()) return;
  const target = document.querySelector("#danmukuBox") || document.querySelector(".right-container");
  const player = document.querySelector("#bilibili-player");
  if (!target && !player?.parentElement) { window.__vcPanelLayout?.hide(panel); return; }
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "bilibili-captions-panel";
    panel.style.cssText = "position:relative;box-sizing:border-box;width:100%;height:550px;margin:10px 0 14px;background:#0e1421;border:1px solid #34445d;border-radius:12px;overflow:hidden;box-shadow:0 7px 24px rgba(0,0,0,.2);";
    frame = makePanelFrame();
    frame.style.cssText = "display:block;width:100%;height:100%;border:0;background:#0e1421;";
    panel.appendChild(frame);
    toggle = document.createElement("button");
    toggle.type = "button";
    toggle.style.cssText = "position:absolute;top:10px;right:8px;z-index:2;border:1px solid #40516a;border-radius:7px;background:#263a56;color:#dce8f8;padding:5px 9px;font:12px system-ui;cursor:pointer;";
    toggle.addEventListener("click", () => setPanelVisible(!panelVisible));
    panel.appendChild(toggle);
    grip = document.createElement("div");
    grip.title = "拖动调整字幕窗口高度；双击恢复默认";
    grip.style.cssText = "position:absolute;right:0;bottom:0;width:28px;height:28px;z-index:3;cursor:ns-resize;touch-action:none;background:linear-gradient(135deg,transparent 45%,#8bb8ff 48%,#8bb8ff 54%,transparent 57%);";
    grip.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = panelHeight;
      grip.setPointerCapture(event.pointerId);
      const move = (current) => {
        panelHeight = Math.max(280, Math.min(1100, Math.round(startHeight + current.clientY - startY)));
        mountPanel();
      };
      const stop = () => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", stop);
        grip.removeEventListener("pointercancel", stop);
        chrome.runtime.sendMessage?.({ type: "PAGE_PREFERENCES_SET", values: { [heightKey]: panelHeight } })?.catch(() => {});
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", stop);
      grip.addEventListener("pointercancel", stop);
    });
    grip.addEventListener("dblclick", () => {
      panelHeight = 550;
      mountPanel();
      chrome.runtime.sendMessage?.({ type: "PAGE_PREFERENCES_SET", values: { [heightKey]: panelHeight } })?.catch(() => {});
    });
    panel.appendChild(grip);
  }
  const height = panelVisible ? `${panelHeight}px` : "46px";
  const display = panelVisible ? "block" : "none";
  const label = panelVisible ? "收起" : "展开";
  if (panel.style.height !== height) panel.style.height = height;
  if (frame.style.display !== display) frame.style.display = display;
  if (grip.style.display !== display) grip.style.display = display;
  if (toggle.textContent !== label) toggle.textContent = label;
  window.__vcPanelLayout.place(panel, target || player.parentElement, {
    after: target ? null : player, height: panel.style.height
  });
}

function activeCue(time) {
  return window.__vcOverlayRenderer.activeCue(overlayState.cues, time, overlayState.translations);
}
function clearOverlay() {
  noteHost?.remove(); noteHost = null;
  overlay?.remove();
  overlay = null;
  nativeCaptionStyle?.remove();
  nativeCaptionStyle = null;
  lastOverlayId = null;
  ktvOriginal = null;
  ktvTranslation = null;
}

function makeKtvLine(line, text, cue, spans) {
  return window.__vcOverlayRenderer.createKtvLine(line, text, cue, spans, overlayState.mode === "learning");
}
function paintKtv(line, time) {
  window.__vcOverlayRenderer.paintKtv(line, time, overlayState.style);
}
function reserveTranslationSpace(...args) {
  window.__vcOverlayRenderer.reserveTranslationSpace(...args);
}
function updateOverlay() {
  if (!overlayState.enabled || overlayState.videoId !== videoId()) { clearOverlay(); return; }
  if (!pageReady()) return;
  const video = videoElement();
  const player = kick ? videoElement()?.parentElement : document.querySelector("#bilibili-player");
  if (!video || !player) return;
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "vct-bilibili-overlay";
    overlay.style.cssText = "position:absolute;z-index:2;pointer-events:none;display:flex;flex-direction:column;align-items:center;text-align:center;box-sizing:border-box;";
    originalLine = document.createElement("div");
    translatedLine = document.createElement("div");
    for (const line of [originalLine, translatedLine]) {
      line.style.cssText = "max-width:100%;padding:2px 10px;border-radius:5px;white-space:pre-wrap;overflow-wrap:anywhere;font-family:Arial,sans-serif;";
      overlay.appendChild(line);
    }
  }
  const controls = player.querySelector?.(".bpx-player-control-wrap");
  if (controls?.parentElement) {
    const level = getComputedStyle(controls).zIndex;
    overlay.style.zIndex = level === "auto" ? "0" : level;
    if (overlay.nextSibling !== controls) controls.parentElement.insertBefore(overlay, controls);
  } else {
    overlay.style.zIndex = kick ? "2" : "2147483646";
    if (overlay.parentElement !== player) player.appendChild(overlay);
  }
  if (!kick && !nativeCaptionStyle) {
    nativeCaptionStyle = document.createElement("style");
    nativeCaptionStyle.textContent = ".bpx-player-subtitle-wrap { visibility:hidden !important; }";
    document.documentElement.appendChild(nativeCaptionStyle);
  }
  const style = overlayState.style;
  const cue = video.ended ? null : activeCue(video.currentTime);
  const translated = cue ? overlayState.translations[cue.id] || "" : "";
  const note = video.ended ? null : window.__vcOverlayRenderer.visibleNote(overlayState.cues, overlayState.notes, video.currentTime, video.playbackRate, style);
  noteHost = window.__vcOverlayRenderer.renderNote(player, note?.text || "", style, noteHost,video);
  const learning = overlayState.mode === "learning";
  const delayed = learning && !video.ended ? window.__vcLearningMode.visibleTranslation(overlayState.cues, overlayState.translations, video.currentTime, video.playbackRate, overlayState.style) : null;
  const renderKey = `${cue?.id ?? -1}:${cue?.text || ''}:${learning ? delayed?.cue.id ?? -1 : ''}`;
  if (renderKey === lastOverlayId && !overlayState.changed && overlay.__vcStyle === style) {
    window.__vcOverlayRenderer.fitCaptionOverlay(overlay,originalLine,translatedLine,style,video);
    paintKtv(ktvOriginal, video.currentTime);
    paintKtv(ktvTranslation, video.currentTime);
    return;
  }
  if (overlay.__vcStyle !== style) {
    window.__vcOverlayRenderer.applyStyle(overlay, originalLine, translatedLine, style);
    overlay.__vcStyle = style;
  }
  lastOverlayId = renderKey ?? null;
  overlayState.changed = false;
  const shownOriginal = overlayState.mode === "translation" && translated ? "" : cue?.text || "";
  const shownTranslation = learning ? (delayed ? `${cue && delayed.cue.id !== cue.id ? "[←] " : ""}${delayed.text}` : "") : overlayState.mode === "original" ? "" : translated;
  ktvOriginal = style.ktvEnabled && cue && shownOriginal
    ? makeKtvLine(originalLine, shownOriginal, cue, cue.wordSpans) : null;
  if (!ktvOriginal) window.__vcOverlayRenderer.setCaptionText(originalLine,shownOriginal);
  ktvTranslation = style.ktvEnabled && cue && shownTranslation && overlayState.mode === "translation"
    ? makeKtvLine(translatedLine, shownTranslation, cue) : null;
  if (!ktvTranslation) window.__vcOverlayRenderer.setCaptionText(translatedLine,shownTranslation);
  const reservedOriginal = overlayState.mode !== "translation" && cue?.reservedOriginal;
  if (reservedOriginal) window.__vcOverlayRenderer.setCaptionText(originalLine,reservedOriginal);
  originalLine.style.visibility = reservedOriginal ? "hidden" : "visible";
  originalLine.style.display = shownOriginal || reservedOriginal ? "block" : "none";

  reserveTranslationSpace(translatedLine, translated, shownTranslation, learning && Boolean(cue), style.translationSize);
  overlay.style.display = shownOriginal || shownTranslation ? "flex" : "none";
  window.__vcOverlayRenderer.fitCaptionOverlay(overlay,originalLine,translatedLine,style,video);
  paintKtv(ktvOriginal, video.currentTime);
  paintKtv(ktvTranslation, video.currentTime);
}

async function copyText(text) {
  const value = String(text ?? "");
  if (!value || value.length > 1_000_000) return false;
  const previousFocus = document.activeElement;
  let copiedExactText = false;
  const input = document.createElement("textarea");
  input.value = value;
  input.setAttribute("readonly", "");
  input.style.cssText = "position:fixed;left:-9999px;opacity:0;";
  document.body.appendChild(input);
  const onCopy = event => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", value);
    event.preventDefault(); event.stopImmediatePropagation();
    copiedExactText = true;
  };
  document.addEventListener?.("copy", onCopy, true);
  try { input.focus(); input.select(); if (document.execCommand?.("copy") && copiedExactText) return true; }
  catch { /* Use Clipboard API if available. */ }
  finally {
    document.removeEventListener?.("copy", onCopy, true);
    input.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
  try { await navigator.clipboard.writeText(value); return true; }
  catch { return false; }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "GET_VIDEO_STATE") {
    const video = videoElement();
    const preview = window.__vcOverlayRenderer?.videoFrame?.(overlay?.parentElement || video, video);
    sendResponse({ videoId: videoId(), playbackRate: video?.playbackRate || 1, time: video?.currentTime ?? 0,
      duration: video?.duration ?? 0, previewWidth:preview?.width, previewHeight:preview?.height, paused: video?.paused ?? true });
  } else if (message.type === "SEEK") {
    const video = videoElement();
    if (video && Number.isFinite(message.time)) video.currentTime = Math.max(0, message.time);
    sendResponse({ ok: Boolean(video) });
  } else if (message.type === "SET_OVERLAY_STYLE") {
    if (overlayState.enabled && message.videoId === overlayState.videoId) {
      overlayState.style = message.style;
      overlayState.changed = true;
      updateOverlay();
    }
    sendResponse({ok:true});
  } else if (message.type === "SET_OVERLAY") {
    overlayState = { enabled: Boolean(message.enabled), videoId: message.videoId,
      cues: (message.cues ?? []).filter((cue) => Number.isFinite(cue.start)).sort((a, b) => a.start - b.start),
      notes: Object.freeze(message.notes ?? {}), translations: message.translations ?? {}, mode: message.mode ?? "bilingual", style: message.style ?? {}, changed: true };
    if (!overlayState.enabled) clearOverlay(); else updateOverlay();
    sendResponse({ ok: true });

  } else if (message.type === "COPY_TEXT") {
    copyText(message.text).then((ok) => sendResponse({ ok })).catch(() => sendResponse({ ok: false }));
    return true;
  }
});

let panelLayoutFrame = null;
function schedulePanelLayout() {
  if (panelLayoutFrame !== null) return;
  panelLayoutFrame = requestAnimationFrame(() => { panelLayoutFrame = null; mountPanel(); });
}
function refreshPlayerSize() {
  schedulePanelLayout();
  if (overlayState.enabled) updateOverlay();
}
window.addEventListener?.("resize", refreshPlayerSize);
window.addEventListener?.("scroll", schedulePanelLayout, { passive: true });
window.addEventListener?.("load", mountPanel);
document.addEventListener?.("fullscreenchange", refreshPlayerSize);
document.addEventListener?.("loadedmetadata", mountPanel, true);
setInterval(mountPanel, 1000);
setInterval(() => { if (overlayState.enabled) updateOverlay(); }, 80);
function restorePanelPreferences(result) {
  if (result?.ok) {
    const data = result.values;
    panelVisible = data[visibleKey] ?? !kick;
    if (Number.isFinite(data[heightKey])) panelHeight = Math.max(280, Math.min(1100, data[heightKey]));
  }
  panelPreferencesReady = true;
  mountPanel();
}
chrome.runtime.sendMessage({ type: "PAGE_PREFERENCES_GET" }).then(restorePanelPreferences, () => restorePanelPreferences(null));
})();

