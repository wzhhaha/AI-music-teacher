// 网易云 .ncm 零重新编码无损解壳器（兼容老版本与 v3.0+ cover_frame_len 封面帧填充），支持 64KB 流式输出与实时解壳流。
import { createDecipheriv } from 'node:crypto'
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { basename, dirname, extname } from 'node:path'
import { Transform } from 'node:stream'
import { buildFlacHeaderAndPayloadOffset, buildMp3TagAndPayloadOffset, detectImageInfo } from './tagWriter'

export const NCM_MAGIC = Buffer.from([0x43, 0x54, 0x45, 0x4e, 0x46, 0x44, 0x41, 0x4d]) // "CTENFDAM"
export const CORE_KEY = Buffer.from([0x68, 0x7a, 0x48, 0x52, 0x41, 0x6d, 0x73, 0x6f, 0x35, 0x6b, 0x49, 0x6e, 0x62, 0x61, 0x78, 0x57])
export const META_KEY = Buffer.from([0x23, 0x31, 0x34, 0x6c, 0x6a, 0x6b, 0x5f, 0x21, 0x5c, 0x5d, 0x26, 0x30, 0x55, 0x3c, 0x27, 0x28])

const CHUNK_SIZE = 64 * 1024 // 64KB，256 的整数倍

export interface NcmMetadata {
  musicId: number | null
  title: string
  artists: string[]
  artistText: string
  album: string
  albumPic: string
  declaredFormat: string
  durationMs: number
  bitrate: number
}

export interface ParsedNcmHeader {
  filePath: string
  fileSize: number
  keyStream: Uint8Array
  metadata: NcmMetadata
  hasRawMetadata: boolean
  coverImage: Buffer | null
  coverMime: string
  hasCover: boolean
  audioStartOffset: number
  audioSize: number
  format: 'mp3' | 'flac'
}

export interface DecryptNcmResult {
  outputPath: string
  format: 'mp3' | 'flac'
  metadata: NcmMetadata
  hasCover: boolean
  outputSize: number
}

function readExact(fd: number, length: number, position: number): Buffer {
  const buf = Buffer.alloc(length)
  let totalRead = 0
  while (totalRead < length) {
    const bytesRead = readSync(fd, buf, totalRead, length - totalRead, position + totalRead)
    if (bytesRead <= 0) {
      throw new Error(`文件数据不完整或已损坏（期望读取 ${length} 字节，实际仅 ${totalRead} 字节）`)
    }
    totalRead += bytesRead
  }
  return buf
}

function decryptAes128Ecb(buffer: Buffer, key: Buffer): Buffer {
  const decipher = createDecipheriv('aes-128-ecb', key, null)
  decipher.setAutoPadding(true)
  return Buffer.concat([decipher.update(buffer), decipher.final()])
}

export function buildKeyStream(rc4Key: Buffer): Uint8Array {
  const sBox = new Uint8Array(256)
  for (let i = 0; i < 256; i++) sBox[i] = i

  let c = 0
  let lastByte = 0
  let keyOffset = 0
  const keyLen = rc4Key.length
  if (keyLen === 0) throw new Error('无效的 NCM 密钥数据')

  for (let i = 0; i < 256; i++) {
    const swap = sBox[i]
    c = (swap + lastByte + rc4Key[keyOffset]) & 0xff
    keyOffset += 1
    if (keyOffset >= keyLen) keyOffset = 0
    sBox[i] = sBox[c]
    sBox[c] = swap
    lastByte = c
  }

  const keyStream = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    const j = (i + 1) & 0xff
    keyStream[i] = sBox[(sBox[j] + sBox[(sBox[j] + j) & 0xff]) & 0xff]
  }
  return keyStream
}

export function xorDecryptInPlace(buffer: Buffer, length: number, keyStream: Uint8Array, audioOffset: number): void {
  let streamIdx = audioOffset & 0xff
  for (let i = 0; i < length; i++) {
    buffer[i] ^= keyStream[streamIdx]
    streamIdx = (streamIdx + 1) & 0xff
  }
}

export function readDecryptedSlice(
  fd: number,
  audioStartOffset: number,
  keyStream: Uint8Array,
  audioSize: number,
  relOffset: number,
  length: number,
): Buffer {
  const available = Math.max(0, audioSize - relOffset)
  const toRead = Math.min(length, available)
  if (toRead <= 0) return Buffer.alloc(0)
  const buf = readExact(fd, toRead, audioStartOffset + relOffset)
  xorDecryptInPlace(buf, toRead, keyStream, relOffset)
  return buf
}

