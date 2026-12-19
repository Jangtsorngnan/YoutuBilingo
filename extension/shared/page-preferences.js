// Content scripts can only access these display preferences, never API settings.
export async function handlePagePreferences(api, message, sender) {
  const url = new URL(sender.url || "https://invalid/");
  const site = url.protocol === "https:" && /^(?:www\.|m\.)?youtube\.com$/u.test(url.hostname) ? "youtube"
    : url.protocol === "https:" && /^(?:www\.)?bilibili\.com$/u.test(url.hostname) ? "bilibili" : /^https:\/\/(?:www\.)?kick\.com\//u.test(url.href) ? "kick" : null;
  if (!site || !Number.isInteger(sender.tab?.id)) throw new Error("不允许访问窗口偏好");
  const sizeKey = site === "youtube" ? "captionPanelSize" : site+"PanelHeight";
  const visibleKey = site === "youtube" ? "captionPanelVisible" : site+"PanelVisible";
  const bounded = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));
  if (message.type === "PAGE_PREFERENCES_GET") {
    const data = await api.storage.local.get([sizeKey, visibleKey, "settings",`settings:${site}`]);
    return { ok: true, values: { [sizeKey]: data[sizeKey], [visibleKey]: data[visibleKey],
      autoSkipAds: (data[`settings:${site}`]?.autoSkipAds ?? data.settings?.autoSkipAds) !== false } };
  }
  if (message.type !== "PAGE_PREFERENCES_SET") throw new Error("未知窗口偏好操作");
  const input = message.values || {}, values = {};
  if (typeof input[visibleKey] === "boolean") values[visibleKey] = input[visibleKey];
  if (site === "youtube") {
    const size = input[sizeKey];
    if (size && Number.isFinite(size.height) && (size.width === null || Number.isFinite(size.width))) {
      values[sizeKey] = { width: size.width === null ? null : bounded(size.width, 320, 10000),
        height: bounded(size.height, 280, 1100) };
    }
  } else if (Number.isFinite(input[sizeKey])) values[sizeKey] = bounded(input[sizeKey], 280, 1100);
  if (Object.keys(values).length) await api.storage.local.set(values);
  return { ok: true };
}
