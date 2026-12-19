import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {normalizeSettings} from "../shared/settings.js";
import {projectStyle} from "../shared/local-project.js";

test("window and fullscreen use the same video height, excluding black bars", () => {
  const env = { window:{}, document:{} };
  vm.runInNewContext(readFileSync(new URL("../overlay-renderer.js",import.meta.url),"utf8"),env);
  const r=env.window.__vcOverlayRenderer;
  const style=Object.freeze(normalizeSettings({style:{originalSize:22,translationSize:25}}).style);
  const parent={clientWidth:960,clientHeight:540,querySelector:()=>({videoWidth:1920,videoHeight:1080})};
  const host={style:{},parentElement:parent},a={style:{}},b={style:{}};
  const fit=()=>r.fitCaptionOverlay(host,a,b,style);
  fit();
  assert.equal(host.style.zoom,'0.75');
  env.document.fullscreenElement={contains:node=>node===parent};
  parent.clientWidth=1920;parent.clientHeight=1200;
  fit();fit();
  assert.equal(host.style.zoom,'1.5');
  assert.deepEqual([a.style.fontSize,b.style.fontSize],['22px','25px']);
  b.getBoundingClientRect=()=>({height:82.5});
  r.reserveTranslationSpace(b,'full','',true,25);
  assert.equal(b.style.minHeight,'55px');
  r.fitCaptionOverlay(host,a,b,{...style,scaleWithPlayer:false});
  assert.equal(host.style.zoom,'1');
  fit();
  assert.equal(host.style.zoom,'1.5');
  env.document.fullscreenElement=null;
  parent.clientWidth=1280;parent.clientHeight=720;
  fit();
  assert.equal(host.style.zoom,'1');
  env.document.fullscreenElement={contains:()=>true};
  parent.clientWidth=1920;parent.clientHeight=1080;
  fit();
  assert.equal(host.style.zoom,'1.5');
});

test("the first frame can be fullscreen, portrait or letterboxed",()=>{
  const env={window:{}};
  vm.runInNewContext(readFileSync(new URL("../overlay-renderer.js",import.meta.url),"utf8"),env);
  const renderer=env.window.__vcOverlayRenderer;
  const video={videoWidth:1920,videoHeight:1080};
  const parent={clientWidth:2560,clientHeight:1600,querySelector:()=>video};
  const host={parentElement:parent,style:{}},a={style:{}},b={style:{}};
  renderer.fitCaptionOverlay(host,a,b,{overlayPosition:0});
  assert.equal(host.style.zoom,"2");
  assert.ok(Math.abs(parseFloat(host.style.bottom)-5)<.001);
  video.videoWidth=1080;video.videoHeight=1920;
  renderer.fitCaptionOverlay(host,a,b,{overlayPosition:0});
  assert.equal(renderer.videoFrame(parent).width,900);
  assert.ok(Math.abs(parseFloat(host.style.width)-900/2560*88)<.001);
  assert.equal(host.style.bottom,"0%");
});

test("local projects retain separate fonts and the fixed-size option",()=>{
  const input={fontFamily:"Georgia",translationFont:"KaiTi",textOutline:false,scaleFullscreen:false};
  const restored=projectStyle(projectStyle(input));
  assert.deepEqual(restored,normalizeSettings({style:input}).style);
  assert.equal(restored.scaleWithPlayer,false);
  assert.equal(restored.translationFont,"KaiTi");
  assert.equal(restored.fontFamily,"Georgia");
  assert.equal(restored.textOutline,false);
});

test("bilingual gap and order normalize, persist and apply to the common container", () => {
  const settings = normalizeSettings({ style: { overlayLineGap: 8, overlayOrder: "translation-first", originalCommaBreaks:true } });
  assert.equal(normalizeSettings(settings).style.originalCommaBreaks,true);
  assert.equal(settings.style.overlayLineGap, 8);
  assert.equal(normalizeSettings(settings).style.overlayOrder, "translation-first");
  assert.equal(normalizeSettings({ style: { overlayLineGap: 100, overlayOrder: "invalid" } }).style.overlayLineGap, 24);
  assert.equal(normalizeSettings().style.overlayOrder, "original-first");
  const env = { window: {} };
  vm.runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8"), env);
  const host = { style: {} }, parent = { style: {} };
  const original = { style: {}, parentElement: parent }, translation = { style: {} };
  env.window.__vcOverlayRenderer.applyStyle(host, original, translation, settings.style);
  assert.equal(parent.style.gap, "8px");
  assert.equal(original.style.order, "1");
  assert.equal(translation.style.order, "0");
  assert.equal(original.__vcPreferCommaBreaks,true);
  assert.equal(translation.__vcPreferCommaBreaks,undefined);
  env.window.__vcOverlayRenderer.applyStyle(host, original, translation, normalizeSettings().style);
  assert.equal(parent.style.gap, "0px");
  assert.equal(original.style.order, "0");
  assert.equal(original.__vcPreferCommaBreaks,false);
});

