// 手机版的 window.native。查歌、歌词、AI 和音乐库用的是和电脑版同一份代码（src/host），这里只接上手机的数据库、文件和网络。
import type { Calls, Events, Native } from '../core/api'
import { EMPTY_ACCOUNTS } from '../core/platforms'
import { LANG_TAG } from '../core/words'
import { makeDb, type Sql } from '../host/db'
import { extOf, MIME } from '../host/files'
import { makeLessons } from '../host/lessons'
import { makeLibrary } from '../host/library'
import { makeOnline, plain } from '../host/online'
import { makeSpeech } from '../host/speech'
import { disk, dirName, lyricsIn, MEDIA } from './disk'
import { fileUrl, Host, now, read, toBase64 } from './host'
import { phoneFetch } from './http'
import { makePacks } from './packs'
import { makeSync } from './sync'

/* ---------- 数据库 ---------- */
const run = (sql: string, args: unknown[] = []) => {
  const r = JSON.parse(now.sql(sql, JSON.stringify(args)))
  if (r.error) throw new Error(r.error)
  return r
}
const sql: Sql = {
  exec: (q) => void run(q),
  prepare: (q) => ({ all: (...a) => run(q, a).rows, get: (...a) => run(q, a).rows[0], run: (...a) => run(q, a) }),
  close() {},
}
export const db = makeDb(sql)

/* ---------- 事件 ---------- */
const ears = new Map<keyof Events, Set<(data: never) => void>>()
export const on: Native['on'] = (event, fn) => {
  const set = ears.get(event) ?? new Set()
  ears.set(event, set.add(fn as never))
  return () => void set.delete(fn as never)
}
// 晚一拍再通知，和电脑版跨进程发消息的先后一致
export const emit = <K extends keyof Events>(event: K, data: Events[K]) => queueMicrotask(() => ears.get(event)?.forEach((fn) => fn(data as never)))

/* ---------- 拼起来 ---------- */
const coverPath = (id: string) => `covers/${now.sha1(id)}.jpg`
export const saveCover = async (id: string, picture: Uint8Array) => {
  await Host.cover({ path: coverPath(id), data: toBase64(picture) })
  covered.add(id)
}
const covered = new Set<string>()
const hasCover = (id: string) => covered.has(id) || (now.here(coverPath(id)) && !!covered.add(id))

export const lib = makeLibrary({ db, disk, emit, saveCover })
const { json, provider, calls: online } = makeOnline({
  db, lib, fetch: phoneFetch, emit,
  seal: async (text) => (await Host.seal({ text })).data,
  unseal: async (data) => (await Host.unseal({ data: String(data) })).text,
})
const sync = makeSync({ db, lib, emit })
const packs = makePacks((s) => emit('pack', s))
const spoken = (name: string) => `speech/${now.sha1(name)}`
const speech = makeSpeech({
  fetch: phoneFetch, provider, local: packs.hear,
  store: { has: (n) => now.here(spoken(n)), put: async (n, data) => Host.write({ path: spoken(n), data: toBase64(data) }), url: (n) => fileUrl(spoken(n), 'audio/mpeg') },
})
const lessons = makeLessons({
  db, json, fetch: phoneFetch, emit, provider, sha1: (s) => now.sha1(s),
  async *texts(id) {
    for (const f of db.bySong(id)) {
      if (!disk.here(f.path)) continue
      const side = f.path.includes('/tree/') ? f.path.replace(/\.[^.%/]+$/, '.lrc') : ''
      yield { side: side && now.here(side) ? await read(side) : undefined, tag: await lyricsIn(f.path).catch(() => '') }
    }
  },
  async pick() {
    const f = (await Host.pick({ kind: 'lyrics' })).files[0]
    return f ? { name: f.name, data: await read(f.path) } : null
  },
})
const paths = () => ({ download: '手机的“Music/AI-SING”文件夹', dirs: lib.dirs() })
const no = async (): Promise<never> => { throw new Error('这个功能要在电脑版里用。') }

