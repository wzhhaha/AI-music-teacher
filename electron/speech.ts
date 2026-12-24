// 跟唱要用的联网部分：听写、朗读和讲解。朗读过的句子存成文件，重复听不再收费。
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Provider } from '../src/core/ai'
import type { Calls } from '../src/core/api'
import { coach } from '../src/core/coach'
import { hear, say } from '../src/core/speech'
import type { Lang } from '../src/core/words'

export function makeSpeech({ dir, fetch, provider, local }: { local: (lang: Lang, wav: Uint8Array) => Promise<string>; dir: string; fetch: typeof globalThis.fetch; provider: (id: string) => Promise<{ p: Provider; key: string }> }) {
  mkdirSync(dir, { recursive: true })
  const file = (name: string) => join(dir, createHash('sha1').update(name).digest('hex'))
  const calls: Pick<Calls, 'hear' | 'say' | 'coach'> = {
    async hear(by, model, lang, wav) {
      if (!(wav instanceof Uint8Array) || wav.length > 6e6) throw new Error('录音太长了，请一句一句地录。')
      if (by === 'local') return local(lang, wav)
      const { p, key } = await provider(by)
      return hear(p, key, model, lang, wav, fetch, AbortSignal.timeout(60000))
    },
    async say(by, model, lang, text) {
      const { p, key } = await provider(by)
      const name = [p.kind, p.base, model, lang, text].join('|')
      if (!existsSync(file(name))) await writeFile(file(name), await say(p, key, model, lang, text.slice(0, 500), fetch, AbortSignal.timeout(60000)))
      return `media://speech/${encodeURIComponent(name)}`
    },
    async coach(by, lang, text, slips, sing) {
      const { p, key } = await provider(by)
      return coach(p, key, lang, text, slips, sing, fetch, AbortSignal.timeout(120000))
    },
  }
  return { file, calls }
}
