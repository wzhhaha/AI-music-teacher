import { timingOf, type Track } from '../data/songs'
import { toWav } from './wav'

const RATE = 32000
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16]
const CHORDS = [
  [0, 4, 7, 11],
  [9, 12, 16, 19],
  [5, 9, 12, 16],
  [7, 11, 14, 17],
]
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

function rng(seed: number) {
  let s = seed * 9301 + 49297
  return () => ((s = (s * 16807) % 2147483647) / 2147483647)
}

const urls = new Map<string, Promise<string>>()
const tops = new Map<string, number>() // 完整的歌最响有多大。伴奏按同样的比例放大，开关原唱时乐器不会忽大忽小
const PEAK = 0.86

/** 合成示例歌曲：每个音节一个旋律音，让歌词高亮和音乐对得上。bare = 只要伴奏，不要主旋律。 */
export function trackUrl(track: Track, bare = false): Promise<string> {
  const key = track.id + bare
  let job = urls.get(key)
  if (!job) urls.set(key, (job = render(track, bare)))
  return job
}

export interface Note {
  at: number
  len: number
  midi: number
  line: number
}
const melodies = new Map<string, Note[]>()

/** 主旋律。播放和音高图都用这一份数据。 */
export function melodyOf(track: Track): Note[] {
  const hit = melodies.get(track.id)
  if (hit) return hit
  const motif = rng(track.seed)
  const shapes = [0, 1].map(() => Array.from({ length: 24 }, () => motif()))
  const out: Note[] = []
  timingOf(track).lines.forEach((line, i) => {
    const shape = shapes[i % 4 < 2 ? 0 : 1]
    let step = i % 4 === 2 ? 4 : 2
    let k = 0
    line.words.forEach((word, wi) => {
      if (!track.lines[i].words[wi]) return
      const each = (word.e - word.s) / word.syl
      for (let n = 0; n < word.syl; n++, k++) {
        step = Math.max(0, Math.min(PENTA.length - 1, step + Math.round((shape[k % 24] - 0.5) * 3.4)))
        out.push({ at: word.s + n * each, len: each * 0.86, midi: track.root + PENTA[step], line: i })
      }
    })
  })
  melodies.set(track.id, out)
  return out
}

const TAIL = 2.2 // 每段多算一截，让回声自然衰减

/** 按句分段同时合成再叠加。整首放进一个音频图会慢十几倍。 */
async function render(track: Track, bare: boolean): Promise<string> {
  if (bare) await trackUrl(track)
  const { dur } = timingOf(track)
  const bar = (60 / track.bpm) * 4
  const pcm = new Float32Array(Math.ceil(dur * RATE))
  const starts = Array.from({ length: Math.ceil(dur / bar) }, (_, i) => i * bar)
  await Promise.all(
    starts.map(async (from) => {
      const piece = await part(track, from, Math.min(dur, from + bar), TAIL, bare)
      const at = Math.round(from * RATE)
      for (let i = 0; i < piece.length && at + i < pcm.length; i++) pcm[at + i] += piece[i]
    }),
  )
  const top = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9)
  if (!bare) tops.set(track.id, top)
  return URL.createObjectURL(new Blob([toWav(pcm, RATE, (PEAK * top) / tops.get(track.id)!) as BlobPart], { type: 'audio/wav' }))
}

/** 合成从 from 开始、在 to 之前起音的所有音符。 */
async function part(track: Track, from: number, to: number, tail: number, bare: boolean): Promise<Float32Array> {
  const full = timingOf(track).dur
  const dur = to - from + tail
  const notes = bare ? [] : melodyOf(track).filter((n) => n.at >= from - 1e-6 && n.at < to - 1e-6)
  const beat = 60 / track.bpm
  const ctx = new OfflineAudioContext(1, Math.ceil(dur * RATE), RATE)
  const out = ctx.createGain()
  const tone = ctx.createBiquadFilter()
  tone.type = 'lowpass'
  tone.frequency.value = 5200
  out.connect(tone).connect(ctx.destination)

  // 短回声，给干音一点空间感
  const echo = ctx.createDelay(1)
  echo.delayTime.value = beat * 0.75
  const fb = ctx.createGain()
  fb.gain.value = 0.28
  const send = ctx.createGain()
  send.gain.value = 0.3
  send.connect(echo).connect(fb).connect(echo)
  echo.connect(out)

  const note = (f: number, at: number, len: number, vol: number, type: OscillatorType, attack: number, wet = false) => {
    if (at < from - 1e-6 || at >= to - 1e-6) return
    at = Math.max(0, at - from)
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.value = f
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(vol, at + attack)
    g.gain.setTargetAtTime(vol * 0.55, at + attack, len * 0.4)
    g.gain.setTargetAtTime(0, at + len, 0.09)
    osc.connect(g).connect(out)
    if (wet) g.connect(send)
    osc.start(at)
    osc.stop(Math.min(dur, at + len + 0.6))
  }

  const bars = Math.floor((full - 1.6) / (beat * 4))
  const { root } = track
  for (let b = 0; b < bars; b++) {
    const chord = CHORDS[b % 4]
    const at = b * beat * 4
    chord.forEach((n, i) => note(hz(root - 12 + n), at, beat * 3.7, 0.07, i % 2 ? 'sine' : 'triangle', 0.5))
    note(hz(root - 24 + (chord[0] % 12)), at, beat * 1.6, 0.2, 'sine', 0.02)
    note(hz(root - 24 + (chord[0] % 12)), at + beat * 2.5, beat, 0.13, 'sine', 0.02)
    for (let k = 0; k < 8; k++) note(hz(root + 12 + chord[[0, 2, 1, 3][k % 4]]), at + (k * beat) / 2, beat * 0.3, 0.028, 'triangle', 0.005, true)
  }

  for (const { at, len, midi } of notes) {
    const f = hz(midi)
    note(f, at, len, 0.24, 'triangle', 0.035, true)
    note(f * 1.004, at, len, 0.1, 'sine', 0.05)
    note(f * 2, at, len * 0.58, 0.03, 'sine', 0.02, true)
  }
  return (await ctx.startRendering()).getChannelData(0)
}
