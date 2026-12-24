// 朗读和听写。朗读先用系统语音，没有对应语言时改用云端；听写由用户选的接口完成。
import { native, trackById } from './catalog'
import type { Provider } from './core/ai'
import { HEAR, SAY, skillOf } from './core/speech'
import { LANG_NAME, LANG_TAG, type Lang } from './core/words'
import { packOn, player, useApp, usePlayer, useProviders } from './store'

/* ---------- 朗读 ---------- */
function voiceOf(lang: Lang) {
  const voices = speechSynthesis.getVoices()
  const base = LANG_TAG[lang].split('-')[0]
  return lang === 'yue' ? voices.find((v) => v.lang.replace('_', '-') === 'zh-HK') : voices.find((v) => v.lang.startsWith(base))
}
/** 能朗读的云端接口。 */
export const sayers = (list: Provider[], lang?: Lang) => list.filter((p) => skillOf(SAY, p, lang))
/** 能听写的：下载了本机听写模型的话，这台电脑排第一个。 */
export type Ear = Pick<Provider, 'id' | 'name'>
export const LOCAL: Ear = { id: 'local', name: '这台电脑' }
export const hearers = (list: Provider[], lang?: Lang): Ear[] => [...(packOn('hear') && lang !== 'und' ? [LOCAL] : []), ...list.filter((p) => skillOf(HEAR, p, lang))]
/** 这次朗读会用什么：系统语音、某个接口，或者没有办法。 */
export function mouthOf(lang: Lang): { voice?: SpeechSynthesisVoice; by?: Provider } {
  const want = useApp.getState().assign.speak
  const list = sayers(useProviders.getState().list, lang)
  const by = list.find((p) => p.id === want)
  if (by) return { by }
  const voice = voiceOf(lang)
  return voice ? { voice } : want === 'system' ? {} : { by: list[0] }
}
const out = new Audio()
out.preservesPitch = true
let turn = 0
export function hush() {
  turn++
  out.pause()
  speechSynthesis.cancel()
}
/** 播放一段声音，例如录音回放。会先停掉别的声音。 */
export async function playUrl(url: string, rate = 1) {
  hush()
  player.pause()
  out.src = url
  out.playbackRate = rate
  out.volume = usePlayer.getState().volume
  await out.play().catch(() => {})
}
/** 用接近说话的速度慢读一段。 */
export async function speak(text: string, lang: Lang, rate = 0.6) {
  const { say, models } = useApp.getState()
  hush()
  player.pause()
  const mine = turn
  const { voice, by } = mouthOf(lang)
  if (voice) {
    const u = new SpeechSynthesisUtterance(text)
    u.voice = voice
    u.lang = voice.lang
    u.rate = rate
    return speechSynthesis.speak(u)
  }
  if (!by || !native) return say(`这台电脑没有${LANG_NAME[lang]}语音。可以在 Windows 设置 → 时间和语言 → 语音里添加，或者在本软件的设置里选一个能朗读的 AI 接口。`)
  const wait = setTimeout(() => say(`正在请${by.name}朗读…`), 500)
  try {
    const url = await native.say(by.id, models['say|' + by.id] ?? '', lang, text)
    if (mine === turn) await playUrl(url, rate + 0.15) // 云端已经要求读得慢一点
  } catch (e) {
    if (mine === turn) say((e as Error).message)
  } finally {
    clearTimeout(wait)
  }
}

/* ---------- 听写 ---------- */
/** 当前选用的识别接口。没选过就是 undefined：录音要发到网上，必须由用户自己选。 */
export const earOf = (list: Provider[], chosen: string, lang: Lang) => hearers(list, lang).find((p) => p.id === chosen)
export const listenTo = (by: Ear, lang: Lang, wav: Uint8Array) => native!.hear(by.id, useApp.getState().models['hear|' + by.id] ?? '', lang, wav)
/** 整句文字，朗读用。 */
export const textOfLine = (id: string, i: number) => {
  const { lines, lang } = trackById(id)
  return lines[i].words.map((w) => w?.t ?? (lang === 'en' ? '' : '，')).join(lang === 'en' || lang === 'ko' ? ' ' : '')
}
