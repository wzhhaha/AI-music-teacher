// 音高：听出一个人唱的音，用来测音域和选调。
export const midiOf = (hz: number) => 69 + 12 * Math.log2(hz / 440)

/* ---------- 单人声音（YIN） ---------- */
/** clear 是 0 到 1 的把握；太安静或不像人声时返回 null。 */
export function pitchOf(buf: Float32Array, rate: number): { midi: number; clear: number } | null {
  const skip = Math.max(1, Math.round(rate / 16000)) // 降到约 16 kHz，够用又快
  const r = rate / skip
  const x = new Float32Array(Math.floor(buf.length / skip))
  let power = 0
  for (let i = 0; i < x.length; i++) {
    let s = 0
    for (let k = 0; k < skip; k++) s += buf[i * skip + k]
    x[i] = s / skip
    power += x[i] * x[i]
  }
  if (Math.sqrt(power / x.length) < 0.008) return null
  const max = Math.min(Math.floor(r / 62), x.length >> 1)
  const min = Math.floor(r / 1200)
  const n = x.length - max
  const d = new Float32Array(max + 1)
  let sum = 0
  d[0] = 1
  for (let lag = 1; lag <= max; lag++) {
    let s = 0
    for (let i = 0; i < n; i++) {
      const v = x[i] - x[i + lag]
      s += v * v
    }
    sum += s
    d[lag] = sum ? (s * lag) / sum : 1
  }
  let at = -1
  for (let lag = min; lag < max; lag++)
    if (d[lag] < 0.15) {
      while (lag + 1 < max && d[lag + 1] < d[lag]) lag++
      at = lag
      break
    }
  if (at < 1) return null
  const [a, b, c] = [d[at - 1], d[at], d[at + 1]]
  const bend = a + c - 2 * b
  return { midi: midiOf(r / (at + (bend ? (a - c) / (2 * bend) : 0))), clear: 1 - b }
}

/** 测音域：只有稳定唱住 0.2 秒以上的音才算数，滑过去的、破音的不算。 */
export function makeRange() {
  const held = new Map<number, number>() // 半音 → 唱住的秒数
  let run: number[] = []
  let last = 0
  const wobble: number[] = []
  const flush = () => {
    if (run.length > 6) {
      const mid = [...run].sort((a, b) => a - b)[run.length >> 1]
      wobble.push(run.reduce((s, v) => s + Math.abs(v - mid), 0) / run.length)
    }
    run = []
  }
  return {
    /** t 是秒。返回当前的音，没唱时为 null。 */
    add(p: { midi: number; clear: number } | null, t: number): number | null {
      const gap = Math.min(0.1, t - last)
      last = t
      if (!p || p.clear < 0.87) return flush(), null
      if (run.length && Math.abs(p.midi - run.at(-1)!) > 0.7) flush()
      run.push(p.midi)
      const n = Math.round(p.midi)
      if (run.length > 1) held.set(n, (held.get(n) ?? 0) + gap)
      return p.midi
    },
    result() {
      const notes = [...held].filter(([, s]) => s >= 0.2).map(([n]) => n).sort((a, b) => a - b)
      // 真的唱到那里，中间的音一定滑过。旁边什么都没有的，多半是认错了八度
      const near = (n: number, d: number) => [1, 2, 3, 4, 5].some((k) => held.has(n + k * d))
      while (notes.length > 1 && !near(notes[0], 1)) notes.shift()
      while (notes.length > 1 && !near(notes.at(-1)!, -1)) notes.pop()
      return notes.length ? { low: notes[0], high: notes.at(-1)!, notes, wobble: wobble.length ? Math.round((wobble.reduce((a, b) => a + b, 0) / wobble.length) * 100) : null } : null
    },
  }
}

