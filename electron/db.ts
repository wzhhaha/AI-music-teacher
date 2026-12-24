import { DatabaseSync } from 'node:sqlite'
import type { Kind, Provider } from '../src/core/ai'
import type { Lesson, Note, Version } from '../src/core/lesson'
import type { Found, Tier } from '../src/core/song'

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
PRAGMA user_version=2;`

type Doc = Pick<Lesson, 'lyrics' | 'fixes' | 'now'>

export function openDb(file: string) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;')
  db.exec(SCHEMA)
  const q = {
    kvAll: db.prepare('SELECT key, val FROM kv'),
    kvGet: db.prepare('SELECT val FROM kv WHERE key=?'),
    kvSet: db.prepare('INSERT INTO kv VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET val=excluded.val, at=excluded.at'),
    songs: db.prepare('SELECT data FROM songs ORDER BY added DESC, rowid DESC'),
    song: db.prepare('SELECT data FROM songs WHERE id=?'),
    putSong: db.prepare('INSERT INTO songs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data'),
    delSong: db.prepare('DELETE FROM songs WHERE id=?'),
    files: db.prepare('SELECT * FROM files'),
    byPath: db.prepare('SELECT * FROM files WHERE path=?'),
    byFp: db.prepare("SELECT * FROM files WHERE fp=? AND song<>''"),
    bySong: db.prepare('SELECT * FROM files WHERE song=?'),
    putFile: db.prepare(`INSERT INTO files(path,song,tier,fp,size,mtime,mine,gone) VALUES(?,?,?,?,?,?,?,0)
      ON CONFLICT(path) DO UPDATE SET song=excluded.song, tier=excluded.tier, fp=excluded.fp, size=excluded.size, mtime=excluded.mtime, gone=0`),
    gone: db.prepare('UPDATE files SET gone=? WHERE path=?'),
    move: db.prepare('UPDATE files SET path=?, mtime=?, gone=0 WHERE path=?'),
    ignore: db.prepare("UPDATE files SET song='' WHERE song=?"),
    delFile: db.prepare('DELETE FROM files WHERE path=?'),
    providers: db.prepare('SELECT id, kind, name, model, base FROM providers ORDER BY added'),
    secret: db.prepare('SELECT secret FROM providers WHERE id=?'),
    putProvider: db.prepare(`INSERT INTO providers VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, name=excluded.name, model=excluded.model, base=excluded.base, secret=excluded.secret`),
    delProvider: db.prepare('DELETE FROM providers WHERE id=?'),
    lesson: db.prepare('SELECT data FROM lessons WHERE song=?'),
    putLesson: db.prepare('INSERT INTO lessons VALUES(?,?,?) ON CONFLICT(song) DO UPDATE SET data=excluded.data, at=excluded.at'),
    versions: db.prepare('SELECT id, data FROM versions WHERE song=? OR sig=? ORDER BY id DESC'),
    addVersion: db.prepare('INSERT INTO versions(song, sig, data) VALUES(?,?,?)'),
    setVersion: db.prepare('UPDATE versions SET data=? WHERE id=?'),
    delVersion: db.prepare('DELETE FROM versions WHERE id=?'),
    note: db.prepare('SELECT data FROM notes WHERE key=?'),
    putNote: db.prepare('INSERT INTO notes VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, at=excluded.at'),
  }
  const row = (x: unknown) => x as FileRow | undefined
  return {
    state: () => Object.fromEntries((q.kvAll.all() as { key: string; val: string }[]).map((r) => [r.key, JSON.parse(r.val)])) as Record<string, unknown>,
    get: <T>(key: string, or: T): T => {
      const r = q.kvGet.get(key) as { val: string } | undefined
      return r ? JSON.parse(r.val) : or
    },
    set: (key: string, val: unknown) => void q.kvSet.run(key, JSON.stringify(val ?? null), Date.now()),

    songs: () => (q.songs.all() as { data: string }[]).map((r) => JSON.parse(r.data) as Found),
    song: (id: string) => {
      const r = q.song.get(id) as { data: string } | undefined
      return r && (JSON.parse(r.data) as Found)
    },
    putSong: (s: Found) => void q.putSong.run(s.id, JSON.stringify(s), Date.now()),
    delSong: (id: string) => void q.delSong.run(id),

    files: () => q.files.all() as unknown as FileRow[],
    byPath: (path: string) => row(q.byPath.get(path)),
    byFp: (fp: string) => q.byFp.all(fp) as unknown as FileRow[],
    bySong: (id: string) => q.bySong.all(id) as unknown as FileRow[],
    putFile: (f: Omit<FileRow, 'gone'>) => void q.putFile.run(f.path, f.song, f.tier, f.fp, f.size, f.mtime, f.mine),
    setGone: (path: string, gone: boolean) => void q.gone.run(gone ? 1 : 0, path),
    move: (from: string, to: string, mtime: number) => void q.move.run(to, mtime, from),
    ignore: (song: string) => void q.ignore.run(song),
    delFile: (path: string) => void q.delFile.run(path),

    providers: () => q.providers.all() as unknown as Provider[],
    secret: (id: string) => (q.secret.get(id) as { secret: Uint8Array } | undefined)?.secret,
    putProvider: (p: { id: string; kind: Kind; name: string; model: string; base: string }, secret: Uint8Array) => void q.putProvider.run(p.id, p.kind, p.name, p.model, p.base, secret, Date.now()),
    delProvider: (id: string) => void q.delProvider.run(id),

    lesson: (song: string) => {
      const r = q.lesson.get(song) as { data: string } | undefined
      return r && (JSON.parse(r.data) as Doc)
    },
    putLesson: (song: string, d: Doc) => void q.putLesson.run(song, JSON.stringify(d), Date.now()),
    /** 同一首歌可能来自不同音源，歌词一样就共用译文，不用重复花钱。 */
    versions: (song: string, sig: string) => (q.versions.all(song, sig) as { id: number; data: string }[]).map((r) => ({ ...JSON.parse(r.data), id: r.id }) as Version),
    addVersion: (song: string, sig: string, v: Omit<Version, 'id'>) => Number(q.addVersion.run(song, sig, JSON.stringify(v)).lastInsertRowid),
    setVersion: ({ id, ...v }: Version) => void q.setVersion.run(JSON.stringify(v), id),
    delVersion: (id: number) => void q.delVersion.run(id),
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
    putNote: (key: string, note: unknown) => void q.putNote.run(key, JSON.stringify(note), Date.now()),
    close: () => db.close(),
  }
}
export type Db = ReturnType<typeof openDb>
