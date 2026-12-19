import {subtitleTranslationText} from "./subtitle-cleanup.js";
import {translationReferencesForCues,extractInlineRepairs} from "./subtitle-notes.js";
import { videoContextPrompt } from "./video-context.js";

export const TRANSLATION_REFERENCE_RULE = '术语只列新增。';
function jsonFormat(example,marker,rule,multi=false){
 const data=marker?{batch:marker===true?'原标识':marker,...example}:example;
 const header=multi?'只输出 JSON 数组，每批一个对象。':'只输出 JSON 对象。';
 const fields=Object.entries(data).map(([key,value])=>{
  const json=Array.isArray(value)?'['+value.map(row=>JSON.stringify(row)).join(',\n')+']':JSON.stringify(value);
  return JSON.stringify(key)+':'+json;
 });
 const object='{'+fields.join(',\n')+'}';
 return header+(multi&&marker?'保留批次标识。':'')+rule+'\n'+(multi?'['+object+']':object);
}
export const CONTENT_FORMAT_RULE = '每号一行。合并时首条写全文，后续只写编号。';
export const SHARED_RULES = '';
export const SEGMENTATION_TASK_RULE = '不跨空档或指定句末，不改原词。';
export const segmentationOutputRule=marker=>jsonFormat({cut:[[1,8],[9,16]]},marker,'按起止词号依次覆盖各段。');
export const TASK_RULES = {
 translation:'自然流畅、简洁直观优先，准确其次，再还原语气。结合语境意译，口语要有网感，会玩中文梗，但别硬套。\n能单独翻译就单列。相邻片段无法单独翻译，或共同构成一个分句时才合并。以逗号或句号为界，不跨分句。\n中文引语和强调用『』，嵌套用「」。非必要不用分号、破折号。',
 polish:'润色{target_language}字幕，删掉赘词和翻译腔。让短句读起来顺口，保留原有语气和笑点。',
 wordFix:'只修正原文中明显的错词或专名错误。修错不附备注。',
 notes:'只解释影响理解的小众文化梗或专业背景。每处聚焦一个词或概念，用一句话点明它在这里的意思。',
 segmentation:'按语义调整切点，优先在自然停顿或分句边界断开，保留完整短语。短答可单列，相邻片段可合并。'+SEGMENTATION_TASK_RULE
};
export function workflowTasks(settings){return {translation:settings?.processingTasks?.translation!==false,notes:settings?.processingTasks?.notes===true,wordFix:settings?.processingTasks?.wordFix===true};}
export function numberRanges(numbers) {
 const ranges=[];
 for(let i=0;i<numbers.length;i++) {
  const first=numbers[i];let last=first;
  while(i+1<numbers.length&&numbers[i+1]===last+1)last=numbers[++i];
  ranges.push(first===last?String(first):`${first}–${last}`);
 }
 return ranges.join("、");
}
export function promptBlock(first,last,text){return `[${first}-${last}]\n${text}`;}
export function composePrompt(rules,format,background,body){
 return [rules,'【输出】\n'+format,background&&background!=='无'&&background,body].filter(Boolean).join('\n\n');
}
export function workflowOutputRule(kind,fields,marker=true,multi=false){
 if(kind==='segmentation')return segmentationOutputRule(marker);
 const example={},instructions=[];
 if(kind==='polish'){
  example.polish=[[1,'新译文'],[2,3,'合并译文']];
  instructions.push('只列改动，沿用原编号。无改动用空数组。');
 }else{
  if(fields.translation){
   example.item=[[1,'完整译文'],[2],[3],[4,'下一条']];
   instructions.push(CONTENT_FORMAT_RULE);
  }
  if(fields.wordFix){
   example.fix=[[1,'helo','hello']];
   instructions.push('照抄错词。');
  }
  if(fields.notes){
   example.note=[[1,'原文','注解'],[2]];
   if(!fields.translation)instructions.push('延续上一条注解只写编号。');
  }
  if(fields.translation){
   example.term=[['原词','译法']];
   instructions.push(TRANSLATION_REFERENCE_RULE,'空组省略。');
  }else instructions.push('无结果用空数组。');
 }
 return jsonFormat(example,marker,instructions.join(''),multi);
}
export function buildWorkflowPrompt(cues,batches,settings,language="自动识别",kind="translation",fields=workflowTasks(settings),translations={},translationRanges={}) {
 language=language.replace(/\s*\(auto-generated\)\s*$/iu,'');
 const cache=new Map();
 function source(pos){
  if(!cache.has(pos)){
   const cue=cues[pos];
   cache.set(pos,subtitleTranslationText({...cue,text:settings.sourceCorrections?.[cue.id]??cue.text},settings));
  }
  return cache.get(pos);
 }
 const saved=settings.workflowPrompts || {};
 const values={
  source_language:language,target_language:settings.targetLanguage||'简体中文',
  get batch_count(){return batches.reduce((sum,batch)=>sum+batch.positions.length,0);},
  get batch_range(){return batches.map(({positions,numbers})=>numberRanges(numbers??positions.map((_,i)=>i+1))).join("；");}
 };
 const replace=text=>String(text).replace(/\{(source_language|target_language|batch_count|batch_range)\}/gu,(_,key)=>values[key]);
 const polish=kind==='polish';
 if(!polish&&!fields.translation&&!fields.wordFix&&!fields.notes)throw new Error("请至少选择一项处理任务");
 const translation=settings.independentTaskPrompt?settings.promptTemplate:saved.translation;
 const instructions=polish
  ? [saved.shared,saved.polish??TASK_RULES.polish,fields.sourceReference&&'对照原文核实错漏。']
  : [fields.translation&&(translation??TASK_RULES.translation),
     fields.wordFix&&(saved.wordFix??TASK_RULES.wordFix),
     fields.translation&&fields.wordFix&&'译文以修正后的原文为准。',
     fields.notes&&(saved.notes??TASK_RULES.notes)];
 const task=instructions.filter(Boolean).join('\n');
 const multi=batches.length>1;
 const formatMarker=multi?batches.some(batch=>batch.marker):batches[0]?.marker||false;
 const format=workflowOutputRule(kind,fields,formatMarker,multi);
 const includeSource=!polish||fields.sourceReference;
 const submitted=new Set(batches.flatMap(batch=>batch.positions));
 const groupStart=new Map();
 if(polish&&Object.keys(translationRanges).length){
  const indexById=new Map(cues.map((cue,index)=>[String(cue.id),index]));
  for(const [startId,endId] of Object.entries(translationRanges)){
   const start=indexById.get(startId),end=indexById.get(String(endId));
   for(let pos=start;pos<=end;pos++)groupStart.set(pos,start);
  }
 }
 const terms=settings.translationReferences&&translationReferencesForCues(settings.translationReferences,cues,[...submitted],source);
 const body=batches.map(({positions,marker,numbers})=>{

  const ids=numbers??positions.map((_,i)=>i+1);
  const rows=fn=>positions.map((pos,i)=>`[${ids[i]}]${String(fn(pos)).replace(/[\r\n]+/gu,' ')}`).join('\n');
  function polishRows(){
   const lines=[];
   for(let i=0;i<positions.length;i++){
    const first=i,start=groupStart.get(positions[i])??positions[i];
    while(i+1<positions.length && groupStart.get(positions[i+1])===start && ids[i+1]===ids[i]+1)i++;
    const label=first===i?ids[i]:`${ids[first]}-${ids[i]}`;
    lines.push(`[${label}]${String(translations[cues[start].id]??"[未译]").replace(/[\r\n]+/gu,' ')}`);
   }
   return lines.join('\n');
  }
  const context=(first,last)=>cues.slice(first,last).map((_,i)=>submitted.has(first+i)?'':source(first+i)).filter(Boolean).join(' ');
  const before=includeSource&&context(Math.max(0,positions[0]-(settings.contextBefore??2)),positions[0]);
  const after=includeSource&&context(positions.at(-1)+1,positions.at(-1)+1+(settings.contextAfter??2));
  const input=kind==="polish" ? [fields.sourceReference&&`原文：\n${rows(source)}`,fields.translation&&`译文：\n${polishRows()}`].filter(Boolean).join("\n") : `原文：\n${rows(source)}`;

  const count='共'+ids.length+'条'+(numbers?'，沿用原编号':'');
  return [multi&&marker&&JSON.stringify({batch:marker}),count,before&&`上文参考：${before}`,input,after&&`下文参考：${after}`].filter(Boolean).join('\n');
 }).join("\n\n");
 const background=videoContextPrompt(settings);
 const target=values.target_language;
 const info=[background!=='无'&&background,
   includeSource&&language!=='自动识别'&&!task.includes('{source_language}')&&('源语言：'+language),
   (fields.translation||fields.notes)&&!task.includes('{target_language}')&&('目标语言：'+target),
   terms&&'已有术语：\n'+terms].filter(Boolean).join('\n');
 return composePrompt(replace(task),format,info,body);
}

