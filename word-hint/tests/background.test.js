import { test } from "node:test";
import assert from "node:assert/strict";

const mainId = "a".repeat(32);
const handlers = {};
const records = { "wh:settings": { languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1, mainExtensionId: "", multilingualPromptRevision: 1, visibleLanguagePromptRevision: 1, promptTemplate: "自定义 {word} 在 {sentence} 中的意思" } };
let writes = 0;
const sentPrompts = [];
let mockReply = "clear thinking";
globalThis.fetch = async (_url, options) => {
  sentPrompts.push(JSON.parse(options.body).messages[0].content);
  return new Response(JSON.stringify({choices:[{message:{content:mockReply}}]}), {headers:{"content-type":"application/json"}});
};

globalThis.chrome = {
  runtime: {
    onConnectExternal: { addListener(handler) { handlers.externalConnect = handler; } },
    onMessageExternal: { addListener(handler) { handlers.externalMessage = handler; } },
    onConnect: { addListener(handler) { handlers.connect = handler; } },
    onMessage: { addListener(handler) { handlers.message = handler; } },
    onInstalled: { addListener(handler) { handlers.installed = handler; } },
    async sendMessage(id, message) {
      assert.equal(id, mainId);
      if (message.type === "profiles") return { ok: true, profiles: [
        { id: "p1", name: "可用", apiBaseUrl: "https://api.example.com", model: "m", ready: true }
      ] };
      return { ok: true, taskId: message.taskId, text: "连接成功", provider: "可用" };
    }
  },
  storage: {
    local: {
      async get(key) { return { [key]: records[key] }; },
      async set(values) { writes++; Object.assign(records, values); }
    },
    onChanged: { addListener() {} }
  },
  commands: { onCommand: { addListener(handler) { handlers.command = handler; } } },
  tabs: { async query() { return []; } },
  permissions: { async contains() { return true; } }
};

await import("../background.js");

test('更新语言变量并保留自定义内容、密钥和生词本',async()=>{
 const saved=records['wh:settings'], savedVocab=records['wh:vocabulary'], savedWrites=writes;
 const marker='第一行先输出 [Lang:XX]，XX 是结合原句判断出的原文语言代码（如 EN 或 JA）；从第二行开始按上述要求输出。';
 records['wh:settings']={promptTemplate:'我的自定义 {word} / {sentence}',translationPromptTemplate:`${marker}\n只翻译 <selected>。\n<selected>{word}</selected>\n<sentence>{sentence}</sentence>`,apiKey:'keep-key'};
 records['wh:vocabulary']=[{word:'keep'}];
 try {
  await handlers.installed({reason:'update',previousVersion:'0.1.39'});
  assert.equal(records['wh:settings'].promptTemplate,'Write in {lookup_language}.\n\n我的自定义 {word} / {sentence}\n\nMarkdown formatting is supported.');
  assert.equal(records['wh:settings'].translationPromptTemplate,'翻译目标语言：{translation_language}。\n\n只翻译 <selected>。\n<selected>{word}</selected>\n<sentence>{sentence}</sentence>\n\n{translation_format}');
  assert.equal(records['wh:settings'].apiKey,'keep-key');assert.deepEqual(records['wh:vocabulary'],[{word:'keep'}]);
  records['wh:settings'].translationPromptTemplate=`${marker}\n用户后来保存的内容`;
  await handlers.installed({reason:'update',previousVersion:'0.1.44'});
  assert.equal(records['wh:settings'].translationPromptTemplate,`${marker}\n用户后来保存的内容`);
 } finally {records['wh:settings']=saved;records['wh:vocabulary']=savedVocab;writes=savedWrites;}
});

