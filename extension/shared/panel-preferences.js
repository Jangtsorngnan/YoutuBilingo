export function normalizePanelPreferences(input = {}) {
  const validTabs = ["captions", "translate", "export", "style"];
  return {
    layout: input.layout === "article" ? "article" : "list",
    autoScroll: input.autoScroll !== false,
    translationMethod:['api','manual','google'].includes(input.translationMethod)?input.translationMethod:'web',
    processingWorkflow:input.processingWorkflow==='segmentation'?'segmentation':'direct',
    processingPanels:{repair:input.processingPanels?.repair===true},
    polishOriginal:input.polishOriginal!==false,
    exportLanguage: ["original", "translation", "bilingual"].includes(input.exportLanguage) ? input.exportLanguage : "original",
    exportFormat: ["plain", "srt", "vtt", "json3", "html", "ass"].includes(input.exportFormat) ? input.exportFormat : "plain",
    exportIncludeTime: input.exportIncludeTime === true,
    exportIncludeNotes: input.exportIncludeNotes !== false,
    selectionCopyOriginal: input.selectionCopyOriginal !== false,
    selectionCopyTranslation: input.selectionCopyTranslation !== false,
    selectionCopyTime: input.selectionCopyTime === true,
    selectionCopyNotes: input.selectionCopyNotes === true,
    activeTabs: Object.fromEntries(["youtube", "bilibili", "kick", "local"].filter(site => validTabs.includes(input.activeTabs?.[site]))
      .map(site => [site, input.activeTabs[site]]))
  };
}

export async function loadPanelPreferences(site) {
  const valid=["youtube","bilibili","kick","local"].includes(site);
  if(!valid) return normalizePanelPreferences((await chrome.storage.local.get("panelPreferences")).panelPreferences);
  const keys=["youtube","bilibili","kick","local"].map(value=>`panelPreferences:${value}`);
  const data=await chrome.storage.local.get(["panelPreferences",...keys]), missing={};
  for(const key of keys) if(!data[key]) missing[key]=normalizePanelPreferences(data.panelPreferences);
  if(Object.keys(missing).length) await chrome.storage.local.set(missing);
  return normalizePanelPreferences(data[`panelPreferences:${site}`] || missing[`panelPreferences:${site}`]);
}

let pendingWrite = Promise.resolve();
export function savePanelPreferences(changes, site) {
  const snapshot = structuredClone(changes);
  const update = async () => {
    const current = await loadPanelPreferences(site);
    const values = normalizePanelPreferences({ ...current, ...snapshot,
      activeTabs: { ...current.activeTabs, ...snapshot.activeTabs },processingPanels:{...current.processingPanels,...snapshot.processingPanels} });
    const key=["youtube","bilibili","kick","local"].includes(site)?`panelPreferences:${site}`:"panelPreferences";
    await chrome.storage.local.set({ [key]: values });
    return values;
  };
  const write = pendingWrite.then(() => globalThis.navigator?.locks
    ? navigator.locks.request("youtubilingo-panel-preferences", update) : update());
  pendingWrite = write.catch(() => {});
  return write;
}
