// AI 找歌：让 AI 联网查授权来源，再由程序自己核对。AI 说的网址一律不直接相信。
import { ask, jsonList, type Provider } from './ai'

export type FindKind = 'free' | 'buy' | 'cover' | 'stream'
export interface FindHit {
  kind: FindKind
  site: string
  title: string
  url: string
  note: string
}
export interface FindResult {
  hits: FindHit[]
  hidden: number // 不在可信名单里、没有列出的网站数量
  dead: number // 打不开的网页数量
}

/** 可信网站名单。名单之外的网站不显示，避免把人带到盗版站。 */
const SITES: [RegExp, string, FindKind[]][] = [
  [/(^|\.)archive\.org$/, 'Internet Archive', ['free', 'cover', 'stream']],
  [/(^|\.)audius\.co$/, 'Audius', ['free', 'cover', 'stream']],
  [/(^|\.)bandcamp\.com$/, 'Bandcamp', ['free', 'buy', 'cover', 'stream']],
  [/(^|\.)jamendo\.com$/, 'Jamendo', ['free', 'cover', 'stream']],
  [/^(music|itunes)\.apple\.com$/, 'Apple Music', ['buy', 'cover', 'stream']],
  [/^(music|www)\.amazon\.(com|co\.jp)$/, 'Amazon Music', ['buy', 'cover', 'stream']],
  [/(^|\.)mora\.jp$/, 'mora', ['buy', 'cover']],
  [/(^|\.)ototoy\.jp$/, 'OTOTOY', ['buy', 'cover']],
  [/(^|\.)recochoku\.jp$/, 'レコチョク', ['buy', 'cover']],
  [/(^|\.)qobuz\.com$/, 'Qobuz', ['buy', 'cover', 'stream']],
  [/(^|\.)7digital\.com$/, '7digital', ['buy', 'cover']],
  [/(^|\.)hdtracks\.com$/, 'HDtracks', ['buy', 'cover']],
  [/(^|\.)beatport\.com$/, 'Beatport', ['buy', 'cover']],
  [/(^|\.)melon\.com$/, 'Melon', ['buy', 'cover', 'stream']],
  [/(^|\.)genie\.co\.kr$/, 'Genie', ['buy', 'cover', 'stream']],
  [/(^|\.)bugs\.co\.kr$/, 'Bugs', ['buy', 'cover', 'stream']],
  [/(^|\.)kkbox\.com$/, 'KKBOX', ['cover', 'stream']],
  [/(^|\.)spotify\.com$/, 'Spotify', ['cover', 'stream']],
  [/(^|\.)youtube\.com$|^youtu\.be$/, 'YouTube', ['cover', 'stream']],
  [/(^|\.)soundcloud\.com$/, 'SoundCloud', ['cover', 'stream']],
  [/^(music|y\.music)\.163\.com$/, '网易云音乐', ['cover', 'stream']],
  [/^y\.qq\.com$/, 'QQ 音乐', ['buy', 'cover', 'stream']],
  [/(^|\.)bilibili\.com$/, '哔哩哔哩', ['cover', 'stream']],
]
export function siteOf(url: string) {
  try {
    const u = new URL(url)
    const hit = u.protocol === 'https:' && !u.username && !u.port && SITES.find(([re]) => re.test(u.hostname))
    return hit ? { name: hit[1], kinds: hit[2] } : null
  } catch {
    return null
  }
}

const SYSTEM = `你帮用户查找一首歌的合法获取途径。必须联网搜索，只写搜索结果里真实出现过的网页地址，不要凭记忆编写地址。
查四类：
- free：作者或版权方授权的免费下载（Internet Archive、Audius、Bandcamp 作者开放的免费下载、Jamendo）
- buy：正版付费下载商店（Apple Music、mora、OTOTOY、Qobuz、Bandcamp、Melon 等）
- cover：有授权的翻唱或伴奏
- stream：官方在线收听页面
不要给出破解下载、网盘分享、MP3 搜索站或任何未经授权的下载地址。某一类没有找到就不写。
每类最多 3 条，优先原唱本人的版本。只输出一个 JSON 数组，不要其他文字：
[{"kind":"free|buy|cover|stream","title":"页面上的歌名和歌手","url":"https://…","note":"一句中文说明，例如价格、授权方式或演唱者"}]`

/**
 * @param check 打开网页确认它存在。返回 false 表示页面不存在；连不上或被拦时返回 true，不冤枉好网页。
 */
export async function findSong(p: Provider, key: string, song: { title: string; artist: string }, fetcher: typeof fetch, check: (url: string) => Promise<boolean>, signal?: AbortSignal): Promise<FindResult> {
  const { text } = await ask(p, key, { system: SYSTEM, user: `歌名：${song.title}\n歌手：${song.artist}`, search: true }, fetcher, signal)
  const seen = new Set<string>()
  const hits: FindHit[] = []
  const hiddenSites = new Set<string>()
  for (const x of jsonList(text)) {
    const url = String(x.url ?? '')
    if (seen.has(url)) continue
    seen.add(url)
    const site = siteOf(url)
    if (!site) {
      try {
        hiddenSites.add(new URL(url).hostname)
      } catch {}
      continue
    }
    // 类型对不上时按网站能提供的来归类，例如把 Spotify 说成免费下载会改成在线听
    const kind = site.kinds.includes(x.kind) ? (x.kind as FindKind) : site.kinds[site.kinds.length - 1]
    hits.push({ kind, site: site.name, title: String(x.title ?? '').slice(0, 120), url, note: String(x.note ?? '').slice(0, 160) })
  }
  const alive = await Promise.all(hits.map((h) => check(h.url).catch(() => true)))
  return { hits: hits.filter((_, i) => alive[i]), hidden: hiddenSites.size, dead: alive.filter((x) => !x).length }
}
