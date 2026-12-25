// 同步时交换的一条条记录：从数据库读出来、算指纹、合并、写回去。电脑和手机是同一份代码，由手机发起。
// 记录的名字：kv:收藏等 / song:歌 / ver:歌|译文版本 / note:讲解 / lesson:歌（歌词、读音修正、正在看的版本）
import type { Events } from '../core/api'
import type { Lesson, Version } from '../core/lesson'
import type { Found } from '../core/song'
import { hash, merge, STATE } from '../core/sync'
import type { Db } from './db'
import type { Library } from './library'

type Val = any
type Doc = Pick<Lesson, 'lyrics' | 'fixes'> & { now: string; at: number }
type Ver = { song: string; sig: string; v: Omit<Version, 'id'> }
export type Item = [key: string, val: Val, was: string | null]
/** 另一台设备能做的三件事。 */
export interface Far {
  list(): Promise<Record<string, string>>
  get(keys: string[]): Promise<Record<string, Val>>
  /** 返回没有写进去的：在这之间对方又改过了。 */
  put(items: Item[]): Promise<string[]>
}

const ORDER = ['song', 'ver', 'note', 'lesson', 'kv'] // 歌词里记着正在看哪个译文，所以译文要先写
const kindOf = (key: string) => key.slice(0, key.indexOf(':'))
const idOf = (key: string) => key.slice(key.indexOf(':') + 1)
const inOrder = <T>(list: T[], key: (x: T) => string) => list.sort((a, b) => ORDER.indexOf(kindOf(key(a))) - ORDER.indexOf(kindOf(key(b))))

/** 指纹只看内容，不看修改时间。 */
function print(key: string, val: Val): string {
  switch (kindOf(key)) {
    case 'song': return '1' // 歌曲信息只看有没有
    case 'lesson': return hash(JSON.stringify([val.lyrics, val.fixes, val.now]))
    case 'ver': return hash(JSON.stringify(val.v))
    case 'note': return hash(JSON.stringify(val.d))
    default: return hash(JSON.stringify(val))
  }
}
/** 两边数据库里同一个译文的编号不一样，换成由内容决定的名字。歌词自带的译文每份歌词只有一个。 */
const verKey = (song: string, sig: string, v: Omit<Version, 'id'>) => `ver:${song}|${hash([sig, v.kind, ...(v.kind === 'file' ? [] : [v.by, v.model, v.at])].join('\n'))}`

/** 两边都改过时怎么合。收藏、进度这些有各自的规则，见 core/sync。 */
export function blend(key: string, base: Val, mine: Val, theirs: Val): Val {
  const kind = kindOf(key)
  if (kind === 'kv') return merge(idOf(key), base, mine, theirs)
  if (!mine || !theirs) return mine ?? theirs
  if (kind === 'ver') {
    const edited = (x: Ver) => new Set(x.v.mine)
    const [m, t] = [edited(mine), edited(theirs)]
    const zh: Record<string, string> = { ...theirs.v.zh, ...mine.v.zh }
    for (const s of t) if (!m.has(s)) zh[s] = theirs.v.zh[s] // 用户亲手改过的句子优先
    const all = [...new Set([...m, ...t])]
    return { ...mine, v: { ...mine.v, zh, ...(all.length && { mine: all }) } }
  }
  const [a, b] = mine.at >= theirs.at ? [mine, theirs] : [theirs, mine] // 新的在前
  if (kind !== 'lesson') return a
  const fixes: Doc['fixes'] = { ...b.fixes }
  for (const [text, list] of Object.entries((a as Doc).fixes)) {
    const old = ((b as Doc).fixes[text] ?? []).filter((x) => !list.some((y) => y.t === x.t && (y.by === 'me' || x.by !== 'me')))
    fixes[text] = [...list.filter((y) => !old.some((x) => x.t === y.t)), ...old]
  }
  return { lyrics: a.lyrics, fixes, now: a.now || b.now, at: a.at } satisfies Doc
}

interface Deps {
  db: Db
  lib: Pick<Library, 'view' | 'marked'>
  emit: <K extends keyof Events>(event: K, data: Events[K]) => void
}
/** 让一让，给界面画几帧。 */
const rest = () => new Promise((ok) => setTimeout(ok))
/** 一次发 100 条：不会让界面停住，断线后也只差最后一批。 */
const parts = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / 100) }, (_, i) => list.slice(i * 100, i * 100 + 100))

