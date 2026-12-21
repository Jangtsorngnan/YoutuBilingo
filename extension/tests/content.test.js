import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../panel-layout.js", import.meta.url), "utf8") + "\n" + readFileSync(new URL("../content.js", import.meta.url), "utf8");
const captionText = JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: "Hello" }] }] });
const baseUrl = "https://www.youtube.com/api/timedtext?v=demo&lang=en&kind=asr";

function startContent({ entries = [], fetch, button = null, documentOverrides = {}, navigatorObject = {} }) {
  let listener;
  const performance = {
    setResourceTimingBufferSize() {},
    getEntriesByType() { return entries.map((name) => ({ name })); }
  };
  const document = {
    querySelector(selector) { return selector === ".ytp-subtitles-button" ? button : null; },
    ...documentOverrides
  };
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8") + "\n" + source, {
    window: {}, document, location: { href: "https://www.youtube.com/" },
    chrome: { runtime: { onMessage: { addListener(callback) { listener = callback; } } } },
    performance, fetch, navigator: navigatorObject, URL, setInterval() {}, setTimeout
  });
  const request = (url = baseUrl) => new Promise((resolve) => {
    assert.equal(listener({ type: "FETCH_CAPTION_TRACK", baseUrl: url }, {}, resolve), true);
  });
  request.send = (message) => new Promise((resolve) => listener(message, {}, resolve));
  return request;
}

test("embedded iframe stays mounted across responsive layout, missing targets and fullscreen", () => {
  let listener;
  let tick;
  const nodes = [];
  let writes = 0;
  const element = () => ({
    listeners: {},
    set textContent(value) { writes++; this.text = value; },
    get textContent() { return this.text; },
    set title(value) { writes++; this.tooltip = value; },
    get title() { return this.tooltip; },
    style: new Proxy({
      set cssText(value) {
        this.rawCssText = value;
        this.position = /(?:^|;)position:([^;]+)/u.exec(value)?.[1] ?? "";
      },
      get cssText() { return this.rawCssText ?? ""; }
    }, { set(object, key, value) { writes++; return Reflect.set(object, key, value); } }),
    children: [], parentElement: null,
    isConnected: true,
    getClientRects() { return [{}]; },
    getBoundingClientRect() { return { left: 20, top: 100, width: this.style.width?.endsWith("px") ? parseFloat(this.style.width) : 400 }; },
    setAttribute() {},
    appendChild(child) { child.parentElement = this; this.children.push(child); },
    prepend(child) {
      child.remove();
      child.parentElement = this;
      this.children.unshift(child);
    },
    remove() {
      if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((node) => node !== this);
      this.parentElement = null;
    },
    addEventListener(name, callback) { (this.listeners[name] ??= []).push(callback); },
    removeEventListener(name, callback) { this.listeners[name] = (this.listeners[name] ?? []).filter((item) => item !== callback); },
    dispatch(name, event) { for (const callback of this.listeners[name] ?? []) callback(event); },
    setPointerCapture() {}
  });
  const secondary = element();
  const below = element();
  let width = 400;
  secondary.getBoundingClientRect = () => ({ width });
  let ready = true;
  const document = {
    body: element(),
    createElement() { const node = element(); nodes.push(node); return node; },
    querySelector(selector) {
      if (!ready) return null;
      if (selector === "ytd-watch-flexy #secondary") return secondary;
      if (selector === "ytd-watch-flexy #below") return below;
      return null;
    }
  };
  let savedPanelSize;
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8") + "\n" + source, {
    window: { innerWidth: 1600, scrollX: 0, scrollY: 0 }, document, location: { href: "https://www.youtube.com/watch?v=demo" }, URL,
    chrome: { storage: { local: {
      get: async () => ({}),
      set: async (value) => { savedPanelSize = value.captionPanelSize; }
    } }, runtime: {
      getURL: (path) => `chrome-extension://test/${path}`,
      async sendMessage(message) { if (message.type === "PAGE_PREFERENCES_SET") savedPanelSize = message.values.captionPanelSize; return { ok: true, values: {} }; },
      onMessage: { addListener(callback) { listener = callback; } }
    } },
    performance: { setResourceTimingBufferSize() {} },
    setInterval(callback, ms) { if (ms === 1000) tick = callback; }, setTimeout
  });
  const panel = nodes.find((node) => node.id === "youtube-bilingual-panel");
  assert.equal(panel.parentElement, document.body);
  assert.equal(panel.style.position, "absolute");
  assert.equal(document.body.children.includes(panel), true);
  const beforeUnchanged = writes;
  for (let frame = 0; frame < 120; frame++) tick();
  assert.equal(writes - beforeUnchanged, 0, "unchanged refreshes perform no panel DOM writes");
  panel.getBoundingClientRect = () => ({ width: 400, height: 570 });
  const grip = nodes.find((node) => node.title?.includes("调整字幕窗口大小"));
  grip.dispatch("pointerdown", { button: 0, clientX: 500, clientY: 500, pointerId: 1, preventDefault() {} });
  grip.dispatch("pointermove", { clientX: 450, clientY: 550 });
  grip.dispatch("pointerup", {});
  assert.equal(panel.style.width, "450px");
  assert.equal(panel.style.height, "620px");
  assert.equal(savedPanelSize.width, 450);
  width = 0;
  tick();
  assert.equal(panel.parentElement, document.body);
  assert.equal(panel.style.position, "absolute");
  const iframe = panel.children[0];
  document.fullscreenElement = secondary;
  tick();
  assert.equal(panel.style.display, "none");
  assert.equal(panel.children[0], iframe);
  assert.equal(panel.parentElement, document.body);
  document.fullscreenElement = null;
  tick();
  assert.equal(panel.style.display, "block");
  panel.children.find(node => node.listeners.click?.length).dispatch("click", {});
  assert.equal(panel.style.height, "46px");
  ready = false;
  tick();
  assert.equal(panel.parentElement, document.body);
  assert.equal(panel.style.display, "none");
  ready = true;
  tick();
  assert.equal(panel.parentElement, document.body);
});

