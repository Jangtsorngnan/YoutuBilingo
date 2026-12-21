(() => {
if (window.__youtubeBilingualContentLoaded) return;
window.__youtubeBilingualContentLoaded = true;

const overlayState = {
  enabled: false,
  videoId: null,
  cues: [],
  translations: {},
  mode: "bilingual",
  style: {}
};

try { performance.setResourceTimingBufferSize(2000); } catch { /* 浏览器可能不支持 */ }

let overlayHost;
let noteHost = null;
let originalLine;
let translationLine;
let nativeCaptionStyle;
let attachedVideo;
let currentCueId = -1;
let overlayFrameId = null;
let ktvOriginal = null;
let ktvTranslation = null;
let panelHost;
let panelFrame;
let panelToggle;
let panelTitle;
let panelGrip;
let panelVisible = true;
let panelSize = { width: null, height: 570 };
let panelSizeRevision=0,panelVisibilityRevision=0;
let panelInSidebar = false;
let autoSkipAds = false;
let adPreferenceRevision = 0;
const skippedButtons = new WeakMap();
let adSeekAttempt = null;
let observedAdPlayer = null;
let adObserver = null;
let adCheckPending = false;
const adSkipStatus = { enabled: false, buttonFound: false, clicks: 0, seeks: 0, action: "waiting-preference" };
const adSkipEvents = [];
const trustedAdInput = Boolean(chrome.runtime.getManifest?.().permissions?.includes("debugger"));
let trustedAdClickPending = false;
let lastTrustedAdClick = -Infinity;
function recordAdSkipEvent(action, error) {
  adSkipStatus.action = action;
  adSkipEvents.push({ at: new Date().toISOString(), action, error: error?.name || undefined });
  if (adSkipEvents.length > 40) adSkipEvents.shift();
}

function adSkipDiagnostics() {
  const player = document.querySelector("#movie_player") || document.querySelector(".html5-video-player");
  const video = player?.querySelector?.("video");
  const candidates = [...(player?.querySelectorAll?.(".ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-skip-ad-button-modern, .videoAdUiSkipButton, .ytp-ad-skip-button-container, .ytp-ad-skip-button-slot, button, [role='button']") || [])]
    .filter(node => /skip|跳过|跳過|略過/iu.test([node.className, node.getAttribute?.("aria-label"), node.getAttribute?.("title"), node.innerText, node.textContent].join(" "))).slice(0, 12)
    .map(node => {
      const rect = node.getBoundingClientRect?.();
      const css = typeof getComputedStyle === "function" ? getComputedStyle(node) : null;
      const hiddenParents = [];
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        const style = typeof getComputedStyle === "function" ? getComputedStyle(parent) : null;
        if (parent.hidden || parent.getAttribute?.("aria-hidden") === "true" || style?.display === "none" || style?.visibility === "hidden" || style?.opacity === "0") hiddenParents.push(parent.tagName);
        if (parent === player) break;
      }
      const label = value => String(value || "").replace(/\s+/gu, " ").slice(0, 80);
      return { tag: node.tagName, classes: label(node.className), ariaLabel: label(node.getAttribute?.("aria-label")), title: label(node.getAttribute?.("title")), text: label(node.innerText || node.textContent),
        disabled: Boolean(node.disabled || node.getAttribute?.("aria-disabled") === "true"), connected: node.isConnected !== false,
        width: rect?.width, height: rect?.height, display: css?.display, visibility: css?.visibility, opacity: css?.opacity, pointerEvents: css?.pointerEvents, hiddenParents };
    });
  return { contentVersion: "0.11.11", extensionVersion: chrome.runtime.getManifest?.().version,
    status: { ...adSkipStatus, enabled: autoSkipAds, trustedInput: trustedAdInput }, playerFound: Boolean(player), playerClasses: String(player?.className || "").slice(0, 250), adFlag: youtubeAdShowing(player),
    media: { time: Number.isFinite(video?.currentTime) ? video.currentTime : null, duration: Number.isFinite(video?.duration) ? video.duration : null, ended: video?.ended },
    candidates, events: [...adSkipEvents] };
}

function youtubeAdShowing(player) {
  return Boolean(player?.classList?.contains("ad-showing") || player?.classList?.contains("ad-interrupting"));
}

function observeAdPlayer(player) {
  if (observedAdPlayer === player || typeof MutationObserver !== "function") return;
  adObserver?.disconnect();
  observedAdPlayer = player;
  if (!player) return;
  adObserver = new MutationObserver(mutations => {
    if (!mutations.some(mutation => mutation.target === player ||
        mutation.target.closest?.(".video-ads, .ytp-ad-module, .ytp-ad-skip-button-container, .ytp-ad-skip-button-slot"))) return;
    if (adCheckPending) return;
    adCheckPending = true;
    setTimeout(() => { adCheckPending = false; skipAvailableAd(); }, 0);
  });
  adObserver.observe(player, { childList: true, subtree: true, attributes: true,
    attributeFilter: ["class", "style", "hidden", "disabled", "aria-disabled", "aria-hidden"] });
}

function finishAdSegment(player, availableSkip = false) {
  if (!availableSkip && !youtubeAdShowing(player)) { adSeekAttempt = null; return; }
  // Require visible ad UI as well as the player's ad flag. A stale flag alone
  // must never seek the main video. Long/unknown streams wait for a Skip button.
  const markers = player.querySelectorAll?.(".ytp-ad-player-overlay, .ytp-ad-text, .ytp-ad-preview-container, .ytp-ad-simple-ad-badge, .ytp-ad-duration-remaining") || [];
  const marker = [...markers].find(node => {
    if (node.isConnected === false || !node.getClientRects?.().length || node.closest?.("[hidden], [aria-hidden='true']")) return false;
    for (let element = node; element; element = element.parentElement) {
      const computed = typeof getComputedStyle === "function" ? getComputedStyle(element) : null;
      if (computed?.display === "none" || computed?.visibility === "hidden" || computed?.opacity === "0") return false;
      if (element === player) break;
    }
    return true;
  });
  if (!marker && !availableSkip) return;
  const video = player.querySelector?.("video");
  const duration = video?.duration;
  if (!video || video.ended || !Number.isFinite(duration) || duration <= 0 || (!availableSkip && duration > 180) ||
      !Number.isFinite(video.currentTime) || duration - video.currentTime < .15) return;
  const now = Date.now(), source = video.currentSrc || video.src || "";
  if (adSeekAttempt?.video === video) {
    // Do not act again on the same finished media or a source swap while the
    // previous ad UI is still being removed; a new ad must start near zero.
    const sameMedia = adSeekAttempt.source === source && adSeekAttempt.duration === duration;
    if (sameMedia && (video.currentTime > 1 || now - adSeekAttempt.at < 2000)) return;
    if (!sameMedia && video.currentTime > 1) return;
  }
  if (!autoSkipAds || (!availableSkip && !youtubeAdShowing(player))) return;
  try {
    video.currentTime = Math.max(0, duration - .05);
    adSeekAttempt = { video, source, duration, at: now };
    adSkipStatus.seeks++;
    recordAdSkipEvent("seek-attempted");
  } catch (error) { recordAdSkipEvent("seek-error", error); }
}

function skipAvailableAd() {
  const player = document.querySelector("#movie_player") || document.querySelector(".html5-video-player");
  observeAdPlayer(player);
  if (!youtubeAdShowing(player)) adSeekAttempt = null;
  adSkipStatus.enabled = autoSkipAds;
  adSkipStatus.buttonFound = false;
  if (!autoSkipAds) return;
  if (!player?.querySelectorAll) return;
  const buttons = [...player.querySelectorAll(
    ".ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-skip-ad-button-modern, .videoAdUiSkipButton, " +
    ".ytp-ad-skip-button-slot button, .ytp-ad-skip-button-slot [role='button'], " +
    ".ytp-ad-skip-button-container button, .ytp-ad-skip-button-container [role='button']"
  )];
  for (const control of player.querySelectorAll("button, [role='button'], .ytp-ad-skip-button-container, .ytp-ad-skip-button-slot")) {
    const inAd = youtubeAdShowing(player) ||
      control.closest?.(".video-ads, .ytp-ad-module");
    const labels = [control.getAttribute("aria-label"), control.getAttribute("title"), control.innerText, control.textContent];
    if (inAd && labels.some(value => /^(?:skip(?:\s+(?:ads?|advertisements?))?|跳过(?:广告)?|跳過(?:廣告)?|略過(?:廣告)?)$/iu.test(
      String(value || "").replace(/[\u200b-\u200f\u202a-\u202e]/gu, "").replace(/[›»❯→]+\s*$/u, "").replace(/\s+/gu, " ").trim()))) buttons.push(control);
  }
  const targets = new Set(buttons.map(control =>
    control.closest?.("button, [role='button']") || control.querySelector?.("button, [role='button']") || control));
  for (const button of targets) {
    if (button.disabled || button.getAttribute("aria-disabled") === "true" ||
        button.isConnected === false || !button.getClientRects?.().length ||
        button.closest?.("[hidden], [aria-hidden='true']") || typeof button.click !== "function") { skippedButtons.delete(button); continue; }
    const rect = button.getBoundingClientRect?.();
    if (rect && (!rect.width || !rect.height)) { skippedButtons.delete(button); continue; }
    let hidden = false;
    for (let element = button; element; element = element.parentElement) {
      const computed = typeof getComputedStyle === "function" ? getComputedStyle(element) : null;
      if (computed?.display === "none" || computed?.visibility === "hidden" ||
          Number(computed?.opacity) === 0 || (element === button && computed?.pointerEvents === "none")) {
        hidden = true;
        break;
      }
      if (element === player) break;
    }
    if (hidden) { skippedButtons.delete(button); continue; }
    adSkipStatus.buttonFound = true;
    const now = Date.now();
    if (trustedAdInput) {
      if (trustedAdClickPending || now - lastTrustedAdClick < 2000) return;
      trustedAdClickPending = true; lastTrustedAdClick = now;
      chrome.runtime.sendMessage({type:"YOUTUBE_TRUSTED_AD_CLICK"}).then(result => {
        if (result?.clicked) { adSkipStatus.clicks++; recordAdSkipEvent("browser-click-dispatched"); }
        else recordAdSkipEvent(`browser-click-${result?.reason || "unavailable"}`);
      }).catch(error => recordAdSkipEvent("browser-click-error",error)).finally(() => {trustedAdClickPending=false;});
      return;
    }
    const previous = skippedButtons.get(button);
    if (previous && now - previous.at < 1200) return;
    const video = player.querySelector?.("video");
    const media = { video, source: video?.currentSrc || video?.src || "", duration: video?.duration };
    const changedMedia = Boolean(previous?.video && (previous.video !== media.video || previous.source !== media.source || previous.duration !== media.duration));
    const seekBlocked = previous?.seekBlocked || changedMedia;
    // A click is only an attempt. If the same available control and same media
    // remain after the grace period, try the ad-end path instead of looping clicks.
    if (!seekBlocked && previous?.video && previous.video === media.video && previous.source === media.source && previous.duration === media.duration) {
      finishAdSegment(player, true);
    }
    try { button.click(); } catch (error) { recordAdSkipEvent("click-error", error); continue; }
    skippedButtons.set(button, { at: now, ...media, seekBlocked });
    adSkipStatus.clicks++;
    recordAdSkipEvent("click-attempted");
    return;
  }
  finishAdSegment(player);
}

function clampPanelSize(width, height) {
  const viewportWidth = Math.max(320, window.innerWidth || 1440);
  return {
    width: Math.max(320, Math.min(viewportWidth - 24, Math.round(width))),
    height: Math.max(280, Math.min(1100, Math.round(height)))
  };
}

function savePanelSize() {
  panelSizeRevision++;
  chrome.runtime.sendMessage?.({ type: "PAGE_PREFERENCES_SET", values: { captionPanelSize: panelSize } })?.catch(() => {});
}

// Scroll and periodic refresh still measure the external YouTube layout, but
// an unchanged panel should not rewrite DOM attributes or replace label nodes.
function setPanelValue(target, property, value) {
  if (target[property] !== value) target[property] = value;
}

function ensurePanel() {
  if (!currentVideoId()) {
    window.__vcPanelLayout?.hide(panelHost);
    return;
  }
  const secondary = document.querySelector("ytd-watch-flexy #secondary");
  const wideSidebar = Boolean(secondary && secondary.getBoundingClientRect().width > 250);
  const mountTarget = wideSidebar ? secondary
    : document.querySelector("ytd-watch-flexy #below")
      || document.querySelector("ytd-watch-flexy #primary-inner");
  if (!mountTarget) {
    window.__vcPanelLayout?.hide(panelHost);
    return;
  }
  if (!panelHost) {
    panelHost = document.createElement("div");
    panelHost.id = "youtube-bilingual-panel";
    panelHost.style.cssText = "position:relative;width:100%;height:570px;margin:0 0 14px;background:#0e1421;border:1px solid #34445d;border-radius:12px;overflow:hidden;box-shadow:0 7px 24px rgba(0,0,0,.2);";
    panelFrame = document.createElement("iframe");
    // Keyboard shortcuts follow focus, while the hovered word belongs to the frame.
    panelFrame.addEventListener("pointerenter", event => {
      if (event.pointerType === "mouse" && document.hasFocus() && document.activeElement !== panelFrame)
        panelFrame.focus({ preventScroll: true });
    });
    panelFrame.src = chrome.runtime.getURL("sidepanel.html?embedded=1");
    panelFrame.allow = "clipboard-read; clipboard-write";
    panelFrame.title = "YoutuBilingo 字幕列表";
    panelFrame.style.cssText = "display:block;width:100%;height:100%;border:0;background:#0e1421;";
    panelHost.appendChild(panelFrame);
    panelToggle = document.createElement("button");
    panelToggle.type = "button";
    panelToggle.textContent = "收起字幕";
    panelToggle.style.cssText = "position:absolute;top:10px;right:8px;z-index:2;border:1px solid #40516a;border-radius:7px;background:#263a56;color:#dce8f8;padding:5px 9px;font:12px system-ui;cursor:pointer;";
    panelToggle.addEventListener("click", () => togglePanel());
    panelHost.appendChild(panelToggle);
    panelTitle = document.createElement("div");
    panelTitle.textContent = "YoutuBilingo 双语字幕";
    panelTitle.style.cssText = "position:absolute;top:13px;left:12px;color:#e5e7eb;font:600 14px system-ui;";
    panelHost.appendChild(panelTitle);
    panelGrip = document.createElement("div");
    panelGrip.title = "拖动调整字幕窗口大小；双击恢复默认";
    panelGrip.setAttribute("role", "separator");
    panelGrip.setAttribute("aria-label", "拖动调整字幕窗口大小；双击恢复默认");
    panelGrip.style.cssText = "position:absolute;bottom:0;width:26px;height:26px;z-index:3;cursor:nwse-resize;background:linear-gradient(135deg,transparent 45%,#8bb8ff 48%,#8bb8ff 54%,transparent 57%);touch-action:none;";
    panelGrip.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      panelSizeRevision++;
      event.preventDefault();
      const rect = panelHost.getBoundingClientRect();
      const start = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height };
      panelGrip.setPointerCapture(event.pointerId);
      const move = (current) => {
        const direction = panelInSidebar ? -1 : 1;
        panelSize = clampPanelSize(start.width + direction * (current.clientX - start.x),
          start.height + current.clientY - start.y);
        ensurePanel();
      };
      const stop = () => {
        panelGrip.removeEventListener("pointermove", move);
        panelGrip.removeEventListener("pointerup", stop);
        panelGrip.removeEventListener("pointercancel", stop);
        savePanelSize();
      };
      panelGrip.addEventListener("pointermove", move);
      panelGrip.addEventListener("pointerup", stop);
      panelGrip.addEventListener("pointercancel", stop);
    });
    panelGrip.addEventListener("dblclick", () => {
      panelSize = { width: null, height: 570 };
      ensurePanel();
      savePanelSize();
    });
    panelHost.appendChild(panelGrip);
  }

  panelInSidebar = wideSidebar;
  const width = panelSize.width === null ? null : clampPanelSize(panelSize.width, panelSize.height).width;
  const height = panelVisible ? `${panelSize.height}px` : "46px";
  setPanelValue(panelHost.style, "height", height);
  setPanelValue(panelFrame.style, "display", panelVisible ? "block" : "none");
  setPanelValue(panelGrip.style, "display", panelVisible ? "block" : "none");
  setPanelValue(panelGrip.style, "left", wideSidebar ? "0px" : "auto");
  setPanelValue(panelGrip.style, "right", wideSidebar ? "auto" : "0px");
  setPanelValue(panelGrip.style, "cursor", wideSidebar ? "nesw-resize" : "nwse-resize");
  setPanelValue(panelToggle.style, "display", "block");
  setPanelValue(panelToggle, "textContent", panelVisible ? "收起" : "展开");
  setPanelValue(panelToggle, "title", panelVisible ? "收起字幕列表" : "展开字幕列表");
  setPanelValue(panelTitle.style, "display", panelVisible ? "none" : "block");
  window.__vcPanelLayout.place(panelHost, mountTarget, {
    width: width === null ? "100%" : `${width}px`, height, alignRight: wideSidebar
  });
}

