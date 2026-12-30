import { bindSubtitleDirectory, downloadSubtitle } from "./shared/subtitle-download.js";
import { buildWorkflowPrompt, workflowTasks, workflowMissing, selectWorkflowTasks } from "./shared/workflow.js";
import { updateSubtitleNotes, normalizeManualReply, hasNoteReply, splitTranslationReferences, mergeTranslationReferences, translationReferenceConflicts } from "./shared/subtitle-notes.js";
import { readRecords, writeRecords, removeRecord, onRecordRemoved, onRecordChanged } from "./shared/record-storage.js";
import { loadTermLibrary, termEntries } from "./shared/term-library.js";
import { replayTracks, readReplay } from "./shared/kick-replay.js";
import { normalizeRollingCues } from "./shared/rolling-captions.js";
import { createSubtitleLibrary } from "./shared/subtitle-library.js";
import { buildAss, assTextMeasurer } from "./shared/ass-export.js";
import { loadScopedPreference, saveScopedPreference, copyWindowPreferences } from "./shared/scoped-preferences.js";
import { normalizeProject, likelyEnglish, applyProjectAnalysis } from "./shared/local-project.js";
import { editCaption, applyCueTimingEdits, workingCaptionCues, newCaptionCue, correctedWordSpans } from "./shared/cue-editor.js";
import { buildLearningPlayer } from "./shared/learning-export.js";
import { normalizeVideoContext, normalizeTranslationInvocation, makeTranslationInvocation, translationInvocationSummary } from "./shared/video-context.js";
import { makeSourceSnapshot, pruneAnalysisSnapshots } from "./shared/history.js";
import { startApiDiagnostic, recordApiDiagnostic } from "./shared/api-diagnostics.js";
import { loadPanelPreferences, savePanelPreferences, normalizePanelPreferences } from "./shared/panel-preferences.js";
import { YOUTUBE_PANEL_EXPERIENCE_KEY, readYoutubePanelExperience, writeYoutubePanelExperience } from "./shared/youtube-panel-experience.js";
import { inspectYouTubePage } from "./shared/youtube-page.js";
import { cleanSubtitleDisplay, cleanTranslationDisplay, subtitleHasDisplayContent, subtitleTranslationText, subtitleTranslationIds, sourceCuesForPrompt } from "./shared/subtitle-cleanup.js";
import { restoreTranslation, saveTranslation, expandTranslationRanges, updateTranslationRanges, remapTranslationLayout } from "./shared/translation-record.js";
import { captionMergeRails, prepareMergedSubtitleImport, validMergedSplitBackups } from "./shared/merged-subtitle-import.js";
import { captureTranslationOrigins, translationOriginCounts } from "./shared/translation-origin.js";
import {
  buildPlainText, buildSrt, buildVtt, buildJson3, coalesceMergedTranslationCues, formatClock,
  parseNumberedTranslation, parsePlainText, parseTimedText, parseJson3, alignPartialTimedTranslations
} from "./shared/captions.js";
import { DEFAULT_STYLE, loadSettings, saveSettings, patchUsageSettings, setTranslationBatchSize, YOUTUBE_CAPTION_BEHAVIOR_FIELDS, YOUTUBE_CAPTION_BEHAVIOR_STYLE_FIELDS } from "./shared/settings.js";
import { buildPrompt, buildMultiBatchPrompt, parseBatchTranslation, parseTranslationResponse, planTranslationBatches, translateCues, requestTranslation } from "./shared/translator.js";
import {makeWordPlan,localWordPlan,wordPlanPrompt,wordBatchStatus,wordPlanProgress,restoreWordProgress,importWordReply,failWordBatch,completeWordPlan} from './shared/ai-segmentation.js';
import { copyText } from "./shared/clipboard.js";
import { prepareWordStream, sentenceBoundaryViolations, SEGMENTATION_ENGINE } from "./shared/segmenter.js";
import { analyzeLocalCues, segmentationSourceCues } from "./shared/local-segmentation.js";
import { chooseCaptionSource } from "./shared/caption-source.js";
import { chooseYouTubeTrack, sortYouTubeTracks } from "./shared/track-preference.js";
import { centerSubtitleRow } from "./shared/list-follow.js";
import { formatEditorTime, parseEditorTime, normalizeSubtitleOffset, shiftCueTimes } from "./shared/timing.js";
import { translationCacheKey } from "./shared/translation-cache.js";
import { bilibiliVideoFromUrl, bilibiliSubtitleUrl, readBilibiliSubtitleTrack } from "./shared/bilibili.js";
import { fetchBilibiliSubtitlePage, inspectBilibiliPage } from "./shared/bilibili-page.js";
import { googleLanguage, planGoogleChunks } from "./shared/google-translate.js";
import { ensureApiHostPermission, resolveApiTranslationSettings } from "./shared/api-profiles.js";
import {
  parseManualResponse, parseManualResponses, translationChangeSummary, compactImportSummary, rememberManualBatch, manualBatchMarker,
  remainingManualPositions as pendingManualPositions
} from "./shared/manual-batches.js";

const $ = (id) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`字幕面板缺少控件 #${id}；请重新加载扩展并刷新视频页（可能仍在运行旧版面板）。`);
  return element;
};
const subtitleLibrary = createSubtitleLibrary({get:readRecords,set:writeRecords,remove:removeRecord},(cues,settings)=>analyzeLocalCues(cues,settings),()=>state.settings);
const state = {
  tabId: null,
  site: null,
  webChatProvider: "deepseek",
  videoId: null,
  title: "",
  tracks: [],
  trackId: null,
  currentLanguage: "",
  captionPreference: null,
  sourceId: null,
  sourceLanguage: "自动识别",
  captionFormat: null,
  sourceQualityWarning: false,
  wordTimingCount: 0,
  importedCues: null,
  importedIsCustom: false,
  savedSubtitles: {entries:[],activeId:null},
  savedSubtitleId: null,
  rawCues: [],
  baseCues: [],
  addedCues: [],
  cues: [],
  timedCues: [],
  subtitleOffset: 0,
  translations: {},
  translationRanges: {},
  mergedSplitBackups: {},
  notes: {},
  translationReferences: "",
  translationRecord: restoreTranslation(null),
  batchRequests: {},
  corrections: {},
  timingEdits: {},
  savedCount: 0,
  failed: [],
  videoContext: {},
  lastInvocation: null,
  cacheKey: null,
  settings: null,
  view: "bilingual",
  learningTime: 0,
  learningRate: 1,
  layout: "list",
  overlayEnabled: true,
  autoScroll: true,
  panelPreferences: normalizePanelPreferences(),
  youtubePanelExperience: null,
  youtubeSubmitPending: false,
  youtubeCopyPending: false,
  selectedIds: new Set(),
  currentCueId: null,
  adWasShowing: false,
  activeTab: "captions",
  running: false,
  paused: false,
  apiCurrent: null,
  apiRuns: [],
  apiPreviewOutput: "",
  apiPreviewReasoning: "",
  apiRunNotice: "尚未开始",
  abortController: null,
  resumeWaiter: null,
  loadVersion: 0,
  loading: false,
  inspectionAttempts: 0,
  refreshRequested: false,
  manualPlanKey: null,
  manualBatches: [],
  manualBatchIndex: 0,
  selectedBatchIndices: new Set(),
  restoredBatchSelection: null,
  manualNotice: "",
  polishNotice: "",
  noteNotice: "",
  translationOriginals: {}
};

let toastTimer;
let batchSelectionSave = Promise.resolve();
let overlayTimer;
let syncTimer;
let videoSyncBusy = false;
let apiTimer;
let apiPreviewTimer;
let deepseekBusy = false;
let deepseekOperations = 0;
let deepseekRevision = 0;
let deepseekJob = null;
let deepseekAutoTimer = null;
let deepseekAutoJobId = null;
let deepseekAutoSubmit = null;
let googleRevision = 0;
const embedded = new URLSearchParams(location.search).has("embedded");
const localMode = new URLSearchParams(location.search).has("local");
function preferenceSite() { return localMode ? "local" : state.site || "youtube"; }
function fillMemoryControls() {
  $("memory-scope-label").textContent=`当前：${{youtube:"YouTube 独立记忆",kick:"Kick 独立记忆",bilibili:"B 站独立记忆",local:"本地独立记忆"}[preferenceSite()]}`;
  for(const option of $("memory-copy-site").options) option.disabled=option.value===preferenceSite();
  $("memory-copy-site").value = "";
  $("memory-copy").disabled = true;
}
let localRevision = 0, localProject = null, localPlayback = null, localLoadQueue = Promise.resolve();
function publishLocalResult() {
  if (!localMode || !localProject) return;
  parent.postMessage({ type: "LOCAL_RESULT", revision: localRevision, project: { cues: state.cues, translations: state.translations, translationRanges:state.translationRanges, notes: state.notes, translationReferences: state.translationReferences, corrections: state.corrections,
    rawCues:state.rawCues,originalCues:localProject.originalCues,cuttingProgress:state.cuttingProgress,
    ...state.translationRecord,translations:state.translations,translationRanges:state.translationRanges,notes:state.notes,corrections:state.corrections,translationReferences:state.translationReferences, ...(localProject?.aiWordPlan?{originalCues:state.baseCues,aiWordPlan:localProject.aiWordPlan}:{}),
    videoContext: currentVideoContext(), lastInvocation: normalizeTranslationInvocation(state.lastInvocation) } }, location.origin);
}
async function loadLocalProject(message) {
  state.googleRunning = false;
  cancelTranslation(); stopDeepseekAutoRead(); deepseekRevision++; deepseekAutoSubmit = null; googleRevision++;
  await chrome.runtime.sendMessage({ type: "GOOGLE_STOP", site: preferenceSite() }).catch(() => {});
  state.running = false; state.paused = false; state.abortController = null;
  localRevision = message.revision;
  localProject = normalizeProject(message.project);
  if(message.preferences) {state.panelPreferences=normalizePanelPreferences({...state.panelPreferences,...message.preferences});restorePanelControls();await savePanelPreferences(message.preferences,"local");}
  if(typeof message.preferences?.clearSpeakerMarkers === "boolean" && state.settings.clearSpeakerMarkers !== message.preferences.clearSpeakerMarkers) {
    state.settings.clearSpeakerMarkers = message.preferences.clearSpeakerMarkers; await persistSettings();
  }
  state.site = "local"; state.videoId = localProject.projectId; state.title = localProject.videoContext.videoTitle || localProject.title;
  state.tabId = null; state.sourceId = localProject.aiWordPlan ? `local|ai:${localProject.aiWordPlan.key}` : localProject.segmentationEnabled ? "local|smart" : "local";
  state.wordPlan = localProject.aiWordPlan;
  state.importedCues = localProject.cues; state.rawCues = localProject.rawCues; state.baseCues = localProject.cues;
  state.timingEdits = {};
  state.addedCues = [];
  state.cues = localProject.cues; state.timedCues = state.cues.filter(cue => Number.isFinite(cue.start));
  state.trackId = "local"; state.sourceLanguage = localProject.videoContext.sourceLanguage || "导入字幕";
  state.tracks = [{id:"local",name:"本地字幕",languageCode:likelyEnglish(state.rawCues)?"en":"local"}];
  state.videoContext = localProject.videoContext; state.lastInvocation = localProject.lastInvocation;
  state.settings.style = { ...state.settings.style, ...localProject.style }; state.view = localProject.mode==="bilingual" && localProject.style.learningEnabled?"learning":localProject.mode;
  if (localProject.videoContext.targetLanguage) state.settings.targetLanguage = localProject.videoContext.targetLanguage;
  state.settings.englishSegmentationEnabled = localProject.segmentationEnabled;
  state.translationRecord = restoreTranslation(localProject);
  const active = state.translationRecord;
  state.batchRequests = structuredClone(active.batchRequests || {});
  active.notes = { ...localProject.notes }; active.translations = { ...localProject.translations }; active.translationRanges = { ...localProject.translationRanges }; active.translationReferences = localProject.translationReferences; active.videoContext = localProject.videoContext; active.lastInvocation = localProject.lastInvocation;
  state.notes = { ...localProject.notes }; state.translations = { ...localProject.translations }; state.translationRanges = { ...localProject.translationRanges }; state.translationReferences = localProject.translationReferences; state.translationOriginals = { ...active.translationOriginals }; state.corrections = { ...localProject.corrections }; state.failed = [...(active.failed || [])];
  state.subtitleOffset = 0; renderSubtitleOffset();
  state.cacheKey = cueCacheKey(); state.selectedIds.clear(); state.currentCueId = null; state.manualPlanKey = null;
  resetApiPreview();
  const snapshot = makeSourceSnapshot({videoId:state.videoId,sourceId:state.sourceId,rawCues:state.rawCues,cues:localProject.originalCues,title:state.title,site:"local"});
  state.sourceSnapshotKey = snapshot.key;
  const storedSource=(await readRecords(snapshot.key))[snapshot.key];
  state.cuttingProgress=storedSource?.cuttingProgress??localProject.cuttingProgress;
  if (state.cues.length && !storedSource) await saveRecord(snapshot.key,snapshot.value);
  if(state.cues.length){await persistTranslations();await pruneAnalysisSnapshots(snapshot);}
  fillStyleControls(); renderTrackSelect(); $("track-select").disabled = true; renderAll();
  activateTab(state.panelPreferences.activeTabs?.local || "translate");
  setTrackHint(`原始 ${state.rawCues.length} 条 → 当前 ${state.cues.length} 条`,"本地字幕与在线视频共用切分和翻译工具",true);
  if(deepseekJob&&['sent','watching','needs_attention','uncertain'].includes(deepseekJob.status))scheduleDeepseekAutoRead(deepseekJob);
}
function initializeLocalTools() {
  document.body.classList.add("local-tools");
  window.addEventListener("message",event => {
    if (event.source !== parent || event.origin !== location.origin) return;
    if (event.data?.type === "LOCAL_PREVIEW" && event.data.revision === localRevision) {
      localProject.style = event.data.style; localProject.mode = event.data.mode;
      state.settings.style = event.data.style; state.view = event.data.mode; state.autoScroll = event.data.autoScroll;
      state.settings.displayMode=event.data.mode;
      persistSettings().catch(error=>toast(error.message));
      rememberPanelPreference({autoScroll:event.data.autoScroll!==false}).catch(error=>toast(error.message));
      fillStyleControls(); renderAll(); scheduleOverlay();
    }
    if (event.data?.type === "LOCAL_PLAYBACK") localPlayback = event.data;
    if (event.data?.type === "LOCAL_SPEAKER_MARKERS" && event.data.revision === localRevision) {
      state.settings.clearSpeakerMarkers = event.data.enabled !== false;
      persistSettings().then(()=>{fillStyleControls();renderAll();scheduleOverlay();}).catch(error=>toast(error.message));
    }
    if(event.data?.type==="LOCAL_USE_PREFERENCES" && event.data.revision===localRevision) {rememberPanelPreference(event.data.preferences || {}).then(()=>{restorePanelControls();renderExportPreview();}).catch(error=>toast(error.message));}
    if (event.data?.type === "LOCAL_PROJECT") localLoadQueue = localLoadQueue.catch(() => {}).then(() => loadLocalProject(event.data)).catch(error => toast(error.message));
  });
  parent.postMessage({type:"LOCAL_TOOLS_READY"},location.origin);
}


async function currentVideoTab() {
  if (embedded) {
    const tab = await chrome.tabs.getCurrent().catch(() => null);
    if (tab?.id) return tab;
    const context = await chrome.runtime.sendMessage({ type: "GET_EMBEDDED_TAB" }).catch(() => null);
    return context?.tabId ? chrome.tabs.get(context.tabId) : null;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function resetVideoCuesAndTranslations() {
  state.tracks = [];
  state.currentLanguage = "";
 state.importedCues = null;
 state.importedIsCustom = false;
 state.cues = [];
 state.timedCues = [];
 state.rawCues = [];
 state.baseCues = [];
 state.addedCues = [];
 state.captionFormat = null;
 state.sourceQualityWarning = false;
 state.wordTimingCount = 0;
 state.translations = {};
 state.translationRanges = {};
 state.mergedSplitBackups = {};
 state.notes = {};
 state.corrections = {};
 state.savedCount = 0;
 state.cacheKey = null;
 state.currentCueId = null;
 state.adWasShowing = false;
}

function toast(message) {
  const element = $("toast");
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 3500);
}

function videoContextFromUrl(rawUrl) {
  const bilibili = bilibiliVideoFromUrl(rawUrl);
  if (bilibili) return bilibili;
  try {
    const url = new URL(rawUrl);
    if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null;
    const videoId = url.searchParams.get("v") || url.pathname.match(/^\/(?:shorts|live|embed)\/([^/?]+)/)?.[1];
    return videoId ? { site: "youtube", videoId } : null;
  } catch {
    return null;
  }
}


async function executeOnPage(func, args = []) {
  if (!state.tabId) throw new Error("请先打开 YouTube 视频");
  const results = await chrome.scripting.executeScript({
    target: { tabId: state.tabId }, world: "MAIN", func, args
  });
  if (!results?.length) throw new Error("无法读取当前页面");
  return results[0].result;
}

async function messageToVideo(type, payload = {}) {
  if (localMode) {
    if (type === "GET_VIDEO_STATE") return localPlayback;
    if (type === 'COPY_TEXT') return {ok:false};
    if (localProject && (type === "SET_OVERLAY" || type === "SET_OVERLAY_STYLE")) {
      localProject.style = payload.style;
      if (type === "SET_OVERLAY") localProject.mode = payload.mode;
    }
    parent.postMessage({type:"LOCAL_VIDEO_COMMAND",command:type,revision:localRevision,...payload},location.origin);
    return {ok:true};
  }
  if (!state.tabId) return null;
  try { return await chrome.tabs.sendMessage(state.tabId, { type, ...payload }); }
  catch { return null; }
}

async function copyToClipboard(value) {
  await copyText(value, {
    pageCopy: async (text) => (await messageToVideo("COPY_TEXT", { text }))?.ok === true
  });
}

async function fetchCaptionTrack(baseUrl) {
  if (!state.tabId) throw new Error("请先打开 YouTube 视频");
  const result = await chrome.tabs.sendMessage(state.tabId, { type: "FETCH_CAPTION_TRACK", baseUrl });
  if (!result?.ok || !Array.isArray(result.formats) || !result.formats.length) {
    throw new Error(result?.error || "字幕请求没有返回有效数据，请刷新 YouTube 页面后重试");
  }
  return result;
}

async function fetchBilibiliTrack(track) {
  const readText = async (baseUrl) => {
    const url = bilibiliSubtitleUrl(baseUrl);
    return executeOnPage(fetchBilibiliSubtitlePage, [url]);
  };
  return readBilibiliSubtitleTrack(track, readText, async () => {
    // Signed subtitle URLs can expire; prefer the current player's newer route.
    const info = await executeOnPage(inspectBilibiliPage, [null, null, true]);
    return info?.videoId === state.videoId ? info.tracks : [];
  }, async () => {
    return executeOnPage(() => performance.getEntriesByType("resource")
      .filter((entry) => /(?:subtitle|caption)/iu.test(entry.name))
      .sort((a, b) => b.startTime - a.startTime)
      .slice(0, 20).map((entry) => entry.name));
  });
}

function setTrackHint(text, detail = "", ready = false) {
  state.captionSummaryReady = ready;
  state.captionSummaryDetail = detail;
  const hint = $("track-hint");
  if (hint.textContent !== text) hint.textContent = text;
  hint.classList.toggle("track-overview", ready);
  hint.title = ready ? text : "";
  $("track-detail").textContent = detail;
  $("track-details").hidden = !detail;
}

function youtubeSourceSummary(track, importedCount) {
  const count = `已导入 ${importedCount} 条`;
  if (!track || track.id === "local") return `导入字幕 · ${count}`;
  const originalKind = track.kind === "asr" ? "自动" : track.kind === "manual" ? "人工" : "";
  const language = (track.name || track.languageCode || "未知语言")
    .replace(/\s*[（(](?:自动生成|auto-generated)[）)]\s*$/iu, "");
  return [language, originalKind, count].filter(Boolean).join(" · ");
}

function renderSubtitleOffset() {
  const offset = state.subtitleOffset;
  $("sync-value").textContent = offset < 0 ? `提前 ${Math.abs(offset).toFixed(1)} 秒`
    : offset > 0 ? `延后 ${offset.toFixed(1)} 秒` : "原始时间";
  for (const id of ["sync-earlier", "sync-later", "sync-reset"]) $(id).disabled = !state.videoId;
}

async function adjustSubtitleOffset(delta, reset = false) {
  if (!state.videoId) return;
  const { videoId, tabId, site } = state;
  state.subtitleOffset = normalizeSubtitleOffset(reset ? 0 : state.subtitleOffset + delta);
  await chrome.storage.local.set({ [`subtitleOffset:${videoId}`]: state.subtitleOffset });
  if (state.videoId !== videoId || state.tabId !== tabId || state.site !== site) return;
  state.cues = shiftCueTimes(applyCueTimingEdits(workingCaptionCues(state.baseCues, state.addedCues), state.timingEdits), state.subtitleOffset);
  state.timedCues = state.cues.filter((cue) => Number.isFinite(cue.start))
    .sort((a, b) => a.start - b.start);
  state.currentCueId = null;
  renderSubtitleOffset();
  renderAll();
  scheduleOverlay();
  if (localMode) publishLocalResult();
}

function renderTrackSelect() {
  const select = $("track-select");
  select.replaceChildren();
  const all = state.site === "youtube" ? sortYouTubeTracks(state.tracks, state.captionPreference) : [...state.tracks];
  if (state.importedCues && !all.some(track => track.id === "local")) all.push({ id: "local", name: "已导入字幕", languageCode: "local", kind: "local" });
  if (!all.length) {
    const option = new Option("无可用字幕", "");
    select.add(option);
    select.disabled = true;
  } else {
    select.disabled = false;
    for (const track of all) {
      const suffix = track.kind === "asr" ? " · 自动生成" : "";
      select.add(new Option(`${track.name}${suffix}`, track.id));
    }
    select.value = state.trackId || all[0].id;
  }
  renderSegmentationControl();
  renderCaptionPreference();
}

function selectedTrack() {
  return state.tracks.find((track) => track.id === state.trackId) ?? (state.trackId === "local" && state.importedCues ? { id:"local", name:"导入字幕", languageCode:!state.importedIsCustom && likelyEnglish(state.importedCues) && state.importedCues.every(cue=>Number.isFinite(cue.start))?"en":"local" } : undefined);
}

function subtitleContext() {return {site:state.site,videoId:state.videoId,title:state.title};}
function withSavedTracks(tracks) {
  const merged=[...tracks];
  for(const entry of state.savedSubtitles.entries) if(!merged.some(track=>track.id===entry.track.id)) merged.push(entry.track);
  return merged;
}
function renderSavedSubtitles() {
  const section=$("saved-subtitles"),select=$("subtitle-version");
  section.hidden=localMode || !state.savedSubtitles.entries.length;
  select.replaceChildren();
  for(const entry of state.savedSubtitles.entries) {
    const name=`${entry.track.name || entry.track.languageCode}${entry.track.kind==='asr'?' · 自动生成':''}`;
    select.add(new Option(`${name} · ${new Date(entry.createdAt).toLocaleDateString()}`,entry.id));
  }
  select.value=state.savedSubtitleId || '';
  const busy=state.loading || state.running || state.googleRunning || deepseekBusy || !!deepseekAutoSubmit;
  select.disabled=busy;
  $("subtitle-version-delete").disabled=busy || !state.savedSubtitleId;
  $('subtitle-translations-delete').disabled=busy || !state.savedSubtitleId;
  $('subtitle-notes-delete').disabled=busy || !state.savedSubtitleId;
}

async function clearSavedSubtitleContent(part){
  if(captionEditingLocked()||!state.savedSubtitleId)return;
  const notes=part==='notes',label=notes?'备注':'译文';
  const retained=notes?'原文、修复、切分、译文和术语':'原文、修复、切分、备注和术语';
  if(!confirm(`仅删除此版本的${label}？${retained}保留。`))return;
  state.loading=true;renderSavedSubtitles();
  try{
    stopDeepseekAutoRead();++deepseekRevision;
    if(deepseekJob&&deepseekJob.task!=='segmentation'){
      await deepseekRequest('DEEPSEEK_RELEASE',{id:deepseekJob.id});deepseekJob=null;
    }
    await subtitleLibrary.clearContent(subtitleContext(),state.savedSubtitleId,part);
    await restoreTranslations();resetApiPreview();
    state.workflowReplyIntent=null;state.lastImport=null;
    if(notes)state.noteNotice='';else{state.polishNotice='';}
    $('manual-prompt').value='';$('manual-response').value='';
    renderAll();scheduleOverlay();toast(`${label}已删除，${retained}保留`);
  }catch(error){toast(error.message);}
  finally{state.loading=false;renderSavedSubtitles();}
}

function renderSegmentationControl() {
  const input = $("english-segmentation");
  const eligible = state.rawCues.length>0 && state.rawCues.every(cue=>Number.isFinite(cue.start)&&Number.isFinite(cue.end));
  input.checked = eligible && (state.settings?.englishSegmentationEnabled ?? false);
  input.disabled = !eligible;

}


function renderCaptionPreference() {
  const youtube = state.site === "youtube";
  const tools = $("youtube-video-tools"), sync = $("subtitle-sync-row"), diagnostics = $("ad-skip-diagnostic-row");
  tools.hidden = !youtube;
  if (youtube && sync.parentElement !== tools) tools.append(sync, diagnostics);
  else if (!youtube && sync.parentElement === tools) {
    $("caption-settings").insertBefore(sync, $("clear-speaker-markers").parentElement);
    $("auto-skip-row").append(diagnostics);
    tools.open = false;
  }
  $("caption-preference-row").hidden = state.site === "bilibili" || state.site === "kick";
  $("auto-skip-row").hidden = state.site !== "youtube";
  const preference = state.captionPreference;
  const matched = state.tracks.find(track => track.languageCode === preference?.languageCode);
  const name = matched?.name || preference?.languageCode || "尚未选择";
  const type = preference ? " · 官方优先" : "";
  $("caption-preference-label").textContent = `字幕语言偏好：${name}${type}`;
  $("caption-preference-reset").disabled = !preference;
}

function cueCacheKey() {
  if (!state.cues.length) return null;
  return translationCacheKey({
    videoId: state.videoId,
    sourceId: state.sourceId,
    cues: state.baseCues,
    settings: state.settings
  });
}

async function restoreTranslations() {
  const key = cueCacheKey();
  state.cacheKey = key;
  const data = key ? await readRecords(key) : {};
  if (state.cacheKey !== key) return;
  const saved = data[key];
  state.timingEdits = saved?.timingEdits || {};
  state.addedCues = saved?.addedCues || [];
  if (state.baseCues) {
    state.cues = shiftCueTimes(applyCueTimingEdits(workingCaptionCues(state.baseCues, state.addedCues), state.timingEdits), state.subtitleOffset);
    state.timedCues = state.cues.filter(cue => Number.isFinite(cue.start));
  }
  state.translationRecord = restoreTranslation(saved);
  loadTranslationRecord();
  state.savedCount = Object.keys(state.translations).length;
  renderAll();
  scheduleOverlay();
}

async function persistTranslations() {
  if (!state.cacheKey) return;
  const key = state.cacheKey;
  const translations = { ...state.translations };
  const activeVersion = state.translationRecord;
  state.translationOriginals = captureTranslationOrigins(activeVersion?.translations, translations, state.translationOriginals);
  const corrections = { ...state.corrections };
  state.mergedSplitBackups=validMergedSplitBackups(state.mergedSplitBackups,state.cues,translations,state.translationRanges);
  const batchSelection = state.manualPlanKey
    ? { planKey: state.manualPlanKey, indices: selectedManualBatchIndices(), currentIndex: state.manualBatchIndex }
    : state.restoredBatchSelection;
  const saved = { ...saveTranslation(state.translationRecord, { translations, translationRanges: state.translationRanges, ...(Object.keys(state.mergedSplitBackups).length||activeVersion?.mergedSplitBackups?{mergedSplitBackups:state.mergedSplitBackups}:{}), translationOriginals: { ...state.translationOriginals }, corrections, notes: { ...state.notes }, translationReferences: state.translationReferences, failed: [...state.failed],
    batchSelection, batchRequests: state.batchRequests, videoContext: currentVideoContext(), lastInvocation: normalizeTranslationInvocation(state.lastInvocation) }),
    addedCues: structuredClone(state.addedCues || []), timingEdits: { ...state.timingEdits }, sourceKey: state.sourceSnapshotKey, title: state.title, videoId: state.videoId,
    url: currentVideoContext().videoUrl, targetLanguage: state.settings.targetLanguage };
  try {
    if(state.savedSubtitleId) {
      const source=await readRecords(saved.sourceKey);
      if(key!==state.cacheKey)return;
      if(!source[saved.sourceKey])throw Object.assign(new Error('字幕版本已删除，请重新读取后再翻译'),{code:'STORAGE_WRITE'});
    }
    await saveRecord(key, saved);
  }
  catch (error) {
    if (key === state.cacheKey) { state.saveError = error.message; renderTranslationPanel(); }
    throw error;
  }
  if (key === state.cacheKey) {
    state.translationRecord = restoreTranslation(saved);
    state.saveError = "";
    state.savedCount = Object.keys(translations).length;
    renderTranslationPanel();
    if (localMode) publishLocalResult();
  }
}

function loadTranslationRecord() {
  state.saveError = "";
  const active = state.translationRecord;
  state.translations = { ...active.translations };
  state.translationRanges = { ...active.translationRanges };
  state.mergedSplitBackups = { ...active.mergedSplitBackups };
  state.translationOriginals = { ...active.translationOriginals };
  state.notes = { ...active.notes };
  state.translationReferences = String(active.translationReferences || "");
  state.corrections = { ...active.corrections };
  state.failed = [...(active.failed || [])];
  state.videoContext = normalizeVideoContext(active.videoContext);
  state.lastInvocation = normalizeTranslationInvocation(active.lastInvocation);
  state.restoredBatchSelection = active.batchSelection || null;
  state.batchRequests = structuredClone(active.batchRequests || {});
  state.savedCount = Object.keys(state.translations).length;
  state.manualPlanKey = null;
}

function currentVideoContext() {
  const videoUrl = state.site==="kick" ? "https://kick.com"+state.videoId.slice(5).split("#")[0] : state.site === "youtube" && state.videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(state.videoId)}`
    : state.site === "bilibili" && state.videoId ? `https://www.bilibili.com/video/${state.videoId.split(":")[1]}?p=${state.videoId.split(":p")[1] || 1}` : "";
  return normalizeVideoContext({ ...state.videoContext, videoTitle: state.title, videoUrl: state.site === "local" ? state.videoContext?.videoUrl : videoUrl, videoId: state.videoId,
    site: state.site, sourceLanguage: state.sourceLanguage, sourceName: state.sourceLanguage, targetLanguage: state.settings?.targetLanguage });
}

function withLocalProjectSettings(settings) {
  if (!localMode || !localProject) return settings;
  return { ...settings, style: localProject.style, displayMode:localProject.mode==="bilingual" && localProject.style.learningEnabled?"learning":localProject.mode, englishSegmentationEnabled:localProject.segmentationEnabled,
    targetLanguage: state.videoContext.targetLanguage || settings.targetLanguage };
}
function settingsWithVideoContext(settings) { return { ...settings, videoContext: currentVideoContext(), translationReferences: state.translationReferences, sourceCorrections: state.corrections }; }

async function rememberTranslationInvocation(provider, settings, count) {
  state.lastInvocation = makeTranslationInvocation(provider, settings, currentVideoContext(), count ?? state.cues.length);
  await persistTranslations();
}