test('pronunciation uses browser speech for internal and paired requests, without an AI query',async()=>{
 const spoken=[],saved=records['wh:settings'],savedWrites=writes;
 chrome.tts={async getVoices(){return [
  {voiceName:'Google US English',extensionId:'engine',lang:'en-US'},
  {voiceName:'Google 日本語',extensionId:'engine',lang:'ja-JP'}
 ];},async speak(text,options){const {onEvent,...voiceOptions}=options;spoken.push({text,options:voiceOptions});onEvent?.({type:'start'});}};
 try{
  assert.equal((await send({type:'WH_SPEAK',text:'hello'})).ok,true);
  assert.deepEqual(spoken[0],{text:'hello',options:{lang:'en-US',rate:1,enqueue:false}});
  records['wh:settings']={...saved,speechRate:1.25,speechVoice:JSON.stringify({name:'Google US English',extensionId:'engine'})};
  assert.equal((await send({type:'WH_SPEAK',text:'hello'})).ok,true);
  assert.deepEqual(spoken[1].options,{voiceName:'Google US English',extensionId:'engine',lang:'en-US',rate:1.25,enqueue:false});
  assert.equal((await send({type:'WH_SPEAK',text:'日本',language:'JA'})).ok,true);
  assert.deepEqual(spoken[2].options,{lang:'ja-JP',rate:1.25,enqueue:false});
  records['wh:settings'].speechVoices={ja:JSON.stringify({name:'Google 日本語',extensionId:'engine'})};
  assert.equal((await send({type:'WH_SPEAK',text:'日本',language:'JA'})).ok,true);
  assert.deepEqual(spoken[3].options,{voiceName:'Google 日本語',extensionId:'engine',lang:'ja-JP',rate:1.25,enqueue:false});
  records['wh:settings']={...saved,mainExtensionId:mainId,speechRate:1.5};
  const external=(id,text)=>new Promise(resolve=>handlers.externalMessage({type:'WH_SPEAK',text},{id},resolve));
  assert.equal((await external(mainId,'你好')).ok,true);
  assert.equal(spoken[4].options.lang,'zh-CN');
  assert.equal(spoken[4].options.rate,1.5);
  assert.match((await external('unpaired','hello')).error,/未配对/u);assert.equal(spoken.length,5);
  chrome.tts.speak=async()=>{throw new Error('没有可用语音');};
  assert.equal((await send({type:'WH_SPEAK',text:'hello'})).error,'没有可用语音');
 }finally{records['wh:settings']=saved;writes=savedWrites;}
});

test('试听会在网络声音失败后使用本地声音，不改动已保存设置',async()=>{
 const saved=records['wh:settings'], oldTts=chrome.tts, calls=[];
 const before=structuredClone(saved);
 chrome.tts={async getVoices(){return [
  {voiceName:'Cloud English',extensionId:'cloud',lang:'en-US',remote:true,eventTypes:['start','error']},
  {voiceName:'Local English',lang:'en-US',remote:false,eventTypes:['start','error']}
 ];},speak(text,options){
  calls.push({text,options});
  queueMicrotask(()=>options.onEvent(options.voiceName==='Cloud English'?{type:'error',errorMessage:'offline'}:{type:'start'}));
  return Promise.resolve();
 }};
 try {
  const reply=await send({type:'WH_PREVIEW_SPEECH',text:'Voice preview',language:'en-US',voice:{name:'Cloud English',extensionId:'cloud'},rate:1.4});
  assert.equal(reply.ok,true);assert.equal(reply.fallback,true);
  assert.deepEqual(calls.map(call=>call.options.voiceName),['Cloud English','Local English']);
  assert.equal(calls[1].options.rate,1.4);
  assert.deepEqual(records['wh:settings'],before);
 } finally {records['wh:settings']=saved;chrome.tts=oldTts;}
});

test('停止尚未开始的朗读后，迟到的错误不会启动备用声音',async()=>{
 const saved=records['wh:settings'],oldTts=chrome.tts,calls=[];
 let called;const initialCall=new Promise(resolve=>{called=resolve;});
 records['wh:settings']={...saved,speechVoices:{en:JSON.stringify({name:'Cloud English',extensionId:'cloud'})}};
 chrome.tts={async getVoices(){return [
  {voiceName:'Cloud English',extensionId:'cloud',lang:'en-US',remote:true,eventTypes:['start','error']},
  {voiceName:'Local English',lang:'en-US',remote:false,eventTypes:['start','error']}
 ];},speak(_text,options){calls.push(options);called();return Promise.resolve();},async stop(){}};
 try {
  const pending=send({type:'WH_SPEAK',text:'hello',speechId:'hold-fallback'});
  await initialCall;
  assert.equal((await send({type:'WH_STOP_SPEAK',speechId:'hold-fallback'})).ok,true);
  assert.equal((await pending).ok,true);
  calls[0].onEvent({type:'error',errorMessage:'offline'});
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(calls.length,1);
 } finally {records['wh:settings']=saved;chrome.tts=oldTts;}
});

