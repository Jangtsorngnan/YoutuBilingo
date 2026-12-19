import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("Bilibili waits for the page, navigation and player before displaying subtitles", async () => {
  const element = () => ({
    style: {}, children: [], handlers: {},
    appendChild(child) { this.children.push(child); child.parentElement = this; },
    addEventListener(type, callback) { this.handlers[type] = callback; },
    setAttribute() {}, remove() {}
  });
  const root = element(), sidebar = element(), player = element();
  const header = {}, video = { currentTime: 1, playbackRate: 1, ended: false, readyState: 0 };
  let headerReady = false, playerReady = false, onMessage;
  let now = 0, retry;
  const timers = new Map();
  const document = {
    readyState: "interactive", documentElement: root, handlers: {},
    addEventListener(type, callback) { this.handlers[type] = callback; },
    createElement: element,
    querySelector(selector) {
      if (selector === "#biliMainHeader[data-v-app] .bili-header__bar") return headerReady ? header : null;
      if (selector === "#bilibili-player video") return playerReady ? video : null;
      if (selector === "#danmukuBox") return sidebar;
      if (selector === "#bilibili-player") return player;
      return null;
    }
  };
  const window = {
    __vcPanelLayout: { place(host) { if (!host.parentElement) root.appendChild(host); }, hide() {} },
    __vcOverlayRenderer: {
      activeCue() { return null; }, visibleNote() { return null; }, renderNote() { return null; },
      applyStyle() {}, fitCaptionOverlay() {}, setCaptionText() {}, layoutCaption() {}, reserveTranslationSpace() {}, paintKtv() {}
    }
  };
  const chrome = { runtime: {
    getURL: path => `chrome-extension://test/${path}`,
    onMessage: { addListener(callback) { onMessage = callback; } },
    sendMessage: async () => ({ ok: true, values: { bilibiliPanelVisible: false, bilibiliPanelHeight: 720 } })
  } };
  const env = { document, window, chrome, URL, Date: { now: () => now }, location: { href: "https://www.bilibili.com/video/BVdemo" },
    setInterval(callback, delay) { timers.set(delay, callback); },
    setTimeout(callback, delay) { assert.equal(delay, 600); retry = callback; return 1; },
    requestAnimationFrame(callback) { callback(); } };
  vm.runInNewContext(readFileSync(new URL("../bilibili-content.js", import.meta.url), "utf8"), env);
  await Promise.resolve();

  onMessage({ type: "SET_OVERLAY", enabled: true, videoId: "bili:bvdemo:p1", cues: [] }, {}, () => {});
  timers.get(1000)(); timers.get(80)();
  assert.equal(root.children.length, 0);
  assert.equal(player.children.length, 0);

  headerReady = true; playerReady = true;
  timers.get(1000)();
  assert.equal(root.children.length, 0);
  document.readyState = "complete";
  headerReady = false;
  timers.get(1000)();
  assert.equal(root.children.length, 0);
  headerReady = true;
  playerReady = false;
  timers.get(1000)();
  assert.equal(root.children.length, 0);

  playerReady = true;
  timers.get(1000)(); timers.get(80)();
  assert.equal(root.children.length, 0);
  video.readyState = 1;
  const runRetry = () => { const callback = retry; retry = null; assert.ok(callback); callback(); };
  now = 100;
  document.handlers.loadedmetadata({ target: video });
  now = 699;
  timers.get(1000)();
  assert.equal(root.children.length, 0);
  now = 700;
  runRetry(); timers.get(80)();
  const panel = root.children.find(node => node.id === "bilibili-captions-panel");
  assert.ok(panel);
  assert.equal(panel.style.height, "46px");
  assert.equal(retry, null);
  assert.ok(player.children.some(node => node.id === "vct-bilibili-overlay"));
  panel.children.find(node => node.type === "button").handlers.click();
  assert.equal(panel.style.height, "720px");
});
