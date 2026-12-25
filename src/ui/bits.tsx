import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBand } from '../band'
import { byline, native, phone, sourceName, useCatalog, useDownloads, useTrack } from '../catalog'
import { platformOfSongId, qualityForPlatform, STREAM_QUALITIES, type StreamQuality } from '../core/platforms'
import { nearest, type Song, type Tier } from '../core/song'
import { HARD, LANG_NAME, LANG_TAG } from '../data/songs'
import { startBatchDownload } from '../platforms'
import { sampleOf } from '../sounds'
import { go, player, useApp, usePlayer } from '../store'
import { give, take, useSync } from '../sync'
import { Cover } from './Cover'
import { Icon, type IconName } from './Icon'
import { useLayer } from './layers'

type BtnProps = {
  icon?: IconName
  fill?: boolean
  children?: ReactNode
  label?: string
  kind?: 'plain' | 'main' | 'ghost' | 'icon'
  on?: boolean
  danger?: boolean
  disabled?: boolean
  className?: string
  tip?: string // 鼠标停上去的说明
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void
}
export function Btn({ icon, fill, children, label, tip = children ? undefined : label, kind = 'plain', on, danger, disabled, className = '', onClick }: BtnProps) {
  const cls = ['btn', 'btn-' + (children ? kind : 'icon'), on && 'on', danger && 'danger', className].filter(Boolean).join(' ')
  return (
    <button type="button" className={cls} aria-label={label} title={tip} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {icon && (
        <span className="btn-ic">
          <Icon n={icon} fill={fill} />
        </span>
      )}
      {children && <span>{children}</span>}
    </button>
  )
}

/** 弹出菜单：渲染到 body，避免被主题的切角或滚动区域裁掉。 */
export function Pop({ button, children, width = 260 }: { button: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; width?: number }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState<CSSProperties>({ visibility: 'hidden' })
  const anchor = useRef<HTMLSpanElement>(null)
  const box = useRef<HTMLDivElement>(null)
  useLayer(open, () => setOpen(false))
  useLayoutEffect(() => {
    if (!open || !anchor.current || !box.current) return
    const safe = (side: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-' + side)) || 0
    const place = () => {
      const a = anchor.current!.getBoundingClientRect()
      const h = box.current!.offsetHeight
      const w = Math.min(width, innerWidth - 24)
      const below = a.bottom + 8 + h < innerHeight - 8 - safe('b')
      setAt({ width: w, left: Math.max(12, Math.min(a.left + a.width / 2 - w / 2, innerWidth - w - 12)), top: below ? a.bottom + 8 : Math.max(8 + safe('t'), a.top - h - 8) })
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(box.current)
    const away = (e: Event) => !box.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('pointerdown', away)
    addEventListener('resize', place)
    return () => {
      watch.disconnect()
      document.removeEventListener('pointerdown', away)
      removeEventListener('resize', place)
    }
  }, [open, width])
  return (
    <span className="pop-anchor" ref={anchor}>
      {button(open, () => setOpen((o) => !o))}
      {open &&
        createPortal(
          <div className="pop panel" ref={box} style={at}>
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </span>
  )
}

export function Dialog({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  const close = () => useApp.getState().set({ modal: null })
  const ref = useRef<HTMLDivElement>(null)
  useLayer(true, close)
  useEffect(() => {
    if (phone) return // 手机上一聚焦就会弹出键盘，挡住半个屏幕
    const before = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('input, button.btn-main')?.focus()
    return () => before?.focus()
  }, [])
  return (
    <div className="veil" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className={'dialog panel' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="dialog-head">
          <h2>{title}</h2>
          <Btn icon="x" label="关闭" onClick={close} />
        </header>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  )
}

/** 设置里的一行：图标、名字、说明，右边放按钮。 */
export const Row = ({ icon, name, hint, children }: { icon: IconName; name: string; hint?: string; children?: ReactNode }) => (
  <div className="set-row">
    <Icon n={icon} />
    <span>
      {name}
      {hint && <small>{hint}</small>}
    </span>
    <div className="set-ctl">{children}</div>
  </div>
)

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>
          {name}
        </button>
      ))}
    </div>
  )
}

export function Switch({ on, onChange, children, hint }: { on: boolean; onChange: () => void; children: ReactNode; hint?: string }) {
  return (
    <button type="button" className="switch-row" role="switch" aria-checked={on} onClick={onChange}>
      <span>
        {children}
        {hint && <small>{hint}</small>}
      </span>
      <i className={'switch' + (on ? ' on' : '')} />
    </button>
  )
}

/** 小开关，放在一排按钮里用。tip 说明开着和关着有什么不同。 */
export function Toggle({ on, onChange, children, tip, done = -1 }: { on: boolean; onChange: () => void; children: ReactNode; tip: string; done?: number }) {
  return (
    <button type="button" className="btn btn-plain toggle" role="switch" aria-checked={on} title={tip} onClick={onChange}>
      <span>{children}</span>
      <i className={'switch' + (on ? ' on' : '')} />
      {done >= 0 && <i className="toggle-bar" role="progressbar" aria-label={tip} style={{ width: done * 100 + '%' }} />}
    </button>
  )
}
/** 原唱开关：关掉只剩伴奏。正在后台做更干净的伴奏时，底边有一条进度。 */
export function VocalSwitch({ id }: { id: string }) {
  const on = useApp((s) => s.vocal)
  const done = useBand((s) => (s.id === id ? s.done : -1))
  return (
    <Toggle on={on} done={done} onChange={() => player.vocal(!on)} tip={on ? '关掉原唱，只留伴奏' : done >= 0 ? `正在准备更干净的伴奏 ${Math.round(done * 100)}%` : '打开原唱'}>
      原唱
    </Toggle>
  )
}

/** 下拉框。里面的 button 是收起时的样子，名字太长用省略号收尾；不支持自己画列表的老浏览器会略过它，照旧显示系统的下拉框。 */
export function Select<T extends string>({ value, options, onChange, label, id }: { value: T; options: readonly (readonly [value: T, text: string])[]; onChange: (v: T) => void; label?: string; id?: string }) {
  return (
    <select className="input" id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      <button type="button">{options.find(([v]) => v === value)?.[1]}</button>
      {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
    </select>
  )
}

export function Slider({ value, min = 0, max = 100, step = 1, onChange, label }: { value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; label: string }) {
  return (
    <input
      className="slider"
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ '--p': `${((value - min) / (max - min || 1)) * 100}%` } as CSSProperties}
      onChange={(e) => onChange(+e.target.value)}
    />
  )
}

