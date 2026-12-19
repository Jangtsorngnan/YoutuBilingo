import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {geminiPage} from '../shared/gemini-page.js';
import {geminiChatUrl} from '../shared/deepseek-bridge.js';

test('Gemini accepts only its own conversation URLs',()=>{
  assert.ok(geminiChatUrl('https://gemini.google.com/app/123abc'));
  assert.equal(geminiChatUrl('https://gemini.google.com.evil.test/app/123'),null);
  assert.equal(geminiChatUrl('https://gemini.google.com/settings'),null);
});

test('Gemini sends once and reads the matching completed response',async()=>{
  let message='', sent=0, reply;
  const element=(name,click=()=>{})=>({isConnected:true,innerText:name,getClientRects:()=>[1],getAttribute:key=>key==='aria-label'?name:null,classList:{contains:()=>false},click});
  const flash=element('Gemini 3 Flash'), medium=element('Medium');
  flash.getAttribute=key=>key==='aria-label'?'Gemini 3 Flash':key==='aria-selected'?'true':null;
  medium.getAttribute=key=>key==='aria-label'?'Medium':key==='aria-selected'?'true':null;
  const editor=element(''); editor.focus=()=>{}; editor.dispatchEvent=()=>{}; Object.defineProperty(editor,'innerText',{get:()=>message});
  const send=element('Send message',()=>{sent++;message='';reply=element('VCT-12345678-B1of1\n译文：\n[1]你好');});
  const context={setTimeout:fn=>fn(), InputEvent:class{},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},document:{
    querySelectorAll(selector){if(selector.includes('aria-modal'))return [];if(selector.startsWith('rich-textarea'))return [editor];if(selector.startsWith('model-response'))return reply?[reply]:[];return [flash,medium,send];},
    createRange:()=>({selectNodeContents(){}}),execCommand(_command,_ui,value){message=value;return true;}
  }};
  const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
  const payload={id:'test',marker:'VCT-12345678-B1of1',prompt:'VCT-12345678-B1of1 hello'};
  const submitted=await run('send',payload);assert.equal(submitted.ok,true);assert.equal(sent,1);
  const result=await run('read',{...payload,beforeReplies:submitted.beforeReplies});assert.equal(result.ok,true);assert.match(result.text,/你好/u);
});

test('Gemini selects visible menu buttons even when they omit menu roles',async()=>{
  let message='',menu='',model='Pro',level='High',sent=0,waits=0,openedAt=0;
  const control=(label,click)=>({isConnected:true,innerText:label,getClientRects:()=>[1],getAttribute:key=>key==='aria-label'?label:null,classList:{contains:()=>false},click});
  const editor=control('');editor.focus=()=>{};editor.dispatchEvent=()=>{};Object.defineProperty(editor,'innerText',{get:()=>message});
  const context={setTimeout:fn=>{waits++;fn();},InputEvent:class{},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},document:{
    querySelectorAll(selector){
      if(selector.includes('aria-modal'))return [];if(selector.startsWith('rich-textarea'))return [editor];if(selector.startsWith('model-response'))return [];
      const controls=[control(`模型 ${model}`,()=>{menu='model';openedAt=waits;}),control(`思考 ${level}`,()=>{menu='thinking';openedAt=waits;}),control('Send message',()=>{sent++;message='';})];
      if(menu==='model' && waits-openedAt>=3)controls.push(control('Gemini 3 Flash',()=>{model='Flash';menu='';}));
      if(menu==='thinking' && waits-openedAt>=3)controls.push(control('Medium',()=>{level='Medium';menu='';}));
      return controls;
    },createRange:()=>({selectNodeContents(){}}),execCommand(_command,_ui,value){message=value;return true;}
  }};
  const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
  const result=await run('send',{id:'x',marker:'VCT-12345678-B1of1',prompt:'VCT-12345678-B1of1 test'});
  assert.equal(result.ok,true);assert.equal(model,'Flash');assert.equal(level,'Medium');assert.equal(sent,1);
});

