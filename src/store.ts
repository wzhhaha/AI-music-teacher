import { create } from 'zustand'
import { persist, type PersistStorage } from 'zustand/middleware'
import { has, keep, native, phone, trackById } from './catalog'
import type { Provider } from './core/ai'
import type { ImportItem } from './core/api'
import type { PackId, PackState } from './core/packs'
import type { ConvertOptions, PlatformId, StreamQuality } from './core/platforms'
import { fitSong, fitTo, type Range, type Tone } from './core/pitch'
import type { Folder, Peer, Score, Slip, Vocab } from './core/sync'
import type { Lang } from './core/words'
import { timingOf } from './data/songs'
import type { ThemeId } from './data/themes'
import { bgsOf } from './data/themes'
import { melodyOf } from './lib/synth'
import { player, usePlayer, type Player } from './player'

export { player, usePlayer }
export type { Folder, Score, Slip, Vocab }

/** 浏览器样稿里的示例接口；电脑版由用户自己添加。 */
export const PROVIDERS = [
  { id: 'a', name: 'DeepSeek', model: '翻译、讲解、联网找歌', color: '#4d6bfe' },
  { id: 'b', name: '通义千问', model: '翻译、讲解、联网找歌、听录音', color: '#6b4ef0' },
  { id: 'c', name: '自定义接口', model: '兼容 OpenAI 格式的地址', color: '#5b6472' },
]
export const providerName = (id: string) => PROVIDERS.find((p) => p.id === id)?.name ?? '免费机器翻译'
/** 电脑版：用户添加的真实接口，不含 Key。 */
export const useProviders = create<{ list: Provider[] }>(() => ({ list: native?.boot.providers ?? [] }))
native?.on('providers', (list) => useProviders.setState({ list }))
/** 本机模型的下载状态。 */
export const usePacks = create<Record<PackId, PackState>>(() => Object.fromEntries((native?.boot.packs ?? []).map((p) => [p.id, p])) as Record<PackId, PackState>)
native?.on('pack', (p) => usePacks.setState({ [p.id]: p }))
export const usePaths = create(() => ({ download: native?.boot.download ?? '', dirs: native?.boot.dirs ?? [] }))
native?.on('paths', (p) => usePaths.setState(p))

export type Layer = 'reading' | 'original' | 'zh' | 'hard' | 'kana'

interface Data {
  theme: ThemeId
  appearance: 'auto' | 'light' | 'dark'
  bg: { lol: string; genshin: string }
  blur: number
  dim: number
  fx: boolean
  rotate: number // 分钟，0 = 不轮换
  /** 歌词页三行字各自的像素大小 */
  lyricSize: number
  readSize: number
  zhSize: number
  layers: Record<Layer, boolean>
  liked: string[]
  downloaded: string[]
  folders: Folder[]
  vocab: Vocab[]
  learned: Record<string, number[]>
  versions: Record<string, { list: ('mt' | 'ai')[]; now: 'mt' | 'ai' }>
  assign: Record<string, string>
  quality: string
  streamPlayQuality: StreamQuality
  streamDownloadQuality: StreamQuality
  convertOptions: ConvertOptions
  tts: 'auto' | 'system' | 'cloud'
  align: Record<string, number> // 跟随播放时，每个播放器手动对齐的秒数
  range: Range | null // 测出来的音域
  sung: Record<string, Tone[]> // 每首歌试唱出来的音，已经换算回原调
  melody: Record<string, Tone[]> // 从歌里分析出来的原唱旋律
  packOff: Partial<Record<PackId, boolean>> // 下载了但先不用的本机模型
  keys: Record<string, number> // 每首歌升降几个半音
  takes: Record<string, Record<string, Score>> // 歌 → 原句 → 跟唱成绩
  often: Record<string, Slip> // 常错的音
  models: Record<string, string> // 语音功能改用的模型：“hear|接口编号” → 模型名
  mic: string // 选用的麦克风，空 = 系统默认
  vocal: boolean // 原唱开着。关掉只剩伴奏
  music: boolean // 跟唱时放着音乐一起唱
  desk: boolean // 桌面歌词
  deskLock: boolean
  deskSize: number
  toTray: boolean // 点关闭时缩到托盘继续播放
  headset: boolean // 戴着耳机。没戴时要消掉音箱里的歌声，录到的声音会差一些
}
interface Ui {
  toast: { id: number; text: string } | null
  modal: null | { type: 'licenses' } | { type: 'voice'; lang: Lang; text?: string } | { type: 'pair' } | { type: 'scan' } | { type: 'fromPc' } | { type: 'link'; url: string } | { type: 'unpair'; peer: Peer } | { type: 'folder'; track?: string } | { type: 'find'; track: string } | { type: 'import' } | { type: 'delete'; folder: string } | { type: 'provider'; edit?: Provider; say?: Lang } | { type: 'tune' } | { type: 'forget'; track: string } | { type: 'lyrics'; track: string; tab: 'search' | 'text' } | { type: 'platformLogin'; platform: PlatformId } | { type: 'ekey'; taskId: string; title: string }
  imports: ImportItem[] | null // 最近一次导入的结果
  importing: { done: number; total: number } | null
  themeOpen: boolean
  phone: boolean
  mini: boolean
  query: string
}
interface Actions {
  set: (p: Partial<Data & Ui>) => void
  say: (text: string) => void
  like: (id: string) => void
  toggleIn: (folder: string, track: string) => void
  addFolder: (name: string, track?: string) => string
  rename: (id: string, name: string) => void
  removeFolder: (id: string) => void
  layer: (l: Layer) => void
  saveWord: (v: Vocab) => void
  learn: (track: string, line: number) => void
  nextBg: () => void
}