export function Heart({ id }: { id: string }) {
  const on = useApp((s) => s.liked.includes(id))
  return <Btn icon="heart" fill={on} on={on} className="heart" label={on ? '取消喜欢' : '标记喜欢'} onClick={(e) => (e.stopPropagation(), useApp.getState().like(id))} />
}

function FolderList({ id, close }: { id: string; close: () => void }) {
  const folders = useApp((s) => s.folders)
  const { toggleIn, set } = useApp.getState()
  return (
    <div className="menu">
      <p className="menu-title">收藏到</p>
      {folders.map((f) => (
        <button key={f.id} type="button" className="menu-item" aria-pressed={f.tracks.includes(id)} onClick={() => toggleIn(f.id, id)}>
          <Icon n="folder" />
          <span>{f.name}</span>
          {f.tracks.includes(id) && <Icon n="check" />}
        </button>
      ))}
      <button type="button" className="menu-item accent" onClick={() => (close(), set({ modal: { type: 'folder', track: id } }))}>
        <Icon n="plus" />
        <span>新建收藏夹</span>
      </button>
    </div>
  )
}
export const FolderMenu = ({ id }: { id: string }) => (
  <Pop width={230} button={(open, toggle) => <Btn icon="folder" on={open} label="收藏到收藏夹" onClick={toggle} />}>
    {(close) => <FolderList id={id} close={close} />}
  </Pop>
)

export const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** 调用主程序的功能，失败时把原因显示出来。 */
export const attempt = (job: Promise<unknown> | undefined) => void job?.catch((e: Error) => useApp.getState().say(e.message))

function startDownload(id: string, tier: Tier) {
  useDownloads.setState({ [id]: { got: 0, total: 0 } })
  native!.download(id, tier).catch((e: Error) => {
    useDownloads.setState(({ [id]: _, ...rest }) => rest, true)
    useApp.getState().say(e.message)
  })
}

