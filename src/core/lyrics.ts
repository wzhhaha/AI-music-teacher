// 歌词：解析 LRC、逐字时间和纯文本，从 LRCLIB 匹配，判断语言。
import { tokens, type Song } from './song'
import type { Json } from './sources'
import type { Lang } from './words'

export interface LyricLine {
  text: string
  t: number | null // 开始的秒数；null = 没有时间轴
  end?: number // 唱完的秒数，来源提供时才有
  marks?: [number, number][] // 逐字时间：[第几个字符, 秒]
}
export type LyricFrom = 'lrclib' | 'netease' | 'qqmusic' | 'file' | 'tag' | 'paste'
/** 保存在本机的一首歌的歌词。 */
export interface Lyrics {
  from: LyricFrom
  note: string // 来源说明，例如匹配到的歌名和歌手
  lang: Lang
  sure: boolean // false = 只有汉字，分不清粤语还是普通话，要问用户
  lines: LyricLine[]
  offset: number // 整体提前或推后的秒数
  zh?: Record<string, string> // 歌词文件自带的译文
}
/** 读音修正：歌里的特殊读法。用户改的优先于 AI 改的。 */
export interface Fix {
  t: string // 词的原文
  r: string // 日语填假名，韩语填实际发音的韩文，粤语填粤拼，英语填音标
  by: 'ai' | 'me'
}
/** 在线匹配到的一份歌词。 */
export interface LyricHit {
  id: number
  title: string
  artist: string
  album: string
  dur: number
  synced: boolean
  words: boolean // 有逐字时间
  peek: string // 开头几句，方便挑选
  fit: number // 匹配程度 0 到 1
}

/* ---------- 解析 ---------- */
const CREDIT = /^\s*(作\s*[词詞曲]|[词詞曲]|[编編]\s*曲|[制製]\s*作(人)?|[监監]\s*制|混音|母[带帶]|吉他|[贝貝]斯|鼓|和[声聲]|[录錄]音(室|师|師)?|出品|[发發]行|企[划劃]|OP|SP|ISRC|(lyrics?|music|words|composed|written|arranged|produced|mixed|mastered)( by)?|作詞|作曲|編曲|작사|작곡|편곡)\s*[:：]/i
const TAGLINE = /^\s*[[(（【](chorus|verse|intro|outro|bridge|hook|pre-chorus|refrain|interlude|間奏|间奏|전주|간주|후주|music|instrumental)[^\])）】]*[\])）】]\s*$/i
const tidy = (s: string) => s.replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').trim()
const useful = (s: string) => /[\p{L}\p{N}]/u.test(s) && !CREDIT.test(s) && !TAGLINE.test(s)

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
const WORD = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g
const sec = (m: string, s: string, f = '0') => +m * 60 + +s + +f / 10 ** f.length

