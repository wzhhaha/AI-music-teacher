// 桌面歌词窗口。只负责显示，内容由主窗口送来；字的填色按时间自己推算，不用每帧通信。
import type { Cmd, DeskLine, Side } from './core/api'
import { DESK, deskWidth } from './core/desk'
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
/** 换图标和名字。没变就不动，不然正按着的时候图标被换掉，这一下就白点了。 */
const look = (b: HTMLButtonElement, pic: string, label: string) => {
  if (b.dataset.pic === pic) return
  b.dataset.pic = pic
  b.innerHTML = icon(pic)
  b.title = label
  b.setAttribute('aria-label', label)
}
const button = (cmd: Cmd, pic: string, label: string) => {
  const b = make('button', 'tool')
  b.type = 'button'
  look(b, pic, label)
  b.onclick = () => native?.deskDo({ cmd })
  bar.append(b)
  return b
}
button('smaller', 'smaller', '字小一点')
const num = make('span', 'num')
bar.append(num)
button('bigger', 'bigger', '字大一点')
button('prev', 'prev', '上一首')
const play = button('toggle', 'play', '播放')
button('next', 'next', '下一首')
const lock = button('lock', 'open', '锁定：鼠标能点到后面的窗口')
lock.classList.add('lock')
button('desk', 'x', '关闭桌面歌词')
const text = make('div', 'text')
root.append(bar, text)
// 四条边和四个角都能拖
for (const y of [-1, 0, 1])
  for (const x of [-1, 0, 1]) {
    if (!x && !y) continue
    const el = Object.assign(make('i', 'grip'), { side: [x, y] })
    el.dataset.side = `${['top', '', 'bottom'][y + 1]} ${['left', '', 'right'][x + 1]}`
    root.append(el)
  }

/* ---------- 歌词 ---------- */
let line: DeskLine | null = null
const sized = (size: number) => {
  root.style.setProperty('--size', size + 'px')
  num.textContent = String(Math.round(size))
}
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
  if (drag?.side && line) l = { ...l, size: line.size } // 正在拖边沿，以拖出来的为准
  if (l.lock !== line?.lock) {
    // 刚锁上时鼠标还停在锁上，原地再点一下就该解锁，不能点到后面的窗口去
    solid = l.lock && !!held
    if (solid) native?.deskDo({ solid })
    else if (l.lock) root.classList.remove('hot')
  }
  line = l
  sized(l.size)
  for (const [i, k] of ['--rd', '--ko', '--zr'].entries()) root.style.setProperty(k, l.scale[i].toFixed(4))
  root.style.setProperty('--accent', l.accent)
  root.classList.toggle('locked', l.lock)
  look(play, ...((l.playing ? ['pause', '暂停'] : ['play', '播放']) as [string, string]))
  look(lock, ...((l.lock ? ['lock', '解锁'] : ['open', '锁定：鼠标能点到后面的窗口']) as [string, string]))
  draw(l)
  paint()
  tell() // 窗口藏着时浏览器不排版，下面的 ResizeObserver 不会响，所以画完自己量一次。主程序收到才显示窗口
})
/**
 * 鼠标在按钮上时，按钮在屏幕上的位置不能变，不然连点两下就点空了。
 * 窗口的底边不动、往上长：长高多少，按钮就往下让多少；要变矮时先不变，等鼠标离开按钮再变。
 */
let held = 0 // 鼠标移到按钮上时窗口有多高，不在按钮上是 0
const hold = (h: number) => {
  held = h
  root.style.minHeight = h ? h + 'px' : ''
  tell()
}
const tell = () => {
  const h = root.offsetHeight
  bar.style.translate = held && h > held ? `0 ${h - held}px` : ''
  native?.deskDo({ h })
}
new ResizeObserver(tell).observe(root)

/* ---------- 鼠标 ---------- */
/** 正在拖。有 side 是拖边沿缩放，没有是移动窗口；w、h、size 是开始拖时的宽、高和字号。 */
let drag: { x: number; y: number; side?: Side; w: number; h: number; size: number } | null = null
let away = 0
let near = false // 鼠标在歌词上，主程序正盯着它
let solid = false // 锁定了，但鼠标在解锁按钮上，这时窗口要接住点击
const warm = () => {
  root.classList.add('hot')
  if (!near) native?.deskDo({ near: (near = true) })
  clearTimeout(away)
  away = window.setTimeout(() => (drag || held ? warm() : root.classList.remove('hot')), 1600) // 停在歌词上过一会儿收起，停在按钮上不收
}
/** 鼠标离开了歌词，或者窗口关掉了。 */
const cool = () => {
  near = false
  if (drag) return
  clearTimeout(away)
  root.classList.remove('hot')
  if (held) hold(0)
  if (solid) native?.deskDo({ solid: (solid = false) })
}
addEventListener('mousemove', (e) => {
  warm()
  const on = !!(e.target as HTMLElement).closest?.('.tools')
  if (on !== !!held) hold(on ? root.offsetHeight : 0)
  // 锁定时整个窗口不挡鼠标，只有解锁按钮能点
  if (line?.lock && on !== solid) native?.deskDo({ solid: (solid = on) })
})
native?.on('deskAway', cool) // 不用网页自己的 mouseleave：窗口在鼠标底下变大变小时会误报，锁定过以后又收不到
root.addEventListener('pointerdown', (e) => {
  const el = e.target as HTMLElement & { side?: Side }
  if (e.button || !line || line.lock || el.closest('.tool')) return
  drag = { x: e.screenX, y: e.screenY, side: el.side, w: innerWidth, h: root.offsetHeight, size: line.size }
  // 拖边沿由那条边自己接着收，鼠标样子才不变；拖窗口由整个窗口收，因为按住的那个字会随着换句消失
  ;(el.side ? el : root).setPointerCapture(e.pointerId)
  if (!el.side) return
  root.classList.add('sizing')
  root.classList.toggle('down', el.side[1] > 0)
  native?.deskDo({ side: el.side })
})
const drop = () => {
  if (!drag) return
  drag = null
  root.classList.remove('sizing', 'down')
  native?.deskDo({ side: null })
  warm()
}
root.addEventListener('lostpointercapture', drop)
root.addEventListener('pointermove', (e) => {
  if (!drag || !line) return
  if (!e.buttons) return drop() // 已经松手了，只是没有收到消息
  const move: [number, number] = [e.screenX - drag.x, e.screenY - drag.y]
  if (drag.side) return scale(drag.side, drag, move)
  if (!move[0] && !move[1]) return
  drag.x = e.screenX
  drag.y = e.screenY
  native?.deskDo({ move })
})
const PAD = 62 // 上下留白，不跟着字号变
/** 拖边沿：往外拖字变大，往里拖变小，窗口跟着变。拖左右看宽度，拖上下看高度，拖角两边都算。 */
function scale([sx, sy]: Side, { w, h, size: was }: { w: number; h: number; size: number }, [mx, my]: [number, number]) {
  const [dx, dy] = [mx * sx, my * sy]
  const more = sx && sy ? (dx + dy) / (w + h) : sx ? dx / w : dy / (h - PAD)
  const size = Math.round(Math.max(DESK.min, Math.min(DESK.max, was * (1 + more))) * 10) / 10
  if (!line || size === line.size) return
  line = { ...line, size }
  sized(size)
  // 先按新的宽度排一次，量出高度，这样窗口的宽和高能一步到位
  root.style.width = deskWidth(size, screen.availWidth) + 'px'
  const tall = root.offsetHeight
  root.style.width = ''
  native?.deskDo({ size, h: tall })
}
