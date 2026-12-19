import {DEFAULT_SETTINGS} from './settings.js';
import {analyzeLocalSegmentation} from './local-segmentation.js';
import {fingerprint} from './captions.js';
import {reconstructWordSegments,validateWordEnds,assertAnalyzedLayout} from './segmenter.js';
import {videoContextPrompt} from './video-context.js';
import {decodeSubtitleRows} from './subtitle-notes.js';
import {TASK_RULES,segmentationOutputRule,promptBlock,composePrompt} from './workflow.js';
import {stripSpeakerMarkers} from './subtitle-cleanup.js';

function regionStream(stream,{first,last}) {
  return {...stream,words:stream.words.slice(first-1,last),locked:stream.requiredEnds.filter(end=>end>=first&&end<=last).map(end=>end-first+1)};
}
// Local grammar cuts are suggestions; adjacent AI regions may share one layout.
function writableRegions(plan,batch) {
  const regions=[];
  for(const {first,last} of batch.regions){
    const previous=regions.at(-1);
    if(previous&&previous.last+1===first)previous.last=last;
    else regions.push({first,last});
  }
  return regions;
}

export function makeWordPlan(cues,settings={}) {
  const local=analyzeLocalSegmentation(cues,settings);
  const {stream,preEnds,threshold}=local;
  const requested=Number(settings.cutBatchWords);
  const budget=Number.isSafeInteger(requested)&&requested>0?requested:DEFAULT_SETTINGS.cutBatchWords;
  const regions=[],staticEnds=[];let first=1,cursor=0;
  for(const last of (local.localEnabled?preEnds:stream.locked)){
    if(!local.localEnabled||last-first+1>threshold){
      // Prefer a cue boundary when a single unpunctuated stretch exceeds the request size.
      while(first<=last){
        const start=cursor,limit=Math.min(last,first+budget-1);
        while(cursor<preEnds.length&&preEnds[cursor]<=limit)cursor++;
        const localEnds=preEnds.slice(start,cursor);
        const end=limit<last&&localEnds.length?localEnds.at(-1):limit;
        if(localEnds.at(-1)!==end)localEnds.push(end);
        regions.push({first,last:end,localEnds});
        first=end+1;
      }
    }else{
      staticEnds.push(last);
      while(cursor<preEnds.length&&preEnds[cursor]<=last)cursor++;
    }
    first=last+1;
  }
  const key=fingerprint(['punctuation-first-v5',stream.words.map(w=>[w.text,w.start,w.end]),preEnds,regions.map(r=>[r.first,r.last]),threshold,budget,local.localEnabled,settings.cutPauseEnabled,settings.cutGrammarEnabled]);
  const batches=[];
  for(const region of regions) {
    const count=region.last-region.first+1;
    let batch=batches.at(-1);
    if(!batch||batch.wordCount+count>budget) {batch={first:region.first,last:region.last,wordCount:0,regions:[],marker:`VCS-${key}-B${batches.length+1}`};batches.push(batch);}
    batch.regions.push(region);batch.wordCount+=count;batch.last=region.last;
  }
  return {...local,key,staticEnds,regions,batches,results:{}};
}
// One derived status for controls, counts and retry selection. Results remain the source of truth.
export function wordBatchStatus(plan,batch) {
  const result=plan.results[batch.marker];
  const issue=Boolean(result?.failed||result?.warning);
  return {received:Boolean(result),imported:Boolean(result&&!result.failed),issue,
    pending:!result||Boolean(result.failed),
    queued:!result||Boolean(result.retry),
    remainingWords:batch.wordCount};
}
export function localWordPlan(plan) {
  return {...plan,localOnly:true,results:{}};
}
export function wordPlanProgress(plan){
  return {key:plan.key,results:structuredClone(plan.results),localApplied:Boolean(plan.localApplied)};
}
export function restoreWordProgress(plan,progress){
  if(progress?.key!==plan.key)return false;
  plan.results=structuredClone(progress.results);
  plan.localApplied=progress.localApplied;
  return true;
}
function wordRows(plan,first,last,settings){
  return plan.stream.words.slice(first-1,last).map((word,i)=>String(first+i)+':'+stripSpeakerMarkers(word.text,settings)).join(' ');
}
export function wordPlanPrompt(plan,batch,settings={}) {
  const regions=writableRegions(plan,batch);
  const body=regions.map(region=>{
    const words=wordRows(plan,region.first,region.last,settings);
    const hard=plan.stream.requiredEnds.filter(end=>end>=region.first&&end<region.last);
    return promptBlock(region.first,region.last,words)+(hard.length?'\n固定句末：'+hard.join('、'):'');
  }).join('\n\n');
  return composePrompt(settings.workflowPrompts?.segmentation??TASK_RULES.segmentation,segmentationOutputRule(batch.marker),videoContextPrompt({...settings,context:''}),body);
}

