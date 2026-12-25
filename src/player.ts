// 播放器：示例歌曲、真实歌曲和“跟随播放”共用一个状态。
import { create } from 'zustand'
import { bandOf, loseBand, makeBand, stopBand } from './band'
import { has, HERE, keep, native, phone, remember, trackById, useCatalog } from './catalog'
import type { NowPlaying } from './core/api'
import { platformOfSongId, qualityToTier, type StreamQuality } from './core/platforms'
import { nearest, type Tier } from './core/song'
import { timingOf, TRACKS } from './data/songs'
import { audioContext } from './lib/mic'
import { trackUrl } from './lib/synth'
import shiftCode from './lib/shift.worklet.ts?worker&url'
import voiceCode from './lib/voice.worklet.ts?worker&url'
import { mb, PACKS } from './core/packs'
import { takeStreamPlayError } from './platforms'
import { packOn, useApp } from './store'
import { picture } from './ui/Cover'

export type Mode = 'list' | 'one' | 'shuffle'
export interface Player {
  trackId: string
  playing: boolean
  loading: boolean
  time: number
  dur: number
  rate: number
  key: number // 升降几个半音
  volume: number
  loop: number | null // 循环的句子
  mode: Mode
  queue: string[] // 从哪个列表里点的歌，就按哪个列表往下播
  tier: string // 正在播放的音质
}
interface Session {
  trackId?: string
  time?: number
  volume?: number
  mode?: Mode
  queue?: string[]
}
const last = (native?.boot.state.session ?? {}) as Session
const first = last.trackId && has(last.trackId) ? last.trackId : 'ja1'

export const usePlayer = create<Player>(() => ({
  trackId: first,
  playing: false,
  loading: false,
  time: first === last.trackId ? (last.time ?? 0) : 0,
  dur: timingOf(trackById(first)).dur,
  rate: 1,
  key: 0,
  volume: last.volume ?? 0.8,
  loop: null,
  mode: last.mode === 'one' || last.mode === 'shuffle' ? last.mode : 'list',
  queue: (last.queue ?? []).filter(has),
  tier: '',
}))

const say = (text: string) => useApp.getState().say(text)
// 两个状态文件互相引用，等都就绪了再读这首歌上次的调
queueMicrotask(() => usePlayer.setState({ key: useApp.getState().keys[usePlayer.getState().trackId] ?? 0 }))
const audio = new Audio()
audio.preservesPitch = true
audio.crossOrigin = 'anonymous' // 升降调要读声音数据

/* 升降调和去掉人声：用到时才把声音接到处理器上，平时直接播放，一点延迟都没有 */
interface Rig {
  from: AudioNode
  voice: AudioWorkletNode // 去掉人声
  shift: AudioWorkletNode // 升降调
  out: GainNode
  now: string // 现在怎么接的
}
let rig: Promise<Rig> | null = null
async function connect(): Promise<Rig> {
  const ac = await audioContext()
  await Promise.all([voiceCode, shiftCode].map((code) => ac.audioWorklet.addModule(code)))
  const [voice, shift] = ['voice', 'shift'].map((name) => new AudioWorkletNode(ac, name, { outputChannelCount: [2] }))
  const out = ac.createGain()
  const from = ac.createMediaElementSource(audio)
  from.connect(out).connect(ac.destination)
  voice.port.onmessage = ({ data }) => data && usePlayer.getState().playing && say(`这首歌左右两边的声音一样，用这个办法去不掉人声。${wantPack()}`)
  return { from, voice, shift, out, now: '' }
}
async function route() {
  const plan = () => (cutting() ? 'v' : '') + (usePlayer.getState().key ? 's' : '')
  if (!plan() && !rig) return
  try {
    const r = await (rig ??= connect())
    r.shift.parameters.get('ratio')!.value = 2 ** (usePlayer.getState().key / 12)
    if (r.now === plan()) return
    // 换接法时先收小声，再放出来，不会有爆音
    const { gain, context } = r.out
    gain.setTargetAtTime(0, context.currentTime, 0.006)
    await new Promise((ok) => setTimeout(ok, 40))
    r.now = plan()
    const chain = [r.from, ...(r.now.includes('v') ? [r.voice] : []), ...(r.now.includes('s') ? [r.shift] : []), r.out]
    for (const n of [r.from, r.voice, r.shift]) n.disconnect()
    for (const n of [r.voice, r.shift]) n.port.postMessage(0)
    chain.reduce((a, b) => a.connect(b))
    gain.setTargetAtTime(1, context.currentTime + 0.01, 0.01)
  } catch {
    rig = null
    usePlayer.setState({ key: 0 })
    useApp.getState().set({ vocal: true })
    say(`${HERE}处理不了声音，已经恢复成原来的播放。`)
  }
}

