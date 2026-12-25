// 本地加密音乐统一无损转换队列（网易云 .ncm + QQ 音乐 QMCv1 / QMCv2）：
// 递归扫描、元数据预览、保留目录结构、3 种命名（全角 safeName）、同名跳过、失败重试、手动 ekey 补填、日志报告导出与转换前实时解壳试听。
import { utilityProcess, type UtilityProcess } from 'electron'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { parseBuffer } from 'music-metadata'
import type { ConvertOptions, ConvertQueueState, ConvertTaskItem } from '../src/core/platforms'
import type { Found } from '../src/core/song'
import { CONVERTIBLE_EXTS, extOf, fromName, MIME } from '../src/host/files'
import type { Library } from '../src/host/library'
import { createNcmDecryptedStream, parseNcmHeader, type ParsedNcmHeader } from './ncmDecoder'
import { createQmcDecryptedStream, parseQmcFile, type ParsedQmcFile } from './qmcDecoder'
export { convertSingleItem, resolveConvertOutputPath } from './convertCore'

export interface ScannedEncryptedFile {
  filePath: string
  rootDir: string
  relativeDir: string
}

export function scanConvertibleFiles(inputPaths: string[], recursive = true): ScannedEncryptedFile[] {
  const discovered: ScannedEncryptedFile[] = []
  const seen = new Set<string>()

  function walkDir(dirPath: string, rootDir: string) {
    let entries
    try {
      entries = readdirSync(dirPath, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name)
      if (entry.isDirectory()) {
        if (recursive) walkDir(fullPath, rootDir)
      } else if (entry.isFile() && CONVERTIBLE_EXTS.has(extOf(entry.name))) {
        const normalized = resolve(fullPath)
        if (!seen.has(normalized)) {
          seen.add(normalized)
          const relDir = relative(rootDir, dirPath)
          discovered.push({
            filePath: normalized,
            rootDir: resolve(rootDir),
            relativeDir: relDir === '.' ? '' : relDir,
          })
        }
      }
    }
  }

  for (const rawPath of inputPaths) {
    if (!rawPath || !existsSync(rawPath)) continue
    const resolved = resolve(rawPath)
    let st
    try {
      st = statSync(resolved)
    } catch {
      continue
    }
    if (st.isDirectory()) {
      walkDir(resolved, resolved)
    } else if (st.isFile() && CONVERTIBLE_EXTS.has(extOf(resolved))) {
      if (!seen.has(resolved)) {
        seen.add(resolved)
        discovered.push({
          filePath: resolved,
          rootDir: dirname(resolved),
          relativeDir: '',
        })
      }
    }
  }

  return discovered
}

/** 对可解壳的 QMC 文件尝试解开前 256KB 读取标签与内嵌封面。 */
async function probeQmcMetadata(parsed: ParsedQmcFile): Promise<{ title?: string; artist?: string; album?: string; durationMs?: number; coverDataUrl?: string; coverBuf?: Buffer; coverMime?: string }> {
  if (!parsed.cipher) return {}
  const len = Math.min(262144, parsed.audioSize)
  if (len < 64) return {}
  const fd = openSync(parsed.filePath, 'r')
  try {
    const buf = Buffer.alloc(len)
    const r = readSync(fd, buf, 0, len, 0)
    const slice = r === len ? buf : buf.subarray(0, r)
    parsed.cipher.decrypt(slice, 0)
    const meta = await parseBuffer(slice, { mimeType: MIME[parsed.format] ?? 'audio/mpeg' }, { duration: false })
    const pic = meta.common.picture?.[0]
    let coverDataUrl = ''
    let coverBuf: Buffer | undefined
    let coverMime = ''
    if (pic?.data && pic.data.length > 0 && pic.data.length <= 5 * 1024 * 1024) {
      coverBuf = Buffer.from(pic.data)
      coverMime = pic.format || 'image/jpeg'
      coverDataUrl = `data:${coverMime};base64,${coverBuf.toString('base64')}`
    }
    return {
      title: meta.common.title?.trim() || undefined,
      artist: meta.common.artist?.trim() || meta.common.albumArtist?.trim() || undefined,
      album: meta.common.album?.trim() || undefined,
      durationMs: meta.format.duration ? Math.round(meta.format.duration * 1000) : 0,
      coverDataUrl,
      coverBuf,
      coverMime,
    }
  } catch {
    return {}
  } finally {
    closeSync(fd)
  }
}

