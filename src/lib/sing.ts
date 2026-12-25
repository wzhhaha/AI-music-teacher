// 让读出来的一个词按旋律唱：找出每个音节的元音，把元音拉长、换成旋律的音高，辅音原样保留。
// 只处理声音，不用模型：先对齐读音和声音，再一个周期一个周期地重新排列（PSOLA），所以音色还是原来那个人。
import type { Sound } from '../core/sounds'
import { pitchOf, type Tone } from '../core/pitch'
import { makeFft } from './fft'

const HOP = 0.005 // 每一帧 5 毫秒
const BANDS = 20
/** 对齐时每条规则有多重，用 41 个词的真实发音时间调出来的：元音要响、浊辅音要轻、长短像平常说话、元音里音色一致、双元音可以变。 */
const K = { v: 40, n: 24, d: 7, m: 0.0005, g: 0.35 }

export interface Look {
  n: number
  loud: Float32Array // 整体响度，分贝，最响处约为 0
  mid: Float32Array // 元音最响的那段频率（300–3000 Hz）的响度
  midi: Float32Array // 音高，0 表示没有音高（清辅音或安静）
  tone: Float32Array[] // 每个频段的响度，用来看音色变了没有
}
/** 一帧一帧地看这段声音。 */
export function lookAt(x: Float32Array, rate: number): Look {
  const size = 512
  const hop = rate * HOP
  const n = Math.max(1, Math.floor(x.length / hop))
  const fft = makeFft(size)
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700)
  const top = Math.min(8000, rate / 2 - 100)
  const edge = Array.from({ length: BANDS + 1 }, (_, i) => Math.round(((700 * (10 ** ((mel(150) + ((mel(top) - mel(150)) * i) / BANDS) / 2595) - 1)) * size) / rate))
  const [lo, hi] = [300, 3000].map((f) => Math.round((f * size) / rate))
  const loud = new Float32Array(n)
  const mid = new Float32Array(n)
  const midi = new Float32Array(n)
  const tone = Array.from({ length: n }, () => new Float32Array(BANDS))
  const re = new Float32Array(size)
  const im = new Float32Array(size)
  const wide = Math.round(rate * 0.043)
  const buf = new Float32Array(wide)
  const db = (p: number) => 10 * Math.log10(p + 1e-9)
  for (let i = 0; i < n; i++) {
    const c = Math.round((i + 0.5) * hop)
    im.fill(0)
    for (let k = 0; k < size; k++) re[k] = (x[c - size / 2 + k] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * k) / size))
    fft(re, im)
    let all = 0
    let some = 0
    let b = 0
    for (let k = edge[0]; k < edge[BANDS]; k++) {
      const p = re[k] * re[k] + im[k] * im[k]
      while (k >= edge[b + 1]) b++
      tone[i][b] += p / Math.max(1, edge[b + 1] - edge[b])
      all += p
      if (k >= lo && k < hi) some += p
    }
    for (b = 0; b < BANDS; b++) tone[i][b] = db(tone[i][b])
    loud[i] = db(all)
    mid[i] = db(some)
    for (let k = 0; k < wide; k++) buf[k] = x[c - (wide >> 1) + k] ?? 0
    midi[i] = pitchOf(buf, rate)?.midi ?? 0
  }
  for (const list of [loud, mid]) {
    const peak = [...list].sort((a, b) => a - b)[Math.floor(n * 0.95)]
    for (let i = 0; i < n; i++) list[i] -= peak
  }
  // 音高：每一段从最响的地方往两边看，忽然跳了八度的改回来；一两帧的断口补上，孤零零的去掉
  for (let i = 0, k = 0; i < n; i = k + 1) {
    for (k = i; k < n && midi[k]; ) k++
    let top = i
    for (let j = i; j < k; j++) if (loud[j] > loud[top]) top = j
    for (const d of [-1, 1])
      for (let j = top + d; j >= i && j < k; j += d) {
        const jump = midi[j] - midi[j - d]
        if (Math.abs(jump) > 8) midi[j] -= 12 * Math.sign(jump)
      }
  }
  for (let i = 1; i < n; i++) {
    if (midi[i] || !midi[i - 1]) continue
    let k = i
    while (k < n && !midi[k]) k++
    if (k < n && k - i <= 4) for (let j = i; j < k; j++) midi[j] = midi[i - 1] + ((midi[k] - midi[i - 1]) * (j - i + 1)) / (k - i + 1)
    i = k
  }
  for (let i = 0; i < n; i++) {
    if (!midi[i]) continue
    let k = i
    while (k < n && midi[k]) k++
    if (k - i < 5) midi.fill(0, i, k)
    i = k
  }
  return { n, loud, mid, midi, tone }
}

