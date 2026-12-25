/** 傅里叶变换，n 是 2 的整数次方。返回的函数直接改传进去的实部和虚部。 */
export function makeFft(n: number) {
  const cos = Float32Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n))
  const sin = Float32Array.from({ length: n / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / n))
  const flip = Uint16Array.from({ length: n }, (_, i) => {
    let r = 0
    for (let b = 1, x = i; b < n; b <<= 1, x >>= 1) r = (r << 1) | (x & 1)
    return r
  })
  return (re: Float32Array, im: Float32Array) => {
    for (let i = 0; i < n; i++) {
      const j = flip[i]
      if (j <= i) continue
      const [a, b] = [re[i], im[i]]
      re[i] = re[j]
      im[i] = im[j]
      re[j] = a
      im[j] = b
    }
    for (let half = 1, step = n / 2; half < n; half <<= 1, step >>= 1)
      for (let i = 0; i < n; i += half * 2)
        for (let j = 0, t = 0; j < half; j++, t += step) {
          const p = i + j
          const q = p + half
          const x = re[q] * cos[t] + im[q] * sin[t]
          const y = im[q] * cos[t] - re[q] * sin[t]
          re[q] = re[p] - x
          im[q] = im[p] - y
          re[p] += x
          im[p] += y
        }
  }
}
