// Keep a stable script resolution for proportional subtitles, independent of preview size.
function assTime(seconds) {
  const cs = Math.max(0, Math.round(seconds * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2,"0")}:${String(Math.floor(cs / 100) % 60).padStart(2,"0")}.${String(cs % 100).padStart(2,"0")}`;
}
function assColor(hex, opacity = 100) {
  const value = /^#[0-9a-f]{6}$/iu.test(hex) ? hex.slice(1) : "ffffff";
  return `&H${Math.round(255 * (1 - opacity / 100)).toString(16).padStart(2,"0")}${value.slice(4,6)}${value.slice(2,4)}${value.slice(0,2)}`.toUpperCase();
}
function assText(text) {
  // Literal braces/backslashes must not become executable override tags.
  return String(text).replace(/\\/gu,"＼").replace(/\{/gu,"｛").replace(/\}/gu,"｝").replace(/\r?\n/gu,"\\N").replace(/ /gu,"\\h");
}
export function assTextMeasurer(style, documentObject) {
  const context = documentObject?.createElement("canvas")?.getContext?.("2d");
  const measure = (text,size) => {
    if (context) { context.font = `${style.overlayFontWeight || 600} ${size}px "${style.fontFamily || "Arial"}", "Microsoft YaHei", sans-serif`; return context.measureText(text).width; }
    return [...text].reduce((sum,char) => sum + (/\p{Script=Han}/u.test(char) ? size : /\s/u.test(char) ? size * .28 : size * .55),0);
  };
  // ASS sizes the font's ascent + descent. CSS line-height:normal also
  // includes line gap, which would enlarge the glyphs a second time.
  if (context) {
    context.font = (style.overlayFontWeight || 600) + ' 1000px "' + (style.fontFamily || 'Arial') + '", "Microsoft YaHei", sans-serif';
    const metrics = context.measureText("Mg");
    const ratio = (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent) / 1000 || 1;
    measure.assFontSize = size => Math.round(size * ratio * 100) / 100;
  }
  if (style.translationFont && style.translationFont !== style.fontFamily) {
    measure.translation = assTextMeasurer({...style,fontFamily:style.translationFont},documentObject);
  }
  return measure;
}
function assWrap(text,size,width,measure) {
  const lines = []; let current = "", index = 0, start = 0;
  for (const token of String(text).match(/\n|[^\S\n]+|[\p{Script=Han}]|[^\s\p{Script=Han}]+/gu) || []) {
    if (token === "\n") { lines.push({text:current,index:start}); current="";start=++index;continue; }
    if (current.trim() && measure(current + token,size)>width) { lines.push({text:current,index:start});current="";start=index; }
    for (const char of token) {
      if (current && measure(current+char,size)>width) {lines.push({text:current,index:start});current="";start=index;}
      current+=char;index+=char.length;
    }
  }
  if (current || !lines.length) lines.push({text:current,index:start});
  return lines;
}
function assKaraoke(line,cue,start,end,learning) {
  const timeline = learning.wordTimeline(cue), chunks=[]; let cursor=line.index;
  const limit=line.index+line.text.length;
  for (const word of timeline) {
    const from=Math.max(cursor,word.index), to=Math.min(limit,word.index+word.text.length);
    if (to<=from) continue;
    const next={at:Math.max(start,word.start),text:cue.text.slice(cursor,to)};
    chunks.push(next);cursor=to;
  }
  if (!chunks.length) return assText(line.text);
  if (cursor<limit) chunks.at(-1).text+=cue.text.slice(cursor,limit);
  const delay=Math.max(0,Math.round((chunks[0].at-start)*100));
  let output=delay ? `{\\k${delay}}\u200b` : "";
  for (let index=0;index<chunks.length;index++) {
    const nextAt=index+1<chunks.length ? chunks[index+1].at : end;
    const duration=Math.max(0,Math.round((nextAt-start)*100)-Math.round((chunks[index].at-start)*100));
    output+=`{\\k${duration}}${assText(chunks[index].text)}`;
  }
  return output;
}

export function buildAss({cues,translations={},notes={},includeNotes=true,style={},language="bilingual",title="字幕",referenceWidth=960,referenceHeight=540,learning,renderer,measureText}) {
  if (!learning || !renderer) throw new Error("字幕计时工具尚未加载");
  const viewportWidth=Number(referenceWidth)||960,viewportHeight=Number(referenceHeight)||viewportWidth*9/16;
  const zoom=renderer.captionZoom(viewportHeight,style);
  const width=Math.round(viewportWidth/zoom),height=Math.round(viewportHeight/zoom);
  const font=String(style.fontFamily || "Arial").replace(/[,\r\n]/gu,"").slice(0,100);
  const measure=measureText || assTextMeasurer(style);
  const translationFont=String(style.translationFont || font).replace(/[,\r\n]/gu,"");
  const translationMeasure=measure.translation || measure;
  const measureFor=name=>name==="Translation"?translationMeasure:measure;
  const scale=Math.max(50,Math.min(100,Number(style.overlayHorizontalScale)||100));
  const padX=Math.max(0,Math.min(60,Number(style.backgroundPaddingX ?? 10)||0));
  const padY=Math.max(0,Math.min(30,Number(style.backgroundPaddingY ?? 0)||0));
  const maxWidth=Math.max(1,width * (Number(style.overlayWidth)||88)/100/(scale/100)-2*padX);
  const position=Math.min(100,Math.max(0,Number(style.overlayPosition)||0))/100;
  const gap=Number(style.overlayLineGap ?? 0),learn=language==="bilingual" && style.learningEnabled;
  const valid=cues.filter(cue=>Number.isFinite(cue.start)&&Number.isFinite(cue.end)&&cue.end>cue.start&&cue.start>=0).sort((a,b)=>a.start-b.start);
  if (!valid.length) throw new Error("字幕没有有效时间轴，无法导出 ASS");
  const points=new Set(valid.flatMap(cue=>Number.isFinite(cue.translationEnd)?[cue.start,cue.end,cue.translationEnd]:[cue.start,cue.end]));
  if (learn) for(const cue of valid) {
    const reveal=style.learningVariant==="delayed" ? learning.revealTime(cue,style) : cue.start;
    points.add(reveal);points.add(reveal+learning.readingSeconds(translations[cue.id],style));
  }
  const times=[...points].sort((a,b)=>a-b),states=[];
  for(let index=0;index<times.length-1;index++) {
    const start=times[index],end=times[index+1],at=(start+end)/2;
    const cue=renderer.activeCue(valid,at,translations),visible=learn ? learning.visibleTranslation(valid,translations,at,1,style) : null;
    const original=language!=="translation" ? cue?.text || "" : "";
    const full=cue ? translations[cue.id] || "" : "";
    const target=learn ? visible ? (cue && cue.id!==visible.cue.id ? "[←] " : "")+visible.text : "" : language!=="original" ? full : "";
    const rows=[];
    const reservedOriginal = language !== "translation" && cue?.reservedOriginal;
    if(original || reservedOriginal) rows.push({name:"Original",reserve:reservedOriginal,text:original,size:Number(style.originalSize)||22,cue,ktv:style.ktvEnabled});
    if(target || learn && full) rows.push({name:"Translation",text:target,reserve:learn ? full : "",size:Number(style.translationSize)||25,cue,ktv:style.ktvEnabled && language==="translation"});
    if(style.overlayOrder==="translation-first") rows.reverse();
    for(const row of rows) {
      row.lines=renderer.captionLineRanges(row.text,maxWidth,text=>measureFor(row.name)(text,row.size),row.name==="Original"&&style.originalCommaBreaks);
      const reserved=row.reserve ? renderer.captionLineRanges(row.reserve,maxWidth,text=>measureFor(row.name)(text,row.size)).length : 0;
      row.height=Math.max(row.lines.length,reserved)*row.size*1.1+2*padY;
    }
    const total=rows.reduce((sum,row)=>sum+row.height,0)+Math.max(0,rows.length-1)*gap;
    let top=(height-total)*(1-position);
    for(const row of rows) {row.top=top;top+=row.height+gap;}
    const key=JSON.stringify(rows.map(row=>[row.name,row.text,row.top,row.height,row.cue?.id]));
    if(states.at(-1)?.key===key) states.at(-1).end=end;else states.push({start,end,rows,key});
  }
  // DirectWrite may resolve 600 to regular even when CSS picks bold.
  const weight = Number(style.overlayFontWeight || 600);
  const assWeight = weight === 600 ? 700 : weight;
  const styleLine=(name,size,color,karaoke=false)=>`Style: ${name},${name==="Translation"?translationFont:font},${measureFor(name).assFontSize ? measureFor(name).assFontSize(size) : size},${assColor(karaoke?style.ktvActiveColor:color)},${assColor(style.ktvInactiveColor||"#9ca3af")},&H00000000,&H00000000,${Number(style.overlayFontWeight||600)>=600?-1:0},0,0,0,${scale},100,0,0,1,${style.textOutline !== false && (name==="Original" || name==="Translation") ? (size*.045).toFixed(2) : 0},${style.textShadow?1:0},5,0,0,0,1`;
  const header=`[Script Info]\nTitle: ${String(title).replace(/[\r\n]/gu," ")}\nOriginal Script: Next_atmosphere\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nScaledBorderAndShadow: yes\nWrapStyle: 2\n; Preview styles and learning timing at 1x. Fonts are referenced, not embedded.\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n${styleLine("Original",style.originalSize||22,style.originalColor||"#ffffff",style.ktvEnabled)}\n${styleLine("Translation",style.translationSize||25,style.translationColor||"#fff1a8",style.ktvEnabled&&language==="translation")}\n${styleLine("Note",style.noteSize||16,"#ffffff")}\n${styleLine("Background",1,"#ffffff")}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  const events=[],number=value=>Math.round(value*100)/100;
  for(const state of states) {
    if(assTime(state.start)===assTime(state.end)) continue;
    const event=(layer,name,text)=>events.push(`Dialogue: ${layer},${assTime(state.start)},${assTime(state.end)},${name},,0,0,0,,${text}`);
    for(const row of state.rows) {
      if(!row.text) continue;
      if(style.backgroundEnabled !== false && Number(style.backgroundOpacity)>0) {
        const boxWidth=(Math.max(...row.lines.map(line=>measureFor(row.name)(line.text,row.size)))+2*padX)*scale/100;
        const x=number((width-boxWidth)/2),y=number(row.top),w=number(boxWidth),h=number(row.lines.length*row.size*1.1+2*padY);
        event(0,"Background",`{\\an7\\pos(${x},${y})\\fscx100\\bord0\\shad0\\1c&H${assColor(style.backgroundColor||"#111827").slice(4)}&\\1a&H${assColor("#ffffff",style.backgroundOpacity).slice(2,4)}&\\p1}m 0 0 l ${w} 0 ${w} ${h} 0 ${h}{\\p0}`);
      }
      for(const [index,line] of row.lines.entries()) {
        const y=number(row.top+padY+row.size*1.1*(index+.5));
        const text=row.ktv && row.cue ? assKaraoke(line,{...row.cue,text:row.text},state.start,state.end,learning) : assText(line.text);
        event(1,row.name,`{\\an5\\pos(${number(width/2)},${y})\\b${assWeight}}${text}`);
      }
    }
  }

  // Lay out concurrent notes together so their fixed ASS positions do not overlap.
  const noteTimeline=includeNotes?renderer.noteTimeline(valid,notes,style):[];
  const noteBoundaries=[...new Set(noteTimeline.flatMap(note=>[note.start,note.end]))].sort((a,b)=>a-b);
  for(let i=0;i<noteBoundaries.length-1;i++) {
    const start=noteBoundaries[i],end=noteBoundaries[i+1];
    const active=noteTimeline.filter(note=>note.start<=start&&start<note.end);
    if(!active.length)continue;
    const note={start,end,text:active.map(item=>item.text).join('\n\n')};
    if(assTime(note.start)===assTime(note.end)) continue;
    const size=Math.min(30,Math.max(12,Number(style.noteSize)||16));
    const lines=assWrap(note.text,size,Math.max(1,width*(Number(style.noteWidth)||42)/100-18),measure);
    const w=Math.min(width*(Number(style.noteWidth)||42)/100,Math.max(...lines.map(line=>measure(line.text,size)))+18);
    const h=lines.length*size*1.4+12,position=style.notePosition||"top-left";
    const x=number(position.endsWith("right") ? width*.98-w : width*.02),y=number(position.startsWith("bottom") ? height*.97-h : height*.03);
    const event=(layer,name,text)=>events.push(`Dialogue: ${layer},${assTime(note.start)},${assTime(note.end)},${name},,0,0,0,,${text}`);
    if(Number(style.noteOpacity ?? 72)>0) event(2,"Background",`{\\an7\\pos(${x},${y})\\fscx100\\bord0\\shad0\\1c&H${assColor(style.backgroundColor||"#111827").slice(4)}&\\1a&H${assColor("#ffffff",style.noteOpacity??72).slice(2,4)}&\\p1}m 0 0 l ${number(w)} 0 ${number(w)} ${number(h)} 0 ${number(h)}{\\p0}`);
    for(const [index,line] of lines.entries()) event(3,"Note",`{\\an4\\pos(${number(x+9)},${number(y+6+size*1.4*(index+.5))})\\fscx100\\b400}${assText(line.text)}`);
  }
  return header+events.join("\n")+"\n";
}
