import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { buildSrt, buildVtt } from "../shared/captions.js";
import { buildAss } from "../shared/ass-export.js";
import { manualBatchMarker, parseManualResponses } from "../shared/manual-batches.js";
import { captionMergeRails, prepareMergedSubtitleImport, splitMergedTranslation, validMergedSplitBackups } from "../shared/merged-subtitle-import.js";
import { normalizeSettings } from "../shared/settings.js";
import { restoreTranslation, saveTranslation, clearTranslationPart, updateTranslationRanges } from "../shared/translation-record.js";
import { parseTranslationResponse, translateCues } from "../shared/translator.js";

const cues=[101,205,306,420,591,681].map((id,i)=>({id,start:2*i,end:2*i+2,text:"source has several words"}));
const all=cues.map((_,i)=>i), pos=[0,1], raw="我们先走了，然后再联系。";
const expected=["我们先走了，","然后再联系"];
const merged = (text, positions=pos, existing={}, ranges={}) => prepareMergedSubtitleImport(parseTranslationResponse(cues,positions,text),cues,existing,ranges);

test("only explicit ranges and consecutive bare numbers get split, while a missing number stays missing",()=>{
  for(const body of ["译文：\n[1-2] "+raw,"译文：\n[1] "+raw+"\n[2]",
    '[1,2,"'+raw+'"]','[1,1,"'+raw+'"]\n[2,2,""]']){
    const r=merged(body);
    assert.deepEqual([...r.mapped.values()],expected,body);
    assert.equal(r.translationRanges.size,0);
    assert.equal(r.splitBackups[101].text,raw);
  }
  const missing=merged("[1] "+raw);
  assert.deepEqual(missing.missingPositions,[1]);
  assert.equal(missing.mapped.has(205),false);
  assert.equal(missing.splitBackups,undefined);
  for(const body of ["[2]\n[1] "+raw,"[1] "+raw+" [2]","[1] "+raw+"\n\n[2]"]){
    const bad=merged(body);
    assert.equal(bad.splitBackups,undefined);
    assert.equal(bad.translationRanges.size,0);
    assert.equal(bad.mapped.has(205),false);
    assert.deepEqual(bad.missingPositions,[1]);
  }
  const prefix=merged("[1] "+raw+"\n[2]\n\n[3]",[0,1,2]);
  assert.deepEqual([...prefix.mapped.values()],expected);
  assert.deepEqual(prefix.missingPositions,[2]);
});

test("natural punctuation handles short clauses, multiple commas and simultaneous 3 to 6 cue cuts",()=>{
  assert.deepEqual(splitMergedTranslation("我先走，回头见。",cues.slice(0,2)),["我先走，","回头见"]);
  assert.deepEqual(splitMergedTranslation("我先走,回头见。",cues.slice(0,2)),["我先走,","回头见"]);
  assert.deepEqual(splitMergedTranslation("先检查门窗，关掉电灯，再走到楼下，记得带上钥匙。",cues.slice(0,2)),["先检查门窗，关掉电灯，","再走到楼下，记得带上钥匙"]);
  const fragments=["我们先去上课","然后打开电脑","她已经到了","我现在去找","大家稍等一下","晚一点再见"];
  for(let n=3;n<=6;n++){
    const r=merged("[1-"+n+"] "+fragments.slice(0,n).join("。")+"。",all.slice(0,n));
    assert.deepEqual([...r.mapped.values()],fragments.slice(0,n));
  }
  const weighted=[{text:"First",start:0,end:1},{text:"Second has many more words",start:1,end:4}];
  assert.deepEqual(splitMergedTranslation("先走了，到了记得给我打电话，再把东西带回来。",weighted),["先走了，","到了记得给我打电话，再把东西带回来"]);
});

test("ambiguous text and runs with no safe cut preserve legacy range without fabricating a cut",()=>{
  for(const raw of ["这句话没有任何自然断点所以不要硬拆开","苹果，香蕉，葡萄，橙子","数值为 3.14 大约如此","她说「先等一下，别急着走」然后安静下来","网址是 https://www.example.com/test，今天就在这里看", "甲乙丙丁，戊己庚辛，壬癸子丑"]){
    // An external sentence comma after a URL is not inside its URL; other examples must fall back.
    if(raw.includes("https:"))continue;
    const r=merged("[1-2] "+raw);
    assert.deepEqual([...r.translationRanges],[[101,205]],raw);
    assert.equal(r.splitBackups,undefined,raw);
  }
  const r=merged("[1-2] 今天是 3.14。明天我们再见。");
  assert.deepEqual([...r.mapped.values()],["今天是 3.14","明天我们再见"]);
});

