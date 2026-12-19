import {restoreTranslation,updateTranslationRanges} from "./translation-record.js";
import { splitNoteField, validateNoteNumbers, updateSubtitleNotes, normalizeManualReply, hasNoteReply, splitTranslationReferences, mergeTranslationReferences, translationReferenceConflicts } from "./subtitle-notes.js";
import { parseTranslationResponse } from "./workflow-parser.js";
import { selectWorkflowTasks } from "./workflow.js";
import { assertAnalyzedLayout } from './segmenter.js';
import { analyzeLocalCues, localSegmentationSignature } from "./local-segmentation.js";
import { parseTimedText, parseJson3, parsePlainText, parseNumberedTranslation } from "./captions.js";
import { normalizeCaptionStyle } from "./caption-style.js";
import { normalizeVideoContext, normalizeTranslationInvocation } from "./video-context.js";
import { captureTranslationOrigins } from "./translation-origin.js";

export function projectStyle(input) {
  return normalizeCaptionStyle(input ?? {});
}

export function projectCues(input) {
  if (!Array.isArray(input)) throw new Error("没有可读取的字幕清单");
  const ids = new Set();
  const cues = input.map((cue, index) => {
    const id = cue.id ?? index + 1;
    if (!Number.isSafeInteger(id) || id < 1 || ids.has(id)) throw new Error("字幕编号无效或重复");
    ids.add(id);
    const start = cue.start == null ? null : Number(cue.start), end = cue.end == null ? null : Number(cue.end);
    if ((start !== null || end !== null) && (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)) throw new Error(`第 ${id} 条时间无效，结束必须晚于开始`);
    const item = { id, start, end, text: String(cue.text ?? "") };
    if (cue.isNote) item.isNote = true;
    if(cue.wordRange)item.wordRange=[...cue.wordRange];
    if(cue.repairRange)item.repairRange=[...cue.repairRange];
    if(cue.repairSentenceEnd!==undefined)item.repairSentenceEnd=cue.repairSentenceEnd;
    if(cue.repairBatch!==undefined)item.repairBatch=cue.repairBatch;
    if(cue.repairReady!==undefined)item.repairReady=cue.repairReady;
    if (Array.isArray(cue.wordSpans)) item.wordSpans = cue.wordSpans.map(word => ({ text: String(word.text ?? ""), start: word.start, end: word.end, estimated: Boolean(word.estimated), ...(word.endIsNextStart ? {endIsNextStart:true} : {}),...(word.cueGapBefore?{cueGapBefore:word.cueGapBefore}:{}) }));
    return item;
  });
  return cues.sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
}

function projectTextMap(cues, input = {}) {
  return Object.fromEntries(cues.filter(cue => Object.hasOwn(input, cue.id)).map(cue => [cue.id,String(input[cue.id] ?? "")]));
}
export function normalizeProject(input = {}) {
  const cues = projectCues(input.cues ?? []);
  const version = restoreTranslation(input);
  const translations = projectTextMap(cues,input.translations ?? version?.translations);
  const translationRanges = Object.fromEntries(Object.entries(input.translationRanges ?? version?.translationRanges ?? {}).filter(([start,end]) => {
    const first=cues.findIndex(cue=>String(cue.id)===start),last=cues.findIndex(cue=>String(cue.id)===String(end));
    return first>=0&&last>first&&Object.hasOwn(translations,start);
  }));
  const corrections = projectTextMap(cues,input.corrections ?? version?.corrections);
  const notes = projectTextMap(cues,input.notes ?? version?.notes);
  const translationReferences = String(input.translationReferences ?? version?.translationReferences ?? "");
  const videoContext = normalizeVideoContext(input.videoContext ?? version?.videoContext ?? {videoTitle:input.title,videoUrl:input.url});
  const lastInvocation = normalizeTranslationInvocation(input.lastInvocation ?? version?.lastInvocation);
  return {format:"vcaption-local-project",schemaVersion:1,title:String(input.title ?? "字幕工程"),cues,
    originalCues:projectCues(input.originalCues ?? input.sourceSnapshot?.cues ?? cues),translations,translationRanges,corrections,notes,translationReferences,
    projectId:String(input.projectId || ""),rawCues:projectCues(input.rawCues ?? input.sourceSnapshot?.rawCues ?? input.originalCues ?? cues),
    segmentationEnabled:input.segmentationEnabled === true,segmentationSignature:input.segmentationSignature,segmentationLayouts:input.segmentationLayouts?structuredClone(input.segmentationLayouts):{},aiWordPlan:input.aiWordPlan?structuredClone(input.aiWordPlan):undefined,cuttingProgress:input.cuttingProgress?structuredClone(input.cuttingProgress):undefined,resumeTime:Number.isFinite(input.resumeTime)?Math.max(0,input.resumeTime):0,
    id:version.id,translationOriginals:projectTextMap(cues,input.translationOriginals??version.translationOriginals),batchRequests:structuredClone(input.batchRequests??version.batchRequests??{}),failed:(input.failed??version.failed).filter(id=>cues.some(cue=>cue.id===id)),batchSelection:input.batchSelection??version.batchSelection,style:projectStyle(input.style),
    mode:["original","translation"].includes(input.mode) ? input.mode : "bilingual",autoScroll:input.autoScroll !== false,videoContext,lastInvocation};
}