export function makeRecords({ db, lib, emit }: Deps) {
  const verOf = (r: { song: string; sig: string; data: string }): [string, Ver] => {
    const v = JSON.parse(r.data) as Ver['v']
    return [verKey(r.song, r.sig, v), { song: r.song, sig: r.sig, v }]
  }
  /** 所有记录的指纹。歌多时要一会儿，所以分几步做，中间让一让界面。 */
  async function list(): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    for (const k of STATE) {
      const v = db.get<Val>(k, undefined)
      if (v !== undefined) out['kv:' + k] = print('kv:' + k, v)
    }
    for (const id of lib.marked()) if (db.song(id)) out['song:' + id] = '1' // 不然对方只看到一个编号
    const names = new Map<number, string>()
    for (const some of parts(db.allVersions())) {
      for (const r of some) {
        const [key, val] = verOf(r)
        names.set(r.id, key)
        out[key] ??= print(key, val)
      }
      await rest()
    }
    for (const some of parts(db.allLessons())) {
      for (const r of some) {
        const d = JSON.parse(r.data)
        out['lesson:' + r.song] = print('lesson:', { ...d, now: names.get(d.now) ?? '' })
      }
      await rest()
    }
    for (const r of db.allNotes()) out['note:' + r.key] = hash(r.data)
    return out
  }

  const findVer = (key: string) => db.versionsOf(idOf(key).slice(0, idOf(key).lastIndexOf('|'))).find((r) => verOf(r)[0] === key)
  /** 读一条。没有就是 undefined。 */
  function get(key: string): Val {
    const id = idOf(key)
    switch (kindOf(key)) {
      case 'kv': return STATE.includes(id) ? db.get<Val>(id, undefined) : undefined
      case 'song': return db.song(id)
      case 'ver': {
        const r = findVer(key)
        return r && verOf(r)[1]
      }
      case 'note': {
        const r = db.noteRow(id)
        return r && { d: JSON.parse(r.data), at: r.at }
      }
      case 'lesson': {
        const r = db.lessonRow(id)
        if (!r) return
        const d = JSON.parse(r.data)
        // 正在看的译文可能是另一首歌词相同的歌的
        const v = d.now && db.versionRow(d.now)
        return { lyrics: d.lyrics, fixes: d.fixes, now: v ? verOf(v)[0] : '', at: r.at } satisfies Doc
      }
    }
  }
  const at = (key: string) => {
    const v = get(key)
    return v === undefined ? null : print(key, v)
  }

  /** 写一批，返回没写的。was 是对方看到的旧指纹，对不上说明这边刚改过。 */
  function put(items: Item[]): string[] {
    const stale: string[] = []
    const kv: Events['merged'] = []
    const songs = new Set<string>()
    const lessons = new Set<string>()
    db.all(() => {
      for (const [key, val, was] of inOrder([...items], (x) => x[0])) {
        const [kind, id] = [kindOf(key), idOf(key)]
        if (kind === 'song') {
          if (val?.id === id && !db.song(id)) (db.putSong(val as Found), songs.add(id))
          continue
        }
        if (at(key) !== was) {
          stale.push(key)
          continue
        }
        if (kind === 'kv' && STATE.includes(id)) {
          kv.push({ key: id, was: db.get<Val>(id, undefined), val })
          db.set(id, val)
        } else if (kind === 'ver') {
          const old = findVer(key)
          if (val === null) old && db.delVersion(old.id)
          else if (old) db.setVersion({ ...(val as Ver).v, id: old.id })
          else db.addVersion(val.song, val.sig, val.v)
          lessons.add(id.slice(0, id.lastIndexOf('|')))
        } else if (kind === 'note') {
          db.putNote(id, val.d, val.at)
          lessons.add('*')
        } else if (kind === 'lesson') {
          const { lyrics, fixes, now } = val as Doc
          const v = now ? findVer(now)?.id : 0
          if (v === undefined) {
            stale.push(key) // 正在看的译文还没到，下一遍再写
            continue
          }
          db.putLesson(id, { lyrics, fixes, now: v }, val.at)
          lessons.add(id)
        }
      }
    })
    if (songs.size) emit('songs', [...songs].map((id) => lib.view(db.song(id)!)))
    if (kv.length) emit('merged', kv)
    if (lessons.size) emit('lessons', [...lessons])
    return stale
  }

  /** 和另一台设备对一遍。返回两边各改了多少条；对方中途又有改动时 again 为真，要再对一遍。 */
  async function round(peer: string, far: Far) {
    const [there, here] = await Promise.all([far.list(), list()])
    const base = new Map(db.bases(peer).map((b) => [b.key, b]))
    /** 记下两边都有了的样子，下次才分得清是谁改的。 */
    const agree = (key: string, val: Val) => kindOf(key) !== 'song' && db.setBase(peer, key, val === null ? null : print(key, val), kindOf(key) === 'kv' ? JSON.stringify(val) : null)
    const pull: string[] = []
    const both = new Set<string>()
    const out: Item[] = []
    const same: string[] = []
    for (const key of new Set([...Object.keys(there), ...Object.keys(here)])) {
      const [h, t, b] = [here[key] ?? null, there[key] ?? null, base.get(key)?.hash ?? null]
      const kind = kindOf(key)
      if (h === t) b !== h && kind !== 'song' && same.push(key)
      else if (kind !== 'ver' && (!h || !t)) h ? out.push([key, get(key), null]) : pull.push(key) // 只有译文版本能删，别的缺了就补上
      else if (t === b) out.push([key, h ? get(key) : null, t])
      else if (h === b) pull.push(key)
      else both.add(key)
    }
    let [got, sent, again] = [0, 0, false]
    // 先把对方的改动合进来，记下合的是对方哪个样子，再把合好的发过去。中途断线后重来，同一次改动不会算两遍
    for (const keys of parts(inOrder([...pull, ...both], (k) => k))) {
      const vals = await far.get(keys.filter((k) => there[k]))
      const mine = keys.map((key): Item => {
        const theirs = vals[key] ?? null
        const old = base.get(key)?.val
        return [key, both.has(key) ? blend(key, old ? JSON.parse(old) : undefined, get(key), theirs) : theirs, here[key] ?? null]
      })
      const missed = new Set(put(mine))
      db.all(() => {
        for (const [key, val] of mine) {
          if (missed.has(key)) again = true
          else {
            got++
            agree(key, vals[key] ?? null)
            if (both.has(key)) out.push([key, val, there[key] ?? null])
          }
        }
      })
    }
    for (const items of parts(inOrder(out, (x) => x[0]))) {
      const refused = new Set(await far.put(items))
      db.all(() => {
        for (const [key, val] of items) refused.has(key) ? (again = true) : (sent++, agree(key, val))
      })
    }
    db.all(() => {
      for (const key of same) {
        const val = get(key)
        if (val !== undefined && print(key, val) === here[key]) agree(key, val)
      }
    })
    return { got, sent, again }
  }

  return { list, get, put, round }
}
export type Records = ReturnType<typeof makeRecords>
