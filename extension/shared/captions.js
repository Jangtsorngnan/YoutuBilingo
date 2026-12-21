export function cleanText(value) {
  return String(value ?? "")
    .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function normalizeCues(cues) {
  const normalized = [];
  for (const cue of cues ?? []) {
    const text = cleanText(cue.text);
    if (!text) continue;
    const start = cue.start !== null && cue.start !== undefined && Number.isFinite(Number(cue.start))
      ? Math.max(0, Number(cue.start)) : null;
    const end = cue.end !== null && cue.end !== undefined && Number.isFinite(Number(cue.end))
      ? Math.max(start ?? 0, Number(cue.end)) : null;
    const item = { id: normalized.length + 1, start, end, text };
    if (cue.isNote) item.isNote = true;
    const spans=cue.wordSpans;
    const unspaced=Array.isArray(spans) && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(text) &&
      spans.map(word=>word.text).join('').replace(/\s+/gu,'')===text.replace(/\s+/gu,'');
    if (Array.isArray(spans) && spans.length &&
        (spans.map((word) => word.text).join(" ") === text.match(/\S+/gu)?.join(" ") || unspaced)) {
      item.wordSpans = cue.wordSpans;
    }
    normalized.push(item);
  }
  normalized.sort((a, b) => (a.start ?? Number.POSITIVE_INFINITY) - (b.start ?? Number.POSITIVE_INFINITY));
  normalized.forEach((cue, index) => { cue.id = index + 1; });
  return normalized;
}

export function parseJson3(text) {
  const input = typeof text === "string" ? JSON.parse(text) : text;
  const events = input?.events || [];
  const captions = parseTimedText(json3ToVtt({...input, events: events.filter(event => !event.vctNote)}));
  const notes = events.filter(event => event.vctNote).map(event => ({
    start: Number(event.tStartMs) / 1000,
    end: (Number(event.tStartMs) + Number(event.dDurationMs)) / 1000,
    text: (event.segs || []).map(segment => segment.utf8 || '').join('').replace(/^\[备注\]\s*/u, ''),
    isNote: true
  }));
  return normalizeCues([...captions, ...notes]);
}

export function json3ToVtt(input) {
  const payload = typeof input === "string" ? JSON.parse(input) : input;
  const events = (payload?.events ?? []).filter((event) =>
    Array.isArray(event.segs) && event.tStartMs !== null && event.tStartMs !== undefined &&
    Number.isFinite(Number(event.tStartMs)));
  const blocks = ["WEBVTT"];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const start = Number(event.tStartMs) / 1000;
    const nextStart = Number(events[index + 1]?.tStartMs) / 1000;
    const duration = Number(event.dDurationMs) / 1000;
    const end = Number.isFinite(duration) && duration > 0 ? start + duration
      : Number.isFinite(nextStart) && nextStart > start ? nextStart : start + 3;
    const parts = event.segs.map((segment) => String(segment.utf8 ?? ""));
    const offsets = event.segs.map((segment) => segment.tOffsetMs === null || segment.tOffsetMs === undefined
      ? null : Number(segment.tOffsetMs));
    let lastOffset = 0;
    const raw = parts.map((part, position) => {
      const offset = offsets[position];
      const tag = Number.isFinite(offset) && offset > lastOffset && offset <= (end - start) * 1000
        ? `<${formatTimestamp(start + offset / 1000).replace(",", ".")}>` : "";
      if (tag) lastOffset = offset;
      return tag + part.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    }).join("").replace(/\r\n?/gu, "\n").replace(/\n{2,}/gu, "\n").trim();
    if (!raw) continue;
    blocks.push(`${formatTimestamp(start).replace(",", ".")} --> ${formatTimestamp(end).replace(",", ".")}\n${raw}`);
  }
  return blocks.join("\n\n") + "\n";
}