export async function inspectConvertibleFile(entry: ScannedEncryptedFile, manualEkey?: string): Promise<ConvertTaskItem> {
  const fileName = basename(entry.filePath)
  const baseName = basename(entry.filePath, extname(entry.filePath))
  const sourceExt = extOf(fileName)
  const id = createHash('sha1').update(entry.filePath.toLowerCase()).digest('hex').slice(0, 16)

  if (sourceExt === 'ncm') {
    try {
      const parsed = parseNcmHeader(entry.filePath, { includeCover: true })
      let coverDataUrl = ''
      if (parsed.coverImage && parsed.coverImage.length > 0 && parsed.coverImage.length <= 5 * 1024 * 1024) {
        const mime = parsed.coverMime || 'image/jpeg'
        coverDataUrl = `data:${mime};base64,${parsed.coverImage.toString('base64')}`
      }
      return {
        id,
        kind: 'ncm',
        sourceExt,
        filePath: entry.filePath,
        fileName,
        baseName,
        rootDir: entry.rootDir,
        relativeDir: entry.relativeDir || '',
        fileSize: parsed.fileSize,
        format: parsed.format,
        musicId: parsed.metadata.musicId,
        qqSongId: null,
        title: parsed.metadata.title || baseName,
        artist: parsed.metadata.artistText || '未知歌手',
        album: parsed.metadata.album || '',
        durationMs: parsed.metadata.durationMs || 0,
        bitrate: parsed.metadata.bitrate || 0,
        hasCover: parsed.hasCover,
        coverDataUrl,
        inspectError: null,
        status: 'pending',
        percent: 0,
        message: `待无损还原 (${parsed.format.toUpperCase()})`,
      }
    } catch (err) {
      const msg = (err as Error).message || '解析失败'
      return {
        id,
        kind: 'ncm',
        sourceExt,
        filePath: entry.filePath,
        fileName,
        baseName,
        rootDir: entry.rootDir,
        relativeDir: entry.relativeDir || '',
        fileSize: existsSync(entry.filePath) ? statSync(entry.filePath).size : 0,
        format: 'mp3',
        musicId: null,
        qqSongId: null,
        title: baseName,
        artist: '解析失败',
        album: '',
        durationMs: 0,
        bitrate: 0,
        hasCover: false,
        coverDataUrl: '',
        inspectError: msg,
        status: 'failed',
        percent: 0,
        message: msg,
      }
    }
  }

  // QQ 音乐 QMCv1 / QMCv2
  try {
    const parsed = parseQmcFile(entry.filePath, manualEkey)
    const guess = fromName(fileName)
    const probed = parsed.cipher ? await probeQmcMetadata(parsed) : {}
    return {
      id,
      kind: parsed.kind,
      sourceExt,
      filePath: entry.filePath,
      fileName,
      baseName,
      rootDir: entry.rootDir,
      relativeDir: entry.relativeDir || '',
      fileSize: parsed.fileSize,
      format: parsed.format,
      musicId: null,
      qqSongId: parsed.qqSongId,
      title: probed.title || guess.title || baseName,
      artist: probed.artist || guess.artist || '未知歌手',
      album: probed.album || '',
      durationMs: probed.durationMs || 0,
      bitrate: 0,
      hasCover: Boolean(probed.coverDataUrl),
      coverDataUrl: probed.coverDataUrl || '',
      needsEkey: parsed.needsEkey,
      manualEkey: manualEkey?.trim() || undefined,
      inspectError: parsed.needsEkey ? parsed.footerNote || '缺少 ekey' : null,
      status: parsed.needsEkey ? 'failed' : 'pending',
      percent: 0,
      message: parsed.needsEkey
        ? parsed.footerNote || '新版无内嵌密钥文件：请用 QQ 音乐重新无损下载或填入 ekey'
        : `待无损还原 (${parsed.kind.toUpperCase()} → ${parsed.format.toUpperCase()})`,
    }
  } catch (err) {
    const msg = (err as Error).message || '解析失败'
    const guess = fromName(fileName)
    return {
      id,
      kind: sourceExt.startsWith('m') ? 'qmcv2' : 'qmcv1',
      sourceExt,
      filePath: entry.filePath,
      fileName,
      baseName,
      rootDir: entry.rootDir,
      relativeDir: entry.relativeDir || '',
      fileSize: existsSync(entry.filePath) ? statSync(entry.filePath).size : 0,
      format: sourceExt.includes('flac') ? 'flac' : sourceExt.includes('gg') || sourceExt.includes('ogg') ? 'ogg' : 'mp3',
      musicId: null,
      qqSongId: null,
      title: guess.title || baseName,
      artist: guess.artist || '解析失败',
      album: '',
      durationMs: 0,
      bitrate: 0,
      hasCover: false,
      coverDataUrl: '',
      inspectError: msg,
      status: 'failed',
      percent: 0,
      message: msg,
    }
  }
}

