const directoryStore = "subtitle-export-directory";

async function exportDirectory(handle) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(directoryStore, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("folders");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const transaction = db.transaction("folders", handle ? "readwrite" : "readonly");
    const folder = transaction.objectStore("folders");
    const request = handle ? folder.put(handle, "last") : folder.get("last");
    return await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export function bindSubtitleDirectory(label, button) {
  const refresh = async () => {
    const folder = await exportDirectory().catch(() => null);
    label.textContent = folder ? `上次位置 · ${folder.name}` : "尚未选择字幕保存文件夹";
    button.disabled = !folder;
  };
  if (typeof BroadcastChannel === "function") {
    const channel = new BroadcastChannel(directoryStore);
    channel.onmessage = refresh;
    window.addEventListener("pagehide", () => channel.close(), { once: true });
  }
  window.addEventListener("focus", refresh);
  return refresh();
}

export async function writeSubtitleToDirectory(folder, blob, filename) {
  const write = async () => {
    const dot = filename.lastIndexOf(".");
    const base = dot > 0 ? filename.slice(0, dot) : filename;
    const suffix = dot > 0 ? filename.slice(dot) : "";
    let available = filename;
    for (let number = 1; ; number++) {
      try {
        await folder.getFileHandle(available);
      } catch (error) {
        if (error.name === "NotFoundError") break;
        if (error.name !== "TypeMismatchError") throw error;
      }
      available = `${base} (${number})${suffix}`;
    }
    const file = await folder.getFileHandle(available, { create: true });
    const stream = await file.createWritable();
    await stream.write(blob);
    await stream.close();
    return available;
  };
  return globalThis.navigator?.locks?.request ? navigator.locks.request(directoryStore, write) : write();
}

export async function downloadSubtitle(blob, filename, { saveAs = false, useLast = false } = {}) {
  const remembered = useLast ? await exportDirectory() : null;
  if (remembered && await remembered.queryPermission({ mode: "readwrite" }) === "granted") {
    try {
      return await writeSubtitleToDirectory(remembered, blob, filename);
    } catch (error) {
      if (!["NotFoundError", "NotAllowedError"].includes(error.name)) throw error;
    }
  }

  if (saveAs && window === window.top && typeof window.showDirectoryPicker === "function") {
    let folder;
    try {
      if (remembered && await remembered.requestPermission({ mode: "readwrite" }) === "granted") {
        try {
          return await writeSubtitleToDirectory(remembered, blob, filename);
        } catch (error) {
          if (error.name !== "NotFoundError") throw error;
        }
      }
      folder = await window.showDirectoryPicker({ id: "youtubilingo-subtitle-export", mode: "readwrite" });
    } catch (error) {
      if (error.name === "AbortError") return false;
      throw error;
    }
    const savedName = await writeSubtitleToDirectory(folder, blob, filename);
    await exportDirectory(folder);
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel(directoryStore);
      channel.postMessage("folder-changed");
      channel.close();
    }
    return savedName;
  }

  if (saveAs && window !== window.top) {
    // The video page and embedded sidebar have different origins. Only the
    // extension's own top-level window can open its remembered file picker.
    const savePage = new URL("save-subtitle.html", window.location.href);
    const origin = window.location.origin;
    const popup = window.open(savePage.href, "_blank", "popup,width=480,height=230");
    if (!popup) throw new Error("浏览器阻止了另存窗口，请允许此页面打开弹窗");

    const transfer = event => {
      if (event.source !== popup || event.origin !== origin || event.data !== "subtitle-save-ready") return;
      clearTimeout(timeout);
      window.removeEventListener("message", transfer);
      popup.postMessage({ blob, filename, useLast }, origin);
    };
    window.addEventListener("message", transfer);
    const timeout = setTimeout(() => window.removeEventListener("message", transfer), 15000);
    return false;
  }
  if (saveAs) throw new Error("当前浏览器不支持字幕另存窗口");

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
