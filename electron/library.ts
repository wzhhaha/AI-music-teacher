// 音乐库：导入、文件夹扫描、下载、移除。
import { createWriteStream, existsSync, watch, type FSWatcher } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Events, ImportItem } from '../src/core/api'
import type { Found, Song, Tier } from '../src/core/song'
import { pool } from '../src/core/sources'
import type { Db } from './db'
import { extOf, fingerprint, fromName, isAudio, localSong, lockedBy, readTags, safeName, walk } from './files'

interface Deps {
  db: Db
  fetch: typeof fetch
  emit: <K extends keyof Events>(event: K, data: Events[K]) => void
  saveCover: (id: string, picture: Uint8Array) => Promise<void>
  trash: (path: string) => Promise<void>
}

export function makeLibrary({ db, fetch, emit, saveCover, trash }: Deps) {
  const seen = new Map<string, Found>() // 搜索结果，只有收藏、播放或下载后才写进数据库
  const jobs = new Map<string, AbortController>()
  const watchers = new Map<string, FSWatcher>()

  const get = (id: string) => db.song(id) ?? seen.get(id)
  function view(s: Found): Song {
    const { urls: _, ...song } = s
    const files = db.bySong(s.id)
    const here = files.filter((f) => !f.gone)
    return { ...song, have: here.map((f) => f.tier), missing: s.source === 'import' && !here.length }
  }
  const note = (list: Found[]) => list.map((s) => (seen.set(s.id, s), view(s)))
  const used = (id: string) =>
    db.get<string[]>('liked', []).includes(id) ||
    db.get<{ tracks: string[] }[]>('folders', []).some((f) => f.tracks.includes(id)) ||
    db.get<{ trackId?: string }>('session', {}).trackId === id

  function keep(id: string) {
    const s = seen.get(id)
    if (s && !db.song(id)) db.putSong(s)
  }

  /* ---------- 导入 ---------- */
  async function addFile(path: string, auto: boolean): Promise<ImportItem | null> {
    const name = path.slice(path.lastIndexOf(sep) + 1)
    const app = lockedBy(path)
    if (app) return { name, state: 'locked', note: app, path, ...fromName(path) }
    if (!isAudio(path)) return { name, state: 'bad', note: `${extOf(path).toUpperCase()} 格式目前播放不了，转成 FLAC 或 MP3 后再导入。` }
    try {
      const { size, mtimeMs } = await stat(path)
      const mtime = Math.round(mtimeMs)
      const row = db.byPath(path)
      if (row && auto && !row.song) return null // 用户移除过的歌，自动扫描时不加回来
      const old = row?.song ? db.song(row.song) : undefined
      if (row && old && row.size === size && row.mtime === mtime) {
        if (row.gone) db.setGone(path, false)
        return { name, state: row.gone ? 'added' : 'known', song: view(old) }
      }
      const fp = await fingerprint(path, size)
      const twin = db.byFp(fp).find((f) => f.path.toLowerCase() !== path.toLowerCase())
      if (twin && !row) {
        const s = db.song(twin.song)
        if (s && existsSync(twin.path)) return { name, state: 'known', song: view(s), note: '音乐库里已经有同样的文件。' }
        if (s) {
          db.move(twin.path, path, mtime) // 文件改名或搬家，收藏和进度跟着走
          return { name, state: 'added', song: view(s) }
        }
      }
      const tags = await readTags(path)
      const id = row?.song && old ? row.song : 'lo:' + fp.slice(0, 16)
      if (tags.picture) await saveCover(id, tags.picture)
      if (!row?.mine) db.putSong(localSong(id, tags))
      db.putFile({ path, song: id, tier: tags.tier, fp, size, mtime, mine: row?.mine ?? 0 })
      return { name, state: 'added', song: view(db.song(id)!), note: tags.problem }
    } catch (e) {
      return { name, state: 'bad', note: (e as NodeJS.ErrnoException).code === 'EBUSY' ? '文件正被别的程序占用，请稍后再试。' : '文件损坏，或者不是音乐文件。' }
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
    const files: string[] = []
    for (const p of paths) {
      const s = await stat(p).catch(() => null)
      if (s?.isDirectory()) await walk(p, files)
      else if (s?.isFile()) files.push(p)
    }
    return addAll([...new Set(files)], false)
  }

  /* ---------- 文件夹扫描 ---------- */
  const dirs = () => db.get<string[]>('dirs', [])
  const scanning = new Map<string, Promise<unknown>>()
  async function scan(dir: string, first = false) {
    await scanning.get(dir) // 同一个文件夹不同时扫两遍
    const job = (async () => {
      if (!existsSync(dir)) return [] // 移动硬盘没插上时，不能把里面的歌当成已删除
      const items = await addAll(await walk(dir), !first)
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
    const root = dir && (dir.endsWith(sep) ? dir : dir + sep).toLowerCase()
    for (const f of db.files()) {
      if (!f.song || f.gone || (root && !f.path.toLowerCase().startsWith(root)) || existsSync(f.path)) continue
      if (!root && !existsSync(f.path.slice(0, 3))) continue // 整个盘符不在，可能只是没插上
      db.setGone(f.path, true)
      const s = db.song(f.song)
      if (!s) continue
      if (s.source === 'import' && !used(f.song)) (db.delFile(f.path), db.delSong(f.song), gone.push(f.song))
      else changed.push(view(s))
    }
    if (gone.length) emit('gone', gone)
    if (changed.length) emit('songs', changed)
  }
  function startWatch(dir: string) {
    if (watchers.has(dir) || !existsSync(dir)) return
    let timer: NodeJS.Timeout | undefined
    try {
      const w = watch(dir, { recursive: true }, () => {
        clearTimeout(timer) // 复制大文件时会连续通知，等安静下来再扫
        timer = setTimeout(() => void scan(dir), 1500)
      })
      w.on('error', () => (w.close(), watchers.delete(dir)))
      watchers.set(dir, w)
    } catch {}
  }

  /* ---------- 下载 ---------- */
  async function freePath(dir: string, s: Found, ext: string) {
    const base = safeName(s.title.toLowerCase().startsWith(s.artist.toLowerCase() + ' - ') ? s.title : `${s.artist} - ${s.title}`)
    for (let n = 1; ; n++) {
      const path = join(dir, `${base}${n > 1 ? ` (${n})` : ''}.${ext}`)
      if (!existsSync(path) && !existsSync(path + '.part')) return path
    }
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
    let part = ''
    try {
      stop.signal.throwIfAborted()
      await mkdir(dir, { recursive: true })
      const path = await freePath(dir, s, src.ext)
      part = path + '.part'
      const quiet = new AbortController() // 30 秒收不到新数据就放弃
      let idle = setTimeout(() => quiet.abort(), 30000)
      const r = await fetch(src.url, { signal: AbortSignal.any([stop.signal, quiet.signal]) })
      if (!r.ok || !r.body) throw new Error(r.status === 403 || r.status === 404 ? '来源网站上的文件已经不在了。' : `来源网站返回了错误（${r.status}）。`)
      const total = Number(r.headers.get('content-length')) || 0
      let got = 0
      let last = 0
      const meter = new Transform({
        transform(chunk, _, next) {
          got += chunk.length
          clearTimeout(idle)
          idle = setTimeout(() => quiet.abort(), 30000)
          if (Date.now() - last > 150) (emit('progress', { id, got, total }), (last = Date.now()))
          next(null, chunk)
        },
      })
      try {
        await pipeline(Readable.fromWeb(r.body as never), meter, createWriteStream(part), { signal: AbortSignal.any([stop.signal, quiet.signal]) })
      } finally {
        clearTimeout(idle)
      }
      if (total && got !== total) throw new Error('下载中断了，文件不完整。')
      await rename(part, path)
      let tags
      try {
        tags = await readTags(path)
      } catch {
        await rm(path, { force: true })
        throw new Error('下载到的不是音乐文件，已经删除。')
      }
      const { size, mtimeMs } = await stat(path)
      if (!s.dur && tags.dur) db.putSong({ ...s, dur: tags.dur })
      db.putFile({ path, song: id, tier, fp: await fingerprint(path, size), size, mtime: Math.round(mtimeMs), mine: 1 })
      emit('songs', [view(db.song(id)!)])
    } catch (e) {
      if (part) await rm(part, { force: true }).catch(() => {})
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
    for (const f of db.bySong(id)) {
      if (!f.mine) continue
      if (deleteFile && existsSync(f.path)) await trash(f.path) // 进回收站，可以恢复
      db.delFile(f.path)
    }
    if (s.source !== 'import' && used(id)) return emit('songs', [view(s)])
    db.ignore(id)
    db.delSong(id)
    emit('gone', [id])
  }

  return {
    get, view, note, keep, importPaths, download, forget, scan, sweep, dirs,
    cancel: (id: string) => jobs.get(id)?.abort(),
    addDir(dir: string) {
      if (!dirs().some((d) => d.toLowerCase() === dir.toLowerCase())) db.set('dirs', [...dirs(), dir])
      startWatch(dir)
      return scan(dir, true)
    },
    removeDir(dir: string) {
      db.set('dirs', dirs().filter((d) => d !== dir))
      watchers.get(dir)?.close()
      watchers.delete(dir)
    },
    async start() {
      // 清掉只是听过一次、没有收藏也没有下载的歌
      for (const s of db.songs()) if (s.source !== 'import' && !db.bySong(s.id).length && !used(s.id)) db.delSong(s.id)
      for (const d of dirs()) (startWatch(d), await scan(d))
      await sweep()
    },
    stop() {
      for (const w of watchers.values()) w.close()
      for (const j of jobs.values()) j.abort()
    },
  }
}
export type Library = ReturnType<typeof makeLibrary>
