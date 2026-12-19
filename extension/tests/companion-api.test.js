import test from "node:test";
import assert from "node:assert/strict";
import { createCompanionApi, getCompanionId, setCompanionId } from "../shared/companion-api.js";

const companionId = "a".repeat(32);
function fixture() {
  const values = {};
  const storage = {
    async get(key) { return { [key]: values[key] }; },
    async set(patch) { Object.assign(values, patch); },
    async remove(key) { delete values[key]; }
  };
  const calls = [];
  const api = createCompanionApi({ storage,
    loadSettings: async () => ({ apiProfiles: [{ id: "p1", name: "测试", apiBaseUrl: "https://api.example.com", model: "test-model", apiKey: "secret",thinkingMode:'off' }] }),
    request: async (prompt, profile) => { calls.push({ prompt, profile }); return "回答"; },
    permissionContains: async () => true,
    endpoint: base => `${base}/chat/completions`
  });
  return { storage, api, calls };
}

test("only paired extension can list non-secret profiles and request completion", async () => {
  const { storage, api, calls } = fixture();
  await setCompanionId(storage, companionId);
  const message = { protocol: "youtubilingo-ai-v1", type: "profiles" };
  assert.equal((await api(message, { id: "b".repeat(32) })).ok, false);
  const listed = await api(message, { id: companionId });
  assert.equal(listed.ok, true);
  assert.equal(JSON.stringify(listed).includes("secret"), false);
  assert.equal(listed.profiles[0].ready, true);
  assert.equal(listed.profiles[0].thinkingMode,'off');
  const reply = await api({ protocol: "youtubilingo-ai-v1", type: "complete", taskId: "task-1", profileId: "p1", prompt: "解释这个词" }, { id: companionId });
  assert.equal(reply.text, "回答");
  assert.equal(reply.taskId, "task-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].profile.apiKey, "secret");
  assert.equal(calls[0].profile.thinkingMode,'off');
});

test("invalid pairing is rejected and long prompts are passed through", async () => {
  const { storage, api, calls } = fixture();
  await assert.rejects(setCompanionId(storage, "invalid"));
  await setCompanionId(storage, companionId);
  assert.equal(await getCompanionId(storage), companionId);
  const response = await api({ protocol: "youtubilingo-ai-v1", type: "complete", taskId: "task", profileId: "p1", prompt: "x".repeat(20001) }, { id: companionId });
  assert.equal(response.ok, true);
  assert.equal(calls[0].prompt.length, 20001);
  await setCompanionId(storage, "");
  assert.equal(await getCompanionId(storage), "");
});
