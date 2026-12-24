// 桌面歌词窗口。只负责显示，内容由主窗口送来；字的填色按时间自己推算，不用每帧通信。
import type { Cmd, DeskLine } from './core/api'
import './styles/desk.css'

const { native } = window
const root = document.getElementById('desk')!
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}

/* ---------- 按钮 ---------- */
const ICONS: Record<string, string> = {
  prev: 'M18.5 6v12L9 12l9.500-6ZM6 6v12', next: 'M5.500 6v12L15 12 5.500 6ZM18 6v12', play: 'M8 5.200v13.600L19 12 8 5.200Z', pause: 'M8 5.500v13M16 5.500v13',
  bigger: 'M4 18 9 6l5 12M5.700 14h6.600M18 8v6M15 11h6', smaller: 'M4 18 9 6l5 12M5.700 14h6.600M15 11h6', lock: 'M6 11h12v9H6v-9ZM8.500 11V8a3.500 3.500 0 0 1 7 0v3', open: 'M6 11h12v9H6v-9ZM8.500 11V8a3.500 3.500 0 0 1 6.800-1.200', x: 'M6 6l12 12M18 6 6 18',
}
const icon = (n: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`
const bar = make('div', 'tools')
const button = (cmd: Cmd, pic: string, label: string) => {
  const b = make('button', 'tool')
  b.type = 'button'
  b.innerHTML = icon(pic)
  b.title = label
  b.setAttribute('aria-label', label)
  b.onclick = () => native?.deskDo({ cmd })
  bar.append(b)
  return b
}
button('smaller', 'smaller', '字小一点')
button('bigger', 'bigger', '字大一点')
button('prev', 'prev', '上一首')
const play = button('toggle', 'play', '播放')
button('next', 'next', '下一首')
const lock = button('lock', 'lock', '锁定')
button('desk', 'x', '关闭桌面歌词')
const text = make('div', 'text')
root.append(bar, text)

/* ---------- 歌词 ---------- */
let line: DeskLine | null = null
let shown = ''
let cells: { el: HTMLElement; s: number; e: number }[] = []
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹'
function draw(l: DeskLine) {
  const key = JSON.stringify([l.words, l.zh])
  if (key === shown) return
  shown = key
  cells = []
  const row = make('p', 'words')
  row.lang = l.lang
  for (const w of l.words) {
    if (!w) {
      row.append(make('i', 'gap'))
      continue
    }
    const el = make('span', 'w')
    if (w.r) el.append(make('small', 'r', l.lang === 'zh-HK' || l.lang === 'yue' ? w.r.replace(/\d/g, (d) => SUP[+d]) : w.r))
    if (w.t) el.append(make('b', 'o', w.t))
    row.append(el)
    cells.push({ el, s: w.s, e: w.e })
  }
  text.replaceChildren(...(l.words.length ? [row] : []), ...(l.zh ? [make('p', l.words.length ? 'zh' : 'zh only', l.zh)] : []))
}
let frame = 0
function paint() {
  if (!line) return
  const t = line.time + (line.playing ? ((Date.now() - line.at) / 1000) * line.rate : 0)
  for (const { el, s, e } of cells) {
    const p = !Number.isFinite(s) || t <= s ? 0 : t >= e ? 100 : Math.round(((t - s) / (e - s || 1)) * 100)
    if (el.dataset.p !== String(p)) (el.dataset.p = String(p)), el.style.setProperty('--p', p + '%')
  }
  cancelAnimationFrame(frame)
  if (line.playing) frame = requestAnimationFrame(paint)
}
native?.on('desk', (l) => {
  line = l
  root.style.setProperty('--size', l.size + 'px')
  for (const [i, k] of ['--rd', '--ko', '--zr'].entries()) root.style.setProperty(k, l.scale[i].toFixed(4))
  root.style.setProperty('--accent', l.accent)
  root.classList.toggle('locked', l.lock)
  if (l.lock) root.classList.remove('hot')
  play.innerHTML = icon(l.playing ? 'pause' : 'play')
  play.title = l.playing ? '暂停' : '播放'
  lock.innerHTML = icon(l.lock ? 'lock' : 'open')
  lock.title = l.lock ? '解锁' : '锁定：鼠标能点到后面的窗口'
  for (const b of [play, lock]) b.setAttribute('aria-label', b.title)
  draw(l)
  paint()
})
new ResizeObserver(() => native?.deskDo({ h: root.offsetHeight })).observe(root)

/* ---------- 鼠标 ---------- */
let from: [number, number] | null = null
let away = 0
let solid = false
addEventListener('mousemove', (e) => {
  root.classList.add('hot')
  clearTimeout(away)
  away = window.setTimeout(() => !from && root.classList.remove('hot'), 1600)
  // 锁定时整个窗口不挡鼠标，只有解锁按钮能点
  const over = !!line?.lock && !!(e.target as HTMLElement).closest?.('.tool')
  if (line?.lock && over !== solid) native?.deskDo({ solid: (solid = over) })
})
document.documentElement.addEventListener('mouseleave', () => {
  if (from) return
  root.classList.remove('hot')
  if (solid) native?.deskDo({ solid: (solid = false) })
})
root.addEventListener('pointerdown', (e) => {
  if (e.button || line?.lock || (e.target as HTMLElement).closest('.tool')) return
  from = [e.screenX, e.screenY]
  root.setPointerCapture(e.pointerId)
})
root.addEventListener('pointermove', (e) => {
  if (!from) return
  const move: [number, number] = [e.screenX - from[0], e.screenY - from[1]]
  if (!move[0] && !move[1]) return
  from = [e.screenX, e.screenY]
  native?.deskDo({ move })
})
for (const end of ['pointerup', 'pointercancel'] as const) root.addEventListener(end, () => (from = null))
