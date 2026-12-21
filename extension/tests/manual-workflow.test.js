import {workflowTasks,workflowMissing,selectWorkflowTasks,buildWorkflowPrompt} from "../shared/workflow.js";
import { updateSubtitleNotes, normalizeManualReply, hasNoteReply, splitTranslationReferences, mergeTranslationReferences, translationReferencesForCues, translationReferenceConflicts } from "../shared/subtitle-notes.js";
import { formatClock, parseTimedText, parseJson3, parseNumberedTranslation, parsePlainText } from "../shared/captions.js";
import { normalizeVideoContext, normalizeTranslationInvocation, makeTranslationInvocation } from "../shared/video-context.js";
import { resolveApiTranslationSettings } from "../shared/api-profiles.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { nextBatchAfterPositions, rememberManualBatch, manualBatchMarker, parseManualResponse, parseManualResponses, buildTranslatedBatches, translationChangeSummary, compactImportSummary, remainingManualPositions } from "../shared/manual-batches.js";
import { buildPrompt, buildMultiBatchPrompt, planTranslationBatches, parseBatchTranslation, parseTranslationResponse } from "../shared/translator.js";
import {normalizeSettings} from "../shared/settings.js";
import { googleLanguage, planGoogleChunks } from "../shared/google-translate.js";
import { cleanSubtitleDisplay, cleanTranslationDisplay, subtitleHasDisplayContent, subtitleTranslationIds, sourceCuesForPrompt } from "../shared/subtitle-cleanup.js";
import { webcrypto } from "node:crypto";
import { captureTranslationOrigins, translationOriginCounts } from "../shared/translation-origin.js";
import { updateTranslationRanges } from "../shared/translation-record.js";
import {correctedWordSpans} from "../shared/cue-editor.js";

const source = readFileSync(new URL("../sidepanel.js", import.meta.url), "utf8");
function panelFunction(name) {
  const match = source.match(new RegExp(`(?:async )?function ${name}\\([^]*?(?=\\n(?:async )?function )`, "u"));
  assert.ok(match, `Missing panel function ${name}`);
  return match[0];
}

function harness({ realDeepseek = false, renderOnSave = false } = {}) {
  const elements = new Map();
  const state = {
    batchRequests: {}, panelPreferences: { polishTranslation: true, polishOriginal: false }, cacheKey: "video", translationRecord: { id: "default" },
    settings: { ...normalizeSettings(), batchSize: 2,processingTasks:{translation:true,notes:false} }, sourceLanguage: "English", running: false,
    cues: Array.from({ length: 5 }, (_, index) => ({ id: index + 1, text: `line ${index + 1}` })),
    translations: { 1: "旧译一", 2: "旧译二", 3: "旧译三" }, translationRanges: {}, corrections: {}, failed: [4],
    manualPlanKey: null, manualBatches: [], manualBatchIndex: 0, selectedBatchIndices: new Set(), translationOriginals: {}, selectedIds: new Set()
  };
  let persistedTranslations = { ...state.translations };
  let saves = 0;
  const savedFailures = [];
  let autoReads = 0;
  const timers = new Map();
  let timerId = 0;
  const context = vm.createContext({
    processingSegmentation:()=>false,
    state, workflowTasks,workflowMissing,selectWorkflowTasks,buildWorkflowPrompt, rememberManualBatch, updateSubtitleNotes, updateTranslationRanges, normalizeManualReply, hasNoteReply, splitTranslationReferences, mergeTranslationReferences, translationReferencesForCues, translationReferenceConflicts, normalizeVideoContext, normalizeTranslationInvocation, makeTranslationInvocation, resolveApiTranslationSettings,
    captionEditingLocked:()=>false,preparationNeeded:()=>false,preferenceSite:()=>"youtube",saveScopedPreference:async()=>{},
    rememberTranslationInvocation: async (provider, settings, count) => { state.lastInvocation = makeTranslationInvocation(provider, settings, {}, count); },
    nextBatchAfterPositions, manualBatchMarker, parseManualResponse, parseManualResponses, buildTranslatedBatches, translationChangeSummary, compactImportSummary, buildPrompt, buildMultiBatchPrompt, planTranslationBatches, parseBatchTranslation, parseTranslationResponse, translationOriginCounts,
    googleLanguage, planGoogleChunks, cleanSubtitleDisplay, cleanTranslationDisplay, subtitleHasDisplayContent, subtitleTranslationIds, sourceCuesForPrompt, correctedWordSpans, crypto: webcrypto, googleRevision: 0,
    pendingManualPositions: remainingManualPositions,
    $: (id) => {
      if (!elements.has(id)) elements.set(id, { value: "", open: false, replaceChildren() {}, add() {}, append(child) { child.parentNode = this; }, focus() { this.focused = true; } });
      return elements.get(id);
    },
    renderBatchSizeControls() {}, renderBatchScope() {}, renderManualPanel() {}, renderPolishPanel() {}, renderTranslationPanel() {}, renderAll() {}, scheduleOverlay() {}, toast() {}, rememberBatchSelection() {},
    displayTranslations() { return state.translations; },
    applyImportedCorrections(corrections) { for (const [id, text] of corrections) state.corrections[id] = text; },
    async persistTranslations() { state.translationOriginals = captureTranslationOrigins(persistedTranslations, state.translations, state.translationOriginals); persistedTranslations = { ...state.translations }; saves++; savedFailures.push([...state.failed]); if (renderOnSave) context.renderManualPanel(); },
    async readAndSaveDeepseekReply() { return { pending: "正在生成" }; },
    scheduleDeepseekAutoRead() { autoReads++; }, stopDeepseekAutoRead() {},
    chrome: { runtime: { async sendMessage() { return {ok:true}; } }, storage: { local: { async get() { return {}; }, async set() {} } } },
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    deepseekBusy: false, deepseekOperations: 0, deepseekRevision: 0, deepseekJob: null,
    deepseekAutoSubmit: null, deepseekAutoTimer: null, deepseekAutoJobId: null
  });
  const names = ["recordManualMarker", "webChatProvider", "webChatType", "currentVideoContext", "settingsWithVideoContext", "manualCacheKey", "ensureManualPlan", "remainingManualPositions", "selectedManualBatchIndices", "promptBatchIndices", "selectedBatchCueIds", "advanceManualBatch", "prepareManualBatch",
    "copyManualBatch", "copyWorkflowPrompt", "importManualReply", "applyManualBatch", "runDeepseekOperation", "submitDeepseekBatch", "submitDeepseekRetry", "setWebProcessingStatus", "advanceDeepseekSubmission", "deepseekAction", "googleAction", "correctedCue", "selectedCues", "filteredCues", "exportNotice", "translationContinuation", "renderArticle"];
  if (realDeepseek) names.push("deepseekRequest", "stopDeepseekAutoRead", "readAndSaveDeepseekReply", "scheduleDeepseekAutoRead");
  if (renderOnSave) { names.push("renderManualPanel"); context.Option = class { constructor(text,value) { this.text=text; this.value=value; } }; }
  vm.runInContext(names.map(panelFunction).join("\n"), context);
  return { context, state, elements, savedFailures, timers, saves: () => saves, autoReads: () => autoReads };
}

// Exercise the shipped common importer, including old reply formats.
function useWorkflowImporter(h,kind) {
  h.context[kind==='polish'?'importPolishBatch':'importNoteBatch']=async text=>{
    h.context.$('manual-response').value=text;
    if(kind==='polish'){
      h.context.ensureManualPlan();
      const parsed=parseManualResponses(normalizeManualReply(text),h.context.manualCacheKey(),h.state.cues,h.state.manualBatches,h.state.batchRequests);
      h.state.workflowReplyIntent={markers:[parsed.marker.toLowerCase()],ids:h.state.cues.map(c=>c.id),fields:{repair:false,translation:true,notes:false}};
    }
    await h.context.applyManualBatch();
  };
}

test("saved partial translations select the first incomplete batch and survive preparing a retranslation", () => {
  const h = harness();
  h.state.wordPlan={repairFlow:{readyCount:0}};
  h.context.ensureManualPlan();
  assert.equal(h.state.manualBatchIndex, 1);
  assert.deepEqual(h.state.manualBatches.map(batch => h.context.remainingManualPositions(batch)), [[], [3], [4]]);
  h.state.manualBatchIndex = 0;
  const payload = h.context.prepareManualBatch(false);
  assert.deepEqual([...payload.positions], [0, 1]);
  assert.equal(h.elements.get("manual-details")?.open ?? false, false);
  assert.deepEqual(h.context.remainingManualPositions(h.state.manualBatches[0]), []);
  assert.equal(h.state.manualPlanKey, "video:2:");
  assert.deepEqual([...h.state.manualBatches[0]],[0,1]);
});

test("switching from DeepSeek to Qwen cancels old reading and continues the same saved project", async () => {
  const h = harness({ realDeepseek: true }), calls = [], memory = {};
  h.context.loadScopedPreference = async field => memory[field] || (field.endsWith("Mode") ? "reuse" : "deepseek");
  h.context.saveScopedPreference = async (field, _, value) => { memory[field] = value; };
  h.context.chrome.runtime.sendMessage = async message => {
    calls.push(message);
    return { ok: true, job: message.type.endsWith("STATUS") ? null : { id: "qwen-job", ...message } };
  };
  vm.runInContext(["restoreWebChatPreference", "changeWebChatProvider"].map(panelFunction).join("\n"), h.context);
  h.context.ensureManualPlan();
  const original = { ...h.state.translations };
  h.context.$("web-chat-provider").value = "qwen";
  await h.context.changeWebChatProvider();
  assert.equal(h.state.webChatProvider, "qwen");
  assert.equal(memory.webChatProvider, "qwen");
  assert.deepEqual(h.state.translations, original);
  assert.equal(calls[0].type, "DEEPSEEK_RELEASE");
  assert.equal(calls[1].type, "QWEN_STATUS");
  await h.context.submitDeepseekBatch(h.context.deepseekRevision);
  const sent = calls.find(message => message.type === "QWEN_SEND");
  assert.deepEqual([...sent.positions], [3]);
  assert.equal(h.state.lastInvocation.provider, "qwen");
});

test("a pending web batch is checked rather than submitted a second time", async () => {
  const h = harness(), calls = [];
  h.context.chrome.runtime.sendMessage = async message => { calls.push(message); return { ok: true }; };
  h.context.ensureManualPlan();
  const payload = h.context.prepareManualBatch(false, true);
  h.context.deepseekJob = { marker: payload.marker, planKey: payload.planKey, status: "sent" };
  await h.context.submitDeepseekBatch(h.context.deepseekRevision);
  assert.equal(calls.length, 0);
  assert.match(h.context.$("prepare-status").textContent, /已有网页任务/u);
  let job;
  h.context.deepseekJob=null;
  h.context.chrome.runtime.sendMessage=async message=>{calls.push(message);job={...message,id:'uncertain-send',status:'needs_attention',createdAt:Date.now()};return {ok:false,attempted:true,job,error:'未检测到提交成功'};};
  h.context.chrome.storage.local.get=async()=>({'deepseekJob:youtube':job});
  await h.context.deepseekAction('send');
  assert.equal(calls.filter(message=>message.type==='DEEPSEEK_SEND').length,1);assert.equal(h.autoReads(),1);
  assert.match(h.context.$('prepare-status').textContent,/继续检查回复/);
  h.context.deepseekAutoSubmit=null;
});

