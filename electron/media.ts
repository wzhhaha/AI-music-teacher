// app:// 提供界面文件，media:// 提供歌曲和封面。界面拿不到真实路径和网址。
import { nativeImage, net, protocol } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, rmSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { Readable } from 'node:stream'
import type { Tier } from '../src/core/song'
import type { Db } from '../src/host/db'
import { extOf, MIME } from '../src/host/files'
import type { Library } from '../src/host/library'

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

async function localAudio(path: string, range: string | null) {
  const { size } = await stat(path)
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '')
  let start = 0
  let end = size - 1
  if (m && (m[1] || m[2])) {
    if (m[1]) (start = +m[1]), m[2] && (end = Math.min(+m[2], end))
    else start = Math.max(0, size - +m[2])
  }
  if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
  return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
    status: m ? 206 : 200,
    headers: {
      'content-type': MIME[extOf(path)] ?? 'application/octet-stream',
      'content-length': String(end - start + 1),
      'accept-ranges': 'bytes',
      ...open,
      ...(m && { 'content-range': `bytes ${start}-${end}/${size}` }),
    },
  })
}

export function serve(ui: string, db: Db, lib: Library, covers: Covers, speech: (name: string) => string, band: (name: string) => string) {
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
      if (u.hostname === 'cover') {
        const file = covers.file(id)
        if (existsSync(file)) return new Response(await readFile(file), { headers: { 'content-type': 'image/jpeg', ...open } })
        const art = lib.get(id)?.art
        if (!art?.startsWith('https://')) return new Response(null, { status: 404 })
        // 列表里的小图用 Archive 的缩略图，它的原图常有好几 MB
        const thumb = u.searchParams.has('s') && id.startsWith('ia:')
        const r = await net.fetch(thumb ? `https://archive.org/services/img/${encodeURIComponent(id.slice(3, id.indexOf('/')))}` : art, { signal: AbortSignal.timeout(20000) })
        if (!r.ok) return new Response(null, { status: 404 })
        const data = covers.shrink(new Uint8Array(await r.arrayBuffer()))
        if (db.song(id) && !thumb) await writeFile(covers.file(id), data) // 只为收进音乐库的歌保存封面
        return new Response(data as BodyInit, { headers: { 'content-type': data[0] === 0xff ? 'image/jpeg' : (r.headers.get('content-type') ?? 'image/jpeg'), ...open } })
      }
      if (u.hostname === 'speech') return new Response(await readFile(speech(id)), { headers: { 'content-type': 'audio/mpeg' } })
      if (u.hostname === 'band' && /^[0-9a-f]{40}\.ogg$/.test(id)) return await localAudio(band(id), req.headers.get('range'))
      if (u.hostname === 'song') {
        const tier = u.searchParams.get('tier') as Tier
        const range = req.headers.get('range')
        const file = db.bySong(id).find((f) => f.tier === tier && existsSync(f.path))
        if (file) return await localAudio(file.path, range)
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
