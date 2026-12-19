import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {subtitleHasDisplayContent,cleanSubtitleDisplay,cleanTranslationDisplay} from "../shared/subtitle-cleanup.js";

const source=readFileSync(new URL("../sidepanel.js",import.meta.url),"utf8");
const fn=name=>source.match(new RegExp(`function ${name}\\([^]*?(?=\\n(?:async )?function )`,"u"))[0];

test("list, overlay and export retain original-only, translation-only and note-only custom cues with annotation cleanup on",()=>{
  const cues=[{id:1,start:1,end:4,text:"Original"},{id:2,start:5,end:8,text:""},{id:3,start:9,end:12,text:""},{id:4,start:13,end:16,text:"[Music]"}];
  const translations={2:"译文",4:"音乐"},notes={3:"[term] 备注"},settings={hideBracketNotes:true};
  let payload;
  const nodes={"search-input":{value:""},"export-include-notes":{checked:true}};
  const env=vm.createContext({window:{__vcOverlayRenderer:{connectTranslationRanges:cues=>cues}},subtitleHasDisplayContent,cleanSubtitleDisplay,cleanTranslationDisplay,
    state:{cues,timedCues:cues,translations,notes,corrections:{},settings,selectedIds:new Set(),overlayEnabled:true},
    $:id=>nodes[id],displayTranslations:()=>translations,clearTimeout(){},setTimeout(fn){fn();},overlayTimer:null,
    messageToVideo:(type,value)=>{payload=value;}});
  vm.runInContext(["correctedCue","filteredCues","selectedCues","scheduleOverlay"].map(fn).join("\n"),env);
  assert.deepEqual(Array.from(env.filteredCues(),cue=>cue.id),[1,2,3]);
  assert.deepEqual(Array.from(env.selectedCues(),cue=>cue.id),[1,2,3]);
  env.scheduleOverlay();assert.deepEqual(Array.from(payload.cues,cue=>cue.id),[1,2,3]);
  nodes["export-include-notes"].checked=false;assert.deepEqual(Array.from(env.selectedCues(),cue=>cue.id),[1,2]);
});