function renderTranslationContext() {
  const context = currentVideoContext();
  $("video-context-info").textContent = [context.videoTitle, context.sourceLanguage ? `来源：${context.sourceLanguage}` : "", context.targetLanguage ? `目标：${context.targetLanguage}` : ""].filter(Boolean).join(" · ") || "读取视频后自动保存背景信息";
  const link = $("video-context-link"); link.hidden = !context.videoUrl; link.href = context.videoUrl;
  const background = $("video-context-background");
  if (document.activeElement !== background) background.value = context.background;
  background.disabled = !state.cacheKey || state.running;
  $("video-context-save").disabled = !state.cacheKey || state.running;
  $("last-invocation-summary").textContent = translationInvocationSummary(state.lastInvocation);
  const invocation = normalizeTranslationInvocation(state.lastInvocation);
  $("last-invocation-context").textContent = invocation ? [invocation.videoContext.videoTitle,
    invocation.sharedContext ? `通用背景：${invocation.sharedContext}` : "", invocation.videoContext.background ? `视频背景：${invocation.videoContext.background}` : ""].filter(Boolean).join("\n") : "";
}

function recordManualMarker(cacheKey, cues, batch, index, total) {
  return rememberManualBatch(state.batchRequests, cacheKey, cues, batch, index, total, (typeof localMode !== "undefined" && localMode) ? localProject.originalCues : state.baseCues);
}

function manualCacheKey() {
  return state.translationRecord.id === "default" ? state.cacheKey : `${state.cacheKey}:${state.translationRecord.id}`;
}


function displayTranslations() {
  const expanded = expandTranslationRanges(state.cues,state.translations,state.translationRanges);
  return Object.fromEntries(Object.entries(expanded).map(([id, text]) => [id, cleanTranslationDisplay(text, state.settings)]));
}

function translationContinuation(id) {
  let cache=translationContinuation.cache;
  if(cache?.cues!==state.cues||cache?.ranges!==state.translationRanges){
    if (!Object.keys(state.translationRanges || {}).length) {
      translationContinuation.cache = { cues:state.cues, ranges:state.translationRanges, ids:new Map() };
      return null;
    }
    const positions=new Map(state.cues.map((cue,index)=>[String(cue.id),index]));
    const ids=new Map();
    for(const [startId,endId] of Object.entries(state.translationRanges)){
      const first=positions.get(startId),last=positions.get(String(endId));
      if(first===undefined||last===undefined)continue;
      for(let index=first+1;index<=last;index++)ids.set(String(state.cues[index].id),startId);
    }
    cache={cues:state.cues,ranges:state.translationRanges,ids};
    translationContinuation.cache=cache;
  }
  return cache.ids.get(String(id))||null;
}

async function saveRecord(key, value) {
  await writeRecords({ [key]: value });
}

async function applyCueMode(savedSubtitle = null, {keepWebTask = false} = {}) {
  const loadVersion = state.loadVersion, videoId = state.videoId, trackId = state.trackId;
  const stale = () => loadVersion !== state.loadVersion || videoId !== state.videoId || trackId !== state.trackId;
  const track = selectedTrack();
  const smart = state.settings.englishSegmentationEnabled && state.rawCues.length>0 && state.rawCues.every(cue=>Number.isFinite(cue.start)&&Number.isFinite(cue.end));
  if(!localMode && track && track.id!=='local') {
    savedSubtitle ??= await subtitleLibrary.load(subtitleContext(),track,smart);
    if(stale())return false;
  }
  if (state.running&&!keepWebTask) cancelTranslation();
  state.cacheKey = null;
  if(!keepWebTask)resetApiPreview();
  state.selectedIds.clear();
  state.translations = {};
  state.translationRanges = {};
 state.mergedSplitBackups = {};
  state.notes = {};
  state.corrections = {};
  state.timingEdits = {};
  state.addedCues = [];
  state.savedCount = 0;
  state.failed = [];
  state.currentCueId = null;
  const baseCues=savedSubtitle?.snapshot.cues ?? (smart ? await analyzeLocalCues(state.rawCues,{...state.settings,segmentationLanguage:track?.languageCode}) : state.rawCues);
  if(stale())return false;
  state.wordPlan=savedSubtitle?.snapshot.wordPlan??null;
  state.baseCues = baseCues;
  state.sourceId = savedSubtitle?.snapshot.sourceId ?? (track ? (smart ? `${track.id}|smart` : track.id) : "local");
  state.savedSubtitleId=savedSubtitle?.entry.id || null;
  state.cues = shiftCueTimes(state.baseCues, state.subtitleOffset);
  state.timedCues = state.cues.filter((cue) => Number.isFinite(cue.start))
    .sort((a, b) => a.start - b.start);
  state.sourceLanguage = state.site==="kick" && track?.languageCode ? track.languageCode : track?.name ?? "导入字幕";
  const label = track?.kind === "asr" ? `${state.site === "kick" ? "Kick" : state.site === "bilibili" ? "B 站" : "YouTube"}自动生成` : track?.name ?? "已导入字幕";
  const manualLayout=state.sourceId.includes('|ai');
  const mode=manualLayout?' · 手动切分':smart?` · 字幕断句优化（原始 ${state.rawCues.length} 条）`:'';
  const timing = track && track.id !== "local" && state.captionFormat && state.site === "youtube";
  const quality = track?.id !== "local" && state.sourceQualityWarning ? " · 源字幕疑似含重复，建议核对" : "";
  const sourceWords = state.rawCues.reduce((count, cue) => count + (cue.text.match(/\S+/gu)?.length ?? 0), 0);
  const sentenceMarks = state.rawCues.reduce((count, cue) =>
    count + (cue.text.match(/[.!?。？！](?=\s|$)/gu)?.length ?? 0), 0);
  const sparsePunctuation = smart && sourceWords >= 50 && sentenceMarks < Math.max(2, sourceWords / 80)
    ? " · 原文几乎无句读，断句为本地估计" : "";
  const cleanedCount = state.rawCues.filter(cue => cleanSubtitleDisplay(cue.text, state.settings).trim()).length;
  const boundaryCount = smart ? sentenceBoundaryViolations(state.baseCues).length : 0;
  const boundaryWarning = boundaryCount ? ` · 检测到 ${boundaryCount} 处句末未断开${savedSubtitle ? "，此为保存布局，请在字幕版本中删除后重新读取" : "，请导出断句诊断"}` : "";
  const sourceMode = manualLayout?"已保存手动切分":`${track?.id === "local" ? "导入字幕" : track?.kind === "asr" ? "自动生成字幕" : state.site !== "youtube" || track?.kind === "manual" ? "官方／人工字幕" : "字幕轨"} · ${smart ? "断句优化已开启" : "断句优化已关闭"}`;
  const counts = `${sourceMode} · 原始 ${state.rawCues.length} 条${cleanedCount !== state.rawCues.length ? ` · 去注释后 ${cleanedCount} 条` : ""}${smart||manualLayout ? ` → ${state.cues.length} 条` : ""}${!manualLayout && smart && savedSubtitle?.snapshot.analysis !== SEGMENTATION_ENGINE && savedSubtitle ? " · 已保留旧版断句，可在「处理」中应用本地切分" : ""}`;
  const timingDetail = timing ? ` ${state.captionFormat.toUpperCase()}：${state.rawCues.length} 条原始片段中，${state.wordTimingCount} 条带分段时间信息，其余仅有片段起止时间；不代表漏字幕。` : "";
  const sourceDetail = `${label}${mode}。${timingDetail}${quality}${sparsePunctuation}${boundaryWarning}${savedSubtitle ? ` · 保存布局：${savedSubtitle.snapshot.analysis || "未记录引擎"}` : ""}`;
  const compactSource = state.site === "youtube";
  setTrackHint(compactSource ? youtubeSourceSummary(track, state.rawCues.length) : counts,
    compactSource ? `${counts}。 ${sourceDetail}` : sourceDetail, true);
  renderSegmentationControl();
  const snapshot = savedSubtitle ? {key:savedSubtitle.sourceKey,value:savedSubtitle.snapshot} : makeSourceSnapshot({ videoId: state.videoId, sourceId: state.sourceId,
    rawCues: state.rawCues, cues: state.baseCues, title: state.title, site: state.site });
  state.sourceSnapshotKey = snapshot.key;
  const storedSource = await readRecords(snapshot.key);
  if (stale()) return;
  state.cuttingProgress=storedSource[snapshot.key]?.cuttingProgress;
  if (!storedSource[snapshot.key]) await saveRecord(snapshot.key, snapshot.value);
  if (stale()) return;
  if(!localMode && state.site && state.videoId)state.savedSubtitles=await subtitleLibrary.list(subtitleContext());
  if(stale())return false;
  renderSavedSubtitles();
  await restoreTranslations();
  return !stale();
}

async function selectTrack(trackId) {
  const version = ++state.loadVersion;
  const context = subtitleContext();
  const previousTrackId=state.trackId;
  if (state.running) cancelTranslation();
  if (trackId === "local") {
    state.trackId=trackId;
    state.rawCues=state.importedCues ?? [];
    await applyCueMode();
    return;
  }
  const track = state.tracks.find(item => item.id === trackId);
  if (!track) return;
  const retainedDetail = state.site === "youtube" && state.cues.length ? state.captionSummaryDetail || "" : "";
  setTrackHint("正在读取字幕…", retainedDetail);
  try {
    const smart=state.settings.englishSegmentationEnabled;
    const saved = await subtitleLibrary.load(context,track,smart,async()=>{
      if(context.site==='kick'){
        if(!track.cues?.length)throw new Error('请开启 Kick CC 后刷新字幕');
        return {cues:normalizeRollingCues(track.cues),format:'vtt'};
      }
      if(context.site==='bilibili') return {cues:await fetchBilibiliTrack(track),format:'bilibili'};
      if(!track.baseUrl)throw new Error('字幕地址暂不可用，请稍后刷新');
      const payload=await fetchCaptionTrack(track.baseUrl);
      const selected=chooseCaptionSource(payload.formats,track.kind);
      return {cues:selected.cues,format:selected.format,qualityWarning:selected.penalty>=.35};
    });
    if(version!==state.loadVersion || context.videoId!==state.videoId || context.site!==state.site)return;
    state.trackId=trackId;
    state.rawCues=saved.snapshot.rawCues;
    state.captionFormat=saved.entry.format;
    state.sourceQualityWarning=saved.entry.qualityWarning;
    state.wordTimingCount=state.rawCues.filter(c=>Array.isArray(c.wordSpans)).length;
    if(saved.snapshot.title)state.title=saved.snapshot.title;
    const applied = await applyCueMode(saved);
    if (applied === false || version !== state.loadVersion || context.videoId !== state.videoId || context.site !== state.site) return false;
    renderTrackSelect();
    return true;
  } catch(error) {
    if(version!==state.loadVersion)return;
    state.trackId=previousTrackId;
    const retained = state.cues.length > 0;
    const failed = `${error.message || error}${retained ? "；当前字幕已保留" : ""}`;
    setTrackHint(context.site === "youtube" ? `读取失败：${failed}` : failed,
      context.site === "youtube" && retained ? retainedDetail : "");
    renderTrackSelect();renderAll();
  }
}

async function selectTrackFromMenu(trackId) {
  state.trackSelectionExplicit = true;
  const track = state.site === "youtube" && state.tracks.find(item => item.id === trackId);
  const loading = selectTrack(trackId);
  const version = state.loadVersion;
  const selected = await loading;
  if (version !== state.loadVersion) return;
  if (selected && track?.languageCode && state.site === "youtube" && state.trackId === trackId) {
    state.captionPreference = { languageCode: track.languageCode };
    renderCaptionPreference();
    await chrome.storage.local.set({ youtubeCaptionPreference: state.captionPreference });
  }
  if (version === state.loadVersion) renderTrackSelect();
}

let kickReplay;
function setupKickReplay(context) {
  const videoId=context?.videoId;
  const match=/^kick:(\/[\w-]+\/videos\/[\w-]+)$/.exec(videoId);
  $("kick-replay").hidden=!match;
  if(match && kickReplay?.videoId===videoId){
    if(context.master)kickReplay.master=context.master;
    return;
  }
  kickReplay?.controller?.abort();
  kickReplay=null;
  if(!match)return;
  kickReplay={videoId,path:match[1],master:context.master,cache:new Map(),tracks:[]};
  const select=$("kick-language");
  select.replaceChildren(new Option("英语（默认）","en"),new Option("更多语言…","more"));
  select.disabled=false;
  $("kick-read").disabled=false;
  $("kick-read").textContent="读取回放并断句";
  $("kick-progress").textContent="";
}

async function discoverKickReplay(job,signal){
  let master=job.master;
  if(!master){
    const response=await fetch("https://kick.com"+job.path,{credentials:"omit",signal});
    const html=await response.text();
    master=html.match(/<meta[^>]+property="og:video"[^>]+content="([^"]+)"/i)?.[1];
  }
  if(!master)throw new Error("没有找到回放地址");
  const tracks=await replayTracks(master,signal);
  if(!tracks.length)throw new Error("暂无回放 CC，可使用播放器字幕");
  return tracks;
}

async function readKickReplay(languagesOnly=false){
  const job=kickReplay;
  if(!job)return;
  if(job.reading){job.controller.abort();return;}
  const select=$("kick-language"),button=$("kick-read"),status=$("kick-progress");
  job.reading=true;
  job.controller=new AbortController();
  const {signal}=job.controller;
  const current=()=>kickReplay===job && job.videoId===state.videoId;
  select.disabled=true;
  button.textContent="停止";
  status.textContent="正在读取字幕清单…";
  try{
    if(!job.tracks.length){
      job.tracks=await discoverKickReplay(job,signal);
      if(!current())return;
      select.replaceChildren(...job.tracks.map(track=>new Option(track.name,track.languageCode)));
      select.selectedIndex=Math.max(0,job.tracks.findIndex(t=>t.languageCode==='en'));
      if(languagesOnly){status.textContent="请选择回放字幕语言。";return;}
    }
    const track=job.tracks[select.selectedIndex];
    if(job.language!==track.languageCode)job.cache.clear();
    job.language=track.languageCode;
    const {rows}=await readReplay(track,{signal,cache:job.cache,progress:(n,total)=>{
      if(current())status.textContent="回放 CC · "+n+" / "+total+" 段";
    }});
    if(!current())return;
    if(!rows.length)throw new Error("该语言尚无字幕");
    button.disabled=true;
    status.textContent="正在整理滚动字幕…";
    const cues=normalizeRollingCues(rows);
    if(!cues.length)throw new Error("没有可用的回放字幕");
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(cues)));
    const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
    if(!current()||signal.aborted)return;
    const id="replay-"+track.languageCode+"-"+hash;
    const name="Kick 回放 · "+track.name+" · 至 "+formatClock(cues.at(-1).end);
    const item={id,name,languageCode:track.languageCode,kind:"asr",cues};
    state.tracks=[item,...state.tracks.filter(t=>t.id!==id)];
    const wasSmart=state.settings.englishSegmentationEnabled;
    state.settings.englishSegmentationEnabled=true;
    await selectTrack(id);
    if(!current())return;
    if(state.trackId!==id){
      state.settings.englishSegmentationEnabled=wasSmart;
      status.textContent="未切换字幕，请查看来源提示。";
      return;
    }
    delete item.cues;
    status.textContent=name+"，原有版本已保留。";
    if(!wasSmart)await patchUsageSettings({englishSegmentationEnabled:true},"kick");
  }catch(error){
    if(current())status.textContent=signal.aborted?"已停止，再次读取可续传。":error.message;
  }finally{
    job.reading=false;
    if(kickReplay===job){
      if(!job.tracks.length)select.selectedIndex=0;
      select.disabled=false;
      button.disabled=false;
      button.textContent="读取回放并断句";
    }
  }
}

async function loadCurrentVideo(force = false) {
  if (state.loading) {
    if (force) state.refreshRequested = true;
    return;
  }
  state.loading = true;
  $("refresh-button").disabled = true;
  try {
  const tab = await currentVideoTab();
  if (!tab) return; // A transient tab lookup failure is not navigation.
  const context = /^https:\/\/(?:www\.)?kick\.com\//i.test(tab.url) ? await chrome.tabs.sendMessage(tab.id,{type:"KICK_CONTEXT"}) : videoContextFromUrl(tab?.url);
  const videoId = context?.videoId;
  if (context?.site==="kick" || state.site==="kick") setupKickReplay(context);
  if (!videoId) {
    if (state.videoId) cancelTranslation();
    if (state.tabId) chrome.tabs.sendMessage(state.tabId, { type: "SET_OVERLAY", enabled: false }).catch(() => {});
    state.videoContext = {}; state.lastInvocation = null;
    state.tabId = null;
    state.site = null;
    state.videoId = null;
    $("youtube-playback").hidden = true;
    renderCaptionPreference();
    state.savedSubtitles={entries:[],activeId:null};state.savedSubtitleId=null;
    state.cues = [];
        state.subtitleOffset = 0;
    renderSubtitleOffset();
    resetVideoCuesAndTranslations();
    renderAll();
    return;
  }
  const siteChanged = state.site !== context.site;
  if(siteChanged) {stopDeepseekAutoRead();deepseekRevision++;deepseekAutoSubmit=null;googleRevision++;state.googleRunning=false;}
  const videoChanged = state.tabId !== tab.id || state.videoId !== videoId || siteChanged;
  if (videoChanged) {
    $("youtube-playback").hidden = true;
    ++state.loadVersion;
    state.savedSubtitles={entries:[],activeId:null};state.savedSubtitleId=null;
    state.trackSelectionExplicit = false;
    state.inspectionAttempts = 0;
    if (state.tabId && state.tabId !== tab.id) chrome.tabs.sendMessage(state.tabId, { type: "SET_OVERLAY", enabled: false }).catch(() => {});
  }
  if (!force && state.tabId === tab.id && state.videoId === videoId) {
    if (!state.tracks.length && state.inspectionAttempts < 4) force = true;
    else return;
  }
  const previousTrackId = videoChanged ? null : state.trackId;
  if (videoChanged && state.running) cancelTranslation();
  state.tabId = tab.id;
  state.site = context.site;
  if(siteChanged) {
    state.settings=await loadSettings(state.site);
    state.panelPreferences=await loadPanelPreferences(state.site);
    restoreOverlayPreference();restorePanelControls();fillStyleControls();fillMemoryControls();
    await restoreWebChatPreference();
    
  }
  state.videoId = videoId;
  if (siteChanged) renderCaptionPreference();
  state.title = tab.title || (state.site === "kick" ? "Kick 视频" : state.site === "bilibili" ? "B 站视频" : "YouTube 视频");
  if (videoChanged) {
    const savedOffset = await chrome.storage.local.get(`subtitleOffset:${videoId}`);
    state.subtitleOffset = normalizeSubtitleOffset(savedOffset[`subtitleOffset:${videoId}`]);
    renderSubtitleOffset();
    state.tracks = [];
        state.trackId = null;
    state.selectedIds.clear();
    resetVideoCuesAndTranslations();
    $("site-mark").title = state.site === "kick" ? "Kick" : state.site === "bilibili" ? "B 站" : "YouTube";
    $("site-mark").setAttribute("aria-label", $("site-mark").title);
    $("track-label").textContent = "字幕来源";
    $("refresh-button").title = state.site==="kick"?"读取目前已加载的 Kick CC，保留旧版本":"读取已保存字幕；重新获取前请在字幕版本中删除此版";
    if (siteChanged) {
      state.view = state.settings.displayMode || (state.site === "bilibili" ? "original" : "bilingual");
      document.querySelectorAll("[data-view]").forEach((button) =>
        button.classList.toggle("selected", button.dataset.view === (state.view === "learning" ? "bilingual" : state.view)));
      activateTab(state.panelPreferences.activeTabs[state.site] || (state.site === "bilibili" ? "export" : "captions"));
    }
    resetApiPreview();
    scheduleOverlay();
    renderAll();
  }
  $("video-title").textContent = state.title;
  $("video-title").title = state.title;
  setTrackHint(videoChanged ? "正在检查字幕…" : `正在刷新 ${state.site === "kick" ? "Kick" : state.site === "bilibili" ? "B 站" : "YouTube"} 字幕…`);
  state.savedSubtitles=await subtitleLibrary.list(subtitleContext());
  const savedEntry=state.savedSubtitles.entries.find(entry=>entry.id===state.savedSubtitles.activeId) || state.savedSubtitles.entries[0];
  if(savedEntry && !(state.site==="kick" && force && !previousTrackId?.startsWith("replay-"))) {
    state.tracks=withSavedTracks(state.tracks);
    await selectTrack(state.tracks.some(track=>track.id===previousTrackId)?previousTrackId:savedEntry.track.id);
    renderTrackSelect();
  }
  renderSavedSubtitles();
  try {
    const info = state.site==="kick" ? await messageToVideo("KICK_TRACKS") : await executeOnPage(state.site === "bilibili" ? inspectBilibiliPage : inspectYouTubePage);
    if (!info) throw new Error("当前页面没有可识别的视频");
    if (info.videoId !== state.videoId) return;
    state.title = info.title || state.title;
    $("video-title").textContent = state.title;
  $("video-title").title = state.title;
    state.tracks = withSavedTracks(info.tracks);
    state.currentLanguage = info.currentLanguage || "";
    state.inspectionAttempts = info.tracks.length ? 4 : state.inspectionAttempts + 1;
    const saved = await readRecords(`import:${state.videoId}`);
    state.importedCues = saved[`import:${state.videoId}`]?.cues ?? null;
    state.importedIsCustom = saved[`import:${state.videoId}`]?.custom === true;
    const previous = previousTrackId === "local" && state.importedCues
      ? { id: "local" } : state.tracks.find((track) => track.id === (state.savedSubtitleId?state.trackId:previousTrackId));
    const freshKick=state.site==="kick" && !previousTrackId?.startsWith("replay-") && force && info.tracks.length && previousTrackId!=="local";
    const preferred = freshKick ? info.tracks.find(t=>t.languageCode===previous?.languageCode)||info.tracks[0] : state.site === "youtube"
      ? chooseYouTubeTrack(state.tracks, state.captionPreference,
        state.savedSubtitleId || state.trackSelectionExplicit || !state.captionPreference ? previous?.id : null)
      : previous || state.tracks.find(track => track.languageCode === info.currentLanguage) || state.tracks[0];
    state.trackId = previous?.id === "local" ? "local" : preferred?.id || (state.importedCues ? "local" : null);
    renderTrackSelect();
    if (state.trackId && (freshKick || !state.savedSubtitleId)) await selectTrack(state.trackId);
    else if(!state.cues.length) {
      setTrackHint(state.site==="kick" ? "未读到字幕轨，请开启 Kick CC 后刷新，或导入字幕" : info.loginRequired
        ? "当前字幕可能需要登录 B 站；请登录后刷新，或导入 SRT"
        : "当前视频没有可读取的字幕；可以导入 SRT");
      renderAll();
    }
  } catch (error) {
    state.inspectionAttempts += 1;
    if(!state.cues.length)setTrackHint(`读取失败：${error.message || String(error)}`);
    renderTrackSelect();
    renderAll();
  }
  } finally {
    state.loading = false;
    renderSavedSubtitles();
    $("refresh-button").disabled = false;
    if (state.refreshRequested) {
      state.refreshRequested = false;
      loadCurrentVideo(true).catch((error) => toast(error.message || String(error)));
    }
  }
}

async function syncCaptionTracks() {
  if (!state.videoId || !state.tabId || state.loading || state.site !== "youtube") return;
  let info;
  try { info = await executeOnPage(inspectYouTubePage); }
  catch { return; }
  if (!info || info.videoId !== state.videoId || state.loading || state.site !== "youtube") return;
  if (info.title && info.title !== state.title) {
    state.title = info.title;
    $("video-title").textContent = info.title;
    $("video-title").title = info.title;
  }
  const oldIds = state.tracks.map((track) => track.id).join("\u0000");
  const available=withSavedTracks(info.tracks);
  const newIds = available.map((track) => track.id).join("\u0000");
  if (oldIds !== newIds && info.tracks.length) {
    const previousTrackId = state.trackId;
    state.tracks = available;
    state.currentLanguage = info.currentLanguage || "";
    if (state.trackId === "local" && state.importedCues) {
      renderTrackSelect();
      return;
    }
    const selected = chooseYouTubeTrack(available, state.captionPreference,
      state.savedSubtitleId || state.trackSelectionExplicit || !state.captionPreference ? state.trackId : null);
    if (selected.id !== previousTrackId || !state.cues.length) await selectTrack(selected.id);
    else renderTrackSelect();
    return;
  }
  const refreshed = info.tracks.find(track => track.id === state.trackId);
  const previous = selectedTrack();
  if (refreshed && previous && refreshed.baseUrl !== previous.baseUrl) {
    state.tracks = available;
    if (!state.cues.length && !state.running) await selectTrack(refreshed.id);
  }
  state.currentLanguage = info.currentLanguage || "";
}

function findActiveCue(time) {
  return window.__vcOverlayRenderer.activeCue(state.timedCues, time);
}

function scrollToActiveCue() {
  if (!state.autoScroll || state.activeTab !== "captions" || !state.currentCueId) return;
  const list = $("caption-list");
  const row = list.querySelector(`[data-id="${state.currentCueId}"]`);
  centerSubtitleRow(list, row);
}

function renderYoutubePlaybackProgress(video) {
  const line = $("youtube-playback"), progress = $("youtube-playback-progress"), clock = $("youtube-playback-clock");
  const current = Math.max(0, Math.floor(video.time));
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  const time = duration ? Math.min(current, duration) : current;
  const text = duration ? `${formatClock(time)} / ${formatClock(duration)}` : formatClock(time);
  if (duration && progress.max !== duration) progress.max = duration;
  if (duration && progress.value !== time) progress.value = time;
  if (progress.hidden !== !duration) progress.hidden = !duration;
  if (clock.textContent !== text) clock.textContent = text;
  if (line.hidden) line.hidden = false;
}

async function syncVideoTime() {
  const needsYoutubePlayback = state.site === "youtube" && state.activeTab === "captions";
  if (videoSyncBusy || !state.videoId || (!state.cues.length && state.activeTab !== "style" && !needsYoutubePlayback)) return;
  videoSyncBusy = true;
  try {
    const { site, tabId, videoId, trackId, loadVersion, timedCues } = state;
    const video = await messageToVideo("GET_VIDEO_STATE");
    if (!video || video.videoId !== state.videoId) return;
    // A reply for the previous YouTube tab, track, or layout must not set
    // focus on the new list, even if its cue IDs and video ID are identical.
    if ((site === "youtube" || state.site === "youtube") &&
      (site !== state.site || tabId !== state.tabId || videoId !== state.videoId ||
        trackId !== state.trackId || loadVersion !== state.loadVersion || timedCues !== state.timedCues)) return;
    if (state.site === "youtube" && video.adSkip) {
      const skip = video.adSkip;
      const label = !skip.enabled ? "未启用" : skip.buttonFound ? `找到 Skip · 点击 ${skip.clicks} 次 · 快进 ${skip.seeks} 次` : video.adShowing ? "广告中 · 未找到可用 Skip" : "等待广告";
      const text = `广告状态：${label}`;
      if ($("ad-skip-status").textContent !== text) $("ad-skip-status").textContent = text;
    }
    if (video.adShowing) {
      if (state.site !== "youtube") state.adWasShowing = true;
      return;
    }
    const resumedFromAd = state.adWasShowing;
    state.adWasShowing = false;
    if (state.previewWidth !== video.previewWidth || state.previewHeight !== video.previewHeight) {
      state.previewWidth = video.previewWidth; state.previewHeight = video.previewHeight;
      if (state.activeTab === "style") renderStyleSample();
    }
    if (state.site === "youtube" && (!Number.isFinite(video.time) || video.seeking)) return;
    if (state.site === "youtube" && state.activeTab === "captions" && Object.hasOwn(video, "duration")) renderYoutubePlaybackProgress(video);
    state.learningTime = video.time;
    state.learningRate = video.playbackRate || 1;
    if (state.activeTab === "captions" && (state.view === "learning" || state.settings.style.ktvEnabled)) updateLearningList();
    const cue = findActiveCue(video.time);
    // List focus is separate from playback, learning effects and the overlay.
    // Keep the row in place through a gap, but do not replay or extend its text.
    if (state.site === "youtube" && (!cue || cue.inTranslationGap)) return;
    const id = cue?.id ?? null;
    if (id === state.currentCueId) {
      if (resumedFromAd) scrollToActiveCue();
      return;
    }
    const list = $("caption-list");
    const row = id ? list.querySelector(`[data-id="${id}"]`) : null;
    // Subtitle cleanup and search can hide the timestamped cue from the list.
    // A cue with no row must not replace the last visible YouTube row.
    if (state.site === "youtube" && !row) return;
    const previous = state.currentCueId;
    state.currentCueId = id;
    if (previous) list.querySelector(`[data-id="${previous}"]`)?.classList.remove("active");
    row?.classList.add("active");
    if (row) scrollToActiveCue();
  } finally {
    videoSyncBusy = false;
  }
}

function updateLearningList() {
  if (state.view !== "learning" && !state.settings.style.ktvEnabled) return;
  const learning = state.view === "learning";
  const list = $("caption-list");
  let cache = list.__vcPlayback;
  const initial = !cache || cache.cues !== state.timedCues;
  if (initial) {
    const needsTranslations = learning || (state.view === "translation" && Object.keys(state.translationRanges || {}).length);
    cache = list.__vcPlayback = {
      cues: state.timedCues,
      rows: new Map(Array.from(list.querySelectorAll("[data-id]"), row => [row.dataset.id, row])),
      cueMap: new Map(state.timedCues.map(cue => [String(cue.id), cue])),
      corrected: learning ? state.timedCues.map(correctedCue) : null,
      translations: needsTranslations ? displayTranslations() : null,
      previous: new Set()
    };
  }
  const {cueMap, translations:rangeTranslations} = cache;
  const visible = learning && window.__vcLearningMode.visibleTranslation(cache.corrected, rangeTranslations, state.learningTime, state.learningRate, state.settings.style);
  const affected = cache.previous;
  cache.previous = new Set();
  if (visible) {
    const id = String(visible.cue.id);
    affected.add(id); cache.previous.add(id);
  }
  if (!initial && state.settings.style.ktvEnabled) {
    const cue = findActiveCue(state.learningTime);
    if (cue) affected.add(String(cue.id));
  }
  for (const row of initial ? cache.rows.values() : Array.from(affected, id => cache.rows.get(id))) {
    if (!row) continue;
    const translation = row.querySelector(".caption-translation");
    if (translation) {
      const visibility = !learning || (visible && String(visible.cue.id) === row.dataset.id) ? "visible" : "hidden";
      if (translation.style.visibility !== visibility) translation.style.visibility = visibility;
    }
    const original = row.querySelector(".caption-original") || (!learning ? translation : null);
    const cue = cueMap.get(row.dataset.id);
    if (!original || !cue) continue;
    const active = state.settings.style.ktvEnabled && state.learningTime >= cue.start && state.learningTime < cue.end;
    if (active) cache.previous.add(row.dataset.id);
    if (!active && !original.dataset.learningWords) continue;
    // Only the active row and the row losing its highlight need text work.
    // Rebuilding the full translation map per row made each tick quadratic.
    const text = state.view === "translation" ? rangeTranslations?.[cue.id] ?? cleanTranslationDisplay(state.translations[cue.id], state.settings) ?? "" : correctedCue(cue).text;
    if (active) {
      if (!original.dataset.learningWords) {
        const timeline = window.__vcLearningMode.wordTimeline({ ...cue, text });
        let cursor = 0;
        const spans = timeline.map(word => {
          const span = document.createElement("span");
          span.textContent = text.slice(cursor, word.index) + word.text;
          cursor = word.index + word.text.length;
          span.dataset.start = word.start; span.dataset.end = word.end; return span;
        });
        if (spans.length && cursor < text.length) spans.at(-1).textContent += text.slice(cursor);
        original.replaceChildren(...spans);
        original.dataset.learningWords = "1";
      }
      for (const span of original.children) window.__vcLearningMode.paintWord(span, Number(span.dataset.start), Number(span.dataset.end), state.learningTime, state.settings.style);
    } else if (original.dataset.learningWords) {
      original.textContent = text;
      delete original.dataset.learningWords;
    }
  }
}