/** 一行右边的下载按钮：正在传的显示进度，电脑上有的从电脑传，网上能下载的下载。 */
function Get({ id, song }: { id: string; song?: Song }) {
  const job = useDownloads((s) => s[id])
  const near = useSync((s) => id in s.offers) && !song?.have?.length
  if (job) {
    const p = job.total ? Math.round((job.got / job.total) * 100) : 0
    return (
      <button type="button" className="btn btn-icon ring" style={{ '--p': p } as CSSProperties} aria-label={`正在下载 ${p}%，点击取消`} title={job.total ? `正在下载 ${p}%，点击取消` : '准备下载，点击取消'} onClick={() => attempt(native!.cancel(id))}>
        <span className="btn-ic"><Icon n="x" /></span>
      </button>
    )
  }
  if (near) return <Btn icon="download" label="从电脑传过来" onClick={() => take([id])} />
  return song?.free ? <Download song={song} /> : null
}
function Download({ song }: { song: Song }) {
  const want = useApp((s) => s.quality)
  const streamWant = useApp((s) => s.streamDownloadQuality)
  const platform = platformOfSongId(song.id)
  if (song.have?.length) return phone ? null : <Btn icon="check" on label="已下载，点击打开所在文件夹" onClick={() => attempt(native!.reveal(song.id))} />
  if (platform) {
    const startQ = (q: StreamQuality) => void startBatchDownload([song.id], { quality: q })
    return (
      <Pop width={260} button={(open, toggle) => <Btn icon="download" on={open} label="选择音质下载" onClick={toggle} />}>
        {(close) => (
          <div className="menu">
            <p className="menu-title">选择音质下载（自动写入封面与标签）</p>
            {STREAM_QUALITIES.map((q) => (
              <button key={q.id} type="button" className="menu-item" onClick={() => (close(), startQ(q.id))}>
                <span>{qualityForPlatform(q.id, platform)}<small>{q.note}</small></span>
                {q.id === streamWant && <small className="end">默认</small>}
              </button>
            ))}
          </div>
        )}
      </Pop>
    )
  }
  const best = nearest(want, song.qualities.map((q) => q.id))!
  if (song.qualities.length === 1) return <Btn icon="download" label={`下载（${song.qualities[0].name}）`} onClick={() => startDownload(song.id, best)} />
  return (
    <Pop width={230} button={(open, toggle) => <Btn icon="download" on={open} label="选择音质下载" onClick={toggle} />}>
      {(close) => (
        <div className="menu">
          <p className="menu-title">下载哪一种音质</p>
          {song.qualities.map((q) => (
            <button key={q.id} type="button" className="menu-item" onClick={() => (close(), startDownload(song.id, q.id))}>
              <span>{q.name}<small>{q.note}</small></span>
              {q.id === best && <small className="end">默认</small>}
            </button>
          ))}
        </div>
      )}
    </Pop>
  )
}

/** 手机上一行放不下那么多按钮，都收进一个菜单里。 */
function RowMenu({ id, song, find }: { id: string; song?: Song; find: boolean }) {
  return (
    <Pop width={240} button={(open, toggle) => <Btn icon="more" on={open} label="更多" onClick={toggle} />}>
      {(close) => <RowItems id={id} song={song} find={find} close={close} />}
    </Pop>
  )
}
function RowItems({ id, song, find, close }: { id: string; song?: Song; find: boolean; close: () => void }) {
  const [folders, setFolders] = useState(false)
  if (folders) return <FolderList id={id} close={close} />
  return (
    <>
      <div className="menu">
        <button type="button" className="menu-item" onClick={() => setFolders(true)}><Icon n="folder" /><span>收藏到收藏夹</span><Icon n="right" /></button>
        {find && <button type="button" className="menu-item" onClick={() => (close(), useApp.getState().set({ modal: { type: 'find', track: id } }))}><Icon n="spark" /><span>找完整版</span></button>}
      </div>
      {song && <MoreItems song={song} close={close} />}
    </>
  )
}

