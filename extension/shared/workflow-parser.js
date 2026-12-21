import { cleanText, parseNumberedTranslation } from "./captions.js";
import { splitNoteField, validateNoteNumbers, normalizeManualReply } from "./subtitle-notes.js";

export function normalizeArticleTranslation(text) {
  return text.replace(/https?:\/\/\S+|www\.\S+|\b(?:[A-Za-z]\.){2,}|\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|etc)\.|[。.]/giu,
    (match, offset, full) => match.length > 1 || match === "." && /\d/u.test(full[offset - 1] || "") && /\d/u.test(full[offset + 1] || "") ? match : " ")
    .replace(/[ \t]{2,}/gu, " ").trim();
}

function repairMatchesSourceScript(source, repaired) {
  const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  if (eastAsian.test(source)) return eastAsian.test(repaired);
  if (/[A-Za-z]/u.test(source)) return /[A-Za-z]/u.test(repaired) && !eastAsian.test(repaired);
  return /\p{L}/u.test(repaired);
}

// Resolve unnumbered edits only within the batch that supplied them.
function collectRepairs(text,cues,positions,entries,unmatched) {
  const batch=positions.map(pos=>cues[pos]);
  let index;
  function wordTarget(source){
    if(!index){
      index=new Map();
      for(const cue of batch){
        for(const match of cue.text.matchAll(/[\p{Script=Latin}\d_]+/gu)){
          const key=match[0].toLowerCase();
          index.set(key,index.has(key)?null:cue);
        }
      }
    }
    const key=source.toLowerCase(),cue=index.get(key);
    if(!cue)return [];
    const text=cue.text.toLowerCase();
    return text.indexOf(key)===text.lastIndexOf(key)?[cue]:[];
  }
  for(const raw of text.split(/[;；\r\n]+|(?=\[\d+(?:\s*[-–—~～−至]\s*\d+)?\])/u)){
    const line=raw.trim().replace(/^[-*•]\s+/u,'').replace(/^\[修复\]\s*/u,'');
    if(!line || /^(?:无|无修改|无需修改|none)[。.]?$/iu.test(line))continue;
    const marker=/^\[(\d+)(?:\s*[-–—~～−至]\s*(\d+))?\]\s*[:：]?\s*/u.exec(line);
    const edit=line.slice(marker?.[0].length??0).trim().replace(/。$/u,'');
    const source=edit.match(/^(.+?)\s*(?:=>|->|→)/u)?.[1].trim();
    let targets=[];
    if(source && marker){
      const first=Number(marker[1]),last=Number(marker[2]??marker[1]);
      if(first>=1 && last>=first && last<=batch.length)targets=batch.slice(first-1,last);
    }else if(source&&/^[a-z0-9_]+$/iu.test(source)){
      targets=wordTarget(source);
    }else if(source){
      const literal=source.replace(/[.*+?^$()|[\]\\{}]/gu,'\\$&').replace(/\s+/gu,'\\s+');
      const token=new RegExp('(?<![\\p{Script=Latin}\\d_])'+literal+'(?![\\p{Script=Latin}\\d_])','iu');
      targets=batch.filter(cue=>token.test(cue.text));
      // The replacement step uses the first literal match. Avoid editing a word fragment.
      if(targets.length!==1 || token.exec(targets[0].text).index!==new RegExp(literal,'iu').exec(targets[0].text).index)targets=[];
    }
    if(!targets.length)unmatched.push({text:line});
    for(const {id} of targets){
      if(!entries.has(id))entries.set(id,[]);
      entries.get(id).push(edit);
    }
  }
}