function togglePanel() {
  panelVisibilityRevision++;
  panelVisible = !panelVisible;
  ensurePanel();
  chrome.runtime.sendMessage?.({ type: "PAGE_PREFERENCES_SET", values: { captionPanelVisible: panelVisible } })?.catch(() => {});
}

function currentVideoId() {
  const url = new URL(location.href);
  return url.searchParams.get("v") || url.pathname.match(/^\/(?:shorts|live|embed)\/([^/?]+)/)?.[1] || null;
}

function getVideo() {
  return document.querySelector("#movie_player video.html5-main-video")
    || document.querySelector("#movie_player video") || document.querySelector("video");
}

async function copyTextOnPage(text) {
  const value = String(text ?? "");
  if (!value || value.length > 1_000_000) return false;
  const previousFocus = document.activeElement;
  let copiedExactText = false;
  const input = document.createElement("textarea");
  input.value = value;
  input.setAttribute("readonly", "");
  input.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;";
  document.body.appendChild(input);
  const onCopy = event => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", value);
    event.preventDefault(); event.stopImmediatePropagation();
    copiedExactText = true;
  };
  document.addEventListener?.("copy", onCopy, true);
  try {
    input.focus();
    input.select();
    if (document.execCommand?.("copy") && copiedExactText) return true;
  } catch { /* 尝试异步剪贴板 */ }
  finally {
    document.removeEventListener?.("copy", onCopy, true);
    input.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
  try {
    const policy = document.permissionsPolicy ?? document.featurePolicy;
    if (policy?.allowsFeature && !policy.allowsFeature("clipboard-write")) return false;
    await navigator.clipboard.writeText(value);
    return true;
  } catch { return false; }
}

