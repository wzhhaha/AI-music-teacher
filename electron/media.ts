// app:// 提供界面文件，media:// 提供歌曲和封面。界面拿不到真实路径和网址。
import { nativeImage, net, protocol } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, rmSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { Readable } from 'node:stream'
import { isStreamQuality, neteaseSongId, type StreamPlayMeta, type StreamQuality } from '../src/core/platforms'
import type { Tier } from '../src/core/song'
import type { Db } from '../src/host/db'
import { extOf, MIME } from '../src/host/files'
import type { Library } from '../src/host/library'
import type { ConvertManager } from './audioConverter'
import type { NeteaseClient } from './netease'
import type { QqMusicClient } from './qqMusic'

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
])

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: media:",
  "media-src 'self' blob: media:",
  "connect-src 'self' blob: media:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ')
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' }

export function makeCovers(dir: string) {
  const now = join(dir, 'now') // 跟随播放时的封面，只用一次，每次启动清空
  rmSync(now, { recursive: true, force: true })
  mkdirSync(now, { recursive: true })
  const file = (id: string) => join(id.startsWith('fo:') ? now : dir, createHash('sha1').update(id).digest('hex') + '.jpg')
  /** 缩到 600 像素以内，几千首歌的封面也不会占太多空间。 */
  const shrink = (data: Uint8Array) => {
    const img = nativeImage.createFromBuffer(Buffer.from(data))
    if (img.isEmpty()) return data // 认不出的格式（例如 WebP）原样保存，界面能显示
    const { width, height } = img.getSize()
    return (Math.max(width, height) > 600 ? img.resize(width > height ? { width: 600, quality: 'best' } : { height: 600, quality: 'best' }) : img).toJPEG(88)
  }
  return { file, shrink, save: (id: string, data: Uint8Array) => writeFile(file(id), shrink(data)) }
}
export type Covers = ReturnType<typeof makeCovers>

const open = { 'access-control-allow-origin': '*' } // 界面要读封面的颜色，升降调要读声音

const ALLOWED_REMOTE_HOSTS = /(^|\.)(music\.126\.net|126\.net|gtimg\.cn|qlogo\.cn|qpic\.cn|qq\.com)$/i

function parseRange(range: string | null, size: number): { has: boolean; start: number; end: number } {
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '')
  let start = 0
  let end = size - 1
  if (m && (m[1] || m[2])) {
    if (m[1]) ((start = +m[1]), m[2] && (end = Math.min(+m[2], end)))
    else start = Math.max(0, size - +m[2])
  }
  return { has: Boolean(m && (m[1] || m[2])), start, end }
}

async function localAudio(path: string, range: string | null) {
  const { size } = await stat(path)
  const { has, start, end } = parseRange(range, size)
  if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
  return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
    status: has ? 206 : 200,
    headers: {
      'content-type': MIME[extOf(path)] ?? 'application/octet-stream',
      'content-length': String(end - start + 1),
      'accept-ranges': 'bytes',
      ...open,
      ...(has && { 'content-range': `bytes ${start}-${end}/${size}` }),
    },
  })
}

export interface ServeExtras {
  netease: NeteaseClient
  qqMusic: QqMusicClient
  converter: ConvertManager
  emitPlayMeta: (meta: StreamPlayMeta) => void
  emitPlayError?: (err: { songId: string; reason: string }) => void
}