// Read article-style polishing independently of punctuation and line breaks.
export function parseArticleTranslation(cues, positions, output) {
  // Normalize older numeric markers at the boundary; all internal parsing uses [].
  output=output.replace(/^[ \t]*\[\d+\s*[-–—~～−至]\s*\d+\][ \t]*(?:\r?\n)?[ \t]*(?=\[\[\d)/gmu,'')
    .replace(/\[\[(\d+(?:\s*[-–—~～−至]\s*\d+)?)\]\]/gu,'[$1]');
  if(/(?:^|\n)[ \t]*(?:[#*`_ \t]*【?)?(?:原文|译文|润色|修复|备注)/u.test(output))output=output.replace(/(^|\n)[ \t]*(\d+)\s*[:：.、)）][ \t]*/gu,'$1[$2]');
  if (!/\[\d+(?:\s*[-–—~～−至]\s*\d+)?\]/u.test(output) && !/(?:^|\n)\s*(?:修复|备注|润色)\s*[:：]/u.test(output)) return null;
  const body = output.replace(/批次标识\s*[:：]\s*VCT-[0-9a-f]{8}-B\d+of\d+/giu, "").trim();
  const headers = [...body.matchAll(/(?:^|\n)[ \t]*(?:[#*`_ \t]*【?)?(原文|译文|润色|修复|备注|翻译参考|译法参考|术语参考)(?:】|\*\*|__)?\s*(?:[:：]|(?=\[|\n|$))/gu)];
  const sections = headers.length ? headers.map((header, index) => ({name:header[1],
    text:body.slice(header.index + header[0].length, headers[index + 1]?.index ?? body.length)})) : [{name:"译文",text:body}];
  const preamble=headers.length?body.slice(0,headers[0].index):body;
  const firstNumber=preamble.search(/(?:^|\n)[ \t]*(?=\[\d+(?:\s*[-–—~～−至]\s*\d+)?\])/u);
  if(headers.length&&firstNumber>=0&&!headers.some(header=>header[1]==='译文'||header[1]==='润色'||header[1]==='原文'))
    sections.unshift({name:'译文',text:preamble.slice(firstNumber).trim()});
  if(!headers.length&&firstNumber>=0)sections[0].text=body.slice(firstNumber).trim();
  const mapped = new Map(), translationRanges = new Map(), rawMergedTranslations = new Map(), implicitMergeLimits = new Map(), mergedBlankIds = new Set(), standaloneBlankIds = new Set(), corrections = new Map(), repairEntries = new Map(), unmatchedRepairs = [], notes = new Map(), rejectedCorrections = [], originalIds = new Set();
  const areas = new Set();
  const grouped=new Map();
  const emptyNote=section=>section.name==='备注'&&/^(?:|无|暂无|无备注|本批无备注|本批无文化备注|无文化备注|无特别备注|没有备注|none|no notes|nil|null|（无）|\(无\))[。.!！]?$/iu.test(section.text.trim());
  const emptyRepair=section=>section.name==='修复'&&/^(?:|无|暂无|无修复|无需修复|无修改|无需修改|none|no changes|（无）|\(无\))[。.!！]?$/iu.test(section.text.trim());
  const emptyPolish=section=>section.name==='润色'&&/^(?:无|无修改|无需修改|none|no changes)[。.!！]?$/iu.test(section.text.trim());
  for(const section of sections){
    if(!/^(?:翻译参考|译法参考|术语参考)$/u.test(section.name))areas.add(section.name);
    const key=section.name==='译文'||section.name==='润色'?'字幕正文':section.name;
    if(grouped.has(key)){
      if(emptyNote(section)||emptyRepair(section)||emptyPolish(section))continue;
      if(emptyNote(grouped.get(key))||emptyRepair(grouped.get(key))||emptyPolish(grouped.get(key)))grouped.set(key,{...section});
      else grouped.get(key).text+='\n'+section.text;
      if(section.name==='译文')grouped.get(key).name='译文';
    }
    else grouped.set(key,{...section});
  }
  for (const section of grouped.values()) {
    if (/^(?:翻译参考|译法参考|术语参考)$/u.test(section.name)) continue;
    if(section.name==="修复"){
      if(!emptyRepair(section))collectRepairs(section.text,cues,positions,repairEntries,unmatchedRepairs);
      continue;
    }
    const markers = [...section.text.matchAll(/\[(\d+)(?:\s*[-–—~～−至]\s*(\d+))?\]/gu)];
    if(section.name==="备注")for(let i=1;i<markers.length;i++){
      const previousMarker=markers[i-1],reference=markers[i];
      if(previousMarker[2]===undefined&&reference[2]===undefined&&
        (Number(reference[1])<Number(previousMarker[1])||!markers[i+1]||/[\r\n]/u.test(section.text.slice(reference.index+reference[0].length,markers[i+1]?.index??section.text.length)))&&
        !section.text.slice(previousMarker.index+previousMarker[0].length,reference.index).trim()&&
        !section.text.slice(reference.index+reference[0].length,markers[i+1]?.index??section.text.length).trim())
        markers.splice(i,1);
    }
    if (!markers.length && (emptyNote(section)||emptyRepair(section))) continue;
    if(!markers.length&&emptyPolish(section))continue;
    if (!markers.length) throw new Error("未识别到字幕编号；回复已保留，请检查编号写法");
    const translationEntries = [];
    for (let index = 0; index < markers.length; index++) {
      const marker = markers[index], number = Number(marker[1]);
      const lastNumber=marker[2]===undefined?number:Number(marker[2]);
      if(section.name==="原文"&&marker[2]!==undefined)throw new Error("原文编号不能合并，未导入");
      if (number < 1 || lastNumber < number || lastNumber > positions.length) throw new Error(`${section.name}编号越界，未导入`);
      if(section.name!=="备注"&&marker[2]!==undefined&&
        positions.slice(number-1,lastNumber).some((position,offset)=>position!==positions[number-1]+offset))
        throw new Error("合并译文的编号在原字幕中不连续，未导入");
      const cue = cues[positions[number - 1]];
      if(section.name === "原文") originalIds.add(cue.id);
      const field = section.text.slice(marker.index + marker[0].length, markers[index + 1]?.index ?? section.text.length);
      const raw = field.replace(/(?:\s*(?:---|___|\*\*\*|——|───)\s*)+$/gu, "").trim();
      let text = raw.replace(/\s*\r?\n\s*/gu, " ");
      if(section.name==='备注'&&!text){
        let last=index;
        while(last+1<markers.length&&Number(markers[last+1][1])>Number(markers[last][2]??markers[last][1])&&
          !section.text.slice(markers[last].index+markers[last][0].length,markers[last+1].index).trim())last++;
        if(last>index)text=section.text.slice(markers[last].index+markers[last][0].length,markers[last+1]?.index??section.text.length).replace(/\s*\r?\n\s*/gu,' ').trim();
      }
      if (section.name === "译文" || section.name === "润色") {
        const empty = !text;
        text = normalizeArticleTranslation(text);
        for(let n=number;n<=lastNumber;n++)mapped.set(cues[positions[n-1]].id,n===number?text:"");
        translationEntries.push({number,lastNumber,empty,bare:!field.trim(),raw,index});
      } else if (section.name === "备注") {
        if(text) {
          const reference=text.match(/^\[(\d+)\]$/u);
          if(reference){
            const target=Number(reference[1]);
            if(target<1||target>=number)throw new Error("备注引用必须指向本批前面的字幕编号，未导入");
            text=`[${cues[positions[target-1]].id}]`;
          }
          for(let n=number;n<=lastNumber;n++){
            const id=cues[positions[n-1]].id,existing=notes.get(id);
            if (!existing) notes.set(id,text);
            else if (!existing.split("\n").includes(text)) notes.set(id,`${existing}\n${text}`);
          }
        }
      } else if (text) {
        if (!repairMatchesSourceScript(cue.text, text)) rejectedCorrections.push(cue.id);
        else corrections.set(cue.id, text === cue.text ? null : text);
      }
    }
    // Later entries replace earlier ones, including overlapping merged ranges.
    const latest = new Map(), overlaps = new Set();
    for (const entry of translationEntries) for (let n=entry.number;n<=entry.lastNumber;n++) {
      if(latest.has(n))overlaps.add(n);
      latest.set(n,entry);
    }
    let owner, previous;
    for(const [number,entry] of [...latest].sort((a,b)=>a[0]-b[0])){
      const id=cues[positions[number-1]].id;
      const adjacent=previous&&number===previous.number+1&&positions[number-1]===positions[previous.number-1]+1;
      const empty=number!==entry.number||entry.empty;
      if(!empty)owner=mapped.get(id)?id:undefined;
      else if(!adjacent || (number!==entry.number && previous.entry!==entry))owner=undefined;
      if(empty&&owner!==undefined)translationRanges.set(owner,id);
      if(empty&&(number!==entry.number||owner!==undefined))mergedBlankIds.add(id);
      if(entry.empty)standaloneBlankIds.add(id);
      previous={number,entry};
    }
    if(section.name==="译文"&&!areas.has("润色")){
      const numbersById=new Map(positions.map((pos,index)=>[cues[pos].id,index+1]));
      for(const [head,end] of translationRanges){
        const first=numbersById.get(head),last=numbersById.get(end),entry=latest.get(first);
        if(!entry||!last||entry.empty)continue;
        const members=Array.from({length:last-first+1},(_,i)=>latest.get(first+i));
        if(members.some(item=>!item))continue;
        const overlapping=members.some((_,i)=>overlaps.has(first+i));
        if(entry.lastNumber>first){
          if(overlapping)continue;
          const span=entry.lastNumber-first;
          if(span<members.length&&members.slice(0,span+1).every(item=>item===entry)){
            if(entry.lastNumber<last)implicitMergeLimits.set(head,cues[positions[entry.lastNumber-1]].id);
            if(span<=5)rawMergedTranslations.set(head,entry.raw);
          }
          continue;
        }
        let through=first;
        for(let i=1;i<members.length;i++){
          const previous=markers[members[i-1].index], following=markers[members[i].index];
          const separating=section.text.slice(previous.index+previous[0].length,following.index);
          if(!members[i].empty||members[i].number!==members[i].lastNumber||!members[i].bare||
            members[i].index!==members[i-1].index+1||!/^([^\r\n]*)\r?\n[ \t]*$/u.test(separating))break;
          through++;
        }
        if(through<last)implicitMergeLimits.set(head,cues[positions[through-1]].id);
        if(!overlapping&&through>first&&through-first<=5)rawMergedTranslations.set(head,entry.raw);
      }
    }
  }
  return {mapped,translationRanges,rawMergedTranslations,implicitMergeLimits,mergedBlankIds,standaloneBlankIds,corrections,repairEntries,unmatchedRepairs,notes,rejectedCorrections,originalIds,areas,article:true,
    missingPositions:positions.filter(position => !mapped.has(cues[position].id))};
}

export function parseTranslationResponse(cues,positions,output){
  output=normalizeManualReply(output);
  return parseArticleTranslation(cues,positions,output) ?? parseBatchTranslation(cues,positions,output,{allowEmpty:true});
}

export function parseBatchTranslation(cues, positions, output, { allowEmpty = false } = {}) {
  output = normalizeManualReply(output);
  validateNoteNumbers(output, positions.length);
  const parsed = parseNumberedTranslation(output, positions.length);
  const mapped = new Map();
  const corrections = new Map();
  const notes = new Map();
  const rejectedCorrections = [];
  const missingPositions = [];
  positions.forEach((position, index) => {
    const value = parsed.get(index + 1);
    if (!value) { missingPositions.push(position); return; }
    const field = splitNoteField(value);
    const id = cues[position].id;
    if (field.hasNote) notes.set(id, field.note);
    if (field.hasNote && !field.body) { missingPositions.push(position); return; }
    const parts = field.body.match(/^(.*?)\s*\/\/\/\s*(.*)$/u);
    const translation = cleanText(parts ? parts[1] : field.body);
    if (!translation && !(allowEmpty && parts) && !field.hasNote) { missingPositions.push(position); return; }
    // A source-only repair must not erase an existing translation. A bare
    // "number: ///" still represents an intentionally empty translation.
    if (translation || (!field.hasNote && !parts?.[2]?.trim())) mapped.set(id, translation);
    else missingPositions.push(position);
    if (!parts) return; // Older translation-only replies leave any saved correction intact.
    const repaired = cleanText(parts[2]);
    if (!repaired) return; // An empty repair field also leaves any saved correction intact.
    if (!repairMatchesSourceScript(cues[position].text, repaired)) {
      rejectedCorrections.push(id);
      return;
    }
    corrections.set(id, repaired === cues[position].text ? null : repaired);
  });
  return { mapped, corrections, notes, rejectedCorrections, missingPositions };
}

