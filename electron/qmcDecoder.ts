// QQ 音乐本地加密格式无损解壳器：
// - QMCv1 静态加密：.qmc0 / .qmc3 / .qmcflac / .qmcogg / .bkcmp3 / .bkcflac / .tkm
// - QMCv2 内嵌 ekey：.mflac / .mflac0 / .mgg / .mgg1（解析 QTag / 尾部长度 + TC-TEA 解密 ekey + Map256 / RC4-5120 流式无损还原）
// - 新版无内嵌 key（STag / musicex）：识别并返回 needsEkey 提示，支持手动填入 ekey 解密或引导通过 QQ 音乐重新无损下载。
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, extname } from 'node:path'
import { Transform } from 'node:stream'

const CHUNK_SIZE = 64 * 1024

export const QMCV1_EXTS = new Set(['qmc0', 'qmc3', 'qmcflac', 'qmcogg', 'bkcmp3', 'bkcflac', 'tkm'])
export const QMCV2_EXTS = new Set(['mflac', 'mflac0', 'mgg', 'mgg1'])

/** QMCv1 256 字节静态密钥盒。 */
const STATIC_CIPHER_BOX = new Uint8Array([
  0x77, 0x48, 0x32, 0x73, 0xde, 0xf2, 0xc0, 0xc8, 0x95, 0xec, 0x30, 0xb2, 0x51, 0xc3, 0xe1, 0xa0,
  0x9e, 0xe6, 0x9d, 0xcf, 0xfa, 0x7f, 0x14, 0xd1, 0xce, 0xb8, 0xdc, 0xc3, 0x4a, 0x67, 0x93, 0xd6,
  0x28, 0xc2, 0x91, 0x70, 0xca, 0x8d, 0xa2, 0xa4, 0xf0, 0x08, 0x61, 0x90, 0x7e, 0x6f, 0xa2, 0xe0,
  0xeb, 0xae, 0x3e, 0xb6, 0x67, 0xc7, 0x92, 0xf4, 0x91, 0xb5, 0xf6, 0x6c, 0x5e, 0x84, 0x40, 0xf7,
  0xf3, 0x1b, 0x02, 0x7f, 0xd5, 0xab, 0x41, 0x89, 0x28, 0xf4, 0x25, 0xcc, 0x52, 0x11, 0xad, 0x43,
  0x68, 0xa6, 0x41, 0x8b, 0x84, 0xb5, 0xff, 0x2c, 0x92, 0x4a, 0x26, 0xd8, 0x47, 0x6a, 0x7c, 0x95,
  0x61, 0xcc, 0xe6, 0xcb, 0xbb, 0x3f, 0x47, 0x58, 0x89, 0x75, 0xc3, 0x75, 0xa1, 0xd9, 0xaf, 0xcc,
  0x08, 0x73, 0x17, 0xdc, 0xaa, 0x9a, 0xa2, 0x16, 0x41, 0xd8, 0xa2, 0x06, 0xc6, 0x8b, 0xfc, 0x66,
  0x34, 0x9f, 0xcf, 0x18, 0x23, 0xa0, 0x0a, 0x74, 0xe7, 0x2b, 0x27, 0x70, 0x92, 0xe9, 0xaf, 0x37,
  0xe6, 0x8c, 0xa7, 0xbc, 0x62, 0x65, 0x9c, 0xc2, 0x08, 0xc9, 0x88, 0xb3, 0xf3, 0x43, 0xac, 0x74,
  0x2c, 0x0f, 0xd4, 0xaf, 0xa1, 0xc3, 0x01, 0x64, 0x95, 0x4e, 0x48, 0x9f, 0xf4, 0x35, 0x78, 0x95,
  0x7a, 0x39, 0xd6, 0x6a, 0xa0, 0x6d, 0x40, 0xe8, 0x4f, 0xa8, 0xef, 0x11, 0x1d, 0xf3, 0x1b, 0x3f,
  0x3f, 0x07, 0xdd, 0x6f, 0x5b, 0x19, 0x30, 0x19, 0xfb, 0xef, 0x0e, 0x37, 0xf0, 0x0e, 0xcd, 0x16,
  0x49, 0xfe, 0x53, 0x47, 0x13, 0x1a, 0xbd, 0xa4, 0xf1, 0x40, 0x19, 0x60, 0x0e, 0xed, 0x68, 0x09,
  0x06, 0x5f, 0x4d, 0xcf, 0x3d, 0x1a, 0xfe, 0x20, 0x77, 0xe4, 0xd9, 0xda, 0xf9, 0xa4, 0x2b, 0x76,
  0x1c, 0x71, 0xdb, 0x00, 0xbc, 0xfd, 0x0c, 0x6c, 0xa5, 0x47, 0xf7, 0xf6, 0x00, 0x79, 0x4a, 0x11,
])

