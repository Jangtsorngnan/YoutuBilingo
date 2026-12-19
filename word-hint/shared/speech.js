// 先使用用户选择的声音；未开始或报错时尝试同语言的本地声音。
import { normalizeLanguage } from "./language.js";

const START_TIMEOUT_MS = 2500;
const baseLanguage = value => normalizeLanguage(value).split("-")[0];
const voiceKey = voice => `${voice?.voiceName || ""}\u0000${voice?.extensionId || ""}\u0000${voice?.lang || ""}`;
const sameVoice = (voice, wanted) => voice?.voiceName === wanted?.name && (voice?.extensionId || "") === (wanted?.extensionId || "");
const voiceMatchesLanguage = (voice, language) => !baseLanguage(language) ||
  (voice?.lang && baseLanguage(voice.lang) === baseLanguage(language));

function localVoices(voices, language, tried) {
  const exact = normalizeLanguage(language);
  return voices.filter(voice => voice?.voiceName && voice.remote !== true && voiceMatchesLanguage(voice, language) && !tried.has(voiceKey(voice)))
    .map((voice, index) => ({voice, index, score:(normalizeLanguage(voice.lang) === exact ? 2 : 0) + (!voice.extensionId ? 1 : 0)}))
    .sort((a,b) => b.score - a.score || a.index - b.index).map(item => item.voice);
}

function attemptSpeech({tts, text, language, rate, voice, signal, timeoutMs}) {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve({status:"cancelled"}); return; }
    let settled = false, observedSpeaking = false, accepted = false;
    const timers = new Set();
    const supportsStart = Array.isArray(voice?.eventTypes) && voice.eventTypes.includes("start");
    const canProbe = typeof tts.isSpeaking === "function";
    const finish = result => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onAbort = () => finish({status:"cancelled"});
    const onEvent = event => {
      if (["start", "word", "sentence", "end"].includes(event?.type)) finish({status:"started"});
      else if (event?.type === "error") finish({status:"failed", error:new Error(event.errorMessage || "语音播放失败")});
      else if (["interrupted", "cancelled"].includes(event?.type)) finish({status:"cancelled"});
    };
    const later = (fn, delay) => {
      const timer = setTimeout(() => {timers.delete(timer);fn();}, delay);
      timers.add(timer);
    };
    const probe = () => {
      if (settled || !canProbe) return;
      try { Promise.resolve(tts.isSpeaking()).then(value => {if (!settled && value) observedSpeaking = true;}, () => {}); } catch { /* 忽略探测失败 */ }
    };
    signal?.addEventListener("abort", onAbort, {once:true});
    later(() => {
      if (!accepted || (!observedSpeaking && (supportsStart || canProbe))) finish({status:"failed", error:new Error("语音未开始播放")});
      else finish({status:"started"}); // 不报告开始事件的引擎无法可靠判断是否已播放。
    }, timeoutMs);
    const options = { ...(language ? {lang:language} : {}), rate, enqueue:false, onEvent };
    if (voice?.voiceName) options.voiceName = voice.voiceName;
    if (voice?.extensionId) options.extensionId = voice.extensionId;
    if (voice?.lang) options.lang = voice.lang;
    try {
      Promise.resolve(tts.speak(text, options)).then(() => {
        if (settled) return;
        accepted = true;
        if (!canProbe && !supportsStart) { finish({status:"started"}); return; }
        if (canProbe) { probe(); later(probe, 250); later(probe, 1000); }
      }, error => finish({status:"failed", error:error instanceof Error ? error : new Error(String(error))}));
    } catch (error) { finish({status:"failed", error:error instanceof Error ? error : new Error(String(error))}); }
  });
}

export async function speakWithFallback({tts, text, language, rate, preferredVoice, signal,
  online = globalThis.navigator?.onLine !== false, timeoutMs = START_TIMEOUT_MS}) {
  let voicesPromise;
  const getVoices = () => voicesPromise ||= Promise.resolve().then(() => tts.getVoices?.() || [])
    .then(voices => Array.isArray(voices) ? voices : []).catch(() => []);
  const tried = new Set();
  let selected = null, usedFallback = false;
  if (preferredVoice?.name) {
    const voices = await getVoices();
    if (signal?.aborted) return {ok:true, cancelled:true};
    const found = voices.find(voice => sameVoice(voice, preferredVoice));
    if (found && voiceMatchesLanguage(found, language)) selected = found;
    else if (!found) {
      selected = localVoices(voices, language, tried)[0] || null;
      usedFallback = Boolean(selected);
    }
  }
  if (!online && (!selected || selected.remote === true)) {
    const voices = await getVoices();
    if (signal?.aborted) return {ok:true, cancelled:true};
    const local = localVoices(voices, language, tried)[0];
    if (local) { selected = local; usedFallback = true; }
  }
  let lastError = null;
  while (!signal?.aborted) {
    if (selected) tried.add(voiceKey(selected));
    const result = await attemptSpeech({tts, text, language, rate, voice:selected, signal, timeoutMs});
    if (result.status === "cancelled") return {ok:true, cancelled:true};
    if (result.status === "started") return {ok:true, fallback:usedFallback};
    lastError = result.error;
    const voices = await getVoices();
    if (signal?.aborted) return {ok:true, cancelled:true};
    const next = localVoices(voices, language, tried)[0];
    if (!next) break;
    // Stop a delayed utterance before starting its replacement.
    await tts.stop?.();
    if (signal?.aborted) return {ok:true, cancelled:true};
    selected = next;
    usedFallback = true;
  }
  if (signal?.aborted) return {ok:true, cancelled:true};
  throw lastError || new Error("没有可用的本地语音");
}
