// QQ 音乐本地直连客户端：对齐已验证的 u6.y.qq.com/cgi-bin/musics.fcg（zzc_sign）、QQ 扫码/Cookie 登录、
// 个人与收藏歌单、UrlGetVkey 音质直链（支持母带/臻品 vs 映射与降级）、同步双语歌词与官方 EVKey 查询。
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  formatActualLevelLabel,
  QQ_SPECS,
  STREAM_QUALITY_MAP,
  type PlatformAccount,
  type PlatformPlaylist,
  type PlatformQrKey,
  type PlatformQrPoll,
  type QqFileSpec,
  type StreamQuality,
} from '../src/core/platforms'
import type { Found, Quality } from '../src/core/song'
import type { Db } from '../src/host/db'

const COOKIE_KEY = '_qqmusicCookie'
const MUSICU_URL = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const MUSICS_URL = 'https://u6.y.qq.com/cgi-bin/musics.fcg'
const MUSICS_ALT_URL = 'https://u.y.qq.com/cgi-bin/musics.fcg'
const FALLBACK_AUDIO_CDN = 'https://isure.stream.qqmusic.qq.com/'
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const PART_1_INDEXES = [23, 14, 6, 36, 16, 7, 19]
const PART_2_INDEXES = [16, 1, 32, 12, 19, 27, 8, 5]
const SCRAMBLE_VALUES = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179]

/** QQ 音乐 musics.fcg zzc 签名算法。 */
export function zzcSign(payload: string | Buffer): string {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8')
  const hash = createHash('sha1').update(buf).digest('hex').toUpperCase()
  const part1 = PART_1_INDEXES.map((i) => hash[i] || '').join('')
  const part2 = PART_2_INDEXES.map((i) => hash[i] || '').join('')
  const part3 = Buffer.alloc(20)
  for (let i = 0; i < 20; i++) {
    part3[i] = SCRAMBLE_VALUES[i] ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16)
  }
  const b64Part = part3.toString('base64').replace(/[\\/+=]/g, '')
  return `zzc${part1}${b64Part}${part2}`.toLowerCase()
}

export function hash33(str: string, init = 0): number {
  let h = init | 0
  for (let i = 0; i < str.length; i++) {
    h = (h + (h << 5) + str.charCodeAt(i)) & 0x7fffffff
  }
  return h
}

export function decodeHtmlEntities(text: string): string {
  if (!text || typeof text !== 'string') return ''
  return text
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
}

export function parseQqCookieString(raw: string): Map<string, string> {
  const map = new Map<string, string>()
  if (!raw || typeof raw !== 'string') return map
  const ignored = new Set(['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly'])
  for (const part of raw.trim().split(/;\s*/)) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (key && !ignored.has(key.toLowerCase())) map.set(key, val)
  }
  return map
}

/**
 * 合并多个 Set-Cookie 响应头：忽略空值/过期删除 Cookie（如 `p_skey=; Expires=1970`），
 * 同名多值时优先保留 `preferDomain`（如 `graph.qq.com`）作用域的值。
 */
export function mergeResponseCookies(
  base: Map<string, string>,
  setCookieHeaders: string[],
  preferDomain = 'graph.qq.com',
): Map<string, string> {
  const out = new Map(base)
  const preferred = new Set<string>()
  for (const line of setCookieHeaders) {
    if (!line || typeof line !== 'string') continue
    const parts = line.split(';')
    const first = parts[0]
    const idx = first.indexOf('=')
    if (idx <= 0) continue
    const k = first.slice(0, idx).trim()
    const v = first.slice(idx + 1).trim()
    if (!k) continue
    const attrs = parts.slice(1).join(';').toLowerCase()
    const isDelete =
      !v ||
      /max-age\s*=\s*0\b/.test(attrs) ||
      /expires\s*=\s*[^;]*(1970|1969)/.test(attrs)
    if (isDelete) continue
    const domainMatch = /domain\s*=\s*\.?([^;\s]+)/i.exec(attrs)
    const isPref = Boolean(preferDomain && domainMatch && domainMatch[1].endsWith(preferDomain))
    if (isPref) {
      out.set(k, v)
      preferred.add(k)
    } else if (!preferred.has(k)) {
      out.set(k, v)
    }
  }
  return out
}

function parseSetCookieHeaders(setCookieHeaders: string[]): Map<string, string> {
  return mergeResponseCookies(new Map(), setCookieHeaders)
}

export interface QqCredential {
  musicid: number
  str_musicid: string
  musickey: string
  encryptUin: string
  loginType: number
  openid: string
  unionid: string
  refresh_key: string
  refresh_token: string
  access_token: string
  expired_at: number
  musickeyCreateTime: number
  keyExpiresIn: number
}

export function extractCredentialFromCookie(rawCookie: string): QqCredential {
  const map = parseQqCookieString(rawCookie)
  const rawUin =
    map.get('uin') ||
    map.get('qqmusic_uin') ||
    map.get('musicid') ||
    map.get('p_uin') ||
    map.get('o_uin') ||
    ''
  const musicid = Number(String(rawUin).replace(/^o0*/i, '').replace(/\D+/g, '')) || 0
  const musickey = map.get('qqmusic_key') || map.get('qm_keyst') || map.get('musickey') || ''
  const encryptUin = map.get('euin') || map.get('encryptUin') || ''
  const loginType = Number(map.get('tmeLoginType') || map.get('login_type') || 0) || (musickey.startsWith('W_X') ? 1 : 2)
  return {
    musicid,
    str_musicid: musicid ? String(musicid) : '',
    musickey,
    encryptUin,
    loginType,
    openid: map.get('openid') || '',
    unionid: map.get('unionid') || '',
    refresh_key: map.get('refresh_key') || '',
    refresh_token: map.get('refresh_token') || '',
    access_token: map.get('access_token') || '',
    expired_at: 0,
    musickeyCreateTime: Math.floor(Date.now() / 1000),
    keyExpiresIn: 86400,
  }
}

