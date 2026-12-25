// 关掉原唱：流行歌的人声几乎都放在正中间，左右声道里一模一样，乐器则分在两边。
// 把声音切成互相重叠的小段，逐个频率比较左右声道，算出正中间、又在人声音域里的那一份，再从两边减掉。
import { makeFft } from './fft'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  port: MessagePort
}
declare function registerProcessor(name: string, type: unknown): void

const N = 4096 // 一段约 90 毫秒：再短分不清低音，再长鼓点会糊。声音因此晚这么久出来
const MASK = N - 1
const HOP = N / 4
const WIN = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
/** 每个频率去掉多少：贝斯、底鼓和镲片也在正中间，要留着。 */
const BAND = Float32Array.from({ length: N / 2 }, (_, k) => {
  const f = (k * sampleRate) / N
  const ramp = (from: number, to: number) => Math.max(0, Math.min(1, (f - from) / (to - from)))
  return ramp(110, 190) * (1 - ramp(11000, 15000))
})
const LOW = BAND.findIndex((g) => g > 0)
const HIGH = BAND.findLastIndex((g) => g > 0)

const fft = makeFft(N) // 左声道放在 re，右声道放在 im，一次算完两个声道

/** 从合在一起的结果里拆出左右两个声道的一个频率：左实、左虚、右实、右虚。 */
const halves = (re: Float32Array, im: Float32Array, k: number) => {
  const m = N - k
  return [(re[k] + re[m]) / 2, (im[k] - im[m]) / 2, (im[k] + im[m]) / 2, (re[m] - re[k]) / 2]
}

const SLOW = 1 - Math.exp(-1 / (1.5 * sampleRate)) // 判断是不是单声道时，看最近一两秒
const FADE = 1 / (0.06 * sampleRate)
const TRACK = 1 - Math.exp(-HOP / (0.06 * sampleRate)) // 每个频率的左右声道关系，看最近 60 毫秒

class Voice extends AudioWorkletProcessor {
  ring = [new Float32Array(N), new Float32Array(N)] // 最近 N 个输入
  sum = [new Float32Array(N), new Float32Array(N)] // 去掉人声后，正在一段段叠加的输出
  re = new Float32Array(N)
  im = new Float32Array(N)
  ll = new Float32Array(N / 2) // 左声道的能量
  rr = new Float32Array(N / 2) // 右声道的能量
  lr = new Float32Array(N / 2) // 两边共有的能量
  at = 0
  mix = 1 // 1 = 去掉人声，0 = 原声
  mid = 0
  side = 0
  heard = 0 // 有声音的时间
  mono = false

  frame() {
    const { re, im, at } = this
    const [l, r] = this.ring
    for (let i = 0; i < N; i++) {
      const j = (at + i) & MASK
      re[i] = l[j] * WIN[i]
      im[i] = r[j] * WIN[i]
    }
    fft(re, im)
    const { ll, rr, lr } = this
    for (let k = LOW - 1; k <= HIGH + 1; k++) {
      const [x, y, u, v] = halves(re, im, k)
      ll[k] += TRACK * (x * x + y * y - ll[k])
      rr[k] += TRACK * (u * u + v * v - rr[k])
      lr[k] += TRACK * (x * u + y * v - lr[k])
    }
    for (let k = LOW; k <= HIGH; k++) {
      const a = ll[k - 1] + ll[k] + ll[k + 1]
      const b = rr[k - 1] + rr[k] + rr[k + 1]
      const both = Math.min(a, b, lr[k - 1] + lr[k] + lr[k + 1])
      if (both <= 1e-12) continue
      // 两边各自多出来的声音就是伴奏。哪边的伴奏少，就更相信哪边，这样算出来的人声最干净
      const tiny = 1e-9 * (a + b)
      const p = a - both + tiny
      const q = b - both + tiny
      const g = (BAND[k] * both) / (p * q + both * (p + q))
      const [x, y, u, v] = halves(re, im, k)
      const cr = g * (q * x + p * u)
      const ci = g * (q * y + p * v)
      re[k] -= cr - ci
      im[k] -= ci + cr
      re[N - k] -= cr + ci
      im[N - k] -= cr - ci
    }
    fft(im, re) // 实部虚部对调，就是反变换
    const [a, b] = this.sum
    for (let i = 0; i < N; i++) {
      const j = (at + i) & MASK
      const g = WIN[i] / (1.5 * N)
      a[j] += re[i] * g
      b[j] += im[i] * g
    }
  }
  process([input]: Float32Array[][], [out]: Float32Array[][]) {
    const [l, r = l] = input
    const n = out[0].length
    for (let i = 0; i < n; i++) {
      const p = this.at
      const x = l?.[i] ?? 0
      const y = r?.[i] ?? 0
      this.mix += Math.max(-FADE, Math.min(FADE, +!this.mono - this.mix))
      for (let c = 0; c < out.length; c++) {
        out[c][i] = (1 - this.mix) * this.ring[c & 1][p] + this.mix * this.sum[c & 1][p]
        this.sum[c & 1][p] = 0
      }
      this.ring[0][p] = x
      this.ring[1][p] = y
      this.at = (p + 1) & MASK
      this.mid += SLOW * ((x + y) * (x + y) - this.mid)
      this.side += SLOW * ((x - y) * (x - y) - this.side)
      if (this.mid > 1e-5) this.heard++
      if (this.at % HOP === 0) this.frame()
    }
    if (this.heard > 1.5 * sampleRate) {
      const mono = this.side < 0.002 * this.mid // 两边几乎一样，去掉中间就什么都不剩了，改放原声
      if (mono !== this.mono) this.port.postMessage((this.mono = mono))
    }
    return true
  }
  /** 换歌或重新接上时，忘掉之前的声音。 */
  reset() {
    for (const x of [...this.ring, ...this.sum, this.ll, this.rr, this.lr]) x.fill(0)
    this.heard = this.mid = this.side = 0
    this.mono = false
    this.mix = 1
  }
  constructor() {
    super()
    this.port.onmessage = () => this.reset()
  }
}
registerProcessor('voice', Voice)
export {}
