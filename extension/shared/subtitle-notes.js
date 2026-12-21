// One grouped object per batch. Old JSONL rows use the same conversion.
export function decodeSubtitleRows(output) {
  const text=String(output??'');
  if(!/(?:^|\n)\s*(?:[\[{,]?\s*"(?:batch|translation|item|cut|fix|note|term|polish)"\s*:|\[\s*(?:\[\s*)?\d+\s*,|\[\s*\{)/u.test(text))return text;
  const lines=[];
  let area='',linkedThrough=0,lastNote;
  function emit(name,value){
    if(name!==area)lines.push(name+'：');
    area=name;
    lines.push(value);
  }
  const valid=n=>Number.isSafeInteger(n)&&n>0;
  function row(key,data){
    const [a,b,c,d]=data.map(v=>typeof v==='string'?v.replace(/[\r\n]+/gu,' '):v);
    if(key==='term'&&typeof a==='string'&&typeof b==='string'){emit('翻译参考',a+' => '+b);return;}
    if(!valid(a))return;
    if(key==='fix'){
      if(typeof b==='string'&&typeof c==='string')emit('修复','['+a+']'+b+' => '+c);
      return;
    }
    if(key==='cut'){
      if(valid(b)&&b>=a)lines.push(a+'-'+b);
      return;
    }
    if(key==='note'&&data.length===1){
      if(lastNote&&a===lastNote.end+1){
        emit('备注','['+a+']'+lastNote.text);
        lastNote.end=a;
      }
      return;
    }
    // A number alone continues the previous cue. Also accept older numeric links.
    if((key==='item'||key==='translation'||key==='polish')&&(data.length===1||(data.length===2&&valid(b)))){
      if(linkedThrough>0&&a===linkedThrough+1&&(data.length===1||b===linkedThrough)){
        emit(key==='polish'?'润色':'译文','['+a+']');
        linkedThrough=a;
      }
      return;
    }
    const single=typeof b==='string',last=single?a:b,value=single?b:c;
    if(!valid(last)||last<a||typeof value!=='string')return;
    const label='['+a+(a===last?'':'-'+last)+']';
    if(key==='note'){
      const note=single?c:d;
      if(typeof note==='string'){
        lastNote={end:last,text:'『'+value+'』'+note};
        emit('备注',label+lastNote.text);
      }
    }else if(key==='translation'||key==='item'||key==='polish'){
      emit(key==='polish'?'润色':'译文',label+value);
      if(value.trim()||(linkedThrough>0&&linkedThrough===a-1))linkedThrough=last;
    }
  }
  function group(key,data){
    if(!Array.isArray(data))return;
    if(!data.length){
      if(key==='polish')emit('润色','无');
      if(key==='note')emit('备注','无');
      if(key==='fix')emit('修复','无');
    }else if(data.some(Array.isArray)){
      for(const entry of data)if(Array.isArray(entry))row(key,entry);
    }else row(key,data);
  }
  function record(item){
    if(!item||typeof item!=='object')return;
    if(Array.isArray(item)){
      if(item[0]&&typeof item[0]==='object'&&!Array.isArray(item[0]))item.forEach(record);
      else group('translation',item);
      return;
    }
    if(typeof item.batch==='string'&&/^VC[TS]-[\da-f]{8}-B\d+(?:of\d+)?$/iu.test(item.batch)){
      area='';linkedThrough=0;lastNote=undefined;
      lines.push(/^VCT-/iu.test(item.batch)?'批次标识: '+item.batch:item.batch);
    }
    // Keep references last even when the model changes field order.
    for(const key of ['translation','item','polish','fix','note','cut','term'])group(key,item[key]);
  }
  const clean=text.replace(/^[ \t]*(?:\x60{3}|~~~)[^\n]*$/gmu,'').replace(/\\+[ \t]*$/gmu,'').trim();
  let parsed;
  try{parsed=JSON.parse(clean);}catch{/* JSONL, mixed text or incomplete reply */}
  if(parsed!==undefined){record(parsed);return lines.length?lines.join('\n'):text;}

  // JSONL and truncated objects: read complete tuples, even when several share a line.
  const tokens=/"batch"\s*:\s*"([^"]+)"|"(translation|item|cut|fix|note|term|polish)"\s*:\s*|\[(?:[^\[\]"\\]|"(?:[^"\\]|\\.)*")*\]|\}/gu;
  let active='';
  for(const raw of clean.split(/\r?\n/u)){
    const line=raw.trim().replace(/,$/u,'').trim();
    if(!line||line==='['||line==='{')continue;
    if(line===']'){active='';continue;}
    if(line.startsWith('{')){
      active='';
      try{record(JSON.parse(line));continue;}catch{/* Continue with partial JSON. */}
    }
    if(!active&&!/^(?:[\[{]\s*(?:[{\["]|\d+\s*,|$)|"(?:batch|translation|item|cut|fix|note|term|polish)"\s*:)/u.test(line)){
      area='';lines.push(raw);continue;
    }
    for(const [token,batch,key] of line.matchAll(tokens)){
      if(batch){record({batch});active='';continue;}
      if(key){active=key;continue;}
      if(token==='}'){active='';continue;}
      try{group(active||'translation',JSON.parse(token.replace(/^\[\s*(\d+)\s*,\s*\]$/u,'[$1]')));}catch{/* Skip only the damaged row. */}
    }
  }
  return lines.join('\n');
}

function normalizeCopiedLineBreaks(output) {
  output=decodeSubtitleRows(output);
  const text=String(output ?? "").replace(/\r\n?/gu,"\n");
  // Chat copy can contain Markdown hard-break slashes on every line.
  return /(?:^|\n)[ \t]*["“”`#>*_]*(?:(?:批次标识\s*[:：]\s*)?VCT-[0-9a-f]{8}-B\d+of\d+|(?:译文|翻译|润色|修复|备注|文化备注|翻译参考|译法参考|术语参考)\s*[:：])(?:\*\*|__)?\s*\\+[ \t]*$/imu.test(text)
    ? text.replace(/\\+[ \t]*$/gmu,"") : text;
}

export function splitTranslationReferences(output) {
  const text = normalizeCopiedLineBreaks(output);
  const body = [], references = [], unrecognized = [];
  let inReferences = false;
  const addReference = line => {
    const value = line.trim().replace(/^(?:[-*][ \t]+|\d+[.、][ \t]*)/u, "").replace(/^`|`$/gu, "");
    if (!value || /^(?:无|暂无|none|nil|null|（无）|\(无\))[。.!！]?$/iu.test(value)) return;
    const parts = /^(.*?)\s*(?:=>|->|→)\s*(.*?)$/u.exec(value);
    if (!parts || !parts[1].trim() || !parts[2].trim()) { unrecognized.push(value); return; }
    references.push([parts[1].trim(), parts[2].trim()]);
  };
  for (const line of text.split("\n")) {
    const heading = /^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*|__|【|\[)?(?:翻译参考(?:建议)?|译法参考|术语参考)(?:\*\*|__|】|\]|[:：])*\s*[:：]?[ \t]*(.*)$/iu.exec(line);
    if (heading) {
      inReferences = true;
      const inline = heading[1].replace(/^[\s*`_]+|[\s*`_]+$/gu, "");
      if (inline) addReference(inline);
      continue;
    }
    if (/^[ \t]*(?:(?:#{1,6}[ \t]*)?(?:\*\*|__|【|\[)?(?:批次标识|译文|原文|原文修复|修错词|修复|文化备注|备注|润色)(?:\*\*|__|】|\])?\s*[:：]?|[-*~—─_]{3,})/iu.test(line)) inReferences = false;
    if (!inReferences) { body.push(line); continue; }
    for(const entry of line.split(/[;；、](?=\s*[^;；、\n]+?\s*(?:=>|->|→))/u)) addReference(entry);
  }
  return { body: body.join("\n").trim(), references, unrecognized };
}

export function mergeTranslationReferences(existing, incoming = [], extraUnrecognized = []) {
  const entries = new Map();
  const saved = splitTranslationReferences(`翻译参考:\n${existing || "无"}`);
  for (const [source, target] of [...saved.references, ...incoming]) {
    const key = JSON.stringify([source.toLocaleLowerCase(), target]);
    if (!entries.has(key)) entries.set(key, `${source} => ${target}`);
  }
  return [...entries.values(), ...new Set([...saved.unrecognized,...extraUnrecognized])].join("\n");
}

export function translationReferenceConflicts(existing, incoming = []) {
  const saved = new Map();
  for (const [source, target] of splitTranslationReferences(`翻译参考:\n${existing || "无"}`).references) {
    const key = source.toLocaleLowerCase();
    if (!saved.has(key)) saved.set(key, new Set());
    saved.get(key).add(target);
  }
  return incoming.filter(([source, target]) => saved.has(source.toLocaleLowerCase()) && !saved.get(source.toLocaleLowerCase()).has(target));
}

export function translationReferencesForCues(references, cues, positions, source=position=>cues[position]?.text||"") {
  if (!references || !positions?.length) return "";
  const normalize = text => String(text).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
  const sourceText = positions.map(source).join(" ").toLocaleLowerCase();
  const batchText = ` ${normalize(sourceText)} `;
  const matches=splitTranslationReferences(`翻译参考:\n${references}`).references
    .filter(([source]) => /[^\p{L}\p{N}\s]/u.test(source)
      ? sourceText.includes(source.toLocaleLowerCase()) : batchText.includes(` ${normalize(source)} `))
    .map(([source, target]) => `${source} => ${target}`);
  return [...new Set(matches)].join("\n");
}

// Tolerate presentation added by chat UIs, without changing subtitle numbering.
export function normalizeManualReply(output) {
  return normalizeCopiedLineBreaks(output)
    .replace(/\\[ \t]*(?=(?:批次标识|\d+)\s*[:：])/gu, "\n")
    .split("\n").map(line => {
      if(/^\s*(?:```[^`]*|[-*~—─_]{3,})\s*$/u.test(line))return "";
      const plain = line.replace(/\\[ \t]*$/u, "").replace(/^\s*(?:>\s*|[-+*]\s+|#{1,6}\s+)*/u, "");
      let unwrapped = plain;
      for (const wrap of ["**", "__"]) {
        if (unwrapped.startsWith(wrap) && unwrapped.endsWith(wrap) && unwrapped.length > 4) unwrapped = unwrapped.slice(2, -2);
      }
      const title=/^(?:\*\*|__|【|\[)?(原文修复|修错词|修复|文化备注|原文|译文|翻译|润色|备注|翻译参考|译法参考|术语参考|original|source|translations?|polish(?:ed)?|repairs?|notes?)(?:\*\*|__|】|\])?\s*(?:[:：](?:\*\*|__)?[ \t]*|(?=$|\[\d))/iu.exec(unwrapped);
      if(title){
        const name=/^(?:original|source)$/iu.test(title[1])?'原文':/^(?:translation|translations|翻译)$/iu.test(title[1])?'译文':/^polish/iu.test(title[1])?'润色':/^(?:repairs?|原文修复|修错词)$/iu.test(title[1])?'修复':/^(?:notes?|文化备注)$/iu.test(title[1])?'备注':/^(?:翻译参考|译法参考|术语参考)$/iu.test(title[1])?'翻译参考':title[1];
        unwrapped=name+'：'+unwrapped.slice(title[0].length);
      }
      unwrapped = unwrapped.replace(/^(?:\*\*|__|【|\[)?批次标识(?:\*\*|__|】|\])?\s*[:：]?\s*(VCT-[0-9a-f]{8}-B\d+of\d+)\b/iu, "批次标识: $1")
        .replace(/^(\*\*|__)(批次标识\s*[:：]\s*VCT-[0-9a-f]{8}-B\d+of\d+|\d+\s*[:：.、)）-])\1/iu, "$2")
        .replace(/^(\*\*|__)(\d+)\1(\s*[:：.、)）-])/u, "$2$3")
        .replace(/(\*\*|__)(\[\[?\d+(?:\s*[-–—~～−至]\s*\d+)?\]?\])\1/gu,"$2")
        .replace(/`([^`]*)`/gu, "$1");
      const numbered = /^(\d+\s*[:：.、)）-]\s*)([^]*)$/u.exec(unwrapped);
      if (numbered) {
        let body = numbered[2];
        for (const wrap of ["**", "__"]) if (body.startsWith(wrap) && body.endsWith(wrap) && body.length > 4) body = body.slice(2, -2);
        unwrapped = numbered[1] + body;
      }
      if (/^VCT-[0-9a-f]{8}-B\d+of\d+\b/iu.test(unwrapped))
        return unwrapped.replace(/^(VCT-[0-9a-f]{8}-B\d+of\d+)\b/iu, "批次标识: $1");
      return /^(?:(?:原文|译文|润色|修复|备注|批次标识)\s*[:：]|\[\[?\d|\d+\s*[:：.、)）-])/u.test(unwrapped)
        ? unwrapped.replace(/^(\d+)\s*[.、)）-]\s*/u, "$1: ") : line;
    }).join("\n").trim();
}

export function hasNoteReply(output) {
  return /\/\*|\*\/|(?:^|\n)[^\n]*\/\/\/[^\n]*\/\/\//u.test(String(output));
}


export function splitNoteField(value) {
  const text = String(value);
  if (text.includes("/*") || text.includes("*/")) {
    const match = /^(.*?)\s*\/\*([^]*?)\*\/\s*$/u.exec(text);
    if (!match || /\/\*|\*\//u.test(match[2])) throw new Error("备注格式不完整；旧格式的 /* 与 */ 必须配对");
    return { body: match[1].trim(), hasNote: true, note: match[2].trim() };
  }
  const fields = text.split("///");
  if (fields.length < 3) return { body: text, hasNote: false };
  if (fields.length !== 3) throw new Error("备注格式应为 编号: 译文 /// 原文 /// 备注；字段内不要写 ///");
  return { body: `${fields[0].trim()} /// ${fields[1].trim()}`.trim(), hasNote: true, note: fields[2].trim() };
}

export function validateNoteNumbers(output, count) {
  if (!hasNoteReply(output)) return;
  for (const match of String(output).matchAll(/^\s*(\d+)\s*[:：]\s*(.*)$/gmu)) {
    const number = Number(match[1]);
    if (number < 1 || number > count) throw new Error("备注编号越界；未导入");
    splitNoteField(match[2]);
  }
}

export function updateSubtitleNotes(existing, incoming = new Map()) {
  const notes = { ...existing };
  let added = 0, changed = 0, unchanged = 0;
  for (const [id, text] of incoming) {
    if (!text) continue; // Omitted/empty notes never erase an existing note.
    if (!Object.hasOwn(notes, id)) added++;
    else if (notes[id] !== text) changed++;
    else unchanged++;
    notes[id] = text;
  }
  return { notes, summary: `备注新增 ${added} 条、修改 ${changed} 条、未变 ${unchanged} 条` };
}

// Read older replies that placed repair entries in the notes section.
export function extractInlineRepairs(notes, cues, existing = {}) {
  const sources=new Map(cues.map(cue=>[cue.id,cue.text]));
  const corrections=new Map(),unmatched=[];
  for(const [id,note] of notes){
    const kept=[];let text=existing[id]??sources.get(id);
    for(const line of note.split('\n')){
      const match=/^\s*\[修复\]\s*(.*?)\s*(?:=>|->|→)\s*(.*?)\s*$/u.exec(line);
      if(!match){kept.push(line);continue;}
      const source=match[1].trim();
      const pattern=source.split(/\s+/u).map(part=>part.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&')).join('\\s+');
      const found=source&&typeof text==='string'?new RegExp(pattern,'iu').exec(text):null;
      if(!found&&match[2]&&typeof text==='string'&&text.includes(match[2]))continue;
      if(!found){unmatched.push({id,text:line});continue;}
      text=text.slice(0,found.index)+match[2]+text.slice(found.index+found[0].length);
      corrections.set(id,text===sources.get(id)?null:text);
    }
    if(kept.length)notes.set(id,kept.join('\n'));else notes.delete(id);
  }
  return {corrections,unmatched};
}