/** 电脑版：每个字段在数据库里各占一行，只写有变化的。启动时同步读出，界面不会先闪一下默认主题。 */
function rowStorage(): PersistStorage<unknown> {
  const { dirs, downloadDir, window: _, deskAt, miniAt, session, ...saved } = native!.boot.state
  let last: Record<string, unknown> = saved
  return {
    getItem: () => ({ state: saved, version: 0 }),
    setItem: (_, { state }) => {
      const now = state as Record<string, unknown>
      for (const k in now) if (typeof now[k] !== 'function' && now[k] !== last[k]) native!.save(k, now[k])
      last = now
    },
    removeItem: () => {},
  }
}

export const SIZES = { readSize: 21, lyricSize: 34, zhSize: 19 }
export const embedded = new URLSearchParams(location.search).has('embed')

export const useApp = create<Data & Ui & Actions>()(
  persist(
    (set, get) => ({
      theme: 'apple',
      appearance: 'auto',
      bg: { lol: 'ahri', genshin: 'snowfield' },
      blur: 0,
      dim: 50,
      fx: true,
      rotate: 0,
      ...SIZES,
      layers: { reading: true, original: true, zh: true, hard: true, kana: false },
      liked: native ? [] : ['ja1', 'yue1'],
      downloaded: native ? [] : ['ja1', 'ko1'],
      folders: native ? [] : [
        { id: 'f1', name: '每天跟唱', tracks: ['ja1', 'en1'] },
        { id: 'f2', name: '睡前慢歌', tracks: ['yue1', 'yue2', 'ko1'] },
      ],
      vocab: native ? [] : [
        { key: 'ja1手紙', t: '手紙', r: 'tegami', m: '信', lang: 'ja', trackId: 'ja1', line: 0, level: 2 },
        { key: 'ko1천천히', t: '천천히', r: 'cheoncheonhi', m: '慢慢地', lang: 'ko', trackId: 'ko1', line: 1, level: 1 },
        { key: 'en1ripples', t: 'ripples', r: 'ˈrɪplz', m: '涟漪', lang: 'en', trackId: 'en1', line: 2, level: 0 },
        { key: 'yue1咁樣', t: '咁樣', r: 'gam2 joeng2', m: '这样', lang: 'yue', trackId: 'yue1', line: 4, level: 0 },
      ],
      learned: native ? ({} as Data['learned']) : { ja1: [0, 1, 2], ko1: [0], yue1: [0, 1, 4, 7] },
      versions: native ? ({} as Data['versions']) : { ja1: { list: ['mt', 'ai'], now: 'ai' } },
      assign: { translate: native ? 'free' : 'a', explain: native ? '' : 'a', find: native ? '' : 'b', listen: 'local', speak: 'auto', sing: 'local' },
      quality: 'high',
      streamPlayQuality: 'lossless',
      streamDownloadQuality: 'lossless',
      convertOptions: {
        outputMode: 'custom',
        outputDir: '',
        preserveStructure: true,
        namingMode: 'artist-title',
        skipExisting: true,
        writeMetadata: true,
        autoImport: true,
      },
      tts: 'auto',
      range: null,
      sung: {},
      melody: {},
      packOff: {},
      keys: {},
      align: {},
      takes: {},
      often: {},
      models: {},
      mic: '',
      vocal: true,
      music: true,
      headset: false,
      desk: false,
      deskLock: false,
      deskSize: 30,
      toTray: false,

      toast: null,
      modal: null,
      imports: null,
      importing: null,
      themeOpen: false,
      phone: false,
      mini: false,
      query: '',

      set: (p) => set(p),
      say: (text) => {
        const id = Date.now()
        set({ toast: { id, text } })
        setTimeout(() => get().toast?.id === id && set({ toast: null }), 3600)
      },
      like: (id) => {
        if (!get().liked.includes(id)) keep(id)
        set((s) => ({ liked: s.liked.includes(id) ? s.liked.filter((x) => x !== id) : [id, ...s.liked] }))
      },
      toggleIn: (folder, track) => {
        keep(track)
        set((s) => ({
          folders: s.folders.map((f) =>
            f.id !== folder ? f : { ...f, tracks: f.tracks.includes(track) ? f.tracks.filter((x) => x !== track) : [...f.tracks, track] },
          ),
        }))
      },
      addFolder: (name, track) => {
        if (track) keep(track)
        const id = 'f' + Date.now()
        set((s) => ({ folders: [...s.folders, { id, name, tracks: track ? [track] : [] }] }))
        return id
      },
      rename: (id, name) => set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, name } : f)) })),
      removeFolder: (id) => set((s) => ({ folders: s.folders.filter((f) => f.id !== id) })),
      layer: (l) => set((s) => ({ layers: { ...s.layers, [l]: !s.layers[l] } })),
      saveWord: (v) => set((s) => ({ vocab: s.vocab.some((x) => x.key === v.key) ? s.vocab.filter((x) => x.key !== v.key) : [v, ...s.vocab] })),
      learn: (track, line) =>
        set((s) => {
          const cur = s.learned[track] ?? []
          return { learned: { ...s.learned, [track]: cur.includes(line) ? cur.filter((x) => x !== line) : [...cur, line] } }
        }),
      nextBg: () => {
        const s = get()
        if (s.theme !== 'lol' && s.theme !== 'genshin') return
        const list = bgsOf(s.theme)
        const i = list.findIndex((b) => b.id === s.bg[s.theme as 'lol' | 'genshin'])
        set({ bg: { ...s.bg, [s.theme]: list[(i + 1) % list.length].id } })
      },
    }),
    {
      name: 'music-teacher-demo',
      partialize: ({ toast, modal, imports, importing, themeOpen, phone, mini, query, ...rest }) => rest,
      ...(native && { storage: rowStorage() }),
    },
  ),
)
// 手机预览在 iframe 里运行，靠 storage 事件和外层保持一致。
if (!native) window.addEventListener('storage', (e) => e.key === 'music-teacher-demo' && useApp.persist.rehydrate())

