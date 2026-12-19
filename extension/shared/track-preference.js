function languageFamily(code) {
  const language = String(code || "").trim().toLowerCase().replace(/_/gu, "-");
  return language === "english" ? "en" : language.split("-")[0];
}

function languageScript(code) {
  const parts = String(code || "").toLowerCase().replace(/_/gu, "-").split("-");
  const script = parts.slice(1).find(part => /^[a-z]{4}$/u.test(part));
  if (script) return script;
  if (parts[0] === "zh") {
    if (parts.some(part => ["tw", "hk", "mo"].includes(part))) return "hant";
    if (parts.some(part => ["cn", "sg"].includes(part))) return "hans";
  }
  return "";
}

function sameLanguage(code, preferred) {
  if (languageFamily(code) !== languageFamily(preferred)) return false;
  const actualScript = languageScript(code), preferredScript = languageScript(preferred);
  return !actualScript || !preferredScript || actualScript === preferredScript;
}

export function sortYouTubeTracks(tracks, preference) {
  const language = languageFamily(preference?.languageCode);
  if (!language) return [...tracks];
  const rank = track => sameLanguage(track.languageCode, preference.languageCode) ? (track.kind === "asr" ? 1 : 0) : 2;
  return [...tracks].sort((a, b) => rank(a) - rank(b));
}

export function chooseYouTubeTrack(tracks, preference, previousId = null) {
  if (!tracks?.length) return null;
  const previous = tracks.find(track => track.id === previousId);
  if (previous) return previous;
  if (preference?.languageCode) {
    const preferredTrack = sortYouTubeTracks(tracks, preference).find(track =>
      sameLanguage(track.languageCode, preference.languageCode));
    if (preferredTrack) return preferredTrack;
  }
  return tracks.find(track => track.kind === "asr") || tracks[0];
}
