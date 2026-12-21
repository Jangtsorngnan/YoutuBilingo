import { normalizeManualReply } from "./subtitle-notes.js";
import { fingerprint } from "./captions.js";
import { parseTranslationResponse } from "./translator.js";
import { updateTranslationRanges } from "./translation-record.js";

export function translationChangeSummary(existing, incoming) {
  let modified = 0, unchanged = 0, added = 0;
  for (const [id, text] of incoming) {
    if (!Object.hasOwn(existing, id)) added++;
    else if (existing[id] === text) unchanged++;
    else modified++;
  }
  return `修改 ${modified} 条、未变 ${unchanged} 条、新增 ${added} 条`;
}

export function compactImportSummary(summary) {
  return String(summary || "").split("；").map(part=>{
    const isNote=part.startsWith("备注"),values=[...part.matchAll(/(新增|修改|未变) (\d+) 条/gu)]
      .filter(match=>Number(match[2])>0).map(match=>`${match[1]} ${match[2]}`);
    return values.length ? `${isNote ? "备注" : part.startsWith("润色") ? "润色" : part.startsWith("译文／润色") ? "译文／润色" : "译文"}：${values.join(" · ")}` : "";
  }).filter(Boolean).join("；") || "内容相同，无变动";
}

export function buildTranslatedBatches(cacheKey, cues, batches, translations, selectedIds = null, { includeMissing = false } = {}) {
  const selected = selectedIds ? new Set(selectedIds) : null;
  return batches.map((batch, index) => {
    const lines = batch.flatMap((position, offset) => {
      const id = cues[position].id;
      return (includeMissing || Object.hasOwn(translations, id)) && (!selected || selected.has(id))
        ? [JSON.stringify([offset+1,offset+1,Object.hasOwn(translations,id)?translations[id]:"[未译]"])] : [];
    });
    return lines.length ? [JSON.stringify({batch:manualBatchMarker(cacheKey,cues,batch,index,batches.length)}),...lines].join("\n") : "";
  }).filter(Boolean).join("\n\n");
}

export function remainingManualPositions(cues, batch, translations) {
  return batch.filter(position => !Object.hasOwn(translations, cues[position].id));
}

export function manualBatchMarker(cacheKey, cues, batch, batchIndex, batchTotal) {
  const ids = batch.map((position) => cues[position].id);
  const hash = fingerprint({ cacheKey, ids, batchIndex, batchTotal });
  return `VCT-${hash}-B${batchIndex + 1}of${batchTotal}`;
}

export function rememberManualBatch(registry, cacheKey, cues, batch, batchIndex, batchTotal, sourceCues = cues) {
  const marker = manualBatchMarker(cacheKey, cues, batch, batchIndex, batchTotal);
  registry[marker.toLowerCase()] = { ...registry[marker.toLowerCase()], cacheKey, source: fingerprint(sourceCues.map(cue => [cue.id, cue.text])), ids: batch.map(position => cues[position].id) };
  return marker;
}

export function identifyManualResponse(output, cacheKey, cues, batches, registry = {}, sourceCues = cues) {
  const markers = [...new Set(String(output ?? "").match(/\bVCT-[0-9a-f]{8}-B\d+of\d+\b/giu) ?? [])];
  if (!markers.length) throw new Error("回复缺少批次标识；请用新版批次 Prompt 翻译后再粘贴，避免写错字幕");
  if (markers.length > 1) throw new Error("单批次回复中出现多个标识；请保留各批的“批次标识: …”标题");
  const saved = registry[markers[0].toLowerCase()];
  if (saved && (saved.cacheKey !== cacheKey || saved.source !== fingerprint(sourceCues.map(cue => [cue.id, cue.text]))))
    throw new Error("批次标识与当前视频或源字幕不符，未导入任何译文");
  let batchIndex = batches.findIndex((batch, index) =>
    manualBatchMarker(cacheKey, cues, batch, index, batches.length).toLowerCase() === markers[0].toLowerCase());
  if (batchIndex >= 0) return { batchIndex, batch: batches[batchIndex], marker: markers[0], replanned: false };
  let batch;
  if (saved) {
    if (!Array.isArray(saved.ids)) throw new Error("批次记录无效，未导入");
    const positions = new Map(cues.map((cue, index) => [cue.id, index]));
    batch = saved.ids.map(id => positions.get(id));
    if (!batch.length || batch.some(position => position === undefined) || new Set(batch).size !== batch.length)
      throw new Error("批次对应的字幕不存在或重复，未导入");
    const [, index, total] = markers[0].match(/-B(\d+)of(\d+)$/iu);
    if (manualBatchMarker(cacheKey, cues, batch, Number(index) - 1, Number(total)).toLowerCase() !== markers[0].toLowerCase())
      throw new Error("批次编号对应关系无效，未导入");
  } else {
    // The existing marker hashes its exact IDs. Recover a different partition
    // only when that hash proves it belongs to this same source and version.
    const [, indexText, totalText] = markers[0].match(/-B(\d+)of(\d+)$/iu);
    const index = Number(indexText) - 1, total = Number(totalText), positions = batches.flat();
    const minSize = Math.max(1, Math.ceil(positions.length / total));
    const maxSize = total > 1 ? Math.floor((positions.length - 1) / (total - 1)) : positions.length;
    for (let size = minSize; size <= maxSize && !batch; size++) {
      if (Math.ceil(positions.length / size) !== total || index < 0 || index >= total) continue;
      const candidate = positions.slice(index * size, (index + 1) * size);
      if (manualBatchMarker(cacheKey, cues, candidate, index, total).toLowerCase() === markers[0].toLowerCase()) batch = candidate;
    }
    if (!batch) throw new Error("批次标识与当前视频或翻译范围不符，未导入任何译文");
  }
  batchIndex = batches.findIndex(current => current.includes(batch[0]));
  return { batchIndex, batch, marker: markers[0], replanned: true };
}

