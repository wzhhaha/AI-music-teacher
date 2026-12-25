// 三个公开音源。联网函数由外面传入，所以电脑版和手机版可以共用。
import { score, tokens, type Found, type Quality, type Tier } from './song'

export type Json = (url: string) => Promise<any>
export type OnlineSource = 'archive' | 'audius' | 'preview' | 'netease' | 'qqmusic'
const APP = 'app_name=music-app'

export async function pool<T, R>(list: T[], size: number, job: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, list.length) }, async () => {
      while (next < list.length) {
        const i = next++
        out[i] = await job(list[i])
      }
    }),
  )
  return out
}

/* ---------- Internet Archive ---------- */
const mb = (n: unknown) => (Number(n) ? ` · ${(Number(n) / 1048576).toFixed(1)} MB` : '')
const secs = (v?: string) => (!v ? undefined : v.includes(':') ? v.split(':').reduce((a, x) => a * 60 + +x, 0) : +v) || undefined

export function licenseName(url = '') {
  const m = /creativecommons\.org\/(licenses|publicdomain)\/([a-z+-]+)(?:\/([\d.]+))?/i.exec(url)
  if (!m) return undefined
  if (m[1].toLowerCase() === 'publicdomain') return m[2] === 'zero' ? 'CC0' : '公有领域'
  return `CC ${m[2].toUpperCase()}${m[3] ? ' ' + m[3] : ''}`
}

const FORMATS: [RegExp, Tier, string, string][] = [
  [/^(24bit )?flac$/i, 'flac', 'flac', '无损 FLAC'],
  [/^wave$/i, 'flac', 'wav', '无损 WAV'],
  [/^(vbr|320kbps|256kbps|192kbps) mp3$|^mp3$/i, 'high', 'mp3', 'MP3'],
  [/^(128kbps|64kbps) mp3$/i, 'std', 'mp3', 'MP3'],
  [/^ogg vorbis$/i, 'std', 'ogg', 'OGG'],
]
const NAME: Record<Tier, string> = { flac: '无损', high: '高品质', std: '标准', prev: '试听' }