/** 音乐库里的“更多”菜单。 */
export const MoreMenu = ({ song }: { song: Song }) => (
  <Pop width={220} button={(open, toggle) => <Btn icon="more" on={open} label="更多" onClick={toggle} />}>
    {(close) => <MoreItems song={song} close={close} />}
  </Pop>
)
function MoreItems({ song, close }: { song: Song; close: () => void }) {
  const { set } = useApp.getState()
  const library = useCatalog((s) => s.library)
  const mate = useSync((s) => !!song.have?.length && (phone ? !!s.peers[0]?.online && !(song.id in s.offers) : s.peers.length > 0))
  const other = song.free && song.have?.length ? song.qualities.filter((q) => !song.have!.includes(q.id)) : []
  const remove = !library.includes(song.id) || song.away ? '' : song.source === 'import' && !song.ours ? '从音乐库移除' : song.have?.length ? (phone ? '从手机里删除' : '删除下载的文件') : ''
  return (
    <div className="menu" onClick={close}>
      {!!song.have?.length && !phone && <button type="button" className="menu-item" onClick={() => attempt(native!.reveal(song.id))}><Icon n="folder" /><span>打开所在文件夹</span></button>}
      {mate && <button type="button" className="menu-item" onClick={() => give([song.id])}><Icon n={phone ? 'upload' : 'phone'} /><span>{phone ? '传到电脑' : '传到手机'}</span></button>}
      {other.map((q) => <button key={q.id} type="button" className="menu-item" onClick={() => startDownload(song.id, q.id)}><Icon n="download" /><span>下载{q.name}<small>{q.note}</small></span></button>)}
      {song.page && <button type="button" className="menu-item" onClick={() => attempt(native!.open(song.page!))}><Icon n="link" /><span>打开来源网页</span></button>}
      {remove && <button type="button" className="menu-item" onClick={() => set({ modal: { type: 'forget', track: song.id } })}><Icon n="trash" /><span>{remove}</span></button>}
      {!remove && !song.page && !phone && <p className="menu-title">没有更多操作</p>}
    </div>
  )
}

export function TrackRow({ id, list, extra }: { id: string; list?: string[]; extra?: ReactNode }) {
  const track = useTrack(id)
  const active = usePlayer((s) => s.trackId === id)
  const playing = usePlayer((s) => s.trackId === id && s.playing)
  const got = useApp((s) => s.downloaded.includes(id))
  const { set, say } = useApp.getState()
  const { real } = track
  const best = track.qualities[0]
  const near = useSync((s) => id in s.offers) && !!real?.missing
  const off = near ? '在电脑上，点一下传过来' : real?.away ? (phone ? '文件在电脑上' : '文件在手机上') : real?.missing ? '文件不在原来的位置' : real?.problem ? '格式不支持' : ''
  const start = () => (near ? take([id]) : active ? player.toggle() : void player.play(id, 0, list))
  return (
    <li className={'track' + (active ? ' active' : '') + (off ? ' off' : '')}>
      <button type="button" className="track-play" aria-label={playing ? `暂停 ${track.title}` : `播放 ${track.title}`} onClick={start}>
        <Cover track={track} small />
        <span className="track-ov">
          <Icon n={playing ? 'pause' : 'play'} fill />
        </span>
      </button>
      <button type="button" className="track-main" title={off && !near ? (real?.problem ?? (real?.away ? '' : '放回去，或者重新导入，就能接着播放。')) : undefined} onClick={() => (real ? start() : (active || void player.load(id), go('learn')))}>
        <b lang={LANG_TAG[track.lang]}>{track.title}{real?.isVip && <span className="tag vip-tag">VIP</span>}</b>
        <small>{off ? <em>{off}</em> : byline(track)}</small>
      </button>
      <span className="track-lang num">{real ? (real.dur ? mmss(real.dur) : '') : LANG_NAME[track.lang]}</span>
      <span className={'tag src-' + track.source}>{sourceName(track)}</span>
      <span className="track-q">{track.source !== 'preview' && best?.name}</span>
      <span className="track-acts">
        {!phone && track.source === 'preview' && (real || !native) && (
          <Btn icon="spark" kind="ghost" onClick={() => set({ modal: { type: 'find', track: id } })}>
            找完整版
          </Btn>
        )}
        <Get id={id} song={real} />
        {!native && track.source !== 'preview' && track.source !== 'import' && (
          <Btn
            icon={got ? 'check' : 'download'}
            label={got ? '已下载' : `下载（${best.name}）`}
            on={got}
            onClick={() => {
              if (got) return say('这首歌已经下载好了。')
              set({ downloaded: [id, ...useApp.getState().downloaded] })
              say(`已加入下载：${track.title}，${best.name}（样稿演示，没有真的写入文件）`)
            }}
          />
        )}
        <Heart id={id} />
        {phone ? <RowMenu id={id} song={real} find={!!real && track.source === 'preview'} /> : <FolderMenu id={id} />}
        {extra}
      </span>
    </li>
  )
}

