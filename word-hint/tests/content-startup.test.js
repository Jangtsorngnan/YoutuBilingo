import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../content.js", import.meta.url), "utf8");

test("字幕配对窗口使用同步的 Hint 客户端", () => {
  const paired = readFileSync(new URL("../../extension/word-hint-client.js", import.meta.url), "utf8");
  assert.equal(paired, "// Generated from word-hint/content.js; edit that source.\n" + source);
});

test("加载网页时不创建划词悬浮窗", async () => {
  let created = 0;
  const document = {
    addEventListener() {},
    createElement() { created++; return {}; }
  };
  runInNewContext(source, {
    window: { addEventListener() {} }, document, Date, location: {protocol:"https:",pathname:"/"},
    chrome: {
      runtime: { onMessage: { addListener() {} } },
      storage: { local: { async get() { return {}; } } }
    }
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(created, 0);
});

function shortcutHarness() {
 const events={},calls=[],messages=[],timers=new Map(),buttons={};
 let now=10000, nextId=0;
 const input={closest:()=>input}, text={closest:()=>null};
 const script=source.replace('// ---------- 触发逻辑 ----------',`getSelectionWindow=()=>testSelection;pointedWord=()=>testHover;startLookup=payload=>testCalls.push(payload);loadConfig=async()=>config;globalThis.configure=values=>Object.assign(config,values);`);
 const context={
  testSelection:null,testHover:{word:'hovered',textWindow:'A hovered word.'},testCalls:calls,
  Node:{TEXT_NODE:3},Date:{now:()=>now},location:{protocol:'https:',pathname:'/'},
  setTimeout(fn,delay){const id=++nextId;timers.set(id,{fn,at:now+delay});return id;},
  clearTimeout(id){timers.delete(id);},
  document:{addEventListener(type,listener){events[`doc:${type}`]=listener;},
   documentElement:{appendChild(){}}, createElement(){
    const shadow={set innerHTML(_value){},querySelectorAll(){return Object.values(buttons);},querySelector(selector){return selector.includes('lookup')?buttons.lookup:buttons.translate;}};
    for(const action of ['lookup','translate'])buttons[action]={dataset:{action},listeners:{},addEventListener(type,fn){this.listeners[type]=fn;}};
    return {style:{},remove(){},attachShadow(){this.shadowRoot=shadow;return shadow;},contains(node){return node===this;}};
   }},
  window:{addEventListener(type,listener){events[`win:${type}`]=listener;}},
  chrome:{runtime:{onMessage:{addListener(){}},async sendMessage(message){messages.push(message);return {ok:true};}},storage:{local:{async get(){return {};}}}}
 };
 runInNewContext(script,context);
 const dispatch=(type,event={},surface='win')=>events[`${surface}:${type}`]({target:text,preventDefault(){},...event});
 const advance=ms=>{
  const end=now+ms;
  while(true){
   const due=[...timers.entries()].filter(([,timer])=>timer.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
   if(!due)break;
   now=due[1].at;timers.delete(due[0]);due[1].fn();
  }
  now=end;
 };
 const tapAlt=target=>{dispatch('keydown',{key:'Alt',target});dispatch('keyup',{key:'Alt',target});};
 return {context,calls,messages,dispatch,advance,tapAlt,input,text,buttons};
}

test('Alt 单按查词，双按翻译选区或鼠标所在整句',()=>{
 const h=shortcutHarness();
 h.tapAlt(h.input);h.advance(299);assert.equal(h.calls.length,0);
 h.advance(1);assert.equal(h.calls.length,1);assert.equal(h.calls[0].word,'hovered');assert.equal(h.calls[0].action,undefined);
 h.tapAlt(h.input);h.advance(200);h.tapAlt(h.input);h.advance(400);
 assert.equal(h.calls.length,2);assert.equal(h.calls[1].action,'translate');assert.equal(h.calls[1].translateSentence,true);
 h.context.testSelection={word:'selected'};h.context.testHover=null;
 h.tapAlt(h.text);h.advance(100);h.tapAlt(h.text);h.advance(400);
 assert.equal(h.calls.length,3);assert.equal(h.calls[2].word,'selected');assert.equal(h.calls[2].action,'translate');assert.equal(h.calls[2].translateSentence,undefined);
 h.context.testSelection={word:'selected input',formSelection:true};
 h.tapAlt(h.input);h.advance(300);assert.equal(h.calls[3].word,'selected input');
 h.context.testSelection={word:'stale page selection'};h.context.testHover={word:'pointed'};
 h.tapAlt(h.input);h.advance(300);assert.equal(h.calls[4].word,'pointed');
});

test('长选区单按 Alt 只发送一次，保留选区供后台分流',()=>{
 const h=shortcutHarness();
 h.context.testSelection={word:'one two three four five',textWindow:'one two three four five',startOffset:0,endOffset:23};
 h.tapAlt(h.text);h.advance(300);
 assert.equal(h.calls.length,1);
 assert.equal(h.calls[0].word,'one two three four five');
 assert.equal(h.calls[0].translateSentence,undefined);
 h.advance(500);assert.equal(h.calls.length,1);
});

test('自定义组合键支持大写按键并与长按 Ctrl 协同',()=>{
 const h=shortcutHarness();
 h.context.configure({lookupHotkey:{key:'k',ctrlKey:true,altKey:false,shiftKey:true,metaKey:false},lookupHotkeyTaps:1,
  translateHotkeyEnabled:false});
 h.dispatch('keydown',{key:'Control'});
 h.dispatch('keydown',{key:'Shift',ctrlKey:true,shiftKey:true});
 h.dispatch('keydown',{key:'K',ctrlKey:true,shiftKey:true});
 h.dispatch('keyup',{key:'K',ctrlKey:true,shiftKey:true});
 h.dispatch('keyup',{key:'Shift',ctrlKey:true});h.dispatch('keyup',{key:'Control'});h.advance(600);
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].word,'hovered');assert.equal(h.messages.length,0);
});

test('仅启用快捷键和双击时，普通鼠标松开不读取选区',()=>{
 const h=shortcutHarness();
 h.context.configure({lookupDoubleClick:true});
 let reads=0;
 Object.defineProperty(h.context,'testSelection',{get(){reads++;return {word:'selected'};}});
 h.dispatch('mouseup',{},'doc');
 assert.equal(reads,0);
 h.dispatch('dblclick',{},'doc');
 assert.equal(reads,1);
 assert.equal(h.calls[0].word,'selected');
});

test('自动触发按词数分流，双击单词与自动查词不会重复',()=>{
 const h=shortcutHarness();
 h.context.configure({lookupAutoSelect:true,translateAutoSelect:true,lookupDoubleClick:true});
 h.context.testSelection={word:'one two three four'};
 h.dispatch('mouseup',{},'doc');h.advance(300);
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].action,undefined);
 h.context.testSelection={word:'one two three four five'};
 h.dispatch('mouseup',{},'doc');h.advance(300);
 assert.equal(h.calls.length,2);assert.equal(h.calls[1].action,'translate');
 h.context.testSelection={word:'単語'};
 h.dispatch('mouseup',{},'doc');h.advance(80);h.dispatch('mouseup',{},'doc');h.dispatch('dblclick',{},'doc');h.advance(400);
 assert.equal(h.calls.length,3);assert.equal(h.calls[2].word,'単語');assert.equal(h.calls[2].action,undefined);
});

