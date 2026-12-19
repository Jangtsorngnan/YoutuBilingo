import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveTranslationRoute, translationLanguageCode } from "../shared/translation-routing.js";

test("目标语言可使用常见语言名称、代码和地区", () => {
  for (const label of ["简体中文", "繁體中文", "中文", "Chinese", "zh-CN", "ZH"]) assert.equal(translationLanguageCode(label), "zh");
  for (const label of ["英语", "英文", "English", "en-US", "EN"]) assert.equal(translationLanguageCode(label), "en");
  for (const label of ["日语", "日本語", "Japanese", "ja-JP", "JP"]) assert.equal(translationLanguageCode(label), "ja");
  for (const label of ["韩语", "한국어", "Korean", "KR"]) assert.equal(translationLanguageCode(label), "ko");
  assert.equal(translationLanguageCode("法语"), "fr");
  assert.equal(translationLanguageCode("Deutsch"), "de");
});

test("原文为中文且目标是中文时，默认按 EN、JP 输出", () => {
  const route = resolveTranslationRoute("zh-CN", "简体中文", "英语、日语");
  assert.equal(route.usedFallback, true);
  assert.equal(route.language, "英语、日语");
  assert.match(route.format, /EN：<英语译文>\nJP：<日语译文>/u);
});

test("仅原文与目标相同时改用备用语言，并去除与原文相同的语言", () => {
  assert.deepEqual(resolveTranslationRoute("en", "简体中文", "英语、日语"), {language:"简体中文", format:"", usedFallback:false});
  assert.deepEqual(resolveTranslationRoute("ja", "Japanese", "英语、日语"), {language:"英语", format:"", usedFallback:true});
  assert.deepEqual(resolveTranslationRoute("en", "英文", "EN、JP"), {language:"JP", format:"", usedFallback:true});
  assert.deepEqual(resolveTranslationRoute("", "简体中文", "英语、日语"), {language:"简体中文", format:"", usedFallback:false});
});

test("备用目标可自定义、去重，同语言时自动排除原文", () => {
  const route = resolveTranslationRoute("zh", "中文", "中文、法语、法文、德语");
  assert.equal(route.language,"法语、德语");
  assert.match(route.format, /FR：<法语译文>\nDE：<德语译文>/u);
  const fallback = resolveTranslationRoute("zh", "中文", "中文");
  assert.equal(fallback.language,"英语、日语");
});