test('Gemini waits for the selector and accepts the combined Flash Medium control',async()=>{
  let message='', waits=0, sent=0, pickerClicks=0;
  const control=(name,click=()=>{})=>({isConnected:true,innerText:name,getClientRects:()=>[1],getAttribute:key=>key==='aria-label'?name:null,classList:{contains:()=>false},click});
  const editor=control('');editor.focus=()=>{};editor.dispatchEvent=()=>{};Object.defineProperty(editor,'innerText',{get:()=>message});
  const picker=control('Flash Medium',()=>pickerClicks++);
  const send=control('Send message',()=>{sent++;message='';});
  const context={setTimeout:fn=>{waits++;fn();},InputEvent:class{},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},document:{
    querySelectorAll(selector){if(selector.includes('aria-modal'))return [];if(selector.startsWith('rich-textarea'))return [editor];if(selector.startsWith('model-response'))return [];return waits>=3?[picker,send]:[send];},
    createRange:()=>({selectNodeContents(){}}),execCommand(_command,_ui,value){message=value;return true;}
  }};
  const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
  const result=await run('send',{id:'delayed',marker:'VCT-12345678-B1of1',prompt:'VCT-12345678-B1of1 test'});
  assert.equal(result.ok,true);assert.equal(sent,1);assert.equal(pickerClicks,0);
});

test('Gemini selects the second Everyday help / Hydrogen option and Medium in the current menu',async()=>{
  let message='',menu='',model='3.1 Pro',level='High',sent=0;
  const control=(name,click=()=>{})=>({isConnected:true,innerText:name,getClientRects:()=>[1],getAttribute:key=>key==='aria-label'?name:null,classList:{contains:()=>false},click});
  const editor=control('');editor.focus=()=>{};editor.dispatchEvent=()=>{};Object.defineProperty(editor,'innerText',{get:()=>message});
  const context={setTimeout:fn=>fn(),InputEvent:class{},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},document:{
    querySelectorAll(selector){
      if(selector.includes('aria-modal'))return [];if(selector.startsWith('rich-textarea'))return [editor];if(selector.startsWith('model-response'))return [];
      const controls=[control(`${model} ${level}`,()=>{menu=menu?'':'model';}),control('Send message',()=>{sent++;message='';})];
      if(menu==='model')controls.push(control('Quick answers\n3.5 Flash-Lite'),control('Everyday help\n4 Hydrogen',()=>{model='Hydrogen';menu='';}),control('Detailed research\n3.1 Pro'),control('Code & analysis\n4 Argon'),control('Thinking level',()=>{menu='thinking';}));
      if(menu==='thinking')controls.push(control('Low',()=>{level='Low';menu='';}),control('Medium',()=>{level='Medium';menu='';}));
      return controls;
    },createRange:()=>({selectNodeContents(){}}),execCommand(_command,_ui,value){message=value;return true;}
  }};
  const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
  const result=await run('send',{id:'new-menu',marker:'VCT-12345678-B1of1',prompt:'VCT-12345678-B1of1 test'});
  assert.equal(result.ok,true);assert.equal(model,'Hydrogen');assert.equal(level,'Medium');assert.equal(sent,1);
});

test('Gemini uses the current model if the page does not expose a selector',async()=>{
  let message='',sent=0;
  const control=(name,click=()=>{})=>({isConnected:true,innerText:name,getClientRects:()=>[1],getAttribute:key=>key==='aria-label'?name:null,classList:{contains:()=>false},click});
  const editor=control('');editor.focus=()=>{};editor.dispatchEvent=()=>{};Object.defineProperty(editor,'innerText',{get:()=>message});
  const send=control('Send prompt',()=>{sent++;message='';});
  const context={setTimeout:fn=>fn(),InputEvent:class{},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},document:{
    querySelectorAll(selector){if(selector.includes('aria-modal'))return [];if(selector.startsWith('rich-textarea'))return [editor];if(selector.startsWith('model-response'))return [];return [send];},
    createRange:()=>({selectNodeContents(){}}),execCommand(_command,_ui,value){message=value;return true;}
  }};
  const result=await vm.runInNewContext(`(${geminiPage.toString()})`,context)('send',{id:'current',marker:'VCT-12345678-B1of1',prompt:'测试'});
  assert.equal(result.ok,true);assert.equal(sent,1);
});

for (const [expectedArea, desired] of [['切分','Medium'],['译文','Medium']]) test(`Gemini chooses ${desired} in the Flash thinking submenu for ${expectedArea}`,async()=>{
  let message='',menu='',level='High',sent=0;
  const control=(name,click=()=>{})=>({isConnected:true,innerText:name,getClientRects:()=>[1],getAttribute:key=>key==='aria-label'?name:null,classList:{contains:()=>false},click});
  const editor=control('');editor.focus=()=>{};editor.dispatchEvent=()=>{};Object.defineProperty(editor,'innerText',{get:()=>message});
  const picker=control('Flash',()=>{menu='model';});
  const send=control('Send message',()=>{sent++;message='';});
  const context={setTimeout:fn=>fn(),InputEvent:class{},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},document:{
    querySelectorAll(selector){
      if(selector.includes('aria-modal'))return [];if(selector.startsWith('rich-textarea'))return [editor];if(selector.startsWith('model-response'))return [];
      const controls=[picker,send];
      if(menu==='model')controls.push(control('3.8 Flash\nAll-around help'),control('Thinking level',()=>{menu='thinking';}));
      if(menu==='thinking')controls.push(control('Low\nFast thinking',()=>{level='Low';menu='';}),control('Medium\nBalanced thinking',()=>{level='Medium';menu='';}));
      return controls;
    },createRange:()=>({selectNodeContents(){}}),execCommand(_command,_ui,value){message=value;return true;}
  }};
  const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
  const result=await run('send',{id:'nested',marker:'VCS-07bd7880-B1',prompt:'VCS-07bd7880-B1 1:word',expectedArea});
  assert.equal(result.ok,true);assert.equal(level,desired);assert.equal(sent,1);
});

