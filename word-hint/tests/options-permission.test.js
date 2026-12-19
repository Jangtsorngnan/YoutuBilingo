import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { normalizeLookupSettings } from "../shared/lookup-settings.js";
import { API_PRESETS, thinkingOptions, thinkingNote, parseApiExtraBody } from "../shared/api-core.js";
import { hasOwnApiProfile } from "../shared/bridge.js";

test("保存和测试连接在点击时申请权限，拒绝后仍能保存设置", async () => {
  const elements = new Map(), messages = [], requests = [], spoken = [], windowEvents = {};
  const previewChinese = {dataset:{previewVoice:"zh"},listeners:{},addEventListener(event,callback){this.listeners[event]=callback;}};
  let inClick = false, grant = true;
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      value:"", textContent:"", className:"", hidden:false, checked:false, disabled:false, type:"text", dataset:{},
      listeners:{}, classList:{toggle(){}}, addEventListener(event, callback){this.listeners[event]=callback;},
      setAttribute(){}, replaceChildren(...children){this.options=children;}, append(){}, add(option){(this.options ||= []).push(option);}
    });
    return elements.get(id);
  };
  const initial = normalizeLookupSettings({languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,providerMode:"auto",apiBaseUrl:"https://api-inference.modelscope.cn/v1",model:"test",apiKey:"test-key",multilingualPromptRevision:1});
  const chrome = {
    runtime:{
      id:"a".repeat(32), onMessage:{addListener(){}},
      sendMessage(message, callback){
        messages.push(message);
        if (message.type === "WH_GET_SETTINGS") callback({ok:true,settings:initial});
        else if (message.type === "WH_SAVE_SETTINGS") callback({ok:true,settings:normalizeLookupSettings(message.settings)});
        else if (message.type === "WH_TEST_API") callback({ok:true,reply:"连接成功"});
        else if (message.type === "WH_PREVIEW_SPEECH") {spoken.push({text:message.text,options:{rate:message.rate,lang:message.language}});callback({ok:true});}
        else if (message.type === "WH_GET_DEFAULTS") callback({ok:true,defaults:{promptTemplate:"default lookup",translationPromptTemplate:"default translation"}});
      }
    },
    management:{async getSelf(){return {installType:"development"};}},
    storage:{local:{async get(){return {};},async set(){}}},
    tts:{async getVoices(){return [];},async speak(text,options){spoken.push({text,options});}},
    commands:{async getAll(){return [];}}
  };
  const source = readFileSync(new URL("../options.js", import.meta.url), "utf8").replace(/^import .*;\s*$/gmu, "");
  const context = {
    document:{getElementById:get,querySelectorAll(selector){return selector==="[data-preview-voice]"?[previewChinese]:[];},createElement(){return get("created");}},
    chrome, structuredClone, crypto, URL, Promise, window:{addEventListener(type,fn){windowEvents[type]=fn;}},
    Option: function(text,value){this.text=text;this.value=value;},
    API_PRESETS, thinkingOptions, thinkingNote, parseApiExtraBody, hasOwnApiProfile,
    requestApiHostPermission(baseUrl){requests.push({baseUrl,inClick});return Promise.resolve(grant);}
  };
  runInNewContext(source, context);
  await new Promise(resolve=>setTimeout(resolve,0));
  const click = id => {
    inClick = true;
    const result = get(id).listeners.click();
    inClick = false;
    return result;
  };
  assert.equal(get("reset-prompt").hidden,true);
  await click("reset-prompt");
  assert.ok(!messages.some(m=>m.type==="WH_GET_DEFAULTS"));
  chrome.management.getSelf=async()=>({installType:"normal"});
  await runInNewContext("configureResetVisibility()",context);
  assert.equal(get("reset-prompt").hidden,false);
  await click("reset-prompt");
  assert.equal(get("prompt-template").value,"default lookup");
  assert.equal(get("translation-prompt-template").value,"default translation");
  assert.equal(Number(get("speech-rate").value),1);
  get("speech-rate").value="1.25";
  get("translation-language").value="日语";
  assert.equal(get("same-language-targets").value,"英语、日语");
  get("same-language-targets").value="法语、英语";
  assert.equal(get("translate-long-selection").checked,true);
  get("translate-long-selection").checked=false;
  await previewChinese.listeners.click();
  assert.equal(spoken[0].options.rate,1.25);
  assert.equal(spoken[0].options.lang,"zh-CN");
  await click("save");
  assert.equal(requests[0].inClick,true);
  assert.equal(requests[0].baseUrl,"https://api-inference.modelscope.cn/v1");
  assert.ok(messages.some(m=>m.type==="WH_SAVE_SETTINGS"));
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.speechRate,1.25);
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.translationLanguage,"日语");
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.sameLanguageTargets,"法语、英语");
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.translationFormatRevision,1);
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.markdownPromptRevision,1);
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.languagePromptRevision,1);
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.translateLongSelection,false);
  const savedBeforeInvalidRate=messages.filter(m=>m.type==="WH_SAVE_SETTINGS").length;
  get("speech-rate").value="10.01";
  await click("save");
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").length,savedBeforeInvalidRate);
  assert.match(get("status").textContent,/语速.*0\.1.*10/u);
  get("speech-rate").value="1.25";
  await click("test-api");
  assert.equal(requests[1].inClick,true);
  assert.ok(messages.some(m=>m.type==="WH_TEST_API"));
  grant = false;
  get("context").value="new setting";
  await click("save");
  assert.match(get("status").textContent,/设置已保存.*未授予/u);
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.context,"new setting");
  const testsBefore=messages.filter(m=>m.type==="WH_TEST_API").length;
  await click("test-api");
  assert.match(get("status").textContent,/未授予/u);
  assert.equal(messages.filter(m=>m.type==="WH_TEST_API").length,testsBefore);
  get("provider-mode").value="qwen";
  const requestsBefore=requests.length;
  await click("save");
  assert.equal(requests.length,requestsBefore);
  grant = true;
  get("provider-mode").value="own";
  get("api-base-url").value="http://localhost:11434/v1";
  get("api-key").value="";
  get("model").value="local-model";
  await click("save");
  assert.equal(requests.at(-1).baseUrl,"http://localhost:11434/v1");
  assert.equal(requests.at(-1).inClick,true);
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.apiKey,"");
  get("model").value="nex-agi/Nex-N2.5-mini";
  get("api-base-url").value="https://api-inference.modelscope.cn/v1";
  get("model").listeners.input();
  assert.deepEqual(get("thinking-mode").options.map(o=>o.value),["default","none","medium","high"]);
  get("thinking-mode").value="high";
  get("api-extra-body").value='{"custom_option": 1}';
  await click("save");
  const saved=messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings;
  assert.equal(saved.apiProfiles[0].thinkingMode,"high");
  assert.equal(saved.apiProfiles[0].apiExtraBody,'{"custom_option": 1}');
  assert.equal(get("thinking-mode").value,"high");
  assert.equal(get("api-extra-body").value,'{"custom_option": 1}');
  const count=messages.filter(m=>m.type==="WH_SAVE_SETTINGS").length;
  get("api-extra-body").value='{bad}';
  await click("save");
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").length,count+1);
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.apiExtraBody,'{bad}');
  get("api-extra-body").value='';
  get("model").value='Qwen/Qwen3.8-27B';
  get("model").listeners.input();
  assert.deepEqual(get("thinking-mode").options.map(option=>option.value),['default','effort:low','effort:medium','effort:xhigh']);
  get("thinking-mode").value='effort:xhigh';
  await click("save");
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.apiProfiles[0].thinkingMode,'effort:xhigh');
  assert.equal(get("thinking-mode").value,'effort:xhigh');
  const shortcutEvent = {key:'K',ctrlKey:true,shiftKey:true,altKey:false,metaKey:false,
    preventDefault(){},stopImmediatePropagation(){}};
  await click("lookup-hotkey");
  windowEvents.keydown(shortcutEvent);
  assert.equal(get("lookup-hotkey").textContent,"Ctrl + Shift + K");
  await click("save");
  const hotkey=messages.filter(m=>m.type==="WH_SAVE_SETTINGS").at(-1).settings.lookupHotkey;
  assert.equal(hotkey.key,'k');assert.equal(hotkey.ctrlKey,true);assert.equal(hotkey.shiftKey,true);
  await click("translate-hotkey");windowEvents.keydown(shortcutEvent);
  get("translate-hotkey-taps").value='1';
  const beforeConflict=messages.filter(m=>m.type==="WH_SAVE_SETTINGS").length;
  await click("save");
  assert.equal(messages.filter(m=>m.type==="WH_SAVE_SETTINGS").length,beforeConflict);
  assert.match(get("status").textContent,/不能使用相同/);
  const testsBeforeConflict=messages.filter(m=>m.type==="WH_TEST_API").length;
  await click("test-api");
  assert.equal(messages.filter(m=>m.type==="WH_TEST_API").length,testsBeforeConflict+1);
});
