import { historyEntries, deleteHistoryItem } from './history.js';
import { readRecords, writeRecords, removeRecord } from './record-storage.js';
import { createSubtitleLibrary } from './subtitle-library.js';
import { restoreTranslation, clearTranslation } from './translation-record.js';
import { mergeTranslationReferences, splitTranslationReferences, translationReferenceConflicts } from './subtitle-notes.js';
import { termEntries, loadTermLibrary, saveTermLibrary, addLibraryTerms } from './term-library.js';
import { readLocalProject, manageLocalProject } from './local-project-history.js';

async function readHistoryData() {
  const [records, local] = await Promise.all([readRecords(null), readLocalProject()]);
  return { ...records, ...local };
}

function libraryContext(key) {
  const match = /^subtitle:(youtube|kick|bilibili):(.+)$/u.exec(key);
  if (!match) return null;
  try { return { site: match[1], videoId: decodeURIComponent(match[2]) }; } catch { return null; }
}
export function projectGroups(data) {
  const owners = new Map(), groups = new Map();
  for (const [key, value] of Object.entries(data)) {
    if (!libraryContext(key)) continue;
    for (const entry of Array.isArray(value?.entries) ? value.entries : []) for (const source of Object.values(entry.layouts || {})) owners.set(source, key);
  }
  const identity = (item, seen = new Set()) => {
    if (owners.has(item.key)) return owners.get(item.key);
    if (owners.has(item.value.sourceKey)) return owners.get(item.value.sourceKey);
    if (item.value.sourceKey && data[item.value.sourceKey] && !seen.has(item.key)) {
      seen.add(item.key); return identity({ key: item.value.sourceKey, value: data[item.value.sourceKey] }, seen);
    }
    const video = item.value.videoId || item.value.projectId || (item.key.startsWith('import:') ? item.key.slice(7) : '');
    const url = item.value.url || '';
    const site = item.value.site || (
      video.startsWith('kick:') || /kick\.com\//iu.test(url) ? 'kick' :
      /^(?:bili|bilibili):/u.test(video) || /bilibili/iu.test(url) ? 'bilibili' :
      item.key.startsWith('import:') || /youtube/iu.test(url) || data[`subtitle:youtube:${encodeURIComponent(video)}`] ? 'youtube' : 'local');
    return video ? `subtitle:${site}:${encodeURIComponent(video)}` : item.key;
  };
  const entries = historyEntries(data);
  for (const [key, value] of Object.entries(data)) if (key.startsWith('local-project:')) entries.push({ key, value, kind: '本地工程', bytes: new TextEncoder().encode(JSON.stringify(value)).length });
  for (const item of entries) {
    const id = identity(item);
    if (!groups.has(id)) groups.set(id, { id, title: '', url: '', entries: [], indexKeys: [], bytes: 0 });
    const group = groups.get(id);
    group.title ||= item.value.title || ''; group.url ||= item.value.url || '';
    group.entries.push(item); group.bytes += item.bytes;
  }
  for (const [key, value] of Object.entries(data)) {
    const context = libraryContext(key);
    if (context && !groups.has(key)) groups.set(key, { id: key, title: context.videoId, url: '', entries: [], indexKeys: [], bytes: 0 });
  }
  for (const group of groups.values()) {
    group.title ||= '未命名字幕';
    if (Object.hasOwn(data, group.id) && libraryContext(group.id)) { group.indexKeys.push(group.id); group.bytes += new TextEncoder().encode(JSON.stringify(data[group.id])).length; }
    const tracks = data[group.id]?.entries;
    group.updatedAt = Math.max(0,...group.entries.map(item=>item.value.updatedAt || item.value.createdAt || 0),
      ...(Array.isArray(tracks) ? tracks.map(track=>track.createdAt || 0) : []));
  }
  return [...groups.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}
export function filterProjects(groups,query,days,now=Date.now()) {
  const search=query.trim().toLocaleLowerCase();
  const cutoff=now-Number(days)*86400000;
  return groups.filter(group=>group.title.toLocaleLowerCase().includes(search) &&
    (!days || libraryContext(group.id) && group.updatedAt>0 && group.updatedAt<=cutoff));
}
export function projectExport(data, ids) {
  const selected = new Set(ids), groups = projectGroups(data).filter(group => selected.has(group.id));
  return { format: 'youtubilingo-project-archive', createdAt: new Date().toISOString(), records: Object.fromEntries(groups.flatMap(group => [...group.entries.map(item => item.key), ...group.indexKeys]).map(key => [key, data[key]])) };
}
const library = () => createSubtitleLibrary({ get: readRecords, set: writeRecords, remove: removeRecord });
async function releaseProjectJobs(data, recordKeys) {
  const keys = recordKeys.filter(key => key.startsWith('translation:'));
  for (const [key, job] of Object.entries(data)) {
    const match = /^(deepseek|qwen|gemini)Job(?::(youtube|kick|bilibili|local))?$/u.exec(key);
    if (!match || !job?.id || !keys.some(record => job.planKey === record || job.planKey?.startsWith(`${record}:`))) continue;
    if (chrome.runtime?.sendMessage) await chrome.runtime.sendMessage({ type: `${match[1].toUpperCase()}_RELEASE`, site: match[2], id: job.id }).catch(() => {});
    const current = (await chrome.storage.local.get(key))[key];
    if (current?.id === job.id) await chrome.storage.local.remove(key);
  }
}
export async function deleteProjectGroups(ids) {
  const data = await readHistoryData(), selected = new Set(ids), groups = projectGroups(data).filter(group => selected.has(group.id));
  // The grouping pass already followed each index and all its dependent
  // translations. Don't read the entire archive again for every video.
  const keys = new Set(groups.flatMap(group=>[...group.indexKeys,...group.entries.map(item=>item.key)]));
  await releaseProjectJobs(data,[...keys]);
  for(const key of keys){
    if(key.startsWith('local-project:'))await manageLocalProject(undefined);
    else await removeRecord(key);
  }
  for(const group of groups){
    const videoId=libraryContext(group.id)?.videoId;
    if(videoId && Object.hasOwn(data,'subtitleOffset:'+videoId))await chrome.storage.local.remove('subtitleOffset:'+videoId);
  }
  return groups.length;
}
export function updateRecordPart(value, part, incoming = []) {
  const { versions, activeVersionId, sourceLayouts, ...base } = structuredClone(value);
  const next = { ...base, ...restoreTranslation(value) };
  if (part === 'references-add') next.translationReferences = mergeTranslationReferences(next.translationReferences, incoming);
  else if (part === 'notes') next.notes = {};
  else if (part === 'references') next.translationReferences = '';
  else if (part === 'results') Object.assign(next, { translations: {}, translationRanges: {}, translationOriginals: {}, corrections: {}, notes: {}, translationReferences: '', failed: [], batchRequests: {}, batchSelection: {} });
  else throw new Error('未知处理内容');
  next.updatedAt = Date.now(); return next;
}
export async function updateProjects(ids, part, incoming = []) {
  const data = await readHistoryData(), selected = new Set(ids), updates = {};
  const groups = projectGroups(data).filter(group => selected.has(group.id));
  for (const group of groups) await releaseProjectJobs(data, group.entries.map(item => item.key));
  for (const group of groups) for (const item of group.entries) {
    if (item.key.startsWith('local-project:')) { await manageLocalProject(updateRecordPart(item.value, part, incoming)); updates[item.key] = null; }
    else if (item.key.startsWith('translation:')) updates[item.key] = updateRecordPart(item.value, part, incoming);
  }
  const records = Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== null));
  if (Object.keys(records).length) await writeRecords(records);
  return Object.keys(updates).length;
}
export async function deleteHistoryVersion(key, id) {
  if (!/^(translation|local-project):/u.test(key)) throw new Error('只能删除译文版本');
  const value = key.startsWith('local-project:') ? (await readLocalProject())[key] : (await readRecords(key))[key];
  if (!value) throw new Error('记录已删除');
  const current = restoreTranslation(value);
  if (current.id !== id) throw new Error('版本已删除');
  await releaseProjectJobs(await readRecords(null), [key]);
  const result = { ...value, ...clearTranslation(), updatedAt: Date.now() };
  for (const field of ['versions','activeVersionId','translationOriginals','batchRequests','batchSelection']) delete result[field];
  if (key.startsWith('local-project:')) await manageLocalProject(result); else await writeRecords({ [key]: result });
}
async function deleteSource(key) {
  const data = await readRecords(null);
  await releaseProjectJobs(data, historyEntries(data).filter(item => item.value.sourceKey === key).map(item => item.key));
  for (const [indexKey, index] of Object.entries(data)) {
    const context = libraryContext(indexKey);
    if (!context) continue;
    const entry = index.entries?.find(entry => Object.values(entry.layouts || {}).includes(key));
    if (entry) { await library().remove(context, entry.id); return; }
  }
  await deleteHistoryItem(key);
}

