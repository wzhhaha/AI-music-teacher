// 英语：CMU 发音词典（ARPABET）→ 国际音标。词典有 4 MB 多，由调用方按需加载后传进来。
import type { Word } from '../words'
import { mark, type Piece, type Reader } from './types'

type Phones = string[] // 例如 paper = ['P', 'EY1', 'P', 'ER0']，数字是重音等级

// ---------- 音标 ----------
const CONS: Record<string, string> = {
  B: 'b', CH: 'tʃ', D: 'd', DH: 'ð', F: 'f', G: 'ɡ', HH: 'h', JH: 'dʒ', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'ŋ', P: 'p',
  R: 'r', S: 's', SH: 'ʃ', T: 't', TH: 'θ', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ', ':': 'ː',
}
const VOWEL: Record<string, string> = {
  AA: 'ɑː', AE: 'æ', AH: 'ʌ', AO: 'ɔː', AW: 'aʊ', AY: 'aɪ', EH: 'e', ER: 'ɜːr',
  EY: 'eɪ', IH: 'ɪ', IY: 'iː', OW: 'oʊ', OY: 'ɔɪ', UH: 'ʊ', UW: 'uː',
}
// 能放在音节开头的辅音组合，决定重音符号写在哪里
const ONSET = new Set((
  'PL BL KL GL FL SL PR BR TR DR KR GR FR THR SHR TW DW KW GW SP ST SK SM SN SW SPR STR SKR SPL SKW ' +
  'PY BY KY GY MY FY VY HHY SPY SKY').split(' '))
const isVowel = (p = '') => /\d$/.test(p)

function toIpa(source: Phones): string {
  // around、forever：词典写成 ər + 重读元音，按 ə + r 读，重音符号才能放对
  const ph = source.flatMap((p, i) => (p === 'ER0' && /[12]$/.test(source[i + 1]) ? ['AH0', 'R'] : [p]))
  const vowels = ph.flatMap((p, i) => (isVowel(p) ? [i] : []))
  const stress = new Map<number, string>()
  if (vowels.length > 1) {
    // 最后一个 1 是主重音；它前面的算次重音，后面的不标；两个紧挨着时只留后一个
    const main = vowels.filter((i) => ph[i].endsWith('1')).at(-1) ?? -1
    let kept = -1
    for (let n = vowels.indexOf(main); n >= 0; n--) {
      const i = vowels[n]
      if (ph[i].endsWith('0') || kept === n + 1) continue
      kept = n
      let at = i
      while (at > 0 && !isVowel(ph[at - 1])) at--
      if (at > 0) while (at < i - 1 && !ONSET.has(ph.slice(at, i).join(''))) at++
      if (ph[at] === 'NG') at++
      stress.set(at, i === main ? 'ˈ' : 'ˌ')
    }
  }
  return ph.map((p, i) => {
    const [prev, next] = [ph[i - 1], ph[i + 1]]
    let s = VOWEL[p.slice(0, 2)]
    if (!isVowel(p)) s = CONS[p]
    else if (p === 'AH0') {
      // little、thousand：弱读的 ə 省掉，l、n 自成音节。golden、London 这类前面还有辅音的保留
      const end = prev && !isVowel(prev) && (!isVowel(ph[i + 2]) || /^LIH0NG?$/.test(ph.slice(i + 1).join(''))) // twinkling
      const l = next === 'L' && !/^[RWY]$/.test(prev)
      const n = next === 'N' && (/^([SZ]H?|F|V|TH|DH)$/.test(prev) || (/^[TD]$/.test(prev) && /^(R|.*\d)$/.test(ph[i - 2])))
      s = end && (l || n) ? '' : 'ə'
    } else if (p === 'ER0') s = 'ər'
    else if (p === 'IY0' || (p === 'IY2' && !next)) s = 'i'
    else if (/^(IY|UW)[02]$/.test(p) && isVowel(next)) s = s[0] // reality
    else if (/^(IY|UW)/.test(p) && next === 'R') s = p[0] === 'I' ? 'ɪ' : 'ʊ' // here、poor
    return (stress.get(i) ?? '') + s
  }).join('')
}