/* ---------- 放哪一份声音 ---------- */
let loaded = '' // 已经载入的歌
let bare = false // 载入的这一份本来就没有人声
let solo: boolean | null = null // 只播一段时要不要人声，null 表示按“原唱”开关来
let turn = 0 // 每次换歌加一，先点的歌慢加载完也不会盖掉后点的
let ask = 0 // 每次点播放或暂停加一，加载时又按了暂停，加载完就不再响
let onceEnd: number | null = null // 只播一段时的停止点
let clipId = 0 // 每次点“原唱慢放”递增，避免旧请求结束时误恢复速度
let keepRate = 1
let misses = 0 // 连续播放失败的次数

const wantVoice = () => solo ?? useApp.getState().vocal
/** 要不要用处理器去掉人声：关了原唱，又没有现成的伴奏。 */
const cutting = () => !!loaded && !wantVoice() && !bare && !!trackById(loaded).real
async function sourceOf(id: string, tier: string): Promise<{ url: string; bare: boolean }> {
  const track = trackById(id)
  const want = !wantVoice()
  if (!track.real) return { url: await trackUrl(track, want), bare: want }
  const band = want && (await bandOf(id))
  return band ? { url: band, bare: true } : { url: mediaUrl(id, tier), bare: false }
}
/** 换成另一份声音，从现在的位置接着放。 */
function swap(url: string) {
  const { time, rate, playing } = usePlayer.getState()
  usePlayer.setState({ loading: true })
  audio.src = url
  audio.currentTime = time
  audio.playbackRate = rate
  if (playing) void audio.play().catch(() => {})
}
/** 让声音和“原唱”开关、升降调一致。 */
async function fit() {
  const mine = turn
  const id = loaded
  if (!id || following()) return
  const src = await sourceOf(id, usePlayer.getState().tier)
  if (mine !== turn || loaded !== id) return
  if (src.bare !== bare) ((bare = src.bare), swap(src.url))
  void route()
  if (useApp.getState().vocal || bare || !trackById(id).real) return stopBand()
  void makeBand(id).then((ok) => ok && (say('更干净的伴奏准备好了，已经换上。'), void fit()), (e) => say(`没做成更干净的伴奏：${(e as Error).message}`))
}
const wantPack = () => (packOn('split') ? '' : phone ? '' : `在设置里下载“${PACKS.split.name}”（${mb(PACKS.split.size)}），就能去得干净。`)

const LIMIT = 30
const limitOf = (id: string) => (!trackById(id).real && trackById(id).source === 'preview' ? LIMIT : Infinity)

/** 这首歌实际会用哪一档音质。已下载的优先播本地文件。 */
export function tierOf(id: string, want: string): Tier | undefined {
  const s = trackById(id).real
  if (!s) return undefined
  if (platformOfSongId(id)) {
    const t = qualityToTier(useApp.getState().streamPlayQuality)
    return s.have?.includes(t) ? t : nearest(t, s.qualities.map((q) => q.id)) ?? t
  }
  return nearest(want, s.have?.length ? s.have : s.qualities.map((q) => q.id))
}