test("complete new merges replace old individual translations and unconfirmed blanks do not",()=>{
  const old={101:"旧的第一条",205:"旧的第二条",306:"组外不动"};
  for(const body of ["[1-2] "+raw,"[1] "+raw+"\n[2]",JSON.stringify({item:[[1,raw],[2]]})]){
    const split=merged(body,pos,old);
    assert.deepEqual([...split.mapped.values()],expected);
    assert.deepEqual(split.missingPositions,[]);
    assert.equal(split.protectedMergedIds,undefined);
    const whole=prepareMergedSubtitleImport(parseTranslationResponse(cues,pos,body),cues,old,{},false);
    const applied={...old,...Object.fromEntries(whole.mapped)};
    assert.deepEqual(applied,{101:raw.slice(0,-1),205:"",306:"组外不动"});
    assert.deepEqual(updateTranslationRanges({},cues,whole.mapped.keys(),whole.translationRanges,applied),{101:205});
    assert.deepEqual(whole.missingPositions,[]);
  }
  const complete=merged("[1] 新第一条\n[2] 新第二条",pos,old);
  assert.deepEqual([...complete.mapped.values()],["新第一条","新第二条"]);
  const stray=merged("[1] 新第一条\n\n[2]",pos,old);
  assert.equal(stray.mapped.has(205),false);
  assert.deepEqual(stray.missingPositions,[1]);
  const missing=merged("[1] 新第一条",pos,old);
  assert.equal(missing.mapped.has(205),false);
  const pending=prepareMergedSubtitleImport(parseTranslationResponse(cues,pos,"[1] "+raw+"\n[2]"),cues,old,{},true,false);
  assert.equal(pending.mapped.size,0);
  assert.equal(pending.translationRanges.size,0);
  assert.deepEqual([...pending.protectedMergedIds],[101,205]);
});

test("later explicit lines win; only an entire old grouped span can be replaced safely",()=>{
  const existingSpan=merged("[1-2] "+raw,pos,{101:"旧的整段译文",205:""},{101:205});
  assert.deepEqual([...existingSpan.mapped.values()],expected);
  const later=merged("[1-2] "+raw+"\n[2] 第二条另有新译文。");
  assert.equal(later.mapped.get(205),"第二条另有新译文");
  assert.equal(later.splitBackups,undefined);
  const overlap=merged("[1-2] 第一句。第二句。\n[2-3] 第二句。第三句。",[0,1,2]);
  assert.equal(overlap.translationRanges.get(205),306);
  assert.equal(overlap.splitBackups,undefined);
  const intersect=merged("[1-2] "+raw,pos,{205:"已合在后段"},{205:306});
  assert.equal(intersect.mapped.size,0);
  const rebuilt=merged("[1-3] 先把门锁好。再整理书桌。最后关灯出门。",[0,1,2],
    {101:"已有整组",205:"",306:"第三条旧译文"},{101:205});
  assert.deepEqual([...rebuilt.mapped.values()],["先把门锁好","再整理书桌","最后关灯出门"]);
  assert.equal(rebuilt.protectedMergedIds,undefined);
  assert.equal(merged("润色：\n[1-2] "+raw).splitBackups,undefined);
});

