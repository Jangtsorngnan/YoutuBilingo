(() => {
"use strict";
const C = window.__vcCaptions, P = window.__vcLocalProject, R = window.__vcOverlayRenderer, L = window.__vcLearningMode, V = window.__vcVideoContext, S = window.__vcSubtitleCleanup;
const { formatEditorTime, parseEditorTime } = window.__vcTiming;
const $ = id => document.getElementById(id), video = $("video");
let preferences = {};
try { preferences = JSON.parse(localStorage.getItem("vcaption-player-preferences") || "{}"); } catch { /* Storage may be disabled. */ }
let clearSpeakerMarkers = preferences.clearSpeakerMarkers !== false;
let project = P.normalizeProject(preferences), selectedId = null, dirty = false, mediaUrl, editRevision = 0;
let expandedProject = null, expandedTranslations = null;
function displayTranslations() {
  if (expandedProject !== project) {
    expandedProject = project;
    const expanded = window.__vcTranslationRecord.expandTranslationRanges(project.cues,project.translations,project.translationRanges);
    expandedTranslations = Object.fromEntries(Object.entries(expanded).map(([id,text])=>[id,S.stripSpeakerMarkers(text,{clearSpeakerMarkers})]));
  }
  return expandedTranslations;
}
let panelWidth=Number(preferences.panelWidth)||350,panelHeight=Number(preferences.panelHeight)||650;
function applyPanelSize() {
  panelWidth=Math.min(700,Math.max(280,panelWidth));panelHeight=Math.min(1600,Math.max(280,panelHeight));
  $("panel-width").value=panelWidth;$("panel-height").value=panelHeight;
  $("stage").parentElement?.parentElement?.style.setProperty("--local-panel-width",`${panelWidth}px`);
  $("stage").parentElement?.parentElement?.style.setProperty("--local-panel-height",`${panelHeight}px`);
}
applyPanelSize();
for(const id of ["panel-width","panel-height"]) for(const event of ["input","change"]) $(id).addEventListener(event,()=>{
  panelWidth=Number($("panel-width").value)||350;panelHeight=Number($("panel-height").value)||650;applyPanelSize();remember();
  window.chrome?.storage?.local?.set({localPanelSize:{width:panelWidth,height:panelHeight}})?.catch(()=>{});
});
let playbackNotes = Object.freeze({});
let timed = [], rows = new Map(), cueMap = new Map(), undo = [], redo = [], renderKey = "", activeId = null, shownId = null;
let originalKtv, translationKtv, rowKtv, rowKtvId, stopAt = null, pendingSave = false, saveRevision = 0, saveQueue = Promise.resolve();
let  importRevision = 0, draftSplitIndex = null;
let projectManagementRevision = '';
const projectManagementChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('vcaption-local-project-management') : null;
let localPreferenceWrites=Promise.resolve();
let noteHost = null;
let toolsReady = false, toolsRevision = 0, previewEnabled = true, overlaySnapshot = null;
const toolsFrame = $("local-tools");
function publishProject() {
  if (!toolsReady) return;
  if (!project.projectId) project.projectId = crypto.randomUUID();
  toolsFrame.contentWindow.postMessage({ type: "LOCAL_PROJECT", revision: ++toolsRevision, project: P.normalizeProject(project),preferences:{exportFormat:$("export-format").value,exportLanguage:$("export-language").value,exportIncludeNotes:$("export-include-notes").checked,autoScroll:project.autoScroll,clearSpeakerMarkers} }, location.origin);
}
function publishPreview() { if (toolsReady) toolsFrame.contentWindow.postMessage({type:"LOCAL_PREVIEW",revision:toolsRevision,style:project.style,mode:effectiveMode(project,project.style),autoScroll:project.autoScroll},location.origin); }
function refreshContext() {
  $("project-title").textContent = project.videoContext.videoTitle || project.title;
  for (const [id,key] of [["context-video-title","videoTitle"],["context-video-url","videoUrl"],["context-source-language","sourceLanguage"],["context-target-language","targetLanguage"],["context-background","background"]]) {
    if (document.activeElement !== $(id)) $(id).value = project.videoContext[key] || "";
  }
  $("context-media").textContent = [project.videoContext.mediaName, project.videoContext.duration != null ? `${project.videoContext.duration.toFixed(1)} 秒` : "", project.videoContext.videoWidth ? `${project.videoContext.videoWidth} × ${project.videoContext.videoHeight}` : ""].filter(Boolean).join(" · ");
  $("context-invocation-summary").textContent = V.translationInvocationSummary(project.lastInvocation);
  $("context-invocation").textContent = project.lastInvocation ? [project.lastInvocation.videoContext.videoTitle,project.lastInvocation.sharedContext,project.lastInvocation.videoContext.background].filter(Boolean).join("\n") : "";
}
$("context-save").onclick = guard(() => {
  project.videoContext = V.normalizeVideoContext({ ...project.videoContext, videoTitle: $("context-video-title").value, videoUrl: $("context-video-url").value, sourceLanguage: $("context-source-language").value, targetLanguage: $("context-target-language").value, background: $("context-background").value });
  editRevision++; refreshContext(); autosave(); publishProject(); status("视频背景已保存到当前工程");
});
$("segmentation").onchange = guard(async () => {
  if (!applyDraft()) return;
  const current=project;status($("segmentation").checked?"正在优化字幕断句…":"正在恢复原始字幕…");
  const next=await P.setProjectSegmentation(current,$("segmentation").checked);
  if(project===current)commit(next, "已切换字幕断句");
});
$("show-list").onclick = () => { toolsFrame.hidden = true; $("tools-hint").hidden = true; toolsFrame.parentElement.classList.remove("tools-open"); $("show-list").classList.add("primary"); $("show-tools").classList.remove("primary"); remember(); };
$("show-tools").onclick = guard(() => {
  if (!applyDraft()) return;
  if (!window.chrome?.runtime?.getURL) { $("tools-hint").hidden = false; return; }
  toolsFrame.parentElement.classList.add("tools-open"); $("show-tools").classList.add("primary"); $("show-list").classList.remove("primary"); toolsFrame.hidden = false;
  if (!toolsFrame.getAttribute("src")) toolsFrame.src = chrome.runtime.getURL("sidepanel.html?local=1");
  else publishProject();
  remember();
});
if (window.chrome?.runtime?.getURL) window.addEventListener("message", event => {
  if (event.source !== toolsFrame.contentWindow || event.origin !== location.origin) return;
  const message = event.data;
  if (message?.type === "LOCAL_TOOLS_READY") { toolsReady = true; publishProject(); }
  if(message?.type==="LOCAL_USE_PREFERENCES" && message.revision===toolsRevision) {
    const value=message.preferences || {};
    if(["srt","vtt","json3","plain","html","ass"].includes(value.exportFormat)) $("export-format").value=value.exportFormat;
    if(typeof value.exportIncludeNotes === "boolean") $("export-include-notes").checked=value.exportIncludeNotes;
    if(["original","translation","bilingual"].includes(value.exportLanguage)) $("export-language").value=value.exportLanguage;
    if(typeof value.autoScroll==="boolean") {project.autoScroll=value.autoScroll;$("follow").checked=value.autoScroll;}
    remember();
  }
  if (message?.type === "LOCAL_SEGMENTATION" && message.revision === toolsRevision) {
    guard(async () => { if (applyDraft()) {const current=project;const next=await P.setProjectSegmentation(current,message.enabled,undefined,message.settings);if(project===current)commit(next,"已切换字幕布局，原有译文按布局保留");} })();
  }
  if (message?.type === "LOCAL_SOURCE" && message.revision === toolsRevision) { guard(() => loadSource(message.text,message.name))(); }
  if (message?.type === "LOCAL_RESULT" && message.revision === toolsRevision) {
    // No echo: updates from the existing translation panel already belong to this revision.
    const value = message.project;
    const editing = cueMap.get(selectedId);
    const previousFields = {"edit-source":sourceCue(editing)?.text ?? "","edit-translation":project.translations[selectedId] ?? "","edit-start":formatEditorTime(editing?.start),"edit-end":formatEditorTime(editing?.end)};
    const draft = dirty ? Object.fromEntries(Object.entries(previousFields).filter(([id,value]) => String($(id).value) !== String(value)).map(([id]) => [id,$(id).value])) : null;
    project = P.normalizeProject({ ...project, ...value, originalCues: value.originalCues ?? project.originalCues, rawCues: value.rawCues ?? project.rawCues });
    editRevision++; rebuild(); autosave();
    if (draft && Object.keys(draft).length) { for (const [id,value] of Object.entries(draft)) $(id).value = value; markDirty(); }
  }
  if (message?.type === "LOCAL_VIDEO_COMMAND" && message.revision === toolsRevision) {
    if(message.command==="SET_PANEL_SIZE") {panelWidth=Number(message.width)||350;panelHeight=Number(message.height)||650;applyPanelSize();remember();}
    if (message.command === "SEEK" && Number.isFinite(message.time)) { video.currentTime = Math.max(0,message.time); draw(); }
    if (message.command === "SET_OVERLAY_STYLE") {
      project.style = P.projectStyle(message.style);
      if (message.commit) { editRevision++; refreshControls(); autosave(); }
      else applyPlayerStyle();
      renderKey = "";
      draw();
    }
    if (message.command === "SET_OVERLAY") {
      project.style = P.projectStyle(message.style); project.mode = message.mode === "learning" ? "bilingual" : message.mode;
      if(typeof message.clearSpeakerMarkers === "boolean") { clearSpeakerMarkers=message.clearSpeakerMarkers; expandedProject=null; $("clear-speaker-markers").checked=clearSpeakerMarkers; }
      previewEnabled = message.enabled !== false;
      overlaySnapshot = {cues:message.cues,translations:message.translations,notes:Object.freeze(message.notes || {})}; renderKey = "";
      editRevision++; refreshControls(); renderList(); draw(); autosave();
    }
  }
});
const styleFields = { "note-mode":"noteDurationMode", "note-seconds":"noteSeconds", "translation-font":"translationFont", "font-family":"fontFamily", "original-size": "originalSize", "translation-size": "translationSize", "list-size": "listSize",
  position: "overlayPosition", width: "overlayWidth", scale: "overlayHorizontalScale", gap: "overlayLineGap", order: "overlayOrder",
  "original-color": "originalColor", "translation-color": "translationColor", "active-color": "ktvActiveColor",
  "inactive-color": "ktvInactiveColor", "background-color": "backgroundColor", opacity: "backgroundOpacity",
  "background-padding-x": "backgroundPaddingX", "background-padding-y": "backgroundPaddingY",
  variant: "learningVariant", reading: "readingSecondsPerTenChars", "reading-unit":"readingUnitChars", "reading-letters-per-han":"readingLettersPerHan", countdown: "learningRevealFromEnd" };

const effectiveMode = (proj, st) => proj.mode === "bilingual" && st?.learningEnabled ? "learning" : proj.mode;
function status(text, error = false) { $("status").textContent = text; $("status").classList.toggle("error", error); }
function importResultMessage(result) {
  return ["处理结果已载入",result.importUnmatchedRepairs?`${result.importUnmatchedRepairs} 项修复未找到原文`:"",result.importUnrecognizedReferences?`${result.importUnrecognizedReferences} 条翻译参考未识别，原文已保留`:"",result.importReferenceConflicts?`${result.importReferenceConflicts} 条译法不一致，已一并保留，请核对`:""].filter(Boolean).join("；");
}
function guard(action) { return (...args) => Promise.resolve().then(() => action(...args)).catch(error => status(error.message || String(error), true)); }
async function savedProject() {
  const {current,revision}=await window.__vcLocalProjectStorage.readLocalProjectState();
  projectManagementRevision=revision;return current;
}
const storeProject=(snapshot,revision)=>window.__vcLocalProjectStorage.saveLocalProjectState(snapshot,revision);
function remember() {
  preferences = { style: project.style, mode: project.mode, autoScroll: project.autoScroll, clearSpeakerMarkers,
    exportIncludeNotes: $("export-include-notes").checked, exportLanguage: $("export-language").value, exportFormat: $("export-format").value, speed: $("speed").value, panelWidth, panelHeight,toolsOpen:toolsFrame.hidden===false };
  try { localStorage.setItem("vcaption-player-preferences", JSON.stringify(preferences)); } catch { /* Project save reports persistent-storage errors. */ }
  const storage=window.chrome?.storage?.local;
  if(storage?.set && storage?.get && !toolsReady) {
    const snapshot={style:structuredClone(project.style),displayMode:project.mode,englishSegmentationEnabled:project.segmentationEnabled,clearSpeakerMarkers};
    localPreferenceWrites=localPreferenceWrites.catch(()=>{}).then(async()=>{
      const data=await storage.get(["settings:local","settings"]),legacy=data.settings || {};
      const seed=Object.fromEntries(["activeApiProfileId","overlayEnabled","bilibiliOverlayEnabled","autoSkipAds","hideBracketNotes","maskCensored","clearTranslationPeriods"].filter(key=>legacy[key]!==undefined).map(key=>[key,legacy[key]]));
      await storage.set({"settings:local":{...seed,...data["settings:local"],...snapshot}});
    }).catch(()=>{});
  }
}
function autosave() {
  remember(); pendingSave = true;
  $("save-state").textContent = "正在保存到此浏览器…";
  const revision = ++saveRevision, snapshot = P.storedProject(project), managementRevision = projectManagementRevision;
  // Queue the snapshot immediately: closing within the old debounce window
  // must not discard the most recent edit. Only the latest commit says saved.
  saveQueue = saveQueue.catch(() => {}).then(() => storeProject(snapshot, managementRevision)).then(() => {
    if (revision === saveRevision) { pendingSave = false; $("save-state").textContent = "已在此浏览器保存 · 视频需重新选择"; }
  }).catch(() => { if (revision === saveRevision) { pendingSave = true; $("save-state").textContent = "浏览器保存不可用，请点击“保存工程”下载备份"; } });
  return saveQueue;
}

function refreshControls() {
  refreshContext(); $("segmentation").checked = project.segmentationEnabled; $("segmentation").disabled = !project.rawCues.length || !project.rawCues.every(cue => Number.isFinite(cue.start) && Number.isFinite(cue.end));
  $("mode").value = project.mode; $("ktv").checked = project.style.ktvEnabled;
  $("learn").checked = project.style.learningEnabled; $("learn").disabled = project.mode !== "bilingual";
  $("follow").checked = project.autoScroll;
  $("scale-with-player").checked = project.style.scaleWithPlayer !== false;
  $("text-outline").checked = project.style.textOutline !== false;
  $("original-comma-breaks").checked = project.style.originalCommaBreaks;
  $("background-enabled").checked = project.style.backgroundEnabled !== false;
  for (const [id, key] of Object.entries(styleFields)) $(id).value = key === "translationFont" ? project.style.translationFont || project.style.fontFamily || "Arial" : project.style[key];
  const config=L.readingConfig(project.style);
  $("reading").value=Number((config.secondsPerTenChars*config.unit/10).toFixed(3));
  $("reading").min=config.unit===1 ? ".01" : ".1";$("reading").max=config.unit===1 ? "2" : "20";$("reading").step=config.unit===1 ? ".01" : ".1";
  $("reading-formula").textContent=L.readingDescription(project.style);
  $("reading-limits").textContent=`学习译文：0.2–3 秒；备注：${project.style.noteDurationMode === "fixed" ? `固定 ${project.style.noteSeconds} 秒` : `至少 ${project.style.noteSeconds} 秒，约每秒 5 个汉字或 2.5 个英文词`}`;
  $("note-seconds-label").textContent=project.style.noteDurationMode === "fixed" ? "备注固定秒数" : "备注最短秒数";
  $("note-seconds").min=project.style.noteDurationMode === "fixed" ? "1" : "4";
  $("undo").disabled = !undo.length; $("redo").disabled = !redo.length;
  applyPlayerStyle();
}

function applyPlayerStyle() {
  R.applyStyle($("overlay"), $("original-line"), $("translation-line"), project.style);
  $("cue-list").style.fontSize = `${project.style.listSize}px`;
  $("cue-list").style.fontWeight = project.style.listWeight;
  $("cue-list").style.lineHeight = project.style.listLineHeight;
}
function loadEditor() {
  const cue = cueMap.get(selectedId);
  $("edit-label").textContent = cue ? `编辑 #${cue.id}` : "选择一条字幕进行编辑";
  $("edit-source").value = sourceCue(cue)?.text ?? ""; $("edit-translation").value = cue ? project.translations[cue.id] ?? "" : "";
  $("edit-start").value = formatEditorTime(cue?.start); $("edit-end").value = formatEditorTime(cue?.end);
  for (const id of ["edit-source", "edit-translation", "edit-start", "edit-end", "set-start", "set-end", "preview-cue", "split", "merge", "restore", "delete"]) $(id).disabled = !cue;
  dirty = false; draftSplitIndex = null; $("edit-apply").disabled = true;
}
function rebuild() {
  overlaySnapshot = null;
  const valid = project.cues.filter(cue => Number.isFinite(cue.start) && Number.isFinite(cue.end));
  timed = R.connectTranslationRanges(valid,project.translationRanges);
  playbackNotes = Object.freeze({...project.notes});
  cueMap = new Map(project.cues.map(cue => [cue.id, cue]));
  if (!cueMap.has(selectedId)) selectedId = project.cues[0]?.id ?? null;
  $("project-title").textContent = project.videoContext.videoTitle || project.title;
  const noteCount = project.cues.filter(cue => project.notes[cue.id]).length;
  $("cue-count").textContent = `${project.cues.length} 条 · ${timed.length} 条有时间轴${noteCount ? ` · ${noteCount} 条备注` : ""}`;
  refreshControls(); renderList(); loadEditor(); renderKey = ""; activeId = null; shownId = null; rowKtv = null; draw();
}
function sourceCue(cue) { return cue && !cue.inTranslationGap && project.corrections[cue.id] ? { ...cue,text:project.corrections[cue.id],wordSpans:undefined } : cue; }
function displayedCue(cue) {
  const source=sourceCue(cue); if(!source)return source;
  const text=S.stripSpeakerMarkers(source.text,{clearSpeakerMarkers}).trim();
  if(text===source.text)return source;
  const wordSpans=source.wordSpans?.map(word=>({...word,text:S.stripSpeakerMarkers(word.text,{clearSpeakerMarkers}).trim()})).filter(word=>word.text);
  return {...source,text,...(wordSpans?{wordSpans}:{})};
}
function renderList() {
  rows = new Map(); rowKtv = null; rowKtvId = null;
  const query = $("search").value.trim().toLocaleLowerCase(), fragment = document.createDocumentFragment();
  for (const cue of project.cues) {
    const translation = displayTranslations()[cue.id] ?? "";
    if (query && !`${cue.text}\n${translation}`.toLocaleLowerCase().includes(query)) continue;
    const row = document.createElement("div"); row.className = "cue-row"; row.tabIndex = 0; row.setAttribute("role", "button");
    row.setAttribute("aria-label", `编辑第 ${cue.id} 条字幕`);
    const time = document.createElement("div"); time.className = "cue-time";
    time.textContent = `#${cue.id} · ${cue.start === null ? "未设置时间" : `${C.formatClock(cue.start)} — ${C.formatClock(cue.end)}`}${project.notes[cue.id] ? " · ⓘ" : ""}`;
    if(project.notes[cue.id]) time.title = project.notes[cue.id];
    const source = document.createElement("div"), target = document.createElement("div"); target.className = "cue-translation";
    source.textContent = displayedCue(cue).text; target.textContent = Object.hasOwn(project.translations,cue.id) && project.translations[cue.id]==="" && translation ? "↳ 合并译文" : translation;
    source.hidden = project.mode === "translation"; target.hidden = project.mode === "original";
    target.style.visibility = project.style.learningEnabled && project.mode === "bilingual" ? "hidden" : "visible";
    row.classList.toggle("selected", selectedId === cue.id); row.append(time, source, target);
    const select = guard(() => {
      if (!applyDraft()) return;
      selectedId = cue.id; for (const [id, item] of rows) item.row.classList.toggle("selected", id === cue.id);
      loadEditor(); stopAt = null; const current = cueMap.get(cue.id); if (Number.isFinite(current?.start)) video.currentTime = current.start; draw();
    });
    row.onclick = select; row.onkeydown = event => { if (event.key === "Enter") { event.preventDefault(); select(); } };
    rows.set(cue.id, { row, source, target }); fragment.append(row);
  }
  if (!rows.size) { const empty = document.createElement("p"); empty.className = "empty-list"; empty.textContent = query ? "没有匹配的字幕" : "载入字幕，或点击“添加字幕”开始"; fragment.append(empty); }
  $("cue-list").replaceChildren(fragment); renderKey = ""; activeId = null; shownId = null;
}
function commit(next, message) {
  undo.push(P.normalizeProject(project)); if (undo.length > 50) undo.shift(); redo = [];
  project = next; editRevision++; rebuild(); autosave(); publishProject(); if (message) status(message);
}
function applyDraft() {
  if (!dirty) return true;
  try {
    const cue = cueMap.get(selectedId);
    const startText = $("edit-start").value.trim(), endText = $("edit-end").value.trim();
    const start = startText === formatEditorTime(cue?.start) ? cue?.start ?? null : parseEditorTime(startText);
    const end = endText === formatEditorTime(cue?.end) ? cue?.end ?? null : parseEditorTime(endText);
    const changes={start,end,text:$("edit-source").value};
    if($("edit-translation").value!==(project.translations[selectedId]??""))changes.translation=$("edit-translation").value;
    commit(P.editProjectCue(project, selectedId, changes), "修改已应用；原始字幕保留");
    return true;
  } catch (error) { status(error.message, true); return false; }
}
function markDirty() { dirty = true; $("edit-apply").disabled = false; }
function historyStep(direction) {
  if (!applyDraft()) return;
  const from = direction === "undo" ? undo : redo, to = direction === "undo" ? redo : undo;
  if (!from.length) return;
  to.push(P.normalizeProject(project)); const restored = from.pop();
  project = P.normalizeProject({ ...restored, style: project.style, mode: project.mode, autoScroll: project.autoScroll });
  editRevision++; rebuild(); autosave(); publishProject();
}
function download(text, suffix, mime = "text/plain;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type: mime })), anchor = document.createElement("a");
  anchor.href = url; anchor.download = `${project.title.replace(/[<>:"/\\|?*]/gu, "_").slice(0, 80) || "字幕工程"}.${suffix}`;
  anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 3000);
}
function loadSource(text, name) {
  const next = P.importProject(text, name); // Parse before replacing a valid current project.
  if (!applyDraft()) return false;
  if (project.cues.length) { undo.push(P.normalizeProject(project)); if (undo.length > 50) undo.shift(); }
  if (!/vcaption-local-project/u.test(text.slice(0, 300)) && !/"style"\s*:/u.test(text)) { next.style = project.style; next.mode = project.mode; next.autoScroll = project.autoScroll; }
  if (mediaUrl) next.videoContext = V.normalizeVideoContext({...next.videoContext,mediaName:project.videoContext.mediaName,duration:video.duration,videoWidth:video.videoWidth,videoHeight:video.videoHeight});
  project = next; redo = []; selectedId = null; editRevision++; stopAt = null; $("search").value = "";
  rebuild(); autosave(); publishProject();
  status(timed.length ? `已载入 ${project.cues.length} 条字幕，点击字幕即可定位编辑` : "已载入无时间脚本；设置开始／结束时间后即可与视频同步");
  return true;
}
function scrollRow(row) {
  const list = $("cue-list"), delta = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  list.scrollTop += delta - list.clientHeight / 2 + row.clientHeight / 2;
}
function draw() {
  const previewCues = overlaySnapshot?.cues || timed, previewTranslations = overlaySnapshot?.translations || displayTranslations();
  const time = video.currentTime || 0, cue = video.ended ? null : overlaySnapshot ? R.activeCue(previewCues,time,overlaySnapshot.translations) : displayedCue(R.activeCue(previewCues, time,previewTranslations)), style = project.style;
  const note = previewEnabled && !video.ended ? R.visibleNote(previewCues, overlaySnapshot?.notes || playbackNotes, time, video.playbackRate, style) : null;
  noteHost = R.renderNote($("stage"), note?.text || "", style, noteHost,video);
  const learning = style.learningEnabled && project.mode === "bilingual";
  const visible = learning && !video.ended ? L.visibleTranslation(previewCues, previewTranslations, time, video.playbackRate, style) : null;
  const sourceText = project.mode === "translation" ? "" : cue?.text ?? "";
  const full = cue ? previewTranslations[cue.id] ?? "" : "";
  const targetText = learning ? visible ? (cue && visible.cue.id !== cue.id ? "[←] " : "") + visible.text : "" : project.mode === "original" ? "" : full;
  const key = JSON.stringify([cue?.id, visible?.cue.id, sourceText, targetText, project.mode, style.ktvEnabled, learning]);
  if (key !== renderKey) {
    renderKey = key; $("overlay").style.display = previewEnabled && (sourceText || targetText) ? "flex" : "none";
    originalKtv = style.ktvEnabled && cue && sourceText ? R.createKtvLine($("original-line"), sourceText, cue, cue.wordSpans, true) : null;
    if (!originalKtv) R.setCaptionText($("original-line"),sourceText);
    const reservedOriginal = project.mode !== "translation" && cue?.reservedOriginal;
  if (reservedOriginal) R.setCaptionText($("original-line"),reservedOriginal);
  $("original-line").style.visibility = reservedOriginal ? "hidden" : "visible";
  $("original-line").style.display = sourceText || reservedOriginal ? "block" : "none";
    translationKtv = style.ktvEnabled && cue && targetText && project.mode === "translation" ? R.createKtvLine($("translation-line"), targetText, cue, null, true) : null;
    if (!translationKtv) R.setCaptionText($("translation-line"),targetText);
    R.reserveTranslationSpace($("translation-line"), full, targetText, learning && !!cue, style.translationSize);
  }

  R.fitCaptionOverlay($("overlay"),$("original-line"),$("translation-line"),style,video);
  R.paintKtv(originalKtv, time, style); R.paintKtv(translationKtv, time, style);
  if (shownId !== visible?.cue.id) { if (rows.has(shownId)) rows.get(shownId).target.style.visibility = learning ? "hidden" : "visible"; shownId = visible?.cue.id; if (rows.has(shownId)) rows.get(shownId).target.style.visibility = "visible"; }
  if (activeId !== cue?.id) {
    if (rows.has(activeId)) rows.get(activeId).row.classList.remove("active");
    if (rowKtv && rows.has(rowKtvId)) { const item = rows.get(rowKtvId); item.source.textContent = cueMap.get(rowKtvId).text; item.target.textContent = displayTranslations()[rowKtvId] ?? ""; }
    rowKtv = null; rowKtvId = null; activeId = cue?.id;
    if (rows.has(activeId)) {
      const item = rows.get(activeId); item.row.classList.add("active");
      if (style.ktvEnabled) { rowKtvId = cue.id; rowKtv = R.createKtvLine(project.mode === "translation" ? item.target : item.source, project.mode === "translation" ? full : cue.text, cue, project.mode === "translation" ? null : cue.wordSpans, true); }
      if (project.autoScroll) scrollRow(item.row);
    }
  }
  R.paintKtv(rowKtv, time, style);
  if (stopAt !== null && time >= stopAt) { video.pause(); stopAt = null; }
}
function changeStyle(event) {
  const style = { ...project.style, scaleWithPlayer: $("scale-with-player").checked, textOutline: $("text-outline").checked, originalCommaBreaks: $("original-comma-breaks").checked, backgroundEnabled: $("background-enabled").checked, ktvEnabled: $("ktv").checked, learningEnabled: $("learn").checked };
  if(event?.target === $("reading-unit")) $("reading").value=Number((style.readingSecondsPerTenChars*Number($("reading-unit").value)/10).toFixed(3));
  for (const [id, key] of Object.entries(styleFields)) style[key] = $(id).type === "number" ? Number($(id).value) : $(id).value;
  style.readingSecondsPerTenChars=Number($("reading").value)*10/Number($("reading-unit").value);
  project.style = P.projectStyle(style); project.mode = $("mode").value; project.autoScroll = $("follow").checked;
  editRevision++; refreshControls(); renderList(); draw(); autosave(); publishPreview();
}
for (const id of [...Object.keys(styleFields), "mode", "ktv", "learn", "follow", "scale-with-player", "text-outline", "original-comma-breaks", "background-enabled"]) $(id).addEventListener("change", changeStyle);
$("clear-speaker-markers").checked=clearSpeakerMarkers;
$("clear-speaker-markers").addEventListener("change",()=>{
  clearSpeakerMarkers=$("clear-speaker-markers").checked;expandedProject=null;renderKey="";renderList();draw();remember();
  if(toolsReady)toolsFrame.contentWindow.postMessage({type:"LOCAL_SPEAKER_MARKERS",revision:toolsRevision,enabled:clearSpeakerMarkers},location.origin);
});
for (const id of ["edit-start", "edit-end", "edit-source", "edit-translation"]) $(id).addEventListener("input", markDirty);
$("edit-source").addEventListener("select", () => { draftSplitIndex = $("edit-source").selectionStart; });
$("edit-apply").onclick = applyDraft; $("search").oninput = () => { renderList(); draw(); };
$("undo").onclick = () => historyStep("undo"); $("redo").onclick = () => historyStep("redo");
$("set-start").onclick = () => { $("edit-start").value = formatEditorTime(video.currentTime); markDirty(); };
$("set-end").onclick = () => { $("edit-end").value = formatEditorTime(video.currentTime); markDirty(); };
$("preview-cue").onclick = guard(async () => { if (!applyDraft()) return; const cue = cueMap.get(selectedId); if (!Number.isFinite(cue?.start)) throw new Error("请先设置本条字幕时间"); video.currentTime = cue.start; stopAt = cue.end; await video.play(); });
$("split").onclick = guard(() => {
  const index = draftSplitIndex; if (!applyDraft()) return;
  const cue = cueMap.get(selectedId); if (!cue) return;
  const words = L.wordTimeline(cue), nextWord = words.find(word => word.start >= video.currentTime);
  const charIndex = index > 0 && index < cue.text.length ? index : nextWord?.index ?? cue.text.length;
  commit(P.splitProjectCue(project, selectedId, video.currentTime, charIndex), "已拆分；译文保留在前半条，请分别校对");
});
$("merge").onclick = guard(() => { if (applyDraft()) commit(P.mergeProjectCue(project, selectedId), "已合并下一条，可撤销"); });
$("delete").onclick = guard(() => { if (!applyDraft()) return; const translations = { ...project.translations }; delete translations[selectedId]; commit(P.normalizeProject({ ...project, cues: project.cues.filter(cue => cue.id !== selectedId), translations }), "字幕已删除，可撤销"); });
$("restore").onclick = guard(() => { if (!applyDraft()) return; const original = project.originalCues.find(cue => cue.id === selectedId); if (!original) throw new Error("新增字幕没有原始版本，可使用撤销"); commit(P.editProjectCue(project, selectedId, original), "本条原文和时间已恢复，译文保留"); });
$("add").onclick = guard(() => {
  if (!applyDraft()) return;
  const id = Math.max(0, ...project.cues.map(cue => cue.id), ...project.originalCues.map(cue => cue.id)) + 1;
  const start = Math.max(0, video.currentTime || 0); selectedId = id;
  const next = project.cues.find(cue => cue.start > start);
  commit(P.normalizeProject({ ...project, cues: [...project.cues, { id, start, end: Math.min(start + 3, next?.start ?? Infinity), text: "" }] }), "已添加字幕，请填写文字");
  $("edit-source").focus();
});
$("media-file").onchange = guard(() => { const file = $("media-file").files[0]; if (!file) return; if (mediaUrl) URL.revokeObjectURL(mediaUrl); mediaUrl = URL.createObjectURL(file); video.src = mediaUrl; video.load(); project.videoContext = V.normalizeVideoContext({ ...project.videoContext, mediaName: file.name, duration: undefined, videoWidth: undefined, videoHeight: undefined }); editRevision++; refreshContext(); autosave(); publishProject(); $("empty-video").hidden = true; stopAt = null; $("media-file").value = ""; status(`已载入 ${file.name}`); });
for (const [id, kind] of [["source-file", "source"], ["translation-file", "translation"]]) $(id).onchange = guard(async () => {
  const file = $(id).files[0]; $(id).value = ""; if (!file) return;
  const revision = ++importRevision, text = await file.text(); if (revision !== importRevision) return;
  if (kind === "source") loadSource(text, file.name);
  else { if (!project.cues.length) throw new Error("请先载入原文字幕"); if (applyDraft()) {const next=P.importTranslations(project,text);commit(next,importResultMessage(next));} }
});
$("paste-open").onclick = () => $("paste-dialog").showModal();
$("paste-apply").onclick = guard(() => { const text = $("paste-text").value; ++importRevision;
  if ($("paste-kind").value === "source") { if (!loadSource(text, "粘贴脚本")) return; }
  else { if (!project.cues.length) throw new Error("请先载入原文字幕"); if (!applyDraft()) return; const next=P.importTranslations(project,text);commit(next,importResultMessage(next)); }
  $("paste-dialog").close(); });
$("project-save").onclick = guard(() => { if (applyDraft()) { download(P.serializeProject(project), "vcaption.json", "application/json"); status("工程已导出，包含原始字幕、编辑稿、译文与样式"); } });
const exportSubtitles = guard(async (saveAs, useLast = false) => {
  if (!applyDraft()) return; if (!project.cues.length) throw new Error("请先载入字幕");
  const frame = R.videoFrame($("stage"),video);
  const format = $("export-format").value, language = $("export-language").value; let text;
  const notes=$("export-include-notes").checked ? project.notes : {},noteEvents=$("export-include-notes").checked ? R.noteTimeline(project.cues,notes,project.style) : [];
  if (format !== "plain" && !timed.length) throw new Error("字幕没有时间轴，请先补时间，或导出 TXT／工程");
  if (format === "html") text = window.__vcBuildLearningPlayer({ ...project, translations:displayTranslations(), notes, cues:R.connectTranslationRanges(project.cues.map(displayedCue),project.translationRanges), learning: L, renderer: R });
  else if (format === "ass") text = window.__vcAss.buildAss({cues:R.connectTranslationRanges(project.cues.map(displayedCue),project.translationRanges),translations:displayTranslations(),notes,style:project.style,language,title:project.title,referenceWidth:frame.width,referenceHeight:frame.height,learning:L,renderer:R,measureText:window.__vcAss.assTextMeasurer(project.style,document)});
  else if (format === "srt") text = C.buildSrt(project.cues.map(displayedCue), displayTranslations(), language, noteEvents);
  else if (format === "vtt") text = C.buildVtt(project.cues.map(displayedCue), displayTranslations(), language, noteEvents);
  else if (format === "json3") text = C.buildJson3(project.cues.map(displayedCue), displayTranslations(), language, noteEvents);
  else text = C.buildPlainText(project.cues.map(displayedCue), displayTranslations(), language, false, notes);
  if (!text.trim()) throw new Error("当前选项没有可导出的内容");
  const suffix = format === "plain" ? "txt" : format === "json3" ? "json" : format;
  const mime = format === "html" ? "text/html;charset=utf-8" : "text/plain;charset=utf-8";
  if (saveAs) {
    const filename = `${project.title.replace(/[<>:"/\\|?*]/gu, "_").slice(0, 80) || "字幕工程"}.${suffix}`;
    const saved = await window.__vcSubtitleDownload.downloadSubtitle(new Blob([text], { type: mime }), filename, { saveAs, useLast });
    if (saved) status(`已保存 ${saved}`);
    return;
  } else download(text, suffix, mime);
  status(`已导出${format === "html" ? "学习播放器" : "字幕"}${format !== "plain" && timed.length < project.cues.length ? "；未设置时间的条目不进入标准时间轴字幕，保存工程可保留全部" : ""}`);
});
$("export").onclick = () => exportSubtitles(false);
$("export-as").onclick = () => exportSubtitles(true);
$("export-last").onclick = () => exportSubtitles(true, true);
window.__vcSubtitleDownload.bindSubtitleDirectory($("export-directory"), $("export-last"));
for (const id of ["export-language", "export-format", "export-include-notes"]) $(id).onchange = ()=>{
  remember();if(toolsReady) toolsFrame.contentWindow.postMessage({type:"LOCAL_USE_PREFERENCES",revision:toolsRevision,preferences:{exportFormat:$("export-format").value,exportLanguage:$("export-language").value,exportIncludeNotes:$("export-include-notes").checked}},location.origin);
};
$("speed").onchange = () => { video.playbackRate = Number($("speed").value); remember(); draw(); };
$("fullscreen").onclick = guard(() => document.fullscreenElement ? document.exitFullscreen() : $("stage").requestFullscreen());
video.addEventListener("loadedmetadata", () => {
  if(project.resumeTime && Number.isFinite(video.duration)) video.currentTime=Math.min(project.resumeTime,Math.max(0,video.duration-.05));
  project.videoContext = V.normalizeVideoContext({ ...project.videoContext, duration: video.duration, videoWidth: video.videoWidth, videoHeight: video.videoHeight });
  editRevision++; refreshContext(); autosave(); publishProject();
});
video.onerror = () => status("视频无法播放；可能是文件损坏或浏览器不支持其编码。可换用 MP4/WebM 文件。字幕工程仍保留", true);
for (const event of ["timeupdate", "seeked", "ended", "ratechange"]) video.addEventListener(event, draw);
let lastPlaybackSave=0;
function rememberPlayback() {project.resumeTime=Number(video.currentTime)||0;const now=Date.now();if(video.paused || now-lastPlaybackSave>5000){lastPlaybackSave=now;autosave();}}
for(const event of ["timeupdate","pause","seeked","ended"]) video.addEventListener(event,rememberPlayback);
video.addEventListener("seeking", () => { if (stopAt !== null && (video.currentTime > stopAt || video.currentTime < (cueMap.get(selectedId)?.start ?? 0))) stopAt = null; });
document.addEventListener("keydown", event => {
  if (event.ctrlKey && event.key === "Enter") { event.preventDefault(); applyDraft(); return; }
  if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/u.test(event.target.tagName) || $("paste-dialog").open) return;
  if (event.key === " ") { event.preventDefault(); guard(() => video.paused ? video.play() : video.pause())(); }
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); stopAt = null; video.currentTime = Math.max(0, video.currentTime + (event.key === "ArrowLeft" ? -5 : 5)); }
});
window.addEventListener("beforeunload", event => { if (dirty || pendingSave) { event.preventDefault(); event.returnValue = ""; } });
window.addEventListener("pagehide", () => { if (mediaUrl) URL.revokeObjectURL(mediaUrl); });
$("export-language").value = ["original", "translation", "bilingual"].includes(preferences.exportLanguage) ? preferences.exportLanguage : "bilingual";
$("export-include-notes").checked = preferences.exportIncludeNotes !== false;
$("export-format").value = ["srt", "vtt", "json3", "plain", "html", "ass"].includes(preferences.exportFormat) ? preferences.exportFormat : "srt";
$("speed").value = ["0.5", "0.75", "1", "1.25", "1.5", "2"].includes(preferences.speed) ? preferences.speed : "1"; video.playbackRate = Number($("speed").value);
rebuild();
const initialRevision = editRevision;
projectManagementChannel?.addEventListener('message', guard(async event => {
  if (event.data?.type !== 'updated') return;
  ++saveRevision; ++editRevision; pendingSave = false;
  const saved = await savedProject();
  project = P.normalizeProject(saved || { style: project.style, mode: project.mode, autoScroll: project.autoScroll });
  dirty = false; selectedId = null; undo = []; redo = []; stopAt = null;
  rebuild(); publishProject();
  $('save-state').textContent = saved ? '已同步设置页的工程变更' : '工程已删除';
  status(saved ? '工程已在设置页更新，正在使用更新后的内容' : '工程已删除，可以重新载入字幕');
}));
async function restoreSession() {
  const extensionStorage = window.chrome?.storage?.local;
  if(extensionStorage) {
    const values=await extensionStorage.get(["localPanelSize","settings:local"]);
    if(values.localPanelSize){panelWidth=Number(values.localPanelSize.width)||350;panelHeight=Number(values.localPanelSize.height)||650;applyPanelSize();}
    if(typeof values["settings:local"]?.clearSpeakerMarkers === "boolean" && editRevision===initialRevision) {
      clearSpeakerMarkers=values["settings:local"].clearSpeakerMarkers;$("clear-speaker-markers").checked=clearSpeakerMarkers;
      expandedProject=null;renderKey="";renderList();draw();remember();
    }
  }
  const saved = await savedProject();
  const transfer = extensionStorage ? (await extensionStorage.get("localPlayerTransfer")).localPlayerTransfer : null;
  if (transfer && editRevision === initialRevision && !importRevision) {
    project = P.normalizeProject(transfer); editRevision++; rebuild(); autosave();
    await saveQueue;
    if(!pendingSave) await extensionStorage.remove("localPlayerTransfer");
    status("已载入插件当前字幕与译文，请选择对应的本地视频"); return;
  }
  if (saved && editRevision === initialRevision && !importRevision) {
    project = P.normalizeProject(saved); rebuild(); status("已恢复上次字幕工程，请重新选择本地视频"); $("save-state").textContent = "已恢复此浏览器的工程";
  }
}
restoreSession().then(()=>{if(preferences.toolsOpen && window.chrome?.runtime?.getURL) $("show-tools").onclick();}).catch(() => { $("save-state").textContent = "浏览器保存不可用，请使用“保存工程”备份"; });
if (window.chrome?.runtime?.getURL) setInterval(() => { if (!toolsReady) return; const frame=R.videoFrame($("stage"),video); toolsFrame.contentWindow.postMessage({type:"LOCAL_PLAYBACK",videoId:project.projectId,time:video.currentTime || 0,previewWidth:frame.width,previewHeight:frame.height,playbackRate:video.playbackRate || 1},location.origin); },100);
if (typeof ResizeObserver === "function") new ResizeObserver(draw).observe($("stage"));
let lastTime = -1;
window.addEventListener("resize", draw);
document.addEventListener("fullscreenchange", draw);
function tick() { if (video.currentTime !== lastTime) { lastTime = video.currentTime; draw(); } requestAnimationFrame(tick); }
requestAnimationFrame(tick);
})();
