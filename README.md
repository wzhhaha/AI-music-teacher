# AI教唱

学唱日语、韩语、英语和粤语歌的 Windows 软件。歌词原句、读音和翻译一起显示，难发的音附带拼音近似音和国际音标。

![学唱页](docs/learn.png)

## 能做什么

- **听歌**：搜索 Audius、Internet Archive 和 iTunes 试听；导入自己的音乐；选择音质；喜欢和收藏夹。
- **看懂**：自动匹配带时间轴的歌词，逐词标注罗马音、国际音标或粤拼；翻译可以存成多个版本，随时切换和修改。
- **学唱**：单句循环、变速不变调、点词看意思和口型、生词本、学习进度。
- **跟随播放**：歌在网易云音乐等播放器里放，这里同步显示歌词、读音和翻译。
- **AI 接口**：DeepSeek、通义千问、智谱 GLM、OpenAI、Gemini、Claude，或任何兼容 OpenAI 的地址。Key 由你在设置里填写，用系统加密保存在本机。不填 Key 时使用免费机器翻译。
- **四套主题**：苹果、QQ、英雄联盟、原神。

跟唱纠正、用自己的声音试唱、手机版还在开发，见[方案](方案.md)。

## 自己运行或打包

需要 Node.js 24 或更新的版本。

```
npm install
npm start        # 直接运行
npm run dist     # 生成安装包，放在 release 文件夹
```

## 说明

- 本软件不下载、不解密受保护的音乐。下载按钮只对作者允许下载的歌曲显示。
- `public/bg` 里的壁纸版权属于各自的原作者；英雄联盟和原神的角色与商标属于 Riot Games 和米哈游。本项目与这些公司没有关系。壁纸来源编号见[方案](方案.md)第 4 节，作者如有要求会移除。
- 歌词来自 [LRCLIB](https://lrclib.net)，免费翻译来自 [MyMemory](https://mymemory.translated.net)。
- 日语分词使用 kuromoji 和 IPADIC 词典（授权见 [NOTICE](public/dict/NOTICE.md)），英语读音使用 CMU 发音词典，粤语读音使用 to-jyutping。