test("manual/web parsed batch and API use the same backfill, and site default does not change",async()=>{
  const key="video:manual", part=[pos];
  const marker=manualBatchMarker(key,cues,part[0],0,1);
  const body="[1] "+raw+"\n[2]";
  const manual=prepareMergedSubtitleImport(parseManualResponses('{"batch":"'+marker+'"}\n'+body,key,cues,part),cues);
  const settings=normalizeSettings({targetLanguage:"简体中文",batchSize:20});
  let calls=0, progress;
  const api=await translateCues({cues:cues.slice(0,2),settings,mergeSubtitleImport:true,
    request:async()=>{calls++;return body;},onUpdate:async value=>{progress=value;}});
  assert.equal(calls,1);
  assert.deepEqual(api.translations,Object.fromEntries(manual.mapped));
  assert.deepEqual(api.translationRanges,{});
  assert.equal(progress.splitBackups[101].text,raw);
  const unchanged=await translateCues({cues:cues.slice(0,2),settings,request:async()=>body});
  assert.equal(unchanged.translations[205],"");
  assert.equal(String(unchanged.translationRanges[101]),"205");
  calls=0;
  const replacement=await translateCues({cues:cues.slice(0,2),existing:{101:"已有第一条",205:"已有第二条"},settings,mergeSubtitleImport:true,
    request:async()=>{calls++;return body;}});
  assert.equal(calls,1);
  assert.deepEqual(replacement.translations,Object.fromEntries(manual.mapped));
  assert.deepEqual(replacement.failed,[]);
});

test("canonical backfill survives export and a durable exact backup invalidates after edits",()=>{
  const r=merged("[1-2] "+raw), group=cues.slice(0,2), translations=Object.fromEntries(r.mapped);
  const saved=saveTranslation(restoreTranslation(),{translations,mergedSplitBackups:r.splitBackups});
  const backup=restoreTranslation(saved).mergedSplitBackups;
  assert.deepEqual(validMergedSplitBackups(backup,group,translations),r.splitBackups);
  assert.deepEqual(validMergedSplitBackups(backup,group,{...translations,205:"后来编辑"}),{});
  assert.deepEqual(validMergedSplitBackups(backup,[group[1],group[0]],translations),{});
  assert.deepEqual(clearTranslationPart(saved,"translations").mergedSplitBackups,{});
  const env={window:{}};
  for(const filename of ["learning-mode.js","overlay-renderer.js"])
    vm.runInNewContext(readFileSync(new URL("../"+filename,import.meta.url),"utf8"),env);
  const helpers={learning:env.window.__vcLearningMode,renderer:env.window.__vcOverlayRenderer};
  const srt=buildSrt(group,translations,"translation"),
    vtt=buildVtt(group,translations,"translation"),ass=buildAss({cues:group,translations,language:"translation",measureText:text=>text.length*8,...helpers});
  for(const output of [srt,vtt,ass]){
    for(const text of expected)assert.equal(output.split(text).length-1,1,output);
    assert.ok(output.indexOf(expected[0])<output.indexOf(expected[1]));
  }
});

test("cue editor recovery uses exact merged text and leaves timing, source fixes, notes and other cues alone",async()=>{
  const source=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
  const first=source.indexOf("async function restoreCaptionEditorMerge("),last=source.indexOf("async function saveCaptionEditor(",first);
  const r=merged("[1-2] "+raw), savedTranslations={...Object.fromEntries(r.mapped),306:"第三条"};
  const state={translations:savedTranslations,translationRanges:{},mergedSplitBackups:r.splitBackups,
    notes:{101:"备注"},corrections:{205:"更正"},cues,cacheKey:"video",translationRecord:{id:"version"},baseCues:cues};
  const session={id:205,cacheKey:"video",versionId:"version",baseCues:cues,fields:["keep"]};
  const env=vm.createContext({state,captionEditSession:session,captionEditingLocked:()=>false,
    mergedSplitBackupFor:()=>r.splitBackups[101],cueEditorFields:()=>["keep"], $:()=>({close(){}}), persistTranslations:async()=>{},
    renderAll(){},scheduleOverlay(){},toast(){}});
  vm.runInContext(source.slice(first,last),env);
  await env.restoreCaptionEditorMerge();
  assert.deepEqual({...state.translations},{101:raw,205:"",306:"第三条"});
  assert.deepEqual({...state.translationRanges},{101:205});
  assert.deepEqual({...state.mergedSplitBackups},{});
  assert.deepEqual(state.notes,{101:"备注"});
  assert.deepEqual(state.corrections,{205:"更正"});
  assert.equal(state.cues,cues);
});


