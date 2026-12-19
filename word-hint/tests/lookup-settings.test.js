// 设置归一化与 Prompt 填充测试。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeLookupSettings, DEFAULT_LOOKUP_SETTINGS, fillLookupPrompt, buildLookupPrompt, removeKnownLanguageMarkerInstruction, migrateLanguagePrompts, migrateTranslationFormat,
  validateLookupPrompt, loadLookupSettings
} from "../shared/lookup-settings.js";

test("默认设置可归一化", () => {
  const settings = normalizeLookupSettings({});
  assert.equal(settings.apiBaseUrl, "https://api.deepseek.com");
  assert.equal(settings.model, "deepseek-flash");
  assert.equal(settings.requestTimeoutSeconds, 300);
  assert.equal(settings.lookupAutoSelect, false);
  assert.equal(settings.translateAutoSelect, false);
  assert.equal(settings.ctrlHoldToSpeak, true);
  assert.equal(settings.speechRate, 1);
  assert.equal(normalizeLookupSettings({ctrlHoldToSpeak:false}).ctrlHoldToSpeak,false);
  assert.equal(settings.lookupHotkeyEnabled, true);
  assert.equal(settings.lookupHotkey.key, "Alt");
  assert.equal(settings.lookupHotkeyTaps, 1);
  assert.equal(settings.translateHotkey.key, "Alt");
  assert.equal(settings.translateHotkeyTaps, 2);
  assert.equal(settings.lookupDoubleClick, false);
  assert.equal(settings.lookupSelectionButton, false);
  assert.equal(settings.maxSentenceChars, 600);
  assert.equal(settings.promptTemplate, DEFAULT_LOOKUP_SETTINGS.promptTemplate);
  assert.equal(settings.translationPromptTemplate,DEFAULT_LOOKUP_SETTINGS.translationPromptTemplate);
  assert.equal(settings.providerMode, "own");
  assert.equal(settings.mainExtensionId, "");
  assert.equal(settings.translationLanguage, "简体中文");
  assert.equal(settings.sameLanguageTargets, "英语、日语");
  assert.equal(settings.targetLanguage, undefined);
});

test("旧触发设置迁移并保留用户配置", () => {
  const old = {altOnSelect:false, autoOnSelect:true, onDoubleClick:true, showQuickButton:true,
    promptTemplate:"My {word}", translationPromptTemplate:"译 {word}", apiKey:"keep-key", providerMode:"auto"};
  const settings = normalizeLookupSettings(old);
  assert.equal(settings.lookupHotkeyEnabled,false); assert.equal(settings.translateHotkeyEnabled,false);
  assert.equal(settings.lookupAutoSelect,true); assert.equal(settings.lookupDoubleClick,true);
  assert.equal(settings.lookupSelectionButton,true); assert.equal(settings.translateAutoSelect,false);
  assert.equal(settings.providerMode,"own"); assert.equal(settings.apiKey,"keep-key");
  assert.equal(settings.promptTemplate,old.promptTemplate); assert.equal(settings.translationPromptTemplate,old.translationPromptTemplate);
});

test("升级时把原有提示词的语言指令换成变量，保留其他内容", () => {
  const before = {
    promptTemplate:"<selected>{word}</selected>\nWrite in the identified language:\n原有格式",
    translationPromptTemplate:"将 <selected>里的内容，译成简体中文，表达简洁。\n<selected>{word}</selected>",
    translationLanguage:"简体中文"
  };
  const migrated = migrateLanguagePrompts(before);
  assert.equal(migrated.promptTemplate,"<selected>{word}</selected>\nWrite in {lookup_language}:\n原有格式");
  assert.equal(migrated.translationPromptTemplate,"将 <selected>里的内容，译成{translation_language}，表达简洁。\n<selected>{word}</selected>");
  assert.equal(migrated.translationLanguage,"简体中文");
  assert.deepEqual(migrateLanguagePrompts(migrated),migrated);
  assert.match(before.promptTemplate,/identified language/u);
  const japanese = migrateLanguagePrompts({...before,translationPromptTemplate:"请翻译成日语：{word}"});
  assert.equal(japanese.translationLanguage,"日语");
  assert.equal(japanese.translationPromptTemplate,"请翻译成{translation_language}：{word}");
  const freeform = migrateLanguagePrompts({...before,translationPromptTemplate:"翻译 {word}，不加解释。"});
  assert.match(freeform.translationPromptTemplate,/翻译目标语言：\{translation_language\}/u);
});

