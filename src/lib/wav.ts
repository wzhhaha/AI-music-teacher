/** 单声道声音 → 16 位 WAV。peak 是最响处要到多大，0 表示不改音量。 */
export function toWav(pcm: Float32Array, rate: number, peak = 0.86): Uint8Array {
  const view = new DataView(new ArrayBuffer(44 + pcm.length * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + pcm.length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, pcm.length * 2, true)
  let top = 0
  for (const v of pcm) top = Math.max(top, Math.abs(v))
  const k = top && peak ? peak / top : 1
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i] * k)) * 32767, true)
  return new Uint8Array(view.buffer)
}
