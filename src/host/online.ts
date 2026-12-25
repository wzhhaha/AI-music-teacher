// 上网的部分：搜索、AI 接口的增删和测试、找完整版。电脑和手机共用。
import { ask, listModels, VENDORS, type Kind, type Provider } from '../core/ai'
import type { Calls, Events } from '../core/api'
import { findSong, siteOf } from '../core/find'
import type { PlatformId } from '../core/platforms'
import { score, tokens, type Found } from '../core/song'
import { makeSources, type Json } from '../core/sources'
import type { Db } from './db'
import type { Library } from './library'

interface Deps {
  db: Db
  lib: Library
  fetch: typeof globalThis.fetch
  emit: <K extends keyof Events>(event: K, data: Events[K]) => void
  /** 用系统的加密保存 Key。 */
  seal: (key: string) => Promise<Uint8Array | string>
  unseal: (secret: Uint8Array | string) => Promise<string>
  /** 可选：双平台（网易云 / QQ 音乐）直连搜索。 */
  platformSearch?: (platform: PlatformId, q: string) => Promise<Found[]>
}
type Part = 'search' | 'trending' | 'saveProvider' | 'removeProvider' | 'testProvider' | 'models' | 'findDirect' | 'findAi'

/** 取一份 JSON。网络偶尔会断一下，重试一次。 */
export const makeJson = (fetch: typeof globalThis.fetch): Json => async (url) => {
  for (let round = 0; ; round++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) })
      if (r.ok) return JSON.parse(await r.text())
      if (r.status < 500 || round) throw new Error(`HTTP ${r.status}`)
    } catch (e) {
      if (round) throw e // 网络偶尔会断一下，重试一次
    }
  }
}

export function makeOnline({ db, lib, fetch: fetcher, emit, seal, unseal: open, platformSearch }: Deps) {
  const json = makeJson(fetcher)
  const sources = makeSources(json)
  async function unseal(id: string) {
    const secret = db.secret(id)
    if (!secret) throw new Error('请先在设置里添加这个 AI 接口。')
    return open(secret)
  }
  type Draft = Parameters<Calls['saveProvider']>[0]
  function clean(p: Draft, anyModel = false) {
    if (!(p.kind in VENDORS)) throw new Error('不认识的 AI 厂家。')
    const v = VENDORS[p.kind as Kind]
    const base = (p.base.trim() || v.base).replace(/\/+$/, '')
    let u: URL
    try {
      u = new URL(base)
    } catch {
      throw new Error('接口地址不完整，要以 https:// 开头。')
    }
    const local = ['localhost', '127.0.0.1'].includes(u.hostname)
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('接口地址要以 https:// 开头，否则 Key 可能被别人看到。')
    const model = p.model.trim() || v.model
    if (!model && !anyModel) throw new Error('请填写模型名。')
    return { kind: p.kind, name: p.name.trim().slice(0, 24) || v.name, model, base }
  }
  const keyOf = async (p: Draft) => {
    if (p.key?.trim()) return p.key.trim()
    if (!p.id) throw new Error('请填写 Key。')
    // 换了地址就要重新填 Key，避免旧 Key 被发到别的网站
    const old = db.providers().find((x) => x.id === p.id)
    if (old && old.base !== clean(p, true).base) throw new Error('接口地址变了，请重新填写 Key。')
    return unseal(p.id)
  }
  /** 只在明确“页面不存在”时返回 false。 */
  async function pageExists(url: string) {
    // 这两个音源能直接查，顺便确认真有授权
    if (['Internet Archive', 'Audius'].includes(siteOf(url)?.name ?? '')) return (await sources.fromUrl(url)).length > 0
    const r = await fetcher(url, { signal: AbortSignal.timeout(9000) })
    void r.body?.cancel()
    return r.status !== 404 && r.status !== 410
  }

  const need = (id: string): Found => {
    const s = lib.get(id)
    if (!s) throw new Error('找不到这首歌，请重新搜索。')
    return s
  }
  const provider = async (id: string) => {
    const p = db.providers().find((x) => x.id === id)
    if (!p) throw new Error('请先在设置里添加并选好 AI 接口。')
    return { p, key: await unseal(id) }
  }
  const same = (s: Found, t: Found) => score(tokens(s.title), t.title, '') > 0

  const calls: Pick<Calls, Part> = {
    search: async (q, from) =>
      lib.note(
        from === 'netease' || from === 'qqmusic'
          ? platformSearch
            ? await platformSearch(from, q)
            : []
          : await sources.search(q, from),
      ),
    trending: async () => lib.note(await sources.trending()),
    async saveProvider(p) {
      const key = await keyOf(p)
      const row: Provider = { id: p.id ?? crypto.randomUUID(), ...clean(p) }
      db.putProvider(row, await seal(key))
      emit('providers', db.providers())
      return row
    },
    async removeProvider(id) {
      db.delProvider(id)
      emit('providers', db.providers())
    },
    async testProvider(p) {
      const key = await keyOf(p)
      const r = await ask({ id: 'test', ...clean(p) }, key, { system: '你是连接测试。', user: '只回复两个字：你好', max: 200 }, fetcher, AbortSignal.timeout(45000))
      return r.text.trim().slice(0, 40)
    },
    async models(p) {
      const key = await keyOf(p)
      return listModels({ id: 'list', ...clean(p, true) }, key, fetcher, AbortSignal.timeout(30000))
    },
    /** 不花钱的一步：直接到网易云、QQ 音乐及两个公开音源里找同名的歌。 */
    async findDirect(id) {
      const s = need(id)
      const q = `${s.title} ${s.artist !== '未知歌手' ? s.artist : ''}`.trim()
      const tasks: Promise<Found[]>[] = [
        ...(platformSearch ? [platformSearch('netease', q), platformSearch('qqmusic', q)] : []),
        ...(['archive', 'audius'] as const).map((x) => sources.search(s.title, x)),
      ]
      const lists = await Promise.allSettled(tasks)
      if (lists.every((x) => x.status === 'rejected')) throw new Error('连不上音源网站，请检查网络。')
      const seenIds = new Set<string>()
      return lib.note(
        lists
          .flatMap((x) => (x.status === 'fulfilled' ? x.value : []))
          .filter((t) => t.id !== s.id && same(s, t) && !seenIds.has(t.id) && !!seenIds.add(t.id))
          .slice(0, 12),
      )
    },
    async findAi(id, provider) {
      const s = need(id)
      const p = db.providers().find((x) => x.id === provider)
      if (!p) throw new Error('请先在设置里选一个联网找歌的接口。')
      if (!VENDORS[p.kind].search) throw new Error('这个接口不支持联网搜索，请换一个。')
      const r = await findSong(p, await unseal(p.id), s, fetcher, pageExists, AbortSignal.timeout(240000))
      // 能直接认出来的网址，换成可以在软件里播放和下载的歌
      const songs = (await Promise.all(r.hits.filter((h) => h.kind === 'free' || h.kind === 'cover').map((h) => sources.fromUrl(h.url).catch(() => [])))).flat()
      return { ...r, songs: lib.note(songs.filter((t) => same(s, t)).slice(0, 8)) }
    },
  }
  return { json, sources, provider, calls }
}
/** 把出错原因换成用户看得懂的话。 */
export const plain = (e: unknown) => {
  const { message: m, name } = e as Error
  return /[\u4e00-\u9fff]/.test(m) ? m : /timeout|abort/i.test(m + name) ? '等了太久没有回应，请重试。' : '网络连接失败，请重试。'
}
