<p align="center">
  <img src="extension/icons/icon128.png" width="88" height="88" alt="">
</p>

<h1 align="center">YoutuBilingo</h1>

<p align="center">
  在 YouTube 和哔哩哔哩看双语字幕，搭配 Word Hint 随手查词。
</p>

<p align="center">
  <a href="https://github.com/Jangtsorngnan/YoutuBilingo/archive/refs/heads/main.zip"><strong>下载源码</strong></a>
  &nbsp; · &nbsp; <a href="#安装">安装</a>
  &nbsp; · &nbsp; <a href="#使用">使用</a>
  &nbsp; · &nbsp; <a href="#平台支持">平台支持</a>
</p>

## 安装

1. 解压源码，安装 [Node.js](https://nodejs.org/zh-cn)。
2. 在项目根目录打开终端，运行 `node scripts/build-player.mjs`。
3. 打开 `chrome://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」。

两款扩展可独立安装。双语字幕选 `extension`，划词查词选 `word-hint`。

## 使用

### <img src="extension/icons/icon48.png" width="26" align="middle" alt=""> YoutuBilingo · 双语字幕

- **字幕**　选择视频字幕轨，或导入 SRT、VTT、JSON3 文件。
- **处理**　选好批次，直接翻译或先修复再翻译。支持网页 AI、API，也可手动复制提示词并导入回复。
- **导出**　对照视频校对译文，调整双语顺序、字体和位置。要保留样式，选 ASS 格式。

### <img src="word-hint/icons/icon48.png" width="26" align="middle" alt=""> Word Hint · 划词查词

选好查词服务，指向单词或划选文字。与 YoutuBilingo 配对后，画面字幕和侧栏也能查词。

<kbd>Alt</kbd> 结合原句查词　 · 　双按 <kbd>Alt</kbd> 翻译选文　 · 　双按 <kbd>Ctrl</kbd> 朗读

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
  <a href="https://github.com/Jangtsorngnan"><img src="https://github.com/Jangtsorngnan.png?size=48" width="48" height="48" align="middle" alt=""> Jangtsorngnan</a>&nbsp; &nbsp; &nbsp; <img src="docs/along.png" width="48" height="52" align="middle" alt=""> ChatGPT 阿龙
</p>