async function changeDisplayMode(view) {
  state.view = view === "bilingual" && state.settings.style.learningEnabled ? "learning" : view;
  state.settings.displayMode = state.view;
  $("ktv-enabled").checked = state.settings.style.ktvEnabled;
  $("learning-toggle").hidden = !["bilingual", "learning"].includes(state.view);
  $("learning-enabled").checked = Boolean(state.settings.style.learningEnabled);
  syncLearningOptions();
  const selected = state.view === "learning" ? "bilingual" : state.view;
  document.querySelectorAll("[data-view]").forEach(button => button.classList.toggle("selected", button.dataset.view === selected));
  renderList(); scheduleOverlay();
  await persistSettings();
}

function syncLearningOptions() {
  const style = state.settings.style;
  $("learning-options").hidden = !style.learningEnabled || !["bilingual", "learning"].includes(state.view);
  $("learning-delayed-fields").hidden = style.learningVariant !== "delayed";
}

function correctedCue(cue) {
  const text = state.corrections[cue.id] ?? cue.text;
  const result = { ...cue, text: cleanSubtitleDisplay(text, state.settings) };
  if (result.text !== cue.text) {
    const spans=correctedWordSpans(cue,result.text);
    if(spans)result.wordSpans=spans;else delete result.wordSpans;
  }
  return result;
}

let captionEditSession = null;
function captionEditingLocked() {
  return state.running || state.googleRunning || deepseekBusy || !!deepseekAutoSubmit;
}

function openCaptionEditor(id) {
  if (captionEditingLocked()) return toast("请先停止翻译，再编辑字幕");
  const cue = workingCaptionCues(state.baseCues, state.addedCues).find(cue => cue.id === id);
  if (!cue) return;
  const timing = state.timingEdits[id] || cue;
  captionEditSession = { id, cacheKey: state.cacheKey, versionId: state.translationRecord.id, baseCues: state.baseCues,
    hadTranslation: Object.hasOwn(state.translations, id) };
  $("cue-edit-restore").hidden = false;
  $("cue-edit-restore-merged").hidden = !mergedSplitBackupFor(id);
  $("cue-editor-title").textContent = `编辑第 ${id} 条字幕`;
  $("cue-edit-original").value = state.corrections[id] ?? cue.text;
  $("cue-edit-translation").value = state.translations[id] ?? "";
  $("cue-edit-note").value = state.notes?.[id] || "";
  $("cue-edit-start").value = formatEditorTime(timing.start);
  $("cue-edit-end").value = formatEditorTime(timing.end);
  $("cue-edit-error").textContent = "";
  $("cue-edit-save").disabled = false;
  captionEditSession.fields = cueEditorFields();
  $("cue-edit-dialog").showModal();
}

async function openNewCaptionEditor() {
  if (captionEditingLocked() || state.loading) return toast("请先等待读取完成或停止翻译，再添加字幕");
  try {
    const baseCues = state.baseCues, cacheKey = state.cacheKey, videoId = state.videoId;
    const video = await messageToVideo("GET_VIDEO_STATE");
    if (baseCues !== state.baseCues || cacheKey !== state.cacheKey || videoId !== state.videoId) return;
    if (!video || !Number.isFinite(video.time)) throw new Error("请先打开视频");
    if (video.adShowing) throw new Error("请等广告结束后添加字幕");
    const start = Math.max(0, video.time - state.subtitleOffset);
    const cues = workingCaptionCues(state.baseCues, state.addedCues);
    const next = cues.find(cue => cue.start > start);
    const durationEnd = Number.isFinite(video.duration) && video.duration > video.time ? video.duration - state.subtitleOffset : Infinity;
    const end = Math.min(start + 3, next?.start ?? Infinity, durationEnd);
    const cue = newCaptionCue(cues, start, end, "");
    captionEditSession = {id:cue.id, cue, adding:true, cacheKey, baseCues, versionId:state.translationRecord.id, hadTranslation:false};
    $("cue-editor-title").textContent = "在播放位置添加字幕";
    $("cue-edit-restore").hidden = true;
    $("cue-edit-restore-merged").hidden = true;
    for (const id of ["cue-edit-original", "cue-edit-translation", "cue-edit-note"]) $(id).value = "";
    $("cue-edit-start").value = formatEditorTime(start);
    $("cue-edit-end").value = formatEditorTime(end);
    $("cue-edit-error").textContent = "";
    $("cue-edit-save").disabled = false;
    $("cue-edit-dialog").showModal();
    $("cue-edit-original").focus();
  } catch (error) { toast(error.message || String(error)); }
}

function restoreCaptionEditorSource() {
  if (!captionEditSession) return;
  const originals = localMode ? localProject.originalCues : workingCaptionCues(state.baseCues, state.addedCues);
  const cue = originals.find(cue => cue.id === captionEditSession.id);
  if (!cue) return;
  $("cue-edit-original").value = cue.text;
  $("cue-edit-start").value = formatEditorTime(cue.start);
  $("cue-edit-end").value = formatEditorTime(cue.end);
}

function cueEditorFields(){
  return ["original","translation","note","start","end"].map(key=>$("cue-edit-"+key).value);
}

function mergedSplitBackupFor(id){
  if(localMode||state.site!=="youtube")return null;
  const valid=validMergedSplitBackups(state.mergedSplitBackups,state.cues,state.translations,state.translationRanges);
  return Object.values(valid).find(group=>group.ids.includes(id))||null;
}

async function restoreCaptionEditorMerge(){
  const session=captionEditSession;
  if(!session||captionEditingLocked()||session.cacheKey!==state.cacheKey||session.versionId!==state.translationRecord.id||session.baseCues!==state.baseCues)return;
  const group=mergedSplitBackupFor(session.id);
  if(!group)return;
  if(cueEditorFields().some((value,i)=>value!==session.fields?.[i])){
    $("cue-edit-error").textContent="请先保存或取消编辑，再恢复整段译文。";
    return;
  }
  const [head,...tail]=group.ids, last=tail.at(-1);
  const previous={translations:state.translations,translationRanges:state.translationRanges,mergedSplitBackups:state.mergedSplitBackups};
  state.translations={...state.translations,[head]:group.text,...Object.fromEntries(tail.map(id=>[id,""]))};
  state.translationRanges={...state.translationRanges,[head]:last};
  state.mergedSplitBackups={...state.mergedSplitBackups};
  delete state.mergedSplitBackups[head];
  const button=$("cue-edit-restore-merged");
  button.disabled=true;
  try {
    await persistTranslations();
    if(captionEditSession!==session||session.cacheKey!==state.cacheKey)return;
    $("cue-edit-dialog").close();
    renderAll();scheduleOverlay();
    toast("已恢复整段译文，原字幕时间轴不变");
  } catch(error){
    if(session.cacheKey!==state.cacheKey)return;
    Object.assign(state,previous);
    $("cue-edit-error").textContent=error.message||String(error);
  } finally {button.disabled=false;}
}

async function saveCaptionEditor() {
  const session = captionEditSession;
  if (!session) return;
  const adding = session.adding;
  try {
    if (captionEditingLocked()) throw new Error("请先停止翻译，再保存编辑");
    if (session.cacheKey !== state.cacheKey || session.versionId !== state.translationRecord.id || session.baseCues !== state.baseCues) throw new Error("字幕或版本已切换，请关闭后重新编辑");
    const start = $("cue-edit-start").value.trim(), end = $("cue-edit-end").value.trim();
    if (!!start !== !!end) throw new Error("请同时填写开始和结束时间；没有时间轴时两项都留空");
    const translation = $("cue-edit-translation").value;
    const note = $("cue-edit-note").value.trim();
    const timing = session.adding ? session.cue : state.timingEdits[session.id] || workingCaptionCues(state.baseCues, state.addedCues).find(cue => cue.id === session.id);
    const changes = { text: $("cue-edit-original").value,
      start: start === formatEditorTime(timing.start) ? timing.start : parseEditorTime(start),
      end: end === formatEditorTime(timing.end) ? timing.end : parseEditorTime(end) };
    if (session.adding) {
      if (!start || !end) throw new Error("新增字幕需要开始和结束时间");
      if (!changes.text.trim() && !translation.trim() && !note) throw new Error("请填写原文、译文或备注中的任意一项");
      const cue = newCaptionCue([], changes.start, changes.end, changes.text);
      cue.id = session.id;
      if (!state.baseCues.length && !localMode) {
        const videoId = state.videoId;
        await saveRecord(`import:${videoId}`, {cues:[cue],custom:true,title:state.title,videoId,updatedAt:Date.now()});
        if (videoId !== state.videoId || session.baseCues !== state.baseCues || session.versionId !== state.translationRecord.id) throw new Error("字幕或版本已切换，请关闭后重新添加");
        state.importedCues = [cue];
        state.importedIsCustom = true;
        await selectTrack("local");
        if (videoId !== state.videoId || state.trackId !== "local") throw new Error("视频或字幕来源已切换，请关闭后重新添加");
        session.baseCues = state.baseCues; session.cacheKey = state.cacheKey;
        session.versionId = state.translationRecord.id; session.adding = false;
        renderTrackSelect();
      } else {
        state.addedCues = [...(state.addedCues || []).filter(item => item.id !== cue.id), cue];
      }
    }
    // Source-only edits must not turn an untranslated blank into a completed translation.
    if (translation !== (state.translations[session.id] ?? "")) changes.translation = translation;
    Object.assign(state, editCaption({ cues: workingCaptionCues(state.baseCues, state.addedCues), corrections: state.corrections, translations: state.translations, timingEdits: state.timingEdits }, session.id, changes));
    if(changes.translation!==undefined)state.translationRanges=updateTranslationRanges(state.translationRanges,state.cues,[session.id],new Map(),state.translations);
    state.cues = shiftCueTimes(applyCueTimingEdits(workingCaptionCues(state.baseCues, state.addedCues), state.timingEdits), state.subtitleOffset);
    state.timedCues = state.cues.filter(cue => Number.isFinite(cue.start));
    state.cacheKey ||= cueCacheKey();
    session.cacheKey = state.cacheKey;
    if (changes.translation !== undefined) state.failed = state.failed.filter(id => id !== session.id);
    state.notes ||= {};
    if (note) state.notes[session.id] = note; else delete state.notes[session.id];
    $("cue-edit-save").disabled = true;
    if (adding) $("search-input").value = "";
    renderAll(); scheduleOverlay();
    await persistTranslations();
    if (captionEditSession === session) $("cue-edit-dialog").close();
    if (adding) $("caption-list").querySelector?.(`[data-id="${session.id}"]`)?.scrollIntoView?.({block:"center"});
    toast(adding ? "已添加字幕" : "已保存字幕编辑");
  } catch (error) {
    $("cue-edit-error").textContent = error.message || String(error);
  } finally { $("cue-edit-save").disabled = false; }
}

function applyImportedCorrections(corrections) {
  for (const [id, text] of corrections) {
    if (text === null) delete state.corrections[id];
    else state.corrections[id] = text;
  }
}

function filteredCues() {
  const query = $("search-input").value.trim().toLocaleLowerCase();
  const translated = displayTranslations();
  const cues = state.cues.filter(cue => subtitleHasDisplayContent(cue, state.settings, translated, state.notes, state.corrections)).map(correctedCue);
  if (!query) return cues;
  return cues.filter((cue) => (cue.text + " " + (translated[cue.id] || "")).toLocaleLowerCase().includes(query));
}

function renderList() {
  updateSelectionCopyButton();
  const list = $("caption-list");
  if (state.activeTab && state.activeTab !== "captions") return;
  const visible = filteredCues();
  const noteCount = state.cues.filter(cue => state.notes?.[cue.id]).length;
  const noteLabel = noteCount ? ` · ${noteCount} 条备注` : "";
  if (state.captionSummaryReady && state.site !== "youtube") {
    const cleaned = state.rawCues.filter(cue => cleanSubtitleDisplay(cue.text, state.settings).trim()).length;
    $("track-hint").textContent = `原始 ${state.rawCues.length} 条${cleaned !== state.rawCues.length ? ` · 去注释后 ${cleaned} 条` : ""}${state.baseCues !== state.rawCues ? ` → 断句 ${state.cues.length} 条` : ""}`;
  }
  $("learning-toggle").hidden = !["bilingual", "learning"].includes(state.view);
  $("learning-enabled").checked = Boolean(state.settings.style.learningEnabled);
  $("ktv-enabled").checked = state.settings.style.ktvEnabled;
  syncLearningOptions();
  $("layout-toggle").disabled = state.view === "learning" || state.settings.style.ktvEnabled;
  $("layout-toggle").textContent = (state.view === "learning" || state.settings.style.ktvEnabled) ? "逐词列表" : state.layout === "list" ? "全文视图" : "列表视图";
  $("list-count").textContent = `${visible.length} / ${state.cues.length} 条字幕${noteLabel}${state.selectedIds.size ? ` · 已选 ${state.selectedIds.size}` : ""}`;
  const failedIds = new Set(state.failed);
  const groupRails = state.site === "youtube"
    && (Object.keys(state.translationRanges || {}).length || Object.keys(state.mergedSplitBackups || {}).length)
    && !localMode
    && (state.layout !== "article" || state.view === "learning" || state.settings.style.ktvEnabled)
    ? captionMergeRails(state.cues, visible, state.translations, state.translationRanges, state.mergedSplitBackups)
    : null;
  // Storage echoes and unrelated settings must not recreate rows or reset scrolling.
  const contextKey = JSON.stringify([state.site, state.videoId, state.trackId, state.view, state.layout, state.settings.style.ktvEnabled]);
  const rowKeys = visible.map(cue => {
    const continuation = state.view !== "original" && translationContinuation(cue.id);
    return JSON.stringify([
      cue.id, cue.start, cue.end, cue.text, state.corrections[cue.id], state.notes?.[cue.id],
      cleanTranslationDisplay(state.translations[cue.id], state.settings), continuation,
      Boolean(continuation && groupRails), Object.hasOwn(state.translations, cue.id),
      failedIds.has(cue.id), groupRails?.get(cue.id)
    ]);
  });
  const renderKey = JSON.stringify([contextKey, state.cues.length, noteCount, [...state.selectedIds], rowKeys]);
  if (list.__vcRenderKey === renderKey) {
    applyListStyle();
    if (state.view === "learning" || state.settings.style.ktvEnabled) updateLearningList();
    return;
  }
  list.__vcPlayback = null;
  list.__vcRenderKey = renderKey;
  const article = state.layout === "article" && state.view !== "learning" && !state.settings.style.ktvEnabled;
  const previousRows = !article && visible.length && list.__vcContextKey === contextKey ? list.__vcRows : null;
  list.__vcContextKey = contextKey;
  list.__vcRows = null;
  if (!previousRows) list.replaceChildren();
  if (!state.cues.length) {
    const empty = document.createElement("div");
    empty.className = "caption-empty";
    empty.textContent = state.videoId ? "没有字幕。可尝试刷新字幕或导入 SRT。" : "打开 YouTube 或 B 站视频后即可查看字幕。";
    list.appendChild(empty);
    return;
  }
  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "caption-empty";
    empty.textContent = "没有匹配的字幕";
    list.appendChild(empty);
    return;
  }
  if (state.layout === "article" && state.view !== "learning" && !state.settings.style.ktvEnabled) {
    renderArticle(list, visible);
    applyListStyle();
    return;
  }
  const fragment = document.createDocumentFragment();
  const rows = new Map();
  let byOriginalId;
  for (const [index, cue] of visible.entries()) {
    const key = rowKeys[index];
    const previous = previousRows?.get(cue.id);
    if (previous?.key === key) {
      const selected = state.selectedIds.has(cue.id);
      if (previous.checkbox.checked !== selected) previous.checkbox.checked = selected;
      previous.row.classList.toggle("active", cue.id === state.currentCueId);
      rows.set(cue.id, previous);
      continue;
    }
    const row = document.createElement("div");
    row.className = `caption-row${cue.id === state.currentCueId ? " active" : ""}`;
    row.dataset.id = String(cue.id);
    row.setAttribute("role", "listitem");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.selectedIds.has(cue.id);
    checkbox.setAttribute("aria-label", `选择第 ${cue.id} 条字幕`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) state.selectedIds.add(cue.id);
      else state.selectedIds.delete(cue.id);
      updateSelectionCopyButton();
      const count = $("list-count");
      count.textContent = count.textContent.replace(/ · 已选 \d+$/u, "") + (state.selectedIds.size ? ` · 已选 ${state.selectedIds.size}` : "");
      renderExportPreview();
    });
    const main = document.createElement("div");
    main.className = "caption-main";
    main.title = cue.start === null ? "此字幕没有时间轴" : "点击跳转到此处";
    main.addEventListener("click", async () => {
      if (cue.start === null) return;
      await messageToVideo("SEEK", { time: cue.start });
      syncVideoTime();
    });
    const time = document.createElement("div");
    time.className = "caption-time";
    time.textContent = formatClock(cue.start) + (state.notes?.[cue.id] ? " · ⓘ" : "");
    if (state.notes?.[cue.id]) time.title = state.notes[cue.id];
    main.appendChild(time);
    if (state.view !== "translation") {
      const original = document.createElement("div");
      original.className = "caption-original";
      original.textContent = cue.text;
      if (Object.hasOwn(state.corrections, cue.id)) {
        // Build once, only when a corrected YouTube row needs a tooltip.
        // Looking up each row by scanning the whole transcript is quadratic.
        if (state.site === "youtube") byOriginalId ??= new Map(state.cues.map(item => [item.id, item]));
        const before = byOriginalId ? byOriginalId.get(cue.id) : state.cues.find(item => item.id === cue.id);
        original.title = `修改前：${before?.text || ""}`;
      }
      main.appendChild(original);
    }
    if (state.view !== "original") {
      const translation = document.createElement("div");
      const continuation = translationContinuation(cue.id);
      translation.className = continuation && groupRails ? "caption-translation caption-merge-label" : "caption-translation";
      translation.textContent = continuation ? "↳ 合并译文" :
        cleanTranslationDisplay(state.translations[cue.id], state.settings) || (!Object.hasOwn(state.translations, cue.id) && failedIds.has(cue.id) ? "翻译失败，可重试" : "");
      if (state.view === "learning") translation.style.visibility = "hidden";
      if (translation.textContent) main.appendChild(translation);
    }
    row.appendChild(checkbox);
    const group = groupRails?.get(cue.id);
    if (group) {
      const rail = document.createElement("span");
      rail.className = "caption-group-rail";
      rail.setAttribute("aria-hidden", "true");
      if (group.start) rail.dataset.start = "true";
      if (group.end) rail.dataset.end = "true";
      row.appendChild(rail);
    }
    row.appendChild(main);
    if (state.notes?.[cue.id]) {
      const note = document.createElement("details");
      note.addEventListener("click", event => event.stopPropagation());
      const label = document.createElement("summary"); label.textContent = "ⓘ 备注";
      const body = document.createElement("div"); body.textContent = state.notes[cue.id];
      note.append(label,body); main.appendChild(note);
    }
    const actions = document.createElement("div");
    actions.className = "caption-actions";
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", `第 ${cue.id} 条字幕操作`);
    const edit = document.createElement("button");
    edit.className = "caption-copy";
    edit.textContent = "编辑";
    edit.title = "编辑这一条的原文、译文与时间";
    edit.addEventListener("click", () => openCaptionEditor(cue.id));
    actions.appendChild(edit);
    const copy = document.createElement("button");
    copy.className = "caption-copy";
    copy.textContent = "复制";
    copy.title = "复制这一句纯文字";
    copy.addEventListener("click", async () => {
      const text = buildPlainText([cue], displayTranslations(), state.view);
      try {
        if (!text) throw new Error("这一句尚无译文");
        await copyToClipboard(text);
        toast("已复制当前句");
      }
      catch (error) { toast(`复制失败：${error.message}`); }
    });
    actions.appendChild(copy);
    if (Object.hasOwn(state.corrections, cue.id)) {
      const restore = document.createElement("button");
      restore.className = "caption-copy";
      restore.textContent = "还原";
      restore.title = "恢复这条原文";
      restore.addEventListener("click", async () => {
        if (captionEditingLocked()) return toast("请先停止翻译，再还原原文");
        try {
          delete state.corrections[cue.id];
          await persistTranslations();
          renderAll();
          scheduleOverlay();
          toast("已恢复这条原文");
        } catch (error) { toast(`保存失败：${error.message || String(error)}`); }
      });
      actions.appendChild(restore);
    }
    row.appendChild(actions);
    rows.set(cue.id, { key, row, checkbox });
    if (!previousRows) fragment.appendChild(row);
  }
  if (previousRows) {
    for (const [id, { row }] of previousRows) {
      if (rows.get(id)?.row !== row) row.remove();
    }
    let cursor = list.firstChild;
    for (const { row } of rows.values()) {
      if (row === cursor) cursor = cursor.nextSibling;
      else list.insertBefore(row, cursor);
    }
  } else list.appendChild(fragment);
  list.__vcRows = rows;
  applyListStyle();
  if (state.view === "learning" || state.settings.style.ktvEnabled) updateLearningList();
  scrollToActiveCue();
}

function renderArticle(list, cues) {
  const body = document.createElement("div");
  body.className = "article-body";
  let paragraph = document.createElement("p");
  let chars = 0;
  let previous = null;
  for (const cue of cues) {
    if (previous && ((cue.start !== null && previous.end !== null && cue.start - previous.end > 4) || chars > 450)) {
      body.appendChild(paragraph);
      paragraph = document.createElement("p");
      chars = 0;
    }
    const segment = document.createElement("span");
    segment.className = `article-segment${cue.id === state.currentCueId ? " active" : ""}`;
    segment.dataset.id = String(cue.id);
    segment.title = cue.start === null ? "没有时间轴" : `${formatClock(cue.start)} · 点击跳转`;
    const translated = translationContinuation(cue.id) ? "↳ 合并译文" : cleanTranslationDisplay(state.translations[cue.id], state.settings) || "";
    if (state.view === "original") segment.textContent = cue.text;
    else if (state.view === "translation") segment.textContent = Object.hasOwn(state.translations, cue.id) ? translated : "[未翻译]";
    else {
      segment.textContent = cue.text;
      if (translated) {
        const translation = document.createElement("span");
        translation.className = "article-translation";
        translation.textContent = ` [${translated}]`;
        segment.appendChild(translation);
      }
    }
    segment.addEventListener("click", () => cue.start === null ? undefined : messageToVideo("SEEK", { time: cue.start }));
    if (state.notes?.[cue.id]) {
      const note = document.createElement("span"); note.textContent = " ⓘ"; note.title = state.notes[cue.id];
      segment.appendChild(note);
    }
    paragraph.append(segment, document.createTextNode(" "));
    chars += segment.textContent.length;
    previous = cue;
  }
  if (paragraph.childNodes.length) body.appendChild(paragraph);
  list.appendChild(body);
  scrollToActiveCue();
}

function renderAll() {
  renderSavedSubtitles();
  renderList();
  renderTranslationPanel();
  renderExportPreview();
}

function renderTranslationPanel() {
  const settings = state.settings;
  if (!settings) return;
  renderTranslationContext();
  // Keep the summary card quiet on YouTube without removing controls or changing other sites.
  const processing = state.site === "youtube";
  const statusSlot = $(processing ? "processing-import-slot" : "project-import-slot");
  if ($("import-status").parentNode !== statusSlot) statusSlot.append($("import-status"));
  const auxSlot = $(processing ? "processing-aux-slot" : "project-aux-slot");
  if ($("project-aux").parentNode !== auxSlot) auxSlot.append($("project-aux"));
  $("note-copy").disabled = !state.cacheKey || captionEditingLocked();
  const apiSelect = $("api-profile-select");
  apiSelect.disabled = state.running || state.apiProfileChanging;
  if (apiSelect.options?.length !== settings.apiProfiles.length || settings.apiProfiles.some((profile, index) => apiSelect.options[index].value !== profile.id))
    apiSelect.replaceChildren(...settings.apiProfiles.map(profile => new Option(`${profile.name} · ${profile.model||'未选模型'}`, profile.id)));
  else settings.apiProfiles.forEach((profile, index) => { const text=`${profile.name} · ${profile.model||'未选模型'}`;if (apiSelect.options[index].text !== text) apiSelect.options[index].text = text; });
  apiSelect.value = settings.activeApiProfileId;
  const profile = settings.apiProfiles.find(profile => profile.id === settings.activeApiProfileId);
  $("provider-summary").textContent = `${profile?.name || "API"} · ${settings.model} · ${settings.apiBaseUrl} · 每批 ${resolveApiTranslationSettings(settings).batchSize} 条`;
  ensureManualPlan();
  const apiIds = selectedBatchCueIds();
  $("api-settings-summary").textContent = `${profile?.independentTranslation ? "独立分批" : "公共分批"} · ${profile?.independentPrompt ? "独立 Prompt" : "公共 Prompt"}`;
  $("api-settings-summary").title = state.running ? "进行中的任务沿用启动时设置" : "";
  const eligibleIds = subtitleTranslationIds(state.cues, settings);
  const translatedCount = eligibleIds.filter(id => Object.hasOwn(state.translations,id)).length;
  $("translate-target").textContent = `译为 ${settings.targetLanguage}`;
  $("project-translated").textContent = `已译 ${translatedCount}／${eligibleIds.length}`;
  $("project-pending").textContent = `待译 ${eligibleIds.length-translatedCount}`;
  const originCounts = translationOriginCounts(state.translations, state.translationOriginals, eligibleIds);
  $("project-native").textContent = `原生 ${originCounts.native}`;
  $("project-modified").textContent = `修改过 ${originCounts.modified}`;
  $("project-notes").textContent = `备注 ${Object.values(state.notes || {}).filter(Boolean).length}`;
  $("project-corrections").textContent = `原文修正 ${Object.keys(state.corrections).length}`;
  $("retry-save").hidden = !state.saveError;
  $("backup-project").disabled = !state.cues.length;
  $("save-status").textContent = state.saveError ? `保存失败：${state.saveError}` : state.savedCount || Object.keys(state.notes || {}).length || state.translationReferences ? "已保存到本机" : "自动保存";
  $("save-status").className = state.saveError ? "error small" : "saved-status small";
  const lastImport = state.lastImport?.key === state.cacheKey && state.lastImport.versionId === state.translationRecord.id ? state.lastImport : null;
  $("import-status").hidden = !lastImport;
  $("import-status").textContent = lastImport ? `本次导入 · ${compactImportSummary(lastImport.summary)}` : "";
  const selectedIds = new Set(apiIds);
  $("translate-retranslate").disabled = !selectedIds.size || state.running || state.apiProfileChanging;
  $("translate-pause").disabled = !state.running;
  $("translate-pause").textContent = state.paused ? "继续提交" : "暂停后续提交";
  $("translate-pause").title='暂停只影响后续批次，当前请求继续接收；立即中断请点停止。';
  $("translate-retry").disabled = !state.failed.some(id => selectedIds.has(id)) || state.running || state.apiProfileChanging;
  renderManualPanel();
  renderBatchScope();
  renderBatchSizeControls();
  renderPolishPanel();
}

function renderBatchSizeControls() {
  renderCuttingPanel();
  const tasks=workflowTasks(state.settings);
  $('process-notes').checked=tasks.notes;$('process-notes').disabled=captionEditingLocked();
  $('process-word-fix').checked=tasks.wordFix;
  $('process-word-fix').disabled=captionEditingLocked()||state.panelPreferences.translationMethod==='google';
  $('process-word-fix').title=state.panelPreferences.translationMethod==='google'?'谷歌翻译不支持此功能':'翻译时修正原文错词';
  $('word-fix-unavailable').hidden=state.panelPreferences.translationMethod!=='google';
  const profile = state.settings.apiProfiles?.find(item => item.id === state.settings.activeApiProfileId);
  const busy = state.running || state.googleRunning || deepseekBusy || Boolean(deepseekAutoSubmit) || state.apiProfileChanging || state.batchSizeSaving;
  for (const [id, size, independent] of [["public-batch-size-control", state.settings.batchSize, false],
    ["api-batch-size-control", resolveApiTranslationSettings(state.settings).batchSize, true]]) {
    const control = $(id);
    control.hidden = processingSegmentation() || (independent ? state.panelPreferences.translationMethod!=='api'||!profile?.independentTranslation : state.panelPreferences.translationMethod==='api'&&profile?.independentTranslation);
    control.querySelector(".batch-size-label").textContent = `${independent ? profile?.name || "API" : "公共"} · 每批`;
    const select = control.querySelector(".batch-size-select"), input = control.querySelector(".batch-size-input");
    const current = control.querySelector(".batch-size-current");
    current.hidden = [80, 100, 120, 150].includes(size);
    current.value = String(size); current.textContent = String(size);
    select.value = String(size);
    select.disabled = input.disabled = Boolean(busy);
    if (document.activeElement !== input) input.value = size;
  }
  renderProcessingControls();
}

async function changeBatchSize(value, independent = false) {
  if (state.batchSizeSaving || state.running || state.googleRunning || deepseekBusy || deepseekAutoSubmit) return;
  const size = Number(value), site = preferenceSite();
  const profileId = independent ? state.settings.activeApiProfileId : null;
  state.batchSizeSaving = true;
  state.settingsSaving = (state.settingsSaving || 0) + 1;
  renderBatchSizeControls();
  try {
    await setTranslationBatchSize(size, profileId);
    if (site !== preferenceSite()) return;
    state.settings = withLocalProjectSettings(await loadSettings(site));
    ensureManualPlan();
    if (state.cues.length) await rememberBatchSelection();
    toast(`每批 ${size} 条；原批次回复仍可导入`);
  } finally {
    state.settingsSaving--; state.batchSizeSaving = false;
    renderTranslationPanel();
  }
}

function initializeBatchSizeControls() {
  for (const [id, independent] of [["public-batch-size-control", false], ["api-batch-size-control", true]]) {
    const control = $(id), input = control.querySelector(".batch-size-input"), select = control.querySelector(".batch-size-select");
    let editing = false;
    const edit = () => { if (select.disabled) return; editing = true; input.hidden = false; select.hidden = true; input.focus(); input.select(); };
    const close = () => { editing = false; input.hidden = true; select.hidden = false; renderBatchSizeControls(); };
    const commit = async () => {
      if (!editing || state.batchSizeSaving) return;
      try { await changeBatchSize(input.value, independent); close(); }
      catch (error) { toast(error.message); input.hidden = false; input.focus(); }
    };
    select.addEventListener("dblclick", edit);
    select.addEventListener("change", () => {
      if (select.value === "custom") edit();
      else changeBatchSize(select.value, independent).catch(error => { toast(error.message); renderBatchSizeControls(); });
    });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); commit(); }
      else if (event.key === "Escape") { event.preventDefault(); close(); }
    });
    input.addEventListener("blur", commit);
  }
}

function ensureManualPlan() {
  const markerOnly = state.settings.clearSpeakerMarkers !== false && state.cues.some(cue => />>/u.test(cue.text) && !subtitleTranslationText(cue, state.settings).trim());
  const key = state.cacheKey && state.cues.length
    ? `${manualCacheKey()}:${state.settings.batchSize}:${state.settings.hideBracketNotes ? "clean-notes" : ""}${markerOnly ? ":no-speaker-only" : ""}` : null;
  if (key === state.manualPlanKey) return;
  state.manualPlanKey = key;
  state.manualBatches = key ? planTranslationBatches(state.cues, subtitleTranslationIds(state.cues, state.settings), state.settings.batchSize) : [];
  const restored = state.restoredBatchSelection?.planKey === key ? state.restoredBatchSelection : null;
  const valid = index => Number.isInteger(index) && index >= 0 && index < state.manualBatches.length;
  state.selectedBatchIndices = restored && Array.isArray(restored.indices)
    ? new Set(restored.indices.filter(valid)) : new Set(state.manualBatches.map((_, index) => index));
  state.manualBatchIndex = restored && valid(restored.currentIndex) && state.selectedBatchIndices.has(restored.currentIndex)
    ? restored.currentIndex : Math.max(0, state.manualBatches.findIndex(batch => remainingManualPositions(batch).length));
  
  state.polishNotice = "";
  state.noteNotice = "";
  state.manualNotice = "";
  $("manual-prompt").value = "";
  $("manual-response").value = "";
}

