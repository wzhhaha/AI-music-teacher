// 升降调，速度不变。做法是 WSOLA：把声音切成互相重叠的小段，用别的速度念出来，
// 每段的起点挪一点点，让它和上一段的波形对齐，接缝就听不出来。
declare const sampleRate: number
declare class AudioWorkletProcessor {
  port: MessagePort
}
declare function registerProcessor(name: string, type: unknown): void

const SIZE = 1 << 15
const MASK = SIZE - 1
const HALF = 128 * Math.round((0.032 * sampleRate) / 128) // 每段一半的长度，约 32 毫秒
const SEEK = Math.round(0.0065 * sampleRate) // 起点最多挪这么远：够对齐 77 Hz 的低音
const DELAY = Math.ceil(HALF * 1.7) + SEEK + 8
const FADE = Float32Array.from({ length: HALF }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / HALF))

class Shift extends AudioWorkletProcessor {
  static parameterDescriptors = [{ name: 'ratio', defaultValue: 1, minValue: 0.5, maxValue: 1.7, automationRate: 'k-rate' }]
  ring = [new Float32Array(SIZE), new Float32Array(SIZE)]
  sum = new Float32Array(SIZE) // 两个声道相加，用来对齐
  wrote = 0
  at = 0 // 当前半段念到第几个
  old = { p: 0, r: 1 } // 正在淡出的一段，p 是后半段的起点
  now = { p: 0, r: 1 } // 正在淡入的一段

  read(b: Float32Array, x: number) {
    const i = Math.floor(x)
    const f = x - i
    const [a, c, d, e] = [b[(i - 1) & MASK], b[i & MASK], b[(i + 1) & MASK], b[(i + 2) & MASK]]
    return c + 0.5 * f * (d - a + f * (2 * a - 5 * c + 4 * d - e + f * (3 * (c - d) + e - a)))
  }
  /** 找一个起点，让新的一段和旧的一段波形最像。 */
  match(want: number, r: number) {
    const { p, r: q } = this.old
    const like = (x: number, step: number) => {
      let [ab, bb] = [0, 1e-9]
      for (let i = 0; i < HALF; i += step) {
        const a = this.sum[Math.round(p + i * q) & MASK]
        const b = this.sum[Math.round(x + i * r) & MASK]
        ab += a * b
        bb += b * b
      }
      return ab / Math.sqrt(bb)
    }
    let best = want
    let top = like(want, 6) * 1.0001 + 1e-9 // 一样好时不挪
    for (let d = -SEEK; d <= SEEK; d += 6) {
      const v = like(want + d, 6)
      if (v > top) (top = v), (best = want + d)
    }
    const near = best
    top = like(near, 2)
    for (let d = -5; d <= 5; d++) {
      const v = like(near + d, 2)
      if (v > top) (top = v), (best = near + d)
    }
    return best
  }
  process([input]: Float32Array[][], [out]: Float32Array[][], { ratio }: Record<string, Float32Array>) {
    const n = out[0].length
    for (let i = 0; i < n; i++) {
      const w = (this.wrote + i) & MASK
      const l = input[0]?.[i] ?? 0
      const r = input[1]?.[i] ?? l
      this.ring[0][w] = l
      this.ring[1][w] = r
      this.sum[w] = l + r
    }
    for (let i = 0; i < n; i++) {
      if (this.at === HALF) {
        this.at = 0
        this.old = { p: this.now.p + HALF * this.now.r, r: this.now.r }
        const r = ratio[0]
        // 不管升还是降，每段的正中间都落在同一个时刻，节拍不会乱
        this.now = { p: this.match(this.wrote + i - DELAY + Math.round(HALF * (1 - r)), r), r }
      }
      const g = FADE[this.at]
      for (let c = 0; c < out.length; c++) out[c][i] = (1 - g) * this.read(this.ring[c & 1], this.old.p + this.at * this.old.r) + g * this.read(this.ring[c & 1], this.now.p + this.at * this.now.r)
      this.at++
    }
    this.wrote += n
    return true
  }
  constructor() {
    super()
    this.port.onmessage = () => [...this.ring, this.sum].forEach((x) => x.fill(0)) // 重新接上时，忘掉之前的声音
  }
}
registerProcessor('shift', Shift)
export {}
