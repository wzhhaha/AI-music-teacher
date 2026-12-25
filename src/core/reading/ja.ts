// 日语：kuromoji 分词 → 合并成适合学习的词 → 假名 → 罗马音。分词器由调用方加载好词典后传进来。
import type { IpadicFeatures } from 'kuromoji'
import type { Word } from '../words'
import { MARKS, mark, type Piece, type Reader } from './types'

export type KuromojiToken = IpadicFeatures
export interface Tokenizer { tokenize(text: string): KuromojiToken[] }

// ———— 可以随时补充的表 ————

/** 词典没有或选错读音的词。分词后按整词匹配（最多四段拼起来），所以也能修正被切碎的词。 */
const WORDS = new Map(Object.entries<string>({
  // 单个汉字：歌词里的常用读法
  頬: 'ほほ', 側: 'そば', 傍: 'そば', 他: 'ほか', 後: 'あと', 身体: 'からだ', 一目: 'ひとめ',
  // 词典按“数字＋量词”切，读音不规则
  一人: 'ひとり', 二人: 'ふたり', 一人一人: 'ひとりひとり', 一晩: 'ひとばん', 一粒: 'ひとつぶ', 二十歳: 'はたち',
  二日: 'ふつか', 三日: 'みっか', 四日: 'よっか', 五日: 'いつか', 六日: 'むいか', 七日: 'なのか', 八日: 'ようか', 九日: 'ここのか', 十日: 'とおか', 二十日: 'はつか',
  // 复合词
  宝物: 'たからもの', 明後日: 'あさって', 行き先: 'いきさき', 何でも: 'なんでも', なんでも: 'なんでも',
  夏空: 'なつぞら', 冬空: 'ふゆぞら', 夜風: 'よかぜ', 雨音: 'あまおと', 欠けら: 'かけら',
  // 全用假名写时会被切碎
  ...Object.fromEntries('とびら むこう かけら なみだ きもち みらい せかい きせき おもいで さいご てのひら ゆびさき だいすき だいきらい たいせつ ひとりぼっち'.split(' ').map((k) => [k, k])),
}))
/** 词典不认识的写法，换成它认识的同音写法再分词；显示仍用原文。 */
const SPELL: [RegExp, string][] = [
  [/彷徨(?=[わいうえおっ])/g, 'さまよ'], [/揺蕩(?=[わいうえおっ])/g, 'たゆた'], [/(?:微笑|嗤)(?=[わいうえおっ])/g, '笑'],
  [/響(?=め[かきくけこい])/g, 'どよ'], [/騒(?=め[かきくけこい])/g, 'ざわ'], [/眩(?=め[かきくけこい])/g, 'くる'],
  [/煌(?=[かきくけこい])/g, '煌め'], [/失(?=く)/g, '亡'], [/千切(?=れ)/g, 'ちぎ'], [/変(?=われ[るたてばなず])/g, '替'],
  [/愛お(?=し)/g, 'いとお'], [/黄昏(?=れ)/g, 'たそが'], [/貴女/g, '貴方'], [/(?<=って)なん(?=だ)/g, '何'],
]
/** 动词选错的读音：[原形, 错的开头, 对的开头] */
const VERBS = [['抱く', 'イダ', 'ダ'], ['行く', 'ユ', 'イ'], ['瞬く', 'マバタ', 'マタタ']]
/** 歌词里几乎总是命令形，词典却当成名词 */
const ORDER = new Set(['届け', '立て'])

// ———— 假名 → 罗马音 ————

const hira = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96))
const kata = (s: string) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96))
const KANA = /^[ぁ-ゖァ-ヺー]+$/