async function fetchYouTubeTrack(baseUrl) {
  const base = new URL(baseUrl, location.href);
  if (!/(^|\.)youtube\.com$/.test(base.hostname) || base.pathname !== "/api/timedtext") {
    throw new Error("字幕地址不属于 YouTube");
  }
  const requestTrack = async (sourceUrl) => {
    const url = new URL(sourceUrl);
    for (const format of ["json3", "vtt"]) {
      url.searchParams.set("fmt", format);
      try {
        const response = await fetch(url.toString(), { credentials: "include" });
        if (!response.ok) continue;
        const text = await response.text();
        if (!text.trim()) continue;
        if (format === "vtt" && text.includes("-->")) {
          return { formats: [{ format, text }] };
        } else if (format === "json3") {
          try {
            const payload = JSON.parse(text);
            if (!Array.isArray(payload.events) || !payload.events.some((event) =>
              event.tStartMs !== null && event.tStartMs !== undefined &&
              Number.isFinite(Number(event.tStartMs)) &&
              event.segs?.some((segment) => String(segment.utf8 ?? "").trim()))) continue;
            return { formats: [{ format, text }] };
          } catch { /* 有些轨道不支持 JSON3 */ }
        }
      } catch { /* 继续尝试另一种格式或播放器实际请求 */ }
    }
    return null;
  };

  const direct = await requestTrack(base);
  if (direct) return direct;

  const nativeRequest = () => {
    const targetVideo = base.searchParams.get("v") || currentVideoId();
    const targetLang = base.searchParams.get("lang");
    const urls = performance.getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((name) => {
        try {
          const url = new URL(name);
          return url.pathname === "/api/timedtext" && url.searchParams.get("v") === targetVideo && url.searchParams.has("pot");
        } catch { return false; }
      });
    return urls.reverse().find((name) => new URL(name).searchParams.get("lang") === targetLang) || urls[0] || null;
  };

  let playerUrl = nativeRequest();
  if (!playerUrl) {
    const button = document.querySelector(".ytp-subtitles-button");
    if (button) {
      const wasEnabled = button.getAttribute("aria-pressed") === "true";
      if (wasEnabled) {
        button.click();
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      button.click();
      try {
        for (let attempt = 0; attempt < 30 && !playerUrl; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 120));
          playerUrl = nativeRequest();
        }
      } finally {
        if (!wasEnabled && button.getAttribute("aria-pressed") === "true") button.click();
      }
    }
  }
  if (!playerUrl) throw new Error("YouTube 未提供可读取的字幕请求；请在播放器打开 CC 后点刷新字幕");

  const native = new URL(playerUrl);
  const sameTrack = native.searchParams.get("lang") === base.searchParams.get("lang")
    && native.searchParams.get("kind") === base.searchParams.get("kind");
  const retryUrl = sameTrack ? native : new URL(base);
  if (!sameTrack) {
    for (const key of ["pot", "potc", "c", "cver"]) {
      if (native.searchParams.has(key)) retryUrl.searchParams.set(key, native.searchParams.get(key));
    }
  }
  if (!base.searchParams.has("tlang")) retryUrl.searchParams.delete("tlang");
  const retried = await requestTrack(retryUrl);
  if (retried) return retried;
  throw new Error("YouTube 返回了空字幕；请在播放器打开 CC 后点刷新字幕");
}