test("standalone bundle exposes the legacy parser and its article normalizer without module resolution",()=>{
  const bundle=readFileSync(new URL("../player-bundle.js",import.meta.url),"utf8");
  const start=bundle.indexOf("function normalizeArticleTranslation(");
  assert.ok(start>0);
  const exposed=bundle.indexOf("window.__vcWorkflowParser=",start);
  assert.ok(exposed>start);
  const finish=bundle.indexOf("})();",exposed)+5;
  const env={window:{}};
  vm.runInNewContext(bundle.slice(0,finish),env);
  const parsed=env.window.__vcWorkflowParser.parseTranslationResponse(cues,pos,"[1-2] "+raw);
  assert.equal(parsed.mapped.get(101),"我们先走了，然后再联系");
  assert.equal(parsed.mapped.get(205),"");
  assert.equal(parsed.translationRanges.get(101),205);
});

test("orphan blank is incomplete; decoration cannot turn distant numbering into an immediate empty row",()=>{
  const orphan=merged("[1] 已经有第一条。\n[3]",[0,1,2]);
  assert.deepEqual([...orphan.mapped],[[101,"已经有第一条"]]);
  assert.deepEqual(orphan.missingPositions,[1,2]);
  for(const body of ["[1] "+raw+"\n---\n[2]","[1] "+raw+"\n[2] ---"]){
    const r=merged(body);
    assert.equal(r.translationRanges.size,0,body);
    assert.equal(r.mapped.has(205),false,body);
    assert.deepEqual(r.missingPositions,[1],body);
  }
  const explicit=merged("[1-2] "+raw+"\n[3]",[0,1,2]);
  assert.deepEqual([...explicit.mapped.values()],expected);
  assert.deepEqual(explicit.missingPositions,[2]);
  const fallback=merged("[1-2] 这段没有能拆开的自然停顿\n[3]",[0,1,2]);
  assert.deepEqual([...fallback.translationRanges],[[101,205]]);
  assert.deepEqual(fallback.missingPositions,[2]);
});

test("mixed groups in real multi-batch response never attach a bare row to a different batch",()=>{
  const key="video:multi", batches=[[0,1,2],[3,4,5]];
  const markers=batches.map((batch,i)=>manualBatchMarker(key,cues,batch,i,batches.length));
  const reply='{"batch":"'+markers[0]+'"}\n[1-2] '+raw+'\n[3]\n{"batch":"'+markers[1]+'"}\n[1] 我先去学校。\n[2] 我马上就到。\n[3]';
  const result=prepareMergedSubtitleImport(parseManualResponses(reply,key,cues,batches),cues);
  assert.deepEqual([...result.mapped],[[101,expected[0]],[205,expected[1]],[420,"我先去学校"],[591,"我马上就到"],[681,""]]);
  assert.deepEqual([...result.translationRanges],[[591,681]]);
  assert.equal(result.missingPositions.includes(2),true);
});

test("cancel before delayed API reply cannot apply or persist split fragments",async()=>{
  const controller=new AbortController(), updates=[], completions=[];
  const settings=normalizeSettings({targetLanguage:"简体中文",batchSize:20});
  const job=translateCues({cues:cues.slice(0,2),settings,signal:controller.signal,mergeSubtitleImport:true,
    request:async()=>{controller.abort(new DOMException("已取消","AbortError"));return "[1-2] "+raw;},
    onUpdate:async result=>updates.push(result), onBatchEnd:async result=>completions.push(result)});
  await assert.rejects(job,{name:"AbortError"});
  assert.equal(updates.length,0);
  assert.equal(completions.length,1);
  assert.equal(completions[0].canceled,true);
});

test("cancel while asynchronous batch-start diagnostic is running never sends a request",async()=>{
  const controller=new AbortController(), settings=normalizeSettings(), updates=[], completions=[];
  let requests=0;
  const job=translateCues({cues:cues.slice(0,2),settings,signal:controller.signal,mergeSubtitleImport:true,
    onBatchStart:async()=>{await Promise.resolve();controller.abort();},
    request:async()=>{requests++;return "[1-2] "+raw;},
    onUpdate:async result=>updates.push(result), onBatchEnd:async result=>completions.push(result)});
  await assert.rejects(job,{name:"AbortError"});
  assert.equal(requests,0);
  assert.equal(updates.length,0);
  assert.equal(completions[0].canceled,true);
});

