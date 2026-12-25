// 纯 Buffer 音频元数据与高清封面写入：MP3（ID3v2.3 UTF-16LE + APIC）与 FLAC（VORBIS_COMMENT + METADATA_BLOCK_PICTURE）。
export interface TagMetadata {
  title?: string
  artists?: string[]
  artistText?: string
  album?: string
}

export interface ImageInfo {
  mime: string
  width: number
  height: number
  depth: number
}

export type SliceReader = (relOffset: number, length: number) => Buffer

export function detectImageInfo(buf: Buffer | null | undefined): ImageInfo {
  if (!buf || buf.length < 12) {
    return { mime: 'image/jpeg', width: 0, height: 0, depth: 0 }
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    let width = 0
    let height = 0
    let depth = 24
    if (buf.length >= 26 && buf.toString('ascii', 12, 16) === 'IHDR') {
      width = buf.readUInt32BE(16)
      height = buf.readUInt32BE(20)
      const bitDepth = buf[24]
      const colorType = buf[25]
      const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1
      depth = bitDepth * channels
    }
    return { mime: 'image/png', width, height, depth }
  }

  // WebP: RIFF....WEBP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { mime: 'image/webp', width: 0, height: 0, depth: 24 }
  }

  // JPEG: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let width = 0
    let height = 0
    let offset = 2
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buf[offset + 1]
      if (marker === 0xd9 || marker === 0xda) break
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        offset += 2
        continue
      }
      if (offset + 4 > buf.length) break
      const segLen = buf.readUInt16BE(offset + 2)
      if (segLen < 2 || offset + 2 + segLen > buf.length) break
      // SOF0 / SOF1 / SOF2
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && offset + 9 <= buf.length) {
        height = buf.readUInt16BE(offset + 5)
        width = buf.readUInt16BE(offset + 7)
        break
      }
      offset += 2 + segLen
    }
    return { mime: 'image/jpeg', width, height, depth: 24 }
  }

  return { mime: 'image/jpeg', width: 0, height: 0, depth: 24 }
}

export function encodeSynchsafeInt(value: number): Buffer {
  const buf = Buffer.alloc(4)
  buf[0] = (value >> 21) & 0x7f
  buf[1] = (value >> 14) & 0x7f
  buf[2] = (value >> 7) & 0x7f
  buf[3] = value & 0x7f
  return buf
}

export function decodeSynchsafeInt(buf: Buffer, offset: number): number {
  return (
    ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f)
  )
}

function encodeUtf16LeWithBom(text: string): Buffer {
  return Buffer.concat([Buffer.from([0x01, 0xff, 0xfe]), Buffer.from(String(text), 'utf16le')])
}

function createId3v23Frame(frameId: string, bodyBuffer: Buffer): Buffer {
  const header = Buffer.alloc(10)
  header.write(frameId, 0, 4, 'ascii')
  header.writeUInt32BE(bodyBuffer.length, 4)
  header[8] = 0
  header[9] = 0
  return Buffer.concat([header, bodyBuffer])
}

function createId3v23TextFrame(frameId: string, text: string): Buffer {
  return createId3v23Frame(frameId, encodeUtf16LeWithBom(text))
}

function createId3v23ApicFrame(imageBuf: Buffer): Buffer {
  const info = detectImageInfo(imageBuf)
  const mimeBuf = Buffer.from(info.mime, 'ascii')
  const body = Buffer.concat([
    Buffer.from([0x00]), // ISO-8859-1 description encoding
    mimeBuf,
    Buffer.from([0x00]), // MIME null terminator
    Buffer.from([0x03]), // Cover (front)
    Buffer.from([0x00]), // empty description + null terminator
    imageBuf,
  ])
  return createId3v23Frame('APIC', body)
}

function extractPreservedId3v23Frames(existingTagBuf: Buffer | null, overrideIds: Set<string>): Buffer[] {
  const preserved: Buffer[] = []
  if (!existingTagBuf || existingTagBuf.length < 10) return preserved
  const majorVersion = existingTagBuf[3]
  const flags = existingTagBuf[5]
  if (majorVersion !== 3 || (flags & 0x80) !== 0) return preserved

  let offset = 10
  if ((flags & 0x40) !== 0) {
    if (offset + 4 > existingTagBuf.length) return preserved
    const extSize = existingTagBuf.readUInt32BE(offset)
    offset += 4 + extSize
  }

  const tagSize = decodeSynchsafeInt(existingTagBuf, 6)
  const end = Math.min(existingTagBuf.length, 10 + tagSize)

  while (offset + 10 <= end) {
    if (existingTagBuf[offset] === 0) break
    const id = existingTagBuf.toString('ascii', offset, offset + 4)
    if (!/^[A-Z0-9]{4}$/.test(id)) break
    const frameSize = existingTagBuf.readUInt32BE(offset + 4)
    if (frameSize <= 0 || offset + 10 + frameSize > end) break
    if (!overrideIds.has(id)) {
      preserved.push(Buffer.from(existingTagBuf.subarray(offset, offset + 10 + frameSize)))
    }
    offset += 10 + frameSize
  }

  return preserved
}