function activeCue(cues, time, translations) {
  return window.__vcOverlayRenderer.activeCue(cues, time, translations);
}
function ensureOverlay() {
  const player = document.querySelector("#movie_player");
  if (!player) return;
  if (!overlayHost) {
    overlayHost = document.createElement("div");
    overlayHost.id = "vct-bilingual-overlay";
    overlayHost.style.cssText = "position:absolute;z-index:2;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;box-sizing:border-box;";
    const shadow = overlayHost.attachShadow({ mode: "open" });
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "display:flex;flex-direction:column;gap:3px;align-items:center;width:100%;";
    originalLine = document.createElement("div");
    translationLine = document.createElement("div");
    for (const line of [originalLine, translationLine]) {
      line.style.cssText = "max-width:100%;padding:2px 10px;border-radius:5px;box-decoration-break:clone;white-space:pre-wrap;overflow-wrap:anywhere;font-family:Arial, sans-serif;";
      wrapper.appendChild(line);
    }
    shadow.appendChild(wrapper);
  }
  const controls = player.querySelector?.(".ytp-chrome-bottom");
  if (controls?.parentElement) {
    const level = getComputedStyle(controls).zIndex;
    overlayHost.style.zIndex = level === "auto" ? "0" : level;
    if (overlayHost.nextSibling !== controls) controls.parentElement.insertBefore(overlayHost, controls);
  } else {
    overlayHost.style.zIndex = "2147483646";
    if (overlayHost.parentElement !== player) player.appendChild(overlayHost);
  }
  if (!nativeCaptionStyle) {
    nativeCaptionStyle = document.createElement("style");
    nativeCaptionStyle.textContent = ".ytp-caption-window-container { visibility: hidden !important; }";
    document.documentElement.appendChild(nativeCaptionStyle);
  }
  applyStyle();
}