const ROMA: Record<string, string> = {
  シ: 'shi', チ: 'chi', ツ: 'tsu', フ: 'fu', ジ: 'ji', ヂ: 'ji', ヅ: 'zu', ヤ: 'ya', ユ: 'yu', ヨ: 'yo', ワ: 'wa', ヰ: 'i', ヱ: 'e', ヲ: 'o', ン: 'n',
  ャ: 'ya', ュ: 'yu', ョ: 'yo', ァ: 'a', ィ: 'i', ゥ: 'u', ェ: 'e', ォ: 'o', ヮ: 'wa', ヴ: 'vu', ヵ: 'ka', ヶ: 'ka',
}
const ROWS = { '': 'アイウエオ', k: 'カキクケコ', g: 'ガギグゲゴ', s: 'サシスセソ', z: 'ザジズゼゾ', t: 'タチツテト', d: 'ダヂヅデド', n: 'ナニヌネノ', h: 'ハヒフヘホ', b: 'バビブベボ', p: 'パピプペポ', m: 'マミムメモ', r: 'ラリルレロ' }
for (const [c, row] of Object.entries(ROWS)) [...row].forEach((k, i) => (ROMA[k] ??= c + 'aiueo'[i]))
/** 和小写元音拼成一个音时的辅音，如 ファ fa、チェ che */
const MIX: Record<string, string> = { ウ: 'w', ク: 'kw', グ: 'gw', フ: 'f', ツ: 'ts', ヴ: 'v', ス: 's', ズ: 'z', シ: 'sh', チ: 'ch', ジ: 'j', イ: 'y', キ: 'ky', ニ: 'ny', ヒ: 'hy', テ: 't', デ: 'd', ト: 't', ド: 'd' }
const MIXED = /^(?:[ウクグフツヴスズ][ァィェォ]|[シチジイキニヒ]ェ|[テデ]ィ|[トド]ゥ)/
const MACRON: Record<string, string> = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' }

/** 片假名 → 罗马音。长音要先写成“ー”，“ウ”只读 u。 */
function romaji(q: string): string {
  let out = ''
  let stop = false // 前面有促音
  for (let i = 0; i < q.length; i++) {
    const c = q[i]
    const next = q[i + 1] ?? ''
    if (c === 'ッ') stop = true
    else if (c === 'ー') out = out.replace(/[aiueo]$/, (v) => MACRON[v])
    else {
      let s = ROMA[c] ?? ''
      if (/[ャュョ]/.test(next) && /[^aiueo]/.test(s) && !/[ァ-ォャュョヮ]/.test(c)) {
        const head = s.slice(0, -1)
        s = head + (/(?:sh|ch|j)$/.test(head) ? '' : 'y') + ROMA[next].at(-1)
        i++
      } else if (MIXED.test(c + next)) {
        s = MIX[c] + ROMA[next]
        i++
      } else if (/[ァィゥェォ]/.test(c) && out && (out.endsWith(s) || out.endsWith(MACRON[s]))) {
        // ねぇ、だぁ：小写元音只是把前面拖长
        if (s !== 'i') out = out.replace(/[aueo]$/, (v) => MACRON[v])
        else out += s
        continue
      }
      if (c === 'ン' && /^[aiueoy]/.test(ROMA[q[i + 1]] ?? '')) s += "'"
      if (stop && /^[^aiueo]/.test(s)) s = (s.startsWith('ch') ? 't' : s[0]) + s
      stop = false
      out += s
    }
  }
  return out
}

const LONG = /(?<=[オコゴソゾトドノホボポモヨロヲョォ])(?:ウ(?![ァィェォ])|オ)|(?<=[ウクグスズツヅヌフブプムユルュゥ])ウ(?![ァィェォ])|(?<=[アカガサザタダナハバパマヤラワャァ])ア|(?<=[エケゲセゼテデネヘベペメレェ])エ/g
/** 没有发音信息时，按写法找长音。verb：动词词尾的う要单独读（思う omou）。 */
const long = (q: string, verb = false) => (verb && q.endsWith('ウ') ? q.slice(0, -1).replace(LONG, 'ー') + 'ウ' : q.replace(LONG, 'ー'))

