// 双平台（网易云音乐 + QQ 音乐）统一无加密原文件下载队列：
// 直接获取未加密 FLAC / MP3 / OGG，按歌单名自动建夹、全角 safeName 文件名清理、同名跳过、自动跳过 30s 试听、写入元数据与高清封面、完成后自动入库。
import { closeSync, createWriteStream, existsSync, mkdirSync, openSync, readSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  neteaseSongId,
  platformOfSongId,
  qualityToTier,
  type PlatformId,
  type StreamBatchItem,
  type StreamBatchState,
  type StreamDownloadOptions,
} from '../src/core/platforms'
import type { Found } from '../src/core/song'
import { safeName } from '../src/host/files'
import type { Library } from '../src/host/library'
import type { NeteaseClient } from './netease'
import type { QqMusicClient } from './qqMusic'
import { buildFlacHeaderAndPayloadOffset, buildMp3TagAndPayloadOffset, type TagMetadata } from './tagWriter'

const CHUNK_SIZE = 64 * 1024

function readPlainSlice(fd: number, fileSize: number, relOffset: number, length: number): Buffer {
  const available = Math.max(0, fileSize - relOffset)
  const toRead = Math.min(length, available)
  if (toRead <= 0) return Buffer.alloc(0)
  const buf = Buffer.alloc(toRead)
  let totalRead = 0
  while (totalRead < toRead) {
    const r = readSync(fd, buf, totalRead, toRead - totalRead, relOffset + totalRead)
    if (r <= 0) break
    totalRead += r
  }
  return totalRead === toRead ? buf : buf.subarray(0, totalRead)
}

function detectFormatFromFile(filePath: string, fallbackType: string): 'flac' | 'mp3' | 'ogg' | 'm4a' {
  const fd = openSync(filePath, 'r')
  try {
    const probe = Buffer.alloc(12)
    const r = readSync(fd, probe, 0, 12, 0)
    if (r >= 4 && probe.toString('ascii', 0, 4) === 'fLaC') return 'flac'
    if (r >= 4 && probe.toString('ascii', 0, 4) === 'OggS') return 'ogg'
    if (r >= 3 && probe.toString('ascii', 0, 3) === 'ID3') return 'mp3'
    if (r >= 2 && probe[0] === 0xff && (probe[1] & 0xe0) === 0xe0) return 'mp3'
    if (r >= 8 && probe.toString('ascii', 4, 8) === 'ftyp') return 'm4a'
    if (fallbackType === 'flac' || fallbackType === 'mp3' || fallbackType === 'ogg' || fallbackType === 'm4a') return fallbackType
    return 'mp3'
  } finally {
    closeSync(fd)
  }
}

export function resolveOnlineOutputPath(
  song: Pick<Found, 'title' | 'artist' | 'id'>,
  ext: string,
  outputDir: string,
  namingMode: StreamDownloadOptions['namingMode'] = 'artist-title',
  subfolder = '',
): string {
  let stem = song.title || song.id
  if (namingMode !== 'title') {
    stem = song.artist && song.artist !== '未知歌手' ? `${song.artist} - ${song.title}` : song.title
  }
  const fileName = `${safeName(stem)}.${ext}`
  const targetDir = subfolder ? join(outputDir, safeName(subfolder)) : outputDir
  return join(targetDir, fileName)
}

