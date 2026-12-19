import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { extractSentenceContext } from '../shared/sentence-context.js';

test('点击 Shadow DOM 插槽中的元素时，查找选区不会循环', () => {
  const source = readFileSync(new URL('../content.js', import.meta.url), 'utf8')
    .replace('// ---------- 触发逻辑 ----------', `
      pointer = { x: 10, y: 10 };
      globalThis.activeRange = getActiveRange();
      // ---------- 触发逻辑 ----------`);
  const host = { contains: node => node === slotted };
  const slotted = { parentElement: host };
  host.shadowRoot = {
    getSelection: () => null,
    contains: () => false,
    elementFromPoint: () => slotted
  };
  const context = {
    document: { elementFromPoint: () => host, addEventListener() {} },
    window: { addEventListener() {}, getSelection: () => null },
    location: { protocol: 'https:', pathname: '/' },
    chrome: { runtime: { onMessage: { addListener() {} } }, storage: { local: { async get() { return {}; } } } }
  };
  runInNewContext(source, context, { timeout: 1000 });
  assert.equal(context.activeRange, null);
});

test('PDF 文字层的定位片段与跨行文本被拼成完整原句', () => {
  const source = readFileSync(new URL('../content.js', import.meta.url), 'utf8')
    .replace('// ---------- 触发逻辑 ----------', 'globalThis.readSelectionWindow = getSelectionWindow;\n  // ---------- 触发逻辑 ----------');
  let document;
  function element(tagName, style, rect, ...children) {
    const node = { nodeType: 1, tagName, style, childNodes: children, parentElement: null,
      getRootNode: () => document, closest: () => null, getBoundingClientRect: () => rect,
      contains(target) { return target === this || this.childNodes.some(child => child === target || child.contains?.(target)); }
    };
    Object.defineProperty(node, 'textContent', { get: () => children.map(child => child.textContent ?? child.data ?? '').join('') });
    for (const child of children) child.parentElement = node;
    return node;
  }
  const text = data => ({ nodeType: 3, data, parentElement: null });
  const first = text('That’');
  const selected = text('s not the impression you would get from the thousands of websites and');
  const last = text('popular books that claim to give advice on English grammar.');
  const runStyle = { display: 'block', position: 'absolute' };
  const rect = (top) => ({ top, bottom: top + 20, height: 20, left: 0, right: 100 });
  const layer = element('DIV', { display: 'block', position: 'absolute' }, rect(0),
    element('SPAN', runStyle, rect(100), first), element('SPAN', runStyle, rect(100), selected),
    element('SPAN', runStyle, rect(120), last));
  const body = element('BODY', { display: 'block', position: 'static' }, rect(0), layer);
  document = {
    body, documentElement: body, activeElement: null, addEventListener() {},
    createRange() {
      let container;
      return { selectNodeContents(node) { container = node; }, toString() { return container.textContent; } };
    }
  };
  const context = {
    document, window: { addEventListener() {} }, location: {protocol:'https:',pathname:'/'},
    Node: { TEXT_NODE:3, ELEMENT_NODE:1 }, getComputedStyle: node => node.style,
    chrome: { runtime: { onMessage: { addListener() {} } }, storage: { local: { async get() { return {}; } } } }
  };
  runInNewContext(source, context);
  const start = selected.data.indexOf('impression');
  const range = { collapsed:false, startContainer:selected, endContainer:selected, startOffset:start,
    endOffset:start + 'impression'.length, toString:()=>'impression', getBoundingClientRect:()=>rect(100) };
  const payload = context.readSelectionWindow(range);
  assert.equal(payload.word, 'impression');
  assert.equal(payload.textWindow.slice(payload.startOffset, payload.endOffset), 'impression');
  assert.equal(extractSentenceContext(payload.textWindow, payload.startOffset, payload.endOffset).sentence,
    'That’s not the impression you would get from the thousands of websites and popular books that claim to give advice on English grammar.');
});