function normalizeCredential(cred: unknown): QqCredential | null {
  if (!cred) return null
  if (typeof cred === 'string') {
    const trimmed = cred.trim()
    if (!trimmed) return null
    if (trimmed.startsWith('{')) {
      try {
        return normalizeCredential(JSON.parse(trimmed))
      } catch {
        // fall through to cookie string parser
      }
    }
    const extracted = extractCredentialFromCookie(trimmed)
    return extracted.musicid > 0 && extracted.musickey ? extracted : null
  }
  if (typeof cred !== 'object') return null
  const c = cred as Record<string, unknown>
  const musicid = Number(c.musicid || c.str_musicid || 0)
  const musickey = String(c.musickey || c.qqmusic_key || c.qm_keyst || '').trim()
  if (!musicid || !musickey) return null
  const loginType = Number(c.loginType || c.login_type || 0) || (musickey.startsWith('W_X') ? 1 : 2)
  return {
    musicid,
    str_musicid: String(c.str_musicid || musicid),
    musickey,
    encryptUin: String(c.encryptUin || c.encrypt_uin || ''),
    loginType,
    openid: String(c.openid || ''),
    unionid: String(c.unionid || ''),
    refresh_key: String(c.refresh_key || ''),
    refresh_token: String(c.refresh_token || ''),
    access_token: String(c.access_token || ''),
    expired_at: Number(c.expired_at || 0),
    musickeyCreateTime: Number(c.musickeyCreateTime || Math.floor(Date.now() / 1000)),
    keyExpiresIn: Number(c.keyExpiresIn || 86400),
  }
}

export function buildQqCoverUrl(albumMid: string, size = 800): string {
  const mid = String(albumMid || '').trim()
  if (!mid) return ''
  return `https://y.gtimg.cn/music/photo_new/T002R${size}x${size}M000${mid}.jpg`
}

export interface QqSongUrlInfo {
  songmid: string
  url: string
  type: 'flac' | 'mp3' | 'ogg' | 'm4a'
  br: number
  size: number
  level: string
  levelName: string
  isTrial: boolean
}

export function normalizeQqSong(raw: any): Found | null {
  if (!raw || typeof raw !== 'object') return null
  const songMid = String(raw.mid || raw.songmid || raw.songMid || '').trim()
  const songId = Number(raw.id || raw.songid || raw.songId || 0)
  if (!songMid && !songId) return null

  const singers = Array.isArray(raw.singer) ? raw.singer : []
  const artists = singers
    .map((s: any) => decodeHtmlEntities(s && (s.name || s.title) ? String(s.name || s.title).trim() : ''))
    .filter(Boolean) as string[]

  const albumObj = raw.album && typeof raw.album === 'object' ? raw.album : {}
  const albumName = decodeHtmlEntities(String(albumObj.name || albumObj.title || raw.albumname || '').trim())
  const albumMid = String(albumObj.mid || albumObj.pmid || raw.albummid || '').trim()

  const fileObj = raw.file && typeof raw.file === 'object' ? raw.file : {}
  const mediaMid = String(fileObj.media_mid || raw.strMediaMid || songMid).trim()
  const vs = Array.isArray(raw.vs) ? raw.vs.map((x: unknown) => String(x || '')) : []
  const sizeNew = Array.isArray(fileObj.size_new) ? fileObj.size_new.map((x: unknown) => Number(x || 0)) : []

  const payObj = raw.pay && typeof raw.pay === 'object' ? raw.pay : {}
  const payPlay = Number(payObj.pay_play ?? payObj.payplay ?? 0)
  const sizeFlac = Number(fileObj.size_flac || raw.sizeflac || 0)
  const size320 = Number(fileObj.size_320mp3 || raw.size320 || 0)
  const sizeMaster = Number(sizeNew[0] || 0)
  const sizeAtmos = Number(sizeNew[1] || sizeNew[2] || 0)
  const hasHiRes = sizeMaster > 0 || sizeAtmos > 0 || Boolean(vs[3])
  const hasLossless = sizeFlac > 0 || hasHiRes

  const rawTitle = String(raw.title || raw.name || raw.songname || '未知歌曲').trim()
  const sub = String(raw.subtitle || '').trim()
  const title = decodeHtmlEntities(sub && !rawTitle.includes(sub) ? `${rawTitle} (${sub})` : rawTitle)
  const dur = Number(raw.interval || 0)
  const mid = songMid || String(songId)

  const qualities: Quality[] = []
  if (hasLossless) qualities.push({ id: 'flac', name: hasHiRes ? 'Hi-Res / 无损' : '无损', note: 'FLAC 无损' })
  if (size320 > 0 || !qualities.length) qualities.push({ id: 'high', name: '高品质', note: 'MP3 320 kbps' })
  qualities.push({ id: 'std', name: '标准', note: 'MP3 128 kbps' })

  return {
    id: `qq:${mid}`,
    qqMid: songMid || undefined,
    qqMediaMid: mediaMid || undefined,
    qqAlbumMid: albumMid || undefined,
    qqSongId: songId > 0 ? songId : undefined,
    qqSongType: Number(raw.type || 0),
    qqVs: vs.length ? vs : undefined,
    title,
    artist: artists.join(' / ') || '未知歌手',
    album: albumName || undefined,
    source: 'qqmusic',
    dur: dur > 0 ? dur : undefined,
    art: albumMid ? buildQqCoverUrl(albumMid, 800) : undefined,
    page: songMid ? `https://y.qq.com/n/ryqq/songDetail/${songMid}` : undefined,
    qualities,
    free: true,
    isVip: payPlay > 0,
    hasLossless,
    hasHiRes,
    urls: {},
  }
}

interface Deps {
  db: Db
  seal: (text: string) => Promise<string>
  unseal: (secret: string) => Promise<string>
  onAccount?: (acc: PlatformAccount) => void
}

