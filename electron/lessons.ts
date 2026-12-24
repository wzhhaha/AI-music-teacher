// 歌词、译文和讲解的保存与获取。网络请求和文件读取都在主程序里完成。
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import type { Provider } from '../src/core/ai'
import type { Calls, Events } from '../src/core/api'
import { explainLine, freeText, translateAi, translateFree, type Lesson, type Meta } from '../src/core/lesson'
import { good, hitOf, langOf, parseLyrics, rawToLyrics, searchLyrics, type Lyrics, type LyricFrom, type Raw } from '../src/core/lyrics'
import type { Json } from '../src/core/sources'
import type { Lang } from '../src/core/words'
import type { Db } from './db'
import { decodeText, tagLyrics } from './files'

interface Deps {
  db: Db
  json: Json
  fetch: typeof fetch
  emit: <K extends keyof Events>(event: K, data: Events[K]) => void
  provider: (id: string) => Promise<{ p: Provider; key: string }>
  pick: () => Promise<string | null>
}
type Part = 'lesson' | 'lyricHits' | 'useHit' | 'pickLyrics' | 'saveLesson' | 'translate' | 'saveVersion' | 'dropVersion' | 'explain' | 'meaning'

const sigOf = (l: Lyrics) => createHash('sha1').update(l.lines.map((x) => x.text).join('\n')).digest('hex')
export function fromText(text: string, from: LyricFrom, note: string): Lyrics | null {
  const { lines, zh } = parseLyrics(text)
  return lines.length ? { from, note, lines, offset: 0, ...langOf(lines), ...(zh && { zh }) } : null
}

