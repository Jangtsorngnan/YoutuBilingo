# YoutuBilingo · 双语字幕与划词查词

YoutuBilingo 主要用于 **YouTube 和哔哩哔哩（B 站）** 的双语字幕翻译，也兼容 Kick 和本地视频。搭配 Word Hint，可直接在画面字幕和字幕列表中查词。

| 扩展 | 用途 | 安装目录 |
| --- | --- | --- |
| YoutuBilingo | 读取、翻译、编辑和导出字幕 | `extension` |
| Word Hint | 结合上下文查词、翻译选中文本、朗读和收藏生词 | `word-hint` |

## 字幕兼容范围

| 平台 | 支持内容 |
| --- | --- |
| YouTube | 读取视频自带字幕和自动生成的字幕，支持对长段字幕重新断句 |
| 哔哩哔哩 | 读取视频已有的字幕轨，多分 P 视频按当前分 P 读取 |
| Kick | 直播可读取播放器已加载的字幕，回放可从头读取已发布的官方 CC 并自动断句 |
| 本地视频 | 在字幕工作台打开视频，导入 SRT、VTT 或 JSON3 字幕 |

## 安装

1. 下载并解压源码，安装 [Node.js](https://nodejs.org/zh-cn)。
2. 在项目根目录运行 `node scripts/build-player.mjs`。
3. 打开 `chrome://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」，分别选择需要的安装目录。

## 翻译字幕

1. **读取**　打开 YouTube 或 B 站视频，在插件面板选择「字幕来源」。视频没有字幕时，可自行导入字幕文件。
2. **翻译**　在「处理」里选择「直接翻译」或「修复后翻译」，再选批次。用网页 AI 或 API 可直接提交，手动模式则复制提示词，发给 AI 后导入回复。
3. **校对与导出**　对照视频修改译文，调整双语顺序、字体和位置。需要保留样式时导出 ASS 字幕。

## 查词与朗读

在 Word Hint 设置中选择查词服务，指向单词或选中文字后使用快捷键。

| 快捷键 | 功能 |
| --- | --- |
| 单按 Alt | 结合原句解释单词或短语 |
| 双按 Alt | 翻译选中的内容 |
| 双按 Ctrl | 朗读 |

## 贡献者

| 贡献者 | 分工 |
| --- | --- |
| <img src="https://github.com/Jangtsorngnan.png?size=48" width="48" height="48" alt=""> [Next_atmosphere](https://github.com/Jangtsorngnan) | 项目作者 · 产品设计与实机验收 |
| <img src="docs/along.png" width="48" height="52" alt="阿龙"> ChatGPT 阿龙 | AI 助手 · 需求整理、开发协作与测试 |

## 项目进度

- [待办与待验证](TODO.md)
- [已验收归档](DONE.md)

## 开发验证

- 日常快检：`node scripts/verify.mjs --quick`。覆盖 YouTube 核心流程与 B 站默认入口。
- 推送前全量：`node scripts/verify.mjs`。覆盖主扩展和 Word Hint。
