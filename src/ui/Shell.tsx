import { useEffect, useRef, useState } from 'react'
import { byline, native, phone, trackById, useTrack } from '../catalog'
import { platformOfSongId, qualityForPlatform, STREAM_QUALITIES, STREAM_QUALITY_MAP } from '../core/platforms'
import { LANG_NAME, LANG_TAG, timingOf } from '../data/songs'
import { BGS, bgsOf, THEMES } from '../data/themes'
import { formatBitrate, usePlatforms } from '../platforms'
import { embedded, go, lineAt, player, shiftName, useApp, usePlayer, useRoute } from '../store'
import { Words } from '../pages/Learn'
import { EkeyModal } from '../pages/Convert'
import { nudge, startFollow, stopFollow, useFollow, useFollowed } from '../player'
import { Btn, Dialog, FolderMenu, Heart, mmss, Pop, Seg, Slider, Switch } from './bits'
import { Cover } from './Cover'
import { FindDialog, ForgetDialog, ImportDialog, ProviderDialog, LicensesDialog, TuneDialog, VoiceDialog } from './Dialogs'
import { LyricsDialog } from './LyricsDialog'
import { PlatformLoginDialog } from './PlatformLogin'
import { FromPc, LinkDialog, PairDialog, ScanDialog, UnpairDialog } from './Sync'
import { Icon, type IconName } from './Icon'
import { useLayer } from './layers'

const NAV: [string, IconName, string][] = [
  ['discover', 'compass', '发现'],
  ['learn', 'lyrics', '学唱'],
  ['practice', 'mic', '跟唱'],
  ['voice', 'wave', '我的声音'],
  ['library', 'library', '音乐库'],
  ['convert', 'disc', '无损转换'],
  ['vocab', 'cards', '生词本'],
  ['progress', 'flag', '学习进度'],
  ['settings', 'gear', '设置'],
]

