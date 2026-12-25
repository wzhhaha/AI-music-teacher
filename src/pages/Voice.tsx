import { useEffect, useMemo, useRef, useState } from 'react'
import { HERE, phone, trackById, useTrack } from '../catalog'
import { mb, PACKS } from '../core/packs'
import { makeRange, makeTones, mergeTones, type Range, type Tone } from '../core/pitch'
import { LANG_TAG, timingOf } from '../data/songs'
import { hearPitch } from '../lib/mic'
import { analyse, stopAnalysis, useAnalysis } from '../melody'
import { ENOUGH, go, judge, lengthOf, lineAt, noteName, player, shiftName, tonesOf, useApp, usePackOn, usePlayer } from '../store'
import { Btn, Pop, Seg, Slider, Switch } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { Icon } from '../ui/Icon'
import { Words } from './Learn'

/* ---------- 测音域 ---------- */
const ROOM = { low: 36, high: 84 } // C2 到 C6，人声基本都在里面
const place = (m: number) => ((Math.max(ROOM.low, Math.min(ROOM.high, m)) - ROOM.low) / (ROOM.high - ROOM.low)) * 100
const TIPS = [
  ['先哼一个舒服的音', '用“啊”，像平时说话那么高就行，停一秒。'],
  ['慢慢滑到最低', '低到快发不出声为止，在最低的地方停一秒。'],
  ['再慢慢滑到最高', '从低滑上去，可以用假声，别硬喊。在最高的地方停一秒。'],
]
/** 从极限里留出余量：最低两个音发虚，最高四五个音费劲。 */
const easyOf = (low: number, high: number): Range => {
  const w = high - low
  return { low, high, easyLow: low + Math.round(Math.min(2, w * 0.1)), easyHigh: high - Math.round(Math.min(5, w * 0.22)) }
}

function Measure({ old, onDone }: { old: Range | null; onDone: () => void }) {
  const [on, setOn] = useState(false)
  const [now, setNow] = useState<number | null>(null)
  const [got, setGot] = useState<{ low: number; high: number } | null>(null)
  const range = useRef(makeRange())
  const stop = useRef<() => void>(undefined)
  const { set, say } = useApp.getState()
  useEffect(() => () => stop.current?.(), [])
  const begin = async () => {
    player.pause()
    range.current = makeRange()
    setGot(null)
    try {
      stop.current = await hearPitch(useApp.getState().mic, false, (p, t) => {
        setNow(range.current.add(p, t))
        const r = range.current.result()
        if (r) setGot((g) => (g?.low === r.low && g.high === r.high ? g : { low: r.low, high: r.high }))
      })
      setOn(true)
    } catch (e) {
      say((e as Error).message)
    }
  }
  const end = () => {
    stop.current?.()
    stop.current = undefined
    setOn(false)
    setNow(null)
    if (!got || got.high - got.low < 9) return say(got ? '只听到很窄的一段音。再试一次，从低到高滑得慢一点。' : '没有听到声音。靠近麦克风一点，或在设置里换一个麦克风。')
    set({ range: easyOf(got.low, got.high) })
    onDone()
  }
  const wide = got && got.high - got.low >= 9
  return (
    <div className="page voice-setup">
      <header className="page-head">
        <h1>我的声音</h1>
        <p>先测音域，就能知道一首歌唱不唱得上去、该升几个调还是降几个调。</p>
      </header>
      <section className="panel measure">
        <ol className="tips">
          {TIPS.map(([a, b], i) => <li key={a}><span className="tip-n">{i + 1}</span><div><h2>{a}</h2><p>{b}</p></div></li>)}
        </ol>
        <div className={'gauge' + (on ? ' on' : '')} role="img" aria-label={got ? `听到的范围：${noteName(got.low)} 到 ${noteName(got.high)}` : '还没有听到声音'}>
          <div className="gauge-bar">
            {got && <i className="gauge-got" style={{ left: place(got.low) + '%', width: place(got.high) - place(got.low) + '%' }} />}
            {now !== null && <i className="gauge-now" style={{ left: place(now) + '%' }} />}
          </div>
          <div className="gauge-axis" aria-hidden="true">{[36, 48, 60, 72, 84].map((m) => <span key={m} style={{ left: place(m) + '%' }}>{noteName(m)}</span>)}</div>
          <p className="gauge-say">
            {now !== null ? <b>{noteName(Math.round(now))}</b> : <b className="muted">{on ? '在听…' : '—'}</b>}
            <span>{got ? `最低 ${noteName(got.low)}，最高 ${noteName(got.high)}` : on ? '出声就会显示你唱到哪个音' : '周围安静一点，离麦克风一拳远'}</span>
          </p>
        </div>
        <div className="row">
          {on ? <Btn icon="check" kind="main" onClick={end}>{wide ? '测好了' : '停下'}</Btn> : <Btn icon="mic" kind="main" onClick={() => void begin()}>{old ? '重新测' : '开始测'}</Btn>}
          {old && !on && <Btn onClick={onDone}>不测了</Btn>}
          <small className="muted">声音只在{HERE}上听，不保存录音，也不会发出去。</small>
        </div>
      </section>
    </div>
  )
}

