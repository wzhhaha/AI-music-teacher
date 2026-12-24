// 跟唱比对：把“应该唱的”和“听出来的”都拆成一个个音，对齐后算出每个词读得怎么样。
import type { Lang, Word } from './words'

export type Mark = 'ok' | 'unsure' | 'bad' | 'miss'
export interface Judged {
  mark: Mark
  heard?: { t: string; r: string } // 听起来像什么
  hard: string[] // 出错的音对应的难音说明（HARD 的 key）
}
export interface Verdict {
  words: (Judged | null)[] // 和歌词的词一一对应；停顿、标点和没有注音的词是 null
  like: number // 整句有多像，0 到 1
  lost: boolean // 差太多，多半是没录清楚或唱了别的句子
}
type Words = (Word | null)[]
interface Unit {
  s: string // 音
  w: number // 属于第几个词
  v: boolean // 是不是元音
  k: number // 有多重要
}

/* ---------- 拆成音 ---------- */
const LONG: Record<string, string> = { ā: 'aa', ī: 'ii', ū: 'uu', ē: 'ee', ō: 'oo' }
const LEAD = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ']
const VOWEL = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ']
const TAIL = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ']

type Raw = [s: string, v: boolean, k?: number]
const SPLIT: Partial<Record<Lang, (w: Word) => Raw[]>> = {
  ja(w) {
    const out: Raw[] = []
    const s = w.r.toLowerCase().replace(/[āīūēō]/g, (c) => LONG[c]).replace(/[^a-z]/g, '')
    for (const [m] of s.matchAll(/([kgsztdbpc])(?=\1|ch|sh|ts)|n(?![aiueoy])|m(?=[mbp])|(?:ch|sh|ts|[kgnhbpmr]y|[a-z])/g)) {
      const at = out.at(-1)
      if (/^[aiueo]$/.test(m)) out.push(at?.[0] === m ? [':', true, 0.5] : [m, true])
      else out.push(/^n$|^m$/.test(m) && !/[aiueoy]/.test(s[s.indexOf(m) + 1] ?? '') ? [m, false] : [m, false])
    }
    // 促音写成重复的辅音：matte → m a (停顿) t e
    return out.map((u, i): Raw => (!u[1] && out[i + 1] && !out[i + 1][1] && (out[i + 1][0][0] === u[0] || (u[0] === 't' && out[i + 1][0] === 'ch')) && !/^[nm]$/.test(u[0]) ? ['っ', false, 0.6] : u))
  },
  ko: (w) =>
    [...(w.k ?? w.t)].flatMap((c): Raw[] => {
      const n = c.charCodeAt(0) - 0xac00
      if (n < 0 || n > 11171) return []
      const [l, v, t] = [LEAD[Math.floor(n / 588)], VOWEL[Math.floor((n % 588) / 28)], TAIL[n % 28]]
      return [...(l === 'ㅇ' ? [] : [[l, false] as Raw]), [v, true], ...(t ? [[t + '.', false, 0.8] as Raw] : [])]
    }),
  en: (w) => [...w.r.replace(/[ˈˌː.‿\s/()]/g, '').matchAll(/tʃ|dʒ|[aeɔ]ɪ|[ao]ʊ|./gu)].map(([m]): Raw => [m, /^[aeiouæɑɒɔəɚɛɜɝɪʊʌ]/u.test(m)]),
  yue: (w) =>
    w.r.split(/\s+/).flatMap((s): Raw[] => {
      const m = /^(ng|gw|kw|[bpmfdtnlgkhzcsjw])?(aa|a|e|i|oe|eo|o|u|yu)?(i|u|m|n|ng|p|t|k)?([1-6])?$/.exec(s)
      if (!m) return s ? [[s, true]] : []
      return [...(m[1] ? [[m[1], false] as Raw] : []), ...(m[2] ? [[m[2] + (m[3] === 'i' || m[3] === 'u' ? m[3] : ''), true] as Raw] : []), ...(m[3] && !/^[iu]$/.test(m[3]) ? [[m[3] + '.', false, 0.7] as Raw] : [])]
    }),
}
/** 韩语收音只剩七种读法，写法不同但读音相同的算同一个。 */
const SAME: Record<string, string> = Object.fromEntries(Object.entries({ 'ㄱ.': 'ㄲㅋㄳㄺ', 'ㄷ.': 'ㅅㅆㅈㅊㅌㅎ', 'ㅂ.': 'ㅍㅄㄿ', 'ㄴ.': 'ㄵㄶ', 'ㄹ.': 'ㄼㄽㄾㅀ', 'ㅁ.': 'ㄻ', ㅔ: 'ㅐ', ㅖ: 'ㅒ', ㅞ: 'ㅙㅚ' }).flatMap(([to, from]) => [...from].map((c) => [to.endsWith('.') ? c + '.' : c, to])))

