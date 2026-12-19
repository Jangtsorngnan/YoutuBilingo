import { mergeTranslationReferences, splitTranslationReferences } from './subtitle-notes.js';

const KEY = 'sharedTranslationTerms';
export const termEntries = text => splitTranslationReferences(`翻译参考:\n${text || '无'}`).references;
export async function loadTermLibrary() {
  return String((await chrome.storage.local.get(KEY))[KEY] || '');
}
export async function saveTermLibrary(text) {
  const parsed = splitTranslationReferences(`翻译参考:\n${text || '无'}`);
  const normalized = mergeTranslationReferences('', parsed.references, parsed.unrecognized);
  await chrome.storage.local.set({ [KEY]: normalized });
  return normalized;
}
export async function addLibraryTerms(entries) {
  const action = async () => saveTermLibrary(mergeTranslationReferences(await loadTermLibrary(), entries));
  return globalThis.navigator?.locks?.request ? navigator.locks.request(KEY, action) : action();
}
