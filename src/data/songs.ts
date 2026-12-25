// 样稿用的示例歌曲。歌词全部为本项目自编，音频由 lib/synth.ts 合成。

import type { LyricLine } from '../core/lyrics'
import type { Song, SongSource } from '../core/song'
import { timeLines } from '../lib/timing'
import type { Lang, Line, Word } from '../core/words'

export * from '../core/words'
export type Source = SongSource
export interface Track {
  id: string
  title: string
  zh: string
  artist: string
  lang: Lang
  source: Source
  bpm: number
  root: number // 主音（MIDI）
  seed: number
  cover: string // 封面图案
  colors: [string, string, string]
  accent: [string, string] // 浅色 / 深色界面下的强调色
  lines: Line[]
  qualities: { id: string; name: string; note: string }[]
  real?: Song // 真实歌曲；示例歌曲没有这一项
  sync?: { times: LyricLine[]; offset: number; timed: boolean } // 真实歌曲的时间轴
}

export const SOURCE_NAME: Record<Source, string> = {
  archive: 'Internet Archive',
  audius: 'Audius',
  import: '本地导入',
  preview: '仅 30 秒试听',
  follow: '跟随播放',
  netease: '网易云音乐',
  qqmusic: 'QQ 音乐',
}

type Extra = Partial<Pick<Word, 'p' | 'k' | 'h' | 'n'>>
const w = (t: string, r: string, m: string, x: Extra = {}): Word => ({ t, r, m, ...x })
const l = (zh: string, mt: string, ...words: (Word | null)[]): Line => ({ zh, mt, words })

// 反复出现的日语助词
const no = w('の', 'no', '的', { p: '助词', k: 'の' })
const ga = w('が', 'ga', '表示主语', { p: '助词', k: 'が' })
const ni = w('に', 'ni', '在……；表示位置或状态', { p: '助词', k: 'に' })
const o = w('を', 'o', '表示宾语', { p: '助词', k: 'お', h: ['wo'] })
const wa = w('は', 'wa', '表示主题', { p: '助词', k: 'わ', h: ['wa'], n: '写作“は”，作助词时读 wa。' })

