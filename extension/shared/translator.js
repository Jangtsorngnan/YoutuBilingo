import { buildWorkflowPrompt, workflowTasks, workflowMissing, selectWorkflowTasks } from "./workflow.js";
import { splitTranslationReferences, mergeTranslationReferences, translationReferenceConflicts } from "./subtitle-notes.js";
import { parseTranslationResponse } from "./workflow-parser.js";
export { parseArticleTranslation, parseTranslationResponse, parseBatchTranslation } from "./workflow-parser.js";
import { requestCompletion as requestTranslation } from "./api-request.js";
export { requestCompletion as requestTranslation } from "./api-request.js";
import { resolveApiTranslationSettings } from "./api-profiles.js";
import { subtitleTranslationText, subtitleTranslationIds, sourceCuesForPrompt } from "./subtitle-cleanup.js";
import { prepareMergedSubtitleImport } from "./merged-subtitle-import.js";
import { updateTranslationRanges } from "./translation-record.js";




export function buildPrompt(cues,positions,settings,sourceLanguage='自动识别',lineNumbers=[]){
 return buildWorkflowPrompt(cues,[{positions,numbers:lineNumbers.length?lineNumbers:undefined}],settings,sourceLanguage);
}
export function buildMultiBatchPrompt(cues,batches,settings,sourceLanguage='自动识别'){
 return batches.length?buildWorkflowPrompt(cues,batches,settings,sourceLanguage):'';
}

export function planTranslationBatches(cues, targetIds, batchSize) {
  const target = new Set(targetIds ?? cues.map((cue) => cue.id));
  const positions = cues.map((cue, index) => target.has(cue.id) ? index : -1).filter((index) => index >= 0);
  const batches = [];
  const size = Math.max(1, Math.floor(Number(batchSize) || 1));
  for (let offset = 0; offset < positions.length;) {
    let end=offset+1;
    const repairBatch=cues[positions[offset]].repairBatch;
    if(repairBatch!==undefined){while(end<positions.length&&cues[positions[end]].repairBatch===repairBatch)end++;}
    else end=Math.min(offset+size,positions.length);
    while(end<positions.length&&positions[end]===positions[end-1]+1&&cues[positions[end-1]].repairSentenceEnd===false)end++;
    batches.push(positions.slice(offset,end));offset=end;
  }
  return batches;
}

