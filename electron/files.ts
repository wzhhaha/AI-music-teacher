// 读取本地音乐文件：认格式、读标签、算指纹。
import { createHash } from 'node:crypto'
import { open, readdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { parseFile } from 'music-metadata'
import type { Found, Quality, Tier } from '../src/core/song'

export const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
}
/** 各家客户端的加密格式。只识别并说明，不解密。 */
const LOCKED: Record<string, string> = {
  ncm: '网易云音乐', qmc0: 'QQ 音乐', qmc3: 'QQ 音乐', qmcflac: 'QQ 音乐', qmcogg: 'QQ 音乐', mflac: 'QQ 音乐', mflac0: 'QQ 音乐', mgg: 'QQ 音乐', mgg1: 'QQ 音乐',
  kgm: '酷狗音乐', kgma: '酷狗音乐', vpr: '酷狗音乐', kwm: '酷我音乐',
}
const OTHER = new Set(['wma', 'ape', 'aiff', 'aif', 'dsf', 'dff', 'wv', 'tak', 'tta', 'amr', 'mid', 'midi'])

export const extOf = (path: string) => extname(path).slice(1).toLowerCase()
export const lockedBy = (path: string) => LOCKED[extOf(path)]
export const isAudio = (path: string) => extOf(path) in MIME
export const isKnown = (path: string) => isAudio(path) || !!lockedBy(path) || OTHER.has(extOf(path))

/** 从“歌手 - 歌名”这样的文件名里猜信息。 */
export function fromName(path: string) {
  const name = basename(path, extname(path)).replace(/^\d{1,3}[\s._-]+(?=\S)/, '')
  const i = name.indexOf(' - ')
  return i > 0 ? { artist: name.slice(0, i).trim(), title: name.slice(i + 3).trim() } : { artist: '', title: name.trim() }
}

export async function walk(dir: string, found: string[] = []): Promise<string[]> {
  let list
  try {
    list = await readdir(dir, { withFileTypes: true })
  } catch {
    return found // 没有权限的文件夹直接跳过
  }
  for (const d of list) {
    if (/^[.$]|^(node_modules|System Volume Information)$/i.test(d.name)) continue
    const path = join(dir, d.name)
    if (d.isDirectory()) await walk(path, found)
    else if (d.isFile() && isKnown(path)) found.push(path)
  }
  return found
}

/** 用文件大小、开头 256 KB 和结尾 64 KB 算指纹，不必读完整个文件。 */
export async function fingerprint(path: string, size: number) {
  const f = await open(path)
  try {
    const hash = createHash('sha1').update(String(size))
    for (const [at, len] of [[0, 262144], [Math.max(0, size - 65536), 65536]]) {
      const buf = Buffer.alloc(Math.min(len, size))
      const { bytesRead } = await f.read(buf, 0, buf.length, at)
      hash.update(buf.subarray(0, bytesRead))
    }
    return hash.digest('hex')
  } finally {
    await f.close()
  }
}

export interface Tags {
  title: string
  artist: string
  album?: string
  dur?: number
  quality: Quality
  tier: Tier
  picture?: Uint8Array
  problem?: string
}
export async function readTags(path: string): Promise<Tags> {
  const { common, format } = await parseFile(path, { duration: true })
  // 乱码里也可能碰巧出现几帧“MP3”，所以不到 1 秒的一律不算歌
  if (!format.codec || !(Number(format.duration) >= 1)) throw new Error('not audio')
  const kbps = Math.round((format.bitrate ?? 0) / 1000)
  const tier: Tier = format.lossless ? 'flac' : kbps >= 192 ? 'high' : 'std'
  const codec = /alac/i.test(format.codec ?? '') ? 'ALAC' : extOf(path).toUpperCase()
  const note = format.lossless
    ? [codec, format.sampleRate && `${format.sampleRate / 1000} kHz`, format.bitsPerSample && `${format.bitsPerSample} bit`].filter(Boolean).join(' · ')
    : [codec, kbps && `${kbps} kbps`].filter(Boolean).join(' · ')
  const guess = fromName(path)
  return {
    title: common.title?.trim() || guess.title,
    artist: common.artist?.trim() || common.albumArtist?.trim() || guess.artist || '未知歌手',
    album: common.album?.trim() || undefined,
    dur: format.duration,
    tier,
    quality: { id: tier, name: { flac: '无损', high: '高品质', std: '标准', prev: '试听' }[tier], note },
    picture: common.picture?.[0]?.data,
    problem: codec === 'ALAC' ? '这是 Apple 无损（ALAC）格式，目前播放不了。转成 FLAC 或 MP3 后重新导入就可以。' : undefined,
  }
}