const ENCV2_PREFIX = 'QQMusic EncV2,Key:'
const ENCV2_KEY1 = Buffer.from([0x33, 0x38, 0x36, 0x5a, 0x4a, 0x59, 0x21, 0x40, 0x23, 0x2a, 0x24, 0x25, 0x5e, 0x26, 0x29, 0x28])
const ENCV2_KEY2 = Buffer.from([0x2a, 0x2a, 0x23, 0x21, 0x28, 0x29, 0x58, 0x59, 0x31, 0x32, 0x33, 0x24, 0x25, 0x5e, 0x26, 0x2a])

export interface QmcStreamCipher {
  decrypt(buf: Uint8Array, offset: number): void
}

/* ---------- 1. QMCv1 StaticCipher ---------- */
export class QmcStaticCipher implements QmcStreamCipher {
  getMask(offset: number): number {
    let idx = offset
    if (idx > 0x7fff) idx %= 0x7fff
    return STATIC_CIPHER_BOX[(idx * idx + 27) & 0xff]
  }

  decrypt(buf: Uint8Array, offset: number): void {
    for (let i = 0; i < buf.length; i++) {
      buf[i] ^= this.getMask(offset + i)
    }
  }
}

/* ---------- 2. QMCv2 Map256 Cipher (key.length <= 300) ---------- */
export class QmcMapCipher implements QmcStreamCipher {
  private readonly key: Uint8Array
  private readonly n: number

  constructor(key: Uint8Array) {
    if (!key.length) throw new Error('无效的 QMCv2 Map 密钥')
    this.key = key
    this.n = key.length
  }

  getMask(offset: number): number {
    let idx = offset
    if (idx > 0x7fff) idx %= 0x7fff
    const pos = (idx * idx + 71214) % this.n
    const v = this.key[pos]
    const shift = ((pos & 0x7) + 4) % 8
    return ((v << shift) | (v >>> (8 - shift))) & 0xff
  }

  decrypt(buf: Uint8Array, offset: number): void {
    for (let i = 0; i < buf.length; i++) {
      buf[i] ^= this.getMask(offset + i)
    }
  }
}

/* ---------- 3. QMCv2 RC4-5120 Cipher (key.length > 300) ---------- */
const RC4_FIRST_SEGMENT_SIZE = 128
const RC4_SEGMENT_SIZE = 5120

export class QmcRc4Cipher implements QmcStreamCipher {
  private readonly key: Uint8Array
  private readonly n: number
  private readonly box: Uint8Array
  private readonly hash: number

  constructor(key: Uint8Array) {
    if (!key.length) throw new Error('无效的 QMCv2 RC4 密钥')
    this.key = key
    this.n = key.length

    // KSA（状态盒长度等于 key.length）
    const box = new Uint8Array(this.n)
    for (let i = 0; i < this.n; i++) box[i] = i & 0xff
    let j = 0
    for (let i = 0; i < this.n; i++) {
      j = (j + box[i] + key[i % this.n]) % this.n
      const tmp = box[i]
      box[i] = box[j]
      box[j] = tmp
    }
    this.box = box

    // 计算 hash 基准
    let h = 1
    for (let i = 0; i < this.n; i++) {
      const v = key[i]
      if (v === 0) continue
      const next = (h * v) >>> 0
      if (next === 0 || next <= h) break
      h = next
    }
    this.hash = h
  }

  private getSegmentKey(id: number, seed: number): number {
    if (seed === 0) return 0
    return Math.floor((this.hash / ((id + 1) * seed)) * 100.0)
  }