export function importProject(text, filename = "字幕工程") {
  const trimmed = text.replace(/^\uFEFF/u, "").trim();
  let cues;
  if (/^[{[]/u.test(trimmed)) {
    let input;
    try { input = JSON.parse(trimmed); } catch {
      if (/\.json$/iu.test(filename)) throw new Error("JSON 文件格式无效");
    }
    if (input) {
      if (input.events) cues = parseJson3(input);
      else if (Array.isArray(input)) cues = input;
      else if (input.cues || input.sourceSnapshot?.cues) return normalizeProject({ ...input, cues: input.cues ?? input.sourceSnapshot.cues });
      else throw new Error("此 JSON 没有源字幕，请载入源文件；纯译文记录可从“载入译文”导入");
    }
  }
  cues ??= parseTimedText(trimmed);
  if (!cues.length) {
    if (/-->/u.test(trimmed) || /\.(?:srt|vtt|json)$/iu.test(filename)) throw new Error("未读取到有效的时间轴字幕");
    cues = parsePlainText(trimmed);
  }
  if (!cues.length) throw new Error("字幕文件为空");
  const title = filename.replace(/\.[^.]+$/u, "");
  const project = normalizeProject({ cues, title, videoContext: { videoTitle: title, sourceLanguage: likelyEnglish(cues) ? "en" : "自动识别" } });
  return project;
}

export function importTranslations(project, text) {
  let mapped = new Map(), metadata = {}, incomingRanges = new Map(), unmatchedRepairs = [], unrecognizedReferences = [], referenceConflicts = 0;
  const trimmed = normalizeManualReply(text.replace(/^\uFEFF/u, ""));
  if (trimmed === "无备注") return normalizeProject(project);
  const referenceOnly = splitTranslationReferences(trimmed);
  if ((!referenceOnly.body || referenceOnly.body === "无备注") && (referenceOnly.references.length || referenceOnly.unrecognized.length)) {
    const referenceConflicts = translationReferenceConflicts(project.translationReferences,referenceOnly.references).length;
    const translationReferences = mergeTranslationReferences(project.translationReferences,referenceOnly.references,referenceOnly.unrecognized);
    return {...normalizeProject({...project,translationReferences}),...(referenceConflicts?{importReferenceConflicts:referenceConflicts}:{}),...(referenceOnly.unrecognized.length?{importUnrecognizedReferences:referenceOnly.unrecognized.length}:{})};
  }
  if (/^[{[]/u.test(trimmed)) {
    let input;
    try { input = JSON.parse(trimmed); } catch { /* Plain text may begin with a bracketed note. */ }
    if (input && !input.events) {
      const values = input.translations ?? input.versions?.find(version => version.id === input.activeVersionId)?.translations ?? input.versions?.[0]?.translations;
      if (!values) throw new Error("此 JSON 没有译文；请载入 SRT、VTT、编号文本或译文工程");
      if (input.cues && (input.cues.length !== project.cues.length || input.cues.some((cue, index) => cue.text !== project.cues[index].text))) throw new Error("译文工程的原文与当前字幕不匹配");
      const version = restoreTranslation(input);
      const environment = input.videoContext ?? version?.videoContext;
      const invocation = input.lastInvocation ?? version?.lastInvocation;
      if (environment) metadata.videoContext = normalizeVideoContext(environment);
      if (invocation) metadata.lastInvocation = normalizeTranslationInvocation(invocation);
      if (input.notes || version?.notes) metadata.notes = {...project.notes,...projectTextMap(project.cues,input.notes ?? version.notes)};
      if (input.corrections || version?.corrections) metadata.corrections = { ...project.corrections, ...projectTextMap(project.cues,input.corrections ?? version.corrections) };
      mapped = new Map(project.cues.filter(cue => Object.hasOwn(values, cue.id)).map(cue => [cue.id, String(values[cue.id] ?? "")]));
    } else if (input?.events) mapped = matchTimedTranslations(project.cues, parseJson3(input));
  }
  if (!mapped.size) {
    const timed = parseTimedText(trimmed);
    if (timed.length) mapped = matchTimedTranslations(project.cues, timed);
    else {
      if (hasNoteReply(trimmed)) {
        if (/\bVCT-/u.test(trimmed)) throw new Error("带批次标识的备注请在“翻译／工具”中粘贴并导入");
        validateNoteNumbers(trimmed, Math.max(0, ...project.cues.map(cue => cue.id)));
      }
      const structured=/(?:^|\n)\s*(?:译文|原文|润色|修复|备注)\s*[:：]/u.test(trimmed);
      const numbered = structured?new Map():parseNumberedTranslation(trimmed, Math.max(0, ...project.cues.map(cue => cue.id)));
      if(structured){
        const {body,references,unrecognized}=splitTranslationReferences(trimmed);
        unrecognizedReferences=unrecognized;
        referenceConflicts=translationReferenceConflicts(project.translationReferences,references).length;
        const headers=[...body.matchAll(/\bVCT-[0-9a-f]{8}-B\d+of\d+\b/giu)];
        const all=project.cues.map((_,index)=>index),byId=new Map(project.cues.map((cue,index)=>[String(cue.id),index]));
        const parts=headers.length?headers.map((header,index)=>{
          const saved=project.batchRequests?.[header[0].toLowerCase()];
          const positions=saved?.ids?.map(id=>byId.get(String(id))) ?? (/-B1of1$/iu.test(header[0])?all:null);
          if(!positions||positions.some(position=>position===undefined))throw new Error('请在“翻译／工具”中导入此批次回复');
          return {positions,text:body.slice(header.index,headers[index+1]?.index??body.length)};
        }):[{positions:all,text:body}];
        let corrections={...project.corrections},notes={...project.notes},hasCorrections=false;
        for(const part of parts){
          const parsed=parseTranslationResponse(project.cues,part.positions,part.text);
          selectWorkflowTasks(parsed,{translation:true,wordFix:true,notes:true},project.cues,corrections);
          for(const [id,value] of parsed.mapped)mapped.set(id,value);
          for(const [id,value] of parsed.translationRanges||[])incomingRanges.set(id,value);
          hasCorrections ||= parsed.corrections.size>0;
          for(const [id,value] of parsed.corrections)if(value===null)delete corrections[id];else corrections[id]=value;
          notes=updateSubtitleNotes(notes,parsed.notes).notes;
          unmatchedRepairs.push(...(parsed.unmatchedRepairs||[]));
        }
        if(hasCorrections||parts.some(part=>/修复\s*[:：]/u.test(part.text)))metadata.corrections=corrections;
        if(parts.some(part=>/备注\s*[:：]/u.test(part.text)))metadata.notes=notes;
        if(references.length||unrecognized.length)metadata.translationReferences=mergeTranslationReferences(project.translationReferences,references,unrecognized);
      } else if (numbered.size) {
        if (hasNoteReply(trimmed)) {
          const incoming = new Map();
          for (const [id, value] of numbered) {
            if (!project.cues.some(cue => cue.id === id)) throw new Error("备注编号与当前字幕不符");
            const field = splitNoteField(value);
            if (field.hasNote) incoming.set(id,field.note);
          }
          metadata.notes = updateSubtitleNotes(project.notes,incoming).notes;
        }
        mapped = new Map(project.cues.filter(cue => numbered.has(cue.id)).flatMap(cue => {
          const field = splitNoteField(numbered.get(cue.id)), text = field.body.split("///")[0].trim();
          const repair = field.body.split("///")[1]?.trim();
          return !text && (field.hasNote || repair) ? [] : [[cue.id,text]];
        }));
        const repairs = project.cues.filter(cue => numbered.has(cue.id)).map(cue => [cue.id, splitNoteField(numbered.get(cue.id)).body.split("///").slice(1).join("///").trim()]).filter(([,text]) => text);
        if (repairs.length) metadata.corrections = {...project.corrections,...Object.fromEntries(repairs)};
      }
      else {
        const lines = parsePlainText(trimmed);
        if (lines.length !== project.cues.length) throw new Error("无编号译文的行数必须与原文一致");
        mapped = new Map(project.cues.map((cue, index) => [cue.id, lines[index].text]));
      }
    }
  }
  if (!mapped.size && !metadata.notes && !metadata.corrections && !metadata.translationReferences) throw new Error("没有可对齐的译文、原文修复或备注");
  const translations={...project.translations,...Object.fromEntries(mapped)};
  return {...normalizeProject({...project,...metadata,translations,translationRanges:updateTranslationRanges(project.translationRanges,project.cues,mapped.keys(),incomingRanges,translations),translationOriginals:captureTranslationOrigins(project.translations,translations,project.translationOriginals)}),...(unmatchedRepairs.length?{importUnmatchedRepairs:unmatchedRepairs.length}:{}),...(unrecognizedReferences.length?{importUnrecognizedReferences:unrecognizedReferences.length}:{}),...(referenceConflicts?{importReferenceConflicts:referenceConflicts}:{})};
}

function matchTimedTranslations(cues, translated) {
  const mapped = new Map();
  for (const row of translated) {
    const matches = cues.filter(cue => Number.isFinite(cue.start) && Math.abs(cue.start - row.start) < 0.05 && Math.abs(cue.end - row.end) < 0.05);
    if (matches.length !== 1 || mapped.has(matches[0].id)) throw new Error("译文时间轴与原文不一致或存在重复，请先对齐时间轴");
    mapped.set(matches[0].id, row.text);
  }
  return mapped;
}

export function editProjectCue(project, id, changes) {
  const current = project.cues.find(cue => cue.id === id);
  if (!current) throw new Error("字幕已不存在");
  const cue = { ...current, text: changes.text ?? current.text, start: changes.start === undefined ? current.start : changes.start, end: changes.end === undefined ? current.end : changes.end };
  if (cue.text !== current.text || cue.start !== current.start || cue.end !== current.end) delete cue.wordSpans;
  if (Array.isArray(changes.wordSpans)) cue.wordSpans = changes.wordSpans;
  const corrections = { ...project.corrections };
  if (changes.text !== undefined) delete corrections[id];
  const translations = { ...project.translations };
  if (changes.translation !== undefined) translations[id] = changes.translation;
  return normalizeProject({ ...project, cues: project.cues.map(item => item.id === id ? cue : item), translations, translationRanges:changes.translation===undefined?project.translationRanges:updateTranslationRanges(project.translationRanges,project.cues,[id],new Map(),translations),corrections,translationOriginals:captureTranslationOrigins(project.translations,translations,project.translationOriginals) });
}

export function splitProjectCue(project, id, time, charIndex) {
  const base = project.cues.find(cue => cue.id === id);
  const cue = base ? {...base,text:project.corrections[id] || base.text} : null;
  if (!cue || !Number.isFinite(cue.start) || !Number.isFinite(time) || time <= cue.start || time >= cue.end) throw new Error("请将播放位置移到当前字幕内部再拆分");
  const left = cue.text.slice(0, charIndex).trim(), right = cue.text.slice(charIndex).trim();
  if (!left || !right) throw new Error("请在原文中选择两段之间的拆分位置");
  const nextId = Math.max(0, ...project.cues.map(item => item.id), ...project.originalCues.map(item => item.id)) + 1;
  const leftCue = { id, start: cue.start, end: time, text: left }, rightCue = { id: nextId, start: time, end: cue.end, text: right };
  const corrections = {...project.corrections}; delete corrections[id];
  return normalizeProject({ ...project, corrections, translationRanges:updateTranslationRanges(project.translationRanges,project.cues,[id]), cues: project.cues.flatMap(item => item.id === id ? [leftCue, rightCue] : [item]) });
}

export function mergeProjectCue(project, id) {
  const index = project.cues.findIndex(cue => cue.id === id), left = project.cues[index], right = project.cues[index + 1];
  if (!left || !right) throw new Error("没有下一条可合并");
  if (!Number.isFinite(left.start) || !Number.isFinite(right.start)) throw new Error("请先为两条字幕设置时间");
  const translations = { ...project.translations };
  if (Object.hasOwn(translations, id) || Object.hasOwn(translations, right.id)) translations[id] = [translations[id], translations[right.id]].filter(Boolean).join(" ");
  delete translations[right.id];
  const merged = { id, start: left.start, end: Math.max(left.end, right.end), text: `${project.corrections[left.id] || left.text} ${project.corrections[right.id] || right.text}`.trim() };
  const corrections = {...project.corrections}; delete corrections[left.id]; delete corrections[right.id];
  return normalizeProject({ ...project, corrections, translationRanges:updateTranslationRanges(project.translationRanges,project.cues,[id,right.id]), cues: project.cues.flatMap(cue => cue.id === id ? [merged] : cue.id === right.id ? [] : [cue]), translations });
}

export function storedProject(project) {return normalizeProject(project);}

export function serializeProject(project) {
  return JSON.stringify(storedProject(project), null, 2);
}

export function likelyEnglish(cues) {
  const text = cues.slice(0,30).map(cue => cue.text).join(" ");
  const letters = text.match(/\p{L}/gu) || [];
  return letters.length > 0 && (text.match(/[a-z]/giu)?.length || 0) / letters.length > 0.8;
}

export function applyProjectAnalysis(input,cues,aiWordPlan){
 const project=normalizeProject(input);
 assertAnalyzedLayout(cues);
 return normalizeProject({...project,cues,originalCues:cues,aiWordPlan,translations:{},translationRanges:{},corrections:{},notes:{},translationOriginals:{},batchRequests:{},failed:[],batchSelection:undefined});
}
export async function setProjectSegmentation(input,enabled,analyze=analyzeLocalCues,settings={}){
 const project=normalizeProject(input);
 enabled=Boolean(enabled&&project.rawCues.length&&project.rawCues.every(cue=>Number.isFinite(cue.start)&&Number.isFinite(cue.end)));
 const signature=localSegmentationSignature(settings);
 if(project.segmentationEnabled===enabled&&!project.aiWordPlan&&(!enabled||project.segmentationSignature===signature))return project;
 const fields=['cues','originalCues','translations','translationRanges','corrections','notes','translationOriginals','batchRequests','failed','batchSelection','aiWordPlan','cuttingProgress','segmentationSignature'];
 const layouts=structuredClone(project.segmentationLayouts);
 if(!project.aiWordPlan)layouts[project.segmentationEnabled?'smart':'raw']=Object.fromEntries(fields.map(field=>[field,structuredClone(project[field])]));
 const saved=layouts[enabled?'smart':'raw'];
 let layout;
 if(saved&&(!enabled||saved.segmentationSignature===signature))layout=saved;
 else {
  const cues=enabled?assertAnalyzedLayout(await analyze(project.rawCues,settings)):project.rawCues;
  layout={cues,originalCues:cues,segmentationSignature:enabled?signature:undefined,aiWordPlan:undefined,cuttingProgress:undefined,translations:{},translationRanges:{},corrections:{},notes:{},translationOriginals:{},batchRequests:{},failed:[],batchSelection:undefined};
 }
 return normalizeProject({...project,...layout,segmentationEnabled:enabled,segmentationLayouts:layouts});
}