/** 难音 → 在发音里的写法。し、ち 只标词首，ん 只标后面的音会让它变化的，免得满屏都是。 */
const SOUNDS: [string, RegExp][] = [
  ['tsu', /ツ/], ['zu', /[ズヅ]/], ['jr', /[ラリルレロ]/], ['soku', /ッ./], ['long', /ー/], ['shi', /^シ(?![ャュョェ])/], ['chi', /^チ(?![ャュョェ])/],
  ['fu', /フ(?![ァィェォュ])/], ['yoon', /[^ァ-ォ][ャュョ]/], ['n', /ン(?=[カキクケコガギグゲゴパピプペポバビブベボマミムメモアイウエオヤユヨワハヒフヘホ])/],
]
const PARTICLES: Record<string, string> = { はワ: 'wa', へエ: 'he', をオ: 'wo' }
/** q：发音；t：原文，和 q 等长时用来找读音变了的助词。 */
function said(q: string, k: string, t = ''): Pick<Word, 'r' | 'k' | 'h'> {
  const r = romaji(q)
  if (!r) return { r }
  const found = SOUNDS.map(([key, re]) => [key, q.search(re)] as const).filter(([, at]) => at >= 0)
  if (t.length === q.length) [...t].forEach((c, i) => PARTICLES[c + q[i]] && found.push([PARTICLES[c + q[i]], i]))
  const h = [...new Set(found.sort((a, b) => a[1] - b[1]).map(([key]) => key))].slice(0, 4)
  return { r, k, ...(h.length && { h }) }
}

/** 单独出现时分不清词尾う是不是长音，这些常见动词按动词读 */
const O_VERBS = /^(?:おも|まよ|さまよ|ただよ|さそ|ひろ|あらそ|うつろ|つくろ|よそお|きそ|うしな)う$/
/** 已知正确读音（假名，按实际发音写）时，算出罗马音和难音。读音里可以用空格分词。不是假名就返回空的 r。 */
export function jaFrom(kana: string): Pick<Word, 'r' | 'k' | 'h'> {
  const parts = kana.normalize('NFKC').replace(/[〜～~]/g, 'ー').trim().split(/\s+/).map(hira)
  if (!parts.every((p) => KANA.test(p))) return { r: '' }
  const all = parts.map((p) => said(long(kata(p), O_VERBS.test(p)), p))
  const h = [...new Set(all.flatMap((x) => x.h ?? []))].slice(0, 4)
  return { r: all.map((x) => x.r).join(' '), k: parts.join(''), ...(h.length && { h }) }
}

// ———— 原文 → 送去分词的文字 ————

/** 送去分词的一个字符，以及它对应原文的哪一段。数字、半角假名、换过写法的词都不是一一对应的。 */
interface Cell { c: string; a: number; b: number; ruby?: { kana: string } }

const HAN = String.raw`[\p{Script=Han}ヶ]`
const MARK = MARKS.source
const JA = String.raw`(?!${MARK})[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}0-9０-９\u3099\u309a]`
// 汉字后面括号里的假名是歌词自带的注音；“ラララ”“ウォー”这类是和声，不算
const RUBY = String.raw`(?<=${HAN})[(（《〈](?!(?<one>.)\k<one>{2}|ウォ|イェ|ヘイ|うぉ|ああ|あー|おー)(?:[ぁ-ゖァ-ヺー]{1,5}|(?<=${HAN}{2}.)[ぁ-ゖァ-ヺー]{6,9})[)）》〉]`
// 夹在词中间的〜只是拖长：ず〜っと
const WAVE = String.raw`(?<=[ぁ-ゖァ-ヺー])[〜～](?=[っッ])`
const PART = new RegExp(String.raw`(?<ja>${JA}(?:${JA}|${RUBY}|${WAVE})*)|(?<gap>\s+)|(?<mark>(?:${MARK}|\p{Cf})(?:${MARK}|[\p{M}\p{Cf}])*)|(?:(?!${JA}|${MARK})[^\s\p{Cf}])+`, 'gsu')
const UNIT = /(?<num>[0-9０-９]+)|[(（《〈](?<ruby>[^)）》〉]+)[)）》〉]|[ｦ-ﾝ][ﾞﾟ]?|.[\u3099\u309a]?/gsu
const isHan = new RegExp(HAN, 'u')

/** 数字改写成汉字，读音和量词就都能交给词典。 */
function digits(s: string): string {
  if (s === '0' || /^0|.{9}/.test(s)) return [...s].map((d) => 'ゼロ,一,二,三,四,五,六,七,八,九'.split(',')[+d]).join('')
  let out = ''
  for (let n = +s, big = 0; n; n = Math.floor(n / 10000), big++) {
    const four = [...String(n % 10000)].reverse().map((d, i) => (d === '0' ? '' : (d === '1' && i ? '' : '〇一二三四五六七八九'[+d]) + ['', '十', '百', '千'][i])).reverse().join('')
    if (four) out = four + (big ? '万' : '') + out
  }
  return out
}

