import { create } from 'zustand'
import { persist, type PersistStorage } from 'zustand/middleware'
import { has, keep, native, trackById } from './catalog'
import type { Provider } from './core/ai'
import type { ImportItem } from './core/api'
import { timingOf, TRACKS, type Lang, LANG_TAG, LANG_NAME } from './data/songs'
import type { ThemeId } from './data/themes'
import { bgsOf } from './data/themes'
import { melodyOf, voiceUrl } from './lib/synth'
import { player, usePlayer, type Player } from './player'

export { player, usePlayer }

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
export const usePaths = create(() => ({ download: native?.boot.download ?? '', dirs: native?.boot.dirs ?? [] }))
native?.on('paths', (p) => usePaths.setState(p))

export interface Folder {
  id: string
  name: string
  tracks: string[]
}
export interface Vocab {
  key: string
  t: string
  r: string
  m: string
  lang: Lang
  trackId: string
  line: number
  level: number // 0 新词 → 3 已记住
}
/** 用户的音域（MIDI 音高）：极限和唱得舒服的范围。 */
export interface Voice {
  low: number
  high: number
  easyLow: number
  easyHigh: number
}
export const SAMPLE_VOICE: Voice = { low: 50, high: 73, easyLow: 53, easyHigh: 69 }

export type Layer = 'reading' | 'original' | 'zh' | 'hard' | 'kana'

interface Data {
  theme: ThemeId
  appearance: 'auto' | 'light' | 'dark'
  bg: { lol: string; genshin: string }
  blur: number
  dim: number
  fx: boolean
  rotate: number // 分钟，0 = 不轮换
  lyricSize: number
  layers: Record<Layer, boolean>
  liked: string[]
  downloaded: string[]
  folders: Folder[]
  vocab: Vocab[]
  learned: Record<string, number[]>
  versions: Record<string, { list: ('mt' | 'ai')[]; now: 'mt' | 'ai' }>
  assign: Record<string, string>
  quality: string
  tts: 'auto' | 'system' | 'cloud'
  align: Record<string, number> // 跟随播放时，每个播放器手动对齐的秒数
  voice: Voice | null
}
interface Ui {
  toast: { id: number; text: string } | null
  modal: null | { type: 'folder'; track?: string } | { type: 'find'; track: string } | { type: 'import' } | { type: 'delete'; folder: string } | { type: 'provider'; edit?: Provider } | { type: 'forget'; track: string } | { type: 'lyrics'; track: string; tab: 'search' | 'text' }
  imports: ImportItem[] | null // 最近一次导入的结果
  importing: { done: number; total: number } | null
  themeOpen: boolean
  phone: boolean
  mini: boolean
  desk: boolean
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
  const { dirs, downloadDir, window: _, session, ...saved } = native!.boot.state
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
      lyricSize: 34,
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
      tts: 'auto',
      voice: null,
      align: {},

      toast: null,
      modal: null,
      imports: null,
      importing: null,
      themeOpen: false,
      phone: false,
      mini: false,
      desk: false,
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
      partialize: ({ toast, modal, imports, importing, themeOpen, phone, mini, desk, query, ...rest }) => rest,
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
native?.on('failed', (f) => f.why && useApp.getState().say(f.id === 'follow' ? f.why : `《${trackById(f.id).title}》没有下载成功：${f.why}`))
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
/** 音乐库里要显示的歌：在电脑上有文件的、喜欢的、收藏过的。只听过一次的不算。 */
export const inLibrary = (id: string, s: { liked: string[]; folders: Folder[] }) => {
  const song = trackById(id).real
  return has(id) && (!!song?.have?.length || song?.source === 'import' || s.liked.includes(id) || s.folders.some((f) => f.tracks.includes(id)))
}

/* ---------- 我的声音 ---------- */
const vox = new Audio()
export const useVox = create<{ on: boolean; time: number }>(() => ({ on: false, time: 0 }))
vox.addEventListener('ended', () => useVox.setState({ on: false }))
let turn = 0 // 每次开始或停止都加一，生成期间被打断的试唱不会再响
export function stopMine() {
  turn++
  vox.pause()
  useVox.setState({ on: false })
}
/** 用“我的声音”唱一句。样稿里是示例音色，升降调是真实的。 */
export async function singMine(line: number, shift: number) {
  player.pause()
  stopMine()
  const mine = turn
  const track = trackById(usePlayer.getState().trackId)
  const { start } = timingOf(track).lines[line]
  const url = await voiceUrl(track, line, shift)
  if (mine !== turn) return
  vox.src = url
  vox.volume = usePlayer.getState().volume
  try {
    await vox.play()
  } catch {
    return // 刚要播就被停掉了
  }
  if (mine !== turn) return vox.pause()
  useVox.setState({ on: true, time: start })
  const step = () => {
    if (mine !== turn || !useVox.getState().on) return
    useVox.setState({ time: start + vox.currentTime })
    requestAnimationFrame(step)
  }
  step()
}

/** 找出改动最小、又能让整首歌落在舒适音区里的升降调。 */
export function fitOf(id: string, v: Voice) {
  const notes = melodyOf(trackById(id)).map((n) => n.midi)
  const low = Math.min(...notes)
  const high = Math.max(...notes)
  const hard = (shift: number) => notes.filter((n) => n + shift > v.easyHigh || n + shift < v.easyLow).length
  let best = 0
  for (let s = 1; s <= 8; s++) for (const d of [-s, s]) if (hard(d) < hard(best)) best = d
  const level = !hard(0) ? 'good' : low < v.low || high > v.high ? 'far' : 'ok'
  return { low, high, best, level: level as 'good' | 'ok' | 'far', hard, total: notes.length }
}
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export const noteName = (midi: number) => NAMES[midi % 12] + (Math.floor(midi / 12) - 1)
export const shiftName = (n: number) => (n ? `${n < 0 ? '降' : '升'} ${Math.abs(n)} 个半音` : '原调')

/** 当前唱到第几句；还没开始时返回 0。 */
export const lineAt = (s: Player) => {
  const { lines } = timingOf(trackById(s.trackId))
  let i = 0
  while (i + 1 < lines.length && s.time >= lines[i + 1].start - 0.12) i++
  return i
}

/** 用系统语音慢读；没有对应语言的声音时给出提示。 */
export function speak(text: string, lang: Lang, rate = 0.6) {
  const tag = LANG_TAG[lang]
  const base = tag.split('-')[0]
  const voices = speechSynthesis.getVoices()
  const voice = lang === 'yue' ? voices.find((v) => v.lang.replace('_', '-') === 'zh-HK') : voices.find((v) => v.lang.startsWith(base))
  if (!voice) {
    useApp.getState().say(`这台设备还没有${LANG_NAME[lang]}语音。可以在系统设置里添加语音包，或在设置里填写云端语音。`)
    return
  }
  player.pause()
  const u = new SpeechSynthesisUtterance(text)
  u.voice = voice
  u.lang = voice.lang
  u.rate = rate
  speechSynthesis.cancel()
  speechSynthesis.speak(u)
}

// 开发模式下暴露状态，方便自动截图检查
if (import.meta.env.DEV) Object.assign(window, { S: { useApp, usePlayer, player, useVox, fitOf, SAMPLE_VOICE, voiceUrl, melodyOf, trackById, timingOf } })
