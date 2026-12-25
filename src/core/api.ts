// 界面和主程序之间的约定。界面只能调用这里列出的功能。
import type { Kind, ModelList, Provider } from './ai'
import type { Coach, Slip } from './coach'
import type { FindResult } from './find'
import type { Lesson, Meta, Row, Version } from './lesson'
import type { LyricHit } from './lyrics'
import type {
  ConvertOptions,
  ConvertQueueState,
  ConvertTaskItem,
  PlatformAccount,
  PlatformAccounts,
  PlatformId,
  PlatformPlaylist,
  PlatformPlaylistDetail,
  PlatformQrKey,
  PlatformQrPoll,
  StreamBatchState,
  StreamDownloadOptions,
  StreamPlayMeta,
  StreamQuality,
} from './platforms'
import type { Song, Tier } from './song'
import type { Frames, PackId, PackState } from './packs'
import type { OnlineSource } from './sources'
import type { Offer, SyncState } from './sync'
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
  packs: PackState[]
  sync: SyncState
  platforms?: PlatformAccounts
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

  /** 听写一句录音。by 是 'local' 时在这台电脑上听，否则录音会发给选中的接口。model 为空时用默认的。 */
  hear(by: string, model: string, lang: Lang, wav: Uint8Array): Promise<string>
  /** 朗读一句，返回能播放的地址。读过的会存下来。 */
  say(by: string, model: string, lang: Lang, text: string): Promise<string>
  /** 经典 Windows 语音（界面自己问不到的那种）会读哪些语言。手机上没有。 */
  voices(): Promise<Lang[]>
  /** 用经典 Windows 语音读一句，返回 WAV；没有这种语言时返回 null。rate 1 是正常语速。 */
  read(lang: Lang, text: string, rate: number): Promise<Uint8Array | null>
  /** 电脑：每种语言的 Windows 语音包现在的情况。手机上没有。 */
  voicePacks(): Promise<VoicePack[]>
  /** 电脑：请 Windows 装一种语音，会弹出管理员确认。装完才返回，装不上会说明原因。 */
  addVoice(lang: Lang): Promise<void>
  /** 电脑：打开 Windows 设置里管语音的那一页。 */
  voiceSettings(): Promise<void>
  coach(by: string, lang: Lang, text: string, slips: Slip[], sing: boolean): Promise<Coach>

  /** 下载本机模型，装好才返回。fromFile 是让用户选一个自己下载好的文件；没选就返回 false。 */
  getPack(id: PackId, fromFile: boolean): Promise<boolean>
  /** 停止下载，并马上释放内存。 */
  stopPack(id: PackId): Promise<void>
  dropPack(id: PackId): Promise<void>
  /** 从 44.1 kHz 的一段歌里分出人声，听它的音高。前 skip 秒只是上文，结果从那里开始，共 take 秒。 */
  split(left: Float32Array, right: Float32Array, skip: number, take: number): Promise<Frames>
  /** 同样的一段歌，去掉人声，返回左右两个声道的伴奏。 */
  band(left: Float32Array, right: Float32Array, skip: number, take: number): Promise<Float32Array[]>
  /** 这首歌做好的伴奏的地址，没有就是 null。 */
  bandOf(id: string): Promise<string | null>
  /** 存下做好的伴奏，返回地址。 */
  keepBand(id: string, file: Uint8Array): Promise<string>

  /** 电脑：显示或收起给手机扫的配对码。 */
  syncInvite(on: boolean): Promise<void>
  /** 手机：用扫到的内容配对，返回电脑的名字。 */
  syncPair(text: string): Promise<string>
  syncNow(): Promise<void>
  /** 解除配对。两边的资料都留着。 */
  syncDrop(id: string): Promise<void>
  /** 把歌传给另一台设备。电脑上是排队，手机连上就来取；手机上是马上传。 */
  giveSongs(ids: string[]): Promise<void>
  /** 手机：从电脑传过来。 */
  takeSongs(list: { id: string; tier: Tier }[]): Promise<void>

  follow(on: boolean): Promise<void>
  /** 跟随播放时补齐封面和时长。 */
  lookup(title: string, artist: string): Promise<{ dur: number; art: boolean } | null>
  control(app: string, cmd: 'play' | 'pause' | 'next' | 'prev' | 'seek', at?: number): Promise<void>
  open(url: string): Promise<void>
  /** 用这台电脑的默认程序打开加密音乐文件（通常就是原来的客户端）。 */
  openLocked(path: string): Promise<void>

  /* ---------- 双平台在线音乐（网易云 + QQ 音乐） ---------- */
  platformStatus(): Promise<PlatformAccounts>
  platformQrCreate(platform: PlatformId): Promise<PlatformQrKey>
  platformQrCheck(platform: PlatformId, key: string): Promise<PlatformQrPoll>
  platformCookieLogin(platform: PlatformId, cookie: string): Promise<PlatformAccount>
  platformLogout(platform: PlatformId): Promise<void>
  platformDaily(platform: PlatformId): Promise<Song[]>
  platformPlaylists(platform: PlatformId): Promise<PlatformPlaylist[]>
  platformPlaylistTracks(platform: PlatformId, playlistId: string): Promise<PlatformPlaylistDetail>
  platformFetchLyrics(id: string): Promise<Lesson>
  streamDownload(ids: string[], options: StreamDownloadOptions): Promise<void>
  streamCancelDownload(): Promise<void>
  streamRetryFailed(): Promise<void>
  streamClearDownload(): Promise<void>

  /* ---------- 本地加密音频无损转换（NCM + QMCv1 + QMCv2） ---------- */
  convertPick(kind: 'files' | 'folder'): Promise<ConvertTaskItem[]>
  convertAddPaths(paths: string[]): Promise<ConvertTaskItem[]>
  convertRemove(id: string): Promise<void>
  convertClear(): Promise<void>
  convertSetEkey(id: string, ekey: string): Promise<ConvertTaskItem>
  convertPickOutDir(): Promise<string | null>
  convertStart(options: ConvertOptions): Promise<void>
  convertCancel(): Promise<void>
  convertRetryFailed(options: ConvertOptions): Promise<void>
  convertExportLog(): Promise<string | null>
  convertReveal(path: string): Promise<void>
  convertPreparePreview(id: string): Promise<Song>
}
export const CALLS = [
  'search', 'trending', 'keep', 'download', 'cancel', 'forget', 'reveal', 'pick', 'importPaths', 'addDir', 'removeDir', 'setDownloadDir',
  'saveProvider', 'removeProvider', 'testProvider', 'models', 'findDirect', 'findAi',
  'lesson', 'lyricHits', 'useHit', 'pickLyrics', 'saveLesson', 'translate', 'saveVersion', 'dropVersion', 'explain', 'meaning', 'hear', 'say', 'voices', 'read', 'voicePacks', 'addVoice', 'voiceSettings', 'coach', 'getPack', 'stopPack', 'dropPack', 'split', 'band', 'bandOf', 'keepBand', 'syncInvite', 'syncPair', 'syncNow', 'syncDrop', 'giveSongs', 'takeSongs', 'follow', 'lookup', 'control', 'open', 'openLocked',
  'platformStatus', 'platformQrCreate', 'platformQrCheck', 'platformCookieLogin', 'platformLogout', 'platformDaily', 'platformPlaylists', 'platformPlaylistTracks', 'platformFetchLyrics', 'streamDownload', 'streamCancelDownload', 'streamRetryFailed', 'streamClearDownload',
  'convertPick', 'convertAddPaths', 'convertRemove', 'convertClear', 'convertSetEkey', 'convertPickOutDir', 'convertStart', 'convertCancel', 'convertRetryFailed', 'convertExportLog', 'convertReveal', 'convertPreparePreview',
] as const satisfies (keyof Calls)[]