function normalizeMetadata(rawMeta: Record<string, unknown> | null, fallbackTitle: string): NcmMetadata {
  const safe = rawMeta && typeof rawMeta === 'object' ? rawMeta : {}
  const title = typeof safe.musicName === 'string' && safe.musicName.trim() ? safe.musicName.trim() : fallbackTitle

  const artists: string[] = []
  if (Array.isArray(safe.artist)) {
    for (const entry of safe.artist) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].trim()) {
        artists.push(entry[0].trim())
      } else if (typeof entry === 'string' && entry.trim()) {
        artists.push(entry.trim())
      }
    }
  } else if (typeof safe.artist === 'string' && safe.artist.trim()) {
    artists.push(safe.artist.trim())
  }

  const album = typeof safe.album === 'string' ? safe.album.trim() : ''
  const declaredFormat = typeof safe.format === 'string' ? safe.format.trim().toLowerCase() : ''
  const durationMs = Number.isFinite(Number(safe.duration)) ? Number(safe.duration) : 0
  const bitrate = Number.isFinite(Number(safe.bitrate)) ? Number(safe.bitrate) : 0
  const rawId = Number(safe.musicId)

  return {
    musicId: Number.isFinite(rawId) && rawId > 0 ? rawId : null,
    title,
    artists,
    artistText: artists.join(' / '),
    album,
    albumPic: typeof safe.albumPic === 'string' ? safe.albumPic : '',
    declaredFormat,
    durationMs,
    bitrate,
  }
}

function detectAudioFormatFromMagic(firstBytes: Buffer, declaredFormat: string): 'mp3' | 'flac' {
  if (firstBytes.length >= 4 && firstBytes[0] === 0x66 && firstBytes[1] === 0x4c && firstBytes[2] === 0x61 && firstBytes[3] === 0x43) {
    return 'flac'
  }
  if (firstBytes.length >= 3 && firstBytes[0] === 0x49 && firstBytes[1] === 0x44 && firstBytes[2] === 0x33) {
    return 'mp3'
  }
  if (firstBytes.length >= 2 && firstBytes[0] === 0xff && (firstBytes[1] & 0xe0) === 0xe0) {
    return 'mp3'
  }
  if (declaredFormat === 'flac' || declaredFormat === 'mp3') return declaredFormat
  return 'mp3'
}

export function parseNcmHeader(filePath: string, options: { includeCover?: boolean } = {}): ParsedNcmHeader {
  const { includeCover = true } = options
  const stat = statSync(filePath)
  const fileSize = stat.size
  if (fileSize < 32) throw new Error('文件过小，不是有效的 .ncm 文件')

  const fd = openSync(filePath, 'r')
  try {
    let offset = 0

    // 1. Magic (8 bytes) + Gap (2 bytes)
    const magic = readExact(fd, 8, offset)
    if (!magic.equals(NCM_MAGIC)) throw new Error('文件头校验失败，不是有效的网易云 .ncm 文件')
    offset += 10

    // 2. RC4 Key block
    const keyLen = readExact(fd, 4, offset).readUInt32LE(0)
    offset += 4
    if (keyLen <= 0 || keyLen > 1024 * 1024 || offset + keyLen > fileSize) {
      throw new Error('NCM 密钥块长度异常')
    }
    const encryptedKey = readExact(fd, keyLen, offset)
    offset += keyLen
    for (let i = 0; i < encryptedKey.length; i++) encryptedKey[i] ^= 0x64
    const decryptedKeyFull = decryptAes128Ecb(encryptedKey, CORE_KEY)
    if (decryptedKeyFull.length <= 17) throw new Error('NCM 密钥解密失败')
    const rc4Key = decryptedKeyFull.subarray(17) // strip "neteasecloudmusic"
    const keyStream = buildKeyStream(rc4Key)

    // 3. Metadata block
    const metaLen = readExact(fd, 4, offset).readUInt32LE(0)
    offset += 4
    let rawMeta: Record<string, unknown> | null = null
    if (metaLen > 0) {
      if (metaLen > 16 * 1024 * 1024 || offset + metaLen > fileSize) {
        throw new Error('NCM 元数据块长度异常')
      }
      const metaBuf = readExact(fd, metaLen, offset)
      offset += metaLen
      try {
        for (let i = 0; i < metaBuf.length; i++) metaBuf[i] ^= 0x63
        const metaB64 = metaBuf.subarray(22).toString('utf8') // strip "163 key(Don't modify):"
        const metaEncrypted = Buffer.from(metaB64, 'base64')
        const metaDecrypted = decryptAes128Ecb(metaEncrypted, META_KEY)
        const metaJsonStr = metaDecrypted.subarray(6).toString('utf8') // strip "music:"
        rawMeta = JSON.parse(metaJsonStr) as Record<string, unknown>
      } catch {
        rawMeta = null
      }
    }

    // 4. CRC32 (4 bytes) + version (1 byte) + coverFrameLen (4 bytes) + imageLen (4 bytes)
    if (offset + 13 > fileSize) throw new Error('NCM 封面区数据不完整')
    offset += 5
    const coverFrameLen = readExact(fd, 4, offset).readUInt32LE(0)
    offset += 4
    const imageLen = readExact(fd, 4, offset).readUInt32LE(0)
    offset += 4

    let coverImage: Buffer | null = null
    let coverMime = ''
    if (imageLen > 0) {
      if (imageLen > 50 * 1024 * 1024 || offset + imageLen > fileSize) {
        throw new Error('NCM 封面长度超出文件范围')
      }
      if (includeCover) {
        coverImage = readExact(fd, imageLen, offset)
        coverMime = detectImageInfo(coverImage).mime
      }
      offset += imageLen
    }

    // 兼容网易云 v3.0+ 封面帧内部填充 padding
    if (coverFrameLen > imageLen) {
      const paddingLen = coverFrameLen - imageLen
      if (offset + paddingLen > fileSize) throw new Error('NCM 封面帧填充长度超出文件范围')
      offset += paddingLen
    }

    const audioStartOffset = offset
    const audioSize = fileSize - audioStartOffset
    if (audioSize <= 0) throw new Error('NCM 文件中不包含有效的音频数据')

    const firstBytes = readDecryptedSlice(fd, audioStartOffset, keyStream, audioSize, 0, 16)
    const fallbackTitle = basename(filePath, extname(filePath))
    const metadata = normalizeMetadata(rawMeta, fallbackTitle)
    const format = detectAudioFormatFromMagic(firstBytes, metadata.declaredFormat)

    return {
      filePath,
      fileSize,
      keyStream,
      metadata,
      hasRawMetadata: rawMeta !== null,
      coverImage,
      coverMime,
      hasCover: imageLen > 0,
      audioStartOffset,
      audioSize,
      format,
    }
  } finally {
    closeSync(fd)
  }
}

