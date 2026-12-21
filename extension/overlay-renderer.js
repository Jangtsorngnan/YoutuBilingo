// Shared caption renderer for site adapters and local players.
(() => {
if (window.__vcOverlayRenderer) return;
function activeCue(cues, time, translations = null) {
  let low = 0;
  let high = cues.length - 1;
  let candidate = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (Number.isFinite(cues[mid].start) && cues[mid].start <= time) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  // Notes use their own timeline and must not replace a spoken caption.
  while (candidate >= 0 && (cues[candidate].isNote || translations && !String(cues[candidate].text ?? "").trim() && !translations[cues[candidate].id])) candidate--;
  const cue = candidate >= 0 ? cues[candidate] : null;
  if (cue && Number.isFinite(cue.end) && time < cue.end) return cue;
  return cue && Number.isFinite(cue.translationEnd) && time < cue.translationEnd ? {...cue,reservedOriginal:cue.text,text:"",wordSpans:undefined,inTranslationGap:true} : null;
}

function connectTranslationRanges(cues, ranges = {}) {
  const cache = connectTranslationRanges.cache ||= new WeakMap(), key = JSON.stringify(ranges);
  const saved = cache.get(cues); if (saved?.key === key) return saved.result;
  const positions = new Map(cues.map((cue, index) => [String(cue.id), index]));
  const result = cues.slice();
  for (const [first, last] of Object.entries(ranges)) {
    const start = positions.get(first), end = positions.get(String(last));
    if (start === undefined || end === undefined || end <= start) continue;
    const indices = [];
    for (let i = start; i <= end; i++) if (!result[i].isNote) indices.push(i);
    for (let n = 0; n + 1 < indices.length; n++) {
      const i = indices[n], cue = result[i], next = result[indices[n + 1]];
      if (next.start > cue.end) result[i] = {...cue,translationEnd:next.start};
    }
  }
  cache.set(cues,{key,result}); return result;
}

function noteDuration(text, style = {}) {
  const minimum = Math.min(15, Math.max(1, Number(style.noteSeconds) || 4));
  if (style.noteDurationMode === "fixed") return minimum;
  const words = String(text).replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, " ")
    .match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
  const characters = (String(text).match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || []).length;
  return Math.max(4, minimum, characters / 5 + words.length / 2.5);
}
function noteGroups(cues,notes={}) {
  const groups=[],byId=new Map();
  cues.forEach((cue,index)=>{
    if(!Number.isFinite(cue.start)||cue.start<0||!notes[cue.id])return;
    const current=new Set(),previous=byId.get(cues[index-1]?.id);
    for(const text of notes[cue.id].split(/\n+/u).map(line=>line.trim()).filter(Boolean)){
      const reference=text.match(/^\[\[?(\d+)\]\]?$/u);
      const matches=reference ? byId.get(Number(reference[1])) || [] :
        [...(previous || [])].filter(group=>group.lastIndex===index-1&&group.text===text);
      const selected=[...matches];
      if(!reference&&!selected.length){
        const group={id:cue.id,text,start:cue.start,firstIndex:index};groups.push(group);selected.push(group);
      }
      for(const group of selected){
        group.lastIndex=index;group.lastStart=cue.start;group.lastEnd=cue.end;current.add(group);
      }
    }
    byId.set(cue.id,current);
  });
  return groups;
}
function noteTimeline(cues, notes = {}, style = {}) {
  // Site adapters replace immutable note snapshots. Editors may mutate their drafts.
  const cache=noteTimeline.cache ||= new WeakMap();
  const key=Object.isFrozen(notes) ? notes : JSON.stringify(notes);
  const {noteSeconds,noteDurationMode,notePosition,noteWidth}=style;
  const saved=cache.get(cues);
  if(saved?.key===key && saved.noteSeconds===noteSeconds && saved.noteDurationMode===noteDurationMode &&
     saved.notePosition===notePosition && saved.noteWidth===noteWidth)return saved.items;
  const items = [...cues.filter(cue=>cue.isNote).map(cue=>({id:cue.id,start:cue.start,end:cue.end,text:cue.text})),...noteGroups(cues,notes).map(group=>({id:group.id,start:group.start,
    end:Math.max(group.lastStart+noteDuration(group.text,style),group.lastEnd),
    text:group.text,position:style.notePosition || "top-left",width:style.noteWidth || 42}))];
  const valid=items.filter(item=>item.end>item.start);cache.set(cues,{key,noteSeconds,noteDurationMode,notePosition,noteWidth,items:valid});return valid;
}
function visibleNote(cues, notes = {}, time, playbackRate = 1, style = {}) {
  if (style.noteEnabled === false || !Number.isFinite(time)) return null;
  const timeline=noteTimeline(cues,notes,{noteSeconds:style.noteSeconds,noteDurationMode:style.noteDurationMode});
  const cache=visibleNote.cache ||= new WeakMap();
  let index=cache.get(timeline);
  if(!index){
    // Sort a separate index. Export and simultaneous notes keep their original order.
    const order=timeline.map((_,i)=>i).sort((a,b)=>timeline[a].start-timeline[b].start);
    const latestEnd=new Float64Array(order.length);
    let max=-Infinity;
    for(let i=0;i<order.length;i++)latestEnd[i]=max=Math.max(max,timeline[order[i]].end);
    index={order,latestEnd};
    cache.set(timeline,index);
  }
  if(time>=index.from && time<index.until)return index.value;
  const {order,latestEnd}=index;
  let lo=0,hi=order.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(timeline[order[mid]].start<=time)lo=mid+1;
    else hi=mid;
  }
  let from=lo?timeline[order[lo-1]].start:-Infinity;
  let until=lo<order.length?timeline[order[lo]].start:Infinity;
  let end=-Infinity;
  let first, active;
  for(let i=lo-1;i>=0;i--){
    if(latestEnd[i]<=time){from=Math.max(from,latestEnd[i]);break;}
    const note=timeline[order[i]];
    if(note.end<=time){from=Math.max(from,note.end);continue;}
    until=Math.min(until,note.end);
    end=Math.max(end,note.end);
    if(first===undefined)first=order[i];
    else (active??=[first]).push(order[i]);
  }
  if(active)first=active.sort((a,b)=>a-b)[0];
  const note=timeline[first];
  const value=note?{id:note.id,text:active?active.map(i=>timeline[i].text).join('\n\n'):note.text,start:note.start,end}:null;
  index.from=from;
  index.until=until;
  index.value=value;
  return value;
}