export function parseManualResponse(output, cacheKey, cues, batches, registry = {}, sourceCues = cues) {
  output = normalizeManualReply(output);
  if (!output) throw new Error("请先粘贴网页翻译的回复");
  if (!batches.length) throw new Error("当前没有可识别的翻译批次");
  const identified = identifyManualResponse(output, cacheKey, cues, batches, registry, sourceCues);
  const body = output.replace(/^\s*批次标识\s*[:：]\s*VCT-[0-9a-f]{8}-B\d+of\d+\s*$/gimu, "").trim();
  const polishIds = registry[identified.marker.toLowerCase()]?.polishIds;
  const parsed = parseTranslationResponse(cues, identified.batch, polishIds&&/^(?:无|无修改|无需修改|none|no changes)[。.!！]?$/iu.test(body)?`润色：${body}`:output);
  if (!parsed.article && !parsed.mapped.size && !parsed.corrections.size && !parsed.notes.size && body && !["无备注", "无修复或备注"].includes(body))
    throw new Error("没有识别到编号译文、原文修复或备注；请保留编号后再导入");
  return { ...identified, ...parsed, ...(polishIds?{polishReply:true}:{}), requestPositions: identified.batch,
    polishPositions: polishIds ? identified.batch.filter(position => polishIds.includes(cues[position].id)) : identified.batch,
    batchIndices: [identified.batchIndex] };
}