export function Sidebar() {
  const { page, arg } = useRoute()
  const { folders, liked, learned } = useApp()
  const track = useTrack(usePlayer((s) => s.trackId))
  const from = useFollowed()
  const done = Object.values(learned).reduce((a, b) => a + b.length, 0)
  return (
    <aside className="side">
      <div className="brand">
        <span className="logo"><Icon n="lyrics" /></span>
        <span className="brand-name">
          <b>AI-SING</b>
          <small className="status">{from ? `跟随 ${from.name}` : track.real && !track.lines.length ? '听歌中' : `正在学${LANG_NAME[track.lang] || '唱歌'}`}</small>
        </span>
        <span className="level" title={`已学会 ${done} 句`}>
          {Array.from({ length: Math.floor(done / 4) % 4 }, (_, i) => <Icon key={'m' + i} n="moon" fill />)}
          {Array.from({ length: done % 4 }, (_, i) => <Icon key={i} n="star" fill />)}
        </span>
      </div>
      <nav className="nav" aria-label="主导航">
        {NAV.map(([id, icon, name]) => (
          <button key={id} type="button" data-id={id} className={page === id && !(id === 'library' && folders.some((f) => f.id === arg)) ? 'on' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
            <span className="nav-ic"><Icon n={icon} /></span>
            <span>{name}</span>
          </button>
        ))}
      </nav>
      <div className="side-folders">
        <header>
          <span>收藏夹</span>
          <Btn icon="plus" label="新建收藏夹" onClick={() => useApp.getState().set({ modal: { type: 'folder' } })} />
        </header>
        <button type="button" className={page === 'library' && arg === 'liked' ? 'on' : ''} onClick={() => go('library/liked')}>
          <Icon n="heart" fill />
          <span>我喜欢的</span>
          <small>{liked.length}</small>
        </button>
        {folders.map((f) => (
          <button key={f.id} type="button" className={arg === f.id ? 'on' : ''} onClick={() => go('library/' + f.id)}>
            <Icon n="folder" />
            <span>{f.name}</span>
            <small>{f.tracks.length}</small>
          </button>
        ))}
      </div>
    </aside>
  )
}

export function Topbar() {
  const query = useApp((s) => s.query)
  const page = useRoute((s) => s.page)
  const { set } = useApp.getState()
  const [text, setText] = useState(query)
  useEffect(() => setText(query), [query])
  const type = (v: string) => (set({ query: v }), page !== 'discover' && go('discover'))
  return (
    <header className="topbar">
      <form role="search" className="search" onSubmit={(e) => (e.preventDefault(), go('discover'))}>
        <Icon n="search" />
        <input
          value={text}
          placeholder={native ? '搜歌名、歌手' : '搜歌名、歌手，或一句歌词'}
          aria-label="搜索音乐"
          // 用拼音或假名打字时，等选好字再搜
          onChange={(e) => (setText(e.target.value), (e.nativeEvent as InputEvent).isComposing || type(e.target.value))}
          onCompositionEnd={(e) => type(e.currentTarget.value)}
        />
        {query && <Btn icon="x" label="清空搜索" onClick={() => set({ query: '' })} />}
      </form>
      <div className="top-acts">
        {!embedded && !native && <Btn icon="phone" className="only-wide" onClick={() => set({ phone: true })}>手机版</Btn>}
        <Btn icon="palette" onClick={() => set({ themeOpen: true })}>主题</Btn>
      </div>
    </header>
  )
}

function Progress() {
  const time = usePlayer((s) => Math.round(s.time * 4) / 4)
  const dur = usePlayer((s) => s.dur)
  return (
    <div className="prog-bar">
      <time>{mmss(time)}</time>
      <Slider label="播放进度" max={dur} step={0.1} value={Math.min(time, dur)} onChange={player.seek} />
      <time>{mmss(dur)}</time>
    </div>
  )
}

const MODES = { list: ['repeat', '列表循环', 'one'], one: ['one', '单曲循环', 'shuffle'], shuffle: ['shuffle', '随机播放', 'list'] } as const

function QueueMenu() {
  const queue = usePlayer((s) => s.queue)
  const now = usePlayer((s) => s.trackId)
  return (
    <Pop width={300} button={(open, toggle) => <Btn icon="queue" on={open} label="播放列表" onClick={toggle} />}>
      {() => (
        <div className="menu queue">
          <p className="menu-title">播放列表 · {queue.length} 首</p>
          {queue.length === 0 && <p className="menu-title">从任意列表里点一首歌，就会按那个列表往下播。</p>}
          {queue.slice(0, 200).map((id) => (
            <button key={id} type="button" className="menu-item" aria-pressed={id === now} onClick={() => void player.play(id, 0)}>
              <span>{trackById(id).title}<small>{trackById(id).artist}</small></span>
              {id === now && <Icon n="volume" />}
            </button>
          ))}
        </div>
      )}
    </Pop>
  )
}

/** 跟随播放时，代替音质、速度和音量的一组按钮。 */
function FollowMenu() {
  const now = useFollowed()
  const list = useFollow((s) => s.list)
  const align = useApp((s) => (now ? (s.align[now.app] ?? 0) : 0))
  return (
    <Pop width={280} button={(open, toggle) => <Btn icon="link" on={open} className="follow-btn" onClick={toggle}>{now ? now.name : '等待播放'}</Btn>}>
      {(close) => (
        <div className="menu">
          <p className="menu-title">正在跟随</p>
          {list.length === 0 && <p className="menu-text">还没有别的程序在放音乐。打开网易云等客户端放一首歌，这里就会跟上。</p>}
          {list.map((x) => (
            <button key={x.app} type="button" className="menu-item" aria-pressed={x.app === now?.app} onClick={() => startFollow(x.app)}>
              <Icon n="headphones" />
              <span>{x.name}<small>{x.title}</small></span>
              {x.app === now?.app && <Icon n="check" />}
            </button>
          ))}
          {now && (
            <>
              <p className="menu-title">{now.dur ? '进度对不准时微调' : '对方没有提供进度，从换歌时开始计时'}</p>
              <div className="nudge">
                <Btn onClick={() => nudge(-0.5)}>慢 0.5 秒</Btn>
                <output className="num">{align > 0 ? '+' : ''}{align.toFixed(1)}</output>
                <Btn onClick={() => nudge(0.5)}>快 0.5 秒</Btn>
              </div>
            </>
          )}
          <button type="button" className="menu-item" onClick={() => (close(), stopFollow())}><Icon n="x" /><span>停止跟随</span></button>
        </div>
      )}
    </Pop>
  )
}

export function PlayerBar() {
  const { trackId, playing, loading, rate, key, loop, volume, mode, tier } = usePlayer()
  const active = usePlayer(lineAt)
  const { quality, streamPlayQuality, desk, vocal } = useApp()
  const track = useTrack(trackId)
  const follow = useFollow((s) => s.on)
  const playMeta = usePlatforms((s) => s.playMeta[trackId])
  const platform = platformOfSongId(trackId)
  const { set } = useApp.getState()
  const q = track.qualities.find((x) => x.id === (track.real ? tier || quality : quality)) ?? track.qualities[0]
  const [modeIcon, modeName, nextMode] = MODES[mode]
  const streamBtnText = playMeta
    ? `${playMeta.isTrial ? '试听 · ' : ''}${playMeta.actualName}`
    : STREAM_QUALITY_MAP[streamPlayQuality]?.short ?? '无损'
  const streamTip = playMeta
    ? `实际返回：${playMeta.actualName} · ${playMeta.type.toUpperCase()}${playMeta.br ? ' · ' + formatBitrate(playMeta.br) : ''}${playMeta.isTrial ? '（仅 30 秒试听片段）' : ''}`
    : '切换在线播放音质'
  return (
    <footer className="bar">
      <div className="bar-song">
        <button type="button" className="bar-cover" aria-label="打开学唱页" onClick={() => go('learn')}>
          <Cover track={track} />
        </button>
        <button type="button" className="bar-name" onClick={() => go('learn')}>
          <b lang={LANG_TAG[track.lang]}>{track.title}</b>
          <small>{byline(track)}</small>
        </button>
        {track.source !== 'follow' && <Heart id={trackId} />}
        {track.source !== 'follow' && <FolderMenu id={trackId} />}
      </div>
      <div className="bar-main">
        <div className="ctl">
          <Btn icon={modeIcon} on={mode !== 'list'} disabled={follow} label={modeName} onClick={() => usePlayer.setState({ mode: nextMode })} />
          <Btn icon="prev" fill label="上一首" onClick={() => player.skip(-1)} />
          <button type="button" className={'play' + (loading ? ' loading' : '')} aria-label={playing ? '暂停' : '播放'} onClick={player.toggle}>
            <Icon n={playing ? 'pause' : 'play'} fill={!playing} />
          </button>
          <Btn icon="next" fill label="下一首" onClick={() => player.skip(1)} />
          {track.real && <QueueMenu />}
          {track.lines.length > 0 && (!track.sync || (track.sync.timed && !follow)) ? (
            <Btn icon="one" on={loop !== null} label={loop !== null ? `正在循环第 ${loop + 1} 句，点击取消` : '循环当前句'} onClick={() => player.loop(loop === null ? active : null)} />
          ) : (
            !track.real && <QueueMenu />
          )}
        </div>
        <Progress />
      </div>
      <div className="bar-more">
        {follow ? (
          <FollowMenu />
        ) : (
          <>
            {!vocal && <Btn kind="ghost" on label="原唱关着，点一下打开" onClick={() => player.vocal(true)}>伴奏</Btn>}
            <Pop
              width={270}
              button={(open, toggle) => <Btn on={open || rate !== 1 || !!key} kind="ghost" className="num" onClick={toggle}>{rate}×{key ? ` ${key > 0 ? '升' : '降'}${Math.abs(key)}` : ''}</Btn>}
            >
              {() => (
                <div className="menu pad">
                  <p className="menu-title">播放速度（音高不变）</p>
                  <Slider label="播放速度" min={0.5} max={1.5} step={0.05} value={rate} onChange={player.rate} />
                  <div className="chips">
                    {[0.5, 0.6, 0.75, 1, 1.25].map((r) => <Btn key={r} on={rate === r} onClick={() => player.rate(r)}>{r}×</Btn>)}
                  </div>
                  <p className="menu-title">升降调（速度不变）</p>
                  <Slider label="升降调" min={-8} max={8} value={key} onChange={player.key} />
                  <div className="chips">
                    <Btn on={!key} onClick={() => player.key(0)}>原调</Btn>
                    <span className="muted">{key ? shiftName(key) : '高了就往左，低了就往右'}</span>
                  </div>
                  {phone && q && (
                    <>
                      <p className="menu-title">音质</p>
                      <div className="chips">
                        {track.qualities.map((x) => <Btn key={x.id} on={x.id === q.id} onClick={() => player.quality(x.id)}>{x.name}</Btn>)}
                      </div>
                    </>
                  )}
                </div>
              )}
            </Pop>
            {!phone && platform ? (
              <Pop width={270} button={(open, toggle) => <Btn on={open} kind="ghost" tip={streamTip} onClick={toggle}>{streamBtnText}</Btn>}>
                {(close) => (
                  <div className="menu">
                    <p className="menu-title">
                      在线播放音质（自动记住）
                      {playMeta && (
                        <small>
                          当前实际：{playMeta.actualName} · {playMeta.type.toUpperCase()}
                          {playMeta.br ? ` · ${formatBitrate(playMeta.br)}` : ''}
                          {playMeta.isTrial ? ' · 30秒试听' : ''}
                        </small>
                      )}
                    </p>
                    {STREAM_QUALITIES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="menu-item"
                        aria-pressed={item.id === streamPlayQuality}
                        onClick={() => (player.streamQuality(item.id), close())}
                      >
                        <span>
                          {qualityForPlatform(item.id, platform)}
                          <small>{item.note}</small>
                        </span>
                        {item.id === streamPlayQuality && <Icon n="check" />}
                      </button>
                    ))}
                  </div>
                )}
              </Pop>
            ) : q && !phone ? (
              <Pop width={240} button={(open, toggle) => <Btn on={open} kind="ghost" onClick={toggle}>{q.name}</Btn>}>
                {(close) => (
                  <div className="menu">
                    <p className="menu-title">这首歌有的音质</p>
                    {track.qualities.map((x) => (
                      <button key={x.id} type="button" className="menu-item" aria-pressed={x.id === q.id} onClick={() => (player.quality(x.id), close())}>
                        <span>{x.name}<small>{x.note}{track.real?.source !== 'import' && track.real?.have?.includes(x.id as 'high') && ' · 已下载'}</small></span>
                        {x.id === q.id && <Icon n="check" />}
                      </button>
                    ))}
                  </div>
                )}
              </Pop>
            ) : null}
            {!phone && <Pop width={200} button={(open, toggle) => <Btn icon="volume" on={open} label="音量" onClick={toggle} />}>
              {() => <div className="menu pad"><p className="menu-title">音量 {Math.round(volume * 100)}</p><Slider label="音量" value={volume * 100} onChange={(v) => player.volume(v / 100)} /></div>}
            </Pop>}
          </>
        )}
        {!phone && <Btn icon="desk" on={desk} label="桌面歌词" onClick={() => set({ desk: !desk })} />}
        {!phone && <Btn icon="mini" label="迷你播放器" onClick={() => set({ mini: true })} />}
      </div>
    </footer>
  )
}