const JA: Line[] = [
  l('雨停了，就写一封信吧', '如果雨停了，写信吧',
    w('雨', 'ame', '雨', { p: '名词', k: 'あめ' }), ga,
    w('やんだら', 'yandara', '停了的话', { p: '动词 · 假设', k: 'やんだら', h: ['jr'], n: '原形是“やむ”（停止）。“～たら”表示“如果……就”。' }), null,
    w('手紙', 'tegami', '信', { p: '名词', k: 'てがみ', n: '汉字和中文相同，但意思是“信”，不是“手纸”。' }), o,
    w('書こう', 'kakō', '写吧', { p: '动词 · 意向', k: 'かこう', h: ['long'], n: '原形“書く”。意向形表示“……吧”。' })),
  l('写下你还不知道的，这座城的气息', '你不知道的城市的气味',
    w('君', 'kimi', '你', { p: '代词', k: 'きみ' }), no,
    w('知らない', 'shiranai', '不知道', { p: '动词 · 否定', k: 'しらない', h: ['shi', 'jr'], n: '原形“知る”，否定形修饰后面的“街”。' }), null,
    w('街', 'machi', '街道、城市', { p: '名词', k: 'まち' }), no,
    w('におい', 'nioi', '气味、气息', { p: '名词', k: 'におい' }), o),
  l('水洼里，天空在轻轻摇晃', '天空在水坑里摇晃着',
    w('水たまり', 'mizutamari', '水洼', { p: '名词', k: 'みずたまり', h: ['zu', 'jr'] }), ni, wa, null,
    w('空', 'sora', '天空', { p: '名词', k: 'そら', h: ['jr'] }), ga,
    w('揺れてる', 'yureteru', '正在摇晃', { p: '动词 · 进行', k: 'ゆれてる', h: ['jr'], n: '“揺れている”的口语缩略，省去了“い”。' })),
  l('一直没能说出口，只是笑着', '一直不能说，笑着呢',
    w('ずっと', 'zutto', '一直', { p: '副词', k: 'ずっと', h: ['zu', 'soku'] }),
    w('言えず', 'iezu', '说不出口', { p: '动词 · 否定', k: 'いえず', h: ['zu'], n: '“言える”的否定“～ず”，比“～ない”更书面。' }), ni, null,
    w('笑って', 'waratte', '笑着', { p: '动词 · て形', k: 'わらって', h: ['jr', 'soku'] }),
    w('いた', 'ita', '（当时）一直在', { p: '助动词', k: 'いた' }),
    w('ね', 'ne', '呢（寻求共鸣）', { p: '语气词', k: 'ね' })),
  l('当微凉的风，拂过脸颊', '如果冷风抚摸了脸颊',
    w('つめたい', 'tsumetai', '凉的、冷的', { p: '形容词', k: 'つめたい', h: ['tsu'] }),
    w('風', 'kaze', '风', { p: '名词', k: 'かぜ' }), ga, null,
    w('頬', 'hoho', '脸颊', { p: '名词', k: 'ほほ', n: '也可以读作“ほお”。' }), o,
    w('なでたら', 'nadetara', '轻抚的话', { p: '动词 · 假设', k: 'なでたら', h: ['jr'] })),
  l('就轻轻推开，心里的那扇门', '悄悄打开胸口的门',
    w('胸', 'mune', '胸口、心里', { p: '名词', k: 'むね' }), no,
    w('とびら', 'tobira', '门扉', { p: '名词', k: 'とびら', h: ['jr'] }), o, null,
    w('そっと', 'sotto', '轻轻地', { p: '副词', k: 'そっと', h: ['soku'] }),
    w('ひらいて', 'hiraite', '打开', { p: '动词 · て形', k: 'ひらいて', h: ['jr'] })),
  l('一定会传到的，这歌声', '一定会到达哦，这个歌声',
    w('きっと', 'kitto', '一定', { p: '副词', k: 'きっと', h: ['soku'] }),
    w('届く', 'todoku', '传到、送达', { p: '动词', k: 'とどく' }),
    w('よ', 'yo', '哦（加强语气）', { p: '语气词', k: 'よ' }), null,
    w('この', 'kono', '这', { p: '连体词', k: 'この' }),
    w('歌声', 'utagoe', '歌声', { p: '名词', k: 'うたごえ', n: '“声”单独读 koe，在这里浊化为 goe。' }), wa),
  l('飞向雨过天晴，彩虹的那一边', '到雨后彩虹的对面',
    w('雨上がり', 'ameagari', '雨过天晴', { p: '名词', k: 'あめあがり', h: ['jr'] }), no, null,
    w('虹', 'niji', '彩虹', { p: '名词', k: 'にじ' }), no,
    w('むこう', 'mukō', '对面、那一边', { p: '名词', k: 'むこう', h: ['long'] }),
    w('へ', 'e', '向……', { p: '助词', k: 'え', h: ['he'] })),
]