test("automatic webpage continuation submits only missing positions with stable batch numbering", () => {
  const h = harness();
  h.state.settings.batchSize = 100;
  h.context.ensureManualPlan();
  const prepared = h.context.prepareManualBatch(false, true);
  assert.deepEqual([...prepared.positions], [3, 4]);
  assert.match(prepared.prompt, /\[4\]line 4\n\[5\]line 5/u);
  assert.doesNotMatch(prepared.prompt, /1: line 4/u);
  assert.equal(h.state.translations[1], "旧译一");
  assert.match(prepared.prompt, /共2条/u);
});


test("pasted translation updates and advances while ignoring unsolicited source repairs", async () => {
  const h = harness();
  h.context.ensureManualPlan();
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  await h.context.importManualReply(`批次标识: ${marker}\n1: 更新一 /// repaired English`);
  assert.equal(h.state.translations[1], "更新一");
  assert.equal(h.state.translations[2], "旧译二");
  assert.equal(h.state.corrections[1], undefined);
  assert.equal(h.state.manualBatchIndex, 1);
  assert.equal(h.saves(), 1);
  assert.equal(h.elements.get("manual-response").value, "");
});

test("an unmatched pasted batch stays available for correction and does not change saved translations", async () => {
  const h = harness();
  const text = "批次标识: VCT-1234abcd-B1of3\n1: 错误视频译文";
  await assert.rejects(h.context.importManualReply(text), /不符/u);
  assert.equal(h.elements.get("manual-response").value, text);
  assert.equal(h.state.translations[1], "旧译一");
  assert.equal(h.saves(), 0);
});

test("saved progress also reflects later API translations without rebuilding batch identifiers", () => {
  const h = harness();
  h.context.ensureManualPlan();
  const key = h.state.manualPlanKey;
  h.state.translations[4] = "API 译文";
  assert.deepEqual(h.context.remainingManualPositions(h.state.manualBatches[1]), []);
  assert.equal(h.state.manualPlanKey, key);
});

test("completed empty translations stay blank in article view and do not count as export gaps", () => {
  const h = harness();
  h.state.cues = [{ id: 1, start: null, end: null, text: ">>" }, { id: 2, start: null, end: null, text: "Hello" }];
  h.state.translations = { 1: "" };
  h.state.view = "translation";
  h.context.$("export-language").value = "translation";
  assert.match(h.context.exportNotice(), /1 条缺译/u);
  const element = () => ({ dataset: {}, childNodes: [], textContent: "", addEventListener() {},
    append(...nodes) { this.childNodes.push(...nodes); }, appendChild(node) { this.childNodes.push(node); } });
  h.context.document = { createElement: element, createTextNode: text => ({ textContent: text }) };
  h.context.scrollToActiveCue = () => {};
  const list = element();
  h.context.renderArticle(list, h.state.cues);
  const segments = list.childNodes[0].childNodes[0].childNodes;
  assert.equal(segments[0].textContent, "");
  assert.equal(segments[2].textContent, "[未翻译]");
  h.state.translations[2] = "你好";
  assert.equal(h.context.exportNotice(), "");
});

test("blank follower import fills neighboring numbers and later edits dissolve only that range", async () => {
  const h = harness();
  h.context.ensureManualPlan();
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  await h.context.importManualReply(`批次标识: ${marker}\n译文：\n[1]合写译文[2]`);
  assert.equal(h.state.translations[1], "合写译文");
  assert.equal(h.state.translations[2], "");
  assert.equal(h.state.translationRanges[1], 2);
  assert.deepEqual(h.context.remainingManualPositions(h.state.manualBatches[0]), []);
  assert.equal(h.saves(), 1);
  await h.context.importManualReply(`批次标识: ${marker}\n译文：\n[2]单独译文`);
  assert.deepEqual(h.state.translationRanges, {});
  assert.equal(Object.hasOwn(h.state.translations, 1), false);
  assert.equal(h.state.translations[2], "单独译文");
});

test("pasting during API translation keeps the reply for later and does not overwrite running results", async () => {
  const h = harness();
  h.context.ensureManualPlan();
  h.state.running = true;
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  const text = `批次标识: ${marker}\n1: 更新一`;
  await assert.rejects(h.context.importManualReply(text), /API 翻译/u);
  assert.equal(h.elements.get("manual-response").value, text);
  assert.equal(h.state.translations[1], "旧译一");
  assert.equal(h.saves(), 0);
});

test("DeepSeek releases the busy state even when refreshing stored job state fails", async () => {
  const h = harness();
  h.context.chrome.storage.local.get = async () => { throw new Error("storage unavailable"); };
  await assert.rejects(h.context.runDeepseekOperation(async () => "done"), /storage unavailable/u);
  assert.equal(h.context.deepseekBusy, false);
});

test("a manual DeepSeek check resumes automatic waiting when the reply is still pending", async () => {
  const h = harness();
  h.context.deepseekJob = { id: "pending", status: "sent" };
  h.context.chrome.storage.local.get = async () => ({ "deepseekJob:youtube": h.context.deepseekJob });
  await h.context.deepseekAction("read");
  assert.equal(h.autoReads(), 1);
  assert.equal(h.context.deepseekBusy, false);
  const aged=harness({realDeepseek:true});let reads=0;
  aged.context.deepseekJob={id:'aged-job',status:'needs_attention',createdAt:Date.now()-31*60*1000};
  aged.context.chrome.storage.local.get=async()=>({'deepseekJob:youtube':aged.context.deepseekJob});
  aged.context.readAndSaveDeepseekReply=async()=>{reads++;return {saved:true};};
  aged.context.scheduleDeepseekAutoRead(aged.context.deepseekJob);
  await [...aged.timers.values()].at(-1)();
  assert.equal(reads,1);assert.match(aged.context.$('prepare-status').textContent,/自动对齐并保存/);
});

test("DeepSeek recovery remains actionable while another request is waiting", async () => {
  const h = harness();
  h.context.deepseekBusy = true;
  let messages = [];
  h.context.deepseekRequest = async type => { messages.push(type); return { ok: true }; };
  await h.context.deepseekAction("open");
  await h.context.deepseekAction("release");
  assert.deepEqual(messages, ["DEEPSEEK_OPEN", "DEEPSEEK_RELEASE"]);
  assert.equal(h.context.deepseekJob, null);
});

function deepseekHarness() {
  const h = harness({ realDeepseek: true });
  h.state.translations = {};
  let job = null;
  const submissions = [];
  h.context.chrome.storage.local.get = async () => ({ "deepseekJob:youtube": job });
  h.context.chrome.runtime = { async sendMessage(message) {
    if (message.type === "GOOGLE_STOP") return { ok: true };
    if (message.type === "DEEPSEEK_SEND") {
      submissions.push(message);
      job = { ...message, id: `job-${submissions.length}`, marker: message.marker, planKey: message.planKey,
        positions: [...message.positions], followup:Boolean(message.followupJobId), status: "sent", createdAt: Date.now() };
      return { ok: true, job };
    }
    if (message.type === "DEEPSEEK_READ") return { ok: true, job,
      text: `批次标识: ${job.marker}\n` + job.positions.map((position, index) => `${index + 1}: 译${position + 1} ///`).join("\n") };
    if (message.type === "DEEPSEEK_RELEASE") { job = null; return { ok: true }; }
    throw new Error(`Unexpected ${message.type}`);
  } };
  const tick = async () => {
    const [id, callback] = h.timers.entries().next().value || [];
    assert.ok(callback, "expected a scheduled reply read");
    h.timers.delete(id);
    await callback();
  };
  return { ...h, submissions, tick };
}

test("DeepSeek automatic submit saves and advances every batch, creating a new chat only once", async () => {
  const h = deepseekHarness();
  h.context.$("deepseek-mode").value = "new";
  h.context.ensureManualPlan();
  h.state.manualBatchIndex = 2;
  await h.context.deepseekAction("auto");
  await h.context.deepseekAction("auto");
  assert.equal(h.submissions.length, 1);
  await h.tick(); await h.tick(); await h.tick();
  assert.deepEqual(h.submissions.map(message => [...message.positions]), [[0, 1], [2, 3], [4]]);
  assert.deepEqual(h.submissions.map(message => message.newChat), [true, false, false]);
  assert.equal(h.saves(), 3);
  assert.equal(h.state.translations[5], "译5");
  assert.equal(h.context.deepseekAutoSubmit, null);
  assert.equal(h.timers.size, 0);
  assert.match(h.elements.get("prepare-status").textContent, /整份字幕.*完成/u);
});

test("DeepSeek single submission keeps the selected batch and never submits the next automatically", async () => {
  const h = deepseekHarness();
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 1;
  await h.context.deepseekAction("send");
  await h.tick();
  assert.equal(h.submissions.length, 1);
  assert.deepEqual([...h.submissions[0].positions], [2, 3]);
  assert.equal(h.state.translations[4], "译4");
  assert.equal(h.state.translations[5], undefined);
  assert.equal(h.timers.size, 0);
});

test("copying a translated batch uses repaired source and still succeeds when invocation storage fails", async () => {
  const h=harness(),order=[],notices=[];
  h.context.ensureManualPlan();h.state.manualBatchIndex=0;h.state.manualBatchPinned=true;
  h.state.selectedBatchIndices = new Set([0]);
  h.state.corrections[1]='Repaired line one';
  let copied;
  h.context.copyToClipboard=async text=>{order.push('copy');copied=text;};
  h.context.rememberTranslationInvocation=async()=>{order.push('save');throw Error('quota');};
  h.context.toast=text=>notices.push(text);
  await h.context.copyManualBatch();
  assert.deepEqual(order,['copy','save']);
  assert.match(copied,/\[1\]Repaired line one\n\[2\]line 2/u);
  assert.doesNotMatch(copied,/旧译/u);
  assert.ok(notices.some(text=>text.includes('1 批')));
  assert.match(notices.at(-1),/已复制.*保存失败/u);
});

test("manual Prompt copy pauses background reply reading and refuses concurrent webpage clipboard operations", async () => {
  const h=harness();let stopped=0,copied=0;
  h.context.stopDeepseekAutoRead=()=>{stopped++;};
  h.context.copyToClipboard=async()=>{copied++;};
  h.context.deepseekAutoSubmit={active:true};
  await h.context.copyManualBatch();
  assert.equal(stopped,1);assert.equal(h.context.deepseekAutoSubmit,null);assert.equal(copied,1);
  h.context.deepseekBusy=true;
  await assert.rejects(h.context.copyManualBatch(),/停止正在进行/u);
  assert.equal(copied,1);
});

