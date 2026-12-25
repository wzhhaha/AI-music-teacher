// 真实歌曲的逐词时间。有逐字时间就用它，没有就按音节数分配。
import type { LyricLine } from '../core/lyrics'
import { syllables, type Lang, type Line, type Timing } from '../data/songs'

const PER = 0.42 // 一个音节最多唱这么久；再长多半是间奏
export function timeLines(lines: Line[], lang: Lang, sync: { times: LyricLine[]; offset: number; timed: boolean }): Timing[] {
  const at = (t: number) => t + sync.offset
  return lines.map((line, i) => {
    const syl = line.words.map((w) => (w ? syllables(w, lang) : 0.4))
    const l = sync.times[i]
    if (!sync.timed || l.t === null) return { start: Infinity, end: Infinity, words: syl.map((n) => ({ s: Infinity, e: Infinity, syl: n })) }
    const start = at(l.t)
    const next = i + 1 < lines.length ? at(sync.times[i + 1].t!) : Infinity
    const total = syl.reduce((a, b) => a + b, 0) || 1
    const natural = start + Math.max(1.4, total * PER)
    // 无逐字时间且未标句尾时，在下一句前留出自然换气空隙，避免句尾词被推到整行最末端
    const gap = next - start
    const tail = l.end === undefined && !l.marks && Number.isFinite(gap) && gap > 1.8 ? Math.min(0.45, gap * 0.1) : 0
    const cap = Number.isFinite(next) ? next - tail : Infinity
    const sung = Math.min(cap, l.end !== undefined && at(l.end) > start ? at(l.end) : natural)
    // 循环时在句尾多留一点，但不带上整段间奏
    const end = Math.max(sung, Math.min(next, sung + (l.end === undefined ? 1.2 : 0.4)))
    const words = l.marks ? byMarks(line, l, at, sung) : spread(syl, start, sung)
    return { start, end, words: words.map((w, k) => ({ ...w, syl: syl[k] })) }
  })
}
function spread(syl: number[], start: number, end: number) {
  const unit = (end - start) / (syl.reduce((a, b) => a + b, 0) || 1)
  let t = start
  return syl.map((n) => ({ s: t, e: (t += n * unit) }))
}
/** 把“第几个字符在几秒”换成每个词的起止时间，中间按字数插值。 */
function byMarks(line: Line, l: LyricLine, at: (t: number) => number, sung: number) {
  const points = [...l.marks!.map(([c, t]) => [c, at(t)] as const), [l.text.length, sung] as const]
  const timeAt = (c: number) => {
    const k = Math.max(0, points.findLastIndex((p) => p[0] <= c))
    const [a, b] = [points[k], points[k + 1]]
    return !b || b[0] === a[0] ? a[1] : a[1] + ((c - a[0]) / (b[0] - a[0])) * Math.max(0, b[1] - a[1])
  }
  let c = 0
  return line.words.map((w) => {
    if (w) c = Math.max(c, l.text.indexOf(w.t, c))
    const s = timeAt(c)
    if (w) c += w.t.length
    return { s, e: Math.max(s, timeAt(c)) }
  })
}