function units(words: Words, lang: Lang): Unit[] {
  return words.flatMap((w, i) => {
    if (!w || w.mark || (!w.r && !w.k)) return []
    const cut = SPLIT[w.l ?? lang]
    return (cut?.(w) ?? []).map(([s, v, k = 1]) => ({ s: SAME[s] ?? s, v, k, w: i }))
  })
}

/* ---------- 音和音有多像 ---------- */
// 同一组里的音只差一点：识别程序和人耳都容易混，算一半的错
const NEAR: Partial<Record<Lang, string[]>> = {
  ja: ['k g ky gy', 's sh ts z j ch', 't d ch', 'h f hy', 'b p by py v', 'n m ny my', 'r ry d', 'o u', 'e i', 'y i', 'w u', ': っ'],
  ko: ['ㄱㄲㅋ', 'ㄷㄸㅌ', 'ㅂㅃㅍ', 'ㅅㅆ', 'ㅈㅉㅊ', 'ㄴㄹ', 'ㄴㅁ', 'ㅓㅗ', 'ㅡㅜ', 'ㅡㅓ', 'ㅏㅑ', 'ㅓㅕ', 'ㅗㅛ', 'ㅜㅠ', 'ㅔㅖㅕ', 'ㅢㅣ', 'ㅢㅡ', 'ㅝㅓ', 'ㅘㅏ', 'ㅟㅣ'].map((g) => [...g].join(' ')).concat('ㄱ. ㄷ. ㅂ.', 'ㄴ. ㅁ. ㅇ.', 'ㄹ. ㄴ.', 'ㄹ. ㄹ', 'ㄴ. ㄴ', 'ㅁ. ㅁ', 'ㄱ. ㄱ', 'ㄷ. ㄷ', 'ㅂ. ㅂ'),
  en: ['p b', 't d', 'k ɡ g', 'f v', 'θ f s', 'ð d z', 's z ʃ', 'ʃ ʒ tʃ dʒ', 'm n ŋ', 'l r', 'v w', 'i ɪ eɪ', 'ɪ ə ɛ e', 'ɛ e æ eɪ', 'æ ɑ ʌ', 'ʌ ə ɑ', 'ɑ ɔ ɒ oʊ', 'ʊ u oʊ', 'ɝ ɜ ɚ ə r', 'aɪ ɑ', 'aʊ ɑ oʊ', 'ɔɪ ɔ'],
  yue: ['b p', 'd t', 'g k gw kw', 'z c s j', 'n l', 'm n ng', 'h k', 'f h', 'aa a', 'aai ai', 'aau au', 'e ei', 'o ou', 'oe eo o', 'eoi oi ui', 'u yu ou', 'i yu', 'p. t. k.', 'm. n. ng.'],
}
const near = new Map(Object.entries(NEAR).map(([lang, groups]) => [lang, new Set(groups.flatMap((g) => { const l = g.split(' '); return l.flatMap((a) => l.map((b) => a + '|' + b)) }))]))
/** 只是写法不同，听起来一样：とう 和 とー、せい 和 せー。 */
const TWIN = new Set([':|u', 'u|:', ':|i', 'i|:'])
const cost = (a: Unit, b: Unit, lang: Lang) => (a.s === b.s ? 0 : lang === 'ja' && TWIN.has(a.s + '|' + b.s) ? 0.1 : near.get(lang)?.has(a.s + '|' + b.s) ? 0.45 : a.v !== b.v ? 1.7 : 1)