function cellsOf(text: string, at: number): Cell[] {
  let cells: Cell[] = []
  for (const m of text.matchAll(UNIT)) {
    const a = at + m.index
    if (m.groups!.ruby) {
      const ruby = { kana: m.groups!.ruby }
      for (let i = cells.length - 1; i >= 0 && !cells[i].ruby && isHan.test(cells[i].c); i--) cells[i].ruby = ruby
      continue
    }
    let s = m[0].replace(/[〜～]/, 'ー').normalize('NFKC')
    if (/^[ゝヽゞヾ]$/.test(s) && cells.length) s = (cells.at(-1)!.c + (/[ゞヾ]/.test(s) ? '\u3099' : '')).normalize('NFC') // こゝろ
    for (const c of (m.groups!.num ? digits(s) : s).split('')) cells.push({ c, a, b: a + m[0].length })
  }
  for (const [re, to] of SPELL)
    for (const m of [...cells.map((x) => x.c).join('').matchAll(re)].reverse()) {
      const old = cells.slice(m.index, m.index + m[0].length)
      if (old.some((x) => x.ruby)) continue
      const span = { a: old[0].a, b: old.at(-1)!.b }
      cells = [...cells.slice(0, m.index), ...to.split('').map((c) => ({ c, ...span })), ...cells.slice(m.index + old.length)]
    }
  return cells
}

// ———— 分词结果的整理 ————

interface Tok {
  s: number // 在 cells 里的范围
  e: number
  t: string
  pos: string
  sub: string // 词性细分
  stem: boolean // 后面能接な的词干：静か、よう、みたい、～そう
  type: string // 活用类型
  form: string // 活用形
  base: string
  k: string // 显示用的假名；空 = 不知道读音
  q: string // 发音（片假名，长音写成ー）
  odd: boolean // 词典里没有
}
const isNum = (x?: Tok) => x?.sub === '数'
const isVerb = (x: Tok) => x.pos === '動詞'
const flexes = (x: Tok) => isVerb(x) || x.pos === '形容詞' || x.pos === '助動詞'
/** 接在词尾的そう：泣きそう */
const isLike = (x: Tok) => x.sub === '接尾' && x.stem
const setKana = (x: Tok, k: string) => ((x.k = k), (x.q = long(kata(k), isVerb(x))), x)

function toTok(x: KuromojiToken, s: number, prev?: Tok): Tok {
  const t = x.surface_form
  const own = KANA.test(t)
  const tok: Tok = {
    s, e: s + t.length, t, pos: x.pos, sub: x.pos_detail_1, stem: /動詞語幹/.test(x.pos_detail_1 + x.pos_detail_2),
    type: x.conjugated_type, form: x.conjugated_form, base: x.basic_form, k: '', q: '', odd: x.word_type === 'UNKNOWN',
  }
  if (t === '々' && prev) return Object.assign(tok, { k: prev.k, q: prev.q })
  let k = own ? kata(t) : (x.reading ?? '')
  if (!KANA.test(k)) return tok
  for (const [base, from, to] of VERBS) if (x.basic_form === base && k.startsWith(from)) k = to + k.slice(from.length)
  const p = x.pronunciation ?? ''
  const same = p.length === k.length
  // 助词 は、へ、を 按实际发音写
  k = [...k].map((c, i) => (c === 'ヲ' || (same && ((c === 'ハ' && p[i] === 'ワ') || (c === 'ヘ' && p[i] === 'エ'))) ? { ヲ: 'オ', ハ: 'ワ', ヘ: 'エ' }[c]! : c)).join('')
  tok.k = own && !/[ぁ-ゖ]/.test(t) ? k : hira(k)
  // 发音里的ー来自词典，比按写法猜准；ei、ii 不算长音
  tok.q = same ? [...k].map((c, i) => (p[i] === 'ー' && c !== 'イ' ? 'ー' : c)).join('') : long(k, isVerb(tok))
  return tok
}

