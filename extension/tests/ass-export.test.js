import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {buildAss,assTextMeasurer} from "../shared/ass-export.js";
import {normalizeSettings} from "../shared/settings.js";
import {normalizeProject} from "../shared/local-project.js";
import {DEFAULT_STYLE} from "../shared/settings.js";
import {normalizePanelPreferences} from "../shared/panel-preferences.js";
const env={window:{}};
vm.runInNewContext(readFileSync(new URL("../learning-mode.js",import.meta.url),"utf8"),env);
vm.runInNewContext(readFileSync(new URL("../overlay-renderer.js",import.meta.url),"utf8"),env);
const helpers={learning:env.window.__vcLearningMode,renderer:env.window.__vcOverlayRenderer};
const cues=[{id:1,start:0,end:4,text:"Read slowly now",wordSpans:[{text:"Read",start:0,end:1},{text:"slowly",start:1,end:3},{text:"now",start:3,end:4}]},{id:2,start:5,end:8,text:"Another sentence."}];
test("ASS keeps merged translation visible during a source timing gap",()=>{
 const connected=helpers.renderer.connectTranslationRanges(cues,{1:2});
 const ass=buildAss({cues:connected,translations:{1:'合写译文',2:'合写译文'},style:DEFAULT_STYLE,measureText:text=>text.length*8,...helpers});
 const lines=ass.split('\n');
 assert.ok(lines.some(line=>line.startsWith('Dialogue: 1,0:00:04.00,0:00:05.00,Translation,')&&line.includes('合写译文')));
 assert.ok(!lines.some(line=>line.startsWith('Dialogue: 1,0:00:04.00,0:00:05.00,Original,')));
});
test("ASS converts em size to the measured font box without inflating preview layout and wrapping",()=>{
  const doc={createElement:()=>({getContext:()=>({
    measureText(){return {width:90,fontBoundingBoxAscent:this.font.includes("KaiTi") ? 800 : 1000,fontBoundingBoxDescent:200};}
  })})};
  const measure=assTextMeasurer({...DEFAULT_STYLE,translationFont:"KaiTi"},doc);
  const ass=buildAss({cues:[cues[0]],language:"original",style:{...DEFAULT_STYLE,scaleWithPlayer:false},referenceWidth:800,referenceHeight:450,measureText:measure,...helpers});
  assert.match(ass,/Style: Original,Arial,26\.4,/u);
  assert.match(ass,/PlayResX: 800\nPlayResY: 450/u);
  assert.match(ass,/m 0 0 l 110 0 110 24\.2 0 24\.2/u);
  assert.equal(measure.translation.assFontSize(25),25);
  assert.equal(measure("Read",22),90);
});
test("ASS canvas, line breaks and positions are independent of preview size",()=>{
  const options={cues,translations:{1:"保持画面占比"},style:DEFAULT_STYLE,...helpers};
  const generate=(referenceWidth,referenceHeight)=>buildAss({...options,referenceWidth,referenceHeight});
  const baseline=generate(1280,720);
  assert.match(baseline,/PlayResX: 1280\nPlayResY: 720/u);
  for (const [w,h] of [[640,360],[960,540],[1920,1080],[3840,2160]]) assert.equal(generate(w,h),baseline);
  assert.match(generate(1080,1920),/PlayResX: 405\nPlayResY: 720/u);
});
test("background padding matches CSS in both axes, supports zero and survives settings/project reload",()=>{
  const style=normalizeSettings({style:{backgroundPaddingX:24,backgroundPaddingY:8}}).style;
  const restored=normalizeProject({style,cues}).style;
  assert.equal(restored.backgroundPaddingX,24);assert.equal(restored.backgroundPaddingY,8);
  const measure=()=>100;
  const ass=buildAss({cues:[cues[0]],style:restored,language:"original",measureText:measure,...helpers});
  assert.match(ass,/m 0 0 l 148 0 148 40\.2 0 40\.2/u);
  const empty=buildAss({cues:[cues[0]],style:{...style,backgroundPaddingX:0,backgroundPaddingY:0},language:"original",measureText:measure,...helpers});
  assert.match(empty,/m 0 0 l 100 0 100 24\.2 0 24\.2/u);
  const old=normalizeProject({cues}).style;assert.equal(old.backgroundPaddingX,10);assert.equal(old.backgroundPaddingY,0);
});
test("subtitle background switch survives projects and ASS export independently of note backgrounds",()=>{
  const style=normalizeSettings({style:{backgroundEnabled:false,backgroundOpacity:55}}).style;
  const restored=normalizeProject({style,cues}).style;
  assert.equal(restored.backgroundEnabled,false);
  assert.equal(restored.backgroundOpacity,55);
  const options={cues:[cues[0]],notes:{1:"注释"},style:restored,language:"original",...helpers};
  const hidden=buildAss(options);
  assert.doesNotMatch(hidden,/^Dialogue: 0,.*?,Background,/mu);
  assert.match(hidden,/^Dialogue: 1,.*?,Original,/mu);
  assert.match(hidden,/^Dialogue: 2,.*?,Background,/mu);
  const shown=buildAss({...options,style:{...restored,backgroundEnabled:true}});
  assert.match(shown,/^Dialogue: 0,.*?,Background,/mu);
});
function events(ass){return ass.split("\n").filter(line=>line.startsWith("Dialogue: ")).map(line=>{const fields=line.slice(10).split(",");return{start:fields[1],end:fields[2],style:fields[3],text:fields.slice(9).join(",")};});}
test("ASS records preview font, colours, width scaling, independent bilingual rows and Unicode safely",()=>{
  const ass=buildAss({cues,translations:{1:"慢慢读"},style:{...DEFAULT_STYLE,fontFamily:"Microsoft YaHei",overlayHorizontalScale:70},...helpers});
  assert.match(ass,/ScriptType: v4.00\+/u);assert.match(ass,/Original,Microsoft YaHei,22/u);assert.match(ass,/&H00A8F1FF/u);assert.match(ass,/,70,100,/u);
  assert.ok(events(ass).some(event=>event.style==="Original"));assert.ok(events(ass).some(event=>event.text.includes("慢慢读")));
  assert.match(ass,/\\1c&H271811&/u);
  const unsafe=buildAss({cues:[{id:1,start:0,end:1,text:"😀 {\\pos(0,0)}"}],language:"original",style:DEFAULT_STYLE,...helpers});
  assert.ok(unsafe.includes("😀"));assert.ok(!unsafe.includes("{\\pos(0,0)}"));
  assert.throws(()=>buildAss({cues:[{start:null,end:null,text:"No time"}],...helpers}),/有效时间轴/u);
});
test("KTV uses instant whole-word colour changes at genuine word starts and no sweep tags",()=>{
  const ass=buildAss({cues:[cues[0]],language:"original",style:{...DEFAULT_STYLE,ktvEnabled:true},...helpers});
  assert.match(ass,/\{\\k100\}Read\{\\k200\}\\hslowly\{\\k100\}\\hnow/u);
  assert.doesNotMatch(ass,/\\kf/u);
});
test("preview learning hides translation without moving the original row",()=>{
  const ass=buildAss({cues,translations:{1:"慢慢读"},style:{...DEFAULT_STYLE,learningEnabled:true},...helpers});
  const originals=events(ass).filter(event=>event.style==="Original"&&event.start.startsWith("0:00:0")&&event.text.includes("Read"));
  assert.ok(originals.length>=2);assert.equal(originals[0].text.match(/\\pos\([^)]+\)/u)[0],originals[1].text.match(/\\pos\([^)]+\)/u)[0]);
  const target=events(ass).find(event=>event.style==="Translation");assert.equal(target.start,"0:00:00.00");assert.equal(target.end,"0:00:00.20");
});
test("delayed learning uses the configured word midpoint and ASS format is remembered",()=>{
  const style={...DEFAULT_STYLE,learningEnabled:true,learningVariant:"delayed",readingSecondsPerTenChars:1,learningRevealFromEnd:1};
  const ass=buildAss({cues,translations:{1:"慢慢读"},style,...helpers});
  const target=events(ass).find(event=>event.style==="Translation");assert.equal(target.start,"0:00:03.50");assert.equal(target.end,"0:00:03.80");
  assert.equal(normalizePanelPreferences({exportFormat:"ass"}).exportFormat,"ass");
});
test("a newer delayed translation replaces the old one without resurrecting it",()=>{
  const cues=[{id:1,start:0,end:1,text:"First"},{id:2,start:1,end:2,text:"Next"}];
  const ass=buildAss({cues,translations:{1:"这是第一句很长的中文译文",2:"下一句"},style:{...DEFAULT_STYLE,learningEnabled:true,learningVariant:"delayed",readingSecondsPerTenChars:3},...helpers});
  const targets=events(ass).filter(event=>event.style==="Translation");
  assert.equal(targets.filter(event=>event.text.includes("这是")).at(-1).end,"0:00:01.50");
  assert.equal(targets.find(event=>event.text.includes("下一句")).start,"0:00:01.50");
});
