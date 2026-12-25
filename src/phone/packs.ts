// 本机听写在手机上的下载、核对和使用。人声分离太吃内存，手机上不做，结果可以从电脑同步过来。
import { diskOf, mb, PACKS, type PackId, type PackState } from '../core/packs'
import type { Lang } from '../core/words'
import { Host, now, toBase64 } from './host'
import { carry } from './http'

export const PHONE_PACKS: PackId[] = ['hear']

export function makePacks(emit: (s: PackState) => void) {
  const home = (id: PackId) => 'models/' + id
  const part = (id: PackId) => 'models/' + id + '.part'
  const sizeOf = async (path: string) => (now.here(path) ? (await Host.stat({ path })).size : 0)
  const states = new Map<PackId, PackState>()
  const jobs = new Map<PackId, AbortController>()
  const to = (id: PackId, step: PackState['step'], got = 0) => {
    const s = { id, step, got }
    states.set(id, s)
    emit(s)
  }
  /** 启动时看一眼装好了没有。文件大小对不上就当没装。 */
  async function look(id: PackId) {
    const sizes = await Promise.all(Object.entries(PACKS[id].files).map(async ([n, size]) => (await sizeOf(`${home(id)}/${n}`)) === size))
    to(id, sizes.every(Boolean) ? 'ready' : 'none', sizes.every(Boolean) ? 0 : await sizeOf(part(id)))
  }
  const quick = (id: PackId): PackState => ({ id, step: Object.keys(PACKS[id].files).every((n) => now.here(`${home(id)}/${n}`)) ? 'ready' : 'none', got: 0 })

  async function download(id: PackId, stop: AbortSignal) {
    const { url, size } = PACKS[id]
    for (let miss = 0; ; ) {
      const have = await sizeOf(part(id))
      if (have === size) return
      if (have > size) await Host.remove({ path: part(id) })
      try {
        await carry({ url, quiet: 40000, headers: have && have < size ? { range: `bytes=${have}-` } : {}, save: { own: part(id) } }, stop, (got) => ((miss = 0), to(id, 'get', got)))
      } catch (e) {
        if (stop.aborted || /ENOSPC/.test((e as Error).message)) throw e
        if (++miss > 5) throw new Error('下载断了好几次。已经下好的部分会留着，过一会儿再点“继续下载”；也可以用浏览器下载后点“从文件安装”。')
        await new Promise((ok) => setTimeout(ok, 1500 * miss))
      }
    }
  }
  return {
    list: () => PHONE_PACKS.map((id) => states.get(id) ?? quick(id)),
    look: () => Promise.all(PHONE_PACKS.map(look)),
    async get(id: PackId, fromFile: boolean): Promise<boolean> {
      if (!PHONE_PACKS.includes(id)) throw new Error('这个模型只能在电脑版里用。')
      if (jobs.has(id) || states.get(id)?.step === 'ready') return true
      const { size, sha256, name, url, files } = PACKS[id]
      const from = fromFile ? (await Host.pick({ kind: 'pack' })).files[0] : undefined
      if (fromFile && !from) return false
      const stop = new AbortController()
      jobs.set(id, stop)
      try {
        if (from && from.size !== size) throw new Error(`这个文件不对。要选的是 ${url.split('/').at(-1)}。`)
        const have = await sizeOf(part(id))
        const need = diskOf(PACKS[id]) + (from ? 0 : size - have) + 5e7
        if ((await Host.space()).free < need) throw new Error(`手机空间不够，至少要空出 ${mb(need)}。`)
        to(id, from ? 'check' : 'get', have)
        if (!from) await download(id, stop.signal)
        to(id, 'check')
        const path = from?.path ?? part(id)
        if ((await Host.sha256({ path })).sum !== sha256) {
          if (!from) await Host.remove({ path })
          throw new Error(from ? `这个文件和“${name}”对不上，可能没有下载完整。` : '下载的文件不完整，请重新下载。')
        }
        stop.signal.throwIfAborted()
        to(id, 'unpack')
        await Host.unpack({ path, to: home(id), names: Object.keys(files) }).catch(() => Promise.reject(new Error('解压失败，请重试。')))
        await Host.remove({ path: part(id) })
        return true
      } catch (e) {
        if (stop.signal.aborted) return true
        throw /ENOSPC/.test((e as Error).message) ? new Error('手机空间满了，清出一些再试。') : e
      } finally {
        jobs.delete(id)
        await look(id)
      }
    },
    async stop(id: PackId) {
      jobs.get(id)?.abort()
      await Host.deaf()
    },
    async drop(id: PackId) {
      jobs.get(id)?.abort()
      await Host.deaf()
      await Host.remove({ path: part(id) })
      await Host.remove({ path: home(id) })
      await look(id)
    },
    async hear(lang: Lang, wav: Uint8Array): Promise<string> {
      if (states.get('hear')?.step !== 'ready') throw new Error(`还没有下载“${PACKS.hear.name}”，请到设置里的“本机模型”下载。`)
      const path = 'tmp/hear.wav'
      await Host.write({ path, data: toBase64(wav) })
      try {
        return (await Host.hear({ dir: home('hear'), lang: lang === 'und' ? 'auto' : lang, wav: path })).text
      } finally {
        void Host.remove({ path })
      }
    },
  }
}
