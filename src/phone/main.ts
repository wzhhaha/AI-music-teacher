// 手机版的入口：先准备好 window.native，再载入和电脑版一样的界面。
import { Host } from './host'
import { makeNative, start } from './native'
import { addMediaSession, addSpeech } from './shims'

const room = (px: object) => {
  for (const [side, v] of Object.entries(px)) document.documentElement.style.setProperty('--safe-' + side, v + 'px')
}
void Host.addListener('room', room)
void Host.room().then(room)
addMediaSession()
addSpeech()
window.native = makeNative()
await import('../main')
requestAnimationFrame(() => requestAnimationFrame(() => void Host.ready()))
await import('./bar')
void start()