/** 把几段并成一个词，词性用最后一段的；最后是词尾（二人、貴方達）时，细分用第一段的。 */
function fuse(list: Tok[]): Tok {
  const last = list.at(-1)!
  return { ...last, s: list[0].s, t: list.map((x) => x.t).join(''), sub: last.sub === '接尾' ? list[0].sub : last.sub }
}

/** 歌词自带的注音盖过词典的读音。 */
function useRuby(toks: Tok[], cells: Cell[]): Tok[] {
  for (let s = 0; s < cells.length; s++) {
    const ruby = cells[s].ruby
    if (!ruby) continue
    let e = s
    while (cells[e]?.ruby === ruby) e++
    const first = toks.findIndex((x) => x.e > s)
    const last = toks.findIndex((x) => x.e >= e)
    // 括号前连着几个词时（今 運命（さだめ）），先找读音对得上的；对不上就看最后一个字像不像单独的词
    let from = toks[last].t.length > 1 || /^(?:代名詞|副詞可能|接尾)$/.test(toks[last - 1]?.sub ?? '') ? last : first
    for (let i = last; i >= first; i--) if (toks[last].e === e && toks.slice(i, last + 1).map((x) => kata(x.k)).join('') === kata(ruby.kana)) from = i
    const one = fuse(toks.slice(from, last + 1))
    let k = ''
    for (let i = one.s; i < one.e; i++) {
      const { c, ruby: own } = cells[i]
      if (own && (i === one.s || cells[i - 1].ruby !== own)) k += own.kana
      else if (!own) k += KANA.test(c) ? c : '?'
    }
    if (!k.includes('?')) toks = [...toks.slice(0, from), setKana(one, k), ...toks.slice(last + 1)]
    s = e - 1
  }
  return toks
}

/** 按上下文修正读音和词性。 */
function repair(toks: Tok[]): Tok[] {
  const out: Tok[] = []
  for (let i = 0; i < toks.length; i++) {
    const x = toks[i]
    const prev = out.at(-1)
    const next = toks[i + 1]
    let n = 4
    if (isNum(prev) || (x.sub === '接尾' && x.t !== '色')) n = 0
    for (; n > 0; n--) {
      const part = toks.slice(i, i + n)
      const k = part.length === n && WORDS.get(part.map((p) => p.t).join(''))
      if (!k) continue
      out.push(setKana({ ...fuse(part), pos: '名詞', sub: isNum(x) || x.sub === '代名詞' || n === 1 ? x.sub : '一般', type: '*', form: '*' }, k))
      i += n - 1
      break
    }
    if (n) continue
    if (x.t === '何' && next && (/^[のとてで]$/.test(next.t) || next.base === 'だ')) setKana(x, 'なん')
    else if (x.t === '君' && x.sub === '接尾' && prev?.sub !== '固有名詞') Object.assign(setKana(x, 'きみ'), { sub: '代名詞' })
    else if (x.t === '今' && x.pos === '接頭詞') Object.assign(setKana(x, 'いま'), { pos: '名詞', sub: '副詞可能' })
    else if (x.t === '時' && x.sub === '接尾' && !isNum(prev)) Object.assign(setKana(x, 'とき'), { sub: '一般' })
    else if (x.t === '色' && x.sub === '接尾') setKana(x, 'いろ')
    else if (x.t === '風' && /^[そこあど]んな$/.test(prev?.t ?? '')) setKana(x, 'ふう')
    else if (x.t === '中' && x.sub === '接尾' && isNum(toks[i - 2])) setKana(x, 'じゅう')
    if (prev) count(prev, x)
    // “恋して”会被当成形容词“恋しい”
    if (x.t === '恋し' && next && /^(?:て|た|ちゃ)/.test(next.t)) Object.assign(x, { pos: '動詞', form: '連用形' })
    // 句尾的“いい”会被当成“言い”
    if (x.t === 'いい' && isVerb(x) && !/動詞$/.test(next?.pos ?? '')) Object.assign(x, { pos: '形容詞', base: 'いい', form: '基本形' })
    // 死んじゃう 会被切成 死ん|じゃ|う
    if (x.t === 'う' && x.pos === '感動詞' && prev?.t === 'じゃ') {
      Object.assign(prev, { e: x.e, t: 'じゃう', pos: '動詞', sub: '非自立', base: 'じゃう', k: 'じゃう', q: 'ジャウ' })
      continue
    }
    // 单独一个假名开头时，助词会被当成语气停顿或连词；“である”除外
    if (/^[とがで]$/.test(x.t) && x.pos !== '助詞' && !/^あ/.test(next?.t ?? '')) Object.assign(x, { pos: '助詞', sub: '格助詞' })
    // “いたんだ”会被当成“痛んだ”，“てたんだ”会被切成 て|たん|だ
    if (/^い?たん$/.test(x.t) && next?.base === 'だ') {
      const short = x.t === 'たん'
      if (short && prev?.t === 'て') Object.assign(prev, { pos: '動詞', sub: '非自立', base: 'てる', form: '連用形' })
      const t = x.t.slice(0, -1)
      out.push({ ...x, e: x.e - 1, t, pos: short ? '助動詞' : '動詞', sub: /^[てで]$/.test(prev?.t ?? '') ? '非自立' : '自立', type: '特殊・タ', form: '基本形', base: 'た', k: t, q: kata(t) })
      Object.assign(x, { s: x.e - 1, t: 'ん', pos: '名詞', sub: '非自立', base: 'ん', k: 'ん', q: 'ン' })
      next.type = '特殊・ダ'
    }
    if (ORDER.has(x.t) && x.pos === '名詞' && (!next || next.pos === '助詞') && next?.sub !== '格助詞') Object.assign(x, { pos: '動詞', sub: '自立', form: '命令ｅ' })
    out.push(x)
  }
  return out
}

