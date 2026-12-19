import {SHARED_RULES,TASK_RULES} from './workflow.js';

const PROMPT_REVISION=3;

// Replace the old task templates once. Never rewrite edits on subsequent loads.
export async function initializePromptSettings(storage){
  const {settings:raw={},promptDefaults}=await storage.get(['settings','promptDefaults']);
  if(raw.promptRevision>=PROMPT_REVISION)return;
  const old={...promptDefaults,...raw.workflowPrompts};
  const legacy={translation:raw.promptTemplate,polish:raw.polishPromptTemplate,notes:raw.notePromptTemplate,shared:raw.sharedPromptRequirements};
  for(const [key,value] of Object.entries(legacy))if(value!==undefined)old[key]??=value;
  const workflowPrompts={shared:old.shared??SHARED_RULES,...TASK_RULES};
  const settings={...raw,workflowPrompts,promptRevision:PROMPT_REVISION};
  for(const key of ['wordPromptFormat','taskRuleLayout','subtitlePromptRevision','publicTranslationRevision','promptTemplate','polishPromptTemplate','notePromptTemplate','sharedPromptRequirements','promptModes','processingMode','emptyWordRepair','bodyRangePrompt'])delete settings[key];
  // Update copies of the public prompt without overwriting separate API instructions.
  for(const profile of Array.isArray(settings.apiProfiles)?settings.apiProfiles:[]){
    const task=profile?.translationSettings;
    const text=task?.workflowTranslation;
    if(typeof text!=='string'||!old.translation)continue;
    if(text===old.translation||text.endsWith('\n'+old.translation)){
      task.workflowTranslation=text.slice(0,-old.translation.length)+TASK_RULES.translation;
    }
  }
  const update={settings};
  if(Object.keys(old).length)update.previousWorkflowPrompts=old;
  await storage.set(update);
  if(promptDefaults){
    const obsolete=Object.keys(await storage.get(null)).filter(key=>key==='promptDefaults'||key.startsWith('developerPromptDefault:'));
    if(obsolete.length)await storage.remove(obsolete);
  }
}
