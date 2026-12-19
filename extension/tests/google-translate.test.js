import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { planGoogleChunks, parseGoogleReply, googleTranslateUrl, googleTranslatePage } from "../shared/google-translate.js";
import { createGoogleBridge } from "../shared/google-bridge.js";

const cues = Array.from({ length: 12 }, (_, index) => ({ id: index + 1, text: `English subtitle number ${index + 1}` }));
const settings = { contextBefore: 2, contextAfter: 2 };
const replyText = chunk => chunk.entries.map(entry => entry.marker ? entry.marker
  : entry.contextStart ? `${entry.contextStart} /// 译文${entry.cueId} /// ${entry.contextEnd}`
  : `${entry.number}: 译文${entry.cueId}`).join(" /// ");

test("Google chunks include context but import only core numbered subtitles", () => {
  const [chunk] = planGoogleChunks(cues, [3, 4], settings);
  assert.equal(chunk.entries.length, 4);
  assert.ok(!chunk.text.includes("Corrected English"));
  const result = parseGoogleReply(replyText(chunk), chunk.entries);
  assert.deepEqual([...result], [[4, "译文4"], [5, "译文5"]]);
});

test("long Google batches split under the text limit and preserve all core ids exactly once", () => {
  const long = cues.map(cue => ({ ...cue, text: "a ".repeat(300) }));
  const chunks = planGoogleChunks(long, long.map((_, i) => i), settings, "VCT-test", 4500);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.text.length <= 4500));
  assert.deepEqual(chunks.flatMap(chunk => chunk.entries.filter(entry => !entry.context).map(entry => entry.cueId)), long.map(cue => cue.id));
  const oversized = planGoogleChunks([{ id: 1, text: "a".repeat(5000) }], [0], settings);
  assert.equal(oversized.length, 1);
  assert.match(oversized[0].text, /a{5000}/u);
});

test("Google alignment rejects missing, duplicated and stale numbered replies", () => {
  const chunk = { entries: [{ number: 1, cueId: 1 }, { number: 2, cueId: 2 }] };
  assert.throws(() => parseGoogleReply("1: 一", chunk.entries), /缺少/u);
  assert.throws(() => parseGoogleReply("1: 一\n1: 二\n2: 三", chunk.entries), /重复/u);
  assert.throws(() => parseGoogleReply("1: 一\n2: 二\n9999: 旧批次", chunk.entries), /不属于/u);
  assert.deepEqual([...parseGoogleReply("１：第一行\n换行文字\n２：第二行", chunk.entries)], [[1, "第一行 换行文字"], [2, "第二行"]]);
});

test("Google URL submits numbered text and configured target, without an AI prompt", () => {
  const url = new URL(googleTranslateUrl("1000: hello\n1001: goodbye", "简体中文"));
  assert.equal(url.origin, "https://translate.google.com");
  assert.equal(url.searchParams.get("tl"), "zh-CN");
  assert.equal(url.searchParams.get("sl"), "auto");
  assert.equal(url.searchParams.get("text"), "1000: hello\n1001: goodbye");
  assert.throws(() => googleTranslateUrl("text", "随便"), /语言代码/u);
});

function googleApi() {
  const session = {}, tabs = new Map(), windows = new Map(), opened = [];
  const api = { storage: { session: {
    async get(key) { return Object.fromEntries((Array.isArray(key)?key:[key]).map(k=>[k,session[k]])); }, async set(value) { Object.assign(session, value); }
  } }, tabs: {
    async get(id) { if (!tabs.has(id)) throw new Error("closed"); return tabs.get(id); },
    async create(options) { const tab = { ...options, id: tabs.size + 1, windowId: 1, status: "complete" }; tabs.set(tab.id, tab); opened.push(options); return tab; },
    async update(id, value) { Object.assign(tabs.get(id), value); }
  }, windows: {
    async get(id) { return windows.get(id); },
    async create(options) {
      const id = windows.size + 1;
      const tab = options.tabId ? tabs.get(options.tabId) : { id: tabs.size + 1, status: "complete", url: options.url };
      tab.windowId = id; tab.active = true; tabs.set(tab.id, tab);
      const window = { ...options, id, tabs: [tab] }; windows.set(id, window); opened.push(options); return window;
    }, async update() {}
  }, scripting: {
    async executeScript() { return [{ result: { text: "1000: 译一\n1001: 译二" } }]; }
  } };
  return { api, opened, tabs, session, windows };
}

