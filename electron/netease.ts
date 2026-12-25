// 网易云音乐本地直连 EAPI 客户端（AES-128-ECB + MD5 签名，无需自建第三方后端，Cookie 仅加密保存在本机）。
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import {
  formatActualLevelLabel,
  qualityToNeteaseLevel,
  type NeteaseLevel,
  type PlatformAccount,
  type PlatformPlaylist,
  type PlatformQrKey,
  type PlatformQrPoll,
  type StreamQuality,
} from '../src/core/platforms'
import type { Found, Quality } from '../src/core/song'
import type { Db } from '../src/host/db'

const EAPI_KEY = Buffer.from('e82ckenh8dichen8', 'utf8')
const EAPI_BASE = 'https://interface.music.163.com'
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 NeteaseMusicDesktop/3.1.3.203419'
const COOKIE_KEY = '_neteaseCookie'

function md5Hex(text: string): string {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

export function encryptEapiParams(apiPath: string, payloadObj: Record<string, unknown>): string {
  const text = JSON.stringify(payloadObj)
  const digest = md5Hex(`nobody${apiPath}use${text}md5forencrypt`)
  const message = `${apiPath}-36cd479b6b5-${text}-36cd479b6b5-${digest}`
  const cipher = createCipheriv('aes-128-ecb', EAPI_KEY, null)
  cipher.setAutoPadding(true)
  const encrypted = Buffer.concat([cipher.update(message, 'utf8'), cipher.final()])
  return encrypted.toString('hex').toUpperCase()
}

export function decryptEapiResponse(buf: Buffer): Buffer {
  const decipher = createDecipheriv('aes-128-ecb', EAPI_KEY, null)
  decipher.setAutoPadding(true)
  return Buffer.concat([decipher.update(buf), decipher.final()])
}

export function parseCookieString(cookieStr: string): Map<string, string> {
  const map = new Map<string, string>()
  if (!cookieStr || typeof cookieStr !== 'string') return map
  const trimmed = cookieStr.trim()
  // 允许用户直接粘贴裸 MUSIC_U token 或完整 "MUSIC_U=...; __csrf=..." 字符串
  if (trimmed && !trimmed.includes('=') && trimmed.length > 30) {
    map.set('MUSIC_U', trimmed)
    return map
  }
  const parts = trimmed.split(/;\s*/)
  for (const part of parts) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (!key) continue
    const lower = key.toLowerCase()
    if (['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly'].includes(lower)) continue
    map.set(key, val)
  }
  return map
}

function mergeSetCookies(cookieMap: Map<string, string>, setCookieHeaders: string[]): Map<string, string> {
  const merged = new Map(cookieMap)
  for (const headerLine of setCookieHeaders) {
    if (!headerLine || typeof headerLine !== 'string') continue
    const firstPair = headerLine.split(';')[0]
    const idx = firstPair.indexOf('=')
    if (idx <= 0) continue
    const key = firstPair.slice(0, idx).trim()
    const val = firstPair.slice(idx + 1).trim()
    if (key) merged.set(key, val)
  }
  return merged
}

export function serializeCookieMap(cookieMap: Map<string, string>): string {
  const parts: string[] = []
  for (const [k, v] of cookieMap.entries()) {
    if (v !== undefined && v !== null && v !== '') parts.push(`${k}=${v}`)
  }
  return parts.join('; ')
}

function randomHex(len: number): string {
  return randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len)
}

export interface NeteaseSongUrlInfo {
  id: number
  url: string
  type: string
  br: number
  size: number
  level: string
  time: number
  isTrial: boolean
  freeTrialInfo: { start?: number; end?: number } | null
  code: number
}

export interface NeteaseLyricRaw {
  lrc: string
  tlyric: string
  pureMusic: boolean
}