test('Gemini reads a repeated answer after navigation but rejects a different batch',async()=>{
 const marker='VCT-12345678-B1of12';
 const value=`${marker}\n译文：[1]你好`;
 const element=value=>({innerText:value,isConnected:true,getClientRects:()=>[1],closest:()=>null});
 let answers=[element(value),element('VCT-12345678-B10of12\n译文：[1]错误')];
 const context={setTimeout:fn=>fn(),document:{querySelectorAll(selector){if(selector.includes('aria-modal'))return [];if(selector.startsWith('model-response'))return answers;return [];}}};
 const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
 const before=value.replace(/\s+/gu,' ').trim();
 let result=await run('read',{id:'after-navigation',marker,beforeReplies:[before]});
 assert.equal(result.pending,true);
 answers.push(element(value));
 result=await run('read',{id:'after-navigation',marker,beforeReplies:[before]});
 assert.equal(result.ok,true);assert.equal(result.text,value);
});

test('Gemini reads a marked repair from a response container and reports a different batch',async()=>{
 const marker='VCS-07bd7880-B1';
 let answer={innerText:`批次标识: ${marker}\n4:Wassington => Washington,/ 10:Buddhism, => Buddhism,/`,isConnected:true,getClientRects:()=>[1],closest:()=>null,matches:()=>true,querySelector:()=>null};
 const context={setTimeout:fn=>fn(),document:{querySelectorAll(selector){if(selector.includes('aria-modal'))return [];if(selector.startsWith('model-response'))return [answer];return [];}}};
 const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
 const result=await run('read',{id:'repair',marker,beforeReplies:[]});
 assert.equal(result.ok,true);assert.match(result.text,/Washington/u);
 answer.innerText='批次标识: VCS-12345678-B1\n1:word => word,';
 const mismatch=await run('read',{id:'repair',marker,beforeReplies:[]});
 assert.equal(mismatch.pending,true);assert.match(mismatch.error,/VCS-07bd7880-B1/u);assert.match(mismatch.error,/VCS-12345678-B1/u);
});

test('Gemini reads a new markerless follow-up while ignoring earlier responses',async()=>{
 let input='',sent=0;
 const element=(value,click=()=>{})=>({innerText:value,isConnected:true,getClientRects:()=>[1],getAttribute:key=>key==='aria-label'?value:null,classList:{contains:()=>false},closest:()=>null,click});
 const old=element('VCT-12345678-B1of1\n译文：[1]旧译'),answers=[old];
 const editor=element('');editor.focus=()=>{};editor.dispatchEvent=()=>{};Object.defineProperty(editor,'innerText',{get:()=>input});
 const picker=element('Flash Medium'),send=element('Send message',()=>{sent++;input='';});
 const context={setTimeout:fn=>fn(),InputEvent:class{},window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},document:{
   querySelectorAll(selector){if(selector.includes('aria-modal'))return [];if(selector.startsWith('rich-textarea'))return [editor];if(selector.startsWith('model-response'))return answers;return [picker,send];},
   createRange:()=>({selectNodeContents(){}}),execCommand(_command,_ui,value){input=value;return true;}
 }};
 const run=vm.runInNewContext(`(${geminiPage.toString()})`,context);
 const payload={id:'followup',marker:'VCT-12345678-B1of1',prompt:'批次标识: VCT-12345678-B1of1\n仍缺第 2 条。',followup:true};
 const result=await run('send',payload);assert.equal(result.ok,true);assert.equal(sent,1);
 assert.equal((await run('read',{...payload,beforeReplies:result.beforeReplies})).pending,true);
 answers.push(element('更正：\n[2]补译'));
 assert.equal((await run('read',{...payload,beforeReplies:result.beforeReplies})).text,'更正：\n[2]补译');
});