// The picture is centered inside the stage. Exclude player letterboxing
// both when positioning the overlay and when choosing the ASS canvas.
function videoFrame(parent, video) {
  const rect = parent?.clientWidth && parent.clientHeight ? null : parent?.getBoundingClientRect?.();
  const w = rect?.width || parent?.clientWidth || 0, h = rect?.height || parent?.clientHeight || 0;
  video ??= parent?.querySelector?.("video");
  const aspect = video?.videoWidth / video?.videoHeight;
  const height = aspect > 0 && w && h ? Math.min(h, w / aspect) : h;
  const width = aspect > 0 && height ? Math.min(w, height * aspect) : w;
  return { width, height, x: w ? (1-width/w)*50 : 0, y: h ? (1-height/h)*50 : 0 };
}

function captionZoom(height, style = {}) {
  return style.scaleWithPlayer === false || !height ? 1 : height / 720;
}

function positionCaptions(host, style, x = 0, y = 0) {
  const width = Math.min(100, Math.max(40, Number(style.overlayWidth) || 88)) * (1-2*x/100);
  const position = Math.min(100, Math.max(0, Number(style.overlayPosition) || 0));
  host.style.width = width + "%";
  host.style.left = (100-width)/2 + "%";
  host.style.bottom = (y+position*(1-2*y/100)) + "%";
  host.style.transform = "translateY(" + position + "%)";
}

