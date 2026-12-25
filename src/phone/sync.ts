// 手机这边的同步：和配对过的电脑对资料、传歌。都由手机发起，软件开着就自动进行。
import type { Events } from '../core/api'
import { pool } from '../core/sources'
import type { Found, Tier } from '../core/song'
import { readInvite, SPEAKS, type Offer, type SyncState } from '../core/sync'
import type { Db, FileRow } from '../host/db'
import { extOf, MIME } from '../host/files'
import type { Library } from '../host/library'
import { makeRecords, type Far } from '../host/sync'
import { Host, info, now } from './host'
import { carry, phoneFetch } from './http'

interface Pc {
  id: string
  name: string
  hosts: string[]
  port: number
  pin: string
  token: string
  at: number
}
type Hello = { aijc: number; id: string; name: string; hosts: string[] }
interface Deps {
  db: Db
  lib: Library
  emit: <K extends keyof Events>(event: K, data: Events[K]) => void
}

const AWAY = '连不上电脑。请看看电脑上的 AI-SING 是不是开着，手机和电脑是不是连着同一个 Wi-Fi。'
const OLD = '手机和电脑上的版本对不上，请把两边都更新到最新版。'
/** 说给用户听的错误，其余的都当作网络不通。 */
class Told extends Error {}
const chinese = (e: unknown) => (/[\u4e00-\u9fff]/.test((e as Error)?.message ?? '') ? (e as Error).message : '')