/** 把每个音对到声音里的一段，返回每个音的 [开始, 结束]（帧）。 */
export function align({ n, loud, mid, midi, tone }: Look, sounds: Sound[]): [number, number][] {
  const P = sounds.length
  // 累加好每一帧“像不像这类音”的分数，任何一段的总分就是两头相减
  const sums = { v: new Float64Array(n + 1), w: new Float64Array(n + 1), n: new Float64Array(n + 1), u: new Float64Array(n + 1), _: new Float64Array(n + 1) }
  const tones = tone.map((t) => t.map((v) => Math.max(v, -60)))
  const NEAR = 24 // 和前后 0.12 秒里最响的地方比，词尾慢慢变轻的元音才不会被当成辅音
  const total = Array.from({ length: n + 1 }, () => new Float64Array(BANDS + 1))
  for (let i = 0; i < n; i++) {
    const on = midi[i] > 0
    const e = Math.max(-45, loud[i])
    let near = -60
    for (let k = Math.max(0, i - NEAR); k <= Math.min(n - 1, i + NEAR); k++) near = Math.max(near, mid[k])
    const m = Math.max(-45, mid[i] - near)
    sums.v[i + 1] = sums.v[i] + (on ? 0.6 : -1.6) - Math.min(4, Math.max(0, -5 - m) ** 2 / K.v) - (e < -30 ? 1 : 0)
    sums.w[i + 1] = sums.w[i] + Math.max(sums.v[i + 1] - sums.v[i], on ? -1.6 : 0.2)
    sums.n[i + 1] = sums.n[i] + (on ? 0.1 : -0.8) - Math.min(1.5, Math.max(0, m + 6) ** 2 / K.n)
    sums.u[i + 1] = sums.u[i] + (on ? -1.3 : 0.5)
    sums._[i + 1] = sums._[i] + (e < -32 ? 0.4 : -1.5)
    let sq = 0
    for (let b = 0; b < BANDS; b++) {
      total[i + 1][b] = total[i][b] + tones[i][b]
      sq += tones[i][b] ** 2
    }
    total[i + 1][BANDS] = total[i][BANDS] + sq
  }
  /** 这一段里音色有多不一致。元音应该前后一致，变了就说明已经是下一个音。 */
  const mess = (a: number, b: number) => {
    let s = 0
    for (let k = 0; k < BANDS; k++) s += (total[b][k] - total[a][k]) ** 2
    return total[b][BANDS] - total[a][BANDS] - s / (b - a)
  }
  let live = 0
  for (let i = 0; i < n; i++) if (loud[i] > -32) live++
  const pace = (live * HOP) / sounds.reduce((s, x) => s + x.len, 0) // 这段声音比平常说话慢几倍
  const list: { c: '_' | Sound['c']; len: number; glide?: Sound['glide']; soft?: boolean }[] = [{ c: '_', len: 0 }, ...sounds, { c: '_', len: 0 }]
  let best = new Float64Array(n + 1).fill(-Infinity)
  best[0] = 0
  const from: Int32Array[] = []
  list.forEach(({ c, len, glide, soft }) => {
    const sum = sums[soft ? 'w' : c]
    const next = new Float64Array(n + 1).fill(-Infinity)
    const back = new Int32Array(n + 1)
    const want = (len * pace) / HOP
    const least = c === '_' ? 0 : c === 'v' ? 6 : 3
    const most = c === '_' ? n : Math.ceil(want * 5)
    for (let t = least; t <= n; t++)
      for (let d = least; d <= Math.min(t, most); d++) {
        if (best[t - d] === -Infinity) continue
        let s = best[t - d] + sum[t] - sum[t - d]
        if (c !== '_') s -= K.d * Math.log(d / want) ** 2
        if (c === 'v') s -= K.m * (glide ? K.g : 1) * mess(t - d, t)
        if (s > next[t]) ((next[t] = s), (back[t] = t - d))
      }
    best = next
    from.push(back)
  })
  const cuts = [n]
  for (let j = list.length - 1; j >= 0; j--) cuts.unshift(from[j][cuts[0]])
  return Array.from({ length: P }, (_, j) => [cuts[j + 1], cuts[j + 2]])
}

