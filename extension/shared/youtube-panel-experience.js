export const YOUTUBE_PANEL_EXPERIENCE_KEY = "youtubePanelExperience";

export function youtubePanelExperienceDefaults() {
  return {
    preferredMode: null,
    showWebAuto: false,
    showBatchTools: false,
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
      : stored === true];
  }));
}

export async function readYoutubePanelExperience() {
  const data = await chrome.storage.local.get(YOUTUBE_PANEL_EXPERIENCE_KEY);
  return normalize(data[YOUTUBE_PANEL_EXPERIENCE_KEY]);
}

let writes = Promise.resolve();
export function writeYoutubePanelExperience(patch) {
  const update = async () => {
    const current = await readYoutubePanelExperience();
    const next = normalize({ ...current, ...patch });
    await chrome.storage.local.set({ [YOUTUBE_PANEL_EXPERIENCE_KEY]: next });
    return next;
  };
  // Options and the YouTube panel can both update the same scoped record.
  const work = writes.then(() => globalThis.navigator?.locks
    ? navigator.locks.request(YOUTUBE_PANEL_EXPERIENCE_KEY, update)
    : update());
  writes = work.catch(() => {});
  return work;
}
