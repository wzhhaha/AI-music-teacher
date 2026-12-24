// 韩语查词：걸을래요 → 걷다 + -을래요。词典给出每个动词的关键变化形，由它们推出其余变化。
import { AFTER_ANY, AFTER_CO, AFTER_VO, ENDING, MORE, SECOND, jamo } from '../reading/ko'
import { pick, type Book, type Look, type Raw } from './index'

type Stems = Map<string, Set<Raw>> // 词干 → 词条：걸어 只对得上“走”的 걷다，对不上“卷”的 걷다
interface Hit {
  all: Raw[]
  size: number // 词干长度，越长越可信
  tail: string[] // 词尾可能的写法（拆成字母），用来查用法
}
const isVerb = (e: Raw) => /^(动词|形容词|助动词)/.test(e.p)
const isGrammar = (e: Raw) => e.p === '语法' || e.p === '助词' || e.p === '词缀'
/** 合起来的说法：하여 → 해、흘리어 → 흘려、주어 → 줘、보아 → 봐、되어 → 돼 */
const short = (j: string) => j.replace(/ㅎㅏㅇㅕ$/, 'ㅎㅐ').replace(/ㅣㅇㅓ$/, 'ㅕ').replace(/ㅜㅇㅓ$/, 'ㅝ').replace(/ㅗㅇㅏ$/, 'ㅘ').replace(/ㅚㅇㅓ$/, 'ㅙ')
const batchim = (c: string) => (c.charCodeAt(0) - 0xac00) % 28

export function makeLookKo(book: Book): Look {
  const base: Stems = new Map() // 걷-
  const soft: Stems = new Map() // 걸으-，接 ㄴ、ㄹ、ㅁ、ㅂ 开头的词尾
  const open: Stems = new Map() // 걸어
  const add = (to: Stems, stem: string, e: Raw) => (to.get(stem) ?? to.set(stem, new Set()).get(stem)!).add(e)
  // 助词和词尾常常写法相同（는、고、지），要分开放
  const [endings, particles] = [new Map<string, Raw>(), new Map<string, Raw>()]
  for (const [w, all] of book) {
    for (const e of all) {
      if (e.p === '语法' || e.p === '助词') {
        const to = e.p === '助词' ? particles : endings
        const key = jamo(w.replace(/^-|-$/g, ''))
        if (!to.has(key)) to.set(key, e)
      }
      if (!isVerb(e) || !w.endsWith('다')) continue
      add(base, jamo(w.slice(0, -1)), e)
      const [a = '', b = ''] = e.forms.split(';')
      for (const f of a.split(',')) if (f) [jamo(f), short(jamo(f))].forEach((x) => add(open, x, e))
      for (const f of b.split(',')) if (f) add(soft, jamo(f), e)
    }
  }
  const closed = (rest: string) => ENDING.has(rest) || (rest.startsWith('ㅇㅓ') && MORE.has(rest.slice(2)))

  function verbs(j: string, depth = 0): Hit[] {
    const out: Hit[] = []
    const push = (set: Set<Raw> | undefined, size: number, tail: string[]) => set && out.push({ all: [...set], size, tail })
    for (let i = j.length; i > 0; i--) {
      const head = j.slice(0, i)
      const rest = j.slice(i)
      if (base.has(head)) {
        if (ENDING.has(rest)) push(base.get(head), i, [rest])
        else if (rest.startsWith('ㄱㅔㅆ') && closed(rest.slice(3))) push(base.get(head), i, [rest.slice(3), 'ㄱㅔㅆ'])
      }
      if (soft.has(head) && rest && !rest.startsWith('ㅇ') && (ENDING.has(rest) || ENDING.has('ㅇㅡ' + rest))) push(soft.get(head), i, [/^[ㅏ-ㅣ]/.test(rest) ? rest : 'ㅇㅡ' + rest, rest])
      if (open.has(head)) {
        if (MORE.has(rest)) push(open.get(head), i, rest ? ['ㅇㅓ' + rest, 'ㅇㅏ' + rest] : [])
        else if (rest[0] === 'ㅆ' && closed(rest.slice(1).replace(/^ㅇㅓㅆ/, ''))) push(open.get(head), i, [rest.slice(1).replace(/^ㅇㅓㅆ/, '')])
        // 돌아와、안아줘：后面又接一个动词
        else if (!depth && rest && verbs(rest, 1).some((h) => h.all.some((e) => SECOND.has(jamo(e.w.slice(0, -1)))))) push(open.get(head), i, [])
      }
    }
    return out
  }
  function nouns(w: string): Hit[] {
    const out: Hit[] = []
    for (let i = w.length; i > 0; i--) {
      const head = w.slice(0, i)
      const all = book.get(head)?.filter((e) => !isVerb(e) && !isGrammar(e))
      if (!all?.length) continue
      const rest = w.slice(i)
      const fits = !rest || rest === '들' || AFTER_ANY.has(rest) || (batchim(w[i - 1]) ? AFTER_CO : AFTER_VO).has(rest) || (batchim(w[i - 1]) === 8 && /^로[는도]?$/.test(rest))
      if (fits) out.push({ all, size: jamo(head).length, tail: rest ? [jamo(rest.replace(/^들(?=.)/, ''))] : [] })
    }
    return out
  }
  return ({ t, p = '' }) => {
    const w = t.normalize('NFC')
    const named = nouns(w)
    const acted = verbs(jamo(w)).sort((a, b) => b.size - a.size)
    const verbFirst = /^(动词|形容词|助动词)/.test(p) || (!/^(名|代|数|依存|冠|副|连|感叹)/.test(p) && (acted[0]?.size ?? 0) > (named[0]?.size ?? 0))
    const hits = verbFirst ? [...acted, ...named] : [...named, ...acted]
    // 自己写的整词最可靠：마（不要）不能查成“山药”
    const whole = (book.get(w) ?? []).filter((e) => e.own && !isGrammar(e))
    if (whole.length) return pick(whole.sort((a, b) => +(b.p === p) - +(a.p === p)))
    if (!hits.length) return null
    // 只取最像的那一档，外加一个备选：说得太多反而看不懂
    const [first] = hits
    const same = hits.filter((h) => h.size === first.size)
    const wantVerb = verbFirst && acted.length > 0
    const all = [...new Set(same.flatMap((h) => h.all))].filter((e) => isVerb(e) === wantVerb).sort((a, b) => a.no - b.no)
    if (p.startsWith('形容词')) all.sort((a, b) => +b.p.startsWith('形') - +a.p.startsWith('形'))
    const use = first.tail.map((x) => (wantVerb ? endings : particles).get(x)).find(Boolean)
    return pick(all, use && `${use.w.replace(/^-?/, '-')} ${use.m.split('。')[0]}`)
  }
}
