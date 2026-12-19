import { normalizeVideoContext, normalizeTranslationInvocation, makeTranslationInvocation } from "../shared/video-context.js";
import { resolveApiTranslationSettings } from "../shared/api-profiles.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreTranslation, saveTranslation, expandTranslationRanges, updateTranslationRanges, remapTranslationLayout } from '../shared/translation-record.js';
import { cleanSubtitleDisplay, subtitleTranslationIds } from '../shared/subtitle-cleanup.js';
import { buildSrt } from '../shared/captions.js';
import { buildPrompt, translateCues } from '../shared/translator.js';
import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/settings.js';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';


test('version records take precedence over stale top-level mirrors and save only one copy', () => {
  const old = { translations: {1:'过期镜像'}, corrections: {1:'stale'}, failed:[1],
    versions: [{id:'default',name:'默认译文',translations:{1:''},corrections:{},failed:[]}], activeVersionId:'default' };
  const book = restoreTranslation(old);
  assert.equal(book.translations[1], '');
  const compact = saveTranslation(book, book);
  assert.equal(compact.versions,undefined);assert.equal(compact.activeVersionId,undefined);
  assert.equal(restoreTranslation(compact).translations[1], '');
  compact.translations[1] = 'new';
  assert.equal(book.translations[1], '');
  assert.equal(old.translations[1], '过期镜像');
});

test('editing one member of a merged body translation clears its untouched old content', () => {
  const cues=[{id:10},{id:11},{id:12}], translations={10:'合写译文',11:'',12:'单独译文'};
  assert.deepEqual(expandTranslationRanges(cues,translations,{10:11}),{10:'合写译文',11:'合写译文',12:'单独译文'});
  translations[11]='新译文';
  assert.deepEqual(updateTranslationRanges({10:11},cues,[11],new Map(),translations),{});
  assert.deepEqual(translations,{11:'新译文',12:'单独译文'});
  const previous={cues:[{id:10,start:0,end:1,text:'A'},{id:11,start:1,end:2,text:'B'},{id:12,start:2,end:3,text:'C'}],translations:{10:'合写',11:'',12:'独立'},translationRanges:{10:11,99:100},corrections:{12:'修正 C'},notes:{12:'保留备注'}};
  const numbered=previous.cues.map((cue,index)=>({...cue,id:index+1}));
  const moved=remapTranslationLayout(previous,numbered);
  assert.deepEqual(moved.translations,{1:'合写',2:'',3:'独立'});assert.deepEqual(moved.translationRanges,{1:2});assert.deepEqual(moved.corrections,{3:'修正 C'});
  const changed=[numbered[0],{id:2,start:1,end:1.4,text:'B1'},{id:3,start:1.4,end:2,text:'B2'},{...numbered[2],id:4}];
  const recut=remapTranslationLayout(previous,changed);
  assert.deepEqual(recut.translations,{4:'独立'});assert.deepEqual(recut.translationRanges,{});assert.deepEqual(recut.notes,{4:'保留备注'});assert.deepEqual(recut.corrections,{4:'修正 C'});
});


test('bracket cleanup and censor masking are optional and preserve source', () => {
  const cue={id:5,start:1,end:3,text:'[Music] Hello [ __ ] 【掌声】'};
  assert.equal(cleanSubtitleDisplay(cue.text),cue.text);
  assert.equal(cleanSubtitleDisplay(cue.text,{hideBracketNotes:true,maskCensored:true}),'Hello ***');
  assert.equal(cleanSubtitleDisplay('[bleep]',{hideBracketNotes:true}),'[bleep]');
  assert.equal(cue.text,'[Music] Hello [ __ ] 【掌声】');
});

test('speaker markers are removed by default from display and AI prompts without changing the source',()=>{
  const cues=[{id:1,text:'>> Hello there.'},{id:2,text:'>>'},{id:3,text:'Next >> speaker'}];
  const settings=normalizeSettings({workflowPrompts:{shared:'原有说明。保留必要的 >> 换人标记。'}});
  assert.equal(settings.clearSpeakerMarkers,true);
  assert.equal(cleanSubtitleDisplay(cues[0].text,settings),'Hello there.');
  assert.deepEqual(subtitleTranslationIds(cues,settings),[1,3]);
  const prompt=buildPrompt(cues,[0,2],settings);
  assert.doesNotMatch(prompt,/>>/u);assert.match(prompt,/Hello there/u);
  assert.equal(settings.workflowPrompts.shared,'原有说明。保留必要的 >> 换人标记。');
  assert.equal(cues[0].text,'>> Hello there.');
  assert.equal(cleanSubtitleDisplay(cues[0].text,{clearSpeakerMarkers:false}),'>> Hello there.');
  assert.match(buildPrompt(cues,[0,2],{...settings,clearSpeakerMarkers:false}),/>> Hello/u);
});

test('partial translation SRT skips missing text and renumbers without shifting times', () => {
  const cues=[1,2,3].map(id=>({id,start:id,end:id+1,text:`English ${id}`}));
  const result=buildSrt(cues,{1:'一',3:'三'},'translation');
  assert.match(result,/2\n00:00:03,000 --> 00:00:04,000\n三/);
  assert.doesNotMatch(result,/00:00:02,000 -->/);
  assert.match(buildSrt(cues,{1:'一'},'bilingual'),/English 2/);
  assert.equal(buildSrt(cues,{},'translation'),'');
});

test('retranslation replaces old results and progress counts only the current run', async () => {
  const cues=Array.from({length:11},(_,i)=>({id:i+1,text:`Line ${i+1}`}));
  const progress=[];
  const result=await translateCues({cues,existing:Object.fromEntries(cues.map(c=>[c.id,'old'])),
    targetIds:cues.map(c=>c.id),settings:{...DEFAULT_SETTINGS,processingTasks:{translation:true,notes:false},batchSize:10},
    request:async prompt => {
      const core=prompt.split('原文：')[1].split('下文（仅用于消歧，不翻译）：')[0];
      return [...core.matchAll(/\[(\d+)\]/gu)].map(m=>`${m[1]}: new`).join('\n');
    },onUpdate:async update=>progress.push(update.completed)});
  assert.deepEqual(progress,[10,11]);
  assert.equal(result.translations[11],'new');
});
