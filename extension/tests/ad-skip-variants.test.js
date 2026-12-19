import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../content.js", import.meta.url), "utf8");
function control(options = {}) {
  return {
    tag: "BUTTON", classes: [], label: "", clicks: 0,
    style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
    width: 100, height: 30, ...options,
    getAttribute(name) { return name === "aria-label" ? this.label : name === "aria-disabled" ? this.ariaDisabled : null; },
    getClientRects() { return this.hidden ? [] : [{}]; },
    getBoundingClientRect() { return { width: this.width, height: this.height }; },
    closest(selector) {
      if (selector.includes("[hidden]")) return this.hiddenAncestor ? {} : null;
      if (selector.includes(".video-ads")) return this.adAncestor ? {} : null;
      return this.tag === "BUTTON" || this.role === "button" ? this : null;
    },
    click() { this.clicks++; }
  };
}

async function harness(controls, { ad = true, alternatePlayer = false, video } = {}) {
  let tick, changed, now = 10000;
  const player = {
    classList: { contains(name) { return ad && name === "ad-showing"; } },
    querySelector(selector) { return selector === "video" ? video : null; },
    querySelectorAll(selector) {
      if (selector.startsWith("button, [role='button']")) return controls.filter(item => item.tag === "BUTTON" || item.role === "button" || item.container || item.slot);
      return controls.filter(item => selector.split(",").some(part => {
        const value = part.trim();
        if (value.includes(".ytp-ad-skip-button-slot ")) return item.slot && (item.tag === "BUTTON" || item.role === "button");
        if (value.includes(".ytp-ad-skip-button-container ")) return item.container && (item.tag === "BUTTON" || item.role === "button");
        const match = /^(button)?\.([\w-]+)$/u.exec(value);
        return match && (!match[1] || item.tag === "BUTTON") && item.classes.includes(match[2]);
      }));
    }
  };
  class TestDate extends Date { static now() { return now; } }
  runInNewContext(source, {
    window: {}, URL, Date: TestDate, location: { href: "https://www.youtube.com/watch?v=demo" },
    document: { querySelector(selector) { return selector === (alternatePlayer ? ".html5-video-player" : "#movie_player") ? player : null; }, addEventListener() {} },
    getComputedStyle(element) { return element.style; },
    chrome: { runtime: { sendMessage:async()=>({ok:true,values:{autoSkipAds:true}}), onMessage: { addListener(fn) { changed = fn; } } }, storage: {
      local: { async get() { return {}; } }, onChanged: { addListener() {} }
    } },
    performance: { setResourceTimingBufferSize() {} },
    setInterval(fn, delay) { if (delay === 400) tick = fn; }, setTimeout() {}
  });
  await Promise.resolve();
  return { tick: () => tick(), advance: ms => { now += ms; }, diagnostics: () => { let result; changed({type:"GET_AD_SKIP_DIAGNOSTICS"},{},value=>{result=value;}); return result; }, state: () => { let result; changed({type:"GET_VIDEO_STATE"},{},value=>{result=value;}); return result; }, disable: () => changed({ type: "SET_AD_SKIP", enabled: false }, {}, () => {}) };
}

test("Skip works with non-button controls, skip slots, and alternate player roots", async () => {
  for (const button of [
    control({ tag: "DIV", role: "button", classes: ["ytp-ad-skip-button-modern"] }),
    control({ slot: true }), control({ container: true })
  ]) {
    const h = await harness([button], { alternatePlayer: true });
    h.tick();
    assert.equal(button.clicks, 1);
  }
});

test("an exact Skip label is recognized in the ad player but normal playback controls are left alone", async () => {
  const skip = control({ label: "\u200fSkip ad ›" });
  const unrelated = control({ label: "Skip intro" });
  const h = await harness([unrelated, skip]);
  h.tick();
  assert.equal(skip.clicks, 1);
  assert.equal(unrelated.clicks, 0);
  const normal = control({ label: "Skip" });
  (await harness([normal], { ad: false })).tick();
  assert.equal(normal.clicks, 0);
});