function endClip() {
  if (onceEnd === null) return
  onceEnd = solo = null
  player.rate(keepRate)
  void fit()
}
/** 开始播放。成功出声返回 true；中途又按了别的，或者播放不了，返回 false。 */
async function start(id: string, at?: number): Promise<boolean> {
  const s = usePlayer.getState()
  const mine = ++ask
  usePlayer.setState({ playing: true }) // 点了就变成“暂停”按钮，加载时再点一下就是不放了
  if (loaded !== id || at !== undefined) await player.load(id, at ?? (id === s.trackId ? s.time : 0))
  else await fit()
  if (loaded !== id || mine !== ask) return false
  try {
    await audio.play()
    watch()
    return mine === ask
  } catch (e) {
    if ((e as Error).name !== 'NotAllowedError') return false // 换歌被打断，或加载失败（由 error 事件提示）
    usePlayer.setState({ playing: false })
    say('浏览器拦住了自动播放，请再点一次播放。')
    return false
  }
}

/**
 * 反复执行的刷新，同时只留一个。窗口最小化或缩到托盘时没有动画帧，改用定时器，桌面歌词和单句循环才不会停。
 * 动画帧和定时器的编号各数各的，要分开记，否则会误取消别处的定时器。
 */
function makeLoop(fn: () => void, ms: number) {
  let frame = 0
  let timer = 0
  const stop = () => (cancelAnimationFrame(frame), clearTimeout(timer))
  return { stop, next: () => (stop(), document.hidden ? (timer = window.setTimeout(fn, ms)) : (frame = requestAnimationFrame(fn))) }
}
/** 开始刷新进度。换歌时先取消旧的，否则每换一首就会多一个循环。 */
const beat = makeLoop(tick, 80)
const watch = beat.next
document.addEventListener('visibilitychange', () => (following() ? glide() : watch()))
function tick() {
  const s = usePlayer.getState()
  if (!s.playing || following()) return
  let t = audio.currentTime
  const seg = s.loop === null ? null : timingOf(trackById(s.trackId)).lines[s.loop]
  if (seg && (t >= seg.end - 0.04 || t < seg.start - 0.3)) audio.currentTime = t = Math.max(0, seg.start)
  if (onceEnd !== null && t >= onceEnd) {
    endClip()
    player.pause()
    return
  }
  if (t >= limitOf(s.trackId)) return previewDone()
  usePlayer.setState({ time: t })
  watch()
}
function previewDone() {
  player.pause()
  player.seek(0)
  say('试听到这里结束。点“找完整版”可以查找授权下载。')
}
audio.addEventListener('ended', () => {
  if (!audio.ended) return // 播完的同时点了下一首，已经换歌了
  if (onceEnd !== null) return endClip(), player.pause()
  const { loop } = usePlayer.getState()
  if (loop !== null) return void player.loop(loop) // 正在循环最后一句
  if (trackById(loaded).source === 'preview') return previewDone()
  if (usePlayer.getState().mode === 'one') {
    audio.currentTime = 0
    void audio.play()
  } else player.skip(1)
})
let changing = false // 正在换歌，这时停下来是正常的
audio.addEventListener('waiting', () => following() || usePlayer.setState({ loading: true }))
for (const e of ['playing', 'canplay', 'seeked']) audio.addEventListener(e, () => usePlayer.setState({ loading: false }))
audio.addEventListener('playing', () => ((misses = 0), (changing = false)))
// 来电话、别的软件要出声时，系统会直接停掉播放器，打完电话又接着放。界面上的按钮要跟着变
audio.addEventListener('pause', () => {
  if (changing || audio.ended || !audio.paused || following()) return
  if (usePlayer.getState().playing) usePlayer.setState({ playing: false })
})
audio.addEventListener('play', () => {
  if (!loaded || following() || usePlayer.getState().playing) return
  usePlayer.setState({ playing: true })
  watch()
})
audio.addEventListener('durationchange', () => {
  const { trackId } = usePlayer.getState()
  if (loaded === trackId && trackById(trackId).real && Number.isFinite(audio.duration)) usePlayer.setState({ dur: audio.duration })
})
audio.addEventListener('error', () => {
  const { trackId, queue, playing } = usePlayer.getState()
  if (loaded !== trackId || following()) return
  if (bare && trackById(trackId).real) return loseBand(trackId), void fit() // 做好的伴奏读不出来，改用原来的文件
  loaded = ''
  usePlayer.setState({ loading: false, playing: false })
  const { title, real } = trackById(trackId)
  const why =
    real?.have?.length || real?.source === 'import'
      ? '文件可能被移走或损坏了'
      : takeStreamPlayError(real) || '来源网站没有回应，请检查网络'
  // 正在连续播放时跳到下一首，连续 3 首都失败就停下
  if (playing && queue.length > 1 && ++misses < 3) {
    say(`《${title}》播放不了：${why}。已跳到下一首。`)
    player.skip(1)
  } else {
    misses = 0
    say(`《${title}》播放不了：${why}。`)
  }
})

