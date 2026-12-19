export function centerSubtitleRow(list, row) {
  if (!row) return false;
  const listRect = list.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (!listRect.height || !rowRect.height) return false;
  list.scrollTop += rowRect.top - listRect.top - (listRect.height - rowRect.height) / 2;
  return true;
}