  private encFirstSegment(buf: Uint8Array, bufOffset: number, fileOffset: number, len: number): void {
    for (let i = 0; i < len; i++) {
      const pos = fileOffset + i
      const idx = this.getSegmentKey(pos, this.key[pos % this.n]) % this.n
      buf[bufOffset + i] ^= this.key[idx]
    }
  }

  private encASegment(buf: Uint8Array, bufOffset: number, fileOffset: number, len: number): void {
    const segId = Math.floor(fileOffset / RC4_SEGMENT_SIZE)
    const segOffset = fileOffset % RC4_SEGMENT_SIZE
    const skipLen = (this.getSegmentKey(segId, this.key[segId % this.n]) & 0x1ff) + segOffset

    const s = new Uint8Array(this.box)
    let j = 0
    let k = 0
    for (let i = 0; i < skipLen; i++) {
      j = (j + 1) % this.n
      k = (k + s[j]) % this.n
      const tmp = s[j]
      s[j] = s[k]
      s[k] = tmp
    }
    for (let i = 0; i < len; i++) {
      j = (j + 1) % this.n
      k = (k + s[j]) % this.n
      const tmp = s[j]
      s[j] = s[k]
      s[k] = tmp
      buf[bufOffset + i] ^= s[(s[j] + s[k]) % this.n]
    }
  }

  decrypt(buf: Uint8Array, offset: number): void {
    let toProcess = buf.length
    let processed = 0
    let fileOff = offset

    if (fileOff < RC4_FIRST_SEGMENT_SIZE) {
      const len = Math.min(toProcess, RC4_FIRST_SEGMENT_SIZE - fileOff)
      this.encFirstSegment(buf, processed, fileOff, len)
      processed += len
      fileOff += len
      toProcess -= len
    }

    while (toProcess > 0) {
      const segRemain = RC4_SEGMENT_SIZE - (fileOff % RC4_SEGMENT_SIZE)
      const len = Math.min(toProcess, segRemain)
      this.encASegment(buf, processed, fileOff, len)
      processed += len
      fileOff += len
      toProcess -= len
    }
  }
}

/* ---------- 4. Tencent TC-TEA 解密 & SimpleMakeKey ---------- */
export function simpleMakeKey(salt: number, length: number): Uint8Array {
  const out = new Uint8Array(length)
  for (let i = 0; i < length; i++) {
    out[i] = Math.floor(Math.abs(Math.tan(salt + i * 0.1)) * 100.0) & 0xff
  }
  return out
}

function teaDecryptBlock(v0: number, v1: number, k: Uint32Array): [number, number] {
  const delta = 0x9e3779b9
  let sum = (delta * 16) >>> 0
  let y = v0 >>> 0
  let z = v1 >>> 0
  for (let i = 0; i < 16; i++) {
    z = (z - ((((y << 4) + k[2]) ^ (y + sum) ^ ((y >>> 5) + k[3])) >>> 0)) >>> 0
    y = (y - ((((z << 4) + k[0]) ^ (z + sum) ^ ((z >>> 5) + k[1])) >>> 0)) >>> 0
    sum = (sum - delta) >>> 0
  }
  return [y, z]
}

export function tcTeaDecrypt(cipher: Buffer, key: Buffer): Buffer {
  if (key.length !== 16) throw new Error('TC-TEA 密钥长度必须为 16 字节')
  if (cipher.length < 16 || cipher.length % 8 !== 0) {
    throw new Error('TC-TEA 密文长度不合法')
  }
  const k = new Uint32Array([
    key.readUInt32BE(0),
    key.readUInt32BE(4),
    key.readUInt32BE(8),
    key.readUInt32BE(12),
  ])

  const out = Buffer.alloc(cipher.length)
  let prevC0 = 0
  let prevC1 = 0
  let prevP0 = 0
  let prevP1 = 0

  for (let off = 0; off < cipher.length; off += 8) {
    const c0 = cipher.readUInt32BE(off)
    const c1 = cipher.readUInt32BE(off + 4)
    const [d0, d1] = teaDecryptBlock((c0 ^ prevP0) >>> 0, (c1 ^ prevP1) >>> 0, k)
    const p0 = (d0 ^ prevC0) >>> 0
    const p1 = (d1 ^ prevC1) >>> 0
    out.writeUInt32BE(p0, off)
    out.writeUInt32BE(p1, off + 4)
    prevC0 = c0
    prevC1 = c1
    prevP0 = d0
    prevP1 = d1
  }

  const padLen = out[0] & 0x7
  const start = 1 + padLen + 2
  const end = out.length - 7
  if (start > end) throw new Error('TC-TEA 解密校验失败')
  for (let i = end; i < out.length; i++) {
    if (out[i] !== 0) throw new Error('TC-TEA 尾部零校验失败，密钥可能不匹配')
  }
  return out.subarray(start, end)
}