test("content script returns YouTube JSON3 subtitles through message response", async () => {
  const request = startContent({
    fetch: async () => ({ ok: true, text: async () => captionText })
  });
  const result = await request();
  assert.equal(result.ok, true);
  assert.equal(result.formats[0].format, "json3");
  assert.equal(JSON.parse(result.formats[0].text).events[0].segs[0].utf8, "Hello");
});

test("JSON3 is fetched first and VTT is used only as fallback", async () => {
  const timedVtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello <00:00:02.000>world\n";
  const requested = [];
  const requestVtt = startContent({
    fetch: async (url) => {
      requested.push(url);
      return { ok: true, text: async () => url.includes("fmt=vtt") ? timedVtt : captionText };
    }
  });
  assert.deepEqual(Array.from((await requestVtt()).formats, (item) => item.format), ["json3"]);
  assert.equal(requested.length, 1);

  const plainVtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello world\n";
  const requestJson3 = startContent({
    fetch: async (url) => ({ ok: true, text: async () => url.includes("fmt=vtt") ? plainVtt : "{" })
  });
  assert.deepEqual(Array.from((await requestJson3()).formats, (item) => item.format), ["vtt"]);
});

test("empty track URL retries the player's URL with proof token", async () => {
  const entries = [];
  let pressed = false;
  const button = {
    getAttribute() { return pressed ? "true" : "false"; },
    click() {
      pressed = !pressed;
      if (pressed) entries.push(`${baseUrl}&pot=player-token&potc=1`);
    }
  };
  const urls = [];
  const request = startContent({
    entries, button,
    fetch: async (url) => {
      urls.push(url);
      return { ok: true, text: async () => url.includes("pot=player-token") ? captionText : "" };
    }
  });
  const result = await request();
  assert.equal(result.ok, true);
  assert.equal(result.formats[0].format, "json3");
  assert.ok(urls.some((url) => url.includes("pot=player-token")));
  assert.equal(pressed, false);
});

test("invalid or missing subtitle response reports an error", async () => {
  const request = startContent({ fetch: async () => ({ ok: true, text: async () => "" }) });
  const result = await request("https://example.com/api/timedtext?v=demo");
  assert.equal(result.ok, false);
  assert.match(result.error, /不属于 YouTube/);
});

test("video page can copy text when iframe clipboard routes are blocked", async () => {
  let copied = "", copyListener;
  const input = {
    style: {}, value: "", setAttribute() {}, focus() {}, select() {}, remove() {}
  };
  const request = startContent({
    fetch: async () => ({ ok: true, text: async () => "" }),
    documentOverrides: {
      body: { appendChild() {} },
      createElement() { return input; },
      addEventListener(type, callback) { if (type === "copy") copyListener = callback; },
      removeEventListener(type) { if (type === "copy") copyListener = null; },
      execCommand(command) {
        assert.equal(command, "copy");
        copyListener({ clipboardData: { setData(_type, value) { copied = value; } }, preventDefault() {}, stopImmediatePropagation() {} });
        return true;
      }
    }
  });
  const result = await request.send({ type: "COPY_TEXT", text: "batch prompt" });
  assert.equal(result.ok, true);
  assert.equal(copied, "batch prompt");
});