test("翻译提示词加入可见格式变量并保留其他自定义内容", () => {
  const before = {translationLanguage:"简体中文",promptTemplate:"保留的查词提示词",
    translationPromptTemplate:"将 <selected> 里的内容译成{translation_language}。只输出译文不输出标签。\n<selected>{word}</selected>\n<context>{include_context}</context>"};
  const after = migrateTranslationFormat(before);
  assert.equal(after.promptTemplate,before.promptTemplate);
  assert.equal(after.translationPromptTemplate,
    "将 <selected> 里的内容译成{translation_language}。只输出译文不输出 XML 标签。\n<selected>{word}</selected>\n<context>{include_context}</context>\n\n{translation_format}");
  assert.deepEqual(migrateTranslationFormat(after),after);
  assert.match(before.translationPromptTemplate,/不输出标签/u);
});

test("朗读语速保留小数并支持 Chrome 的完整范围", () => {
  assert.equal(normalizeLookupSettings({speechRate:"1.25"}).speechRate, 1.25);
  assert.equal(normalizeLookupSettings({speechRate:0.1}).speechRate, 0.1);
  assert.equal(normalizeLookupSettings({speechRate:10}).speechRate, 10);
  assert.equal(normalizeLookupSettings({speechRate:0}).speechRate, 1);
  assert.equal(normalizeLookupSettings({speechRate:"invalid"}).speechRate, 1);
});

test("配对字段归一化", () => {
  const settings = normalizeLookupSettings({ providerMode: "bogus", mainExtensionId: "  abc  ", mainProfileId: " x " });
  assert.equal(settings.providerMode, "own");       // 非法回退
  assert.equal(settings.mainExtensionId, "abc");
  assert.equal(settings.mainProfileId, undefined);
  const forced = normalizeLookupSettings({ providerMode: "web" });
  assert.equal(forced.providerMode, "own");
});

test("非法值回退到默认", () => {
  const settings = normalizeLookupSettings({
    maxSentenceChars: 99999, maxContextChars: -5, requestTimeoutSeconds: 1, cacheMax: -1, windowTheme: "red"
  });
  assert.equal(settings.maxSentenceChars, 4000);
  assert.equal(settings.maxContextChars, 0);
  assert.equal(settings.requestTimeoutSeconds, 30);
  assert.equal(settings.cacheMax, 0);
  assert.equal(settings.windowTheme, "dark");
});

test("布尔开关归一化", () => {
  const settings = normalizeLookupSettings({ autoOnSelect: 0, onDoubleClick: "yes", startPinned: 1 });
  assert.equal(settings.lookupAutoSelect, false);
  assert.equal(settings.lookupDoubleClick, true);
  assert.equal(settings.startPinned, true);
});

test("fillLookupPrompt 替换所有占位符", () => {
  const result = fillLookupPrompt("词是{word}，句是{sentence}，上文{before}，下文{after}，背景{context}，目标{target_language}", {
    word: "yyy", sentence: "完整句", before: "上", after: "下", context: "背景", target_language: "简体中文"
  });
  assert.equal(result, "词是yyy，句是完整句，上文上，下文下，背景背景，目标简体中文");
});

test("fillLookupPrompt：{selection}/{section} 别名取 word/sentence", () => {
  // 真实调用只传 word/sentence，模板用 {selection}/{section} 时也必须正确填充
  const result = fillLookupPrompt("Input: 【{selection}】\nFull sentence: {section}", { word: "yyy", sentence: "完整句" });
  assert.equal(result, "Input: 【yyy】\nFull sentence: 完整句");
  const withExplicit = fillLookupPrompt("A:{selection} B:{section}", { word: "w", selection: "s1", sentence: "s", section: "s2" });
  assert.equal(withExplicit, "A:s1 B:s2"); // 显式传入优先于别名
});

