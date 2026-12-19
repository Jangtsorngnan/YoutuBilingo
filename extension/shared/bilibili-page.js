// Self-contained so Chrome can execute these functions in the Bilibili page's MAIN world.
export async function fetchBilibiliSubtitlePage(subtitleUrl, request = fetch) {
  // vCaption 2.4.6 fetches the subtitle CDN with same-origin credentials.
  const response = await request(subtitleUrl, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`B 站字幕请求失败 (${response.status})`);
  return response.text();
}

export async function inspectBilibiliPage(pageUrl = location.href, request = fetch, preferModern = false) {
  pageUrl ||= location.href;
  request ||= fetch;
  const url = new URL(pageUrl);
  const match = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
  if (!match) return null;
  const videoKey = match[1];
  const page = Math.max(1, Math.floor(Number(url.searchParams.get("p")) || 1));
  const videoId = `bili:${videoKey.toLowerCase()}:p${page}`;
  const query = videoKey.toLowerCase().startsWith("av") ? `aid=${encodeURIComponent(videoKey.slice(2))}`
    : `bvid=${encodeURIComponent(videoKey)}`;
  const viewResponse = await request(`https://api.bilibili.com/x/web-interface/view?${query}`, {
    credentials: "include", cache: "no-store"
  });
  if (!viewResponse.ok) throw new Error(`B 站视频信息请求失败 (${viewResponse.status})`);
  const view = await viewResponse.json();
  if (view.code !== 0 || !view.data) throw new Error(view.message || "B 站视频信息不可用");
  const pages = view.data.pages ?? [];
  const current = pages.find((item) => item.page === page) || pages[page - 1] || pages[0];
  const aid = view.data.aid;
  const cid = current?.cid ?? view.data.cid;
  if (!aid || !cid) throw new Error("B 站没有返回当前分 P 的 aid/cid");
  let player;
  for (const endpoint of ["wbi/v2", "v2"]) {
    const playerUrl = `https://api.bilibili.com/x/player/${endpoint}?aid=${encodeURIComponent(aid)}&cid=${encodeURIComponent(cid)}`;
    try {
      const response = await request(playerUrl, { credentials: "include", cache: "no-store" });
      if (!response.ok) continue;
      const candidate = await response.json();
      if (candidate.code === 0 && candidate.data) { player = candidate; break; }
    } catch { /* Try the alternate player endpoint. */ }
  }
  let subtitleItems = player?.data?.subtitle?.subtitles ?? [];
  if (preferModern || !subtitleItems.length) {
    // The current player also uses a Protobuf subtitle endpoint. Decode only
    // the metadata fields needed for language, name and the signed JSON URL.
    const readVarint = (bytes, start) => {
      let value = 0;
      let shift = 0;
      let offset = start;
      while (offset < bytes.length && shift <= 63) {
        const byte = bytes[offset++];
        value += (byte & 0x7f) * 2 ** shift;
        if (!(byte & 0x80)) return [value, offset];
        shift += 7;
      }
      throw new Error("B 站字幕信息格式无效");
    };
    const fields = (bytes) => {
      const result = [];
      for (let offset = 0; offset < bytes.length;) {
        const [tag, afterTag] = readVarint(bytes, offset);
        const number = tag >> 3;
        const wire = tag & 7;
        offset = afterTag;
        if (!number) throw new Error("B 站字幕信息字段无效");
        if (wire === 0) {
          [, offset] = readVarint(bytes, offset);
        } else if (wire === 2) {
          const [length, afterLength] = readVarint(bytes, offset);
          offset = afterLength + length;
          if (offset > bytes.length) throw new Error("B 站字幕信息不完整");
          result.push({ number, bytes: bytes.subarray(afterLength, offset) });
        } else if (wire === 1 || wire === 5) {
          offset += wire === 1 ? 8 : 4;
          if (offset > bytes.length) throw new Error("B 站字幕信息不完整");
        } else {
          throw new Error("B 站字幕信息包含未知编码");
        }
      }
      return result;
    };
    const fieldBytes = (items, number) => items.find((field) => field.number === number)?.bytes;
    const decoder = new TextDecoder();
    const fieldText = (items, number) => {
      const bytes = fieldBytes(items, number);
      return bytes ? decoder.decode(bytes) : "";
    };
    const parseModern = (buffer) => {
      const data = fieldBytes(fields(new Uint8Array(buffer)), 1);
      if (!data) return [];
      return fields(data).filter((field) => field.number === 3).map((field) => {
        const item = fields(field.bytes);
        return {
          id: fieldText(item, 2), lan: fieldText(item, 3),
          lan_doc: fieldText(item, 4), subtitle_url: fieldText(item, 5)
        };
      }).filter((item) => item.lan && item.subtitle_url);
    };
    try {
      const params = new URLSearchParams({
        oid: String(cid), pid: String(aid), context_ext: JSON.stringify({ video_type: 1 }),
        type: "1", cur_production_type: "0", preferred_language: "ai-zh", playlist_switch: "0"
      });
      const response = await request(`https://api.bilibili.com/x/v2/subtitle/web/view?${params}`, {
        credentials: "include", headers: { Accept: "application/octet-stream" }, cache: "no-store"
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const modernItems = parseModern(await response.arrayBuffer());
      if (modernItems.length) subtitleItems = modernItems;
    } catch (error) {
      if (!subtitleItems.length) throw new Error(`B 站新版字幕信息读取失败：${error.message || String(error)}`);
    }
  }
  const tracks = subtitleItems.filter((item) => item.subtitle_url && item.lan)
    .map((item) => ({
      id: `${item.lan}|${item.id_str || item.id || item.subtitle_url}`,
      languageCode: item.lan.startsWith("ai-") ? item.lan.slice(3) : item.lan,
      name: item.lan_doc || item.lan,
      kind: item.lan.startsWith("ai-") ? "asr" : "manual",
      baseUrl: item.subtitle_url
    }));
  return {
    videoId,
    title: page > 1 && current?.part ? `${view.data.title} · ${current.part}` : view.data.title || videoKey,
    currentLanguage: "",
    tracks,
    loginRequired: Boolean(player?.data?.need_login_subtitle)
  };
}
