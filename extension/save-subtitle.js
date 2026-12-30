import { downloadSubtitle } from "./shared/subtitle-download.js";

const button = document.getElementById("save");
const status = document.getElementById("save-status");
const sender = window.opener;
if (sender) {
  window.addEventListener("message", receiveExport);
  sender.postMessage("subtitle-save-ready", location.origin);
} else status.textContent = "请从字幕面板重新打开另存窗口。";
function receiveExport(event) {
  if (event.source !== sender || event.origin !== location.origin) return;
  const { blob, filename, useLast } = event.data || {};
  if (!(blob instanceof Blob) || typeof filename !== "string") return;
  window.removeEventListener("message", receiveExport);
  document.getElementById("save-filename").textContent = filename;
  button.disabled = false;
  if (useLast) button.textContent = "继续保存到上次位置";
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = "";
    try {
      if (await downloadSubtitle(blob, filename, { saveAs: true, useLast })) window.close();
    } catch (error) {
      status.textContent = error.message || String(error);
    } finally {
      button.disabled = false;
    }
  };
}