const KO: Line[] = [
  l('推开窗，春天就来了', '打开窗户春天就来',
    w('창문을', 'changmuneul', '把窗户', { p: '名词 + 助词', k: '창무늘', h: ['link', 'eu'] }),
    w('열면', 'yeolmyeon', '打开的话', { p: '动词 · 假设', k: '열면', h: ['eo'], n: '原形“열다”。“～면”表示“如果……”。' }), null,
    w('봄이', 'bomi', '春天', { p: '名词 + 助词', k: '보미', h: ['link'] }),
    w('와요', 'wayo', '来', { p: '动词 · 敬语', k: '와요' })),
  l('花瓣，慢慢落下来', '花瓣慢慢坐下来',
    w('꽃잎이', 'kkonnipi', '花瓣', { p: '名词 + 助词', k: '꼰니피', h: ['tense', 'link'] }),
    w('천천히', 'cheoncheonhi', '慢慢地', { p: '副词', k: '천천히', h: ['eo'] }), null,
    w('내려앉아', 'naeryeoanja', '落下、停落', { p: '动词', k: '내려안자', h: ['eo', 'link'] })),
  l('落在曾一起走过的，那条小巷', '在一起走过的那个胡同里',
    w('같이', 'gachi', '一起', { p: '副词', k: '가치', h: ['pal'] }),
    w('걷던', 'geotdeon', '（曾经）走的', { p: '动词 · 回想', k: '걷떤', h: ['eo', 'stop'], n: '“～던”用来回忆过去常做的事。' }), null,
    w('그', 'geu', '那', { p: '冠词', k: '그', h: ['eu'] }),
    w('골목길에', 'golmokgire', '在小巷里', { p: '名词 + 助词', k: '골목끼레', h: ['link'] })),
  l('阳光，正在微笑', '阳光在笑',
    w('햇살이', 'haetsari', '阳光', { p: '名词 + 助词', k: '해싸리', h: ['stop', 'link'] }), null,
    w('웃고', 'utgo', '笑着', { p: '动词', k: '욷꼬', h: ['stop'] }),
    w('있었어요', 'isseosseoyo', '（当时）正在', { p: '助动词 · 过去', k: '이써써요', h: ['eo', 'link'] })),
  l('没说出口的，小小心意', '没能说的小小的心',
    w('말하지', 'malhaji', '说', { p: '动词', k: '말하지' }),
    w('못한', 'motan', '没能……的', { p: '助动词', k: '모탄', h: ['asp'] }), null,
    w('작은', 'jageun', '小小的', { p: '形容词', k: '자근', h: ['link', 'eu'] }),
    w('마음', 'maeum', '心、心意', { p: '名词', k: '마음', h: ['eu'] })),
  l('就托这阵风，捎给你', '我会载在风上寄出',
    w('바람에', 'barame', '在风里', { p: '名词 + 助词', k: '바라메', h: ['link'] }),
    w('실어', 'sireo', '载着', { p: '动词', k: '시러', h: ['eo', 'link'] }), null,
    w('보낼게요', 'bonaelgeyo', '我会寄出', { p: '动词 · 约定', k: '보낼께요', n: '“～ㄹ게요”表示向对方许下的约定。' })),
  l('闭上眼，能听见吗', '闭上眼睛听得到吗',
    w('눈을', 'nuneul', '把眼睛', { p: '名词 + 助词', k: '누늘', h: ['link', 'eu'] }),
    w('감으면', 'gameumyeon', '闭上的话', { p: '动词 · 假设', k: '가므면', h: ['link', 'eo'] }), null,
    w('들리나요', 'deullinayo', '听得见吗', { p: '动词 · 疑问', k: '들리나요', h: ['eu'] })),
  l('我的歌，传到你那里了吗', '我的歌在触碰吗',
    w('내', 'nae', '我的', { p: '代词', k: '내' }),
    w('노래가', 'noraega', '歌', { p: '名词 + 助词', k: '노래가' }), null,
    w('닿고', 'dako', '触到、传到', { p: '动词', k: '다코', h: ['asp'] }),
    w('있나요', 'innayo', '正在……吗', { p: '助动词 · 疑问', k: '인나요', h: ['nasal'] })),
]