export function parseManualResponses(output, cacheKey, cues, batches, registry = {}, sourceCues = cues) {
  const text = normalizeManualReply(output);
  // Web AI may prepend a batch label, put two headings on one line, or wrap
  // headings in Markdown. Locate the marker itself instead of line starts.
  const headers = [...text.matchAll(/(?:[#*`_ \t]*【?批次标识】?[:：]?\s*|\b)(VCT-[0-9a-f]{8}-B\d+of\d+)\b/giu)];
  if (!headers.length) return parseManualResponse(text, cacheKey, cues, batches, registry, sourceCues);
  const preamble = text.slice(0, headers[0].index);
  const sections = headers.map((header, index) => {
    const tail = text.slice(header.index + header[0].length, headers[index + 1]?.index ?? text.length)
      .replace(/^[ \t*`_]+/u, "").trim()
      .replace(/\n\s*——\s*下一批(?:原文)?\s*——\s*$/u, "").trim();
    return `批次标识: ${header[1]}${tail ? `\n${tail}` : ""}`;
  });
  let allSections = sections;
  const matchFirst = headers[0][1].match(/-B(\d+)of(\d+)$/iu);
  const firstBatchNum = matchFirst ? Number(matchFirst[1]) : 1;
  const totalBatches = matchFirst ? Number(matchFirst[2]) : batches.length;
  if (firstBatchNum > 1 && /(?:\[\d+|\b\d+\s*[:：]|(?:译文|修复|备注)\s*[:：])/u.test(preamble)) {
    const prevIndex = firstBatchNum - 2;
    if (batches[prevIndex]) {
      const prevMarker = manualBatchMarker(cacheKey, cues, batches[prevIndex], prevIndex, totalBatches);
      allSections = [`批次标识: ${prevMarker}\n${preamble.trim()}`, ...sections];
    }
  } else if (/^\s*\d+\s*[:：]/mu.test(preamble)) throw new Error("编号前缺少批次标识，未导入");
  if (allSections.length === 1) return parseManualResponse(allSections[0], cacheKey, cues, batches, registry, sourceCues);
  const results = allSections.map(section => parseManualResponse(section, cacheKey, cues, batches, registry, sourceCues));
  const populated = results.filter(result => result.mapped.size || result.corrections.size || result.repairEntries?.size || result.notes.size);
  let ranges = {};
  for (const result of results) ranges = updateTranslationRanges(ranges,cues,result.mapped.keys(),result.translationRanges);
  const cueIds = new Map(cues.map(cue=>[String(cue.id),cue.id]));
  const counts=new Map(), positions=new Map(cues.map((cue,i)=>[String(cue.id),i]));
  for(const result of results)for(const id of result.mapped.keys())counts.set(id,(counts.get(id)||0)+1);
  const rawMergedTranslations=new Map(), implicitMergeLimits=new Map();
  for(const result of results)for(const [head,text] of result.rawMergedTranslations||[]){
    const end=result.translationRanges.get(head),first=positions.get(String(head)),last=positions.get(String(end));
    if(!result.polishReply&&String(ranges[head])===String(end)&&cues.slice(first,last+1).every(({id})=>counts.get(id)===1))
      rawMergedTranslations.set(head,text);
  }
  for(const result of results)for(const [head,limit] of result.implicitMergeLimits||[]){
    const end=result.translationRanges.get(head),first=positions.get(String(head)),last=positions.get(String(end));
    if(!result.polishReply&&String(ranges[head])===String(end)&&cues.slice(first,last+1).every(({id})=>counts.get(id)===1))
      implicitMergeLimits.set(head,limit);
  }
  const mapped = new Map(results.flatMap(result => [...result.mapped]));
  const primary = populated.at(-1) || results.at(-1);
  // A mixed reply may explicitly contain notes-only sections; a bare marker,
  // unlike "no notes", promises no specific workflow and is incomplete here.
  const isTranslation = result => !result.polishReply && (result.areas?.has("译文") || result.mapped.size > 0 && !result.areas?.has("润色"));
  const coverage = results.some(isTranslation)
    ? results.filter((result, i) => isTranslation(result) || !allSections[i].includes("\n"))
    : [primary];
  const translationPositions = [...new Set(coverage.flatMap(result => result.requestPositions))];
  const missingPositions = [...new Set(coverage.flatMap(result => result.missingPositions))]
    .filter(position => !mapped.has(cues[position].id)).sort((a, b) => a - b);
  return { ...primary, batchCount: new Set(populated.map(result=>result.marker.toLowerCase())).size, replanned: results.some(result => result.replanned),
    requestPositions: [...new Set(results.flatMap(result => result.requestPositions))],
    polishPositions: [...new Set(results.flatMap(result => result.polishPositions))],
    batchIndices: results.map(result => result.batchIndex),
    mapped, missingPositions, translationPositions,
    translationRanges: new Map(Object.entries(ranges).map(([id,last])=>[cueIds.get(id) ?? id,last])),
    rawMergedTranslations,implicitMergeLimits,
    mergedBlankIds:new Set(results.flatMap(result=>[...(result.mergedBlankIds||[])])),
    standaloneBlankIds:new Set(results.flatMap(result=>[...(result.standaloneBlankIds||[])])),
    corrections: new Map(results.flatMap(result => [...result.corrections])),
    unmatchedRepairs: results.flatMap(result=>result.unmatchedRepairs||[]),
    repairEntries: results.reduce((entries,result)=>{
      for(const [id,lines] of result.repairEntries||[])entries.set(id,[...(entries.get(id)||[]),...lines]);
      return entries;
    },new Map()),
    notes: new Map(results.flatMap(result => [...result.notes])),
    areas: new Set(results.flatMap(result => [...(result.areas || [])])),
    originalIds: new Set(results.flatMap(result => [...(result.originalIds || [])])),
    rejectedCorrections: results.flatMap(result => result.rejectedCorrections) };
}

export function nextBatchAfterPositions(batches, positions, selected = batches.map((_, index) => index)) {
  const last = Math.max(...positions);
  return selected.find(index => batches[index]?.some(position => position > last));
}
