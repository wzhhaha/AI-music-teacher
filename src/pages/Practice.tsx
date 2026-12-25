import { useEffect, useRef, useState } from 'react'
import { HERE, native, phone, useTrack } from '../catalog'
import type { Coach, Slip } from '../core/coach'
import { compare, scoreOf, type Judged, type Verdict } from '../core/compare'
import { HARD, LANG_NAME, LANG_TAG, timingOf, type Line, type Track } from '../data/songs'
import { openLesson, readText, useStudy } from '../lesson'
import { record, type Recording, type Take } from '../lib/mic'
import { useFollowed } from '../player'
import { PACKS, mb } from '../core/packs'
import { earOf, hearers, hush, listenTo, LOCAL, playUrl, speak, textOfLine } from '../speech'
import { go, lineAt, player, useApp, usePackOn, usePlayer, useProviders, useRoute } from '../store'
import { Btn, HardSound, Pop, Seg, Slider, Toggle } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { Icon } from '../ui/Icon'
import { Reading, Words } from './Learn'
import { Listening } from './Study'

type Stage = 'read' | 'sing'
type Phase = 'idle' | 'wait' | 'rec' | 'judge' | 'done'
const STAGES: [Stage, string][] = [['read', '先读'], ['sing', '再唱']]
type With = 'vocal' | 'band' | 'none'
const WITH: [With, string][] = [['vocal', '原唱'], ['band', '只放伴奏'], ['none', '不放音乐']]
const BARS = 41

/** 浏览器里看样稿时用的假结果。 */
const HEARD: Record<string, string> = { tsu: 'su', zu: 'zi', jr: 'la', wa: 'ha', eo: 'o', eu: 'u', link: '没有连起来', th: 's', v: 'w', ng: 'wo', oe: 'o' }
function sample(line: Line, tries: number): Verdict {
  let hard = 0
  const words = line.words.map((w): Judged | null => {
    if (!w || w.mark) return null
    if (!w.h || ++hard > 2 || (hard === 1 && tries > 1)) return { mark: 'ok', hard: [] }
    return { mark: hard === 1 ? 'bad' : 'unsure', heard: { t: HEARD[w.h[0]] ?? '…', r: '' }, hard: w.h.slice(0, 1) }
  })
  return { words, like: 0.9, lost: false }
}

function keepScore(track: Track, text: string, score: number, v: Verdict) {
  const { takes, often, set } = useApp.getState()
  const old = takes[track.id]?.[text]
  const next = { ...often }
  for (const h of new Set(v.words.flatMap((w) => (w?.mark === 'bad' ? w.hard : [])))) next[h] = { n: (often[h]?.n ?? 0) + 1, id: track.id, text }
  set({ takes: { ...takes, [track.id]: { ...takes[track.id], [text]: { best: Math.max(old?.best ?? 0, score), last: score, n: (old?.n ?? 0) + 1 } } }, often: next })
}

/** 用谁来听：录音会发到网上，所以一定由用户自己选。 */
function EarMenu({ track }: { track: Track }) {
  const all = useProviders((s) => s.list)
  const local = usePackOn('hear')
  const assign = useApp((s) => s.assign)
  const list = hearers(all, track.lang)
  const by = earOf(all, assign.listen, track.lang)
  const pick = (id: string) => useApp.getState().set({ assign: { ...assign, listen: id } })
  if (!native) return <small>这是网页样稿，不会使用麦克风，结果是示例</small>
  return (
    <Pop width={320} button={(open, toggle) => (
      <button type="button" className="ear-pick" aria-expanded={open} onClick={toggle}>
        {by ? (by.id === LOCAL.id ? `由${HERE}听写，录音不会发出去` : <>由{by.name}听写，录音会发给它</>) : '选谁来听你唱得准不准'}
        <Icon n="down" />
      </button>
    )}>
      {(close) => (
        <div className="menu">
          <p className="menu-title">谁来听写</p>
          {list.map((p) => (
            <button key={p.id} type="button" className="menu-item" aria-pressed={by?.id === p.id} onClick={() => (pick(p.id), close())}>
              <Icon n={p.id === LOCAL.id ? (phone ? 'phone' : 'desk') : 'mic'} />
              <span>{p.name}<small>{p.id === LOCAL.id ? '不花钱，录音不会发出去' : '录好的这一句会发给它，按它的价格收费'}</small></span>
              {by?.id === p.id && <Icon n="check" />}
            </button>
          ))}
          <button type="button" className="menu-item" aria-pressed={!by} onClick={() => (pick(''), close())}>
            <Icon n="ear" />
            <span>不听写，自己对比<small>录音只留在{HERE}上，和原唱轮流听</small></span>
            {!by && <Icon n="check" />}
          </button>
          {!local && track.lang !== 'und' && (
            <button type="button" className="menu-item" onClick={() => (close(), go('settings'))}>
              <Icon n="download" />
              <span>在{HERE}上听写<small>去设置里下载“{PACKS.hear.name}”，{mb(PACKS.hear.size)}，不花钱</small></span>
            </button>
          )}
          {!list.length && (
            <>
              <p className="dialog-text pad">{all.length ? `已添加的接口都听不了${LANG_NAME[track.lang]}。` : '还没有添加接口。'}能听写的有通义千问、OpenAI、Gemini，和兼容 OpenAI 格式的语音接口。</p>
              <Btn icon="plus" onClick={() => (close(), go('settings'))}>去设置里添加</Btn>
            </>
          )}
        </div>
      )}
    </Pop>
  )
}

