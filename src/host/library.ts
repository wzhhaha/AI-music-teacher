// 音乐库：导入、文件夹扫描、下载、移除。电脑和手机共用，和文件打交道的部分由 Disk 提供。
import type { Events, ImportItem } from '../core/api'
import type { Found, Song, Tier } from '../core/song'
import { pool } from '../core/sources'
import type { Db } from './db'
import { extOf, fromName, isAudio, localSong, lockedBy, nameOf, safeName, type Tags } from './files'

/** 电脑上 path 是文件路径，手机上是系统给的 content:// 地址。 */
export interface Disk {
  stat(path: string): Promise<{ size: number; mtime: number; name?: string } | null>
  here(path: string): boolean
  /** 文件不在时：true = 确实没了；false = 可能只是移动硬盘没插上。 */
  lost(path: string): boolean
  under(path: string, root: string): boolean
  walk(root: string): Promise<string[]>
  print(path: string, size: number): Promise<string>
  tags(path: string, name: string): Promise<Tags>
  /** 把网址存成文件，返回它的位置。stop 中断时删掉没下完的部分。 */
  save(url: string, dir: string, name: string, ext: string, stop: AbortSignal, tell: (got: number, total: number) => void): Promise<string>
  remove(path: string): Promise<void>
  trash(path: string): Promise<void>
  watch(dir: string, fn: () => void): (() => void) | null
  busy?(e: unknown): boolean // 文件正被别的程序占用
}
interface Deps {
  db: Db
  disk: Disk
  emit: <K extends keyof Events>(event: K, data: Events[K]) => void
  saveCover: (id: string, picture: Uint8Array) => Promise<void>
}