/** 声带每振动一次记一个位置；没有音高的地方每 5 毫秒记一个。 */
function marksOf(x: Float32Array, rate: number, { n, loud, midi }: Look) {
  const hop = rate * HOP
  const frame = (t: number) => Math.max(0, Math.min(n - 1, Math.floor(t / hop)))
  const period = (t: number) => rate / (440 * 2 ** ((midi[frame(t)] - 69) / 12))
  const at = (t: number) => x[Math.round(t)] ?? 0
  /** 从 a 出发，找和 a 那一圈最像的下一圈（dir=1）或上一圈。 */
  const next = (a: number, dir: number) => {
    const p = period(a)
    const half = p / 2
    const like = (c: number) => {
      let [s, q, r] = [0, 1e-9, 1e-9]
      for (let k = -half; k <= half; k++) {
        const [u, v] = [at(a + k), at(c + k)]
        s += u * v
        q += u * u
        r += v * v
      }
      return s / Math.sqrt(q * r) - 0.6 * (Math.abs(c - a) / p - 1) ** 2
    }
    let [top, best] = [-9, a + dir * p]
    for (let d = Math.floor(p * 0.82); d <= Math.ceil(p * 1.2); d++) {
      const s = like(a + dir * d)
      if (s > top) [top, best] = [s, a + dir * d]
    }
    // 两个采样之间的位置也算出来，不然音高会抖
    const [l, r] = [like(best - 1), like(best + 1)]
    const bend = l + r - 2 * top
    return best + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * bend))) : 0)
  }
  const out: { at: number; voiced: boolean }[] = []
  for (let i = 0; i < n; ) {
    let k = i
    while (k < n && !!midi[k] === !!midi[i]) k++
    const [from, to] = [i * hop, k * hop]
    if (midi[i]) {
      // 从最响的地方开始找声带合上的那一下，再往两边一圈一圈地数
      let peak = i
      for (let j = i; j < k; j++) if (loud[j] > loud[peak]) peak = j
      const c = (peak + 0.5) * hop
      const p = period(c)
      let start = c
      for (let t = c - p / 2; t < c + p / 2; t++) if (Math.abs(at(t)) > Math.abs(at(start))) start = Math.round(t)
      const run = [start]
      for (let t = next(start, -1); t > from; t = next(t, -1)) run.unshift(t)
      for (let t = next(start, 1); t < to; t = next(t, 1)) run.push(t)
      for (const t of run) if (!out.length || t > out.at(-1)!.at + hop * 0.3) out.push({ at: t, voiced: true })
    } else for (let t = from + hop / 2; t < to; t += hop) if (!out.length || t > out.at(-1)!.at + hop * 0.5) out.push({ at: t, voiced: false })
    i = k
  }
  return out
}

/** 采样之间的值，三次插值。 */
function sample(x: Float32Array, t: number) {
  const i = Math.floor(t)
  const f = t - i
  const [a, b, c, d] = [x[i - 1] ?? 0, x[i] ?? 0, x[i + 1] ?? 0, x[i + 2] ?? 0]
  return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))
}

/** 每 5 毫秒一个音高：音和音之间滑过去，长音后半段带一点颤音，再加一点点不稳，才像人唱的。 */
function curveOf(notes: Tone[], total: number, lead: number) {
  const n = Math.ceil(total / HOP) + 1
  const raw = new Float32Array(n)
  let k = 0
  for (let i = 0; i < n; i++) {
    const t = i * HOP - lead
    while (k + 1 < notes.length && t >= notes[k + 1][0]) k++
    raw[i] = notes[k][2]
  }
  const blur = (list: Float32Array, r: number) => list.map((_, i) => {
    let s = 0
    for (let j = i - r; j <= i + r; j++) s += list[Math.max(0, Math.min(n - 1, j))]
    return s / (2 * r + 1)
  })
  const line = blur(blur(raw, 4), 4)
  let drift = 0
  let phase = 0
  notes.forEach(([at, len], j) => {
    const end = notes[j + 1]?.[0] ?? total - lead
    if (Math.max(len, end - at) < 0.45) return
    for (let i = Math.round((at + lead) / HOP); i < Math.min(n, (end + lead) / HOP); i++) {
      const t = i * HOP - lead - at
      phase += 2 * Math.PI * 5.4 * HOP
      line[i] += 0.28 * Math.sin(phase) * Math.max(0, Math.min(1, (t - 0.25) / 0.25)) * Math.max(0, Math.min(1, (end - at - t) / 0.1))
    }
  })
  let seed = 7
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647
    drift += (seed / 2147483647 - 0.5) * 0.05 - drift * 0.06
    line[i] += drift
  }
  return line
}