test("hidden, transparent, zero-size and disabled skip controls are not clicked", async () => {
  for (const options of [
    { hidden: true }, { hiddenAncestor: true }, { width: 0 }, { ariaDisabled: "true" },
    { style: { opacity: "0" } }, { style: { pointerEvents: "none" } },
    { parentElement: { style: { opacity: "0" } } }
  ]) {
    const button = control({ classes: ["ytp-skip-ad-button"], ...options });
    (await harness([button])).tick();
    assert.equal(button.clicks, 0);
  }
});

test("a still-visible Skip control can be retried without rapid repeat clicks, and the switch disables it", async () => {
  const button = control({ label: "Skip" });
  const h = await harness([button]);
  h.tick(); h.tick();
  assert.equal(button.clicks, 1);
  h.advance(1200); h.tick();
  assert.equal(button.clicks, 2);
  h.disable(); h.advance(1200); h.tick();
  assert.equal(button.clicks, 2);
});

test("ignored clicks on a still-visible Skip button use the ad-end fallback after a grace period", async () => {
  const button = control({ classes:["ytp-skip-ad-button"] });
  const video = {duration:300,currentTime:12,currentSrc:"ad",ended:false};
  const h = await harness([button], {video});
  h.tick(); assert.equal(button.clicks,1); assert.equal(video.currentTime,12);
  h.advance(400); h.tick(); assert.equal(video.currentTime,12);
  h.advance(800); h.tick(); assert.equal(video.currentTime,299.95);
  assert.equal(h.state().adSkip.seeks,1);
});

test("an official visible skip control works without ad-showing, but changed media is never sought as the previous ad", async () => {
  const button = control({ classes:["videoAdUiSkipButton"] });
  const video = {duration:20,currentTime:2,currentSrc:"ad",ended:false};
  const h = await harness([button], {ad:false,video});
  h.tick(); assert.equal(button.clicks,1);
  video.currentSrc="main"; video.duration=600; video.currentTime=30;
  h.advance(1200); h.tick(); assert.equal(video.currentTime,30);
  h.advance(1200); h.tick(); assert.equal(video.currentTime,30);
  button.hidden=true; h.advance(1200); h.tick(); assert.equal(video.currentTime,30);
});

test("visible Skip text is checked even when aria-label contains a countdown or additional description", async () => {
  const button = control({ label:"Advertisement. Skip available",textContent:"Skip" });
  (await harness([button])).tick(); assert.equal(button.clicks,1);
  const countdown = control({tag:"DIV",container:true,textContent:"Skip in 5"});
  (await harness([countdown])).tick(); assert.equal(countdown.clicks,0);
});

test("a plain skip container can be activated without requiring a nested button element", async () => {
  const button = control({tag:"DIV",container:true,textContent:"Skip"});
  (await harness([button])).tick(); assert.equal(button.clicks,1);
});

test("ad diagnostics expose disabled and failed-click states without media URLs or private storage", async () => {
  const button = control({classes:["ytp-skip-ad-button"],textContent:"Skip"});
  const video = {duration:20,currentTime:2,currentSrc:"https://private.invalid/media?secret=credential",ended:false};
  const h = await harness([button],{video});
  h.tick();
  const report = h.diagnostics();
  assert.equal(report.status.clicks,1);
  assert.equal(report.candidates.length,1);
  assert.equal(report.media.time,2);
  assert.equal(report.events.at(-1).action,"click-attempted");
  assert.ok(!JSON.stringify(report).includes("private.invalid"));
  assert.ok(!JSON.stringify(report).includes("credential"));
  h.disable(); assert.equal(h.diagnostics().status.enabled,false);
  for(let n=0;n<50;n++){h.advance(1200);h.tick();}
  assert.ok(h.diagnostics().events.length<=40);
});