/* ---------- 播放顺序 ---------- */
let order: string[] = []
let orderKey: unknown
function nextOf(dir: number) {
  const { queue, trackId, mode } = usePlayer.getState()
  const list = queue.includes(trackId) ? queue : trackById(trackId).real ? [trackId] : TRACKS.map((t) => t.id)
  if (mode !== 'shuffle') return list[(list.indexOf(trackId) + dir + list.length) % list.length]
  if (orderKey !== queue || !order.includes(trackId)) {
    order = list.filter((x) => x !== trackId)
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[order[i], order[j]] = [order[j], order[i]]
    }
    order.unshift(trackId)
    orderKey = queue
  }
  return order[(order.indexOf(trackId) + dir + order.length) % order.length]
}

export const player = {
  async load(id: string, at = 0) {
    stopFollow()
    const track = trackById(id)
    const mine = ++turn
    if (usePlayer.getState().trackId !== id) usePlayer.setState({ trackId: id, loop: null })
    const tier = tierOf(id, useApp.getState().quality) ?? ''
    const key = useApp.getState().keys[id] ?? 0
    usePlayer.setState({ time: at, tier, key, dur: Math.min(timingOf(track).dur, limitOf(id)) })
    if (loaded !== id) (usePlayer.setState({ loading: true }), (changing = !audio.paused), audio.pause())
    const src = await sourceOf(id, tier)
    if (mine !== turn) return
    if (loaded !== id || bare !== src.bare) {
      if (loaded !== id) (keep(id), void rig?.then((r) => r.voice.port.postMessage(0)))
      loaded = id
      bare = src.bare
      audio.src = src.url
      if (!track.real) usePlayer.setState({ loading: false })
    }
    audio.currentTime = at
    audio.playbackRate = usePlayer.getState().rate
    audio.volume = usePlayer.getState().volume
    void fit()
  },
  /** list：从哪个列表里点的，播完接着放这个列表。 */
  async play(id?: string, at?: number, list?: string[]) {
    endClip()
    const target = id ?? usePlayer.getState().trackId
    const { real } = trackById(target)
    if (real?.problem || real?.missing) return say(real.problem ?? (real.away ? `这首歌的文件不在${HERE}上。从${phone ? '电脑' : '手机'}传过来，或者重新导入，就能播放。` : '文件不在原来的位置了。放回去，或者重新导入，就能接着播放。'))
    if (list) usePlayer.setState({ queue: list.filter((x) => !trackById(x).real?.problem && !trackById(x).real?.missing) })
    await start(target, at)
  },
  pause() {
    ask++
    audio.pause()
    usePlayer.setState({ playing: false })
    endClip()
  },
  /** 打开或关掉原唱。quiet 表示不用解释。 */
  vocal(on: boolean, quiet = false) {
    useApp.getState().set({ vocal: on })
    const id = usePlayer.getState().trackId
    if (on || quiet) void 0
    else if (!trackById(id).real) say('示例歌是合成的，没有真人演唱，这里关掉的是主旋律。')
    else
      void bandOf(id).then((ready) => {
        if (ready || useApp.getState().vocal) return
        if (packOn('split')) say('先用快的办法去掉人声。更干净的伴奏正在后台准备，好了会自动换上。')
        else say(phone ? '已经尽量去掉人声。有的歌会留下一点回声，这是正常的。' : `已经尽量去掉人声，有的歌会留下一点回声。${wantPack()}`)
      })
    void fit()
  },
  toggle() {
    const f = following()
    if (f) return void native!.control(f.app, f.playing ? 'pause' : 'play')
    if (usePlayer.getState().playing) player.pause()
    else void player.play()
  },
  seek(t: number) {
    const f = following()
    if (f) {
      if (f.dur) (void native!.control(f.app, 'seek', t), jump(t))
      return
    }
    endClip()
    usePlayer.setState({ time: t })
    if (loaded === usePlayer.getState().trackId) audio.currentTime = t
  },
  skip(dir: number) {
    const f = following()
    if (f) return void native!.control(f.app, dir > 0 ? 'next' : 'prev')
    void player.play(nextOf(dir), 0)
  },
  rate(r: number) {
    if (following()) return
    audio.playbackRate = r
    usePlayer.setState({ rate: r })
  },
  /** 升降调，速度不变。每首歌各记各的。 */
  key(n: number) {
    const { trackId } = usePlayer.getState()
    if (following()) return
    const { [trackId]: _, ...rest } = useApp.getState().keys
    useApp.getState().set({ keys: n ? { ...rest, [trackId]: n } : rest })
    usePlayer.setState({ key: n })
    void route()
  },
  volume(v: number) {
    audio.volume = v
    usePlayer.setState({ volume: v })
  },
  /** 换音质，从现在的位置接着放。 */
  quality(q: string) {
    const { trackId } = usePlayer.getState()
    if (q !== 'prev') useApp.getState().set({ quality: q })
    if (!trackById(trackId).real || q === usePlayer.getState().tier) return
    usePlayer.setState({ tier: q })
    if (loaded === trackId && !bare) swap(mediaUrl(trackId, q))
  },
  /** 网易云 / QQ 音乐 8 档在线播放音质实时切换并持久化记住。 */
  streamQuality(q: StreamQuality) {
    const tier = qualityToTier(q)
    useApp.getState().set({ streamPlayQuality: q, quality: tier })
    const { trackId } = usePlayer.getState()
    if (!trackById(trackId).real) return
    usePlayer.setState({ tier })
    if (loaded === trackId && !bare) swap(mediaUrl(trackId, tier, q))
  },
  loop(line: number | null) {
    const seg = line === null ? null : segOf(line)
    if (line !== null && !seg) return
    usePlayer.setState({ loop: line })
    if (seg) void player.play(undefined, seg.start)
  },
  /** 只播放一小段（一句或一个词），播完停下并恢复原来的速度。voice 是要不要人声，null 表示按“原唱”开关来。 */
  async clip(from: number, to: number, rate: number, voice: boolean | null = true) {
    const { trackId } = usePlayer.getState()
    if (onceEnd === null) keepRate = usePlayer.getState().rate
    const mine = ++clipId
    onceEnd = Infinity // 还没开始播，先占住，避免 seek 前被 tick 误停
    solo = voice
    usePlayer.setState({ loop: null })
    // 先切好目标倍速再起播，避免先以 1x 播出一截把词头吃掉
    player.rate(rate)
    if (!(await start(trackId, from))) {
      if (clipId === mine) endClip()
      return
    }
    if (clipId !== mine) return
    audio.playbackRate = rate
    onceEnd = to
  },
  once(line: number, rate: number, quiet = false) {
    const seg = segOf(line, quiet)
    return seg && player.clip(seg.start, seg.end - 0.05, rate)
  },
}
/** 一句的起止时间。没对好时间或不在试听片段里时给出提示，quiet 表示不用提示。 */
export function segOf(line: number, quiet = false) {
  const { trackId, dur } = usePlayer.getState()
  const seg = timingOf(trackById(trackId)).lines[line]
  const no = (why: string) => void (quiet || say(why))
  if (following()) return no('跟随播放时控制不了原来的播放器，不能单句播放。')
  if (!seg || !Number.isFinite(seg.start)) return no('先给歌词对好时间，才能单句播放。')
  if (seg.end <= 0 || (dur && seg.start >= dur)) return no('这一句不在这段试听里。')
  return { ...seg, start: Math.max(0, seg.start) }
}
export const songUrl = (id: string) => mediaUrl(id, tierOf(id, useApp.getState().quality) ?? '')
const mediaUrl = (id: string, tier: string, q: StreamQuality = useApp.getState().streamPlayQuality) => {
  if (phone) return phone.song(id, tier, q)
  const extra = platformOfSongId(id) ? `&q=${encodeURIComponent(q)}` : ''
  return `media://song/${encodeURIComponent(id)}?tier=${tier}${extra}`
}