function renderNote(parent, text, style = {}, host = null, video) {
  if (!parent) { host?.remove(); return null; }
  if (!host && !text) return null;
  if (!host) {
    host = document.createElement("div");
    host.className = "vct-caption-note";
    host.style.cssText = "position:absolute;z-index:2147483647;pointer-events:none;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.4;padding:6px 9px;border-radius:5px;text-align:left;color:#fff;";
  }
  if (host.parentElement !== parent) parent.appendChild(host);
  const frame=videoFrame(parent,video);
  const zoom=captionZoom(frame.height,style);
  if (host.textContent === text && host.__vcStyle === style && host.__vcZoom === zoom && host.__vcX === frame.x && host.__vcY === frame.y) return host;
  host.__vcStyle=style; host.__vcX=frame.x; host.__vcY=frame.y;
  if (host.__vcZoom!==zoom) { host.style.zoom=String(zoom); host.__vcZoom=zoom; }
  if (host.textContent !== text) host.textContent = text || "";
  host.style.display = text && style.noteEnabled !== false ? "block" : "none";
  host.style.fontSize = `${Math.min(30,Math.max(12,Number(style.noteSize)||16))}px`;
  host.style.fontFamily = `"${style.fontFamily || "Arial"}", "Microsoft YaHei", sans-serif`;
  host.style.width = "max-content";
  host.style.maxWidth = `${Math.min(90,Math.max(20,Number(style.noteWidth)||42))*(1-2*frame.x/100)}%`;
  host.style.background = hexToRgba(style.backgroundColor || "#111827", Math.min(100,Math.max(0,Number(style.noteOpacity ?? 72)))/100);
  const position = style.notePosition || "top-left";
  const side = (frame.x + 2*(1-2*frame.x/100)) + "%";
  const edge = (frame.y + 3*(1-2*frame.y/100)) + "%";
  host.style.top = position.startsWith("bottom") ? "auto" : edge;
  host.style.bottom = position.startsWith("bottom") ? edge : "auto";
  host.style.left = position.endsWith("right") ? "auto" : side;
  host.style.right = position.endsWith("right") ? side : "auto";
  return host;
}

function applyStyle(host, originalLine, translationLine, style) {
  originalLine.style.pointerEvents = translationLine.style.pointerEvents = "auto";
  originalLine.style.userSelect = translationLine.style.userSelect = "text";
  originalLine.__vcPreferCommaBreaks=Boolean(style.originalCommaBreaks);
  const container = originalLine.parentElement || host;
  container.style.gap = `${Math.min(24, Math.max(0, Number(style.overlayLineGap ?? 0) || 0))}px`;
  originalLine.style.order = style.overlayOrder === "translation-first" ? "1" : "0";
  translationLine.style.order = style.overlayOrder === "translation-first" ? "0" : "1";
  host.__vcFit = null;
  const frame = videoFrame(host.parentElement);
  positionCaptions(host,style,frame.x,frame.y);
  const zoom = captionZoom(frame.height,style);
  if (host.__vcZoom !== zoom) {
    host.style.zoom = String(zoom);
    host.__vcZoom = originalLine.__vcZoom = translationLine.__vcZoom = zoom;
  }
  const background = style.backgroundColor || "#111827";
  const alpha = style.backgroundEnabled === false ? 0 : Math.min(100, Math.max(0, Number(style.backgroundOpacity) || 0)) / 100;
  const shadow = style.textShadow ? "0 1px 3px #000, 0 0 8px #000" : "none";
  const rgba = hexToRgba(background, alpha);
  for (const [line, size, color] of [
    [originalLine, style.originalSize, style.originalColor],
    [translationLine, style.translationSize, style.translationColor]
  ]) {
    line.style.fontFamily = `"${(line === translationLine && style.translationFont) || style.fontFamily || "Arial"}", "Microsoft YaHei", sans-serif`;
    const configuredSize=`${Math.min(48, Math.max(12, Number(size) || 22))}px`;
    if(line.__vcConfiguredSize!==configuredSize){line.style.fontSize=configuredSize;line.__vcConfiguredSize=configuredSize;}
    line.style.fontWeight = String(Math.min(800, Math.max(300, Number(style.overlayFontWeight) || 600)));
    line.style.color = color || "#fff";
    line.style.background = rgba;
    line.style.textShadow = shadow;
    line.style.webkitTextStroke = style.textOutline === false ? "0" : "0.09em black";
    line.style.paintOrder = "stroke fill";
    line.style.lineHeight = "1.1";
    line.style.padding = `${Math.min(30, Math.max(0, Number(style.backgroundPaddingY ?? 0) || 0))}px ${Math.min(60, Math.max(0, Number(style.backgroundPaddingX ?? 10) || 0))}px`;
    const scale = Math.min(100, Math.max(50, Number(style.overlayHorizontalScale) || 100)) / 100;
    line.style.transform = `scaleX(${scale})`;
    line.style.transformOrigin = "center";
    line.style.width = "max-content";
    line.style.boxSizing = "border-box";
    line.style.maxWidth = `${100 / scale}%`;
    layoutCaption(line);
  }
}

