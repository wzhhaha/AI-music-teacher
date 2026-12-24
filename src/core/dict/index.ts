// 离线查词：先把歌词里的变化形还原成词典里的原形，再取中文意思。
// 还原时放宽条件多猜几个，猜出的原形在词典里真的有才算数。
import type { Word } from '../words'

export interface Entry {
  w: string // 词典里的原形
  p: string // 词性
  m: string // 意思
}
export interface Found {
  list: Entry[] // 常用的在前，最多三条
  note?: string // 词尾或助词的用法
}
export type Look = (word: Pick<Word, 't' | 'p' | 'k'>) => Found | null
export interface Raw extends Entry {
  forms: string
  own: boolean // 自己写的词条，最可靠
  no: number // 越小越常用
}
export type Book = Map<string, Raw[]>

export function readBook(text: string): Book {
  const book: Book = new Map()
  let no = 0
  for (const line of text.split('\n')) {
    const [w, p = '', m = '', forms = ''] = line.split('\t')
    if (!m) continue
    const row: Raw = { w, p, m, forms: forms.replace(/^! ?/, ''), own: forms.startsWith('!'), no: no++ }
    const old = book.get(w)
    old ? old.push(row) : book.set(w, [row])
  }
  return book
}
/** 生词本里只存一句短的：不带词性，最多两个意思。 */
export const brief = ({ list }: Found) => list.slice(0, 2).map((e) => e.m.split('；').slice(0, 2).join('；')).join('；')
/** 去掉重复，最多留三条。 */
export function pick(all: Raw[], note?: string): Found | null {
  const seen = new Set<string>()
  const list = all.filter((e) => !seen.has(e.w + e.m) && seen.add(e.w + e.m)).slice(0, 3).map(({ w, p, m }) => ({ w, p, m }))
  return list.length ? { list, ...(note && { note }) } : null
}

/* ---------- 日语 ---------- */
interface Token {
  surface_form: string
  basic_form: string
  pos: string
}
const JA_KIND: [RegExp, RegExp][] = [[/^助词/, /^助词|^连词/], [/^助动词/, /^助动词/], [/^动词/, /^动词/], [/^形容/, /^形容|^名词/], [/^副词/, /^副词/], [/^代词/, /^代词/]]
export function makeLookJa(book: Book, tokenize: (text: string) => Token[]): Look {
  return ({ t, p = '' }) => {
    const word = t.replace(/[（(].*?[)）]/g, '')
    const tokens = tokenize(word)
    // 从长到短：整个词 → 前几段连起来，最后一段换成原形
    const tries = [word]
    for (let i = tokens.length; i > 0; i--) {
      const front = tokens.slice(0, i - 1).map((x) => x.surface_form).join('')
      const last = tokens[i - 1]
      if (last.basic_form && last.basic_form !== '*') tries.push(front + last.basic_form)
      tries.push(front + last.surface_form)
    }
    if (/する$/.test(tries[1] ?? '')) tries.push(tries[1].slice(0, -2))
    if (/[ァ-ヺ]ー$/.test(word)) tries.push(word.slice(0, -1))
    const kind = JA_KIND.find(([re]) => re.test(p))?.[1]
    // 先找词性对得上的：行ってしまった 的 しまった 是 しまう，不是感叹词“糟了”
    if (kind) {
      const w = tries.find((x) => book.get(x)?.some((e) => kind.test(e.p)))
      if (w) return pick([...book.get(w)!].sort((a, b) => +kind.test(b.p) - +kind.test(a.p)))
    }
    const w = tries.find((x) => book.has(x))
    if (w) return pick(book.get(w)!)
    // 風の音 这种连在一起的：分开解释每一段
    const cut = tokens.length === 1 && /.の./.test(word) ? word.split('の').flatMap((x) => tokenize(x)) : tokens
    return pick(cut.filter((x) => !/^(助詞|助動詞|記号)/.test(x.pos)).flatMap((x) => (book.get(x.basic_form) ?? book.get(x.surface_form) ?? []).slice(0, 1)))
  }
}