const calls: Calls = {
  ...online,
  ...lessons,
  ...speech,
  keep: async (id) => lib.keep(id),
  download: (id, tier) => lib.download(id, tier, ''),
  cancel: async (id) => (lib.cancel(id), sync.cancel(id)),
  forget: (id, del) => lib.forget(id, del),
  async pick(kind) {
    if (kind === 'files') return lib.importPaths((await Host.pick({ kind: 'music' })).files.map((f) => f.path))
    const { uri } = await Host.pick({ kind: 'folder' })
    return uri ? lib.importPaths([uri]) : []
  },
  async addDir() {
    const { uri } = await Host.pick({ kind: 'folder' })
    if (!uri) return []
    const items = lib.addDir(uri)
    emit('paths', paths())
    return items
  },
  async removeDir(dir) {
    lib.removeDir(dir)
    emit('paths', paths())
  },
  getPack: (id, fromFile) => packs.get(id, fromFile),
  stopPack: (id) => packs.stop(id),
  dropPack: (id) => packs.drop(id),
  open: (url) => Host.open({ url }),
  syncPair: sync.pair,
  syncNow: sync.sync,
  syncDrop: async () => sync.drop(),
  giveSongs: async (ids) => void sync.give(ids),
  takeSongs: async (list) => void sync.take(list),
  /** 粤语在不同手机上有两种写法。 */
  async read(lang, text, rate) {
    for (const tag of lang === 'yue' ? ['yue-HK', 'zh-HK'] : [LANG_TAG[lang]]) {
      const made = await Host.record({ text, lang: tag, rate }).catch(() => null)
      if (made) return read(made.path)
    }
    return null
  },
  voices: async () => [], voicePacks: async () => [], addVoice: no, voiceSettings: no, reveal: no, importPaths: no, setDownloadDir: no, split: no, band: no, bandOf: async () => null, keepBand: no, syncInvite: no, follow: async () => {}, lookup: async () => null, control: async () => {}, openLocked: no,
  platformStatus: async () => EMPTY_ACCOUNTS, platformQrCreate: no, platformQrCheck: no, platformCookieLogin: no, platformLogout: no, platformDaily: no, platformPlaylists: no, platformPlaylistTracks: no, streamDownload: no, streamCancelDownload: no, streamRetryFailed: no, streamClearDownload: no,
  convertPick: no, convertAddPaths: no, convertRemove: no, convertClear: no, convertSetEkey: no, convertPickOutDir: no, convertStart: no, convertCancel: no, convertRetryFailed: no, convertExportLog: no, convertReveal: no, convertPreparePreview: no,
}
/** 出错时换成用户看得懂的话，和电脑版一样。 */
const safe = Object.fromEntries(Object.entries(calls).map(([name, fn]) => [name, async (...a: never[]) => {
  try {
    return await (fn as (...a: never[]) => unknown)(...a)
  } catch (e) {
    console.warn(name, String((e as Error).stack ?? e))
    throw new Error(plain(e))
  }
}])) as unknown as Calls

export const makeNative = (): Native => ({
  ...safe,
  boot: { state: db.state(), songs: db.songs().map(lib.view), providers: db.providers(), packs: packs.list(), sync: sync.state(), ...paths() },
  save: (key, value) => db.set(key, value),
  tone: (tone) => void Host.tone({ dark: tone === 'dark' }),
  pathOf: () => '',
  shell() {},
  desk() {},
  deskDo() {},
  on,
  phone: {
    song(id, tier) {
      const f = db.bySong(id).find((x) => x.tier === tier && !x.gone && disk.here(x.path))
      if (f) return fileUrl(f.path, typeOf(f.path, id))
      return `/_/net?u=${encodeURIComponent(lib.get(id)?.urls[tier as 'std']?.url ?? '')}`
    },
    cover(id, small) {
      if (hasCover(id)) return fileUrl(coverPath(id), 'image/jpeg')
      const art = lib.get(id)?.art
      if (!art?.startsWith('https://')) return '/_/none?'
      return `/_/img?u=${encodeURIComponent(small && id.startsWith('ia:') ? `https://archive.org/services/img/${encodeURIComponent(id.slice(3, id.indexOf('/')))}` : art)}`
    },
    dirName,
    scanning: () => lib.dirs().includes(MEDIA),
    async scanAll() {
      if (!(await Host.askAudio()).ok) throw new Error('没有读取音乐的权限。请到手机设置里打开 AI-SING 的“音乐和音频”权限。')
      const items = lib.addDir(MEDIA)
      emit('paths', paths())
      return items
    },
  },
})
/** content:// 地址里看不出格式，从导入时记下的说明里找，例如“FLAC · 44.1 kHz”。 */
function typeOf(path: string, id: string) {
  const known = MIME[extOf(decodeURIComponent(path))]
  if (known) return known
  const note = db.song(id)?.qualities.map((q) => q.note.split(' ')[0].toLowerCase()).find((x) => x in MIME)
  return note ? MIME[note] : 'audio/mpeg'
}

/** 界面出来以后再做：看模型装好没有、扫描新歌。 */
export async function start() {
  await packs.look()
  sync.start()
  await lib.start()
}
