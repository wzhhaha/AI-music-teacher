# AI-SING

学唱日语、韩语、英语和粤语歌的软件，有 Windows 版和安卓版。歌词原句、读音和翻译一起显示，难发的音附带拼音近似音和国际音标。

![学唱页](docs/learn.png)

## 能做什么

- **听歌**：搜索 Audius、Internet Archive 和 iTunes 试听；导入自己的音乐；选择音质；喜欢和收藏夹。
- **看懂**：自动匹配带时间轴的歌词，逐词标注罗马音、国际音标或粤拼；翻译可以存成多个版本，随时切换和修改。
- **学唱**：单句循环、变速不变调、点词查离线词典（自动还原成原形）、看口型、单独听一个音、生词本、学习进度。原唱默认打开，随时可以关掉只听伴奏。
- **听一个词怎么读、怎么唱**：单词卡上有本地读、本地唱、AI 读、AI 唱四个按钮。唱是把读出来的声音照着这首歌的旋律调，在本机完成。
- **跟唱纠正**：录一句，在这台电脑上听写（录音不发出去），或者交给你选的语音接口，逐词标出读对、读错和漏掉的地方，再由 AI 讲怎么改。
- **找到合适的调**：测音域，再分析原唱或者跟着歌试唱一段，得到升降调建议；播放时升降调不变速。
- **安卓版**：自动扫描手机里的歌，后台播放，通知栏、锁屏和耳机按键都能控制。
- **手机和电脑同步**：连着同一个 Wi-Fi，扫一次码配对。喜欢、收藏夹、歌词、译文、生词和进度自动同步，歌曲文件自己挑着传。不经过任何网站，API Key 和录音不同步。
- **桌面歌词和迷你播放器**（Windows）：逐字变色、可锁定、拖边沿放大缩小；还有托盘菜单和任务栏按钮。
- **跟随播放**（Windows）：歌在网易云音乐等播放器里放，这里同步显示歌词、读音和翻译。
- **AI 接口**：DeepSeek、通义千问、智谱 GLM、OpenAI、Gemini、Claude，或任何兼容 OpenAI 的地址。Key 由你在设置里填写，用系统加密保存在本机。不填 Key 时使用免费机器翻译。
- **本机模型都是可选的**：听写（163 MB，电脑和手机都能用）和人声分离（49 MB，仅电脑）不在安装包里，在设置里决定要不要下载、用不用。闲置 1 分钟自动释放内存。
- **字体大小**：音标、原文、译文分别调。
- **四套主题**：苹果、QQ、英雄联盟、原神。

用自己的声音试唱还在开发，见[方案](方案.md)。

## 自己运行或打包

需要 Node.js 24 或更新的版本。

```
npm install
npm start        # 直接运行
npm run dist     # 生成 Windows 安装包，放在 release 文件夹
npm run apk      # 生成测试用的安卓版，需要装好 Android Studio
```

Windows 安装包可以选安装位置和桌面快捷方式。覆盖安装会保留音乐库、收藏、译文和设置。

安卓正式版用 `npm run apk -- release` 生成，要先准备自己的签名：把钥匙文件放在 `android` 文件夹，再写一个 `android/key.properties`，内容是 `file=`、`alias=`、`password=` 三行。这两个文件不会进 git，请另外备份，丢了就不能再给装好的软件更新。安卓版需要 Android 8 以上的 64 位手机（2017 年以后的基本都是）。

## 说明

- 本软件不下载、不解密受保护的音乐。下载按钮只对作者允许下载的歌曲显示。
- `public/bg` 里的壁纸版权属于各自的原作者；英雄联盟和原神的角色与商标属于 Riot Games 和米哈游。本项目与这些公司没有关系。壁纸来源编号见[方案](方案.md)第 4 节。
- 歌词来自 [LRCLIB](https://lrclib.net)，免费翻译来自 [MyMemory](https://mymemory.translated.net)。
- 日语分词使用 kuromoji 和 IPADIC 词典，英语读音使用 CMU 发音词典，粤语读音使用 to-jyutping。
- 本机模型用 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（Apache-2.0）运行；听写模型是 FunAudioLLM 的 [SenseVoice Small](https://github.com/FunAudioLLM/SenseVoice)（FunASR 模型许可），人声分离模型是 Deezer 的 [Spleeter](https://github.com/deezer/spleeter)（MIT）。
- 离线词典经过精简和改写：日语来自 [@langle/ja-zh](https://www.npmjs.com/package/@langle/ja-zh)（CC BY-SA 4.0），韩语来自韩国国立国语院[韩国语基础词典](https://krdict.korean.go.kr)（CC BY-SA 2.0 KR），英语来自 [ECDICT](https://github.com/skywind3000/ECDICT)（MIT），粤语词表是自己整理的。完整授权见 [NOTICE](public/dict/NOTICE.md)。