export function importWordReply(plan,text) {
  text=decodeSubtitleRows(text);
  // ChatGPT clipboard text may carry Markdown hard breaks after the batch ID and rows.
  if (/VCS-[a-f0-9]{8}-B\d+[ \t]*\\+[ \t]*\r?$/imu.test(text))
    text=String(text).replace(/\\+[ \t]*(?=\r?$)/gmu,'');
  text=String(text).trim().replace(/^["“‘']|["”’']$/gu,'').replace(/^\s*```[^\n]*$/gmu,'').replace(/\*\*|__/gu,'')
    .replace(/^\s*[-*+]\s+(?=\d+\s*[-–—])/gmu,'').replace(/(?<=\d)\s*[–—]\s*(?=\d)/gu,'-');
  const headings=[...text.matchAll(/(?:批次标识\s*[:：]\s*|^[ \t]*)(VCS-[a-f0-9]{8}-B\d+)(?=\s|$)/gimu)];
  if(!headings.length)throw new Error('缺少切分批次标识');
  const incoming={};
  for(const [index,heading] of headings.entries()) {
    const batch=plan.batches.find(b=>b.marker.toLowerCase()===heading[1].toLowerCase());
    if(!batch||incoming[batch.marker])throw new Error('切分批次不匹配或重复');
    const body=text.slice(heading.index+heading[0].length,headings[index+1]?.index??text.length).trim();
    const rows=body.replace(/(\d)\s*-\s*(?=\d)/gu,'$1-').split(/\s+/u).filter(Boolean);
    const parsedRanges=rows.map(row=>{
      const match=row.match(/^(\d+)(?:\s*-\s*(\d+))?$/u);
      return match?[match[0],match[1],match[2]??match[1]]:null;
    });
    const ranges=[...new Map(parsedRanges.filter(Boolean).map(r=>[`${Number(r[1])}-${Number(r[2])}`,r])).values()].sort((a,b)=>Number(a[1])-Number(b[1]));
    if(!ranges.length)throw new Error('无法识别切分项；没有可导入的编号范围');
    let cursor=0;const ends=[],missing=[];
    for(const region of writableRegions(plan,batch)) {
      let next=region.first;const localEnds=[];
      const retainGap=(first,last)=>{
        missing.push(`${first}-${last}`);
        if(first>region.first)localEnds.push(first-region.first);
        localEnds.push(...plan.preEnds.filter(end=>end>=first&&end<last).map(end=>end-region.first+1),last-region.first+1);
      };
      while(cursor<ranges.length&&Number(ranges[cursor][1])<=region.last) {
        const [,a,b]=ranges[cursor++],start=Number(a),end=Number(b);
        if(start<next||end<start||end>region.last)throw new Error(`切分范围重叠或越界：正文 ${region.first}–${region.last} 应从 ${next} 开始，收到 ${start}–${end}`);
        if(start>next)retainGap(next,start-1);
        localEnds.push(end-region.first+1);next=end+1;
      }
      if(next<=region.last)retainGap(next,region.last);
      const regionWords=regionStream(plan.stream,region);
      const completedEnds=[...new Set([...localEnds,...regionWords.locked])].sort((a,b)=>a-b);
      validateWordEnds(regionWords,completedEnds);
      ends.push(...completedEnds.map(end=>end+region.first-1));
    }
    if(cursor!==ranges.length)throw new Error('切分包含非正文编号');
    const notices=[missing.length?`缺少词号 ${missing.join('、')}，缺项保留本地切分`: '',parsedRanges.some(r=>!r)?'已忽略无法识别的附加文字':''].filter(Boolean);
    incoming[batch.marker]={ends,...(notices.length?{warning:notices.join('；')}: {})};
  }
  Object.assign(plan.results,incoming);
  return Object.keys(plan.results).length;
}

export function failWordBatch(plan,marker,error) {
  const batch=plan.batches.find(b=>b.marker===marker);
  if(!batch)throw new Error('切分批次不匹配');
  const previous=plan.results[marker];
  plan.results[marker]={...(previous??{ends:batch.regions.flatMap(r=>r.localEnds)}),
    failed:String(error?.message||error)};
  delete plan.results[marker].retry;
}
export function completeWordPlan(plan) {
  if(plan.localOnly)return finishWordLayout(plan,plan.preEnds);
  if(plan.batches.some(b=>!plan.results[b.marker]))throw new Error('还有切分批次未完成，原布局保留');
  const ends=[...plan.staticEnds,...plan.batches.flatMap(batch=>plan.results[batch.marker].ends)].sort((a,b)=>a-b);
  return finishWordLayout(plan,ends);
}

// Both paths preserve word coverage and validate playable times.
function finishWordLayout(plan,proposed) {
  const ends=proposed;
  const failedCount=plan.localOnly?0:plan.batches.filter(batch=>plan.results[batch.marker].failed).length;
  const warningCount=plan.localOnly?0:plan.batches.filter(batch=>plan.results[batch.marker].warning).length;
  const stream=plan.localOnly?plan.stream:{...plan.stream,locked:plan.stream.requiredEnds};
  return {cues:assertAnalyzedLayout(reconstructWordSegments(stream,ends)),failedCount,warningCount,
    wordPlan:{key:fingerprint([plan.key,ends]),progress:{key:plan.key,results:plan.localOnly?{}:structuredClone(plan.results),localApplied:true},localOnly:Boolean(plan.localOnly),unresolvedCount:plan.localOnly?plan.regions.length:failedCount+warningCount,
      wordCount:plan.stream.words.length,discarded:plan.stream.discarded,failedCount,
      sourceRepaired:Boolean(plan.sourceRepaired),remainingLongCount:ends.filter((last,index)=>last-(ends[index-1]||0)>plan.threshold).length}};
}