test("pending file read cannot apply a merge to another source after tab change",async()=>{
  const src=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
  const first=src.indexOf("async function applyImport()"),next=src.indexOf("\nfunction ",first+1);
  let resolveRead;
  const file={text:()=>new Promise(resolve=>{resolveRead=resolve;})};
  const state={videoId:"old",cacheKey:"track-old",cues:cues.slice(0,2)};
  const env=vm.createContext({state,$:()=>({files:[file]})});
  vm.runInContext(src.slice(first,next),env);
  const pending=env.applyImport();
  state.cacheKey="track-new";
  resolveRead("[1-2] "+raw);
  await assert.rejects(pending,/视频或字幕已切换/u);
});

test("restore is invalid after saved cue timing or source content changes even when IDs and translations are unchanged",()=>{
  const result=merged("[1-2] "+raw), group=cues.slice(0,2), translations=Object.fromEntries(result.mapped);
  const record=restoreTranslation(JSON.parse(JSON.stringify(saveTranslation(restoreTranslation(),{translations,mergedSplitBackups:result.splitBackups}))));
  assert.deepEqual(validMergedSplitBackups(record.mergedSplitBackups,group,translations),result.splitBackups);
  assert.deepEqual(validMergedSplitBackups(record.mergedSplitBackups,[group[0],{...group[1],start:2.02}],translations),{});
  assert.deepEqual(validMergedSplitBackups(record.mergedSplitBackups,[group[0],{...group[1],text:"different source"}],translations),{});
});

test("an empty line cannot belong to a later duplicate head or let a bare range count as translated",()=>{
  const duplicate=merged("[1] 先核对票号。然后去站台。\n[2]\n[1] 我改了第一条。",[0,1,2]);
  assert.deepEqual([...duplicate.mapped],[[101,"我改了第一条"]]);
  assert.equal(duplicate.translationRanges.size,0);
  assert.deepEqual(duplicate.missingPositions,[1,2]);
  const range=merged("[1] 先核对票号。然后去站台。\n[2]\n[3-4]",[0,1,2,3]);
  assert.deepEqual([...range.mapped],[[101,"先核对票号"],[205,"然后去站台"]]);
  assert.equal(range.translationRanges.size,0);
  assert.deepEqual(range.missingPositions,[2,3]);
  const orphan=merged("[1-2]",[0,1,2]);
  assert.equal(orphan.mapped.size,0);
  assert.deepEqual(orphan.missingPositions,[0,1,2]);
});

test("short JSON continuations can be restored or kept merged on import",async()=>{
  const body=JSON.stringify({item:[[1,"甲，乙"],[2]]});
  assert.deepEqual([...merged(body).mapped.values()],["甲，","乙"]);
  assert.deepEqual(splitMergedTranslation("甲，乙，丙",cues.slice(0,3)),["甲，","乙，","丙"]);
  const disabled=prepareMergedSubtitleImport(parseTranslationResponse(cues,pos,body),cues,{},{},false);
  assert.equal(disabled.translationRanges.get(101),205);
  const settings=normalizeSettings({targetLanguage:"简体中文",batchSize:20});
  const api=await translateCues({cues:cues.slice(0,2),settings,mergeSubtitleImport:true,
    optimizeImport:false,request:async()=>body});
  assert.equal(api.translationRanges[101],205);
});

test("caption group rails use saved split backups and retained ranges without joining neighbors",()=>{
  const first=merged("[1] 甲，乙。\n[2]",[0,1]);
  assert.ok(first.splitBackups);
  const translations={...Object.fromEntries(first.mapped),306:"丙丁",420:"",591:"单独",681:"单独"};
  const translationRanges={306:420};
  const saved=saveTranslation(restoreTranslation(),{translations,translationRanges,mergedSplitBackups:first.splitBackups});
  const loaded=restoreTranslation(JSON.parse(JSON.stringify(saved)));
  const edges=(visible,values=loaded.translations)=>[...captionMergeRails(cues,visible,values,loaded.translationRanges,loaded.mergedSplitBackups)];
  const start={start:true,end:false},end={start:false,end:true};
  assert.deepEqual(edges(cues),[[101,start],[205,end],[306,start],[420,end]]);
  assert.deepEqual(edges(cues.filter(cue=>cue.id!==205)),[[306,start],[420,end]],"filtered orphan does not stick to its neighbor");
  assert.deepEqual(edges(cues,{...loaded.translations,205:"改过"}),[[306,start],[420,end]],"editing a split invalidates that group only");
  assert.deepEqual(edges(cues,{...loaded.translations,420:"单独改过"}),[[101,start],[205,end]],"stale retained range does not mark separately translated text");
});