const $ = id => document.getElementById(id);
const selectedProjects = new Set();
let currentGroups = [], visibleGroups = [], currentHistoryData = null, historyRevision = 0, initialized = false;
function sizeLabel(bytes){
  return bytes>=1048576 ? (bytes/1048576).toFixed(1)+' MB' : (bytes/1024).toFixed(1)+' KB';
}
function download(value, name, plain = false) {
  const url = URL.createObjectURL(new Blob([plain ? value : JSON.stringify(value, null, 2)], { type: plain ? 'text/plain' : 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function button(label, action, parent, danger = false) {
  const node = document.createElement('button'); node.type = 'button'; node.className = `text${danger ? ' danger' : ''}`; node.textContent = label;
  node.addEventListener('click', async event => {
    event.preventDefault(); node.disabled = true;
    try { await action(); } catch (error) { $('history-summary').textContent = error.message; }
    finally { node.disabled = false; }
  }); parent.append(node);
}
function controls(parent) { const row = document.createElement('div'); row.className = 'row wrap record-actions'; parent.append(row); return row; }
function selectionSummary() {
  const selectedBytes=visibleGroups.reduce((sum,g)=>sum+(selectedProjects.has(g.id)?g.bytes:0),0);
  const cleaned = currentHistoryData?.onlineHistoryClearedFor;
  const status = cleaned && cleaned === chrome.runtime?.getManifest?.().version ? ' · 已清理旧版在线视频记录' : '';
  $('history-summary').textContent = `显示 ${visibleGroups.length} / ${currentGroups.length} 个工程 · 已选 ${selectedProjects.size} 个 · ${sizeLabel(selectedBytes)}${status}`;
  $('history-select-all').textContent = visibleGroups.length && selectedProjects.size===visibleGroups.length ? '取消全选' : '全选显示结果';
  $('history-export-selected').disabled = $('history-delete-selected').disabled = !selectedProjects.size;
}
function versionDetails(parent, item, version, source) {
  const details = document.createElement('details'); details.className = 'record-version';
  const summary = document.createElement('summary');
  summary.textContent = `${version.name || '默认译文'} · 译文 ${Object.keys(version.translations || {}).length} · 修复 ${Object.keys(version.corrections || {}).length} · 备注 ${Object.keys(version.notes || {}).length} · 术语 ${termEntries(version.translationReferences).length}`;
  details.append(summary); const actions = controls(details);
  button('导出当前译文', () => download({ format: 'youtubilingo-translation-version', sourceSnapshot: source, version }, 'translation-version.json'), actions);
  if (/^(translation|local-project):/u.test(item.key)) button('清空当前译文', async () => { if (!confirm(`删除「${version.name || '默认译文'}」及其修复、备注和术语？`)) return; await deleteHistoryVersion(item.key, version.id); await renderHistory(); }, actions, true);
  button('导出备注', () => download(version.notes || {}, 'subtitle-notes.json'), actions);
  button('导出术语', () => download(version.translationReferences || '', 'translation-terms.txt', true), actions);
  const entries = termEntries(version.translationReferences);
  if (entries.length) {
    const terms = document.createElement('div'); terms.className = 'term-list';
    for (const [source, target] of entries) {
      const label = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.dataset.source = source; input.dataset.target = target;
      label.append(input, document.createTextNode(`${source} => ${target}`)); terms.append(label);
    }
    details.append(terms);
    button('所选加入公共术语库', async () => {
      const selected = [...terms.querySelectorAll('input:checked')].map(input => [input.dataset.source, input.dataset.target]);
      if (!selected.length) throw new Error('请先勾选术语');
      const conflicts=translationReferenceConflicts(await loadTermLibrary(),selected).length;
      await addLibraryTerms(selected); await renderTermLibrary(); $('terms-status').textContent = conflicts?`${conflicts} 条译法不一致，已一并保留，请核对。`:'已加入公共术语库。';
    }, controls(details));
  } parent.append(details);
}
export async function renderHistory(reload = true) {
  const revision = ++historyRevision;
  const data = !reload && currentHistoryData ? currentHistoryData : await readHistoryData();
  if (revision !== historyRevision) return;
  if (data !== currentHistoryData) { currentHistoryData = data; currentGroups = projectGroups(data); }
  const container = $('history-list'), query = $('history-search').value, days=$('history-age').value;
  visibleGroups=filterProjects(currentGroups,query,days);
  const shown=new Set(visibleGroups.map(group=>group.id));
  for(const id of selectedProjects)if(!shown.has(id))selectedProjects.delete(id);
  const expanded = new Set([...container.querySelectorAll('details.project[open]')].map(node => node.dataset.id)); container.replaceChildren();
  for (const group of visibleGroups) {
    const row = document.createElement('details'); row.className = 'project'; row.dataset.id = group.id; row.open = expanded.has(group.id);
    const heading = document.createElement('summary'), input = document.createElement('input'); input.type = 'checkbox'; input.checked = selectedProjects.has(group.id); input.setAttribute('aria-label', `选择 ${group.title}`);
    input.addEventListener('click', event => event.stopPropagation()); input.addEventListener('change', () => { input.checked ? selectedProjects.add(group.id) : selectedProjects.delete(group.id); selectionSummary(); });
    const title = document.createElement('span'); title.className = 'project-title'; title.textContent = group.title;
    const info = document.createElement('small'); const platform = group.id.startsWith('subtitle:kick:')?'Kick':group.id.startsWith('subtitle:youtube:') ? 'YouTube' : group.id.startsWith('subtitle:bilibili:') ? 'B 站' : '本地'; info.textContent = `${platform} · ${group.entries.filter(item => item.kind !== '译文').length} 份字幕 · ${group.entries.filter(item => item.kind === '译文').length} 份译文`;
    const date=group.updatedAt ? new Date(group.updatedAt).toLocaleDateString('zh-CN') : '日期未知';
    info.textContent += ` · ${date} · ${sizeLabel(group.bytes)}`;
    heading.append(input, title, info); row.append(heading); const actions = controls(row);
    if (/^https:\/\/(?:www\.)?(?:youtube\.com|kick\.com|bilibili\.com)\//u.test(group.url)) {
      const link = document.createElement('a'); link.href = group.url; link.target = '_blank'; link.rel = 'noopener'; link.textContent = '打开视频'; actions.append(link);
    }
    button('导出工程', () => download(projectExport(data, [group.id]), 'subtitle-project.json'), actions);
    for (const [part, label, question] of [['results', '清空处理结果', '保留源字幕，清空全部译文、修复、备注和术语？'], ['notes', '清空备注', '清空此工程所有版本的备注？'], ['references', '清空工程术语', '清空此工程所有版本的术语？公共术语库保留。']]) {
      button(label, async () => { if (!confirm(question)) return; await updateProjects([group.id], part); await renderHistory(); }, actions, true);
    }
    for (const item of group.entries) {
      const record = document.createElement('div'); record.className = 'history-item'; const source = data[item.value.sourceKey];
      const label = document.createElement('p'); label.textContent = `${item.kind}${item.value.targetLanguage ? ` · ${item.value.targetLanguage}` : ''}${item.value.analysis ? ` · ${item.value.analysis === 'raw' ? '原始分段' : '智能断句'}` : ''} · ${(item.bytes / 1024).toFixed(1)} KB`; record.append(label);
      const actions = controls(record);
      button('导出记录', () => download({ key: item.key, value: item.value, sourceSnapshot: source }, 'subtitle-record.json'), actions);
      button('删除记录', async () => {
        if (!confirm(item.key.startsWith('source:subtitle:') ? '删除此字幕来源、其所有分段版本和对应的译文、备注？之后可以重新读取。' : '删除这条记录？')) return;
        if (item.key.startsWith('source:')) await deleteSource(item.key); else if (item.key.startsWith('local-project:')) await manageLocalProject(undefined); else await deleteHistoryItem(item.key); await renderHistory();
      }, actions, true);
      if (item.kind === '译文' || item.kind === '本地工程' || item.value.versions?.length) versionDetails(record, item, restoreTranslation(item.value), source || (item.kind === '本地工程' ? item.value : undefined));
      row.append(record);
    } container.append(row);
  }
  if (!container.childElementCount) { const empty = document.createElement('p'); empty.className = 'hint'; empty.textContent = query || days ? '没有匹配的工程' : '还没有保存的字幕工程'; container.append(empty); }
  selectionSummary();
}
export async function renderTermLibrary() {
  const text = await loadTermLibrary(), container = $('terms-list');
  const selected = new Set([...container.querySelectorAll('input:checked')].map(input => input.dataset.source.toLocaleLowerCase())); container.replaceChildren(); $('terms-editor').value = text;
  for (const [source, target] of termEntries(text)) {
    const label = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.dataset.source = source; input.dataset.target = target; input.checked = selected.has(source.toLocaleLowerCase());
    label.append(input, document.createTextNode(`${source} => ${target}`)); container.append(label);
  }
  if (!container.childElementCount) container.textContent = '尚无公共术语，从工程中勾选后加入。';
}
export function initializeHistoryControls() {
  if (initialized) return; initialized = true;
  const bind = (id, action, status = 'history-summary') => $(id).addEventListener('click', async () => {
    $(id).disabled = true;
    try { await action(); } catch (error) { $(status).textContent = error.message; }
    finally { $(id).disabled = false; if (status === 'history-summary') $('history-export-selected').disabled = $('history-delete-selected').disabled = !selectedProjects.size; }
  });
  const filter=()=>renderHistory(false).catch(error=>{ $('history-summary').textContent=error.message; });
  $('history-search').addEventListener('input',filter);
  $('history-age').addEventListener('change',filter);
  bind('history-select-all', async () => {
    const shown = [...$('history-list').querySelectorAll('details.project')].map(node => node.dataset.id), all = shown.every(id => selectedProjects.has(id));
    for (const id of shown) all ? selectedProjects.delete(id) : selectedProjects.add(id); await renderHistory(false);
  });
  bind('history-export-selected', async () => download(projectExport(await readHistoryData(), selectedProjects), 'subtitle-projects.json'));
  bind('history-delete-selected', async () => {
    if (!selectedProjects.size || !confirm(`删除所选 ${selectedProjects.size} 个工程的源字幕和全部处理结果？公共设置与公共术语库保留。`)) return;
    await deleteProjectGroups(selectedProjects); selectedProjects.clear(); await renderHistory();
  });
  const selectedTerms = () => [...$('terms-list').querySelectorAll('input:checked')].map(input => [input.dataset.source, input.dataset.target]);
  bind('terms-refresh', renderTermLibrary, 'terms-status');
  bind('terms-save', async () => { const text=$('terms-editor').value,unrecognized=splitTranslationReferences(`翻译参考:\n${text}`).unrecognized; await saveTermLibrary(text); await renderTermLibrary(); $('terms-status').textContent = unrecognized.length?`已保存；${unrecognized.length} 条未识别，原文已保留。`:'已保存公共术语库。'; }, 'terms-status');
  bind('terms-export', () => { const selected = selectedTerms(); if (!selected.length) throw new Error('请先勾选术语'); download(selected.map(entry => entry.join(' => ')).join('\n'), 'shared-terms.txt', true); }, 'terms-status');
  bind('terms-delete', async () => {
    const selected = new Set(selectedTerms().map(([source,target]) => JSON.stringify([source.toLocaleLowerCase(),target]))); if (!selected.size) throw new Error('请先勾选术语');
    if (!confirm(`删除 ${selected.size} 条公共术语？工程中已采用的术语保留。`)) return;
    const parsed=splitTranslationReferences(`翻译参考:\n${await loadTermLibrary()}`);
    await saveTermLibrary(mergeTranslationReferences('',parsed.references.filter(([source,target]) => !selected.has(JSON.stringify([source.toLocaleLowerCase(),target]))),parsed.unrecognized)); await renderTermLibrary();
  }, 'terms-status');
  bind('terms-apply', async () => {
    const entries = selectedTerms(); if (!entries.length || !selectedProjects.size) throw new Error('请同时勾选术语和目标工程');
    const count = await updateProjects(selectedProjects, 'references-add', entries);
    if (!count) throw new Error('所选工程尚无译文记录，请先在视频中开始处理');
    await renderHistory(); $('terms-status').textContent = `已应用到 ${count} 份记录；不同译法会一并保留。`;
  }, 'terms-status');
}
