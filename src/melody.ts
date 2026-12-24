// 分析一首歌的旋律：在本机分出人声，再听音高。结果存下来，每首歌只用算一次。
import { create } from 'zustand'
import { native, trackById } from './catalog'
import { HOP, type Frames } from './core/packs'
import { tonesFrom } from './core/pitch'
import { timingOf } from './data/songs'
import { songUrl } from './player'
import { useApp } from './store'

export const useAnalysis = create<{ id: string; done: number }>(() => ({ id: '', done: 0 }))
let turn = 0
export const stopAnalysis = () => (turn++, useAnalysis.setState({ id: '', done: 0 }))

const RATE = 44100
const STEP = 24 // 每次算几秒。短一点进度走得顺，占的内存也少
const PAD = 2 // 前后多给两秒，边上的声音才分得干净
const KEEP = 300 // 最多记住多少首歌的旋律

export async function analyse(id: string) {
  const mine = ++turn
  const { say } = useApp.getState()
  useAnalysis.setState({ id, done: 0 })
  try {
    const r = await fetch(songUrl(id))
    if (!r.ok) throw new Error('读不到这首歌。先下载下来，或者检查网络。')
    const data = await r.arrayBuffer()
    if (mine !== turn) return
    const song = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(data).catch(() => {
      throw new Error('这个文件解不出声音，没法分析。')
    })
    if (song.duration > 1200) throw new Error('超过 20 分钟的音频太长了，没法分析。')
    const [left, right] = [song.getChannelData(0), song.getChannelData(Math.min(1, song.numberOfChannels - 1))]
    const count = Math.floor(song.duration / HOP)
    const all: Frames = { midi: new Float32Array(count), voice: new Float32Array(count), back: new Float32Array(count) }
    for (let at = 0; at < song.duration; at += STEP) {
      const from = Math.max(0, at - PAD)
      const cut = (x: Float32Array) => x.slice(from * RATE, Math.min(x.length, (at + STEP + PAD) * RATE))
      const part = await native!.split(cut(left), cut(right), at - from, Math.min(STEP, song.duration - at))
      if (mine !== turn) return
      const i = Math.round(at / HOP)
      for (const k of ['midi', 'voice', 'back'] as const) all[k].set(part[k].subarray(0, count - i), i)
      useAnalysis.setState({ id, done: Math.min(1, (at + STEP) / song.duration) })
    }
    const { lines } = timingOf(trackById(id))
    const spans = lines.filter((l) => Number.isFinite(l.start) && l.end > l.start).map((l): [number, number] => [l.start - 0.4, l.end + 0.4])
    const tones = tonesFrom(all, HOP, spans)
    if (tones.reduce((s, t) => s + t[1], 0) < 4) throw new Error('这首歌里没有听到清楚的人声，可能是纯音乐。可以自己唱一段来看。')
    const { melody, set } = useApp.getState()
    const { [id]: _, ...rest } = melody
    set({ melody: Object.fromEntries([...Object.entries(rest).slice(1 - KEEP), [id, tones]]) })
  } catch (e) {
    if (mine === turn) say((e as Error).message)
  } finally {
    if (mine === turn) useAnalysis.setState({ id: '', done: 0 })
  }
}
