// 一个词的读音由哪些音组成：元音、浊辅音、清辅音。唱的时候只有元音拉长，所以要先分清。
import type { Lang, Word } from './words'

export interface Sound {
  s: string
  c: 'v' | 'n' | 'u' // 元音、浊辅音、清辅音
  len: number // 平常说话时大约多少秒
  beats: number // 元音占几拍，长音占两拍；辅音不占
  glide?: 'on' | 'off' // 从一个元音滑到另一个：on 是主要的在后面（ya），off 是在前面（ai）
  soft?: boolean // 常常读成没有声音的气音，如 です 的 u
}
const vowel = (s: string, beats = 1, glide?: Sound['glide']): Sound => ({ s, c: 'v', len: 0.11 + 0.07 * (beats - 1) + (glide ? 0.05 : 0), beats, glide })
const voiced = (s: string, len = 0.055): Sound => ({ s, c: 'n', len, beats: 0 })
const plain = (s: string, len = 0.1): Sound => ({ s, c: 'u', len, beats: 0 })

function ja(r: string): Sound[] {
  const out: Sound[] = []
  // 长音符号拆开后跟在元音后面
  for (const [t] of r.toLowerCase().normalize('NFD').matchAll(/[aiueo]\u0304?|[a-z]+?(?=[aiueo\s'-]|$)/g)) {
    const last = out.at(-1)
    if (/^[aiueo]/.test(t)) {
      // いい、おお 和 せい 里的 い 只是把前面拖长
      if (last?.c === 'v' && (last.s === t || (last.s === 'e' && t === 'i'))) out[out.length - 1] = vowel(last.s, last.beats + 1)
      else out.push({ ...vowel(t[0], t.length), soft: /^[iu]$/.test(t) })
      continue
    }
    let c = t
    if (/^n(?!y|$)/.test(c) || c === 'nn') (out.push(voiced('n', 0.08)), (c = c.slice(1))) // 拨音
    if (!c) continue
    const stop = /^(.)\1|^tch/.test(c) // 促音：停一拍，这一拍由前面的元音唱
    if (stop && last?.c === 'v') out[out.length - 1] = vowel(last.s, last.beats + 1)
    out.push(/^[kstchfp]/.test(c) ? plain(c, stop ? 0.18 : 0.1) : voiced(c))
  }
  return out
}

const ON = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const VO = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const CO = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'
/** k 是实际读音的韩文。 */
function ko(k: string): Sound[] {
  const out: Sound[] = []
  for (const ch of k) {
    const n = ch.charCodeAt(0) - 0xac00
    if (n < 0 || n > 11171) continue
    const on = ON[Math.floor(n / 588)]
    const co = CO[n % 28]
    // ㄱㄷㅂㅈㅎ 夹在中间时变浊
    if (on !== 'ㅇ') out.push('ㄴㄹㅁ'.includes(on) || ('ㄱㄷㅂㅈㅎ'.includes(on) && out.length && out.at(-1)!.c !== 'u') ? voiced(on) : plain(on, 'ㄱㄷㅂㅈㅎ'.includes(on) ? 0.07 : 0.11))
    const v = VO[Math.floor(n / 28) % 21]
    out.push(vowel(v, 1, 'ㅑㅒㅕㅖㅘㅙㅛㅝㅞㅟㅠㅢ'.includes(v) ? 'on' : undefined))
    if (co !== ' ') out.push('ㄴㅁㅇㄹ'.includes(co) ? voiced(co, 0.07) : plain(co, 0.08))
  }
  return out
}

function en(r: string): Sound[] {
  const out: Sound[] = []
  const list = r.normalize('NFC').replace(/[ˈˌ]/g, '').match(/(?:aɪ|aʊ|eɪ|oʊ|əʊ|ɔɪ|[ɪeæəʌʊiɛɔɑɒuaoɜɚɝ])ː?|tʃ|dʒ|\p{L}/gu) ?? []
  const isV = (s = '') => /^[ɪeæəʌʊiɛɔɑɒuaoɜɚɝ]/.test(s)
  list.forEach((s, i) => {
    const [prev, next] = [list[i - 1], list[i + 1]]
    if (isV(s)) out.push(vowel(s, 1, isV(s[1]) ? 'off' : undefined))
    else if (/[rɹ]/.test(s) && isV(prev) && !isV(next)) return // 卷舌音和前面的元音连在一起
    else if (/[lnm]/.test(s) && prev && /[ptkbdɡgfvszʃʒθð]/.test(prev) && !isV(next)) out.push(vowel(s)) // ripples 里的 l 自成一个音节
    else out.push(/^[ptkfθsʃhx]/.test(s) ? plain(s, s === 'h' ? 0.06 : 0.1) : voiced(s))
  })
  return out
}

function yue(r: string): Sound[] {
  return r.split(' ').flatMap((syl) => {
    const m = /^(ng(?=[a-z])|gw|kw|[bpmfdtnlgkhzcswj](?=[a-z]))?(aa|oe|eo|yu|[aeiou]|m|ng)([iu])?(ng|[mnptk])?/.exec(syl)
    if (!m) return []
    const [, on, v, glide = '', co] = m
    return [
      ...(on ? [/^(?:m|n|ng|l|j|w)$/.test(on) ? voiced(on) : plain(on, /^(?:b|d|g|gw|z)$/.test(on) ? 0.05 : 0.1)] : []),
      vowel(v + glide, 1, glide ? 'off' : undefined),
      ...(co ? [/[mn]/.test(co) ? voiced(co, 0.07) : plain(co, 0.06)] : []),
    ]
  })
}

/** 挨在一起的同类辅音分不开，合成一个。没有元音的读音唱不了，返回空的。 */
export function soundsOf(word: Pick<Word, 't' | 'r' | 'k'>, lang: Lang): Sound[] {
  const list = lang === 'ja' ? ja(word.r) : lang === 'ko' ? ko(word.k || word.t) : lang === 'en' ? en(word.r) : lang === 'yue' ? yue(word.r) : []
  const out: Sound[] = []
  for (const x of list) {
    const last = out.at(-1)
    if (last && last.c === x.c && x.c !== 'v') out[out.length - 1] = { ...last, s: last.s + x.s, len: last.len + x.len * 0.7 }
    else out.push(x)
  }
  return out.some((x) => x.c === 'v') ? out : []
}

/** 给每个假名加上长音：Windows 语音会把每个元音都读得又长又稳，です 也不会读成气音。对不上时照原样读。 */
export function drawn(k: string, sounds: Sound[]): string {
  const kana = [...k.normalize('NFKC').matchAll(/([ぁ-ゖァ-ヺ])([ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]?)|ー/g)].map((m) => m[0])
  let at = 0
  let out = ''
  const n = () => /^[んン]$/.test(kana[at] ?? '') && (out += kana[at++])
  for (const s of sounds) {
    if (s.c !== 'v') continue
    n()
    const c = kana[at++]
    if (!c || /^[っッー]/.test(c)) return k
    out += c + 'ー'
    // 占两拍的，后一拍是促音、长音符号，或者 う、い、お 这样的假名
    for (let b = 1; b < s.beats; b++) if (/^[っッ]/.test(kana[at++] ?? '')) out += 'っ'
  }
  n()
  return at === kana.length ? out : k
}