function remainingManualPositions(batch) {
  if(!workflowTasks(state.settings).translation) {
    const key=state.cacheKey+JSON.stringify(workflowTasks(state.settings));
    return batch.filter(pos=>!state.workflowCompleted?.[key]?.has(state.cues[pos].id));
  }
  return pendingManualPositions(state.cues, batch, state.translations);
}

let cachedBatchIndices = null, cachedBatchSet = null, cachedBatchLength = -1;
function selectedManualBatchIndices() {
  if (cachedBatchSet === state.selectedBatchIndices && cachedBatchLength === state.manualBatches.length && cachedBatchIndices) return cachedBatchIndices;
  cachedBatchSet = state.selectedBatchIndices;
  cachedBatchLength = state.manualBatches.length;
  cachedBatchIndices = [...(state.selectedBatchIndices || [])].filter(index => index >= 0 && index < state.manualBatches.length).sort((a, b) => a - b);
  return cachedBatchIndices;
}
function promptBatchIndices() {
  return $("batch-scope-details").open ? selectedManualBatchIndices()
    : state.manualBatches[state.manualBatchIndex] ? [state.manualBatchIndex] : [];
}

function selectedBatchCueIds() {
  return selectedManualBatchIndices().flatMap(index => state.manualBatches[index].map(position => state.cues[position].id));
}

function advanceManualBatch(index) {
  if (state.manualBatchIndex !== index) return false;
  const scoped = $("batch-scope-details").open;
  const selected = selectedManualBatchIndices();
  const next = scoped && selected.length > 1
    ? selected.find(value => value > index)
    : index + 1 < state.manualBatches.length ? index + 1 : undefined;
  if (next === undefined) return false;
  state.manualBatchIndex = next;
  state.selectedBatchIndices = scoped && selected.length === 1 ? new Set([next]) : new Set([...selected, next]);
  state.restoredBatchSelection = { planKey: state.manualPlanKey, indices: selectedManualBatchIndices(), currentIndex: next };
  renderTranslationPanel();
  if ($("batch-scope-details").open) $("batch-checkboxes").children?.[next]?.scrollIntoView?.({block:"nearest"});
  return true;
}

function rememberBatchSelection() {
  if (!state.manualPlanKey) return;
  state.restoredBatchSelection = { planKey: state.manualPlanKey, indices: selectedManualBatchIndices(), currentIndex: state.manualBatchIndex };
  const cacheKey = state.cacheKey, versionId = state.translationRecord.id;
  batchSelectionSave = batchSelectionSave.catch(() => {}).then(() => {
    if (state.cacheKey === cacheKey && state.translationRecord.id === versionId) return persistTranslations();
  });
  batchSelectionSave.catch(error => toast(`保存批次选择失败：${error.message}`));
  return batchSelectionSave;
}

function batchTimeLabel(first, last) {
  if (!Number.isFinite(first?.start) || !Number.isFinite(last?.end)) return "";
  return ` · ${formatClock(first.start)}–${formatClock(last.end)}`;
}

function renderBatchScope() {
  const select = $("manual-batch-select");
  const pendingCounts = state.manualBatches.map(batch => remainingManualPositions(batch).length);
  const labels = state.manualBatches.map((batch, index) => {
    const pending = pendingCounts[index];
    return `第 ${index + 1}/${state.manualBatches.length} 批${batchTimeLabel(state.cues[batch[0]], state.cues[batch.at(-1)])} · ${state.cues[batch[0]].id}–${state.cues[batch.at(-1)].id} · 已译 ${batch.length - pending} · 待译 ${pending}`;
  });
  if (select.options.length !== labels.length) {
    select.replaceChildren(...labels.map((label, index) => new Option(label, String(index))));
  } else labels.forEach((label, index) => { if (select.options[index].text !== label) select.options[index].text = label; });
  if (state.manualBatches.length) select.value = String(state.manualBatchIndex);
  const locked = !state.manualBatches.length || captionEditingLocked();
  select.disabled = locked;
  for (const id of ["batch-select-all", "batch-select-pending", "batch-select-none"]) $(id).disabled = locked;
  const list = $("batch-checkboxes");
  if (list.__vcPlanKey !== state.manualPlanKey || list.children.length !== state.manualBatches.length) {
    const scrollTop = list.scrollTop;
    list.replaceChildren();
    state.manualBatches.forEach((_, index) => {
      const row = document.createElement("label"); row.className = "batch-checkbox-row";
      const check = document.createElement("input"); check.type = "checkbox";
      check.addEventListener("change", () => {
        const previousIndex = state.manualBatchIndex;
        state.selectedBatchIndices = new Set(state.selectedBatchIndices);
        if (check.checked) state.selectedBatchIndices.add(index); else state.selectedBatchIndices.delete(index);
        if (!state.selectedBatchIndices.has(state.manualBatchIndex)) {
          state.manualBatchIndex = selectedManualBatchIndices()[0] ?? 0;
        }
        if (state.manualBatchIndex !== previousIndex) state.lastCopiedManual = null;
        renderTranslationPanel();
        rememberBatchSelection();
      });
      row.append(check, document.createElement("span")); list.appendChild(row);
    });
    list.__vcPlanKey = state.manualPlanKey;
    list.scrollTop = scrollTop;
  }
  state.manualBatches.forEach((batch, index) => {
    const row = list.children[index], check = row.firstElementChild, text = row.lastElementChild;
    row.classList.toggle("current", index === state.manualBatchIndex);
    check.checked = state.selectedBatchIndices.has(index); check.disabled = locked;
    const translated = batch.length - pendingCounts[index];
    const modified = batch.filter(position => Object.hasOwn(state.translationOriginals, state.cues[position].id)).length;
    text.textContent = `第 ${index + 1} 批${batchTimeLabel(state.cues[batch[0]], state.cues[batch.at(-1)])} · ${state.cues[batch[0]].id}–${state.cues[batch.at(-1)].id} · 已译 ${translated}/${batch.length} · 改 ${modified}`;
  });
  $("batch-selected-count").textContent = $("batch-scope-details").open
    ? `已选 ${state.selectedBatchIndices.size}/${state.manualBatches.length} 批`
    : state.manualBatches.length ? `当前第 ${state.manualBatchIndex + 1}/${state.manualBatches.length} 批` : "暂无批次";
  $("batch-selected-count").hidden=!$("batch-scope-details").open;
}

function renderManualPanel() {
  ensureManualPlan();
  const batch = state.manualBatches[state.manualBatchIndex];
  $("manual-copy").disabled = !promptBatchIndices().length || captionEditingLocked();
  $("web-chat-provider").disabled = deepseekBusy || !!deepseekAutoSubmit;
  $("deepseek-read").disabled = deepseekBusy;
  $("manual-paste").disabled = !batch || state.running;
  $("manual-apply").disabled = !batch || !$("manual-response").value.trim() || state.running;
  $("manual-status").textContent = !batch ? "请先读取字幕" : state.manualNotice;
  $("manual-status").hidden = Boolean(batch && !state.manualNotice);

}

function renderPolishPanel() {
  $('polish-original').checked=state.panelPreferences.polishOriginal!==false;
  $('polish-original').disabled=captionEditingLocked();
  const selected = promptBatchIndices();
  const locked = !selected.length || captionEditingLocked();
  $("polish-copy").disabled = locked || (!selected.some(index => state.manualBatches[index].some(position => Object.hasOwn(state.translations, state.cues[position].id))));
  const importLocked = !state.manualBatches.length || captionEditingLocked();
  const noteLocked = !selected.length || captionEditingLocked();
  $("note-copy").disabled = noteLocked;
  $("note-copy").textContent = "仅生成备注";
  $("polish-copy").textContent = "复制润色 Prompt";
  $("note-reference-copy").disabled = !state.translationReferences;
  $("note-reference-label").textContent = `翻译参考 ${state.translationReferences ? state.translationReferences.split("\n").length : 0} 条`;
  if (document.activeElement !== $("note-references")) $("note-references").value = state.translationReferences;
  $("polish-status").textContent = state.polishNotice || "";$("polish-status").hidden=!state.polishNotice;
  $("note-status").textContent = state.noteNotice || "";$("note-status").hidden=!state.noteNotice;
  const comparison = $("polish-comparison");
  if (!$("polish-comparison-details").open) { comparison.__renderKey = null; return; }
  const comparisonKey = `${state.cacheKey}:${state.translationRecord.id}:${selected.join(",")}:${selected.flatMap(index => state.manualBatches[index].map(position => {
    const id = state.cues[position].id;
    return `${id}\u0001${Object.hasOwn(state.translations, id) ? "1" : "0"}\u0001${state.translations[id] ?? ""}\u0001${state.translationOriginals[id] ?? ""}`;
  })).join("\u0002")}`;
  if (comparison.__renderKey === comparisonKey) return;
  comparison.__renderKey = comparisonKey;
  comparison.replaceChildren();
  for (const batchIndex of selected) {
    const batch = state.manualBatches[batchIndex];
    for (const [index, position] of batch.entries()) {
    const id = state.cues[position].id;
    if (!Object.hasOwn(state.translations, id)) continue;
    const item = document.createElement("div"); item.className = "polish-item";
    const title = document.createElement("div"); title.className = "polish-item-title";
    const changed = Object.hasOwn(state.translationOriginals, id);
    title.textContent = `第 ${batchIndex + 1} 批 · ${index + 1} · ${changed ? "修改过" : "原生"}`;
    const before = document.createElement("div"); before.className = "polish-before";
    before.textContent = `润色前：${changed ? state.translationOriginals[id] : state.translations[id]}`;
    const after = document.createElement("div"); after.className = "polish-after";
    after.textContent = `润色后：${state.translations[id]}`;
    item.append(title);
    item.append(before, after);
    comparison.appendChild(item);
    }
  }
  if (!comparison.childNodes.length) comparison.textContent = selected.length ? "所选批次尚无译文" : "请先勾选批次";
}

function prepareManualBatch(showManual = true, missingOnly = false) {
  ensureManualPlan();
  const batch = state.manualBatches[state.manualBatchIndex];
  if (!batch) throw new Error("没有待翻译的字幕");
  if ($("batch-scope-details").open && !state.selectedBatchIndices.has(state.manualBatchIndex)) throw new Error("请先勾选当前批次");
  const positions = missingOnly ? remainingManualPositions(batch) : [...batch];
  if (!positions.length) throw new Error("本批已完成，没有待翻译的缺项");
  const index = state.manualBatchIndex;
  const marker = recordManualMarker(manualCacheKey(), state.cues, batch, index, state.manualBatches.length);
  const selected = new Set(positions);
  const lineNumbers = [];
  batch.forEach((position,i)=>{if(selected.has(position))lineNumbers.push(i+1);});
  const prompt = buildWorkflowPrompt(state.cues,[{positions,numbers:lineNumbers,marker}],settingsWithVideoContext(state.settings),state.sourceLanguage);
  state.manualNotice = "";
  $("manual-prompt").value = prompt;
  $("manual-response").value = "";
  if (showManual) $("manual-details").open = true;
  renderManualPanel();
  return { prompt, marker, positions, lineNumbers, batchIndex: index, planKey: state.manualPlanKey,
    expectedArea:workflowTasks(state.settings).translation ? "译文" : "备注" };
}

async function copyManualBatch() {
  if (deepseekBusy || state.googleRunning) throw new Error("请先停止正在进行的网页翻译，再复制手动 Prompt");
  deepseekAutoSubmit = null;
  ++deepseekRevision;
  stopDeepseekAutoRead();
  ensureManualPlan();
  const indices = promptBatchIndices();
  if (!indices.length) throw new Error("请先勾选要复制的批次");
  state.workflowReplyIntent=null;
  
  const requestSettings = settingsWithVideoContext(state.settings);
  const descriptors = indices.map(index => ({ positions: state.manualBatches[index], batchIndex: index,
    batchTotal: state.manualBatches.length,
    marker: recordManualMarker(manualCacheKey(), state.cues, state.manualBatches[index], index, state.manualBatches.length) }));
  const prompt = buildWorkflowPrompt(state.cues,descriptors,requestSettings,state.sourceLanguage);
  const count = indices.reduce((total, index) => total + state.manualBatches[index].length, 0);
  state.manualNotice = "";
  $("manual-prompt").value = prompt;
  $("manual-details").open = true;
  const key = manualCacheKey(), planKey = state.manualPlanKey, currentIndex = state.manualBatchIndex;
  try {
    await copyToClipboard(prompt);
    toast(`已复制 ${indices.length} 批翻译 Prompt（${count} 条）`);
  } catch {
    $("manual-prompt").closest("details").open = true;
    $("manual-prompt").focus();
    $("manual-prompt").select();
    toast("自动复制失败，请从下方 Prompt 框手动复制");
    return;
  }
  if (key !== manualCacheKey() || planKey !== state.manualPlanKey) return;
  if (indices.length === 1 && state.manualBatchIndex === currentIndex) {
    state.lastCopiedManual = { key, marker: descriptors[0].marker };
  }
  try { await rememberTranslationInvocation("manual", state.settings, count); }
  catch { toast("翻译 Prompt 已复制；调用记录保存失败"); }
}

function webChatProvider() {
  return ["qwen", "gemini", "chatgpt"].includes(state.webChatProvider) ? state.webChatProvider : "deepseek";
}

function webChatType(type) {
  return type.replace("DEEPSEEK_", `${webChatProvider().toUpperCase()}_`);
}

async function restoreWebChatPreference() {
  const saved = await loadScopedPreference("webChatProvider", preferenceSite());
  state.webChatProvider = ["qwen", "gemini", "chatgpt"].includes(saved) ? saved : "deepseek";
  $("web-chat-provider").value = webChatProvider();
  $("deepseek-mode").value = await loadScopedPreference(`${webChatProvider()}Mode`, preferenceSite());
  deepseekJob = webChatProvider() === "chatgpt" ? null : (await chrome.runtime.sendMessage({type:webChatType("DEEPSEEK_STATUS"),site:preferenceSite()}))?.job || null;
  $("prepare-status").textContent = deepseekJob ? `有待处理的网页批次 ${deepseekJob.marker}；可读取回复或打开聊天。` : "";
}

async function changeWebChatProvider() {
  const selected = ["qwen", "gemini", "chatgpt"].includes($("web-chat-provider").value) ? $("web-chat-provider").value : "deepseek";
  $("web-chat-provider").value = webChatProvider();
  if (selected === webChatProvider()) return;
  // Stop the old service before changing the routing; its generated reply remains in its chat.
  stopDeepseekAutoRead(); ++deepseekRevision; deepseekAutoSubmit = null;
  try {
    if (webChatProvider() !== "chatgpt") await deepseekRequest("DEEPSEEK_RELEASE");
    await saveScopedPreference("webChatProvider", preferenceSite(), selected);
    await restoreWebChatPreference();
    renderTranslationPanel();
  } catch (error) { $("prepare-status").textContent = error.message || String(error); }
}

async function deepseekRequest(type, data = {}) {
  const result = await chrome.runtime.sendMessage({ type: webChatType(type), ...data,site:preferenceSite() });
  if (!result?.ok) throw new Error(result?.error || "网页翻译操作失败");
  return result;
}

async function runDeepseekOperation(operation) {
  const provider = webChatProvider(), site = preferenceSite(), revision = deepseekRevision;
  deepseekOperations++;
  deepseekBusy = true;
  try {
    renderTranslationPanel();
    return await operation();
  } finally {
    try {
      const key=`${provider}Job:${site}`;
      const job = (await chrome.storage.local.get(key))[key] || null;
      if (provider === webChatProvider() && site === preferenceSite() && revision === deepseekRevision) deepseekJob = job;
    } finally {
      deepseekBusy = --deepseekOperations > 0;
      renderTranslationPanel();
    }
  }
}

function stopDeepseekAutoRead() {
  clearTimeout(deepseekAutoTimer);
  deepseekAutoTimer = null;
  deepseekAutoJobId = null;
}

async function readAndSaveDeepseekReply(revision = deepseekRevision) {
  if(deepseekJob?.task==='segmentation')return readPreparationWebReply(revision);
  ensureManualPlan();
  const requestCues = state.cues;
  if (deepseekAutoSubmit && (deepseekAutoSubmit.planKey !== state.manualPlanKey || deepseekAutoSubmit.cues !== state.cues)) {
    throw new Error("视频、版本、源字幕或分批设置已变化，自动提交已暂停。");
  }
  const batch = state.manualBatches[state.manualBatchIndex];
  const target = batch ? { planKey: state.manualPlanKey, positions: [...batch],
    lineNumbers: batch.map((_, index) => index + 1),
    marker: recordManualMarker(manualCacheKey(), state.cues, batch, state.manualBatchIndex, state.manualBatches.length),
    expectedArea:workflowTasks(state.settings).translation ? "译文" : "备注" } : {};
  const result = await chrome.runtime.sendMessage({ type: webChatType("DEEPSEEK_READ"), site: preferenceSite(), ...target });
  if (revision !== deepseekRevision || result?.canceled) return { canceled: true };
  if (!result?.ok) {
    if (result?.pending) return { pending: result.error || "等待网页回复" };
    throw new Error(result?.error || "无法读取网页回复");
  }
  ensureManualPlan();
  if (state.running || requestCues !== state.cues) {
    throw new Error("当前视频或翻译范围已变化，请回到提交时的视频和范围，再读取回复。");
  }
  $("manual-response").value = result.text;
  let parsed,references,unrecognizedReferences;
  try {
    const text=result.job.followup&&!/\bVCT-[0-9a-f]{8}-B\d+of\d+\b/iu.test(result.text)
      ? `批次标识: ${result.job.marker}\n${result.text}` : result.text;
    const split=splitTranslationReferences(text);references=split.references;unrecognizedReferences=split.unrecognized;
    parsed=parseManualResponse(split.body, manualCacheKey(), state.cues, state.manualBatches, state.batchRequests, (typeof localMode !== "undefined" && localMode) ? localProject.originalCues : state.baseCues);
  } catch(error) {
    $("manual-details").open = true;
    if(result.job.followup)throw error;
    return {retry:{job:result.job,error:error.message,positions:result.job.positions,lineNumbers:result.job.lineNumbers}};
  }
  selectWorkflowTasks(parsed,workflowTasks(state.settings),state.cues,state.corrections);
  parsed.references = references;
  parsed.unrecognizedReferences = unrecognizedReferences;
  if (parsed.marker.toLowerCase() !== result.job.marker.toLowerCase()) throw new Error("网页回复的批次标识不匹配，未保存。");
  if(state.site==="youtube"&&!localMode&&(parsed.translationRanges?.size||parsed.mergedBlankIds?.size||parsed.standaloneBlankIds?.size))prepareMergedSubtitleImport(parsed,state.cues,state.translations,state.translationRanges,state.youtubePanelExperience?.optimizeImport,Boolean(result.job.replaceExisting));
  // Preserve items already completed by another service while this reply was pending.
  for (const id of parsed.mapped.keys()) if (!result.job.replaceExisting && Object.hasOwn(state.translations, id)) {
    parsed.mapped.delete(id);
  }
  $("manual-response").value = result.text;
  const tasks=workflowTasks(state.settings);
  const madeProgress=[...parsed.mapped.keys()].some(id=>!Object.hasOwn(state.translations,id));
  const missing=workflowMissing(parsed,state.cues,result.job.positions,tasks).filter(pos=>!Object.hasOwn(state.translations,state.cues[pos]?.id));
  if(!tasks.translation){
    const key=state.cacheKey+JSON.stringify(tasks);state.workflowCompleted ||= {};state.workflowCompleted[key] ||= new Set();
    for(const pos of result.job.positions)if(!missing.includes(pos))state.workflowCompleted[key].add(state.cues[pos].id);
  }
  if (missing.length) {
    if (parsed.mapped.size || parsed.corrections.size || parsed.notes.size || parsed.references.length || parsed.unrecognizedReferences.length || parsed.unmatchedRepairs?.length) await applyManualBatch(parsed);
    $("manual-response").value = result.text;
    $("manual-details").open = true;
    if(missing.some(pos=>parsed.protectedMergedIds?.has(state.cues[pos]?.id)))
      throw new Error("这次回复未覆盖完整的合并组，或旧译文已更新；原译文和回复已保留，请核对");
    const missingSet=new Set(missing);
    const numbers=parsed.batch.flatMap((position,i)=>missingSet.has(position)?[i+1]:[]);
    const problem=`已保存对齐的 ${parsed.mapped.size} 条，仍缺 ${numbers.length} 条（本批编号：${numbers.join("、")}）`;
    const error=`${problem}；回复保留在手动框中，可检查或继续补译。`;
    if(result.job.followup&&!madeProgress)throw new Error(error);
    return {retry:{job:result.job,error,prompt:'只补本批缺失编号 '+numbers.join('、')+'，沿用原编号和 JSON 格式。',positions:missing,lineNumbers:numbers}};
  }
  if (parsed.mapped.size || parsed.corrections.size || parsed.notes.size || parsed.references.length || parsed.unrecognizedReferences.length || parsed.unmatchedRepairs?.length) await applyManualBatch(parsed);
  await deepseekRequest("DEEPSEEK_RELEASE", { id: result.job.id });
  $("deepseek-mode").value = "reuse";
  await saveScopedPreference(`${webChatProvider()}Mode`, preferenceSite(), "reuse");
  return { saved: true };
}

async function submitDeepseekRetry(retry,revision) {
  const job=retry.job;
  const prefix=JSON.stringify({batch:job.marker})+'\n',message=retry.prompt??retry.error;
  setWebProcessingStatus('正在将报错发送到原网页聊天…');
  const result=await chrome.runtime.sendMessage({type:webChatType('DEEPSEEK_SEND'),site:preferenceSite(),
    task:job.task,sourceKey:job.sourceKey,planKey:job.planKey,marker:job.marker,
    positions:retry.positions,lineNumbers:retry.lineNumbers,expectedArea:job.expectedArea,
    followupJobId:job.id,prompt:message.startsWith(prefix)?message:prefix+message,newChat:false});
  if(revision!==deepseekRevision||result?.canceled)return;
  if(result?.job)deepseekJob=result.job;
  if(!result?.ok&&(!result?.attempted||result?.blocked))throw new Error(result?.error||'发送报错失败，请检查网页聊天。');
  setWebProcessingStatus('报错已发送，等待网页回复…');
}

async function submitDeepseekBatch(revision,task='processing') {
  if (state.running) throw new Error("请先结束 API 翻译");
  let payload,batchLabel;
  if (task === 'segmentation') {
    const plan=currentWordPlan(),batch=selectedPreparationBatches(plan).find(b=>wordBatchStatus(plan,b).queued);
    if(!batch){if(plan.batches.every(b=>plan.results[b.marker]))await applyPreparedLayout(plan);deepseekAutoSubmit=null;renderTranslationPanel();return;}
    payload={task:'segmentation',sourceKey:state.sourceSnapshotKey,prompt:wordPlanPrompt(plan,batch,{...state.settings,videoContext:{...state.videoContext,videoTitle:state.title}}),marker:batch.marker,
      planKey:state.manualPlanKey,positions:[],lineNumbers:[batch.first,batch.last],expectedArea:'切分'};
    batchLabel=`切分 ${plan.batches.indexOf(batch)+1}/${plan.batches.length} 批 · ${batch.wordCount} 词`;
  } else {
    payload=prepareManualBatch(false,true);
    batchLabel=`第 ${state.manualBatchIndex+1}/${state.manualBatches.length} 批`;
  }
  if (deepseekJob?.planKey === payload.planKey && deepseekJob.marker === payload.marker && !["not_sent", "blocked"].includes(deepseekJob.status)) {
    $("prepare-status").textContent = "本批已有网页任务，继续检查回复；重新提交请先点“停止”。";
    return;
  }
  if(payload.task!=='segmentation')await rememberTranslationInvocation(webChatProvider(), state.settings, payload.positions.length);
  if (revision !== deepseekRevision || payload.planKey !== state.manualPlanKey) return;
  $("prepare-status").textContent = `正在后台提交${batchLabel}…`;
  const result = await chrome.runtime.sendMessage({ type: webChatType("DEEPSEEK_SEND"), site: preferenceSite(), ...payload, newChat: $("deepseek-mode").value === "new" });
  if (revision !== deepseekRevision) return;
  if (result?.canceled) { deepseekAutoSubmit = null; return; }
  if (result.job && $("deepseek-mode").value === "new") $("deepseek-mode").value = "reuse";
  deepseekJob = result.job;
  if (!result.ok && (!result.attempted || result.blocked)) {
    setWebProcessingStatus(result.error || '提交未成功，请检查网页。');
    deepseekAutoSubmit = null;
    throw new Error(result.error || "提交未成功，可逐条重试或检查回复。");
  }
  setWebProcessingStatus(result.ok?`${batchLabel}已提交，等待回复并保存…`:`${batchLabel}已尝试发送，继续检查回复…`);
}

async function advanceDeepseekSubmission(revision) {
  if (!deepseekAutoSubmit || revision !== deepseekRevision) return;
  ensureManualPlan();
  if (state.running || deepseekAutoSubmit.planKey !== state.manualPlanKey || deepseekAutoSubmit.cues !== state.cues) {
    throw new Error("视频、版本、源字幕或分批设置已变化，自动提交已暂停。");
  }
  if (deepseekAutoSubmit.task === 'segmentation') {
    await runDeepseekOperation(() => submitDeepseekBatch(revision,'segmentation'));
    if (revision === deepseekRevision && deepseekJob) scheduleDeepseekAutoRead(deepseekJob);
    return;
  }
  const next = selectedManualBatchIndices().find(index => remainingManualPositions(state.manualBatches[index]).length) ?? -1;
  if (next < 0) {
    deepseekAutoSubmit = null;
    $("prepare-status").textContent = "整份字幕已翻译完成。";
    renderTranslationPanel();
    return;
  }
  state.manualBatchIndex = next;
  await runDeepseekOperation(() => submitDeepseekBatch(revision));
  if (revision === deepseekRevision && deepseekJob) scheduleDeepseekAutoRead(deepseekJob);
}

function setWebProcessingStatus(text){
  $('prepare-status').textContent=text;
}
function scheduleDeepseekAutoRead(job, delay = 1000) {
  if (!job) return;
  const revision = deepseekRevision;
  clearTimeout(deepseekAutoTimer);
  deepseekAutoJobId = job.id;
  deepseekAutoTimer = setTimeout(async () => {
    if (deepseekAutoJobId !== job.id || deepseekJob?.id !== job.id) return;
    if (deepseekBusy) { scheduleDeepseekAutoRead(job, 1000); return; }
    try {
      const outcome = await runDeepseekOperation(() => readAndSaveDeepseekReply(revision));
      if (outcome.canceled || revision !== deepseekRevision) return;
      if(outcome.retry){
        stopDeepseekAutoRead();
        await runDeepseekOperation(()=>submitDeepseekRetry(outcome.retry,revision));
        if(revision===deepseekRevision&&deepseekJob)scheduleDeepseekAutoRead(deepseekJob);
      } else if (outcome.saved) {
        stopDeepseekAutoRead();
        setWebProcessingStatus(outcome.message || "回复已自动对齐并保存；可以提交下一批。");
        await advanceDeepseekSubmission(revision);
      } else {
        const seconds = Math.floor((Date.now() - job.createdAt) / 1000);
        setWebProcessingStatus(`${outcome.pending} · 已等待 ${seconds} 秒，继续自动检查…`);
        scheduleDeepseekAutoRead(job, 1000);
      }
    } catch (error) {
      if (revision !== deepseekRevision) return;
      setWebProcessingStatus(`${error.message || String(error)}；自动提交和读取已暂停。`);
      stopDeepseekAutoRead();
      deepseekAutoSubmit = null;
      renderTranslationPanel();
    }
  }, delay);
}

async function deepseekAction(action) {
  if (["send", "read"].includes(action) && deepseekBusy) return;
  if (action === "send" && deepseekAutoSubmit) return;
  if (action === "open") {
    try { await deepseekRequest("DEEPSEEK_OPEN",{task:deepseekJob?.task||(processingSegmentation()?'segmentation':'processing')}); } catch (error) { $("prepare-status").textContent = error.message; }
    return;
  }
  if (action === "auto" || action === "cut") {
    if (deepseekAutoSubmit) return;
    ensureManualPlan();
    if (state.running || (action !== "cut" && !selectedManualBatchIndices().length)) return;
    deepseekAutoSubmit = { task:action === "cut" ? "segmentation" : "processing", planKey: state.manualPlanKey, cues: state.cues };
    if (deepseekBusy) {
      renderTranslationPanel();
      return;
    }
  } else if (action !== "read") deepseekAutoSubmit = null;
  const revision = ++deepseekRevision;
  stopDeepseekAutoRead();
  if (action === "release") {
    deepseekJob = null;
    $("prepare-status").textContent = "已停止提交和读取，已保存译文保留。";
    renderTranslationPanel();
    try { await deepseekRequest("DEEPSEEK_RELEASE"); } catch (error) { $("prepare-status").textContent = error.message; }
    return;
  }
  try {
    if (["auto", "cut", "send", "read"].includes(action)) {
      ++googleRevision;
      state.googleRunning = false;
      await chrome.runtime.sendMessage({ type: "GOOGLE_STOP", site: preferenceSite() });
      if (revision !== deepseekRevision) return;
      renderTranslationPanel();
    }
    if(['auto','cut','send'].includes(action)&&deepseekJob?.followup&&['not_sent','blocked'].includes(deepseekJob.status)&&deepseekJob.planKey===state.manualPlanKey){
      const job=deepseekJob;
      await runDeepseekOperation(()=>submitDeepseekRetry({job,prompt:job.retryPrompt,positions:job.positions,lineNumbers:job.lineNumbers},revision));
      if(revision===deepseekRevision&&deepseekJob)scheduleDeepseekAutoRead(deepseekJob);
      return;
    }
    if (action === "auto" || action === "cut") {
      if (deepseekJob?.planKey === state.manualPlanKey && ((deepseekJob.task === "segmentation") === (action === "cut") ) && !["not_sent", "blocked"].includes(deepseekJob.status)) {
        $("prepare-status").textContent = "继续等待已提交批次，保存后自动提交下一批…";
        scheduleDeepseekAutoRead(deepseekJob);
        renderTranslationPanel();
      } else await advanceDeepseekSubmission(revision);
      return;
    }
    let saved = false,retry;
    await runDeepseekOperation(async () => {
      if (action === "send") {
        await submitDeepseekBatch(revision);
      } else if (action === "read") {
        $("prepare-status").textContent = "正在读取回复并检查批次…";
        const outcome = await readAndSaveDeepseekReply(revision);
        if (outcome.canceled || revision !== deepseekRevision) return;
        if(outcome.retry){retry=outcome.retry;return;}
        $("prepare-status").textContent = outcome.saved
          ? "本批回复已对齐并保存。可以提交下一批。"
          : `${outcome.pending}；继续自动等待。`;
        if (outcome.saved) { saved = true; stopDeepseekAutoRead(); }
      }
    });
    if(retry){await runDeepseekOperation(()=>submitDeepseekRetry(retry,revision));if(revision===deepseekRevision&&deepseekJob)scheduleDeepseekAutoRead(deepseekJob);return;}
    if (saved && deepseekAutoSubmit) { await advanceDeepseekSubmission(revision); return; }
    if (revision === deepseekRevision && deepseekJob) scheduleDeepseekAutoRead(deepseekJob);
  } catch (error) {
    if (revision !== deepseekRevision) return;
    deepseekAutoSubmit = null;
    renderTranslationPanel();
    if (action === "read") stopDeepseekAutoRead();
    $("prepare-status").textContent = error.message || String(error);
  }
}

async function importManualReply(text) {
  if (/\bVCS-[a-f0-9]{8}-B\d+\b/iu.test(text)) return applyPreparationReply(text);
  ensureManualPlan();
  if (!text.trim()) throw new Error("剪贴板没有文字");
  $("manual-response").value = text;
  $("manual-details").open = true;
  renderManualPanel();
  await applyManualBatch();
}

