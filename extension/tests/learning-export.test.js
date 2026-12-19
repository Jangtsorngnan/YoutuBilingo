import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { buildLearningPlayer } from "../shared/learning-export.js";
import {normalizeSettings} from "../shared/settings.js";

function player(notes = {}, extraStyle = {}, cues = [{ id: 1, start: 0, end: 4, text: "Hello world" }]) {
  const element = () => ({ style: {}, children: [], textContent: "", classList: { toggle() {} },
    append(...children) { this.children.push(...children); children.forEach(child => child.parentElement = this); },
    appendChild(child) { this.append(child); return child; },
    replaceChildren(...children) { this.children = children; }, scrollIntoView() {} });
  const controls = new Map();
  const env = { window: {}, document: { createElement: element, getElementById(id) {
    if (!controls.has(id)) controls.set(id, element()); return controls.get(id);
  } }, requestAnimationFrame() {}, URL };
  controls.set("video", { currentTime: 0, playbackRate: 1, ended: false });
  env.document.getElementById("overlay").append(env.document.getElementById("original"), env.document.getElementById("translation"));
  vm.createContext(env);
  for (const name of ["learning-mode", "overlay-renderer"]) vm.runInContext(readFileSync(new URL(`../${name}.js`, import.meta.url), "utf8"), env);
  const style = normalizeSettings({ style: { ktvEnabled: true, learningEnabled: true, learningVariant: "delayed", overlayHorizontalScale: 70, ...extraStyle } }).style;
  const html = buildLearningPlayer({ title: '</script><img src=x onerror="alert(1)">',
    notes, cues, translations: { 1: "你好世界" }, style,
    learning: env.window.__vcLearningMode, renderer: env.window.__vcOverlayRenderer });
  vm.runInContext(html.match(/<script>([^]*?)<\/script>/u)[1], env);
  return { html, controls, env };
}

test("offline learning export embeds executable helpers, preserves styling and escapes text", () => {
  const { html, controls, env } = player();
  assert.equal((html.match(/<\/script>/gu) || []).length, 1);
  assert.doesNotMatch(html, /<script[^>]+src=|apiKey|chrome\.runtime/u);
  assert.match(controls.get("title").textContent, /^<\/script>/u);
  assert.equal(controls.get("original").style.transform, "scaleX(0.7)");
  assert.equal(controls.get("original").children.length, 2);
  assert.equal(controls.get("translation").style.visibility, "hidden");
  controls.get("video").currentTime = 3;
  vm.runInContext("draw();", env);
  assert.equal(controls.get("translation").textContent, "你好世界");
  controls.get("video").currentTime = 7;
  vm.runInContext("draw();", env);
  assert.equal(controls.get("overlay").style.display, "none");
});

test("exported player switches KTV independently of learning timing and seeks through the list", () => {
  const { controls, env } = player();
  controls.get("ktv").checked = false;
  controls.get("ktv").onchange();
  assert.equal(controls.get("original").textContent, "Hello world");
  controls.get("video").currentTime = 3;
  vm.runInContext("draw();", env);
  assert.equal(controls.get("translation").textContent, "你好世界");
  controls.get("list").children[0].onclick();
  assert.equal(controls.get("video").currentTime, 0);
});


test("HTML export carries remarks as safe text and hides them after their reading time", () => {
  const { controls, env } = player({1:"[world] <img src=x>"});
  const note = controls.get("stage").children.find(node => node.className === "vct-caption-note");
  assert.equal(note.textContent, "[world] <img src=x>");
  assert.equal(note.style.top, "3%");
  controls.get("video").currentTime = 8;
  vm.runInContext("draw();", env);
  assert.equal(note.style.display, "none");
});

test("HTML notes keep showing in silence with a time marker, seek correctly and clear at video end",()=>{
  const {controls,env}=player({1:"字".repeat(80)},{},[{id:1,start:0,end:1,text:"Hello world"}]);
  const note=controls.get("stage").children.find(node=>node.className==="vct-caption-note");
  assert.equal(controls.get("list").children[0].children.at(-1).textContent,"ⓘ 0:00");
  controls.get("video").currentTime=3;vm.runInContext("draw();",env);
  assert.equal(controls.get("overlay").style.display,"none");assert.equal(note.style.display,"block");
  controls.get("video").currentTime=4;vm.runInContext("draw();",env);assert.equal(note.style.display,"block");
  controls.get("video").currentTime=16;vm.runInContext("draw();",env);assert.equal(note.style.display,"none");
  controls.get("video").currentTime=.5;vm.runInContext("draw();",env);assert.equal(note.style.display,"block");
  controls.get("video").ended=true;vm.runInContext("draw();",env);assert.equal(note.style.display,"none");
});

test("included HTML notes display even when live preview notes were turned off",()=>{
  const {controls}=player({1:"备注"},{noteEnabled:false});
  assert.equal(controls.get("stage").children.find(node=>node.className==="vct-caption-note").style.display,"block");
});
