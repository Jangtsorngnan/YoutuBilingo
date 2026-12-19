import {stripSemanticBreaks} from './segmenter.js';

export function stripSpeakerMarkers(text, settings = {}) {
  const value = String(text ?? "");
  return settings.clearSpeakerMarkers === false ? value : value.replace(/>>[ \t]*/gu, "");
}

export function cleanSubtitleDisplay(text, settings = {}) {
  return stripSemanticBreaks(stripSpeakerMarkers(text, settings)).replace(/\[([^\]\n]*)\]|【([^】\n]*)】/gu, (whole, square, full) => {
    const inner = (square ?? full).trim();
    const censored = /^(?:[_*\s]+|bleep|beep|censored|哔|消音|脏话)$/iu.test(inner);
    if (censored && settings.maskCensored) return "***";
    if (settings.hideBracketNotes && !censored) return "";
    return whole;
  }).replace(/[ \t]{2,}/gu, " ").trim();
}

export function subtitleTranslationText(cue, settings = {}) {
  return cleanSubtitleDisplay(cue.text, settings);
}

// Use the active version's repaired text in AI prompts without changing saved source cues.
export function sourceCuesForPrompt(cues, corrections = {}) {
  return cues.map(cue => Object.hasOwn(corrections, cue.id) ? { ...cue, text: corrections[cue.id] } : cue);
}

export function subtitleTranslationIds(cues, settings = {}) {
  return cues.filter(cue => subtitleTranslationText(cue, settings).trim()).map(cue => cue.id);
}

// Render/export cleanup only: saved translations and English sources stay intact.
export function cleanTranslationDisplay(text, settings = {}) {
  const cleaned = cleanSubtitleDisplay(text, settings);
  if (!settings.clearTranslationPeriods) return cleaned;
  return cleaned.replace(/https?:\/\/\S+|www\.\S+|\b(?:[A-Za-z]\.){2,}|\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|etc)\.|[。；;.]/giu,
    (match, index, full) => match.length > 1 || (match === "." && /[0-9]/u.test(full[index - 1] || "") && /[0-9]/u.test(full[index + 1] || "")) ? match : " ")
    .replace(/[ \t]{2,}/gu, " ").trim();
}


// A blank source can legitimately carry a translation or a standalone note.
// Removing source annotations should only hide those annotation cues.
export function subtitleHasDisplayContent(cue, settings = {}, translations = {}, notes = {}, corrections = {}) {
  const source = String(corrections[cue.id] ?? cue.text ?? "");
  return Boolean(cleanSubtitleDisplay(source, settings) || notes[cue.id] ||
    ((!settings.hideBracketNotes || !source.trim()) && cleanTranslationDisplay(translations[cue.id], settings)));
}