function applyStyle() {
  if (overlayHost) window.__vcOverlayRenderer.applyStyle(overlayHost, originalLine, translationLine, overlayState.style);
}
function clearOverlay() {
  noteHost?.remove(); noteHost = null;
  if (overlayFrameId !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(overlayFrameId);
  overlayFrameId = null;
  overlayHost?.remove();
  nativeCaptionStyle?.remove();
  nativeCaptionStyle = undefined;
  currentCueId = -1;
  ktvOriginal = null;
  ktvTranslation = null;
}

function createKtvLine(line, text, cue, wordSpans) {
  return window.__vcOverlayRenderer.createKtvLine(line, text, cue, wordSpans, overlayState.mode === "learning");
}
function paintKtv(line, time) {
  // updateOverlay fits both lines before painting; do not measure again per frame.
  window.__vcOverlayRenderer.paintKtv(line, time, overlayState.style, { layout: false });
}
function reserveTranslationSpace(...args) {
  window.__vcOverlayRenderer.reserveTranslationSpace(...args);
}
function updateOverlay() {
  if (!overlayState.enabled || overlayState.videoId !== currentVideoId()) {
    clearOverlay();
    return;
  }
  const video = getVideo();
  if (!video) return;
  if (youtubeAdShowing(document.querySelector("#movie_player"))) {
    clearOverlay();
    return;
  }
  const cue = video.ended ? null : activeCue(overlayState.cues, video.currentTime, overlayState.translations);
  const note = video.ended ? null : window.__vcOverlayRenderer.visibleNote(overlayState.cues, overlayState.notes, video.currentTime, video.playbackRate, overlayState.style);
  noteHost = window.__vcOverlayRenderer.renderNote(document.querySelector("#movie_player"), note?.text || "", overlayState.style, noteHost,video);
  const learning = overlayState.mode === "learning";
  const delayed = learning && !video.ended ? window.__vcLearningMode.visibleTranslation(overlayState.cues, overlayState.translations, video.currentTime, video.playbackRate, overlayState.style) : null;
  const renderKey = `${cue?.id ?? -1}:${cue?.text || ''}:${learning ? delayed?.cue.id ?? -1 : ''}`;
  if (renderKey === currentCueId && overlayHost?.isConnected) {
    window.__vcOverlayRenderer.fitCaptionOverlay(overlayHost,originalLine,translationLine,overlayState.style,video);
    paintKtv(ktvOriginal, video.currentTime);
    paintKtv(ktvTranslation, video.currentTime);
    return;
  }
  ensureOverlay();
  if (!overlayHost?.isConnected) return;
  currentCueId = renderKey ?? -1;
  const original = cue?.text || "";
  const translation = cue ? (overlayState.translations[cue.id] || "") : "";
  const shownOriginal = overlayState.mode === "translation" && translation ? "" : original;
  const shownTranslation = learning ? (delayed ? `${cue && delayed.cue.id !== cue.id ? "[←] " : ""}${delayed.text}` : "") : overlayState.mode === "original" ? "" : translation;
  ktvOriginal = overlayState.style.ktvEnabled && cue && shownOriginal
    ? createKtvLine(originalLine, shownOriginal, cue, cue.wordSpans) : null;
  if (!ktvOriginal) window.__vcOverlayRenderer.setCaptionText(originalLine,shownOriginal);
  ktvTranslation = overlayState.style.ktvEnabled && cue && shownTranslation && overlayState.mode === "translation"
    ? createKtvLine(translationLine, shownTranslation, cue) : null;
  if (!ktvTranslation) window.__vcOverlayRenderer.setCaptionText(translationLine,shownTranslation);
  const reservedOriginal = overlayState.mode !== "translation" && cue?.reservedOriginal;
  if (reservedOriginal) window.__vcOverlayRenderer.setCaptionText(originalLine,reservedOriginal);
  originalLine.style.visibility = reservedOriginal ? "hidden" : "visible";
  originalLine.style.display = shownOriginal || reservedOriginal ? "block" : "none";
  reserveTranslationSpace(translationLine, translation, shownTranslation, learning && Boolean(cue), overlayState.style.translationSize);
  overlayHost.style.display = shownOriginal || shownTranslation ? "flex" : "none";
  window.__vcOverlayRenderer.fitCaptionOverlay(overlayHost,originalLine,translationLine,overlayState.style,video);
  paintKtv(ktvOriginal, video.currentTime);
  paintKtv(ktvTranslation, video.currentTime);
}

function overlayTick() {
  overlayFrameId = null;
  if (!overlayState.enabled) return;
  updateOverlay();
  startOverlayTick();
}

function startOverlayTick() {
  if (overlayFrameId !== null || !overlayState.enabled || document.hidden ||
      getVideo()?.paused || typeof requestAnimationFrame !== "function") return;
  overlayFrameId = requestAnimationFrame(overlayTick);
}

function attachVideo() {
  const video = getVideo();
  if (video === attachedVideo) return;
  attachedVideo?.removeEventListener("timeupdate", updateOverlay);
  attachedVideo?.removeEventListener("seeked", updateOverlay);
  attachedVideo?.removeEventListener("ended", updateOverlay);
  attachedVideo?.removeEventListener("play", startOverlayTick);
  attachedVideo = video;
  video?.addEventListener("timeupdate", updateOverlay);
  video?.addEventListener("seeked", updateOverlay);
  video?.addEventListener("ended", updateOverlay);
  video?.addEventListener("play", startOverlayTick);
  updateOverlay();
  startOverlayTick();
}

document.addEventListener?.("visibilitychange", startOverlayTick);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "GET_AD_SKIP_DIAGNOSTICS") {
    sendResponse(adSkipDiagnostics());
  } else if (message.type === "GET_VIDEO_STATE") {
    const video = getVideo();
    const preview = window.__vcOverlayRenderer?.videoFrame?.(overlayHost?.parentElement || document.querySelector("#movie_player") || video, video);
    sendResponse({
      videoId: currentVideoId(),
      adShowing: youtubeAdShowing(document.querySelector("#movie_player")),
      adSkip: { ...adSkipStatus, enabled: autoSkipAds, trustedInput: trustedAdInput },
      playbackRate: video?.playbackRate || 1, time: video?.currentTime ?? null,
      seeking: video?.seeking === true,
      duration: video?.duration ?? 0, previewWidth:preview?.width, previewHeight:preview?.height,
      paused: video?.paused ?? true
    });
  } else if (message.type === "SEEK") {
    const video = getVideo();
    if (video && Number.isFinite(message.time)) video.currentTime = Math.max(0, message.time);
    sendResponse({ ok: Boolean(video) });
  } else if (message.type === "SET_AD_SKIP") {
    if (typeof message.enabled === "boolean") {
      ++adPreferenceRevision;
      autoSkipAds = message.enabled;
      if (!autoSkipAds) adSeekAttempt = null;
      recordAdSkipEvent(autoSkipAds ? "switch-enabled" : "switch-disabled");
    }
    sendResponse({ ok: true, enabled: autoSkipAds });
  } else if (message.type === "SET_OVERLAY_STYLE") {
    if (overlayState.enabled && message.videoId === overlayState.videoId) {
      overlayState.style = message.style;
      currentCueId = null;
      updateOverlay();
    }
    sendResponse({ok:true});
  } else if (message.type === "SET_OVERLAY") {
    overlayState.enabled = Boolean(message.enabled);
    overlayState.videoId = message.videoId;
    overlayState.cues = (message.cues ?? [])
      .filter((cue) => Number.isFinite(cue.start))
      .sort((a, b) => a.start - b.start);
    overlayState.translations = message.translations ?? {};
    overlayState.notes = Object.freeze(message.notes ?? {});
    overlayState.mode = message.mode ?? "bilingual";
    overlayState.style = message.style ?? {};
    currentCueId = null;
    if (!overlayState.enabled) clearOverlay();
    else { updateOverlay(); startOverlayTick(); }
    sendResponse({ ok: true });

  } else if (message.type === "COPY_TEXT") {
    copyTextOnPage(message.text)
      .then((ok) => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  } else if (message.type === "FETCH_CAPTION_TRACK") {
    fetchYouTubeTrack(message.baseUrl)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
    return true;
  }
});

