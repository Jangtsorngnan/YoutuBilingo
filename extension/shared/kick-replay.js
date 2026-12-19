import {parseTimedText,parseTimestamp} from './captions.js';

// Kick VODs use a public HLS master with separate WebVTT renditions.
// Only follow subtitle playlists and cues on the recording host.
function streamUrl(path,base,extension) {
  const url=new URL(path,base);
  if(url.origin!=='https://stream.kick.com'||url.username||url.password||!url.pathname.endsWith(extension))
    throw new Error('无法识别 Kick 字幕地址');
  return url.href;
}

async function readText(url,signal,fetcher) {
  for(let attempt=0;;attempt++){
    signal.throwIfAborted();
    try{
      const response=await fetcher(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),
        credentials:'omit',redirect:'error',cache:'no-cache'});
      if(!response.ok)throw new Error('HTTP '+response.status);
      return await response.text();
    }catch(error){
      signal.throwIfAborted();
      if(attempt>=2 || /^HTTP 4(?!29)/.test(error.message))throw error;
      await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
    }
  }
}

export function subtitleRenditions(master,url) {
  const tracks=[];
  for(const line of master.split(/\r?\n/)){
    if(!line.startsWith('#EXT-X-MEDIA:'))continue;
    const attrs=Object.fromEntries(Array.from(line.matchAll(/([\w-]+)=(?:"([^"]*)"|([^,]*))/g),
      ([,name,quoted,value])=>[name,quoted??value]));
    if(attrs.TYPE!=='SUBTITLES'||!attrs.URI)continue;
    tracks.push({name:attrs.NAME||attrs.LANGUAGE,languageCode:attrs.LANGUAGE||'und',
      url:streamUrl(attrs.URI,url,'.m3u8')});
  }
  return tracks;
}

export async function replayTracks(master,signal,fetcher=fetch) {
  const url=streamUrl(master,undefined,'.m3u8');
  return subtitleRenditions(await readText(url,signal,fetcher),url);
}

function segments(body,url){
  const files=[];
  let time=0,duration;
  for(const line of body.split(/\r?\n/).map(s=>s.trim())){
    if(line.startsWith('#EXTINF:'))duration=parseFloat(line.slice(8));
    if(!line||line.startsWith('#'))continue;
    if(!(duration>0))throw new Error('Kick 字幕片段缺少时长');
    files.push({url:streamUrl(line,url,'.vtt'),time,duration});
    time+=duration;
    duration=undefined;
  }
  if(!files.length)throw new Error('回放尚未发布字幕片段');
  return files;
}

// Kick normally uses absolute VTT times. Other encoders reset LOCAL for each
// file. Compare the MPEG time maps to the first fragment, allowing 33-bit wrap.
function parseFragment(body) {
  if(!/^\uFEFF?WEBVTT\b/.test(body))throw new Error('Kick 返回了无效字幕片段');
  const map=body.match(/^X-TIMESTAMP-MAP=(.+)/m)?.[1]||'';
  const ticks=Number(map.match(/MPEGTS:(\d+)/)?.[1]);
  const local=parseTimestamp(map.match(/LOCAL:([^,]+)/)?.[1]);
  return {origin:Number.isFinite(ticks)&&local!==null?ticks/90000-local:null,cues:parseTimedText(body)};
}

export async function readReplay(track,{signal,cache=new Map(),progress=()=>{},fetcher=fetch}){
  const url=streamUrl(track.url,undefined,'.m3u8');
  const body=await readText(url,signal,fetcher);
  const files=segments(body,url),done=body.includes('#EXT-X-ENDLIST');
  const parts=[],abort=new AbortController();
  const stop=AbortSignal.any([signal,abort.signal]);
  let next=0,completed=0;
  async function worker(){
    while(next<files.length){
      stop.throwIfAborted();
      const i=next++,file=files[i];
      const key=file.url+'|'+file.duration;
      try{
        const part=cache.get(key)??parseFragment(await readText(file.url,stop,fetcher));
        parts[i]=part;
        // The trailing segment of an ongoing recording may be revised.
        if(i+1<files.length)cache.set(key,part);
      }catch(error){
        stop.throwIfAborted();
        throw new Error('第 '+(i+1)+' 段读取失败，可继续重试。'+error.message);
      }
      if(++completed%5===0||completed===files.length)progress(completed,files.length);
    }
  }
  progress(0,files.length);
  try{await Promise.all(Array.from({length:4},worker));}finally{abort.abort();}
  signal.throwIfAborted();
  const rows=[],base=parts[0].origin,wrap=2**33/90000;
  for(const [i,part] of parts.entries()){
    if(!part.cues.length)continue;
    const {time,duration}=files[i];
    let shift=0;
    if(part.origin!==null&&base!==null){
      shift=part.origin-base;
      shift+=wrap*Math.round((time-part.cues[0].start-shift)/wrap);
    }else if(time>=duration&&part.cues.at(-1).end<=duration+.01)shift=time;
    for(const cue of part.cues){
      const start=Math.max(0,cue.start+shift),end=cue.end+shift;
      if(end>start)rows.push({id:rows.length+1,start,end,text:cue.text});
    }
  }
  return {rows,done};
}