for (const method of ["manual", "web"]) test(`copying a prompt keeps the batch in ${method} mode and markerless replies still update the copied batch`, async () => {
  const h=harness();h.state.panelPreferences.translationMethod=method;h.state.translations={};
  h.context.ensureManualPlan();h.state.manualBatchIndex=0;
  let copied='';h.context.copyToClipboard=async text=>{copied=text;};
  await h.context.copyManualBatch();
  assert.match(copied,/\[1\]line 1\n\[2\]line 2/u);
  assert.equal(h.state.manualBatchIndex,0);
  await h.context.importManualReply('译文：\n[1]旧译[2]第二条\n译文：\n[1]新译[2]第二条');
  assert.equal(h.state.translations[1],'新译');assert.equal(h.state.translations[2],'第二条');
  assert.equal(h.state.translations[3],undefined);assert.equal(h.state.manualBatchIndex,1);
});

test("importing one complete batch advances and scrolls the expanded batch list", async () => {
  const h=harness();h.state.translations={};h.context.ensureManualPlan();
  h.state.manualBatchIndex=0;h.state.selectedBatchIndices=new Set([0]);
  h.context.$('batch-scope-details').open=true;
  let scrolled=false;h.context.$('batch-checkboxes').children=[{}, {scrollIntoView(){scrolled=true;}}];
  h.context.copyToClipboard=async()=>{};
  await h.context.copyManualBatch();
  assert.equal(scrolled,false);
  await h.context.importManualReply("译文：\n[1]甲[2]乙");
  assert.equal(h.state.manualBatchIndex,1);assert.deepEqual([...h.state.selectedBatchIndices],[1]);
  assert.equal(scrolled,true);
  await h.context.copyManualBatch();
  await h.context.importManualReply("译文：\n[1]丙[2]丁");
  assert.equal(h.state.manualBatchIndex,2);assert.deepEqual([...h.state.selectedBatchIndices],[2]);
});

test("a partial batch can import a repeated complete AI reply and advance to the next batch",async()=>{
  const h=harness();h.state.settings.batchSize=150;
  h.state.cues=Array.from({length:450},(_,i)=>({id:i+1,text:`line ${i+1}`}));
  h.state.translations=Object.fromEntries(h.state.cues.slice(0,299).map(cue=>[cue.id,`旧${cue.id}`]));
  h.context.ensureManualPlan();h.state.manualBatchIndex=1;
  const marker=manualBatchMarker('video',h.state.cues,h.state.manualBatches[1],1,3);
  const first=Array.from({length:149},(_,i)=>`[${i+1}]旧译${i+1}`).join('');
  const full=Array.from({length:150},(_,i)=>`[${i+1}]新译${i+1}`).join('');
  await h.context.importManualReply(`${marker}\n译文：${first}\n译文：${full}`);
  assert.equal(h.state.translations[150],'旧150');assert.equal(h.state.translations[151],'新译1');
  assert.equal(h.state.translations[300],'新译150');assert.equal(h.state.translations[301],undefined);
  assert.equal(h.state.manualBatchIndex,2);
});

test("a no-change polish section does not discard accompanying notes",async()=>{
  const h=harness();h.context.ensureManualPlan();
  const marker=manualBatchMarker('video',h.state.cues,h.state.manualBatches[0],0,3);
  await h.context.importManualReply(`${marker}\n润色：无修改\n备注：\n[1]补充说明`);
  assert.equal(h.state.notes[1],'补充说明');assert.equal(h.state.translations[1],'旧译一');
});

test("saving a complete manual batch selects the next one and survives redraw", async () => {
  const h = harness({renderOnSave:true});
  h.state.translations = {};
  h.context.ensureManualPlan();
  const marker = manualBatchMarker("video",h.state.cues,h.state.manualBatches[0],0,3);
  await h.context.importManualReply(`批次标识: ${marker}\n1: 第一条 ///\n2: 第二条 ///`);
  assert.equal(h.saves(),1);
  assert.equal(h.state.manualBatchIndex,1);
  h.context.renderManualPanel();
  assert.equal(h.state.manualBatchIndex,1);
  assert.equal(h.state.selectedBatchIndices.has(0),true);
});

test("a partial imported batch stays selected even when saving redraws the batch selector", async () => {
  const h = harness({renderOnSave:true});
  h.state.translations = {};
  h.context.ensureManualPlan();
  const marker = manualBatchMarker("video",h.state.cues,h.state.manualBatches[0],0,3);
  await h.context.importManualReply(`批次标识: ${marker}\n1: 第一条 ///`);
  assert.equal(h.state.manualBatchIndex,0);
  assert.deepEqual([...h.context.remainingManualPositions(h.state.manualBatches[0])],[1]);
});

test("batch summary follows shared completion while explicitly selected completed batches stay selected",()=>{
  const h=harness();h.context.Option=class {constructor(text,value){this.text=text;this.value=value;}};
  h.context.ensureManualPlan();const select=h.context.$("manual-batch-select");select.options=[];let selectClears=0;select.replaceChildren=(...options)=>{select.options=options;selectClears++;};
  h.context.formatClock=formatClock;
  vm.runInContext(["batchTimeLabel", "renderManualPanel", "renderBatchScope"].map(panelFunction).join("\n"),h.context);
  assert.equal(h.context.batchTimeLabel({start:3599},{end:3612})," · 59:59–1:00:12");
  const element=()=>({children:[],classList:{toggle(){}},append(...items){this.children.push(...items);},appendChild(item){this.append(item);},addEventListener(){},
    get firstElementChild(){return this.children[0];},get lastElementChild(){return this.children.at(-1);}});
  h.context.document={createElement:element};
  const list=h.context.$("batch-checkboxes");list.children=[];list.scrollTop=47;
  let clears=0;list.replaceChildren=()=>{list.children=[];clears++;};list.appendChild=item=>list.children.push(item);
  h.state.manualBatchIndex=0;h.context.renderManualPanel();h.context.renderBatchScope();assert.equal(h.state.manualBatchIndex,0);
  assert.match(select.options[1].text,/已译 1.*待译 1/u);assert.equal(h.context.$("manual-status").hidden,true);
  assert.equal(list.scrollTop,47);
  const rows=[...list.children];
  h.state.manualBatchPinned=true;h.state.manualBatchIndex=0;h.context.renderManualPanel();h.context.renderBatchScope();
  assert.equal(h.state.manualBatchIndex,0);assert.match(select.options[0].text,/已译 2.*待译 0/u);
  assert.equal(clears,1);assert.equal(selectClears,1);assert.deepEqual(list.children,rows);
});

test('a copied 150-row reply imports after changing to 120 and resumes inside the overlapping current batch',async()=>{
 const h=harness();h.state.cues=Array.from({length:360},(_,i)=>({id:i+1,text:`Original ${i+1}`}));h.state.translations={};h.state.settings.batchSize=150;
 h.context.ensureManualPlan();const request=h.context.prepareManualBatch();
 h.state.settings.batchSize=120;h.context.ensureManualPlan();
 await h.context.importManualReply(`批次标识: ${request.marker}\n`+Array.from({length:150},(_,i)=>`${i+1}: T${i+1}`).join('\n'));
 assert.equal(h.state.translations[150],'T150');assert.equal(Object.hasOwn(h.state.translations,151),false);
 assert.equal(h.state.manualBatchIndex,1);
 const next=h.context.prepareManualBatch(false,true);
 assert.equal(next.positions[0],150);assert.equal(next.lineNumbers[0],31);assert.equal(next.positions.at(-1),239);
 assert.match(next.prompt,/\[31\]Original 151/);
});

test("DeepSeek handoff stops Google and ignores a late Google result",async()=>{
  const h=deepseekHarness(),send=h.context.chrome.runtime.sendMessage;let finish,stops=0;
  h.context.chrome.runtime.sendMessage=async message=>{
    if(message.type==="GOOGLE_TRANSLATE") return new Promise(resolve=>{finish=()=>resolve({ok:true,translations:[[1,"迟到译文"]]});});
    if(message.type==="GOOGLE_STOP")stops++;
    return send(message);
  };
  const running=h.context.googleAction("send");
  while(!finish)await Promise.resolve();
  await h.context.googleAction("send"); // Repeated clicks do not start a second request.
  await h.context.deepseekAction("auto");
  assert.equal(stops,1);finish();await running;
  assert.equal(h.state.translations[1],undefined);assert.equal(h.state.googleRunning,false);
  await h.tick();assert.equal(h.state.translations[1],"译1");
});

test("an old DeepSeek reply cannot overwrite items completed through another service",async()=>{
  const h=deepseekHarness();await h.context.deepseekAction("send");
  h.state.translations[1]="API 已译";await h.tick();
  assert.equal(h.state.translations[1],"API 已译");assert.equal(h.state.translations[2],"译2");
});

test("automatic mode adopts an already submitted batch without sending it twice", async () => {
  const h = deepseekHarness();
  await h.context.deepseekAction("send");
  await h.context.deepseekAction("auto");
  assert.equal(h.submissions.length, 1);
  await h.tick();
  assert.equal(h.submissions.length, 2);
  assert.deepEqual([...h.submissions[1].positions], [2, 3]);
});

test("a follow-up that still does not fix missing rows pauses without discarding the reply", async () => {
  const h = deepseekHarness();
  const send = h.context.chrome.runtime.sendMessage;
  h.context.chrome.runtime.sendMessage = async message => {
    const result = await send(message);
    if (message.type === "DEEPSEEK_READ") result.text = `批次标识: ${result.job.marker}\n1: 第一条 ///`;
    return result;
  };
  await h.context.deepseekAction("auto"); await h.tick(); await h.tick();
  assert.equal(h.submissions.length, 2);
  assert.equal(h.saves(), 1);
  assert.equal(h.context.deepseekAutoSubmit, null);
  assert.match(h.elements.get("manual-response").value, /第一条/u);
  assert.match(h.elements.get("prepare-status").textContent, /仍缺 1 条/u);
});

test("web retry sends the batch marker and error to the same job and imports a markerless correction before advancing",async()=>{
  const h=deepseekHarness(),send=h.context.chrome.runtime.sendMessage;
  h.context.chrome.runtime.sendMessage=async message=>{
    const result=await send(message);
    if(message.type==='DEEPSEEK_READ') result.text=result.job.followup
      ? '刚才漏了，补上：\n[2]第二条' : `批次标识: ${result.job.marker}\n译文：[1]第一条`;
    return result;
  };
  await h.context.deepseekAction('auto');await h.tick();
  assert.equal(h.submissions.length,2);
  const retry=h.submissions[1];
  assert.equal(retry.prompt,JSON.stringify({batch:retry.marker})+'\n只补本批缺失编号 2，沿用原编号和 JSON 格式。');
  assert.equal(retry.followupJobId,'job-1');assert.equal(retry.newChat,false);
  assert.deepEqual([...retry.positions],[1]);assert.deepEqual([...retry.lineNumbers],[2]);
  assert.doesNotMatch(retry.prompt,/line 1|line 2/u);
  await h.tick();
  assert.equal(h.state.translations[1],'第一条');assert.equal(h.state.translations[2],'第二条');
  assert.equal(h.submissions.length,3);assert.deepEqual([...h.submissions[2].positions],[2,3]);
});

