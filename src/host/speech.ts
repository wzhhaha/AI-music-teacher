// 跟唱要用的联网部分：听写、朗读和讲解。朗读过的句子存成文件，重复听不再收费。
import type { Provider } from '../core/ai'
import type { Calls } from '../core/api'
import { coach } from '../core/coach'
import { hear, say } from '../core/speech'
import type { Lang } from '../core/words'

interface Deps {
  fetch: typeof globalThis.fetch
  provider: (id: string) => Promise<{ p: Provider; key: string }>
  local: (lang: Lang, wav: Uint8Array) => Promise<string>
  /** 存起来的朗读。url 是界面能播放的地址。 */
  store: { has: (name: string) => boolean; put: (name: string, data: Uint8Array) => Promise<void>; url: (name: string) => string }
}
export function makeSpeech({ fetch, provider, local, store }: Deps): Pick<Calls, 'hear' | 'say' | 'coach'> {
  return {
    async hear(by, model, lang, wav) {
      if (!(wav instanceof Uint8Array) || wav.length > 6e6) throw new Error('录音太长了，请一句一句地录。')
      if (by === 'local') return local(lang, wav)
      const { p, key } = await provider(by)
      return hear(p, key, model, lang, wav, fetch, AbortSignal.timeout(60000))
    },
    async say(by, model, lang, text) {
      const { p, key } = await provider(by)
      const name = [p.kind, p.base, model, lang, text].join('|')
      if (!store.has(name)) await store.put(name, await say(p, key, model, lang, text.slice(0, 500), fetch, AbortSignal.timeout(60000)))
      return store.url(name)
    },
    async coach(by, lang, text, slips, sing) {
      const { p, key } = await provider(by)
      return coach(p, key, lang, text, slips, sing, fetch, AbortSignal.timeout(120000))
    },
  }
}
