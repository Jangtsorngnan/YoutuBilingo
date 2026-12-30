export async function downloadSubtitle(blob, filename, { saveAs = false } = {}) {
  if (saveAs && window === window.top && typeof window.showSaveFilePicker === "function") {
    let handle;
    try {
      handle = await window.showSaveFilePicker({
        id: "youtubilingo-subtitle-export",
        suggestedName: filename
      });
    } catch (error) {
      if (error.name === "AbortError") return false;
      throw error;
    }
    const stream = await handle.createWritable();
    await stream.write(blob);
    await stream.close();
    return true;
  }

  // An embedded extension panel is cross-origin with the video page.
  // Chrome's download dialog can open directly from that panel.
  if (saveAs) {
    const api = globalThis.chrome;
    if (!api?.permissions?.request) throw new Error("当前浏览器无法打开另存为窗口");
    if (!await api.permissions.request({ permissions: ["downloads"] })) return false;
    const url = URL.createObjectURL(blob);
    try {
      await api.downloads.download({ url, filename, saveAs: true });
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    return true;
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
