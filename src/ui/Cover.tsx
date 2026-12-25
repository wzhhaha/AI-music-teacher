import { useId, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { coverUrl, readCover, trackById, useCatalog } from '../catalog'
import type { Track } from '../data/songs'

/** 真实歌曲显示真实封面；没有封面时画一张，颜色由歌曲编号决定。 */
export function Cover({ track, className = '', small }: { track: Track; className?: string; small?: boolean }) {
  const version = useCatalog((s) => s.art[track.id] ?? 0)
  const [broken, setBroken] = useState('')
  const key = track.id + version
  if (track.real?.art && broken !== key)
    return <img className={'cover ' + className} src={coverUrl(track.id, small)} alt={`${track.title} 封面`} loading="lazy" decoding="async" draggable={false} onError={() => setBroken(key)} />
  return <Drawn track={track} className={className} />
}

/** 给系统播放面板用的封面图片：有真封面就用真的，没有就把画的那张转成图片。同一首歌只做一次。 */
export function picture(id: string): Promise<string | null> {
  const key = `${id}|${useCatalog.getState().art[id] ?? 0}`
  if (key !== made.key) made = { key, art: make(id) }
  return made.art
}
let made = { key: '', art: Promise.resolve<string | null>(null) }
async function make(id: string) {
  const track = trackById(id)
  const found = track.real?.art ? await readCover(id) : null
  if (found) return found
  await new Promise((ok) => requestIdleCallback(ok, { timeout: 1000 })) // 不和界面抢时间
  const box = document.createElement('div')
  const root = createRoot(box)
  flushSync(() => root.render(<Drawn track={track} className="" />))
  const svg = box.firstElementChild!
  for (const [k, v] of [['xmlns', 'http://www.w3.org/2000/svg'], ['width', '256'], ['height', '256']]) svg.setAttribute(k, v)
  const img = new Image()
  img.src = 'data:image/svg+xml,' + encodeURIComponent(svg.outerHTML)
  root.unmount()
  try {
    await img.decode()
  } catch {
    return null
  }
  const cv = document.createElement('canvas')
  cv.width = cv.height = 256
  cv.getContext('2d')!.drawImage(img, 0, 0, 256, 256)
  return cv.toDataURL('image/jpeg', 0.9)
}

/** 用矢量图形画的封面。 */
function Drawn({ track, className }: { track: Track; className: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [a, b, c] = track.colors
  const g = `url(#${id}g)`
  const glow = `url(#${id}r)`
  const soft = `url(#${id}b)`
  const turn = track.seed % 360
  const art: Record<string, ReactNode> = {
    real: (
      <g transform={`rotate(${turn % 50} 100 100)`}>
        <circle cx="58" cy="46" r="96" fill={glow} opacity=".8" />
        {[88, 74, 60, 46].map((r, i) => (
          <circle key={r} cx={128 - (turn % 30)} cy={126} r={r} fill="none" stroke="#fff" strokeOpacity={0.12 + i * 0.05} strokeWidth="1.500" strokeDasharray={`${r * 4} ${r}`} transform={`rotate(${turn + i * 47} ${128 - (turn % 30)} 126)`} />
        ))}
        <circle cx={128 - (turn % 30)} cy="126" r="26" fill={c} opacity=".92" />
        <circle cx={128 - (turn % 30)} cy="126" r="6" fill={a} />
      </g>
    ),
    rain: (
      <>
        <circle cx="142" cy="58" r="58" fill={glow} />
        <circle cx="142" cy="58" r="21" fill="#fff4ea" />
        {Array.from({ length: 22 }, (_, i) => (
          <path key={i} d={`M${(i * 37) % 210} ${(i * 53) % 130}l-6 ${16 + (i % 4) * 5}`} stroke="#fff" strokeOpacity={0.16 + (i % 3) * 0.1} strokeWidth="1.4" strokeLinecap="round" />
        ))}
        <ellipse cx="92" cy="172" rx="78" ry="13" fill="#fff" opacity=".13" />
        <ellipse cx="92" cy="172" rx="48" ry="7" fill="#fff" opacity=".17" />
        <g transform="rotate(-9 90 118)">
          <rect x="52" y="92" width="78" height="52" rx="4" fill="#fdf6ef" />
          <path d="M52 95l39 28 39-28" fill="none" stroke={b} strokeWidth="2.4" strokeLinejoin="round" />
          <circle cx="91" cy="123" r="6" fill={c} />
        </g>
      </>
    ),
    window: (
      <>
        <circle cx="150" cy="44" r="70" fill={glow} />
        <path d="M58 182V84a42 42 0 0 1 84 0v98Z" fill="#fffaf3" />
        <path d="M66 176V86a34 34 0 0 1 68 0v90Z" fill={b} />
        <path d="M66 176v-34c20-14 44-14 68-2v36Z" fill={c} opacity=".85" />
        <path d="M100 52v124M66 104h68" stroke="#fffaf3" strokeWidth="5" />
        {[[30, 60, 20], [168, 98, 70], [38, 132, 120], [160, 158, 10], [90, 30, 45], [182, 34, 100], [16, 172, 60]].map(([x, y, r], i) => (
          <ellipse key={i} cx={x} cy={y} rx="9" ry="5" fill="#fff" opacity=".88" transform={`rotate(${r} ${x} ${y})`} />
        ))}
      </>
    ),
    lantern: (
      <>
        {[[52, 74, 1], [112, 52, 1.35], [160, 92, 0.85]].map(([x, y, s], i) => (
          <g key={i} transform={`translate(${x} ${y}) scale(${s})`}>
            <circle r="42" fill={glow} />
            <rect x="-13" y="-17" width="26" height="34" rx="10" fill={c} />
            <path d="M-6-16v32M0-17v34M6-16v32" stroke={b} strokeOpacity=".45" strokeWidth="1.5" />
            <rect x="-7" y="-21" width="14" height="4" rx="1.5" fill="#3a1a22" />
            <rect x="-7" y="17" width="14" height="4" rx="1.5" fill="#3a1a22" />
          </g>
        ))}
        <rect y="136" width="200" height="64" fill={a} opacity=".6" />
        {Array.from({ length: 9 }, (_, i) => (
          <rect key={i} x={[36, 92, 146, 44, 100, 152, 50, 106, 30][i]} y={144 + i * 6} width={[34, 46, 26, 26, 34, 20, 16, 22, 12][i]} height="2.4" rx="1.2" fill={c} opacity={0.75 - i * 0.07} />
        ))}
      </>
    ),
    ferry: (
      <>
        <circle cx="54" cy="52" r="50" fill={glow} />
        <circle cx="54" cy="52" r="17" fill={c} />
        <path d="M0 118l22-16 14 8 20-24 18 20 26-30 22 26 24-12 26 20 28-14v60H0Z" fill={a} opacity=".55" />
        <g transform="translate(66 92)">
          <path d="M0 34h92l-12 20H12Z" fill="#fbf3de" />
          <rect x="12" y="16" width="66" height="18" rx="2" fill="#fbf3de" />
          <rect x="22" y="2" width="42" height="14" rx="2" fill="#fbf3de" />
          {[18, 30, 42, 54, 66].map((x) => (
            <rect key={x} x={x} y="21" width="7" height="8" rx="1" fill="#e08b3c" />
          ))}
          <path d="M5 42h82" stroke={b} strokeWidth="3" />
        </g>
        <path d="M0 146q16-10 33 0t33 0 33 0 33 0 33 0 35 0v54H0Z" fill={b} />
        <path d="M0 164q16-9 33 0t33 0 33 0 33 0 33 0 35 0v36H0Z" fill={a} />
      </>
    ),
    sand: (
      <>
        <circle cx="100" cy="100" r="84" fill={glow} opacity=".8" />
        <path d="M56 38h88c0 34-24 46-34 62 10 16 34 28 34 62H56c0-34 24-46 34-62-10-16-34-28-34-62Z" fill="#fff" opacity=".18" stroke="#fff" strokeOpacity=".7" strokeWidth="2" />
        <path d="M70 66h60c-6 15-20 22-30 33-10-11-24-18-30-33Z" fill={c} />
        <path d="M64 158c4-18 22-26 36-34 14 8 32 16 36 34Z" fill={c} />
        <path d="M100 98v30" stroke={c} strokeWidth="2" />
        <path d="M48 36h104M48 164h104" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
      </>
    ),
    tram: (
      <>
        {Array.from({ length: 7 }, (_, i) => (
          <path key={i} d={`M100 96L${-40 + i * 47} 210`} stroke={c} strokeOpacity=".4" strokeWidth="1.5" />
        ))}
        <circle cx="100" cy="84" r="66" fill={glow} />
        <rect x="58" y="42" width="84" height="98" rx="14" fill={a} stroke={c} strokeWidth="2.5" />
        <rect x="68" y="56" width="64" height="36" rx="6" fill={c} />
        <path d="M100 56v36" stroke={a} strokeWidth="2.5" />
        <circle cx="74" cy="118" r="6" fill="#fff" />
        <circle cx="126" cy="118" r="6" fill="#fff" />
        <path d="M84 42L100 20l16 22M40 20h120" fill="none" stroke={c} strokeWidth="2.5" />
      </>
    ),
    phone: (
      <>
        <circle cx="100" cy="106" r="74" fill={glow} opacity=".55" />
        <path d="M40 84c0-26 120-26 120 0l-4 18-24-4-3-14c-10-4-48-4-58 0l-3 14-24 4Z" fill={c} />
        <path d="M66 104h68l14 60H52Z" fill={c} opacity=".92" />
        <circle cx="100" cy="134" r="22" fill={b} />
        {Array.from({ length: 9 }, (_, i) => (
          <circle key={i} cx={100 + 15 * Math.cos(i * 0.62 - 0.6)} cy={134 + 15 * Math.sin(i * 0.62 - 0.6)} r="2.700" fill={c} />
        ))}
        <circle cx="100" cy="134" r="6" fill={a} />
      </>
    ),
    lamp: (
      <>
        <path d="M112 54L36 200h152Z" fill={c} opacity=".26" />
        <path d="M112 54L74 200h76Z" fill={c} opacity=".24" />
        <circle cx="112" cy="54" r="36" fill={glow} />
        <path d="M58 200V70q0-26 28-26h16" fill="none" stroke="#0e0c18" strokeWidth="6" strokeLinecap="round" />
        <path d="M96 40h32l6 14H90Z" fill="#0e0c18" />
        <ellipse cx="112" cy="55" rx="15" ry="4.500" fill="#fff6dc" />
        <path d="M122 186c0-22 4-30 11-30s11 8 11 30Z" fill="#0e0c18" />
        <circle cx="133" cy="148" r="8" fill="#0e0c18" />
      </>
    ),
  }
  return (
    <svg className={'cover ' + className} viewBox="0 0 200 200" role="img" aria-label={`${track.title} 封面`}>
      <defs>
        <linearGradient id={id + 'g'} x1="0" y1="0" x2=".5" y2="1">
          <stop stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
        <radialGradient id={id + 'r'}>
          <stop stopColor={c} stopOpacity=".75" />
          <stop offset="1" stopColor={c} stopOpacity="0" />
        </radialGradient>
        <filter id={id + 'b'}>
          <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" />
          <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .5 -.18" />
        </filter>
      </defs>
      <rect width="200" height="200" fill={g} />
      {art[track.cover]}
      <rect width="200" height="200" filter={soft} opacity=".22" />
    </svg>
  )
}
