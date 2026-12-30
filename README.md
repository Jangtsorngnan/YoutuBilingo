<p align="center">
  <img src="extension/icons/icon128.png" width="88" height="88" alt="">
</p>

<h1 align="center">YoutuBilingo</h1>

<p align="center">
  看 YouTube 时直接读原字幕、对照双语、逐词跟读。字幕可编辑，也能下载留存。
</p>

<p align="center">
  <a href="https://github.com/Jangtsorngnan/YoutuBilingo/archive/refs/heads/main.zip"><strong>下载源码</strong></a>
  &nbsp; · &nbsp; <a href="#安装">安装</a>
  &nbsp; · &nbsp; <a href="#使用">使用</a>
  &nbsp; · &nbsp; <a href="#平台支持">平台支持</a>
</p>

**YouTube · B 站 · Kick · 本地视频**

可用的原字幕可以直接读、编辑和导出。想看双语时，粘贴已有译文，或接入网页 AI 和自己的 API 分批翻译。

Open-source Chrome extension for bilingual video subtitles, word-by-word highlighting, and subtitle export.

## 安装

1. 解压源码，安装 [Node.js](https://nodejs.org/zh-cn)。
2. 在项目根目录打开终端，运行 `node scripts/build-player.mjs`。
3. 打开 `chrome://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」。

两款扩展可独立安装。双语字幕选 `extension`，划词查词选 `word-hint`。

## 使用

### <img src="docs/extension-heading.svg" width="22" height="22" alt="">&nbsp; YoutuBilingo · 双语字幕

装好扩展，打开 YouTube 视频，侧栏会自动读取可用字幕。没有字幕的视频，可以导入 SRT、VTT 或 JSON3。

- **翻译**　在「处理」里手动编辑，或复制提示词、粘贴译文。也可以接入网页 AI 或自己的 API，把字幕交给 AI 分批翻译。
- **对照**　边看边校对，随时调整双语顺序、字体和位置。
- **下载**　导出 SRT、VTT、ASS、TXT 等格式，或点「下载另存为」选择文件夹。想保留显示样式就选 ASS。

### <img src="docs/word-hint-heading.svg" width="22" height="22" alt="">&nbsp; Word Hint · 划词查词

- **查词**　选好查词服务，指向单词或划选文字。
- **配对**　连接 YoutuBilingo 后，可在画面字幕和侧栏查词。
- **按键**　<kbd>Alt</kbd> 结合原句查词，双按 <kbd>Alt</kbd> 翻译选文，双按 <kbd>Ctrl</kbd> 朗读。

## 平台支持

| 平台 | 字幕来源 |
| --- | --- |
| **YouTube** | 视频自带字幕、自动字幕，支持长句重新断句 |
| **哔哩哔哩** | 视频已有字幕，多分 P 视频读取当前分 P |
| Kick | 直播读取已加载的字幕，回放可从头读取官方 CC 并自动断句 |
| 本地视频 | 在字幕工作台导入视频和字幕文件 |

<details>
<summary>开发与验证</summary>

[待办与验收](TODO.md) · [完成记录](DONE.md) · [开发约定](AGENTS.md)

- 日常快检　`node scripts/verify.mjs --quick`
- 全量回归　`node scripts/verify.mjs`

</details>

---

<p align="center">
  <a href="https://github.com/Jangtsorngnan"><img src="docs/owner-profile.svg" width="136" alt="Jangtsorngnan"></a>
  <img src="docs/along-profile.svg" width="136" alt="ChatGPT 阿龙">
</p>