test('划词按钮按各自设置显示，点击使用原始选区',()=>{
 const h=shortcutHarness();
 h.context.configure({lookupSelectionButton:true,translateSelectionButton:true});
 h.context.testSelection={word:'chosen phrase'};
 h.dispatch('mouseup',{},'doc');
 assert.equal(h.buttons.lookup.hidden,false);assert.equal(h.buttons.translate.hidden,false);
 h.context.testSelection={word:'changed'};
 h.buttons.translate.listeners.click();
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].word,'chosen phrase');assert.equal(h.calls[0].action,'translate');
});

test('整句翻译返回时窗口标题仍显示指向的单词',()=>{
 const nodes={'.wh-word':{},'.wh-speak':{},'.wh-root':{style:{}},'.wh-result':{},'.wh-status':{},'.wh-copy-prompt':{}};
 const sentenceNode={};
 nodes['.wh-preview']={style:{},querySelector(){return sentenceNode;}};
 let receive;
 const port={onMessage:{addListener(fn){receive=fn;}},onDisconnect:{addListener(){}},postMessage(){}};
 const script=source.replace('// ---------- 触发逻辑 ----------',`
   host={style:{}};root={querySelector:selector=>testNodes[selector]};ensureHost=()=>host;
   positionNear=()=>{};closePort=()=>{};scheduleRender=()=>{};loadConfig=async()=>config;loadStoredPosition=async()=>{};
   globalThis.testStart=startLookup;globalThis.testSpoken=()=>lastSpokenText;
 `);
 const context={testNodes:nodes,location:{protocol:'https:',pathname:'/'},
  document:{addEventListener(){}},window:{addEventListener(){}},
  chrome:{runtime:{onMessage:{addListener(){}},connect(){return port;}},storage:{local:{async get(){return {};}}}}
 };
 runInNewContext(script,context);
 context.testStart({word:'test',textWindow:'This is a test.',startOffset:10,endOffset:14,action:'translate',translateSentence:true});
 assert.equal(nodes['.wh-word'].textContent,'test');
 receive({type:'start',taskId:'1',word:'This is a test.',sentence:'This is a test.',provider:'own'});
 receive({type:'done',taskId:'1',word:'This is a test.',sentence:'This is a test.',text:'这是一个测试。'});
 assert.equal(nodes['.wh-word'].textContent,'test');
 assert.equal(sentenceNode.textContent,'This is a test.');
 assert.equal(context.testSpoken(),'This is a test.');
});

