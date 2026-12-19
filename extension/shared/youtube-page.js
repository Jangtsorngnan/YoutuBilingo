export function inspectYouTubePage() {
  const player = document.querySelector("#movie_player");
  const url = new URL(location.href);
  const videoId = url.searchParams.get("v") || url.pathname.match(/^\/(?:shorts|live|embed)\/([^/?]+)/)?.[1] || null;
  const candidates = [];
  try { candidates.push(player?.getPlayerResponse?.()); } catch { /* Player can be between playlist items. */ }
  candidates.push(window.ytInitialPlayerResponse);
  // Validate every candidate before selecting it: a stale player response must not
  // mask a matching initial response, nor can the initial response restore an old video.
  const matching = candidates.filter(value => value?.videoDetails?.videoId === videoId);
  const response = matching.find(value => value.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length) || matching[0];
  let currentLanguage = "";
  try { currentLanguage = player?.getOption?.("captions", "track")?.languageCode || ""; } catch { /* optional */ }
  const sourceTracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  const tracks = Array.isArray(sourceTracks) ? sourceTracks.filter(track => track?.baseUrl) : [];
  // Like vCaption's resource observer, use actual timedtext requests when the
  // player response does not expose tracks. Never borrow another playlist item's URL.
  if (!tracks.length && videoId) {
    let entries = [];
    try { entries = performance.getEntriesByType("resource"); } catch { /* Optional fallback. */ }
    const seen = new Set();
    for (const entry of [...entries].reverse()) {
      try {
        const request = new URL(entry.name);
        if (!/(^|\.)youtube\.com$/.test(request.hostname) || request.pathname !== "/api/timedtext" ||
            request.searchParams.get("v") !== videoId || request.searchParams.has("tlang")) continue;
        const languageCode = request.searchParams.get("lang");
        const kind = request.searchParams.get("kind") || "manual";
        if (!languageCode || seen.has(`${languageCode}|${kind}`)) continue;
        seen.add(`${languageCode}|${kind}`);
        tracks.push({ languageCode, kind, baseUrl: request.href, name: { simpleText: languageCode } });
      } catch { /* Ignore unrelated/malformed resource names. */ }
    }
  }
  return {
    videoId,
    title: response?.videoDetails?.title || document.querySelector("meta[property='og:title']")?.content || document.title,
    currentLanguage,
    tracks: tracks.filter((track) => track.baseUrl).map((track) => ({
      id: [track.languageCode, track.kind || "manual", track.name?.simpleText || ""].join("|"),
      languageCode: track.languageCode,
      name: track.name?.simpleText || track.name?.runs?.map((run) => run.text).join("") || track.languageCode,
      kind: track.kind || "manual",
      baseUrl: track.baseUrl
    }))
  };
}

