import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { buildPlayer } from "../../scripts/build-player.mjs";

const shell = readFileSync(new URL("../player.html", import.meta.url), "utf8");
const { js, standalone } = await buildPlayer();
const sample = "1\n00:00:00,000 --> 00:00:04,000\nRead slowly and notice every word.\n\n2\n00:00:05,000 --> 00:00:08,000\nTake time to understand the next idea.\n";
function harness(saved, transfer, bridge = false, initialPreferences = {}, saveFailure = false) {
  let managementRevision = '';
  const managementChannels = [];
  const windowEvents = new Map(), messages = [];
  const controls = new Map(), timers = new Map(), downloads = [], blobs = [], local = {...initialPreferences}, snapshots = [];
  function element() {
    const classes = new Set(); let text = "";
    return { value: "", style: {}, dataset: {}, children: [], handlers: {}, type: "", files: [],
      classList: { toggle(name, force) { if (force) classes.add(name); else classes.delete(name); }, remove(name) { classes.delete(name); }, add(name) { classes.add(name); } },
      get textContent() { return text; }, set textContent(value) { text = value; this.children = []; },
      append(...children) { for (const child of children) { this.children.push(child); child.parentElement = this; } },
      appendChild(child) { this.append(child); return child; },
      replaceChildren(...children) { this.children = []; this.append(...children.flatMap(child => child.fragment ? child.children : [child])); },
      getAttribute(name) { return this[name] ?? null; }, setAttribute() {}, addEventListener(name, handler) {
        const previous=this.handlers[name];this.handlers[name]=previous ? event=>{previous(event);return handler(event);} : handler;
      },
      getBoundingClientRect() { return { top: 0, height: 30 }; }, clientHeight: 300, scrollTop: 0,
      showModal() { this.open = true; }, close() { this.open = false; }, click() { if (this.download) downloads.push(this.download); },
      pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); }, load() {} };
  }
  for (const match of shell.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/gu)) {
    const control = element(); control.type = match[0].match(/type="([^"]+)"/u)?.[1] ?? ""; controls.set(match[1], control);
  }
  controls.get("video").currentTime = 0; controls.get("video").playbackRate = 1;
  controls.get("overlay").append(controls.get("original-line"), controls.get("translation-line"));
  const env = { structuredClone, window: { addEventListener(name,handler) { windowEvents.set(name,handler); } }, document: { getElementById: id => controls.get(id),
    createElement: element, createDocumentFragment() { return { ...element(), fragment: true }; }, addEventListener() {} },
    localStorage: { getItem: key => local[key] ?? null, setItem: (key, value) => { local[key] = value; } },
    indexedDB: { open() { const request = {}; queueMicrotask(() => { request.result = {
      transaction(_, mode) {
        const transaction = { objectStore() { return {
          get(key) { const get = {}; queueMicrotask(() => { get.result = key === 'managementRevision' ? managementRevision : saved; get.onsuccess?.(); }); return get; },
          put(value) { if(saveFailure) {transaction.error=new Error('disk full');queueMicrotask(()=>transaction.onabort?.());} else {snapshots.push(value);queueMicrotask(() => transaction.oncomplete?.());} }
        }; }, abort() { queueMicrotask(() => transaction.onabort?.()); } }; return transaction;
      } }; request.onsuccess(); }); return request; } },
    URL: { createObjectURL: value => { if(value instanceof Blob) blobs.push(value); return "blob:local"; }, revokeObjectURL() {} }, Blob,
    setTimeout(fn) { const id = Symbol(); timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); },
    setInterval() {}, crypto:{randomUUID:()=>"local-test-project"}, location:{origin:"chrome-extension://test"},
    BroadcastChannel: class { constructor() { managementChannels.push(this); } addEventListener(type, handler) { this.handler = handler; } },
    requestAnimationFrame() {}, confirm: () => true };
  if (transfer) env.window.chrome = { storage: { local: { async get() { return { localPlayerTransfer: transfer }; }, async remove() { env.transferConsumed = true; } } } };
  if (bridge) {
    env.chrome = env.window.chrome = {runtime:{getURL:path=>`chrome-extension://test/${path}`}};
    controls.get("local-tools").parentElement = element();
    controls.get("local-tools").contentWindow = {postMessage(message) { messages.push(structuredClone(message)); }};
  }
  vm.runInNewContext(js, env);
  const flush = async () => { for (let index = 0; index < 40; index++) await Promise.resolve(); };
  const click = async id => { await controls.get(id).onclick(); await flush(); };
  const input = (id, value) => { const control = controls.get(id); control.value = value; control.handlers.input?.(); };
  const source = async () => { controls.get("paste-text").value = sample; controls.get("paste-kind").value = "source"; await click("paste-apply"); };
  const manage = async value => { saved = value; managementRevision = 'managed'; for (const channel of managementChannels) channel.handler?.({ data: { type: 'updated' } }); await flush(); };
  return { env, windowEvents, messages, controls, local, snapshots, timers, downloads, blobs, flush, click, input, source, manage };
}
test("standalone workbench has no external dependencies and shipped controls all bind", async () => {
  assert.doesNotMatch(standalone, /<script[^>]+src=|<link[^>]+href=/u);
  assert.equal((standalone.match(/<\/script>/gu) ?? []).length, 1);
  new vm.Script(standalone.match(/<script>([^]*?)<\/script>/u)[1]);
  const h = harness(); await h.flush();
  assert.equal(h.controls.get("edit-source").disabled, true);
  assert.equal(h.controls.get("cue-count").textContent, "0 条 · 0 条有时间轴");
  for (const match of readFileSync(new URL("../player-app.js", import.meta.url), "utf8").matchAll(/\$\("([\w-]+)"\)/gu)) assert.ok(h.controls.has(match[1]), match[1]);
});
test("workbench imports, previews, edits, undoes, redoes and restores an independent original", async () => {
  const h = harness(); await h.flush(); await h.source();
  assert.equal(h.controls.get("cue-count").textContent, "2 条 · 2 条有时间轴");
  assert.equal(h.controls.get("original-line").textContent, "Read slowly and notice every word.");
  h.input("edit-source", "Edited source"); h.input("edit-translation", "编辑后的译文"); await h.click("edit-apply");
  assert.equal(h.controls.get("translation-line").textContent, "编辑后的译文");
  await h.click("undo"); assert.equal(h.controls.get("edit-source").value, "Read slowly and notice every word.");
  await h.click("redo"); assert.equal(h.controls.get("edit-source").value, "Edited source");
  await h.click("restore"); assert.equal(h.controls.get("edit-source").value, "Read slowly and notice every word.");
  assert.equal(h.controls.get("edit-translation").value, "编辑后的译文");
});
test("invalid draft cannot replace valid cues or change selected row", async () => {
  const h = harness(); await h.flush(); await h.source();
  h.input("edit-end", "0"); await h.click("edit-apply");
  assert.match(h.controls.get("status").textContent, /时间无效/u);
  assert.equal(h.controls.get("original-line").textContent, "Read slowly and notice every word.");
  await h.controls.get("cue-list").children[1].onclick(); await h.flush();
  assert.equal(h.controls.get("edit-label").textContent, "编辑 #1");
});