/* ---------- 出错的音 → 难音说明 ---------- */
const TIP: Partial<Record<Lang, Record<string, string>>> = {
  ja: { ts: 'tsu', z: 'zu', r: 'jr', ry: 'jr', っ: 'soku', ':': 'long', sh: 'shi', f: 'fu', ch: 'chi', n: 'n', ky: 'yoon', gy: 'yoon', ny: 'yoon', hy: 'yoon', by: 'yoon', py: 'yoon', my: 'yoon' },
  ko: { ㅓ: 'eo', ㅡ: 'eu', ㅢ: 'ui', ㄹ: 'rl', 'ㄹ.': 'rl', ㄲ: 'tense', ㄸ: 'fort', ㅃ: 'fort', ㅆ: 'fort', ㅉ: 'fort', 'ㄱ.': 'stopk', 'ㄷ.': 'stop', 'ㅂ.': 'stopp', ㅋ: 'asp', ㅌ: 'asp' },
  en: { θ: 'th', ð: 'dh', v: 'v', r: 'er', æ: 'ae', l: 'el', ɪ: 'ih', z: 'z' },
  yue: { ng: 'ng', eoi: 'eoi', eo: 'oe', oe: 'oe', yu: 'yu', 'm.': 'mm', 'p.': 'entp', 't.': 'ent', 'k.': 'ent', a: 'ah' },
}
/** 整个词才有的特殊读法（助词 は、连音等），音拆开后看不出来，直接用注音时标好的。 */
const WHOLE = new Set(['wa', 'he', 'wo', 'link', 'nasal', 'pal', 'palat', 'liquid', 'join', 'fort', 'asp'])