export function buildMp3TagAndPayloadOffset(
  sliceReader: SliceReader,
  audioSize: number,
  metadata: TagMetadata | null,
  coverImage: Buffer | null,
): { tagBuffer: Buffer; payloadOffset: number } | null {
  const headerProbe = sliceReader(0, 10)
  let payloadOffset = 0
  let existingTagBuf: Buffer | null = null

  if (headerProbe.length === 10 && headerProbe[0] === 0x49 && headerProbe[1] === 0x44 && headerProbe[2] === 0x33) {
    const tagBodySize = decodeSynchsafeInt(headerProbe, 6)
    const hasFooter = (headerProbe[5] & 0x10) !== 0
    const totalTagSize = 10 + tagBodySize + (hasFooter ? 10 : 0)
    if (totalTagSize > 0 && totalTagSize <= audioSize) {
      payloadOffset = totalTagSize
      if (totalTagSize <= 20 * 1024 * 1024) {
        existingTagBuf = sliceReader(0, totalTagSize)
      }
    }
  }

  const overrideIds = new Set<string>()
  const newFrames: Buffer[] = []

  if (metadata?.title) {
    overrideIds.add('TIT2')
    newFrames.push(createId3v23TextFrame('TIT2', metadata.title))
  }
  if (metadata?.artistText) {
    overrideIds.add('TPE1')
    newFrames.push(createId3v23TextFrame('TPE1', metadata.artistText))
  }
  if (metadata?.album) {
    overrideIds.add('TALB')
    newFrames.push(createId3v23TextFrame('TALB', metadata.album))
  }
  if (coverImage && coverImage.length > 0 && coverImage.length <= 15 * 1024 * 1024) {
    overrideIds.add('APIC')
    newFrames.push(createId3v23ApicFrame(coverImage))
  }

  if (newFrames.length === 0) return null

  const preservedFrames = extractPreservedId3v23Frames(existingTagBuf, overrideIds)
  const allFrames = Buffer.concat([...newFrames, ...preservedFrames])

  const id3Header = Buffer.alloc(10)
  id3Header.write('ID3', 0, 3, 'ascii')
  id3Header[3] = 3 // ID3v2.3
  id3Header[4] = 0
  id3Header[5] = 0
  encodeSynchsafeInt(allFrames.length).copy(id3Header, 6)

  return {
    tagBuffer: Buffer.concat([id3Header, allFrames]),
    payloadOffset,
  }
}

function parseVorbisCommentBlock(blockData: Buffer | null): { vendor: string; comments: string[] } {
  const comments: string[] = []
  let vendor = 'ai-sing'
  if (!blockData || blockData.length < 8) return { vendor, comments }
  let offset = 0
  const vendorLen = blockData.readUInt32LE(offset)
  offset += 4
  if (offset + vendorLen + 4 > blockData.length) return { vendor, comments }
  vendor = blockData.toString('utf8', offset, offset + vendorLen) || vendor
  offset += vendorLen

  const count = blockData.readUInt32LE(offset)
  offset += 4
  for (let i = 0; i < count; i++) {
    if (offset + 4 > blockData.length) break
    const len = blockData.readUInt32LE(offset)
    offset += 4
    if (offset + len > blockData.length) break
    comments.push(blockData.toString('utf8', offset, offset + len))
    offset += len
  }
  return { vendor, comments }
}

