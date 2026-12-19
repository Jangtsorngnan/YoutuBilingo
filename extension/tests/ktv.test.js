import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('KTV highlights timed words while normal overlay never changes playback position', () => {
  const source = readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const element = () => ({
    style: {}, children: [], isConnected: false, textContent: '',
    appendChild(child) { this.children.push(child); child.parentElement = this; child.isConnected = true; },
    replaceChildren(...children) { this.children = children; children.forEach(child => { child.parentElement = this; child.isConnected = true; }); },
    attachShadow() { this.shadow = element(); return this.shadow; },
    remove() { this.isConnected = false; this.parentElement = null; }
  });
  const player = element();
  let adShowing = false;
  player.classList = { contains(name) { return name === 'ad-showing' && adShowing; } };
  const docRoot = element();
  const events = new Map();
  let time = 1.1, writes = 0, listener, interval;
  const video = {
    paused: true, duration: 10, ended: false,
    get currentTime() { return time; },
    set currentTime(value) { writes++; time = value; },
    addEventListener(type, callback) { events.set(type, callback); },
    removeEventListener(type) { events.delete(type); }
  };
  const document = {
    documentElement: docRoot,
    createElement: element,
    querySelector(selector) {
      if (selector === '#movie_player') return player;
      if (selector === '#movie_player video') return video;
      return null;
    }
  };
  runInNewContext(readFileSync(new URL("../learning-mode.js", import.meta.url), "utf8") + "\n" + readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8") + "\n" + source, {
    window: { innerWidth: 1400 }, document, location: { href:'https://www.youtube.com/watch?v=demo' },
    URL, performance: { setResourceTimingBufferSize() {} },
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } } }, storage: {} },
    setInterval(fn, ms) { if (ms === 1000) interval = fn; }, setTimeout() {}, requestAnimationFrame() { return 1; }, cancelAnimationFrame() {}
  });
  interval();
  listener({ type:'SET_OVERLAY', enabled:true, videoId:'demo',
    cues:[{ id:1, start:1, end:3, text:'Hello world', wordSpans:[
      {text:'Hello',start:1,end:2}, {text:'world',start:2,end:3}
    ]}], translations:{}, mode:'original', style:{
      ktvEnabled:true, ktvInactiveColor:'#777777', ktvActiveColor:'#ffee00'
    } }, {}, () => {});
  const original = player.children[0].shadow.children[0].children[0];
  assert.equal(original.children[0].style.color, '#ffee00');
  assert.equal(original.children[1].style.color, '#777777');
  time = 2.1;
  events.get('timeupdate')();
  assert.equal(original.children[1].style.color, '#ffee00');
  assert.equal(writes, 0);
  listener({type:'GET_VIDEO_STATE'}, {}, reply => assert.equal(reply.time,2.1));
  adShowing = true;
  listener({type:'GET_VIDEO_STATE'}, {}, reply => assert.equal(reply.adShowing,true));
  assert.equal(writes, 0);
});