const SOFT: Record<string, string> = { は: 'ばぱ', ひ: 'びぴ', ふ: 'ぶぷ', へ: 'べぺ', ほ: 'ぼぽ' }
/** 数字和量词之间的音变：一回 いっかい、三本 さんぼん、四年 よねん。 */
function count(a: Tok, b: Tok) {
  if (!isNum(a) || !b.k || (isNum(b) && !/[百千兆]/.test(b.t))) return
  const c = b.k[0]
  const soft = (i: number) => setKana(b, SOFT[c][i] + b.k.slice(1))
  if (/(?:さん|なん)$/.test(a.k)) {
    if (b.t === '千') setKana(b, 'ぜん')
    else if (SOFT[c]) soft(/[歩分発]/.test(b.t) ? 1 : 0)
  } else if (/(?:いち|はち|じゅう)$/.test(a.k) ? /[かきくけこさしすせそたちつてとはひふへほ]/.test(c) : /(?:ろく|[ひびぴ]ゃく)$/.test(a.k) && /[かきくけこはひふへほ]/.test(c)) {
    setKana(a, a.k.slice(0, -1) + 'っ')
    if (SOFT[c]) soft(1)
  } else if (/^[年人時]/.test(b.t) && a.t === '四') setKana(a, 'よ')
  else if (b.t === '時' && /[七九]/.test(a.t)) setKana(a, a.t === '七' ? 'しち' : 'く')
}

/** 口语缩略（ている→てる、てしまう→ちゃう），和前面的动词连成一个词 */
const SHORT = /^(?:[てで]る|[とど]く|[てで]く|ちゃう|じゃう|ちまう|じまう|[ただ]げる)$/
/** 助动词里自成一词的，不并进前面的动词 */
const ALONE = /^(?:らしい|べし|ごとし|みたい)$/
const TAIL = /^[ーっッぁぃぅぇぉァィゥェォ]+$/

const NANO = /^(?:ん|の|のに|ので)$/