export function workflowMissing(result,cues,positions,tasks){
 return positions.filter(pos=>tasks.translation&&!result.mapped.has(cues[pos].id));
}
export function selectWorkflowTasks(result,tasks,cues=[],existingCorrections={}){
 if(!tasks.translation){result.mapped.clear();result.translationRanges?.clear();}
 if(!result.inlineRepairsProcessed){
  result.corrections.clear();
  if(tasks.wordFix){
   const legacy=extractInlineRepairs(result.notes,cues,existingCorrections);
   const current={...existingCorrections};
   for(const [id,value] of legacy.corrections)if(value===null)delete current[id];else current[id]=value;
   const entries=new Map([...(result.repairEntries||[])].map(([id,lines])=>[id,lines.map(line=>`[修复]${line.replace(/^\s*\[修复\]\s*/u,'')}`).join('\n')]));
   const separate=extractInlineRepairs(entries,cues,current);
   const malformed=[...entries].flatMap(([id,text])=>text.split('\n').map(line=>({id,text:line})));
   result.corrections=new Map([...legacy.corrections,...separate.corrections]);
   result.unmatchedRepairs=[...(result.unmatchedRepairs||[]),...legacy.unmatched,...separate.unmatched,...malformed];
  }
  result.inlineRepairsProcessed=true;
 }
 if(!tasks.wordFix)result.corrections.clear();
 if(!tasks.notes)result.notes.clear();
 return result;
}