const request = {site:"youtube", type: "GOOGLE_TRANSLATE", text: "1000: hello\n1001: goodbye", targetLanguage: "简体中文",
  entries: [{ number: 1000, cueId: 1, context: false }, { number: 1001, cueId: 2, context: false }] };

test("automatic Google requests never activate a tab or focus or create a window", async () => {
  const mock = googleApi();
  const update = mock.api.tabs.update;
  const updates = [];
  mock.api.tabs.update = async (id, options) => { updates.push(options); return update(id, options); };
  mock.api.windows.update = async () => { throw new Error("Unexpected focus"); };
  mock.api.windows.create = async () => { throw new Error("Unexpected window"); };
  const bridge = createGoogleBridge(mock.api);
  await bridge.handle(request);
  await bridge.handle({site:"youtube", ...request, text: "1000: next\n1001: text" });
  assert.equal(mock.opened[0].active, false);
  assert.ok(updates.every(options => !Object.hasOwn(options, "active")));
});

test("Google bridge opens an inactive tab directly with text and reuses it for automatic reading", async () => {
  const mock = googleApi();
  const bridge = createGoogleBridge(mock.api);
  assert.deepEqual((await bridge.handle(request)).translations, [[1, "译一"], [2, "译二"]]);
  assert.equal((await bridge.handle(request)).ok, true);
  assert.equal(mock.opened.length, 1);
  assert.equal(mock.opened[0].active, false);
  assert.equal(mock.windows.size, 0);
  assert.equal(new URL(mock.opened[0].url).searchParams.get("text"), request.text);
  assert.equal(mock.tabs.get(1).active, false);
});

test("Google bridge forwards a long individual entry instead of rejecting it", async () => {
  const mock=googleApi();
  const longText=`1000: ${'a'.repeat(5000)}\n1001: goodbye`;
  const result=await createGoogleBridge(mock.api).handle({...request,text:longText});
  assert.deepEqual(result.translations,[[1,'译一'],[2,'译二']]);
  assert.equal(new URL(mock.opened[0].url).searchParams.get('text'),longText);
});

test("Google stop is available while extraction is running and discards late results", async () => {
  const mock = googleApi();
  let finish, started;
  const waiting = new Promise(resolve => { started = resolve; });
  mock.api.scripting.executeScript = async () => { started(); return new Promise(resolve => {
    finish = () => resolve([{ result: { text: "1000: 译一\n1001: 译二" } }]);
  }); };
  const bridge = createGoogleBridge(mock.api);
  const run = bridge.handle(request);
  await waiting;
  assert.equal((await bridge.handle({site:"youtube", type: "GOOGLE_STOP" })).ok, true);
  finish();
  assert.equal((await run).canceled, true);
});

test("Google webpage extractor waits for output stability and excludes another request", async () => {
  const page = { spans: [{ innerText: "1000: 你好", getClientRects: () => [{}] }] };
  const source = "1000: hello";
  const context = vm.createContext({ URL, location: { href: googleTranslateUrl(source, "en") },
    setTimeout(fn) { fn(); }, document: { querySelectorAll(selector) { return selector.includes("W297wb") ? page.spans : []; } } });
  const run = vm.runInContext(`(${googleTranslatePage.toString()})`, context);
  assert.equal((await run({ text: source })).texts[0], "1000: 你好");
  assert.equal((await run({ text: "1000: another request", firstNumber: 1000 })).pending, true);
  context.setTimeout = fn => { page.spans[0].innerText += "变更"; fn(); };
  assert.equal((await run({ text: source, firstNumber: 1000 })).pending, true);
});

