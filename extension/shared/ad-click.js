// Browser input is used only by the separately packaged debugger-enabled build.
// Never accept caller-provided coordinates or general CDP commands.
export function findAdSkipTarget() {
  if (location.protocol !== "https:" || !/^(?:www\.|m\.)?youtube\.com$/u.test(location.hostname)) return null;
  const player = document.querySelector("#movie_player") || document.querySelector(".html5-video-player");
  if (!player || !(player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting"))) return null;
  const video = player.querySelector("video");
  if (!video || video.ended) return null;
  const selectors = ".ytp-skip-ad-button, .ytp-skip-ad-button-modern, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .videoAdUiSkipButton";
  for (const button of player.querySelectorAll(selectors)) {
    if (!button.isConnected || button.disabled || button.getAttribute("aria-disabled") === "true" || button.closest("[hidden], [aria-hidden='true']")) continue;
    let hidden = false;
    for (let node = button; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0" || (node === button && style.pointerEvents === "none")) { hidden = true; break; }
      if (node === player) break;
    }
    if (hidden) continue;
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    if (rect.width < 5 || rect.height < 5 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === button || button.contains(hit))) continue;
    return { x, y, source: video.currentSrc || video.src || "", duration: video.duration,
      videoId: new URL(location.href).searchParams.get("v") || location.pathname };
  }
  return null;
}

export function createAdClickBridge(api, now = Date.now) {
  const busy = new Set(), attempts = new Map();
  const youtube = raw => { try { const url = new URL(raw); return url.protocol === "https:" && /^(?:www\.|m\.)?youtube\.com$/u.test(url.hostname); } catch { return false; } };
  return async function trustedAdClick(sender) {
    const tabId = sender.tab?.id;
    if (!Number.isInteger(tabId) || sender.frameId !== 0 || !youtube(sender.url)) return {ok:false, reason:"invalid-sender"};
    if (!await api.permissions.contains({permissions:["debugger"]})) return {ok:false, reason:"permission-required"};
    if (busy.has(tabId) || now() - (attempts.get(tabId) ?? -Infinity) < 1500) return {ok:false, reason:"throttled"};
    busy.add(tabId);
    const target = {tabId};
    let attached = false;
    try {
      const allowed = async () => {
        const tab = await api.tabs.get(tabId);
        if (!youtube(tab.url)) return false;
        const saved = await api.storage.local.get(["settings","settings:youtube"]);
        return (saved["settings:youtube"]?.autoSkipAds ?? saved.settings?.autoSkipAds) !== false;
      };
      if (!await allowed()) return {ok:false, reason:"disabled-or-navigated"};
      const read = async () => (await api.scripting.executeScript({target, func:findAdSkipTarget}))?.[0]?.result;
      const first = await read();
      if (!first) return {ok:false, reason:"skip-unavailable"};
      attempts.set(tabId,now());
      if (attempts.size > 100) attempts.delete(attempts.keys().next().value);
      await api.debugger.attach(target,"1.3"); attached = true;
      // Attach can take time: do not reuse coordinates from before attachment.
      if (!await allowed()) return {ok:false, reason:"disabled-or-navigated"};
      const current = await read();
      if (!current || first.source !== current.source || first.duration !== current.duration || first.videoId !== current.videoId) return {ok:false, reason:"ad-changed"};
      await api.debugger.sendCommand(target,"Input.dispatchMouseEvent",{type:"mousePressed",x:current.x,y:current.y,button:"left",buttons:1,clickCount:1});
      await api.debugger.sendCommand(target,"Input.dispatchMouseEvent",{type:"mouseReleased",x:current.x,y:current.y,button:"left",buttons:0,clickCount:1});
      return {ok:true, clicked:true};
    } catch { return {ok:false, reason:"browser-input-failed"}; }
    finally {
      if (attached) { try { await api.debugger.detach(target); } catch { /* Tab may have closed or user detached. */ } }
      busy.delete(tabId);
    }
  };
}
