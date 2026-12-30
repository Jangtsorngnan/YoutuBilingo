export async function downloadSubtitle(blob, filename, { saveAs = false } = {}) {
  if (saveAs && window === window.top && typeof window.showSaveFilePicker === "function") {
    let handle;
    try {
      handle = await window.showSaveFilePicker({
        id: "youtubilingo-subtitle-export",
        suggestedName: filename,
        types: [{
          description: "字幕导出",
          accept: { [blob.type.split(";")[0] || "application/octet-stream"]: [filename.slice(filename.lastIndexOf("."))] }
        }]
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
      popup.postMessage({ blob, filename }, origin);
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