export function makeLibrary({ db, disk, emit, saveCover }: Deps) {
  const seen = new Map<string, Found>() // 搜索结果，只有收藏、播放或下载后才写进数据库
  const jobs = new Map<string, AbortController>()
  const watchers = new Map<string, () => void>()

  const get = (id: string) => db.song(id) ?? seen.get(id)
  function view(s: Found): Song {
    const { urls: _, ...song } = s
    const files = db.bySong(s.id)
    const here = files.filter((f) => !f.gone)
    return { ...song, have: here.map((f) => f.tier), missing: s.source === 'import' && !here.length, away: s.source === 'import' && !files.length, ours: !!here.length && here.every((f) => f.mine) }
  }
  const note = (list: Found[]) => list.map((s) => (seen.set(s.id, s), view(s)))
  const used = (id: string) =>
    db.get<string[]>('liked', []).includes(id) ||
    db.get<{ tracks: string[] }[]>('folders', []).some((f) => f.tracks.includes(id)) ||
    db.get<{ trackId?: string }>('session', {}).trackId === id
  /** 收藏、进度、生词这些资料里提到的歌。没有文件也留着歌名，同步时带到另一台设备。 */
  const marked = () =>
    new Set([
      ...db.get<string[]>('liked', []),
      ...db.get<{ tracks: string[] }[]>('folders', []).flatMap((f) => f.tracks),
      ...db.get<{ trackId: string }[]>('vocab', []).map((v) => v.trackId),
      ...['learned', 'takes', 'sung', 'melody'].flatMap((k) => Object.keys(db.get<object>(k, {}))),
    ])

  function keep(id: string) {
    const s = seen.get(id)
    if (s && !db.song(id)) db.putSong(s)
  }

  /* ---------- 导入 ---------- */
  async function addFile(path: string, auto: boolean): Promise<ImportItem | null> {
    const info = await disk.stat(path).catch(() => null)
    const name = info?.name ?? nameOf(path)
    const app = lockedBy(name)
    if (app) return { name, state: 'locked', note: app, path, ...fromName(name) }
    if (!isAudio(name)) return { name, state: 'bad', note: `${extOf(name).toUpperCase()} 格式目前播放不了，转成 FLAC 或 MP3 后再导入。` }
    try {
      if (!info) throw new Error('gone')
      const { size, mtime } = info
      const row = db.byPath(path)
      if (row && auto && !row.song) return null // 用户移除过的歌，自动扫描时不加回来
      const old = row?.song ? db.song(row.song) : undefined
      if (row && old && row.size === size && row.mtime === mtime) {
        if (row.gone) db.setGone(path, false)
        return { name, state: row.gone ? 'added' : 'known', song: view(old) }
      }
      const fp = await disk.print(path, size)
      const twin = db.byFp(fp).find((f) => f.path.toLowerCase() !== path.toLowerCase())
      if (twin && !row) {
        const s = db.song(twin.song)
        if (s && disk.here(twin.path)) return { name, state: 'known', song: view(s), note: '音乐库里已经有同样的文件。' }
        if (s) {
          db.move(twin.path, path, mtime) // 文件改名或搬家，收藏和进度跟着走
          return { name, state: 'added', song: view(s) }
        }
      }
      const tags = await disk.tags(path, name)
      const id = row?.song && old ? row.song : 'lo:' + fp.slice(0, 16)
      if (tags.picture) await saveCover(id, tags.picture)
      if (!row?.mine) db.putSong(localSong(id, tags))
      db.putFile({ path, song: id, tier: tags.tier, fp, size, mtime, mine: row?.mine ?? 0 })
      return { name, state: 'added', song: view(db.song(id)!), note: tags.problem }
    } catch (e) {
      return { name, state: 'bad', note: disk.busy?.(e) ? '文件正被别的程序占用，请稍后再试。' : '文件损坏，或者不是音乐文件。' }
    }
  }

  async function addAll(paths: string[], auto: boolean) {
    let done = 0
    let fresh: Song[] = []
    const flush = () => fresh.length && (emit('songs', fresh), (fresh = []))
    const out = await pool(paths, 4, async (p) => {
      const item = await addFile(p, auto)
      if (item?.song && item.state === 'added') fresh.push(item.song)
      if (++done % 25 === 0 || done === paths.length) (flush(), emit('scan', { done, total: paths.length }))
      return item
    })
    flush()
    return out.filter((x): x is ImportItem => !!x)
  }

  async function importPaths(paths: string[]) {
    const files = await Promise.all(paths.map((p) => disk.walk(p)))
    return addAll([...new Set(files.flat())], false)
  }

  /* ---------- 文件夹扫描 ---------- */
  const dirs = () => db.get<string[]>('dirs', [])
  const scanning = new Map<string, Promise<unknown>>()
  async function scan(dir: string, first = false) {
    await scanning.get(dir) // 同一个文件夹不同时扫两遍
    const job = (async () => {
      if (!disk.here(dir)) return [] // 移动硬盘没插上时，不能把里面的歌当成已删除
      const items = await addAll(await disk.walk(dir), !first)
      await sweep(dir)
      return items
    })()
    scanning.set(dir, job)
    return job.finally(() => scanning.get(dir) === job && scanning.delete(dir))
  }
  /** 处理已经不在的文件：没收藏过的直接移除，收藏过的保留并标出来。 */
  async function sweep(dir?: string) {
    const gone: string[] = []
    const changed: Song[] = []
    const marks = marked()
    for (const f of db.files()) {
      if (!f.song || f.gone || (dir && !disk.under(f.path, dir)) || disk.here(f.path)) continue
      if (!dir && !disk.lost(f.path)) continue // 整个盘符不在，可能只是没插上
      db.setGone(f.path, true)
      const s = db.song(f.song)
      if (!s) continue
      if (s.source === 'import' && !used(f.song)) {
        db.delFile(f.path)
        if (!marks.has(f.song)) db.delSong(f.song)
        gone.push(f.song)
      }
      else changed.push(view(s))
    }
    if (gone.length) emit('gone', gone)
    if (changed.length) emit('songs', changed)
  }
  function startWatch(dir: string) {
    if (watchers.has(dir) || !disk.here(dir)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const end = disk.watch(dir, () => {
      clearTimeout(timer) // 复制大文件时会连续通知，等安静下来再扫
      timer = setTimeout(() => void scan(dir), 1500)
    })
    if (end) watchers.set(dir, end)
  }

  /* ---------- 下载 ---------- */
  const fileName = (s: Found) => safeName(s.title.toLowerCase().startsWith(s.artist.toLowerCase() + ' - ') ? s.title : `${s.artist} - ${s.title}`)
  /** 把刚存下来的文件记到一首歌名下。不是音乐就删掉。 */
  async function own(id: string, tier: Tier, path: string, ext: string) {
    const s = get(id)!
    let tags
    try {
      tags = await disk.tags(path, `${fileName(s)}.${ext}`)
    } catch {
      await disk.remove(path)
      throw new Error('下载到的不是音乐文件，已经删除。')
    }
    const { size, mtime } = (await disk.stat(path))!
    if (tags.picture && s.art === 'file') await saveCover(id, tags.picture) // 从另一台设备传来的歌
    db.putSong({ ...s, dur: s.dur || tags.dur })
    db.putFile({ path, song: id, tier, fp: await disk.print(path, size), size, mtime, mine: 1 })
    emit('songs', [view(db.song(id)!)])
  }
  let active = 0
  const waiting: (() => void)[] = []
  async function download(id: string, tier: Tier, dir: string) {
    const s = get(id)
    const src = s?.urls[tier]
    if (!s || !src || !s.free) throw new Error('这首歌的作者没有开放下载。')
    if (jobs.has(id) || view(s).have?.includes(tier)) return
    const stop = new AbortController()
    jobs.set(id, stop)
    keep(id)
    emit('progress', { id, got: 0, total: 0 })
    if (active >= 2) await new Promise<void>((go) => waiting.push(go))
    active++
    try {
      stop.signal.throwIfAborted()
      let last = 0
      const path = await disk.save(src.url, dir, fileName(s), src.ext, stop.signal, (got, total) => {
        if (Date.now() - last > 150) (emit('progress', { id, got, total }), (last = Date.now()))
      })
      await own(id, tier, path, src.ext)
    } catch (e) {
      const why = stop.signal.aborted ? '' : (e as Error).name === 'AbortError' ? '太久收不到数据，下载已停止。' : /[\u4e00-\u9fff]/.test((e as Error).message) ? (e as Error).message : '网络中断，下载没有完成。'
      emit('failed', { id, why })
    } finally {
      jobs.delete(id)
      active--
      waiting.shift()?.()
    }
  }

  /* ---------- 移除 ---------- */
  async function forget(id: string, deleteFile: boolean) {
    const s = db.song(id)
    if (!s) return
    const { ours } = view(s)
    for (const f of db.bySong(id)) {
      if (!f.mine) continue
      if (deleteFile && disk.here(f.path)) await disk.trash(f.path) // 进回收站，可以恢复
      db.delFile(f.path)
    }
    if ((s.source !== 'import' || ours) && used(id)) return emit('songs', [view(s)]) // 还能再下载，或者从另一台设备传
    db.ignore(id)
    if (!marked().has(id)) db.delSong(id)
    emit('gone', [id])
  }

  return {
    get, view, note, used, marked, keep, own, importPaths, download, forget, scan, sweep, dirs, fileName,
    cancel: (id: string) => jobs.get(id)?.abort(),
    addDir(dir: string) {
      if (!dirs().some((d) => d.toLowerCase() === dir.toLowerCase())) db.set('dirs', [...dirs(), dir])
      startWatch(dir)
      return scan(dir, true)
    },
    removeDir(dir: string) {
      db.set('dirs', dirs().filter((d) => d !== dir))
      watchers.get(dir)?.()
      watchers.delete(dir)
    },
    async start() {
      // 清掉只是听过一次、没有收藏也没有文件的歌
      const marks = marked()
      for (const s of db.songs()) if (!db.bySong(s.id).length && !marks.has(s.id) && !used(s.id)) db.delSong(s.id)
      for (const d of dirs()) (startWatch(d), await scan(d))
      await sweep()
    },
    stop() {
      for (const end of watchers.values()) end()
      for (const j of jobs.values()) j.abort()
    },
  }
}
export type Library = ReturnType<typeof makeLibrary>
