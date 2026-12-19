// A CC screen is a sliding window, not a sentence. Match the last visible
// suffix against the new prefix, keeping repetitions *inside* fresh speech.
const compact=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const keys=text=>text.toLowerCase().replace(/[.,?!，。？！]+$/u,'')||text;
function tokens(text){
  const units=compact.test(text)?[...text.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]+/gu)]:[...text.matchAll(/\S+/gu)];
  let end=0;
  return units.map(match=>{
    const gap=text.slice(end,match.index);
    end=match.index+match[0].length;
    return {text:match[0],key:keys(match[0]),line:gap.includes('\n'),joined:!gap};
  });
}
function overlap(before,after){
  for(let n=Math.min(before.length,after.length);n>0;n--){
    let i=0;
    while(i<n&&before[before.length-n+i].key===after[i].key)i++;
    if(i===n)return n;
  }
  return 0;
}

export function normalizeRollingCues(source){
  if(source.some(c=>c.wordSpans?.length||c.rollingCC))return source;
  const screens=source.filter(c=>c.text.trim()&&c.end>c.start).sort((a,b)=>a.start-b.start);
  if(!screens.length)return [];
  let previous,updates=0;
  const deltas=[];
  for(const [index,cue] of screens.entries()){
    const text=cue.text.trim();
    const adjacent=previous&&cue.start<=previous.end+.08;
    const fast=adjacent&&(previous.fast||cue.end-cue.start<.45||cue.start<previous.end-.03);
    if(fast&&text===previous.text){
      previous.end=Math.max(previous.end,cue.end);
      deltas.at(-1).end=Math.max(deltas.at(-1).end,cue.end);
      updates++;
      continue;
    }
    const words=tokens(text);
    // Some CC updates briefly repaint just the first line, then restore
    // the longer screen. Don't count the older prefix as new speech.
    if(fast && words.length<previous.words.length && words.every((w,i)=>w.key===previous.words[i].key)){
      previous.end=Math.max(previous.end,cue.end);
      updates++;
      continue;
    }
    const next=screens[index+1];
    if(!adjacent && previous?.text.includes('\n') && previous.text.split('\n').at(-1).trim()===text &&
       next?.start<=cue.end+.08 && next.text.trim().startsWith(text+' ')){
      previous={words:previous.words.slice(-words.length),text,end:cue.end,fast:true};
      updates++;
      continue;
    }
    let shared=adjacent?overlap(previous.words,words):0;
    const growing=shared && shared===previous.words.length && shared<words.length;
    if(!fast && (shared<2||shared===words.length) && !growing)shared=0;
    if(shared){
      updates++;
      for(let i=0;i<shared;i++){
        const old=previous.words[previous.words.length-shared+i];
        if(words[i].text.length>=old.text.length)old.text=words[i].text;
        words[i]=old;
      }
    }
    if(shared<words.length){
      const fresh=words.slice(shared);
      if(!shared)fresh[0].line=true;
      const last=deltas.at(-1);
      if(last?.start===cue.start){
        last.words.push(...fresh);
        last.end=Math.max(last.end,cue.end);
      }else deltas.push({start:cue.start,end:cue.end,words:fresh});
    }else deltas.at(-1).end=Math.max(deltas.at(-1).end,cue.end);
    previous={words,text,end:cue.end,fast:cue.end-cue.start<.45};
  }
  if(!updates)return screens;
  const rows=[];
  for(const [i,delta] of deltas.entries()){
    const {start,words}=delta;
    const next=deltas[i+1]?.start??Infinity;
    // Repainting an unchanged screen for several seconds isn't evidence of
    // several seconds of speech. Keep the first appearance as the anchor.
    const end=Math.min(next,delta.end,start+Math.max(1,words.length*.45));
    const step=(end-start)/words.length;
    if(step<=0)continue;
    for(const [j,word] of words.entries()){
      let row=rows.at(-1);
      const onset=start+step*j,finish=j===words.length-1?end:onset+step;
      const gap=onset-(row?.end??onset);
      if(!row||word.line||gap>.08||row.wordSpans.length>=18){
        row={id:rows.length+1,start:onset,text:'',rollingCC:true,wordSpans:[]};
        rows.push(row);
      }
      row.text+=(row.text&&(!word.joined||!j&&!compact.test(word.text))?' ':'')+word.text;
      row.end=finish;
      row.wordSpans.push({text:word.text,start:onset,end:finish,estimated:true,
        ...(j===0?{ccOnset:true}:{}),...(word.line?{ccLine:true}:{})});
    }
  }
  return rows;
}