/* ---------- 跟随播放 ---------- */
interface Follow {
  on: boolean
  list: NowPlaying[] // 电脑上正在放音乐的程序
  app: string // 选中的那个
  before: string // 开始跟随前的歌，结束后回到它
}
export const useFollow = create<Follow>(() => ({ on: false, list: [], app: '', before: '' }))
const pickOf = (s: Follow) => (s.on ? (s.list.find((x) => x.app === s.app) ?? s.list.find((x) => x.playing) ?? s.list[0]) : undefined)
export const useFollowed = () => useFollow(pickOf)
const following = () => pickOf(useFollow.getState())

const clock = { base: 0, at: 0 } // 对方在 at 时刻唱到 base 秒
const jump = (t: number) => ((clock.base = t), (clock.at = Date.now()), usePlayer.setState({ time: t }))

export function startFollow(app = '') {
  if (!native) return say('跟随播放要在电脑版里用。')
  player.pause()
  const { on, before } = useFollow.getState()
  useFollow.setState({ on: true, app, before: on ? before : usePlayer.getState().trackId })
  if (!on) void native.follow(true)
  else follow(useFollow.getState().list)
}
export function stopFollow() {
  const { on, before } = useFollow.getState()
  if (!on) return
  void native!.follow(false)
  useFollow.setState({ on: false, list: [], app: '' })
  loaded = ''
  usePlayer.setState({ trackId: before, playing: false, time: 0, loop: null, key: 0, dur: timingOf(trackById(before)).dur })
}
export const nudge = (sec: number) => {
  const app = following()?.app
  if (!app) return
  const { align, set } = useApp.getState()
  set({ align: { ...align, [app]: Math.round(((align[app] ?? 0) + sec) * 10) / 10 } })
}