test("buildLookupPrompt 支持 include_context 区块与 includeBeforeAfter=false", () => {
  const withContext = buildLookupPrompt("完整句：{sentence}。{include_context}", { word: "w", sentence: "s", before: "b", after: "a", context: "c", includeBeforeAfter: true });
  assert.ok(withContext.includes("上文：b"));
  assert.ok(withContext.includes("下文：a"));
  assert.ok(withContext.includes("背景/术语：c"));

  const without = buildLookupPrompt("完整句：{sentence}。{include_context}", { word: "w", sentence: "s", before: "b", after: "a", context: "c", includeBeforeAfter: false });
  assert.ok(!without.includes("上文"));
  assert.equal(without.trim(), "完整句：s。背景/术语：c\n\n<selected>w</selected>");
  const empty = buildLookupPrompt("{word}\n{sentence}\n{include_context}", {
    word: "w", sentence: "s", before: "无", after: "无", context: "无", includeBeforeAfter: true
  });
  assert.equal(empty.trim(), "w\ns");
});

test("上下文与原句相同则不重复，其他上下文保留", () => {
  const template = "<sentence>{sentence}</sentence>\n<context>{include_context}</context>";
  const same = {word:"cat", sentence:"The cat sleeps.", before:"无", after:"无", context:"The  cat\nsleeps."};
  const empty = buildLookupPrompt(template, same);
  assert.match(empty, /<context><\/context>/u);
  const mixed = buildLookupPrompt(template, {...same, before:"The cat sleeps.", after:"It wakes later."});
  assert.match(mixed, /<context>下文：It wakes later\.<\/context>/u);
  assert.doesNotMatch(mixed, /上文：|背景\/术语：/u);
  const distinct = buildLookupPrompt(template, {...same, context:"Cat is a pet."});
  assert.match(distinct, /背景\/术语：Cat is a pet\./u);
});

test("自定义 Prompt 可不写变量，缺少的选词和原句自动附上", () => {
  assert.doesNotThrow(() => validateLookupPrompt(DEFAULT_LOOKUP_SETTINGS.promptTemplate));
  assert.throws(() => validateLookupPrompt("  "), /不能为空/u);
  assert.doesNotThrow(() => validateLookupPrompt("解释一下"));
  assert.doesNotThrow(() => validateLookupPrompt("兼容旧写法 {selection} 与 {section}"));
  assert.equal(buildLookupPrompt("解释一下", {word:"cat",sentence:"A cat sleeps."}), "解释一下\n\n<selected>cat</selected>\n<sentence>A cat sleeps.</sentence>");
  assert.equal(buildLookupPrompt("解释 {word}", {word:"cat",sentence:"A cat sleeps."}), "解释 cat\n<sentence>A cat sleeps.</sentence>");
});

test("默认模板要求识别语言，并按英文和日文对应格式查词", () => {
  const settings = normalizeLookupSettings({});
  const prompt = buildLookupPrompt(settings.promptTemplate, {
    word: "ubiquitous", sentence: "Phones are ubiquitous.", before: "b", after: "a",
    context: "c", source_language: "英语", lookup_language: "English",
    includeBeforeAfter: true
  });
  assert.equal(prompt.match(/\{[^}]+\}/gu), null);          // 无 {xxx} 残留
  assert.ok(!prompt.includes("[Lang:XX]"));
  assert.ok(prompt.includes("<selected>ubiquitous</selected>"));
  assert.ok(prompt.includes("/IPA/"));
  assert.ok(prompt.includes("かな・romaji"));
  assert.ok(prompt.includes("**Here:**"));
  assert.ok(prompt.includes("**Meaning:**"));
  assert.ok(prompt.includes("**Examples:**"));
  assert.ok(!prompt.includes("A2+/B1"));
});

