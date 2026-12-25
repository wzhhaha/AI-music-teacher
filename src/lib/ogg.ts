// 把声音压成 Ogg Opus 文件：编码由浏览器完成，这里只负责一段段装进文件。一分钟约 1.2 MB。
const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let r = i << 24
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1
  return r
})
const STEP = 960 // 一个包 20 毫秒。Opus 里的时间一律按 48 kHz 数
const text = (s: string) => [...s].map((c) => c.charCodeAt(0))

function page(kind: number, time: number, index: number, packets: Uint8Array[]) {
  const sizes = packets.flatMap((p) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255])
  const head = 27 + sizes.length
  const out = new Uint8Array(packets.reduce((n, p) => n + p.length, head))
  const view = new DataView(out.buffer)
  out.set([...text('OggS'), 0, kind])
  view.setBigUint64(6, BigInt(time), true)
  view.setUint32(14, 1, true) // 流的编号，一个文件里只有一条
  view.setUint32(18, index, true)
  out[26] = sizes.length
  out.set(sizes, 27)
  let at = head
  for (const p of packets) (out.set(p, at), (at += p.length))
  let crc = 0
  for (const b of out) crc = (crc << 8) ^ CRC[(crc >>> 24) ^ b]
  view.setUint32(22, crc, true)
  return out
}

/** 把一个个包分到页里。一页最多一秒，长度表也不能超过 255 格（包越大占的格越多）。 */
export function pagesOf(info: Uint8Array, packets: Uint8Array[], total: number) {
  const pages = [page(2, 0, 0, [info]), page(0, 0, 1, [Uint8Array.from([...text('OpusTags'), 4, 0, 0, 0, ...text('AIJC'), 0, 0, 0, 0])])]
  let from = 0
  let used = 0
  packets.forEach((p, i) => {
    used += Math.floor(p.length / 255) + 1
    const last = i === packets.length - 1
    const more = last ? 0 : Math.floor(packets[i + 1].length / 255) + 1
    if (!last && i + 1 - from < 50 && used + more <= 255) return
    pages.push(page(last ? 4 : 0, last ? Math.min(total, packets.length * STEP) : (i + 1) * STEP, pages.length, packets.slice(from, i + 1)))
    from = i + 1
    used = 0
  })
  return pages
}

/** 边算边压：add 加进一段左右声道，end 取回整个文件。 */
export function oggWriter(rate: number, bitrate = 160000) {
  const packets: Uint8Array[] = []
  let info: Uint8Array | undefined
  let fail: Error | undefined
  let count = 0
  const enc = new AudioEncoder({
    output(chunk, meta) {
      const b = new Uint8Array(chunk.byteLength)
      chunk.copyTo(b)
      packets.push(b)
      const d = meta?.decoderConfig?.description
      if (d) info ??= new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer : d as ArrayBuffer).slice()
    },
    error: (e) => (fail = e),
  })
  enc.configure({ codec: 'opus', sampleRate: rate, numberOfChannels: 2, bitrate })
  return {
    add([left, right]: Float32Array[]) {
      const data = new Float32Array(left.length * 2)
      data.set(left)
      data.set(right, left.length)
      const part = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfChannels: 2, numberOfFrames: left.length, timestamp: Math.round((count / rate) * 1e6), data })
      count += left.length
      enc.encode(part)
      part.close()
    },
    async end(): Promise<Uint8Array> {
      await enc.flush()
      enc.close()
      if (fail) throw fail
      if (!info || String.fromCharCode(...info.subarray(0, 8)) !== 'OpusHead') throw new Error('这台电脑压不了声音。')
      const skip = info[10] | (info[11] << 8) // 开头这么多是编码器的准备时间，播放时跳过
      const total = skip + Math.round((count / rate) * 48000)
      return new Uint8Array(await new Blob(pagesOf(info, packets, total) as BlobPart[]).arrayBuffer())
    },
  }
}