test('新的朗读会取消旧请求，旧请求的迟到错误不会触发备用声音',async()=>{
 const saved=records['wh:settings'],oldTts=chrome.tts,calls=[];
 let called;const initialCall=new Promise(resolve=>{called=resolve;});
 records['wh:settings']={...saved,speechVoices:{en:JSON.stringify({name:'Cloud English',extensionId:'cloud'})}};
 chrome.tts={async getVoices(){return [
  {voiceName:'Cloud English',extensionId:'cloud',lang:'en-US',remote:true,eventTypes:['start','error']},
  {voiceName:'Local English',lang:'en-US',remote:false,eventTypes:['start','error']}
 ];},speak(text,options){
  calls.push({text,options});
  if(text==='old') called(); else queueMicrotask(()=>options.onEvent({type:'start'}));
  return Promise.resolve();
 }};
 try {
  const oldRequest=send({type:'WH_SPEAK',text:'old',speechId:'old-speech'});
  await initialCall;
  assert.equal((await send({type:'WH_SPEAK',text:'new',speechId:'new-speech'})).ok,true);
  assert.equal((await oldRequest).ok,true);
  calls[0].options.onEvent({type:'error',errorMessage:'offline'});
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.deepEqual(calls.map(call=>call.text),['old','new']);
 } finally {records['wh:settings']=saved;chrome.tts=oldTts;}
});

test('长按直接朗读时借助原句区分日文汉字和中文',async()=>{
 const saved=records['wh:settings'],spoken=[];
 chrome.tts={async speak(text,options){spoken.push({text,options});}};
 try {
  records['wh:settings']={...saved};
  await send({type:'WH_SPEAK',text:'猫',textWindow:'猫が好きです。',startOffset:0,endOffset:1});
  await send({type:'WH_SPEAK',text:'猫',textWindow:'这只猫很可爱。',startOffset:2,endOffset:3});
  await send({type:'WH_SPEAK',text:'hello',textWindow:'helloと言いました。',startOffset:0,endOffset:5});
  assert.deepEqual(spoken.map(item=>item.options.lang),['ja-JP','zh-CN','en-US']);
 } finally {records['wh:settings']=saved;}
});

test('中断长按朗读不会误停其他朗读，异步准备中的朗读也能取消',async()=>{
 const saved=records['wh:settings'];
 const spoken=[];let stops=0,releaseVoices,signalStarted;
 const started=new Promise(resolve=>{signalStarted=resolve;});
 chrome.tts={
  async getVoices(){signalStarted();return new Promise(resolve=>{releaseVoices=resolve;});},
  async speak(text){spoken.push(text);},async stop(){stops++;}
 };
 try {
  records['wh:settings']={...saved,speechVoices:{en:JSON.stringify({name:'Google US English',extensionId:'engine'})}};
  const pending=send({type:'WH_SPEAK',text:'first',speechId:'hold-1'});
  await started;
  assert.equal((await send({type:'WH_STOP_SPEAK',speechId:'hold-1'})).ok,true);
  releaseVoices([{voiceName:'Google US English',extensionId:'engine',lang:'en-US'}]);
  assert.equal((await pending).ok,true);assert.deepEqual(spoken,[]);assert.equal(stops,1);
  records['wh:settings']={...saved};
  await send({type:'WH_SPEAK',text:'new speech'});
  await send({type:'WH_STOP_SPEAK',speechId:'hold-1'});
  assert.deepEqual(spoken,['new speech']);assert.equal(stops,1);
  await send({type:'WH_STOP_SPEAK',speechId:'hold-2'});
  await send({type:'WH_SPEAK',text:'cancelled before setup',speechId:'hold-2'});
  assert.deepEqual(spoken,['new speech']);
  records['wh:settings'].mainExtensionId=mainId;
  const denied=await new Promise(resolve=>handlers.externalMessage({type:'WH_STOP_SPEAK',speechId:'x'},{id:'unpaired'},resolve));
  assert.match(denied.error,/未配对/u);
 } finally {records['wh:settings']=saved;}
});

