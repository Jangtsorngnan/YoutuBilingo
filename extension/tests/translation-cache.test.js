import test from "node:test";
import assert from "node:assert/strict";
import { translationCacheKey } from "../shared/translation-cache.js";

const base = {
  videoId: "YMPtsPJFVg4",
  sourceId: "en|asr|English|smart",
  cues: [{ text: "Hello." }, { text: "Welcome." }],
  settings: {
    targetLanguage: "简体中文", apiBaseUrl: "https://api.deepseek.com",
    model: "deepseek-chat", promptTemplate: "Translate {subtitles}", context: ""
  }
};

test("saved translations survive API and Prompt edits", () => {
  const key = translationCacheKey(base);
  assert.equal(key, translationCacheKey({
    ...base,
    settings: { ...base.settings, model: "another-model", promptTemplate: "Another prompt", apiBaseUrl: "https://example.org" }
  }));
  assert.notEqual(key, translationCacheKey({
    ...base, settings: { ...base.settings, targetLanguage: "日语" }
  }));
  assert.notEqual(key, translationCacheKey({
    ...base, cues: [{ text: "A different subtitle." }]
  }));
});