/** b 要不要接在 a 后面，算同一个词。next 是 b 后面的一段。 */
function sticks(a: Tok, b: Tok, next: Tok | undefined, cells: Cell[]): boolean {
  if (cells[b.s].a < cells[a.e - 1].b) return true // 来自原文的同一段（如“24”），不能拆开
  if (TAIL.test(b.t) || b.t === '々' || a.pos === '接頭詞' || (a.s === 0 && a.t === 'っ')) return true
  // きれいな花：な 归前面；好き|なんだ、君|なのに：な 归后面
  if (b.t === 'な' && (b.pos === '助動詞' ? a.pos === '名詞' : isLike(a))) return !NANO.test(next?.t ?? '')
  if (a.t === 'な' && a.pos === '助動詞' && NANO.test(b.t)) return true
  switch (b.pos) {
    case '助動詞':
      if (/ダ|デス/.test(b.type)) return a.t === 'ん'
      return !ALONE.test(b.base) && (flexes(a) || (a.t === 'じゃ' && b.base === 'ない'))
    case '動詞':
      // 舞い落ちる、駆け上がる：词典没收的复合动词（非自立/接尾的残段不能往前合并）
      if (b.sub === '自立') return isVerb(a) && a.sub === '自立' && a.form === '連用形' && /.[ぁ-ゖ]$/.test(a.t) && isHan.test(b.t[0])
      if (b.base === 'すぎる' && (flexes(a) || a.stem)) return true // 眩しすぎる
      return b.sub === '接尾' || (b.sub === '非自立' && isVerb(a) && (a.form === '連用形' || SHORT.test(b.base)))
    case '形容詞':
      return b.sub === '接尾' || (b.sub === '非自立' && isVerb(a) && a.form === '連用形') || (b.base === 'ない' && a.t === 'じゃ')
    case '助詞':
      if (b.t === 'も') return a.sub === '接続助詞' && /^[てで]$/.test(a.t)
      if (b.t === 'に') return a.t === 'の' && a.pos === '名詞' // 泣きたい|のに
      if (b.t === 'な') return a.t === 'か' // かな
      if (b.t === 'さ') return a.base === 'らしい'
      if (b.t === 'じゃ' && a.t === 'ん') return true
      return flexes(a) && /^(?:[てで]も?|ちゃ|じゃ|ば|[ただ]り)$/.test(b.t) && (a.form !== '基本形' || (a.base === 'ない' && b.t === 'で'))
    case '名詞':
      if (isNum(b)) return isNum(a)
      if (isLike(b)) return flexes(a) || a.stem
      return b.sub === '接尾' && (flexes(a) || (a.pos === '名詞' && a.sub !== '非自立'))
  }
  return false
}

// ———— 词性 ————

const POS: Record<string, string> = { 名詞: '名词', 動詞: '动词', 形容詞: '形容词', 副詞: '副词', 助詞: '助词', 助動詞: '助动词', 連体詞: '连体词', 接続詞: '连词', 感動詞: '感叹词', フィラー: '感叹词', その他: '感叹词' }
/** 最后一段 → 变化形式 */
const FORMS: Record<string, string> = {
  たい: '愿望', ます: '敬语', です: '敬语', ない: '否定', ぬ: '否定', ん: '否定', まい: '否定', う: '意向', よう: '意向', て: 'て形', で: 'て形', ちゃ: 'て形', じゃ: 'て形', ば: '假设',
  も: '让步', ても: '让步', でも: '让步', たり: '列举', だり: '列举', てる: '进行', でる: '进行', ちゃう: '完成', じゃう: '完成', ちまう: '完成', れる: '被动', られる: '被动／可能', せる: '使役', させる: '使役', なさる: '命令',
}
const CRY = /^(?:(.)\1\1+|(?:[ラルナウイヘオアエワハヤ][ォェイァィゥッー]*)+)$/