export function Tabs() {
  const page = useRoute((s) => s.page)
  const mine = ['settings', 'voice', 'vocab', 'progress']
  return (
    <nav className="tabs" aria-label="主导航">
      {([...NAV.filter(([id]) => ['discover', 'learn', 'practice', 'library'].includes(id)), ['settings', 'gear', '我的']] as typeof NAV).map(([id, icon, name]) => (
        <button key={id} type="button" className={page === id || (id === 'settings' && mine.includes(page)) ? 'on' : ''} onClick={() => go(id)}>
          <Icon n={icon} />
          <span>{name}</span>
        </button>
      ))}
    </nav>
  )
}

export function ThemePanel() {
  const { theme, bg, blur, dim, fx, rotate, appearance } = useApp()
  const { set } = useApp.getState()
  const art = theme === 'lol' || theme === 'genshin' ? theme : null
  useLayer(true, () => set({ themeOpen: false }))
  return (
    <div className="veil clear" onPointerDown={(e) => e.target === e.currentTarget && set({ themeOpen: false })}>
      <aside className="drawer panel" role="dialog" aria-label="主题与背景">
        <header className="dialog-head">
          <h2>主题与背景</h2>
          <Btn icon="x" label="关闭" onClick={() => set({ themeOpen: false })} />
        </header>
        <div className="drawer-body">
          <ul className="theme-list">
            {THEMES.map((t) => (
              <li key={t.id}>
                <button type="button" className={'theme-card t-' + t.id + (theme === t.id ? ' on' : '')} aria-pressed={theme === t.id} onClick={() => set({ theme: t.id })}>
                  <span className="swatch" style={t.id === 'lol' || t.id === 'genshin' ? { backgroundImage: `url(${import.meta.env.BASE_URL}bg/${BGS.find((b) => b.id === bg[t.id as 'lol'])!.file}.thumb.webp)` } : undefined}>
                    <i>歌</i>
                  </span>
                  <span><b>{t.name}</b><small>{t.desc}</small></span>
                </button>
              </li>
            ))}
          </ul>
          {theme === 'apple' && (
            <div className="field-row">
              明暗
              <Seg label="明暗" value={appearance} onChange={(v) => set({ appearance: v })} options={[['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']]} />
            </div>
          )}
          {art && (
            <>
              <h3>背景</h3>
              <ul className="bg-wall">
                {bgsOf(art).map((b) => (
                  <li key={b.id} className={b.shape}>
                    <button type="button" className={bg[art] === b.id ? 'on' : ''} aria-pressed={bg[art] === b.id} onClick={() => set({ bg: { ...bg, [art]: b.id } })}>
                      <img src={`${import.meta.env.BASE_URL}bg/${b.file}.thumb.webp`} alt="" loading="lazy" />
                      <span>{b.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <label className="field-row">背景模糊<Slider label="背景模糊" max={24} value={blur} onChange={(v) => set({ blur: v })} /></label>
              <label className="field-row">文字底色<Slider label="文字底色浓度" min={15} value={dim} onChange={(v) => set({ dim: v })} /></label>
              <div className="field-row">
                自动轮换
                <Seg label="自动轮换背景" value={String(rotate)} onChange={(v) => set({ rotate: +v })} options={[['0', '关'], ['5', '5 分钟'], ['30', '30 分钟']]} />
              </div>
              <Switch on={fx} onChange={() => set({ fx: !fx })}>{art === 'lol' ? '魔法微光' : '落雪与星光'}</Switch>
            </>
          )}
        </div>
      </aside>
    </div>
  )
}

/** 浏览器里的桌面歌词示意。电脑版是独立窗口，见 desk.ts。 */
export function DeskLyric() {
  const track = trackById(usePlayer((s) => s.trackId))
  const active = usePlayer(lineAt)
  const at = usePlayer((s) => timingOf(trackById(s.trackId)).lines[lineAt(s)]?.words.findIndex((w) => s.time < w.e) ?? 0)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const from = useRef<{ x: number; y: number } | null>(null)
  const line = track.lines[active]
  return (
    <div
      className="desk"
      style={{ transform: `translate(calc(-50% + ${pos.x}px), ${pos.y}px)` }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('.btn')) return
        e.currentTarget.setPointerCapture(e.pointerId)
        from.current = { x: e.clientX - pos.x, y: e.clientY - pos.y }
      }}
      onPointerMove={(e) => from.current && setPos({ x: e.clientX - from.current.x, y: e.clientY - from.current.y })}
      onPointerUp={() => (from.current = null)}
    >
      {line ? (
        <>
          <Words line={line} lang={track.lang} state={(i) => (at === -1 || i < at ? 'past' : i === at ? 'now' : 'next')} />
          <p className="zh">{line.zh}</p>
        </>
      ) : (
        <p className="zh">{track.title} · 还没有歌词</p>
      )}
      <Btn icon="x" label="关闭桌面歌词" onClick={() => useApp.getState().set({ desk: false })} />
    </div>
  )
}

export function MiniPlayer() {
  const { trackId, playing } = usePlayer()
  const track = trackById(trackId)
  const active = usePlayer(lineAt)
  const line = track.lines[active]
  return (
    <div className="mini-wrap">
      <section className="mini panel" aria-label="迷你播放器">
        <Cover track={track} />
        <div className="mini-body">
          <header>
            <span><b lang={LANG_TAG[track.lang]}>{track.title}</b><small>{track.zh}</small></span>
            <Btn icon="expand" label="还原窗口" onClick={() => useApp.getState().set({ mini: false })} />
          </header>
          {line && <div className="mini-line"><Words line={line} lang={track.lang} /><p className="zh">{line.zh}</p></div>}
          <Progress />
          <div className="ctl">
            <Heart id={trackId} />
            <Btn icon="prev" fill label="上一首" onClick={() => player.skip(-1)} />
            <button type="button" className="play" aria-label={playing ? '暂停' : '播放'} onClick={player.toggle}><Icon n={playing ? 'pause' : 'play'} fill={!playing} /></button>
            <Btn icon="next" fill label="下一首" onClick={() => player.skip(1)} />
            <FolderMenu id={trackId} />
          </div>
        </div>
      </section>
    </div>
  )
}

export function PhoneFrame() {
  const { set } = useApp.getState()
  return (
    <div className="phone-view">
      <div className="phone-note">
        <h2>手机版预览</h2>
        <p>这是同一个软件在手机上的样子，可以直接点。主题、收藏和生词会和电脑版一起变化。</p>
        <div className="row">
          <Btn icon="palette" onClick={() => set({ themeOpen: true })}>换主题</Btn>
          <Btn icon="x" kind="main" onClick={() => set({ phone: false })}>回到电脑版</Btn>
        </div>
      </div>
      <div className="phone-frame"><iframe title="手机版" src={`${location.pathname}?embed=1#/learn`} /></div>
    </div>
  )
}

export function Modals() {
  const modal = useApp((s) => s.modal)
  const { set, say, addFolder, removeFolder, folders } = useApp()
  if (!modal) return null
  const close = () => set({ modal: null })
  if (modal.type === 'import') return <ImportDialog />
  if (modal.type === 'find') return <FindDialog key={modal.track} id={modal.track} />
  if (modal.type === 'provider') return <ProviderDialog key={modal.edit?.id} edit={modal.edit} say={modal.say} />
  if (modal.type === 'tune') return <TuneDialog />
  if (modal.type === 'lyrics') return <LyricsDialog key={modal.track + modal.tab} id={modal.track} tab={modal.tab} />
  if (modal.type === 'forget') return <ForgetDialog id={modal.track} />
  if (modal.type === 'licenses') return <LicensesDialog />
  if (modal.type === 'voice') return <VoiceDialog key={modal.lang} lang={modal.lang} text={modal.text} />
  if (modal.type === 'pair') return <PairDialog />
  if (modal.type === 'scan') return <ScanDialog />
  if (modal.type === 'link') return <LinkDialog key={modal.url} url={modal.url} />
  if (modal.type === 'fromPc') return <FromPc />
  if (modal.type === 'unpair') return <UnpairDialog peer={modal.peer} />
  if (modal.type === 'platformLogin') return <PlatformLoginDialog key={modal.platform} initial={modal.platform} />
  if (modal.type === 'ekey') return <EkeyModal taskId={modal.taskId} title={modal.title} />
  if (modal.type === 'folder')
    return (
      <Dialog title="新建收藏夹">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const name = String(new FormData(e.currentTarget).get('name')).trim()
            if (!name) return
            const id = addFolder(name, modal.track)
            close()
            say(modal.track ? `已收藏到“${name}”` : `已新建“${name}”`)
            if (!modal.track) go('library/' + id)
          }}
        >
          <input className="input" name="name" aria-label="收藏夹名称" placeholder="例如：想学会的副歌" maxLength={24} required />
          <div className="row end">
            <Btn onClick={close}>取消</Btn>
            <button type="submit" className="btn btn-main"><span>新建</span></button>
          </div>
        </form>
      </Dialog>
    )
  const f = folders.find((x) => x.id === modal.folder)
  return (
    <Dialog title="删除收藏夹">
      <p className="dialog-text">要删除“{f?.name}”吗？里面的歌仍然留在音乐库里。</p>
      <div className="row end">
        <Btn onClick={close}>取消</Btn>
        <Btn kind="main" danger onClick={() => (removeFolder(modal.folder), close(), go('library'), say(`已删除“${f?.name}”`))}>删除</Btn>
      </div>
    </Dialog>
  )
}