/** 去掉头尾的安静部分，各留 60 毫秒。 */
function tight(x: Float32Array, rate: number) {
  const size = Math.round(rate * 0.01)
  const loud: number[] = []
  for (let i = 0; i + size <= x.length; i += size) loud.push(x.subarray(i, i + size).reduce((s, v) => s + v * v, 0))
  const least = Math.max(...loud) * 1e-4
  return x.subarray(Math.max(0, loud.findIndex((v) => v > least) - 6) * size, (loud.findLastIndex((v) => v > least) + 7) * size)
}

/**
 * voice 是读这个词的声音，tune 是这个词的旋律（秒，从 0 开始），dur 是一共唱多久。
 * 旋律离这个人平常说话的高度太远时，整个移高或移低八度。听不出元音时返回 null。
 */
export function sing(voice: Float32Array, rate: number, sounds: Sound[], tune: Tone[], dur: number): Float32Array | null {
  const x = tight(voice, rate)
  const look = lookAt(x, rate)
  const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0
  const up = 12 * Math.round((middle([...look.midi].filter(Boolean)) + 4 - middle(tune.map((n) => n[2]))) / 12)
  const notes = tune.map(([at, len, midi]): Tone => [at, len, midi + up])
  const spans = align(look, sounds)
  // 每个音节的元音。读成气音的没法唱，它的拍子让给前面的音节
  const cores: { from: number; to: number; beats: number; glide?: Sound['glide'] }[] = []
  let spare = 0
  sounds.forEach((s, j) => {
    if (s.c !== 'v') return
    let [a, b] = spans[j]
    let peak = -99
    for (let i = a; i < b; i++) if (look.midi[i]) peak = Math.max(peak, look.loud[i])
    const good = (i: number) => look.midi[i] > 0 && look.loud[i] > peak - 14
    while (a < b && !good(a)) a++
    while (b > a && !good(b - 1)) b--
    if (b - a < 7) {
      if (cores.length) cores.at(-1)!.beats += s.beats
      else spare += s.beats
    } else {
      cores.push({ from: a * HOP, to: b * HOP, beats: s.beats + spare, glide: s.glide })
      spare = 0
    }
  })
  if (!cores.length || !notes.length) return null

  // 每个元音从哪一刻开始唱：按拍子分，附近有新的音就对准它
  const beats = cores.reduce((s, c) => s + c.beats, 0)
  let sum = 0
  const start = cores.map((c, i) => {
    const t = (dur * sum) / beats
    sum += c.beats
    const near = notes.map((x) => x[0]).reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a), Infinity)
    return i && Math.abs(near - t) < (0.35 * dur) / beats ? near : t
  })
  // 音色稳不稳：1 是稳定的元音，接近 0 是正在从一个音变到另一个音
  const calm = Float32Array.from({ length: look.n }, (_, i) => {
    const [a, b] = [look.tone[Math.max(0, i - 3)], look.tone[Math.min(look.n - 1, i + 3)]]
    return 1 / (1 + (a.reduce((s, v, k) => s + Math.abs(v - b[k]), 0) / BANDS / 3) ** 3)
  })
  // 唱的时间 → 读的时间。辅音照原来的速度；元音里越稳定的地方拉得越长，滑过去的地方照旧
  const first = Math.max(0, spans[0][0] * HOP - 0.02)
  const lead = Math.min(0.35, cores[0].from - first) + 0.02
  const map: [number, number][] = [[0, cores[0].from - lead]]
  cores.forEach((c, i) => {
    const next = cores[i + 1]
    const gap = next ? next.from - c.to : 0
    const room = (next ? start[i + 1] : dur) - start[i]
    const end = start[i] + room - Math.min(gap, room * 0.55)
    const [a, b] = [Math.round(c.from / HOP), Math.round(c.to / HOP)]
    const weight = Array.from({ length: b - a }, (_, k) => calm[a + k] * Math.min(1, (k + 1) / 6, (b - a - k) / 6) * (c.glide === 'off' && k > (b - a) * 0.5 ? 0.15 : 1) + 0.01)
    const all = weight.reduce((s, w) => s + w, 0)
    const more = end - start[i] - (b - a) * HOP
    let t = lead + start[i]
    weight.forEach((w, k) => {
      map.push([t, (a + k) * HOP])
      t += more > 0 ? HOP + (more * w) / all : (end - start[i]) / (b - a)
    })
    map.push([lead + end, c.to])
  })
  const last = spans.at(-1)![1] * HOP
  const tail = sounds.at(-1)!.c === 'v' ? 0.02 : Math.min(0.3, Math.max(0.02, last - cores.at(-1)!.to))
  map.push([lead + dur + tail, cores.at(-1)!.to + tail])
  const total = lead + dur + tail + 0.03
  let seg = 0
  const read = (t: number) => {
    while (seg < map.length - 2 && t > map[seg + 1][0]) seg++
    const [[t0, s0], [t1, s1]] = [map[seg], map[seg + 1]]
    return t1 > t0 ? s0 + ((s1 - s0) * (t - t0)) / (t1 - t0) : s1
  }
  /** 拉长时在原地附近来回走，每趟的远近不一样，不然同一圈重复几遍，听起来像机器。 */
  const sway = (t: number, s: number) => {
    const c = cores.find((c) => s > c.from && s < c.to)
    if (!c) return 0
    const lap = t / 0.08
    const p = lap % 1
    const wide = Math.min(0.012 + 0.014 * ((Math.floor(lap) * 0.618) % 1), s - c.from, c.to - s)
    return wide * calm[Math.min(look.n - 1, Math.floor(s / HOP))] * (p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4)
  }

  const marks = marksOf(x, rate, look)
  const pitch = curveOf(notes, total, lead)
  const out = new Float32Array(Math.ceil(total * rate))
  // 每个元音唱得一样响，读到词尾变轻的也补回来；辅音跟着旁边的元音
  const hop = rate * HOP
  const force = Float32Array.from({ length: look.n }, (_, i) => {
    let s = 0
    const [a, b] = [Math.max(0, Math.round((i - 4) * hop)), Math.min(x.length, Math.round((i + 5) * hop))]
    for (let k = a; k < b; k++) s += x[k] ** 2
    return Math.sqrt(s / Math.max(1, b - a))
  })
  const inside = cores.flatMap((c) => [...force.subarray(Math.round(c.from / HOP), Math.round(c.to / HOP))]).sort((a, b) => a - b)
  const even = inside[Math.floor(inside.length * 0.6)]
  const edge = (i: number) => Math.max(0.4, Math.min(3, even / (force[Math.max(0, Math.min(look.n - 1, i))] || 1)))
  const gain = (s: number) => {
    const i = Math.floor(s / HOP)
    const k = cores.findIndex((c) => s < c.to)
    const [next, prev] = [cores[k], cores[k < 0 ? cores.length - 1 : k - 1]]
    if (next && s >= next.from) return edge(i)
    const [a, b] = [prev && edge(Math.round(prev.to / HOP) - 1), next && edge(Math.round(next.from / HOP))]
    const mix = prev && next ? a! + ((b! - a!) * (s - prev.to)) / (next.from - prev.to || 1) : (a ?? b)!
    return Math.min(1.6, mix)
  }
  let j = 0
  for (let t = 0; t < out.length; ) {
    const s = read(t / rate)
    const want = (s + sway(t / rate, s)) * rate
    while (j + 1 < marks.length && Math.abs(marks[j + 1].at - want) <= Math.abs(marks[j].at - want)) j++
    while (j > 0 && Math.abs(marks[j - 1].at - want) < Math.abs(marks[j].at - want)) j--
    const m = marks[j]
    const left = Math.min(rate * 0.02, m.at - (marks[j - 1]?.at ?? m.at - rate * HOP))
    const right = Math.min(rate * 0.02, (marks[j + 1]?.at ?? m.at + rate * HOP) - m.at)
    const step = m.voiced ? rate / (440 * 2 ** ((pitch[Math.min(pitch.length - 1, Math.round(t / rate / HOP))] - 69) / 12)) : right
    const g = gain(s) * (m.voiced ? Math.sqrt(step / ((left + right) / 2)) : 1)
    for (let k = Math.ceil(t - left); k < t + right; k++) {
      if (k < 0 || k >= out.length) continue
      const d = k - t
      out[k] += g * (0.5 + 0.5 * Math.cos((Math.PI * d) / (d < 0 ? left : right))) * sample(x, m.at + d)
    }
    t += step
  }
  // 开头结尾收干净：词尾是元音就慢一点收
  const fade = Math.round(rate * (tail > 0.03 ? 0.03 : 0.12))
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= (i / fade) ** 1.5
  for (let i = 0; i < rate * 0.005; i++) out[i] *= i / (rate * 0.005)
  return out
}
