document.getElementById("extension-version").textContent = chrome.runtime.getManifest().version;
document.getElementById("local").onclick = async () => { await chrome.tabs.create({url:chrome.runtime.getURL("player.html")}); window.close(); };
document.getElementById("settings").onclick = async () => { await chrome.runtime.openOptionsPage(); window.close(); };
