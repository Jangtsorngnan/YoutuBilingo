export function buildLearningPlayer({ cues, translations, notes = {}, style, title, mode = "bilingual", autoScroll = true, learning, renderer }) {
  const data = JSON.stringify({ cues, translations, notes, style: {...style,noteEnabled:Object.keys(notes).length>0}, title, mode, autoScroll }).replace(/</gu, "\\u003c");
  const helpers = Object.values(learning).map(fn => fn.toString()).join("\n") +
    "\nwindow.__vcLearningMode={readingSeconds,wordTimeline,paintWord,revealTime,visibleTranslation};\n" +
    Object.values(renderer).map(fn => fn.toString()).join("\n");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>字幕学习播放器</title>
<style>*{box-sizing:border-box}body{margin:0;background:#0e1421;color:#e5e7eb;font-family:system-ui,"Microsoft YaHei",sans-serif}.controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px}button,select,input{font:inherit}select,button{background:#172235;color:inherit;border:1px solid #40516a;border-radius:5px;padding:4px}.stage{position:relative;max-width:1100px;margin:auto}video{display:block;width:100%;max-height:65vh;background:#000}.stage:fullscreen{max-width:none}.stage:fullscreen video{height:100%;max-height:none;object-fit:contain}#overlay{position:absolute;display:flex;flex-direction:column;align-items:center;text-align:center;pointer-events:none}#overlay>div{white-space:pre-wrap;padding:2px 5px;border-radius:4px}#list{max-width:1100px;margin:8px auto;max-height:28vh;overflow:auto;white-space:pre-wrap}.cue{padding:7px 10px;border-bottom:1px solid #263348;cursor:pointer}.cue.active{background:#263b58}.translation{color:#f8d98c;margin-top:3px}.note{color:#9daabd;padding:0 10px 8px;font-size:12px}</style>
<div class="controls"><strong id="title"></strong><input id="file" type="file" accept="video/*,audio/*"><select id="mode"><option value="original">原文</option><option value="bilingual">双语</option><option value="translation">译文</option></select><label><input id="ktv" type="checkbox">KTV 高亮</label><label><input id="learn" type="checkbox">学习模式</label><label><input id="follow" type="checkbox">跟随播放</label><button id="fullscreen">全屏</button></div>
<div class="note">选择本地视频或音频即可对照字幕；本文件包含字幕与样式，不包含视频、API 配置或密钥。作者：Next_atmosphere</div>
<div class="stage" id="stage"><video id="video" controls></video><div id="overlay"><div id="original"></div><div id="translation"></div></div></div><div id="list"></div>
<script>
${helpers}
const data=${data};
Object.freeze(data.notes);
const $=id=>document.getElementById(id), video=$("video"), host=$("overlay"), original=$("original"), translated=$("translation");
let mode=data.mode==="learning"?"bilingual":data.mode, style={...data.style}, url, renderKey="", currentId=null, originalKtv=null, translationKtv=null, listKey="", noteHost=null;
const timed=data.cues.filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.end>c.start).sort((a,b)=>a.start-b.start);
$("title").textContent=data.title||"字幕学习播放器";$("mode").value=mode;$("ktv").checked=!!style.ktvEnabled;$("learn").checked=!!style.learningEnabled;$("follow").checked=data.autoScroll;
$("list").style.fontSize=style.listSize+"px";$("list").style.fontWeight=style.listWeight;$("list").style.lineHeight=style.listLineHeight;
const rows=new Map();
for(const cue of data.cues){const row=document.createElement("div");row.className="cue";const source=document.createElement("div");source.textContent=cue.text;const target=document.createElement("div");target.className="translation";target.textContent=data.translations[cue.id]||"";row.append(source,target);if(data.notes[cue.id]){const marker=document.createElement("small");marker.textContent="ⓘ "+(Number.isFinite(cue.start)?Math.floor(cue.start/60)+":"+String(Math.floor(cue.start%60)).padStart(2,"0"):"无时间轴");marker.title=data.notes[cue.id];row.append(marker);}row.onclick=()=>{if(Number.isFinite(cue.start))video.currentTime=cue.start;};rows.set(cue.id,{row,source,target,cue});$("list").append(row);}
function settingsChanged(){style.ktvEnabled=$("ktv").checked;style.learningEnabled=$("learn").checked;mode=$("mode").value;renderKey="";currentId=null;applyStyle(host,original,translated,style);draw();if(typeof ResizeObserver==="function")new ResizeObserver(draw).observe($("stage"));video.onloadedmetadata=draw;}
for(const id of ["ktv","learn","mode","follow"])$(id).onchange=settingsChanged;
$("file").onchange=()=>{if(!$("file").files[0])return;if(url)URL.revokeObjectURL(url);url=URL.createObjectURL($("file").files[0]);video.src=url;};
$("fullscreen").onclick=()=>$("stage").requestFullscreen?.();
function draw(){const time=video.currentTime, cue=video.ended?null:activeCue(timed,time,data.translations), learningMode=style.learningEnabled&&mode==="bilingual";
 const note=video.ended?null:visibleNote(timed,data.notes,time,video.playbackRate,style);
 noteHost=renderNote($("stage"),note?.text||"",style,noteHost,video);
 const shown=learningMode&&!video.ended?visibleTranslation(timed,data.translations,time,video.playbackRate,style):null;
 const source=mode==="translation"?"":cue?.text||"", full=cue?data.translations[cue.id]||"":"", target=learningMode?(shown?(cue&&shown.cue.id!==cue.id?"[←] ":"")+shown.text:""):mode==="original"?"":full;
 const key=[cue?.id,source,shown?.cue.id,target,mode,style.ktvEnabled,learningMode].join(":");
 if(key!==renderKey){renderKey=key;host.style.display=source||target?"flex":"none";
  originalKtv=style.ktvEnabled&&cue&&source?createKtvLine(original,source,cue,cue.wordSpans,learningMode):null;if(!originalKtv)setCaptionText(original,source);
  const reservedOriginal = mode !== "translation" && cue?.reservedOriginal;
  if (reservedOriginal) setCaptionText(original,reservedOriginal);
  original.style.visibility = reservedOriginal ? "hidden" : "visible";
  original.style.display = source || reservedOriginal ? "block" : "none";translationKtv=style.ktvEnabled&&cue&&target&&mode==="translation"?createKtvLine(translated,target,cue,null,false):null;
  if(!translationKtv)setCaptionText(translated,target);reserveTranslationSpace(translated,full,target,learningMode&&!!cue,style.translationSize);
 }
 fitCaptionOverlay(host,original,translated,style,video);paintKtv(originalKtv,time,style);paintKtv(translationKtv,time,style);
 const nextListKey=[cue?.id,shown?.cue.id,mode,style.ktvEnabled,learningMode].join(":");
 if(nextListKey!==listKey){listKey=nextListKey;for(const [id,item] of rows){const rowCue=item.cue;item.source.style.display=mode==="translation"?"none":"block";item.target.style.display=mode==="original"?"none":"block";item.target.style.visibility=!learningMode||(shown&&shown.cue.id===id)?"visible":"hidden";
  if(item.ktv){item.source.textContent=rowCue.text;item.target.textContent=data.translations[id]||"";item.ktv=null;}
  if(style.ktvEnabled&&cue?.id===id){const line=mode==="translation"?item.target:item.source,text=mode==="translation"?data.translations[id]||"":rowCue.text;item.ktv=createKtvLine(line,text,rowCue,mode==="translation"?null:rowCue.wordSpans,true);paintKtv(item.ktv,time,style);}
  item.row.classList.toggle("active",cue?.id===id);
 }}
 if(cue)paintKtv(rows.get(cue.id)?.ktv,time,style);
 if(cue?.id!==currentId){currentId=cue?.id;if(currentId&&$("follow").checked)rows.get(currentId)?.row.scrollIntoView({block:"center"});}
}
window.addEventListener?.("resize",draw);
document.addEventListener?.("fullscreenchange",draw);
applyStyle(host,original,translated,style);draw();if(typeof ResizeObserver==="function")new ResizeObserver(draw).observe($("stage"));video.onloadedmetadata=draw;let lastTime=-1;function tick(){if(video.currentTime!==lastTime){lastTime=video.currentTime;draw();}requestAnimationFrame(tick);}requestAnimationFrame(tick);video.onended=draw;
</script></html>`;
}