test('local workbench accepts minute fractions and uses formatted playback positions in the editor',async()=>{
  const h=harness();await h.flush();await h.source();
  assert.equal(h.controls.get('edit-start').value,'0:00');assert.equal(h.controls.get('edit-end').value,'0:04');
  h.input('edit-start','20:10.15');h.input('edit-end','20:13.5');await h.click('edit-apply');
  assert.equal(h.controls.get('edit-start').value,'20:10.15');assert.equal(h.controls.get('edit-end').value,'20:13.5');
  h.controls.get('video').currentTime=1212.05;await h.click('set-start');assert.equal(h.controls.get('edit-start').value,'20:12.05');
  await h.click('edit-apply');assert.equal(h.controls.get('edit-start').value,'20:12.05');
});
test("split and merge update preview, keep undo available and save a full project", async () => {
  const h = harness(); await h.flush(); await h.source();
  h.controls.get("video").currentTime = 2;
  h.controls.get("edit-source").selectionStart = 12; h.controls.get("edit-source").handlers.select();
  await h.click("split"); assert.equal(h.controls.get("cue-count").textContent, "3 条 · 3 条有时间轴");
  await h.click("merge"); assert.equal(h.controls.get("cue-count").textContent, "2 条 · 2 条有时间轴");
  for (const callback of [...h.timers.values()]) callback(); await h.flush();
  const saved = h.snapshots.at(-1);
  assert.equal(saved.cues[0].text, saved.originalCues[0].text);
  await h.click("project-save"); assert.match(h.downloads.at(-1), /\.vcaption\.json$/u);
});
test("local media loading, independent KTV/learning and export choices survive preferences", async () => {
  const h = harness(); await h.flush(); await h.source();
  h.controls.get("media-file").files = [{ name: "demo.mp4" }]; await h.controls.get("media-file").onchange(); await h.flush();
  assert.equal(h.controls.get("video").src, "blob:local"); assert.equal(h.controls.get("empty-video").hidden, true);
  h.controls.get("ktv").checked = true; h.controls.get("ktv").handlers.change();
  assert.equal(h.controls.get("original-line").children.length, 6);
  h.controls.get("learn").checked = true; h.controls.get("learn").handlers.change();
  h.controls.get("ktv").checked = false; h.controls.get("ktv").handlers.change();
  assert.equal(h.controls.get("original-line").textContent, "Read slowly and notice every word.");
  h.controls.get("export-format").value = "html"; h.controls.get("export-format").onchange();
  const preferences = JSON.parse(h.local["vcaption-player-preferences"]);
  assert.equal(preferences.style.ktvEnabled, false); assert.equal(preferences.style.learningEnabled, true); assert.equal(preferences.exportFormat, "html");
  await h.click("export"); assert.match(h.downloads.at(-1), /\.html$/u);
});
test("plugin transfer restores current corrected cues and independent original, then consumes temporary transfer", async () => {
  const h = harness(undefined, { title: "插件当前视频", cues: [{ id: 1, start: 0, end: 3, text: "Corrected English" }],
    originalCues: [{ id: 1, start: 0, end: 3, text: "Original English" }], translations: { 1: "译文" },
    style: { ktvEnabled: true, learningEnabled: false }, apiKey: "must-not-save" });
  await h.flush();
  assert.equal(h.controls.get("project-title").textContent, "插件当前视频");
  assert.equal(h.controls.get("edit-source").value, "Corrected English");
  assert.equal(h.controls.get("edit-translation").value, "译文");
  assert.equal(h.env.transferConsumed, true);
  await h.click("restore"); assert.equal(h.controls.get("edit-source").value, "Original English");
  for (const callback of [...h.timers.values()]) callback(); await h.flush();
  assert.doesNotMatch(JSON.stringify(h.snapshots.at(-1)), /must-not-save|apiKey/u);
});
test("workbench removes speaker markers by default while keeping the editable source intact",async()=>{
  const h=harness(undefined,{cues:[{id:1,start:0,end:3,text:">> Hello world."}],translations:{1:">> 你好"}});await h.flush();
  assert.equal(h.controls.get("clear-speaker-markers").checked,true);
  assert.equal(h.controls.get("original-line").textContent,"Hello world.");
  assert.equal(h.controls.get("translation-line").textContent,"你好");
  assert.equal(h.controls.get("edit-source").value,">> Hello world.");
  h.controls.get("clear-speaker-markers").checked=false;h.controls.get("clear-speaker-markers").handlers.change();
  assert.equal(h.controls.get("original-line").textContent,">> Hello world.");
  assert.equal(JSON.parse(h.local["vcaption-player-preferences"]).clearSpeakerMarkers,false);
  await h.click("project-save");assert.equal(JSON.parse(await h.blobs.at(-1).text()).originalCues[0].text,">> Hello world.");
});
test("merged body translation survives workbench transfer and is visible on both cues", async () => {
  const h=harness(undefined,{cues:[{id:1,start:0,end:2,text:"Part one"},{id:2,start:2,end:4,text:"part two"}],translations:{1:"合写译文",2:""},translationRanges:{1:2}});
  await h.flush();
  assert.equal(h.controls.get("translation-line").textContent,"合写译文");
  h.controls.get("video").currentTime=2.5;h.controls.get("video").handlers.timeupdate();
  assert.equal(h.controls.get("translation-line").textContent,"合写译文");
  h.input("edit-source","Part one revised");await h.click("edit-apply");
  assert.equal(h.controls.get("translation-line").textContent,"合写译文");
  await h.click("project-save");
  const saved=JSON.parse(await h.blobs.at(-1).text());
  assert.equal(saved.translationRanges[1],2);
  assert.equal(saved.translations[2],"");
});