test("video overlay hides at subtitle end, stays blank during gaps and never falls back to older overlapping cues", () => {
  let listener;
  const frames = [];
  const location = { href: "https://www.youtube.com/" };
  const created = [];
  const element = () => ({
    style: {}, children: [], isConnected: false,
    appendChild(child) { child.parentElement = this; child.isConnected = true; this.children.push(child); },
    attachShadow() { this.shadow = element(); return this.shadow; },
    remove() { this.isConnected = false; this.parentElement = null; }
  });
  const player = element();
  const video = { currentTime: 1.5, paused: false };
  const document = {
    documentElement: element(),
    createElement() { const node = element(); created.push(node); return node; },
    querySelector(selector) {
      if (!location.href.includes("watch?v=")) return null;
      if (selector === "#movie_player") return player;
      if (selector === "#movie_player video") return video;
      return null;
    }
  };
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8") + "\n" + source, {
    window: {}, document, location,
    chrome: { runtime: { onMessage: { addListener(callback) { listener = callback; } } } },
    performance: { setResourceTimingBufferSize() {} }, URL, setInterval() {}, setTimeout,
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
    cancelAnimationFrame() {}
  });
  location.href = "https://www.youtube.com/watch?v=demo";
  listener({
    type: "SET_OVERLAY", enabled: true, videoId: "demo",
    cues: [{ id: 1, start: 1, end: 2, text: "Hello" }, { id: 2, start: 2.2, end: 3, text: "World" }],
    translations: { 1: "你好", 2: "世界" }, mode: "bilingual", style: {}
  }, {}, () => {});
  const overlay = created.find((node) => node.id === "vct-bilingual-overlay");
  assert.ok(overlay?.isConnected);
  const [original, translation] = overlay.shadow.children[0].children;
  assert.equal(original.textContent, "Hello");
  assert.equal(translation.textContent, "你好");
  video.currentTime = 2.1;
  frames.shift()();
  assert.equal(original.textContent, "");
  assert.equal(translation.textContent, "");
  assert.equal(overlay.style.display, "none");
  video.currentTime = 2.21;
  frames.shift()();
  assert.equal(original.textContent, "World");
  assert.equal(translation.textContent, "世界");
  video.currentTime = 3.2;
  frames.shift()();
  assert.equal(original.textContent, "");
  assert.equal(overlay.style.display, "none");
  video.currentTime = 1.5;
  listener({type:"SET_OVERLAY",enabled:true,videoId:"demo",cues:[
    {id:1,start:1,end:2,translationEnd:2.2,text:"Hello"}, {id:2,start:2.2,end:3,text:"World"}
  ],translations:{1:"合写译文",2:"合写译文"},mode:"bilingual",style:{}}, {},()=>{});
  video.currentTime = 2.1;
  frames.shift()();
  // Keep the original's measured height while a translation spans the gap.
  assert.equal(original.textContent, "Hello");
  assert.equal(original.style.visibility, "hidden");
  assert.equal(original.style.display, "block");
  assert.equal(translation.textContent, "合写译文");
  assert.equal(translation.style.visibility, "visible");
  assert.equal(overlay.style.display, "flex");
  video.currentTime = 2.21;
  frames.shift()();
  assert.equal(original.textContent, "World");
  assert.equal(original.style.visibility, "visible");
  assert.equal(translation.textContent, "合写译文");
  video.currentTime = 0.5;
  frames.shift()();
  assert.equal(overlay.style.display, "none");
  video.currentTime = 1.5;
  listener({
    type: "SET_OVERLAY", enabled: true, videoId: "demo",
    cues: [{ id: 2, start: 2, end: 2.5, text: "Newer" }, { id: 1, start: 1, end: 3, text: "Older" }],
    translations: {}, mode: "bilingual", style: {}
  }, {}, () => {});
  assert.equal(original.textContent, "Older");
  video.currentTime = 2.6;
  frames.shift()();
  assert.equal(original.textContent, "");
  assert.equal(overlay.style.display, "none");
  video.currentTime = 2.9;
  frames.shift()();
  assert.equal(original.textContent, "");
  listener({
    type: "SET_OVERLAY", enabled: true, videoId: "demo",
    cues: [{ id: 1, start: 10, end: 11, text: "Different track" }],
    translations: {}, mode: "bilingual", style: {}
  }, {}, () => {});
  assert.equal(overlay.style.display, "none");
  video.currentTime = 10.5;
  frames.shift()();
  assert.equal(original.textContent, "Different track");
  video.ended = true;
  frames.shift()();
  assert.equal(overlay.style.display, "none");
  listener({ type: "SET_OVERLAY", enabled: false, videoId: "demo" }, {}, () => {});
  assert.equal(overlay.isConnected, false);
  assert.equal(document.documentElement.children[0].isConnected, false);
});

test("YouTube reports a missing or seeking playback clock without inventing time zero", async () => {
  let video = null;
  const request = startContent({
    documentOverrides: { querySelector(selector) { return selector.includes("video") ? video : null; } }
  });
  assert.equal((await request.send({ type: "GET_VIDEO_STATE" })).time, null);
  video = { currentTime: 0, seeking: true, addEventListener() {} };
  const seeking = await request.send({ type: "GET_VIDEO_STATE" });
  assert.equal(seeking.time, 0);
  assert.equal(seeking.seeking, true);
  video.seeking = false;
  assert.equal((await request.send({ type: "GET_VIDEO_STATE" })).seeking, false);
});