function decryptEkeyV1(raw: Buffer): Buffer {
  if (raw.length < 16) throw new Error('ekey 数据过短')
  const simple = simpleMakeKey(106, 8)
  const teaKey = Buffer.alloc(16)
  for (let i = 0; i < 8; i++) {
    teaKey[i * 2] = simple[i]
    teaKey[i * 2 + 1] = raw[i]
  }
  const decryptedTail = tcTeaDecrypt(raw.subarray(8), teaKey)
  return Buffer.concat([raw.subarray(0, 8), decryptedTail])
}

export function decryptQmcEkey(ekeyInput: string): Buffer {
  const trimmed = String(ekeyInput || '').trim()
  if (!trimmed) throw new Error('ekey 不能为空')
  const raw = Buffer.from(trimmed, 'base64')
  const asciiPrefix = raw.subarray(0, ENCV2_PREFIX.length).toString('ascii')
  if (asciiPrefix === ENCV2_PREFIX) {
    const step1 = tcTeaDecrypt(raw.subarray(ENCV2_PREFIX.length), ENCV2_KEY1)
    const step2 = tcTeaDecrypt(step1, ENCV2_KEY2)
    // 去掉尾部可能的 0 填充
    let end = step2.length
    while (end > 0 && step2[end - 1] === 0) end--
    const v1B64 = step2.subarray(0, end).toString('ascii')
    return decryptEkeyV1(Buffer.from(v1B64, 'base64'))
  }
  return decryptEkeyV1(raw)
}

export function createQmc2Cipher(ekeyB64: string): QmcStreamCipher {
  const key = decryptQmcEkey(ekeyB64)
  if (key.length === 0) return new QmcStaticCipher()
  if (key.length <= 300) return new QmcMapCipher(key)
  return new QmcRc4Cipher(key)
}

/* ---------- 5. 文件尾解析 & 格式识别 ---------- */
export interface ParsedQmcFile {
  filePath: string
  fileSize: number
  kind: 'qmcv1' | 'qmcv2'
  sourceExt: string
  audioSize: number
  format: 'mp3' | 'flac' | 'ogg' | 'm4a'
  qqSongId: number | null
  ekey: string | null
  needsEkey: boolean
  footerNote?: string
  cipher: QmcStreamCipher | null
}

function readSlice(fd: number, pos: number, len: number): Buffer {
  if (len <= 0) return Buffer.alloc(0)
  const buf = Buffer.alloc(len)
  let got = 0
  while (got < len) {
    const r = readSync(fd, buf, got, len - got, pos + got)
    if (r <= 0) break
    got += r
  }
  return got === len ? buf : buf.subarray(0, got)
}

function defaultFormatForExt(ext: string): 'mp3' | 'flac' | 'ogg' | 'm4a' {
  if (ext === 'qmcflac' || ext === 'bkcflac' || ext === 'mflac' || ext === 'mflac0') return 'flac'
  if (ext === 'qmcogg' || ext === 'mgg' || ext === 'mgg1') return 'ogg'
  if (ext === 'tkm') return 'm4a'
  return 'mp3'
}

