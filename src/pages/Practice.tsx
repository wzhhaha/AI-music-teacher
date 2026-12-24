import { useEffect, useRef, useState } from 'react'
import { useTrack } from '../catalog'
import { HARD, LANG_TAG, type Line } from '../data/songs'
import { fitOf, go, lineAt, player, singMine, speak, useApp, usePlayer, useRoute } from '../store'
import { Btn, Mouth, Seg, Slider } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { Icon } from '../ui/Icon'
import { Words } from './Learn'

type Mark = 'ok' | 'bad' | 'unsure'
/** 示例结果里“听起来像什么”，对应中文母语者常见的读法。 */
const HEARD: Record<string, string> = {
  tsu: 'su', zu: 'zi（没有振动）', jr: 'la / li / lu', wa: 'ha', he: 'he', wo: 'wu', soku: '没有停顿', long: '唱短了一拍', shi: 'si',
  eo: 'o（嘴唇太圆）', eu: 'u（嘴唇太圆）', stop: '读出了 t', link: '没有连起来', nasal: 't（没有变鼻音）', tense: 'k（送气了）', pal: 'ti', asp: 'g / d',
  th: 's', dh: 'z', v: 'w', er: 'w', ae: 'e', el: 'ou', ent: '尾音拖长了', ng: 'wo', eoi: 'ui', yu: 'u',
}

function judge(line: Line, tries: number): Mark[] {
  let hard = 0
  return line.words.map((w) => {
    if (!w?.h) return 'ok'
    hard++
    if (hard === 1) return tries > 1 ? 'ok' : 'bad'
    return hard === 2 ? 'unsure' : 'ok'
  })
}

const STAGES = [['read', '先读'], ['sing', '再唱']] as [('read' | 'sing'), string][]