test("retry keeps completed remarks while filling only the two missing numbers from a 78-row batch",async()=>{
  const h=deepseekHarness(),send=h.context.chrome.runtime.sendMessage;
  h.state.cues=Array.from({length:78},(_,index)=>({id:index+1,text:`source ${index+1}`}));
  h.state.settings.batchSize=150;h.state.settings.processingTasks={translation:true,notes:true};
  h.context.chrome.runtime.sendMessage=async message=>{
    const result=await send(message);
    if(message.type==='DEEPSEEK_READ')result.text=result.job.followup
      ? '补充：\n[77]补译七十七[78]补译七十八'
      : `${result.job.marker}\n译文：\n${Array.from({length:76},(_,i)=>`[${i+1}]译文${i+1}`).join('')}\n备注：无`;
    return result;
  };
  await h.context.deepseekAction('auto');await h.tick();
  const retry=h.submissions[1];
  assert.equal(retry.prompt,JSON.stringify({batch:retry.marker})+'\n只补本批缺失编号 77、78，沿用原编号和 JSON 格式。');
  assert.deepEqual([...retry.positions],[76,77]);
  await h.tick();
  assert.equal(Object.keys(h.state.translations).length,78);
  assert.equal(h.state.translations[77],'补译七十七');assert.equal(h.state.translations[78],'补译七十八');
  assert.equal(h.submissions.length,2);assert.equal(h.context.deepseekAutoSubmit,null);
});

test("a missing remarks section does not trigger a retry after complete translation",async()=>{
  const h=deepseekHarness(),send=h.context.chrome.runtime.sendMessage;
  h.state.settings.processingTasks={translation:true,notes:true};
  h.context.chrome.runtime.sendMessage=async message=>{
    const result=await send(message);
    if(message.type==='DEEPSEEK_READ')result.text=result.job.followup
      ? '备注：无' : `${result.job.marker}\n译文：[1]一[2]二`;
    return result;
  };
  await h.context.deepseekAction('send');await h.tick();
  assert.equal(h.state.translations[1],'一');assert.equal(h.state.translations[2],'二');
  assert.equal(h.submissions.length,1);assert.equal(h.timers.size,0);
});

test("manual and web imports apply word fixes while preserving optional cultural notes",async()=>{
  for(const viaWeb of [false,true]){
    const h=deepseekHarness();h.state.settings.processingTasks={translation:true,notes:true,wordFix:true};
    h.state.cues[0].text='I like slazik.';h.context.ensureManualPlan();
    if(viaWeb){
      const send=h.context.chrome.runtime.sendMessage;
      h.context.chrome.runtime.sendMessage=async message=>{const result=await send(message);if(message.type==='DEEPSEEK_READ')result.text=`${result.job.marker}\n译文：[1]我喜欢齐泽克。[2]二\n修复：\n[1]slazik => Slavoj Žižek\n备注：\n[1]「Žižek」哲学家`;return result;};
      await h.context.deepseekAction('send');await h.tick();assert.equal(h.submissions.length,1);
    }else{
      const marker=manualBatchMarker('video',h.state.cues,h.state.manualBatches[0],0,3);
      await h.context.importManualReply(`${marker}\n译文：[1]我喜欢齐泽克。[2]二\n修复：\n[1]slazik => Slavoj Žižek\n备注：\n[1]「Žižek」哲学家`);
    }
    assert.equal(h.state.corrections[1],'I like Slavoj Žižek.');assert.equal(h.state.notes[1],'「Žižek」哲学家');assert.equal(h.state.translations[1],'我喜欢齐泽克');
  }
});

test("copied GPT reply with escaped line breaks imports all numbered subtitles and references",async()=>{
  const h=harness();
  h.state.cues=Array.from({length:101},(_,index)=>({id:index+1,text:`original ${index+1}`}));
  h.state.baseCues=h.state.cues;h.state.translations={};h.state.settings.batchSize=150;
  h.state.settings.processingTasks={translation:true,notes:true};h.state.manualPlanKey=null;
  h.context.ensureManualPlan();
  const marker=manualBatchMarker('video',h.state.cues,h.state.manualBatches[0],0,1);
  const terms=['Modern art => 现代艺术','Vision in Crisis => 视觉的危机','Modernity and Its Discontents => 现代性及其不满','Towards the Global => 走向全球','Post-Impressionism => 后印象派','Cubism => 立体主义','Futurism => 未来主义','Abstraction => 抽象艺术','German Expressionism => 德国表现主义','Dada => 达达主义','Surrealism => 超现实主义','Abstract Expressionism => 抽象表现主义','Pop art => 波普艺术','Minimalism => 极简主义','Environmental art => 环境艺术','Installation art => 装置艺术','Performance art => 行为艺术','Conceptual art => 观念艺术','Figurative art => 具象艺术'];
  const lines=[`"${marker}`,'译文：','[1]欢迎大家。','[2]我是大卫·克拉克。','[3-4]在正式开始之前介绍课程。',...Array.from({length:97},(_,index)=>`[${index+5}]译文${index+5}。`),'','备注：','12:『Vision in Crisis』视觉危机','[13-14]『Post-Impressionist artists』后印象派','','翻译参考：',...terms];
  const reply=lines.join('\\'.repeat(3)+'\n');
  await h.context.importManualReply(reply);
  assert.equal(Object.keys(h.state.translations).length,101);assert.equal(h.state.translations[1],'欢迎大家');
  assert.equal(h.state.translations[3],'在正式开始之前介绍课程');assert.equal(h.state.translations[4],'');
  assert.equal(h.state.notes[12],'『Vision in Crisis』视觉危机');assert.equal(h.state.notes[13],'『Post-Impressionist artists』后印象派');
  assert.equal(h.state.translationReferences.split('\n').length,19);assert.doesNotMatch(h.state.translationReferences,/\\/u);
});

test("unrecognized reference lines do not block importing valid translations",async()=>{
  const h=harness();h.context.ensureManualPlan();const notices=[];h.context.toast=text=>notices.push(text);
  const marker=manualBatchMarker('video',h.state.cues,h.state.manualBatches[0],0,3);
  const reply=`${marker}\n译文：\n[1]翻译一[2]翻译二\n翻译参考：\nart => 艺术\n请核对这一项`;
  await h.context.importManualReply(reply);
  assert.equal(h.state.translations[1],'翻译一');assert.equal(h.state.translations[2],'翻译二');
  assert.match(h.state.translationReferences,/art => 艺术\n请核对这一项/u);
  assert.equal(h.context.$('manual-response').value,reply);assert.match(notices.at(-1),/1 条翻译参考未识别/u);
});

test("retrying a failed error message resumes the same follow-up without resending subtitles",async()=>{
  const h=deepseekHarness(),send=h.context.chrome.runtime.sendMessage;
  let failed=false;
  h.context.chrome.runtime.sendMessage=async message=>{
    const result=await send(message);
    if(message.type==='DEEPSEEK_READ')result.text=result.job.followup
      ? '[2]第二条' : `${result.job.marker}\n译文：[1]第一条`;
    if(message.type==='DEEPSEEK_SEND'&&message.followupJobId&&!failed){
      failed=true;result.ok=false;result.attempted=false;result.error='网页暂时不可用';
      result.job.status='not_sent';result.job.retryPrompt=message.prompt;
    }
    return result;
  };
  await h.context.deepseekAction('auto');await h.tick();
  assert.equal(h.state.translations[1],'第一条');assert.equal(h.timers.size,0);
  assert.match(h.elements.get('prepare-status').textContent,/网页暂时不可用/u);
  const error=h.submissions[1].prompt;
  await h.context.deepseekAction('auto');
  assert.equal(h.submissions[2].prompt,error);
  assert.equal(h.submissions[2].followupJobId,'job-2');
  await h.tick();
  assert.equal(h.state.translations[2],'第二条');
  assert.equal(h.submissions.length,4);
  assert.deepEqual([...h.submissions[3].positions],[2,3]);
});

test("stopping DeepSeek during a pending reply prevents saving and further submissions", async () => {
  const h = deepseekHarness();
  const send = h.context.chrome.runtime.sendMessage;
  let finish;
  h.context.chrome.runtime.sendMessage = async message => {
    const result = await send(message);
    if (message.type === "DEEPSEEK_READ") return new Promise(resolve => { finish = () => resolve(result); });
    return result;
  };
  await h.context.deepseekAction("auto");
  const reading = h.tick();
  await Promise.resolve(); await Promise.resolve();
  assert.ok(finish);
  await h.context.deepseekAction("release"); finish(); await reading;
  assert.equal(h.saves(), 0);
  assert.equal(h.submissions.length, 1);
  assert.equal(h.context.deepseekAutoSubmit, null);
  assert.equal(h.timers.size, 0);
});

test("DeepSeek automatic submission refuses changed versions and reports already complete tracks", async () => {
  const h = deepseekHarness();
  await h.context.deepseekAction("auto");
  h.state.translationRecord.id = "another";
  await h.tick();
  assert.equal(h.saves(), 0);
  assert.equal(h.submissions.length, 1);
  assert.equal(h.context.deepseekAutoSubmit, null);
  assert.match(h.elements.get("prepare-status").textContent, /变化/u);
  const complete = deepseekHarness();
  complete.state.translations = {1:"",2:"二",3:"三",4:"四",5:"五"};
  await complete.context.deepseekAction("auto");
  assert.equal(complete.submissions.length, 0);
  assert.match(complete.elements.get("prepare-status").textContent, /完成/u);
});

test("Google fills the whole track independently without changing existing translations or manual selection", async () => {
  const h = harness();
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 0;
  h.state.corrections[3] = "Corrected English";
  h.context.chrome.runtime = { async sendMessage(message) {
    assert.equal(message.type, "GOOGLE_TRANSLATE");
    assert.ok(message.entries.some(entry => entry.context));
    assert.ok(message.text.includes("Corrected English"));
    return { ok: true, translations: message.entries.filter(entry => !entry.context).map(entry => [entry.cueId, `谷歌译${entry.cueId}`]) };
  } };
  await h.context.googleAction("send");
  assert.equal(h.state.translations[1], "旧译一");
  assert.equal(h.state.translations[3], "旧译三");
  assert.equal(h.state.translations[5], "谷歌译5");
  assert.equal(h.state.translations[4], "谷歌译4");
  assert.equal(h.state.corrections[3], "Corrected English");
  assert.equal(h.state.manualBatchIndex, 0);
  assert.ok(h.saves() > 0);
  assert.deepEqual(h.savedFailures.at(-1), []);
});

test("Google refuses to write replies after the user switches translation versions", async () => {
  const h = harness();
  h.context.chrome.runtime = { async sendMessage() {
    h.state.translationRecord.id = "another";
    return { ok: true, translations: [[3, "错误版本"]] };
  } };
  await h.context.googleAction("send");
  assert.equal(h.state.translations[3], "旧译三");
  assert.equal(h.saves(), 0);
  assert.match(h.elements.get("prepare-status").textContent, /变化/u);
});