async function fetchCoverBuffer(coverUrl?: string, platform: PlatformId = 'netease'): Promise<Buffer | null> {
  if (!coverUrl) return null
  try {
    const secureUrl = coverUrl.replace(/^http:\/\//i, 'https://')
    const urlWithParam =
      platform === 'netease' && !secureUrl.includes('?') ? `${secureUrl}?param=800y800` : secureUrl
    const res = await globalThis.fetch(urlWithParam, {
      headers: platform === 'qqmusic' ? { Referer: 'https://y.qq.com/' } : { Referer: 'https://music.163.com/' },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return buf.length > 100 && buf.length <= 15 * 1024 * 1024 ? buf : null
  } catch {
    return null
  }
}

export function applyTagsToPlainAudioFile(
  rawTempPath: string,
  finalOutputPath: string,
  format: string,
  metadata: TagMetadata,
  coverBuf: Buffer | null,
): void {
  const fileSize = statSync(rawTempPath).size
  if (format !== 'mp3' && format !== 'flac') {
    if (existsSync(finalOutputPath)) unlinkSync(finalOutputPath)
    renameSync(rawTempPath, finalOutputPath)
    return
  }

  const readFd = openSync(rawTempPath, 'r')
  const taggedTempPath = `${finalOutputPath}.tagged_${process.pid}_${Date.now()}`
  let writeFd: number | null = null

  try {
    const sliceReader = (off: number, len: number) => readPlainSlice(readFd, fileSize, off, len)
    let prefixBuffer: Buffer | null = null
    let payloadOffset = 0

    if (format === 'flac') {
      const res = buildFlacHeaderAndPayloadOffset(sliceReader, fileSize, metadata, coverBuf)
      if (res) {
        prefixBuffer = res.headerBuffer
        payloadOffset = res.payloadOffset
      }
    } else if (format === 'mp3') {
      const res = buildMp3TagAndPayloadOffset(sliceReader, fileSize, metadata, coverBuf)
      if (res) {
        prefixBuffer = res.tagBuffer
        payloadOffset = res.payloadOffset
      }
    }

    if (!prefixBuffer) {
      closeSync(readFd)
      if (existsSync(finalOutputPath)) unlinkSync(finalOutputPath)
      renameSync(rawTempPath, finalOutputPath)
      return
    }

    writeFd = openSync(taggedTempPath, 'w')
    writeSync(writeFd, prefixBuffer, 0, prefixBuffer.length)

    const chunk = Buffer.allocUnsafe(CHUNK_SIZE)
    let offset = payloadOffset
    while (offset < fileSize) {
      const toRead = Math.min(CHUNK_SIZE, fileSize - offset)
      const r = readSync(readFd, chunk, 0, toRead, offset)
      if (r <= 0) break
      writeSync(writeFd, chunk, 0, r)
      offset += r
    }
    closeSync(writeFd)
    writeFd = null
    closeSync(readFd)

    if (existsSync(finalOutputPath)) unlinkSync(finalOutputPath)
    renameSync(taggedTempPath, finalOutputPath)
    if (existsSync(rawTempPath)) unlinkSync(rawTempPath)
  } catch (err) {
    if (writeFd !== null) {
      try { closeSync(writeFd) } catch {}
    }
    try { closeSync(readFd) } catch {}
    if (existsSync(taggedTempPath)) {
      try { unlinkSync(taggedTempPath) } catch {}
    }
    throw err
  }
}

export interface DownloadResult {
  status: 'done' | 'skipped'
  outputPath: string
  format: string
  level: string
  outputSize?: number
  message: string
}

async function resolveTrackDownloadUrl(
  platform: PlatformId,
  netease: NeteaseClient,
  qqMusic: QqMusicClient,
  song: Found,
  options: StreamDownloadOptions,
): Promise<{ url: string; type: string; size: number; level: string; isTrial: boolean }> {
  if (platform === 'netease') {
    const numericId = song.musicId ?? neteaseSongId(song.id)
    if (!numericId) throw new Error('无效的网易云歌曲编号。')
    const info = await netease.getSongUrlByQuality(numericId, options.quality, true)
    return { url: info.url, type: info.type, size: info.size, level: info.level, isTrial: info.isTrial }
  }
  const info = await qqMusic.getSongUrl(song, options.quality, true)
  return { url: info.url, type: info.type, size: info.size, level: info.level, isTrial: info.isTrial }
}

export async function downloadPlatformTrack(
  platform: PlatformId,
  netease: NeteaseClient,
  qqMusic: QqMusicClient,
  song: Found,
  outputDir: string,
  options: StreamDownloadOptions,
  callbacks: { onProgress?: (percent: number, got: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<DownloadResult> {
  const {
    namingMode = 'artist-title',
    subfolder = '',
    writeMetadata = true,
    skipExisting = true,
    allowTrialDownload = false,
  } = options

  const urlInfo = await resolveTrackDownloadUrl(platform, netease, qqMusic, song, options)
  if (!urlInfo.url) {
    throw new Error(
      platform === 'qqmusic'
        ? '当前账号无此歌曲下载权限（请登录绿钻/超级会员 QQ 账号，或该曲需单独购买数字专辑）。'
        : '当前账号无此歌曲下载权限（无版权或需购买数字专辑/黑胶 VIP）。',
    )
  }
  if (urlInfo.isTrial && !allowTrialDownload) {
    throw new Error('该 VIP 曲目当前账号仅返回 30 秒试听片段，已自动跳过。')
  }

  const initialExt = urlInfo.type === 'flac' ? 'flac' : urlInfo.type === 'ogg' ? 'ogg' : urlInfo.type === 'm4a' ? 'm4a' : 'mp3'
  const expectedOutput = resolveOnlineOutputPath(song, initialExt, outputDir, namingMode, subfolder)

  if (skipExisting && existsSync(expectedOutput)) {
    return {
      status: 'skipped',
      outputPath: expectedOutput,
      format: initialExt,
      level: urlInfo.level,
      message: '目标文件已存在，已自动跳过',
    }
  }

  mkdirSync(dirname(expectedOutput), { recursive: true })
  const rawTempPath = `${expectedOutput}.dl_${process.pid}_${Date.now()}`

  try {
    const audioRes = await globalThis.fetch(urlInfo.url, {
      headers: platform === 'qqmusic' ? { Referer: 'https://y.qq.com/' } : { Referer: 'https://music.163.com/' },
      signal: callbacks.signal,
    })
    if (!audioRes.ok || !audioRes.body) {
      throw new Error(`下载音频流失败 (HTTP ${audioRes.status})`)
    }

    const totalBytes = Number(audioRes.headers.get('content-length') || urlInfo.size || 0)
    const outStream = createWriteStream(rawTempPath)
    const reader = audioRes.body.getReader()
    let downloaded = 0
    let lastReport = 0

    try {
      while (true) {
        if (callbacks.signal?.aborted) throw new Error('下载已取消')
        const { done, value } = await reader.read()
        if (done) break
        if (value && value.length > 0) {
          outStream.write(Buffer.from(value))
          downloaded += value.length
          const now = Date.now()
          if (callbacks.onProgress && now - lastReport >= 120) {
            lastReport = now
            const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 50
            callbacks.onProgress(pct, downloaded, totalBytes)
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        outStream.end((err?: Error | null) => (err ? reject(err) : resolve()))
      })
    } catch (err) {
      outStream.destroy()
      throw err
    }

    const actualExt = detectFormatFromFile(rawTempPath, initialExt)
    const finalOutput = resolveOnlineOutputPath(song, actualExt, outputDir, namingMode, subfolder)

    if (skipExisting && finalOutput !== expectedOutput && existsSync(finalOutput)) {
      unlinkSync(rawTempPath)
      return {
        status: 'skipped',
        outputPath: finalOutput,
        format: actualExt,
        level: urlInfo.level,
        message: '目标文件已存在，已自动跳过',
      }
    }

    if (writeMetadata) {
      const coverBuf = await fetchCoverBuffer(song.art, platform)
      applyTagsToPlainAudioFile(
        rawTempPath,
        finalOutput,
        actualExt,
        {
          title: song.title,
          artistText: song.artist,
          album: song.album,
        },
        coverBuf,
      )
    } else {
      if (existsSync(finalOutput)) unlinkSync(finalOutput)
      renameSync(rawTempPath, finalOutput)
    }

    callbacks.onProgress?.(100, downloaded, totalBytes || downloaded)

    return {
      status: 'done',
      outputPath: finalOutput,
      format: actualExt,
      level: urlInfo.level,
      outputSize: statSync(finalOutput).size,
      message: `已下载 ${actualExt.toUpperCase()} (${urlInfo.level})`,
    }
  } catch (err) {
    if (existsSync(rawTempPath)) {
      try { unlinkSync(rawTempPath) } catch {}
    }
    throw err
  }
}

interface ManagerDeps {
  netease: NeteaseClient
  qqMusic: QqMusicClient
  lib: Library
  getDownloadDir: () => string
  emitBatch: (state: StreamBatchState) => void
  emitProgress: (p: { id: string; got: number; total: number }) => void
  emitFailed: (f: { id: string; why: string }) => void
}

/** 网易云 + QQ 音乐双平台统一批量下载管理器（并发 2，完成后自动入库 AI-SING）。 */
export function makeStreamDownloader({ netease, qqMusic, lib, getDownloadDir, emitBatch, emitProgress, emitFailed }: ManagerDeps) {
  let items: StreamBatchItem[] = []
  let running = false
  let stopController: AbortController | null = null
  const pendingJobs: { id: string; options: StreamDownloadOptions }[] = []
  const lastOptions = new Map<string, StreamDownloadOptions>()

  function snapshot(): StreamBatchState {
    let done = 0
    let skipped = 0
    let failed = 0
    for (const it of items) {
      if (it.status === 'done') done++
      else if (it.status === 'skipped') skipped++
      else if (it.status === 'failed') failed++
    }
    return { running, total: items.length, done, skipped, failed, items: items.map((x) => ({ ...x })) }
  }

  let emitTimer: ReturnType<typeof setTimeout> | null = null
  function push(immediate = false) {
    if (immediate) {
      if (emitTimer) (clearTimeout(emitTimer), (emitTimer = null))
      emitBatch(snapshot())
      return
    }
    if (!emitTimer) {
      emitTimer = setTimeout(() => {
        emitTimer = null
        emitBatch(snapshot())
      }, 120)
    }
  }

  async function processOne(id: string, options: StreamDownloadOptions, signal: AbortSignal) {
    const item = items.find((x) => x.id === id)
    const song = lib.get(id)
    const platform = platformOfSongId(id)
    if (!item || !song || !platform) return
    item.status = 'downloading'
    item.percent = 0
    item.message = '正在解析直链…'
    push()
    emitProgress({ id, got: 0, total: 0 })

    try {
      lib.keep(id)
      const res = await downloadPlatformTrack(platform, netease, qqMusic, song, getDownloadDir(), options, {
        signal,
        onProgress: (percent, got, total) => {
          item.percent = percent
          item.got = got
          item.total = total
          item.message = `下载中 ${percent}%`
          push()
          emitProgress({ id, got, total })
        },
      })
      item.status = res.status
      item.percent = 100
      item.format = res.format
      item.level = res.level
      item.outputPath = res.outputPath
      item.message = res.message
      const tier = qualityToTier(res.level)
      try {
        await lib.own(id, tier, res.outputPath, res.format)
      } catch {
        // 已落盘文件保留状态
      }
      push(true)
    } catch (err) {
      const cancelled = signal.aborted
      item.status = cancelled ? 'cancelled' : 'failed'
      item.message = cancelled ? '已取消' : (err as Error).message || '下载失败'
      emitFailed({ id, why: cancelled ? '' : item.message })
      push(true)
    }
  }

  async function pump() {
    if (running) return
    running = true
    stopController = new AbortController()
    const { signal } = stopController
    push(true)

    const worker = async () => {
      while (!signal.aborted) {
        const next = pendingJobs.shift()
        if (!next) break
        await processOne(next.id, next.options, signal)
      }
    }

    try {
      await Promise.all([worker(), worker()])
    } finally {
      if (signal.aborted) {
        for (const rest of pendingJobs.splice(0)) {
          const it = items.find((x) => x.id === rest.id)
          if (it && it.status === 'pending') {
            it.status = 'cancelled'
            it.message = '已取消'
          }
        }
      }
      running = false
      stopController = null
      push(true)
    }
  }

  function enqueue(ids: string[], options: StreamDownloadOptions) {
    const unique = [...new Set(ids)]
    for (const id of unique) {
      const song = lib.get(id)
      const platform = platformOfSongId(id)
      if (!song || !platform) continue
      lastOptions.set(id, options)
      const existing = items.find((x) => x.id === id)
      if (existing && (existing.status === 'pending' || existing.status === 'downloading')) continue
      if (existing) {
        existing.status = 'pending'
        existing.percent = 0
        existing.got = 0
        existing.total = 0
        existing.message = '等待下载'
      } else {
        items.push({
          id,
          platform,
          title: song.title,
          artist: song.artist,
          status: 'pending',
          percent: 0,
          got: 0,
          total: 0,
          message: '等待下载',
        })
      }
      pendingJobs.push({ id, options })
    }
    void pump()
  }

  function cancelAll() {
    pendingJobs.length = 0
    stopController?.abort()
    for (const it of items) {
      if (it.status === 'pending') {
        it.status = 'cancelled'
        it.message = '已取消'
      }
    }
    push(true)
  }

  function cancelOne(id: string) {
    const idx = pendingJobs.findIndex((j) => j.id === id)
    if (idx >= 0) pendingJobs.splice(idx, 1)
    const it = items.find((x) => x.id === id)
    if (it && it.status === 'pending') {
      it.status = 'cancelled'
      it.message = '已取消'
      push(true)
    } else if (it && it.status === 'downloading' && items.filter((x) => x.status === 'downloading' || x.status === 'pending').length <= 1) {
      cancelAll()
    }
  }

  function retryFailed() {
    const failed = items.filter((x) => x.status === 'failed' || x.status === 'cancelled')
    for (const it of failed) {
      const opts = lastOptions.get(it.id)
      if (!opts) continue
      it.status = 'pending'
      it.percent = 0
      it.message = '等待重试'
      pendingJobs.push({ id: it.id, options: opts })
    }
    if (pendingJobs.length) void pump()
  }

  function clear() {
    if (running) items = items.filter((x) => x.status === 'pending' || x.status === 'downloading')
    else items = []
    push(true)
  }

  return { enqueue, cancelAll, cancelOne, retryFailed, clear, snapshot }
}
