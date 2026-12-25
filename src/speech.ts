// 朗读和听写。朗读先用系统语音（新版的界面直接调用，经典的由主程序读），没有对应语言时改用云端；听写由用户选的接口完成。
import { create } from 'zustand'
import { HERE, native, phone, trackById } from './catalog'
import type { Provider } from './core/ai'
import type { VoicePack } from './core/api'
import { drawn, soundsOf } from './core/sounds'
import { HEAR, SAY, skillOf } from './core/speech'
import { LANG_NAME, LANG_TAG, type Lang, type Word } from './core/words'
import type { Track } from './data/songs'
import { mono } from './lib/mic'
import { sing } from './lib/sing'
import { toWav } from './lib/wav'
import { tuneOf } from './melody'
import { packOn, player, useApp, usePlayer, useProviders } from './store'

/* ---------- 朗读 ---------- */
/** 系统语音的名单。刚启动时系统还没报上来，要等它通知，不然会误说“没有语音”。 */
const names = new Promise<void>((ok) => {
  if (speechSynthesis.getVoices().length) return ok()
  speechSynthesis.addEventListener('voiceschanged', () => ok(), { once: true })
  setTimeout(ok, 3000)
})
async function voiceOf(lang: Lang) {
  await names
  const voices = speechSynthesis.getVoices()
  const base = LANG_TAG[lang].split('-')[0]
  return lang === 'yue' ? voices.find((v) => v.lang.replace('_', '-') === 'zh-HK') : voices.find((v) => v.lang.startsWith(base))
}
/** 不靠接口、用系统语音就能读的语言。 */
export async function readable() {
  const [old, has] = await Promise.all([native?.voices(), Promise.all(SUNG.map(voiceOf))])
  return SUNG.filter((l, i) => has[i] || old?.includes(l))
}
/** 每种语言的 Windows 语音包现在的情况。手机和浏览器里是空的。 */
export const useVoicePacks = create<Partial<Record<Lang, VoicePack>>>(() => ({}))
/** 查的时候可能刚好开始或结束安装，以后来的消息为准。上次没装上的原因也留着。 */
export const loadVoicePacks = () => {
  const was = useVoicePacks.getState()
  const fresh = (now: typeof was, { lang, step }: VoicePack) => now[lang] === was[lang] && !(step === 'none' && now[lang]?.why)
  void native?.voicePacks().then((list) => useVoicePacks.setState((now) => Object.fromEntries(list.filter((p) => fresh(now, p)).map((p) => [p.lang, p]))), () => {})
}
native?.on('voicePack', (p) => {
  const was = useVoicePacks.getState()[p.lang]
  useVoicePacks.setState({ [p.lang]: p })
  const { modal, say } = useApp.getState()
  if (was?.step !== 'busy' || p.step === 'busy' || (modal?.type === 'voice' && modal.lang === p.lang)) return
  say(p.why ?? `${LANG_NAME[p.lang]}语音装好了，${p.step === 'has' ? '现在可以用它读和唱了。' : '重启电脑后就能用。'}`)
})
/** 本软件教的几种语言。 */
export const SUNG: Lang[] = ['ja', 'ko', 'en', 'yue']
/** 能朗读的云端接口。 */
export const sayers = (list: Provider[], lang?: Lang) => list.filter((p) => skillOf(SAY, p, lang))
/** 单词卡上的“AI 读”“AI 唱”用哪个接口：选了哪个就用哪个，没选就用第一个会读的。 */
export const readerOf = (list: Provider[], assign: Record<string, string>, lang?: Lang) => {
  const able = sayers(list, lang)
  return able.find((p) => p.id === assign.read) ?? able.find((p) => p.id === assign.speak) ?? able[0]
}
/** 能听写的：下载了本机听写模型的话，本机排第一个。 */
export type Ear = Pick<Provider, 'id' | 'name'>
export const LOCAL: Ear = { id: 'local', name: HERE }
export const hearers = (list: Provider[], lang?: Lang): Ear[] => [...(packOn('hear') && lang !== 'und' ? [LOCAL] : []), ...list.filter((p) => skillOf(HEAR, p, lang))]
const out = new Audio()
out.preservesPitch = true
let turn = 0
let madeUrl = '' // 本机读出来或唱出来的那一段
export function hush() {
  turn++
  out.pause()
  speechSynthesis.cancel()
  useWord.setState({ way: '', busy: false })
}
/** 停掉别的声音，开始新的一段。返回的函数用来看后来有没有又点了别的。 */
function begin() {
  hush()
  player.pause()
  const mine = turn
  return () => mine === turn
}
async function play(url: string, rate = 1) {
  out.src = url
  out.playbackRate = rate
  out.volume = usePlayer.getState().volume
  await out.play().catch(() => {})
}
/** 播放一段声音，例如录音回放。会先停掉别的声音。 */
export async function playUrl(url: string, rate = 1) {
  begin()
  await play(url, rate)
}
const playWav = (wav: Uint8Array) => {
  URL.revokeObjectURL(madeUrl)
  return play((madeUrl = URL.createObjectURL(new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }))))
}
/** 用系统语音读。没有这种语言的语音时返回 false。 */
async function readHere(text: string, lang: Lang, rate: number, live: () => boolean): Promise<boolean> {
  const voice = await voiceOf(lang)
  if (!live()) return true
  if (voice) {
    const u = new SpeechSynthesisUtterance(text)
    u.voice = voice
    u.lang = voice.lang
    u.rate = rate
    u.onend = u.onerror = () => live() && useWord.setState({ way: '' })
    speechSynthesis.speak(u)
    return true
  }
  const wav = await native?.read(lang, text, rate).catch(() => null)
  if (live() && wav) await playWav(wav)
  return !!wav || !live()
}
/** 请接口读，返回能播放的地址。读过的存在本机，不会再收费。 */
const readCloud = (by: Provider, text: string, lang: Lang) => native!.say(by.id, useApp.getState().models['say|' + by.id] ?? '', lang, text)
const CLOUD_RATE = 0.75 // 云端已经要求读得慢一点
function noVoice(lang: Lang, text: string) {
  if (native && !phone) return useApp.getState().set({ modal: { type: 'voice', lang, text } }) // 可以在那里直接安装
  useApp.getState().say(`${HERE}没有${LANG_NAME[lang]}语音。可以在${phone ? '手机设置里搜“文字转语音”，下载这种语言' : ' Windows 设置 → 时间和语言 → 语音里添加'}，或者在本软件的设置里选一个会朗读的接口。`)
}
/** 用接近说话的速度慢读一段。指定了接口就用接口，否则先用系统语音，没有再用接口。 */
export async function speak(text: string, lang: Lang, rate = 0.6) {
  const { say, assign } = useApp.getState()
  const live = begin()
  const list = sayers(useProviders.getState().list, lang)
  let by = list.find((p) => p.id === assign.speak)
  if (!by) {
    if (await readHere(text, lang, rate, live)) return
    if (assign.speak !== 'system') by = list[0]
  }
  if (!by || !native) return noVoice(lang, text)
  const wait = setTimeout(() => say(`正在请${by.name}朗读…`), 500)
  try {
    const url = await readCloud(by, text, lang)
    if (live()) await play(url, rate + 0.15)
  } catch (e) {
    if (live()) say((e as Error).message)
  } finally {
    clearTimeout(wait)
  }
}