test('后台无网站权限时仍可保存配置，测试连接不会在后台申请权限', async()=>{
  const beforeWrites = writes;
  const beforeSettings = records['wh:settings'];
  const previous = chrome.permissions;
  chrome.permissions = {async contains(){return false;}, request(){throw Error('后台不得申请权限');}};
  const settings = {apiKey:'test-key',apiBaseUrl:'https://api-inference.modelscope.cn/v1',model:'test',promptTemplate:'{word} {sentence}',translationPromptTemplate:'{word} {sentence}'};
  try {
    const save = await send({type:'WH_SAVE_SETTINGS',settings});
    assert.equal(save.ok,true);assert.equal(save.settings.apiBaseUrl,settings.apiBaseUrl);
    const testResult = await send({type:'WH_TEST_API',settings});
    assert.equal(testResult.ok,false);assert.match(testResult.error,/未授予/u);
    assert.equal(writes,beforeWrites+1);
  } finally { chrome.permissions = previous; records['wh:settings']=beforeSettings; writes=beforeWrites; }
});

test('不完整的服务和空 Prompt 不阻止保存其他设置', async()=>{
 const saved=records['wh:settings'],beforeWrites=writes;
 try{
  const result=await send({type:'WH_SAVE_SETTINGS',settings:{providerMode:'main',mainExtensionId:'not-ready',promptTemplate:'',translationPromptTemplate:'',context:'keep'}});
  assert.equal(result.ok,true);assert.equal(result.settings.context,'keep');assert.equal(result.settings.mainExtensionId,'not-ready');
 }finally{records['wh:settings']=saved;writes=beforeWrites;}
});

function send(message) {
  return new Promise(resolve => {
    assert.equal(handlers.message(message, {}, resolve), true);
  });
}

test("API 回复进入生词本，重复查词合并为一条", async () => {
  Object.assign(records["wh:settings"], {providerMode:"own", apiKey:"test-key", model:"test-model", cacheMax:0});
  records["wh:settings"].translationPromptTemplate="表达 {word}，原句 {sentence}";
  const open = () => {
    const messages = [];
    let receive;
    handlers.connect({ name: "wh-lookup", postMessage(message) { messages.push(message); },
      onMessage: { addListener(handler) { receive = handler; } }, onDisconnect: { addListener() {} } });
    return { messages, receive };
  };
  for (const word of ["Rationality", "rationality", "Why does Freud consider"]) {
    const port = open();
    await port.receive({ type: "lookup", text: word, textWindow: `${word} matters.`, startOffset: 0, endOffset: word.length });
    assert.ok(sentPrompts.at(-1).startsWith("自定义"));
    assert.equal(port.messages.find(message => message.type === "done").text, "clear thinking");
  }
  const result = await send({ type: "WH_VOCAB_LIST" });
  assert.equal(result.entries.length, 2);
  const entry=result.entries.find(item=>item.word.toLowerCase()==="rationality");
  assert.equal(entry.lookups, 2);
  assert.equal(entry.explanation, "clear thinking");
  assert.equal(entry.sentence, "rationality matters.");
});

