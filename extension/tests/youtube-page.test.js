import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { inspectYouTubePage } from '../shared/youtube-page.js';

const videoId = 'EVk8h9xAnMQ';
const track = {languageCode:'en',baseUrl:`https://www.youtube.com/api/timedtext?v=${videoId}&lang=en`,name:{simpleText:'English'}};
const response = (id, tracks = [track]) => ({videoDetails:{videoId:id,title:id},captions:{playerCaptionsTracklistRenderer:{captionTracks:tracks}}});
function inspect({player,initial,entries=[]} = {}) {
  return runInNewContext(`(${inspectYouTubePage.toString()})()`, {
    URL, location:{href:`https://www.youtube.com/watch?v=${videoId}&list=PL-84EpGzfQMeg_WsYRpI5EEG0RCgpIvjV&index=5`},
    window:{ytInitialPlayerResponse:initial},
    document:{title:'test',querySelector: selector => selector === '#movie_player' ? player : null},
    performance:{getEntriesByType:()=>entries.map(name=>({name}))}
  });
}

test('playlist parameters do not change the video and stale player response does not mask current metadata', () => {
  const result=inspect({player:{getPlayerResponse:()=>response('previous')},initial:response(videoId)});
  assert.equal(result.videoId,videoId);
  assert.equal(result.tracks[0].baseUrl,track.baseUrl);
});

test('native resource fallback excludes old playlist items and translated tracks', () => {
  const result=inspect({player:{getPlayerResponse:()=>{throw new Error("Cannot read properties of null (reading 'value')");}},
    initial:response('previous'),entries:[track.baseUrl+'&expire=old',track.baseUrl+'&expire=new',
      track.baseUrl+'&tlang=zh', 'https://www.youtube.com/api/timedtext?v=previous&lang=ja',
      `https://example.com/api/timedtext?v=${videoId}&lang=fr`]});
  assert.equal(result.tracks.length,1);
  assert.match(result.tracks[0].baseUrl,/expire=new/);
});

test('missing player, null entries, and old initial metadata do not break inspection', () => {
  assert.equal(inspect({initial:response('previous')}).tracks.length,0);
  assert.equal(inspect({initial:response(videoId,[null,track])}).tracks.length,1);
  assert.equal(inspect({initial:response(videoId,null)}).tracks.length,0);
});

test('all literal sidepanel control references exist in shipped HTML', () => {
  const html=readFileSync(new URL('../sidepanel.html',import.meta.url),'utf8');
  const source=readFileSync(new URL('../sidepanel.js',import.meta.url),'utf8');
  const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
  const missing=[...source.matchAll(/\$\("([^"]+)"\)/g)].map(m=>m[1]).filter(id=>!ids.has(id));
  assert.deepEqual(missing,[]);
  assert.doesNotMatch(source,/\$\("manual-scope"\)/);
});