export const localSong = (id: string, t: Tags): Found => ({
  id,
  title: t.title,
  artist: t.artist,
  album: t.album,
  source: 'import',
  dur: t.dur,
  art: t.picture ? 'file' : undefined,
  qualities: [t.quality],
  free: false,
  problem: t.problem,
  urls: {},
})

/** 歌曲文件里写入的歌词。带时间的拼成 LRC，和普通歌词走同一条路。 */
export async function tagLyrics(path: string): Promise<string> {
  const { common } = await parseFile(path, { skipCovers: true })
  const list = (common.lyrics ?? []) as { text?: string; syncText?: { text: string; timestamp?: number }[] }[]
  const timed = list.find((l) => l.syncText?.some((x) => x.timestamp !== undefined))
  const stamp = (ms: number) => `[${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3)}]`
  if (timed) return timed.syncText!.map((x) => stamp(x.timestamp ?? 0) + x.text).join('\n')
  return list.map((l) => l.text ?? '').join('\n')
}

/** 网上的 LRC 文件编码很杂。能按 UTF-8 解就用它，否则试几种，选出现生僻乱码最少的。 */
export function decodeText(buf: Uint8Array): string {
  const as = (enc: string) => {
    try {
      return new TextDecoder(enc, { fatal: true }).decode(buf)
    } catch {
      return null
    }
  }
  if (buf[0] === 0xff && buf[1] === 0xfe) return as('utf-16le') ?? ''
  if (buf[0] === 0xfe && buf[1] === 0xff) return as('utf-16be') ?? ''
  const utf8 = as('utf-8')
  if (utf8 !== null) return utf8
  // 解错的编码也能拼出“字”，但几乎都是生僻字。看常用字占多少，再扣掉歌词里不该出现的符号
  const n = (s: string, re: RegExp) => s.match(re)?.length ?? 0
  const odd = (s: string) =>
    (3 * n(s, /[\ue000-\uf8ff\uff61-\uff9f\u3400-\u4dbf\u0400-\u04ff\u2500-\u257f\u3300-\u33ff\u0370-\u03ff]/g) -
      n(s, /[\u3041-\u30fe]/g) -
      2 * n(s, /[이가는은을를에의고다아어나너해요지사도로리하기그내네라서만한있없우니오안면자까게시수대]/g) -
      3 * n(s, /[的我你一不是在有了人心到天愛爱這这來来沒没就說说想要會会他她风風月海山夜]/g)) /
    (n(s, /[^\x00-\x7f]/g) || 1)
  const tries = ['gb18030', 'shift_jis', 'euc-kr', 'big5'].map(as).filter((s) => s !== null)
  return tries.sort((a, b) => odd(a) - odd(b))[0] ?? new TextDecoder().decode(buf)
}

/** Windows 文件名里不能出现的字符换成全角，保留字前面加下划线。 */
export function safeName(s: string) {
  const swap: Record<string, string> = { '<': '＜', '>': '＞', ':': '：', '"': '＂', '/': '／', '\\': '＼', '|': '｜', '?': '？', '*': '＊' }
  const name = s.replace(/[<>:"/\\|?*]/g, (c) => swap[c]).replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120).replace(/[. ]+$/, '')
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? '_' + name : name || '未命名'
}