test('paired subtitle client receives public config and accepts an immediate hello',async()=>{
  records['wh:settings'].mainExtensionId=mainId;
  const response=await new Promise(resolve=>handlers.externalMessage({type:'wh:config'},{id:mainId},resolve));
  assert.ok(response.config);assert.equal(response.config.apiKey,undefined);assert.equal(response.config.ctrlHoldToSpeak,true);
  const denied=await new Promise(resolve=>handlers.externalMessage({type:'wh:config'},{id:'b'.repeat(32)},resolve));
  assert.ok(denied.error);
  let listener;const replies=[];
  handlers.externalConnect({name:'wh-lookup',sender:{id:mainId},onMessage:{addListener(fn){listener=fn;}},onDisconnect:{addListener(){}},postMessage(value){replies.push(value);},disconnect(){throw Error('paired port rejected');}});
  await listener({type:'hello'});
  assert.equal(replies[0].type,'config');
});

test('Chinese queries override only the current request and preserve saved English prompts',async()=>{
 const saved=records['wh:settings'];Object.assign(saved,{providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0});saved.targetLanguage='English';saved.promptTemplate='Explain {word} in {target_language}. Sentence: {sentence}';
 const original=saved.promptTemplate;
 const query=async(targetLanguage)=>{
  let receive;const messages=[];
  handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
  await receive({type:'lookup',text:'test',textWindow:'This is a test.',startOffset:10,endOffset:14,targetLanguage});
  return sentPrompts.at(-1);
 };
 records['wh:settings'].translationPromptTemplate='将 {word} 译成中文。语境：{sentence}';
 assert.match(await query('中文'),/译成中文/u);assert.match(await query(undefined),/in English/u);
 assert.equal(records['wh:settings'].targetLanguage,'English');assert.equal(records['wh:settings'].promptTemplate,original);
 records['wh:settings'].promptTemplate='Explain {word}. Sentence: {sentence}';assert.match(await query('中文'),/译成中文/u);
});

test('查词识别语言与自定义翻译目标分别写入对应 Prompt',async()=>{
 const saved=records['wh:settings'], savedI18n=chrome.i18n;
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0,languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,translationLanguage:'法语',
   promptTemplate:'Write in {lookup_language}: {word}. Original: {sentence}',
   translationPromptTemplate:'译成{translation_language}（{target_language}）：{word} / {sentence}'};
 const before=structuredClone(records['wh:settings']);
 async function query(text,textWindow,action){
  let receive;
  handlers.connect({name:'wh-lookup',postMessage(){},onMessage:{addListener(fn){receive=fn;}},onDisconnect:{addListener(){}}});
  const startOffset=textWindow.indexOf(text);
  await receive({type:'lookup',text,textWindow,startOffset,endOffset:startOffset+text.length,action});
  return sentPrompts.at(-1);
 }
 try {
  const japanese = await query('猫','猫が好きです。');
  assert.match(japanese,/^Write in Japanese: 猫/u);
  const english = await query('cat','The cat is sleeping.');
  assert.match(english,/^Write in English: cat/u);
  chrome.i18n={async detectLanguage(){return {isReliable:true,languages:[{language:'fr',percentage:95}]};}};
  const french = await query('bonjour','Bonjour, comment allez-vous ?'.toLowerCase());
  assert.match(french,/^Write in French: bonjour/u);
  chrome.i18n=savedI18n;
  const translation = await query('cat','The cat is sleeping.','translate');
  assert.match(translation,/^译成法语（法语）：cat/u);
  assert.deepEqual(records['wh:settings'],before);
 } finally {records['wh:settings']=saved;chrome.i18n=savedI18n;}
});

