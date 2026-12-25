// 数据库里有哪些表、怎么读写。电脑（node:sqlite）和手机（安卓自带的 SQLite）共用这一份。
import type { Kind, Provider } from '../core/ai'
import type { Lesson, Note, Version } from '../core/lesson'
import type { Found, Tier } from '../core/song'
import { STATE } from '../core/sync'

type Arg = string | number | Uint8Array
export interface Sql {
  exec(sql: string): void
  prepare(sql: string): { all(...a: Arg[]): unknown[]; get(...a: Arg[]): unknown; run(...a: Arg[]): { changes: number | bigint; lastInsertRowid: number | bigint } }
  close(): void
}

export interface FileRow {
  path: string
  song: string // 空字符串：用户移除过，自动扫描时不再加回来
  tier: Tier
  fp: string // 内容指纹，文件改名或搬家后还能认出来
  size: number
  mtime: number
  mine: number // 1 = 由本软件下载
  gone: number // 1 = 文件已经不在原处
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, val TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS songs(id TEXT PRIMARY KEY, data TEXT NOT NULL, added INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY COLLATE NOCASE, song TEXT NOT NULL, tier TEXT NOT NULL, fp TEXT NOT NULL,
  size INTEGER NOT NULL, mtime INTEGER NOT NULL, mine INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS files_song ON files(song);
CREATE INDEX IF NOT EXISTS files_fp ON files(fp);
CREATE TABLE IF NOT EXISTS providers(id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, model TEXT NOT NULL, base TEXT NOT NULL, secret BLOB NOT NULL, added INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lessons(song TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS versions(id INTEGER PRIMARY KEY AUTOINCREMENT, song TEXT NOT NULL, sig TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS versions_song ON versions(song);
CREATE INDEX IF NOT EXISTS versions_sig ON versions(sig);
CREATE TABLE IF NOT EXISTS notes(key TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS base(peer TEXT NOT NULL, key TEXT NOT NULL, hash TEXT NOT NULL, val TEXT, PRIMARY KEY(peer, key));
PRAGMA user_version=3;`

type Doc = Pick<Lesson, 'lyrics' | 'fixes' | 'now'>

export function makeDb(db: Sql) {
  for (const one of SCHEMA.split(';').filter((x) => x.trim())) db.exec(one)
  /** 有这一行就改，没有就加。旧安卓的 SQLite 不认识 ON CONFLICT DO UPDATE，所以分两步。once 是只在新加时写的列。 */
  const upsert = (table: string, key: string, cols: string[], once: string[] = []) => {
    const set = db.prepare(`UPDATE ${table} SET ${cols.map((c) => c + '=?').join(', ')} WHERE ${key}=?`)
    const add = db.prepare(`INSERT INTO ${table}(${[key, ...cols, ...once].join(',')}) VALUES(${[key, ...cols, ...once].map(() => '?').join(',')})`)
    return (id: Arg, vals: Arg[], first: Arg[] = []) => {
      if (!Number(set.run(...vals, id).changes)) add.run(id, ...vals, ...first)
    }
  }
  const put = {
    kv: upsert('kv', 'key', ['val', 'at']),
    song: upsert('songs', 'id', ['data'], ['added']),
    file: upsert('files', 'path', ['song', 'tier', 'fp', 'size', 'mtime', 'gone'], ['mine']),
    provider: upsert('providers', 'id', ['kind', 'name', 'model', 'base', 'secret'], ['added']),
    lesson: upsert('lessons', 'song', ['data', 'at']),
    note: upsert('notes', 'key', ['data', 'at']),
  }
  const q = {
    kvAll: db.prepare('SELECT key, val FROM kv'),
    kvGet: db.prepare('SELECT val FROM kv WHERE key=?'),
    songs: db.prepare('SELECT data FROM songs ORDER BY added DESC, rowid DESC'),
    song: db.prepare('SELECT data FROM songs WHERE id=?'),
    delSong: db.prepare('DELETE FROM songs WHERE id=?'),
    files: db.prepare('SELECT * FROM files'),
    byPath: db.prepare('SELECT * FROM files WHERE path=?'),
    byFp: db.prepare("SELECT * FROM files WHERE fp=? AND song<>''"),
    bySong: db.prepare('SELECT * FROM files WHERE song=?'),
    gone: db.prepare('UPDATE files SET gone=? WHERE path=?'),
    move: db.prepare('UPDATE files SET path=?, mtime=?, gone=0 WHERE path=?'),
    ignore: db.prepare("UPDATE files SET song='' WHERE song=?"),
    delFile: db.prepare('DELETE FROM files WHERE path=?'),
    providers: db.prepare('SELECT id, kind, name, model, base FROM providers ORDER BY added'),
    secret: db.prepare('SELECT secret FROM providers WHERE id=?'),
    delProvider: db.prepare('DELETE FROM providers WHERE id=?'),
    lesson: db.prepare('SELECT data FROM lessons WHERE song=?'),
    versions: db.prepare('SELECT id, data FROM versions WHERE song=? OR sig=? ORDER BY id DESC'),
    addVersion: db.prepare('INSERT INTO versions(song, sig, data) VALUES(?,?,?)'),
    setVersion: db.prepare('UPDATE versions SET data=? WHERE id=?'),
    delVersion: db.prepare('DELETE FROM versions WHERE id=?'),
    note: db.prepare('SELECT data FROM notes WHERE key=?'),
    allLessons: db.prepare('SELECT song, data, at FROM lessons'),
    allVersions: db.prepare('SELECT id, song, sig, data FROM versions ORDER BY id'),
    versionsOf: db.prepare('SELECT id, song, sig, data FROM versions WHERE song=? ORDER BY id'),
    versionRow: db.prepare('SELECT id, song, sig, data FROM versions WHERE id=?'),
    noteRow: db.prepare('SELECT data, at FROM notes WHERE key=?'),
    lessonRow: db.prepare('SELECT data, at FROM lessons WHERE song=?'),
    allNotes: db.prepare('SELECT key, data, at FROM notes'),
    bases: db.prepare('SELECT key, hash, val FROM base WHERE peer=?'),
    addBase: db.prepare('INSERT OR REPLACE INTO base VALUES(?,?,?,?)'),
    delBase: db.prepare('DELETE FROM base WHERE peer=? AND key=?'),
    dropBase: db.prepare('DELETE FROM base WHERE peer=?'),
  }
  const row = (x: unknown) => x as FileRow | undefined
  // 要同步的内容有变化时通知。同步自己写进来的不算，不然两边会来回通知个没完
  const ears = new Set<() => void>()
  let hush = false
  const told = <T>(r: T): T => {
    if (!hush) for (const fn of ears) fn()
    return r
  }
  return {
    onChange: (fn: () => void) => void ears.add(fn),
    /** 下划线开头的是配对用的密钥，不交给界面。 */
    state: () => Object.fromEntries((q.kvAll.all() as { key: string; val: string }[]).filter((r) => r.key[0] !== '_').map((r) => [r.key, JSON.parse(r.val)])) as Record<string, unknown>,
    get: <T>(key: string, or: T): T => {
      const r = q.kvGet.get(key) as { val: string } | undefined
      return r ? JSON.parse(r.val) : or
    },
    set(key: string, val: unknown) {
      const text = JSON.stringify(val ?? null)
      const old = q.kvGet.get(key) as { val: string } | undefined
      if (old?.val === text) return
      put.kv(key, [text, Date.now()])
      if (STATE.includes(key)) told(0)
    },

    songs: () => (q.songs.all() as { data: string }[]).map((r) => JSON.parse(r.data) as Found),
    song: (id: string) => {
      const r = q.song.get(id) as { data: string } | undefined
      return r && (JSON.parse(r.data) as Found)
    },
    putSong: (s: Found) => told(put.song(s.id, [JSON.stringify(s)], [Date.now()])),
    delSong: (id: string) => void q.delSong.run(id),

    files: () => q.files.all() as unknown as FileRow[],
    byPath: (path: string) => row(q.byPath.get(path)),
    byFp: (fp: string) => q.byFp.all(fp) as unknown as FileRow[],
    bySong: (id: string) => q.bySong.all(id) as unknown as FileRow[],
    putFile: (f: Omit<FileRow, 'gone'>) => put.file(f.path, [f.song, f.tier, f.fp, f.size, f.mtime, 0], [f.mine]),
    setGone: (path: string, gone: boolean) => void q.gone.run(gone ? 1 : 0, path),
    move: (from: string, to: string, mtime: number) => void q.move.run(to, mtime, from),
    ignore: (song: string) => void q.ignore.run(song),
    delFile: (path: string) => void q.delFile.run(path),

    providers: () => q.providers.all() as unknown as Provider[],
    secret: (id: string) => (q.secret.get(id) as { secret: Uint8Array | string } | undefined)?.secret,
    putProvider: (p: { id: string; kind: Kind; name: string; model: string; base: string }, secret: Uint8Array | string) => put.provider(p.id, [p.kind, p.name, p.model, p.base, secret], [Date.now()]),
    delProvider: (id: string) => void q.delProvider.run(id),

    lesson: (song: string) => {
      const r = q.lesson.get(song) as { data: string } | undefined
      return r && (JSON.parse(r.data) as Doc)
    },
    putLesson: (song: string, d: Doc, at = Date.now()) => told(put.lesson(song, [JSON.stringify(d), at])),
    /** 同一首歌可能来自不同音源，歌词一样就共用译文，不用重复花钱。 */
    versions: (song: string, sig: string) => (q.versions.all(song, sig) as { id: number; data: string }[]).map((r) => ({ ...JSON.parse(r.data), id: r.id }) as Version),
    addVersion: (song: string, sig: string, v: Omit<Version, 'id'>) => told(Number(q.addVersion.run(song, sig, JSON.stringify(v)).lastInsertRowid)),
    setVersion: ({ id, ...v }: Version) => void told(q.setVersion.run(JSON.stringify(v), id)),
    delVersion: (id: number) => void told(q.delVersion.run(id)),
    note: <T = Note>(key: string) => {
      const r = q.note.get(key) as { data: string } | undefined
      return r && (JSON.parse(r.data) as T)
    },
    notes(keys: string[], cut: number) {
      const out: Record<string, Note> = {}
      for (const k of new Set(keys)) {
        const n = this.note(k)
        if (n) out[k.slice(cut)] = n
      }
      return out
    },
    putNote: (key: string, note: unknown, at = Date.now()) => told(put.note(key, [JSON.stringify(note), at])),

    /* 同步用：整张表读出来，以及“上次同步时的样子” */
    allLessons: () => q.allLessons.all() as { song: string; data: string; at: number }[],
    allVersions: () => q.allVersions.all() as { id: number; song: string; sig: string; data: string }[],
    allNotes: () => q.allNotes.all() as { key: string; data: string; at: number }[],
    versionsOf: (song: string) => q.versionsOf.all(song) as { id: number; song: string; sig: string; data: string }[],
    versionRow: (id: number) => q.versionRow.get(id) as { id: number; song: string; sig: string; data: string } | undefined,
    noteRow: (key: string) => q.noteRow.get(key) as { data: string; at: number } | undefined,
    lessonRow: (song: string) => q.lessonRow.get(song) as { data: string; at: number } | undefined,
    bases: (peer: string) => q.bases.all(peer) as { key: string; hash: string; val: string | null }[],
    setBase: (peer: string, key: string, hash: string | null, val: string | null) => void (hash === null ? q.delBase.run(peer, key) : q.addBase.run(peer, key, hash, val ?? '')),
    dropBase: (peer: string) => void q.dropBase.run(peer),
    /** 同步写进来的一批改动：要么全成，要么全不算，也不再通知。 */
    all<T>(job: () => T): T {
      hush = true
      db.exec('BEGIN')
      try {
        const r = job()
        db.exec('COMMIT')
        return r
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      } finally {
        hush = false
      }
    },
    close: () => db.close(),
  }
}
export type Db = ReturnType<typeof makeDb>