/** 创建按任意字节区间实时 XOR 解壳的可读流，供转换前试听与 Range 拖拽。 */
export function createNcmDecryptedStream(parsed: ParsedNcmHeader, start: number, end: number) {
  let relOffset = start
  const raw = createReadStream(parsed.filePath, {
    start: parsed.audioStartOffset + start,
    end: parsed.audioStartOffset + end,
    highWaterMark: CHUNK_SIZE,
  })
  const decryptor = new Transform({
    transform(chunk: Buffer, _enc, next) {
      const buf = Buffer.from(chunk)
      xorDecryptInPlace(buf, buf.length, parsed.keyStream, relOffset)
      relOffset += buf.length
      next(null, buf)
    },
  })
  raw.on('error', (err) => decryptor.destroy(err))
  return raw.pipe(decryptor)
}

export function decryptNcmToFile(
  inputPath: string,
  outputPath: string,
  options: {
    writeMetadata?: boolean
    onProgress?: (done: number, total: number) => void
    isCancelled?: () => boolean
  } = {},
): DecryptNcmResult {
  const { writeMetadata = true, onProgress, isCancelled } = options

  const parsed = parseNcmHeader(inputPath, { includeCover: writeMetadata })
  mkdirSync(dirname(outputPath), { recursive: true })

  const tempPath = `${outputPath}.ncm_part_${process.pid}_${Date.now()}`
  const readFd = openSync(inputPath, 'r')
  let writeFd: number | null = null

  try {
    const sliceReader = (relOffset: number, len: number) =>
      readDecryptedSlice(readFd, parsed.audioStartOffset, parsed.keyStream, parsed.audioSize, relOffset, len)

    let prefixBuffer: Buffer | null = null
    let payloadStart = 0

    if (writeMetadata && (parsed.hasRawMetadata || (parsed.coverImage && parsed.coverImage.length > 0))) {
      if (parsed.format === 'flac') {
        const result = buildFlacHeaderAndPayloadOffset(sliceReader, parsed.audioSize, parsed.metadata, parsed.coverImage)
        if (result) {
          prefixBuffer = result.headerBuffer
          payloadStart = result.payloadOffset
        }
      } else if (parsed.format === 'mp3') {
        const result = buildMp3TagAndPayloadOffset(sliceReader, parsed.audioSize, parsed.metadata, parsed.coverImage)
        if (result) {
          prefixBuffer = result.tagBuffer
          payloadStart = result.payloadOffset
        }
      }
    }

    writeFd = openSync(tempPath, 'w')
    if (prefixBuffer && prefixBuffer.length > 0) {
      writeSync(writeFd, prefixBuffer, 0, prefixBuffer.length)
    }

    const totalPayload = parsed.audioSize - payloadStart
    const chunkBuf = Buffer.allocUnsafe(CHUNK_SIZE)
    let processed = 0

    while (processed < totalPayload) {
      if (isCancelled?.()) throw new Error('任务已取消')
      const remaining = totalPayload - processed
      const toRead = Math.min(CHUNK_SIZE, remaining)
      const relAudioOffset = payloadStart + processed
      const bytesRead = readSync(readFd, chunkBuf, 0, toRead, parsed.audioStartOffset + relAudioOffset)
      if (bytesRead <= 0) break
      xorDecryptInPlace(chunkBuf, bytesRead, parsed.keyStream, relAudioOffset)
      writeSync(writeFd, chunkBuf, 0, bytesRead)
      processed += bytesRead
      onProgress?.(processed, totalPayload)
    }

    closeSync(writeFd)
    writeFd = null

    if (existsSync(outputPath)) unlinkSync(outputPath)
    renameSync(tempPath, outputPath)

    return {
      outputPath,
      format: parsed.format,
      metadata: parsed.metadata,
      hasCover: Boolean(parsed.coverImage && parsed.coverImage.length > 0),
      outputSize: statSync(outputPath).size,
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