test("workbench downloads ASS with remembered preview font and width scaling",async()=>{
  const h=harness();await h.flush();await h.source();
  h.controls.get("font-family").value="Microsoft YaHei";h.controls.get("font-family").handlers.change();
  h.controls.get("export-format").value="ass";h.controls.get("export-format").onchange();
  await h.click("export");assert.match(h.downloads.at(-1),/\.ass$/u);
  const ass=await h.blobs.at(-1).text();assert.match(ass,/Original,Microsoft YaHei,22/u);assert.match(ass,/Dialogue: /u);
  const preferences=JSON.parse(h.local["vcaption-player-preferences"]);
  assert.equal(preferences.style.fontFamily,"Microsoft YaHei");assert.equal(preferences.exportFormat,"ass");
  assert.match(h.controls.get("original-line").style.fontFamily,/Microsoft YaHei/u);
});
test("local list dimensions survive preference writes independently of source project",async()=>{
  const h=harness();await h.flush();await h.source();
  h.controls.get("panel-width").value="480";h.controls.get("panel-height").value="900";h.controls.get("panel-width").handlers.change();
  const preferences=JSON.parse(h.local["vcaption-player-preferences"]);assert.equal(preferences.panelWidth,480);assert.equal(preferences.panelHeight,900);
  await h.click("project-save");const project=JSON.parse(await h.blobs.at(-1).text());assert.equal(project.originalCues[0].text,"Read slowly and notice every word.");
});
test("local playback position belongs to the restored project and is clamped to loaded media",async()=>{
  const h=harness({title:"resume",resumeTime:12,cues:[{id:1,start:0,end:20,text:"Original"}]});await h.flush();
  const video=h.controls.get("video");video.duration=10;video.handlers.loadedmetadata();assert.equal(video.currentTime,9.95);
  video.currentTime=4;video.paused=true;video.handlers.pause();await h.click("project-save");
  assert.equal(JSON.parse(await h.blobs.at(-1).text()).resumeTime,4);
});
test("local parent and embedded panel share export and follow preferences without source reloads",async()=>{
  const h=harness(undefined,undefined,true);await h.flush();await h.source();await h.click("show-tools");
  const frame=h.controls.get("local-tools");const receive=data=>h.windowEvents.get("message")({source:frame.contentWindow,origin:"chrome-extension://test",data});
  receive({type:"LOCAL_TOOLS_READY"});const sent=h.messages.at(-1);assert.equal(sent.preferences.exportFormat,"srt");
  assert.equal(sent.preferences.exportIncludeNotes,true);
  receive({type:"LOCAL_USE_PREFERENCES",revision:sent.revision,preferences:{exportFormat:"ass",exportLanguage:"original",exportIncludeNotes:false,autoScroll:false}});
  assert.equal(h.controls.get("export-format").value,"ass");assert.equal(h.controls.get("follow").checked,false);
  assert.equal(h.controls.get("export-include-notes").checked,false);
  h.controls.get("clear-speaker-markers").checked=false;h.controls.get("clear-speaker-markers").handlers.change();
  assert.equal(h.messages.at(-1).type,"LOCAL_SPEAKER_MARKERS");assert.equal(h.messages.at(-1).enabled,false);
  h.controls.get("export-format").value="vtt";h.controls.get("export-format").onchange();
  assert.equal(h.messages.at(-1).type,"LOCAL_USE_PREFERENCES");assert.equal(h.messages.at(-1).preferences.exportFormat,"vtt");
  assert.equal(h.messages.at(-1).preferences.exportIncludeNotes,false);
});

