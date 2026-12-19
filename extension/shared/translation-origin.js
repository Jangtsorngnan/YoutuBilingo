export function captureTranslationOrigins(previous, current, originals = {}) {
  const next = { ...originals };
  for (const [id, text] of Object.entries(current || {})) {
    if (Object.hasOwn(previous || {}, id) && previous[id] !== text) next[id] = previous[id];
  }
  return next;
}

export function translationOriginCounts(translations, originals, eligibleIds = null) {
  const ids = eligibleIds ? eligibleIds.filter(id => Object.hasOwn(translations || {}, id)) : Object.keys(translations || {});
  const modified = ids.filter(id => Object.hasOwn(originals || {}, id)).length;
  return { native: ids.length - modified, modified };
}
