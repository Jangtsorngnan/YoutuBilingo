export const YOUTUBE_PANEL_EXPERIENCE_KEY = "youtubePanelExperience";
const YOUTUBE_PANEL_PREFERENCES_KEY = "panelPreferences:youtube";

export function youtubePanelExperienceDefaults() {
  return {
    preferredMode: null,
    showWebAuto: false,
    simpleMode: false,
    optimizeImport: true,
    showBatchTools: true,
    showWorkflowTools: false,
    showSubtitleTools: false,
  };
}

function normalize(value) {
  const defaults = youtubePanelExperienceDefaults();
  return Object.fromEntries(Object.keys(defaults).map(key => {
    const stored = value?.[key];
    return [key, key === "preferredMode"
      ? (stored === "manual" || stored === "api" ? stored : null)
      : typeof stored === "boolean" ? stored : defaults[key]];
  }));
}

export async function readYoutubePanelExperience() {
  const data = await chrome.storage.local.get(YOUTUBE_PANEL_EXPERIENCE_KEY);
  return normalize(data[YOUTUBE_PANEL_EXPERIENCE_KEY]);
}

let writes = Promise.resolve();
export function writeYoutubePanelExperience(patch, { applyPreferredMode = false } = {}) {
  const snapshot = { ...patch };
  const update = async () => {
    const updateMode = applyPreferredMode && ["manual", "api"].includes(snapshot.preferredMode);
    const keys = updateMode ? [YOUTUBE_PANEL_EXPERIENCE_KEY, YOUTUBE_PANEL_PREFERENCES_KEY, "panelPreferences"] : YOUTUBE_PANEL_EXPERIENCE_KEY;
    const data = await chrome.storage.local.get(keys);
    const next = normalize({ ...data[YOUTUBE_PANEL_EXPERIENCE_KEY], ...snapshot });
    const changes = { [YOUTUBE_PANEL_EXPERIENCE_KEY]: next };
    if (updateMode) {
      const current = data[YOUTUBE_PANEL_PREFERENCES_KEY] ?? data.panelPreferences;
      changes[YOUTUBE_PANEL_PREFERENCES_KEY] = { ...current, translationMethod: next.preferredMode };
    }
    await chrome.storage.local.set(changes);
    return next;
  };
  // Options and the YouTube panel can both update the same scoped record.
  const work = writes.then(() => globalThis.navigator?.locks
    ? navigator.locks.request(YOUTUBE_PANEL_EXPERIENCE_KEY, update)
    : update());
  writes = work.catch(() => {});
  return work;
}