setInterval(() => {
  ensurePanel();
  attachVideo();
  if (overlayState.enabled) updateOverlay();
}, 1000);
setInterval(skipAvailableAd, 400);


let panelLayoutFrame = null;
function schedulePanelLayout() {
  if (panelLayoutFrame !== null) return;
  panelLayoutFrame = requestAnimationFrame(() => { panelLayoutFrame = null; ensurePanel(); });
}
function refreshPlayerSize() {
  schedulePanelLayout();
  if (overlayState.enabled) updateOverlay();
}
window.addEventListener?.("resize", refreshPlayerSize);
window.addEventListener?.("scroll", schedulePanelLayout, { passive: true });
document.addEventListener?.("fullscreenchange", refreshPlayerSize);
const initialAdPreferenceRevision = adPreferenceRevision;
const initialPanelSizeRevision=panelSizeRevision,initialPanelVisibilityRevision=panelVisibilityRevision;
chrome.runtime.sendMessage?.({ type: "PAGE_PREFERENCES_GET" })?.then(result => {
  if (!result?.ok) { recordAdSkipEvent("preferences-unavailable"); return; }
  const saved = result.values;
  if (adPreferenceRevision === initialAdPreferenceRevision) autoSkipAds = saved.autoSkipAds !== false;
  recordAdSkipEvent(autoSkipAds ? "enabled" : "disabled");
  if(panelVisibilityRevision===initialPanelVisibilityRevision)panelVisible = saved.captionPanelVisible !== false;
  const size = saved.captionPanelSize;
  if(panelSizeRevision===initialPanelSizeRevision&&size&&Number.isFinite(size.height))panelSize={width:Number.isFinite(size.width)?size.width:null,height:Math.max(280,Math.min(1100,size.height))};
  ensurePanel();
}).catch(error => { recordAdSkipEvent("preferences-unavailable", error); });
chrome.storage?.onChanged?.addListener((changes, area) => {
  if (area !== "local" || !(changes["settings:youtube"] || changes.settings)) return;
  const revision = ++adPreferenceRevision;
  chrome.runtime.sendMessage?.({ type: "PAGE_PREFERENCES_GET" })?.then(result => {
    if (revision !== adPreferenceRevision || !result?.ok) return;
    const enabled = result.values.autoSkipAds !== false;
    if (enabled !== autoSkipAds) recordAdSkipEvent(enabled ? "stored-preference-enabled" : "stored-preference-disabled");
    autoSkipAds = enabled;
    if (!autoSkipAds) adSeekAttempt = null;
  }).catch(() => {});
});
ensurePanel();
})();










