import { fingerprint } from "./captions.js";

export function translationCacheKey({ videoId, sourceId, cues, settings }) {
  return `translation:${fingerprint({
    videoId,
    sourceId,
    cues: cues.map((cue) => cue.text),
    targetLanguage: settings.targetLanguage
  })}`;
}

