// 划词提示 · 弹窗：快捷入口
document.getElementById("open-reader").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("reader.html") }));
document.getElementById("open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.getElementById("open-vocabulary").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("vocabulary.html") }));