test('翻译根据原文与目标语言选择默认或可配置的备用目标',async()=>{
 const saved=records['wh:settings'], savedI18n=chrome.i18n;
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0,
  languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,
  translationLanguage:'简体中文',sameLanguageTargets:'英语、日语',
  translationPromptTemplate:'将 <selected> 译成{translation_language}：{word}\n{translation_format}'};
 chrome.i18n=undefined;
 const query=async(text,extra={})=>{
  let receive;const messages=[];
  handlers.connect({name:'wh-lookup',postMessage(m){messages.push(m);},onMessage:{addListener(fn){receive=fn;}},onDisconnect:{addListener(){}}});
  const before=sentPrompts.length;
  await receive({type:'lookup',text,textWindow:text,startOffset:0,endOffset:text.length,action:'translate',...extra});
  assert.equal(sentPrompts.length,before+1);
  assert.ok(messages.some(m=>m.type==='done'));
  return sentPrompts.at(-1);
 };
 try {
  const chinese=await query('我喜欢学习语言。');
  assert.match(chinese,/译成英语、日语/u);
  assert.match(chinese,/EN：<英语译文>\nJP：<日语译文>/u);
  assert.doesNotMatch(chinese,/\{translation_format\}/u);
  const english=await query('I like learning languages.');
  assert.match(english,/译成简体中文/u);
  assert.doesNotMatch(english,/EN：|JP：/u);
  records['wh:settings'].sameLanguageTargets='法语、英语';
  const custom=await query('我喜欢学习语言。');
  assert.match(custom,/译成法语、英语/u);
  assert.match(custom,/FR：<法语译文>\nEN：<英语译文>/u);
  records['wh:settings'].translationLanguage='日语';
  records['wh:settings'].sameLanguageTargets='英语、日语';
  const japanese=await query('日本語が好きです。');
  assert.match(japanese,/译成英语/u);
  assert.doesNotMatch(japanese,/JP：|译成英语、日语/u);
 } finally {records['wh:settings']=saved;chrome.i18n=savedI18n;}
});

test('查词超过四个词时使用翻译 Prompt，开关关闭后仍可查词',async()=>{
 const saved=records['wh:settings'];
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0,
  languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,translationLanguage:'法语',translateLongSelection:true,
  promptTemplate:'LOOKUP <selected>{word}</selected> <sentence>{sentence}</sentence>',
  translationPromptTemplate:'TRANSLATE {translation_language} <selected>{word}</selected> <sentence>{sentence}</sentence>'};
 const query=async(text,options={})=>{
  let receive;const messages=[];
  handlers.connect({name:'wh-lookup',postMessage(m){messages.push(m);},onMessage:{addListener(fn){receive=fn;}},onDisconnect:{addListener(){}}});
  const textWindow=`Before. ${text}. After.`;
  const startOffset=textWindow.indexOf(text), before=sentPrompts.length;
  await receive({type:'lookup',text,textWindow,startOffset,endOffset:startOffset+text.length,...options});
  assert.equal(sentPrompts.length,before+1);
  assert.ok(messages.some(m=>m.type==='done'));
  return sentPrompts.at(-1);
 };
 try {
  assert.match(await query('one two three four'),/^LOOKUP/u);
  const five=await query('one two three four five');
  assert.match(five,/^TRANSLATE 法语/u);
  assert.match(five,/<selected>one two three four five<\/selected>/u);
  assert.match(await query('one two three',{action:'translate'}),/^TRANSLATE/u);
  assert.match(await query('one two three four five',{translateSentence:true}),/^LOOKUP/u);
  records['wh:settings'].translateLongSelection=false;
  assert.match(await query('one two three four five'),/^LOOKUP/u);
 } finally {records['wh:settings']=saved;}
});

test('翻译时 selected 是指向的整句或手选内容，sentence 与上下文分开',async()=>{
 const saved=records['wh:settings'];
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0,translationPromptTemplate:'<selected>{word}</selected>\n<sentence>{sentence}</sentence>\n<context>{include_context}</context>'};
 try {
  const textWindow='Previous sentence. This is a test. Next sentence.';
  const query=async translateSentence=>{
   let receive;const messages=[];
   handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
   const startOffset=textWindow.indexOf('test');
   await receive({type:'lookup',text:'test',textWindow,startOffset,endOffset:startOffset+4,targetLanguage:'中文',translateSentence});
   return {start:messages.find(message=>message.type==='start'),prompt:sentPrompts.at(-1)};
  };
  const hovered=await query(true);
  assert.equal(hovered.start.word,'This is a test.');
  assert.match(hovered.prompt,/<selected>This is a test\.<\/selected>/u);
  assert.match(hovered.prompt,/<sentence>This is a test\.<\/sentence>/u);
  assert.match(hovered.prompt,/上文：Previous sentence/u);assert.match(hovered.prompt,/下文：Next sentence/u);
  const selected=await query(false);
  assert.equal(selected.start.word,'test');
  assert.match(selected.prompt,/<selected>test<\/selected>/u);
  assert.match(selected.prompt,/<sentence>This is a test\.<\/sentence>/u);
  records['wh:settings'].includeBeforeAfter=false;
  const withoutContext=await query(false);
  assert.doesNotMatch(withoutContext.prompt,/上文：|下文：/u);
 } finally {records['wh:settings']=saved;}
});

