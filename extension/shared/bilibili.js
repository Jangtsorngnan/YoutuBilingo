import { normalizeCues } from "./captions.js";

export function bilibiliVideoFromUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!/(^|\.)bilibili\.com$/iu.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]+|av\d+)/iu);
    if (!match) return null;
    const videoKey = match[1];
    const page = Math.max(1, Math.floor(Number(url.searchParams.get("p")) || 1));
    return { site: "bilibili", videoKey, page, videoId: `bili:${videoKey.toLowerCase()}:p${page}` };
  } catch { return null; }
}

export function bilibiliSubtitleUrl(rawUrl) {
  const url = new URL(String(rawUrl).startsWith("//") ? `https:${rawUrl}` : rawUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("B 站字幕地址格式不支持");
  if (!/(^|\.)(?:bilibili|hdslb)\.com$/iu.test(url.hostname)) throw new Error("B 站字幕地址不可信");
  url.protocol = "https:";
  return url.toString();
}

export function parseBilibiliSubtitle(payload) {
  let data;
  try { data = typeof payload === "string" ? JSON.parse(payload) : payload; }
  catch { throw new Error("B 站返回的字幕不是有效 JSON"); }
  if (!Array.isArray(data?.body)) {
    const reason = typeof data?.message === "string" ? data.message.trim().slice(0, 100) : "";
    const code = Number.isFinite(Number(data?.code)) ? `（错误码 ${data.code}）` : "";
    const keys = data && typeof data === "object" ? Object.keys(data).slice(0, 6).join("、") : "";
    const shape = data === null ? "null" : Array.isArray(data) ? "数组"
      : typeof data === "object" && !keys ? "空对象" : typeof data;
    throw new Error(reason ? `B 站字幕请求失败：${reason}${code}`
      : `B 站字幕响应没有 body（${keys ? `返回字段：${keys}` : `返回值：${shape}`}）`);
  }
  const cues = normalizeCues(data.body.map((item) => ({
    start: Number(item.from), end: Number(item.to), text: item.content
  })).filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end >= item.start));
  if (!cues.length) throw new Error("B 站字幕文件为空");
  return cues;
}

export async function readBilibiliSubtitleTrack(track, readText, refreshTracks, nativeUrls = async () => []) {
  try { return parseBilibiliSubtitle(await readText(track.baseUrl)); }
  catch (initialError) {
    // The video player may already have requested a newer signed URL for the
    // same subtitle file. Match its path, never another track's resource.
    const originalPath = bilibiliSubtitleUrl(track.baseUrl).split("?")[0];
    let pageUrls = [];
    try { pageUrls = await nativeUrls(); }
    catch { /* Continue to the metadata refresh. */ }
    for (const candidate of pageUrls) {
      let candidateUrl;
      try { candidateUrl = bilibiliSubtitleUrl(candidate); }
      catch { continue; }
      if (candidateUrl === bilibiliSubtitleUrl(track.baseUrl) || candidateUrl.split("?")[0] !== originalPath) continue;
      try {
        const cues = parseBilibiliSubtitle(await readText(candidateUrl));
        track.baseUrl = candidateUrl;
        return cues;
      } catch { /* Another signed request may be stale; try the current metadata. */ }
    }
    let tracks = [];
    try { tracks = await refreshTracks(); }
    catch { /* Report the original subtitle failure if refreshing metadata also fails. */ }
    const fresh = tracks.find((item) => item.id === track.id)
      || tracks.find((item) => item.languageCode === track.languageCode && item.kind === track.kind);
    if (!fresh) throw initialError;
    const cues = parseBilibiliSubtitle(await readText(fresh.baseUrl));
    track.baseUrl = fresh.baseUrl;
    return cues;
  }
}
