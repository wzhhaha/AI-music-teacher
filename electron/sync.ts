// 同步服务器：给手机配对、对资料、传歌。只有配对过的手机能用；没配对过、也不在配对时不打开。
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createSocket, type Socket } from 'node:dgram'
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer, type Server } from 'node:https'
import { hostname, networkInterfaces } from 'node:os'
import { pipeline } from 'node:stream/promises'
import type { Events } from '../src/core/api'
import type { Tier } from '../src/core/song'
import { hash, inviteUrl, SPEAKS, type Offer, type SyncState } from '../src/core/sync'
import type { Db } from '../src/host/db'
import { extOf, MIME } from '../src/host/files'
import type { Library } from '../src/host/library'
import type { Records } from '../src/host/sync'
import { makeCert } from './cert'
import { store } from './disk'

const PORT = 47210
const AWAY = 40000 // 这么久没有消息，就当手机离开了
const TIERS: Tier[] = ['flac', 'high', 'std', 'prev']

interface Phone {
  id: string
  name: string
  hash: string // 只存令牌的指纹
  at: number
  queue: string[] // 等着传过去的歌
}
interface Saved {
  id: string
  key: string // 加密过的私钥
  cert: string
  pin: string
  port: number
  phones: Phone[]
}
interface Deps {
  db: Db
  lib: Library
  records: Records
  emit: <K extends keyof Events>(event: K, data: Events[K]) => void
  /** 手机传来的歌存在哪里。 */
  dir: () => string
  seal: (text: string) => Promise<string>
  unseal: (secret: string) => Promise<string>
  /** 只在测试时用：只在本机上听，不会弹出防火墙提示。 */
  only?: { bind: string; host: string }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
/** 这台电脑在各个网络里的地址，家里 Wi-Fi 常见的排前面。 */
const addresses = () => {
  const all = Object.values(networkInterfaces()).flatMap((list) => list ?? [])
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2)
  return all.filter((a) => a.family === 'IPv4' && !a.internal && !/^(169\.254|198\.1[89])\./.test(a.address)).map((a) => a.address).sort((a, b) => rank(a) - rank(b)).slice(0, 6)
}
async function bodyOf<T>(q: IncomingMessage, most = 6.4e7): Promise<T> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of q) {
    if ((size += part.length) > most) throw new Error('too big')
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString())
}