export function makeLessons({ db, json, fetch, emit, provider, pick }: Deps): Pick<Calls, Part> {
  const raws = new Map<number, Raw>() // 刚搜到的歌词，用户挑中后直接用
  const going = new Map<string, Promise<Lesson>>()

  function read(id: string): Lesson | null {
    const doc = db.lesson(id)
    if (!doc) return null
    const { lyrics } = doc
    return {
      ...doc,
      versions: lyrics ? db.versions(id, sigOf(lyrics)) : [],
      notes: lyrics ? db.notes(lyrics.lines.map((l) => `${lyrics.lang}|${l.text}`), lyrics.lang.length + 1) : {},
    }
  }
  /** 换上一份歌词。原来的译文和读音修正按原句保存，句子没变的都还在。 */
  function put(id: string, lyrics: Lyrics | null): Lesson {
    const old = db.lesson(id)
    db.putLesson(id, { lyrics, fixes: old?.fixes ?? {}, now: 0 })
    if (lyrics) {
      const sig = sigOf(lyrics)
      if (lyrics.zh && !db.versions(id, sig).some((v) => v.kind === 'file')) db.addVersion(id, sig, { kind: 'file', by: '歌词自带译文', model: '', at: Date.now(), zh: lyrics.zh })
      const list = db.versions(id, sig)
      const now = list.some((v) => v.id === old?.now) ? old!.now : (list[0]?.id ?? 0)
      db.putLesson(id, { lyrics, fixes: old?.fixes ?? {}, now })
    }
    return read(id)!
  }

  async function match(m: Meta): Promise<Lyrics | null> {
    // 先看歌曲文件旁边有没有同名的 .lrc，再看文件里有没有写入歌词
    let spare: Lyrics | null = null
    for (const f of db.bySong(m.id)) {
      if (!existsSync(f.path)) continue
      const side = f.path.replace(/\.[^.\\/]+$/, '.lrc')
      const own = existsSync(side) ? fromText(decodeText(await readFile(side)), 'file', '歌曲旁边的 LRC 文件') : null
      if (own) return own
      const tag = fromText(await tagLyrics(f.path).catch(() => ''), 'tag', '歌曲文件里的歌词')
      if (tag?.lines[0].t !== null && tag) return tag
      spare ??= tag
    }
    const hits = await searchLyrics(json, m)
    for (const h of hits) raws.set(h.raw.id, h.raw)
    const best = hits.find(good)
    return (best && rawToLyrics(best.raw, m)) || spare
  }

  return {
    async lesson(m) {
      const saved = read(m.id)
      if (saved) return saved
      // 播放和学唱页可能同时来要，只查一次
      const run = going.get(m.id) ?? (async () => {
        const found = await match(m)
        return found ? put(m.id, found) : { lyrics: null, fixes: {}, now: 0, versions: [], notes: {} }
      })()
      going.set(m.id, run)
      return run.finally(() => going.delete(m.id))
    },
    async lyricHits(m, q) {
      const hits = await searchLyrics(json, m, q?.trim() || undefined)
      for (const h of hits) raws.set(h.raw.id, h.raw)
      return hits.slice(0, 30).map((h) => hitOf(h.raw, h.fit))
    },
    async useHit(id, hit) {
      const raw = raws.get(hit)
      const lyrics = raw && rawToLyrics(raw)
      if (!lyrics) throw new Error('这份歌词打不开，请换一份。')
      return put(id, lyrics)
    },
    async pickLyrics(id) {
      const path = await pick()
      if (!path) return null
      const lyrics = fromText(decodeText(await readFile(path)), 'file', path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1))
      if (!lyrics) throw new Error('这个文件里没有找到歌词。')
      return put(id, lyrics)
    },
    async saveLesson(id, { lyrics, fixes, now }) {
      const old = db.lesson(id)
      if (lyrics !== undefined) put(id, lyrics)
      const cur = db.lesson(id) ?? { lyrics: null, fixes: old?.fixes ?? {}, now: 0 }
      db.putLesson(id, { ...cur, ...(fixes && { fixes }), ...(now !== undefined && { now }) })
      return read(id)!
    },

    async translate(m, by, rows) {
      const doc = db.lesson(m.id)
      if (!doc?.lyrics) throw new Error('这首歌还没有歌词。')
      const { lyrics } = doc
      const step = (done: number) => emit('translating', { id: m.id, done, total: rows.length })
      step(0)
      const at = Date.now()
      if (by === 'free') {
        const zh = await translateFree(json, lyrics.lang, rows.map((r) => r.text), step)
        doc.now = db.addVersion(m.id, sigOf(lyrics), { kind: 'free', by: '免费机器翻译', model: 'MyMemory', at, zh })
      } else {
        const { p, key } = await provider(by)
        const r = await translateAi(p, key, m, lyrics.lang, rows, fetch, AbortSignal.timeout(300000), step)
        doc.now = db.addVersion(m.id, sigOf(lyrics), { kind: 'ai', by: p.name, model: p.model, at, zh: r.zh })
        merge(doc.fixes, r.fixes)
      }
      // 翻译要等一会儿，期间用户可能调过时间轴，所以重新取一次再改
      const cur = db.lesson(m.id) ?? doc
      db.putLesson(m.id, { ...cur, fixes: merge(cur.fixes, doc.fixes), now: doc.now })
      return read(m.id)!
    },
    async saveVersion(v) {
      db.setVersion(v)
    },
    async dropVersion(id, version) {
      db.delVersion(version)
      const l = read(id)!
      if (l.now === version) db.putLesson(id, { lyrics: l.lyrics, fixes: l.fixes, now: l.versions[0]?.id ?? 0 })
      return read(id)!
    },

    async explain(m, lang, text, words, by) {
      const { p, key } = await provider(by)
      const { note, fixes } = await explainLine(p, key, m, lang, text, words, fetch, AbortSignal.timeout(120000))
      db.putNote(`${lang}|${text}`, note)
      const doc = db.lesson(m.id)
      if (doc && fixes.length) db.putLesson(m.id, { ...doc, fixes: merge(doc.fixes, { [text]: fixes }) })
      return read(m.id) ?? { lyrics: null, fixes: {}, now: 0, versions: [], notes: { [text]: note } }
    },
    async meaning(lang: Lang, word: string) {
      const key = `=${lang}|${word}`
      const saved = db.note<string>(key)
      if (saved) return saved
      const m = await freeText(json, word, lang)
      db.putNote(key, m)
      return m
    },
  }
}

/** 合并 AI 指出的读音错误。用户自己改过的词不动。 */
function merge(old: Lesson['fixes'], more: Lesson['fixes']) {
  for (const [text, list] of Object.entries(more)) {
    const keep = (old[text] ?? []).filter((f) => f.by === 'me' || !list.some((x) => x.t === f.t))
    old[text] = [...keep, ...list.filter((x) => !keep.some((f) => f.t === x.t))]
  }
  return old
}