export function serve(
  ui: string,
  db: Db,
  lib: Library,
  covers: Covers,
  speech: (name: string) => string,
  band: (name: string) => string,
  extras?: ServeExtras,
) {
  protocol.handle('app', async (req) => {
    const path = decodeURIComponent(new URL(req.url).pathname)
    const file = normalize(join(ui, path === '/' ? 'index.html' : path))
    if (!file.startsWith(ui + sep) || !existsSync(file)) return new Response('not found', { status: 404 })
    return new Response(await readFile(file), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' } })
  })

  protocol.handle('media', async (req) => {
    const u = new URL(req.url)
    const id = decodeURIComponent(u.pathname.slice(1))
    try {
      if (u.hostname === 'remote') {
        const raw = u.searchParams.get('u') ?? ''
        const target = new URL(raw.replace(/^http:\/\//i, 'https://'))
        if (target.protocol !== 'https:' || !ALLOWED_REMOTE_HOSTS.test(target.hostname)) return new Response(null, { status: 403 })
        const r = await globalThis.fetch(target.toString(), {
          headers: target.hostname.includes('126.net') ? { Referer: 'https://music.163.com/' } : { Referer: 'https://y.qq.com/' },
          signal: AbortSignal.timeout(15000),
        })
        if (!r.ok) return new Response(null, { status: 404 })
        const data = covers.shrink(new Uint8Array(await r.arrayBuffer()))
        return new Response(data as BodyInit, { headers: { 'content-type': data[0] === 0xff ? 'image/jpeg' : (r.headers.get('content-type') ?? 'image/jpeg'), 'cache-control': 'max-age=86400', ...open } })
      }
      if (u.hostname === 'cover') {
        if (id.startsWith('cvt:') && extras) {
          const entry = extras.converter.getPreview(id.slice(4))
          if (entry?.coverBuf) return new Response(new Uint8Array(entry.coverBuf) as BodyInit, { headers: { 'content-type': entry.coverMime || 'image/jpeg', ...open } })
          return new Response(null, { status: 404 })
        }
        const file = covers.file(id)
        if (existsSync(file)) return new Response(await readFile(file), { headers: { 'content-type': 'image/jpeg', ...open } })
        const art = lib.get(id)?.art
        if (!art?.startsWith('https://')) return new Response(null, { status: 404 })
        const thumb = u.searchParams.has('s')
        const fetchUrl =
          thumb && id.startsWith('ia:')
            ? `https://archive.org/services/img/${encodeURIComponent(id.slice(3, id.indexOf('/')))}`
            : thumb && id.startsWith('ne:') && !art.includes('?')
              ? `${art}?param=300y300`
              : art
        const r = await net.fetch(fetchUrl, { signal: AbortSignal.timeout(20000) })
        if (!r.ok) return new Response(null, { status: 404 })
        const data = covers.shrink(new Uint8Array(await r.arrayBuffer()))
        if (db.song(id) && !thumb) await writeFile(covers.file(id), data)
        return new Response(data as BodyInit, { headers: { 'content-type': data[0] === 0xff ? 'image/jpeg' : (r.headers.get('content-type') ?? 'image/jpeg'), ...open } })
      }
      if (u.hostname === 'speech') return new Response(await readFile(speech(id)), { headers: { 'content-type': 'audio/mpeg', ...open } })
      if (u.hostname === 'band' && /^[0-9a-f]{40}\.ogg$/.test(id)) return await localAudio(band(id), req.headers.get('range'))
      if (u.hostname === 'song') {
        const tier = u.searchParams.get('tier') as Tier
        const rawQ = u.searchParams.get('q')
        const quality: StreamQuality = isStreamQuality(rawQ) ? rawQ : 'lossless'
        const range = req.headers.get('range')

        // 本地加密文件实时解壳试听（NCM + QMCv1 + QMCv2）
        if (id.startsWith('cvt:') && extras) {
          const entry = extras.converter.getPreview(id.slice(4))
          if (!entry) return new Response(null, { status: 404 })
          const size = entry.header.audioSize
          const { has, start, end } = parseRange(range, size)
          if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
          const stream = extras.converter.createPreviewStream(entry, start, end)
          return new Response(Readable.toWeb(stream) as ReadableStream, {
            status: has ? 206 : 200,
            headers: {
              'content-type': MIME[entry.header.format] ?? 'audio/mpeg',
              'content-length': String(end - start + 1),
              'accept-ranges': 'bytes',
              ...open,
              ...(has && { 'content-range': `bytes ${start}-${end}/${size}` }),
            },
          })
        }

        const file = db.bySong(id).find((f) => f.tier === tier && existsSync(f.path))
        if (file) return await localAudio(file.path, range)

        // 网易云音乐直连播放流
        if (id.startsWith('ne:') && extras) {
          const songId = neteaseSongId(id)
          if (!songId) return new Response(null, { status: 404 })
          const song = lib.get(id)
          try {
            for (let attempt = 0; attempt < 2; attempt++) {
              const info = await extras.netease.getSongUrlByQuality(songId, quality, attempt > 0)
              if (!info.url) {
                const acc = extras.netease.account()
                const reason = song?.isPaidAlbum
                  ? '这是网易云数字专辑曲目，需单独购买后才能播放'
                  : song?.isVip
                    ? !acc.loggedIn
                      ? '这是网易云 VIP 曲目，请先登录黑胶 VIP 账号'
                      : (acc.user?.vipType ?? 0) <= 0
                        ? '这是网易云 VIP 曲目，当前账号未开通黑胶 VIP'
                        : '网易云未返回播放直链，该曲可能需单独购买数字专辑或受版权限制'
                    : '网易云未返回播放直链，该曲可能暂无版权或已下架'
                extras.emitPlayError?.({ songId: id, reason })
                return new Response(null, { status: 403 })
              }
              extras.emitPlayMeta({
                songId: id,
                platform: 'netease',
                requestedQuality: quality,
                actualLevel: info.level,
                actualName: info.levelName,
                type: info.type || 'mp3',
                br: info.br,
                size: info.size,
                isTrial: info.isTrial,
              })
              const r = await globalThis.fetch(info.url, {
                headers: { ...(range ? { range } : {}), Referer: 'https://music.163.com/' },
                signal: req.signal,
              })
              if ((r.status === 403 || r.status === 410) && attempt === 0) {
                void r.body?.cancel()
                continue
              }
              if (!r.ok) {
                extras.emitPlayError?.({ songId: id, reason: `网易云音频流返回 HTTP ${r.status}，请稍后重试` })
                return new Response(null, { status: r.status })
              }
              const headers = new Headers(open)
              for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) r.headers.get(k) && headers.set(k, r.headers.get(k)!)
              if (!headers.get('content-type')) headers.set('content-type', MIME[info.type] ?? 'audio/mpeg')
              return new Response(r.body, { status: r.status, headers })
            }
          } catch {
            extras.emitPlayError?.({ songId: id, reason: '连接网易云音频服务器失败，请检查网络后重试' })
            return new Response(null, { status: 502 })
          }
          return new Response(null, { status: 502 })
        }

        // QQ 音乐直连播放流
        if (id.startsWith('qq:') && extras) {
          const song = lib.get(id)
          if (!song) return new Response(null, { status: 404 })
          try {
            for (let attempt = 0; attempt < 2; attempt++) {
              const info = await extras.qqMusic.getSongUrl(song, quality, attempt > 0)
              if (!info.url) {
                const acc = extras.qqMusic.account()
                const reason = song.isVip
                  ? !acc.loggedIn
                    ? '这是 QQ 音乐 VIP 曲目，请先登录绿钻 / 超级会员账号'
                    : (acc.user?.vipType ?? 0) <= 0
                      ? '这是 QQ 音乐 VIP 曲目，当前账号未开通绿钻 / 超级会员'
                      : 'QQ 音乐未返回播放直链，该曲可能需单独购买数字专辑或受版权限制'
                  : !acc.loggedIn
                    ? 'QQ 音乐未返回播放直链，该曲可能需要登录账号或受版权限制'
                    : 'QQ 音乐未返回播放直链，该曲可能无版权或需单独购买数字专辑'
                extras.emitPlayError?.({ songId: id, reason })
                return new Response(null, { status: 403 })
              }
              extras.emitPlayMeta({
                songId: id,
                platform: 'qqmusic',
                requestedQuality: quality,
                actualLevel: info.level,
                actualName: info.levelName,
                type: info.type || 'mp3',
                br: info.br,
                size: info.size,
                isTrial: info.isTrial,
              })
              const r = await globalThis.fetch(info.url, {
                headers: { ...(range ? { range } : {}), Referer: 'https://y.qq.com/' },
                signal: req.signal,
              })
              if ((r.status === 403 || r.status === 410) && attempt === 0) {
                void r.body?.cancel()
                continue
              }
              if (!r.ok) {
                extras.emitPlayError?.({ songId: id, reason: `QQ 音乐音频流返回 HTTP ${r.status}，请稍后重试` })
                return new Response(null, { status: r.status })
              }
              const headers = new Headers(open)
              for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) r.headers.get(k) && headers.set(k, r.headers.get(k)!)
              if (!headers.get('content-type')) headers.set('content-type', MIME[info.type] ?? 'audio/mpeg')
              return new Response(r.body, { status: r.status, headers })
            }
          } catch {
            extras.emitPlayError?.({ songId: id, reason: '连接 QQ 音乐音频服务器失败，请检查网络后重试' })
            return new Response(null, { status: 502 })
          }
          return new Response(null, { status: 502 })
        }

        const src = lib.get(id)?.urls[tier]
        if (!src) return new Response(null, { status: 404 })
        const r = await net.fetch(src.url, { headers: range ? { range } : {}, signal: req.signal })
        const headers = new Headers(open)
        for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) r.headers.get(k) && headers.set(k, r.headers.get(k)!)
        return new Response(r.body, { status: r.status, headers })
      }
    } catch {
      return new Response(null, { status: 502 })
    }
    return new Response(null, { status: 404 })
  })
}