/** 口型示意图：嘴唇宽窄、张开程度和舌位。 */
const MOUTHS: Record<string, [number, number, 'low' | 'up' | 'out' | 'back', string]> = {
  spread: [34, 7, 'low', '嘴角拉开'],
  tap: [27, 13, 'up', '舌尖轻弹'],
  round: [15, 14, 'back', '嘴唇收圆'],
  open: [28, 20, 'low', '张大'],
  teeth: [29, 9, 'out', '舌尖在齿间'],
  hold: [25, 8, 'up', '舌尖顶住'],
}
const SHAPE: Record<string, keyof typeof MOUTHS> = {
  tsu: 'spread', zu: 'spread', shi: 'spread', eu: 'spread', jr: 'tap', wa: 'open', he: 'spread', wo: 'round', soku: 'hold', long: 'round', eo: 'open',
  stop: 'hold', link: 'tap', nasal: 'hold', tense: 'open', pal: 'spread', asp: 'open', th: 'teeth', dh: 'teeth', v: 'hold', er: 'round', ae: 'open', el: 'hold', ent: 'hold', ng: 'open', eoi: 'round', yu: 'round',
  n: 'hold', fu: 'round', chi: 'spread', yoon: 'spread', stopk: 'open', stopp: 'hold', fort: 'open', liquid: 'hold', palat: 'spread', ui: 'spread', rl: 'tap', ih: 'spread', z: 'spread', join: 'tap', oe: 'round', mm: 'hold', entp: 'hold', ah: 'spread',
}
/** 听一个难音，按钮上写着会读什么。 */
export function HearSound({ h }: { h: string }) {
  const { lang, text, play } = sampleOf(h)
  return (
    <button type="button" className="hear" aria-label={`听“${HARD[h].s}”的读音：${text}`} title="单独听这个音" onClick={(e) => (e.stopPropagation(), play())}>
      <Icon n="volume" />
      <span lang={LANG_TAG[lang]}>{text}</span>
    </button>
  )
}
/** 一个难音怎么读：口型、近似音和要点。 */
export function HardSound({ h, near }: { h: string; near?: boolean }) {
  const { s, ipa, py, tip } = HARD[h]
  return (
    <div className="sound">
      <Mouth sound={h} />
      <div>
        <header>
          <b>{s} <code>{ipa}</code></b>
          <HearSound h={h} />
        </header>
        <p>{near && <>近似音：{py}<br /></>}{tip}</p>
      </div>
    </div>
  )
}

export function Mouth({ sound }: { sound: string }) {
  const [w, h, tongue, name] = MOUTHS[SHAPE[sound] ?? 'open']
  const ty = { low: h * 0.75, up: -h * 0.35, out: h * 0.1, back: h * 0.95 }[tongue]
  const cid = 'm' + sound
  return (
    <figure className="mouth">
      <svg viewBox="-50 -34 100 68" aria-hidden="true">
        <clipPath id={cid}>
          <ellipse rx={w} ry={h} />
        </clipPath>
        <path
          className="lip"
          d={`M${-w - 9} 0C${-w * 0.6} ${-h - 14} ${-w * 0.2} ${-h - 13} 0 ${-h - 8}C${w * 0.2} ${-h - 13} ${w * 0.6} ${-h - 14} ${w + 9} 0C${w * 0.6} ${h + 15} ${-w * 0.6} ${h + 15} ${-w - 9} 0Z`}
        />
        <g clipPath={`url(#${cid})`}>
          <rect className="cav" x={-w} y={-h} width={w * 2} height={h * 2} />
          <rect className="teeth" x={-w} y={-h} width={w * 2} height={Math.max(3.5, h * 0.42)} />
          <ellipse className="tongue" cx="0" cy={ty + 5} rx={w * 0.62} ry={h * 0.62} />
        </g>
      </svg>
      <figcaption>{name}</figcaption>
    </figure>
  )
}
