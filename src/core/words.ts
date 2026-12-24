// 歌词里的词、注音和难音说明。注音模块、示例歌曲和界面共用。

export type Lang = 'ja' | 'ko' | 'en' | 'yue' | 'und' // und = 还不知道是什么语言

export interface Word {
  t: string // 原文
  r: string // 注音；空字符串 = 没查到
  m: string // 中文意思；空字符串 = 还不知道
  p?: string // 词性
  k?: string // 假名 / 韩语实际发音
  h?: string[] // 难音（HARD 的 key）
  n?: string // 语法或用法说明
  l?: Lang // 和整首歌语言不同时才有，例如日文歌里的英文
  mark?: true // 标点：照原样显示，不能点
  fix?: 'ai' | 'me' // 读音被谁改过
}
export interface Line {
  words: (Word | null)[] // null = 句中停顿
  zh: string // AI 译文示例
  mt: string // 机器翻译示例
}
export interface Hard {
  s: string
  ipa: string
  py: string
  tip: string
}

export const LANG_NAME: Record<Lang, string> = { ja: '日语', ko: '韩语', en: '英语', yue: '粤语', und: '' }
export const LANG_TAG: Record<Lang, string> = { ja: 'ja', ko: 'ko', en: 'en', yue: 'zh-HK', und: '' }
export const READING_NAME: Record<Lang, string> = { ja: '罗马音', ko: '罗马音', en: '音标', yue: '粤拼', und: '注音' }