export function formatConvertLogReport(records: ConvertTaskItem[]): string {
  const summary = {
    total: records.length,
    done: records.filter((r) => r.status === 'done').length,
    skipped: records.filter((r) => r.status === 'skipped').length,
    failed: records.filter((r) => r.status === 'failed').length,
  }
  const lines: string[] = [
    '============================================================',
    'AI-SING · 本地无损音频转换日志报告（NCM / QMCv1 / QMCv2）',
    `导出时间: ${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `总计: ${summary.total} | 成功: ${summary.done} | 跳过: ${summary.skipped} | 失败: ${summary.failed}`,
    '============================================================',
    '',
  ]
  const labelMap: Record<ConvertTaskItem['status'], string> = {
    done: '成功',
    skipped: '跳过',
    failed: '失败',
    pending: '待转换',
    converting: '转换中',
  }
  for (const rec of records) {
    lines.push(`[${labelMap[rec.status]}] (${rec.kind.toUpperCase()}) ${rec.fileName} -> ${rec.format.toUpperCase()}`)
    lines.push(`  源文件: ${rec.filePath}`)
    if (rec.outputPath) lines.push(`  输出文件: ${rec.outputPath}`)
    lines.push(`  歌曲信息: ${rec.title || '-'} / ${rec.artist || '-'} / ${rec.album || '-'}`)
    if (rec.message) lines.push(`  说明: ${rec.message}`)
    if (rec.timestamp) lines.push(`  时间: ${rec.timestamp}`)
    lines.push('')
  }
  return lines.join('\r\n')
}

type PreviewEntry =
  | { kind: 'ncm'; header: ParsedNcmHeader; coverBuf: Buffer | null; coverMime: string }
  | { kind: 'qmc'; header: ParsedQmcFile; coverBuf: Buffer | null; coverMime: string }

interface ManagerDeps {
  workerPath: string
  lib: Library
  emit: (state: ConvertQueueState) => void
  onImportedIds: (outputPath: string, ids: { musicId?: number | null; qqSongId?: number | null }) => void
}

/** 统一本地加密音频转换管理器（支持 NCM + QMCv1 + QMCv2，独立 utilityProcess 执行，不阻塞主进程）。 */
export function makeConvertManager({ workerPath, lib, emit, onImportedIds }: ManagerDeps) {
  let items: ConvertTaskItem[] = []
  let running = false
  let cancelled = false
  let proc: UtilityProcess | null = null
  const previews = new Map<string, PreviewEntry>()
  const previewSongs = new Map<string, Found>()

  const push = () => emit({ running, items: items.map((x) => ({ ...x })) })

  async function addPaths(paths: string[]): Promise<ConvertTaskItem[]> {
    const scanned = scanConvertibleFiles(paths, true)
    const added: ConvertTaskItem[] = []
    for (const entry of scanned) {
      if (items.some((x) => x.filePath.toLowerCase() === entry.filePath.toLowerCase())) continue
      const inspected = await inspectConvertibleFile(entry)
      items.push(inspected)
      added.push(inspected)
    }
    if (added.length) push()
    return added
  }

  async function setEkey(id: string, ekey: string): Promise<ConvertTaskItem> {
    const idx = items.findIndex((x) => x.id === id)
    if (idx < 0) throw new Error('找不到该转换任务。')
    const old = items[idx]
    if (old.kind === 'ncm') throw new Error('.ncm 文件无需手动填写 ekey。')
    const updated = await inspectConvertibleFile(
      { filePath: old.filePath, rootDir: old.rootDir, relativeDir: old.relativeDir },
      ekey.trim(),
    )
    if (updated.inspectError) throw new Error(updated.inspectError)
    items[idx] = updated
    previews.delete(id)
    push()
    return updated
  }

  function remove(id: string) {
    if (running) return
    items = items.filter((x) => x.id !== id)
    previews.delete(id)
    previewSongs.delete('cvt:' + id)
    push()
  }

  function clear() {
    if (running) return
    items = []
    previews.clear()
    previewSongs.clear()
    push()
  }

  function killWorker() {
    try { proc?.kill() } catch {}
    proc = null
  }

  function runInWorker(item: ConvertTaskItem, options: ConvertOptions): Promise<{ status: 'done' | 'skipped'; outputPath: string; format: ConvertTaskItem['format']; outputSize?: number; message: string }> {
    return new Promise((ok, no) => {
      const child = utilityProcess.fork(workerPath)
      proc = child
      let settled = false
      const done = (fn: () => void) => {
        if (settled) return
        settled = true
        if (proc === child) proc = null
        fn()
      }
      child.on('message', (msg: any) => {
        if (msg?.type === 'progress') {
          item.percent = Number(msg.percent || 0)
          item.message = `正在无损解壳 ${item.percent}%`
          push()
        } else if (msg?.type === 'result') {
          done(() => ok(msg.result))
        } else if (msg?.type === 'error') {
          done(() => no(new Error(msg.error || '转换失败')))
        }
      })
      child.on('exit', (code) => {
        if (!settled) done(() => no(new Error(cancelled ? '任务已取消' : `转换进程异常退出 (${code})`)))
      })
      child.postMessage({ item, options })
    })
  }

  async function runTargets(targets: ConvertTaskItem[], options: ConvertOptions) {
    if (running || targets.length === 0) return
    running = true
    cancelled = false
    push()
    const imported: { path: string; musicId: number | null; qqSongId: number | null }[] = []

    try {
      for (const item of targets) {
        if (cancelled) break
        if (item.needsEkey && !item.manualEkey) continue
        if (item.inspectError && !existsSync(item.filePath)) continue
        item.status = 'converting'
        item.percent = 0
        item.message = '准备无损解壳…'
        push()
        try {
          const res = await runInWorker(item, options)
          item.status = res.status
          item.percent = 100
          item.format = res.format
          item.outputPath = res.outputPath
          item.outputSize = res.outputSize
          item.message = res.message
          item.timestamp = new Date().toLocaleString('zh-CN', { hour12: false })
          if (options.autoImport && res.outputPath && existsSync(res.outputPath)) {
            imported.push({ path: res.outputPath, musicId: item.musicId, qqSongId: item.qqSongId })
          }
        } catch (err) {
          item.status = 'failed'
          item.message = (err as Error).message || '转换失败'
          item.timestamp = new Date().toLocaleString('zh-CN', { hour12: false })
        }
        push()
      }
    } finally {
      killWorker()
      running = false
      push()
    }

    if (imported.length) {
      await lib.importPaths(imported.map((x) => x.path)).catch(() => {})
      for (const entry of imported) {
        if (entry.musicId || entry.qqSongId) {
          onImportedIds(entry.path, { musicId: entry.musicId, qqSongId: entry.qqSongId })
        }
      }
    }
  }

  function start(options: ConvertOptions) {
    const targets = items.filter((x) => x.status === 'pending' || (x.status === 'failed' && (!x.needsEkey || Boolean(x.manualEkey))))
    return runTargets(targets, options)
  }

  function retryFailed(options: ConvertOptions) {
    const targets = items.filter((x) => x.status === 'failed' && (!x.needsEkey || Boolean(x.manualEkey)))
    for (const t of targets) {
      t.status = 'pending'
      t.percent = 0
      t.message = '等待重试'
    }
    return runTargets(targets, options)
  }

  function cancel() {
    cancelled = true
    killWorker()
  }

  async function ensurePreviewEntry(id: string): Promise<PreviewEntry> {
    const hit = previews.get(id)
    if (hit) return hit
    const item = items.find((x) => x.id === id)
    if (!item) throw new Error('找不到该转换任务。')
    if (item.needsEkey && !item.manualEkey) throw new Error(item.inspectError || '缺少 ekey，无法试听。')

    if (item.kind === 'ncm') {
      const header = parseNcmHeader(item.filePath, { includeCover: true })
      const entry: PreviewEntry = { kind: 'ncm', header, coverBuf: header.coverImage, coverMime: header.coverMime || 'image/jpeg' }
      previews.set(id, entry)
      return entry
    }
    const header = parseQmcFile(item.filePath, item.manualEkey)
    const probed = await probeQmcMetadata(header)
    const entry: PreviewEntry = { kind: 'qmc', header, coverBuf: probed.coverBuf ?? null, coverMime: probed.coverMime || 'image/jpeg' }
    previews.set(id, entry)
    return entry
  }

  async function preparePreview(id: string): Promise<Found> {
    const item = items.find((x) => x.id === id)
    if (!item) throw new Error('找不到该转换任务。')
    const entry = await ensurePreviewEntry(id)
    const songId = `cvt:${id}`
    const fmt = entry.header.format
    const tier = fmt === 'flac' ? 'flac' : 'high'
    const song: Found = {
      id: songId,
      musicId: item.musicId ?? undefined,
      qqSongId: item.qqSongId ?? undefined,
      title: item.title || item.baseName,
      artist: item.artist || '未知歌手',
      album: item.album || undefined,
      source: 'import',
      dur: item.durationMs ? item.durationMs / 1000 : undefined,
      art: entry.coverBuf ? 'cvt' : undefined,
      qualities: [{ id: tier, name: fmt === 'flac' ? '无损' : '高品质', note: `${fmt.toUpperCase()} · 实时解壳试听` }],
      free: false,
      urls: {},
    }
    previewSongs.set(songId, song)
    return song
  }

  function getPreview(token: string): PreviewEntry | null {
    return previews.get(token) ?? null
  }

  function createPreviewStream(entry: PreviewEntry, start: number, end: number) {
    return entry.kind === 'ncm' ? createNcmDecryptedStream(entry.header, start, end) : createQmcDecryptedStream(entry.header, start, end)
  }

  return {
    list: () => items,
    addPaths,
    setEkey,
    remove,
    clear,
    start,
    retryFailed,
    cancel,
    stop: cancel,
    preparePreview,
    getPreview,
    createPreviewStream,
    getPreviewSong: (songId: string) => previewSongs.get(songId),
    songIdsOf: (songId: string) => {
      const s = previewSongs.get(songId)
      return s ? { musicId: s.musicId, qqSongId: s.qqSongId } : null
    },
    logText: () => formatConvertLogReport(items),
  }
}

export type ConvertManager = ReturnType<typeof makeConvertManager>