export function makeSync({ db, lib, emit }: Deps) {
  const records = makeRecords({ db, lib, emit })
  let pc = db.get<Pc | null>('_pc', null)
  let at = '' // 现在连得上的“地址:端口”，空 = 还没连上
  let busy = false
  let why = ''
  let rev = 0 // 上次对资料时电脑那边的修改号
  let sum = ''
  let offers: Offer[] = []

  const state = (): SyncState => ({ peers: pc ? [{ id: pc.id, name: pc.name, seen: pc.at, online: !!at, queue: 0 }] : [], invite: null, paired: '', busy, why })
  const tell = () => emit('sync', state())
  const save = () => db.set('_pc', pc)

  /* ---------- 和电脑说话 ---------- */
  async function ask<T = unknown>(path: string, json?: unknown, { quiet = 20000, signal }: { quiet?: number; signal?: AbortSignal } = {}): Promise<T> {
    if (!pc) throw new Told('还没有配对电脑。')
    const r = await phoneFetch(`https://${at}${path}`, {
      method: json === undefined ? 'GET' : 'POST', pin: pc.pin, quiet, signal, body: json === undefined ? undefined : JSON.stringify(json),
      headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' },
    })
    if (r.status === 401) {
      forget()
      why = '电脑上已经解除了配对。要继续同步，请重新扫码。'
      tell()
      throw new Told(why)
    }
    if (!r.ok) throw new Error('status ' + r.status)
    return r.json()
  }
  const far: Far = {
    async list() {
      const r = await ask<{ rev: number; list: Record<string, string> }>('/list')
      rev = r.rev
      return r.list
    },
    get: (keys) => (keys.length ? ask('/get', keys) : Promise.resolve({})),
    put: (items) => ask('/put', items),
  }
  /** 几个地址一起试，用最先回答的那个。证书不对的不会有回答。 */
  const first = (list: string[], pin: string) =>
    Promise.any(list.map(async (where) => ({ where, ...((await (await phoneFetch(`https://${where}/`, { pin, quiet: 4000 })).json()) as Hello) })))
  /** 找到电脑现在的地址：先试以前的，再在局域网里喊一声。 */
  async function meet() {
    if (at) return
    const { hosts, port, pin, id } = pc!
    const hit = await first(hosts.map((h) => `${h}:${port}`), pin).catch(async () => {
      const found = (await Host.find({ id, port }).catch(() => null))?.at
      return found ? first([found], pin) : Promise.reject(new Told(AWAY))
    })
    if (!pc) return
    if (hit.aijc !== SPEAKS) throw new Told(OLD)
    at = hit.where
    const [host, p] = at.split(':')
    pc = { ...pc, name: hit.name, port: +p, hosts: [...new Set([host, ...hit.hosts])].slice(0, 8) }
    save()
  }

  /* ---------- 对资料 ---------- */
  async function pass() {
    busy = true
    tell()
    try {
      await meet()
      for (let i = 0; pc && i < 6 && (await records.round(pc.id, far)).again; i++);
      const r = await ask<{ sum: string; list?: Offer[]; queue: string[] }>('/songs?sum=' + sum)
      if (r.list) {
        sum = r.sum
        emit('offers', (offers = r.list))
      }
      if (!pc) return
      pc.at = Date.now()
      why = ''
      save()
      if (r.queue.length) void inbox(r.queue)
    } catch (e) {
      at = ''
      why = e instanceof Told ? e.message : pc ? AWAY : ''
      throw e instanceof Told ? e : new Told(why)
    } finally {
      busy = false
      tell()
    }
  }
  let more = false
  let running: Promise<void> | null = null
  /** 对一遍。正在对的时候又有变化，就接着再对一遍。 */
  function sync(): Promise<void> {
    more = true
    return (running ??= (async () => {
      try {
        while (more && pc) {
          more = false
          await pass()
        }
      } finally {
        running = null
      }
    })())
  }

  /* ---------- 软件开着时一直听着电脑的变化 ---------- */
  let turn = 0
  let halt: AbortController | null = null
  const nap = (ms: number, signal: AbortSignal) => new Promise<void>((ok) => {
    const t = setTimeout(ok, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), ok()))
  })
  async function listen() {
    const mine = ++turn
    halt?.abort()
    const { signal } = (halt = new AbortController())
    let miss = 0
    let fresh = true
    while (mine === turn && pc && !document.hidden) {
      try {
        if (fresh || !at) await sync()
        const r = await ask<{ rev: number }>(`/wait?rev=${rev}`, undefined, { quiet: 40000, signal })
        fresh = r.rev !== rev
        miss = 0
      } catch {
        if (signal.aborted || !pc) return
        if (at) (at = ''), tell()
        await nap([3, 10, 30, 60][Math.min(miss++, 3)] * 1000, signal)
      }
    }
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? halt?.abort() : void listen()))
  let soon: ReturnType<typeof setTimeout> | undefined
  db.onChange(() => {
    if (!pc || !at) return
    clearTimeout(soon)
    soon = setTimeout(() => void sync().catch(() => {}), 1200)
  })

  /* ---------- 传歌 ---------- */
  const jobs = new Map<string, AbortController>()
  /** 一首首传，最多两首同时。进度和失败的原因用下载的那套通知。 */
  async function each(ids: string[], up: boolean, one: (id: string, stop: AbortSignal, tell: (got: number, total: number) => void) => Promise<void>) {
    const list = [...new Set(ids)].filter((id) => !jobs.has(id))
    for (const id of list) {
      jobs.set(id, new AbortController())
      emit('progress', { id, got: 0, total: 0 })
    }
    const done: string[] = [] // 传好的，和再试也没用的
    await pool(list, 2, async (id) => {
      const { signal } = jobs.get(id)!
      const go = async () => {
        signal.throwIfAborted()
        await meet()
        await one(id, signal, (got, total) => emit('progress', { id, got, total }))
      }
      try {
        // 屏幕关过或者换了 Wi-Fi 会断一次，重新找到电脑再传一遍
        await go().catch((e) => (signal.aborted || !pc || chinese(e) ? Promise.reject(e) : ((at = ''), go())))
        done.push(id)
      } catch (e) {
        const known = chinese(e)
        if (signal.aborted || (known && !(e instanceof Told && e.message === AWAY))) done.push(id)
        else at = ''
        emit('failed', { id, up, why: signal.aborted ? '' : known || '网络中断了。' })
      } finally {
        jobs.delete(id)
      }
    })
    return done
  }
  const auth = () => ({ pin: pc!.pin, headers: { authorization: `Bearer ${pc!.token}`, 'content-type': 'application/octet-stream' } })
  const bad = (e: Error & { status?: number }): never => {
    throw e.status === 404 ? new Told('电脑上已经找不到这个文件了。') : e.status ? new Error('status ' + e.status) : e
  }
  const take = (list: { id: string; tier: Tier }[]) => each(list.map((x) => x.id), false, async (id, stop, step) => {
    const files = offers.find((x) => x.id === id)?.files ?? []
    const f = files.find((x) => x.tier === list.find((y) => y.id === id)!.tier) ?? files[0]
    if (!f) throw new Told('电脑上已经找不到这个文件了。')
    if (db.bySong(id).some((x) => x.tier === f.tier && !x.gone)) return void emit('songs', [lib.view(db.song(id)!)])
    if ((await Host.space()).free < f.size + 1e8) throw new Told('手机空间不够，请先清理一些。')
    let s = db.song(id)
    if (!s) {
      s = (await ask<Record<string, Found>>('/get', [`song:${id}`]))[`song:${id}`]
      if (s?.id !== id) throw new Told('电脑上已经没有这首歌了。')
      db.putSong(s)
    }
    try {
      const save = { name: `${lib.fileName(s)}.${f.ext}`, mime: MIME[f.ext] ?? 'audio/mpeg' }
      const path = await carry({ ...auth(), url: `https://${at}/file?${new URLSearchParams({ id, tier: f.tier })}`, quiet: 30000, save }, stop, step).catch(bad)
      await lib.own(id, f.tier, path, f.ext)
    } catch (e) {
      if (!db.bySong(id).length && !lib.used(id) && !lib.marked().has(id)) db.delSong(id) // 没传成，不留一首放不了的歌
      throw e
    }
  })
  /** 手机上这首歌的文件和它的格式。 */
  const mine = (id: string): FileRow | undefined => db.bySong(id).find((f) => !f.gone && now.here(f.path))
  const give = (ids: string[]) => each(ids, true, async (id, stop, step) => {
    const [s, f] = [db.song(id), mine(id)]
    if (!s || !f) throw new Told('手机上找不到这首歌的文件。')
    const ext = extOf((await Host.stat({ path: f.path })).name)
    await ask('/put', [[`song:${id}`, s, null]])
    await carry({ ...auth(), url: `https://${at}/file?${new URLSearchParams({ id, tier: f.tier, ext })}`, method: 'POST', quiet: 60000, upload: f.path }, stop, step).catch(bad)
    emit('failed', { id, why: '' }) // 传完了，收起进度
  })
  /** 电脑上点了“传到手机”的歌。 */
  async function inbox(queue: string[]) {
    const quality = db.get('quality', 'high') as Tier
    const done = await take(queue.map((id) => ({ id, tier: quality })))
    if (done.length) await ask('/got', done).catch(() => {})
  }

  /* ---------- 配对 ---------- */
  function forget() {
    if (pc) db.dropBase(pc.id)
    pc = null
    at = sum = why = ''
    offers = []
    turn++
    halt?.abort()
    for (const j of jobs.values()) j.abort()
    save()
    emit('offers', offers)
    tell()
  }
  async function pair(text: string) {
    const i = readInvite(text)
    if (!i) throw new Told('这不是 AI-SING 的配对码。请扫电脑版“设置 → 手机同步”里显示的二维码。')
    const hit = await first(i.hosts.map((h) => `${h}:${i.port}`), i.pin).catch(() => null)
    if (!hit) throw new Told('连不上电脑。请让手机和电脑连着同一个 Wi-Fi。电脑上如果弹出防火墙提示，请点“允许”，再扫一次。')
    if (hit.aijc !== SPEAKS) throw new Told(OLD)
    let id = db.get('_me', '')
    if (!id) db.set('_me', (id = crypto.randomUUID()))
    const r = await phoneFetch(`https://${hit.where}/pair`, { method: 'POST', pin: i.pin, quiet: 10000, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: i.code, id, name: info.name }) })
    if (!r.ok) throw new Told('配对码已经用过或者过期了。请在电脑上重新显示一个，再扫一次。')
    const { token } = (await r.json()) as { token: string }
    if (pc) forget()
    const [host, port] = hit.where.split(':')
    pc = { id: hit.id, name: hit.name, hosts: [...new Set([host, ...i.hosts, ...hit.hosts])], port: +port, pin: i.pin, token, at: 0 }
    at = hit.where
    db.dropBase(pc.id) // 以前配对过也从头对，不会把那之后删掉的当成对方删的
    save()
    tell()
    void listen()
    return pc.name
  }

  return {
    state, pair, take, give,
    cancel: (id: string) => jobs.get(id)?.abort(),
    async sync() {
      if (!pc) throw new Told('还没有配对电脑。')
      await sync()
      void listen()
    },
    drop() {
      if (pc && at) void ask('/bye', {}).catch(() => {})
      forget()
    },
    start: () => void listen(),
  }
}
