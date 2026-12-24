import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { trackById } from '../catalog'
import { LANG_TAG, timingOf, TRACKS } from '../data/songs'
import { melodyOf } from '../lib/synth'
import { fitOf, go, noteName, player, SAMPLE_VOICE, shiftName, singMine, stopMine, useApp, usePlayer, useVox, type Voice } from '../store'
import { Btn, Pop, Seg, Slider } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { Icon, type IconName } from '../ui/Icon'
import { Words } from './Learn'

const STEPS: [IconName, string, string, string][] = [
  ['key', '确认是你本人', '读这句话：“这是我自己的声音，我同意用它生成歌声。”', '只能用自己的声音'],
  ['flag', '测一测音域', '用“啊”从最低唱到最高，再从最高滑回来。', '用来判断一首歌唱不唱得上去'],
  ['mic', '录下你的音色', '照着屏幕读几段话，再随便唱几句。戴上耳机，周围安静一点。', '用来让 AI 学会你的声音'],
]
const LENGTH = [['quick', '快速 · 30 秒'], ['full', '精细 · 10 分钟']] as ['quick' | 'full', string][]

function Setup() {
  const [step, setStep] = useState(0)
  const [rec, setRec] = useState(false)
  const [size, setSize] = useState<'quick' | 'full'>('quick')
  const { set, say } = useApp.getState()
  useEffect(() => {
    if (!rec) return
    const t = setTimeout(() => {
      setRec(false)
      if (step < 2) return setStep(step + 1)
      set({ voice: SAMPLE_VOICE })
      say('这是示例声音，没有录下你的声音。真实录音在第 5 阶段做。')
    }, 1900)
    return () => clearTimeout(t)
  }, [rec, step, set, say])
  return (
    <div className="page voice-setup">
      <header className="page-head">
        <h1>我的声音</h1>
        <p>录一次声音，就能听到“自己”唱歌，也能知道哪些歌适合你。</p>
      </header>
      <ol className="vsteps panel">
        {STEPS.map(([icon, name, text, why], i) => (
          <li key={name} className={i === step ? 'on' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <span className="vstep-ic"><Icon n={i < step ? 'check' : icon} /></span>
            <div>
              <h2>{name}</h2>
              <p>{i === step ? text : why}</p>
              {i === step && (
                <div className="row">
                  {i === 2 && <Seg label="录音长度" value={size} options={LENGTH} onChange={setSize} />}
                  <Btn icon={rec ? 'pause' : 'mic'} kind="main" disabled={rec} onClick={() => (player.pause(), setRec(true))}>{rec ? '正在听…' : '开始录音'}</Btn>
                  <span className={'vmeter' + (rec ? ' on' : '')} aria-hidden="true">{Array.from({ length: 9 }, (_, k) => <i key={k} style={{ animationDelay: `${k * -0.13}s` }} />)}</span>
                </div>
              )}
              {i === step && i === 2 && <small>{size === 'quick' ? '很快能听到效果，像不像要看录音质量。' : '更像你本人，但需要训练，没有独立显卡的电脑会很慢。'}</small>}
            </div>
          </li>
        ))}
      </ol>
      <footer className="row">
        <Btn onClick={() => set({ voice: SAMPLE_VOICE })}>跳过，看示例结果</Btn>
        <small className="muted">这一页还是示例，不会使用麦克风。真实功能在第 5 阶段做</small>
      </footer>
    </div>
  )
}

const LOW = 47
const HIGH = 79
const y = (midi: number) => ((HIGH - Math.max(LOW + 0.6, Math.min(HIGH - 0.6, midi))) / (HIGH - LOW)) * 100

/** 音高图：横带是我的音区，小条是歌里的每个音。 */
function PitchMap({ id, voice, shift, line, onLine }: { id: string; voice: Voice; shift: number; line: number; onLine: (i: number) => void }) {
  const track = trackById(id)
  const { lines, dur } = timingOf(track)
  const from = lines[0].start
  const span = lines.at(-1)!.end - from
  const x = (t: number) => ((t - from) / span) * 100
  const vox = useVox()
  const play = usePlayer((s) => (s.playing ? s.time : -1))
  const now = vox.on ? vox.time : play
  return (
    <div className="pitch" style={{ '--dur': dur } as CSSProperties}>
      <div className="pitch-axis" aria-hidden="true">
        {[48, 60, 72].map((m) => <span key={m} style={{ top: y(m) + '%' }}>{noteName(m)}</span>)}
      </div>
      <div className="pitch-plot">
        <div className="zone limit" style={{ top: y(voice.high + 0.5) + '%', bottom: 100 - y(voice.low - 0.5) + '%' }} />
        <div className="zone easy" style={{ top: y(voice.easyHigh + 0.5) + '%', bottom: 100 - y(voice.easyLow - 0.5) + '%' }}><span>你的舒适音区</span></div>
        {lines.map((l, i) => (
          <button key={i} type="button" className={'pitch-line' + (i === line ? ' on' : '')} aria-label={`选第 ${i + 1} 句`} aria-pressed={i === line} style={{ left: x(l.start) + '%', width: ((l.end - l.start) / span) * 100 + '%' }} onClick={() => onLine(i)}><small>{i + 1}</small></button>
        ))}
        {melodyOf(track).map((n, i) => {
          const m = n.midi + shift
          const kind = m > voice.high || m < voice.low ? ' far' : m > voice.easyHigh || m < voice.easyLow ? ' hard' : ''
          return <i key={i} className={'pnote' + kind + (n.line === line ? ' on' : '')} style={{ left: x(n.at) + '%', width: (n.len / span) * 100 + '%', top: y(m) + '%' }} />
        })}
        {now >= from && <i className="pitch-now" style={{ left: x(now) + '%' }} />}
      </div>
    </div>
  )
}

const JOBS = ['分开人声和伴奏', '换成你的声音', '混回伴奏']
const SONGS = TRACKS.filter((t) => t.lines.length)
const LEVEL = { good: '适合', ok: '有点难', far: '超出音域' }

function Result({ voice }: { voice: Voice }) {
  const current = usePlayer((s) => s.trackId)
  const id = !trackById(current).real && trackById(current).lines.length ? current : 'ja1'
  const track = trackById(id)
  const fit = fitOf(id, voice)
  const [shift, setShift] = useState(0) // 先看原调有多难，再一键换成建议的调
  const [line, setLine] = useState(2)
  const [job, setJob] = useState(-1) // -1 未开始，3 已完成
  const vox = useVox((s) => s.on)
  const voxAt = useVox((s) => timingOf(track).lines[line].words.findIndex((w) => s.time < w.e))
  const timer = useRef(0)
  const { set, say } = useApp.getState()

  useEffect(() => {
    if (current !== id) void player.load(id)
  }, [current, id])
  useEffect(() => (setShift(0), setJob(-1), stopMine()), [id])
  useEffect(() => () => (clearInterval(timer.current), stopMine()), [])

  const left = fit.hard(shift)
  const sing = () => {
    if (vox) return stopMine()
    if (job === 3) return void singMine(line, shift)
    setJob(0)
    let n = 0
    clearInterval(timer.current)
    timer.current = window.setInterval(() => {
      setJob(++n)
      if (n < 3) return
      clearInterval(timer.current)
      void singMine(line, shift)
    }, 650)
  }
  return (
    <div className="page voice">
      <header className="page-head">
        <h1>我的声音</h1>
        <div className="row">
          <span className="tag">示例声音</span>
          <Btn icon="mic" onClick={() => (stopMine(), set({ voice: null }))}>重新录</Btn>
          <Pop width={260} button={(open, toggle) => <Btn icon="trash" on={open} label="删除声音数据" onClick={toggle} />}>
            {(close) => (
              <div className="menu pad">
                <p className="dialog-text">删除录音和训练出的声音，不能恢复。已经学会的句子不受影响。</p>
                <div className="row end">
                  <Btn onClick={close}>取消</Btn>
                  <Btn kind="main" danger onClick={() => (close(), stopMine(), set({ voice: null }), say('已删除声音数据'))}>删除</Btn>
                </div>
              </div>
            )}
          </Pop>
        </div>
      </header>

      <section className="vmain panel">
        <header className="vhead">
          <Cover track={track} />
          <div>
            <b lang={LANG_TAG[track.lang]}>{track.title}</b>
            <small>这首歌 {noteName(fit.low + shift)} 到 {noteName(fit.high + shift)}，你唱着舒服的是 {noteName(voice.easyLow)} 到 {noteName(voice.easyHigh)}</small>
          </div>
          <p className={'verdict ' + (left ? (fit.high + shift > voice.high ? 'far' : 'ok') : 'good')} role="status">
            {left ? <><b>{left}</b> 个音超出舒适音区</> : '每个音都在舒适音区里'}
          </p>
        </header>
        <PitchMap id={id} voice={voice} shift={shift} line={line} onLine={(i) => (setLine(i), stopMine())} />
        <div className="vkey">
          <span>{shiftName(shift)}</span>
          <Slider label="升降调" min={-8} max={8} value={shift} onChange={(v) => (setShift(v), stopMine())} />
          {shift !== fit.best && <Btn onClick={() => (setShift(fit.best), stopMine())}>用建议的调：{shiftName(fit.best)}</Btn>}
        </div>
        <div className="vline">
          <Words line={track.lines[line]} lang={track.lang} state={(i) => (!vox ? '' : voxAt === -1 || i < voxAt ? 'past' : i === voxAt ? 'now' : 'next')} />
          <p className="zh">{track.lines[line].zh}</p>
        </div>
        <div className="row vacts">
          <Btn icon={vox ? 'pause' : 'wave'} kind="main" disabled={job >= 0 && job < 3} onClick={sing}>
            {job >= 0 && job < 3 ? JOBS[job] + '…' : vox ? '停止' : '用我的声音唱这句'}
          </Btn>
          <Btn icon="headphones" onClick={() => void player.once(line, 1)}>听原唱</Btn>
          <Btn icon="mic" onClick={() => go('practice/' + line)}>我自己唱一遍</Btn>
        </div>
        <p className="vnote">AI 版不会走音，也不会喘，所以它只能帮你听音色合不合适。唱不唱得上去，要看上面的音高图。</p>
      </section>

      <aside className="vside">
        <section className="panel">
          <h2>声音特点</h2>
          <dl>
            <dt>音域</dt><dd>{noteName(voice.low)} 到 {noteName(voice.high)}</dd>
            <dt>音色</dt><dd>偏暖，中低音厚</dd>
            <dt>气息</dt><dd>长音后半段会往下掉</dd>
            <dt>换声点</dt><dd>大约在 {noteName(voice.easyHigh)}，再高容易挤嗓子</dd>
          </dl>
        </section>
        <section className="panel">
          <h2>哪首适合你</h2>
          <ul className="vsongs">
            {SONGS.map((t) => ({ t, f: fitOf(t.id, voice) })).sort((a, b) => a.f.hard(0) / a.f.total - b.f.hard(0) / b.f.total).map(({ t, f }) => (
              <li key={t.id}>
                <button type="button" className={t.id === id ? 'on' : ''} aria-pressed={t.id === id} onClick={() => void player.load(t.id)}>
                  <Cover track={t} />
                  <span><b lang={LANG_TAG[t.lang]}>{t.title}</b><small>{f.best ? '建议' + shiftName(f.best) : '原调就能唱'}</small></span>
                  <span className={'fit ' + f.level}>{LEVEL[f.level]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  )
}

export function VoicePage() {
  const voice = useApp((s) => s.voice)
  return voice ? <Result voice={voice} /> : <Setup />
}