test('指向 PDF 文字片段时拼回同一单词，保留手动选区和相隔的词', () => {
  const source = readFileSync(new URL('../content.js', import.meta.url), 'utf8')
    .replace('// ---------- 触发逻辑 ----------', `
      globalThis.pointAt = (node, x) => { document.currentNode = node; pointer = {x, y:110}; return pointedWord(); };
      globalThis.readSelectionWindow = getSelectionWindow;
      // ---------- 触发逻辑 ----------`);
  function fixture(firstPart, gap = 0, {prefixText='about ',secondText='ddly',suffixText=' details.'} = {}) {
    let document;
    const rect = (left, width) => ({left,right:left + width,top:100,bottom:120,width,height:20});
    function text(data) { return {nodeType:3,data,parentElement:null}; }
    function element(tagName, style, bounds, ...children) {
      const node = {nodeType:1,tagName,style,childNodes:children,parentElement:null,
        getRootNode:()=>document,closest:()=>null,getBoundingClientRect:()=>bounds,
        contains(target){return target===this||this.childNodes.some(child=>child===target||child.contains?.(target));}};
      Object.defineProperty(node,'textContent',{get:()=>children.map(child=>child.textContent??child.data??'').join('')});
      for(const child of children)child.parentElement=node;
      return node;
    }
    const prefix=text(prefixText), first=text(firstPart), second=text(secondText), suffix=text(suffixText);
    const style={display:'block',position:'absolute'}, staticStyle={display:'block',position:'static'};
    const p=prefixText.length*8, secondLeft=p+firstPart.length*8+gap, suffixLeft=secondLeft+second.data.length*8;
    const layer=element('DIV',staticStyle,rect(0,250),
      element('SPAN',style,rect(0,p),prefix),element('SPAN',style,rect(p,firstPart.length*8),first),
      element('SPAN',style,rect(secondLeft,second.data.length*8),second),element('SPAN',style,rect(suffixLeft,80),suffix));
    const body=element('BODY',staticStyle,rect(0,400),layer);
    document={body,documentElement:body,activeElement:null,addEventListener(){},
      caretPositionFromPoint(){return {offsetNode:this.currentNode};},
      createRange(){
        return {
          setStart(node,offset){this.startContainer=node;this.startOffset=offset;},
          setEnd(node,offset){this.endContainer=node;this.endOffset=offset;},
          selectNodeContents(node){this.contents=node;},
          get collapsed(){return this.startContainer===this.endContainer&&this.startOffset===this.endOffset;},
          toString(){return this.contents?this.contents.textContent:this.startContainer.data.slice(this.startOffset,this.endOffset);},
          getClientRects(){
            if(this.startContainer.noSingleCharRect && this.endOffset-this.startOffset===1)return [];
            const base=this.startContainer.parentElement.getBoundingClientRect().left;
            return [rect(base+this.startOffset*8,(this.endOffset-this.startOffset)*8)];
          },
          getBoundingClientRect(){return this.getClientRects()[0];}
        };
      }
    };
    const context={document,window:{addEventListener(){}},location:{protocol:'https:',pathname:'/'},
      Node:{TEXT_NODE:3,ELEMENT_NODE:1},NodeFilter:{SHOW_TEXT:4},getComputedStyle:node=>node.style,
      chrome:{runtime:{onMessage:{addListener(){}}},storage:{local:{async get(){return {};}}}}
    };
    runInNewContext(source,context);
    return {context,document,first,second,firstX:p,secondX:secondLeft};
  }

  const joined=fixture('fi');
  for(const [node,x] of [[joined.first,joined.firstX],[joined.second,joined.secondX]]){
    const payload=joined.context.pointAt(node,x+1);
    assert.equal(payload.word,'fiddly');
    assert.equal(payload.textWindow.slice(payload.startOffset,payload.endOffset),'fiddly');
    assert.equal(extractSentenceContext(payload.textWindow,payload.startOffset,payload.endOffset).sentence,'about fiddly details.');
  }
  const manual=joined.document.createRange();manual.setStart(joined.first,0);manual.setEnd(joined.first,2);
  assert.equal(joined.context.readSelectionWindow(manual).word,'fi');

  const separated=fixture('fi',12);
  assert.equal(separated.context.pointAt(separated.first,separated.firstX+1).word,'fi');
  const combinedGlyph=fixture('fi');combinedGlyph.first.noSingleCharRect=true;
  assert.equal(combinedGlyph.context.pointAt(combinedGlyph.first,combinedGlyph.firstX+1).word,'fiddly');
  const ligature=fixture('ﬁ');
  const restored=ligature.context.pointAt(ligature.first,ligature.firstX+1);
  assert.equal(restored.word,'fiddly');
  assert.equal(restored.textWindow.slice(restored.startOffset,restored.endOffset),'ﬁddly');

  const japanese=fixture('日',0,{prefixText:'私は',secondText:'本',suffixText:'です。'});
  const jpWord=japanese.context.pointAt(japanese.first,japanese.firstX+1);
  assert.equal(jpWord.word,'日本');
  assert.equal(extractSentenceContext(jpWord.textWindow,jpWord.startOffset,jpWord.endOffset).sentence,'私は日本です。');
});

test('开放的 Shadow DOM 内可以读取选词所在的完整句子', () => {
  const source = readFileSync(new URL('../content.js', import.meta.url), 'utf8')
    .replace('// ---------- 触发逻辑 ----------', 'globalThis.readSelectionWindow = getSelectionWindow;\n  // ---------- 触发逻辑 ----------');
  const body = {}, text = { nodeType:3, data:'The cat sleeps.' };
  const span = { nodeType:1, tagName:'SPAN', parentElement:null, childNodes:[text],
    closest:()=>null, getRootNode:()=>shadow, contains:node=>node===text };
  const shadow = { nodeType:11, host:{}, childNodes:[span],
    contains:node=>node===text||node===span, textContent:text.data };
  text.parentElement=span;span.parentNode=shadow;
  const document = { body, documentElement:body, activeElement:null, addEventListener(){},
    createRange(){let root;return {selectNodeContents(node){root=node;},toString(){return root.textContent;}};}
  };
  const context={document,window:{addEventListener(){}},location:{protocol:'https:',pathname:'/'},
    Node:{TEXT_NODE:3,ELEMENT_NODE:1},getComputedStyle:()=>({display:'inline',position:'static'}),
    chrome:{runtime:{onMessage:{addListener(){}}},storage:{local:{async get(){return {};}}}}
  };
  runInNewContext(source,context);
  const range={collapsed:false,startContainer:text,endContainer:text,startOffset:4,endOffset:7,
    toString:()=> 'cat',getBoundingClientRect:()=>({})};
  const payload=context.readSelectionWindow(range);
  assert.equal(payload.word,'cat');
  assert.equal(extractSentenceContext(payload.textWindow,payload.startOffset,payload.endOffset).sentence,'The cat sleeps.');
});
