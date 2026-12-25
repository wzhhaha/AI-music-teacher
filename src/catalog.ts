// 歌曲目录：示例歌曲和真实歌曲用同一个入口取。
import { create } from 'zustand'
import type { Song } from './core/song'
import { SOURCE_NAME, TRACKS, type Lang, type Line, type Track } from './data/songs'

/** 电脑版主程序提供的功能；在浏览器里看样稿时没有。 */
export const native = window.native
export const phone = native?.phone
/** 提示文字里怎么称呼用户手上的机器。 */
export const HERE = phone ? '这部手机' : '这台电脑'

export interface Look {
  colors: Track['colors']
  accent: Track['accent']
}
/** 歌词、注音和当前译文合在一起，由 lesson.ts 生成。 */
export interface Sheet extends NonNullable<Track['sync']> {
  lang: Lang
  lines: Line[]
}
interface Catalog {
  songs: Record<string, Song>
  library: string[] // 音乐库里的歌，新加入的在前
  looks: Record<string, Look> // 从封面取出的颜色
  art: Record<string, number> // 封面版本号，换了封面就加一
  sheets: Record<string, Sheet> // 已经取到歌词的歌
}
export const useCatalog = create<Catalog>(() => {
  const songs = native?.boot.songs ?? []
  return { songs: Object.fromEntries(songs.map((s) => [s.id, s])), library: songs.map((s) => s.id), looks: {}, art: {}, sheets: {} }
})

/** 登记搜索结果或有变化的歌。 */
export const remember = (list: Song[]) => useCatalog.setState((s) => ({ songs: { ...s.songs, ...Object.fromEntries(list.map((x) => [x.id, x])) } }))

const langOf = (s: string): Lang => (/[\u3040-\u30ff]/.test(s) ? 'ja' : /[\uac00-\ud7af]/.test(s) ? 'ko' : 'und')
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)!) >>> 0, 7)

/** 由色相算出一组颜色：背景三色，加上浅色和深色界面各自看得清的强调色。 */
export function lookOf(hue: number, chroma: number, light = 0.45): Look {
  const c = (l: number, k: number, h = hue) => `oklch(${l} ${Math.min(0.2, chroma * k).toFixed(3)} ${h.toFixed(1)})`
  return { colors: [c(Math.min(0.34, light * 0.7), 0.8), c(Math.max(0.46, Math.min(0.66, light + 0.1)), 1), c(0.86, 0.6, hue + 24)], accent: [c(0.5, 1.15), c(0.8, 0.85)] }
}

const cache = new Map<string, { song: Song; look?: Look; sheet?: Sheet; track: Track }>()
function toTrack(song: Song, look?: Look, sheet?: Sheet): Track {
  const hit = cache.get(song.id)
  if (hit && hit.song === song && hit.look === look && hit.sheet === sheet) return hit.track
  const seed = hash(song.id)
  const track: Track = {
    id: song.id, title: song.title, zh: '', artist: song.artist, lang: sheet?.lang ?? langOf(song.title), source: song.source,
    bpm: 100, root: 60, seed, cover: 'real', lines: sheet?.lines ?? [], sync: sheet, qualities: song.qualities, real: song, ...(look ?? lookOf(seed % 360, 0.11)),
  }
  cache.set(song.id, { song, look, sheet, track })
  return track
}

const demo = new Map(TRACKS.map((t) => [t.id, t]))
const LOST: Song = { id: '', title: '找不到这首歌', artist: '可能已从音乐库移除', source: 'import', qualities: [], free: false, missing: true }
export const has = (id: string) => demo.has(id) || id in useCatalog.getState().songs
export function trackById(id: string): Track {
  const { songs, looks, sheets } = useCatalog.getState()
  return demo.get(id) ?? toTrack(songs[id] ?? { ...LOST, id }, looks[id], sheets[id])
}
/** 组件里用这个：歌曲信息或封面颜色变化时会重绘。 */
export function useTrack(id: string): Track {
  const song = useCatalog((s) => s.songs[id])
  const look = useCatalog((s) => s.looks[id])
  const sheet = useCatalog((s) => s.sheets[id])
  return demo.get(id) ?? toTrack(song ?? { ...LOST, id }, look, sheet)
}

