import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseYouTubeTrack, sortYouTubeTracks } from '../shared/track-preference.js';

const tracks = [
  { id:'fr|manual', languageCode:'fr', kind:'manual' },
  { id:'en|manual', languageCode:'en', kind:'manual' },
  { id:'en|asr', languageCode:'en', kind:'asr' },
  { id:'de|asr', languageCode:'de', kind:'asr' }
];

test('language preference prioritizes official captions even with a legacy automatic-kind preference', () => {
  assert.equal(chooseYouTubeTrack(tracks,{languageCode:'en',kind:'asr'}).id,'en|manual');
  assert.equal(chooseYouTubeTrack(tracks,{languageCode:'en',kind:'manual'}).id,'en|manual');
  assert.equal(chooseYouTubeTrack(tracks,{languageCode:'en',kind:'asr'},'fr|manual').id,'fr|manual');
});

test('preferred English tracks sort official first, automatic second, before alphabetically earlier languages',()=>{
  const input=[{id:'ar',languageCode:'ar'},tracks[2],{id:'en-us',languageCode:'en-US'},tracks[0]];
  assert.deepEqual(sortYouTubeTracks(input,{languageCode:'English',kind:'asr'}).map(t=>t.id),['en-us','en|asr','ar','fr|manual']);
  assert.equal(chooseYouTubeTrack(input,{languageCode:'en'}).id,'en-us');
  assert.equal(input[0].id,'ar');
  assert.equal(chooseYouTubeTrack(input.filter(t=>t.id!=='en-us'),{languageCode:'en-GB'}).id,'en|asr');
});

test('missing preference falls back to same language, then first automatic track, then list order', () => {
  assert.equal(chooseYouTubeTrack(tracks.filter(t=>t.id!=='en|asr'),{languageCode:'en',kind:'asr'}).id,'en|manual');
  assert.equal(chooseYouTubeTrack(tracks,{languageCode:'ja',kind:'manual'}).id,'en|asr');
  assert.equal(chooseYouTubeTrack(tracks.slice(0,2),null).id,'fr|manual');
  assert.equal(chooseYouTubeTrack([],null),null);
});

test('French Japanese German and Spanish use the same official-first language preference',()=>{
  for(const language of ['fr','ja','de','es']) {
    const input=[{id:'arabic',languageCode:'ar'}, {id:'automatic',languageCode:language,kind:'asr'}, {id:'official',languageCode:language}];
    assert.equal(chooseYouTubeTrack(input,{languageCode:language,kind:'asr'}).id,'official');
    assert.deepEqual(sortYouTubeTracks(input,{languageCode:language}).map(t=>t.id),['official','automatic','arabic']);
    assert.equal(chooseYouTubeTrack(input.slice(0,2),{languageCode:language}).id,'automatic');
  }
});

test('official captions in a different script do not displace preferred Chinese or Serbian captions',()=>{
  for(const [preferred,other,equivalent] of [['zh-Hans','zh-Hant','zh-CN'],['zh-TW','zh-CN','zh-Hant'],['sr-Latn','sr-Cyrl','sr-Latn-RS']]) {
    const input=[{id:'other-script',languageCode:other},{id:'preferred-auto',languageCode:preferred,kind:'asr'}];
    assert.equal(chooseYouTubeTrack(input,{languageCode:preferred}).id,'preferred-auto');
    input.push({id:'preferred-official',languageCode:equivalent});
    assert.equal(chooseYouTubeTrack(input,{languageCode:preferred}).id,'preferred-official');
    assert.deepEqual(sortYouTubeTracks(input,{languageCode:preferred}).map(t=>t.id),['preferred-official','preferred-auto','other-script']);
  }
});
