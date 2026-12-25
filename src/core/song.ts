// 电脑版主程序、界面和以后的手机版共用的歌曲类型。

export type SongSource = 'archive' | 'audius' | 'import' | 'preview' | 'follow' | 'netease' | 'qqmusic'
export type Tier = 'flac' | 'high' | 'std' | 'prev'

export interface Quality {
  id: Tier
  name: string
  note: string
}
export interface Song {
  id: string // ia: / au: / it: / lo: / fo: / ne: / qq: / cvt: 开头，表示来源
  title: string
  artist: string
  album?: string
  source: SongSource
  dur?: number // 秒
  full?: number // 试听片段对应的整首歌有多长，用来匹配歌词
  art?: string // 网络封面地址；本地封面由主程序提供
  license?: string
  page?: string // 来源网页
  qualities: Quality[]
  free: boolean // 作者或来源允许下载
  have?: Tier[] // 已经在这台电脑上的音质
  missing?: boolean // 文件被移走或删除
  away?: boolean // 文件从来不在这里，在配对的另一台设备上
  ours?: boolean // 文件是本软件存下来的，可以由本软件删掉
  problem?: string // 不能播放的原因
  musicId?: number // 网易云歌曲 ID（在线歌曲或 .ncm 解壳保留）
  qqMid?: string // QQ 音乐 songmid
  qqMediaMid?: string // QQ 音乐 strMediaMid
  qqAlbumMid?: string // QQ 音乐专辑 mid
  qqSongId?: number // QQ 音乐数字 songid
  qqSongType?: number // QQ 音乐歌曲类型（GetVkey songtype）
  qqVs?: string[] // QQ 音乐高音质母带/臻品 media mid 列表（vs[3]=AI00, vs[4]=Q000）
  isVip?: boolean
  isPaidAlbum?: boolean
  hasLossless?: boolean
  hasHiRes?: boolean
}
/** 真实地址只留在主程序里，界面只拿到 Song。 */
export interface Found extends Song {
  urls: Partial<Record<Tier, { url: string; ext: string }>>
}

const RANK: Tier[] = ['flac', 'high', 'std', 'prev']
/** 挑最接近想要音质的一档：先往下找，再往上找。 */
export function nearest<T extends string>(want: string, list: T[]): T | undefined {
  const at = Math.max(0, RANK.indexOf(want as Tier))
  const order = [...RANK.slice(at), ...RANK.slice(0, at).reverse()] as string[]
  return order.find((q) => list.includes(q as T)) as T | undefined
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase()
export const tokens = (q: string) => fold(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** 相关度：歌名全中 3 分，加上歌手 2 分，加上专辑和标签 1 分，否则 0 分。 */
export function score(words: string[], title: string, artist: string, extra = '') {
  const has = (s: string) => words.every((w) => fold(s).includes(w))
  if (!words.length) return 1
  return has(title) ? 3 : has(title + ' ' + artist) ? 2 : has([title, artist, extra].join(' ')) ? 1 : 0
}
