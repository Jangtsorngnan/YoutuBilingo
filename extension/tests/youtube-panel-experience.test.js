import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  YOUTUBE_PANEL_EXPERIENCE_KEY as key,
  readYoutubePanelExperience,
  writeYoutubePanelExperience,
  youtubePanelExperienceDefaults,
} from "../shared/youtube-panel-experience.js";

function fakeStorage(t, initial = {}) {
  const data = structuredClone(initial);
  const writes = [];
  const chromeWas = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  globalThis.chrome = { storage: { local: {
    async get(asked) { return { [asked]: structuredClone(data[asked]) }; },
    async set(values) { writes.push(values); Object.assign(data, structuredClone(values)); },
  } } };
  t.after(() => {
    if (chromeWas) Object.defineProperty(globalThis, "chrome", chromeWas);
    else delete globalThis.chrome;
  });
  return { data, writes };
}

test("YouTube defaults are compact and inspecting the options does not store or choose anything", async t => {
  const { writes } = fakeStorage(t);
  const defaults = youtubePanelExperienceDefaults();
  assert.deepEqual(defaults, {
    preferredMode: null, showWebAuto: false, showBatchTools: false,
    showWorkflowTools: false, showSubtitleTools: false,
  });
  assert.deepEqual(await readYoutubePanelExperience(), defaults);
  assert.deepEqual(writes, []);
  defaults.showWebAuto = true;
  assert.equal(youtubePanelExperienceDefaults().showWebAuto, false);
});

test("rapid changes merge into native storage and reopening preserves settings and API configs", async t => {
  const settings = { activeApiProfileId: "existing" };
  const webSettings = { configured: true, provider: "deepseek" };
  const { data, writes } = fakeStorage(t, { settings, "webPreferences:youtube": webSettings });
  await Promise.all([
    writeYoutubePanelExperience({ preferredMode: "api" }),
    writeYoutubePanelExperience({ showWebAuto: true }),
    writeYoutubePanelExperience({ showWorkflowTools: true, showBatchTools: true }),
  ]);
  await writeYoutubePanelExperience({ showWebAuto: false, showSubtitleTools: true });
  const reopened = await import("../shared/youtube-panel-experience.js?reopen");
  assert.deepEqual(await reopened.readYoutubePanelExperience(), {
    preferredMode: "api", showWebAuto: false, showBatchTools: true,
    showWorkflowTools: true, showSubtitleTools: true,
  });
  assert.deepEqual(data.settings, settings);
  assert.deepEqual(data["webPreferences:youtube"], webSettings);
  assert.ok(writes.every(update => Object.keys(update).length === 1 && key in update));
});

test("invalid values cannot select a mode or turn on visibility", async t => {
  fakeStorage(t, { [key]: { preferredMode: "auto", showWebAuto: "true", oldControl: true } });
  assert.deepEqual(await readYoutubePanelExperience(), youtubePanelExperienceDefaults());
  const written = await writeYoutubePanelExperience({ preferredMode: "manual", showWebAuto: 1 });
  assert.equal(written.preferredMode, "manual");
  assert.equal(written.showWebAuto, false);
  assert.equal("oldControl" in written, false);
});

test("YouTube settings expose opt-in controls under Processing", () => {
  const html = readFileSync(new URL("../options.html", import.meta.url), "utf8");
  const section = html.split('id="settings-processing"')[1].split('id="translation-heading"')[0];
  assert.match(section, /id="youtube-panel-settings"[^>]*disabled/);
  for (const flag of ["web-auto","batch-tools","workflow-tools","subtitle-tools"]) {
    assert.match(section, new RegExp('id="youtube-show-' + flag + '" type="checkbox"'));
  }
  assert.match(section, /value="manual"[\s\S]*value="api"/);
});