/* ---------- 英语 ---------- */
export function makeLookEn(book: Book): Look {
  const from = new Map<string, string[]>() // 不规则变化形 → 原形
  for (const [w, all] of book)
    for (const f of all[0].forms.split(' '))
      if (f) from.has(f) ? from.get(f)!.push(w) : from.set(f, [w])
  const regular = (w: string) => {
    const out: string[] = []
    for (const [end, ...adds] of [['ies', 'y', 'ie'], ['ied', 'y', 'ie'], ['ier', 'y'], ['iest', 'y'], ['es', '', 'e'], ['s', ''], ['ed', '', 'e'], ['ing', '', 'e'], ['er', '', 'e'], ['est', '', 'e'], ['ly', '']]) {
      if (!w.endsWith(end) || w.length < end.length + 2) continue
      const stem = w.slice(0, -end.length)
      out.push(...adds.map((a) => stem + a))
      if (/([^aeiou])\1$/.test(stem)) out.push(stem.slice(0, -1))
    }
    return out
  }
  // 虚词放前面：will 先说“将、会”，再说“意志”
  const tool = /^(代词|连词|介词|助动词|冠词)/
  const get = (w: string) => {
    const all = book.get(w)
    return all && all.some((e) => tool.test(e.p)) ? [...all].sort((a, b) => +tool.test(b.p) - +tool.test(a.p)) : (all ?? [])
  }
  return ({ t }) => {
    let w = t.toLowerCase().replace(/[’‘`]/g, "'")
    if (!book.has(w)) w = w.replace(/in'$/, 'ing').replace(/'s$|s'$|^'|'$/g, (x) => (x === "s'" ? 's' : ''))
    if (!book.has(w) && !from.has(w) && /in$/.test(w)) w += 'g' // ridin → riding
    const own = get(w)
    if (own[0]?.own) return pick(own)
    const irregular = (from.get(w) ?? []).flatMap(get)
    // left、felt、saw：歌词里多半是动词的过去式，原形放前面
    if (irregular.length) return pick(irregular.some((e) => e.p === '动词') ? [irregular.find((e) => e.p === '动词')!, ...own, ...irregular] : [...own, ...irregular])
    // 自己有词条的 -er、-ly 不再还原：ever 不是 eve，lovely 不用再讲 love
    const base = own.length && /(er|est|ly)$/.test(w) ? [] : [...(regular(w).filter((x) => book.has(x)).map(get).sort((a, b) => a[0].no - b[0].no)[0] ?? [])]
    if (/(ing|ed)$/.test(w)) base.sort((a, b) => +(b.p === '动词') - +(a.p === '动词'))
    if (own.length || base.length) return pick(own.length && base.length ? [own[0], base[0], ...own.slice(1)] : [...own, ...base])
    const parts = w.split('-')
    return parts.length > 1 ? pick(parts.flatMap((x) => book.get(x)?.slice(0, 1) ?? [])) : null
  }
}

/* ---------- 粤语 ---------- */
/** 只有粤语才这样用的字。词里有它们，就不能说“和普通话一样”。 */
const LOCAL = /[嘅咗哋嚟喺唔冇啲嗰佢咁噉畀攞揾搵瞓睇諗谂攰嬲靚靓嘢乜咩嘥緊紧埋晒曬住返係系仲嗌攬揽嗱喇囉㗎啱企喐郁咪嘞咋啫吖]/
export function makeLookYue(book: Book): Look {
  const chars = [...(book.get('#')?.[0].m ?? '')]
  const simple = new Map<string, string>()
  for (let i = 0; i < chars.length; i += 2) simple.set(chars[i], chars[i + 1])
  return ({ t }) => {
    if (book.has(t)) return pick(book.get(t)!)
    if (!/^[\u3400-\u9fff]+$/.test(t)) return null
    if (!LOCAL.test(t)) return { list: [{ w: t, p: '', m: [...t].map((c) => simple.get(c) ?? c).join('') }], note: '和普通话的意思一样' }
    // 等緊、聽唔到：从左到右取最长的词，分开解释
    const parts: Raw[] = []
    for (let i = 0; i < t.length; ) {
      let n = t.length - i
      while (n > 1 && !book.has(t.slice(i, i + n))) n--
      const hit = book.get(t.slice(i, i + n))
      if (hit) parts.push(hit[0])
      i += n
    }
    return pick(parts)
  }
}