async function googleAction(action,onlyCurrent=false) {
  if (action !== "stop" && state.googleRunning) return;
  const revision = ++googleRevision;
  const status = $("prepare-status");
  status.hidden = false;
  if (action === "stop") {
    state.googleRunning = false;
    renderTranslationPanel();
    status.textContent = "已停止获取，可直接重试。";
    await chrome.runtime.sendMessage({ type: "GOOGLE_STOP", site: preferenceSite() });
    return;
  }
  try {
    if (state.running) throw new Error("请先结束 API 翻译");
    const cues = state.cues;
    if (!cues.length) throw new Error("请先读取字幕");
    const sourceCues = sourceCuesForPrompt(cues, state.corrections);
    ensureManualPlan();
    state.googleRunning = true;
    renderTranslationPanel();
    deepseekAutoSubmit = null;
    ++deepseekRevision;
    stopDeepseekAutoRead();
    const settings = { ...state.settings };
    const eligible = new Set(onlyCurrent?(state.manualBatches[state.manualBatchIndex]||[]).map(position=>cues[position].id):selectedBatchCueIds());
    const batch = cues.map((cue, index) => index).filter(position => eligible.has(cues[position].id)
      && !Object.hasOwn(state.translations, cues[position].id));
    if (!batch.length) { status.textContent = "所选批次已翻译完成。"; return; }
    const key = manualCacheKey();
    await rememberTranslationInvocation("google", settings, batch.length);
    if (revision !== googleRevision || key !== manualCacheKey() || cues !== state.cues) return;
    const targetLanguage = googleLanguage(settings.targetLanguage);
    const requestMarker = `VCT-G-${crypto.randomUUID()}`;
    const mapped = new Map();
    let warning = "";
    const coreNumbers = new Map(batch.map(position => [position, position + 1]));
    const batches = planGoogleChunks(sourceCues, batch, settings, requestMarker, 4500, coreNumbers);
    if (batches.some(chunk => chunk.text.length > 4500)) warning = "部分字幕或上下文较长，谷歌网页可能无法处理完整内容。";
    for (const [batchIndex, initial] of batches.entries()) {
      const positions = initial.entries.filter(entry => !entry.context).map(entry => entry.position);
      let missing = positions;
      for (let round = 0; round < 3 && missing.length; round++) {
        const repairSize = round === 2 ? 5 : 10;
        const groups = Array.from({ length: Math.ceil(missing.length / repairSize) },
          (_, index) => missing.slice(index * repairSize, (index + 1) * repairSize));
        const chunks = round ? groups.flatMap((group, index) => planGoogleChunks(sourceCues, group, settings,
          `${requestMarker}-B${batchIndex + 1}-R${round}-G${index}`, 4500, coreNumbers)) : [initial];
        for (const chunk of chunks) {
          if (revision !== googleRevision) return;
          status.textContent = `${round ? "正在补译" : "正在翻译"} · 第 ${batchIndex + 1}/${batches.length} 批 · 本次 ${chunk.count} 条 · 已保存 ${mapped.size}/${batch.length} 条…`;
          const result = await chrome.runtime.sendMessage({ type: "GOOGLE_TRANSLATE", site: preferenceSite(), text: chunk.text,
            entries: chunk.entries, targetLanguage });
          if (revision !== googleRevision || result?.canceled) return;
          if (!result?.ok) throw new Error(result?.error || "谷歌翻译失败");
          warning = result.warning || warning;
          if (key !== manualCacheKey() || cues !== state.cues || state.running
              || targetLanguage !== googleLanguage(state.settings.targetLanguage)) {
            throw new Error("视频、源字幕、版本或目标语言已变化，当前结果未导入；请回到原版本后重试。");
          }
          const allowed = new Set(chunk.entries.filter(entry => !entry.context).map(entry => entry.cueId));
          for (const [id, value] of result.translations) {
            if (!allowed.has(id) || !value?.trim()) continue;
            mapped.set(id, value); state.translations[id] = value;
          }
          if (!result.translations.length) continue;
          state.failed = state.failed.filter(id => !mapped.has(id));
          await persistTranslations();
          renderAll();
          scheduleOverlay();
        }
        missing = positions.filter(position => !mapped.has(cues[position].id));
      }
    }
    const missing = batch.filter(position => !mapped.has(cues[position].id));
    if (missing.length) {
      status.textContent = `已保存 ${mapped.size}/${batch.length} 条；仍缺 ${missing.length} 条，可重试或手动导入。${warning}`;
      return;
    }
    status.textContent = `所选批次翻译完成，本次已保存 ${mapped.size} 条。${warning}`;
  } catch (error) {
    if (revision === googleRevision) status.textContent = error.message || String(error);
  } finally {
    if (revision === googleRevision) { state.googleRunning = false; renderTranslationPanel(); }
  }
}

