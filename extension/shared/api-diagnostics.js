import { normalizeVideoContext } from "./video-context.js";
const KEY = "apiDiagnostics";
const MAX_BYTES=256*1024;
let writes = Promise.resolve();

function sanitize(value, secrets) {
  let text = String(value ?? "");
  for (const secret of secrets.filter(Boolean)) text = text.split(secret).join("[已隐藏]");
  return text.replace(/Bearer\s+[^\s"']+/giu, "Bearer [已隐藏]")
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/giu, "$1[已隐藏]").slice(0, 1600);
}

function mutate(change) {
  const operation = writes.catch(() => {}).then(async () => {
    const data = await chrome.storage.local.get(KEY);
    const runs = Array.isArray(data[KEY]) ? data[KEY] : [];
    change(runs);
    const bounded=runs.slice(-20),bytes=()=>new TextEncoder().encode(JSON.stringify(bounded)).length;
    while(bounded.length>1 && bytes()>MAX_BYTES) bounded.shift();
    while(bounded[0]?.events.length && bytes()>MAX_BYTES) bounded[0].events.shift();
    await chrome.storage.local.set({ [KEY]: bounded });
  });
  writes = operation;
  return operation;
}

export async function startApiDiagnostic(settings, { title = "", kind = "translation", videoContext } = {}) {
  const profile = settings.apiProfiles?.find(item => item.id === settings.activeApiProfileId);
  const secrets = [settings.apiKey];
  const id = crypto.randomUUID();
  let endpoint = "";
  try { const url = new URL(settings.apiBaseUrl); endpoint = url.origin + url.pathname; } catch {}
  await mutate(runs => runs.push({ id, startedAt: Date.now(), kind, status: "running",
    service: sanitize(profile?.name || "API", secrets), model: sanitize(settings.model, secrets), endpoint,
    title: sanitize(title, secrets), ...(videoContext ? { videoContext: Object.fromEntries(Object.entries(normalizeVideoContext(videoContext)).map(([key,value]) => [key, typeof value === "string" ? sanitize(value,secrets) : value])) } : {}), timeoutSeconds: settings.requestTimeoutSeconds || 300, events: [] }));
  return { id, secrets };
}

export function recordApiDiagnostic(run, event = {}) {
  if (!run) return Promise.resolve();
  // Whitelist fields: never persist settings, request headers or the subtitle prompt.
  const safe = { at: Date.now() };
  for (const key of ["type", "phase", "status", "error", "contentType", "finishReason", "batchNumber", "batchTotal",
    "depth", "count", "missingCount", "elapsedMs", "firstTokenMs", "completed", "total", "timeoutSeconds", "outputExcerpt", "saveError"]) {
    if (event[key] !== undefined) safe[key] = typeof event[key] === "number" ? event[key] : sanitize(event[key], run.secrets);
  }
  if (Array.isArray(event.missingIds)) safe.missingIds = event.missingIds.filter(Number.isInteger).slice(0, 200);
  return mutate(runs => {
    const item = runs.find(item => item.id === run.id);
    if (!item) return;
    item.events.push(safe);
    item.events = item.events.slice(-160);
    if (safe.type === "run-end") { item.status = safe.status; item.endedAt = safe.at; }
  });
}

export async function loadApiDiagnostics() {
  await writes.catch(() => {});
  const data = await chrome.storage.local.get(KEY);
  return Array.isArray(data[KEY]) ? data[KEY] : [];
}

export function clearApiDiagnostics() { return mutate(runs => runs.splice(0)); }

export async function renderApiDiagnostics() {
  const runs = await loadApiDiagnostics();
  const container = document.getElementById("api-log-list");
  container.replaceChildren();
  document.getElementById("api-log-summary").textContent = runs.length ? `${runs.length} 次调用记录 · 最多保留最近 20 次` : "尚无调用记录，测试连接和 API 翻译会自动记录。";
  for (const run of [...runs].reverse()) {
    const row = document.createElement("details"); row.className = "api-log-entry";
    const summary = document.createElement("summary");
    const status = { running: "运行中／未记录结束", completed: "完成", failed: "失败", canceled: "已取消", partial: "部分失败" }[run.status] || run.status;
    summary.textContent = `${new Date(run.startedAt).toLocaleString()} · ${run.service} · ${run.model} · ${status}`;
    const pre = document.createElement("pre"); pre.textContent = JSON.stringify(run, null, 2);
    row.append(summary, pre); container.append(row);
  }
}

export async function exportApiDiagnostics() {
  const blob = new Blob([JSON.stringify({ format: "vcaption-api-diagnostics-v1", runs: await loadApiDiagnostics() }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = "vcaption-api-diagnostics.json"; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