const the = w('the', 'ðə', '这、那（定冠词）', { p: '冠词', h: ['dh'] })
const EN: Line[] = [
  l('纸灯笼，漂在水面上', '水上的纸灯笼',
    w('Paper', 'ˈpeɪpər', '纸做的', { p: '名词' }), w('lanterns', 'ˈlæntərnz', '灯笼', { p: '名词 · 复数', h: ['ae'] }),
    w('on', 'ɑːn', '在……上', { p: '介词' }), the, w('water', 'ˈwɔːtər', '水面', { p: '名词' })),
  l('载着每一句，我没说出的话', '携带每一个我从未说过的词',
    w('Carry', 'ˈkæri', '载着、带着', { p: '动词', h: ['ae', 'er'] }), w('every', 'ˈevri', '每一个', { p: '限定词', h: ['v', 'er'] }),
    w('word', 'wɜːrd', '话、词', { p: '名词' }), w('I', 'aɪ', '我', { p: '代词' }),
    w('never', 'ˈnevər', '从未', { p: '副词', h: ['v'] }), w('said', 'sed', '说（过去式）', { p: '动词', n: '原形 say，said 读 /sed/，不读 /seɪd/。' })),
  l('穿过千万道，细小的涟漪', '通过一千个小波纹',
    w('Through', 'θruː', '穿过', { p: '介词', h: ['th', 'er'] }), the,
    w('thousand', 'ˈθaʊznd', '一千；许许多多', { p: '数词', h: ['th'] }), w('little', 'ˈlɪtl', '小小的', { p: '形容词', h: ['el'] }),
    w('ripples', 'ˈrɪplz', '涟漪', { p: '名词 · 复数', h: ['er', 'el'] })),
  l('它们闪着，金色与红色的光', '它们发着金色和红色的光',
    w('They', 'ðeɪ', '它们', { p: '代词', h: ['dh'] }), w('are', 'ɑːr', '正在', { p: '助动词' }),
    w('glowing', 'ˈɡloʊɪŋ', '发着光', { p: '动词 · 进行' }), w('gold', 'ɡoʊld', '金色', { p: '名词', h: ['el'] }),
    w('and', 'ænd', '和', { p: '连词', h: ['ae'] }), w('red', 'red', '红色', { p: '名词', h: ['er'] })),
  l('如果河流，找到了你的窗', '如果河找到你的窗户',
    w('If', 'ɪf', '如果', { p: '连词' }), the, w('river', 'ˈrɪvər', '河流', { p: '名词', h: ['er', 'v'] }),
    w('finds', 'faɪndz', '找到', { p: '动词 · 三单' }), w('your', 'jɔːr', '你的', { p: '代词' }), w('window', 'ˈwɪndoʊ', '窗', { p: '名词' })),
  l('就留一支蜡烛，慢慢地燃', '让蜡烛慢慢燃烧',
    w('Leave', 'liːv', '留下、让……保持', { p: '动词', h: ['v'] }), w('a', 'ə', '一（支）', { p: '冠词' }),
    w('candle', 'ˈkændl', '蜡烛', { p: '名词', h: ['ae', 'el'] }), w('burning', 'ˈbɜːrnɪŋ', '燃烧着', { p: '动词 · 进行' }),
    w('slow', 'sloʊ', '慢慢地', { p: '副词' })),
  l('我会循着，每一点微光', '我会跟随每一个闪光',
    w('I', 'aɪ', '我', { p: '代词' }), w('will', 'wɪl', '将会', { p: '助动词', h: ['el'] }), w('follow', 'ˈfɑːloʊ', '跟随', { p: '动词' }),
    w('every', 'ˈevri', '每一个', { p: '限定词', h: ['v', 'er'] }), w('shimmer', 'ˈʃɪmər', '微光', { p: '名词' })),
  l('一路走到，你去的地方', '一直到你去的地方',
    w('All', 'ɔːl', '全部', { p: '副词', h: ['el'] }), the, w('way', 'weɪ', '路', { p: '名词', n: 'all the way 是固定搭配，意思是“一路上、一直”。' }),
    w('to', 'tuː', '到', { p: '介词' }), w('where', 'wer', '……的地方', { p: '连词' }), w('you', 'juː', '你', { p: '代词' }), w('go', 'ɡoʊ', '去', { p: '动词' })),
]