function follow(list: NowPlaying[]) {
  const was = following()
  useFollow.setState({ list })
  const now = following()
  if (!now) return usePlayer.setState({ playing: false })
  const id = `fo:${now.title}|${now.artist}`
  const changed = usePlayer.getState().trackId !== id
  if (!has(id)) {
    remember([{ id, title: now.title, artist: now.artist || now.name, album: now.album || undefined, source: 'follow', dur: now.dur || undefined, art: early.has(id) ? 'file' : undefined, qualities: [], free: false }])
    fill(id, now)
  }
  if (now.dur) {
    clock.base = now.pos
    clock.at = now.at
  } else if (changed) jump(0) // 对方不提供进度，就从换歌那一刻自己计时
  else if (was && was.playing !== now.playing) {
    clock.base = now.playing ? clock.base : clock.base + (Date.now() - clock.at) / 1000
    clock.at = Date.now()
  }
  usePlayer.setState({ trackId: id, loop: null, rate: 1, key: 0, loading: false, playing: now.playing, dur: now.dur || trackById(id).real?.dur || 0, tier: '' })
  glide()
}
const early = new Set<string>() // 封面有时比歌名先到
const slide = makeLoop(glide, 100)
function glide() {
  slide.stop()
  const now = following()
  if (!now) return
  const t = clock.base + (now.playing ? (Date.now() - clock.at) / 1000 : 0) + (useApp.getState().align[now.app] ?? 0)
  const { dur } = usePlayer.getState()
  usePlayer.setState({ time: Math.max(0, dur ? Math.min(t, dur) : t) })
  if (now.playing) slide.next()
}
/** 对方没给封面或时长时，等一会儿再到 iTunes 查一次。 */
function fill(id: string, now: NowPlaying) {
  setTimeout(async () => {
    const song = trackById(id).real
    if (!song || following()?.title !== now.title || (song.art && song.dur)) return
    const hit = await native!.lookup(now.title, now.artist).catch(() => null)
    if (hit) complete(id, { ...(hit.art && !song.art && { art: 'file' }), ...(!song.dur && { dur: hit.dur }) })
  }, 2500)
}
/** 给正在跟随的歌补上封面或时长。 */
function complete(id: string, more: object) {
  const song = has(id) && trackById(id).real
  if (!song) return
  remember([{ ...song, ...more }])
  useCatalog.setState((s) => ({ art: { ...s.art, [id]: (s.art[id] ?? 0) + 1 } }))
  if (usePlayer.getState().trackId === id) {
    if (!usePlayer.getState().dur) usePlayer.setState({ dur: trackById(id).real?.dur ?? 0 })
    void paint(id)
  }
}
native?.on('now', (list) => useFollow.getState().on && follow(list))
native?.on('nowArt', (a) => {
  early.add(`fo:${a.title}|${a.artist}`)
  complete(`fo:${a.title}|${a.artist}`, { art: 'file' })
})
native?.on('failed', (f) => f.id === 'follow' && stopFollow())