function backupCurrentProject() {
  const project = { format: "vcaption-local-project", schemaVersion: 1, title: state.title,
    mode: state.view, segmentationEnabled: state.settings.englishSegmentationEnabled,
    cues: state.cues, originalCues: state.baseCues, rawCues: state.rawCues,
    style: state.settings.style, videoContext: currentVideoContext(),
    ...saveTranslation(state.translationRecord, { batchRequests: state.batchRequests, translations: state.translations, translationRanges:state.translationRanges, corrections: state.corrections, notes: state.notes, translationReferences: state.translationReferences,
      failed: state.failed, lastInvocation: state.lastInvocation }) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url;
  link.download = `${(state.title || "字幕工程").replace(/[<>:"/\\|?*]/gu, "_")}.vcaption.json`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function readManualClipboard() {
  let text;
  try { text = await navigator.clipboard.readText(); }
  catch {
    $("manual-details").open = true;
    $("manual-response").focus();
    toast("浏览器未允许读取剪贴板；按 Ctrl+V 粘贴即可自动导入");
    return;
  }
  await importManualReply(text);
}

async function applyManualBatch(parsed) {
  if(!parsed && /\bVCS-[a-f0-9]{8}-B\d+\b/iu.test($("manual-response").value))return applyPreparationReply($("manual-response").value);
  if (state.running) throw new Error("请先结束或取消 API 翻译，再导入网页回复");
  ensureManualPlan();
  const { body, references, unrecognized } = parsed ? { body: "", references: parsed.references || [], unrecognized: parsed.unrecognizedReferences || [] }
    : splitTranslationReferences(normalizeManualReply($("manual-response").value));
  let text = body;
  if (!parsed && text === "无备注" && !references.length && !unrecognized.length) return toast("本次没有需要添加的备注，已有内容保留");
  const batch = state.manualBatches[state.manualBatchIndex];
  if (!parsed && !/\bVCT-[a-f0-9]{8}-B\d+of\d+\b/iu.test(text)) {
    const marker = state.lastCopiedManual?.key === manualCacheKey() ? state.lastCopiedManual.marker
      : manualBatchMarker(manualCacheKey(), state.cues, batch, state.manualBatchIndex, state.manualBatches.length);
    text = `批次标识: ${marker}\n${text}`;
  }
  const result = parsed ?? parseManualResponses(text, manualCacheKey(), state.cues, state.manualBatches, state.batchRequests, (typeof localMode !== "undefined" && localMode) ? localProject.originalCues : state.baseCues);
  const intent=state.workflowReplyIntent;
  const intended=Boolean(intent?.markers.includes(result.marker?.toLowerCase()) && (result.requestPositions || result.batch).every(pos=>intent.ids.includes(state.cues[pos].id)));
  selectWorkflowTasks(result,intended?intent.fields:{translation:true,notes:true,wordFix:workflowTasks(state.settings).wordFix},state.cues,state.corrections);
  if(state.site==="youtube"&&!localMode&&(result.translationRanges?.size||result.mergedBlankIds?.size||result.standaloneBlankIds?.size))prepareMergedSubtitleImport(result,state.cues,state.translations,state.translationRanges,state.youtubePanelExperience?.optimizeImport);
  if(result.areas?.has('润色')&&!result.mapped.size&&!result.corrections.size&&!result.notes.size&&!references.length&&!unrecognized.length&&!result.unmatchedRepairs?.length){
    state.polishNotice='无需修改，已有译文保留';$('manual-response').value='';renderPolishPanel();toast(state.polishNotice);return;
  }
  if (result.mergePrepared&&(result.standaloneBlankIds?.size||result.protectedMergedIds?.size)&&!result.mapped.size&&!result.corrections.size&&!result.notes?.size&&!references.length&&!unrecognized.length&&!result.unmatchedRepairs?.length)
    throw new Error(result.protectedMergedIds?.size?"这次回复未覆盖完整的合并组，原译文和回复已保留":"没有可回填的编号译文，请补齐缺译编号；原回复已保留");
  if (!result.article && !result.mapped.size && !result.corrections.size && !result.notes?.size && !references.length && !unrecognized.length && !result.unmatchedRepairs?.length) return toast("没有新增译文或备注，已有内容保留");
  const { batch: importedBatch, batchIndex } = result;
  const previousBatchIndex = state.manualBatchIndex;
  if(!workflowTasks(state.settings).translation){
    const key=state.cacheKey+JSON.stringify(workflowTasks(state.settings));state.workflowCompleted ||= {};state.workflowCompleted[key] ||= new Set();
    const positions=result.requestPositions || importedBatch;
    const missing=workflowMissing(result,state.cues,positions,workflowTasks(state.settings));
    for(const pos of positions)if(!missing.includes(pos))state.workflowCompleted[key].add(state.cues[pos].id);
  }
  const noteUpdate = updateSubtitleNotes(state.notes, result.notes);
  const hasWrittenNotes = [...(result.notes?.values() || [])].some(note => Boolean(note));
  const changeSummary = [result.mapped.size ? `${result.areas?.has("润色") ? result.areas.has("译文") ? "译文／润色" : "润色" : "译文"}：${translationChangeSummary(state.translations, result.mapped)}` : "",
    hasWrittenNotes ? noteUpdate.summary : ""].filter(Boolean).join("；");
  const importSummary = { key: state.cacheKey, versionId: state.translationRecord.id, summary: changeSummary };
  for (const [id, value] of result.mapped) state.translations[id] = value;
  applyImportedCorrections(result.corrections);
  state.translationRanges=updateTranslationRanges(state.translationRanges,state.cues,result.mapped.keys(),result.translationRanges,state.translations);
  if(result.splitBackups)state.mergedSplitBackups={...state.mergedSplitBackups,...result.splitBackups};
  state.notes = noteUpdate.notes;
  const referenceConflicts = translationReferenceConflicts(state.translationReferences, references).length;
  state.translationReferences = mergeTranslationReferences(state.translationReferences, references, unrecognized);
  state.failed = state.failed.filter((id) => !result.mapped.has(id));
  const multiBatch = new Set(result.batchIndices || []).size > 1;
  const combinedPositions = workflowTasks(state.settings).translation ? result.translationPositions : result.requestPositions;
  const remaining = remainingManualPositions(multiBatch ? combinedPositions || importedBatch : importedBatch);
  const polishOnly = result.areas?.has('润色') && !result.areas?.has('译文');
  await persistTranslations();
  const advanced = !polishOnly && !processingSegmentation() && result.mapped.size > 0 && !remaining.length && previousBatchIndex === batchIndex && advanceManualBatch(batchIndex);
  state.lastImport = importSummary;
  $("manual-prompt").value = "";
  if(!result.unmatchedRepairs?.length&&!unrecognized.length&&!result.protectedMergedIds?.size)$("manual-response").value = "";
  if(unrecognized.length||result.protectedMergedIds?.size)$("manual-details").open=true;
  state.manualNotice = advanced ? '本批翻译已导入，已选中下一批'
    : multiBatch ? (remaining.length ? `本次导入涉及的批次还缺 ${remaining.length} 条译文` : '本次导入涉及的批次已完成')
    : remaining.length ? `第 ${batchIndex+1} 批尚有未译条目` : `第 ${batchIndex+1} 批已导入，保留当前批次`;
  if(advanced || state.webChatProvider==='chatgpt')$('prepare-status').textContent=state.manualNotice;
  renderAll();

  scheduleOverlay();
  toast(`已保存：${[changeSummary, result.protectedMergedIds?.size ? "有编号未覆盖完整的合并组，相关原译文已保留" : "", result.corrections.size ? `原文修正 ${result.corrections.size} 条` : "", references.length ? `翻译参考 ${references.length} 条` : "", referenceConflicts ? `${referenceConflicts} 条译法不一致，已一并保留，请核对` : "",unrecognized.length?`${unrecognized.length} 条翻译参考未识别，原文已保留`:""].filter(Boolean).join("；")}${result.unmatchedRepairs?.length ? `；${result.unmatchedRepairs.length} 项修复未找到原文，回复已保留` : ""}`);

}

let preparationPlan=null,preparationSource=null,preparationStatusSource=null;
function selectedPreparationBatches(plan){
  const index=plan.batches.findIndex(batch=>batch.marker===state.preparationBatchMarker);
  return index<0?plan.batches:state.preparationContinuous?plan.batches.slice(index):[plan.batches[index]];
}
function preparationBatchLabel(plan,batch){
  const {issue,imported}=wordBatchStatus(plan,batch);
  return issue?' · 需检查':imported?' · 已切分':'';
}
function preparationSignature() {
  const s=state.settings;
  const source=state.baseCues||state.rawCues;
  const cache=preparationSignature.cache;
  if(cache?.source!==source||cache?.raw!==state.rawCues||cache?.length!==source.length){
    preparationSignature.cache={source,raw:state.rawCues,length:source.length,revision:(cache?.revision||0)+1};
  }
  return [state.sourceSnapshotKey,preparationSignature.cache.revision,s.cutLongWords,s.cutBatchWords,s.cutLocalEnabled,s.cutPauseEnabled,s.cutGrammarEnabled,s.cutPauseSeconds,s.cutGrammarStrategy,s.hideBracketNotes,s.maskCensored,s.segmentationLanguage,JSON.stringify(state.corrections||{})].join('|');
}
function currentWordPlan(){
  const signature=preparationSignature();
  if(preparationSource!==signature||!preparationPlan){
    const previous=preparationPlan?wordPlanProgress(preparationPlan):null;
    const sourceSettings={...state.settings,removeRollup:!state.wordPlan?.sourceRepaired};
    const source=segmentationSourceCues(state.rawCues,state.baseCues?.length?state.baseCues:state.rawCues,state.corrections,sourceSettings);
    preparationPlan=makeWordPlan(source,sourceSettings);
    preparationPlan.sourceRepaired=Boolean(state.wordPlan?.sourceRepaired);

    preparationPlan.rawCount=state.rawCues.length;preparationSource=signature;
    if(!state.wordPlan?.progress&&!state.cuttingProgress&&state.wordPlan){
      const ends=state.baseCues.map(cue=>cue.wordRange?.[1]);
      const results={};
      if(!state.wordPlan.localOnly&&ends.every(Number.isInteger)&&ends.at(-1)===preparationPlan.stream.words.length){
        let cursor=0;
        for(const batch of preparationPlan.batches){
          const selected=[];
          for(const region of batch.regions){
            while(ends[cursor]<region.first)cursor++;
            while(ends[cursor]<=region.last)selected.push(ends[cursor++]);
          }
          results[batch.marker]={ends:selected};
        }
      }
      state.cuttingProgress={key:preparationPlan.key,results,localApplied:true};
    }
    const progress=[state.cuttingProgress,state.wordPlan?.progress,previous].find(saved=>saved?.key===preparationPlan.key);
    restoreWordProgress(preparationPlan,progress);
  }
  return preparationPlan;
}
async function persistCuttingProgress(plan){
  const key=state.sourceSnapshotKey,source=(await readRecords(key))[key];
  if(key!==state.sourceSnapshotKey)return false;
  const progress=wordPlanProgress(plan);
  await saveRecord(key,{...source,cuttingProgress:progress});
  if(key!==state.sourceSnapshotKey)return false;
  state.cuttingProgress=progress;
  if(localMode){localProject.cuttingProgress=progress;publishLocalResult();}
  return true;
}
function renderCuttingPanel() {
  renderTranslationMethod();
  if(!processingSegmentation())return;
  const signature=preparationSignature();
  if(preparationStatusSource!==signature){$('prepare-status').textContent='';preparationStatusSource=signature;}
  const locked=captionEditingLocked(),hasSource=Boolean(state.rawCues.length);
  $('prepare-open').hidden=state.settings.cutProvider==='api';
  $('prepare-local-apply').disabled=locked||!hasSource||!state.settings.cutLocalEnabled;
  for(const [id,field] of [['prepare-target','cutLongWords'],['prepare-budget','cutBatchWords']]) {
    if(document.activeElement!==$(id))$(id).value=String(state.settings[field]);$(id).disabled=locked;
  }
  for(const id of ['prepare-retry'])$(id).disabled=locked||!hasSource;
  $('prepare-local').checked=state.settings.cutLocalEnabled;
  $('prepare-local').disabled=locked;
  for(const [id,key] of [['prepare-pause','cutPauseEnabled'],['prepare-grammar','cutGrammarEnabled']]){
    $(id).checked=state.settings[key]!==false;$(id).disabled=locked||!state.settings.cutLocalEnabled;
  }
  $('prepare-stop').disabled=!state.running&&!deepseekAutoSubmit&&!deepseekJob;

  if(!hasSource){$('prepare-summary').textContent='';$('prepare-counts').textContent='请先读取字幕';$('prepare-failures').hidden=true;return;}
  try {
    const plan=currentWordPlan(),failures=plan.batches.filter(batch=>wordBatchStatus(plan,batch).issue);
    if(!plan.batches.some(batch=>batch.marker===state.preparationBatchMarker)){
      const firstPending = plan.batches.find(batch=>wordBatchStatus(plan,batch).pending);
      state.preparationBatchMarker = firstPending ? firstPending.marker : (plan.batches[0]?.marker || '');
    }
    const menu=$('prepare-batch');
    const labels=plan.batches.map((batch,index)=>'第 '+(index+1)+' 批'+batchTimeLabel(plan.stream.words[batch.first-1],plan.stream.words[batch.last-1])+' · '+batch.first+'-'+batch.last+preparationBatchLabel(plan,batch));
    if(menu.options.length!==labels.length||labels.some((label,i)=>menu.options[i].text!==label||menu.options[i].value!==plan.batches[i].marker))
      menu.replaceChildren(...labels.map((label,i)=>new Option(label,plan.batches[i].marker)));
    $('prepare-batch').value=state.preparationBatchMarker;$('prepare-batch').disabled=locked;
    const pending=plan.batches.filter(batch=>wordBatchStatus(plan,batch).pending);
    const imported=plan.batches.filter(batch=>wordBatchStatus(plan,batch).imported).length;
    if(!plan.summary){
      const corrected=state.baseCues.map(cue=>({...cue,text:state.corrections[cue.id]??cue.text}));
      const options={...state.settings,removeRollup:false};
      const longCount=corrected.filter(cue=>prepareWordStream([cue],options).words.length>plan.threshold).length;
      plan.summary={longCount,breaks:state.wordPlan?sentenceBoundaryViolations(corrected).length:0};
    }
    const {longCount,breaks}=plan.summary;
    $('prepare-summary').textContent=longCount?'· 较长 '+longCount+' 条':'';
    const progress='待切分 '+pending.reduce((count,batch)=>count+batch.wordCount,0)+' 词／'+pending.length+' 批';
    $('prepare-counts').textContent=`已处理 ${imported}/${plan.batches.length} 批${pending.length?' · '+progress:''}${failures.length?' · 需检查 '+failures.length+' 批':''}`;
    if(breaks){
      $('prepare-summary').textContent='· '+breaks+' 处句末尚未切开';
      $('prepare-counts').textContent+=' · 可重新应用切分';
    }
    $('prepare-retry').disabled=locked||!failures.length;
    $('prepare-failures').hidden=!failures.length;
    $('prepare-failures').textContent=failures.map(batch=>'第 '+(plan.batches.indexOf(batch)+1)+' 批：'+(plan.results[batch.marker].failed||plan.results[batch.marker].warning)).join('；');
    renderCuttingComparison(plan);
  } catch(error){$('prepare-counts').textContent=error.message;}
}
function renderCuttingComparison(plan){
  if(!$('prepare-comparison').open)return;
  const local=completeWordPlan(localWordPlan(plan)).cues;
  const ready=plan.batches.every(batch=>plan.results[batch.marker]);
  const current=ready?completeWordPlan(plan).cues:local;

  const boundaries=new Map(local.map(c=>c.wordRange));
  const selected=[];
  for(const cue of current){
    const [first,last]=cue.wordRange;
    if(last-first+1>plan.threshold||boundaries.get(first)!==last)selected.push(cue);
    if(selected.length===30)break;
  }
  let cursor=0;
  const elements=selected.map(cue=>{
    const item=document.createElement('div');item.className='cut-comparison-item';
    const jump=document.createElement('button');jump.className='text-button';
    const long=cue.wordRange[1]-cue.wordRange[0]+1>plan.threshold;
    jump.textContent=`${Math.floor(cue.start/60)}:${String(Math.floor(cue.start%60)).padStart(2,'0')} · ${long?'仍然过长':'切点已调整'}`;
    jump.onclick=()=>messageToVideo('SEEK',{time:Math.max(0,cue.start+(state.subtitleOffset||0)-.5)}).catch(error=>toast(error.message));
    while(local[cursor]?.wordRange[1]<cue.wordRange[0])cursor++;
    const overlap=[];
    for(let i=cursor;i<local.length&&local[i].wordRange[0]<=cue.wordRange[1];i++)overlap.push(local[i].text);
    const before=document.createElement('div'),after=document.createElement('div');
    before.className='muted';before.textContent='本地：'+overlap.join(' ｜ ');
    after.textContent=(ready?'优化：':'待检查：')+cue.text;
    item.append(jump,before,after);return item;
  });
  if(!elements.length){const text=document.createElement('p');text.className='muted';text.textContent='没有剩余长段或切点变动';elements.push(text);}
  if(selected.length===30){const text=document.createElement('p');text.className='muted';text.textContent='先显示前30处；优化后会更新问题列表';elements.push(text);}
  $('prepare-comparison-list').replaceChildren(...elements);
}
async function activateLocalPreparation(reapply=false){
  if(!reapply&&state.wordPlan)return;
  const plan=currentWordPlan();
  if(!reapply&&(plan.localApplied||Object.keys(plan.results).length))return;
  if(await applyPreparedLayout(localWordPlan(plan)))plan.localApplied=true;
}
async function startPreparation(continuous=false){
  if(captionEditingLocked())throw new Error('请先停止正在进行的任务');
  state.preparationContinuous=continuous;
  const plan=currentWordPlan();
  if(!continuous&&!state.preparationBatchMarker)state.preparationBatchMarker=(plan.batches.find(batch=>wordBatchStatus(plan,batch).pending)||plan.batches[0])?.marker||'';
  for(const batch of selectedPreparationBatches(plan))if(plan.results[batch.marker]&&wordBatchStatus(plan,batch).pending)plan.results[batch.marker].retry=true;
  await runPreparation();
}

async function runPreparation(retry=false) {
  if(captionEditingLocked())throw new Error('请先停止正在进行的任务');
  const plan=currentWordPlan();
  if(retry||!plan.batches.some(batch=>!plan.results[batch.marker]))for(const batch of selectedPreparationBatches(plan)){
    const result=plan.results[batch.marker];
    if(result&&(wordBatchStatus(plan,batch).pending||(retry&&wordBatchStatus(plan,batch).issue)))result.retry=true;
  }
  if(!plan.batches.length)return applyPreparedLayout(localWordPlan(plan));
  if(state.settings.cutProvider==='api')return runPreparationApi();
  $('web-chat-provider').value=state.settings.cutProvider;
  await changeWebChatProvider();
  return deepseekAction('cut');
}
async function copyPreparationPrompt(prepareOnly=false){
  if(captionEditingLocked())throw new Error('请先停止正在进行的任务');
  const plan=currentWordPlan();
  const batch=plan.batches.find(b=>b.marker===state.preparationBatchMarker)||plan.batches[0];
  if(!batch){$('prepare-status').textContent='没有需要提交的切分段落';return;}
  const text=wordPlanPrompt(plan,batch,{...state.settings,videoContext:{...state.videoContext,videoTitle:state.title}});
  $('manual-prompt').value=text;
  if(prepareOnly)return {prompt:text,task:'segmentation'};
  $('manual-details').open=true;
  let copied=false;
  try{await copyToClipboard(text);copied=true;}catch{$('manual-tools').open=true;$('manual-prompt').focus();$('manual-prompt').select();}
  const imported=plan.batches.filter(b=>wordBatchStatus(plan,b).imported).length;
  const retained=/\bVCS-[a-f0-9]{8}-B\d+\b/iu.test($('manual-response').value);
  $('prepare-status').textContent=copied?`${retained?'框中回复尚未导入；':''}已导入 ${imported}/${plan.batches.length} 批 · 当前复制第 ${plan.batches.indexOf(batch)+1} 批 · ${batch.wordCount} 词；回复用粘贴并导入`:'切分 Prompt 已生成；自动复制失败，请从展开的提示词框手动复制';
  return copied;
}
async function applyPreparationReply(text){
  if(state.running||state.googleRunning||deepseekBusy||(deepseekAutoSubmit&&deepseekAutoSubmit.task!=='segmentation'))throw new Error('请先停止正在进行的任务');
  const plan=currentWordPlan();
  const previousResults=structuredClone(plan.results);
  $('manual-response').value=text;
  $('prepare-details').open=true;
  try {
    importWordReply(plan,text);
    if(!await persistCuttingProgress(plan))throw new Error('保存期间源字幕已变化，本次未推进批次');
  } catch(error) {
    plan.results=previousResults;
    $('prepare-status').textContent=`未导入：${error.message}；回复已保留，可检查后重新导入`;
    throw error;
  }
  if(deepseekJob?.task==='segmentation'){
    stopDeepseekAutoRead();++deepseekRevision;deepseekAutoSubmit=null;
    await deepseekRequest('DEEPSEEK_RELEASE',{id:deepseekJob.id});deepseekJob=null;
  }
  $('manual-response').value='';
  const next=plan.batches.find(b=>!plan.results[b.marker]);
  if(next)state.preparationBatchMarker=next.marker;
  else await applyPreparedLayout(plan);
  renderCuttingPanel();
  if(next)$('prepare-status').textContent='已导入，已选中待切分批次';
}
async function readPreparationWebReply(revision){
  const sourceKey=state.sourceSnapshotKey,job=deepseekJob,plan=currentWordPlan();
  if(job.sourceKey!==sourceKey||!plan.batches.some(b=>b.marker===job.marker))throw new Error('切分源字幕已变化，未导入网页回复');
  const result=await chrome.runtime.sendMessage({type:webChatType('DEEPSEEK_READ'),site:preferenceSite()});
  if(revision!==deepseekRevision||result?.canceled)return {canceled:true};
  if(sourceKey!==state.sourceSnapshotKey)throw new Error('切分源字幕已变化');
  if(!result?.ok&&result?.pending)return {pending:result.error};
  if(result?.blocked)throw new Error(result.error);
  if(result?.ok&&result.job?.marker!==job.marker)throw new Error('切分任务已变化，未导入');
  try {
    if(!result?.ok)throw new Error(result?.error||'无法读取切分回复');
    $('manual-response').value=result.text;importWordReply(plan,result.text);
  } catch(error){
    if(error.message?.includes('No tab with id') || error.message?.includes('无法读取')){
      $('prepare-status').textContent='聊天页面未连接或已关闭，请打开聊天检查。';
    }else{
      failWordBatch(plan,job.marker,error);
    }
  }
  if(!await persistCuttingProgress(plan))return {canceled:true};
  await deepseekRequest('DEEPSEEK_RELEASE',{id:job.id});deepseekJob=null;
  if(state.preparationBatchMarker&&!state.preparationContinuous)deepseekAutoSubmit=null;
  if(!plan.results[job.marker]){deepseekAutoSubmit=null;return {saved:false,message:$('prepare-status').textContent};}
  if(plan.batches.every(b=>plan.results[b.marker])){
    if(!await applyPreparedLayout(plan))return {canceled:true};
    deepseekAutoSubmit=null;renderTranslationPanel();
  }else {
    const failure=plan.results[job.marker].failed;
    $('prepare-status').textContent=failure?`第 ${plan.batches.findIndex(b=>b.marker===job.marker)+1} 批未导入：${failure}；保留已有结果，可重试`:`回复已导入 · ${Object.keys(plan.results).length}/${plan.batches.length} 批${plan.results[job.marker].warning?'；'+plan.results[job.marker].warning:''}`;
    renderCuttingPanel();
  }
  return {saved:true,message:$('prepare-status').textContent};
}
async function applyPreparedLayout(plan){
  const previous={cues:state.baseCues,translations:{...state.translations},translationRanges:{...state.translationRanges},corrections:{...state.corrections},notes:{...state.notes},translationOriginals:{...state.translationOriginals}};
  const retainedPlan=plan.localOnly?{...plan,localOnly:false,results:{}}:plan;
  let prepared;
  try{prepared=completeWordPlan(plan);}
  catch(error){$('prepare-status').textContent=`未应用：${error.message}；当前字幕保留。`;throw error;}
  const {cues:preparedCues,failedCount,warningCount,wordPlan:savedPlan}=prepared;
  const rawCues=prepared.rawCues??state.rawCues;
  const cues=localMode?normalizeProject({cues:preparedCues}).cues:preparedCues;
  const context=subtitleContext(),sourceKey=state.sourceSnapshotKey,retainedReferences=state.translationReferences??"";
  const analysis={videoId:state.videoId,rawCues,cues,title:state.title,wordPlan:savedPlan};
  if (state.cacheKey) await persistTranslations();
  if (sourceKey !== state.sourceSnapshotKey) return false;
  if(!localMode && state.savedSubtitleId){
    const saved=await subtitleLibrary.saveAnalysis(context,state.savedSubtitleId,analysis);
    if(sourceKey!==state.sourceSnapshotKey)return false;
    if (!await applyCueMode(saved,{keepWebTask:true})) return false;
  }else if(localMode||selectedTrack()?.id==='local'){
    const nextProject=localMode?applyProjectAnalysis({...localProject,rawCues,cues:state.baseCues,translations:state.translations,translationRanges:state.translationRanges,corrections:state.corrections,notes:state.notes,translationReferences:state.translationReferences,id:state.translationRecord.id,translationOriginals:state.translationOriginals,batchRequests:state.batchRequests},cues,savedPlan):null;
    const snapshot=makeSourceSnapshot({videoId:state.videoId,sourceId:`${state.sourceId.split('|ai:')[0]}|ai:${savedPlan.key}`,rawCues,cues,title:state.title,site:state.site||'local'});
    await saveRecord(snapshot.key,{...snapshot.value,analysis:'ai-word-boundaries-v1',wordPlan:savedPlan});
    if (sourceKey !== state.sourceSnapshotKey) return false;
    state.sourceId=snapshot.value.sourceId;state.sourceSnapshotKey=snapshot.key;state.baseCues=cues;state.rawCues=rawCues;
    state.wordPlan=savedPlan;state.cuttingProgress=savedPlan.progress;state.cacheKey=null;state.translationRecord=restoreTranslation(null);loadTranslationRecord();
    state.cues=shiftCueTimes(cues,state.subtitleOffset);state.timedCues=state.cues.filter(c=>Number.isFinite(c.start));
    if(localMode)localProject={...nextProject,id:state.translationRecord.id,translationOriginals:state.translationOriginals,batchRequests:state.batchRequests};
    await restoreTranslations();
  }else throw new Error('请先保存源字幕，再执行 AI 整理');
  Object.assign(state,remapTranslationLayout(previous,cues));
  const currentReferences=splitTranslationReferences(`翻译参考:\n${state.translationReferences??""}`);
  state.translationReferences=mergeTranslationReferences(retainedReferences,currentReferences.references,currentReferences.unrecognized);
  await persistTranslations();
  if(localMode||selectedTrack()?.id==='local')await pruneAnalysisSnapshots({key:state.sourceSnapshotKey,value:{videoId:state.videoId,sourceId:state.sourceId}});
  preparationPlan=retainedPlan;delete preparationPlan.summary;preparationSource=preparationSignature();
  const completed=plan.localOnly?0:plan.batches.length-failedCount;
  preparationStatusSource=preparationSignature();
  $('prepare-status').textContent=`已保存 ${cues.length} 条 · ${plan.localOnly?'本地切分':'AI 已导入 '+completed+' 批'}${failedCount?' · '+failedCount+' 批未导入':''}${warningCount?' · '+warningCount+' 批需检查':''}`;
  renderAll();scheduleOverlay();
  return true;
}
async function applyTranslationProgress(progress){
  state.translations=progress.translations;state.translationRanges=progress.translationRanges;state.corrections=progress.corrections;
  if(progress.notes)state.notes=progress.notes;
  if(progress.splitBackups)state.mergedSplitBackups={...state.mergedSplitBackups,...progress.splitBackups};
  state.translationReferences=progress.translationReferences;state.failed=progress.failed;
  updateTranslationProgress(progress.completed,progress.total,progress.lastError);
  await persistTranslations();renderList();renderExportPreview();scheduleOverlay();
}

async function runPreparationApi(){
  if(captionEditingLocked())throw new Error('请先停止正在进行的任务');
  state.settings=localMode?withLocalProjectSettings(await loadSettings('local')):await loadSettings(state.site||'youtube');
  const plan=currentWordPlan();let sourceKey=state.sourceSnapshotKey;
  if(!plan.batches.length)return applyPreparedLayout(plan);
  const settings=resolveApiTranslationSettings(settingsWithVideoContext(state.settings));
  if(!settings.apiKey?.trim())throw new Error('请先配置 API，或复制前置 Prompt 到网页 AI');
  if(!await ensureApiHostPermission(settings.apiBaseUrl))throw new Error('API 网站未授权');
  ++googleRevision; state.googleRunning = false;
  await chrome.runtime.sendMessage({type:'GOOGLE_STOP',site:preferenceSite()}).catch(()=>{});
  if (sourceKey !== state.sourceSnapshotKey) return false;
  resetApiPreview();
  state.running=true;state.paused=false;state.abortController=new AbortController();const controller=state.abortController;
  apiTimer = setInterval(renderApiElapsed, 200);
  renderTranslationPanel();
  try{
    for(const batch of selectedPreparationBatches(plan)){
      if(sourceKey!==state.sourceSnapshotKey||controller.signal.aborted)return false;
      if(!wordBatchStatus(plan,batch).queued)continue;
      if (state.paused) await new Promise(resolve => {state.resumeWaiter=resolve;});
      if(sourceKey!==state.sourceSnapshotKey||controller.signal.aborted)return false;
      const label=`切分优化 ${plan.batches.indexOf(batch)+1}/${plan.batches.length} 批 · ${batch.wordCount} 词`;
      state.apiCurrent={label,startedAt:Date.now()};state.apiPreviewOutput='';state.apiPreviewReasoning='';
      $('prepare-status').textContent=label;renderApiPreview();
      try {
        const text=await requestTranslation(wordPlanPrompt(plan,batch,{...state.settings,videoContext:{...state.videoContext,videoTitle:state.title}}),settings,controller.signal,{onChunk:chunk=>{
          if(sourceKey!==state.sourceSnapshotKey||controller.signal.aborted)return;
          state.apiPreviewOutput=(state.apiPreviewOutput+(chunk.contentDelta||'')).slice(-6000);
          state.apiPreviewReasoning=(state.apiPreviewReasoning+(chunk.reasoningDelta||'')).slice(-6000);
          scheduleApiPreviewText();
        }});
        if(sourceKey!==state.sourceSnapshotKey||controller.signal.aborted){finishApiBatch({canceled:true});return false;}
        importWordReply(plan,text);finishApiBatch({output:text});
      } catch(error) {
        finishApiBatch({error:controller.signal.aborted?'':error.message,status:error.status,output:error.partialContent,canceled:controller.signal.aborted});
        if(controller.signal.aborted||sourceKey!==state.sourceSnapshotKey)return false;
        failWordBatch(plan,batch.marker,error);renderCuttingPanel();
        if(error.status||error.code==='API_REQUEST_FAILED'||error.code==='API_TIMEOUT'){await persistCuttingProgress(plan);throw error;}
      }
      if(!await persistCuttingProgress(plan))return false;
    }
  }catch(error){
    if(sourceKey===state.sourceSnapshotKey&&!controller.signal.aborted){
      state.apiRunNotice='处理已中断，已保存结果保留。';
      $('prepare-status').textContent=state.apiRunNotice;
      $('translate-error').textContent=error.message||String(error);$('translate-error').hidden=false;
      renderApiPreview();
    }
    throw error;
  }finally{clearInterval(apiTimer);apiTimer=null;if(state.abortController===controller){state.running=false;state.paused=false;state.abortController=null;renderTranslationPanel();}}
  if(sourceKey!==state.sourceSnapshotKey||controller.signal.aborted)return false;
  renderCuttingPanel();
  if(!plan.batches.every(b=>plan.results[b.marker]))return true;
  return applyPreparedLayout(plan);
}

async function copyWorkflowPrompt(kind,fields,target) {
  if(captionEditingLocked())throw new Error("请先停止处理任务");
  ensureManualPlan();
  const batches=promptBatchIndices().map(index=>{
    const batch=state.manualBatches[index];
    const positions=[],numbers=[];
    batch.forEach((pos,i)=>{
      if(kind==="polish"&&!Object.hasOwn(state.translations,state.cues[pos].id))return;
      positions.push(pos);numbers.push(i+1);
    });
    return {positions,numbers,marker:recordManualMarker(manualCacheKey(),state.cues,batch,index,state.manualBatches.length)};
  }).filter(batch=>batch.positions.length);
  if(!batches.length)throw new Error("没有可处理的字幕");
  const text=buildWorkflowPrompt(state.cues,batches,settingsWithVideoContext(state.settings),state.sourceLanguage,kind,fields,state.translations,state.translationRanges);
  if(kind==="polish") for(const batch of batches)state.batchRequests[batch.marker.toLowerCase()].polishIds=batch.positions.map(pos=>state.cues[pos].id);
  $(target).value=text;
  state.workflowReplyIntent={fields:kind==="polish" ? {repair:false,translation:true,notes:false} : fields,markers:batches.map(batch=>batch.marker.toLowerCase()),ids:batches.flatMap(batch=>batch.positions.map(pos=>state.cues[pos].id))};
  const count=batches.reduce((sum,batch)=>sum+batch.positions.length,0);
  if(kind==="polish") { state.polishNotice=`已复制 ${batches.length} 批、${count} 条，等待润色回复`; }
  if(kind==="notes")state.noteNotice=`已复制 ${batches.length} 批备注，等待回复`;
  renderPolishPanel();
  await persistTranslations();
  try { await copyToClipboard(text); }
  catch { $(target).closest("details").open=true;$(target).focus();$(target).select();return toast("自动复制失败，请从提示词框手动复制"); }
  toast(`已复制 ${batches.length} 批处理提示词`);
}

async function copyNotePrompt() {
  return copyWorkflowPrompt("notes",{repair:false,translation:false,notes:true},"manual-prompt");
}

async function copyPolishBatch() {
  return copyWorkflowPrompt("polish",{repair:false,translation:true,notes:false,sourceReference:state.panelPreferences.polishOriginal!==false},"manual-prompt");
}
function selectedCues() {
  const cues = state.selectedIds.size ? state.cues.filter((cue) => state.selectedIds.has(cue.id)) : state.cues;
  return cues.filter(cue => subtitleHasDisplayContent(cue, state.settings, state.translations, $("export-include-notes").checked ? state.notes : {}, state.corrections)).map(correctedCue);
}

function updateSelectionCopyButton() {
  const preferences = state.panelPreferences;
  $("copy-selection").disabled = !state.selectedIds.size ||
    !(preferences.selectionCopyOriginal || preferences.selectionCopyTranslation || preferences.selectionCopyNotes);
}

async function copySelection() {
  if (!state.selectedIds.size) return toast("请先选择字幕");
  const preferences = state.panelPreferences;
  if (!(preferences.selectionCopyOriginal || preferences.selectionCopyTranslation || preferences.selectionCopyNotes)) return toast("请在复制页选择需要复制的内容");
  const cues = state.cues.filter(cue => state.selectedIds.has(cue.id)).map(correctedCue);
  const language = preferences.selectionCopyOriginal ? (preferences.selectionCopyTranslation ? "bilingual" : "original") : "translation";
  const translations = preferences.selectionCopyTranslation ? displayTranslations() : {};
  const notes = preferences.selectionCopyNotes ? state.notes : {};
  const text = buildPlainText(cues, translations, language, preferences.selectionCopyTime, notes, {ranges:state.translationRanges,cues:state.cues});
  if (!text.trim()) return toast("选中条目没有可复制的内容");
  try { await copyToClipboard(text); toast(`已复制 ${cues.length} 条选择结果`); }
  catch (error) { toast(`复制失败：${error.message}`); }
}

function exportContent() {
  const cues = selectedCues();
  const language = $("export-language").value;
  const format = $("export-format").value;
  const notes = $("export-include-notes").checked !== false ? state.notes || {} : {};
  const noteEvents = $("export-include-notes").checked ? window.__vcOverlayRenderer.noteTimeline(cues, notes, state.settings.style) : [];
  if (format !== "plain") {
    if (!cues.some((cue) => Number.isFinite(cue.start) && Number.isFinite(cue.end))) {
      throw new Error("这些字幕没有时间轴，无法导出带时间的字幕格式");
    }
    const translations = displayTranslations();
    if (format === "html") return buildLearningPlayer({ cues:window.__vcOverlayRenderer.connectTranslationRanges(cues,state.translationRanges), translations, notes, style: state.settings.style, title: state.title,
      mode: state.view, autoScroll: state.autoScroll, learning: window.__vcLearningMode, renderer: window.__vcOverlayRenderer });
    if (format === "ass") return buildAss({cues:window.__vcOverlayRenderer.connectTranslationRanges(cues,state.translationRanges),translations,notes,style:state.settings.style,language,title:state.title,referenceWidth:state.previewWidth,referenceHeight:state.previewHeight,learning:window.__vcLearningMode,renderer:window.__vcOverlayRenderer,measureText:assTextMeasurer(state.settings.style,document)});
    const timedCues = state.site === "youtube" && !localMode && language === "translation"
      ? coalesceMergedTranslationCues(cues, state.cues, state.translationRanges, translations) : cues;
    if (format === "vtt") return buildVtt(timedCues, translations, language, noteEvents);
    if (format === "json3") return buildJson3(timedCues, translations, language, noteEvents);
    return buildSrt(timedCues, translations, language, noteEvents);
  }
  return buildPlainText(cues, displayTranslations(), language, $("export-include-time").checked, notes, {ranges:state.translationRanges,cues:state.cues});
}

function exportNotice() {
  const missing = selectedCues().filter(cue => !Object.hasOwn(state.translations, cue.id)).length;
  return ($("export-format").value !== "html" && $("export-language").value === "original") || !missing ? "" : `；${missing} 条缺译，双语保留原文，仅译文跳过缺译条目。`;
}

function renderExportPreview() {
  if (state.activeTab !== "export") return;
  const warning = exportNotice().replace(/^；/, "");
  const ass = $("export-format").value === "ass";
  const sizeHint = !ass ? "" : state.settings.style.scaleWithPlayer === false
    ? "固定像素模式，压制后的字号比例由当前预览窗口决定。"
    : "按画面比例导出，调整窗口大小不会改变压制字号。";
  $("export-warning").textContent = sizeHint + warning;
  $("copy-button").disabled = $("export-format").value === "html";
  $("download-button").textContent = $("export-format").value === "html" ? "下载学习播放器" : "下载文件";
  $("include-time-row").hidden = $("export-format").value !== "plain";
  $("export-language").disabled = $("export-format").value === "html";
  if (!state.cues.length) {
    $("export-preview").value = state.videoId
      ? "当前视频没有可复制的字幕；可到“字幕”页刷新或导入。"
      : "打开 YouTube 或 B 站视频后即可复制字幕。";
    return;
  }
  try {
    if ($("export-format").value === "html") { $("export-preview").value = `学习播放器 · ${selectedCues().length} 条字幕\n包含双语内容、当前 KTV／学习显示设置和悬浮字幕样式；下载后打开 HTML，选择本地视频即可使用。`; return; }
    const content = exportContent();
    $("export-preview").value = content.length > 3000 ? `${content.slice(0, 3000)}\n…预览已截断，复制或下载仍包含全文` : content;
  } catch (error) {
    $("export-preview").value = error.message;
  }
}

function scheduleOverlay() {
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => {
    const translations = displayTranslations();
    messageToVideo("SET_OVERLAY", {
      enabled: state.overlayEnabled && state.timedCues.length > 0,
      videoId: state.videoId,
      cues: window.__vcOverlayRenderer.connectTranslationRanges(state.timedCues.filter(cue => subtitleHasDisplayContent(cue, state.settings, translations, state.notes, state.corrections)).map(correctedCue),state.translationRanges),
      translations,
      notes: state.notes,
      mode: state.view,
      clearSpeakerMarkers: state.settings?.clearSpeakerMarkers !== false,
      style: state.settings?.style
    });
  }, 120);
}

function applyListStyle() {
  const style = state.settings?.style;
  if (!style) return;
  const list = $("caption-list");
  list.style.fontSize = `${style.listSize}px`;
  list.style.fontWeight = String(style.listWeight);
  list.style.lineHeight = String(style.listLineHeight);
  document.documentElement.style.setProperty("--ui-font-size", `${style.panelFontSize}px`);
  for (const id of ["list-size", "caption-list-size"]) $(id).value = style.listSize;
  for (const id of ["list-size-value", "caption-list-size-value", "list-font-current"]) $(id).textContent = `${style.listSize}px`;
  $("list-font-smaller").disabled = style.listSize <= 11;
  $("list-font-larger").disabled = style.listSize >= 30;
}

async function changeListFontSize(value, save = true) {
  state.settings.style.listSize = Math.max(11, Math.min(30, Math.round(Number(value) || 15)));
  applyListStyle();
  if (save) await persistSettings();
  else state.settingsSaveRevision = (state.settingsSaveRevision || 0) + 1;
}

async function persistSettings() {
  const site = state.site || (typeof localMode !== "undefined" && localMode ? "local" : "youtube");
  const revision = (state.settingsSaveRevision || 0) + 1;
  state.settingsSaveRevision = revision;
  state.settingsSaving = (state.settingsSaving || 0) + 1;
  try {
    const { activeApiProfileId, autoSkipAds, ...changes } = state.settings;
    if (site === "youtube" && state.youtubePanelExperience) {
      // Settings owns subtitle behavior. A style-panel save must not restore stale values.
      for (const key of YOUTUBE_CAPTION_BEHAVIOR_FIELDS) delete changes[key];
      changes.style = { ...changes.style };
      for (const key of YOUTUBE_CAPTION_BEHAVIOR_STYLE_FIELDS) delete changes.style[key];
    }
    const saved = await patchUsageSettings(changes, site);
    const currentSite = state.site || (typeof localMode !== "undefined" && localMode ? "local" : "youtube");
    if (state.settingsSaveRevision === revision && site === currentSite) state.settings = (typeof localMode !== "undefined" && localMode) ? {...saved,targetLanguage:state.videoContext?.targetLanguage || saved.targetLanguage} : saved;
  } finally { state.settingsSaving--; }
}

async function changeApiProfile(id) {
  if (state.running || state.apiProfileChanging) return;
  const site = preferenceSite();
  state.apiProfileChanging = true;
  state.settingsSaving = (state.settingsSaving || 0) + 1;
  renderTranslationPanel();
  try {
    const saved = await patchUsageSettings({ activeApiProfileId: id }, site);
    if (site !== preferenceSite()) return;
    state.settings = withLocalProjectSettings(saved);
    toast("已记忆当前场景的 API；下一次翻译使用此配置");
  } catch (error) { if (site === preferenceSite()) toast(error.message || String(error)); }
  finally {
    state.settingsSaving--; state.apiProfileChanging = false;
    renderTranslationPanel();
  }
}

async function rememberPanelPreference(changes) {
  state.panelPreferences = normalizePanelPreferences({ ...state.panelPreferences, ...changes,
    activeTabs: { ...state.panelPreferences.activeTabs, ...changes.activeTabs },processingPanels:{...state.panelPreferences.processingPanels,...changes.processingPanels} });
  state.panelPreferencesSaving = (state.panelPreferencesSaving || 0) + 1;
  try {
    await savePanelPreferences(changes, preferenceSite());
    if(localMode) parent.postMessage({type:"LOCAL_USE_PREFERENCES",revision:localRevision,preferences:state.panelPreferences},location.origin);
  }
  finally { state.panelPreferencesSaving--; }
}

function restorePanelControls() {
  const preferences = state.panelPreferences;
  $('prepare-details').open=preferences.processingPanels?.repair===true;
  state.layout = preferences.layout;
  state.autoScroll = preferences.autoScroll;
  $("auto-scroll").checked = preferences.autoScroll;
  $("export-language").value = preferences.exportLanguage;
  $("export-format").value = preferences.exportFormat;
  $("export-include-time").checked = preferences.exportIncludeTime;
  $("export-include-notes").checked = preferences.exportIncludeNotes;
  for (const [id, key] of [["original", "Original"], ["translation", "Translation"], ["time", "Time"], ["notes", "Notes"]])
    $("selection-copy-" + id).checked = preferences["selectionCopy" + key];
}

function restoreOverlayPreference() {
  state.overlayEnabled = state.site === "bilibili" ? state.settings.bilibiliOverlayEnabled : state.settings.overlayEnabled;
  $("overlay-enabled").checked = state.overlayEnabled;
}

function fillStyleControls() {
  $("clear-speaker-markers").checked = state.settings.clearSpeakerMarkers !== false;
  $("hide-bracket-notes").checked = Boolean(state.settings.hideBracketNotes);
  $("clear-translation-periods").checked = Boolean(state.settings.clearTranslationPeriods);
  $("learning-enabled").checked = Boolean(state.settings.style.learningEnabled);
  $("mask-censored").checked = Boolean(state.settings.maskCensored);
  $("auto-skip-ads").checked = Boolean(state.settings.autoSkipAds);
  const style = state.settings.style;
  const values = {
    "note-duration-mode": style.noteDurationMode, "note-seconds": style.noteSeconds, "note-position": style.notePosition, "note-size": style.noteSize, "note-width": style.noteWidth, "note-opacity": style.noteOpacity,
    "panel-font-size": style.panelFontSize,
    "list-size": style.listSize,
    "list-weight": style.listWeight,
    "list-line-height": style.listLineHeight,
    "original-size": style.originalSize,
    "translation-size": style.translationSize,
    "original-color": style.originalColor,
    "translation-color": style.translationColor,
    "background-color": style.backgroundColor,
    "background-opacity": style.backgroundOpacity,
    "background-padding-x": style.backgroundPaddingX,
    "background-padding-y": style.backgroundPaddingY,
    "overlay-position": style.overlayPosition,
    "overlay-width": style.overlayWidth,
    "overlay-horizontal-scale": style.overlayHorizontalScale,
    "overlay-line-gap": style.overlayLineGap,
    "overlay-translation-font": style.translationFont || style.fontFamily || "Arial",
    "overlay-font-family": style.fontFamily || "Arial",
    "overlay-order": style.overlayOrder,
    "ktv-inactive-color": style.ktvInactiveColor,
    "ktv-active-color": style.ktvActiveColor,
    "reading-unit": style.readingUnitChars, "reading-seconds": Number((style.readingSecondsPerTenChars*style.readingUnitChars/10).toFixed(3)), "reading-letters-per-han": style.readingLettersPerHan,
    "learning-reveal-from-end": style.learningRevealFromEnd,
    "learning-variant": style.learningVariant,
    "overlay-font-weight": style.overlayFontWeight
  };
  for (const [id, value] of Object.entries(values)) $(id).value = value;
  $("note-enabled").checked = style.noteEnabled !== false;
  $("background-enabled").checked = style.backgroundEnabled !== false;
  $("scale-with-player").checked = style.scaleWithPlayer !== false;
  $("text-outline").checked = style.textOutline !== false;
  $("text-shadow").checked = style.textShadow;
  $("original-comma-breaks").checked = style.originalCommaBreaks;
  $("ktv-enabled").checked = style.ktvEnabled;
  $("learning-toggle").hidden = !["bilingual", "learning"].includes(state.view);
  $("learning-enabled").checked = Boolean(state.settings.style.learningEnabled);
  syncLearningOptions();
  updateStylePreview();
  applyListStyle();
}

function updateStylePreview() {
  const style = state.settings.style;
  const fontLabel = size => style.scaleWithPlayer === false ? size+" px" : size+" · "+(size/720*100).toFixed(1)+"%";
  $("reading-formula").textContent = window.__vcLearningMode.readingDescription(style);
  $("reading-limits").textContent = `学习译文：0.2–3 秒；备注：${style.noteDurationMode === "fixed" ? `固定 ${style.noteSeconds} 秒` : `至少 ${style.noteSeconds} 秒，约每秒 5 个汉字或 2.5 个英文词`}`;
  $("note-seconds-label").textContent = style.noteDurationMode === "fixed" ? "固定时长" : "最短停留";
  $("note-seconds").min = style.noteDurationMode === "fixed" ? "1" : "4";
  $("reading-seconds").min = style.readingUnitChars === 1 ? ".01" : ".1";
  $("reading-seconds").max = style.readingUnitChars === 1 ? "2" : "20";
  $("reading-seconds").step = style.readingUnitChars === 1 ? ".01" : ".1";
  $("ktv-preview-active").style.color = style.ktvActiveColor;
  $("ktv-preview-inactive").style.color = style.ktvInactiveColor;
  for (const id of ["ktv-preview-active", "ktv-preview-inactive"]) $(id).style.fontWeight = String(style.overlayFontWeight);
  for (const [id, value] of Object.entries({
    "panel-font-size-value": `${style.panelFontSize}px`,
    "list-size-value": `${style.listSize}px`,
    "list-line-height-value": style.listLineHeight,
    "note-seconds-value": `${style.noteSeconds} 秒`, "note-size-value": fontLabel(style.noteSize), "note-width-value": `${style.noteWidth}%`, "note-opacity-value": `${style.noteOpacity}%`,
    "original-size-value": fontLabel(style.originalSize),
    "translation-size-value": fontLabel(style.translationSize),
    "background-opacity-value": `${style.backgroundOpacity}%`,
    "background-padding-x-value": `${style.backgroundPaddingX}px`,
    "background-padding-y-value": `${style.backgroundPaddingY}px`,
    "overlay-position-value": `${style.overlayPosition}%`,
    "overlay-width-value": `${style.overlayWidth}%`,
    "overlay-horizontal-scale-value": `${style.overlayHorizontalScale}%`,
    "overlay-line-gap-value": `${style.overlayLineGap}px`
  })) $(id).textContent = value;
  renderStyleSample();
}

function renderStyleSample() {
  const frame = $("preview-frame"), stage = $("preview-stage");
  if (!state.settings || !frame.parentElement.clientWidth) return;
  const width = state.previewWidth || 1280, height = state.previewHeight || 720;
  frame.style.aspectRatio = width + " / " + height;
  frame.style.maxWidth = 280 * width / height + "px";
  stage.style.width = width + "px";
  stage.style.height = height + "px";
  stage.style.transform = "scale(" + frame.getBoundingClientRect().width / width + ")";
  const renderer = window.__vcOverlayRenderer, style = state.settings.style;
  const host = $("style-preview"), original = $("preview-original"), translated = $("preview-translation");
  renderer.applyStyle(host,original,translated,style);
  if (!original.__vcLayoutText) {
    renderer.setCaptionText(original,"When real bodies can be replaced by holograms, our familiar world changes, and we begin to question what is real.");
    renderer.setCaptionText(translated,translated.textContent);
  }
  renderer.fitCaptionOverlay(host,original,translated,style);
  const zoom = renderer.captionZoom(height,style);
  const sizes = [style.originalSize,style.translationSize].map(size => +(size*zoom).toFixed(1));
  $("preview-scale").textContent = (state.previewHeight ? "当前画面 " : "示例画面 ") + Math.round(width) + " × " + Math.round(height)
    + " · 原文 " + sizes[0] + " px · 译文 " + sizes[1] + " px";
}

function updateTranslationProgress(completed, total, lastError = "") {
  $("translate-progress").hidden = false; $("prepare-status").hidden = false;
  const percent = total ? Math.round(completed / total * 100) : 100;
  $("translate-progress").value = percent;
  const pause = state.paused ? " · 已暂停" : "";
  $("prepare-status").textContent = state.site === "youtube"
    ? `已处理 ${completed}／${total}${pause}`
    : `${completed} / ${total} 条已处理 · ${percent}%${pause}`;
  $("translate-error").hidden = !lastError;
  $("translate-error").textContent = lastError;
}

function apiBatchLabel(batch) {
  const base = `${batch.stage==='translation'?'翻译 · ':''}第 ${batch.batchNumber}/${batch.batchTotal} 批`;
  return batch.depth ? `${base} · 补译 ${batch.count} 条` : `${base} · ${batch.count} 条`;
}

function apiElapsed(startedAt) {
  return `${((Date.now() - startedAt) / 1000).toFixed(1)} 秒`;
}

function previewTail(value) {
  return value.length > 6000 ? `…前文已折叠\n${value.slice(-6000)}` : value;
}

function renderApiElapsed() {
  const current = state.apiCurrent;
  if (!current) return;
  const elapsed = apiElapsed(current.startedAt);
  $("api-batch-summary").textContent = `${current.label} · 已运行 ${elapsed}`;
  $("api-live-elapsed").textContent = elapsed;
}

function renderApiPreviewText() {
  if(state.apiCurrent)$('api-live-current').textContent=`${state.apiCurrent.label} · ${state.apiPreviewOutput?'正在接收正文':state.apiPreviewReasoning?'思考中':'等待响应'}${state.paused?' · 后续提交已暂停':''}`;
  $("api-live-reasoning").textContent = state.apiPreviewReasoning
    ? previewTail(state.apiPreviewReasoning) : state.apiCurrent ? "等待思考内容（部分模型不会提供）…" : "模型未提供思考内容";
  $("api-live-output").textContent = state.apiPreviewOutput
    ? previewTail(state.apiPreviewOutput) : state.apiCurrent ? "等待模型返回…" : "尚无返回内容";
}

function renderApiPreview() {
  const current = state.apiCurrent;
  $("api-live-current").textContent = current?.label ?? state.apiRunNotice;
  $("api-batch-summary").textContent = current ? `${current.label} · 已运行 ${apiElapsed(current.startedAt)}` : state.apiRunNotice;
  $("api-batch-summary").hidden = !current && (!state.apiRunNotice || state.apiRunNotice === "尚未开始");
  $("api-live-elapsed").textContent = current ? apiElapsed(current.startedAt) : "";
  renderApiPreviewText();
  const history = $("api-run-history");
  history.replaceChildren();
  if (!state.apiRuns.length) {
    history.textContent = "尚无记录";
    return;
  }
  for (const run of state.apiRuns) {
    const row = document.createElement("div");
    row.textContent = `${run.label} · ${run.elapsed} · ${run.status}`;
    if(run.error){row.title=run.error;const detail=document.createElement('div');detail.className='error small';detail.textContent=run.error;row.appendChild(detail);}
    history.appendChild(row);
  }
}

function resetApiPreview(keepWebTask = false) {
  state.saveError = "";
  state.googleRunning = false;
  if (typeof googleRevision !== "undefined") ++googleRevision;
  if (!keepWebTask) {
    if (typeof deepseekRevision !== "undefined") ++deepseekRevision;
    if (typeof deepseekAutoSubmit !== "undefined") deepseekAutoSubmit = null;
    if (typeof stopDeepseekAutoRead === "function") stopDeepseekAutoRead();
  }
  clearInterval(apiTimer);
  apiTimer = null;
  $("translate-progress").value = 0;
  $("prepare-status").textContent = state.site === "youtube" ? "" : "尚未开始";
  $("translate-progress").hidden = true; $("prepare-status").hidden = true;
  $("translate-error").hidden = true;
  $("translate-error").textContent = "";
  clearTimeout(apiPreviewTimer);
  apiPreviewTimer = null;
  state.apiCurrent = null;
  state.apiRuns = [];
  state.apiPreviewOutput = "";
  state.apiPreviewReasoning = "";
  state.apiRunNotice = "尚未开始";
  renderApiPreview();
}

function scheduleApiPreviewText() {
  if (apiPreviewTimer) return;
  apiPreviewTimer = setTimeout(() => {
    apiPreviewTimer = null;
    renderApiPreviewText();
  }, 100);
}

function beginApiBatch(batch) {
  state.apiCurrent = { ...batch, label: apiBatchLabel(batch), startedAt: Date.now() };
  state.apiPreviewOutput = "";
  state.apiPreviewReasoning = "";
  renderApiPreview();
}

function finishApiBatch(batch) {
  const current = state.apiCurrent;
  if (!current) return;
  if (!state.apiPreviewOutput && batch.output) state.apiPreviewOutput = batch.output;
  const failure=batch.errorType==='reply'?'回复已收到，导入失败':batch.status===503?'模型服务繁忙（503）':state.apiPreviewOutput?'正文接收中断':state.apiPreviewReasoning?'思考后请求失败':'请求失败';
  const status = batch.canceled ? "已取消" : batch.saveError ? "回复已收到，保存失败" : batch.error ? failure : batch.missingCount ? `缺失 ${batch.missingCount} 条，继续补译` : "完成";
  if(batch.error&&batch.output?.trim()&&(state.site!=="youtube"||!$('manual-response').value.trim())){
    $('manual-response').value=batch.output;$('manual-details').open=true;
  }
  const elapsed = apiElapsed(current.startedAt);
  state.apiRuns.push({ label: current.label, elapsed, status,error:typeof batch.error==='string'?batch.error:'' });
  state.apiRunNotice = `${current.label} · ${status} · 用时 ${elapsed}`;
  state.apiCurrent = null;
  clearTimeout(apiPreviewTimer);
  apiPreviewTimer = null;
  renderApiPreview();
}

function cancelTranslation() {
  state.abortController?.abort(new DOMException("已取消", "AbortError"));
  state.paused = false;
  state.resumeWaiter?.();
  state.resumeWaiter = null;
}

async function startTranslation(retryFailed = false, overwriteExisting = false, onlyCurrent = false) {
  if (state.running || state.apiProfileChanging || !state.cues.length) return;
  const initialCues = state.cues;
  const initialVersion = state.translationRecord.id;
  const site = preferenceSite(), initialTab = state.tabId, initialVideo = state.videoId;
  const initialLoad = state.loadVersion, initialBatch = state.manualBatchIndex;
  const initialMethod = state.panelPreferences?.translationMethod;
  const stillCurrent = () => preferenceSite() === site && state.tabId === initialTab
    && state.videoId === initialVideo && state.loadVersion === initialLoad
    && state.cues === initialCues && state.translationRecord.id === initialVersion
    && (!onlyCurrent || state.manualBatchIndex === initialBatch)
    && state.panelPreferences?.translationMethod === initialMethod;
  const settings = typeof localMode !== "undefined" && localMode ? withLocalProjectSettings(await loadSettings("local")) : await loadSettings(state.site || "youtube");
  if (state.running || !stillCurrent()) return;
  state.settings = settings;
  if (cueCacheKey() !== state.cacheKey) await restoreTranslations();
  if (state.running || !stillCurrent()) return;
  if (!state.settings.apiKey.trim()) {
    toast("请先在设置中填写 API 密钥");
    chrome.runtime.openOptionsPage();
    return;
  }
  ensureManualPlan();
  const eligible = new Set(onlyCurrent?(state.manualBatches[state.manualBatchIndex]||[]).map(position=>state.cues[position].id):selectedBatchCueIds());
  const ids = (retryFailed ? state.failed.filter(id => eligible.has(id)) : [...eligible]).filter(id => overwriteExisting || (!workflowTasks(state.settings).translation) || !Object.hasOwn(state.translations, id));
  if (!ids.length) { toast(retryFailed ? "没有待重试的缺项" : "当前版本已完成；需要覆盖时请选择重译"); return; }
  deepseekAutoSubmit = null;
  ++deepseekRevision;
  stopDeepseekAutoRead();
  ++googleRevision;
  state.googleRunning = false;
  await chrome.runtime.sendMessage({ type: "GOOGLE_STOP", site }).catch(() => {});
  if (state.running || !stillCurrent()) return;
  const workKey = state.cacheKey;
  const workCues = state.cues;
  const workVersion = state.translationRecord.id;
  if (state.site !== "youtube" || !$("manual-response").value.trim()) {
    $("manual-prompt").value = "";
    $("manual-response").value = "";
  }
  state.running = true;
  state.paused = false;
  state.abortController = new AbortController();
  const controller = state.abortController;
  const currentWork = () => workKey === state.cacheKey && workCues === state.cues && workVersion === state.translationRecord.id && state.abortController === controller;
  resetApiPreview();
  state.apiRunNotice = "正在准备第 1 批…";
  renderApiPreview();
  clearInterval(apiTimer);
  apiTimer = setInterval(renderApiElapsed, 200);
  if (retryFailed) state.failed = [];
  updateTranslationProgress(0, ids.length);
  renderTranslationPanel();
  let diagnostic = null;
  const log = event => recordApiDiagnostic(diagnostic, event).catch(() => console.warn("API 日志保存失败"));
  try {
    const requestSettings = settingsWithVideoContext(state.settings);
    if (!(await ensureApiHostPermission(requestSettings.apiBaseUrl))) throw new Error("未授予该 API 网站的访问权限；已保留 API 选择，可授权后重试");
    if (!currentWork() || controller.signal.aborted) return;
    await rememberTranslationInvocation("api", resolveApiTranslationSettings(requestSettings), ids.length);
    diagnostic = await startApiDiagnostic(state.settings, { title: state.title, videoContext: currentVideoContext() }).catch(() => null);
    if (!currentWork() || controller.signal.aborted) return;
    const result = await translateCues({
      cues: state.cues,
      existing: state.translations,
      existingTranslationRanges:state.translationRanges,
      existingCorrections: state.corrections,
      existingNotes:state.notes,
      mergeSubtitleImport:state.site==="youtube"&&!localMode,
      optimizeImport:state.youtubePanelExperience?.optimizeImport,
      targetIds: ids,
      settings: requestSettings,
      sourceLanguage: state.sourceLanguage,
      signal: controller.signal,
      beforeBatch: () => state.paused ? new Promise((resolve) => { state.resumeWaiter = resolve; }) : Promise.resolve(),
      onBatchStart: (batch) => {
        if (currentWork()) beginApiBatch(batch);
        return log({ ...batch, type: "batch-start" });
      },
      onBatchChunk: (chunk) => {
        if (!currentWork() || controller.signal.aborted) return;
        state.apiPreviewOutput = (state.apiPreviewOutput + (chunk.contentDelta || "")).slice(-12_000);
        state.apiPreviewReasoning = (state.apiPreviewReasoning + (chunk.reasoningDelta || "")).slice(-12_000);
        scheduleApiPreviewText();
      },
      onBatchEnd: (batch) => {
        const elapsedMs = state.apiCurrent ? Date.now() - state.apiCurrent.startedAt : undefined;
        if (currentWork()) finishApiBatch(batch);
        return log({ ...batch, type: "batch-end", elapsedMs,
          outputExcerpt: batch.output ? batch.output.slice(0, 600) + (batch.output.length > 1200 ? "\n…\n" + batch.output.slice(-600) : batch.output.slice(600)) : "" });
      },
      onBatchDiagnostic: log,
      onUpdate: async (progress) => {
        if (!currentWork()||controller.signal.aborted) return;
        await applyTranslationProgress(progress);
      }
    });
    if (currentWork()) {
      state.apiRunNotice = result.failed.length
        ? `已完成，${result.failed.length} 条需要重试`
        : "全部批次完成";
      if (result.referenceConflictCount) state.apiRunNotice += `；${result.referenceConflictCount} 条译法不一致，已一并保留，请核对`;
      if (result.unrecognizedReferences?.length) state.apiRunNotice += `；${result.unrecognizedReferences.length} 条翻译参考未识别，原文已保留`;
      if (result.unmatchedRepairs?.length) state.apiRunNotice += `；${result.unmatchedRepairs.length} 项修复未找到原文`;
      renderApiPreview();
      toast(result.failed.length ? `完成，${result.failed.length} 条失败，可重试` : state.apiRunNotice);
    }
    await log({ type: "run-end", status: result.failed.length ? "partial" : "completed", missingCount: result.failed.length, missingIds: result.failed });
  } catch (error) {
    const canceled = controller.signal.aborted;
    await log({ type: "run-end", status: canceled ? "canceled" : "failed", error: error.message || String(error) });
    if (!currentWork()) return;
    if (state.apiCurrent) finishApiBatch({ canceled, error: error.message, saveError: error.code === "STORAGE_WRITE" ? error.message : "" });
    $("prepare-status").textContent = canceled ? "翻译已取消" : "翻译已中断";
    $("prepare-status").hidden = false;
    if (currentWork()) {
      state.apiRunNotice = canceled ? "翻译已取消" : "翻译已中断";
      renderApiPreview();
    }
    if (!canceled) {
      $("translate-error").hidden = false;
      $("translate-error").textContent = error.message || String(error);
    }
  } finally {
    if (state.abortController !== controller) return;
    clearInterval(apiTimer);
    apiTimer = null;
    clearTimeout(apiPreviewTimer);
    apiPreviewTimer = null;
    state.running = false;
    state.paused = false;
    state.abortController = null;
    state.resumeWaiter = null;
    renderTranslationPanel();
  }
}

function openImport(mode = "source") {
  $("import-mode").value = mode;
  $("import-file").value = "";
  $("import-text").value = "";
  $("import-hint").textContent = "普通文字没有时间轴，作为原文导入后不能在视频画面上同步。";
  $("import-hint").style.color = "";
  $("import-dialog").showModal();
}

async function applyImport() {
  if (!state.videoId) throw new Error("请先打开视频");
  const file = $("import-file").files[0];
  const context={videoId:state.videoId,cacheKey:state.cacheKey,cues:state.cues};
  let text = file ? await file.text() : $("import-text").value;
  if(file&&(context.videoId!==state.videoId||context.cacheKey!==state.cacheKey||context.cues!==state.cues))
    throw new Error("视频或字幕已切换，请在原字幕来源重新导入");
  const originalText = text;
  if (!text.trim()) throw new Error("请选择文件或粘贴字幕");
  const mode = $("import-mode").value;
  if (mode === "source" && (hasNoteReply(text) || /\bVCT-/u.test(text))) throw new Error("这是 AI 回复，请在网页 AI 翻译中使用“粘贴并导入”");
  let importedReferences=[],unrecognizedReferences=[];
  if (mode !== "source") {
    const split=splitTranslationReferences(normalizeManualReply(text));
    text=split.body;importedReferences=split.references;unrecognizedReferences=split.unrecognized;
  }
  let timed = parseTimedText(text);
  if (!timed.length && /"events"\s*:/u.test(text.slice(0, 300))) {
    try { timed = parseJson3(text); }
    catch { throw new Error("JSON3 字幕格式无效"); }
  }
  if (mode === "source" && localMode) { parent.postMessage({type:"LOCAL_SOURCE",revision:localRevision,text,name:file?.name || "粘贴脚本"},location.origin); $("import-dialog").close(); return; }
  if (mode === "source") {
    const cues = timed.length ? timed : parsePlainText(text);
    if (!cues.length) throw new Error("没有读取到字幕文字");
    state.importedCues = cues;
    state.importedIsCustom = false;
    await saveRecord(`import:${state.videoId}`, { cues, title: state.title, videoId: state.videoId, updatedAt: Date.now() });
    renderTrackSelect();
    $("track-select").value = "local";
    await selectTrack("local");
    toast(`已导入 ${cues.length} 条${timed.length ? "带时间轴" : "纯文字"}字幕`);
  } else {
    if (!state.cues.length) throw new Error("请先选择原文字幕");
    let mapped = new Map();
    let corrections = new Map();
    let notes = new Map();
    let importKind = "译文", unmatchedRepairs = [], incomingRanges=new Map(), splitBackups, unmatchedTimed = 0;
    const selectImportedFields=parsed=>{
      const oldCorrections=new Map(parsed.corrections);
      selectWorkflowTasks(parsed,{translation:true,notes:true,wordFix:true},state.cues,state.corrections);
      if(state.site==="youtube"&&!localMode&&(parsed.translationRanges?.size||parsed.mergedBlankIds?.size||parsed.standaloneBlankIds?.size)){
        prepareMergedSubtitleImport(parsed,state.cues,state.translations,state.translationRanges,state.youtubePanelExperience?.optimizeImport);
        incomingRanges=parsed.translationRanges;splitBackups=parsed.splitBackups;
        if(parsed.protectedMergedIds?.size&&!parsed.mapped.size&&!parsed.corrections.size&&!parsed.notes.size)
          throw new Error("这次回复未覆盖完整的合并组，或旧译文已更新；原译文和回复已保留，请核对");
      }
      return {...parsed,corrections:new Map([...oldCorrections,...parsed.corrections])};
    };
    if (text.trim() === "无备注" && !importedReferences.length && !unrecognizedReferences.length) { $("import-dialog").close(); return toast("没有新增备注，已有内容保留"); }
    if (/\bVCT-[0-9a-f]{8}-B\d+of\d+\b/iu.test(text)) {
      ensureManualPlan();
      const parsed = selectImportedFields(parseManualResponses(text, manualCacheKey(), state.cues, state.manualBatches, state.batchRequests, (typeof localMode !== "undefined" && localMode) ? localProject.originalCues : state.baseCues));
      mapped = parsed.mapped; corrections = parsed.corrections; notes = parsed.notes;
      unmatchedRepairs=parsed.unmatchedRepairs||[];
      if (parsed.areas?.has("润色")) importKind = parsed.areas.has("译文") ? "译文／润色" : "润色";
      if (!mapped.size && !corrections.size && !notes.size && !unmatchedRepairs.length && !importedReferences.length && !unrecognizedReferences.length) { $("import-dialog").close(); return toast("没有新增内容，已有内容保留"); }
    } else if (timed.length) {
      if (timed.length === state.cues.length) {
        timed.forEach((cue, index) => mapped.set(state.cues[index].id, cue.text));
      } else {
        ({ mapped, unmatched: unmatchedTimed } = alignPartialTimedTranslations(state.cues, timed));
      }
    } else if (!text.trim() || text.trim() === "无备注") {
      // A reply can contain only translation references.
    } else {
      const numbered = parseNumberedTranslation(text, state.cues.length);
      if ((state.site==="youtube"&&!localMode&&(/^\s*\{[\s\S]*?"item"\s*:/u.test(text)||/(?:^|\n)\s*\[\d+(?:\s*[-–—~～−至]\s*\d+)?\]/u.test(text))) || /(?:^|\n)\s*(?:[#*`_ \t]*【?)?(?:译文|原文|润色|修复|原文修复|修错词|备注|文化备注)(?:】|\*\*|__)?\s*[:：]/u.test(text)) {
        const parsed=selectImportedFields(parseTranslationResponse(state.cues,state.cues.map((_,index)=>index),text));
        mapped=parsed.mapped;corrections=parsed.corrections;notes=parsed.notes;unmatchedRepairs=parsed.unmatchedRepairs||[];
      } else if (numbered.size) {
        const parsed = parseBatchTranslation(state.cues, state.cues.map((_, index) => index), text, { allowEmpty: true });
        mapped = parsed.mapped;
        corrections = parsed.corrections; notes = parsed.notes;
      }
      else {
        const lines = parsePlainText(text);
        if (lines.length !== state.cues.length) throw new Error(`译文有 ${lines.length} 行，原文有 ${state.cues.length} 行；请逐行对齐或使用编号`);
        lines.forEach((cue, index) => mapped.set(state.cues[index].id, cue.text));
      }
    }
    if(unmatchedRepairs.length||unrecognizedReferences.length){$("manual-response").value=originalText;$("manual-details").open=true;}
    if (!mapped.size && !corrections.size && !notes.size && !importedReferences.length && !unrecognizedReferences.length) {
      if(unmatchedRepairs.length)throw new Error(`${unmatchedRepairs.length} 项修复未找到原文，回复已保留`);
      if(unmatchedTimed)throw new Error(`${unmatchedTimed} 条译文未能按时间唯一对齐，请核对时间轴`);
      throw new Error("回复与当前字幕无法对齐");
    }
    const noteUpdate = updateSubtitleNotes(state.notes, notes);
    const changeSummary = [mapped.size ? `${importKind}：${translationChangeSummary(state.translations, mapped)}` : "",
      notes.size ? noteUpdate.summary : ""].filter(Boolean).join("；");
    state.notes = noteUpdate.notes;
    const referenceConflicts=translationReferenceConflicts(state.translationReferences,importedReferences).length;
    state.translationReferences=mergeTranslationReferences(state.translationReferences,importedReferences,unrecognizedReferences);
    const importSummary = { key: state.cacheKey, versionId: state.translationRecord.id, summary: changeSummary };
    for (const [id, value] of mapped) state.translations[id] = value;
    state.translationRanges=updateTranslationRanges(state.translationRanges,state.cues,mapped.keys(),incomingRanges,state.translations);
    if(splitBackups)state.mergedSplitBackups={...state.mergedSplitBackups,...splitBackups};
    applyImportedCorrections(corrections);
    state.failed = state.failed.filter((id) => !mapped.has(id));
    $("manual-prompt").value = "";
    if(!unmatchedRepairs.length&&!unrecognizedReferences.length)$("manual-response").value = "";
    await persistTranslations();
    state.lastImport = importSummary;
    renderAll();
    scheduleOverlay();
    toast(`已对齐并保存：${[changeSummary,unmatchedTimed?`${unmatchedTimed} 条译文未能按时间唯一对齐，未导入`:"",corrections.size?`原文修正 ${corrections.size} 条`:"",importedReferences.length?`翻译参考 ${importedReferences.length} 条`:"",referenceConflicts?`${referenceConflicts} 条译法不一致，已一并保留，请核对`:"",unrecognizedReferences.length?`${unrecognizedReferences.length} 条翻译参考未识别，原文已保留`:"",unmatchedRepairs.length?`${unmatchedRepairs.length} 项修复未找到原文，回复已保留`:""].filter(Boolean).join("；")}`);
  }
  $("import-dialog").close();
}

function activateTab(name) {
  state.activeTab = name;
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === name));
  document.querySelectorAll(".tab-content").forEach((tab) => tab.classList.toggle("active", tab.id === `tab-${name}`));
  if (state.youtubePanelExperience) renderYoutubePanelExperience();
  if (name === "style") renderStyleSample();
  if (name === "export") renderExportPreview();
  if (name === "captions") { renderList(); requestAnimationFrame(scrollToActiveCue); }
}

function renderTranslationMethod(){
  const method=state.panelPreferences.translationMethod||'web';
  $('translation-method').value=method;$('translation-method').disabled=captionEditingLocked();
  for(const card of document.querySelectorAll('[data-translation-card]'))card.hidden=method==='manual'||card.dataset.translationCard!==(method==='web'?'manual':method);
  $('manual-actions').hidden=false;
  if(method==='manual')$('manual-tools').open=true;
}

function processingSegmentation(){return state.panelPreferences.processingWorkflow==='segmentation'||deepseekAutoSubmit?.task==='segmentation';}
function renderProcessingControls(){
  const cutting=processingSegmentation(),method=state.panelPreferences.translationMethod||'web',locked=captionEditingLocked();
  $('processing-segmentation').checked=cutting;$('processing-segmentation').disabled=locked;
  $('prepare-details').hidden=!cutting;
  $('prepare-counts').hidden=!cutting;
  $('direct-batch-field').hidden=cutting;
  $('prepare-batch-field').hidden=!cutting;
  $('batch-scope-details').hidden=cutting;
  const chatgpt = method === "web" && state.webChatProvider === "chatgpt";
  $("chatgpt-controls").hidden = !chatgpt;
  $("chatgpt-send-text").disabled = locked;
  $("deepseek-read").textContent = chatgpt ? "导入已复制的回复" : "检查回复";
  $("deepseek-read").disabled = chatgpt ? locked : deepseekBusy;
  $("prepare-send").hidden = method === "manual";
  $("prepare-auto").hidden = method === "manual" || chatgpt;
  $("prepare-stop").hidden = chatgpt;
  $('prepare-send').textContent='提交本批';$('prepare-auto').textContent='自动连续提交';
  const current=state.manualBatches?.[state.manualBatchIndex]||[];
  const pending=cutting?state.rawCues.length:selectedManualBatchIndices().some(index=>remainingManualPositions(state.manualBatches[index]).length);
  $('prepare-send').disabled=locked||!(cutting?pending:remainingManualPositions(current).length&&(!$('batch-scope-details').open||state.selectedBatchIndices.has(state.manualBatchIndex)));
  $('prepare-auto').disabled=locked||!pending;
  $('prepare-stop').disabled=!state.running&&!state.googleRunning&&!deepseekAutoSubmit&&!deepseekJob;
  $('translate-pause').hidden=method!=='api'||!state.running;
  $('api-details').hidden=method!=='api';
  $('manual-copy').disabled=locked||!(cutting?state.rawCues.length:promptBatchIndices().length);
  $('manual-paste').disabled=state.running||deepseekBusy||!state.cues.length;
  $('manual-copy').textContent=cutting?'复制切分 Prompt':'复制翻译 Prompt';
  for(const id of ['process-word-fix','process-notes'])$(id).closest('label').hidden=cutting||method==='google';
  if(cutting)$('prepare-send').textContent='提交切分';
  $('manual-paste').textContent='导入回复';
  $('manual-copy').className=method==='manual'?'primary-button':'secondary-button';
  $('translation-method').querySelector('option[value="google"]').disabled=cutting;
  $('deepseek-open').textContent=(deepseekJob?.task==='segmentation'||cutting&&!deepseekJob)?'打开切分聊天':'打开翻译聊天';
  $('prepare-status').hidden=false;
  if(method!=='api'){$('translate-progress').hidden=true;$('translate-error').hidden=true;}
  if (state.youtubePanelExperience) renderYoutubePanelExperience();
}
function youtubePanelActive() {
  return !localMode && state.site === "youtube" && Boolean(state.youtubePanelExperience);
}

function renderYoutubePanelExperience() {
  const active = youtubePanelActive(), dialog = $("youtube-first-run"), bar = $("youtube-quick-actions");
  document.body.classList.toggle("youtube-compact", active);
  $("youtube-mode").hidden = !active;
  bar.hidden = !active || state.activeTab !== "translate";
  $("youtube-copy").hidden = bar.hidden;
  if (!active) {
    if (dialog.open) dialog.close();
    return;
  }
  const experience = state.youtubePanelExperience;
  const advanced = !experience.simpleMode;
  $("youtube-optimize-import").checked = experience.optimizeImport !== false;
  $("youtube-advanced").setAttribute("aria-pressed", String(advanced));
  $("youtube-simple").setAttribute("aria-pressed", String(!advanced));
  // A reset can run before the first video establishes the YouTube site.
  const status = $("prepare-status");
  if (status.textContent === "尚未开始") status.textContent = "";
  for (const [key, value] of [
    ["youtubeWeb", advanced && experience.showWebAuto], ["youtubeBatch", advanced && experience.showBatchTools],
    ["youtubeWorkflow", advanced && experience.showWorkflowTools], ["youtubeSubtitle", experience.showSubtitleTools]
  ]) {
    if (document.body.dataset[key] !== String(value)) document.body.dataset[key] = String(value);
  }
  if (!experience.showBatchTools) $("batch-scope-details").open = false;
  const preparing = state.youtubeSubmitPending || state.youtubeCopyPending;
  $("youtube-copy").disabled = preparing || $("manual-copy").disabled;
  $("youtube-submit").disabled = preparing || captionEditingLocked() || !state.cues.length;
  $("youtube-stop").hidden = $("prepare-stop").disabled;
  if (!experience.preferredMode && !youtubeFirstRunBusy && !dialog.open) dialog.showModal();
  else if (experience.preferredMode && dialog.open) dialog.close();
}

let youtubeFirstRunBusy = false;
async function chooseYoutubePanelMode(mode) {
  if (!youtubePanelActive() || youtubeFirstRunBusy) return;
  youtubeFirstRunBusy = true;
  try {
    const preferredMode = mode || (state.panelPreferences.translationMethod === "api" ? "api" : "manual");
    state.youtubePanelExperience = await writeYoutubePanelExperience({preferredMode}, {applyPreferredMode: Boolean(mode)});
    if (mode && youtubePanelActive()) {
      const preferences = await loadPanelPreferences("youtube");
      if (youtubePanelActive()) state.panelPreferences = preferences;
    }
  } finally {
    youtubeFirstRunBusy = false;
    renderTranslationPanel();
  }
}

function copyCurrentWorkflowPrompt() {
  return processingSegmentation() ? copyPreparationPrompt() : copyManualBatch();
}

async function copyYoutubeCurrentBatch() {
  if (!youtubePanelActive() || state.youtubeSubmitPending || state.youtubeCopyPending || $("manual-copy").disabled) return;
  state.youtubeCopyPending = true;
  activateTab("translate");
  try {
    await copyCurrentWorkflowPrompt();
  } finally {
    state.youtubeCopyPending = false;
    renderYoutubePanelExperience();
  }
}

async function submitYoutubeCurrentBatch() {
  if (!youtubePanelActive() || state.youtubeSubmitPending || state.youtubeCopyPending || captionEditingLocked() || !state.cues.length) return;
  const method = state.panelPreferences.translationMethod;
  const flags = state.youtubePanelExperience;
  const configured = method === "api" && state.settings.apiKey?.trim()
    || method === "web" && flags.showWebAuto
    || method === "google" && flags.showWorkflowTools;
  if (!configured) {
    toast("尚未配置一键提交。请在设置中选择自己的 API，或开启网页自动提交。");
    return;
  }
  if (method === "web" && $("manual-response").value.trim()) {
    toast("粘贴框有未导入的回复。请先导入，或清空后再提交网页批次。");
    return;
  }
  state.youtubeSubmitPending = true;
  renderYoutubePanelExperience();
  try {
    await runProcessing(false);
  } finally {
    state.youtubeSubmitPending = false;
    renderYoutubePanelExperience();
  }
}

function initializeYoutubePanelExperience() {
  $("youtube-optimize-import").addEventListener("change", async event => {
    if (!youtubePanelActive()) return;
    const optimizeImport = event.target.checked;
    try {
      state.youtubePanelExperience = await writeYoutubePanelExperience({optimizeImport});
    } catch {
      toast("导入优化设置保存失败，请重试");
    }
    renderYoutubePanelExperience();
  });
  for (const [id, simpleMode] of [["youtube-advanced", false], ["youtube-simple", true]]) {
    $(id).addEventListener("click", async () => {
      if (!youtubePanelActive()) return;
      try {
        state.youtubePanelExperience = await writeYoutubePanelExperience({simpleMode});
        renderYoutubePanelExperience();
      } catch {
        toast("面板模式保存失败，请重试");
      }
    });
  }
  $("youtube-copy").addEventListener("click", () => copyYoutubeCurrentBatch().catch(error => toast(error.message)));
  $("youtube-submit").addEventListener("click", () => submitYoutubeCurrentBatch().catch(error => toast(error.message)));
  $("youtube-stop").addEventListener("click", () => $("prepare-stop").click());
  for (const [id, mode] of [["youtube-first-manual", "manual"], ["youtube-first-api", "api"], ["youtube-first-later", null]]) {
    $(id).addEventListener("click", () => chooseYoutubePanelMode(mode).catch(error => toast(error.message)));
  }
  $("youtube-first-run").addEventListener("cancel", event => {
    event.preventDefault();
    chooseYoutubePanelMode(null).catch(error => toast(error.message));
  });
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local" || !changes[YOUTUBE_PANEL_EXPERIENCE_KEY]) return;
    state.youtubePanelExperience = await readYoutubePanelExperience();
    renderYoutubePanelExperience();
  });
}