/* ---------- 把唱的一段变成一个个音 ---------- */
/** [开始秒, 长度秒, MIDI 音高] */
export type Tone = [at: number, len: number, midi: number]
export function makeTones() {
  const out: Tone[] = []
  let run: number[] = []
  let from = 0
  let last = 0
  const round = (x: number) => Math.round(x * 100) / 100
  const flush = () => {
    // 不到 0.09 秒的多半是滑音或杂音
    if (run.length > 2 && last - from > 0.09) out.push([round(from), round(last - from), Math.round([...run].sort((a, b) => a - b)[run.length >> 1])])
    run = []
  }
  return {
    out,
    add(p: { midi: number; clear: number } | null, t: number) {
      if (!p || p.clear < 0.85 || t < last || t - last > 0.25) flush()
      else if (run.length && Math.abs(p.midi - run[run.length >> 1]) > 0.8) flush()
      if (p && p.clear >= 0.85) {
        if (!run.length) from = t
        run.push(p.midi)
      }
      last = t
    },
    end: () => (flush(), out),
  }
}
/** 把分离出来的人声变成一个个音。spans 是有歌词的时间，别的地方多半是伴奏漏进来的；没有时间轴就传空数组。 */
export function tonesFrom(f: { midi: Float32Array; voice: Float32Array; back: Float32Array }, hop: number, spans: [number, number][]): Tone[] {
  const top = [...f.voice].sort((a, b) => a - b)[Math.floor(f.voice.length * 0.9)] ?? 0
  if (top < 0.01) return []
  const got = makeTones()
  let k = 0
  for (let i = 0; i < f.midi.length; i++) {
    const t = i * hop
    while (k < spans.length && spans[k][1] < t) k++
    const sung = f.midi[i] && f.voice[i] > Math.max(top * 0.2, f.back[i] * 0.15) && (!spans.length || (k < spans.length && spans[k][0] <= t))
    got.add(sung ? { midi: f.midi[i], clear: 1 } : null, t)
  }
  // 单独一个音忽然高或低了八度，多半是听错了，照前后的音改回来
  const raw = got.end()
  return raw.map(([at, len, m], i) => {
    const near = [...raw.slice(Math.max(0, i - 4), i), ...raw.slice(i + 1, i + 5)].map((x) => x[2]).sort((a, b) => a - b)
    const off = near.length > 3 ? m - near[near.length >> 1] : 0
    return [at, len, Math.abs(off) >= 10 && Math.abs(Math.abs(off) - 12) <= 3 ? m - 12 * Math.sign(off) : m]
  })
}
/** 新唱的一段盖掉同一时间里以前唱的。 */
export const mergeTones = (old: Tone[], fresh: Tone[]) => {
  if (!fresh.length) return old
  const [a, b] = [fresh[0][0], fresh.at(-1)![0] + fresh.at(-1)![1]]
  return [...old.filter((x) => x[0] + x[1] <= a || x[0] >= b), ...fresh].sort((x, y) => x[0] - y[0]).slice(0, 1500)
}

/* ---------- 适不适合唱 ---------- */
/** 音域（MIDI 音高）：极限和唱得舒服的范围。 */
export interface Range {
  low: number
  high: number
  easyLow: number
  easyHigh: number
}
export interface Fit {
  low: number
  high: number
  best: number // 建议升降几个半音
  cost: number // 用建议的调唱有多费劲，用来比较
  level: 'good' | 'ok' | 'far'
  /** 升降 shift 个半音后，还有多少比例的时间超出舒适音区。 */
  hard: (shift: number) => number
}
export function fitTo(tones: Tone[], v: Range): Fit | null {
  const total = tones.reduce((s, t) => s + t[1], 0)
  if (!total) return null
  // 最高和最低各去掉 2% 的时间：偶尔会听错一个音
  const sorted = [...tones].sort((a, b) => a[2] - b[2])
  const edge = (list: Tone[]) => {
    let s = 0
    for (const t of list) if ((s += t[1]) > total * 0.02) return t[2]
    return list.at(-1)![2]
  }
  const low = edge(sorted)
  const high = edge([...sorted].reverse())
  const over = (shift: number, a: number, b: number) => tones.reduce((s, t) => s + (t[2] + shift > b || t[2] + shift < a ? t[1] : 0), 0) / total
  const hard = (shift: number) => over(shift, v.easyLow, v.easyHigh)
  // 改动越大越不像原曲，所以每升降一个半音要换来足够的好处
  const price = (s: number) => hard(s) + 2 * over(s, v.low, v.high) + Math.abs(s) * 0.012
  let best = 0
  for (let s = 1; s <= 8; s++) for (const d of [-s, s]) if (price(d) < price(best) - 0.005) best = d
  return { low, high, best, cost: price(best), hard, level: low < v.low || high > v.high ? 'far' : hard(0) > 0.08 ? 'ok' : 'good' }
}
/** 原唱的旋律：男女声常常差八度，所以高、低八度也各算一遍，明显更合适才换。 */
export function fitSong(tones: Tone[], v: Range): (Fit & { octave: number }) | null {
  const all = [0, -12, 12].flatMap((octave) => {
    const f = fitTo(tones.map(([at, len, m]): Tone => [at, len, m + octave]), v)
    return f ? [{ ...f, octave }] : []
  })
  return all.length ? all.reduce((a, b) => (b.cost + 0.08 < a.cost ? b : a)) : null
}
