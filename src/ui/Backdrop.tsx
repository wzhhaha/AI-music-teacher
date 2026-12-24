import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Bg, Fx } from '../data/themes'
import type { Track } from '../data/songs'
import { useApp } from '../store'

const url = (f: string) => `${import.meta.env.BASE_URL}bg/${f}.webp`

function Art({ bg }: { bg: Bg }) {
  const vars = { '--pos': bg.pos, '--mpos': bg.mpos, '--zoom': bg.zoom ?? 1.02 } as CSSProperties
  return (
    <div className={'art ' + bg.shape} style={vars}>
      {bg.shape === 'port' && <img className="art-fill" src={url(bg.file)} alt="" />}
      <img className="art-main" src={url(bg.file)} alt="" />
    </div>
  )
}

/** 背景层：图片（或随封面变化的色块）+ 保证文字清晰的底色 + 粒子。 */
export function Backdrop({ bg, track }: { bg?: Bg; track: Track }) {
  const { theme, blur, dim, fx } = useApp()
  const [stack, setStack] = useState<Bg[]>(bg ? [bg] : [])
  useEffect(() => {
    if (!bg) return setStack([])
    // 新图加载完再淡入，避免切换时闪白
    let live = true
    const img = new Image()
    img.src = url(bg.file)
    img.decode().catch(() => {}).then(() => live && setStack((s) => [...s.filter((b) => b.id !== bg.id).slice(-1), bg]))
    return () => void (live = false)
  }, [bg])
  const [a, b, c] = track.colors
  return (
    <div className="backdrop" aria-hidden="true" style={{ '--blur': blur + 'px', '--dim': dim / 50 } as CSSProperties}>
      {theme === 'apple' && (
        <div className="mesh" key={track.id} style={{ '--c1': a, '--c2': b, '--c3': c } as CSSProperties}>
          <i /><i /><i /><i />
        </div>
      )}
      {theme === 'qq' && <div className="sky"><i /><i /><i /></div>}
      {stack.map((x) => <Art key={x.id} bg={x} />)}
      {bg && <div className="scrim" />}
      {bg && fx && <Particles kind={bg.fx} accent={bg.accent} light={bg.tone === 'light'} />}
    </div>
  )
}

function Particles({ kind, accent, light }: { kind: Fx; accent: string; light: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const g = cv.getContext('2d')!
    let w = 0
    let h = 0
    const dpr = Math.min(devicePixelRatio, 1.5)
    const size = () => {
      w = innerWidth
      h = innerHeight
      cv.width = w * dpr
      cv.height = h * dpr
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    size()
    addEventListener('resize', size)
    const n = Math.round((kind === 'snow' ? 64 : 38) * Math.min(1, w / 1200 + 0.25))
    const ps = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, z: 0.3 + Math.random() * 0.7, p: Math.random() * 6.3, star: Math.random() < 0.16 }))
    let raf = 0
    let last = 0
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw)
      if (t - last < 32) return // 约 30 帧，省电
      const dt = Math.min(60, t - last) / 16
      last = t
      g.clearRect(0, 0, w, h)
      for (const p of ps) {
        const up = kind !== 'snow'
        p.y += (up ? -0.32 : 0.42) * p.z * dt
        p.x += Math.sin(t / 2600 + p.p) * 0.25 * dt + (kind === 'snow' ? 0.12 * p.z * dt : 0)
        if (p.y > h + 10) p.y = -10
        if (p.y < -10) p.y = h + 10
        if (p.x > w + 10) p.x = -10
        if (p.x < -10) p.x = w + 10
        const tw = 0.5 + 0.5 * Math.sin(t / 900 + p.p * 3)
        g.globalAlpha = (light ? 0.8 : 0.62) * p.z * (0.45 + 0.55 * tw)
        if (p.star || kind === 'holo') {
          const s = (p.star ? 7 : 3.5) * p.z
          g.fillStyle = kind === 'snow' && light ? '#ffffff' : accent
          g.beginPath()
          for (let k = 0; k < 8; k++) {
            const r = k % 2 ? s * 0.22 : s
            g.lineTo(p.x + r * Math.sin((k * Math.PI) / 4), p.y - r * Math.cos((k * Math.PI) / 4))
          }
          g.fill()
        } else {
          g.fillStyle = kind === 'ember' ? accent : '#fff'
          g.beginPath()
          g.arc(p.x, p.y, (kind === 'ember' ? 1.5 : 2.1) * p.z, 0, 6.3)
          g.fill()
        }
      }
    }
    const vis = () => (cancelAnimationFrame(raf), document.hidden || (raf = requestAnimationFrame(draw)))
    vis()
    document.addEventListener('visibilitychange', vis)
    return () => {
      cancelAnimationFrame(raf)
      removeEventListener('resize', size)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [kind, accent, light])
  return <canvas className="fx" ref={ref} />
}