/** 没有时间轴时，每行的 t 为 null。空的时间行表示上一句唱完了。 */
export function parseLyrics(raw: string): { lines: LyricLine[]; zh?: Record<string, string> } {
  const text = raw.replace(/\r\n?/g, '\n')
  const shift = -Number(/\[offset:\s*([+-]?\d+)\s*\]/i.exec(text)?.[1] ?? 0) / 1000
  const timed: LyricLine[] = []
  const plain: LyricLine[] = []
  for (const row of text.split('\n')) {
    const at = [...row.matchAll(STAMP)].map((m) => Math.max(0, sec(m[1], m[2], m[3]) + shift))
    const body = row.replace(STAMP, '')
    if (!at.length) {
      const t = tidy(body)
      if (useful(t) && !/^\[[a-z#]+:.*\]$/i.test(t)) plain.push({ text: t, t: null })
      continue
    }
    let out = ''
    const marks: [number, number][] = []
    let from = 0
    for (const m of body.matchAll(WORD)) {
      out += body.slice(from, m.index)
      from = m.index + m[0].length
      marks.push([out.trimStart().length, Math.max(0, sec(m[1], m[2], m[3]) + shift)])
    }
    const line = tidy(out + body.slice(from))
    // 同一句标了几个时间，说明重复唱；逐字时间只对第一次有效
    at.forEach((t, i) => timed.push({ text: line, t, ...(marks.length > 1 && !i && { marks }) }))
  }
  if (!timed.some((l) => useful(l.text))) return { lines: plain }
  timed.sort((a, b) => a.t! - b.t!)
  const lines: LyricLine[] = []
  const zh: Record<string, string> = {}
  for (const l of timed) {
    const last = lines.at(-1)
    if (!l.text) {
      if (last && last.end === undefined && l.t! > last.t!) last.end = l.t!
    } else if (!useful(l.text)) continue
    // 双语歌词：同一时间的第二行是中文译文
    else if (last && last.t === l.t && isHan(l.text) && !isHan(last.text)) zh[last.text] = l.text
    else lines.push(l)
  }
  return { lines, ...(Object.keys(zh).length > lines.length / 3 && { zh }) }
}

const unescapeHtml = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** 合并网易云 / QQ 音乐原文 LRC 与中文翻译 tlyric（500ms 容差对齐，复用本项目的语言判断与制作人员行过滤）。 */
export function mergeBilingualLyrics(rawLrc: string, rawTLrc: string, from: 'netease' | 'qqmusic' = 'netease', note = ''): Lyrics | null {
  const cleanLrc = unescapeHtml(rawLrc || '')
  const cleanTLrc = unescapeHtml(rawTLrc || '')
  const main = parseLyrics(cleanLrc)
  if (!main.lines.length) return null
  const trans = cleanTLrc ? parseLyrics(cleanTLrc).lines.filter((l) => l.t !== null && l.text !== '//') : []
  const zh: Record<string, string> = { ...(main.zh ?? {}) }
  if (trans.length) {
    let tIdx = 0
    for (const line of main.lines) {
      if (line.t === null) continue
      while (tIdx < trans.length && trans[tIdx].t! < line.t - 0.5) tIdx++
      if (tIdx < trans.length && Math.abs(trans[tIdx].t! - line.t) <= 0.5) {
        if (trans[tIdx].text && trans[tIdx].text !== line.text && trans[tIdx].text !== '//') {
          zh[line.text] = trans[tIdx].text
        }
        tIdx++
      }
    }
  }
  return {
    from,
    note: note || (from === 'qqmusic' ? 'QQ 音乐' : '网易云音乐'),
    lines: main.lines,
    offset: 0,
    ...langOf(main.lines),
    ...(Object.keys(zh).length > 0 && { zh }),
  }
}

/** LRCLIB 的逐字格式（YAML 的一个小子集）。格式不符时返回空，改用普通 LRC。 */
export function parseWords(yaml: string): LyricLine[] {
  const value = (s: string) => {
    s = s.trim()
    if (s.startsWith("'")) return s.endsWith("'") && s.length > 1 ? s.slice(1, -1).replaceAll("''", "'") : null
    if (s.startsWith('"')) {
      try {
        return JSON.parse(s) as string
      } catch {
        return null
      }
    }
    return /^[|>&*!%@`]/.test(s) ? null : s
  }
  const lines: LyricLine[] = []
  let words: { text: string; at: number }[] = []
  let cur: { text: string; t: number; end?: number } | null = null
  const push = () => {
    if (cur && useful(cur.text)) {
      const text = tidy(cur.text)
      let i = 0
      const marks = words.map(({ text: w, at }) => {
        const n: [number, number] = [i, at]
        i += w.length
        return n
      })
      lines.push({ text, t: cur.t, end: cur.end, ...(words.length > 1 && words.map((w) => w.text).join('').trim() === text && { marks }) })
    }
    cur = null
    words = []
  }
  const start = yaml.indexOf('\nlines:')
  if (start < 0) return []
  for (const row of yaml.slice(start + 7).split('\n')) {
    if (!row.trim()) continue
    let m: RegExpExecArray | null
    if ((m = /^- text: ?(.*)$/.exec(row))) {
      push()
      const text = value(m[1])
      if (text === null) return []
      cur = { text, t: NaN }
    } else if (!cur) return lines.length ? lines : []
    else if ((m = /^  (start|end)_ms: (\d+)$/.exec(row))) m[1] === 'start' ? (cur.t = +m[2] / 1000) : (cur.end = +m[2] / 1000)
    else if (/^  words:/.test(row)) continue
    else if ((m = /^  - text: ?(.*)$/.exec(row))) {
      const text = value(m[1])
      if (text === null) return []
      words.push({ text, at: NaN })
    } else if ((m = /^    (start|end)_ms: (\d+)$/.exec(row))) m[1] === 'start' && words.length && (words.at(-1)!.at = +m[2] / 1000)
    else if (/^[a-z_]+:/.test(row)) break
    else return []
  }
  push()
  return lines.every((l) => Number.isFinite(l.t) && (l.marks ?? []).every((x) => Number.isFinite(x[1]))) ? lines : []
}

/* ---------- 语言 ---------- */
const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0
const isHan = (s: string) => /\p{Script=Han}/u.test(s) && !/[\u3040-\u30ff\uac00-\ud7af]/.test(s)
export function langOf(lines: { text: string }[]): { lang: Lang; sure: boolean } {
  const all = lines.map((l) => l.text).join('\n')
  const kana = count(all, /[\u3041-\u30fa]/g)
  const hangul = count(all, /[\uac00-\ud7af]/g)
  const han = count(all, /\p{Script=Han}/gu)
  const latin = count(all, /[A-Za-zÀ-ÿ]+/g)
  // 几句短歌词里假名可能只有几个，所以也看比例；中文歌里偶尔出现的一个“の”不算
  if (kana + han > hangul && (kana > 8 || (kana > 1 && kana / (kana + han) > 0.2))) return { lang: 'ja', sure: true }
  if (hangul > 8 || (hangul > 1 && hangul > han && hangul > latin)) return { lang: 'ko', sure: true }
  if (latin > han) return { lang: latin > 4 ? 'en' : 'und', sure: true }
  // 粤语特有的字出现几次就能确定；很多粤语歌用书面语写词，看不出来
  if (count(all, /[嘅咗喺唔冇佢哋咁嚟啲嘢乜噉攞瞓睇諗谂搵揾嗰畀啱]/g) > 2) return { lang: 'yue', sure: true }
  return han ? { lang: 'yue', sure: false } : { lang: 'und', sure: true }
}

/* ---------- LRCLIB ---------- */
const API = 'https://lrclib.net/api/'
/** 去掉“feat.”“现场版”这类附加说明，更容易搜到。 */
export const plainTitle = (s: string) =>
  s.replace(/[([（【［][^)\]）】］]*[)\]）】］]/g, ' ').replace(/\s(feat|ft|with)\.? .*$/i, '').replace(/\s[-–—~〜]\s.*$/, '').replace(/\s+/g, ' ').trim() || s.trim()

/** 歌名的几种写法：“Through the Night (밤편지)” 括号里的可能才是原名。“Live”这类说明不算歌名。 */
const NOTE = /^(feat|ft|with|live|remix|remaster|ver|version|inst|instrumental|acoustic|cover|tv|mv|demo|edit|mix|original|prod|伴奏|现场|現場|翻唱|粵語|粤语|国语|國語|\d+)/i
const names = (s: string) => [plainTitle(s), ...[...s.matchAll(/[([（【［]([^)\]）】］]+)[)\]）】］]/g)].map((m) => m[1].trim()).filter((x) => !NOTE.test(x))].map((x) => tokens(x).join('')).filter(Boolean)
const alike = (a: string, b: string) => {
  let best = 0
  for (const x of names(a)) for (const y of names(b)) best = Math.max(best, x === y ? 1 : Math.min(x.length, y.length) > 1 && (x.includes(y) || y.includes(x)) ? 0.8 : 0)
  return best
}
const artistFit = (a: string, b: string) => {
  const [x, y] = [a, b].map(tokens)
  return x.some((w) => w.length > 1 && y.includes(w)) || alike(a, b) ? 1 : 0
}

export interface Raw {
  id: number
  trackName: string
  artistName: string
  albumName: string
  duration: number
  instrumental: boolean
  hasWordSync?: boolean
  plainLyrics: string | null
  syncedLyrics: string | null
  lyricsfile?: string | null
}
/** 整首歌的时长。试听片段只有 30 秒，用它匹配会选错版本。 */
const fullDur = (s: Pick<Song, 'dur' | 'full' | 'source'>) => s.full ?? (s.source === 'preview' ? undefined : s.dur)

export function fitOf(r: Raw, s: Pick<Song, 'title' | 'artist' | 'dur' | 'full' | 'source'>) {
  const dur = fullDur(s)
  const off = dur ? Math.abs(r.duration - dur) : null
  const time = off === null ? 0.5 : off <= 2.5 ? 1 : off <= 6 ? 0.6 : off <= 15 ? 0.2 : 0
  const native = (t: string) => /[\u3040-\u30ff\uac00-\ud7af]|\p{Script=Han}/u.test(t)
  // 歌名是日文韩文、歌词却全是拉丁字母，多半是罗马字版本，学不了原文
  const romanized = native(s.title + s.artist) && !native(r.plainLyrics ?? r.syncedLyrics ?? '')
  const sum = 0.4 * alike(r.trackName, s.title) + 0.25 * artistFit(r.artistName, s.artist) + 0.2 * time + (r.syncedLyrics ? 0.1 : 0) + (r.hasWordSync ? 0.05 : 0)
  return Math.max(0, sum - (romanized ? 0.4 : 0))
}
export const hitOf = (r: Raw, fit: number): LyricHit => ({
  id: r.id, title: r.trackName, artist: r.artistName, album: r.albumName, dur: r.duration, synced: !!r.syncedLyrics, words: !!r.hasWordSync, fit,
  peek: parseLyrics(r.syncedLyrics || r.plainLyrics || '').lines.slice(0, 3).map((l) => l.text).join(' / ').slice(0, 90),
})

export function rawToLyrics(r: Raw, s?: Pick<Song, 'dur' | 'full' | 'source'>): Lyrics | null {
  const word = r.hasWordSync && r.lyricsfile ? parseWords(r.lyricsfile) : []
  const lrc = parseLyrics(r.syncedLyrics || r.plainLyrics || '')
  // 逐字版行数明显变少，说明解析漏了内容，宁可用普通版
  const lines = word.length && word.length >= lrc.lines.length * 0.8 ? word : lrc.lines
  if (!lines.length) return null
  const dur = s && fullDur(s)
  const off = dur ? Math.round(r.duration - dur) : 0
  return { from: 'lrclib', note: `${r.trackName} · ${r.artistName}${Math.abs(off) > 5 ? ` · 比你的文件${off > 0 ? '长' : '短'} ${Math.abs(off)} 秒，时间可能对不上` : ''}`, lines, offset: 0, ...langOf(lines), ...(lrc.zh && { zh: lrc.zh }) }
}

export async function searchLyrics(json: Json, s: Pick<Song, 'title' | 'artist' | 'dur' | 'full' | 'source'>, q?: string): Promise<{ raw: Raw; fit: number }[]> {
  const ask = (p: Record<string, string>) => json(`${API}search?${new URLSearchParams(p)}`).then((r) => (Array.isArray(r) ? (r as Raw[]) : []))
  const title = plainTitle(s.title)
  const known = s.artist && s.artist !== '未知歌手'
  const rows = q ? await ask({ q }) : known ? await ask({ track_name: title, artist_name: s.artist }) : await ask({ track_name: title })
  // 歌手写法不同（例如中英文名）时，只按歌名再搜一次
  if (!q && known && !rows.some((r) => fitOf(r, s) > 0.6)) rows.push(...(await Promise.all([ask({ q: `${title} ${s.artist}` }), ask({ track_name: title })])).flat())
  const seen = new Set<string>()
  return rows
    .filter((r) => !r.instrumental && (r.syncedLyrics || r.plainLyrics))
    .map((raw) => ({ raw, fit: fitOf(raw, s) }))
    .sort((a, b) => b.fit - a.fit)
    .filter(({ raw }) => {
      const key = (raw.syncedLyrics ?? raw.plainLyrics ?? '').slice(0, 300)
      return !seen.has(key) && !!seen.add(key)
    })
}
/** 自动采用的门槛：歌名要对得上，歌手或时长至少有一项也对得上。 */
export const good = (x: { raw: Raw; fit: number }) => x.fit >= 0.62
