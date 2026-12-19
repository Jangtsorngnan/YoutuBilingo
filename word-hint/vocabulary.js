const $ = id => document.getElementById(id);
const PAGE_SIZE = 80;
let entries = [];
let shown = PAGE_SIZE;

async function request(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) throw new Error(response?.error || "操作失败");
  return response;
}

function make(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function render() {
  const query = $("search").value.trim().toLowerCase();
  const matches = entries.filter(entry => !query ||
    [entry.word, entry.sentence, entry.explanation].some(value => String(value || "").toLowerCase().includes(query)));
  $("count").textContent = query ? `${matches.length} 条匹配 · 共 ${entries.length} 条` : `共 ${entries.length} 条`;
  $("clear").disabled = entries.length === 0;
  $("export").disabled = entries.length === 0;
  const list = $("list");
  list.replaceChildren();
  if (!matches.length) {
    list.appendChild(make("div", "empty", query ? "没有找到匹配的生词" : "还没有记录。划词查词后会自动保存在这里"));
  }
  for (const entry of matches.slice(0, shown)) {
    const card = make("article", "entry");
    const head = make("div", "entry-head");
    head.append(make("h2", "", entry.word));
    const time = Number.isFinite(entry.lastSeen) ? new Date(entry.lastSeen).toLocaleString("zh-CN") : "";
    head.append(make("span", "meta", `查过 ${entry.lookups || 1} 次${time ? ` · ${time}` : ""}`));
    card.append(head);
    if (entry.sentence) card.append(make("p", "sentence", entry.sentence));
    if (entry.explanation) card.append(make("div", "explanation", entry.explanation.replace(/\*\*/gu, "")));
    const actions = make("div", "entry-actions");
    const remove = make("button", "", "删除");
    remove.type = "button";
    remove.setAttribute("aria-label", `删除 ${entry.word}`);
    remove.addEventListener("click", async () => {
      try {
        entries = (await request("WH_VOCAB_DELETE", { id: entry.id })).entries;
        $("status").textContent = `已删除 ${entry.word}`;
        render();
      } catch (error) { $("status").textContent = error.message; }
    });
    actions.append(remove);
    card.append(actions);
    list.append(card);
  }
  $("more").hidden = matches.length <= shown;
}

$("search").addEventListener("input", () => { shown = PAGE_SIZE; render(); });
$("more").addEventListener("click", () => { shown += PAGE_SIZE; render(); });
$("clear").addEventListener("click", async () => {
  if (!entries.length || !confirm(`确定清空 ${entries.length} 条生词记录吗？`)) return;
  try {
    await request("WH_VOCAB_CLEAR");
    entries = [];
    shown = PAGE_SIZE;
    $("status").textContent = "已清空";
    render();
  } catch (error) { $("status").textContent = error.message; }
});
$("export").addEventListener("click", () => {
  if (!entries.length) return;
  const blob = new Blob([JSON.stringify(entries, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `word-hint-vocabulary-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

request("WH_VOCAB_LIST").then(result => { entries = result.entries; render(); },
  error => { $("count").textContent = "读取失败"; $("status").textContent = error.message; });