const nei = w('你', 'nei5', '你', { p: '代词' })
const ngo = w('我', 'ngo5', '我', { p: '代词', h: ['ng'] })
const ge = w('嘅', 'ge3', '的', { p: '助词', n: '相当于普通话的“的”。' })
const zo = w('咗', 'zo2', '了（表示完成）', { p: '助词', n: '放在动词后面，相当于普通话的“了”。' })
const YUE: Line[] = [
  l('末班船，慢慢离开码头', '最后一班船慢慢离开码头',
    w('尾班船', 'mei5 baan1 syun4', '末班船', { p: '名词', h: ['yu'] }), w('慢慢', 'maan6 maan6', '慢慢', { p: '副词' }), null,
    w('離開', 'lei4 hoi1', '离开', { p: '动词' }), w('碼頭', 'maa5 tau4', '码头', { p: '名词' })),
  l('海风吹散了，我的烦忧', '海风吹散我的烦恼',
    w('海風', 'hoi2 fung1', '海风', { p: '名词' }), w('吹散', 'ceoi1 saan3', '吹散', { p: '动词', h: ['eoi'] }), zo, null,
    ngo, ge, w('煩憂', 'faan4 jau1', '烦忧', { p: '名词' })),
  l('你在对岸，等着谁', '你在对面等哪个',
    nei, w('喺', 'hai2', '在', { p: '介词', n: '相当于普通话的“在”。' }), w('對岸', 'deoi3 ngon6', '对岸', { p: '名词', h: ['eoi', 'ng'] }), null,
    w('等緊', 'dang2 gan2', '正在等', { p: '动词 · 进行', n: '“緊”放在动词后，表示正在进行。' }), w('邊個', 'bin1 go3', '谁', { p: '代词' })),
  l('灯火映着，你的眼眸', '灯火照着你的眼睛',
    w('燈火', 'dang1 fo2', '灯火', { p: '名词' }), w('映住', 'jing2 zyu6', '映着', { p: '动词', h: ['yu'], n: '“住”表示状态持续，相当于“着”。' }), null,
    nei, ge, w('眼眸', 'ngaan5 mau4', '眼眸', { p: '名词', h: ['ng'] })),
  l('一天又一天，就这样过去', '一天又一天这样过',
    w('一日', 'jat1 jat6', '一天', { p: '数量', h: ['ent'] }), w('又', 'jau6', '又', { p: '副词' }), w('一日', 'jat1 jat6', '一天', { p: '数量', h: ['ent'] }), null,
    w('咁樣', 'gam2 joeng2', '这样', { p: '代词' }), w('過', 'gwo3', '过', { p: '动词' })),
  l('我学会了，慢慢地走', '我学会了慢慢走',
    ngo, w('學識', 'hok6 sik1', '学会', { p: '动词', h: ['ent'] }), zo, null,
    w('慢慢', 'maan6 maan6', '慢慢', { p: '副词' }), w('行', 'haang4', '走', { p: '动词', n: '粤语的“行”是“走”，“走”反而是“跑、离开”。' })),
  l('如果月光，肯做证人', '如果月光愿意当证人',
    w('如果', 'jyu4 gwo2', '如果', { p: '连词', h: ['yu'] }), w('月光', 'jyut6 gwong1', '月光、月亮', { p: '名词', h: ['yu', 'ent'] }), null,
    w('肯', 'hang2', '愿意', { p: '助动词' }), w('做', 'zou6', '做', { p: '动词' }), w('證人', 'zing3 jan4', '证人', { p: '名词' })),
  l('今晚就跟你，说一声', '今天晚上就和你讲一声',
    w('今晚', 'gam1 maan5', '今晚', { p: '名词' }), w('就', 'zau6', '就', { p: '副词' }), w('同', 'tung4', '跟、和', { p: '介词' }), nei, null,
    w('講', 'gong2', '说', { p: '动词' }), w('一聲', 'jat1 seng1', '一声', { p: '数量', h: ['ent'] })),
]

const FULL = [
  { id: 'flac', name: '无损', note: 'FLAC · 约 1000 kbps' },
  { id: 'high', name: '高品质', note: 'MP3 · 320 kbps' },
  { id: 'std', name: '标准', note: 'MP3 · 128 kbps' },
]
const HIGH = FULL.slice(1)
const PREV = [{ id: 'prev', name: '试听', note: 'AAC · 30 秒' }]