test("Google stop remains available and prevents a delayed reply from being saved", async () => {
  const h = harness();
  let finish, started;
  const waiting = new Promise(resolve => { started = resolve; });
  h.context.chrome.runtime = { async sendMessage(message) {
    if (message.type === "GOOGLE_STOP") return { ok: true };
    started();
    return new Promise(resolve => { finish = () => resolve({ ok: true, translations: [[3, "迟到译文"]] }); });
  } };
  const send = h.context.googleAction("send");
  await waiting;
  await h.context.googleAction("stop");
  finish(); await send;
  assert.equal(h.state.translations[3], "旧译三");
  assert.equal(h.saves(), 0);
});

test("Google saves partial retranslation before retrying gaps with unchanged local numbers", async () => {
  const h = harness();
  h.state.settings.batchSize = 4;
  h.context.ensureManualPlan();
  h.state.manualBatchIndex = 0;
  h.state.translations = {};
  const markers = [], numbers = [];
  h.context.chrome.runtime = { async sendMessage(message) {
    markers.push(message.entries.find(entry => entry.marker).marker);
    numbers.push(message.entries.filter(entry => !entry.context).map(entry => entry.number));
    if (numbers.length === 1) return { ok: true, translations: [[1, "新译一"]] };
    assert.equal(h.state.translations[1], "新译一");
    assert.ok(h.saves() >= 1);
    return { ok: true, translations: message.entries.filter(entry => !entry.context).map(entry => [entry.cueId, `新译${entry.cueId}`]) };
  } };
  await h.context.googleAction("send");
  assert.deepEqual(numbers.map(values => [...values]), [[1, 2, 3, 4], [2, 3, 4], [5]]);
  assert.notEqual(markers[0], markers[1]);
  assert.equal(h.state.translations[2], "新译2");
  assert.equal(h.state.manualBatchIndex, 0);
});

test("Google retains saved partial results when retry fails and does not advance the batch", async () => {
  const h = harness();
  h.context.ensureManualPlan();
  h.state.manualBatchIndex = 0;
  let requests = 0;
  h.context.chrome.runtime = { async sendMessage() {
    return ++requests === 1 ? { ok: true, translations: [[4, "新译四"]] } : { ok: false, error: "网页断开" };
  } };
  await h.context.googleAction("send");
  assert.equal(h.state.translations[4], "新译四");
  assert.equal(h.state.translations[2], "旧译二");
  assert.equal(h.state.manualBatchIndex, 0);
  assert.equal(h.saves(), 1);
  assert.match(h.elements.get("prepare-status").textContent, /网页断开/u);
});

test("cleanup excludes annotation cues from manual prompt, list and export despite saved translations and restores them when disabled", () => {
  const h = harness();
  h.state.cues = [{ id: 1, start: 0, end: 1, text: "[Music]" },
    { id: 2, start: 1, end: 2, text: "Hello [applause]" },
    { id: 3, start: 2, end: 3, text: "【掌声】" }];
  h.state.settings.hideBracketNotes = true;
  h.context.$("search-input").value = "";
  h.context.ensureManualPlan();
  assert.deepEqual(h.state.manualBatches.map(batch => [...batch]), [[1]]);
  assert.deepEqual([...h.context.filteredCues()].map(cue => cue.id), [2]);
  assert.deepEqual([...h.context.selectedCues()].map(cue => cue.text), ["Hello"]);
  const prompt = h.context.prepareManualBatch(false).prompt;
  assert.doesNotMatch(prompt, /music|applause|掌声/iu);
  assert.match(prompt, /\[1\]Hello/u);
  h.state.settings.hideBracketNotes = false;
  h.context.ensureManualPlan();
  assert.deepEqual(h.state.manualBatches.map(batch => [...batch]), [[0, 1], [2]]);
  assert.equal(h.context.selectedCues()[0].text, "[Music]");
  assert.equal(h.state.translations[1], "旧译一");
  assert.equal(h.state.cues[0].start, 0);
});

test("Google retries a rejected reply without saving empty results or replacing existing translations", async () => {
  const h = harness();
  h.state.settings.batchSize = 4;
  h.context.ensureManualPlan();
  h.state.manualBatchIndex = 0;
  let requests = 0;
  h.context.chrome.runtime = { async sendMessage(message) {
    if (++requests === 1) return { ok: true, translations: [], warning: "重复编号" };
    if (requests === 2) {
      assert.equal(h.saves(), 0);
      assert.equal(h.state.translations[1], "旧译一");
    }
    return { ok: true, translations: message.entries.filter(entry => !entry.context).map(entry => [entry.cueId, "重译成功"]) };
  } };
  await h.context.googleAction("send");
  assert.equal(h.state.translations[1], "旧译一");
  assert.equal(h.state.translations[4], "重译成功");
  assert.equal(h.state.translations[5], "重译成功");
  assert.equal(h.state.manualBatchIndex, 0);
});

test("Google uses the configured 100/20 batches and includes actual final context", async () => {
  const h = harness();
  h.state.cues = Array.from({ length: 122 }, (_, i) => ({ id: i + 1, text: `line ${i + 1}` }));
  h.state.translations = { 121: "已有译文", 122: "" };
  h.state.settings.batchSize = 100;
  h.state.settings.contextBefore = 2;
  h.state.settings.contextAfter = 2;
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 1;
  h.state.selectedIds.add(1);
  const counts = [], ids = [];
  h.context.chrome.runtime = { async sendMessage(message) {
    const core = message.entries.filter(entry => !entry.context);
    counts.push(core.length); ids.push(...core.map(entry => entry.cueId));
    if (counts.length === 2) {
      assert.equal(core[0].number, 101);
      assert.equal(core.at(-1).number, 120);
      assert.match(message.text, /line 99 line 100/u);
      assert.match(message.text, /line 121 line 122/u);
    }
    // Changes after the run starts do not alter the already planned batches.
    h.state.settings.batchSize = 30;
    return { ok: true, translations: core.map(entry => [entry.cueId, `译${entry.cueId}`]) };
  } };
  await h.context.googleAction("send");
  assert.deepEqual(counts, [100, 20]);
  assert.deepEqual(ids, Array.from({ length: 120 }, (_, i) => i + 1));
  assert.equal(h.saves(), 2);
  assert.equal(h.state.manualBatchIndex, 1);
  assert.equal(h.state.translations[122], "");
  assert.match(h.elements.get("prepare-status").textContent, /完成/u);
});

test("Google advances past exhausted missing-item retries and preserves gaps for resume", async () => {
  const h = harness();
  h.state.cues = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, text: `line ${i + 1}` }));
  h.state.translations = {};
  h.context.chrome.runtime = { async sendMessage(message) {
    return { ok: true, translations: message.entries.filter(entry => !entry.context && entry.cueId !== 2)
      .map(entry => [entry.cueId, `译${entry.cueId}`]) };
  } };
  await h.context.googleAction("send");
  assert.equal(h.state.translations[30], "译30");
  assert.equal(Object.hasOwn(h.state.translations, 2), false);
  assert.match(h.elements.get("prepare-status").textContent, /仍缺 1 条/u);
  const requested = [];
  h.context.chrome.runtime.sendMessage = async message => {
    const core = message.entries.filter(entry => !entry.context);
    requested.push(...core.map(entry => entry.cueId));
    return { ok: true, translations: core.map(entry => [entry.cueId, "补齐"]) };
  };
  await h.context.googleAction("send");
  assert.deepEqual(requested, [2]);
});


test("existing webpage import updates several polished batches together without touching originals or corrections", async () => {
  const h = harness({ renderOnSave: true }); h.context.ensureManualPlan();
  const before = JSON.stringify(h.state.cues); h.state.corrections = { 2: "Fixed original" };
  const key = h.context.manualCacheKey();
  const reply = buildTranslatedBatches(key, h.state.cues, h.state.manualBatches, { 1: "润色一", 3: "润色三", 5: "" });
  h.context.$("manual-response").value = reply;
  await h.context.applyManualBatch();
  assert.equal(h.saves(), 1);
  assert.deepEqual(h.state.translations, { 1: "润色一", 2: "旧译二", 3: "润色三", 5: "" });
  assert.equal(JSON.stringify(h.state.cues), before);
  assert.deepEqual(h.state.corrections, { 2: "Fixed original" });
});

test("an invalid later batch prevents the existing import workflow from saving earlier changes", async () => {
  const h = harness(); h.context.ensureManualPlan();
  const before = JSON.stringify(h.state.translations), key = h.context.manualCacheKey();
  h.context.$("manual-response").value = buildTranslatedBatches(key, h.state.cues, h.state.manualBatches, { 1: "改动", 3: "改动" }).replace(/VCT-[0-9a-f]{8}-B2of3/u, "VCT-00000000-B2of3");
  await assert.rejects(h.context.applyManualBatch(), /不符/u);
  assert.equal(h.saves(), 0); assert.equal(JSON.stringify(h.state.translations), before);
});