export function detectPlainAudioFormat(firstBytes: Buffer, fallback: 'mp3' | 'flac' | 'ogg' | 'm4a'): 'mp3' | 'flac' | 'ogg' | 'm4a' {
  if (firstBytes.length >= 4 && firstBytes.toString('ascii', 0, 4) === 'fLaC') return 'flac'
  if (firstBytes.length >= 4 && firstBytes.toString('ascii', 0, 4) === 'OggS') return 'ogg'
  if (firstBytes.length >= 3 && firstBytes.toString('ascii', 0, 3) === 'ID3') return 'mp3'
  if (firstBytes.length >= 2 && firstBytes[0] === 0xff && (firstBytes[1] & 0xe0) === 0xe0) return 'mp3'
  if (firstBytes.length >= 8 && firstBytes.toString('ascii', 4, 8) === 'ftyp') return 'm4a'
  return fallback
}

export function parseQmcFile(filePath: string, manualEkey?: string): ParsedQmcFile {
  const fileSize = statSync(filePath).size
  if (fileSize < 16) throw new Error('文件过小，不是有效的 QQ 音乐加密文件')
  const sourceExt = extname(filePath).replace(/^\./, '').toLowerCase()
  const fallbackFmt = defaultFormatForExt(sourceExt)

  if (QMCV1_EXTS.has(sourceExt)) {
    const cipher = new QmcStaticCipher()
    const fd = openSync(filePath, 'r')
    try {
      const probe = readSlice(fd, 0, Math.min(16, fileSize))
      cipher.decrypt(probe, 0)
      return {
        filePath,
        fileSize,
        kind: 'qmcv1',
        sourceExt,
        audioSize: fileSize,
        format: detectPlainAudioFormat(probe, fallbackFmt),
        qqSongId: null,
        ekey: null,
        needsEkey: false,
        cipher,
      }
    } finally {
      closeSync(fd)
    }
  }

  // QMCv2（.mflac / .mflac0 / .mgg / .mgg1）解析尾部标记
  const fd = openSync(filePath, 'r')
  try {
    let audioSize = fileSize
    let ekey: string | null = manualEkey?.trim() || null
    let qqSongId: number | null = null
    let needsEkey = false
    let footerNote: string | undefined

    const tail16 = readSlice(fd, Math.max(0, fileSize - 16), Math.min(16, fileSize))
    const tail4Str = tail16.subarray(tail16.length - 4).toString('ascii')
    const tail8Str = tail16.subarray(tail16.length - 8).toString('ascii')

    if (tail8Str === 'musicex\0' || tail16.toString('ascii').includes('musicex')) {
      // 新版 musicex 尾部（无内嵌 ekey）
      const tagSize = tail16.length >= 16 ? tail16.readUInt32LE(tail16.length - 12) : 0
      if (tagSize > 0 && tagSize < fileSize) audioSize = fileSize - tagSize
      if (!ekey) {
        needsEkey = true
        footerNote = '新版 QQ 音乐 musicex 格式不含内嵌密钥：请使用本软件登录 QQ 音乐直接重新无损下载，或手动填入该文件的 ekey 解密。'
      }
    } else if (tail4Str === 'STag') {
      const tagSize = tail16.readUInt32BE(tail16.length - 8)
      if (tagSize > 8 && tagSize < fileSize) {
        audioSize = fileSize - tagSize
        const body = readSlice(fd, fileSize - tagSize, tagSize - 8).toString('utf8')
        const m = /(\d{4,})/.exec(body)
        if (m) qqSongId = Number(m[1])
      }
      if (!ekey) {
        needsEkey = true
        footerNote = '该文件为无内嵌密钥的 STag 格式：请使用本软件登录 QQ 音乐直接重新无损下载，或手动填入 ekey 解密。'
      }
    } else if (tail4Str === 'QTag') {
      const tagSize = tail16.readUInt32BE(tail16.length - 8)
      if (tagSize > 8 && tagSize < fileSize) {
        audioSize = fileSize - tagSize
        const body = readSlice(fd, fileSize - tagSize, tagSize - 8).toString('utf8')
        const parts = body.split(',')
        if (!ekey && parts[0]?.trim()) ekey = parts[0].trim()
        if (parts[1] && /^\d+$/.test(parts[1].trim())) qqSongId = Number(parts[1].trim())
      }
    } else {
      // 旧版 QMCv2：末尾 4 字节小端为 Base64 ekey 字节长度
      const ekeyLen = tail16.readUInt32LE(tail16.length - 4)
      if (ekeyLen > 0 && ekeyLen <= 0x400 && ekeyLen + 4 < fileSize) {
        const candidate = readSlice(fd, fileSize - 4 - ekeyLen, ekeyLen).toString('ascii').trim()
        if (/^[A-Za-z0-9+/=]+$/.test(candidate)) {
          audioSize = fileSize - 4 - ekeyLen
          if (!ekey) ekey = candidate
        }
      }
    }

    let cipher: QmcStreamCipher | null = null
    let format = fallbackFmt

    if (ekey) {
      cipher = createQmc2Cipher(ekey)
      const probe = readSlice(fd, 0, Math.min(16, audioSize))
      cipher.decrypt(probe, 0)
      format = detectPlainAudioFormat(probe, fallbackFmt)
      needsEkey = false
    } else if (!needsEkey) {
      needsEkey = true
      footerNote = '未在文件尾部检测到内嵌 ekey：请使用 QQ 音乐重新无损下载，或手动输入 ekey 解密。'
    }

    return {
      filePath,
      fileSize,
      kind: 'qmcv2',
      sourceExt,
      audioSize,
      format,
      qqSongId,
      ekey,
      needsEkey,
      footerNote,
      cipher,
    }
  } finally {
    closeSync(fd)
  }
}