export function Practice() {
  const arg = useRoute((s) => s.arg)
  const id = usePlayer((s) => s.trackId)
  const track = useTrack(id)
  const study = useStudy((s) => (track.real ? s[id] : undefined))
  const now = usePlayer(lineAt)
  const following = !!useFollowed()
  const index = arg !== undefined && track.lines[+arg] ? +arg : track.lines[now] ? now : 0
  const [stage, setStage] = useState<Stage>('read')
  const [phase, setPhase] = useState<Phase>('idle')
  const [tries, setTries] = useState(0)
  const [slow, setSlow] = useState(0.6)
  const [take, setTake] = useState<Take | null>(null)
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [why, setWhy] = useState('') // 听写失败的原因
  const { learned, headset, vocal, music, assign, takes } = useApp()
  const providers = useProviders((s) => s.list)
  usePackOn('hear') // 下载好或停用时跟着变
  const ear = earOf(providers, assign.listen, track.lang)
  const wave = useRef<HTMLDivElement>(null)
  const job = useRef<{ turn: number; rec: Recording | null; skip: number }>({ turn: 0, rec: null, skip: 0 })

  const reset = () => {
    job.current.turn++
    job.current.rec?.cancel()
    job.current.rec = null
    setPhase('idle')
    setTake(null)
    setVerdict(null)
    setWhy('')
  }
  useEffect(() => void openLesson(id), [id])
  useEffect(() => (reset(), setTries(0), setStage('read')), [index, id])
  useEffect(() => () => (job.current.turn++, job.current.rec?.cancel(), hush()), [])
  useEffect(() => () => void (take && URL.revokeObjectURL(take.url)), [take])
  // 原唱开着时，选了一句就先放一遍。只是换歌不算选了一句
  const heard = useRef('')
  const ready = track.lines.length > 0
  useEffect(() => {
    if (arg === undefined) heard.current = ''
    if (arg === undefined || heard.current === arg || !ready) return
    heard.current = arg
    if (!useApp.getState().vocal) return
    hush()
    void player.once(index, 1, true)
  }, [arg, ready])

  if (track.real && !track.lines.length) return <Listening track={track} />
  if (!track.lines.length)
    return (
      <div className="empty">
        <Icon n="mic" />
        <h2>先选一首有歌词的歌</h2>
        <p>跟唱需要歌词来比对发音。《{track.title}》还没有歌词。</p>
        <Btn icon="lyrics" kind="main" onClick={() => void player.load('ja1')}>打开示例歌曲</Btn>
      </div>
    )

  const line = track.lines[index]
  const text = track.real ? (study?.data?.lyrics?.lines[index]?.text ?? textOfLine(id, index)) : textOfLine(id, index)
  const timed = !following && (!track.sync || track.sync.timed)
  const seg = timed ? timingOf(track).lines[index] : null
  const count = track.lines.length
  const mine = learned[id] ?? []
  const best = takes[id]?.[text]
  const withSong = stage === 'sing' && music && !!seg

  const levels: number[] = []
  const draw = (v: number) => {
    levels.push(v)
    const bars = [...(wave.current?.children ?? [])] as HTMLElement[]
    bars.forEach((b, i) => (b.style.transform = `scaleY(${Math.max(0.09, levels[levels.length - BARS + i] ?? 0)})`))
  }
  async function finish() {
    const j = job.current
    if (!j.rec) return
    const turn = j.turn
    const { rec } = j
    j.rec = null
    if (withSong) player.pause()
    setPhase('judge')
    try {
      const got = await rec.stop(j.skip)
      if (turn !== j.turn) return
      if (!got) {
        useApp.getState().say('没有录到声音。靠近麦克风一点，或者在设置里换一个麦克风。')
        return setPhase('idle')
      }
      setTake(got)
      if (ear) {
        const said = await listenTo(ear, track.lang, got.wav)
        const words = said ? await readText(track.lang, said) : []
        if (turn !== j.turn) return
        const v = compare(line.words, words, track.lang, stage === 'sing')
        setVerdict(v)
        if (!v.lost) keepScore(track, text, scoreOf(v).score, v)
      }
    } catch (e) {
      if (turn !== j.turn) return
      setWhy((e as Error).message)
    }
    setPhase('done')
  }
  async function start() {
    if (phase === 'rec') return void finish()
    reset()
    hush()
    player.pause()
    if (following) player.toggle()
    setTries(tries + 1)
    const j = job.current
    const turn = j.turn
    if (!native) {
      setPhase('rec')
      const t = setInterval(() => draw(Math.random()), 90)
      return void setTimeout(() => (clearInterval(t), turn === j.turn && (setVerdict(sample(line, tries + 1)), setPhase('done'))), 3000)
    }
    setPhase('wait')
    try {
      const lead = withSong ? Math.min(1.6, seg.start) : 0
      const rec = await record({ device: useApp.getState().mic, along: withSong && !useApp.getState().headset, quiet: !withSong, max: withSong ? lead + seg.end - seg.start + 1.2 : 20, onLevel: draw, onEnd: () => void finish() })
      if (turn !== j.turn) return rec.cancel()
      j.rec = rec
      j.skip = Math.max(0, lead - 0.4)
      setPhase('rec')
      if (withSong) void player.clip(seg.start - lead, seg.end + 0.3, 1, null)
    } catch (e) {
      if (turn !== j.turn) return
      useApp.getState().say((e as Error).message)
      setPhase('idle')
    }
  }
  const tip = {
    idle: stage === 'read' ? '点一下，把这句读出来' : withSong ? `点一下，跟着${vocal ? '原唱' : '伴奏'}唱这句` : '点一下，唱这句',
    wait: '正在打开麦克风…',
    rec: withSong ? '跟着唱…唱完会自动停' : '正在听…说完会自动停，也可以再点一下',
    judge: ear ? '正在逐字比对…' : '正在处理录音…',
    done: '再点一下，重新来一遍',
  }[phase]
  const step = (d: number) => go('practice/' + ((index + d + count) % count))
  return (
    <div className="practice">
      <nav className="lines-nav panel" aria-label="选择句子">
        <header>
          <Cover track={track} />
          <div>
            <b lang={LANG_TAG[track.lang]}>{track.title}</b>
            <small>已学会 {mine.length} / {count} 句</small>
          </div>
        </header>
        <ol>
          {track.lines.map((l, i) => (
            <li key={i}>
              <button type="button" className={i === index ? 'on' : ''} aria-current={i === index} onClick={() => go('practice/' + i)}>
                <i className={'pip' + (mine.includes(i) ? ' done' : '')}>{mine.includes(i) ? <Icon n="check" /> : i + 1}</i>
                <span lang={LANG_TAG[track.lang]}>{l.words.map((w) => (w ? w.t + (track.lang === 'en' || track.lang === 'ko' ? ' ' : '') : ' ')).join('')}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section className="stage">
        <div className="stage-top">
          <Seg label="练习方式" value={stage} options={STAGES} onChange={(v) => (setStage(v), reset(), setTries(0))} />
          <p>{stage === 'read' ? '先不管旋律，把每个音读准，评分更可靠。' : '跟着旋律唱。长音、转音听不准时，会标“不确定”。'}</p>
        </div>

        <div className={'stage-line ' + phase}>
          <Words line={line} lang={track.lang} state={(i) => (phase === 'done' && verdict?.words[i] ? 'm-' + verdict.words[i].mark : '')} onPick={(i) => line.words[i] && void speak(track.lang === 'ja' ? (line.words[i]!.k ?? line.words[i]!.t) : line.words[i]!.t, line.words[i]!.l ?? track.lang, slow)} />
          {line.zh && <p className="zh">{line.zh}</p>}
          <p className="stage-nav">
            <Btn icon="right" label="上一句" className="flip" onClick={() => step(-1)} />
            <span>第 {index + 1} / {count} 句{best && <> · 最好 {best.best} 分 · 练过 {best.n} 次</>}</span>
            <Btn icon="right" label="下一句" onClick={() => step(1)} />
          </p>
        </div>

        <div className="demo">
          {seg && <Btn icon="headphones" onClick={() => (hush(), void player.once(index, 1))}>听原唱</Btn>}
          {seg && <Btn icon="slow" onClick={() => (hush(), void player.once(index, slow))}>原唱慢放</Btn>}
          <Btn icon="ear" onClick={() => void speak(text, track.lang, slow)}>慢读</Btn>
          <label className="demo-rate">
            <span>{slow.toFixed(1)} 倍</span>
            <Slider label="示范速度" min={0.4} max={1} step={0.1} value={slow} onChange={setSlow} />
          </label>
        </div>

        <div className={'rec ' + phase}>
          <div className="wave" ref={wave} aria-hidden="true">
            {Array.from({ length: BARS }, (_, i) => <i key={i} />)}
          </div>
          <button type="button" className="rec-btn" aria-label={phase === 'rec' ? '停止录音' : '开始录音'} disabled={phase === 'judge' || phase === 'wait'} onClick={() => void start()}>
            <Icon n={phase === 'rec' ? 'pause' : 'mic'} />
          </button>
          <p role="status">{tip}</p>
          {seg && stage === 'sing' && (
              <Seg label="唱的时候放什么" value={!music ? 'none' : vocal ? 'vocal' : 'band'} options={WITH} onChange={(v) => (useApp.getState().set({ music: v !== 'none' }), v !== 'none' && (v === 'vocal') !== vocal && player.vocal(!vocal))} />
          )}
          <div className="rec-more">
            {seg && stage === 'read' && <Toggle on={vocal} onChange={() => player.vocal(!vocal, true)} tip={vocal ? '选了一句，先放一遍原唱' : '选句子时不出声，想听就点“听原唱”'}>选句时放原唱</Toggle>}
            {withSong && native && <Toggle on={headset} onChange={() => useApp.getState().set({ headset: !headset })} tip={headset ? '只录到你的声音，评分最准' : '没戴的话，会尽量消掉音箱里的歌声'}>我戴着耳机</Toggle>}
            <EarMenu track={track} />
          </div>
        </div>
      </section>

      <aside className="result panel" aria-live="polite">
        {phase === 'done' ? (
          <Result
            key={tries}
            {...{ track, line, text, stage, take, verdict, why, slow, seg: !!seg, index }}
            again={() => void start()}
            sing={() => (setStage('sing'), reset(), setTries(0))}
            next={() => (mine.includes(index) || useApp.getState().learn(id, index), step(1))}
          />
        ) : (
          <div className="result-wait">
            <h2>逐字纠正</h2>
            <p>录完音后，这里会逐字告诉你哪里没读准、听起来像什么、嘴型该怎么改。</p>
            <ul className="legend">
              <li className="m-ok">读对</li>
              <li className="m-bad">读错</li>
              <li className="m-unsure">不确定</li>
              <li className="m-miss">漏掉</li>
            </ul>
          </div>
        )}
      </aside>
    </div>
  )
}

interface ResultProps {
  track: Track
  line: Line
  text: string
  stage: Stage
  take: Take | null
  verdict: Verdict | null
  why: string
  slow: number
  seg: boolean
  index: number
  again: () => void
  sing: () => void
  next: () => void
}
function Result({ track, line, text, stage, take, verdict, why, slow, seg, index, again, sing, next }: ResultProps) {
  const { lang } = track
  const [notes, setNotes] = useState<Coach | null>(null)
  const [busy, setBusy] = useState(false)
  const list = useProviders((s) => s.list)
  const assign = useApp((s) => s.assign)
  const teacher = list.find((p) => p.id === assign.explain) ?? list[0]
  const wrong = verdict && !verdict.lost ? line.words.flatMap((w, i) => { const j = verdict.words[i]; return w && j && j.mark !== 'ok' ? [{ w, i, ...j }] : [] }) : []
  const { ok, total, score } = verdict ? scoreOf(verdict) : { ok: 0, total: 0, score: 0 }
  const bad = wrong.filter((x) => x.mark === 'bad').length
  const missed = wrong.filter((x) => x.mark === 'miss').length
  const ask = async () => {
    setBusy(true)
    const slips = wrong.map(({ w, mark, heard }): Slip => ({ t: w.t, r: w.r, mark: mark as Slip['mark'], heard: heard && [heard.t, heard.r].filter(Boolean).join(' ') }))
    await native!.coach(teacher.id, lang, text, slips, stage === 'sing').then(setNotes, (e) => useApp.getState().say(e.message))
    setBusy(false)
  }
  const compareRow = take && (
    <div className="ab">
      <Btn icon="play" onClick={() => void playUrl(take.url)}>我的录音</Btn>
      {seg && <Btn icon="headphones" onClick={() => (hush(), void player.once(index, 1))}>原唱</Btn>}
      <Btn icon="ear" onClick={() => void speak(text, lang, slow)}>慢读</Btn>
    </div>
  )
  const foot = (
    <footer className="row">
      {stage === 'read' ? <Btn icon="mic" kind="main" onClick={sing}>去唱这一句</Btn> : <Btn icon="check" kind="main" onClick={next}>学会了，下一句</Btn>}
      <Btn icon="undo" onClick={again}>再来一遍</Btn>
    </footer>
  )
  if (!verdict)
    return (
      <>
        <header>
          <h2>{why ? '没有听写成功' : '听听哪里不一样'}</h2>
          <p className="dim">{why || '轮流听自己的录音和示范，注意长音、停顿和收尾。选好听写的接口后，会逐字标出读错的地方。'}</p>
        </header>
        {compareRow}
        {foot}
      </>
    )
  return (
    <>
      <header>
        <h2>{verdict.lost ? '没听出是这一句' : bad ? `有 ${bad} 个词要改` : missed ? `漏了 ${missed} 个词` : wrong.length ? '基本读准了' : '每个音都读准了'}</h2>
        {verdict.lost ? (
          <p className="dim">可能是周围太吵、声音太小，或者唱了别的句子。这次不算成绩。</p>
        ) : (
          <p className="score"><b>{score}</b>分 · {ok} / {total} 个词读对{!native && <span className="tag">示例结果</span>}</p>
        )}
      </header>
      {compareRow}
      {wrong.map(({ w, i, mark, heard, hard }) => {
        const note = notes?.words.find((x) => x.t === w.t)
        const h = hard.find((x) => HARD[x])
        return (
          <article key={i} className={'slip m-' + mark}>
            <header>
              <b lang={LANG_TAG[lang]}>{w.t}</b>
              <span className="slip-r"><Reading text={w.r} lang={w.l ?? lang} /></span>
              <Btn icon="ear" label={`听“${w.t}”的慢读`} onClick={() => void speak(lang === 'ja' ? (w.k ?? w.t) : w.t, w.l ?? lang, slow)} />
            </header>
            <p>
              {mark === 'miss' ? '没有听到这个词' : heard ? <>{mark === 'bad' ? '听起来像' : '不确定，有点像'} <em lang={LANG_TAG[lang]}>{heard.t}</em>{heard.r && <> <Reading text={heard.r} lang={lang} /></>}</> : '没听清，不算错'}
            </p>
            {note ? (
              <p className="slip-ai"><Icon n="spark" />{note.why}{note.how && <><br />{note.how}</>}</p>
            ) : h && <HardSound h={h} />}
          </article>
        )
      })}
      {notes?.about && <p className="slip-about">{notes.about}<small>{notes.by}</small></p>}
      {native && wrong.length > 0 && !notes && (teacher ? <Btn icon="spark" disabled={busy} onClick={() => void ask()}>{busy ? '正在讲解…' : '让 AI 讲怎么改'}</Btn> : null)}
      {foot}
    </>
  )
}
