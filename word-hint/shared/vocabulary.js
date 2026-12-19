export const VOCABULARY_KEY = "wh:vocabulary";

export function vocabularyId(word) {
  return String(word ?? "").normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

export function addVocabularyEntry(entries, value, now = Date.now()) {
  const word = String(value?.word ?? "").replace(/\s+/gu, " ").trim();
  const id = vocabularyId(word);
  if (!id) return Array.isArray(entries) ? entries : [];
  const list = Array.isArray(entries) ? entries : [];
  const previous = list.find(entry => entry.id === id);
  const entry = {
    id,
    word,
    sentence: String(value?.sentence ?? "").trim().slice(0, 4000) || previous?.sentence || "",
    explanation: String(value?.explanation ?? "").trim() || previous?.explanation || "",
    provider: String(value?.provider ?? "").trim().slice(0, 80) || previous?.provider || "",
    firstSeen: previous?.firstSeen || now,
    lastSeen: now,
    lookups: (Number.isInteger(previous?.lookups) && previous.lookups > 0 ? previous.lookups : 0) + 1
  };
  return [entry, ...list.filter(item => item.id !== id)];
}

export function deleteVocabularyEntry(entries, id) {
  return (Array.isArray(entries) ? entries : []).filter(entry => entry.id !== id);
}
