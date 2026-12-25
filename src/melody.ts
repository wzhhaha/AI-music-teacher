// 分析一首歌的旋律：在本机分出人声，再听音高。结果存下来，每首歌只用算一次。
import { create } from 'zustand'
import { native, trackById } from './catalog'
import { HOP, type Frames } from './core/packs'
import { tonesFrom, type Tone } from './core/pitch'
import { timingOf, type Track } from './data/songs'
import { songUrl } from './player'
import { packOn, songTones, useApp, usePlayer } from './store'

export const useAnalysis = create<{ id: string; done: number }>(() => ({ id: '', done: 0 }))
let turn = 0
export const stopAnalysis = () => (turn++, useAnalysis.setState({ id: '', done: 0 }))

export const RATE = 44100
const STEP = 24 // 每次算几秒。短一点进度走得顺，占的内存也少
const PAD = 2 // 前后多给两秒，边上的声音才分得干净
const KEEP = 300 // 最多记住多少首歌的旋律

/** 解出整首歌。cut 剪出一小段，两个声道分开。 */
async function open(id: string, live = () => true) {
  const r = await fetch(songUrl(id))
  if (!r.ok) throw new Error('读不到这首歌。先下载下来，或者检查网络。')
  const data = await r.arrayBuffer()
  if (!live()) return null
  const song = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(data).catch(() => {
    throw new Error('这个文件解不出声音，没法分析。')
  })
  const dur = song.duration
  if (dur > 1200) throw new Error('超过 20 分钟的音频太长了，没法分析。')
  const sides = [song.getChannelData(0), song.getChannelData(Math.min(1, song.numberOfChannels - 1))]
  return { dur, cut: (from: number, to: number) => sides.map((x) => x.slice(Math.round(from * RATE), Math.min(x.length, Math.round(to * RATE)))) as [Float32Array, Float32Array] }
}

/** 一段一段交给本机模型。算完返回总秒数；中途不要了返回 0。 */
export async function walk<T>(id: string, live: () => boolean, ask: (left: Float32Array, right: Float32Array, skip: number, take: number) => Promise<T>, got: (part: T, at: number, dur: number) => void): Promise<number> {
  const song = await open(id, live)
  if (!song || !live()) return 0
  const { dur, cut } = song
  for (let at = 0; at < dur; at += STEP) {
    const from = Math.max(0, at - PAD)
    const part = await ask(...cut(from, at + STEP + PAD), at - from, Math.min(STEP, dur - at))
    if (!live()) return 0
    got(part, at, dur)
  }
  return dur
}

export async function analyse(id: string) {
  const mine = ++turn
  const { say } = useApp.getState()
  useAnalysis.setState({ id, done: 0 })
  try {
    const all: [number, Frames][] = []
    const dur = await walk(id, () => mine === turn, native!.split, (part, at, dur) => {
      all.push([Math.round(at / HOP), part])
      useAnalysis.setState({ id, done: Math.min(1, (at + STEP) / dur) })
    })
    if (!dur) return
    const count = Math.floor(dur / HOP)
    const join = (k: keyof Frames) => {
      const out = new Float32Array(count)
      for (const [i, part] of all) out.set(part[k].subarray(0, count - i), i)
      return out
    }
    const frames: Frames = { midi: join('midi'), voice: join('voice'), back: join('back') }
    const { lines } = timingOf(trackById(id))
    const spans = lines.filter((l) => Number.isFinite(l.start) && l.end > l.start).map((l): [number, number] => [l.start - 0.4, l.end + 0.4])
    const tones = tonesFrom(frames, HOP, spans)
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

/* ---------- 一个词怎么唱 ---------- */
const heard = new Map<string, Promise<Tone[]>>()
/** 只听一句的旋律。整首歌还没分析过时用，几秒就好。 */
function hearLine(id: string, from: number, to: number) {
  const key = [id, from.toFixed(2), to.toFixed(2)].join('|') // 歌词的时间调过以后要重新听
  let job = heard.get(key)
  if (!job) {
    job = (async () => {
      const { cut } = (await open(id))!
      const start = Math.max(0, from - PAD)
      const part = await native!.split(...cut(start, to + PAD), from - start, to - from)
      return tonesFrom(part, HOP, []).map(([at, len, midi]): Tone => [at + from, len, midi])
    })()
    heard.set(key, job)
    job.catch(() => heard.delete(key))
  }
  return job
}
/** 从哪里开口、到哪里收尾：中间停了很久的话，后面多半是间奏或和声。 */
function sungFrom(tones: Tone[]): [number, number] | null {
  let end = tones[0] ? tones[0][0] + tones[0][1] : 0
  for (const [at, len] of tones) {
    if (at - end > 1.6) break
    end = Math.max(end, at + len)
  }
  return tones[0] ? [tones[0][0], end] : null
}
const SLOW = 0.6 // 和“慢速听这一句”一样慢
/**
 * 这个词在歌里的旋律，从 0 秒开始，已经放慢，也跟着现在的升降调。beats 是这个词有几拍。
 * 还不知道旋律、要先下载人声分离时返回 null。
 */
export async function tuneOf(track: Track, line: number, index: number, beats: number): Promise<{ notes: Tone[]; dur: number } | null> {
  const { lines } = timingOf(track)
  const seg = lines[line]
  let w = seg?.words[index]
  if (!w || !Number.isFinite(w.s) || w.e <= w.s) throw new Error('这句歌词还没有时间，不知道唱在哪里。先换一份带时间的歌词。')
  const { melody, sung, keys } = useApp.getState()
  const from = Math.max(0, seg.start - 0.12) // 再早就是上一句的尾音了
  const next = lines[line + 1]?.start ?? Infinity
  const to = Math.min(Number.isFinite(next) && next > seg.start ? next - 0.05 : seg.end + 2, seg.start + STEP)
  let list = track.real ? (melody[track.id] ?? sung[track.id]) : songTones(track.id, melody)
  if (track.real && !melody[track.id] && packOn('split')) list = await hearLine(track.id, from, to)
  if (!list) return null
  const all = list.filter(([at]) => at >= from && at < to)
  // 歌词只有整句的时间时，每个词的时间是按语速估的。改用真正开口到收尾的这一段来分
  const { marks, end } = track.sync?.times[line] ?? {}
  const real = track.real && !marks && end === undefined && sungFrom(all)
  const last = seg.words.at(-1)!.e
  if (real && real[1] - real[0] > (last - seg.start) * 0.5) {
    const move = (t: number) => real[0] + ((t - seg.start) / (last - seg.start)) * (real[1] - real[0])
    w = { ...w, s: move(w.s), e: move(w.e) }
  }
  const { s: start, e: stop } = w
  const tones = all.filter(([at, len]) => at + len > start + 0.03 && at < stop - 0.03)
  if (!tones.length) throw new Error('这里没有听出原唱的旋律，可能是伴奏太响。换一句里的词试试。')
  // 每拍不短于 0.24 秒，不然听不清；也不长过 0.9 秒
  const len = stop - start
  const k = Math.min(Math.max(1 / SLOW, (0.24 * beats) / len), Math.max(1, (0.9 * beats) / len))
  const { trackId, key } = usePlayer.getState()
  const shift = trackId === track.id ? key : (keys[track.id] ?? 0)
  const notes = tones.map(([at, l, midi]): Tone => {
    const s = Math.max(at, start) // 从上一个词延续过来的音，只要落在这个词里的部分
    return [(s - start) * k, (Math.min(at + l, stop) - s) * k, midi + shift]
  })
  return { dur: len * k, notes }
}