test("polish copies only the chosen batch, keeps its original numbering, and provides nearby context", async () => {
  const h = harness();
  h.state.settings.processingMode="article"; h.state.videoContext = {};
  h.context.captionEditingLocked = () => false;
  const copied = []; h.context.copyToClipboard = async text => copied.push(text);
  vm.runInContext(panelFunction("copyPolishBatch"), h.context);
  h.context.ensureManualPlan(); h.state.selectedBatchIndices = new Set([1]);
  h.state.selectedIds = new Set([3]);
  h.state.panelPreferences.polishOriginal = true;
  await h.context.copyPolishBatch();
  assert.match(copied[0], /B2of3/u); assert.match(copied[0], /原文：\n\[1\]line 3\n译文：\n\[1\]旧译三/u);
  assert.doesNotMatch(copied[0], /【本批原文】|【本批译文】/u);
  assert.match(copied[0], /上文参考：line 1 line 2/u); assert.match(copied[0], /下文[^]*line 4 line 5/u);
  assert.doesNotMatch(copied[0], /B1of3|B3of3/u);
  h.state.settings.workflowPrompts = {polish:"我的润色指令：{batch_range}，{batch_count} 条",notes:"备注专属规则"};
  h.state.translationReferences = "line 3 => 第三行";
  h.state.panelPreferences.polishOriginal = false;
  await h.context.copyPolishBatch();
  assert.match(copied[1], /我的润色指令：1，1 条/u);
  assert.doesNotMatch(copied[1],/原文：|上文参考|下文参考/u);
  assert.match(copied[1],/只列改动[^]*"polish":\[\[1,/u);
  assert.doesNotMatch(copied[1],/完整覆盖一次/u);
  assert.match(copied[1], /译文：\n\[1\]旧译三(?:\n|$)/u);
  assert.doesNotMatch(copied[1], /本批原文|2: \[未译\]/u);
  assert.doesNotMatch(copied[1], /备注专属规则/u);
  assert.match(copied[1], /line 3 => 第三行/u);
});

test("webpage paste imports two batch headers joined by AI formatting", async () => {
  const h = harness(); h.context.ensureManualPlan();
  const key = h.context.manualCacheKey();
  const a = manualBatchMarker(key, h.state.cues, h.state.manualBatches[0], 0, 3);
  const b = manualBatchMarker(key, h.state.cues, h.state.manualBatches[1], 1, 3);
  h.context.$("manual-response").value = `第 1 批 **批次标识: ${a}** 1: 改译一 /// 第 2 批 **批次标识: ${b}** 1: 改译三 ///`;
  await h.context.applyManualBatch();
  assert.equal(h.state.translations[1], "改译一");
  assert.equal(h.state.translations[3], "改译三");
  assert.equal(h.saves(), 1);
});

test("automatic webpage translation ignores unsolicited source repairs and notes", async () => {
  const h = harness({ realDeepseek: true });
  h.state.translations = {}; h.context.ensureManualPlan(); h.state.manualBatchIndex = 0;
  const batch = h.state.manualBatches[0];
  const marker = manualBatchMarker("video", h.state.cues, batch, 0, 3);
  h.context.chrome.runtime.sendMessage = async message => message.type === "DEEPSEEK_READ"
    ? { ok: true, job: { id: "job", marker, planKey: h.state.manualPlanKey, positions: batch },
      text: `批次标识: ${marker}\n1: 第一译 /// Repaired English /// [line] 多余备注\n2: 第二译 ///\n翻译参考:\nline 1 => 第一行` }
    : { ok: true };
  await h.context.readAndSaveDeepseekReply();
  assert.equal(h.state.translations[1], "第一译");
  assert.equal(h.state.translations[2], "第二译");
  assert.equal(h.state.corrections[1], undefined);
  assert.equal(h.state.notes?.[1], undefined);
  assert.equal(h.state.translationReferences, "line 1 => 第一行");
});

test("web repair translation applies the returned complete batch, including a previously translated row",async()=>{
 const h=harness({realDeepseek:true});h.state.translations={1:'旧译'};h.context.ensureManualPlan();h.state.manualBatchIndex=0;
 const batch=h.state.manualBatches[0],marker=manualBatchMarker('video',h.state.cues,batch,0,3);
 h.context.chrome.runtime.sendMessage=async message=>message.type==='DEEPSEEK_READ'
  ?{ok:true,job:{id:'job',marker,planKey:h.state.manualPlanKey,positions:batch,replaceExisting:true},text:`${marker}\n译文：[1]新译一[2]新译二`}
  :{ok:true};
 assert.equal((await h.context.readAndSaveDeepseekReply()).saved,true);
 assert.equal(h.state.translations[1],'新译一');assert.equal(h.state.translations[2],'新译二');
});

test("100 complete webpage translations are not marked missing when an original repair is skipped",async()=>{
 const h=harness({realDeepseek:true});
 h.state.cues=Array.from({length:100},(_,i)=>({id:i+1,text:`English line ${i+1}`}));
 h.state.translations={};h.state.settings.batchSize=100;h.state.settings.workflowPrompts={};
 h.context.ensureManualPlan();h.state.manualBatchIndex=0;
 const batch=h.state.manualBatches[0],marker=manualBatchMarker(h.context.manualCacheKey(),h.state.cues,batch,0,1);
 const originals=h.state.cues.map(c=>`[${c.id}]${c.id===17?'这条不是英文':c.id===18?'':c.text}`);
 const translations=h.state.cues.map(c=>`[${c.id}]译文${c.id}`).join('');
 let text=`${marker}\n原文：${originals.join('')}\n译文：${translations}\n备注：无`;
 const releases=[];
 h.context.chrome.runtime.sendMessage=async message=>message.type==='DEEPSEEK_READ'
  ?{ok:true,job:{id:'job',marker,planKey:h.state.manualPlanKey,positions:batch},text}
  :(releases.push(message.type),{ok:true});
 assert.equal((await h.context.readAndSaveDeepseekReply()).saved,true);
 assert.equal(Object.keys(h.state.translations).length,100);
 assert.equal(h.state.corrections[17],undefined);assert.equal(h.state.corrections[18],undefined);
 assert.ok(releases.includes('DEEPSEEK_RELEASE'));
 text=`${marker}\n原文：${originals.filter((_,i)=>i!==23).join('')}\n译文：${translations}\n备注：无`;
 assert.equal((await h.context.readAndSaveDeepseekReply()).saved,true);
 assert.deepEqual(h.state.corrections,{});
 assert.equal(Object.keys(h.state.translations).length,100);
});

test("Google's 25-item requests honor the shared selected batches", async () => {
  const h = harness(); h.context.ensureManualPlan();
  h.state.selectedBatchIndices = new Set([2]);
  h.state.corrections[5] = "Repaired fifth line";
  const requested = [], submitted = [];
  h.context.chrome.runtime = { async sendMessage(message) {
    const core = message.entries.filter(entry => !entry.context);
    requested.push(...core.map(entry => entry.cueId));
    submitted.push(message.text);
    return { ok: true, translations: core.map(entry => [entry.cueId, "谷歌译五"]) };
  } };
  await h.context.googleAction("send");
  assert.deepEqual(requested, [5]);
  assert.match(submitted[0], /Repaired fifth line/u);
  assert.equal(h.state.translations[4], undefined);
  assert.equal(h.state.translations[5], "谷歌译五");
});

test("shared batch choices restore for the same plan and reset when batching changes", () => {
  const h = harness(); h.context.ensureManualPlan();
  const key = h.state.manualPlanKey;
  h.state.restoredBatchSelection = { planKey: key, indices: [0, 2], currentIndex: 2 };
  h.state.manualPlanKey = null;
  h.context.ensureManualPlan();
  assert.deepEqual([...h.state.selectedBatchIndices], [0, 2]);
  assert.equal(h.state.manualBatchIndex, 2);
  h.state.settings.batchSize = 3;
  h.context.ensureManualPlan();
  assert.deepEqual([...h.state.selectedBatchIndices], [0, 1]);
});

test("translation, polish and notes share non-adjacent batch choices and keep each batch's context", async () => {
  const h = harness(); h.state.videoContext = {};
  h.context.captionEditingLocked = () => false;
  const copied = []; h.context.copyToClipboard = async text => copied.push(text);
  vm.runInContext(["copyPolishBatch", "copyNotePrompt"].map(panelFunction).join("\n"), h.context);
  h.context.ensureManualPlan();
  h.state.selectedBatchIndices = new Set([0, 2]);
  h.context.$("batch-scope-details").open = true;
  const savedSettings = structuredClone(h.state.settings);
  await h.context.copyManualBatch();
  assert.match(copied[0], /B1of3/u);
  assert.match(copied[0], /B3of3/u);
  assert.match(copied[0], /B1of3[^]*B3of3/u);
  assert.equal((copied[0].match(/自然流畅、简洁直观优先/gu) || []).length, 1);
  assert.doesNotMatch(copied[0], /B2of3/u);
  assert.match(copied[0], /B3of3[^]*\[1\]line 5/u);
  h.state.panelPreferences.polishOriginal = true;
  await h.context.copyPolishBatch();
  assert.match(copied[1], /B1of3/u);assert.doesNotMatch(copied[1], /B3of3/u);
  assert.doesNotMatch(copied[1], /B2of3/u);
  assert.match(copied[1], /下文参考：line 3 line 4/u);
  h.context.$("batch-scope-details").open = true;
  await h.context.copyNotePrompt();
  assert.match(copied[2], /B1of3[^]*B3of3/u);
  assert.equal((copied[2].match(/"batch":"VCT-/gu)||[]).length,2);
  assert.doesNotMatch(copied[2], /B2of3/u);
  assert.match(copied[2], /上文参考：line 3/u);
  assert.doesNotMatch(copied[2], /旧译三/u);
  assert.deepEqual(h.state.settings, savedSettings);
});

test("polish ignores source repair even with stale source-only preferences",async()=>{
 const h=harness();h.context.captionEditingLocked=()=>false;useWorkflowImporter(h,'polish');h.context.ensureManualPlan();
 h.state.panelPreferences={polishTranslation:false,polishOriginal:true};h.state.corrections={1:'Prior repair'};
 const marker=manualBatchMarker('video',h.state.cues,h.state.manualBatches[0],0,3);
 await h.context.importPolishBatch('批次标识: '+marker+'\n1: 新译文 /// unexpected source');
 assert.equal(h.state.translations[1],'新译文');assert.equal(h.state.corrections[1],'Prior repair');
});

test("multi-batch polish import follows markers even after the batch selection changes", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"polish");
  h.context.ensureManualPlan(); h.state.selectedBatchIndices = new Set([0, 2]);
  h.context.$("batch-scope-details").open = true;
  const marker = index => manualBatchMarker("video", h.state.cues, h.state.manualBatches[index], index, 3);
  const good = `批次标识: ${marker(0)}\n1: 改一 ///\n批次标识: ${marker(2)}\n1: 补五 ///`;
  await h.context.importPolishBatch(good);
  assert.equal(h.state.translations[1], "改一");
  assert.equal(h.state.translations[5], "补五");
  assert.equal(h.state.translations[3], "旧译三");
  h.state.selectedBatchIndices = new Set([1]);
  h.context.$("batch-scope-details").open = false;
  await h.context.importPolishBatch(`批次标识: ${marker(1)}\n1: 改三 ///\n批次标识: ${marker(2)}\n1: 再改五 ///`);
  assert.equal(h.state.translations[3], "改三");
  assert.equal(h.state.translations[5], "再改五");
  const before = { ...h.state.translations }, saves = h.saves();
  await assert.rejects(h.context.importPolishBatch(`批次标识: ${marker(0)}\n1: 错批 ///\n批次标识: VCT-deadbeef-B2of3\n1: 错视频 ///`), /不符/u);
  assert.deepEqual(h.state.translations, before);
  assert.equal(h.saves(), saves);
});

test("notes import accepts sparse remarks across selected batches without changing translations", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"notes");
  h.context.ensureManualPlan(); h.state.selectedBatchIndices = new Set([0, 2]);
  h.context.$("batch-scope-details").open = true;
  const marker = index => manualBatchMarker("video", h.state.cues, h.state.manualBatches[index], index, 3);
  const before = { ...h.state.translations };
  await h.context.importNoteBatch(`批次标识: ${marker(0)}\n1://////[line 1｜旧译一] 备注一\n批次标识: ${marker(2)}\n1://////[line 5｜行五] 备注五`);
  assert.deepEqual(h.state.translations, before);
  assert.equal(h.state.notes[1], "[line 1｜旧译一] 备注一");
  assert.equal(h.state.notes[5], "[line 5｜行五] 备注五");
});

test("notes import follows multiple markers while batch selection is collapsed", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"notes");
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 1;
  h.context.$("batch-scope-details").open = false;
  const marker = index => manualBatchMarker("video", h.state.cues, h.state.manualBatches[index], index, 3);
  await h.context.importNoteBatch(`批次标识: ${marker(0)}\n1://////[line 1] 备注一\n批次标识: ${marker(2)}\n1://////[line 5] 备注五`);
  assert.equal(h.state.notes[1], "[line 1] 备注一");
  assert.equal(h.state.notes[5], "[line 5] 备注五");
});