test('可选的 source_language 变量由本地根据选词和原句生成',async()=>{
 const saved=records['wh:settings'];
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0,languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,promptTemplate:'{source_language}: {word} / {sentence}'};
 try {
  let receive;const messages=[];
  handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
  await receive({type:'lookup',text:'猫',textWindow:'猫が好きです。',startOffset:0,endOffset:1,sourceLanguage:'自动识别'});
  assert.match(sentPrompts.at(-1),/^日语: 猫/u);
 } finally {records['wh:settings']=saved;}
});

test('新查询会取消仍在准备中的旧查询，避免旧结果覆盖',async()=>{
 const saved=records['wh:settings'],previousI18n=chrome.i18n;
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0,languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,promptTemplate:'{source_language}: {word} / {sentence}'};
 let receive,release,started;
 const waiting=new Promise(resolve=>{started=resolve;});
 const messages=[];
 chrome.i18n={async detectLanguage(text){
  if(text.includes('alpha')){started();return new Promise(resolve=>{release=resolve;});}
  return {isReliable:true,languages:[{language:'en',percentage:100}]};
 }};
 handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
 try {
  const first=receive({type:'lookup',text:'alpha',textWindow:'First item is alpha.',startOffset:14,endOffset:19});
  await waiting;
  await receive({type:'lookup',text:'bravo',textWindow:'Second item is bravo.',startOffset:15,endOffset:20});
  release({isReliable:true,languages:[{language:'en',percentage:100}]});
  await first;
  const starts=messages.filter(message=>message.type==='start');
  assert.equal(starts.length,1);assert.match(sentPrompts.at(-1),/bravo/u);
 } finally {records['wh:settings']=saved;chrome.i18n=previousI18n;}
});