/** 创建任意字节区间实时解壳可读流，供转换前试听与 Range 拖拽。 */
export function createQmcDecryptedStream(parsed: ParsedQmcFile, start: number, end: number) {
  if (!parsed.cipher) throw new Error(parsed.footerNote || '该文件缺少解密密钥，无法试听。')
  const cipher = parsed.cipher
  let relOffset = start
  const raw = createReadStream(parsed.filePath, {
    start,
    end: Math.min(end, parsed.audioSize - 1),
    highWaterMark: CHUNK_SIZE,
  })
  const decryptor = new Transform({
    transform(chunk: Buffer, _enc, next) {
      const buf = Buffer.from(chunk)
      cipher.decrypt(buf, relOffset)
      relOffset += buf.length
      next(null, buf)
    },
  })
  raw.on('error', (err) => decryptor.destroy(err))
  return raw.pipe(decryptor)
}

export function decryptQmcToFile(
  inputPath: string,
  outputPath: string,
  options: {
    manualEkey?: string
    onProgress?: (done: number, total: number) => void
    isCancelled?: () => boolean
  } = {},
) {
  const parsed = parseQmcFile(inputPath, options.manualEkey)
  if (!parsed.cipher) {
    throw new Error(parsed.footerNote || '缺少有效 ekey，无法解壳此 QQ 音乐加密文件。')
  }

  mkdirSync(dirname(outputPath), { recursive: true })
  const tempPath = `${outputPath}.qmc_part_${process.pid}_${Date.now()}`
  const readFd = openSync(inputPath, 'r')
  let writeFd: number | null = null

  try {
    writeFd = openSync(tempPath, 'w')
    const chunkBuf = Buffer.allocUnsafe(CHUNK_SIZE)
    let processed = 0

    while (processed < parsed.audioSize) {
      if (options.isCancelled?.()) throw new Error('任务已取消')
      const toRead = Math.min(CHUNK_SIZE, parsed.audioSize - processed)
      const bytesRead = readSync(readFd, chunkBuf, 0, toRead, processed)
      if (bytesRead <= 0) break
      const slice = bytesRead === chunkBuf.length ? chunkBuf : chunkBuf.subarray(0, bytesRead)
      parsed.cipher.decrypt(slice, processed)
      writeSync(writeFd, slice, 0, bytesRead)
      processed += bytesRead
      options.onProgress?.(processed, parsed.audioSize)
    }

    closeSync(writeFd)
    writeFd = null

    if (existsSync(outputPath)) unlinkSync(outputPath)
    renameSync(tempPath, outputPath)

    return {
      outputPath,
      format: parsed.format,
      outputSize: statSync(outputPath).size,
      qqSongId: parsed.qqSongId,
    }
  } catch (err) {
    if (writeFd !== null) {
      try { closeSync(writeFd) } catch {}
    }
    if (existsSync(tempPath)) {
      try { unlinkSync(tempPath) } catch {}
    }
    throw err
  } finally {
    closeSync(readFd)
  }
}