test("notes import accepts formatted multi-batch headers and separate term lists", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"notes");
  h.context.ensureManualPlan(); h.context.$("batch-scope-details").open = false;
  const marker = index => manualBatchMarker("video", h.state.cues, h.state.manualBatches[index], index, 3);
  await h.context.importNoteBatch(`**批次标识: ${marker(0)}**\n**1://////[line 1] 备注一**\n**翻译参考:**\nline 1 => 第一行\n**批次标识: ${marker(2)}**\n**1://////[line 5] 备注五**\n翻译参考:\nline 5 => 第五行`);
  assert.equal(h.state.notes[1], "[line 1] 备注一");
  assert.equal(h.state.notes[5], "[line 5] 备注五");
  assert.equal(h.state.translationReferences, "line 1 => 第一行\nline 5 => 第五行");
});

test("shared legacy note import stores references and retains the current batch", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"notes");
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 0;
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  await h.context.importNoteBatch(`批次标识: ${marker}\n1://////[line 1] 一个概念\n翻译参考:\nline 1 => 第一行`);
  assert.equal(h.state.notes[1], "[line 1] 一个概念");
  assert.equal(h.state.translationReferences, "line 1 => 第一行");
  assert.equal(h.state.manualBatchIndex, 0);
  assert.equal(h.state.translations[1], "旧译一");
});

test("note import also accepts the existing translation-repair-remark format when a custom prompt uses it", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"notes");
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 0;
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  await h.context.importNoteBatch(`批次标识: ${marker}\n1: 新译一 /// Corrected line one /// [line 1] 备注`);
  assert.equal(h.state.translations[1], "新译一");
  assert.equal(h.state.corrections[1], undefined);
  assert.equal(h.state.notes[1], "[line 1] 备注");
});

test("webpage translation paste imports numbered notes and per-batch reference suggestions together", async () => {
  const h = harness(); h.context.ensureManualPlan();
  const marker = index => manualBatchMarker("video", h.state.cues, h.state.manualBatches[index], index, 3);
  h.context.$("manual-response").value = `批次标识: ${marker(0)}\n1: 新译一 /// /// [line 1] 备注一\n翻译参考建议:\nline 1 => 第一行\n批次标识: ${marker(1)}\n1: 新译三 ///\n翻译参考:\nline 3 => 第三行`;
  await h.context.applyManualBatch();
  assert.equal(h.state.translations[1], "新译一");
  assert.equal(h.state.translations[3], "新译三");
  assert.equal(h.state.notes[1], "[line 1] 备注一");
  assert.equal(h.state.translationReferences, "line 1 => 第一行\nline 3 => 第三行");
});

test("polish overwrites one selected batch and counts each changed subtitle once", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"polish");
  h.context.ensureManualPlan(); h.context.$("batch-scope-details").open = true;
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  await h.context.importPolishBatch(`批次标识: ${marker}\n1: 新译一 ///\n2: 旧译二 ///`);
  assert.equal(h.state.translations[1], "新译一");
  assert.equal(h.state.translationOriginals[1], "旧译一");
  assert.deepEqual(translationOriginCounts(h.state.translations, h.state.translationOriginals), { native: 2, modified: 1 });
  await h.context.importPolishBatch(`批次标识: ${marker}\n1: 再改一 ///`);
  await h.context.importPolishBatch(`批次标识: ${marker}\n1: 旧译一 ///`);
  assert.equal(h.state.translationOriginals[1], "再改一");
  assert.deepEqual(translationOriginCounts(h.state.translations, h.state.translationOriginals), { native: 2, modified: 1 });
  h.state.selectedBatchIndices = new Set([1]);
  await h.context.importPolishBatch(`批次标识: ${marker}\n1: 错批 ///`);
  assert.equal(h.state.translations[1], "错批");
});


test("existing import reports only changed translations and retains its summary for the current version", async () => {
  const h = harness(); h.context.ensureManualPlan();
  const notices = []; h.context.toast = text => notices.push(text);
  const key = h.context.manualCacheKey();
  h.context.$("manual-response").value = buildTranslatedBatches(key, h.state.cues, h.state.manualBatches, { 1: "旧译一", 2: "更新二", 5: "" });
  await h.context.applyManualBatch();
  assert.match(notices.at(-1), /修改 1 条、未变 1 条、新增 1 条/u);
  assert.equal(h.state.lastImport.summary, "译文：修改 1 条、未变 1 条、新增 1 条");
  h.context.$("manual-response").value = buildTranslatedBatches(key, h.state.cues, h.state.manualBatches, { 1: "旧译一", 2: "更新二", 5: "" });
  await h.context.applyManualBatch();
  assert.equal(h.state.lastImport.summary, "译文：修改 0 条、未变 3 条、新增 0 条");
});


test("whole-translation import displays the same exact-equality change counts", async () => {
  const h = harness(); h.context.ensureManualPlan(); h.state.videoId = "video";
  Object.assign(h.context, { parseTimedText, parseJson3, parseNumberedTranslation, parsePlainText, parseBatchTranslation, localMode: false });
  vm.runInContext(panelFunction("applyImport"), h.context);
  const key = h.context.manualCacheKey();
  h.context.$("import-file").files = [];
  h.context.$("import-mode").value = "translation";
  h.context.$("import-text").value = buildTranslatedBatches(key, h.state.cues, h.state.manualBatches, { 1: "旧译一", 2: "更新二", 5: "" });
  h.context.$("import-dialog").close = () => {};
  const notices = []; h.context.toast = text => notices.push(text);
  await h.context.applyImport();
  assert.match(notices.at(-1), /修改 1 条、未变 1 条、新增 1 条/u);
  assert.equal(h.state.lastImport.summary, "译文：修改 1 条、未变 1 条、新增 1 条");
});

test("the general import accepts a separate repair section with or without a batch marker",async()=>{
  for(const marked of [false,true]){
    const h=harness();h.state.cues[0].text='Hello wurld.';h.context.ensureManualPlan();h.state.videoId='video';
    Object.assign(h.context,{parseTimedText,parseJson3,parseNumberedTranslation,parsePlainText,parseBatchTranslation,parseTranslationResponse,localMode:false});
    vm.runInContext(panelFunction('applyImport'),h.context);
    h.context.$('import-file').files=[];h.context.$('import-mode').value='translation';h.context.$('import-dialog').close=()=>{};
    const marker=manualBatchMarker(h.context.manualCacheKey(),h.state.cues,h.state.manualBatches[0],0,3);
    h.context.$('import-text').value=`${marked?marker+'\n':''}修复：\n[1]wurld => world`;
    await h.context.applyImport();
    assert.equal(h.state.corrections[1],'Hello world.');assert.equal(Object.keys(h.state.notes).length,0);
    assert.equal(h.saves(),1);
  }
});

test("general import saves reference-only replies and warns about conflicting or unrecognized entries", async () => {
  const h=harness();h.context.ensureManualPlan();h.state.videoId='video';h.state.translationReferences='art => 艺术';
  Object.assign(h.context,{parseTimedText,parseJson3,parseNumberedTranslation,parsePlainText,parseBatchTranslation,parseTranslationResponse,localMode:false});
  vm.runInContext(panelFunction('applyImport'),h.context);
  h.context.$('import-file').files=[];h.context.$('import-mode').value='translation';h.context.$('import-dialog').close=()=>{};
  const reply='翻译参考：\nart => 美术\n请核对这项';h.context.$('import-text').value=reply;
  const notices=[];h.context.toast=text=>notices.push(text);
  await h.context.applyImport();
  assert.equal(h.state.translationReferences,'art => 艺术\nart => 美术\n请核对这项');
  assert.equal(h.context.$('manual-response').value,reply);
  assert.match(notices.at(-1),/译法不一致.*未识别/u);
});


test("remarks-only imports preserve selected batch and completed translations even during redraw", async () => {
  const h = harness({ renderOnSave: true });
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 1;
  const original = { ...h.state.translations };
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[2], 2, 3);
  await h.context.importManualReply(`批次标识: ${marker}\n1: /*[line] 备注*/`);
  assert.equal(h.state.manualBatchIndex, 1);
  assert.deepEqual(h.state.translations, original);
  assert.equal(h.state.notes[5], "[line] 备注");
  assert.equal(h.saves(), 1);
});

test("remarks may explicitly correct an existing translation without changing the source cue", async () => {
  const h = harness(); h.context.ensureManualPlan();
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  await h.context.importManualReply(`批次标识: ${marker}\n1: 改译 /// repaired English /*[line] 解释*/\n2: /// /**/`);
  assert.equal(h.state.translations[1], "改译"); assert.equal(h.state.corrections[1], undefined);
  assert.equal(h.state.cues[0].text, "line 1"); assert.equal(h.state.translations[2], "旧译二");
  assert.equal(h.state.notes[1], "[line] 解释");
});

test("note copy defaults to current batch and contains source only", async () => {
  const h = harness(); let copied;
  h.context.captionEditingLocked = () => false;
  h.context.copyToClipboard = async text => { copied = text; };
  vm.runInContext(panelFunction("copyNotePrompt"), h.context);
  await h.context.copyNotePrompt();
  assert.match(copied, /文化梗或专业背景/u);
  assert.match(copied, /B2of3[^]*原文：\n\[1\]line 3\n\[2\]line 4/u);
  assert.doesNotMatch(copied, /B1of3|B3of3|旧译/u);
});


test("web AI clipboard paste imports sparse remarks across batches and ignores a trailing empty heading", async () => {
  const h=harness(); h.context.ensureManualPlan(); const old={...h.state.translations};
  h.state.manualBatchIndex=1;
  const marker = index => manualBatchMarker("video",h.state.cues,h.state.manualBatches[index],index,3);
  const reply=`批次标识: ${marker(0)}\n1: /*[line｜行] 备注一*/\n批次标识: ${marker(1)}\n2: /// /// [line｜行] 备注二\n批次标识: ${marker(2)}`;
  h.context.navigator={clipboard:{readText:async()=>reply}};
  vm.runInContext(panelFunction("readManualClipboard"),h.context);
  await h.context.readManualClipboard();
  assert.equal(h.saves(),1); assert.deepEqual(h.state.translations,old);
  assert.equal(h.state.notes[1],"[line｜行] 备注一"); assert.equal(h.state.notes[4],"[line｜行] 备注二");
  assert.equal(h.state.manualBatchIndex,1);
  const numbered=harness();numbered.state.settings.batchSize=150;
  numbered.state.settings.cutTask='repair';numbered.state.translations={};numbered.state.notes={};
  numbered.state.cues=Array.from({length:300},(_,i)=>({id:i+1,text:`line ${i+1}`}));numbered.context.ensureManualPlan();
  const generated=rememberManualBatch(numbered.state.batchRequests,'video',numbered.state.cues,numbered.state.manualBatches[0],0,2);
  const article=generated+'\n译文：\n'+Array.from({length:150},(_,i)=>`[${i+1}]译文${i+1}`).join('\n')+'\n备注：\n[35][57][62]「algorithm / Zero likes」曝光不等于作品质量。\n[81][85][112][129][149]「>>」换人标记。\n翻译参考:\nalgorithm => 算法';
  numbered.context.navigator={clipboard:{readText:async()=>article}};
  numbered.context.applyPreparationReply=()=>{throw new Error('VCT must use the shared translation importer');};
  vm.runInContext(panelFunction('readManualClipboard'),numbered.context);await numbered.context.readManualClipboard();
  assert.equal(Object.keys(numbered.state.translations).length,150);
  for(const id of [35,57,62])assert.match(numbered.state.notes[id],/曝光/);
  for(const id of [81,85,112,129,149])assert.match(numbered.state.notes[id],/换人/);
});

