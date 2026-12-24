// 注音在后台线程里做：日语词典解压后约 90 MB，放在界面线程会卡住几百毫秒。
import type { Fix } from '../core/lyrics'
import { readLine, type Kit } from '../core/reading'
import type { Lang } from '../core/words'

export interface Job {
  id: number
  lang: Lang
  lines: string[]
  fixes: Record<string, Fix[]>
}
const kit: Kit = { read: {}, from: {} }

async function unzip(name: string) {
  const r = await fetch(new URL('/dict/' + name, location.origin))
  if (!r.ok || !r.body) throw new Error(`dict ${name} ${r.status}`)
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
/** 每种语言用到时才加载，只加载一次；失败了下次再试。 */
const load: Partial<Record<Lang, () => Promise<void>>> = {
  async ja() {
    const [{ makeJa, jaFrom }, { loadTokenizer }] = await Promise.all([import('../core/reading/ja'), import('../core/reading/kuromoji')])
    kit.read.ja = makeJa(await loadTokenizer(unzip))
    kit.from.ja = jaFrom
  },
  async ko() {
    const m = await import('../core/reading/ko')
    kit.read.ko = m.readKo
    kit.from.ko = m.koFrom
  },
  async en() {
    const [m, d] = await Promise.all([import('../core/reading/en'), import('cmu-pronouncing-dictionary')])
    kit.read.en = m.makeEn(d.dictionary)
    kit.from.en = m.enFrom
  },
  async yue() {
    const m = await import('../core/reading/yue')
    kit.read.yue = m.readYue
    kit.from.yue = m.yueFrom
  },
}
const busy = new Map<Lang, Promise<void>>()
const need = (lang: Lang) => {
  if (!load[lang] || kit.read[lang]) return
  if (!busy.has(lang)) busy.set(lang, load[lang]!().finally(() => busy.delete(lang)))
  return busy.get(lang)
}

onmessage = async ({ data: { id, lang, lines, fixes } }: MessageEvent<Job>) => {
  try {
    const all = lines.join('')
    const others: [Lang, RegExp][] = [['ja', /[\u3041-\u30fa]/], ['ko', /[\uac00-\ud7af]/], ['en', /\p{Script=Latin}/u]]
    await Promise.all([need(lang), ...others.filter(([l, re]) => l !== lang && re.test(all)).map(([l]) => need(l))])
    // 副歌会重复，同样的句子只算一次
    const seen = new Map<string, ReturnType<typeof readLine>>()
    const words = lines.map((t) => seen.get(t) ?? (seen.set(t, readLine(t, lang, kit, fixes[t])), seen.get(t)!))
    postMessage({ id, words })
  } catch (e) {
    postMessage({ id, error: String((e as Error)?.message ?? e) })
  }
}