/* ---------- 音高图 ---------- */
const AHEAD = 7 // 试唱时左右各显示几秒
function PitchMap({ tones, live, range, shift, lines, now, line, onLine }: { tones: Tone[]; live: boolean; range: Range; shift: number; lines: { start: number; end: number }[]; now: number; line: number; onLine: (i: number) => void }) {
  const [from, to] = useMemo(() => {
    if (live) return [0, 1]
    const last = tones.at(-1)
    return tones.length ? [tones[0][0] - 0.5, last![0] + last![1] + 0.5] : [0, 1]
  }, [tones, live])
  const [a, b] = live ? [now - AHEAD, now + AHEAD] : [from, to]
  const x = (t: number) => ((t - a) / (b - a)) * 100
  // 上下各留一点，至少把舒适音区完整画出来
  const [low, high] = useMemo(() => {
    const all = tones.map((t) => t[2])
    return [Math.min(range.low, ...all.map((m) => m - 8)) - 2, Math.max(range.high, ...all.map((m) => m + 8)) + 2]
  }, [tones, range])
  const y = (m: number) => ((high - Math.max(low + 0.5, Math.min(high - 0.5, m))) / (high - low)) * 100
  const marks = [36, 48, 60, 72, 84].filter((m) => m > low && m < high)
  const seen = lines.map((l, i) => ({ ...l, i })).filter((l) => Number.isFinite(l.start) && l.end > a && l.start < b)
  return (
    <div className="pitch">
      <div className="pitch-axis" aria-hidden="true">{marks.map((m) => <span key={m} style={{ top: y(m) + '%' }}>{noteName(m)}</span>)}</div>
      <div className={'pitch-plot' + (live ? ' live' : '')}>
        <div className="zone limit" style={{ top: y(range.high + 0.5) + '%', bottom: 100 - y(range.low - 0.5) + '%' }} />
        <div className="zone easy" style={{ top: y(range.easyHigh + 0.5) + '%', bottom: 100 - y(range.easyLow - 0.5) + '%' }}><span>你的舒适音区</span></div>
        {seen.map((l) => (
          <button key={l.i} type="button" tabIndex={live ? -1 : 0} className={'pitch-line' + (l.i === line ? ' on' : '')} aria-label={`选第 ${l.i + 1} 句`} aria-pressed={l.i === line} style={{ left: x(l.start) + '%', width: ((l.end - l.start) / (b - a)) * 100 + '%' }} onClick={() => !live && onLine(l.i)}>
            {seen.length < 25 && <small>{l.i + 1}</small>}
          </button>
        ))}
        {tones.filter((t) => t[0] + t[1] > a && t[0] < b).map(([at, len, m]) => {
          const n = m + shift
          const kind = n > range.high || n < range.low ? ' far' : n > range.easyHigh || n < range.easyLow ? ' hard' : ''
          const inLine = lines[line] && at >= lines[line].start - 0.2 && at < lines[line].end
          return <i key={at} className={'pnote' + kind + (inLine || live ? ' on' : '')} style={{ left: x(at) + '%', width: (len / (b - a)) * 100 + '%', top: y(n) + '%' }} />
        })}
        {now >= a && now <= b && <i className="pitch-now" style={{ left: x(now) + '%' }} />}
      </div>
    </div>
  )
}