async function chatGPTAction(action, task = processingSegmentation() ? "segmentation" : "processing") {
  if (action === "read") return readManualClipboard();
  if (deepseekBusy) return;
  const site = preferenceSite(), revision = deepseekRevision;
  const newChat = action !== "open" && $("deepseek-mode").value === "new";
  const allowed = await chrome.permissions.request({origins:["https://chatgpt.com/*"]});
  if (!allowed) throw new Error("未授权访问 ChatGPT，可继续手动复制。");
  if (revision !== deepseekRevision || site !== preferenceSite()) return;
  const request = async (type, payload) => {
    const result = await chrome.runtime.sendMessage({type, site, ...payload});
    if (!result?.ok) throw new Error(result?.error || "请在 ChatGPT 查看提交状态。");
  };
  if (action === "open") return request("CHATGPT_OPEN",{task});
  let payload;
  if (action === "custom") {
    payload = {prompt:$("chatgpt-text").value,task};
    if (!payload.prompt.trim()) throw new Error("请先输入消息");
  } else if (task === "segmentation") {
    payload = await copyPreparationPrompt(true);
    if (!payload) return;
  } else {
    payload = prepareManualBatch(false,true);
    payload.task = "processing";
  }
  if (revision !== deepseekRevision || site !== preferenceSite()) return;
  await runDeepseekOperation(async () => {
    setWebProcessingStatus("正在发送到 ChatGPT…");
    try {
      await request("CHATGPT_SEND",{prompt:payload.prompt,task:payload.task,newChat});
      if (revision !== deepseekRevision || site !== preferenceSite()) return;
      if (newChat) {
        $("deepseek-mode").value = "reuse";
        await saveScopedPreference("chatgptMode",site,"reuse");
      }
      if (action !== "custom" && payload.task === "processing") {
        await rememberTranslationInvocation("chatgpt", state.settings, payload.count ?? payload.positions.length);
      }
      setWebProcessingStatus(action === "custom" ? "已发送，请在 ChatGPT 查看回复。" : "已提交，在 ChatGPT 复制回复后点「导入已复制的回复」。");
    } catch(error) {
      setWebProcessingStatus(error.message);
      throw error;
    }
  });
}

async function runProcessing(continuous){
  const method=state.panelPreferences.translationMethod||'web';
  if(method==='web' && state.webChatProvider==='chatgpt')return chatGPTAction('send');
  if(processingSegmentation()){
    if(method==='manual'){await persistSettings();return copyPreparationPrompt();}
    if(method==='google')throw new Error('谷歌翻译仅支持直接翻译');
    state.settings.cutProvider=method==='api'?'api':webChatProvider();
    await persistSettings();
    return startPreparation(continuous);
  }
  if(method==='api')return startTranslation(false,false,!continuous);
  if(method==='google')return googleAction('send',!continuous);
  if(method==='manual')return copyManualBatch();
  return deepseekAction(continuous?'auto':'send');
}
async function saveProcessingService(){
  state.settings.cutProvider=state.panelPreferences.translationMethod==='api'?'api':webChatProvider();
  await persistSettings();renderTranslationPanel();
}