// ---------- 难音 ----------
const V = 'ɑæʌɔaeɜɪioʊuə'
// 越靠前越难。r 只在元音前提示，l 只在元音后提示，词尾的 -er 不提示
const HARDS: [string, RegExp][] = [
  ['th', /θ/], ['dh', /ð/], ['v', /v/], ['ae', /æ/], ['er', RegExp(`r(?=[ˈˌ]?[${V}])`)], ['el', RegExp(`l(?![ˈˌ]?[${V}j])`)],
]
// 这两个太常见，没有更难的音时才提示
const EASY: [string, RegExp][] = [
  ['z', RegExp(`z(?=[ˈˌ]?[${V}])`)], ['ih', RegExp(`^ˈ?[^ˈ${V}]+ɪ[^r${V}]+$`)],
]
function hard(ipa: string): string[] {
  const hit = ([k, re]: [string, RegExp]) => (re.test(ipa) ? [{ k, at: ipa.search(re) }] : [])
  const found = HARDS.flatMap(hit)
  return (found.length ? found.slice(0, 2).sort((a, b) => a.at - b.at) : EASY.flatMap(hit).slice(0, 1)).map((x) => x.k)
}

/** 用户或 AI 改过的音标：统一写法，并重新找难音。 */
export function enFrom(ipa: string): Pick<Word, 'r' | 'h'> {
  const r = ipa.normalize('NFC').replace(/[/[\]]/g, '').replace(/['’]/g, 'ˈ').replace(/,/g, 'ˌ').replace(/:/g, 'ː').replace(/g/g, 'ɡ')
    .replace(/ɹ/g, 'r').replace(/ɛ/g, 'e').replace(/ɚ/g, 'ər').replace(/ɝː?/g, 'ɜːr').replace(/\s+/g, ' ').trim()
  const h = hard(r)
  return h.length ? { r, h } : { r }
}

// ---------- 查词 ----------
// 词典里没有，或者词典的第一个读音不是歌里常用的
const FIX = new Map(Object.entries({
  an: 'AH0 N', and: 'AE1 N D', "an'": 'AH0 N', "n'": 'AH0 N', "'n'": 'AH0 N', was: 'W AH1 Z', "wasn't": 'W AH1 Z AH0 N T',
  every: 'EH1 V R IY0', everyday: 'EH1 V R IY0 D EY2', different: 'D IH1 F R AH0 N T', really: 'R IY1 AH0 L IY0',
  without: 'W IH0 DH AW1 T', within: 'W IH0 DH IH1 N', wanted: 'W AA1 N T IH0 D', even: 'IY1 V AH0 N', soft: 'S AO1 F T', coffee: 'K AO1 F IY0',
  perfect: 'P ER1 F IH0 K T', sometimes: 'S AH1 M T AY2 M Z', wound: 'W UW1 N D', yours: 'Y AO1 R Z', yourself: 'Y AO0 R S EH1 L F', minute: 'M IH1 N IH0 T', "you're": 'Y UH1 R', "y'all": 'Y AO1 L', ya: 'Y AH0',
  gonna: 'G AO1 N AH0', gon: 'G AO1 N', "gon'": 'G AO1 N', kinda: 'K AY1 N D AH0', lemme: 'L EH1 M IY0', outta: 'AW1 T AH0',
  tryna: 'T R AY1 N AH0', imma: 'AY1 M AH0', "i'ma": 'AY1 M AH0', nothin: 'N AH1 TH IH0 N', lovin: 'L AH1 V IH0 N',
  cuz: 'K AH0 Z', "'cuz": 'K AH0 Z', coz: 'K AH0 Z', "'coz": 'K AH0 Z', "lil'": 'L IH1 L', "o'": 'AH0', "th'": 'DH AH0',
  "'fore": 'F AO1 R', "'neath": 'N IY1 TH', "'gainst": 'G EH1 N S T', "rock'n'roll": 'R AA2 K AH0 N R OW1 L',
  live: 'L IH1 V', use: 'Y UW1 Z', tear: 'T IH1 R', tears: 'T IH1 R Z', read: 'R IY1 D', lead: 'L IY1 D', wind: 'W IH1 N D',
  ok: 'OW2 K EY1', luv: 'L AH1 V', ur: 'Y AO1 R', nite: 'N AY1 T', thru: 'TH R UW1',
}))
// 写法相同、读音不同的词：[词, 前一个词, 后一个词, 读音]
const BY_CONTEXT: [string, RegExp, RegExp, string][] = [
  ['lives', /^(the|my|your|our|their|his|her|these|those|all|many|other|two|nine|past)$/, /^/, 'L AY1 V Z'],
  ['close', /^/, /^(my|your|the|his|her|our|their|it|this|that|these|those|me|them|'em)$/, 'K L OW1 Z'],
  ['use', /^(no|the|any)$/, /^/, 'Y UW1 S'],
  ['used', /^/, /^to$/, 'Y UW1 S T'],
  ['excuse', /^/, /^(me|my|us)$/, 'IH0 K S K Y UW1 Z'],
  ['tear', /^/, /^(me|us|you|it|them|down|apart|up|out|off|away|through|my|your|our|the|this)$/, 'T EH1 R'],
  ['tears', /^/, /^(me|us|you|it|them|down|apart|my|your|our)$/, 'T EH1 R Z'],
  ['read', /^(have|had|has|i've|you've|we've|never|already)$/, /^/, 'R EH1 D'],
  ['wind', /^/, /^(up|down|back)$/, 'W AY1 N D'],
  ['am', /^\d+$/, /^/, 'EY2 EH1 M'],
]
// 哼唱的语气词，字母可以任意拖长
const HUM: [RegExp, string][] = [
  [/^oo+h*$/, 'UW1'], [/^oh+$/, 'OW1'], [/^a+h+$/, 'AA1'], [/^u+h+$/, 'AH1'], [/^e+h+$/, 'EH1'], [/^ye+a+h*$/, 'Y AE1'], [/^wh?o+a+h*$/, 'W OW1'],
  [/^he+y+$/, 'HH EY1'], [/^hu+h+$/, 'HH AH1'], [/^wo{2,}h*$/, 'W UW1'], [/^ayy+$/, 'EY1'], [/^mm+$/, 'M :'], [/^hm+$/, 'HH M :'], [/^mh+m+$/, 'M HH M :'], [/^s+hh+$/, 'SH :'],
]

const add = (tail: string) => (p: Phones) => [...p, ...tail.split(' ')]
const weak = (tail: string) => (p: Phones) => [...p, ...(isVowel(p.at(-1)) ? [] : ['AH0']), tail]
const addS = (p: Phones) => add(/^([SZ]H?|CH|JH)$/.test(p.at(-1)!) ? 'IH0 Z' : /^([PTKF]|TH)$/.test(p.at(-1)!) ? 'S' : 'Z')(p)
const addD = (p: Phones) => add(/^[TD]$/.test(p.at(-1)!) ? 'IH0 D' : /^([PKFS]|SH|CH|TH)$/.test(p.at(-1)!) ? 'T' : 'D')(p)
const SUFFIX: [string, (p: Phones) => Phones][] = [
  ["'s", addS], ["s'", addS], ["n't", add('AH0 N T')], ["'ll", weak('L')], ["'ve", weak('V')], ["'d", addD], ["'re", add('ER0')],
  ['es', addS], ['s', addS], ['ed', addD], ['ing', add('IH0 NG')], ['in', add('IH0 N')], ['er', add('ER0')], ['est', add('IH0 S T')],
  ['ly', (p) => add('L IY0')(p.at(-1) === 'L' ? p.slice(0, -1) : p)], ['ness', add('N AH0 S')], ['less', add('L AH0 S')],
  ['ful', add('F AH0 L')], ['able', add('AH0 B AH0 L')], ['ish', add('IH0 SH')], ['y', add('IY0')],
]
const minor = (p: Phones) => p.map((x) => x.replace('1', '2'))

/** 按拼写猜读音，只给词典和构词规则都查不到的生造词用。结果是猜的，不保证对。 */
const SPELL = (
  'tion SH AH0 N;sion ZH AH0 N;ture$ CH ER0;ous$ AH0 S;eigh EY;igh AY;ough OW;augh AO;tch CH;dge JH;^kn N;^wr R;^gn N;^x Z;ck K;ch CH;sh SH;th TH;ph F;' +
  'wh W;qu K W;ng$ NG;nk NG K;ee IY;ea IY;ie IY;oo UW;ou AW;ow$ OW;ow AW;oa OW;oe$ OW;a[iy] EY;ey$ IY;e[iy] EY;a[uw] AO;o[iy] OY;[eu]e$ UW;e[uw] UW;' +
  'are$ EH R;ire$ AY ER0;ore$ AO R;ure$ UH R;ar(?![aeiouy]) AA R;or(?![aeiouy]) AO R;[eiu]r(?![aeiouy]) ER;(?<=[^aeiou])le$ AH0 L;' +
  'a(?=[^aeiouwxy]e$) EY;e(?=[^aeiouwxy]e$) IY;[iy](?=[^aeiouwxy]e$) AY;o(?=[^aeiouwxy]e$) OW;u(?=[^aeiouwxy]e$) UW;(?<=[aeiouy].*)e$;' +
  '(?<=^[^aeiou]+)y$ AY;y$ IY;y(?=[aeiou]) Y;y IH;a$ AH0;[ei]$ IY;o$ OW;u$ UW;a AE;e EH;i IH;o AA;u AH;' +
  'c(?=[eiy]) S;g(?=e$) JH;[ckq] K;h HH;j JH;x K S;b B;d D;f F;g G;l L;m M;n N;p P;r R;s S;t T;v V;w W;z Z'
).split(';').map((rule): [RegExp, Phones] => {
  const [spelling, ...phones] = rule.split(' ')
  return [RegExp(spelling, 'y'), phones]
})
function guess(word: string): Phones | undefined {
  const w = word.replace(/[^a-z]/g, '').replace(/([^aeiou])\1/g, '$1')
  const out: Phones = []
  for (let i = 0; i < w.length;) {
    for (const [re, phones] of SPELL) {
      re.lastIndex = i
      if (!re.test(w)) continue
      out.push(...phones)
      i = re.lastIndex
      break
    }
  }
  // 重音：两个音节放第一个，更长的放倒数第二个；其余的短元音弱化成 ə
  const open = out.flatMap((p, i) => (p in VOWEL ? [i] : []))
  if (!open.length) return
  const main = open.at(open.length < 3 ? 0 : -2)
  return out.map((p, i) => (!(p in VOWEL) ? p : i === main ? p + '1' : /^(AE|EH|AA|AH)$/.test(p) ? 'AH0' : p + '0'))
}

// ---------- 数字 ----------
const ONES = ('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen ' +
  'eighteen nineteen').split(' ')
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const ORDINAL: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' }
function count(n: number): string {
  const rest = (unit: number) => (n % unit ? ' ' + count(n % unit) : '')
  if (n < 20) return ONES[n]
  if (n < 100) return TENS[Math.floor(n / 10) - 2] + rest(10)
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + rest(100)
  return count(Math.floor(n / 1000)) + ' thousand' + rest(1000)
}
/** 数字按英语念出来；太大的返回空。 */
function spell(t: string): string {
  if (t === '24/7') return 'twenty four seven'
  const [, digits, tail] = t.match(/^([\d,]+)(.*)$/)!
  const n = Number(digits.replace(/,/g, ''))
  if (n >= 1e6) return ''
  const low = n % 100
  const year = /^(1[1-9]|20)\d\d$/.test(digits) && n % 1000 > 9
  const words = (year ? `${count(Math.floor(n / 100))} ${low ? (low < 10 ? 'oh ' : '') + count(low) : 'hundred'}` : count(n)).split(' ')
  const last = words.pop()!
  if (/^(st|nd|rd|th)$/i.test(tail)) return [...words, ORDINAL[last] ?? last.replace(/y$/, 'ie') + 'th'].join(' ')
  if (/^s$/i.test(tail)) return [...words, last + "'s"].join(' ')
  return [...words, last, ...(tail ? [tail[0].toLowerCase() + '.m.'] : [])].join(' ')
}

// ---------- 词性：只标封闭词类 ----------
const POS = new Map(Object.entries({
  冠词: 'the a an',
  代词: 'i you he she it we they me him us them my your his her its our their mine yours hers ours theirs myself yourself himself herself itself ' +
    "ourselves yourselves themselves somebody someone something anybody anyone anything everybody everyone everything nobody nothing who whom y'all ya",
  介词: 'of at from with without into onto upon among between beneath during toward towards against through on in for by under',
  连词: "and or but if because 'cause 'cuz 'coz although unless",
  助动词: "will would can could shall should must might won't wouldn't can't cannot couldn't shouldn't mustn't don't doesn't didn't",
  限定词: 'every',
  副词: 'never always ever not very again forever maybe',
  数词: 'two three four five six seven eight nine ten hundred thousand million',
}).flatMap(([p, words]) => words.split(' ').map((w) => [w, p])))
const NOUN_AHEAD = /^(the|a|an|my|your|his|her|our|their|this|that|these|those|you|me|him|them|us|it|where|what|every)$/
const AUX = /^(am|are|is|was|were|do|does|did|will|would|can|could|should|have|has|had|'d|'s)$/
function posOf(key: string, next: string, first: boolean): string | undefined {
  if (key === 'to') return NOUN_AHEAD.test(next) ? '介词' : undefined // 后面接动词时是不定式，不标
  if (key === 'where' || key === 'when') return !first && next && !AUX.test(next) ? '连词' : undefined // 疑问句里是副词
  if (/^(am|are|is|was|were)$/.test(key)) return /..(?<!th)in[g']$/.test(next) ? '助动词' : undefined // 只有进行时才确定
  const p = POS.get(key)
  if (p === '介词' && /^(|and|or|but|in|on|over|up|down|now)$/.test(next)) return // come on、in and out 里是副词
  return p ?? (/^\d/.test(key) ? '数词' : HUM.some(([re]) => re.test(key)) ? '叹词' : undefined)
}

// ---------- 切词 ----------
const L = '\\p{Script=Latin}'
const Q = "'’‘ʼ´`＇" // 歌词里会出现的各种撇号
const TOKEN = RegExp([
  '(?<space>\\s+)',
  '(?<num>24/7|(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:(?:st|nd|rd|th|s|am|pm)(?![\\p{L}\\d]))?)',
  `(?<word>(?:${L}\\.){2,}|[${Q}]?${L}[${L}\\p{M}]*(?:[${Q}‐‑-]${L}[${L}\\p{M}]*)*[${Q}]?)`,
  `(?<mark>[\\p{P}\\p{S}\\p{C}](?:(?![${Q}]${L})[\\p{P}\\p{S}\\p{C}\\p{M}])*)`,
  `[^\\s\\p{P}\\p{S}\\p{C}${L}\\d]+`, // 别的文字
].join('|'), 'giu')
const MAX = 40 // 再长的不是单词，不推读音，免得卡住
const APOS = RegExp(`[${Q}]`, 'g')
/** 查表用的写法：小写、直引号、去掉变音符号。 */
const plain = (s: string) => s.replace(APOS, "'").replace(/[‐‑]/g, '-').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const LINK = /^(a|an|and|in|on|it|of|up|out|off|us|is|at|away|again|over|all)$/

export function makeEn(dict: Record<string, string>): Reader {
  const cache = new Map<string, Phones | undefined>()

  function direct(w: string): Phones | undefined {
    const fixed = FIX.get(w)
    if (fixed) return fixed.split(' ')
    const syllable = w.match(/^(sh|[bdfghklmnprtwyz])a+h?$/) // la、na、da、sha……
    if (syllable) return [syllable[1] === 'h' ? 'HH' : syllable[1].toUpperCase(), 'AA1']
    const p = (HUM.find(([re]) => re.test(w))?.[1] ?? dict[w])?.replace(/([CZ]H|JH) AH0 W /, '$1 UW0 ').split(' ') // usually
    if (!p) return
    // 词典把弱读的 ɪ 大多记成 ə，按拼写改回来：receive、voices、ticket、damage
    if (p[1] === 'AH0' && /^[bdr]e/.test(w)) p[1] = 'IH0'
    if (/(age|[cgsxz]es|[^aeiour]e[dt]|[^aeiou]i[st]|i[cs]e|ine)s?$/.test(w)) {
      const last = p.length - 1 - [...p].reverse().findIndex(isVowel)
      if (p[last] === 'AH0') p[last] = 'IH0'
    }
    if (p[0] === 'AH0' && /^un(?!til|less)/.test(w)) p[0] = 'AH2' // unhappy
    return /a[uw]|ough|all(s|ed|en|er|ing)?$/.test(w) ? p.map((x) => (x === 'AA1' ? 'AO1' : x)) : p // caught、bought、falling
  }

  function find(w: string): Phones | undefined {
    if (!cache.has(w)) {
      cache.set(w, undefined) // 防止绕圈
      cache.set(w, derive(w))
    }
    return cache.get(w)
  }

  function derive(w: string): Phones | undefined {
    const ing = w.endsWith("in'") && find(w.slice(0, -1) + 'g')
    if (ing) return [...ing.slice(0, -1), 'N']
    const hit = direct(w)
    if (hit || w.length < 3 || w.length > MAX) return hit
    if (w.endsWith("'") || w.startsWith("'")) {
      const bare = find(w.replace(/^'|'$/g, ''))
      if (bare) return bare
    }
    if (/(.)\1\1/.test(w)) {
      // 拖长的写法：goood 先试双写，sooo、babyyy 先试单写
      const tries = [w.replace(/(.)\1{2,}/g, '$1$1'), w.replace(/(.)\1{2,}/g, '$1')]
      if (/([aiouyh])\1\1$/.test(w)) tries.reverse()
      const short = find(tries[0]) ?? find(tries[1])
      if (short) return short
    }
    const twice = w.match(/^(.{2,}?)\1+$/) // lalala、yeahyeah
    const unit = twice && find(twice[1])
    if (unit) return Array.from({ length: w.length / twice[1].length }, (_, i) => (i ? minor(unit) : unit)).flat()
    // 先找词典里就有的词干；没有再试合成词；最后才允许词干本身也是推出来的
    const built = inflect(w, direct) ?? compound(w) ?? inflect(w, find)
    if (built) return built
    const root = /^(un|re)/.test(w) && w.length > 5 && find(w.slice(2))
    if (root) return [...(w[0] === 'u' ? ['AH2', 'N'] : ['R', 'IY2']), ...root]
    if (/(.)\1$/.test(w)) return find(w.slice(0, -1)) // heyy
  }

  function inflect(w: string, look: (w: string) => Phones | undefined): Phones | undefined {
    for (const [tail, attach] of SUFFIX) {
      const base = w.slice(0, -tail.length)
      if (!w.endsWith(tail) || base.length < 2) continue
      // 去掉词尾后还原：lov(e)、hug(g)、cit(y)
      for (const x of [base, base + 'e', base.replace(/([^aeiou])\1$/, '$1'), base.replace(/i$/, 'y')]) {
        const p = x !== w && look(x)
        if (p) return attach(p)
      }
    }
  }

  /** 合成词：从中间往两边找能拆成两个词的位置。 */
  function compound(w: string): Phones | undefined {
    const cuts = Array.from({ length: Math.max(0, w.length - 5) }, (_, i) => i + 3).sort((a, b) => Math.abs(a - w.length / 2) - Math.abs(b - w.length / 2))
    for (const at of cuts) {
      const [a, b] = [direct(w.slice(0, at)), direct(w.slice(at))]
      if (a && b) return [...a, ...minor(b)]
    }
  }

  /** 一个词可能要分几段读：da-da、1989。 */
  function parts(key: string, t: string): Phones[] {
    const whole = find(key)
    if (whole) return [whole]
    if (key.includes('-')) return key.split('-').flatMap((x) => parts(x, x))
    if (/^[A-Z]{2,5}$/.test(t) && !/[AEIOUY]/.test(t)) return [...key].map((c) => direct(c + '.')!) // 缩写按字母读
    const p = key.length <= MAX && guess(key)
    return p ? [p] : []
  }

  return (text) => {
    const out: Piece[] = []
    const keys: string[] = [] // 和 out 对齐
    const says: Phones[][] = []
    const push = (piece: Piece, key = '', say: Phones[] = []) => {
      out.push(piece)
      keys.push(key)
      says.push(say)
    }
    let quoted = false // 前面有还没闭合的单引号
    for (const m of text.matchAll(TOKEN)) {
      let t = m[0]
      const { space, num, word, mark: sign } = m.groups!
      if (space) {
        if (space.length > 1 && out.length && m.index + space.length < text.length) push(null)
      } else if (sign) push(mark(t))
      else if (num) push({ t, r: '', m: '' }, t, spell(t).split(' ').flatMap((w) => [find(w) ?? []]))
      else if (!word) push({ t, r: '', m: '' })
      else {
        let key = plain(t)
        if (key[0] === "'" && !direct(key) && !direct(key.replace(/'$/, ''))) {
          push(mark(t[0]))
          quoted = true
          t = t.slice(1)
          key = key.slice(1)
        }
        const close = quoted && key.endsWith("'") && !(key.endsWith("in'") && find(key.slice(0, -1) + 'g'))
        const body = close ? t.slice(0, -1) : t
        if (close) key = key.slice(0, -1)
        push({ t: body, r: '', m: '' }, key, parts(key, body))
        if (close) {
          push(mark(t.slice(-1)))
          quoted = false
        }
      }
    }
    const start = keys.findIndex(Boolean)
    let linked = false
    out.forEach((w, i) => {
      if (!w || w.mark) return
      const key = keys[i]
      const near = keys[i + 1] ?? '' // 中间有标点或停顿时为空
      const context = BY_CONTEXT.find(([k, before, after]) => k === key && before.test(keys[i - 1] ?? '') && after.test(near))
      if (context) says[i] = [context[3].split(' ')]
      if (key === 'the') {
        let j = i + 1
        while (j < says.length && !says[j].length) j++
        if (isVowel(says[j]?.[0][0])) says[i] = [['DH', 'IY0']]
      }
      w.r = says[i].map(toIpa).join(/^\d/.test(key) ? ' ' : '-')
      const p = posOf(key, near, i === start)
      if (p) w.p = p
      const h = hard(w.r)
      // 连读到处都有，一行只提示一处，而且只在没有别的难音时
      if (!h.length && !linked && LINK.test(near) && /^([BDFGKLMNPSTVZ]|[CSTZJ]H|NG|DH)$/.test(says[i].at(-1)?.at(-1) ?? '')) {
        h.push('join')
        linked = true
      }
      if (h.length) w.h = h
    })
    return out
  }
}
