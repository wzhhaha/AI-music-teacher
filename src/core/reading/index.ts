// 给一句歌词注音：先按文字种类切段，再交给对应语言的模块，最后套用读音修正。
import type { Fix } from '../lyrics'
import type { Lang, Word } from '../words'
import { MARKS, mark, type Piece, type Reader } from './types'

export type Said = Pick<Word, 'r' | 'k' | 'h'>
export interface Kit {
  read: Partial<Record<Lang, Reader>>
  from: Partial<Record<Lang, (reading: string) => Said>> // 已知正确读音时，算出注音和难音
}

const KIND: [RegExp, 'ja' | 'ko' | 'en' | 'han'][] = [
  [/[\u3041-\u309f\u30a1-\u30ff\u31f0-\u31ff\uff66-\uff9f々〆ヶ]/u, 'ja'],
  [/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/u, 'ko'],
  [/\p{Script=Han}/u, 'han'],
  [/\p{Script=Latin}/u, 'en'],
]
/** 汉字归整首歌的语言；韩语歌里的汉字不注音。数字和英文连写时算英文，否则跟整首歌走。 */
function kindOf(c: string, main: Lang): Lang | null {
  for (const [re, kind] of KIND) if (re.test(c)) return kind === 'han' ? (main === 'en' ? 'und' : main === 'ko' ? 'und' : main) : kind === 'ja' && main === 'yue' ? 'ja' : kind
  if (/\p{N}/u.test(c)) return main
  return /\s/.test(c) || MARKS.test(c) ? null : 'und'
}
/** 按语言切成连续的几段。两段同语言之间的空格和标点留在段内，单词才能连起来读。 */
export function runs(text: string, main: Lang): { lang: Lang | null; text: string }[] {
  const out: { lang: Lang | null; text: string }[] = []
  const cs = [...text]
  const latin = (c?: string) => !!c && /\p{Script=Latin}/u.test(c)
  for (const [i, c] of cs.entries()) {
    // 贴着英文字母的撇号属于这个单词：'Cause、lovin'
    const lang = /['’‘]/.test(c) && (latin(cs[i - 1]) || latin(cs[i + 1])) ? 'en' : kindOf(c, main)
    const last = out.at(-1)
    if (last && last.lang === lang) last.text += c
    else out.push({ lang, text: c })
  }
  for (let i = 1; i < out.length - 1; ) {
    const [a, gap, b] = [out[i - 1], out[i], out[i + 1]]
    if (gap.lang === null && a.lang === b.lang) {
      a.text += gap.text + b.text
      out.splice(i, 2)
    } else i++
  }
  // “24K”“3D”里的数字跟着英文读
  for (let i = out.length - 1; i > 0; i--)
    if (out[i].lang === 'en' && out[i - 1].lang && /^\p{N}+$/u.test(out[i - 1].text)) out[i - 1] = { lang: 'en', text: out[i - 1].text + out.splice(i, 1)[0].text }
  return out
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
/** 没有注音模块的文字：按词切开，只显示原文。 */
const plain: Reader = (text) => [...segmenter.segment(text)].map(({ segment: s }) => (/^\s+$/.test(s) ? null : MARKS.test(s) && !/[\p{L}\p{N}]/u.test(s) ? mark(s) : { t: s, r: '', m: '' }))

export function readLine(text: string, main: Lang, kit: Kit, fixes: Fix[] = []): Piece[] {
  let out: Piece[] = []
  for (const run of runs(text, main)) {
    const pieces = ((run.lang && kit.read[run.lang]) || plain)(run.text)
    out.push(...(run.lang && run.lang !== main ? pieces.map((w) => (w && !w.mark ? { ...w, l: run.lang! } : w)) : pieces))
  }
  out = tidy(out)
  // 英语和韩语本来就用空格分词，界面按词留间距，不需要再加停顿
  if (main === 'en' || main === 'ko') out = out.filter((w) => w)
  // 用户改的最后套用，所以优先
  for (const f of [...fixes].sort((a, b) => (a.by === 'me' ? 1 : 0) - (b.by === 'me' ? 1 : 0))) out = patch(out, f, main, kit)
  return out
}
/** 去掉开头结尾和连着的停顿。 */
const tidy = (list: Piece[]) => list.filter((w, i) => w !== null || (i > 0 && i < list.length - 1 && list[i - 1] !== null))

/** 把一处读音修正套到这句的每个出现位置。修正可以跨几个词，也可以只是一个词的一部分。 */
function patch(line: Piece[], f: Fix, main: Lang, kit: Kit): Piece[] {
  const want = f.t.replace(/\s/g, '')
  if (!want) return line
  const text = line.map((w) => w?.t.replace(/\s/g, '') ?? '').join('')
  let out = line
  for (let at = text.lastIndexOf(want); at >= 0; at = at ? text.lastIndexOf(want, at - 1) : -1) {
    let pos = 0
    let from = -1
    let to = -1
    let head = ''
    let tail = ''
    for (let i = 0; i < out.length; i++) {
      const t = out[i]?.t.replace(/\s/g, '') ?? ''
      const end = pos + t.length
      if (from < 0 && end > at) ((from = i), (head = t.slice(0, at - pos)))
      if (from >= 0 && end >= at + want.length) {
        to = i
        tail = t.slice(at + want.length - pos)
        break
      }
      pos = end
    }
    if (from < 0 || to < 0) continue
    const old = out.slice(from, to + 1).filter((w) => w && !w.mark) as Word[]
    const lang = old[0]?.l ?? main
    const said = kit.from[lang]?.(f.r) ?? { r: f.r }
    if (!said.r) continue
    const one = old.length === 1 && !head && !tail ? old[0] : null
    const word: Word = { t: f.t, m: one?.m ?? '', ...(one?.p && { p: one.p }), ...(old[0]?.l && { l: old[0].l }), ...said, fix: f.by }
    const rest = (s: string) => (s ? (kit.read[lang] ?? plain)(s) : [])
    out = [...out.slice(0, from), ...rest(head), word, ...rest(tail), ...out.slice(to + 1)]
  }
  return out
}