test("local tools use the existing panel, reject foreign/stale results, preserve live drafts and source",async()=>{
  const h=harness(undefined,undefined,true);await h.flush();await h.source();await h.click("show-tools");
  const frame=h.controls.get("local-tools"); assert.equal(frame.src,"chrome-extension://test/sidepanel.html?local=1");
  const receive=data=>h.windowEvents.get("message")({source:frame.contentWindow,origin:"chrome-extension://test",data});
  receive({type:"LOCAL_TOOLS_READY"}); const sent=h.messages.at(-1);assert.equal(sent.type,"LOCAL_PROJECT");
  const id=sent.project.cues[0].id;
  h.input("edit-source","Still typing");
  receive({type:"LOCAL_RESULT",revision:sent.revision-1,project:{translations:{[id]:"wrong"}}});
  assert.equal(h.controls.get("edit-translation").value,"");
  receive({type:"LOCAL_RESULT",revision:sent.revision,project:{translations:{[id]:"收到译文"},corrections:{[id]:"AI repair"}}});
  assert.equal(h.controls.get("edit-source").value,"Still typing");assert.equal(h.controls.get("edit-apply").disabled,false);
  assert.equal(h.controls.get("original-line").textContent,"AI repair");assert.equal(h.controls.get("translation-line").textContent,"收到译文");
  await h.click("edit-apply");assert.equal(h.controls.get("original-line").textContent,"Still typing");
  const updated=h.messages.at(-1);assert.equal(updated.project.originalCues[0].text,"Read slowly and notice every word.");
  const before=h.messages.length;h.controls.get("ktv").checked=true;h.controls.get("ktv").handlers.change();
  assert.equal(h.messages.length,before+1);assert.equal(h.messages.at(-1).type,"LOCAL_PREVIEW");
  h.windowEvents.get("message")({source:frame.contentWindow,origin:"https://evil.invalid",data:{type:"LOCAL_RESULT",revision:updated.revision,project:{translations:{[id]:"bad"}}}});
  assert.equal(h.controls.get("translation-line").textContent,"收到译文");
});