test('不要求模型输出语言标记，流式结果与缓存正常显示', async () => {
 const saved=records['wh:settings'], originalFetch=globalThis.fetch;
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:200};
 let calls=0, sentPrompt='';
 globalThis.fetch=async(_url,options)=>{
  calls++;sentPrompt=JSON.parse(options.body).messages[0].content;
  const parts=['**日本**（にほん・nihon）', '\n**意味：** 国名。'];
  const events=parts.map(part=>`data: ${JSON.stringify({choices:[{delta:{content:part}}]})}\n\n`).join('')+'data: [DONE]\n\n';
  return new Response(events,{headers:{'content-type':'text/event-stream'}});
 };
 const query=async()=>{
  let receive;const messages=[];
  handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
  await receive({type:'lookup',text:'日本',textWindow:'私は日本にいます。',startOffset:2,endOffset:4});
  return messages;
 };
 try{
  const first=await query();
  assert.ok(!sentPrompt.includes('[Lang:XX]'));
  const output=first.filter(item=>['chunk','done'].includes(item.type));
  assert.ok(output.some(item=>item.type==='chunk'));
  assert.ok(output.every(item=>!item.text.includes('[Lang')));
  assert.equal(output.at(-1).language,'');
  assert.match(output.at(-1).text,/日本/u);
  const second=await query();
  const done=second.find(item=>item.type==='done');
  assert.equal(calls,1);assert.equal(done.cached,true);assert.equal(done.language,'');
  assert.doesNotMatch(done.text,/\[Lang/iu);
  const entry=(await send({type:'WH_VOCAB_LIST'})).entries.find(item=>item.word==='日本');
  assert.match(entry.explanation,/日本/u);assert.doesNotMatch(entry.explanation,/\[Lang/iu);
 }finally{records['wh:settings']=saved;globalThis.fetch=originalFetch;}
});

test('思考档位和自定义参数改变后重新请求，不复用旧缓存', async () => {
 const saved=records['wh:settings'], originalFetch=globalThis.fetch, bodies=[];
 records['wh:settings']={providerMode:'own',apiBaseUrl:'https://api-inference.modelscope.cn/v1',apiKey:'test-key',model:'nex-agi/Nex-N2.5-mini',thinkingMode:'high',apiExtraBody:'{"custom_test":1}',cacheMax:200};
 globalThis.fetch=async(_url,options)=>{
  bodies.push(JSON.parse(options.body));
  return new Response(JSON.stringify({choices:[{message:{content:'[Lang:EN]\ntest result'}}]}),{headers:{'content-type':'application/json'}});
 };
 const query=async()=>{
  let receive;const messages=[];
  handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
  await receive({type:'lookup',text:'efforttest',textWindow:'An efforttest appears.',startOffset:3,endOffset:13});
  assert.ok(messages.some(message=>message.type==='done'));
 };
 try{
  await query();await query();assert.equal(bodies.length,1);
  records['wh:settings'].apiExtraBody='{"custom_test":2}';
  await query();assert.equal(bodies.length,2);assert.equal(bodies[1].custom_test,2);
  records['wh:settings'].thinkingMode='medium';
  await query();assert.equal(bodies.length,3);assert.equal(bodies[2].reasoning_effort,'medium');
 }finally{records['wh:settings']=saved;globalThis.fetch=originalFetch;}
});

test('API replies strip the marker while preserving custom prompts', async()=>{
 const saved=records['wh:settings'];
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0,languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,promptTemplate:'Custom {word} in {sentence}'};
 let receive;const messages=[];
 handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
 try{
  mockReply='[Lang:JA]\n**猫**（ねこ・neko）';
  await receive({type:'lookup',text:'猫',textWindow:'猫がいます。',startOffset:0,endOffset:1});
  const prompt=sentPrompts.at(-1);
  assert.match(prompt,/^Custom 猫/u);
  assert.doesNotMatch(prompt,/\[Lang:XX\]/u);
  const done=messages.find(m=>m.type==='done');
  assert.equal(done.language,'ja');assert.equal(done.text,'**猫**（ねこ・neko）');
  const entry=(await send({type:'WH_VOCAB_LIST'})).entries.find(item=>item.word==='猫');
  assert.equal(entry.explanation,done.text);
 }finally{records['wh:settings']=saved;mockReply='clear thinking';}
});

test('translation keeps Chinese output without requesting language metadata', async()=>{
 const saved=records['wh:settings'];
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0};
 let receive;const messages=[];
 handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
 try{
  mockReply='明亮的';
  await receive({type:'lookup',text:'bright',textWindow:'The light is bright.',startOffset:13,endOffset:19,targetLanguage:'中文'});
  const prompt=sentPrompts.at(-1);
  assert.match(prompt,/译成简体中文/u);assert.doesNotMatch(prompt,/\[Lang:XX\]/u);
  const done=messages.find(m=>m.type==='done');
  assert.equal(done.text,'明亮的');assert.equal(done.language,'');
 }finally{records['wh:settings']=saved;mockReply='clear thinking';}
});

test('超过 500 字的选区完整送去翻译', async()=>{
 const saved=records['wh:settings'];
 records['wh:settings']={providerMode:'own',apiKey:'test-key',model:'test-model',cacheMax:0};
 let receive;const messages=[];
 handlers.connect({name:'wh-lookup',postMessage(message){messages.push(message);},onMessage:{addListener(listener){receive=listener;}},onDisconnect:{addListener(){}}});
 const selected='long text '.repeat(90).trim();
 try{
  await receive({type:'lookup',text:selected,textWindow:selected,startOffset:0,endOffset:selected.length,targetLanguage:'中文'});
  const prompt=sentPrompts.at(-1);
  assert.ok(selected.length>500);assert.ok(prompt.includes(`<selected>${selected}</selected>`));
 }finally{records['wh:settings']=saved;}
});
