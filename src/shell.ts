// 电脑版：把播放状态告诉主程序，并执行从托盘、任务栏和桌面歌词发来的操作。
import { native, trackById, useCatalog } from './catalog'
import type { Cmd, DeskLine } from './core/api'
import { DESK } from './core/desk'
import { LANG_TAG, timingOf } from './data/songs'
import { lineAt, player, SIZES, useApp, usePlayer } from './store'

if (native) {
  const box = native
  let told = ''
  const tell = () => {
    const { desk, deskLock, mini, toTray } = useApp.getState()
    const { trackId, playing } = usePlayer.getState()
    const { title, artist } = trackById(trackId)
    const s = { title, artist, playing, desk, lock: deskLock, mini, toTray }
    const key = JSON.stringify(s)
    if (key !== told) (told = key), box.shell(s)
  }

  let sent: (DeskLine & { key: string }) | null = null
  const line = () => {
    const app = useApp.getState()
    if (!app.desk) return void (sent = null)
    const s = usePlayer.getState()
    const track = trackById(s.trackId)
    const i = lineAt(s)
    const text = track.lines[i]
    const { deskSize: size, deskLock: lock, layers } = app
    const scale = [app.readSize, app.lyricSize, app.zhSize].map((n) => n / SIZES.lyricSize) as DeskLine['scale']
    const rate = s.loading ? 0 : s.rate // 加载时字先停住，按钮仍然是“暂停”
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--desk-accent').trim() || '#8fd0ff'
    const key = [s.trackId, text ? i : -1, !!text?.zh, s.playing, rate, size, scale, lock, layers.reading, layers.original, layers.zh, accent].join('|')
    const now = Date.now()
    const drift = sent ? Math.abs(sent.time + (sent.playing ? ((now - sent.at) / 1000) * sent.rate : 0) - s.time) : 9
    if (sent?.key === key && drift < 0.25) return
    const at = timingOf(track).lines[i]?.words
    sent = {
      key,
      words: text ? text.words.map((w, k) => (w ? { t: layers.original || !w.r ? w.t : '', ...(layers.reading && w.r && { r: w.r }), s: at?.[k]?.s ?? 0, e: at?.[k]?.e ?? 0 } : null)) : [],
      zh: text ? (layers.zh ? (text.zh ?? '') : '') : `${track.title}${track.artist ? ' · ' + track.artist : ''}`,
      lang: LANG_TAG[track.lang],
      time: s.time, at: now, rate, playing: s.playing, size, scale, lock, accent,
    }
    const { key: _, ...body } = sent
    box.desk(body)
  }
  const both = () => (tell(), line())
  usePlayer.subscribe(both)
  useApp.subscribe(both)
  useCatalog.subscribe(() => ((sent = null), both()))
  queueMicrotask(both)

  const size = (d: number) => useApp.getState().set({ deskSize: Math.max(DESK.min, Math.min(DESK.max, Math.round(useApp.getState().deskSize) + d)) })
  const acts: Record<Cmd, () => void> = {
    toggle: player.toggle,
    prev: () => player.skip(-1),
    next: () => player.skip(1),
    desk: () => useApp.getState().set({ desk: !useApp.getState().desk }),
    lock: () => useApp.getState().set({ deskLock: !useApp.getState().deskLock }),
    mini: () => useApp.getState().set({ mini: !useApp.getState().mini }),
    bigger: () => size(3),
    smaller: () => size(-3),
  }
  native.on('cmd', (c) => acts[c]?.())
  native.on('deskSize', (deskSize) => useApp.getState().set({ deskSize }))
}