function timedTextWordSpans(raw, start, end) {
  const tags = /<([^>]*)>/gu;
  const blocks = [];
  let plain = "";
  let last = 0;
  let blockStart = start;
  let hasTimestamp = false;
  const flush = (blockEnd) => {
    const words = cleanText(plain).match(/\S+/gu) ?? [];
    if (words.length) blocks.push({ words, start: blockStart, end: blockEnd });
    plain = "";
    blockStart = blockEnd;
  };
  for (const tag of raw.matchAll(tags)) {
    plain += raw.slice(last, tag.index);
    const time = parseTimestamp(tag[1]);
    if (time !== null) {
      if (time < blockStart || time > end) return null;
      flush(time);
      hasTimestamp = true;
    } else {
      plain += tag[0];
    }
    last = tag.index + tag[0].length;
  }
  if (!hasTimestamp) return null;
  plain += raw.slice(last);
  flush(end);
  return blocks.flatMap((block, blockIndex) => block.words.map((text) => ({
    text, start: block.start, end: block.end, blockIndex, endIsNextStart: true
  })));
}

export function parseTimestamp(value) {
  const match = String(value).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4].padEnd(3, "0"));
  if (minutes > 59 || seconds > 59) return null;
  return ((hours * 3600 + minutes * 60 + seconds) * 1000 + millis) / 1000;
}

export function parseTimedText(input) {
  const blocks = String(input ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^WEBVTT[^\n]*\n/, "")
    .split(/\n\s*\n/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length || /^(NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
    const timeIndex = lines.findIndex((line) => line.includes("-->"));
    if (timeIndex < 0) continue;
    const [rawStart, rawEnd] = lines[timeIndex].split("-->");
    const start = parseTimestamp(rawStart);
    const end = parseTimestamp(rawEnd?.trim().split(/\s+/)[0]);
    if (start === null || end === null || end < start) continue;
    const text = lines.slice(timeIndex + 1).join("\n");
    cues.push({ start, end, text, wordSpans: timedTextWordSpans(text, start, end) });
  }
  return normalizeCues(cues);
}

// Partial timed files have no positional fallback. Exact starts win before
// fuzzy matches; a tie or two equally eligible rows must not overwrite a cue.
export function alignPartialTimedTranslations(originals, translated) {
  const epsilon = 1e-9;
  const starts = new Map();
  for (const cue of originals) if (Number.isFinite(cue.start)) {
    const bucket = starts.get(cue.start) || [];
    bucket.push(cue);
    starts.set(cue.start, bucket);
  }
  const timeline = [...starts.keys()].sort((a, b) => a - b), candidates = new Map();
  for (const row of translated) {
    if (!Number.isFinite(row.start)) continue;
    let low = 0, high = timeline.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (timeline[mid] < row.start) low = mid + 1;
      else high = mid;
    }
    const before = row.start - (timeline[low - 1] ?? -Infinity);
    const after = (timeline[low] ?? Infinity) - row.start;
    const distance = Math.min(before, after);
    if (distance >= .5 || Math.abs(before - after) < epsilon) continue;
    const bucket = starts.get(timeline[before < after ? low - 1 : low]);
    if (bucket?.length !== 1) continue;
    const id = bucket[0].id, match = candidates.get(id) || { exact: [], nearby: [] };
    (distance < epsilon ? match.exact : match.nearby).push(row);
    candidates.set(id, match);
  }
  const mapped = new Map();
  for (const [id, { exact, nearby }] of candidates) {
    const options = exact.length ? exact : nearby;
    if (options.length === 1) mapped.set(id, options[0].text);
  }
  return { mapped, unmatched: translated.length - mapped.size };
}

export function parsePlainText(input) {
  const lines = String(input ?? "").replace(/\r\n?/g, "\n").split("\n");
  return normalizeCues(lines.map((text) => ({ start: null, end: null, text })));
}