/** 把一张专辑的文件清单整理成一首首歌。没有知识共享授权的专辑不要。 */
export function archiveSongs(meta: any): Found[] {
  const m = meta?.metadata
  const license = licenseName([].concat(m?.licenseurl ?? []).join(' '))
  if (!m || !license || meta.is_dark || m['access-restricted-item']) return []
  const id: string = m.identifier
  const at = (name: string) => `https://archive.org/download/${encodeURIComponent(id)}/${name.split('/').map(encodeURIComponent).join('/')}`
  const files: any[] = meta.files ?? []
  const groups = new Map<string, any[]>()
  for (const f of files) {
    if (f.private === 'true' || !FORMATS.some(([re]) => re.test(f.format ?? ''))) continue
    const key = f.source === 'original' ? f.name : f.original
    groups.set(key, [...(groups.get(key) ?? []), f])
  }
  const cover = files.find((f) => /^jpeg|^png/i.test(f.format ?? '') && f.source === 'original' && /cover|front|folder/i.test(f.name))
  return [...groups].map(([key, list]) => {
    const info = { ...Object.assign({}, ...[...list].reverse()), ...files.find((f) => f.name === key) }
    const urls: Found['urls'] = {}
    const qualities: Quality[] = []
    for (const [re, tier, ext, kind] of FORMATS) {
      const f = list.find((x) => re.test(x.format))
      if (!f || urls[tier]) continue
      urls[tier] = { url: at(f.name), ext }
      qualities.push({ id: tier, name: NAME[tier], note: kind + mb(f.size) })
    }
    return {
      id: `ia:${id}/${key}`,
      title: info.title || key.replace(/^.*\//, '').replace(/\.\w+$/, ''),
      artist: info.artist || info.creator || [].concat(m.creator ?? []).join('、') || '未署名',
      album: String(m.title ?? ''),
      source: 'archive' as const,
      dur: secs(info.length),
      art: cover ? at(cover.name) : `https://archive.org/services/img/${encodeURIComponent(id)}`,
      license,
      page: `https://archive.org/details/${encodeURIComponent(id)}`,
      qualities,
      free: true,
      urls,
    }
  })
}

const archiveMeta = (json: Json, id: string) => json(`https://archive.org/metadata/${encodeURIComponent(id)}`)

async function archive(json: Json, q: string): Promise<Found[]> {
  const words = tokens(q)
  if (!words.length) return []
  // 只查经过整理、带授权的两个音乐合集，避开来路不明的个人上传
  const where = words.map((w) => `(title:(${w}) OR creator:(${w}) OR subject:(${w}))`).join(' AND ')
  const p = new URLSearchParams({ q: `${where} AND mediatype:audio AND collection:(netlabels OR jamendo-albums) AND licenseurl:*`, rows: '12', output: 'json' })
  for (const f of ['identifier', 'title', 'creator', 'subject']) p.append('fl[]', f)
  const docs: any[] = (await json(`https://archive.org/advancedsearch.php?${p}`))?.response?.docs ?? []
  const text = (d: any) => [d.title, d.creator, d.subject].flat().filter(Boolean).join(' ')
  // 它对部分中日韩文字会忽略关键词、返回不相干的专辑，所以自己再核对一遍
  const good = docs.filter((d) => score(words, text(d), ''))
  const metas = await pool(good, 8, (d) => archiveMeta(json, d.identifier).catch(() => null))
  return metas
    .flatMap((m) => {
      const songs = archiveSongs(m).map((s) => ({ s, n: score(words, s.title, s.artist, [s.album, m.metadata.subject].flat().join(' ')) }))
      const exact = songs.filter((x) => x.n >= 2)
      return (exact.length ? exact : songs).slice(0, 5) // 整张专辑命中时只列前几首
    })
    .sort((a, b) => b.n - a.n)
    .map((x) => x.s)
}

/* ---------- Audius ---------- */
export function audiusSong(t: any): Found | null {
  if (!t?.is_streamable || t.is_stream_gated || t.is_delete || t.is_available === false || t.is_unlisted) return null
  const free = !!t.is_downloadable && !t.is_download_gated
  const ext = /\.(flac|wav)$/i.exec(t.orig_filename ?? '')?.[1].toLowerCase()
  const api = `https://api.audius.co/v1/tracks/${encodeURIComponent(t.id)}`
  const urls: Found['urls'] = { high: { url: `${api}/stream?${APP}`, ext: 'mp3' } }
  const qualities: Quality[] = [{ id: 'high', name: '高品质', note: 'MP3 320 kbps' }]
  if (free && ext && t.is_original_available) {
    urls.flac = { url: `${api}/download?${APP}`, ext }
    qualities.unshift({ id: 'flac', name: '无损', note: `作者上传的 ${ext.toUpperCase()} 原文件` })
  }
  return {
    id: 'au:' + t.id,
    title: t.title,
    artist: t.user?.name ?? '未署名',
    album: t.genre || undefined,
    source: 'audius',
    dur: t.duration || undefined,
    art: t.artwork?.['480x480'],
    license: t.license && t.license !== 'All rights reserved' ? t.license : undefined,
    page: t.permalink ? 'https://audius.co' + t.permalink : undefined,
    qualities,
    free,
    urls,
  }
}
const audiusList = (r: any) => (r?.data ?? []).map(audiusSong).filter(Boolean) as Found[]

/* ---------- iTunes 试听 ---------- */
/** 按文字选商店：假名查日本，汉字先查香港再查日本，其他查美国。韩国没有 iTunes 商店，韩文歌在美国商店里有。 */
const storesFor = (q: string) => (/[\u3040-\u30ff]/.test(q) ? [['jp', 'ja_jp']] : /[\u4e00-\u9fff]/.test(q) ? [['hk', 'zh_hk'], ['jp', 'ja_jp']] : [['us', 'en_us']])

export function itunesSong(t: any): Found | null {
  if (!t?.previewUrl || t.kind !== 'song') return null
  return {
    id: 'it:' + t.trackId,
    title: t.trackName,
    artist: t.artistName,
    album: t.collectionName,
    source: 'preview',
    dur: 30,
    full: t.trackTimeMillis ? t.trackTimeMillis / 1000 : undefined,
    art: t.artworkUrl100?.replace(/100x100bb/, '600x600bb'),
    page: t.trackViewUrl,
    qualities: [{ id: 'prev', name: '试听', note: '30 秒片段' }],
    free: false,
    urls: { prev: { url: t.previewUrl, ext: 'm4a' } },
  }
}
export async function itunesRaw(json: Json, q: string, limit = 20): Promise<any[]> {
  const all: any[] = []
  for (const [country, lang] of storesFor(q)) {
    all.push(...((await json(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, country, lang, media: 'music', entity: 'song', limit: String(limit) })}`))?.results ?? []))
    if (all.some((t) => score(tokens(q), t.trackName ?? '', t.artistName ?? ''))) break
  }
  return all.filter((t, i) => all.findIndex((x) => x.trackId === t.trackId) === i)
}

/* ---------- 对外 ---------- */
export function makeSources(json: Json) {
  return {
    async search(q: string, from: OnlineSource): Promise<Found[]> {
      if (from === 'netease' || from === 'qqmusic') return []
      if (from === 'archive') return archive(json, q)
      if (from === 'preview') return (await itunesRaw(json, q)).map(itunesSong).filter(Boolean) as Found[]
      return audiusList(await json(`https://api.audius.co/v1/tracks/search?${new URLSearchParams({ query: q, limit: '25' })}&${APP}`))
    },
    async trending(): Promise<Found[]> {
      return audiusList(await json(`https://api.audius.co/v1/tracks/trending?limit=24&${APP}`))
    },
    /** 把可信网站的网址变成能直接播放、下载的歌。认不出来时返回空。 */
    async fromUrl(link: string): Promise<Found[]> {
      const u = new URL(link)
      const ia = /(^|\.)archive\.org$/.test(u.hostname) && /^\/(?:details|download)\/([^/?#]+)/.exec(u.pathname)
      if (ia) return archiveSongs(await archiveMeta(json, decodeURIComponent(ia[1])))
      if (/(^|\.)audius\.co$/.test(u.hostname)) {
        const r = (await json(`https://api.audius.co/v1/resolve?url=${encodeURIComponent('https://audius.co' + u.pathname)}&${APP}`))?.data
        return audiusList({ data: [r].flat() })
      }
      return []
    },
    /** 只知道歌名和歌手时，查封面和时长（跟随播放用）。 */
    async lookup(title: string, artist: string) {
      const hit = (await itunesRaw(json, `${title} ${artist}`.trim(), 5)).find((t) => score(tokens(title), t.trackName ?? '', ''))
      return hit ? { art: hit.artworkUrl100?.replace(/100x100bb/, '600x600bb') as string | undefined, dur: hit.trackTimeMillis / 1000 } : null
    },
  }
}
