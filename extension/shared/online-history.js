// Only the unpacked copy has a cleanup request. Never clear on install,
// browser startup, or subsequent reloads of the same version.
export async function clearRequestedHistory(api, details, records, readRequest) {
  if (details?.reason !== 'update') return;
  const version = api.runtime.getManifest().version;
  if (!details.previousVersion || details.previousVersion.localeCompare(version, 'en', {numeric:true}) >= 0) return;
  const request = await readRequest();
  if (request?.clearOnlineHistoryOnUpgrade !== version) return;
  if (request.beforeVersion && details.previousVersion.localeCompare(request.beforeVersion, 'en', {numeric:true}) >= 0) return;
  const local = api.storage.local;
  const marker = 'onlineHistoryClearedFor';
  if ((await local.get(marker))[marker]) return;
  const data = await records.get(null);
  const { keys, extras } = onlineHistoryKeys(data);
  await records.remove(keys);
  if (extras.length) await local.remove(extras);
  await local.set({ [marker]: version });
}

// Walk metadata only. Serializing all cue lists to measure their size here
// would duplicate most of a large archive in memory.
export function onlineHistoryKeys(data) {
  const ids = new Set(), sources = new Set(), keys = new Set(), extras = [];
  const rows = Object.entries(data);
  const local = value => value?.site === 'local' || /^local(?:\||$)/u.test(value?.sourceId || '');
  for (const [key, value] of rows) {
    const index = /^subtitle:(youtube|bilibili|kick):(.+)$/u.exec(key);
    if (index) {
      keys.add(key);
      try { ids.add(decodeURIComponent(index[2])); } catch { ids.add(index[2]); }
      for (const track of Array.isArray(value?.entries) ? value.entries : []) {
        for (const source of Object.values(track?.layouts || {})) {
          if (typeof source === 'string' && source.startsWith('source:')) sources.add(source);
        }
      }
    } else if (/^(source|import|translation):/u.test(key) && !local(value) && !local(data[value?.sourceKey])) {
      const id = value?.videoId || (key.startsWith('import:') && key.slice(7));
      if (key.startsWith('import:') || key.startsWith('source:subtitle:') ||
          /^(youtube|bilibili|kick)$/u.test(value?.site) || /^(kick|bili|bilibili):/u.test(id) ||
          /^https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be|bilibili\.com|kick\.com)\//iu.test(value?.url)) {
        if (id) ids.add(id);
        if (!key.startsWith('translation:')) keys.add(key);
      }
    }
  }
  for (const [key, value] of rows) {
    if (key.startsWith('source:') && !local(value) && (sources.has(key) || ids.has(value?.videoId))) keys.add(key);
  }
  for (const [key, value] of rows) {
    if (key.startsWith('translation:') && !local(value) && !local(data[value?.sourceKey]) &&
        (keys.has(value?.sourceKey) || sources.has(value?.sourceKey) || ids.has(value?.videoId))) keys.add(key);
    if (key.startsWith('subtitleOffset:') && ids.has(key.slice('subtitleOffset:'.length))) extras.push(key);
    if (/^(?:deepseek|gemini|qwen)Job:(?:youtube|bilibili|kick)$/u.test(key)) extras.push(key);
  }
  for (const key of ['deepseekJob','geminiJob','qwenJob']) {
    const job = data[key];
    if (job && (keys.has(job.sourceKey) || keys.has(job.planKey?.match?.(/^translation:[^:]+/u)?.[0]))) extras.push(key);
  }
  return { keys: [...keys], extras };
}
