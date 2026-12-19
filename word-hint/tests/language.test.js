import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLanguageReply, normalizeLanguage, fallbackLanguage, detectTextLanguage, lookupLanguageName, speechLocale } from "../shared/language.js";

test("语言标记在流式输出的每个片段都不会显示", () => {
  const tag = "[Lang:JA]";
  for (let i = 1; i <= tag.length; i++) {
    assert.equal(parseLanguageReply(tag.slice(0, i), {streaming:true}).text, "");
  }
  assert.deepEqual(parseLanguageReply("[Lang:JA]\n**日本**（にほん）", {streaming:true}), {language:"ja", text:"**日本**（にほん）"});
  assert.deepEqual(parseLanguageReply("\n**[LANG:EN]**\nA word"), {language:"en", text:"A word"});
  assert.deepEqual(parseLanguageReply("[Learning] is useful"), {language:"", text:"[Learning] is useful"});
  assert.deepEqual(parseLanguageReply("[Lang:XX]\nAnswer"), {language:"", text:"Answer"});
  assert.deepEqual(parseLanguageReply("[Lang:Japanese]\n答え"), {language:"ja", text:"答え"});
  assert.deepEqual(parseLanguageReply("[Lang:unknown]\nAnswer"), {language:"", text:"Answer"});
});

test("语言代码支持日语、韩语及地区，缺失结果时按文字回退", () => {
  assert.equal(normalizeLanguage("JP"), "ja");
  assert.equal(normalizeLanguage("KR"), "ko");
  assert.equal(normalizeLanguage("zh_cn"), "zh-CN");
  assert.equal(speechLocale("ja"), "ja-JP");
  assert.equal(fallbackLanguage("こんにちは"), "ja");
  assert.equal(fallbackLanguage("한국어"), "ko");
  assert.equal(fallbackLanguage("hello"), "en");
  assert.equal(fallbackLanguage("猫", "猫が好きです。"), "ja");
  assert.equal(fallbackLanguage("猫", "这只猫很可爱。"), "zh");
  assert.equal(fallbackLanguage("hello", "helloと言いました。"), "en");
});

test("朗读语言优先根据文字与原句判断，必要时使用 Chrome 本地检测", async () => {
  const samples = [];
  const detect = async text => {
    samples.push(text);
    return {isReliable:true,languages:[{language:"fr",percentage:95}]};
  };
  assert.equal(await detectTextLanguage("猫", "猫が好きです。", detect), "ja");
  assert.equal(await detectTextLanguage("한국어", "", detect), "ko");
  assert.deepEqual(samples, []);
  assert.equal(await detectTextLanguage("bonjour", "Bonjour, comment allez-vous ?", detect), "fr");
  assert.equal(samples[0], "Bonjour, comment allez-vous ?");
  assert.equal(await detectTextLanguage("hello", "helloと言いました。", async () => ({isReliable:false,languages:[]})), "en");
  assert.equal(await detectTextLanguage("猫", "这只猫很可爱。", async () => {throw Error("unavailable");}), "zh");
  assert.equal(await detectTextLanguage("cat", "猫がいます。", async () => ({isReliable:true,languages:[{language:"ja",percentage:99}]})), "en");
});

test("查词语言使用语言名称，无法识别时默认英语", () => {
  assert.equal(lookupLanguageName("ja-JP"), "Japanese");
  assert.equal(lookupLanguageName("en"), "English");
  assert.equal(lookupLanguageName("fr"), "French");
  assert.equal(lookupLanguageName(""), "English");
});