test("只删除已知语言标记指令，保留自定义 Prompt 的其他内容", () => {
  const marker="第一行先输出 [Lang:XX]，XX 是结合原句判断出的原文语言代码（如 EN 或 JA）；从第二行开始按上述要求输出。";
  const text=`${marker}\n将 <selected> 里的内容译成简体中文。\n<selected>{word}</selected>\n<sentence>{sentence}</sentence>`;
  assert.equal(removeKnownLanguageMarkerInstruction(text), "将 <selected> 里的内容译成简体中文。\n<selected>{word}</selected>\n<sentence>{sentence}</sentence>");
  const custom="我的特殊标记 [Lang:XX] 原样保留\n{word} / {sentence}";
  assert.equal(removeKnownLanguageMarkerInstruction(custom), custom);
  const oldDefault="第一行只输出 [Lang:XX]，XX 是原文语言代码，如 EN 或 JA。\n从第二行开始，将 <selected> 译成简体中文，只输出译文。";
  assert.equal(removeKnownLanguageMarkerInstruction(oldDefault), "将 <selected> 译成简体中文，只输出译文。");
});

test("读取现有设置时实际更新提示词一次，之后尊重用户编辑", async () => {
  const originalLookup = "<selected>{word}</selected>\n<sentence>{sentence}</sentence>\n\nExplain the selected word or phrase in its language. Use the sentence and context only for reference.\nIf Japanese, use the Japanese version instead of the English version.\n\n(3) **Here:** (1–3 context-appropriate synonyms only; no explanation)";
  const originalTranslation = "将 <selected>里的内容，译成简体中文，语境理解准确，不啰嗦表达尽量简洁清晰。只输出译文不输出标签。\n<selected>{word}</selected>\n仅供参考：\n<sentence>{sentence}</sentence>\n<context>{include_context}</context>";
  const saved = {promptTemplate:originalLookup, translationPromptTemplate:originalTranslation, apiKey:"keep-key", context:"keep-context",
    apiProfiles:[{id:"profile",apiKey:"secret",name:"my-api",model:"model",apiBaseUrl:"https://example.com",customData:"keep"}], otherSetting:{important:true}};
  const records = {"wh:settings":structuredClone(saved), "wh:vocabulary":[{word:"keep"}]};
  let writes = 0;
  const previous = globalThis.chrome;
  globalThis.chrome = {storage:{local:{async get(key){return {[key]:records[key]}},async set(data){writes++;Object.assign(records,data)}}}};
  try {
    const firstRun = await import("../shared/lookup-settings.js?actual-prompt-upgrade");
    const [settings, secondRead] = await Promise.all([firstRun.loadLookupSettings(), firstRun.loadLookupSettings()]);
    const lookup = originalLookup.replace("in its language", "in {lookup_language}") + "\n\nMarkdown formatting is supported.";
    const translation = originalTranslation.replace("译成简体中文", "译成{translation_language}")
      .replace("不输出标签", "不输出 XML 标签") + "\n\n{translation_format}";
    assert.equal(settings.promptTemplate, lookup);
    assert.equal(secondRead.promptTemplate, lookup);
    assert.equal(settings.translationPromptTemplate, translation);
    assert.deepEqual(records["wh:settings"], {...saved,promptTemplate:lookup,translationPromptTemplate:translation,translationLanguage:"简体中文",languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1});
    assert.deepEqual(records["wh:vocabulary"], [{word:"keep"}]);
    assert.equal(writes, 1);
    await firstRun.saveLookupSettings({...settings, promptTemplate:"之后修改的 {word} / {sentence}"});
    const afterRestart = await import("../shared/lookup-settings.js?actual-prompt-restart");
    assert.equal((await afterRestart.loadLookupSettings()).promptTemplate, "之后修改的 {word} / {sentence}");
    assert.equal((await afterRestart.loadLookupSettings()).translationPromptTemplate, translation);
    assert.equal(writes, 2);
  } finally { globalThis.chrome = previous; }
});