test("unmarked third-field remarks use the selected web batch while no-notes replies do not save", async () => {
  const h=harness(); h.context.ensureManualPlan(); const old={...h.state.translations};
  await h.context.importManualReply("2: /// /// [line｜行] 解释");
  assert.equal(h.state.notes[4],"[line｜行] 解释"); assert.deepEqual(h.state.translations,old);
  await h.context.importManualReply("无备注"); assert.equal(h.saves(),1);
});


test("web clipboard preserves existing translation and repair for both compact and spaced notes",async()=>{
  for(const line of ["1://////[line｜行] 说明","1: /// ///[line｜行] 说明"]){
    const h=harness();h.context.ensureManualPlan();h.state.manualBatchIndex=0;
    h.state.corrections[1]="saved repaired English";
    const translations={...h.state.translations}, corrections={...h.state.corrections}, source=JSON.stringify(h.state.cues);
    const marker=manualBatchMarker("video",h.state.cues,h.state.manualBatches[0],0,3);
    h.context.navigator={clipboard:{readText:async()=>`批次标识: ${marker}\n${line}`}};
    vm.runInContext(panelFunction("readManualClipboard"),h.context);
    await h.context.readManualClipboard();
    assert.deepEqual(h.state.translations,translations);assert.deepEqual(h.state.corrections,corrections);
    assert.equal(JSON.stringify(h.state.cues),source);assert.equal(h.state.manualBatchIndex,0);
    assert.equal(h.state.notes[1],"[line｜行] 说明");assert.equal(h.saves(),1);
  }
});

test("reported sparse second-batch remarks import once and repeated paste reports unchanged notes",async()=>{
  const h=harness();h.state.settings.batchSize=100;
  h.state.cues=Array.from({length:800},(_,index)=>({id:index+1,text:`line ${index+1}`}));
  h.state.translations=Object.fromEntries(h.state.cues.slice(0,744).map(cue=>[cue.id,`译文 ${cue.id}`]));
  h.state.notes={};h.context.ensureManualPlan();h.state.manualBatchIndex=0;
  const before={...h.state.translations};
  const marker=manualBatchMarker("video",h.state.cues,h.state.manualBatches[1],1,8);
  const reply=`批次标识: ${marker} \\
11://////[Björn Höcke｜比约恩·霍克] 德国极右翼政党“德国选择党”（AfD）图林根州党团领袖，因其法西斯主义倾向在德国备受争议。 \\
64://////[Mishima｜三岛由纪夫] 日本唯美派作家与极右翼政治狂热分子，痴迷于古典男性肉体美、武士道与殉道美学，最终发动失败政变后切腹自杀。 \\
84://////[manosphere｜男权圈] 涵盖红药丸、PUA搭讪导师、非自愿单身者（Incel）等网络男性亚文化群体的泛称。`;
  await h.context.importManualReply(reply);
  assert.deepEqual(Object.keys(h.state.notes),["111","164","184"]);
  assert.match(h.state.notes[111],/^\[Björn Höcke/u);
  assert.match(h.state.notes[164],/^\[Mishima/u);
  assert.match(h.state.notes[184],/^\[manosphere/u);
  assert.deepEqual(h.state.translations,before);assert.equal(h.state.manualBatchIndex,0);
  assert.equal(h.state.lastImport.summary,"备注新增 3 条、修改 0 条、未变 0 条");
  await h.context.importManualReply(reply);
  assert.equal(h.state.lastImport.summary,"备注新增 0 条、修改 0 条、未变 3 条");
  assert.deepEqual(h.state.translations,before);assert.equal(Object.keys(h.state.notes).length,3);
  h.state.savedCount=744;h.state.translationRecord.versions=[{id:"default",name:"默认"}];
  h.context.document={activeElement:null};h.context.Option=class{};h.context.renderTranslationContext=()=>{};h.context.renderProcessingControls=()=>{};
  vm.runInContext(panelFunction("renderTranslationPanel"),h.context);h.context.renderTranslationPanel();
  assert.equal(h.elements.get("save-status").textContent,"已保存到本机");assert.equal(h.elements.get("project-notes").textContent,"备注 3");
  assert.equal(h.elements.get("import-status").textContent,"本次导入 · 备注：未变 3");
  assert.equal(h.elements.get("import-status").parentNode,h.elements.get("project-import-slot"));
  h.state.site = "youtube";h.context.renderTranslationPanel();
  assert.equal(h.elements.get("import-status").parentNode,h.elements.get("processing-import-slot"));
  assert.equal(h.elements.get("project-aux").parentNode,h.elements.get("processing-aux-slot"));
  h.state.site = "bilibili";h.context.renderTranslationPanel();
  assert.equal(h.elements.get("import-status").parentNode,h.elements.get("project-import-slot"));
});


test("copied source-analysis rows use repaired original but exclude translations and old remarks",async()=>{
  const h=harness();let copied;
  h.state.corrections={1:"Repaired first line"};h.state.notes={1:"[line｜行] 已有备注"};
  h.state.translationReferences="Repaired first line => 修正的第一行\nother term => 别的术语";
  h.context.ensureManualPlan();h.state.manualBatchIndex=0;h.state.manualBatchPinned=true;
  h.context.captionEditingLocked=()=>false;h.context.copyToClipboard=async text=>{copied=text;};
  vm.runInContext(panelFunction("copyNotePrompt"),h.context);await h.context.copyNotePrompt();
  const body=copied.slice(copied.indexOf('{"batch":"VCT-'));
  assert.doesNotMatch(body,/译文：/);
  assert.match(body,/原文：\n\[1\]Repaired first line\n\[2\]line 2/u);
  assert.doesNotMatch(body,/旧译|已有备注/u);
  assert.match(copied,/已有术语[^]*Repaired first line => 修正的第一行/u);
  assert.doesNotMatch(copied,/other term => 别的术语/u);
});

test("translation import ignores source-only edits but retains terminology", async () => {
  const h = harness(); h.context.captionEditingLocked = () => false;
  useWorkflowImporter(h,"notes");
  h.context.ensureManualPlan(); h.state.manualBatchIndex = 0;
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[0], 0, 3);
  const before = { ...h.state.translations };
  await h.context.importNoteBatch(`批次标识: ${marker}\n1: /// Repaired line one ///\n翻译参考:\nRepaired line one => 修正的第一行`);
  assert.equal(h.state.corrections[1], undefined);
  assert.deepEqual(h.state.translations, before);
  assert.equal(h.state.translationReferences, "Repaired line one => 修正的第一行");
});

test("source-only reply cannot change source or complete translation", async () => {
  const h = harness(); h.context.ensureManualPlan();
  const marker = manualBatchMarker("video", h.state.cues, h.state.manualBatches[2], 2, 3);
  const before = { ...h.state.translations };
  await h.context.importManualReply(`批次标识: ${marker}\n1: /// Repaired fifth line ///`);
  assert.equal(h.state.corrections[5], undefined);
  assert.deepEqual(h.state.translations, before);
  assert.equal(h.state.manualBatchIndex, 1);
});


test("the existing webpage paste imports article polish across batches and preserves blank repairs",async()=>{
  const h=harness();h.context.ensureManualPlan();h.state.corrections={1:"Previous repair"};
  const first=manualBatchMarker("video",h.state.cues,h.state.manualBatches[0],0,3);
  const second=manualBatchMarker("video",h.state.cues,h.state.manualBatches[1],1,3);
  const reply=`批次标识: ${first}\n原文：\n[1][2]line 2 repaired.\n译文：\n[1]修改。\n后半句[2]\n批次标识: ${second}\n译文：\n[1]新译。[2]最后一条。`;
  await h.context.importManualReply(reply);
  assert.equal(h.state.translations[1],"修改 后半句");assert.equal(h.state.translations[2],"");
  assert.equal(h.state.translations[3],"新译");assert.equal(h.state.translations[4],"最后一条");
  assert.equal(h.state.corrections[1],"Previous repair");assert.equal(h.state.corrections[2],undefined);
});


test("complete manual translation advances while notes-only import keeps its batch",async()=>{
 const h=harness();h.state.settings.workflowPrompts={shared:"SHARED",batch:"BATCH",translation:"translate",repair:"repair",notes:"notes"};h.state.manualBatchIndex=0;h.context.ensureManualPlan();h.state.manualBatchIndex=0;
 const payload=h.context.prepareManualBatch(false);assert.ok(payload.prompt.startsWith("translate"));assert.doesNotMatch(payload.prompt,/SHARED/u);
 h.context.$("manual-response").value=`批次标识: ${payload.marker}\n原文：\n[1]line 1[2]line 2\n译文：\n[1]新译一[2]新译二\n备注：\n[1][term] 解释`;
 await h.context.applyManualBatch();assert.equal(h.state.manualBatchIndex,1);assert.equal(h.state.translations[1],"新译一");assert.equal(h.state.notes[1],"[term] 解释");
 const notes=harness();notes.context.ensureManualPlan();notes.state.manualBatchIndex=0;
 const marker=manualBatchMarker("video",notes.state.cues,notes.state.manualBatches[0],0,3);
 notes.state.workflowReplyIntent={fields:{repair:true,translation:false,notes:true},markers:[marker.toLowerCase()],ids:[1,2]};
 notes.context.$("manual-response").value=`${marker}\n原文：[1]line 1[2]line 2\n备注：[1][term] 解释`;
 await notes.context.applyManualBatch();assert.equal(notes.state.manualBatchIndex,0);assert.equal(notes.state.notes[1],"[term] 解释");
});

test("an earlier omission in a multi-batch paste remains visible and prevents false advancement", async () => {
  const h = harness();
  h.state.translations = {};
  h.context.ensureManualPlan();
  h.state.manualBatchIndex = 1;
  const [a, b] = h.state.manualBatches.map((batch, i) =>
    manualBatchMarker(h.context.manualCacheKey(), h.state.cues, batch, i, h.state.manualBatches.length));
  h.context.$("manual-response").value = `${a}\n译文：\n[1]先买两张车票。\n${b}\n译文：\n[1]门马上要关了。\n[2]谢谢大家。`;
  await h.context.applyManualBatch();
  assert.equal(h.state.manualBatchIndex, 1);
  assert.match(h.state.manualNotice, /还缺 1 条译文/u);
  assert.equal(h.state.translations[1], "先买两张车票");
  assert.equal(Object.hasOwn(h.state.translations, 2), false);
  assert.equal(h.state.translations[4], "谢谢大家");
  assert.equal(h.saves(), 1);
  h.context.$("manual-response").value = `${a}\n译文：\n[2]看一下出发时间。\n${b}\n译文：\n[1]门马上要关了。\n[2]谢谢大家。`;
  await h.context.applyManualBatch();
  assert.equal(h.state.translations[2], "看一下出发时间");
  assert.equal(h.state.manualBatchIndex, 2);
  assert.equal(h.saves(), 2);
});