function bindEvents() {
  $('translation-method').addEventListener('change',async event=>{await rememberPanelPreference({translationMethod:event.target.value});await saveProcessingService();});
  $('processing-segmentation').addEventListener('change',async event=>{
    if(captionEditingLocked())return;
    const cutting=event.target.checked;
    if(cutting)$('prepare-details').open=true;
    
    await rememberPanelPreference({processingWorkflow:cutting?'segmentation':'direct',...(cutting&&state.panelPreferences.translationMethod==='google'?{translationMethod:'web'}:{})});
    await saveProcessingService();
  });
  $('process-notes').addEventListener('change',async()=>{
    try{state.settings=await patchUsageSettings({processingTasks:{...workflowTasks(state.settings),notes:$('process-notes').checked}},preferenceSite());renderAll();}
    catch(error){toast(error.message);renderAll();}
  });
  $('process-word-fix').addEventListener('change',async()=>{
    try{state.settings=await patchUsageSettings({processingTasks:{...workflowTasks(state.settings),wordFix:$('process-word-fix').checked}},preferenceSite());renderAll();}
    catch(error){toast(error.message);renderAll();}
  });
  $("add-caption").addEventListener("click", openNewCaptionEditor);
  $("cue-edit-save").addEventListener("click", saveCaptionEditor);
  $("cue-edit-restore").addEventListener("click", restoreCaptionEditorSource);
  $("cue-edit-restore-merged").addEventListener("click", restoreCaptionEditorMerge);
  $("cue-edit-dialog").addEventListener("close", () => { captionEditSession = null; });
  $("memory-copy-site").addEventListener("change", event => {
    $("memory-copy").disabled = !event.target.value || event.target.value === preferenceSite();
  });
  $("memory-copy").addEventListener("click",async()=>{
    try {
      const from=$("memory-copy-site").value,to=preferenceSite();if(from===to || !["youtube","bilibili","kick","local"].includes(from))return;
      const sourceSettings=await loadSettings(from),enabled=from==="bilibili"?sourceSettings.bilibiliOverlayEnabled:sourceSettings.overlayEnabled;
      state.settings=await saveSettings({...sourceSettings,overlayEnabled:enabled,bilibiliOverlayEnabled:enabled},to);
      const sourcePreferences=await loadPanelPreferences(from);
      state.panelPreferences=await savePanelPreferences({...sourcePreferences,activeTabs:{[to]:sourcePreferences.activeTabs[from] || "style"}},to);
      for(const field of ["deepseekMode","qwenMode","geminiMode","chatgptMode","webChatProvider"]) await saveScopedPreference(field,to,await loadScopedPreference(field,from));
      const size=await copyWindowPreferences(from,to);
      if(localMode) parent.postMessage({type:"LOCAL_VIDEO_COMMAND",revision:localRevision,command:"SET_PANEL_SIZE",...size},location.origin);
      if(localMode && localProject) {localProject.style=state.settings.style;state.settings.targetLanguage=state.videoContext?.targetLanguage || state.settings.targetLanguage;}
      state.view=state.settings.displayMode || "bilingual";
      restoreOverlayPreference();
      await restoreWebChatPreference();
      restorePanelControls();fillStyleControls();renderAll();scheduleOverlay();toast("已复制使用设置；在线窗口尺寸重新打开后生效");
    }catch(error){toast(error.message);}
  });

  document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => {
    activateTab(tab.dataset.tab);
    if (state.site) rememberPanelPreference({ activeTabs: { [state.site]: tab.dataset.tab } }).catch(error => toast(error.message));
  }));
  $("kick-read").addEventListener("click",()=>readKickReplay());
  $("kick-language").addEventListener("change",event=>{
    if(event.target.value==="more")readKickReplay(true);
  });
  $("refresh-button").addEventListener("click", () => loadCurrentVideo(true).catch((error) => toast(error.message)));
  $("subtitle-version").addEventListener("change",async event=>{
    const entry=state.savedSubtitles.entries.find(item=>item.id===event.target.value);
    if(!entry || state.running || state.googleRunning || deepseekBusy || deepseekAutoSubmit)return;
    state.trackSelectionExplicit=true;
    await selectTrack(entry.track.id);
  });
  $('subtitle-translations-delete').addEventListener('click',()=>clearSavedSubtitleContent('translations'));
  $('subtitle-notes-delete').addEventListener('click',()=>clearSavedSubtitleContent('notes'));
  $("subtitle-version-delete").addEventListener("click",async()=>{
    const entry=state.savedSubtitles.entries.find(item=>item.id===state.savedSubtitleId);
    if(!entry || state.loading || state.running || state.googleRunning || deepseekBusy || deepseekAutoSubmit)return;
    if(!confirm('删除这个字幕版本及其全部译文、修正和备注？删除后可点“刷新字幕”重新读取。'))return;
    const context=subtitleContext();
    state.loading=true;++state.loadVersion;renderSavedSubtitles();
    try {
      await subtitleLibrary.remove(context,entry.id);
      state.savedSubtitles=await subtitleLibrary.list(context);
      state.savedSubtitleId=null;state.sourceSnapshotKey=null;state.cacheKey=null;
      state.rawCues=[];state.baseCues=[];state.addedCues=[];state.cues=[];state.timedCues=[];state.timingEdits={};
      state.wordPlan=null;state.cuttingProgress=null;preparationPlan=null;preparationSource=null;
      state.workflowReplyIntent=null;state.manualPlanKey=null;state.preparationBatchMarker='';
      state.selectedIds.clear();state.currentCueId=null;state.lastImport=null;state.polishNotice='';
      $('manual-prompt').value='';$('manual-response').value='';
      state.translationRecord=restoreTranslation(null);loadTranslationRecord();resetApiPreview();
      setTrackHint('此版本已删除，点击“刷新字幕”重新读取');
      renderAll();scheduleOverlay();
    } catch(error) {toast(error.message);}
    finally {state.loading=false;renderSavedSubtitles();}
  });
  $("sync-earlier").addEventListener("click", () => adjustSubtitleOffset(-0.2).catch((error) => toast(error.message)));
  $("sync-later").addEventListener("click", () => adjustSubtitleOffset(0.2).catch((error) => toast(error.message)));
  $("sync-reset").addEventListener("click", () => adjustSubtitleOffset(0, true).catch((error) => toast(error.message)));
  $("track-select").addEventListener("change", event => selectTrackFromMenu(event.target.value).catch(error => toast(error.message || String(error))));
  $("caption-preference-reset").addEventListener("click", async () => {
    state.captionPreference = null;
    renderCaptionPreference();
    await chrome.storage.local.remove("youtubeCaptionPreference");
  });
  $("auto-skip-ads").addEventListener("change", async () => {
    const enabled = $("auto-skip-ads").checked;
    try {
      const saved = await patchUsageSettings({autoSkipAds: enabled}, "youtube");
      if (state.site !== "youtube") return;
      state.settings.autoSkipAds = saved.autoSkipAds;
      $("auto-skip-ads").checked = saved.autoSkipAds;
      await messageToVideo("SET_AD_SKIP", {enabled: saved.autoSkipAds});
    } catch (error) { toast(`广告开关保存失败：${error.message}`); }
  });
  $("ad-skip-diagnostics").addEventListener("click", async () => {
    try {
      const report = await messageToVideo("GET_AD_SKIP_DIAGNOSTICS");
      if (!report?.contentVersion) throw new Error("页面未返回诊断，请重新加载插件并刷新 YouTube");
      await copyToClipboard(JSON.stringify({ panelVersion: chrome.runtime.getManifest().version, ...report }, null, 2));
      $("ad-skip-status").textContent = report.status.enabled ? `广告状态：已启用 · 找到 ${report.candidates.length} 个候选控件` : "广告状态：页面实际开关未启用";
      toast("已复制广告诊断，不含网址、字幕、API 密钥或翻译记录");
    } catch (error) { toast(error.message); }
  });
  document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => changeDisplayMode(button.dataset.view).catch(error => toast(error.message))));
  $("auto-scroll").addEventListener("change", async (event) => {
    state.autoScroll = event.target.checked;
    if (state.autoScroll) scrollToActiveCue();
    await rememberPanelPreference({ autoScroll: state.autoScroll });
  });
  $('prepare-details').addEventListener('toggle',()=>{
    if(state.panelPreferences.processingPanels?.repair!==$('prepare-details').open)rememberPanelPreference({processingPanels:{repair:$('prepare-details').open}}).catch(error=>toast(error.message));
    renderCuttingPanel();
    
  });
  $('prepare-local').addEventListener('change',async event=>{
    state.settings.cutLocalEnabled=event.target.checked;
    await persistSettings();renderCuttingPanel();
    if(event.target.checked)await activateLocalPreparation(true).catch(error=>toast(error.message));
  });
  $('prepare-comparison').addEventListener('toggle',()=>{if($('prepare-comparison').open)renderCuttingPanel();});
  for(const [id,key] of [['prepare-pause','cutPauseEnabled'],['prepare-grammar','cutGrammarEnabled']])$(id).addEventListener('change',async event=>{
    state.settings[key]=event.target.checked;
    await persistSettings();renderCuttingPanel();
    if(state.settings.cutLocalEnabled&&state.rawCues.length)await activateLocalPreparation(true).catch(error=>toast(error.message));
  });
  $('prepare-batch').addEventListener('change',event=>{
    state.preparationBatchMarker=event.target.value;renderCuttingPanel();
  });
  $('prepare-local-apply').addEventListener('click',()=>activateLocalPreparation(true).catch(error=>toast(error.message)));
  for(const [id,setting] of [['prepare-target','cutLongWords'],['prepare-budget','cutBatchWords']]) $(id).addEventListener('change',async event=>{
    const field=setting;
    const value=Number(event.target.value);
    if(!Number.isSafeInteger(value)||value<1){toast('请输入大于 0 的整数');event.target.value=state.settings[field];return;}
    state.settings[field]=value;
    await persistSettings();renderCuttingPanel();
    if(field==='cutLongWords'&&state.settings.cutLocalEnabled&&$('prepare-details').open)await activateLocalPreparation(true).catch(error=>toast(error.message));
  });
  $('prepare-auto').addEventListener('click',()=>runProcessing(true).catch(error=>toast(error.message)));
  $('prepare-open').addEventListener('click',()=>state.settings.cutProvider==='chatgpt'
    ? chatGPTAction('open','segmentation').catch(error=>toast(error.message))
    : chrome.runtime.sendMessage({
    type:state.settings.cutProvider==='gemini'?'GEMINI_OPEN':state.settings.cutProvider==='qwen'?'QWEN_OPEN':'DEEPSEEK_OPEN',site:preferenceSite(),task:'segmentation'
  }).then(result=>{if(!result?.ok)toast(result?.error||'无法打开聊天');}).catch(error=>toast(error.message)));
  $('prepare-send').addEventListener('click',()=>runProcessing(false).catch(error=>toast(error.message)));
  $('prepare-stop').addEventListener('click',()=>Promise.resolve(state.running?cancelTranslation():state.googleRunning?googleAction('stop'):deepseekAction('release')).catch(error=>toast(error.message)));
  $('prepare-retry').addEventListener('click',()=>(state.panelPreferences.translationMethod==='manual'?copyPreparationPrompt():state.settings.cutProvider==='chatgpt'?chatGPTAction('send','segmentation'):runPreparation(true)).catch(error=>toast(error.message)));
  $("english-segmentation").addEventListener("change", async (event) => {
    if (localMode) { parent.postMessage({type:"LOCAL_SEGMENTATION",revision:localRevision,enabled:event.target.checked,settings:state.settings},location.origin); return; }
    state.settings.englishSegmentationEnabled = event.target.checked;
    if (state.rawCues.length) {
      ++state.loadVersion;
      await applyCueMode();
    }
    await persistSettings();
  });
  $("overlay-enabled").addEventListener("change", async (event) => {
    state.overlayEnabled = event.target.checked;
    if (state.site === "bilibili") state.settings.bilibiliOverlayEnabled = state.overlayEnabled;
    else state.settings.overlayEnabled = state.overlayEnabled;
    scheduleOverlay();
    await persistSettings();
  });
  $("search-input").addEventListener("input", renderList);
  $("clear-search").addEventListener("click", () => { $("search-input").value = ""; renderList(); });
  $("layout-toggle").addEventListener("click", async () => {
    state.layout = state.layout === "list" ? "article" : "list";
    $("layout-toggle").textContent = state.layout === "list" ? "全文视图" : "列表视图";
    renderList();
    await rememberPanelPreference({ layout: state.layout });
  });
  $("select-visible").addEventListener("click", () => { filteredCues().forEach((cue) => state.selectedIds.add(cue.id)); renderAll(); });
  $("clear-selection").addEventListener("click", () => { state.selectedIds.clear(); renderAll(); });
  $("copy-selection").addEventListener("click", copySelection);
  for (const id of ["original", "translation", "time", "notes"]) $("selection-copy-" + id).addEventListener("change", async () => {
    await rememberPanelPreference({ selectionCopyOriginal: $("selection-copy-original").checked,
      selectionCopyTranslation: $("selection-copy-translation").checked, selectionCopyTime: $("selection-copy-time").checked,
      selectionCopyNotes: $("selection-copy-notes").checked });
    updateSelectionCopyButton();
  });
  $("open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("note-copy").addEventListener("click", () => copyNotePrompt().catch(error => toast(error.message)));
  $("polish-copy").addEventListener("click", () => copyPolishBatch().catch(error => toast(error.message)));
  $('polish-original').addEventListener('change',event=>rememberPanelPreference({polishOriginal:event.target.checked}).catch(error=>toast(error.message)));

  $("polish-comparison-details").addEventListener("toggle", renderPolishPanel);
  $("batch-scope-details").addEventListener("toggle", () => { renderBatchScope(); renderManualPanel(); renderPolishPanel(); });
  $("note-reference-copy").addEventListener("click", () => copyToClipboard(state.translationReferences).then(() => toast("翻译参考已复制")).catch(error => toast(error.message)));
  $("shared-terms-picker").addEventListener("toggle", async () => {
    if (!$("shared-terms-picker").open) return;
    try {
      const terms = termEntries(await loadTermLibrary()), list = $("shared-terms-list"); list.replaceChildren();
      for (const [source, target] of terms) {
        const label = document.createElement("label"), input = document.createElement("input"); input.type = "checkbox"; input.dataset.source = source; input.dataset.target = target;
        label.append(input, document.createTextNode(`${source} => ${target}`)); list.append(label);
      }
      if (!terms.length) list.textContent = "公共术语库为空，可在设置 → 工程中添加。";
    } catch (error) { toast(error.message); }
  });
  $("shared-terms-use").addEventListener("click", async () => {
    try {
      if (!state.cues.length || state.running || state.googleRunning || deepseekAutoSubmit) throw new Error("请在字幕载入且自动任务停止后添加术语");
      const entries = [...$("shared-terms-list").querySelectorAll("input:checked")].map(input => [input.dataset.source, input.dataset.target]);
      if (!entries.length) throw new Error("请先勾选术语");
      const conflicts=translationReferenceConflicts(state.translationReferences,entries).length;
      state.translationReferences = mergeTranslationReferences(state.translationReferences, entries);
      await persistTranslations(); renderPolishPanel(); $("shared-terms-picker").open = false; toast(conflicts?`${conflicts} 条译法不一致，已一并保留，请核对`:"已加入本工程");
    } catch (error) { toast(error.message); }
  });
  $("note-references").addEventListener("change", async () => {
    try {
      const parsed=splitTranslationReferences(`翻译参考:\n${$("note-references").value || "无"}`);
      state.translationReferences = mergeTranslationReferences("",parsed.references,parsed.unrecognized);
      await persistTranslations(); renderPolishPanel(); toast(parsed.unrecognized.length?`已保存；${parsed.unrecognized.length} 条未识别，原文已保留`:"翻译参考已保存");
    } catch (error) { toast(error.message); }
  });
  $("open-header-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
  const saveVideoContext = async () => {
    if (!state.cacheKey || state.running) return;
    state.videoContext = normalizeVideoContext({ ...currentVideoContext(), background: $("video-context-background").value });
    await persistTranslations(); renderTranslationContext(); toast("本视频背景已保存");
  };
  $("video-context-save").addEventListener("click", () => saveVideoContext().catch(error => toast(error.message)));
  $("video-context-background").addEventListener("change", () => saveVideoContext().catch(error => toast(error.message)));
  $("open-player").addEventListener("click", async () => {
    try {
      if (state.cues.length) await persistTranslations();
      if (state.cues.length) await chrome.storage.local.set({ localPlayerTransfer: { title: state.title,
        cues: state.cues, originalCues: state.baseCues, rawCues:state.rawCues, segmentationEnabled:state.settings.englishSegmentationEnabled && state.rawCues.length>0 && state.rawCues.every(cue=>Number.isFinite(cue.start)&&Number.isFinite(cue.end)), translations: state.translations, translationRanges:state.translationRanges, translationReferences: state.translationReferences, corrections:state.corrections, id:state.translationRecord.id,translationOriginals:state.translationOriginals,batchRequests:state.batchRequests,
        style: state.settings.style, mode: state.view === "learning" ? "bilingual" : state.view, autoScroll: state.autoScroll,
        videoContext: currentVideoContext(), lastInvocation: normalizeTranslationInvocation(state.lastInvocation) } });
      await chrome.tabs.create({ url: chrome.runtime.getURL("player.html") });
    } catch (error) { toast(error.message || String(error)); }
  });
  $("translate-retranslate").addEventListener("click", () => startTranslation(false, true));
  $("translate-retry").addEventListener("click", () => startTranslation(true));
  $("manual-batch-select").addEventListener("change", (event) => {
    
    state.manualBatchIndex = Number(event.target.value);
    state.selectedBatchIndices = new Set([...state.selectedBatchIndices, state.manualBatchIndex]);
    state.lastCopiedManual = null;
    state.manualNotice = "";
    renderTranslationPanel();
    rememberBatchSelection();
  });
  for (const [id, choice] of [["batch-select-all", "all"], ["batch-select-pending", "pending"], ["batch-select-none", "none"]]) {
    $(id).addEventListener("click", () => {
      const previousIndex = state.manualBatchIndex;
      state.selectedBatchIndices = new Set(state.manualBatches.map((batch, index) =>
        choice === "all" || choice === "pending" && remainingManualPositions(batch).length ? index : -1).filter(index => index >= 0));
      if (!state.selectedBatchIndices.has(state.manualBatchIndex)) state.manualBatchIndex = selectedManualBatchIndices()[0] ?? 0;
      if (state.manualBatchIndex !== previousIndex) state.lastCopiedManual = null;
      renderTranslationPanel();
      rememberBatchSelection();
    });
  }
  for (const [id, field] of [["clear-speaker-markers", "clearSpeakerMarkers"], ["hide-bracket-notes", "hideBracketNotes"], ["mask-censored", "maskCensored"], ["clear-translation-periods", "clearTranslationPeriods"]]) {
    $(id).addEventListener("change", async () => {
      const draft = field === "clearSpeakerMarkers" ? { key: manualCacheKey(), prompt: $("manual-prompt").value, reply: $("manual-response").value } : null;
      state.settings[field] = $(id).checked;
      await persistSettings();
      renderAll(); scheduleOverlay();
      if (draft && draft.key === manualCacheKey()) { $("manual-prompt").value = draft.prompt; $("manual-response").value = draft.reply; }
    });
  }
  $("manual-copy").addEventListener("click", () => copyCurrentWorkflowPrompt().catch((error) => toast(error.message || String(error))));
  $("chatgpt-send-text").addEventListener("click",()=>chatGPTAction("custom").catch(error=>toast(error.message)));
  for (const action of ["open", "read"]) {
    $(`deepseek-${action}`).addEventListener("click", () => webChatProvider()==="chatgpt" ? chatGPTAction(action).catch(error=>toast(error.message)) : deepseekAction(action));
  }
  $("web-chat-provider").addEventListener("change",async()=>{await changeWebChatProvider();await saveProcessingService();});
  $("deepseek-mode").addEventListener("change", () => saveScopedPreference(`${webChatProvider()}Mode`,preferenceSite(),$("deepseek-mode").value));
  $("api-profile-select").addEventListener("change", event => changeApiProfile(event.target.value));
  $("manual-response").addEventListener("input", () => {
    $("manual-apply").disabled = !state.manualBatches[state.manualBatchIndex] ||
      !$("manual-response").value.trim() || state.running;
  });
  $("manual-paste").addEventListener("click", () => readManualClipboard()
    .catch((error) => toast(error.message || String(error))));
  $("manual-response").addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    importManualReply(text).catch((error) => toast(error.message || String(error)));
  });
  $("manual-apply").addEventListener("click", () => applyManualBatch().catch((error) => toast(error.message || String(error))));
  $("translate-pause").addEventListener("click", () => {
    state.paused = !state.paused;
    if (!state.paused) { state.resumeWaiter?.(); state.resumeWaiter = null; }
    renderTranslationPanel();
  });
  for (const id of ["open-import", "open-import-export"]) $(id).addEventListener("click", () => openImport());
  $("retry-save").addEventListener("click", () => persistTranslations().then(() => toast("译文已保存")).catch(error => toast(error.message)));
  $("backup-project").addEventListener("click", backupCurrentProject);
  $("import-apply").addEventListener("click", () => applyImport().catch((error) => { $("import-hint").textContent = error.message || String(error); $("import-hint").style.color = "#fca5a5"; }));
  for (const id of ["export-language", "export-format", "export-include-time", "export-include-notes"]) $(id).addEventListener("change", async () => {
    renderExportPreview();
    await rememberPanelPreference({ exportLanguage: $("export-language").value,
      exportFormat: $("export-format").value, exportIncludeTime: $("export-include-time").checked, exportIncludeNotes: $("export-include-notes").checked });
  });
  $("copy-button").addEventListener("click", async () => {
    try { const content = exportContent(); if (!content) throw new Error("没有可复制的内容"); await copyToClipboard(content); toast("已复制到剪贴板" + exportNotice()); }
    catch (error) { toast(error.message || String(error)); }
  });
  const downloadExport = async (saveAs, useLast = false) => {
    try {
      const content = exportContent();
      if (!selectedCues().length) throw new Error("没有可下载的字幕");
      const format = $("export-format").value;
      const extension = format === "plain" ? "txt" : format === "json3" ? "json" : format;
      const filename = `${(state.title || "video-subtitles").replace(/[<>:"/\\|?*]/g, "_").slice(0, 80)}-${format === "html" ? "学习播放器" : $("export-language").value}.${extension}`;
      const bom = format === "plain" || format === "srt" ? "\uFEFF" : "";
      const mime = format === "html" ? "text/html;charset=utf-8" : format === "json3" ? "application/json;charset=utf-8" : "text/plain;charset=utf-8";
      const blob = new Blob([bom, content], { type: mime });
      const saved = await downloadSubtitle(blob, filename, { saveAs, useLast });
      if (saved) toast((saveAs ? `已保存 ${saved}` : "下载已开始") + exportNotice());
    } catch (error) { toast(error.message || String(error)); }
  };
  $("download-button").addEventListener("click", () => downloadExport(false));
  $("download-as-button").addEventListener("click", () => downloadExport(true));
  $("download-last-button").addEventListener("click", () => downloadExport(true, true));
  bindSubtitleDirectory($("export-directory"), $("download-last-button"));
  $("caption-list-size").addEventListener("input", event => changeListFontSize(event.target.value, false).catch(error => toast(error.message)));
  $("caption-list-size").addEventListener("change", () => persistSettings().catch(error => toast(error.message)));
  $("list-font-smaller").addEventListener("click", () => changeListFontSize(state.settings.style.listSize - 1).catch(error => toast(error.message)));
  $("list-font-larger").addEventListener("click", () => changeListFontSize(state.settings.style.listSize + 1).catch(error => toast(error.message)));
  $("ktv-enabled").addEventListener("change", () => {
    state.settings.style.ktvEnabled = $("ktv-enabled").checked;
    changeDisplayMode(state.view === "learning" ? "bilingual" : state.view).catch(error => toast(error.message));
  });
  $("learning-enabled").addEventListener("change", () => {
    state.settings.style.learningEnabled = $("learning-enabled").checked;
    changeDisplayMode("bilingual").catch(error => toast(error.message));
  });
  $("open-reading-style").addEventListener("click",()=>{activateTab("style");$("reading-settings").open=true;$("reading-settings").scrollIntoView({block:"center"});});
  const styleIds = ["note-enabled", "note-duration-mode", "note-seconds", "note-position", "note-size", "note-width", "note-opacity", "overlay-font-family", "overlay-translation-font", "panel-font-size", "list-size", "list-weight", "list-line-height", "original-size", "translation-size", "original-color", "translation-color", "background-color", "background-enabled", "background-opacity", "background-padding-x", "background-padding-y", "overlay-position", "overlay-width", "overlay-horizontal-scale", "overlay-line-gap", "overlay-order", "original-comma-breaks", "scale-with-player", "text-outline", "text-shadow", "learning-variant", "learning-reveal-from-end", "reading-unit", "reading-seconds", "reading-letters-per-han", "ktv-inactive-color", "ktv-active-color", "overlay-font-weight"];
  if (typeof ResizeObserver === "function") new ResizeObserver(renderStyleSample).observe($("preview-frame"));
  let previewFrame = 0, listDirty = false, overlayDirty = false;
  const sendStyle = commit => {
    if (localMode || state.overlayEnabled) messageToVideo("SET_OVERLAY_STYLE", {
      videoId:state.videoId, style:state.settings.style, commit
    });
  };
  for (const id of styleIds) $(id).addEventListener("change", () => {
    if (localMode) sendStyle(true);
    persistSettings().catch(error => toast(error.message));
  });
  for (const id of styleIds) $(id).addEventListener("input", () => {
    state.settingsSaveRevision = (state.settingsSaveRevision || 0) + 1;
    const style = state.settings.style;
    style.panelFontSize = Number($("panel-font-size").value);
    style.listSize = Number($("list-size").value);
    style.listWeight = Number($("list-weight").value);
    style.listLineHeight = Number($("list-line-height").value);
    style.originalSize = Number($("original-size").value);
    style.translationSize = Number($("translation-size").value);
    style.originalColor = $("original-color").value;
    style.translationColor = $("translation-color").value;
    style.backgroundColor = $("background-color").value;
    style.backgroundEnabled = $("background-enabled").checked;
    style.backgroundOpacity = Number($("background-opacity").value);
    style.noteDurationMode = $("note-duration-mode").value; style.noteSeconds = Math.max(style.noteDurationMode === "fixed" ? 1 : 4, Number($("note-seconds").value));
    style.noteEnabled = $("note-enabled").checked; style.notePosition = $("note-position").value;
    style.noteSize = Number($("note-size").value); style.noteWidth = Number($("note-width").value); style.noteOpacity = Number($("note-opacity").value);
    style.backgroundPaddingX = Number($("background-padding-x").value);
    style.backgroundPaddingY = Number($("background-padding-y").value);
    style.overlayPosition = Number($("overlay-position").value);
    style.overlayWidth = Number($("overlay-width").value);
    style.overlayHorizontalScale = Number($("overlay-horizontal-scale").value);
    style.overlayLineGap = Number($("overlay-line-gap").value);
    style.translationFont = $("overlay-translation-font").value;
    style.fontFamily = $("overlay-font-family").value;
    style.overlayOrder = $("overlay-order").value;
    style.scaleWithPlayer = $("scale-with-player").checked;
    style.textOutline = $("text-outline").checked;
    style.textShadow = $("text-shadow").checked;
    style.originalCommaBreaks = $("original-comma-breaks").checked;
    if(id === "reading-unit") $("reading-seconds").value = Number((style.readingSecondsPerTenChars*Number($("reading-unit").value)/10).toFixed(3));
    style.readingUnitChars = Number($("reading-unit").value);
    style.readingSecondsPerTenChars = Number($("reading-seconds").value)*10/style.readingUnitChars;
    style.readingLettersPerHan = Number($("reading-letters-per-han").value);
    style.learningRevealFromEnd = Number($("learning-reveal-from-end").value);
    style.learningVariant = $("learning-variant").value;
    style.ktvInactiveColor = $("ktv-inactive-color").value;
    style.ktvActiveColor = $("ktv-active-color").value;
    style.overlayFontWeight = Number($("overlay-font-weight").value);
    if (id === "panel-font-size" || id.startsWith("list-")) listDirty = true;
    else overlayDirty = true;
    if (!previewFrame) previewFrame = requestAnimationFrame(() => {
      previewFrame = 0;
      if (listDirty) applyListStyle();
      if (overlayDirty) {
        syncLearningOptions();
        updateStylePreview();
        sendStyle(false);
      }
      listDirty = overlayDirty = false;
    });
  });
  $("reset-style").addEventListener("click", async () => {
    const youtubeTuning = youtubePanelActive()
      ? Object.fromEntries(YOUTUBE_CAPTION_BEHAVIOR_STYLE_FIELDS.map(key => [key, state.settings.style[key]])) : {};
    state.settings.style = { ...DEFAULT_STYLE, ...youtubeTuning };
    if (state.view === "learning" && !youtubePanelActive()) {
      state.view = "bilingual";
      state.settings.displayMode = "bilingual";
    }
    await persistSettings();
    fillStyleControls();
    renderList();
    scheduleOverlay();
  });
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === "local" && changes[`panelPreferences:${preferenceSite()}`] && !state.panelPreferencesSaving) {
      const previousLayout = state.layout, wasFollowing = state.autoScroll;
      state.panelPreferences = normalizePanelPreferences(changes[`panelPreferences:${preferenceSite()}`].newValue);
      restorePanelControls();
      if (previousLayout !== state.layout) renderList();
      else if (!wasFollowing && state.autoScroll) scrollToActiveCue();
      if (state.youtubePanelExperience && state.site === "youtube") renderTranslationPanel();
      renderExportPreview();
    }
    if (area === "local" && changes[`${webChatProvider()}Mode:${preferenceSite()}`]) $("deepseek-mode").value = changes[`${webChatProvider()}Mode:${preferenceSite()}`].newValue === "new" ? "new" : "reuse";
    if (area === "local" && state.cacheKey && changes[state.cacheKey] && changes[state.cacheKey].newValue === undefined
        && !(await readRecords(state.cacheKey))[state.cacheKey]) {
      cancelTranslation();
      state.translationRecord = restoreTranslation(null);
      loadTranslationRecord();
      renderAll();
      scheduleOverlay();
    }
    if (area === "local" && changes.youtubeCaptionPreference) {
      state.captionPreference = changes.youtubeCaptionPreference.newValue || null;
      renderCaptionPreference();
    }
    if (area === "local" && changes[`${webChatProvider()}Job:${preferenceSite()}`]) {
      deepseekJob = changes[`${webChatProvider()}Job:${preferenceSite()}`].newValue || null;
      if (!deepseekJob) stopDeepseekAutoRead();
      renderTranslationPanel();
    }
    if (area !== "local" || !(changes.settings || changes[`settings:${preferenceSite()}`])) return;
    if (state.settingsSaving) return;
    const previousKey = state.cacheKey;
    const previousMode = state.settings.englishSegmentationEnabled;
    state.settings = typeof localMode !== "undefined" && localMode ? withLocalProjectSettings(await loadSettings("local")) : await loadSettings(state.site || "youtube");
    state.view = state.settings.displayMode || state.view;
    document.querySelectorAll("[data-view]").forEach(button => button.classList.toggle("selected", button.dataset.view === (state.view === "learning" ? "bilingual" : state.view)));
    restoreOverlayPreference();
    renderSegmentationControl();
    fillStyleControls();
    renderAll();
    scheduleOverlay();
    if (!localMode && previousMode !== state.settings.englishSegmentationEnabled && state.rawCues.length) {
      ++state.loadVersion;
      await applyCueMode();
    } else if (state.cues.length && cueCacheKey() !== previousKey && !state.running) await restoreTranslations();
  });
}

async function init() {
  initializeBatchSizeControls();
  onRecordChanged(async key => {
    if (key !== state.cacheKey) return;
    cancelTranslation(); stopDeepseekAutoRead(); ++deepseekRevision; deepseekAutoSubmit = null;
    ++googleRevision; state.googleRunning = false;
    await restoreTranslations(); renderAll(); scheduleOverlay();
  });
  onRecordRemoved(async key => {
    if (key !== state.cacheKey || (await readRecords(key))[key]) return;
    cancelTranslation(); stopDeepseekAutoRead(); ++deepseekRevision; deepseekAutoSubmit = null;
    ++googleRevision; state.googleRunning = false;
    state.timingEdits = {};
    state.addedCues = [];
    state.cues = shiftCueTimes(state.baseCues, state.subtitleOffset);
    state.timedCues = state.cues.filter(cue => Number.isFinite(cue.start));
    state.translationRecord = restoreTranslation(null); loadTranslationRecord(); renderAll(); scheduleOverlay();
  });
  
  state.settings = typeof localMode !== "undefined" && localMode ? withLocalProjectSettings(await loadSettings("local")) : await loadSettings(state.site || "youtube");
  state.panelPreferences = await loadPanelPreferences(preferenceSite());
  restorePanelControls();
  state.view = state.settings.displayMode || "bilingual";
  if (!localMode) {
    state.youtubePanelExperience = await readYoutubePanelExperience();
    initializeYoutubePanelExperience();
  }
  const webSaved = await chrome.storage.local.get("youtubeCaptionPreference");
  state.captionPreference = webSaved.youtubeCaptionPreference || null;
  await restoreWebChatPreference();
  if (deepseekJob) $("prepare-status").textContent = `有待处理的网页批次 ${deepseekJob.marker}；可读取回复或打开聊天。`;
  restoreOverlayPreference();
  renderSubtitleOffset();
  renderSegmentationControl();
  bindEvents();
  fillMemoryControls();
  fillStyleControls();
  renderTrackSelect();
  renderAll();
  if (localMode) { initializeLocalTools(); setInterval(() => syncVideoTime().catch(() => {}),100); return; }
  await loadCurrentVideo();
  if(deepseekJob&&['sent','watching','needs_attention','uncertain'].includes(deepseekJob.status))scheduleDeepseekAutoRead(deepseekJob,1200);
  syncTimer = setInterval(() => loadCurrentVideo().catch(() => {}), 2300);
  setInterval(() => syncCaptionTracks().catch(() => {}), 3500);
  setInterval(() => syncVideoTime().catch(() => {}), 100);
  if (!embedded) chrome.tabs.onActivated.addListener(() => loadCurrentVideo().catch(() => {}));
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tabId && info.url) loadCurrentVideo().catch(() => {});
  });
}

init().catch((error) => toast(`启动失败：${error.message || error}`));

$("segmentation-diagnostic").addEventListener("click", async () => {
  try {
    const track = selectedTrack();
    const playback = await messageToVideo("GET_VIDEO_STATE");
    const sameVideo = playback?.videoId === state.videoId;
    const time = sameVideo ? playback.time : null;
    const active = Number.isFinite(time) ? findActiveCue(time) : null;
    const diagnostic = { panelVersion: chrome.runtime.getManifest().version, extensionVersion: chrome.runtime.getManifest().version, engine: SEGMENTATION_ENGINE,
      videoId: state.videoId, site: state.site, smartEnabled: state.settings.englishSegmentationEnabled,
      cuttingRules: {local:state.settings.cutLocalEnabled,punctuation:true,pause:state.settings.cutPauseEnabled,grammar:state.settings.cutGrammarEnabled},
      appliedWordPlan: state.wordPlan,
      cuttingProgress: state.cuttingProgress,
      track: track ? { languageCode:track.languageCode, kind:track.kind, name:track.name } : null,
      savedSubtitleId: state.savedSubtitleId, sourceSnapshotKey: state.sourceSnapshotKey,
      timing: { subtitleOffset: state.subtitleOffset, playbackTime: time,
        playbackRate: sameVideo ? playback.playbackRate : null, paused: sameVideo ? playback.paused : null,
        activeCue: active ? { id: active.id, start: active.start, end: active.end, text: active.text } : null,
        sourceCuesAtPlayback: Number.isFinite(time) ? state.rawCues.filter(cue => cue.start <= time && time < cue.end) : [],
        sourceCuesWithWordTimes: state.rawCues.filter(cue => cue.wordSpans?.length).length,
        sourceCueCount: state.rawCues.length },
      rawCues:state.rawCues, baseCues:state.baseCues, corrections:state.corrections,
      sourceViolations:sentenceBoundaryViolations(state.baseCues),
      displayViolations:sentenceBoundaryViolations(state.baseCues.map(c=>({...c,text:state.corrections[c.id] ?? c.text}))) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(diagnostic,null,2)],{type:"application/json"}));
    const link = document.createElement("a");link.href=url;link.download="字幕断句诊断.json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),10000);toast("已导出当前视频原文与断句诊断，不含密钥或译文");
  } catch(error) {toast(error.message);}
});









