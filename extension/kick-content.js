(() => {
  const captures=new Map();
  let lastPath, session, selected;
  function context() {
    const route = location.pathname.replace(/\/+$/, "");
    const clip = new URLSearchParams(location.search).get("clip");
    if (route+'|'+clip !== lastPath) {
      for(const {track,collect} of captures.values())track.removeEventListener('cuechange',collect);
      captures.clear();
      lastPath = route+'|'+clip;
      session = Date.now();
      selected = null;
    }
    if (!/^\/[\w-]+(?:\/(?:videos|clips)\/[\w-]+)?$/i.test(route) ||
        /^\/(?:browse|following|categories|settings|dashboard|search|subscriptions|login|signup)$/i.test(route)) return null;
    const suffix = clip ? "?clip="+encodeURIComponent(clip) : route.includes("/",1) ? "" : "#live-"+session;
    return {site:"kick", videoId:"kick:"+route+suffix};
  }
  function video(refresh=false) {
    if (!refresh && selected?.isConnected) return selected;
    let area=0;
    selected=null;
    for (const item of document.querySelectorAll("video")) {
      const size=item.clientWidth*item.clientHeight;
      if (size>area) {selected=item;area=size;}
    }
    return selected;
  }
  function capture(track,index) {
    const key=index+'-'+track.language+'-'+track.label;
    let record=captures.get(key);
    if(record?.track!==track){
      record?.track.removeEventListener('cuechange',record.collect);
      const rows=record?.rows||new Map();
      function add(cues){
        for(const cue of Array.from(cues||[])){
          const start=cue.startTime,end=cue.endTime;
          const text=(cue.getCueAsHTML?.().textContent??cue.text??'').trim();
          if(text && Number.isFinite(start)&&Number.isFinite(end)&&end>start)
            rows.set(start+'|'+text,{start,end,text});
        }
      }
      const collect=()=>add(track.activeCues);
      record={track,rows,collect,add};
      captures.set(key,record);
      track.addEventListener('cuechange',collect);
      if(track.mode==='disabled')track.mode='hidden';
    }
    record.add(track.cues);
    return Array.from(record.rows.values()).sort((a,b)=>a.start-b.start).map((cue,i)=>({...cue,id:i+1}));
  }
  async function inspect() {
    const current=context(), player=video(true);
    if(!current || !player)return null;
    const tracks=[];
    for(const [index,track] of Array.from(player.textTracks||[]).entries()){
      if(!['captions','subtitles'].includes(track.kind))continue;
      let cues=capture(track,index);
      if(!cues.length){
        await new Promise(resolve=>setTimeout(resolve,450));
        if(context()?.videoId!==current.videoId)return null;
        cues=capture(track,index);
      }
      if(!cues.length)continue;
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(cues)));
      const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
      tracks.push({id:'kick-'+index+'-'+hash,languageCode:track.language||'und',
        name:'Kick CC · '+(track.label||track.language||index+1)+' · '+cues.length+' 条',kind:track.kind,cues});
    }
    return {...current,title:document.title,tracks};
  }
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(msg.type==='KICK_CONTEXT'){
      const current=context();
      if(current&&current.videoId.includes('/videos/')){
        const canonical=document.querySelector?.('link[rel="canonical"]')?.href;
        if(!canonical||new URL(canonical,location.href).pathname===location.pathname)
          current.master=document.querySelector?.('meta[property="og:video"]')?.content;
      }
      reply(current);
    }
    if(msg.type==='KICK_TRACKS'){
      inspect().then(reply,()=>reply(null));
      return true;
    }
  });
  window.__vcKick={context,video};
})();