export function makeSync({ db, lib, records, emit, dir, seal, unseal, only }: Deps) {
  const name = hostname()
  let me = db.get<Saved | null>('_sync', null)
  let server: Server | null = null
  let udp: Socket | null = null
  let port = 0
  let why = ''
  let code: { text: string; tries: number; until: number } | null = null
  let paired = ''
  let expire: ReturnType<typeof setTimeout> | undefined

  const phones = () => me?.phones ?? []
  const save = () => db.set('_sync', me)
  const invite = () => ({ url: inviteUrl({ hosts: only ? [only.host] : addresses(), port, pin: me!.pin, code: code!.text, name }), until: code!.until })
  const state = (): SyncState => ({
    peers: phones().map((p) => ({ id: p.id, name: p.name, seen: seen.get(p.id) ?? p.at, online: live.has(p.id), queue: p.queue.length })),
    invite: code && server ? invite() : null, paired, busy: false, why,
  })
  const tell = () => emit('sync', state())

  /* ---------- 手机在不在 ---------- */
  const seen = new Map<string, number>()
  const live = new Map<string, ReturnType<typeof setTimeout>>()
  function saw(p: Phone) {
    const fresh = !live.has(p.id)
    clearTimeout(live.get(p.id))
    seen.set(p.id, Date.now())
    live.set(p.id, setTimeout(() => left(p.id), AWAY))
    if (fresh) tell()
  }
  function left(id: string) {
    clearTimeout(live.get(id))
    live.delete(id)
    const p = phones().find((x) => x.id === id)
    if (p) (p.at = seen.get(id) ?? p.at), save()
    tell()
  }

  /* ---------- 有变化时告诉等着的手机 ---------- */
  let rev = Date.now()
  let quiet: ReturnType<typeof setTimeout> | undefined
  const waiting = new Set<() => void>()
  function bump() {
    if (!server) return
    rev++
    clearTimeout(quiet) // 连着的改动等停下来再一起说
    quiet = setTimeout(() => {
      quiet = undefined
      for (const go of [...waiting]) go()
    }, 500)
  }
  db.onChange(bump)
  /** 等到有变化，或者 25 秒。 */
  const change = (from: number, r: ServerResponse) => new Promise<void>((ok) => {
    if (from !== rev && !quiet) return ok()
    const done = () => (clearTimeout(timer), waiting.delete(done), ok())
    const timer = setTimeout(done, 25000)
    waiting.add(done)
    r.once('close', done)
  })

  /* ---------- 应答 ---------- */
  const offers = (): Offer[] => {
    const files = new Map<string, Offer['files']>()
    for (const f of db.files()) {
      if (!f.song || f.gone) continue
      const list = files.get(f.song) ?? []
      if (!list.some((x) => x.tier === f.tier)) list.push({ tier: f.tier, ext: extOf(f.path), size: f.size })
      files.set(f.song, list)
    }
    return db.songs().flatMap((s) => (files.has(s.id) && !s.problem ? [{ id: s.id, title: s.title, artist: s.artist, ...(s.dur && { dur: s.dur }), files: files.get(s.id)! }] : []))
  }
  const fileOf = (id: string, tier: string | null) => db.bySong(id).find((f) => (!tier || f.tier === tier) && !f.gone && existsSync(f.path))

  async function answer(q: IncomingMessage, r: ServerResponse) {
    const { pathname, searchParams: arg } = new URL(q.url ?? '/', 'https://aijc')
    const say = (status: number, what: unknown = {}) => {
      if (r.headersSent) return
      const text = Buffer.from(JSON.stringify(what))
      r.writeHead(status, { 'content-type': 'application/json', 'content-length': text.length }).end(text)
    }
    if (pathname === '/') return say(200, { aijc: SPEAKS, id: me!.id, name, hosts: only ? [only.host] : addresses() })
    if (pathname === '/pair' && q.method === 'POST') {
      const o = await bodyOf<{ code: string; id: string; name: string }>(q, 4000)
      if (!code || Date.now() > code.until) return say(410)
      if (typeof o.code !== 'string' || !equal(o.code, code.text)) {
        if (!--code.tries) void show(false) // 猜错 5 次就作废
        return say(403)
      }
      if (!/^[\w-]{8,64}$/.test(o.id)) return say(400)
      const token = randomBytes(32).toString('base64url')
      const p: Phone = { id: o.id, name: String(o.name).slice(0, 40) || '手机', hash: sha256(token), at: Date.now(), queue: [] }
      me!.phones = [...phones().filter((x) => x.id !== p.id), p]
      save()
      paired = p.id
      await show(false)
      saw(p)
      return say(200, { token })
    }
    const token = /^Bearer (.+)$/.exec(q.headers.authorization ?? '')?.[1]
    const p = token && phones().find((x) => equal(x.hash, sha256(token)))
    if (!p) return say(401)
    saw(p)

    if (q.method === 'GET') {
      if (pathname === '/list') return say(200, { rev, list: await records.list() })
      if (pathname === '/wait') return await change(Number(arg.get('rev')), r), phones().includes(p) ? say(200, { rev }) : say(401)
      if (pathname === '/songs') {
        const list = offers()
        const sum = hash(JSON.stringify(list))
        return say(200, { sum, queue: p.queue, ...(sum !== arg.get('sum') && { list }) })
      }
      if (pathname === '/file') {
        const f = fileOf(arg.get('id') ?? '', arg.get('tier'))
        if (!f) return say(404)
        r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': (await stat(f.path)).size })
        const beat = setInterval(() => saw(p), AWAY / 2)
        return pipeline(createReadStream(f.path), r).finally(() => clearInterval(beat))
      }
    } else if (q.method === 'POST') {
      if (pathname === '/get') {
        const keys = await bodyOf<string[]>(q)
        return say(200, Object.fromEntries(keys.map((k) => [k, records.get(k)])))
      }
      if (pathname === '/put') {
        const items = await bodyOf<Parameters<Records['put']>[0]>(q)
        const stale = records.put(items)
        if (stale.length < items.length) bump() // 别的手机也要知道
        return say(200, stale)
      }
      if (pathname === '/got') {
        const ids = await bodyOf<string[]>(q)
        p.queue = p.queue.filter((id) => !ids.includes(id))
        save()
        tell()
        return say(200)
      }
      if (pathname === '/bye') return drop(p.id), say(200)
      if (pathname === '/file') {
        const [id, tier, ext] = [arg.get('id') ?? '', arg.get('tier') as Tier, arg.get('ext') ?? '']
        const s = db.song(id)
        const size = Number(q.headers['content-length'])
        if (!s || !TIERS.includes(tier) || !Object.hasOwn(MIME, ext) || !(size > 0)) return say(400)
        if (fileOf(id, tier)) return say(200)
        const beat = setInterval(() => saw(p), AWAY / 2)
        try {
          const path = await store(q, size, dir(), lib.fileName(s), ext)
          await lib.own(id, tier, path, ext)
        } finally {
          clearInterval(beat)
        }
        return say(200)
      }
    }
    say(404)
  }

  /* ---------- 开和关 ---------- */
  const listen = (s: Server, at: number) => new Promise<void>((ok, no) => {
    s.once('error', no)
    s.listen(at, only?.bind ?? '0.0.0.0', () => (s.off('error', no), ok()))
  })
  let opening: Promise<void> | null = null
  const open = () => (opening ??= turnOn().finally(() => (opening = null)))
  async function turnOn() {
    if (server) return
    const key = me && (await unseal(me.key).catch(() => null))
    if (!me || !key) {
      // 第一次用，或者换了 Windows 账户打不开原来的密钥。换了证书，配对过的手机要重新配对
      const c = makeCert('AIJiaoChang')
      me = { id: randomBytes(8).toString('hex'), key: await seal(c.key), cert: c.cert, pin: c.pin, port: PORT, phones: [] }
      return save(), start(c.key)
    }
    return start(key)
  }
  async function start(key: string) {
    const s = createServer({ key, cert: me!.cert, minVersion: 'TLSv1.2' }, (q, r) => {
      answer(q, r).catch((e) => {
        console.warn('同步', q.url?.split('?')[0], String(e?.message ?? e))
        if (r.headersSent) r.destroy()
        else r.writeHead(500).end()
      })
    })
    s.requestTimeout = 0 // 传一首无损要好几分钟；断没断由存文件那边看着
    s.on('tlsClientError', () => {})
    try {
      await listen(s, me!.port).catch(() => listen(s, 0)) // 端口被占用就换一个，手机会在局域网里重新找到
    } catch {
      why = '打不开同步用的端口，请重启电脑再试。'
      return tell()
    }
    s.on('error', () => {})
    why = ''
    server = s
    port = (s.address() as { port: number }).port
    if (port !== me!.port) (me!.port = port), save()
    udp = createSocket('udp4')
    udp.on('error', () => {})
    // 手机换了网络找不到电脑时会在局域网里喊编号，报出地址就行，真假由证书来认
    udp.on('message', (m, from) => m.toString() === `aijc?${me!.id}` && udp?.send(`aijc!${me!.id}:${port}`, from.port, from.address))
    udp.bind(port, only?.bind)
  }
  function close() {
    server?.close()
    server?.closeAllConnections()
    udp?.close()
    server = udp = null
    for (const t of live.values()) clearTimeout(t)
    live.clear()
  }

  /** 显示或收起配对码。 */
  async function show(on: boolean) {
    clearTimeout(expire)
    code = null
    if (on) {
      paired = ''
      await open()
      if (!server) throw new Error(why)
      code = { text: randomBytes(9).toString('base64url'), tries: 5, until: Date.now() + 300000 }
      expire = setTimeout(() => void show(false), 300000)
    } else if (!phones().length) close()
    tell()
  }
  function drop(id: string) {
    if (!me) return
    clearTimeout(live.get(id))
    live.delete(id)
    me.phones = phones().filter((p) => p.id !== id)
    save()
    for (const go of [...waiting]) go() // 它正等着的话，马上告诉它
    if (!me.phones.length && !code) setTimeout(() => !phones().length && !code && close(), 1000)
    tell()
  }

  return {
    state, bump, drop,
    invite: show,
    /** 排队传给配对过的手机，手机连上就会来取。 */
    give(ids: string[]) {
      const list = ids.filter((id) => fileOf(id, null))
      if (!phones().length) throw new Error('还没有配对手机。请到“设置 → 手机同步”里配对。')
      if (!list.length) throw new Error('这台电脑上没有这首歌的文件。')
      for (const p of phones()) p.queue = [...new Set([...p.queue, ...list])]
      save()
      bump()
      tell()
    },
    async start() {
      if (phones().length) (await open(), tell())
    },
    stop() {
      for (const p of phones()) p.at = seen.get(p.id) ?? p.at
      if (me) save()
      clearTimeout(expire)
      clearTimeout(quiet)
      close()
    },
  }
}