test("legacy font preferences survive the new independent panel font setting", () => {
  const settings = normalizeSettings({ style: { listSize: 20, originalSize: 30 } });
  assert.equal(settings.style.panelFontSize, 12);
  assert.equal(settings.style.listSize, 20);
  assert.equal(settings.style.originalSize, 30);
  assert.equal(normalizeSettings({ style: { panelFontSize: 999 } }).style.panelFontSize, 16);
});

test("subtitle background can be hidden and restored without losing its saved opacity", () => {
  const hidden = normalizeSettings({ style: { backgroundEnabled: false, backgroundOpacity: 55, overlayOrder: "translation-first" } }).style;
  assert.equal(normalizeSettings().style.backgroundEnabled, true);
  assert.equal(normalizeSettings({ style: hidden }).style.backgroundOpacity, 55);
  const env = { window: {} };
  vm.runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8"), env);
  const host = { style: {} }, parent = { style: {} };
  const original = { style: {}, parentElement: parent }, translation = { style: {} };
  env.window.__vcOverlayRenderer.applyStyle(host, original, translation, hidden);
  assert.equal(original.style.background, "rgba(17, 24, 39, 0)");
  assert.equal(translation.style.background, "rgba(17, 24, 39, 0)");
  assert.equal(translation.style.order, "0");
  env.window.__vcOverlayRenderer.applyStyle(host, original, translation, { ...hidden, backgroundEnabled: true });
  assert.equal(original.style.background, "rgba(17, 24, 39, 0.55)");
});

test("quick subtitle font changes synchronize both controls, preserve overlay size, and save the preference", async () => {
  const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
  const elements = new Map();
  const properties = new Map();
  const state = { settings: normalizeSettings({ style: { panelFontSize: 14, originalSize: 30 } }) };
  let saved;
  const context = vm.createContext({
    state,
    $: id => {
      if (!elements.has(id)) elements.set(id, { style: {} });
      return elements.get(id);
    },
    document: { documentElement: { style: { setProperty: (name, value) => properties.set(name, value) } } },
    async patchUsageSettings(settings) { saved = normalizeSettings(settings); return saved; }
  });
  for (const name of ["applyListStyle", "persistSettings", "changeListFontSize"]) {
    vm.runInContext(source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`, "u"))[0], context);
  }
  await context.changeListFontSize(21);
  assert.equal(elements.get("caption-list").style.fontSize, "21px");
  assert.equal(elements.get("list-size").value, 21);
  assert.equal(elements.get("caption-list-size").value, 21);
  assert.equal(elements.get("list-font-current").textContent, "21px");
  assert.equal(properties.get("--ui-font-size"), "14px");
  assert.equal(saved.style.originalSize, 30);
  assert.equal(saved.style.listSize, 21);
  await context.changeListFontSize(100);
  assert.equal(saved.style.listSize, 30);
  assert.equal(elements.get("list-font-larger").disabled, true);
});


test("overlay position spans the whole frame and horizontal scaling defaults to normal", () => {
  const settings = normalizeSettings({ style: { overlayPosition: 100, overlayHorizontalScale: 70 } });
  assert.equal(settings.style.overlayPosition, 100);
  assert.equal(settings.style.overlayHorizontalScale, 70);
  assert.equal(normalizeSettings().style.overlayHorizontalScale, 100);
  assert.equal(normalizeSettings({ style: { overlayPosition: 300 } }).style.overlayPosition, 100);
});

test("both site adapters load the shared renderer before running", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  for (const script of manifest.content_scripts) {
    assert.ok(script.js.indexOf("learning-mode.js") < script.js.indexOf("overlay-renderer.js"));
    assert.ok(script.js.indexOf("overlay-renderer.js") < script.js.length - 1);
    for (const file of script.js) assert.ok(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
  }
  const html = readFileSync(new URL("../sidepanel.html", import.meta.url), "utf8");
  assert.ok(html.indexOf('src="overlay-renderer.js"') < html.indexOf('src="sidepanel.js'));
  assert.ok(manifest.web_accessible_resources.some(group => group.resources.includes("overlay-renderer.js")));
});

for (const site of ["content.js", "bilibili-content.js"]) test(`${site} keeps the same translation slot height before and after hiding`, () => {
  const source = readFileSync(new URL(`../${site}`, import.meta.url), "utf8");
  const env = { window: {} };
  vm.runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8") + "\n" + source.match(/function reserveTranslationSpace\([^]*?(?=\nfunction updateOverlay)/u)[0], env);
  const line = { style: {}, getBoundingClientRect() { return { height: 72 }; } };
  env.reserveTranslationSpace(line, "多行译文", "多行译文", true, 25);
  assert.equal(line.style.minHeight, "72px");
  assert.equal(line.style.visibility, "visible");
  env.reserveTranslationSpace(line, "多行译文", "", true, 25);
  assert.equal(line.style.minHeight, "72px");
  assert.equal(line.style.display, "block");
  assert.equal(line.style.visibility, "hidden");
  assert.equal(line.textContent, "");
  env.reserveTranslationSpace(line, "", "", false, 25);
  assert.equal(line.style.minHeight, "0");
  assert.equal(line.style.display, "none");
});