export function makeQqMusic({ db, seal, unseal, onAccount }: Deps) {
  const guid = randomBytes(16).toString('hex')
  let credential: QqCredential | null = null
  let cachedAccount: PlatformAccount = { platform: 'qqmusic', loggedIn: false, user: null }
  const qrSessions = new Map<string, { qrsig: string; createdAt: number }>()
  const urlCache = new Map<string, { info: QqSongUrlInfo; at: number }>()
  const URL_TTL = 10 * 60 * 1000

  const hasLogin = () => Boolean(credential && credential.musicid > 0 && credential.musickey)

  function buildCookieHeader(): string {
    if (!hasLogin() || !credential) return ''
    const uin = credential.str_musicid || String(credential.musicid)
    const key = credential.musickey
    const parts = [
      `uin=${uin}`,
      `qqmusic_uin=${uin}`,
      `qm_keyst=${key}`,
      `qqmusic_key=${key}`,
      `tmeLoginType=${credential.loginType}`,
    ]
    if (credential.encryptUin) parts.push(`euin=${credential.encryptUin}`)
    return parts.join('; ')
  }

  function getGtk(): number {
    return hasLogin() && credential ? hash33(credential.musickey, 5381) : 5381
  }

  async function persistCredential() {
    if (!hasLogin() || !credential) {
      db.set(COOKIE_KEY, '')
      return
    }
    db.set(COOKIE_KEY, await seal(JSON.stringify(credential)))
  }

  async function restore(): Promise<PlatformAccount> {
    const encrypted = db.get<string>(COOKIE_KEY, '')
    if (!encrypted) return cachedAccount
    try {
      const raw = await unseal(encrypted)
      credential = normalizeCredential(raw)
      if (hasLogin()) {
        cachedAccount = await getAccountInfo().catch(() => ({ platform: 'qqmusic', loggedIn: false, user: null }))
        onAccount?.(cachedAccount)
      }
    } catch {
      credential = null
    }
    return cachedAccount
  }

  async function cgiRequest(
    moduleName: string,
    methodName: string,
    param: Record<string, unknown> = {},
    options: { sign?: boolean; commExtra?: Record<string, unknown>; baseUrl?: string } = {},
  ): Promise<any> {
    const { sign = true, commExtra = {}, baseUrl } = options
    const gTk = getGtk()
    const comm: Record<string, unknown> = {
      ct: '24',
      cv: '4747474',
      platform: 'yqq.json',
      chid: '0',
      uin: hasLogin() && credential ? String(credential.musicid) : '0',
      g_tk: String(gTk),
      g_tk_new_20200303: String(gTk),
      format: 'json',
      inCharset: 'utf-8',
      outCharset: 'utf-8',
      notice: '0',
      needNewCode: '1',
      tmeAppID: 'qqmusic',
      ...commExtra,
    }
    for (const k of Object.keys(comm)) {
      if (comm[k] === undefined) delete comm[k]
    }
    if (hasLogin() && credential) {
      comm.qq = String(credential.musicid)
      comm.authst = credential.musickey
      if (!comm.tmeLoginType) comm.tmeLoginType = String(credential.loginType)
    }

    const payload = JSON.stringify({
      comm,
      req: { module: moduleName, method: methodName, param },
    })
    const targetBase = baseUrl || (sign ? MUSICS_URL : MUSICU_URL)
    const url = sign ? `${targetBase}?sign=${zzcSign(payload)}&_=${Date.now()}` : targetBase

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
      'User-Agent': DEFAULT_UA,
    }
    const cookie = buildCookieHeader()
    if (cookie) headers.Cookie = cookie

    const res = await globalThis.fetch(url, {
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error(`QQ 音乐接口网络异常 (HTTP ${res.status})`)
    const json = await res.json()
    if (!json || typeof json !== 'object' || !json.req) {
      throw new Error('QQ 音乐接口返回格式异常')
    }
    return json.req
  }

  /* ---------- 1. QQ 扫码登录 ---------- */
  async function createQrKey(): Promise<PlatformQrKey> {
    const url = `https://ssl.ptlogin2.qq.com/ptqrshow?appid=716027609&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}&daid=383&pt_3rd_aid=100497308`
    const res = await globalThis.fetch(url, {
      headers: { Referer: 'https://xui.ptlogin2.qq.com/', 'User-Agent': DEFAULT_UA },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`获取 QQ 登录二维码失败 (HTTP ${res.status})`)
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    const qrsig = parseSetCookieHeaders(setCookies).get('qrsig') || ''
    if (!qrsig) throw new Error('获取 QQ 二维码签名 qrsig 失败。')
    const pngBuf = Buffer.from(await res.arrayBuffer())
    const key = randomBytes(12).toString('hex')
    qrSessions.set(key, { qrsig, createdAt: Date.now() })
    for (const [k, v] of qrSessions) if (Date.now() - v.createdAt > 10 * 60 * 1000) qrSessions.delete(k)
    return {
      platform: 'qqmusic',
      key,
      qrImage: `data:image/png;base64,${pngBuf.toString('base64')}`,
    }
  }

  async function authorizeQqQr(
    redirectUrl: string,
    seedCookies: Map<string, string>,
  ): Promise<{ cred: QqCredential; nick: string; logo: string }> {
    const safeHttps = (rawUrl: string): URL | null => {
      try {
        const u = new URL(rawUrl.replace(/^http:\/\//i, 'https://'))
        return u.protocol === 'https:' && /(^|\.)qq\.com$/i.test(u.hostname) ? u : null
      } catch {
        return null
      }
    }

    const sigUrl = safeHttps(redirectUrl)
    if (!sigUrl) throw new Error('QQ 授权回调地址异常，请刷新二维码重试。')

    let jar = new Map(seedCookies)
    const fetchSig = async (target: string) => {
      const headers: Record<string, string> = {
        Referer: 'https://xui.ptlogin2.qq.com/',
        'User-Agent': DEFAULT_UA,
      }
      if (jar.size > 0) {
        headers.Cookie = Array.from(jar.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ')
      }
      const res = await globalThis.fetch(target, {
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(15000),
      })
      const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
      jar = mergeResponseCookies(jar, sc, 'graph.qq.com')
      return res
    }

    // 1. 直接访问 ptuiCB 返回的原始 check_sig URL（不二次编码 ptsigx）
    const sigRes = await fetchSig(sigUrl.toString())
    if (!jar.get('p_skey')) {
      const loc = sigRes.headers.get('location') || ''
      const nextUrl = loc ? safeHttps(loc) : null
      if (nextUrl && nextUrl.hostname !== 'www.qq.com') {
        await fetchSig(nextUrl.toString())
      }
    }
    // 兜底：若仍未拿到 p_skey 且主机不是 ssl.ptlogin2.graph.qq.com，保留原样 query 切 ssl 节点再试一次
    if (!jar.get('p_skey') && sigUrl.hostname !== 'ssl.ptlogin2.graph.qq.com') {
      await fetchSig(`https://ssl.ptlogin2.graph.qq.com/check_sig${sigUrl.search}`)
    }

    const pSkey = jar.get('p_skey') || ''
    if (!pSkey) {
      const keys = [...jar.keys()].join(', ') || '无'
      throw new Error(`QQ 授权换取 p_skey 失败（已收 Cookie: ${keys}），请刷新二维码重试或改用 Cookie 登录。`)
    }

    const cookieHeader = Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')

    // 2. 向 graph.qq.com/oauth2.0/authorize 提交授权换取 code（带完整 Referer / Origin）
    const redirectUri = 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'
    const referer =
      'https://graph.qq.com/oauth2.0/show?which=Login&display=pc&response_type=code&client_id=100497308' +
      `&scope=${encodeURIComponent('get_user_info,get_app_friends')}&state=state` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}`

    const form = new URLSearchParams({
      response_type: 'code',
      client_id: '100497308',
      redirect_uri: redirectUri,
      scope: 'get_user_info,get_app_friends',
      state: 'state',
      switch: '',
      from_ptlogin: '1',
      src: '1',
      update_auth: '1',
      openapi: '1010_1030',
      g_tk: String(hash33(pSkey, 5381)),
      auth_time: String(Date.now()),
      ui: randomUUID(),
    })

    const authRes = await globalThis.fetch('https://graph.qq.com/oauth2.0/authorize', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: referer,
        Origin: 'https://graph.qq.com',
        Cookie: cookieHeader,
        'User-Agent': DEFAULT_UA,
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    })
    const location = authRes.headers.get('location') || ''
    let codeMatch = /[?&]code=([^&#]+)/.exec(location)
    if (!codeMatch) {
      const authBody = await authRes.text().catch(() => '')
      codeMatch = /[?&]code=([A-Za-z0-9_%-]+)/.exec(authBody)
    }
    if (!codeMatch) {
      const hint = location ? `跳转 ${location.slice(0, 72)}` : `HTTP ${authRes.status}`
      throw new Error(`QQ OAuth 授权未返回 code（${hint}），请重试或改用 Cookie 登录。`)
    }

    // 3. 调用 QQConnectLogin.LoginServer.QQLogin 换取 QQ 音乐 musickey
    const req = await cgiRequest(
      'QQConnectLogin.LoginServer',
      'QQLogin',
      { code: decodeURIComponent(codeMatch[1]) },
      { sign: false, commExtra: { tmeLoginType: '2' } },
    )
    if (req.code !== 0 || !req.data || !req.data.musickey) {
      const detail = req.data?.errMsg || req.data?.errtip || `code ${req.code}`
      throw new Error(`QQ 音乐换取登录凭证失败（${detail}），请重试或改用 Cookie 登录。`)
    }
    const cred = normalizeCredential({ ...req.data, loginType: 2 })
    if (!cred) throw new Error('QQ 音乐返回凭证不完整，请重试。')
    return {
      cred,
      nick: req.data.nick ? decodeHtmlEntities(String(req.data.nick)) : '',
      logo: req.data.logo ? String(req.data.logo).replace(/^http:\/\//i, 'https://') : '',
    }
  }

  async function checkQrStatus(key: string): Promise<PlatformQrPoll> {
    const sess = qrSessions.get(key)
    if (!sess) return { state: 'expired', code: 65, message: '二维码会话已失效，请刷新二维码。' }

    const params = new URLSearchParams({
      u1: 'https://graph.qq.com/oauth2.0/login_jump',
      ptqrtoken: String(hash33(sess.qrsig)),
      ptredirect: '0',
      h: '1',
      t: '1',
      g: '1',
      from_ui: '1',
      ptlang: '2052',
      action: `0-0-${Date.now()}`,
      js_ver: '20102616',
      js_type: '1',
      pt_uistyle: '40',
      aid: '716027609',
      daid: '383',
      pt_3rd_aid: '100497308',
      has_onekey: '1',
    })
    const res = await globalThis.fetch(`https://ssl.ptlogin2.qq.com/ptqrlogin?${params.toString()}`, {
      headers: {
        Referer: 'https://xui.ptlogin2.qq.com/',
        Cookie: `qrsig=${sess.qrsig}`,
        'User-Agent': DEFAULT_UA,
      },
      signal: AbortSignal.timeout(15000),
    })
    const pollCookies = mergeResponseCookies(
      new Map(),
      typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [],
      'graph.qq.com',
    )
    const text = await res.text()
    const cbMatch = text.match(/ptuiCB\((.*?)\)/)
    if (!cbMatch) return { state: 'error', code: -1, message: '无法解析 QQ 二维码轮询响应，请稍后重试。' }
    const args: string[] = []
    const argRe = /'((?:\\.|[^'])*)'/g
    let m: RegExpExecArray | null
    while ((m = argRe.exec(cbMatch[1])) !== null) args.push(m[1])

    const code = Number(args[0])
    const redirectUrl = args[2] || ''
    const msg = args[4] || ''
    const nickname = args[5] || ''

    if (code === 66) return { state: 'waiting', code, message: '请使用手机 QQ 扫描二维码' }
    if (code === 67) return { state: 'scanned', code, message: '已扫码，请在手机 QQ 上点击确认登录', nickname }
    if (code === 65) {
      qrSessions.delete(key)
      return { state: 'expired', code, message: '二维码已过期，请点击刷新' }
    }
    if (code === 68) {
      qrSessions.delete(key)
      return { state: 'error', code, message: '你已取消登录授权' }
    }
    if (code !== 0) return { state: 'waiting', code, message: msg || `状态码 ${code}` }

    if (!redirectUrl) {
      qrSessions.delete(key)
      return { state: 'error', code: -1, message: 'QQ 授权回调地址为空，请刷新二维码重试。' }
    }

    qrSessions.delete(key)
    const { cred, nick, logo } = await authorizeQqQr(redirectUrl, pollCookies)
    credential = cred
    urlCache.clear()
    await persistCredential()
    const fetched = await getAccountInfo().catch(() => null)
    cachedAccount =
      fetched && fetched.loggedIn
        ? fetched
        : {
            platform: 'qqmusic',
            loggedIn: true,
            user: {
              userId: cred.str_musicid || String(cred.musicid),
              nickname: nick || nickname || `QQ音乐用户 ${String(cred.musicid).slice(-4)}`,
              avatarUrl: logo || `https://q1.qlogo.cn/g?b=qq&nk=${cred.musicid}&s=160`,
              vipType: 0,
              vipLabel: '普通用户',
              signature: '',
            },
          }
    await persistCredential()
    onAccount?.(cachedAccount)
    return {
      state: 'done',
      code: 0,
      message: 'QQ 音乐登录成功',
      nickname: cachedAccount.user?.nickname || nick || nickname,
      avatarUrl: cachedAccount.user?.avatarUrl || logo,
      account: cachedAccount,
    }
  }

  /* ---------- 2. Cookie 备用登录、凭证刷新与账号信息 ---------- */
  async function loginWithCookie(cookieStr: string): Promise<PlatformAccount> {
    const nextCred = normalizeCredential(cookieStr)
    if (!nextCred) {
      throw new Error('Cookie 中需同时包含 uin 与 qqmusic_key（或 qm_keyst），例如：uin=123456; qqmusic_key=Q_H_L_...')
    }
    const prev = credential
    credential = nextCred
    try {
      const acc = await getAccountInfo()
      if (!acc.loggedIn) {
        credential = prev
        throw new Error('该 QQ 音乐 Cookie 无效或已过期，请重新复制。')
      }
      urlCache.clear()
      cachedAccount = acc
      await persistCredential()
      onAccount?.(cachedAccount)
      return cachedAccount
    } catch (e) {
      credential = prev
      throw e
    }
  }

  async function logout() {
    credential = null
    urlCache.clear()
    cachedAccount = { platform: 'qqmusic', loggedIn: false, user: null }
    await persistCredential()
    onAccount?.(cachedAccount)
  }

  async function refreshCredential(): Promise<boolean> {
    if (!hasLogin() || !credential?.refresh_key) return false
    const c = credential
    const param =
      c.loginType === 1
        ? {
            openid: c.openid,
            refresh_token: c.refresh_token,
            str_musicid: c.str_musicid || String(c.musicid),
            musickey: c.musickey,
            unionid: c.unionid,
            refresh_key: c.refresh_key,
            loginMode: 2,
          }
        : {
            openid: c.openid,
            access_token: c.access_token,
            refresh_token: c.refresh_token,
            expired_in: c.expired_at,
            musicid: c.musicid,
            musickey: c.musickey,
            refresh_key: c.refresh_key,
            loginMode: 2,
          }

    try {
      const req = await cgiRequest('music.login.LoginServer', 'Login', param, {
        sign: false,
        commExtra: { tmeLoginType: String(c.loginType) },
      })
      if (req.code === 0 && req.data && req.data.musickey) {
        const updated = normalizeCredential({ ...c, ...req.data, loginType: c.loginType })
        if (updated) {
          credential = updated
          await persistCredential()
          return true
        }
      }
    } catch {
      // ignore refresh failure
    }
    return false
  }

  async function getAccountInfo(allowRefresh = true): Promise<PlatformAccount> {
    if (!hasLogin() || !credential) {
      cachedAccount = { platform: 'qqmusic', loggedIn: false, user: null }
      return cachedAccount
    }

    const uin = String(credential.musicid)
    let nickname = `QQ音乐用户 ${uin.slice(-4)}`
    let avatarUrl = `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=160`
    let encryptUin = credential.encryptUin || ''
    let isVip = false
    let isSvip = false
    let valid = false

    // 1. 个人主页（拿昵称、头像、encrypt_uin）
    try {
      const qs = new URLSearchParams({
        g_tk: String(getGtk()),
        format: 'json',
        inCharset: 'utf-8',
        outCharset: 'utf-8',
        notice: '0',
        cid: '205360838',
        needNewCode: '0',
        loginUin: uin,
        hostUin: '0',
        userid: uin,
        reqfrom: '1',
      })
      const res = await globalThis.fetch(`https://c6.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?${qs}`, {
        headers: {
          Referer: 'https://y.qq.com/',
          Cookie: buildCookieHeader(),
          'User-Agent': DEFAULT_UA,
        },
        signal: AbortSignal.timeout(15000),
      })
      if (res.ok) {
        const j = await res.json()
        if (j && j.code === 0 && j.data) {
          valid = true
          const creator = j.data.creator || {}
          if (creator.nick) nickname = decodeHtmlEntities(String(creator.nick))
          if (creator.headpic) avatarUrl = String(creator.headpic)
          if (creator.encrypt_uin) encryptUin = String(creator.encrypt_uin)
        }
      }
    } catch {
      // fall through
    }

    // 2. 会员状态接口 VipLogin.VipLoginInter.vip_login_base
    try {
      const vipReq = await cgiRequest('VipLogin.VipLoginInter', 'vip_login_base', {}, { sign: false })
      if (vipReq.code === 0 && vipReq.data) {
        valid = true
        const d = vipReq.data
        const idt = d.identity || {}
        isSvip = Boolean(Number(d.svip || 0) > 0 || Number(d.star || 0) > 0)
        isVip = Boolean(
          isSvip ||
            Number(idt.vip || 0) > 0 ||
            Number(idt.HugeVip || 0) > 0 ||
            Number(idt.twelve || 0) > 0 ||
            Number(idt.eight || 0) > 0,
        )
      }
    } catch {
      // fall through
    }

    // 3. 兜底 UnifiedHomepageHeader
    if (!valid && encryptUin) {
      try {
        const hp = await cgiRequest(
          'music.UnifiedHomepage.UnifiedHomepageSrv',
          'GetHomepageHeader',
          { uin: encryptUin, IsQueryTabDetail: 1 },
          { sign: false },
        )
        if (hp.code === 0 && hp.data?.Info?.BaseInfo) {
          valid = true
          const base = hp.data.Info.BaseInfo
          if (base.Name) nickname = decodeHtmlEntities(String(base.Name))
          if (base.Avatar) avatarUrl = String(base.Avatar)
          if (base.EncryptedUin) encryptUin = String(base.EncryptedUin)
        }
      } catch {
        // fall through
      }
    }

    if (!valid) {
      if (allowRefresh && (await refreshCredential())) {
        return getAccountInfo(false)
      }
      cachedAccount = { platform: 'qqmusic', loggedIn: false, user: null }
      return cachedAccount
    }

    if (encryptUin && encryptUin !== credential.encryptUin) {
      credential.encryptUin = encryptUin
      void persistCredential().catch(() => {})
    }

    cachedAccount = {
      platform: 'qqmusic',
      loggedIn: true,
      user: {
        userId: uin,
        nickname,
        avatarUrl: avatarUrl.replace(/^http:\/\//i, 'https://'),
        vipType: isSvip ? 2 : isVip ? 1 : 0,
        vipLabel: isSvip ? '超级会员 SVIP' : isVip ? '绿钻 VIP' : '普通用户',
        signature: '',
      },
    }
    return cachedAccount
  }

  /* ---------- 3. 搜索、推荐、歌单、曲目 ---------- */
  async function searchSongs(keywords: string, limit = 30, page = 1): Promise<Found[]> {
    const q = String(keywords || '').trim()
    if (!q) return []

    const param = {
      query: q,
      page_num: page,
      num_per_page: limit,
      search_type: 0,
    }
    const commExtra = { ct: 19, cv: 2201, platform: undefined }

    let req = await cgiRequest('music.search.SearchCgiService', 'DoSearchForQQMusicDesktop', param, {
      sign: true,
      commExtra,
    })
    // QQ 音乐 u6 节点偶发返回 2001 瞬时繁忙码，自动切 u.y.qq.com/cgi-bin/musics.fcg（同样带签名）重试一次
    if (req.code !== 0) {
      req = await cgiRequest('music.search.SearchCgiService', 'DoSearchForQQMusicDesktop', param, {
        sign: true,
        commExtra,
        baseUrl: MUSICS_ALT_URL,
      })
    }
    if (req.code !== 0) {
      throw new Error(`QQ 音乐搜索失败 (code ${req.code})`)
    }
    const list = req.data?.body?.song?.list
    if (!Array.isArray(list)) return []
    return list.map(normalizeQqSong).filter(Boolean) as Found[]
  }

  async function getRecommendSongs(): Promise<Found[]> {
    if (hasLogin()) {
      try {
        const req = await cgiRequest(
          'music.recommend.TrackRelationServer',
          'GetRadarSong',
          { Page: 1, ReqType: 0, FavSongs: [], EntranceSongs: [] },
          { sign: true },
        )
        const rawList = req.data?.VecSongs || req.data?.Songs || req.data?.songlist || []
        const songs = Array.isArray(rawList) ? (rawList.map(normalizeQqSong).filter(Boolean) as Found[]) : []
        if (songs.length > 0) return songs
      } catch {
        // fall through to new songs
      }
    }

    const req = await cgiRequest('newsong.NewSongServer', 'get_new_song_info', { type: 5 }, { sign: true })
    const rawList = Array.isArray(req.data?.songlist) ? req.data.songlist : []
    return rawList.slice(0, 50).map(normalizeQqSong).filter(Boolean) as Found[]
  }

  async function getUserPlaylists(): Promise<PlatformPlaylist[]> {
    if (!hasLogin() || !credential) throw new Error('请先登录 QQ 音乐账号。')
    if (!credential.encryptUin) {
      await getAccountInfo().catch(() => {})
    }
    const uin = String(credential.musicid)
    const euin = credential.encryptUin || ''
    const playlists: PlatformPlaylist[] = []

    // 1. 始终保留「我喜欢的音乐」(dirid = 201)
    const liked: PlatformPlaylist = {
      platform: 'qqmusic',
      id: '0@201',
      dirid: 201,
      name: '我喜欢的音乐',
      coverImgUrl: '',
      trackCount: 0,
      creatorName: cachedAccount.user?.nickname || '',
      subscribed: false,
      specialType: 5,
    }
    playlists.push(liked)

    // 2. 自建歌单
    try {
      const created = await cgiRequest('music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin }, { sign: false })
      const list = Array.isArray(created.data?.v_playlist) ? created.data.v_playlist : []
      for (const pl of list) {
        const dirId = Number(pl.dirId || pl.dirid || 0)
        const tid = Number(pl.tid || pl.id || 0)
        const name = decodeHtmlEntities(String(pl.dirName || pl.title || '未命名歌单'))
        const pic = String(pl.picUrl || pl.picurl || pl.bigpicUrl || '').replace(/^http:\/\//i, 'https://')
        const count = Number(pl.songNum || pl.songnum || 0)
        if (dirId === 201) {
          liked.id = `${tid}@201`
          liked.name = name || '我喜欢的音乐'
          liked.coverImgUrl = pic
          liked.trackCount = count
          continue
        }
        if (tid > 0 || dirId > 0) {
          playlists.push({
            platform: 'qqmusic',
            id: tid > 0 ? String(tid) : `0@${dirId}`,
            dirid: dirId,
            name,
            coverImgUrl: pic,
            trackCount: count,
            creatorName: cachedAccount.user?.nickname || '',
            subscribed: false,
          })
        }
      }
    } catch {
      // ignore
    }

    // 3. 收藏歌单
    if (euin) {
      try {
        const fav = await cgiRequest(
          'music.musicasset.PlaylistFavRead',
          'CgiGetPlaylistFavInfo',
          { uin: euin, offset: 0, size: 60 },
          { sign: false },
        )
        const favList = Array.isArray(fav.data?.v_list) ? fav.data.v_list : []
        for (const pl of favList) {
          const tid = Number(pl.tid || pl.id || 0)
          if (!tid || playlists.some((x) => x.id === String(tid))) continue
          playlists.push({
            platform: 'qqmusic',
            id: String(tid),
            dirid: Number(pl.dirId || pl.dirid || 0),
            name: decodeHtmlEntities(String(pl.name || pl.title || '收藏歌单')),
            coverImgUrl: String(pl.logo || pl.picurl || pl.picUrl || '').replace(/^http:\/\//i, 'https://'),
            trackCount: Number(pl.songnum || pl.songNum || 0),
            creatorName: decodeHtmlEntities(String(pl.creator || pl.nickname || '')),
            subscribed: true,
          })
        }
      } catch {
        // ignore
      }
    }

    return playlists
  }

  async function getPlaylistTracks(
    playlistId: string,
    maxTracks = 500,
  ): Promise<{ playlist: PlatformPlaylist; songs: Found[] }> {
    const [rawTid, rawDir] = String(playlistId || '').split('@')
    const disstid = Number(rawTid || 0)
    const dirid = Number(rawDir || 0)

    const allSongs: Found[] = []
    const pageSize = 100
    let begin = 0
    let playlistName = dirid === 201 ? '我喜欢的音乐' : 'QQ 音乐歌单'
    let coverImgUrl = ''
    let creatorName = ''
    let totalCount = 0

    while (allSongs.length < maxTracks) {
      const param: Record<string, unknown> = {
        disstid,
        dirid,
        tag: 1,
        song_begin: begin,
        song_num: pageSize,
        userinfo: 1,
        orderlist: 1,
        onlysonglist: 0,
      }
      if (dirid === 201 && credential?.encryptUin) {
        param.enc_host_uin = credential.encryptUin
      }

      const req = await cgiRequest('music.srfDissInfo.DissInfo', 'CgiGetDiss', param, { sign: false })
      if (req.code !== 0 || !req.data) {
        if (allSongs.length > 0) break
        throw new Error(`获取 QQ 音乐歌单详情失败 (code ${req.code})`)
      }
      const d = req.data
      if (begin === 0 && d.dirinfo) {
        if (d.dirinfo.title) playlistName = decodeHtmlEntities(String(d.dirinfo.title))
        if (d.dirinfo.picurl) coverImgUrl = String(d.dirinfo.picurl).replace(/^http:\/\//i, 'https://')
        if (d.dirinfo.creator?.nick) creatorName = decodeHtmlEntities(String(d.dirinfo.creator.nick))
      }
      totalCount = Number(d.total_song_num || totalCount)
      const batch = Array.isArray(d.songlist) ? (d.songlist.map(normalizeQqSong).filter(Boolean) as Found[]) : []
      if (batch.length === 0) break
      allSongs.push(...batch)
      begin += batch.length
      if (!d.hasmore || batch.length < pageSize) break
    }

    return {
      playlist: {
        platform: 'qqmusic',
        id: playlistId,
        dirid,
        name: playlistName,
        coverImgUrl,
        trackCount: totalCount || allSongs.length,
        creatorName,
        subscribed: false,
      },
      songs: allSongs,
    }
  }

  /* ---------- 4. 播放/下载音质直链（UrlGetVkey + 降级回退） ---------- */
  async function getSongUrl(
    song: Pick<Found, 'qqMid' | 'qqMediaMid' | 'qqSongType' | 'qqVs' | 'dur'> & { id?: string },
    quality: StreamQuality = 'lossless',
    bypassCache = false,
  ): Promise<QqSongUrlInfo> {
    const songMid = String(song.qqMid || (song.id?.startsWith('qq:') ? song.id.slice(3) : '')).trim()
    const mediaMid = String(song.qqMediaMid || songMid).trim()
    const vs = Array.isArray(song.qqVs) ? song.qqVs : []
    const songType = Number.isFinite(song.qqSongType) ? Number(song.qqSongType) : 0
    if (!songMid) throw new Error('缺少 QQ 音乐歌曲 mid。')

    const cacheKey = `${songMid}|${quality}`
    if (!bypassCache) {
      const hit = urlCache.get(cacheKey)
      if (hit && Date.now() - hit.at < URL_TTL && hit.info.url) return hit.info
    }

    const specs: readonly QqFileSpec[] = STREAM_QUALITY_MAP[quality]?.qqSpecs ?? [
      QQ_SPECS.F000,
      QQ_SPECS.M800,
      QQ_SPECS.O800,
      QQ_SPECS.O600,
      QQ_SPECS.M500,
      QQ_SPECS.C400,
    ]
    const uin = hasLogin() && credential ? String(credential.musicid) : '0'
    const filenames = specs.map((spec) => {
      const targetMid = spec.vsIdx !== undefined && spec.vsIdx >= 0 && vs[spec.vsIdx] ? vs[spec.vsIdx] : mediaMid
      return `${spec.prefix}${targetMid}.${spec.ext}`
    })
    const songmids = specs.map(() => songMid)
    const songtypes = specs.map(() => songType)

    let req = await cgiRequest(
      'music.vkey.GetVkey',
      'UrlGetVkey',
      {
        uin,
        filename: filenames,
        guid,
        songmid: songmids,
        songtype: songtypes,
        ctx: 0,
      },
      { sign: true },
    )
    let midurlinfo: any[] = req.code === 0 && Array.isArray(req.data?.midurlinfo) ? req.data.midurlinfo : []
    let sipList: string[] = Array.isArray(req.data?.sip) ? req.data.sip.filter(Boolean) : []

    if (midurlinfo.length === 0) {
      req = await cgiRequest(
        'vkey.GetVkeyServer',
        'CgiGetVkey',
        {
          uin,
          filename: filenames,
          guid,
          songmid: songmids,
          songtype: songtypes,
          loginflag: 1,
          platform: '20',
        },
        { sign: true },
      )
      midurlinfo = req.code === 0 && Array.isArray(req.data?.midurlinfo) ? req.data.midurlinfo : []
      sipList = Array.isArray(req.data?.sip) ? req.data.sip.filter(Boolean) : []
    }

    const baseDomain = String(sipList.find((s) => s.startsWith('https://')) || sipList[0] || FALLBACK_AUDIO_CDN).replace(
      /^http:\/\//i,
      'https://',
    )

    for (let i = 0; i < specs.length; i++) {
      const item = midurlinfo[i]
      const purl = String(item?.purl || '').trim()
      if (!purl) continue
      const spec = specs[i]
      const fullUrl = purl.startsWith('http') ? purl : `${baseDomain}${purl.replace(/^\/+/, '')}`
      const isTrial =
        purl.includes('RS02') ||
        /\/try\/|free_try/i.test(purl) ||
        (Number(item?.result || 0) !== 0 && !item?.vkey) ||
        (Number(item?.trybegin || 0) >= 0 && Number(item?.tryend || 0) > Number(item?.trybegin || 0))
      const info: QqSongUrlInfo = {
        songmid: songMid,
        url: fullUrl,
        type: spec.ext,
        br: spec.br,
        size: Number(item?.filesize || 0),
        level: spec.code,
        levelName: formatActualLevelLabel(spec.code, 'qqmusic'),
        isTrial,
      }
      urlCache.set(cacheKey, { info, at: Date.now() })
      if (urlCache.size > 120) urlCache.delete(urlCache.keys().next().value!)
      return info
    }

    return {
      songmid: songMid,
      url: '',
      type: 'mp3',
      br: 0,
      size: 0,
      level: 'M500',
      levelName: '无权限',
      isTrial: false,
    }
  }

  /* ---------- 5. 同步双语歌词 ---------- */
  async function getSongLyrics(songmid: string, songId = 0): Promise<{ lrc: string; tlyric: string; pureMusic: boolean }> {
    try {
      const param: Record<string, unknown> = {
        crypt: 0,
        lrc_t: 0,
        qrc: 0,
        qrc_t: 0,
        roma: 0,
        roma_t: 0,
        trans: 1,
        trans_t: 0,
        type: 1,
      }
      if (songmid) param.songMid = String(songmid)
      else if (songId) param.songId = Number(songId)

      const req = await cgiRequest('music.musichallSong.PlayLyricInfo', 'GetPlayLyricInfo', param, { sign: true })
      if (req.code === 0 && req.data?.lyric) {
        const lrc = decodeHtmlEntities(Buffer.from(String(req.data.lyric), 'base64').toString('utf8'))
        const tlyric = req.data.trans
          ? decodeHtmlEntities(Buffer.from(String(req.data.trans), 'base64').toString('utf8'))
          : ''
        if (lrc.trim()) {
          return { lrc, tlyric, pureMusic: lrc.includes('此歌曲为没有填词的纯音乐') }
        }
      }
    } catch {
      // fallback to legacy endpoint
    }

    if (!songmid) return { lrc: '', tlyric: '', pureMusic: false }
    const qs = new URLSearchParams({
      songmid: String(songmid),
      format: 'json',
      nobase64: '0',
      g_tk: String(getGtk()),
    })
    const res = await globalThis.fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?${qs}`, {
      headers: { Referer: 'https://y.qq.com/', 'User-Agent': DEFAULT_UA },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) return { lrc: '', tlyric: '', pureMusic: false }
    const j = await res.json()
    const lrc = j?.lyric ? decodeHtmlEntities(Buffer.from(String(j.lyric), 'base64').toString('utf8')) : ''
    const tlyric = j?.trans ? decodeHtmlEntities(Buffer.from(String(j.trans), 'base64').toString('utf8')) : ''
    return { lrc, tlyric, pureMusic: lrc.includes('此歌曲为没有填词的纯音乐') }
  }

  /* ---------- 6. 官方 EVKey 查询（供本地 MusicEx/STag 文件使用） ---------- */
  async function getEncryptedFileKey(songMid: string, mediaFilename: string): Promise<string> {
    if (!hasLogin() || !credential || !songMid || !mediaFilename) return ''
    const req = await cgiRequest(
      'music.vkey.GetEVkey',
      'CgiGetEVkey',
      {
        uin: String(credential.musicid),
        filename: [String(mediaFilename)],
        guid,
        songmid: [String(songMid)],
        songtype: [0],
        ctx: 0,
      },
      { sign: true },
    )
    const info = req.code === 0 && Array.isArray(req.data?.midurlinfo) ? req.data.midurlinfo[0] : null
    return info?.ekey ? String(info.ekey).trim() : ''
  }

  return {
    restore,
    account: () => cachedAccount,
    hasLoginCookie: hasLogin,
    createQrKey,
    checkQrStatus,
    loginWithCookie,
    logout,
    refreshCredential,
    getAccountInfo,
    searchSongs,
    getRecommendSongs,
    getUserPlaylists,
    getPlaylistTracks,
    getSongUrl,
    getSongLyrics,
    getEncryptedFileKey,
    dropCachedUrl: (mid: string, quality: string) => urlCache.delete(`${mid}|${quality}`),
  }
}

export type QqMusicClient = ReturnType<typeof makeQqMusic>