test("bundled workbench imports third-field notes without rewriting original or translated cues", async () => {
  const h=harness(); await h.flush(); await h.source();
  h.input("edit-translation","旧译文"); await h.click("edit-apply");
  h.controls.get("paste-kind").value="translation";
  h.controls.get("paste-text").value="1: /// /// [Read slowly｜慢读] 说明";
  await h.click("paste-apply");
  assert.equal(h.controls.get("edit-translation").value,"旧译文");
  assert.equal(h.controls.get("original-line").textContent,"Read slowly and notice every word.");
  await h.click("project-save");
  const project=JSON.parse(await h.blobs.at(-1).text());
  assert.equal(project.notes[1],"[Read slowly｜慢读] 说明");
});

test("bundled workbench imports separate repair and note sections",async()=>{
  const h=harness();await h.flush();await h.source();
  h.controls.get('paste-kind').value='translation';
  h.controls.get('paste-text').value='译文：\n[1]仔细阅读[2]理解下一个观点\n修复：\n[1]slowly => carefully\n备注：\n[1]『carefully』表示仔细';
  await h.click('paste-apply');
  assert.equal(h.controls.get('original-line').textContent,'Read carefully and notice every word.');
  assert.equal(h.controls.get('translation-line').textContent,'仔细阅读');
  await h.click('project-save');
  const project=JSON.parse(await h.blobs.at(-1).text());
  assert.equal(project.corrections[1],'Read carefully and notice every word.');
  assert.equal(project.notes[1],'『carefully』表示仔细');
});