const EDGE = 0.35 // 开头和结尾多出来的声音不太要紧
const OPEN = 0.3 // 漏音、多音往往是连着的一段，所以“开始漏”比“接着漏”贵
const GAP = 0.75
/** sing = 唱的：长音和停顿跟着旋律走，不算错。 */
export function compare(want: Words, said: Words, lang: Lang, sing = false): Verdict {
  const soft = (u: Unit) => (sing && (u.s === ':' || u.s === 'っ') ? { ...u, k: 0.1 } : u)
  const a = units(want, lang).map(soft)
  const b = units(said, lang).map(soft)
  const n = a.length
  const m = b.length
  // 三张表：0 对上、1 漏掉应唱的音、2 多出来的音
  const table = () => Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
  const D = [table(), table(), table()]
  D[0][0][0] = 0
  const from = (t: number, i: number, j: number) => {
    const k = t === 1 ? a[i - 1].k : b[j - 1].k
    const [p, q] = t === 1 ? [i - 1, j] : [i, j - 1]
    const edge = t === 2 && (i === 0 || i === n) ? EDGE : 1
    return [0, 1, 2].map((s) => D[s][p][q] + (GAP * k + (s === t ? 0 : OPEN * Math.min(1, k))) * edge)
  }
  const best = (l: number[]) => l.indexOf(Math.min(...l))
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      if (i && j) D[0][i][j] = Math.min(D[0][i - 1][j - 1], D[1][i - 1][j - 1], D[2][i - 1][j - 1]) + cost(a[i - 1], b[j - 1], lang) * a[i - 1].k
      if (i) D[1][i][j] = Math.min(...from(1, i, j))
      if (j) D[2][i][j] = Math.min(...from(2, i, j))
    }
  const pair: number[] = new Array(n).fill(-1) // 每个应唱的音对上了哪个听到的音
  const more: number[] = new Array(n).fill(0) // 夹在中间多出来的音
  for (let i = n, j = m, t = best(D.map((d) => d[n][m])); i > 0 || j > 0; ) {
    if (t === 0) {
      pair[--i] = --j
      t = best(D.map((d) => d[i][j]))
    } else {
      const s = best(from(t, i, j))
      if (t === 1) i--
      else if (--j >= 0 && i > 0 && i < n) more[i - 1] += b[j].k
      t = s
    }
  }
  const whole = a.reduce((s, u) => s + u.k, 0) || 1
  const miss = a.map((u, i) => (pair[i] < 0 ? 1 : Math.min(1, cost(u, b[pair[i]], lang))) * u.k)
  const like = m ? Math.max(0, 1 - miss.reduce((s, x) => s + x, 0) / whole) : 0
  let lost = like < (n > 5 ? 0.45 : 0.2)
  const ends = new Map<number, number>() // 听到的词各有几个音，用来判断是不是整个词都对应
  for (const u of b) ends.set(u.w, (ends.get(u.w) ?? 0) + 1)

  const judge = (): Verdict['words'] => want.map((w, wi) => {
    const mine = a.flatMap((u, i) => (u.w === wi ? [i] : []))
    if (!w || !mine.length) return null
    // 前后都是这个词时，中间多出来的音才算在它头上
    const wrong = mine.map((i) => miss[i] + (a[i + 1]?.w === wi ? Math.min(0.8, more[i]) : 0))
    const worst = Math.max(...wrong)
    const bad = wrong.reduce((s, x) => s + x, 0) / mine.reduce((s, i) => s + a[i].k, 0)
    const heardAt = mine.map((i) => pair[i]).filter((j) => j >= 0)
    if (!heardAt.length) return { mark: lost ? 'unsure' : 'miss', hard: (w.h ?? []).slice(0, 2) }
    // 识别程序会往通顺的词上靠，所以音差得远才判错；只差一点的标“不确定”
    const mark: Mark = worst < 0.3 ? 'ok' : lost || mine.length < 2 || (bad < 0.34 && !(worst >= 0.8 && bad >= 0.18)) ? 'unsure' : 'bad'
    if (mark === 'ok') return { mark, hard: [] }
    // 听起来像什么：和这个词对上一半以上的听到的词
    const count = new Map<number, number>()
    for (const j of heardAt) count.set(b[j].w, (count.get(b[j].w) ?? 0) + 1)
    const near = [...count].filter(([k, c]) => c * 2 >= ends.get(k)! || c * 2 >= heardAt.length).map(([k]) => said[k]!)
    const tips = mine.filter((_, k) => wrong[k] > 0.3).map((i) => TIP[w.l ?? lang]?.[a[i].s]).filter((x): x is string => !!x)
    return { mark, heard: near.length ? { t: near.map((x) => x.t).join(lang === 'en' || lang === 'ko' ? ' ' : ''), r: near.map((x) => x.r).join(' ') } : undefined, hard: [...new Set([...tips, ...(w.h ?? []).filter((h) => WHOLE.has(h))])].slice(0, 2) }
  })
  let words = judge()
  // 三个词以上却一个都没对上：多半是没录清楚，或者唱了别的句子，不逐个判错
  const list = words.filter((x) => x !== null)
  if (!lost && list.length > 2 && like < 0.62 && !list.some((x) => x.mark === 'ok')) (lost = true), (words = judge())
  return { words, like, lost }
}
/** 得分：读对算 1，不确定算一半（没听清不等于唱错）。 */
export function scoreOf(v: Verdict) {
  const list = v.words.filter((x) => x !== null)
  const ok = list.filter((x) => x.mark === 'ok').length
  const maybe = list.filter((x) => x.mark === 'unsure').length
  return { ok, total: list.length, score: list.length ? Math.round(((ok + maybe / 2) / list.length) * 100) : 0 }
}
