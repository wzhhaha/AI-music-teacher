// 电脑和手机之间怎么合并。三方合并：各自和“上次同步时的样子”比，才分得清是一边新加的，还是另一边删掉的。
import type { Tier } from './song'
import type { Lang } from './words'

export interface Folder {
  id: string
  name: string
  tracks: string[]
}
export interface Vocab {
  key: string
  t: string
  r: string
  m: string
  lang: Lang
  trackId: string
  line: number
  level: number // 0 新词 → 3 已记住
}
/** 一句的跟唱成绩。按原句保存，换歌词版本也还在。 */
export interface Score {
  best: number
  last: number
  n: number
}
export interface Slip {
  n: number // 错过几次
  id: string // 最近一次错在哪首歌的哪一句
  text: string
}

type Map3 = Record<string, any>

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** 只有一边改过就用那一边；两边都改了交给 both。 */
function pick<T>(base: T | undefined, mine: T, theirs: T, both: (b: T | undefined, m: T, t: T) => T): T {
  if (same(mine, theirs) || same(theirs, base)) return mine
  if (same(mine, base)) return theirs
  return both(base, mine, theirs)
}
/** 列表：两边新加的都留下，任何一边删掉的都删掉。mine 的顺序优先，对方新加的放前面。 */
export function lists(base: string[] | undefined, mine: string[], theirs: string[]): string[] {
  const b = new Set(base)
  const keep = mine.filter((x) => theirs.includes(x) || !b.has(x))
  return [...theirs.filter((x) => !b.has(x) && !mine.includes(x)), ...keep]
}
/** 一组“名字 → 内容”。一边删掉、另一边没改过，才算删掉。 */
export function maps<T>(base: Record<string, T> | undefined, mine: Record<string, T>, theirs: Record<string, T>, both: (b: T | undefined, m: T, t: T) => T): Record<string, T> {
  const out: Record<string, T> = {}
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const b = base?.[k]
    if (k in mine && k in theirs) out[k] = pick(b, mine[k], theirs[k], both)
    else {
      const left = k in mine ? mine[k] : theirs[k]
      if (b === undefined || !same(left, b)) out[k] = left
    }
  }
  return out
}
const first = <T>(_: T | undefined, m: T) => m
const byId = <T>(list: T[] | undefined, id: (x: T) => string) => Object.fromEntries((list ?? []).map((x) => [id(x), x])) as Record<string, T>
const rows = <T>(base: T[] | undefined, mine: T[], theirs: T[], id: (x: T) => string, both: (b: T | undefined, m: T, t: T) => T) => {
  const all = maps(byId(base, id), byId(mine, id), byId(theirs, id), both)
  const order = lists(undefined, mine.map(id), theirs.map(id))
  return order.filter((k) => k in all).map((k) => all[k])
}

/** 要同步的内容，和两边都改过时怎么合。没列出来的（主题、字号、下载位置、AI 接口、麦克风等）各用各的。 */
const RULES: Record<string, { empty: () => any; both: (b: any, m: any, t: any) => any }> = {
  liked: { empty: () => [], both: lists },
  folders: {
    empty: () => [],
    both: (b: Folder[], m: Folder[], t: Folder[]) =>
      rows(b, m, t, (f) => f.id, (o, x, y) => ({ id: x.id, name: pick(o?.name, x.name, y.name, first), tracks: lists(o?.tracks, x.tracks, y.tracks) })),
  },
  vocab: { empty: () => [], both: (b: Vocab[], m: Vocab[], t: Vocab[]) => rows(b, m, t, (v) => v.key, (_, x, y) => (y.level > x.level ? y : x)) },
  learned: { empty: () => ({}), both: (b: Map3, m: Map3, t: Map3) => maps<number[]>(b, m, t, (o, x, y) => lists(o?.map(String), x.map(String), y.map(String)).map(Number).sort((p, q) => p - q)) },
  takes: {
    empty: () => ({}),
    both: (b: Map3, m: Map3, t: Map3) =>
      maps<Record<string, Score>>(b, m, t, (o, x, y) => maps(o, x, y, (p, q, r) => ({ best: Math.max(q.best, r.best), last: q.last, n: q.n + r.n - (p?.n ?? 0) }))),
  },
  often: { empty: () => ({}), both: (b: Map3, m: Map3, t: Map3) => maps<Slip>(b, m, t, (o, x, y) => ({ ...x, n: x.n + y.n - (o?.n ?? 0) })) },
  keys: { empty: () => ({}), both: (b: Map3, m: Map3, t: Map3) => maps(b, m, t, first) },
  sung: { empty: () => ({}), both: (b: Map3, m: Map3, t: Map3) => maps(b, m, t, first) },
  melody: { empty: () => ({}), both: (b: Map3, m: Map3, t: Map3) => maps(b, m, t, first) },
  range: { empty: () => null, both: (_: unknown, m: unknown) => m },
}
export const STATE = Object.keys(RULES)
export const merge = (key: string, base: any, mine: any, theirs: any) => {
  const { empty, both } = RULES[key]
  return pick(base ?? empty(), mine ?? empty(), theirs ?? empty(), both)
}

/** 53 位的短指纹，只用来看内容有没有变。 */
export function hash(s: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/* ---------- 配对码 ---------- */
export interface Invite {
  hosts: string[] // 电脑在各个网络里的地址
  port: number
  pin: string // 电脑证书的指纹，手机只认这一张，别人冒充不了
  code: string // 只能用一次，5 分钟后作废
  name: string
}
export const inviteUrl = (i: Invite) => `aijc://pair?${new URLSearchParams({ h: i.hosts.join(','), p: String(i.port), f: i.pin, c: i.code, n: i.name })}`
export function readInvite(text: string): Invite | null {
  try {
    const u = new URL(text.trim())
    const q = u.searchParams
    const i = { hosts: (q.get('h') ?? '').split(',').filter((h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h)), port: Number(q.get('p')), pin: q.get('f') ?? '', code: q.get('c') ?? '', name: (q.get('n') ?? '').slice(0, 40) || '电脑' }
    return u.protocol === 'aijc:' && i.hosts.length && i.port > 0 && i.port < 65536 && /^[0-9a-f]{64}$/.test(i.pin) && i.code ? i : null
  } catch {
    return null
  }
}
/** 两边的写法对不上时不能同步，要先都更新到最新版。 */
export const SPEAKS = 1

/** 电脑上有文件的一首歌。 */
export interface Offer {
  id: string
  title: string
  artist: string
  dur?: number
  files: { tier: Tier; ext: string; size: number }[]
}
/** 配对过的另一台设备。电脑上可以有好几部手机，手机上只有一台电脑。 */
export interface Peer {
  id: string
  name: string
  seen: number // 上次同步的时间
  online: boolean
  queue: number // 电脑上：还有几首歌等着传过去
}
export interface SyncState {
  peers: Peer[]
  invite: { url: string; until: number } | null // 电脑上正在显示的配对码
  paired: string // 电脑上：刚才那个配对码是哪部手机用掉的
  busy: boolean
  why: string // 连不上的原因
}
