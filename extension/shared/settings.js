import { SHARED_RULES, TASK_RULES } from "./workflow.js";
import { normalizeApiProfiles } from "./api-profiles.js";
import {initializePromptSettings} from './prompt-settings.js';

import {DEFAULT_STYLE, normalizeCaptionStyle} from "./caption-style.js";
export {DEFAULT_STYLE};

export const DEFAULT_SETTINGS = {
  
  workflowPrompts:{shared:SHARED_RULES,...TASK_RULES},
  cutLongWords:20, cutBatchWords:800, cutLocalEnabled:false, cutProvider:"deepseek",
  cutPauseEnabled:true,cutGrammarEnabled:true,
  cutPauseSeconds:1,cutGrammarStrategy:"standard",
  processingTasks:{translation:true,notes:true,wordFix:false},
  apiBaseUrl: "https://api.deepseek.com",
  apiKey: "",
  model: "deepseek-flash",
  targetLanguage: "简体中文",
  context: "",
  batchSize: 100,
  contextBefore: 2,
  contextAfter: 2,
  overlayEnabled: true,
  bilibiliOverlayEnabled: false,
  englishSegmentationEnabled: false,
  autoSkipAds: true,
  clearSpeakerMarkers: true,
  hideBracketNotes: false,
  maskCensored: false,
  clearTranslationPeriods: false,
  style: DEFAULT_STYLE
};

const whole = (value, min, fallback) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min ? number : fallback;
};

// Only diagnose a likely pasted batch. Never use this to replace a user's
// saved template: custom Prompts must survive load and save byte-for-byte.
export function containsGeneratedBatch(text) {
  return typeof text === "string"
    && /VCT-[0-9a-f]{8}-B\d+of\d+/iu.test(text)
    && /(?:^|\n)\s*\d+\s*:\s*\S|\[\[?\d+(?:[-–—]\d+)?\]\]?/mu.test(text);
}

export function normalizeSettings(input = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...input };
  for(const field of ["processingStage","aiSegmentationBeforeTranslation","aiSegmentationRepair","satTargetWords","satFineThreshold"])delete settings[field];
  settings.workflowPrompts={...DEFAULT_SETTINGS.workflowPrompts};
  for(const key of Object.keys(settings.workflowPrompts)){
    const value=input.workflowPrompts?.[key];
    if(typeof value==='string')settings.workflowPrompts[key]=value;
  }

  settings.processingTasks={translation:input.processingTasks?.translation!==false,notes:input.processingTasks?.notes!==false,wordFix:input.processingTasks?.wordFix===true};
  for(const field of ['promptTemplate','polishPromptTemplate','notePromptTemplate','sharedPromptRequirements','promptModes','processingMode'])delete settings[field];
  delete settings.cutTask;
  delete settings.cutScope;
  settings.cutLocalEnabled=input.cutLocalEnabled===true;
  delete settings.cutRepairTranslate;
  delete settings.cutPunctuationEnabled;
  for(const key of ["cutPauseEnabled","cutGrammarEnabled"])settings[key]=input[key]!==false;
  settings.cutPauseSeconds=Number.isFinite(Number(input.cutPauseSeconds))&&Number(input.cutPauseSeconds)>=0?Number(input.cutPauseSeconds):1;
  settings.cutGrammarStrategy=['simple','conservative','standard'].includes(input.cutGrammarStrategy)?input.cutGrammarStrategy:'standard';
  settings.cutProvider=["api","qwen","gemini","chatgpt"].includes(input.cutProvider)?input.cutProvider:"deepseek";
  Object.assign(settings, normalizeApiProfiles(input));
  settings.batchSize = whole(settings.batchSize, 1, 100);
  settings.contextBefore = whole(settings.contextBefore, 0, 2);
  settings.contextAfter = whole(settings.contextAfter, 0, 2);
  settings.overlayEnabled = input.overlayEnabled === undefined ? true : Boolean(input.overlayEnabled);
  settings.bilibiliOverlayEnabled = input.bilibiliOverlayEnabled === undefined
    ? false : Boolean(input.bilibiliOverlayEnabled);
  settings.englishSegmentationEnabled = input.englishSegmentationEnabled === undefined
    ? false : Boolean(input.englishSegmentationEnabled);
  settings.autoSkipAds = input.autoSkipAds === undefined ? true : Boolean(input.autoSkipAds);
  settings.clearSpeakerMarkers = input.clearSpeakerMarkers !== false;
  settings.clearTranslationPeriods = Boolean(input.clearTranslationPeriods);
  settings.style = normalizeCaptionStyle(input.style ?? {});
  if (input.style?.learningEnabled === undefined)
    settings.style.learningEnabled = input.displayMode === "learning" || settings.style.ktvEnabled;
  if (!["original", "bilingual", "translation", "learning"].includes(settings.displayMode))
    settings.displayMode = settings.style.learningEnabled ? "learning" : null;
  if (settings.displayMode === "learning" && !settings.style.learningEnabled) settings.displayMode = "bilingual";
  return settings;
}