test("已有语言变量时只增加一次 Markdown 提示，后续仍可自主修改", async () => {
  const previous=globalThis.chrome;
  const records={"wh:settings":{languagePromptRevision:1,promptTemplate:"Explain in {lookup_language}: {word}",
    translationPromptTemplate:"译成{translation_language}：{word}",translationLanguage:"日语"}};
  let writes=0;
  globalThis.chrome={storage:{local:{async get(key){return {[key]:records[key]};},async set(data){writes++;Object.assign(records,data);}}}};
  try {
    const store=await import("../shared/lookup-settings.js?markdown-prompt-upgrade");
    const settings=await store.loadLookupSettings();
    assert.equal(settings.promptTemplate,"Explain in {lookup_language}: {word}\n\nMarkdown formatting is supported.");
    assert.equal(settings.translationPromptTemplate,"译成{translation_language}：{word}\n\n{translation_format}");
    assert.equal(settings.translationLanguage,"日语");
    assert.equal(records["wh:settings"].markdownPromptRevision,1);
    assert.equal(records["wh:settings"].translationFormatRevision,1);
    await store.loadLookupSettings();assert.equal(writes,1);
    await store.saveLookupSettings({...settings,promptTemplate:"用户自己改写的 {word}"});
    assert.equal((await store.loadLookupSettings()).promptTemplate,"用户自己改写的 {word}");
    assert.equal(writes,2);
  } finally {globalThis.chrome=previous;}
});

test("升级和保存不会交错覆盖用户设置", async () => {
  const previous = globalThis.chrome;
  const records = {"wh:settings":{promptTemplate:"旧 {word}",translationPromptTemplate:"译成中文 {word}"}};
  let started, release;
  const writing = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let writes = 0;
  globalThis.chrome = {storage:{local:{async get(key){return {[key]:records[key]}},async set(data){
    if (++writes === 1) { started(); await gate; }
    Object.assign(records,data);
  }}}};
  try {
    const store = await import("../shared/lookup-settings.js?concurrent-prompt-upgrade");
    const load = store.loadLookupSettings();
    await writing;
    const save = store.saveLookupSettings({languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,promptTemplate:"用户刚保存的提示词",translationPromptTemplate:"用户翻译提示词"});
    release();
    await Promise.all([load,save]);
    assert.equal(records["wh:settings"].promptTemplate,"用户刚保存的提示词");
    assert.equal(records["wh:settings"].translationPromptTemplate,"用户翻译提示词");
  } finally {globalThis.chrome = previous;}
});

test("用户自定义查词 Prompt 保持原样", async () => {
  const promptTemplate = "我的语境解释：{word}，原句：{sentence}";
  assert.equal(normalizeLookupSettings({ promptTemplate }).promptTemplate, promptTemplate);
  const records={"wh:settings":{languagePromptRevision:1,markdownPromptRevision:1,translationFormatRevision:1,multilingualPromptRevision:1,visibleLanguagePromptRevision:1,lookupPromptVersion:4,promptTemplate:"Explain <selected> No headings or dividers beyond this layout:",translationPromptTemplate:"Choose ONE layout; do not label it WORD or SENTENCE."},"wh:vocabulary":[{word:"keep"}]};
  const before=structuredClone(records);
  let writes=0;const previous=globalThis.chrome;
  globalThis.chrome={storage:{local:{async get(key){return {[key]:records[key]}},async set(data){writes++;Object.assign(records,data)}}}};
  try{
    const settings=await loadLookupSettings();
    assert.equal(settings.promptTemplate,before["wh:settings"].promptTemplate);
    assert.equal(settings.translationPromptTemplate,before["wh:settings"].translationPromptTemplate);
    assert.equal(normalizeLookupSettings({promptTemplate:""}).promptTemplate,"");
    await loadLookupSettings();assert.equal(writes,0);
    assert.deepEqual(records,before);
  }finally{globalThis.chrome=previous;}

});

