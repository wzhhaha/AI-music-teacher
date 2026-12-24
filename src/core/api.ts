// 界面和主程序之间的约定。界面只能调用这里列出的功能。
import type { Kind, ModelList, Provider } from './ai'
import type { FindResult } from './find'
import type { Lesson, Meta, Row, Version } from './lesson'
import type { LyricHit } from './lyrics'
import type { Song, Tier } from './song'
import type { OnlineSource } from './sources'
import type { Lang } from './words'

export interface ImportItem {
  name: string
  state: 'added' | 'known' | 'locked' | 'bad'
  song?: Song
  note?: string
  title?: string // 加密文件从文件名里猜出来的歌名和歌手
  artist?: string
  path?: string // 只有加密文件才有，用来交给原来的客户端打开
}
export interface NowPlaying {
  app: string
  name: string // 播放器的中文名
  title: string
  artist: string
  album: string
  playing: boolean
  pos: number // 秒，at 时刻的进度
  at: number // 毫秒时间戳
  dur: number // 0 表示对方没有提供进度
}
export interface Paths {
  download: string
  dirs: string[]
}
export interface Boot extends Paths {
  state: Record<string, unknown> // 收藏、设置等
  songs: Song[]
  providers: Provider[]
}

export interface Calls {
  search(q: string, from: OnlineSource): Promise<Song[]>
  trending(): Promise<Song[]>
  keep(id: string): Promise<void>
  download(id: string, tier: Tier): Promise<void>
  cancel(id: string): Promise<void>
  forget(id: string, deleteFile: boolean): Promise<void>
  reveal(id: string): Promise<void>

  pick(kind: 'files' | 'folder'): Promise<ImportItem[]>
  importPaths(paths: string[]): Promise<ImportItem[]>
  addDir(): Promise<ImportItem[]>
  removeDir(path: string): Promise<void>
  setDownloadDir(): Promise<void>

  saveProvider(p: { id?: string; kind: Kind; name: string; model: string; base: string; key?: string }): Promise<Provider>
  removeProvider(id: string): Promise<void>
  testProvider(p: { id?: string; kind: Kind; name: string; model: string; base: string; key?: string }): Promise<string>
  /** 查这个 Key 能用哪些模型。 */
  models(p: { id?: string; kind: Kind; name: string; model: string; base: string; key?: string }): Promise<ModelList>
  findDirect(id: string): Promise<Song[]>
  findAi(id: string, provider: string): Promise<FindResult & { songs: Song[] }>

  /** 取这首歌的学习资料；还没有歌词时自动匹配一次。 */
  lesson(m: Meta): Promise<Lesson>
  lyricHits(m: Meta, q?: string): Promise<LyricHit[]>
  useHit(id: string, hit: number): Promise<Lesson>
  pickLyrics(id: string): Promise<Lesson | null>
  saveLesson(id: string, change: Partial<Pick<Lesson, 'lyrics' | 'fixes' | 'now'>>): Promise<Lesson>
  /** by 是 AI 接口的编号，或者 'free'。 */
  translate(m: Meta, by: string, rows: Row[]): Promise<Lesson>
  saveVersion(v: Version): Promise<void>
  dropVersion(id: string, version: number): Promise<Lesson>
  explain(m: Meta, lang: Lang, text: string, words: { t: string; r: string }[], by: string): Promise<Lesson>
  /** 没有 AI 接口时，用免费机器翻译查一个词。 */
  meaning(lang: Lang, word: string): Promise<string>

  follow(on: boolean): Promise<void>
  /** 跟随播放时补齐封面和时长。 */
  lookup(title: string, artist: string): Promise<{ dur: number; art: boolean } | null>
  control(app: string, cmd: 'play' | 'pause' | 'next' | 'prev' | 'seek', at?: number): Promise<void>
  open(url: string): Promise<void>
  /** 用这台电脑的默认程序打开加密音乐文件（通常就是原来的客户端）。 */
  openLocked(path: string): Promise<void>
}
export const CALLS = [
  'search', 'trending', 'keep', 'download', 'cancel', 'forget', 'reveal', 'pick', 'importPaths', 'addDir', 'removeDir', 'setDownloadDir',
  'saveProvider', 'removeProvider', 'testProvider', 'models', 'findDirect', 'findAi',
  'lesson', 'lyricHits', 'useHit', 'pickLyrics', 'saveLesson', 'translate', 'saveVersion', 'dropVersion', 'explain', 'meaning', 'follow', 'lookup', 'control', 'open', 'openLocked',
] as const satisfies (keyof Calls)[]

export interface Events {
  songs: Song[] // 新增或有变化的歌
  gone: string[] // 从音乐库移除的歌
  paths: Paths
  providers: Provider[]
  progress: { id: string; got: number; total: number }
  failed: { id: string; why: string }
  scan: { done: number; total: number }
  now: NowPlaying[]
  translating: { id: string; done: number; total: number }
  nowArt: { title: string; artist: string }
}
export interface Native extends Calls {
  boot: Boot
  save(key: string, value: unknown): void
  tone(tone: 'light' | 'dark'): void
  pathOf(file: File): string
  on<K extends keyof Events>(event: K, fn: (data: Events[K]) => void): () => void
}
declare global {
  interface Window {
    native?: Native
  }
}
