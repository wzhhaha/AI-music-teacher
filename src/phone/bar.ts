// 通知栏、锁屏和耳机按键，以及返回键。界面载入以后才接上。
import { trackById, useCatalog, useDownloads } from '../catalog'
import { player, useApp, usePlayer, useRoute } from '../store'
import { picture } from '../ui/Cover'
import { closeTop } from '../ui/layers'
import { Host } from './host'

/* ---------- 正在播放 ---------- */
let told = ''
let arted = ''
let sent = { at: 0, pos: 0, rate: 1, playing: false }
async function tell() {
  const { trackId, playing, loading, time, dur, rate } = usePlayer.getState()
  const { title, artist, real } = trackById(trackId)
  const on = playing && !loading
  const now = Date.now()
  // 系统会自己往下走进度，只有对不上时（拖动、单句循环）才再说一次
  const drift = Math.abs(sent.pos + (sent.playing ? ((now - sent.at) / 1000) * sent.rate : 0) - time)
  const key = JSON.stringify([trackId, title, artist, playing, on, Math.round(dur), rate])
  if (key === told && drift < 1.5) return
  told = key
  sent = { at: now, pos: time, rate, playing: on }
  const v = `${trackId}|${useCatalog.getState().art[trackId] ?? 0}`
  const fresh = v !== arted
  arted = v
  const base = { title, artist, album: real?.album ?? '', playing, pos: time, dur, rate: on ? rate : 0 }
  await Host.now({ ...base, ...(fresh && { art: '' }) })
  if (!fresh) return
  const art = await picture(trackId)
  if (art && arted === v) (await Host.now({ ...base, pos: usePlayer.getState().time, playing: usePlayer.getState().playing, art: art.slice(art.indexOf(',') + 1) }), (told = ''))
}
usePlayer.subscribe(() => void tell())
useCatalog.subscribe(() => void tell())

void Host.addListener('play', ({ what, at }) => {
  if (what === 'play') void player.play()
  else if (what === 'pause') player.pause()
  else if (what === 'seek') player.seek(at)
  else player.skip(what === 'next' ? 1 : -1)
})

/* ---------- 学唱、跟唱和传歌时屏幕不自动熄灭 ---------- */
let awake = false
const watch = () => {
  const { page } = useRoute.getState()
  const on = (page === 'learn' && usePlayer.getState().playing) || page === 'practice' || Object.keys(useDownloads.getState()).length > 0
  if (on !== awake) void Host.awake({ on: (awake = on) })
}
useRoute.subscribe(watch)
useDownloads.subscribe(watch)
usePlayer.subscribe(watch)

/* ---------- 配对链接 ---------- */
void Host.addListener('link', ({ url }) => useApp.getState().set({ modal: { type: 'link', url } }))

/* ---------- 返回键 ---------- */
let deep = 0 // 从打开软件算起，往里走了几页
useRoute.subscribe(() => (goingBack ? (goingBack = false) : deep++))
let goingBack = false
void Host.addListener('back', () => {
  if (closeTop()) return
  if (deep > 0) return deep--, (goingBack = true), history.back()
  if (useRoute.getState().page !== 'discover') return (goingBack = true), void (location.hash = '/discover')
  void Host.leave()
})