const LEVEL = { good: '适合', ok: '有点难', far: '超出音域' }
const FROM: ['song' | 'mine', string][] = [['song', '原唱'], ['mine', '我唱的']]

/* ---------- 选调 ---------- */
function Fitting({ range, onAgain }: { range: Range; onAgain: () => void }) {
  const id = usePlayer((s) => s.trackId)
  const shift = usePlayer((s) => s.key)
  const playing = usePlayer((s) => s.playing)
  const track = useTrack(id)
  const { sung, melody, headset } = useApp()
  const [want, setWant] = useState<'song' | 'mine'>()
  const canSplit = usePackOn('split')
  const busy = useAnalysis((s) => (s.id === id ? s.done : null))
  const { set, say } = useApp.getState()
  const [live, setLive] = useState<Tone[] | null>(null) // 正在试唱
  const [voice, setVoice] = useState<number | null>(null)
  const lines = timingOf(track).lines
  const timed = lines.some((l) => Number.isFinite(l.start))
  const [line, setLine] = useState(() => lineAt(usePlayer.getState()))
  const at = usePlayer((s) => (live || s.playing ? s.time : -1))
  const active = usePlayer((s) => (live ? lineAt(s) : -1))
  const stop = useRef<(save: boolean) => void>(undefined)
  useEffect(() => () => stop.current?.(false), [])
  useEffect(() => (stop.current?.(false), setWant(undefined), setLine(lineAt(usePlayer.getState()))), [id])

  const pick = useMemo(() => tonesOf(id, { sung, melody }, want), [id, sung, melody, want])
  const fit = useMemo(() => judge(pick, range), [pick, range])
  const octave = fit?.octave ?? 0
  const kept = useMemo(() => (octave ? pick.tones.map(([at, len, m]): Tone => [at, len, m + octave]) : pick.tones), [pick, octave])
  const tones = live ?? kept
  const mine = pick.from === 'mine'
  const tried = !!sung[id]
  const enough = !mine || lengthOf(kept) >= ENOUGH
  const pct = fit ? Math.round(fit.hard(shift) * 100) : 0
  const over = pct > 2 ? pct : 0 // 一两个音听错很正常，不拿来说事
  const far = fit && (fit.high + shift > range.high || fit.low + shift < range.low)
  const cur = live ? Math.max(0, active) : line
  const text = track.lines[cur]

  const trial = async () => {
    if (id.startsWith('fo:')) return say('跟随播放时听不到歌的进度，请用音乐库里的歌试唱。')
    const got = makeTones()
    let end: () => void
    try {
      const key = usePlayer.getState().key
      end = await hearPitch(useApp.getState().mic, !useApp.getState().headset, (p) => {
        const s = usePlayer.getState()
        if (!s.playing || s.loading) return
        got.add(p && { ...p, midi: p.midi - key }, s.time) // 换算回原调保存
        setVoice(p && p.clear > 0.85 ? p.midi : null)
        setLive([...got.out])
      })
    } catch (e) {
      return say((e as Error).message)
    }
    const unsub = usePlayer.subscribe((s, p) => ((!s.playing && p.playing) || s.trackId !== id) && stop.current?.(true))
    stop.current = (save) => {
      stop.current = undefined
      unsub()
      end()
      player.pause()
      setLive(null)
      setVoice(null)
      const fresh = got.end()
      if (!save) return
      if (lengthOf(fresh) < 1.5) return say('没听到你唱。戴上耳机，靠近麦克风一点再试。')
      const next = mergeTones(useApp.getState().sung[id] ?? [], fresh)
      set({ sung: { ...useApp.getState().sung, [id]: next } })
      setWant('mine')
      if (lengthOf(next) < ENOUGH) say('再多唱几句，建议会更准。')
    }
    setLive([])
    player.rate(1)
    const from = timed && Number.isFinite(lines[line]?.start) ? Math.max(0, lines[line].start - 2) : Math.max(0, usePlayer.getState().time)
    await player.play(id, from)
    if (!usePlayer.getState().playing) stop.current?.(false)
  }
  const step = (d: number) => setLine((i) => (i + d + track.lines.length) % track.lines.length)
  const list = [...new Set([...Object.keys(sung), ...Object.keys(melody)])].map((k) => ({ k, t: trackById(k), f: judge(tonesOf(k, { sung, melody }), range) })).filter((x) => x.f).sort((a, b) => a.f!.hard(0) - b.f!.hard(0))

  return (
    <div className="page voice">
      <header className="page-head">
        <h1>我的声音</h1>
        <div className="row"><Btn icon="mic" disabled={!!live} onClick={onAgain}>重新测音域</Btn></div>
      </header>

      <section className="vmain panel">
        <header className="vhead">
          <Cover track={track} />
          <div>
            <b lang={LANG_TAG[track.lang]}>{track.title}</b>
            <small>{fit ? <>{mine ? '你唱到的音' : octave ? `原唱${octave < 0 ? '低' : '高'}八度后` : '这首歌'}：{noteName(fit.low + shift)} 到 {noteName(fit.high + shift)}，你舒服的是 {noteName(range.easyLow)} 到 {noteName(range.easyHigh)}</> : track.artist}</small>
          </div>
          {fit && !live && <p className={'verdict ' + (over ? (far ? 'far' : 'ok') : 'good')} role="status">{over ? <><b>{over}%</b> 超出舒适音区</> : '都在舒适音区里'}</p>}
          {live && <p className="verdict">{voice === null ? '在听…' : noteName(Math.round(voice))}</p>}
        </header>
        {pick.both && !live && <Seg label="按谁的音来看" value={pick.from} options={FROM} onChange={setWant} />}
        {tones.length || live ? (
          <PitchMap tones={tones} live={!!live} range={range} shift={shift} lines={lines} now={at} line={cur} onLine={setLine} />
        ) : (
          <div className="pitch-none">
            <Icon n="wave" />
            <p><b>看看这首歌适不适合你</b>{canSplit && track.real ? '点“分析原唱”，一般十几秒就能看出这首歌有多高。也可以戴上耳机跟着唱一段，按你真实唱出的音来看，更准。' : '戴上耳机，跟着唱副歌里最高的几句，20 秒左右就够。会按你真实唱出的音给出升降调建议。'}</p>
          </div>
        )}
        {text && (
          <div className="vline">
            <Words line={text} lang={track.lang} />
            {text.zh && <p className="zh">{text.zh}</p>}
            {!live && track.lines.length > 1 && (
              <p className="stage-nav">
                <Btn icon="right" label="上一句" className="flip" onClick={() => step(-1)} />
                <span>从第 {line + 1} / {track.lines.length} 句开始</span>
                <Btn icon="right" label="下一句" onClick={() => step(1)} />
              </p>
            )}
          </div>
        )}
        <div className="vkey">
          <span>{shiftName(shift)}</span>
          <Slider label="升降调" min={-8} max={8} value={shift} onChange={player.key} />
          {fit && enough && !live && shift !== fit.best && <Btn icon="check" onClick={() => (player.key(fit.best), say(`已换成${shiftName(fit.best)}，播放时会一直用这个调。`))}>用建议的调：{shiftName(fit.best)}</Btn>}
        </div>
        <div className="row vacts">
          {live ? <Btn icon="check" kind="main" onClick={() => stop.current?.(true)}>唱好了</Btn> : <Btn icon="mic" kind="main" disabled={busy !== null} onClick={() => void trial()}>{tried ? '再唱一段' : '跟着唱一段'}</Btn>}
          {!live && busy !== null && <Btn icon="x" onClick={stopAnalysis}>正在分析 {Math.round(busy * 100)}%，点这里停下</Btn>}
          {!live && busy === null && canSplit && track.real && !melody[id] && !id.startsWith('fo:') && <Btn icon="spark" onClick={() => void analyse(id)}>分析原唱</Btn>}
          {!live && <Btn icon={playing ? 'pause' : 'headphones'} onClick={() => (playing ? player.pause() : void player.play(id, timed && Number.isFinite(lines[line]?.start) ? lines[line].start : undefined))}>{playing ? '停止' : '听这个调'}</Btn>}
          {!live && tried && (
            <Pop width={250} button={(open, toggle) => <Btn icon="trash" on={open} label="清掉这首歌的试唱结果" onClick={toggle} />}>
              {(close) => (
                <div className="menu pad">
                  <p className="dialog-text">清掉这首歌的试唱结果，下次重新唱。升降调不变。</p>
                  <div className="row end">
                    <Btn onClick={close}>取消</Btn>
                    <Btn kind="main" danger onClick={() => { const { [id]: _, ...rest } = useApp.getState().sung; set({ sung: rest }); close() }}>清掉</Btn>
                  </div>
                </div>
              )}
            </Pop>
          )}
        </div>
        {!live && <Switch on={headset} onChange={() => set({ headset: !headset })} hint={headset ? '只录到你的声音，最准' : '会尽量消掉音箱里的歌声，但会听漏一些音'}>我戴着耳机</Switch>}
        <p className="vnote">{mine ? '建议是按你刚才唱的音算的，没唱到的地方不知道。唱的时候跑调了，就再唱一段，新的会盖掉旧的。' : !track.real ? '示例歌曲自带旋律，不用试唱就能看。' : pick.tones.length ? `原唱的音是软件从歌里听出来的，和声多的地方可能听错。${octave ? `原唱和你差得比较多，所以按${octave < 0 ? '低' : '高'}八度来算，男女声互相翻唱时常这样。` : ''}想更准，就自己唱一段。` : '唱的时候会从选中的那句前两秒开始放歌，唱完点“唱好了”。'}</p>
        {track.real && !phone && !canSplit && !live && !pick.tones.length && <p className="vnote">不想先唱？在设置里打开“{PACKS.split.name}”（下载 {mb(PACKS.split.size)}），就能直接分析原唱。 <button type="button" className="link" onClick={() => go('settings')}>去设置</button></p>}
      </section>

      <aside className="vside">
        <section className="panel">
          <h2>我的音域</h2>
          <dl>
            <dt>能唱到</dt><dd>{noteName(range.low)} 到 {noteName(range.high)}</dd>
            <dt>舒服的</dt><dd>{noteName(range.easyLow)} 到 {noteName(range.easyHigh)}</dd>
            <dt>宽度</dt><dd>约 {((range.high - range.low) / 12).toFixed(1)} 个八度</dd>
          </dl>
        </section>
        <section className="panel">
          <h2>哪首适合你</h2>
          {list.length ? (
            <ul className="vsongs">
              {list.map(({ k, t, f }) => (
                <li key={k}>
                  <button type="button" className={k === id ? 'on' : ''} aria-pressed={k === id} disabled={!!live} onClick={() => void player.load(k)}>
                    <Cover track={t} />
                    <span><b lang={LANG_TAG[t.lang]}>{t.title}</b><small>{f!.best ? '建议' + shiftName(f!.best) : f!.level === 'good' ? '原调就能唱' : '原调最合适'}</small></span>
                    <span className={'fit ' + f!.level}>{LEVEL[f!.level]}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">试唱过或分析过的歌会排在这里，最适合的在最上面。</p>
          )}
          {!list.length && <Btn icon="library" onClick={() => go('library')}>去音乐库挑一首</Btn>}
        </section>
        <section className="panel">
          <h2>让 AI 用我的声音唱</h2>
          <p className="muted">要另外下载变声程序和模型，还没有装上。装好以后在这里录音色、试听。</p>
        </section>
      </aside>
    </div>
  )
}

export function VoicePage() {
  const range = useApp((s) => s.range)
  const [again, setAgain] = useState(false)
  return !range || again ? <Measure old={range} onDone={() => setAgain(false)} /> : <Fitting range={range} onAgain={() => setAgain(true)} />
}
