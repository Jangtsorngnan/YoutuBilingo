import test from 'node:test';
import assert from 'node:assert/strict';
import { projectGroups, projectExport, deleteProjectGroups, updateRecordPart, updateProjects, deleteHistoryVersion, filterProjects } from '../shared/project-history.js';
import { resolveApiTranslationSettings } from '../shared/api-profiles.js';
import { normalizeSettings } from '../shared/settings.js';
import { saveTermLibrary, addLibraryTerms } from '../shared/term-library.js';

function fixture() {
  return {
    settings: { apiKey: 'private', workflowPrompts: { shared: 'custom rules' } }, sharedTranslationTerms: 'term => 用户译法',
    'subtitle:youtube:video': { activeId: 'capture', entries: [{ id: 'capture', layouts: { raw: 'source:subtitle:capture:raw', smart: 'source:subtitle:capture:smart' } }] },
    'source:subtitle:capture:raw': { videoId: 'video', title: 'Video', url: 'https://www.youtube.com/watch?v=video', cues: [{ id: 1, text: 'original', start: 0, end: 2 }] },
    'source:subtitle:capture:smart': { videoId: 'video', title: 'Video', cues: [{ id: 1, text: 'original', start: 0, end: 2 }] },
    'translation:a': { sourceKey: 'source:subtitle:capture:smart', targetLanguage: '中文', activeVersionId: 'a', versions: [{ id: 'a', name: 'A', translations: { 1: '原译文' }, corrections: { 1: 'repair' }, notes: { 1: 'note' }, translationReferences: 'term => 工程译法' }, { id: 'b', name: 'B', translations: { 1: '其他译文' } }], timingEdits: { 1: { start: 0.5 } } },
    'import:video': { videoId: 'video', title: 'Video', cues: [{ id: 2, text: 'custom' }] },
    'source:other': { videoId: 'other', title: 'Other', url: 'https://www.youtube.com/watch?v=other', cues: [] }
  };
}
function storage(data) {
  globalThis.chrome = { storage: { local: {
    get: async keys => keys == null ? structuredClone(data) : Object.fromEntries((keys==null?Object.keys(data):Array.isArray(keys) ? keys : [keys]).filter(key => Object.hasOwn(data, key)).map(key => [key, structuredClone(data[key])])),
    set: async values => Object.assign(data, structuredClone(values)), remove: async key => { delete data[key]; }
  } } };
}
test('project grouping follows source references and track indexes without merging unrelated videos', () => {
  const data = fixture(), groups = projectGroups(data);
  assert.equal(groups.length, 2);
  const video = groups.find(group => group.title === 'Video');
  assert.equal(video.entries.length, 4); assert.deepEqual(video.indexKeys, ['subtitle:youtube:video']);
  const exported = projectExport(data, [video.id]);
  assert.equal(Object.keys(exported.records).length, 5);
  assert.equal(exported.records.settings, undefined); assert.equal(exported.records.sharedTranslationTerms, undefined);
  assert.equal(exported.records['source:other'], undefined);
});
test('clearing results preserves source boundaries and edits, while independent note/term clearing preserves translations', () => {
  const original = fixture()['translation:a'];
  const notes = updateRecordPart(original, 'notes');
  assert.deepEqual(notes.notes, {}); assert.equal(notes.translations[1], '原译文'); assert.equal(notes.translationReferences, 'term => 工程译法');
  const terms = updateRecordPart(original, 'references'); assert.equal(terms.translationReferences, ''); assert.equal(terms.notes[1], 'note');
  const cleared = updateRecordPart(original, 'results');
  assert.deepEqual(cleared.translations, {}); assert.deepEqual(cleared.corrections, {}); assert.deepEqual(cleared.timingEdits, original.timingEdits); assert.equal(cleared.sourceKey, original.sourceKey);
  assert.equal(original.versions[0].translations[1], '原译文'); assert.equal(Object.hasOwn(cleared, 'translations'), true);
});
test('bulk project deletion cleans track indexes and dependent records, retaining public settings and other videos', async () => {
  const data = fixture(); storage(data);
  data['deepseekJob:youtube'] = { id: 'this-job', planKey: 'translation:a:150:clean-notes' };
  data['qwenJob:youtube'] = { id: 'other-job', planKey: 'translation:other:100' };
  try {
    assert.equal(await deleteProjectGroups(['settings']), 0);
    await deleteProjectGroups(['subtitle:youtube:video']);
    assert.deepEqual(Object.keys(data).sort(), ['settings', 'sharedTranslationTerms', 'source:other', 'qwenJob:youtube'].sort());
    assert.equal(data.settings.apiKey, 'private');
  } finally { delete globalThis.chrome; }
});
test('an orphaned saved track index can be exported and deleted without requiring a missing source payload', async () => {
  const data = { 'subtitle:youtube:orphan': { activeId: 'broken', entries: [{ id: 'broken', layouts: { raw: 'source:missing' } }] } }; storage(data);
  try {
    const groups = projectGroups(data); assert.equal(groups.length, 1);
    assert.ok(projectExport(data, [groups[0].id]).records['subtitle:youtube:orphan']);
    await deleteProjectGroups([groups[0].id]); assert.deepEqual(data, {});
  } finally { delete globalThis.chrome; }
});
test('older video filters follow the most recent edit, ignore unknown dates and leave local work out',()=>{
  const now=Date.UTC(2026,11,16), days=86400000;
  const data={
    'source:old':{videoId:'kick:/abc/videos/xyz',title:'Old Show',createdAt:now-45*days},
    'source:new':{videoId:'bili:bv123:p1',title:'New Show',createdAt:now-90*days},
    'translation:new':{sourceKey:'source:new',updatedAt:now-days},
    'source:unknown':{videoId:'youtube',site:'youtube',title:'No date'},
    'local-project:current':{projectId:'local-id',title:'Local',updatedAt:now-120*days},
    'subtitle:youtube:recent':{entries:[{createdAt:now-10*days}]}
  };
  const groups=projectGroups(data);
  assert.equal(filterProjects(groups,'','',now).length,5);
  assert.deepEqual(filterProjects(groups,'','30',now).map(g=>g.title),['Old Show']);
  assert.deepEqual(filterProjects(groups,' SHOW ','7',now).map(g=>g.title),['Old Show']);
  assert.equal(filterProjects(groups,'','7',now).length,2);
  assert.equal(filterProjects(groups,'','90',now).length,0);
});
test('deleting one Kick video also clears its imported copy, offsets and Gemini job only',async()=>{
  const videoId='kick:/abc/videos/123',index='subtitle:kick:'+encodeURIComponent(videoId);
  const data={
    [index]:{entries:[{id:'k',layouts:{raw:'source:k'}}]},
    'source:k':{videoId,title:'test',url:'https://kick.com/abc/videos/123'},
    ['import:'+videoId]:{videoId,cues:[]},
    'translation:k':{sourceKey:'source:k',translations:{1:'test'}},
    'geminiJob:kick':{id:'j',planKey:'translation:k:150'},
    ['subtitleOffset:'+videoId]:10,
    'subtitleOffset:other':2,'settings:kick':{style:{}},settings:{apiKey:'keep'},sharedTranslationTerms:'keep'
  };
  storage(data);
  try {
    assert.equal(projectGroups(data).length,1);
    assert.equal(await deleteProjectGroups([index]),1);
    assert.deepEqual(Object.keys(data).sort(),['settings','settings:kick','sharedTranslationTerms','subtitleOffset:other']);
  } finally { delete globalThis.chrome; }
});
test('malformed empty indexes remain manageable without breaking the settings page', async () => {
  const data = { 'subtitle:youtube:empty': null, 'subtitle:youtube:broken': {} }; storage(data);
  try {
    const groups = projectGroups(data); assert.equal(groups.length, 2);
    await deleteProjectGroups(groups.map(group => group.id)); assert.deepEqual(data, {});
  } finally { delete globalThis.chrome; }
});
test('public terms preserve all choices on conflict and retain unrecognized entries', async () => {
  const data = fixture(); storage(data);
  try {
    await addLibraryTerms([['TERM', 'AI译法'], ['new', '新词']]);
    assert.equal(data.sharedTranslationTerms, 'term => 用户译法\nTERM => AI译法\nnew => 新词');
    await updateProjects(['subtitle:youtube:video'], 'references-add', [['term', '公共译法'], ['new', '新词']]);
    assert.equal(data['translation:a'].translationReferences, 'term => 工程译法\nterm => 公共译法\nnew => 新词');
    assert.equal(data.settings.workflowPrompts.shared, 'custom rules');
    await saveTermLibrary('invalid format');
    assert.equal(data.sharedTranslationTerms, 'invalid format');
  } finally { delete globalThis.chrome; }
});
test('local project appears in the same group as its subtitle and translation snapshots', () => {
  const local = { projectId: 'local-id', title: 'Local', cues: [], versions: [{ id: 'a', translations: { 1: '译文' } }] };
  const groups = projectGroups({ 'local-project:current': local, 'source:l': { videoId: 'local-id', title: 'Local', url: '' }, 'translation:l': { sourceKey: 'source:l', versions: [] } });
  assert.equal(groups.length, 1); assert.equal(groups[0].entries.length, 3);
});
test('new independent translation instructions work without the discarded promptTemplate field', () => {
  const settings = normalizeSettings({ workflowPrompts: { shared: 'user rules', translation: 'public translation' }, apiProfiles: [{ id: 'a', name: 'A', independentPrompt: true, translationSettings: { workflowTranslation: 'private translation' } }] });
  const effective = resolveApiTranslationSettings(settings);
  assert.equal(effective.promptTemplate, 'private translation'); assert.equal(effective.independentTaskPrompt, true); assert.equal(effective.workflowPrompts.shared, 'user rules');
});