export const HARD: Record<string, Hard> = {
  tsu: { s: 'つ tsu', ipa: '[tsɯ]', py: '介于 ci 和 cu 之间', tip: '先发“次”的开头，嘴唇保持扁平，不要像“醋”那样撮圆。' },
  zu: { s: 'ず zu', ipa: '[zɯ]', py: '像 zi，声带要振动', tip: '嘴唇放松不撮圆，喉咙能摸到振动。' },
  jr: { s: 'ら行 r', ipa: '[ɾ]', py: '介于 l 和 d 之间', tip: '舌尖在上齿龈轻弹一下就离开。不卷舌，也不拖长成 l。' },
  wa: { s: 'は 读 wa', ipa: '[wa]', py: 'ua（哇）', tip: '“は”作助词时读 wa，不读 ha。' },
  he: { s: 'へ 读 e', ipa: '[e]', py: 'ê（欸，短）', tip: '“へ”表示方向时读 e，不读 he。' },
  wo: { s: 'を 读 o', ipa: '[o]', py: 'o（喔）', tip: '“を”作助词时和“お”同音。' },
  soku: { s: 'っ 促音', ipa: '[tː]', py: '停一拍，再发 t', tip: '先用舌尖堵住气流，停足一拍，再放开发后面的音。' },
  long: { s: 'ō 长音', ipa: '[oː]', py: 'o 拖长一倍', tip: '长音占两拍，唱短了会变成另一个词。' },
  shi: { s: 'し shi', ipa: '[ɕi]', py: 'xi（西）', tip: '接近“西”，嘴角向两边拉开，不是英语的 she。' },
  eo: { s: '어 eo', ipa: '[ʌ]', py: '介于 o 和 e 之间', tip: '嘴巴张开但不撮圆，比“哦”更扁、更靠后。' },
  eu: { s: '으 eu', ipa: '[ɯ]', py: '像“思”的韵母', tip: '牙齿轻合，嘴角向两边拉，嘴唇不要变圆。' },
  stop: { s: '收音 t', ipa: '[t̚]', py: '堵住，不读出 t', tip: '舌尖顶住上齿龈后停住，不要送气。' },
  link: { s: '连音', ipa: '[보미]', py: '收音挪到下一个音节', tip: '收音后面接元音时，移过去一起读：봄이 读作 보미。' },
  nasal: { s: '鼻音化', ipa: '[n]', py: 't 变成 n', tip: '收音 ㅆ 遇到 ㄴ 会变成鼻音：있나요 读作 인나요。' },
  tense: { s: 'ㄲ 紧音', ipa: '[k͈]', py: '像“嘎”，喉咙收紧', tip: '不送气，声门先憋一下再发出来。' },
  pal: { s: '같이 读 gachi', ipa: '[tɕʰi]', py: 'qi（七）', tip: 'ㅌ 遇到 이 时读成 치。' },
  asp: { s: 'ㅎ 送气', ipa: '[kʰ / tʰ]', py: 'g 变 k，d 变 t', tip: 'ㅎ 和相邻的辅音合成送气音：닿고 读作 다코。' },
  th: { s: 'th（清音）', ipa: '/θ/', py: '没有对应音，别读成 s', tip: '舌尖轻放在上下齿之间吹气，声带不振动。' },
  dh: { s: 'th（浊音）', ipa: '/ð/', py: '没有对应音，别读成 z 或 d', tip: '舌尖放在上下齿之间，声带振动。' },
  v: { s: 'v', ipa: '/v/', py: '别读成 w', tip: '上齿轻碰下唇，让气流摩擦出声。' },
  er: { s: 'r', ipa: '/r/', py: '比拼音 r 更圆唇', tip: '舌尖向后卷起但不碰上颚，嘴唇略圆。' },
  ae: { s: 'a', ipa: '/æ/', py: '介于 ai 和 a 之间', tip: '嘴角向两边拉，下巴往下张大。' },
  el: { s: '词尾 l', ipa: '/l/', py: '别读成 ou', tip: '舌尖抵住上齿龈再收音。' },
  ent: { s: '入声 -t -k', ipa: '[t̚ k̚]', py: '短促收住，不读出来', tip: '摆好 t 或 k 的口型马上停住，不送气。' },
  ng: { s: 'ng 开头', ipa: '[ŋ]', py: '“昂”的鼻音放到前面', tip: '先发“昂”结尾的鼻音，再接后面的元音。' },
  eoi: { s: 'eoi', ipa: '[ɵy]', py: '圆唇的 ei，滑向 ü', tip: '嘴唇先略圆，再滑向“鱼”的音。' },
  yu: { s: 'yu', ipa: '[yː]', py: 'ü（鱼）', tip: '和拼音 ü 相同，不是 u。' },
  n: { s: 'ん 拨音', ipa: '[n / m / ŋ]', py: '鼻音，跟着后面的音变', tip: '独立占一拍。在 p、b、m 前读 m，在 k、g 前读 ng，其他时候接近 n。' },
  fu: { s: 'ふ fu', ipa: '[ɸɯ]', py: '介于 fu 和 hu 之间', tip: '双唇靠近吹气，像吹蜡烛，上齿不要碰到下唇。' },
  chi: { s: 'ち chi', ipa: '[tɕi]', py: '介于 ji 和 qi 之间', tip: '舌面贴住上颚再放开，送气比“七”轻。' },
  yoon: { s: '拗音', ipa: '[kʲa]', py: '两个假名读成一拍', tip: '小写的 ゃゅょ 和前面的假名连成一个音，不要拆成两拍。' },
  stopk: { s: '收音 k', ipa: '[k̚]', py: '堵住，不读出 k', tip: '舌根顶住软腭后停住，不要送气。' },
  stopp: { s: '收音 p', ipa: '[p̚]', py: '闭嘴，不读出 p', tip: '双唇闭上后停住，不要送气。' },
  fort: { s: '紧音化', ipa: '[k͈ t͈ p͈]', py: '后面的音变紧，不送气', tip: '收音后面的 ㄱㄷㅂㅅㅈ 会读成 ㄲㄸㅃㅆㅉ：학교 读作 학꾜。' },
  liquid: { s: '流音化', ipa: '[ll]', py: 'n 变成 l', tip: 'ㄴ 和 ㄹ 相遇时都读 ㄹ：설날 读作 설랄。' },
  palat: { s: '腭化', ipa: '[dʑi / tɕʰi]', py: '读成 ji 或 qi', tip: '收音 ㄷ、ㅌ 遇到 이 时读成 지、치：굳이 读作 구지。' },
  ui: { s: '의 ui', ipa: '[ɰi]', py: '先 eu 再 i，快速连读', tip: '词首读 ui；不在词首时常读 i；表示“的”时常读 e。' },
  rl: { s: 'ㄹ r/l', ipa: '[ɾ / l]', py: '开头像轻弹的 r，收尾像 l', tip: '在元音前舌尖轻弹一下；作收音时舌尖顶住上齿龈不放。' },
  ih: { s: '短 i', ipa: '/ɪ/', py: '介于 yi 和 ê 之间', tip: '比“衣”更松、更短，嘴角不用拉开。' },
  z: { s: 'z', ipa: '/z/', py: '别读成“资”', tip: '和 s 的口型相同，声带要振动，不要先堵住气流。' },
  join: { s: '连读', ipa: '‿', py: '词尾辅音接到下个词', tip: '前一个词以辅音结尾、后一个词以元音开头时连起来唱。' },
  oe: { s: 'oe', ipa: '[œː]', py: '圆唇的“诶”', tip: '先发“诶”，舌头不动，再把嘴唇收圆。' },
  mm: { s: '收音 -m', ipa: '[m]', py: '闭上嘴收尾', tip: '唱完元音后双唇闭上，不要读成 -n。' },
  entp: { s: '入声 -p', ipa: '[p̚]', py: '闭嘴收住，不读出来', tip: '唱完元音后双唇马上闭上，不送气。' },
  ah: { s: '短 a', ipa: '[ɐ]', py: '比“啊”短、嘴张得小', tip: '粤语分长短 a：短 a 口型小、时间短，例如“心”sam1。' },
}