test('双击 Ctrl 只朗读一次，单独长按不朗读',()=>{
 const h=shortcutHarness();
 const down=()=>h.dispatch('keydown',{key:'Control'});
 const up=()=>h.dispatch('keyup',{key:'Control'});
 down();h.advance(800);up();h.advance(400);assert.equal(h.messages.length,0);
 down();up();h.advance(150);down();up();h.advance(400);
 assert.deepEqual(h.messages.map(m=>m.type),['WH_SPEAK']);
 assert.equal(h.messages[0].text,'hovered');assert.equal(h.calls.length,0);
});

test('常见组合键、拖选、失焦和自动重复不触发查询或朗读',()=>{
 const h=shortcutHarness();
 h.dispatch('keydown',{key:'Control'});h.dispatch('keydown',{key:'c',ctrlKey:true});h.advance(500);h.dispatch('keyup',{key:'Control'});
 h.dispatch('keydown',{key:'Alt'});h.dispatch('keydown',{key:'Tab',altKey:true});h.dispatch('keyup',{key:'Alt'});h.advance(300);
 h.tapAlt(h.text);h.dispatch('keydown',{key:'x'});h.advance(300);
 h.dispatch('keydown',{key:'Alt'});h.dispatch('mousedown',{altKey:true});h.dispatch('mouseup',{},'doc');h.dispatch('keyup',{key:'Alt'});h.advance(300);
 h.tapAlt(h.text);h.dispatch('blur');h.advance(300);
 h.dispatch('keydown',{key:'Control'});h.dispatch('keydown',{key:'Control',repeat:true});h.dispatch('blur');h.advance(500);
 assert.equal(h.calls.length,0);assert.equal(h.messages.length,0);
});

test('遮盖层下的文字仍可通过鼠标指向取词',()=>{
 const sourceWithHooks=source.replace('// ---------- 触发逻辑 ----------',`globalThis.pointed=pointedWord;pointer={x:12,y:12};getSelectionWindow=range=>({word:range.node.data.slice(range.start,range.end)});`);
 const body={},html={},overlay={closest:()=>null,getRootNode:()=>({})},underlying={closest:()=>null,getRootNode:()=>({})};
 const node={nodeType:3,data:'hello world',parentElement:underlying};
 const context={Node:{TEXT_NODE:3},NodeFilter:{SHOW_TEXT:4},location:{protocol:'https:',pathname:'/'},
  window:{addEventListener(){}},document:{body,documentElement:html,addEventListener(){},
   elementsFromPoint:()=>[overlay,underlying,body],
   createTreeWalker(el){let done=false;return {nextNode(){if(done||el!==underlying)return null;done=true;return node;}};},
   createRange(){return {setStart(n,i){this.node=n;this.start=i;},setEnd(_n,i){this.end=i;},getClientRects(){return this.start===0?[{left:10,right:20,top:10,bottom:20}]:[];}};}
  },chrome:{runtime:{onMessage:{addListener(){}}},storage:{local:{async get(){return {};}}}}
 };
 runInNewContext(sourceWithHooks,context);
 assert.equal(context.pointed().word,'hello');
 // The player only reports its controls; the subtitle tree is absent from hit testing.
 const subtitles={};
 context.document.getElementById=id=>id==='vct-bilingual-overlay'?{shadowRoot:subtitles}:null;
 context.document.elementsFromPoint=()=>[overlay];
 context.getComputedStyle=()=>({visibility:'visible'});
 const walk=context.document.createTreeWalker;
 context.document.createTreeWalker=el=>walk(el===subtitles?underlying:el);
 assert.equal(context.pointed().word,'hello');
 context.getComputedStyle=()=>({visibility:'hidden'});
 assert.equal(context.pointed(),null);
});

test("a paired caption frame restores keyboard focus only for real mouse hover on subtitle text", async () => {
  const events = new Map();
  const caption = {closest: () => caption};
  const control = {closest: () => null};
  let focused = false, focusCalls = 0;
  const document = {currentScript:{src:"chrome-extension://test/word-hint-client.js"},visibilityState:"visible",
    hasFocus:()=>focused,addEventListener:(type, listener)=>events.set(type,listener)};
  const window = {addEventListener(){}, focus(){focused=true;focusCalls++;}};
  await runInNewContext(source, {
    document, window, location:{protocol:"chrome-extension:"},
    chrome:{storage:{local:{async get(){return {companionExtensionId:"test"};}}},
      runtime:{onMessage:{addListener(){}},async sendMessage(){return {config:{}};}}}
  });
  const hover=(overrides={})=>events.get("pointermove")({isTrusted:true,pointerType:"mouse",buttons:0,target:caption,clientX:20,clientY:30,...overrides});
  hover({isTrusted:false});hover({pointerType:"touch"});hover({buttons:1});hover({target:control});
  assert.equal(focusCalls,0);
  hover();hover();
  assert.equal(focusCalls,1);
  focused=false;document.visibilityState="hidden";hover();
  assert.equal(focusCalls,1);
});