export const YOUTUBE_CAPTION_BEHAVIOR_FIELDS = [
  "overlayEnabled", "englishSegmentationEnabled", "autoSkipAds", "clearSpeakerMarkers",
  "hideBracketNotes", "maskCensored", "clearTranslationPeriods"
];
export const YOUTUBE_CAPTION_BEHAVIOR_STYLE_FIELDS = ["ktvEnabled", "learningEnabled", "learningVariant", "learningRevealFromEnd"];

export const MEMORY_SITES = ["youtube", "bilibili", "kick", "local"];
export const MEMORY_FIELDS = ["style", "displayMode", "activeApiProfileId", "overlayEnabled", "bilibiliOverlayEnabled", "englishSegmentationEnabled", "autoSkipAds", "clearSpeakerMarkers", "hideBracketNotes", "maskCensored", "clearTranslationPeriods", "cutLongWords", "cutBatchWords", "cutLocalEnabled", "cutPauseEnabled", "cutGrammarEnabled", "cutProvider", "processingTasks"];
let memoryWrites = Promise.resolve();
function memorySnapshot(settings) { return Object.fromEntries(MEMORY_FIELDS.map(key => [key, structuredClone(settings[key])])); }
async function seedMemories() {
  await initializePromptSettings(chrome.storage.local);
  const keys=MEMORY_SITES.map(site=>`settings:${site}`), data=await chrome.storage.local.get(["settings",...keys]);
  const seed=memorySnapshot(normalizeSettings(data.settings || {})), missing={};
  for(const key of keys){
    const current=data[key];
    const clean=current?Object.fromEntries(Object.entries(current).filter(([field])=>MEMORY_FIELDS.includes(field))):structuredClone(seed);
    if(clean.processingTasks)clean.processingTasks={translation:clean.processingTasks.translation!==false,notes:clean.processingTasks.notes!==false,wordFix:clean.processingTasks.wordFix===true};
    if(JSON.stringify(current)!==JSON.stringify(clean))missing[key]=clean;
  }
  if(Object.keys(missing).length) await chrome.storage.local.set(missing);
}
function queueMemory(action) {
  const work = memoryWrites.then(() => globalThis.navigator?.locks
    ? navigator.locks.request("youtubilingo-usage-settings", action) : action());
  memoryWrites = work.catch(() => {});
  return work;
}
export async function loadSettings(site) {
  if(!MEMORY_SITES.includes(site)) { await queueMemory(initializePromptSettings.bind(null,chrome.storage.local)); return normalizeSettings((await chrome.storage.local.get("settings")).settings || {}); }
  await queueMemory(seedMemories);
  const data=await chrome.storage.local.get(["settings",`settings:${site}`]);
  return normalizeSettings({...data.settings,...data[`settings:${site}`]});
}

export async function saveSettings(settings, site) {
  const normalized = normalizeSettings(settings);
  if(MEMORY_SITES.includes(site)) {
    await queueMemory(async()=>{await seedMemories();await chrome.storage.local.set({[`settings:${site}`]:memorySnapshot(normalized)});});
    return loadSettings(site);
  }
  await queueMemory(seedMemories);
  const latest=(await chrome.storage.local.get("settings")).settings || {};
  const saved=normalizeSettings({...latest,...normalized,workflowPrompts:normalized.workflowPrompts ?? latest.workflowPrompts});
  await chrome.storage.local.set({ settings: saved });
  return saved;
}

export async function patchUsageSettings(changes, site) {
  if (!MEMORY_SITES.includes(site)) throw new Error("未知使用场景");
  const patch = structuredClone(Object.fromEntries(MEMORY_FIELDS.filter(key => Object.hasOwn(changes, key)).map(key => [key, changes[key]])));
  await queueMemory(async () => {
    await seedMemories();
    const data = await chrome.storage.local.get(["settings", `settings:${site}`]);
    const current = normalizeSettings({ ...data.settings, ...data[`settings:${site}`] });
    if (patch.activeApiProfileId && !current.apiProfiles.some(profile => profile.id === patch.activeApiProfileId)) throw new Error("API 配置已删除，请重新选择");
    const updated = normalizeSettings({ ...current, ...patch, style: { ...current.style, ...patch.style } });
    await chrome.storage.local.set({ [`settings:${site}`]: memorySnapshot(updated) });
  });
  return loadSettings(site);
}

// Read the latest shared settings and update only the requested batch field.
// Copying prompts or changing panel preferences must never replace templates.
export async function setTranslationBatchSize(value, profileId = null) {
  const size = Number(value);
  if (!Number.isSafeInteger(size) || size < 1) throw new Error("每批条数请输入大于 0 的整数");
  await queueMemory(async () => {
    const data = await chrome.storage.local.get("settings");
    const settings = normalizeSettings(data.settings);
    if (profileId) {
      const profile = settings.apiProfiles.find(item => item.id === profileId);
      if (!profile?.independentTranslation) throw new Error("API 配置已变化，请重新选择");
      profile.translationSettings = { ...profile.translationSettings, batchSize: size };
    } else settings.batchSize = size;
    await chrome.storage.local.set({ settings });
  });
}

export { apiEndpoint } from "./api-request.js";