function hexToRgba(hex, alpha) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return `rgba(17, 24, 39, ${alpha})`;
  const number = Number.parseInt(match[1], 16);
  return `rgba(${number >> 16}, ${(number >> 8) & 255}, ${number & 255}, ${alpha})`;
}

function createKtvLine(line, text, cue, wordSpans, learning = false) {
  const timeline=window.__vcLearningMode.wordTimeline({...cue,text,wordSpans});
  let cursor=0;
  const nodes=timeline.map(word=>{
    const node=document.createElement('span');
    node.textContent=text.slice(cursor,word.index)+word.text;
    cursor=word.index+word.text.length;
    return {...word,node};
  });
  if(nodes.length&&cursor<text.length)nodes.at(-1).node.textContent+=text.slice(cursor);
  line.replaceChildren(...nodes.map(item=>item.node));
  line.__vcLayoutText=text;line.__vcLayoutNodes=nodes;line.__vcLayoutKey=null;
  layoutCaption(line);
  return {nodes,learning,lastActive:-2};
}

function paintKtv(line, time, style, { layout = true } = {}) {
  if (!line) return;
  if(layout && line.nodes[0]?.node.parentElement)layoutCaption(line.nodes[0].node.parentElement);
  if (line.learning) {
    for (const item of line.nodes) window.__vcLearningMode.paintWord(item.node, item.start, item.end, time, style);
    return;
  }
  let active = -1;
  for (const [index, item] of line.nodes.entries()) if (time >= item.start) active = index;
  if (active === line.lastActive) return;
  line.lastActive = active;
  for (const [index, item] of line.nodes.entries()) {
    item.node.style.color = index <= active
      ? style.ktvActiveColor || "#ffffff"
      : style.ktvInactiveColor || "#9ca3af";
  }
}

// Display line breaks never alter cue text, IDs or word timing. The same ranges
// are used by the live overlay and ASS export, including original text indices.
function captionBreakPenalty(left,right) {
  if (/^(?:mr|mrs|ms|mx|dr|prof|rev)\.?$/iu.test(left) && /^\p{L}/u.test(right)) return 30;
  if(/[,;:.!?，。？！；：]["'”’)\]]*$/u.test(left))return -.3;
  const a=left.toLowerCase().replace(/^[^a-z]+|[^a-z']+$/gu,''),b=right.toLowerCase().replace(/^[^a-z]+|[^a-z']+$/gu,'');
  if(/^[，。？！；：、)\]}]/u.test(right))return 20;
  if(/^(?:a|an|the|my|your|his|her|its|our|their|this|these|those|of|to|in|on|at|by|from|for|with|and|or|but|because|when|if)$/u.test(a))return 12;
  if(/'s$/u.test(a)||/^(?:am|is|are|was|were|be|been|being|have|has|had|can|could|will|would|shall|should|may|might|must|do|does|did|not|never|i|you|we|they|he|she|it|real|new|old|strange|different|very)$/u.test(a)||/n't$/u.test(a))return 12;
  if(/(?:ical|ous|ful|ive)$/u.test(a))return 8;
  if(/^\d+(?:[.,]\d+)*$/u.test(left)&&/^(?:years?|percent|million|billion|dollars?|months?|days?)$/u.test(b))return 12;
  if(/^[A-Z][a-z]/u.test(left)&&/^[A-Z][a-z]/u.test(right))return 8;
  if(/^(?:out|up|off|into)$/u.test(b)&&/^(?:figure|find|look|give|take|carry|put|set)$/u.test(a))return 12;
  if(/^(?:that|which|who)$/u.test(a))return 12;
  if(/^(?:with|to|from|in|into|out|up)$/u.test(b)&&/^(?:come|came|go|went|comes|goes)$/u.test(a))return 12;
  if(/^(?:and|or|but|because|when|if|although|while|with|without|from|for|in|on|at|to)$/u.test(b))return -.2;
  return 0;
}