function buildVorbisCommentBlock(existingBlockData: Buffer | null, metadata: TagMetadata | null): Buffer {
  const parsed = parseVorbisCommentBlock(existingBlockData)
  const replaceKeys = new Set<string>()
  if (metadata?.title) replaceKeys.add('TITLE')
  if (metadata?.artistText) replaceKeys.add('ARTIST')
  if (metadata?.album) replaceKeys.add('ALBUM')

  const keptComments = parsed.comments.filter((entry) => {
    const eqIdx = entry.indexOf('=')
    if (eqIdx <= 0) return true
    const key = entry.slice(0, eqIdx).trim().toUpperCase()
    return !replaceKeys.has(key)
  })

  if (metadata?.title) keptComments.push(`TITLE=${metadata.title}`)
  if (metadata?.artistText) keptComments.push(`ARTIST=${metadata.artistText}`)
  if (metadata?.album) keptComments.push(`ALBUM=${metadata.album}`)

  const vendorBuf = Buffer.from(parsed.vendor || 'ai-sing', 'utf8')
  const commentBufs = keptComments.map((c) => Buffer.from(c, 'utf8'))

  const parts: Buffer[] = []
  const vendorLenBuf = Buffer.alloc(4)
  vendorLenBuf.writeUInt32LE(vendorBuf.length, 0)
  parts.push(vendorLenBuf, vendorBuf)

  const countBuf = Buffer.alloc(4)
  countBuf.writeUInt32LE(commentBufs.length, 0)
  parts.push(countBuf)

  for (const cb of commentBufs) {
    const lenBuf = Buffer.alloc(4)
    lenBuf.writeUInt32LE(cb.length, 0)
    parts.push(lenBuf, cb)
  }

  return Buffer.concat(parts)
}

function buildFlacPictureBlock(imageBuf: Buffer): Buffer {
  const info = detectImageInfo(imageBuf)
  const mimeBuf = Buffer.from(info.mime, 'ascii')
  const header = Buffer.alloc(4 + 4 + mimeBuf.length + 4 + 16 + 4)
  let offset = 0
  header.writeUInt32BE(3, offset) // Cover (front)
  offset += 4
  header.writeUInt32BE(mimeBuf.length, offset)
  offset += 4
  mimeBuf.copy(header, offset)
  offset += mimeBuf.length
  header.writeUInt32BE(0, offset) // description length
  offset += 4
  header.writeUInt32BE(info.width || 0, offset)
  offset += 4
  header.writeUInt32BE(info.height || 0, offset)
  offset += 4
  header.writeUInt32BE(info.depth || 0, offset)
  offset += 4
  header.writeUInt32BE(0, offset) // indexed colors
  offset += 4
  header.writeUInt32BE(imageBuf.length, offset)

  return Buffer.concat([header, imageBuf])
}

export function buildFlacHeaderAndPayloadOffset(
  sliceReader: SliceReader,
  audioSize: number,
  metadata: TagMetadata | null,
  coverImage: Buffer | null,
): { headerBuffer: Buffer; payloadOffset: number } | null {
  const magic = sliceReader(0, 4)
  if (magic.length < 4 || magic.toString('ascii', 0, 4) !== 'fLaC') return null

  const blocks: { type: number; data: Buffer }[] = []
  let offset = 4
  let existingVorbisData: Buffer | null = null

  while (offset + 4 <= audioSize) {
    const blockHeader = sliceReader(offset, 4)
    if (blockHeader.length < 4) return null
    const isLast = (blockHeader[0] & 0x80) !== 0
    const blockType = blockHeader[0] & 0x7f
    const blockLen = (blockHeader[1] << 16) | (blockHeader[2] << 8) | blockHeader[3]
    offset += 4

    if (blockType === 127 || offset + blockLen > audioSize) return null

    const blockData = sliceReader(offset, blockLen)
    offset += blockLen

    if (blockType === 4) {
      existingVorbisData = blockData
    } else if (blockType === 6 && coverImage && coverImage.length > 0) {
      // 用新的高清封面替换旧封面块
    } else {
      blocks.push({ type: blockType, data: blockData })
    }

    if (isLast) break
  }

  if (blocks.length === 0 || blocks[0].type !== 0) return null

  const vorbisData = buildVorbisCommentBlock(existingVorbisData, metadata)
  if (vorbisData.length <= 0xffffff) {
    blocks.push({ type: 4, data: vorbisData })
  }

  if (coverImage && coverImage.length > 0 && coverImage.length <= 15 * 1024 * 1024) {
    const picData = buildFlacPictureBlock(coverImage)
    if (picData.length <= 0xffffff) {
      blocks.push({ type: 6, data: picData })
    }
  }

  const outParts: Buffer[] = [Buffer.from('fLaC', 'ascii')]
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i]
    const isLast = i === blocks.length - 1
    const hdr = Buffer.alloc(4)
    hdr[0] = (isLast ? 0x80 : 0x00) | (blk.type & 0x7f)
    hdr[1] = (blk.data.length >> 16) & 0xff
    hdr[2] = (blk.data.length >> 8) & 0xff
    hdr[3] = blk.data.length & 0xff
    outParts.push(hdr, blk.data)
  }

  return {
    headerBuffer: Buffer.concat(outParts),
    payloadOffset: offset,
  }
}