/** Windows 语音包的情况。 */
export interface VoicePack {
  lang: Lang
  step: 'has' | 'restart' | 'busy' | 'none' // 能读；装好了，要重启电脑；正在装；没有
  part?: number // 下载了几成。还没开始下载时没有，1 表示下完了，正在安装
  why?: string // 刚才没装上的原因
}

export interface Events {
  songs: Song[] // 新增或有变化的歌
  gone: string[] // 从音乐库移除的歌
  paths: Paths
  providers: Provider[]
  pack: PackState
  voicePack: VoicePack
  progress: { id: string; got: number; total: number }
  failed: { id: string; why: string; up?: boolean } // up：没有传到电脑
  scan: { done: number; total: number }
  now: NowPlaying[]
  translating: { id: string; done: number; total: number }
  /** 同步后有变化的收藏、进度等。was 是主程序合并前的样子，界面用它再合一次，免得盖掉刚点的。 */
  merged: { key: string; was: unknown; val: unknown }[]
  sync: SyncState
  offers: Offer[] // 手机：电脑上有文件的歌
  lessons: string[] // 同步后歌词、译文或讲解有变化的歌，* 表示只是多了讲解
  nowArt: { title: string; artist: string }
  cmd: Cmd // 从托盘、任务栏按钮或桌面歌词发来的操作
  deskSize: number // 拖桌面歌词的边沿定下的字号
  desk: DeskLine // 只发给桌面歌词窗口
  deskAway: null // 鼠标离开了桌面歌词
  platformAccounts: PlatformAccounts
  streamPlayMeta: StreamPlayMeta
  streamPlayError: { songId: string; reason: string }
  streamBatch: StreamBatchState
  convertQueue: ConvertQueueState
}
/** 界面告诉主程序现在的状态，用来更新托盘、任务栏按钮、桌面歌词和迷你窗口。 */
export interface ShellState {
  title: string
  artist: string
  playing: boolean
  desk: boolean // 显示桌面歌词
  lock: boolean // 桌面歌词锁定，鼠标能点到后面的窗口
  mini: boolean
  toTray: boolean // 点关闭时缩到托盘
}
/** 桌面歌词的一句。null 是词之间的空格。 */
export interface DeskLine {
  words: ({ t: string; r?: string; s: number; e: number } | null)[]
  zh: string
  lang: string
  time: number // at 时刻唱到第几秒
  at: number
  rate: number
  playing: boolean
  size: number
  scale: [read: number, original: number, zh: number] // 三行字各是 size 的几倍
  lock: boolean
  accent: string
}
export type Cmd = 'toggle' | 'prev' | 'next' | 'desk' | 'lock' | 'mini' | 'bigger' | 'smaller'
/** 桌面歌词的哪条边或哪个角：-1 是左、上，1 是右、下，0 是不管这个方向。 */
export type Side = [x: -1 | 0 | 1, y: -1 | 0 | 1]
/**
 * 桌面歌词窗口发出的操作。near 是鼠标移上来了，move 是拖动的距离，solid 是锁定时鼠标停在解锁按钮上，h 是内容高度。
 * 拖边沿：先说是哪条边（side），每一步报新字号和排好后的高度，松手时 side 是 null。移动窗口松手时也报 null。
 */
export type DeskDo = { cmd: Cmd } | { near: true } | { move: [number, number] } | { solid: boolean } | { side: Side | null } | { size: number; h: number } | { h: number }

export interface Native extends Calls {
  boot: Boot
  /** 手机版才有。手机上没有 media:// 这种地址，歌和封面的地址由它给。 */
  phone?: Phone
  save(key: string, value: unknown): void
  tone(tone: 'light' | 'dark'): void
  pathOf(file: File): string
  shell(s: ShellState): void
  desk(line: DeskLine): void
  deskDo(what: DeskDo): void
  on<K extends keyof Events>(event: K, fn: (data: Events[K]) => void): () => void
}
export interface Phone {
  song(id: string, tier: string, quality?: StreamQuality): string
  cover(id: string, small: boolean): string
  dirName(dir: string): string
  /** 扫描手机里的所有歌。第一次会请用户允许读取音乐。 */
  scanAll(): Promise<ImportItem[]>
  /** 有没有在自动扫描手机里的歌。 */
  scanning(): boolean
}
declare global {
  interface Window {
    native?: Native
  }
}