function captionLineRanges(text,width,measure,preferCommaBreaks=false) {
  const result=[];let offset=0;
  for(const paragraph of String(text).split('\n')){
    const tokens=[...paragraph.matchAll(preferCommaBreaks?/[\p{Script=Han}]|[^\s\p{Script=Han},，]+(?:,(?=\d)\d+)*[,，]?|[,，]/gu:/[\p{Script=Han}]|[^\s\p{Script=Han}]+/gu)];
    if(preferCommaBreaks&&measure(paragraph)<=width){result.push({text:paragraph,index:offset});offset+=paragraph.length+1;continue;}
    if(!tokens.length){result.push({text:paragraph,index:offset});offset+=paragraph.length+1;continue;}
    const count=tokens.length,cost=Array(count+1).fill(Infinity),next=Array(count);cost[count]=0;
    for(let first=count-1;first>=0;first--)for(let last=first+1;last<=count;last++){
      const start=tokens[first].index,end=last<count?tokens[last].index:paragraph.length;
      const content=paragraph.slice(start,end).trimEnd(),size=measure(content);
      if(size>width&&last>first+1)break;
      const penalty=last<count&&preferCommaBreaks&&/[,，]$/u.test(tokens[last-1][0])&&size>=width*.4
        ? -1.2 : last<count?captionBreakPenalty(tokens[last-1][0],tokens[last][0]):0;
      const rank=1.5+Math.pow(Math.max(0,width-size)/Math.max(1,width),2)*.8+penalty+cost[last];
      if(rank<cost[first]){cost[first]=rank;next[first]=last;}
    }
    for(let first=0;first<count;){const last=next[first]||first+1,start=first?tokens[first].index:0,end=last<count?tokens[last].index:paragraph.length;result.push({text:paragraph.slice(start,end),index:offset+start});first=last;}
    offset+=paragraph.length+1;
  }
  return result;
}

function captionTextWidth(text,size,font,documentObject) {
  const canvas=documentObject?.createElement?.('canvas'),context=canvas?.getContext?.('2d');
  if(context){context.font=font;return context.measureText(text).width;}
  return [...text].reduce((sum,char)=>sum+(/\p{Script=Han}/u.test(char)?size:/\s/u.test(char)?size*.28:size*.55),0);
}

function layoutCaption(line) {
  if(!line||!line.__vcLayoutText)return;
  const computed=typeof getComputedStyle==='function'?getComputedStyle(line):line.style;
  const scale=Number(line.style.transform?.match(/scaleX\(([\d.]+)\)/u)?.[1])||1;
  const parentStyle=typeof getComputedStyle==='function'&&line.parentElement?getComputedStyle(line.parentElement):{};
  const width=((line.parentElement?.clientWidth||0)-(parseFloat(parentStyle.paddingLeft)||0)-(parseFloat(parentStyle.paddingRight)||0))/scale-(parseFloat(computed.paddingLeft)||0)-(parseFloat(computed.paddingRight)||0);
  if(width<=0)return;
  const size=parseFloat(computed.fontSize)||22,font=`${computed.fontWeight||600} ${size}px ${computed.fontFamily||'Arial'}`;
  const key=`${width}|${font}|${line.__vcLayoutText}|${line.__vcPreferCommaBreaks}`;if(key===line.__vcLayoutKey)return;
  line.__vcLayoutKey=key;
  const doc=line.ownerDocument||(typeof document==='object'?document:null);
  const canvas=doc?.createElement?.('canvas'),context=canvas?.getContext?.('2d');
  if(context)context.font=font;
  const measure=text=>context?context.measureText(text).width:captionTextWidth(text,size,font,null);
  const ranges=captionLineRanges(line.__vcLayoutText,width,measure,line.__vcPreferCommaBreaks),text=ranges.map(range=>range.text.trimEnd()).join('\n');
  if(line.__vcLayoutNodes){
    const breaks=ranges.slice(1).map(range=>range.index);let cursor=0;
    for(const item of line.__vcLayoutNodes){
      const end=item.index+item.text.length;let content='',part=cursor;
      for(const boundary of breaks)if(boundary>=cursor&&boundary<end){content+=line.__vcLayoutText.slice(part,boundary).trimEnd()+'\n';part=boundary;}
      item.node.textContent=content+line.__vcLayoutText.slice(part,end);cursor=end;
    }
    if(cursor<line.__vcLayoutText.length)line.__vcLayoutNodes.at(-1).node.textContent+=line.__vcLayoutText.slice(cursor);
  }else line.textContent=text;
  line.dataset && (line.dataset.captionLines=String(ranges.length));
}