export const TRACKS: Track[] = [
  { id: 'ja1', title: '雨上がりの手紙', zh: '雨后的信', artist: '雨町（示例）', lang: 'ja', source: 'archive', bpm: 80, root: 60, seed: 11, cover: 'rain', colors: ['#16305c', '#3f7fb8', '#f2b6a0'], accent: ['#1f6fb5', '#8fc7f5'], lines: JA, qualities: FULL },
  { id: 'ko1', title: '봄의 창문', zh: '春天的窗', artist: '봄결（示例）', lang: 'ko', source: 'archive', bpm: 88, root: 62, seed: 23, cover: 'window', colors: ['#f7b3c6', '#ffe3cf', '#7fae8a'], accent: ['#c93a6b', '#ffa9c4'], lines: KO, qualities: FULL },
  { id: 'en1', title: 'Paper Lanterns', zh: '纸灯笼', artist: 'River Room（示例）', lang: 'en', source: 'audius', bpm: 76, root: 57, seed: 37, cover: 'lantern', colors: ['#2a1436', '#b4442f', '#ffc56b'], accent: ['#b5471f', '#ffbf74'], lines: EN, qualities: HIGH },
  { id: 'yue1', title: '尾班船', zh: '末班船', artist: '避風灣（示例）', lang: 'yue', source: 'import', bpm: 72, root: 59, seed: 41, cover: 'ferry', colors: ['#0d3b46', '#2f8f86', '#f4e0a8'], accent: ['#0f7a70', '#86dccb'], lines: YUE, qualities: FULL },
  { id: 'ja2', title: '砂時計', zh: '沙漏', artist: '夜店通り（示例）', lang: 'ja', source: 'audius', bpm: 96, root: 64, seed: 53, cover: 'sand', colors: ['#3a2a4d', '#c98a5e', '#ffe2b0'], accent: ['#a85a22', '#ffc890'], lines: [], qualities: HIGH },
  { id: 'en2', title: 'Midnight Tram', zh: '午夜电车', artist: 'Low Signal（示例）', lang: 'en', source: 'preview', bpm: 104, root: 55, seed: 67, cover: 'tram', colors: ['#0c1030', '#4b3fc4', '#ff6fa8'], accent: ['#5140cf', '#b3a8ff'], lines: [], qualities: PREV },
  { id: 'ko2', title: '밤의 전화', zh: '深夜来电', artist: '새벽두시（示例）', lang: 'ko', source: 'preview', bpm: 84, root: 58, seed: 71, cover: 'phone', colors: ['#101820', '#256d85', '#dff6ff'], accent: ['#1c6a85', '#9fdcf0'], lines: [], qualities: PREV },
  { id: 'yue2', title: '街燈下', zh: '街灯下', artist: '南窗（示例）', lang: 'yue', source: 'archive', bpm: 68, root: 60, seed: 83, cover: 'lamp', colors: ['#1c1a2e', '#59507d', '#ffd98a'], accent: ['#6a559e', '#ffdf9c'], lines: [], qualities: FULL },
]

/** 估算一个词的音节数，用来分配旋律和逐词高亮时间。 */
export function syllables(word: Word, lang: Lang): number {
  if (word.mark) return 0
  if (!word.r) return lang === 'en' ? Math.max(1, Math.round(word.t.length / 3)) : [...word.t].length
  lang = word.l ?? lang
  if (lang === 'yue') return word.r.split(' ').length
  if (lang === 'ko') return word.t.length
  if (lang === 'ja') {
    const n = word.r.match(/[aeiouāīūēō]/g)?.length ?? 1
    const long = word.r.match(/[āīūēō]/g)?.length ?? 0
    const nasal = word.r.match(/n(?![aeiouāīūēōy])/g)?.length ?? 0
    return n + long + nasal + (word.h?.includes('soku') ? 1 : 0)
  }
  const n = word.r.match(/(aɪ|aʊ|eɪ|oʊ|ɔː|ɑː|ɜː|iː|uː|[ɪeæəʌʊi])/g)?.length ?? 1
  return n + (/(tl|pl|dl|zn)/.test(word.r) ? 1 : 0)
}

/** 时间轴没对好时，每句的时间都是 Infinity。 */
export interface Timing {
  start: number
  end: number
  words: { s: number; e: number; syl: number }[]
}
const cache = new Map<string, { lines: Timing[]; dur: number }>()
const real = new WeakMap<Track, { lines: Timing[]; dur: number }>()
/** 每句占两小节，词按音节数分配时间，句中停顿占一个音节。 */
export function timingOf(track: Track) {
  if (track.real) {
    const done = real.get(track) ?? { lines: track.sync ? timeLines(track.lines, track.lang, track.sync) : [], dur: track.real.dur ?? 0 }
    real.set(track, done)
    return done
  }
  const hit = cache.get(track.id)
  if (hit) return hit
  const beat = 60 / track.bpm
  const count = track.lines.length || 6
  const lines = track.lines.map((line, i) => {
    const start = beat * 4 + i * beat * 8
    const syl = line.words.map((x) => (x ? syllables(x, track.lang) : 1))
    const unit = (beat * 6.6) / syl.reduce((a, b) => a + b, 0)
    let t = start
    const words = syl.map((n) => {
      const s = t
      t += n * unit
      return { s, e: t, syl: n }
    })
    return { start, end: start + beat * 8, words }
  })
  const out = { lines, dur: beat * 4 + count * beat * 8 + 1.6 }
  cache.set(track.id, out)
  return out
}
