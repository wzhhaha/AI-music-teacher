// WebView 里没有、而界面要用的两样东西：系统朗读和媒体控制。
import { Host } from './host'

export function addSpeech() {
  let voices: { lang: string; name: string; real: string }[] = []
  // 第一次启动朗读要等一两秒，先让界面出来，名单晚一点再补上
  const got = Host.voices().then(({ list }) => {
    // 粤语在不同手机上有两种写法，界面只认 zh-HK
    voices = [...new Set(list.map((tag) => (tag === 'yue-HK' ? 'zh-HK' : tag)))].map((lang) => ({ lang, name: lang, real: lang === 'zh-HK' && list.includes('yue-HK') ? 'yue-HK' : lang }))
  }, () => {})
  class Utterance {
    voice: (typeof voices)[number] | null = null
    lang = ''
    rate = 1
    onend: (() => void) | null = null
    constructor(public text: string) {}
  }
  let now: Utterance | null = null // 正在读的那一段
  const put = (name: string, value: unknown) => Object.defineProperty(window, name, { value, configurable: true, writable: true })
  put('SpeechSynthesisUtterance', Utterance)
  put('speechSynthesis', {
    getVoices: () => voices,
    addEventListener: (_: 'voiceschanged', fn: () => void) => void got.then(fn),
    get speaking() {
      return !!now
    },
    cancel() {
      now = null
      void Host.hush()
    },
    speak(u: Utterance) {
      now = u
      const over = () => {
        if (now === u) now = null
        u.onend?.()
      }
      Host.speak({ text: u.text, lang: u.voice?.real ?? u.lang, rate: u.rate }).then(over, over)
    },
  })
}

/** 播放器会往这里写歌名和封面，手机上由 bar.ts 另外告诉通知栏，这里只要接得住就行。 */
export function addMediaSession() {
  if (!('mediaSession' in navigator)) Object.defineProperty(navigator, 'mediaSession', { value: { metadata: null, setActionHandler() {} } })
  if (!('MediaMetadata' in window)) Object.defineProperty(window, 'MediaMetadata', { value: class { constructor(o: object) { Object.assign(this, o) } } })
}