/* ---------- 封面颜色、系统媒体面板和记住上次的歌 ---------- */
async function paint(id: string) {
  const { title, artist, real } = trackById(id)
  const ms = navigator.mediaSession // 手机上换成了自己的通知栏控制，见 src/phone/bar.ts
  const show = (art?: string | null) => (ms.metadata = new MediaMetadata({ title, artist, album: real?.album ?? '', artwork: art ? [{ src: art, sizes: '256x256', type: 'image/jpeg' }] : [] }))
  const mine = !id.startsWith('fo:')
  if (mine) show()
  const art = await picture(id)
  if (mine && usePlayer.getState().trackId === id) show(art)
}
if (native) {
  audio.volume = usePlayer.getState().volume
  const acts: [MediaSessionAction, (d: MediaSessionActionDetails) => void][] = [
    ['play', () => void player.play()], ['pause', player.pause], ['nexttrack', () => player.skip(1)], ['previoustrack', () => player.skip(-1)], ['seekto', (d) => d.seekTime !== undefined && player.seek(d.seekTime)],
  ]
  for (const [name, fn] of acts) navigator.mediaSession.setActionHandler(name, fn)
  let timer = 0
  const store = () => {
    clearTimeout(timer)
    timer = 0
    const { trackId, time, volume, mode, queue } = usePlayer.getState()
    if (!trackId.startsWith('fo:')) native!.save('session', { trackId, time, volume, mode, queue: queue.slice(0, 500) } satisfies Session)
  }
  usePlayer.subscribe((s, p) => {
    if (s.trackId !== p.trackId) void paint(s.trackId)
    if (s.trackId !== p.trackId || s.playing !== p.playing || s.volume !== p.volume || s.mode !== p.mode || s.queue !== p.queue) (clearTimeout(timer), (timer = window.setTimeout(store, 300)))
    else timer ||= window.setTimeout(store, 5000) // 播放时每 5 秒记一次位置
  })
  addEventListener('pagehide', store)
  void Promise.resolve().then(() => paint(first))
}
