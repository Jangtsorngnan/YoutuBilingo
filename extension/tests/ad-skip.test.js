import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('clicks only a visible enabled YouTube ad skip control and honors the switch', async () => {
  const source = readFileSync(new URL('../content.js',import.meta.url),'utf8');
  let skip, changed, clicks = 0;
  const button = {
    disabled:false, getAttribute(){return null;}, getClientRects(){return [{}];}, click(){clicks++;}
  };
  const player = { querySelectorAll(){ return [button]; } };
  const document = {
    querySelector(selector) { return selector === '#movie_player' ? player : null; },
    addEventListener() {}
  };
  runInNewContext(source, {
    window:{}, document, location:{href:'https://www.youtube.com/watch?v=demo'}, URL,
    chrome:{runtime:{sendMessage:async()=>({ok:true,values:{autoSkipAds:true}}),onMessage:{addListener(fn){changed=fn;}}},storage:{
      local:{get:async key=>key==='settings'?{settings:{autoSkipAds:true}}:{}},
      onChanged:{addListener(){}}
    }}, performance:{setResourceTimingBufferSize(){}},
    setInterval(fn,ms){if(ms===400) skip=fn;}, setTimeout(){}
  });
  await Promise.resolve();
  button.disabled=true; skip(); assert.equal(clicks,0);
  button.disabled=false; skip(); skip(); assert.equal(clicks,1);
  changed({type:'SET_OVERLAY',autoSkipAds:false,enabled:false},{},()=>{}); skip(); assert.equal(clicks,1);
});