export const byline = (t: Track) => [t.zh, t.artist].filter(Boolean).join(' · ')
export const sourceName = (t: Track) => (!t.real && native ? '示例歌曲' : SOURCE_NAME[t.source])

/* ---------- 封面 ---------- */
export const coverUrl = (id: string, small = false) => {
  const v = useCatalog.getState().art[id] ?? 0
  return phone ? `${phone.cover(id, small)}&v=${v}` : `media://cover/${encodeURIComponent(id)}?v=${v}${small ? '&s=1' : ''}`
}

function toOklch(r: number, g: number, b: number) {
  const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const l = Math.cbrt(0.4122 * R + 0.5363 * G + 0.0815 * B)
  const m = Math.cbrt(0.2119 * R + 0.6807 * G + 0.1074 * B)
  const s = Math.cbrt(0.0883 * R + 0.2817 * G + 0.63 * B)
  const A = 1.978 * l - 2.4286 * m + 0.4506 * s
  const Bb = 0.0259 * l + 0.7828 * m - 0.8087 * s
  return { l: 0.2105 * l + 0.7936 * m - 0.0041 * s, c: Math.hypot(A, Bb), h: (Math.atan2(Bb, A) * 180) / Math.PI }
}

/** 从封面取主色。返回缩小的封面，给系统的媒体控制面板用。 */
export async function readCover(id: string): Promise<string | null> {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = coverUrl(id)
  try {
    await img.decode()
  } catch {
    return null
  }
  const cv = document.createElement('canvas')
  const g = cv.getContext('2d', { willReadFrequently: true })!
  cv.width = cv.height = 40
  g.drawImage(img, 0, 0, 40, 40)
  const px = g.getImageData(0, 0, 40, 40).data
  const bins = Array.from({ length: 24 }, () => ({ w: 0, x: 0, y: 0, c: 0, l: 0 }))
  let light = 0
  for (let i = 0; i < px.length; i += 4) {
    const o = toOklch(px[i], px[i + 1], px[i + 2])
    light += o.l / 1600
    const w = o.c * o.c * (o.l > 0.2 && o.l < 0.95 ? 1 : 0.15) // 越鲜艳越重要，接近纯黑纯白的少算
    const b = bins[Math.floor(((o.h + 360) % 360) / 15)]
    b.w += w
    b.x += w * Math.cos((o.h * Math.PI) / 180)
    b.y += w * Math.sin((o.h * Math.PI) / 180)
    b.c += w * o.c
    b.l += w * o.l
  }
  const top = bins.reduce((a, b) => (b.w > a.w ? b : a))
  const look = top.w < 0.6 ? lookOf(260, 0.012, light) : lookOf(((Math.atan2(top.y, top.x) * 180) / Math.PI + 360) % 360, Math.max(0.07, Math.min(0.17, top.c / top.w)), light)
  useCatalog.setState((s) => ({ looks: { ...s.looks, [id]: look } }))
  cv.width = cv.height = 256
  g.drawImage(img, 0, 0, 256, 256)
  return cv.toDataURL('image/jpeg', 0.85)
}

/* ---------- 主程序发来的变化 ---------- */
export const useDownloads = create<Record<string, { got: number; total: number }>>(() => ({}))
const doneWith = (id: string) => useDownloads.setState(({ [id]: _, ...rest }) => rest, true)
native?.on('songs', (list) => {
  remember(list)
  useCatalog.setState((s) => ({ library: [...list.map((x) => x.id).filter((id) => !s.library.includes(id)), ...s.library] }))
  for (const s of list) if (s.id in useDownloads.getState()) doneWith(s.id)
})
// 歌曲信息留着，正在播放的歌被移除时界面不会突然变空
native?.on('gone', (ids) => useCatalog.setState((s) => ({ library: s.library.filter((id) => !ids.includes(id)) })))
/** 收藏或播放网上的歌时，把它存进音乐库。 */
export function keep(id: string) {
  if (!native || demo.has(id) || id.startsWith('fo:') || id.startsWith('cvt:')) return
  void native.keep(id)
  useCatalog.setState((s) => (s.library.includes(id) ? s : { library: [id, ...s.library] }))
}
native?.on('progress', (p) => useDownloads.setState({ [p.id]: p }))
native?.on('failed', (f) => doneWith(f.id))