/* ---------- 路由（hash） ---------- */
export type Route = { page: string; arg?: string }
const parse = (): Route => {
  const [page = 'discover', arg] = location.hash.replace(/^#\/?/, '').split('/')
  return { page: page || 'discover', arg }
}
if (!location.hash) history.replaceState(null, '', '#/discover') // 从这一页往前没有别的页，返回键不会多按一次
export const useRoute = create<Route>(() => parse())
window.addEventListener('hashchange', () => useRoute.setState({ arg: undefined, ...parse() }))
export const go = (to: string) => void (location.hash = '/' + to)

/* ---------- 主程序发来的变化 ---------- */
native?.on('gone', (ids) => {
  const { liked, folders, set } = useApp.getState()
  const stay = (id: string) => !ids.includes(id)
  if (liked.some((id) => !stay(id))) set({ liked: liked.filter(stay) })
  if (folders.some((f) => f.tracks.some((id) => !stay(id)))) set({ folders: folders.map((f) => ({ ...f, tracks: f.tracks.filter(stay) })) })
})
native?.on('failed', (f) => f.why && useApp.getState().say(f.id === 'follow' ? f.why : `《${trackById(f.id).title}》没有${f.up ? '传到电脑' : phone && trackById(f.id).real?.source === 'import' ? '传过来' : '下载成功'}：${f.why}`))
native?.on('scan', (p) => useApp.getState().importing && useApp.getState().set({ importing: p }))

/** 执行一次导入，并在导入窗口里显示结果。 */
export async function runImport(job: () => Promise<ImportItem[]>) {
  const { set, say } = useApp.getState()
  set({ importing: { done: 0, total: 0 } })
  try {
    const items = await job()
    if (items.length) set({ imports: items, modal: { type: 'import' } })
  } catch (e) {
    say((e as Error).message)
  } finally {
    set({ importing: null })
  }
}
/** 音乐库里要显示的歌：在这里有文件的、喜欢的、收藏过的。只听过一次的不算。 */
export const inLibrary = (id: string, s: { liked: string[]; folders: Folder[] }) => {
  const song = trackById(id).real
  return has(id) && (!!song?.have?.length || (song?.source === 'import' && !song.away) || s.liked.includes(id) || s.folders.some((f) => f.tracks.includes(id)))
}

/* ---------- 音域和选调 ---------- */
export const lengthOf = (t: Tone[]) => t.reduce((s, x) => s + x[1], 0)
export const ENOUGH = 6 // 至少唱出这么多秒的音，建议才靠得住
/** 原唱的旋律：从歌里分析出来的，示例歌曲自带。 */
export const songTones = (id: string, melody: Record<string, Tone[]>): Tone[] => (trackById(id).real ? (melody[id] ?? []) : melodyOf(trackById(id)).map((n) => [n.at, n.len, n.midi]))
/** 用哪一份来判断：自己唱够了就用自己的，最能说明实际唱多高；否则用原唱的。 */
export function tonesOf(id: string, { sung, melody }: { sung: Record<string, Tone[]>; melody: Record<string, Tone[]> }, want?: 'song' | 'mine') {
  const [mine, song] = [sung[id] ?? [], songTones(id, melody)]
  const from = !mine.length ? 'song' : !song.length ? 'mine' : (want ?? (lengthOf(mine) >= ENOUGH ? 'mine' : 'song'))
  return { from, tones: from === 'mine' ? mine : song, both: !!mine.length && !!song.length } as const
}
/** 换算到适合自己的八度以后的结果。自己唱的已经是真实高度，不用换。 */
export const judge = ({ from, tones }: { from: 'song' | 'mine'; tones: Tone[] }, range: Range) => {
  if (from === 'song') return fitSong(tones, range)
  const f = fitTo(tones, range)
  return f && { ...f, octave: 0 }
}
/** 本机模型能不能用：下载好了，而且没有停用。 */
export const packOn = (id: PackId) => usePacks.getState()[id]?.step === 'ready' && !useApp.getState().packOff[id]
export const usePackOn = (id: PackId) => {
  const ready = usePacks((s) => s[id]?.step === 'ready')
  return !useApp((s) => s.packOff[id]) && ready
}
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export const noteName = (midi: number) => NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1)
export const shiftName = (n: number) => (n ? `${n < 0 ? '降' : '升'} ${Math.abs(n)} 个半音` : '原调')

/** 当前唱到第几句；还没开始时返回 0。 */
export const lineAt = (s: Player) => {
  const { lines } = timingOf(trackById(s.trackId))
  let i = 0
  while (i + 1 < lines.length && s.time >= lines[i + 1].start - 0.12) i++
  return i
}

// 开发模式下暴露状态，方便自动截图检查
if (import.meta.env.DEV) Object.assign(window, { S: { useApp, usePlayer, player, tonesOf, melodyOf, trackById, timingOf } })