test("caption group rails stop at filtered rows and ignore overlapping persisted ranges",()=>{
  const points=cues.map((cue,i)=>({...cue,id:i+1}));
  assert.deepEqual([...captionMergeRails(points,points,{1:"一组",3:"二组"},{1:4,3:6})],[]);
  const translations={1:"一组"},ranges={1:6};
  const edges=[...captionMergeRails(points,points.filter(cue=>cue.id!==3),translations,ranges)];
  assert.deepEqual(edges,[[1,{start:true,end:false}],[2,{start:false,end:true}],
    [4,{start:true,end:false}],[5,{start:false,end:false}],[6,{start:false,end:true}]]);
});

test("YouTube list rerenders when saved group metadata arrives without changing text",()=>{
  const source=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
  const rows=cues.slice(0,2), imported=merged("[1] 甲，乙。\n[2]");
  const element=()=>({children:[],style:{},dataset:{},classList:{toggle(){}},
    get firstChild(){return this.children[0]||null;},
    get nextSibling(){return this.parent?.children[this.parent.children.indexOf(this)+1]||null;},
    remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);},
    insertBefore(item,before){item.remove();item.parent=this;this.children.splice(before?this.children.indexOf(before):this.children.length,0,item);},
    append(...items){for(const item of items)this.insertBefore(item,null);},
    appendChild(item){this.append(...(item.fragment?[...item.children]:[item]));},
    addEventListener(){},setAttribute(){},replaceChildren(){this.children=[];}});
  const list=element(),elements=new Map([["caption-list",list]]);
  const state={site:"youtube",view:"original",layout:"list",videoId:"demo",cues:rows,settings:{style:{}},
    notes:{},translations:Object.fromEntries(imported.mapped),translationRanges:{},mergedSplitBackups:{},
    corrections:{},failed:[],selectedIds:new Set(),currentCueId:rows[0].id};
  const env={state,localMode:false,captionMergeRails,$:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);},
    filteredCues:()=>rows,formatClock:()=>"00:01",
    translationContinuation:id=>Object.values(state.translationRanges).includes(id),cleanTranslationDisplay:value=>value||"",
    syncLearningOptions(){},updateSelectionCopyButton(){},applyListStyle(){},scrollToActiveCue(){},
    document:{createElement:element,createDocumentFragment:()=>({...element(),fragment:true})}};
  vm.runInNewContext(source.match(/function renderList\([^]*?(?=\nfunction renderArticle)/u)[0],env);
  const rails=()=>list.children.map(row=>row.children.find(child=>child.className==="caption-group-rail"));
  env.renderList();assert.ok(rails().every(rail=>!rail));
  state.mergedSplitBackups=imported.splitBackups;
  env.renderList();assert.equal(rails()[0].dataset.start,"true");assert.equal(rails()[1].dataset.end,"true");
  assert.match(list.children[0].className,/active/u);
  const textNodes=()=>list.children.map(row=>row.children.find(child=>child.className==="caption-main")
    .children.find(child=>child.className?.startsWith("caption-translation")));
  state.view="translation";
  env.renderList();assert.ok(rails().every(Boolean));
  assert.deepEqual(textNodes().map(node=>[node.textContent,node.className]),
    [["甲，","caption-translation"],["乙","caption-translation"]],"auto-split keeps its actual text and only the rail");
  state.translationRanges={[rows[0].id]:rows[1].id};
  state.translations={[rows[0].id]:"甲，乙", [rows[1].id]:""};
  env.renderList();assert.ok(rails().every(Boolean));
  assert.deepEqual(textNodes().map(node=>[node.textContent,node.className]),
    [["甲，乙","caption-translation"],["↳ 合并译文","caption-translation caption-merge-label"]]);
  state.site="bilibili";
  env.renderList();assert.ok(rails().every(rail=>!rail));
  assert.equal(textNodes()[1].className,"caption-translation");
});