test("Google core numbering matches AI batch positions across webpage chunks", () => {
  const long = cues.map(cue => ({ ...cue, text: "a ".repeat(700) }));
  const chunks = planGoogleChunks(long, long.map((_, i) => i), { contextBefore: 1, contextAfter: 1 }, "VCT-G-123abc");
  assert.ok(chunks.length > 1);
  assert.deepEqual(chunks.flatMap(chunk => chunk.entries.filter(entry => !entry.context).map(entry => entry.number)), long.map((_, i) => i + 1));
  for (const chunk of chunks) {
    assert.equal(chunk.entries[0].marker, chunk.marker);
    assert.equal(chunk.entries[0].number, undefined);
    const reply = replyText(chunk);
    assert.equal(parseGoogleReply(reply, chunk.entries).size, chunk.count);
    assert.throws(() => parseGoogleReply(reply.replace(chunk.marker, "older-request"), chunk.entries), /旧批次/u);
  }
});

test("Google parsing handles merged DOM lines, fragmented values, number grouping and invisible characters", () => {
  const entries = [{ number: 488641, cueId: 1 }, { number: 488642, cueId: 2 }];
  assert.deepEqual([...parseGoogleReply("488,641：1945年，德日战败。488,642：与美国盟国的战争。", entries)], [[1, "1945年，德日战败。"], [2, "与美国盟国的战争。"]]);
  assert.deepEqual([...parseGoogleReply("488641:\n\u200b第一句\n488642:\n第二句", entries)], [[1, "第一句"], [2, "第二句"]]);
  assert.deepEqual([...parseGoogleReply("1: 12:00见\n2: 第二句", [{ number: 1, cueId: 1 }, { number: 2, cueId: 2 }, { number: 12, cueId: 3, context: true }])], [[1, "12:00见"], [2, "第二句"]]);
  const [chunk] = planGoogleChunks(cues, [0, 1], { contextBefore: 0, contextAfter: 0 }, "VCT-G-abc1-0-2-123");
  const flat = `0: ${chunk.marker} 1: 第一译文2: 第二译文`;
  const legacy = [{ number: 0, context: true, marker: chunk.marker }, { number: 1, cueId: 1 }, { number: 2, cueId: 2 }];
  assert.deepEqual([...parseGoogleReply(flat, legacy)], [[1, "第一译文"], [2, "第二译文"]]);
});

test("Google collects every edited result paragraph, not just the first matching fragment", async () => {
  const source = "1: hello\n2: goodbye";
  const paragraphs = ["1: 你好", "2: 再见"].map(innerText => ({ innerText, getClientRects: () => [{}] }));
  const context = vm.createContext({ URL, location: { href: googleTranslateUrl(source, "简体中文") },
    setTimeout(fn) { fn(); }, document: { querySelectorAll(selector) { return selector.includes("jqKxS") ? paragraphs : []; } } });
  const run = vm.runInContext(`(${googleTranslatePage.toString()})`, context);
  const result = await run({ text: source });
  assert.deepEqual([...parseGoogleReply(result.texts[0], [{ number: 1, cueId: 1 }, { number: 2, cueId: 2 }])], [[1, "你好"], [2, "再见"]]);
});

test("Google automatic reading proceeds while the tab is still loading unrelated resources", async () => {
  const mock = googleApi();
  const create = mock.api.tabs.create;
  mock.api.tabs.create = async options => {
    const tab = await create(options); tab.status = "loading"; return tab;
  };
  const bridge = createGoogleBridge(mock.api);
  assert.equal((await bridge.handle(request)).ok, true);
  assert.equal(mock.tabs.get(1).status, "loading");
});

test("Google tries the complete candidate after a partial first fragment", async () => {
  const mock = googleApi();
  mock.api.scripting.executeScript = async () => [{ result: { texts: ["1000: 译一", "1000: 译一\n1001: 译二"] } }];
  assert.deepEqual((await createGoogleBridge(mock.api).handle(request)).translations, [[1, "译一"], [2, "译二"]]);
});