function label(group: Tok[], before?: Tok, after?: Tok): string {
  const list = group.filter((x) => !TAIL.test(x.t))
  const head = list.find((x) => x.pos !== '接頭詞') ?? group[0]
  let last = list.at(-1) ?? head
  const na = last.t === 'な' && last !== head && head.pos !== '助詞'
  if (na) last = list.at(-2)!
  const whole = group.map((x) => x.t).join('')
  if (/^(.)\1\1+$/.test(whole) || (head.odd && CRY.test(whole))) return '感叹词'
  if ((head.pos === '助詞' && last.pos === '助詞' && !/^じゃ./.test(whole)) || (head.t === 'な' && /^の/.test(last.t))) {
    // “か”在句尾是疑问，在“誰か”里是助词
    const asks = last.sub === '終助詞' || (!after && (last.t === 'か' ? before?.sub !== '代名詞' : whole === 'なの'))
    return asks ? '语气词' : '助词'
  }
  if (head.pos === '名詞' && !isLike(last) && !flexes(last)) {
    if (list.some(isNum) || /^[一二三四五六七八九幾]つ$/.test(whole)) return '数量'
    if (head.sub === '代名詞') return '代词'
    if (/^[のん]$/.test(head.t)) return '助词'
    if (/^(?:よう|様|みたい|そう)$/.test(head.t)) return '助动词'
    return (head.stem && last === head) || na ? '形容动词' : '名词'
  }
  if (last.pos === '名詞' && last.sub === '接尾' && !isLike(last)) return '名词' // 優しさ、歩き方
  // 名词后面接がる、っぽい 时，词性跟着后面走；届きそう 的“届き”会被当成名词
  const pos = head.pos !== '名詞' || last.sub !== '接尾' ? head.pos : isLike(last) ? '動詞' : last.pos
  const kind = head.t === 'ん' || head.t === 'じゃ' ? '助动词' : head.sub === '形容動詞語幹' ? '形容动词' : (POS[pos] ?? '名词')
  // 終わりを、煌めきと、強がりばかり：连用形直接跟助词，作名词用
  if (isVerb(head) && last === head && head.form === '連用形' && /^(?:が|を|の|は|も|と|ばかり|だけ)$/.test(after?.t ?? '')) return '名词'
  // 笑って|いた：跟在て形后面的动词只起辅助作用
  if (isVerb(head) && head.sub === '非自立') return '助动词'
  if (!/^[动形助]/.test(kind)) return kind
  const past = last.type === '特殊・タ'
  const plain = last === head && last.pos !== '助動詞'
  let form = isLike(last) ? '样态' : last.form === '仮定形' && !plain ? '假设' : past ? '过去' : plain ? '' : (FORMS[last.base] ?? '')
  if (last.pos === '助詞' && last !== head) form = FORMS[last.t] ?? ''
  if (/^命令/.test(last.form)) form = '命令'
  if ((form === '意向' && pos !== '動詞') || (last.form === '未然形' && /ダ|デス/.test(last.type))) form = '推测'
  const not = list.some((x) => x !== last && x.pos === '助動詞' && /^(?:ない|ぬ|ん)$/.test(x.base))
  if (not) form = form === 'て形' ? '否定' : '否定' + form
  return form ? kind + ' · ' + form : kind
}

// ———— 拼成一句 ————

export function makeJa(tokenizer: Tokenizer): Reader {
  /** 一段连续的日文 → 词 */
  function words(text: string, part: string, at: number): Word[] {
    const cells = cellsOf(part, at)
    const norm = cells.map((x) => x.c).join('')
    let toks: Tok[] = []
    for (const x of tokenizer.tokenize(norm)) toks.push(toTok(x, toks.at(-1)?.e ?? 0, toks.at(-1)))
    // 罕用字可能让分词结果对不上原文，这时整段照原样显示
    if (toks.map((x) => x.t).join('') !== norm) return [{ t: part, r: '', m: '' }]
    toks = useRuby(repair(toks), cells)

    const groups: Tok[][] = []
    toks.forEach((x, i) => {
      if (i && sticks(toks[i - 1], x, toks[i + 1], cells)) groups.at(-1)!.push(x)
      else groups.push([x])
    })
    const out: Word[] = []
    let done = at
    groups.forEach((g, i) => {
      const a = cells[g[0].s].a
      const b = cells[g.at(-1)!.e - 1].b
      if (a > done) out.push(mark(text.slice(done, a)))
      const t = text.slice(a, b)
      const known = g.every((x) => x.k)
      // 意向形的う和前面连成长音：書こう kakō
      const q = g.map((x) => (x.t === 'う' && x.pos === '助動詞' ? 'ー' : x.q)).join('')
      out.push({ t, ...(known ? said(q, g.map((x) => x.k).join(''), t) : { r: '' }), m: '', p: label(g, groups[i - 1]?.at(-1), groups[i + 1]?.[0]) })
      done = b
    })
    if (done < at + part.length) out.push(mark(text.slice(done, at + part.length)))
    return out
  }

  return (text) => {
    const out: Piece[] = []
    for (const m of text.matchAll(PART)) {
      if (m.groups!.ja) out.push(...words(text, m[0], m.index))
      else if (m.groups!.gap) out.push(null)
      else out.push(m.groups!.mark ? mark(m[0]) : { t: m[0], r: '', m: '' })
    }
    return out
  }
}