test("workbench notes have time markers, independent reading time and remembered export inclusion",async()=>{
  const h=harness({cues:[{id:1,start:0,end:1,text:"Original"}],notes:{1:"字".repeat(80)}});await h.flush();
  assert.equal(h.controls.get("export-include-notes").checked,true);
  assert.match(h.controls.get("cue-count").textContent,/1 条备注/u);
  assert.match(h.controls.get("cue-list").children[0].children[0].textContent,/ⓘ/u);
  const video=h.controls.get("video"),note=h.controls.get("stage").children.find(node=>node.className==="vct-caption-note");
  video.currentTime=3;video.handlers.timeupdate();assert.equal(note.style.display,"block");
  video.currentTime=4;video.handlers.timeupdate();assert.equal(note.style.display,"block");
  video.currentTime=16;video.handlers.timeupdate();assert.equal(note.style.display,"none");
  await h.click("export");assert.match(await h.blobs.at(-1).text(),/00:00:00,000 --> 00:00:16,000\n\[备注\]/u);
  h.controls.get("export-include-notes").checked=false;h.controls.get("export-include-notes").onchange();
  await h.click("export");assert.doesNotMatch(await h.blobs.at(-1).text(),/\[备注\]/u);
  await h.click("project-save");assert.equal(JSON.parse(await h.blobs.at(-1).text()).notes[1],"字".repeat(80));
  const reopened=harness(undefined,undefined,false,h.local);await reopened.flush();
  assert.equal(reopened.controls.get("export-include-notes").checked,false);
});


test("reading unit conversion preserves speed and reopens local reading preferences", async () => {
  const h=harness();await h.flush();await h.source();
  const unit=h.controls.get("reading-unit"),seconds=h.controls.get("reading");
  assert.equal(Number(seconds.value),.5);
  unit.value="1";unit.handlers.change({target:unit});
  assert.equal(Number(seconds.value),.05);
  assert.match(h.controls.get("reading-formula").textContent,/÷1×0.05秒/u);
  seconds.value=".08";seconds.handlers.change({target:seconds});
  unit.value="10";unit.handlers.change({target:unit});
  assert.equal(Number(seconds.value),.8);
  const reopened=harness(undefined,undefined,false,h.local);await reopened.flush();
  assert.equal(Number(reopened.controls.get("reading").value),.8);
  assert.equal(Number(reopened.controls.get("reading-unit").value),10);
});


test('last local edit is persisted without waiting for a debounce timer',async()=>{
  const h=harness();await h.flush();await h.source();
  h.input('edit-translation','最后一次编辑');await h.click('edit-apply');
  assert.equal(h.snapshots.at(-1).translations[1],'最后一次编辑');
  assert.match(h.controls.get('save-state').textContent,/已在此浏览器保存/);
});

test('failed local project storage retains transfer and warns about unsaved data on close',async()=>{
  const h=harness(undefined,{cues:[{id:1,start:0,end:3,text:'Source'}]},false,{},true);
  await h.flush();
  assert.equal(h.env.transferConsumed,undefined);
  assert.match(h.controls.get('save-state').textContent,/保存不可用/);
  let prevented=false;h.windowEvents.get('beforeunload')({preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
});

test('settings management synchronizes the open local workbench and deleted content cannot be written back by a queued old save', async () => {
  const h = harness(); await h.flush(); await h.source();
  h.input('edit-translation', '尚未保存的旧编辑');
  const pending = h.controls.get('edit-apply').onclick();
  await h.manage(undefined); await pending; await h.flush();
  assert.equal(h.controls.get('cue-count').textContent, '0 条 · 0 条有时间轴');
  assert.doesNotMatch(JSON.stringify(h.snapshots.at(-1)), /尚未保存的旧编辑/u);
  await h.manage({ title: 'Managed', cues: [{ id: 1, start: 0, end: 2, text: 'Managed source' }], translations: { 1: '管理页译文' } });
  assert.equal(h.controls.get('original-line').textContent, 'Managed source');
  assert.equal(h.controls.get('translation-line').textContent, '管理页译文');
});