export function parseNumberedTranslation(input, expectedCount) {
  const text = String(input ?? "").trim().replace(/^```(?:json|text)?\s*/i, "").replace(/\s*```$/, "");
  const result = new Map();
  try {
    const parsed = JSON.parse(text);
    const items = Array.isArray(parsed) ? parsed : parsed.translations;
    if (Array.isArray(items)) {
      for (const item of items) {
        const id = Number(item.id ?? item.index);
        const value = cleanText(item.text ?? item.translation);
        if (Number.isInteger(id) && id >= 1 && id <= expectedCount && value) result.set(id, value);
      }
    }
  } catch {
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*(\d+)\s*[:：.、)）-]\s*(.+)$/);
      if (!match) continue;
      const id = Number(match[1]);
      const value = cleanText(match[2]);
      if (id >= 1 && id <= expectedCount && value) result.set(id, value);
    }
  }
  return result;
}

export function formatTimestamp(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) * 1000));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor(total / 60_000) % 60;
  const secs = Math.floor(total / 1000) % 60;
  const millis = total % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function formatClock(seconds) {
  if (seconds === null || seconds === undefined) return "--:--";
  const total = Math.max(0, Math.floor(Number(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const secs = total % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}` : `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function selectCueText(cue, translated, languageMode) {
  const original = cue.text;
  const translation = cleanText(translated);
  if (languageMode === "translation") return translation;
  if (languageMode === "bilingual" || languageMode === "learning") return translation ? `${original}\n${translation}` : original;
  return original;
}

export function buildPlainText(cues, translations, languageMode, includeTime = false, notes = {}, layout = {}) {
  const owners = new Map(), emitted = new Set();
  const source = layout.cues || cues;
  const positions = new Map(source.map((cue, index) => [String(cue.id), index]));
  for (const [first, last] of Object.entries(layout.ranges || {})) {
    const start = positions.get(first), end = positions.get(String(last));
    if (start === undefined || end === undefined || !Object.hasOwn(translations, first)) continue;
    for (let index = start; index <= end; index++) owners.set(String(source[index].id), first);
  }
  return cues.map((cue) => {
    const owner = owners.get(String(cue.id));
    const translated = owner === undefined ? translations[cue.id] : emitted.has(owner) ? "" : translations[owner];
    if (owner !== undefined) emitted.add(owner);
    const content = selectCueText(cue, translated, languageMode);
    const note = notes[cue.id] ? `[备注] ${notes[cue.id]}` : "";
    const combined = [content,note].filter(Boolean).join("\n");
    if (!combined) return "";
    return includeTime && cue.start !== null ? `[${formatClock(cue.start)}] ${combined}` : combined;
  }).filter(Boolean).join("\n");
}

// Translation-only exports can continue a retained merge in a single event
// without altering the cue time coverage. Bilingual cues still change original
// text at every boundary and must retain separate events.
export function coalesceMergedTranslationCues(cues, source, ranges, translations) {
  const entries = Object.entries(ranges || {});
  if (!entries.length) return cues;
  const positions = new Map(source.map((cue, index) => [String(cue.id), index]));
  const owners = new Map();
  for (const [first, last] of entries) {
    const start = positions.get(first), end = positions.get(String(last));
    if (start === undefined || end === undefined || end <= start) continue;
    for (let index = start; index <= end; index++) {
      const id = String(source[index].id);
      owners.set(id, owners.has(id) ? null : first);
    }
  }
  const output = [];
  let previous;
  for (const cue of cues) {
    const id = String(cue.id), owner = owners.get(id), position = positions.get(id);
    const translation = translations[cue.id], last = output.at(-1);
    if (owner != null && previous?.owner === owner && position === previous.position + 1 &&
        translation && translation === translations[last.id] &&
        Number.isFinite(last.start) && Number.isFinite(last.end) && last.end > last.start &&
        Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.end > cue.start &&
        Math.round(last.end * 1000) === Math.round(cue.start * 1000) &&
        Math.round(cue.end * 1000) > Math.round(last.end * 1000)) {
      output[output.length - 1] = { ...last, end: cue.end };
    } else {
      output.push(cue);
    }
    previous = { owner, position };
  }
  return output;
}

export function buildSrt(cues, translations, languageMode, noteEvents = []) {
  const rows = timedExportRows(cues, translations, languageMode, noteEvents);
  return rows.map(({ cue, content }, index) => {
    return `${index + 1}\n${formatTimestamp(cue.start)} --> ${formatTimestamp(cue.end)}\n${content}`;
  }).join("\n\n") + (rows.length ? "\n" : "");
}

function timedExportRows(cues, translations, languageMode, noteEvents = []) {
  const rows = cues.filter(cue => !cue.isNote).map(cue => ({cue,content:selectCueText(cue,translations[cue.id],languageMode)}))
    .filter(({cue,content})=>Number.isFinite(cue.start)&&Number.isFinite(cue.end)&&cue.end>cue.start&&content.trim());
  if(!noteEvents.length) return rows;
  return [...rows,...noteEvents.map(note=>({cue:{...note,isNote:true},content:`[备注] ${note.text}`}))]
    .filter(({cue,content})=>Number.isFinite(cue.start)&&Number.isFinite(cue.end)&&cue.end>cue.start&&content.trim())
    .sort((a,b)=>a.cue.start-b.cue.start);
}

function originalWordParts(cue, content, languageMode) {
  if (languageMode !== "original" || !Array.isArray(cue.wordSpans)) return null;
  const words = [...content.matchAll(/\S+/gu)];
  if (words.length !== cue.wordSpans.length || !words.length) return null;
  if (!cue.wordSpans.every((span, index) => span.text === words[index][0] &&
      !span.estimated && Number.isFinite(span.start) && span.start >= cue.start - 0.001 &&
      span.start < cue.end && (!index || span.start >= cue.wordSpans[index - 1].start))) return null;
  const parts = [];
  let cursor = 0;
  for (const [index, match] of words.entries()) {
    const prefix = content.slice(cursor, match.index);
    parts.push({ text: prefix + match[0], start: cue.wordSpans[index].start });
    cursor = match.index + match[0].length;
  }
  if (cursor < content.length) parts.at(-1).text += content.slice(cursor);
  return parts;
}

export function buildVtt(cues, translations, languageMode, noteEvents = []) {
  const blocks = timedExportRows(cues, translations, languageMode, noteEvents).map(({ cue, content }) => {
    const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const parts = originalWordParts(cue, content, languageMode);
    let text = escape(content);
    if (parts) {
      let previous = cue.start;
      text = parts.map(({ text: part, start }) => {
        const marker = start > previous + 0.001 && start < cue.end
          ? `<${formatTimestamp(start).replace(",", ".")}>` : "";
        previous = Math.max(previous, start);
        return marker + escape(part);
      }).join("");
    }
    return `${formatTimestamp(cue.start).replace(",", ".")} --> ${formatTimestamp(cue.end).replace(",", ".")}\n${text}`;
  });
  return `WEBVTT\n\n${blocks.join("\n\n")}${blocks.length ? "\n" : ""}`;
}

export function buildJson3(cues, translations, languageMode, noteEvents = []) {
  const events = timedExportRows(cues, translations, languageMode, noteEvents).map(({ cue, content }) => {
    const parts = originalWordParts(cue, content, languageMode);
    const segs = parts ? parts.map(({ text, start }) => ({
      utf8: text, tOffsetMs: Math.max(0, Math.round((start - cue.start) * 1000))
    })) : [{ utf8: content }];
    return {
      ...(cue.isNote ? {vctNote:true,sourceCueId:cue.id} : {}),
      tStartMs: Math.round(cue.start * 1000),
      dDurationMs: Math.max(1, Math.round((cue.end - cue.start) * 1000)),
      segs
    };
  });
  return JSON.stringify({ events }, null, 2) + "\n";
}

export function fingerprint(value) {
  let hash = 2166136261;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
