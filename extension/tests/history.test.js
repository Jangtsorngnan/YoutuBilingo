import test from "node:test";
import assert from "node:assert/strict";
import { makeSourceSnapshot, historyEntries, deleteHistoryItem, pruneAnalysisSnapshots, clearHistoricalRecords } from "../shared/history.js";
import { clearTranslation, restoreTranslation } from "../shared/translation-record.js";
import { buildPrompt } from "../shared/translator.js";
import {normalizeSettings} from "../shared/settings.js";

test("source snapshots are independent and changed sources create a new identity", () => {
  const raw = [{ id: 1, start: 1, end: 2, text: "Original" }];
  const first = makeSourceSnapshot({ videoId: "abc", sourceId: "en", rawCues: raw, cues: raw, title: "Video", site: "youtube" });
  raw[0].text = "Changed";
  assert.equal(first.value.rawCues[0].text, "Original");
  const second = makeSourceSnapshot({ videoId: "abc", sourceId: "en", rawCues: raw, cues: raw, title: "Video", site: "youtube" });
  assert.notEqual(first.key, second.key);
  const prompt = buildPrompt(first.value.cues, [0], normalizeSettings(), "English");
  assert.match(prompt, /\[1\]Original/u);
  assert.ok(!prompt.includes("AI correction"));
});


test("history lists legacy unindexed records, protects referenced sources and excludes credentials", async () => {
  let data = { "source:x": { cues: [] }, "translation:y": { sourceKey: "source:x", versions: [] }, "import:old": { cues: [] }, settings: { apiKey: "secret" }, cacheIndex: ["translation:y"] };
  globalThis.chrome = { storage: { local: {
    get: async () => structuredClone(data), remove: async key => { delete data[key]; }, set: async values => Object.assign(data, values)
  } } };
  try {
    assert.equal(historyEntries(data).length, 3);
    await assert.rejects(deleteHistoryItem("settings"), /不允许/u);
    await assert.rejects(deleteHistoryItem("source:x"), /引用/u);
    await deleteHistoryItem("translation:y");
    assert.equal(data["translation:y"], undefined);
    await deleteHistoryItem("source:x");
    assert.equal(data.settings.apiKey, "secret");
    assert.equal(data["import:old"].cues.length, 0);
    Object.assign(data,{'source:raw':{videoId:'demo',sourceId:'local'},'source:old-ai':{videoId:'demo',sourceId:'local|ai:11111111'},'source:new-ai':{videoId:'demo',sourceId:'local|ai:22222222'},'source:other':{videoId:'other',sourceId:'local|ai:11111111'},'translation:old-ai':{sourceKey:'source:old-ai'},'translation:new-ai':{sourceKey:'source:new-ai',versions:[{id:'a'},{id:'b'}]}});
    await pruneAnalysisSnapshots({key:'source:new-ai',value:data['source:new-ai']});
    assert.equal(data['source:old-ai'],undefined);assert.equal(data['translation:old-ai'],undefined);
    assert.ok(data['source:raw']);assert.ok(data['source:other']);assert.equal(data['translation:new-ai'].versions.length,2);
    data['subtitle:youtube:demo']={entries:[{layouts:{raw:'source:raw',current:'source:new-ai'},activeLayout:'current'}]};
    data['translation:new-ai'].activeVersionId='b';data['translation:new-ai'].versions[1].translationReferences='meme => 迷因';
    await clearHistoricalRecords();
    assert.ok(data['source:raw']);assert.equal(data['translation:new-ai'].versions,undefined);
    assert.equal(data['translation:new-ai'].translationReferences,'meme => 迷因');
    assert.ok(data['source:other']);assert.equal(data.settings.apiKey,'secret');

  } finally { delete globalThis.chrome; }
});