export function normalizeNeteaseSong(raw: any): Found {
  const arList = Array.isArray(raw.ar) ? raw.ar : Array.isArray(raw.artists) ? raw.artists : []
  const artists = arList.map((a: any) => (a && a.name ? String(a.name).trim() : '')).filter(Boolean) as string[]
  const albumObj = raw.al || raw.album || {}
  const fee = Number(raw.fee || 0)
  const songId = Number(raw.id)
  const rawCover = albumObj.picUrl ? String(albumObj.picUrl).replace(/^http:\/\//i, 'https://') : ''
  const hasHiRes = Boolean(raw.hr)
  const hasLossless = Boolean(raw.sq || raw.hr)
  const durMs = Number(raw.dt || raw.duration || 0)

  const qualities: Quality[] = []
  if (hasLossless) qualities.push({ id: 'flac', name: hasHiRes ? 'Hi-Res / 无损' : '无损', note: 'FLAC 无损' })
  qualities.push({ id: 'high', name: '高品质', note: 'MP3 320 kbps' })
  qualities.push({ id: 'std', name: '标准', note: 'MP3 128 kbps' })

  return {
    id: `ne:${songId}`,
    musicId: songId,
    title: raw.name ? String(raw.name).trim() : '未知歌曲',
    artist: artists.join(' / ') || '未知歌手',
    album: albumObj.name ? String(albumObj.name).trim() : undefined,
    source: 'netease',
    dur: durMs > 0 ? durMs / 1000 : undefined,
    art: rawCover || undefined,
    page: `https://music.163.com/#/song?id=${songId}`,
    qualities,
    free: true,
    isVip: fee === 1,
    isPaidAlbum: fee === 4,
    hasHiRes,
    hasLossless,
    urls: {},
  }
}

interface Deps {
  db: Db
  seal: (text: string) => Promise<string>
  unseal: (secret: string) => Promise<string>
  onAccount?: (acc: PlatformAccount) => void
}

export function makeNetease({ db, seal, unseal, onAccount }: Deps) {
  let cookieMap = new Map<string, string>()
  const deviceId = randomHex(32).toUpperCase()
  let cachedAccount: PlatformAccount = { platform: 'netease', loggedIn: false, user: null }
  const urlCache = new Map<string, { info: NeteaseSongUrlInfo; at: number }>()
  const URL_TTL = 10 * 60 * 1000

  async function persistCookie() {
    const raw = serializeCookieMap(cookieMap)
    if (!raw) {
      db.set(COOKIE_KEY, '')
      return
    }
    db.set(COOKIE_KEY, await seal(raw))
  }

  async function restore() {
    const encrypted = db.get<string>(COOKIE_KEY, '')
    if (!encrypted) return cachedAccount
    try {
      const raw = await unseal(encrypted)
      cookieMap = parseCookieString(raw)
      if (cookieMap.get('MUSIC_U')) {
        cachedAccount = await getAccountInfo().catch(() => ({ platform: 'netease', loggedIn: false, user: null }))
        onAccount?.(cachedAccount)
      }
    } catch {
      cookieMap.clear()
    }
    return cachedAccount
  }

  async function eapiRequest(apiPath: string, data: Record<string, unknown> = {}): Promise<{ body: any; setCookies: string[] }> {
    const requestId = `${Date.now()}_${String(Math.floor(Math.random() * 1000)).padStart(4, '0')}`
    const headerObj: Record<string, string> = {
      osver: 'Microsoft-Windows-10-Professional-build-22631-64bit',
      deviceId,
      os: 'pc',
      appver: '3.1.3.203419',
      versioncode: '140',
      mobilename: '',
      buildver: String(Math.floor(Date.now() / 1000)),
      resolution: '1920x1080',
      __csrf: cookieMap.get('__csrf') || '',
      channel: 'netease',
      requestId,
    }
    if (cookieMap.get('MUSIC_U')) headerObj.MUSIC_U = cookieMap.get('MUSIC_U')!

    const payload = {
      ...data,
      header: JSON.stringify(headerObj),
      e_r: false,
    }

    const paramsHex = encryptEapiParams(apiPath, payload)
    const eapiPath = apiPath.replace(/^\/api\//, '/eapi/')
    const url = `${EAPI_BASE}${eapiPath}`

    const cookieCopy = new Map(cookieMap)
    cookieCopy.set('os', 'pc')
    cookieCopy.set('appver', '3.1.3.203419')
    cookieCopy.set('channel', 'netease')
    if (!cookieCopy.has('NMTID')) cookieCopy.set('NMTID', randomHex(32))

    // 使用 Node 原生 Undici fetch，确保 Cookie / Referer / Set-Cookie 完整收发，不受 Chromium 策略限制
    const res = await globalThis.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': DEFAULT_UA,
        Referer: 'https://music.163.com',
        Cookie: serializeCookieMap(cookieCopy),
      },
      body: `params=${encodeURIComponent(paramsHex)}`,
      signal: AbortSignal.timeout(20000),
    })

    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    if (setCookies.length > 0) {
      cookieMap = mergeSetCookies(cookieMap, setCookies)
    }

    const rawBuf = Buffer.from(await res.arrayBuffer())
    let jsonText = rawBuf.toString('utf8').trim()
    if (!jsonText.startsWith('{') && !jsonText.startsWith('[')) {
      try {
        jsonText = decryptEapiResponse(rawBuf).toString('utf8').trim()
      } catch {
        // 服务端返回明文错误时直接走下面 JSON 解析报错
      }
    }

    let parsed: any
    try {
      parsed = JSON.parse(jsonText)
    } catch {
      throw new Error(`网易云接口返回格式异常 (HTTP ${res.status})`)
    }
    return { body: parsed, setCookies }
  }

  async function createQrKey(): Promise<PlatformQrKey> {
    const { body } = await eapiRequest('/api/login/qrcode/unikey', { type: 3 })
    if (body.code !== 200 || !body.unikey) {
      throw new Error(body.message || `获取登录二维码失败 (code ${body.code})`)
    }
    const unikey = String(body.unikey)
    return { platform: 'netease', key: unikey, qrUrl: `https://music.163.com/login?codekey=${unikey}` }
  }

  async function checkQrStatus(unikey: string): Promise<PlatformQrPoll> {
    const { body } = await eapiRequest('/api/login/qrcode/client/login', { key: unikey, type: 3 })
    const code = Number(body.code || 0)
    const state: PlatformQrPoll['state'] =
      code === 803 ? 'done' : code === 802 ? 'scanned' : code === 800 ? 'expired' : code === 801 ? 'waiting' : 'error'
    const poll: PlatformQrPoll = {
      state,
      code,
      message: String(body.message || (code === 801 ? '请使用网易云音乐 App 扫码' : code === 802 ? '已扫码，请在手机上确认登录' : code === 800 ? '二维码已过期，请刷新' : '')),
      nickname: String(body.nickname || ''),
      avatarUrl: body.avatarUrl ? String(body.avatarUrl).replace(/^http:\/\//i, 'https://') : '',
    }
    if (code === 803) {
      urlCache.clear()
      await persistCookie()
      cachedAccount = await getAccountInfo()
      poll.account = cachedAccount
      onAccount?.(cachedAccount)
    }
    return poll
  }

  async function loginWithCookie(cookieStr: string): Promise<PlatformAccount> {
    const nextMap = parseCookieString(cookieStr)
    if (!nextMap.get('MUSIC_U')) {
      throw new Error('Cookie 中未找到 MUSIC_U，请粘贴有效的 MUSIC_U 或完整 Cookie 字符串。')
    }
    const prev = cookieMap
    cookieMap = nextMap
    try {
      const acc = await getAccountInfo()
      if (!acc.loggedIn) {
        cookieMap = prev
        throw new Error('该 Cookie 无效或已过期，请重新获取。')
      }
      urlCache.clear()
      cachedAccount = acc
      await persistCookie()
      onAccount?.(cachedAccount)
      return cachedAccount
    } catch (e) {
      cookieMap = prev
      throw e
    }
  }

  async function logout() {
    cookieMap.clear()
    urlCache.clear()
    cachedAccount = { platform: 'netease', loggedIn: false, user: null }
    await persistCookie()
    onAccount?.(cachedAccount)
  }

  async function getAccountInfo(): Promise<PlatformAccount> {
    if (!cookieMap.get('MUSIC_U')) {
      cachedAccount = { platform: 'netease', loggedIn: false, user: null }
      return cachedAccount
    }
    const { body } = await eapiRequest('/api/nuser/account/get', {})
    if (body.code !== 200) {
      throw new Error(body.message || `获取账号状态失败 (code ${body.code})`)
    }
    const account = body.account || null
    const profile = body.profile || null
    if (!account || !profile || !profile.userId) {
      cachedAccount = { platform: 'netease', loggedIn: false, user: null }
      return cachedAccount
    }
    const vipType = Number(profile.vipType || account.vipType || 0)
    cachedAccount = {
      platform: 'netease',
      loggedIn: true,
      user: {
        userId: String(profile.userId),
        nickname: profile.nickname ? String(profile.nickname) : '网易云用户',
        avatarUrl: profile.avatarUrl ? String(profile.avatarUrl).replace(/^http:\/\//i, 'https://') : '',
        vipType,
        vipLabel: vipType >= 11 ? '黑胶 VIP' : vipType > 0 ? `VIP ${vipType}` : '普通用户',
        signature: profile.signature ? String(profile.signature) : '',
      },
    }
    return cachedAccount
  }

  async function searchSongs(keywords: string, limit = 30, offset = 0): Promise<Found[]> {
    const q = String(keywords || '').trim()
    if (!q) return []
    const { body } = await eapiRequest('/api/cloudsearch/pc', {
      s: q,
      type: 1,
      limit,
      offset,
      total: true,
    })
    if (body.code !== 200) throw new Error(body.message || `网易云搜索失败 (code ${body.code})`)
    const rawSongs = Array.isArray(body.result?.songs) ? body.result.songs : []
    return rawSongs.map(normalizeNeteaseSong)
  }

  async function getDailyRecommendSongs(): Promise<Found[]> {
    if (!cookieMap.get('MUSIC_U')) throw new Error('请先登录网易云音乐账号后再查看每日推荐。')
    const { body } = await eapiRequest('/api/v3/discovery/recommend/songs', {})
    if (body.code !== 200) throw new Error(body.message || `获取每日推荐失败 (code ${body.code})`)
    const rawSongs = Array.isArray(body.data?.dailySongs) ? body.data.dailySongs : []
    return rawSongs.map(normalizeNeteaseSong)
  }

  async function getUserPlaylists(limit = 100, offset = 0): Promise<PlatformPlaylist[]> {
    const acc = cachedAccount.loggedIn ? cachedAccount : await getAccountInfo()
    if (!acc.loggedIn || !acc.user) throw new Error('请先登录网易云音乐账号。')
    const { body } = await eapiRequest('/api/user/playlist', {
      uid: Number(acc.user.userId),
      limit,
      offset,
      includeVideo: false,
    })
    if (body.code !== 200) throw new Error(body.message || `获取歌单列表失败 (code ${body.code})`)
    const rawList = Array.isArray(body.playlist) ? body.playlist : []
    return rawList.map((pl: any): PlatformPlaylist => ({
      platform: 'netease',
      id: String(pl.id),
      name: pl.name ? String(pl.name) : '未命名歌单',
      coverImgUrl: pl.coverImgUrl ? String(pl.coverImgUrl).replace(/^http:\/\//i, 'https://') : '',
      trackCount: Number(pl.trackCount || 0),
      creatorName: pl.creator?.nickname ? String(pl.creator.nickname) : '',
      subscribed: Boolean(pl.subscribed),
      specialType: Number(pl.specialType || 0),
    }))
  }

  async function getSongDetails(songIds: number[]): Promise<Found[]> {
    if (!songIds.length) return []
    const cParam = JSON.stringify(songIds.map((id) => ({ id: Number(id) })))
    const { body } = await eapiRequest('/api/v3/song/detail', { c: cParam })
    if (body.code !== 200) throw new Error(body.message || `获取歌曲详情失败 (code ${body.code})`)
    const rawSongs = Array.isArray(body.songs) ? body.songs : []
    return rawSongs.map(normalizeNeteaseSong)
  }

  async function getPlaylistTracks(playlistId: string, maxTracks = 1000): Promise<{ playlist: PlatformPlaylist; songs: Found[] }> {
    const { body } = await eapiRequest('/api/v6/playlist/detail', {
      id: Number(playlistId),
      n: 100000,
      s: 8,
    })
    if (body.code !== 200 || !body.playlist) {
      throw new Error(body.message || `获取歌单详情失败 (code ${body.code})`)
    }
    const pl = body.playlist
    const meta: PlatformPlaylist = {
      platform: 'netease',
      id: String(pl.id),
      name: pl.name ? String(pl.name) : '未命名歌单',
      coverImgUrl: pl.coverImgUrl ? String(pl.coverImgUrl).replace(/^http:\/\//i, 'https://') : '',
      trackCount: Number(pl.trackCount || 0),
      creatorName: pl.creator?.nickname ? String(pl.creator.nickname) : '',
      subscribed: Boolean(pl.subscribed),
      specialType: Number(pl.specialType || 0),
    }
    const trackIds: number[] = Array.isArray(pl.trackIds) ? pl.trackIds.map((t: any) => Number(t.id)).filter(Boolean) : []
    const embedded: Found[] = Array.isArray(pl.tracks) ? pl.tracks.map(normalizeNeteaseSong) : []

    if (trackIds.length === 0 || embedded.length >= trackIds.length) {
      return { playlist: { ...meta, trackCount: meta.trackCount || embedded.length }, songs: embedded }
    }

    const cappedIds = trackIds.slice(0, maxTracks)
    const allSongs: Found[] = []
    for (let i = 0; i < cappedIds.length; i += 400) {
      const batch = await getSongDetails(cappedIds.slice(i, i + 400))
      allSongs.push(...batch)
    }
    return { playlist: { ...meta, trackCount: meta.trackCount || allSongs.length }, songs: allSongs }
  }

  async function getSongUrl(songId: number, level: NeteaseLevel = 'lossless', bypassCache = false): Promise<NeteaseSongUrlInfo> {
    const cacheKey = `${songId}|${level}`
    if (!bypassCache) {
      const hit = urlCache.get(cacheKey)
      if (hit && Date.now() - hit.at < URL_TTL && hit.info.url) return hit.info
    }
    const losslessLevels = new Set(['lossless', 'hires', 'jyeffect', 'sky', 'jymaster'])
    const encodeType = losslessLevels.has(level) ? 'flac' : 'mp3'
    const { body } = await eapiRequest('/api/song/enhance/player/url/v1', {
      ids: JSON.stringify([Number(songId)]),
      level,
      encodeType,
    })
    if (body.code !== 200 || !Array.isArray(body.data) || body.data.length === 0) {
      throw new Error(body.message || `获取音频地址失败 (code ${body.code})`)
    }
    const item = body.data[0]
    const isTrial = Boolean(item.freeTrialInfo && Number(item.freeTrialInfo.end) > Number(item.freeTrialInfo.start))
    const info: NeteaseSongUrlInfo = {
      id: Number(item.id || songId),
      url: item.url ? String(item.url) : '',
      type: item.type ? String(item.type).toLowerCase() : '',
      br: Number(item.br || 0),
      size: Number(item.size || 0),
      level: item.level ? String(item.level) : level,
      time: Number(item.time || 0),
      isTrial,
      freeTrialInfo: item.freeTrialInfo || null,
      code: Number(item.code || 200),
    }
    if (info.url) {
      urlCache.set(cacheKey, { info, at: Date.now() })
      if (urlCache.size > 120) urlCache.delete(urlCache.keys().next().value!)
    }
    return info
  }

  async function getSongLyrics(songId: number): Promise<NeteaseLyricRaw> {
    const { body } = await eapiRequest('/api/song/lyric', {
      id: Number(songId),
      os: 'pc',
      lv: -1,
      kv: -1,
      tv: -1,
      yv: -1,
    })
    if (body.code !== 200) throw new Error(body.message || `获取网易云歌词失败 (code ${body.code})`)
    return {
      lrc: body.lrc && typeof body.lrc.lyric === 'string' ? body.lrc.lyric : '',
      tlyric: body.tlyric && typeof body.tlyric.lyric === 'string' ? body.tlyric.lyric : '',
      pureMusic: Boolean(body.pureMusic),
    }
  }

  return {
    restore,
    account: () => cachedAccount,
    hasLoginCookie: () => Boolean(cookieMap.get('MUSIC_U')),
    createQrKey,
    checkQrStatus,
    loginWithCookie,
    logout,
    getAccountInfo,
    searchSongs,
    getDailyRecommendSongs,
    getUserPlaylists,
    getPlaylistTracks,
    getSongDetails,
    getSongUrl,
    getSongUrlByQuality: (songId: number, q: StreamQuality, bypassCache = false) =>
      getSongUrl(songId, qualityToNeteaseLevel(q), bypassCache).then((info) => ({
        ...info,
        levelName: formatActualLevelLabel(info.level, 'netease'),
      })),
    getSongLyrics,
    dropCachedUrl: (songId: number, level: string) => urlCache.delete(`${songId}|${level}`),
  }
}

export type NeteaseClient = ReturnType<typeof makeNetease>