export async function translateCues({
  cues,
  existing = {},
  existingTranslationRanges = {},
  existingCorrections = {},
  existingNotes = {},
  mergeSubtitleImport = false,
  targetIds,
  settings,
  sourceLanguage,
  signal,
  beforeBatch = async () => {},
  onUpdate = async () => {},
  onBatchStart = async () => {},
  onBatchChunk = () => {},
  onBatchDiagnostic = () => {},
  onBatchEnd = async () => {},
  request = requestTranslation
}) {
  const translations = { ...existing };
  let translationRanges = { ...existingTranslationRanges };
  const corrections = { ...existingCorrections };
  const notes = {...existingNotes}, splitBackups = {};
  settings = resolveApiTranslationSettings(settings);
  let translationReferences = String(settings.translationReferences || "");
  const referenceConflicts = new Set();
  const unrecognizedReferences = [];
  const eligible = new Set(subtitleTranslationIds(cues, settings));
  const tasks=workflowTasks(settings);
  const batches = tasks.translation||tasks.notes||tasks.wordFix?planTranslationBatches(cues, (targetIds ?? [...eligible]).filter(id => eligible.has(id)), settings.batchSize):[];
  const positions = batches.flat();
  const failed = new Set();
  const processed = new Set();
  const unmatchedRepairs = [];
  let completed = 0;
  let lastError = "";

  async function handleSegment(segment, batchNumber, depth = 0) {
    if (!segment.length) return;
    if (signal?.aborted) throw signal.reason ?? new DOMException("已取消", "AbortError");
    await beforeBatch();
    if (signal?.aborted) throw signal.reason ?? new DOMException("已取消", "AbortError");
    const batch = { batchNumber, batchTotal: batches.length, depth, count: segment.length };
    await onBatchStart(batch);
    let missing = segment, protectedMissing = [];
    let output = "";
    let replyReceived=false;
    let batchError = "";
    let acceptedCount = 0;
    let referencesChanged = false;
    try {
      const prompt = buildPrompt(cues, segment, { ...settings, sourceCorrections: corrections, translationReferences }, sourceLanguage);
      output = await request(prompt, settings, signal, {
        onChunk: (chunk) => onBatchChunk({ ...batch, ...chunk }),
        onDiagnostic: event => onBatchDiagnostic({ ...batch, ...event })
      });
      replyReceived=true;
      const { body, references, unrecognized } = splitTranslationReferences(output);
      if(unrecognized.length){
        unrecognizedReferences.push(...unrecognized);
        onBatchDiagnostic({ ...batch, type: "reference-error", error: `${unrecognized.length} 条翻译参考未识别，已保留原文` });
      }
      const parsed = parseTranslationResponse(cues, segment, body);
      for (const [source] of translationReferenceConflicts(translationReferences, references)) referenceConflicts.add(source.toLocaleLowerCase());
      const mergedReferences = mergeTranslationReferences(translationReferences, references, unrecognized);
      referencesChanged = mergedReferences !== translationReferences;
      translationReferences = mergedReferences;
      selectWorkflowTasks(parsed,tasks,cues,corrections);
      if(mergeSubtitleImport&&tasks.translation)prepareMergedSubtitleImport(parsed,cues,translations,translationRanges);
      missing=workflowMissing(parsed,cues,segment,tasks).filter(pos=>!parsed.protectedMergedIds?.has(cues[pos].id)||!String(translations[cues[pos].id]??"").trim());
      protectedMissing=missing.filter(pos=>parsed.protectedMergedIds?.has(cues[pos].id));
      acceptedCount=segment.length-missing.length;
      const gaps=new Set(missing);
      if(protectedMissing.length){
        for(const pos of protectedMissing)failed.add(cues[pos].id);
        missing=missing.filter(pos=>!parsed.protectedMergedIds.has(cues[pos].id));
      }
      for(const [head,group] of Object.entries(splitBackups)){
        if(group.ids.some(id=>parsed.mapped.has(id)))delete splitBackups[head];
      }
      Object.assign(splitBackups,parsed.splitBackups);
      for(const pos of segment)if(!gaps.has(pos)){processed.add(cues[pos].id);failed.delete(cues[pos].id);}
      for(const [id,value] of parsed.mapped)translations[id]=value;
      for(const [id,value] of parsed.corrections)if(value===null)delete corrections[id];else corrections[id]=value;
      unmatchedRepairs.push(...(parsed.unmatchedRepairs||[]));
      translationRanges = updateTranslationRanges(translationRanges,cues,parsed.mapped.keys(),parsed.translationRanges,translations);
      for(const [id,value] of parsed.notes) notes[id]=value;
      if (missing.length||protectedMissing.length) lastError = protectedMissing.length ? "合并译文与已有字幕冲突，已保留原译文" : `有 ${missing.length} 条处理内容缺失或编号不符`;
    } catch (error) {
      batchError = error.message || String(error);
      output=error.partialContent||output;
      if (signal?.aborted) {
        await onBatchEnd({ ...batch, output, missingCount: missing.length, missingIds: missing.map(position => cues[position].id), error: batchError, canceled: true });
        throw error;
      }
      if(replyReceived){
        error.code='API_REPLY_INVALID';
        error.message=`回复已收到，但导入失败：${batchError}`;
      }
      lastError = error.message || String(error);
      await onBatchEnd({ ...batch, output, missingCount: missing.length, missingIds: missing.map(position => cues[position].id), error: lastError,status:error.status,errorType:replyReceived?'reply':'request' });
      for (const position of positions) if (!processed.has(cues[position].id)) failed.add(cues[position].id);
      await onUpdate({ translations: { ...translations }, translationRanges:{...translationRanges}, ...(mergeSubtitleImport?{splitBackups:{...splitBackups}}:{}), corrections: { ...corrections }, notes:{...notes}, translationReferences, failed: [...failed],
        completed: processed.size, total: positions.length, lastError });
      throw error;
    }
    let saveError = "";
    try { if (acceptedCount || referencesChanged) {
      completed = processed.size + failed.size;
      if (!missing.length && completed === positions.length && !failed.size) lastError = "";
      await onUpdate({ translations: { ...translations }, translationRanges:{...translationRanges}, ...(mergeSubtitleImport?{splitBackups:{...splitBackups}}:{}), corrections: { ...corrections }, notes:{...notes}, translationReferences, failed: [...failed], completed, total: positions.length, lastError });
    } } catch (error) { saveError = error.message || String(error); throw error; }
    finally { await onBatchEnd({ ...batch, output, missingCount: missing.length+protectedMissing.length, missingIds: [...missing,...protectedMissing].map(position => cues[position].id), error: batchError, saveError }); }
    if (missing.length && depth < 2) {
      if (depth === 0 && missing.length <= 20) {
        await handleSegment(missing, batchNumber, depth + 1);
        return;
      }
      const midpoint = Math.ceil(missing.length / 2);
      await handleSegment(missing.slice(0, midpoint), batchNumber, depth + 1);
      await handleSegment(missing.slice(midpoint), batchNumber, depth + 1);
      return;
    }
    missing.forEach((position) => failed.add(cues[position].id));
    completed = processed.size + failed.size;
    if (!failed.size && completed === positions.length) lastError = "";
    if (missing.length || protectedMissing.length || !acceptedCount) await onUpdate({ translations: { ...translations }, translationRanges:{...translationRanges}, ...(mergeSubtitleImport?{splitBackups:{...splitBackups}}:{}), corrections: { ...corrections }, notes:{...notes}, translationReferences, failed: [...failed], completed, total: positions.length, lastError });
  }

  for (const [index, batch] of batches.entries()) await handleSegment(batch, index + 1);
  return { translations, translationRanges, corrections, notes, translationReferences, referenceConflictCount: referenceConflicts.size, unrecognizedReferences, unmatchedRepairs, failed: [...failed], lastError };
}