function setCaptionText(line,text) {
  line.__vcLayoutText=String(text||'');line.__vcLayoutNodes=null;line.__vcLayoutKey=null;
  line.textContent=line.__vcLayoutText;layoutCaption(line);
}

// Adapt only the displayed sizes; the user's saved style remains untouched.
// Cache by content and available space so playback ticks do not force layout.
function fitCaptionOverlay(host,original,translated,style={},video) {
  const parent=host?.parentElement,height=parent?.clientHeight;
  if(!height||!original||!translated)return;
  const frame=videoFrame(parent,video);
  const zoom=captionZoom(frame.height,style);
  if (host.__vcX!==frame.x || host.__vcY!==frame.y) {
    positionCaptions(host,style,frame.x,frame.y);
    host.__vcX=frame.x; host.__vcY=frame.y;
  }
  if(host.__vcZoom!==zoom) {
    host.style.zoom=String(zoom);
    host.__vcZoom=original.__vcZoom=translated.__vcZoom=zoom;
  }
  const lines=[original,translated],sizes=[Number(style.originalSize)||22,Number(style.translationSize)||22];
  // applyStyle invalidates the fit. Playback ticks only need to compare
  // bounds and rendered text, without serializing the style or caption.
  const last=host.__vcFit;
  if(last && last.width===host.clientWidth && last.height===frame.height && last.zoom===zoom &&
     last.source===original.__vcLayoutText && last.target===translated.__vcLayoutText &&
     last.display===host.style.display && last.reserve===translated.style.minHeight &&
     last.sourceSize===sizes[0] && last.targetSize===sizes[1])return;
  host.__vcFit={width:host.clientWidth,height:frame.height,zoom,source:original.__vcLayoutText,
    target:translated.__vcLayoutText,display:host.style.display,reserve:translated.style.minHeight,
    sourceSize:sizes[0],targetSize:sizes[1]};
  for(const [index,line] of lines.entries()){line.style.fontSize=`${Math.min(48,Math.max(12,sizes[index]))}px`;layoutCaption(line);}
  // offsetHeight is in local layout units, unaffected by the sample's outer transform.
  const fits=()=> (host.offsetHeight ?? (host.getBoundingClientRect?.().height||0)/zoom) <= frame.height/zoom+.5;
  if(fits())return;
  const setScale=scale=>{for(const [index,line] of lines.entries()){line.style.fontSize=`${Math.max(12,Math.floor(Math.min(48,Math.max(12,sizes[index]))*scale))}px`;layoutCaption(line);}};
  let low=0,high=1;
  for(let attempt=0;attempt<6;attempt++){const middle=(low+high)/2;setScale(middle);if(fits())low=middle;else high=middle;}
  setScale(low);
}

function reserveTranslationSpace(line, fullText, shownText, reserve, fontSize) {
  line.style.minHeight = "0";
  line.style.visibility = "visible";
  if (reserve && fullText) {
    line.style.display = "block";
    setCaptionText(line,fullText);
    const measured = (line.getBoundingClientRect?.().height || 0) / (line.__vcZoom || 1);
    line.style.minHeight = `${Math.max(measured, (Number(fontSize) || 25) * 1.1)}px`;
    setCaptionText(line,shownText);
    line.style.visibility = shownText ? "visible" : "hidden";
  } else line.style.display = shownText ? "block" : "none";
}

window.__vcOverlayRenderer = { videoFrame, positionCaptions, captionZoom, noteDuration, noteGroups, noteTimeline, visibleNote, renderNote, activeCue, connectTranslationRanges, applyStyle, createKtvLine, paintKtv, reserveTranslationSpace, hexToRgba, captionBreakPenalty, captionLineRanges, captionTextWidth, layoutCaption, setCaptionText, fitCaptionOverlay };
})();
