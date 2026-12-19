let statsPromise;

async function wordStats(term) {
  statsPromise ??= fetch(chrome.runtime.getURL("shared/english-stats.json"))
    .then(response => response.json())
    .catch(() => {
      statsPromise = null;
      return {};
    });
  const stats = await statsPromise;
  const item = Object.hasOwn(stats, term) ? stats[term] : 0;
  return Array.isArray(item) ? item : [item, {}];
}

function frequencyLabel(rank) {
  const dots = [1000, 3000, 5000, 10000].filter(limit => rank <= limit).length + 1;
  return "●".repeat(dots) + "○".repeat(5 - dots) + " 词频 #" + rank;
}

const clean = value => String(value || "").replace(/\s+/gu, " ").trim();

export async function lookupDictionary(word, signal) {
  const term = word.toLowerCase().replaceAll("’", "'");
  if (!/^[a-z]+(?:[ '-][a-z]+)*$/u.test(term)) throw new Error("英语词典支持英文单词和短语");
  const slug = encodeURIComponent(term);
  try {
    const text = await lookupCollins(term, signal);
    if (text) return {text, provider:"柯林斯"};
  } catch (error) {
    if (signal.aborted) throw error;
  }
  signal.throwIfAborted();
  return {text:await lookupWiki(term, slug, signal), provider:"Wiktionary"};
}

async function lookupWiki(term, slug, signal) {
  const response = await fetch("https://freedictionaryapi.com/api/v1/entries/en/" + slug, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), credentials:"omit"
  });
  if (response.status === 404) throw new Error("词典未收录该词或短语");
  if (!response.ok) throw new Error("词典暂时无法访问，HTTP " + response.status);
  const {entries} = await response.json();
  if (!entries?.length) throw new Error("词典未收录该词或短语");
  const [rank, levels] = await wordStats(term);
  return formatEntry(entries, rank, levels, slug, term);
}

const secondary = /\b(obsolete|archaic|dated|rare|historical|dialectal|law|legal|medicine|physics|mathematics|computing|biology|linguistics|technical)\b/iu;
const parts = {noun:"名词", verb:"动词", adjective:"形容词", adverb:"副词", conjunction:"连词",
  preposition:"介词", pronoun:"代词", determiner:"限定词", interjection:"感叹词", numeral:"数词"};

async function formatEntry(entries, rank, levels, slug, term) {
  const senses = [];
  for (const entry of entries) {
    for (const sense of entry.senses) {
      const definition = clean(sense.definition);
      if (!definition) continue;
      let level = levels[entry.partOfSpeech];
      if (!level && sense.tags?.includes("form of")) {
        const lemma = definition.match(/\bof ([a-z]+(?:['-][a-z]+)*)[.]?$/iu)?.[1];
        if (lemma) {
          const [, baseLevels] = await wordStats(lemma.toLowerCase());
          level = baseLevels[entry.partOfSpeech];
        }
      }
      const label = definition.match(/^\([^)]+\)/u)?.[0] || "";
      const special = secondary.test(label) || sense.tags?.some(tag => secondary.test(tag));
      const score = (special ? 0 : 4) + (level ? 2 : 0) + (sense.examples?.length ? 1 : 0);
      senses.push({entry, sense, definition, level, score});
    }
  }
  if (!senses.length) throw new Error("词典暂无释义");
  senses.sort((a,b) => b.score - a.score);
  const lines = [];
  for (const [index, item] of senses.entries()) {
    const {entry, sense, definition, level} = item;
    const ipa = entry.pronunciations?.find(p => p.type === "ipa")?.text;
    if (index === 0) lines.push([ipa, rank && frequencyLabel(rank)].filter(Boolean).join(" · "), "");
    if (index === 1) lines.push("更多释义", "");
    const pos = parts[entry.partOfSpeech] || clean(entry.partOfSpeech);
    const forms = (entry.forms || []).filter(f => f.word !== term && !f.tags?.some(t => secondary.test(t)));
    const variants = [...new Set(forms.map(f => clean(f.word)))].slice(0,5);
    const heading = [`**${pos}${level ? " (" + level + ")" : ""}**`, index && ipa, variants.join(", ")];
    lines.push(heading.filter(Boolean).join(" · "), definition);
    const examples = (sense.examples || []).map(clean);
    const quotes = (sense.quotes || []).map(q => clean(q.text));
    const choices = examples.length ? examples : quotes;
    const short = choices.filter(t => t.length <= 150 && !t.includes("[…]"));
    const visible = index ? choices.slice(0,2) : short.slice(0,2);
    for (const example of visible) lines.push("> " + example);
    const synonyms = [...new Set([...(sense.synonyms || []), ...(entry.synonyms || [])])];
    if (synonyms.length) lines.push("同义词 · " + synonyms.slice(0,5).join(", "));
    lines.push("");
    if (!index && !visible.length && choices.length && senses.length === 1) {
      lines.push("更多释义", "");
      lines.push("> " + choices[0], "");
    }
  }
  lines.push("[Wiktionary](https://en.wiktionary.org/wiki/" + slug.replaceAll("%20","_") + ") · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) · [柯林斯 ↗](https://www.collinsdictionary.com/zh/dictionary/english/" + slug.replaceAll("%20","-") + ")");
  return lines.join("\n");
}

const collinsPos = {
  N:"noun", NOUN:"noun", V:"verb", VERB:"verb", ADJ:"adjective", ADV:"adverb",
  CONJ:"conjunction", PREP:"preposition", PRON:"pronoun", DET:"determiner"
};

function collinsText(value) {
  return clean(value).replace(/<\/?b>/giu, "**").replace(/<[^>]+>/gu, "")
    .replace(/&amp;/gu, "&").replace(/&#39;|&apos;/gu, "'").replace(/&quot;/gu, '"');
}

async function lookupCollins(term, signal) {
  const query = new URLSearchParams({q:term, dicts:JSON.stringify({count:99, dicts:[["collins"]]})});
  const response = await fetch("https://dict.youdao.com/jsonapi?" + query, {
    signal:AbortSignal.any([signal, AbortSignal.timeout(3000)]), credentials:"omit"
  });
  if (!response.ok) return null;
  const data = await response.json();
  const entries = data.collins?.collins_entries || [];
  const lines = [];
  const [rank, levels] = await wordStats(term);
  for (const entry of entries) {
    const head = clean(entry.headword).toLowerCase();
    if (head && head !== term) continue;
    for (const group of entry.entries?.entry || []) {
      for (const sense of group.tran_entry || []) {
        const raw = collinsText(sense.tran);
        let definition = raw.split(/[\p{Script=Han}（，。；]/u)[0].trim();
        const lemma = raw.match(/\bof \.\s*\(([a-z'-]+)\)/iu)?.[1];
        if (lemma) definition = definition.replace(/of \.\s*\([^)]*\)$/iu, "of **" + lemma + "**.");
        if (!definition || /\bof\s*\.$/iu.test(definition)) continue;
        const pos = collinsPos[sense.pos_entry?.pos?.split("-")[0]] || (lemma ? "verb" : "");
        const label = clean(sense.pos_entry?.pos_tips) || parts[pos] || "";
        const related = clean(sense.headword).toLowerCase();
        const base = lemma || related;
        const sourceLevels = base && base !== term ? (await wordStats(base))[1] : levels;
        const level = sourceLevels[pos];
        if (!lines.length) {
          const stars = Number(entry.star);
          const freq = stars >= 1 && stars <= 5 ? "●".repeat(stars) + "○".repeat(5-stars) + " 词频" : rank && frequencyLabel(rank);
          lines.push([entry.phonetic && "/" + clean(entry.phonetic) + "/", freq].filter(Boolean).join(" · "), "");
        } else if (!lines.includes("更多释义")) {
          lines.push("更多释义", "");
        }
        const heading = [related !== term && related, label, level && "(" + level + ")"].filter(Boolean).join(" ");
        if (heading) lines.push("**" + heading + "**");
        lines.push(definition);
        for (const example of (sense.exam_sents?.sent || []).slice(0,2)) {
          if (example.eng_sent) lines.push("> " + collinsText(example.eng_sent));
        }
        lines.push("");
      }
    }
  }
  if (!lines.length) return null;
  lines.push("[Collins · 有道](https://dict.youdao.com/result?word=" + encodeURIComponent(term) + "&lang=en) · [柯林斯 ↗](https://www.collinsdictionary.com/zh/dictionary/english/" + encodeURIComponent(term.replaceAll(" ", "-")) + ")");
  return lines.join("\n");
}