test("Google submits entries on one line with its own separators and removes them from saved values", () => {
  const [chunk] = planGoogleChunks(cues, [1, 2], settings, "VCT-G-compact");
  assert.equal(chunk.text.includes("\n"), false);
  assert.ok(chunk.text.includes(" /// 1:"));
  const reply = replyText(chunk);
  assert.deepEqual([...parseGoogleReply(reply, chunk.entries)], [[2, "译文2"], [3, "译文3"]]);
  assert.throws(() => parseGoogleReply(reply + " /// 99: 错误条目", chunk.entries), /不属于/u);
});

test("Google /// boundaries do not invoke AI English-repair parsing or remove literal slashes", () => {
  const [chunk] = planGoogleChunks(cues, [0, 1], {contextBefore:0, contextAfter:0}, "VCT-G-separate");
  const reply = `${chunk.marker} /// 1: 中文 /// keep these literal slashes /// 2: 第二条`;
  assert.deepEqual([...parseGoogleReply(reply, chunk.entries)], [[1, "中文 /// keep these literal slashes"], [2, "第二条"]]);
  const fullwidth = reply.replaceAll("///", "／ ／ ／");
  assert.deepEqual([...parseGoogleReply(fullwidth, chunk.entries)], [[1, "中文 /// keep these literal slashes"], [2, "第二条"]]);
});

test("Google partial reply saves labeled entries around missing 99 and excludes duplicate labels", () => {
  const entries = [{ number: 0, context: true, marker: "VCT-G-partial" },
    ...[98, 99, 100].map(number => ({ number, cueId: number, separator: "///" })),
    { number: 20001, cueId: 101, context: true, separator: "///" }];
  const reply = "0: VCT-G-partial /// 98: 身体感知 /// 100: 知识或灵魂 /// 20001: 下文";
  assert.deepEqual([...parseGoogleReply(reply, entries, { allowMissing: true })], [[98, "身体感知"], [100, "知识或灵魂"]]);
  assert.deepEqual([...parseGoogleReply(reply + " /// 98: 重复", entries, { allowMissing: true })], [[100, "知识或灵魂"]]);
  assert.throws(() => parseGoogleReply(reply.replace("VCT-G-partial", "older-request"), entries, { allowMissing: true }), /旧批次/u);
});

test("Google bridge returns stable partial results instead of rejecting the whole chunk", async () => {
  const mock = googleApi();
  mock.api.scripting.executeScript = async () => [{ result: { texts: ["1000: 已译"] } }];
  assert.deepEqual((await createGoogleBridge(mock.api).handle(request)).translations, [[1, "已译"]]);
});

test("Google removes bracket notes from core and context and retains batch labels on repair", () => {
  const sample = ["[Music]", "Hello [applause]", "【掌声】", "World [music]"].map((text, i) => ({ id: i + 1, text }));
  const [chunk] = planGoogleChunks(sample, [0, 1, 2], { contextBefore: 2, contextAfter: 2, hideBracketNotes: true }, "VCT-G-clean");
  assert.deepEqual(chunk.entries.filter(entry => !entry.context).map(entry => entry.cueId), [2]);
  assert.match(chunk.text, /1: Hello/u);
  assert.match(chunk.text, /VCT-CA \/\/\/ World \/\/\/ VCT-CEA/u);
  assert.doesNotMatch(chunk.text, /10001:|20001:/u);
  assert.doesNotMatch(chunk.text, /music|applause|掌声/iu);
  const [repair] = planGoogleChunks(sample, [3], { contextBefore: 0, contextAfter: 0 }, "VCT-G-repair", 4500, new Map([[3, 99]]));
  assert.equal(repair.entries.find(entry => !entry.context).number, 99);
  assert.equal(sample[0].text, "[Music]");
});