export function Practice() {
  const arg = useRoute((s) => s.arg)
  const id = usePlayer((s) => s.trackId)
  const track = useTrack(id)
  const now = usePlayer(lineAt)
  const index = arg !== undefined && track.lines[+arg] ? +arg : track.lines[now] ? now : 0
  const [stage, setStage] = useState<'read' | 'sing'>('read')
  const [phase, setPhase] = useState<'idle' | 'rec' | 'judge' | 'done'>('idle')
  const [tries, setTries] = useState(0)
  const [slow, setSlow] = useState(0.6)
  const learned = useApp((s) => s.learned[id]) ?? []
  const voice = useApp((s) => s.voice)
  const wave = useRef<HTMLDivElement>(null)

  useEffect(() => (setPhase('idle'), setTries(0), setStage('read')), [index, id])
  useEffect(() => {
    if (phase !== 'judge') return
    const t = setTimeout(() => setPhase('done'), 1100)
    return () => clearTimeout(t)
  }, [phase])
  useEffect(() => {
    if (phase !== 'rec') return
    const bars = [...(wave.current?.children ?? [])] as HTMLElement[]
    const t = setInterval(() => bars.forEach((b, i) => (b.style.transform = `scaleY(${0.12 + Math.random() * 0.88 * Math.sin(((i + 1) / (bars.length + 1)) * Math.PI)})`)), 90)
    const stop = setTimeout(() => setPhase('judge'), 4200)
    return () => (clearInterval(t), clearTimeout(stop), bars.forEach((b) => (b.style.transform = '')))
  }, [phase])

  if (track.real)
    return (
      <div className="empty">
        <Icon n="mic" />
        <h2>跟唱纠正在第 4 阶段做</h2>
        <p>到时可以唱《{track.title}》给 AI 听，逐字标出唱错的地方。现在可以先用示例歌曲看看效果。</p>
        <Btn icon="lyrics" kind="main" onClick={() => void player.load('ja1')}>打开示例歌曲</Btn>
      </div>
    )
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
  const marks = judge(line, tries)
  const wrong = line.words.map((w, i) => ({ w, i, mark: marks[i] })).filter((x) => x.w && x.mark !== 'ok')
  const total = line.words.filter(Boolean).length
  const right = total - wrong.length
  const record = () => {
    if (phase === 'rec') return setPhase('judge')
    player.pause()
    setTries(tries + 1)
    setPhase('rec')
  }
  return (
    <div className="practice">
      <nav className="lines-nav panel" aria-label="选择句子">
        <header>
          <Cover track={track} />
          <div>
            <b lang={LANG_TAG[track.lang]}>{track.title}</b>
            <small>已学会 {learned.length} / {track.lines.length} 句</small>
          </div>
        </header>
        <ol>
          {track.lines.map((l, i) => (
            <li key={i}>
              <button type="button" className={i === index ? 'on' : ''} aria-current={i === index} onClick={() => go('practice/' + i)}>
                <i className={'pip' + (learned.includes(i) ? ' done' : '')}>{learned.includes(i) ? <Icon n="check" /> : i + 1}</i>
                <span lang={LANG_TAG[track.lang]}>{l.words.map((w) => (w ? w.t + (track.lang === 'en' ? ' ' : '') : ' ')).join('')}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section className="stage">
        <div className="stage-top">
          <Seg label="练习方式" value={stage} options={STAGES} onChange={(v) => (setStage(v), setPhase('idle'), setTries(0))} />
          <p>{stage === 'read' ? '先不管旋律，把每个音读准，评分更可靠。' : '跟着旋律唱。长音和转音容易误判，把握不大时会标“不确定”。'}</p>
        </div>

        <div className={'stage-line ' + phase}>
          <Words line={line} lang={track.lang} state={(i) => (phase === 'done' ? 'm-' + marks[i] : '')} onPick={(i) => line.words[i] && speak(line.words[i]!.t, track.lang, slow)} />
          <p className="zh">{line.zh}</p>
        </div>

        <div className="demo">
          <Btn icon="ear" onClick={() => speak(line.words.map((w) => w?.t ?? '，').join(track.lang === 'en' ? ' ' : ''), track.lang, slow)}>AI 慢读</Btn>
          <Btn icon="slow" onClick={() => void player.once(index, slow)}>原唱慢放</Btn>
          <Btn icon="wave" onClick={() => (voice ? void singMine(index, fitOf(id, voice).best) : go('voice'))}>我的声音示范</Btn>
          <label className="demo-rate">
            <span>{slow.toFixed(1)} 倍</span>
            <Slider label="示范速度" min={0.4} max={1} step={0.1} value={slow} onChange={setSlow} />
          </label>
        </div>

        <div className={'rec ' + phase}>
          <div className="wave" ref={wave} aria-hidden="true">
            {Array.from({ length: 41 }, (_, i) => <i key={i} />)}
          </div>
          <button type="button" className="rec-btn" aria-label={phase === 'rec' ? '停止录音' : '开始录音'} disabled={phase === 'judge'} onClick={record}>
            <Icon n={phase === 'rec' ? 'pause' : 'mic'} />
          </button>
          <p role="status">
            {phase === 'idle' && (stage === 'read' ? '点一下，把这句读出来' : '点一下，跟着唱这句')}
            {phase === 'rec' && '正在听…读完再点一下'}
            {phase === 'judge' && '正在逐字比对…'}
            {phase === 'done' && '再点一下，重新来一遍'}
          </p>
          <small>这一页还是示例，不会使用麦克风。真实录音和纠正在第 4 阶段做</small>
        </div>
      </section>

      <aside className="result panel" aria-live="polite">
        {phase !== 'done' ? (
          <div className="result-wait">
            <h2>AI 纠正</h2>
            <p>录完音后，这里会逐字告诉你哪里没读准、听起来像什么、嘴型该怎么改。</p>
            <ul className="legend">
              <li className="m-ok">读对</li>
              <li className="m-bad">读错</li>
              <li className="m-unsure">不确定</li>
            </ul>
          </div>
        ) : (
          <>
            <header>
              <h2>{wrong.some((x) => x.mark === 'bad') ? '有一个音要改' : '咬字很准'}</h2>
              <p className="score"><b>{right}</b> / {total} 个词读对<span className="tag">示例结果</span></p>
            </header>
            {wrong.map(({ w, i, mark }) => {
              const h = w!.h![0]
              return (
                <article key={i} className={'fix m-' + mark}>
                  <header>
                    <b lang={LANG_TAG[track.lang]}>{w!.t}</b>
                    <span>{mark === 'bad' ? <>听起来像 <em>{HEARD[h]}</em></> : '没听清，不算错'}</span>
                  </header>
                  <div className="sound">
                    <Mouth sound={h} />
                    <div>
                      <b>{HARD[h].s} <code>{HARD[h].ipa}</code></b>
                      <p>{HARD[h].tip}</p>
                    </div>
                  </div>
                  <Btn icon="ear" onClick={() => speak(w!.t, track.lang, slow)}>听慢读</Btn>
                </article>
              )
            })}
            <footer className="row">
              {stage === 'read' ? (
                <Btn icon="mic" kind="main" onClick={() => (setStage('sing'), setPhase('idle'), setTries(0))}>去唱这一句</Btn>
              ) : (
                <Btn
                  icon="check"
                  kind="main"
                  onClick={() => {
                    if (!learned.includes(index)) useApp.getState().learn(id, index)
                    go('practice/' + ((index + 1) % track.lines.length))
                  }}
                >
                  学会了，下一句
                </Btn>
              )}
            </footer>
          </>
        )}
      </aside>
    </div>
  )
}
