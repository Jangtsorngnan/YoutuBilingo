import { loadSettings, patchUsageSettings } from "./settings.js";
import { loadPanelPreferences, savePanelPreferences } from "./panel-preferences.js";

const site = "youtube";
const sourcePreference = "youtubeCaptionPreference";
const switches = {
  overlay: "overlayEnabled",
  segmentation: "englishSegmentationEnabled",
  "auto-skip": "autoSkipAds",
  speaker: "clearSpeakerMarkers",
  annotations: "hideBracketNotes",
  censored: "maskCensored",
  periods: "clearTranslationPeriods",
};

export async function initializeYoutubeCaptionSettings() {
  const control = suffix => document.getElementById(`youtube-caption-${suffix}`);
  const status = control("settings-status");
  let revision = 0, pending = 0;

  async function refresh() {
    const id = ++revision;
    const [settings, panel, data] = await Promise.all([
      loadSettings(site), loadPanelPreferences(site), chrome.storage.local.get(sourcePreference),
    ]);
    if (pending || id !== revision) return;
    for (const [name, key] of Object.entries(switches)) control(name).checked = Boolean(settings[key]);
    control("follow").checked = panel.autoScroll;
    control("ktv").checked = settings.style.ktvEnabled;
    control("learning").checked = settings.style.learningEnabled;
    control("learning-options").hidden = !settings.style.learningEnabled;
    control("learning-variant").value = settings.style.learningVariant;
    control("reveal-row").hidden = settings.style.learningVariant !== "delayed";
    control("learning-reveal").value = settings.style.learningRevealFromEnd;
    const language = data[sourcePreference]?.languageCode;
    control("language").textContent = `字幕语言偏好：${language || "尚未选择"}`;
    control("clear-language").disabled = !language;
  }

  async function save(savePreference) {
    ++pending;
    try {
      await savePreference();
      status.textContent = "字幕设置已保存。";
    } catch {
      status.textContent = "未能保存字幕设置，请重试。";
    } finally {
      if (!--pending) await refresh().catch(() => {});
    }
  }

  await refresh();
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (!pending && area === "local" && (changes["settings:youtube"] || changes.settings
      || changes["panelPreferences:youtube"] || changes[sourcePreference])) refresh().catch(() => {});
  });
  for (const [name, key] of Object.entries(switches)) {
    control(name).addEventListener("change", ({ target }) => save(() => patchUsageSettings({ [key]: target.checked }, site)));
  }
  control("follow").addEventListener("change", ({ target }) => save(() => savePanelPreferences({ autoScroll: target.checked }, site)));
  control("ktv").addEventListener("change", ({ target }) => save(() => patchUsageSettings({ style: { ktvEnabled: target.checked } }, site)));
  control("learning").addEventListener("change", ({ target }) => {
    const enabled = target.checked;
    return save(() => patchUsageSettings({ displayMode: enabled ? "learning" : "bilingual", style: { learningEnabled: enabled } }, site));
  });
  control("learning-variant").addEventListener("change", ({ target }) => save(() => patchUsageSettings({ style: { learningVariant: target.value } }, site)));
  control("learning-reveal").addEventListener("change", ({ target }) => {
    const value = target.valueAsNumber;
    if (!Number.isInteger(value) || value < 1 || value > 20) {
      status.textContent = "请输入 1 到 20 的整数。";
      return refresh().catch(() => {});
    }
    return save(() => patchUsageSettings({ style: { learningRevealFromEnd: value } }, site));
  });
  control("clear-language").addEventListener("click", () => save(() => chrome.storage.local.remove(sourcePreference)));
  control("settings").disabled = false;
}