test("Google uses the requested batch size and keeps all subtitle numbers", () => {
  const sample = Array.from({ length: 301 }, (_, i) => ({ id: i + 1, text: `s${i + 1}` }));
  const chunks = planGoogleChunks(sample, sample.map((_, i) => i), { batchSize: 300, contextBefore: 0, contextAfter: 0 }, "VCT-G-batch");
  assert.deepEqual(chunks.map(chunk => chunk.count), [300, 1]);
  assert.deepEqual(chunks.flatMap(chunk => chunk.entries.filter(entry => !entry.context).map(entry => entry.number)), sample.map((_, i) => i + 1));
  assert.ok(chunks.every(chunk => !/(?:^|\/\/\/)\s*(?:0|10001|20001):/u.test(chunk.text)));
  const limited = planGoogleChunks(sample, sample.slice(0, 151).map((_, i) => i), { batchSize: 75, contextBefore: 0, contextAfter: 0 });
  assert.deepEqual(limited.map(chunk => chunk.count), [75, 75, 1]);
});

test("Google discards complete unnumbered context blocks before recognizing any body labels", () => {
  const [chunk] = planGoogleChunks(cues, [2, 3], settings, "VCT-G-context");
  const reply = `${chunk.marker} /// VCT-CB /// 1: 上文里的编号 /// 9999: 上文 /// VCT-CEB /// 1: 正文一 /// 2: 正文二 /// VCT-CA /// 2: 下文 /// 很长的下文段落 /// VCT-CEA`;
  assert.deepEqual([...parseGoogleReply(reply, chunk.entries)], [[3, "正文一"], [4, "正文二"]]);
  assert.throws(() => parseGoogleReply(reply.replace("VCT-CEA", ""), chunk.entries, { allowMissing: true }), /边界/u);
});

test("Google rejects the exported repeated-number run and the merged scriptura paragraph", () => {
  const sample = [{ id: 1, text: "project you can find the playlist right" },
    { id: 2, text: "written in scriptura continua which made" }];
  const [chunk] = planGoogleChunks(sample, [0, 1], { batchSize: 150 }, "VCT-G-export-bug");
  const garbage = "14: 15: 15: 16: 17: 18: 18: 19: 19: 19: 19: 10: 19: 19: 19: 10: 19: 19: 10: 11: 19: 11: 12: 19: 11: 12: 19: 12: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 19: 10: 11: 19: 11: 12 ...2: 19: 19: 19: 19: 10: 11: 12: 13: 19: 19: 19: 19: 19: 19: 19: 1 作为一名建筑师，我必须说";
  const merged = "是用连续文字写成的 这使得人们几乎不可能在不读音节的情况下阅读。那么，安布罗斯主教为何花费如此多的时间和精力练习默读呢？默读又是如何成为12世纪的常态的呢？发生了一件不可思议的事情：他们在默读之前发明了标点符号。阅读曾经是一种集体活动，这意味着分享一个普遍接受的观点比拥有个人想法更重要。但随着标点符号的改变，越来越多的人开始私下默读。人们开始为了娱乐或满足个人好奇心而阅读，这导致了世界各地的文化变革。";
  assert.throws(() => parseGoogleReply(`${chunk.marker} /// 1: ${garbage} /// 2: 正常`, chunk.entries, { allowMissing: true }), /混入编号/u);
  assert.throws(() => parseGoogleReply(`${chunk.marker} /// 1: 正常 /// 2: ${merged}`, chunk.entries, { allowMissing: true }), /合成一段/u);
  assert.throws(() => parseGoogleReply(`${chunk.marker} /// 1: 正常 /// 1: 重复`, chunk.entries, { allowMissing: true }), /重复/u);
});

test("Google gives malformed stable replies back for smaller retry without saving guessed alignment", async () => {
  const mock = googleApi();
  const [chunk] = planGoogleChunks(cues, [0, 1], { batchSize: 150 }, "VCT-G-malformed");
  mock.api.scripting.executeScript = async () => [{ result: { texts: [`${chunk.marker} /// 1: 译文一 /// 1: 重复`] } }];
  const result = await createGoogleBridge(mock.api).handle({site:"youtube", type: "GOOGLE_TRANSLATE", ...chunk, targetLanguage: "简体中文" });
  assert.deepEqual(result.translations, []);
  assert.match(result.warning, /重复/u);
});
