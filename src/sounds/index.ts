// 每个难音的示范，点小喇叭就能单独听。有真人录音就放录音，没有就让系统语音读一个带这个音的词。
import type { Lang } from '../core/words'
import { playUrl, speak } from '../speech'

/** 难音 → 语言、录音读的内容、没有录音时读的词（和录音一样就省略）。 */
const SAMPLE: Record<string, [Lang, string, string?]> = {
  tsu: ['ja', 'つ'], zu: ['ja', 'ず'], jr: ['ja', 'ら'], wa: ['ja', 'わ'], he: ['ja', 'え'], wo: ['ja', 'を', 'お'], soku: ['ja', '切手'], long: ['ja', '東京'], shi: ['ja', 'し'], n: ['ja', 'ん'], fu: ['ja', 'ふ'], chi: ['ja', 'ち'], yoon: ['ja', '客'],
  eo: ['ko', '거'], eu: ['ko', '그'], stop: ['ko', '끝'], link: ['ko', '일월'], nasal: ['ko', '끝나다'], tense: ['ko', '깨다'], pal: ['ko', '가치'], asp: ['ko', '좋다'], stopk: ['ko', '책'], stopp: ['ko', '집'], fort: ['ko', '학교'], liquid: ['ko', '관리하다'], palat: ['ko', '갇히다'], ui: ['ko', '의자'], rl: ['ko', '나라'],
  th: ['en', '/θ/', 'think'], dh: ['en', '/ð/', 'this'], v: ['en', '/v/', 'very'], er: ['en', '/r/', 'red'], ae: ['en', '/æ/', 'cat'], el: ['en', 'pool'], ih: ['en', '/ɪ/', 'sit'], z: ['en', '/z/', 'zoo'], join: ['en', 'pick on'],
  ent: ['yue', '一'], ng: ['yue', '我'], eoi: ['yue', '水'], yu: ['yue', '魚'], mm: ['yue', '心'], entp: ['yue', '濕'], ah: ['yue', '新'], oe: ['yue', '響'],
}
const files = import.meta.glob<string>('./*.ogg', { eager: true, query: '?url&no-inline', import: 'default' })

/** 这个音能听到什么：lang 和 text 用来显示，play 播放。 */
export function sampleOf(key: string) {
  const [lang, text, word = text] = SAMPLE[key]
  const url = files[`./${key}.ogg`]
  return url ? { lang, text, play: () => void playUrl(url) } : { lang, text: word, play: () => void speak(word, lang, 0.7) }
}