/* ---------- 单词卡：本地读、本地唱、AI 读、AI 唱 ---------- */
export type Way = 'here-say' | 'here-sing' | 'ai-say' | 'ai-sing'
/** 正在用哪个按钮的声音。busy 是还在准备。 */
export const useWord = create<{ way: Way | ''; busy: boolean }>(() => ({ way: '', busy: false }))
out.addEventListener('ended', () => useWord.setState({ way: '' }))
const RATE = 24000
const pcmOf = async (data: ArrayBuffer) => mono(await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data), 0, RATE)
/** 拿来唱的朗读要慢，元音才够长。日语可以直接把每个假名都读成长音。 */
const SLOWLY: Partial<Record<Lang, number>> = { ja: 0.64, ko: 0.52 }

/** 每个按钮只用自己写的那种声音。缺什么就说清楚，不会悄悄换成别的。 */
export async function sayWord(way: Way, track: Track, word: Word, line: number, index: number) {
  if (useWord.getState().way === way) return hush() // 再点一次是停下
  const { set, say, assign } = useApp.getState()
  const lang = word.l ?? track.lang
  const text = lang === 'ja' && word.k ? word.k : word.t
  const by = way.startsWith('ai') && native ? readerOf(useProviders.getState().list, assign, lang) : undefined
  if (way.startsWith('ai') && !by) return native ? set({ modal: { type: 'provider', say: lang } }) : say('AI 接口在电脑版和手机版里才能用。')
  const live = begin()
  useWord.setState({ way, busy: true })
  try {
    if (way === 'here-say') {
      if (!(await readHere(text, lang, 0.6, live))) noVoice(lang, text)
    } else if (way === 'ai-say') {
      const url = await readCloud(by!, text, lang)
      if (live()) await play(url, CLOUD_RATE)
    } else {
      const sounds = soundsOf(word, lang)
      if (!sounds.length) throw new Error('没有查到这个词的读音，唱不了。')
      const tune = await tuneOf(track, line, index, sounds.reduce((s, x) => s + x.beats, 0))
      if (!live()) return
      if (!tune) return set({ modal: { type: 'tune' } })
      let data: ArrayBuffer | undefined
      if (by) data = await (await fetch(await readCloud(by, text, lang))).arrayBuffer()
      else {
        const wav = await native?.read(lang, lang === 'ja' ? drawn(text, sounds) : text, SLOWLY[lang] ?? 0.58)
        if (!wav) return live() && ((await voiceOf(lang)) ? say(`这种${LANG_NAME[lang]}语音只能读，不能拿来唱。`) : noVoice(lang, text))
        data = new Uint8Array(wav).buffer
      }
      const pcm = await pcmOf(data)
      if (!live()) return
      const song = sing(pcm, RATE, sounds, tune.notes, tune.dur)
      if (!song) throw new Error('没有从读音里听清元音，唱不出来。再点一次试试。')
      await playWav(toWav(song, RATE))
    }
  } catch (e) {
    if (live()) say((e as Error).message)
  } finally {
    // 没有放出声音就复原；放出来的，等放完再复原
    if (live()) useWord.setState(!out.paused || speechSynthesis.speaking || speechSynthesis.pending ? { busy: false } : { way: '', busy: false })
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
