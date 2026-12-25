import { memo, useEffect, useRef, useState } from 'react'
import { byline, phone, useTrack } from '../catalog'
import type { Found } from '../core/dict'
import { HARD, LANG_NAME, LANG_TAG, READING_NAME, timingOf, type Lang, type Line, type Track, type Word } from '../data/songs'
import { go, lineAt, player, providerName, PROVIDERS, SIZES, useApp, usePlayer, type Layer } from '../store'
import { hush, sayWord, useWord, type Way } from '../speech'
import { openLesson, patchLyrics, saveZh, useJob, useStudy } from '../lesson'
import { attempt, Btn, FolderMenu, HardSound, Heart, Pop, Slider, Switch, VocalSwitch } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { Icon, type IconName } from '../ui/Icon'
import { useLayer } from '../ui/layers'
import { useFollowed } from '../player'
import { sampleOf } from '../sounds'
import { Listening, LyricMenu, StudyStrip, useClip, useMeaning, VersionMenu, WordExtra, type Mode } from './Study'

type Pick = { line: number; word: number }

/** 粤拼的声调数字缩小显示，其他语言原样输出。 */
export function Reading({ text, lang }: { text: string; lang: Lang }) {
  if (lang !== 'yue') return <>{text}</>
  return (
    <>
      {text.split(' ').map((s, i) => (
        <i key={i}>
          {s.slice(0, -1)}
          <sup>{s.slice(-1)}</sup>
        </i>
      ))}
    </>
  )
}

const OPENING = /^[\p{Ps}\p{Pi}¿¡#$]$/u
export function Words({ line, lang, state, picked, onPick }: { line: Line; lang: Lang; state?: (i: number) => string; picked?: number; onPick?: (i: number) => void }) {
  const layers = useApp((s) => s.layers)
  return (
    <div className="words" lang={LANG_TAG[lang]}>
      {line.words.map((w, i) =>
        w?.mark ? (
          layers.original && <span key={i} className={'w mark' + (OPENING.test(w.t) ? ' open' : '')}><span className="o">{w.t}</span></span>
        ) : w ? (
          <button
            key={i}
            type="button"
            className={['w', w.h && layers.hard && 'hard', picked === i && 'picked', state?.(i)].filter(Boolean).join(' ')}
            onClick={onPick && ((e) => (e.stopPropagation(), onPick(i)))}
            tabIndex={onPick ? 0 : -1}
          >
            {layers.reading && w.r && (
              <span className="r" lang="en">
                <Reading text={w.r} lang={w.l ?? lang} />
              </span>
            )}
            {(layers.original || !w.r) && <span className="o" lang={w.l && LANG_TAG[w.l]}>{w.t}</span>}
            {layers.kana && w.k && w.k !== w.t && <span className="k">{w.k}</span>}
          </button>
        ) : (
          <span key={i} className="gap" />
        ),
      )}
    </div>
  )
}

/** 一句最多提示四个难音，多了反而看不过来。 */
const hardOf = (line: Line) => [...new Set(line.words.flatMap((w) => w?.h ?? []))].filter((h) => HARD[h]).slice(0, 4)

function ActiveWords({ track, index, picked, onPick }: { track: Track; index: number; picked?: number; onPick: (i: number) => void }) {
  const seg = timingOf(track).lines[index]
  // 只订阅“唱到第几个词”，避免每一帧都重绘整页歌词
  const at = usePlayer((s) => (s.time < seg.start ? -1 : seg.words.findIndex((w) => s.time < w.e)))
  const started = usePlayer((s) => s.time >= seg.start)
  return (
    <Words
      line={track.lines[index]}
      lang={track.lang}
      picked={picked}
      onPick={onPick}
      state={(i) => (!started ? '' : at === -1 || i < at ? 'past' : i === at ? 'now' : 'next')}
    />
  )
}

const LyricLine = memo(function LyricLine({ track, index, active, near, picked, zh, busy, onPick, onLine, onZh }: { track: Track; index: number; active: boolean; near: number; picked?: number; zh: string; busy: boolean; onPick: (p: Pick) => void; onLine?: (i: number) => void; onZh?: (i: number, zh: string) => void }) {
  const layers = useApp((s) => s.layers)
  const looping = usePlayer((s) => s.loop === index)
  const known = useApp((s) => s.learned[track.id]?.includes(index) ?? false)
  const line = track.lines[index]
  const pick = (word: number) => (onLine ? onLine(index) : onPick({ line: index, word }))
  const canLoop = !useFollowed() && (!track.sync || track.sync.timed)
  const canSeek = !track.sync || track.sync.timed
  return (
    <article
      className={['line', active && 'active', known && 'known', busy && 'busy'].filter(Boolean).join(' ')}
      style={{ '--near': Math.min(near, 5), '--i': index } as React.CSSProperties}
      data-i={index}
      onClick={() => (onLine ? onLine(index) : canSeek && player.seek(Math.max(0, timingOf(track).lines[index].start + 0.01)))}
    >
      <div className="line-body">
        {active ? <ActiveWords track={track} index={index} picked={picked} onPick={pick} /> : <Words line={line} lang={track.lang} picked={picked} onPick={pick} />}
        {onZh ? (
          <input className="input zh-edit" defaultValue={zh} aria-label={`第 ${index + 1} 句的译文`} placeholder="这一句的译文" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => e.target.value.trim() !== zh && onZh(index, e.target.value.trim())} />
        ) : (
          layers.zh && (zh || busy) && <p className="zh">{zh}</p>
        )}
        {active && layers.hard && hardOf(line).length > 0 && (
          <ul className="hints" aria-label="本句难音">
            {hardOf(line).map((h) => (
              <li key={h}>
                <button type="button" title="单独听这个音" onClick={(e) => (e.stopPropagation(), sampleOf(h).play())}>
                  <Icon n="volume" />
                  <b>{HARD[h].s}</b>
                  <code>{HARD[h].ipa}</code>
                  <span>{HARD[h].py}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="line-acts" onClick={(e) => e.stopPropagation()}>
        {canLoop && <Btn icon="one" label={looping ? '取消单句循环' : '循环这一句'} on={looping} onClick={() => player.loop(looping ? null : index)} />}
        {canLoop && <Btn icon="slow" label="慢速听这一句（0.6 倍）" onClick={() => void player.once(index, 0.6)} />}
        <Btn icon="mic" label="跟唱这一句" onClick={() => go('practice/' + index)} />
        <Btn icon="check" label={known ? '取消“已学会”' : '标记为已学会'} on={known} onClick={() => useApp.getState().learn(track.id, index)} />
      </div>
    </article>
  )
})

/** 词典里的解释。原形和歌词里的写法不同时，先写出原形。 */
function Senses({ found, word, lang, small }: { found: Found; word: Word; lang: Lang; small: boolean }) {
  return (
    <div className={'senses' + (small ? ' small' : '')}>
      <ol>
        {found.list.map((e, i) => (
          <li key={i}>
            {e.w.toLowerCase() !== word.t.toLowerCase() && e.w !== found.list[i - 1]?.w && <b lang={LANG_TAG[lang]}>{e.w}</b>}
            {e.p && <i>{e.p}</i>}
            <span>{e.m}</span>
          </li>
        ))}
      </ol>
      {found.note && <p lang="zh-CN">{found.note}</p>}
      <small>离线词典</small>
    </div>
  )
}

const HERE_VOICE = phone ? '手机自带的语音' : ' Windows 语音'
const WAYS: [Way, IconName, string, string][] = [
  ['here-say', 'ear', '本地读', `用${HERE_VOICE}慢慢读，不用联网`],
  ['here-sing', 'note', '本地唱', `用${HERE_VOICE}，照着这首歌的旋律慢慢唱`],
  ['ai-say', 'ear', 'AI 读', '请 AI 接口朗读，声音由 AI 生成。读过的会存下来，再听不收费'],
  ['ai-sing', 'note', 'AI 唱', '用 AI 朗读的声音，照着这首歌的旋律慢慢唱'],
]
export function WordCard({ track, word, line, index, onClose }: { track: Track; word: Word; line: number; index: number; onClose: () => void }) {
  const key = track.id + word.t
  const saved = useApp((s) => s.vocab.some((v) => v.key === key))
  const lang = word.l ?? track.lang
  const clip = useClip(track, line, index)
  const mean = useMeaning(track, word)
  const heard = useWord()
  useEffect(() => hush, [key]) // 换了词或关掉卡片，声音也停下
  return (
    <section className="wordcard panel" aria-label={`${word.t} 的讲解`}>
      <Btn icon="x" label="关闭讲解" className="close" onClick={onClose} />
      <div className="wc-body" key={key}>
        <header>
          <span className="wc-r">
            {word.r ? <Reading text={word.r} lang={lang} /> : lang !== 'und' && '没有查到读音'}
          </span>
          <h3 lang={LANG_TAG[lang]}>{word.t}</h3>
          <p>
            {word.p && <span className="tag">{word.p}</span>}
            {word.k && word.k !== word.t && (
              <span lang={LANG_TAG[lang]} className="wc-k">
                {lang === 'ko' ? `实际读 [${word.k}]` : word.k}
              </span>
            )}
          </p>
        </header>
        {mean.from !== 'dict' && <p className={'wc-m' + (mean.from && mean.from !== 'free' ? ' dim' : '')}>{mean.text}{mean.from === 'free' && <small>机器翻译，可能不准</small>}</p>}
        {mean.found && <Senses found={mean.found} word={word} lang={lang} small={mean.from !== 'dict'} />}
        {word.n && <p className="wc-n">{word.n}</p>}
        {track.real && <WordExtra track={track} word={word} line={line} />}
        {word.h?.filter((h) => HARD[h]).map((h) => <HardSound key={h} h={h} near />)}
      </div>
      <footer>
        {lang !== 'und' && (
          <div className="ways" role="group" aria-label="听这个词">
            {WAYS.map(([way, icon, name, tip]) => (
              <Btn key={way} icon={icon} on={heard.way === way} className={heard.way === way && heard.busy ? 'busy' : ''} tip={tip} onClick={() => void sayWord(way, track, word, line, index)}>
                {name}
              </Btn>
            ))}
          </div>
        )}
        {clip && (
          <Btn icon="slow" onClick={clip}>
            原唱慢放
          </Btn>
        )}
        <Btn
          icon="star"
          fill={saved}
          on={saved}
          kind={saved ? 'plain' : 'main'}
          onClick={() => useApp.getState().saveWord({ key, t: word.t, r: word.r, m: mean.from === 'wait' || mean.from === 'bad' ? '' : mean.text, lang, trackId: track.id, line, level: 0 })}
        >
          {saved ? '已在生词本' : '收进生词本'}
        </Btn>
      </footer>
    </section>
  )
}

// 示例歌曲自带两份译文。电脑版里不假装去翻译，只能切换着看
const MT_ONLY = { list: (window.native ? ['mt', 'ai'] : ['mt']) as ('mt' | 'ai')[], now: (window.native ? 'ai' : 'mt') as 'mt' | 'ai' }

function TranslateMenu({ track, busy, run }: { track: Track; busy: boolean; run: () => void }) {
  const ver = useApp((s) => s.versions[track.id]) ?? MT_ONLY
  const translate = useApp((s) => s.assign.translate)
  const { set, say } = useApp.getState()
  const pick = (now: 'mt' | 'ai') => set({ versions: { ...useApp.getState().versions, [track.id]: { ...ver, now } } })
  const start = (id: string, close: () => void) => {
    set({ assign: { ...useApp.getState().assign, translate: id } })
    close()
    if (ver.list.includes('ai')) return say(`正式版会用${providerName(id)}再翻一份，存成新版本。样稿只准备了两份示例译文。`)
    run()
  }
  return (
    <Pop
      width={300}
      button={(open, toggle) => (
        <Btn icon="translate" kind={ver.list.includes('ai') ? 'plain' : 'main'} on={open} disabled={busy} onClick={toggle}>
          {busy ? '正在翻译…' : ver.list.includes('ai') ? '译文版本' : 'AI 翻译'}
        </Btn>
      )}
    >
      {(close) => (
        <div className="menu">
          <p className="menu-title">已保存的译文</p>
          {ver.list.includes('ai') && (
            <button type="button" className="menu-item" aria-pressed={ver.now === 'ai'} onClick={() => pick('ai')}>
              <Icon n="spark" />
              <span>
                AI 译文<small>{window.native ? '' : providerName(translate) + ' · '}示例</small>
              </span>
              {ver.now === 'ai' && <Icon n="check" />}
            </button>
          )}
          <button type="button" className="menu-item" aria-pressed={ver.now === 'mt'} onClick={() => pick('mt')}>
            <Icon n="translate" />
            <span>
              机器翻译<small>免费 · 示例</small>
            </span>
            {ver.now === 'mt' && <Icon n="check" />}
          </button>
          <p className="menu-title">{window.native ? '示例歌曲只有这两份。播放自己的歌时，可以选接口翻译' : ver.list.includes('ai') ? '换一个接口重新翻译' : '用哪个接口翻译'}</p>
          {(window.native ? [] : PROVIDERS).map((p) => (
            <button key={p.id} type="button" className="menu-item" onClick={() => start(p.id, close)}>
              <i className="dot" style={{ background: p.color }} />
              <span>{p.name}</span>
              {translate === p.id && <small className="end">当前</small>}
            </button>
          ))}
        </div>
      )}
    </Pop>
  )
}

/** 音标、原文、译文各调各的，互不影响。 */
export function FontSizes() {
  const { readSize, lyricSize, zhSize, set } = useApp()
  const now = { readSize, lyricSize, zhSize }
  const rows = [['readSize', '音标', 12, 48], ['lyricSize', '原文', 18, 60], ['zhSize', '译文', 12, 44]] as const
  const same = rows.every(([k]) => now[k] === SIZES[k])
  return (
    <div className="sizes" role="group" aria-label="字体大小">
      <header>字体大小<button type="button" className="link" disabled={same} onClick={() => set(SIZES)}>恢复默认</button></header>
      {rows.map(([k, name, min, max]) => (
        <label key={k}>
          {name}
          <Slider label={name + '字体大小'} min={min} max={max} value={now[k]} onChange={(v) => set({ [k]: v })} />
          <output>{now[k]}</output>
        </label>
      ))}
    </div>
  )
}

function ViewMenu({ lang }: { lang: Lang }) {
  const layers = useApp((s) => s.layers)
  const { layer, say } = useApp.getState()
  const flip = (l: Layer) => {
    const left = (['reading', 'original'] as Layer[]).filter((x) => (x === l ? !layers[x] : layers[x]))
    if (!left.length) return say('原文和注音至少要保留一行。')
    layer(l)
  }
  return (
    <Pop width={280} button={(open, toggle) => <Btn icon="size" on={open} onClick={toggle}>显示</Btn>}>
      {() => (
        <div className="menu pad">
          <Switch on={layers.reading} onChange={() => flip('reading')}>{READING_NAME[lang]}</Switch>
          <Switch on={layers.original} onChange={() => flip('original')}>原文</Switch>
          <Switch on={layers.zh} onChange={() => flip('zh')}>中文翻译</Switch>
          <Switch on={layers.hard} onChange={() => flip('hard')} hint="拼音近似音和英文音标">难音提示</Switch>
          {(lang === 'ja' || lang === 'ko') && (
            <Switch on={layers.kana} onChange={() => flip('kana')}>{lang === 'ja' ? '假名' : '实际发音（韩文）'}</Switch>
          )}
          <FontSizes />
        </div>
      )}
    </Pop>
  )
}

export function Learn() {
  const id = usePlayer((s) => s.trackId)
  const track = useTrack(id)
  const study = useStudy((s) => (track.real ? s[id] : undefined))
  const synced = !track.real || !!track.sync?.timed
  const [mode, setMode] = useState<Mode>('')
  const [taps, setTaps] = useState<number[]>([]) // 边听边打的时间
  const playing = usePlayer(lineAt)
  const active = mode === 'tap' ? taps.length : synced ? playing : -1
  const job = useJob()
  const following = !!useFollowed()
  const size = useApp((s) => s.lyricSize)
  const others = useApp((s) => s.readSize + s.zhSize)
  const ver = useApp((s) => s.versions[id]) ?? MT_ONLY
  const [picked, setPicked] = useState<Pick | null>(null)
  const [done, setDone] = useState<number | null>(null) // 翻译进行到第几句
  const scroller = useRef<HTMLDivElement>(null)
  const held = useRef(0) // 用户手动滚动后，暂停自动跟随

  useEffect(() => (setPicked(null), setDone(null), setMode('')), [id])
  useEffect(() => void openLesson(id), [id])
  useEffect(() => setTaps([]), [mode])

  useEffect(() => {
    const box = scroller.current
    const el = box?.querySelector<HTMLElement>(`[data-i="${active}"]`)
    if (!box || !el || Date.now() - held.current < 4000) return
    box.scrollTo({ top: el.offsetTop - box.clientHeight * 0.3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [active, id, size, others])

  useEffect(() => {
    if (done === null) return
    const t = setTimeout(() => {
      if (done < track.lines.length) return setDone(done + 1)
      const s = useApp.getState()
      s.set({ versions: { ...s.versions, [id]: { list: ['mt', 'ai'], now: 'ai' } } })
      s.say('译文已保存，下次打开不用重新翻译。')
      setDone(null)
    }, 260)
    return () => clearTimeout(t)
  }, [done, id, track])

  const lyrics = study?.data?.lyrics
  const tap = () => {
    if (!lyrics) return
    const next = [...taps, Math.max(0, Math.round((usePlayer.getState().time - 0.12) * 100) / 100)] // 听到再按，平均晚 0.12 秒
    if (next.length < lyrics.lines.length) return setTaps(next)
    attempt(patchLyrics(id, { offset: 0, lines: lyrics.lines.map((l, i) => ({ text: l.text, t: next[i] })) }).then(() => useApp.getState().say('时间轴已保存。')))
    setMode('')
  }
  const tapRef = useRef(tap)
  tapRef.current = tap
  useEffect(() => {
    if (mode !== 'tap') return
    void player.play(undefined, 0)
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      e.preventDefault()
      e.stopImmediatePropagation() // 这时空格不控制播放
      if (!e.repeat) tapRef.current()
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [mode])

  const word = picked && track.lines[picked.line]?.words[picked.word]
  useLayer(!!mode, () => setMode(''))
  useLayer(!!word, () => setPicked(null))

  if (track.real && !track.lines.length) return <Listening track={track} />
  const onLine =
    mode === 'align' && lyrics
      ? (i: number) => {
          const at = usePlayer.getState().time
          const offset = Math.round((at - lyrics.lines[i].t! - 0.15) * 100) / 100 || 0.01
          setMode('')
          attempt(patchLyrics(id, { offset }).then(() => useApp.getState().say('时间对好了。还差一点的话，在“歌词”菜单里微调。')))
        }
      : mode === 'tap'
        ? () => {}
        : undefined
  const version = study?.data?.versions.find((v) => v.id === study.data!.now)
  const onZh = mode === 'edit' && version && lyrics ? (i: number, zh: string) => attempt(saveZh(id, version, lyrics.lines[i].text, zh)) : undefined
  const translating = track.real && job.id === id
  const hold = () => (held.current = Date.now())
  return (
    <div className="learn">
      <div className="lyr-col">
        <header className="song-head">
          <Cover track={track} />
          <div className="song-name">
            <h1 lang={LANG_TAG[track.lang]}>{track.title}</h1>
            <p>
              <span>{byline(track)}</span>
              {LANG_NAME[track.lang] && <span className="tag">{LANG_NAME[track.lang]}</span>}
            </p>
          </div>
          <div className="song-acts">
            <Heart id={id} />
            <FolderMenu id={id} />
            {!following && <VocalSwitch id={id} />}
            {track.lines.length > 0 && (
              <>
                <ViewMenu lang={track.lang} />
                {track.real ? (
                  <>
                    <LyricMenu track={track} setMode={setMode} />
                    <VersionMenu track={track} mode={mode} setMode={setMode} />
                  </>
                ) : (
                  <TranslateMenu track={track} busy={done !== null} run={() => setDone(0)} />
                )}
              </>
            )}
          </div>
        </header>
        {track.real && <StudyStrip track={track} mode={mode} setMode={setMode} cursor={taps.length} tap={tap} back={() => setTaps(taps.slice(0, -1))} />}
        {track.lines.length === 0 ? (
          <div className="empty">
            <Icon n="lyrics" />
            <h2>这首歌还没有歌词</h2>
            <p>这是示例歌曲。播放自己的歌时，会自动匹配歌词。</p>
          </div>
        ) : (
          <div className={'lyr-scroll' + (mode ? ' is-' + mode : '')} ref={scroller} onWheel={hold} onTouchMove={hold} style={{ '--lyr': size + 'px' } as React.CSSProperties}>
            {track.lines.map((line, i) => (
              <LyricLine
                key={i}
                track={track}
                index={i}
                active={i === active}
                near={active < 0 ? 1 : Math.abs(i - active)}
                picked={picked?.line === i ? picked.word : undefined}
                zh={track.real ? line.zh : ver.now === 'ai' || (done !== null && i < done) ? line.zh : line.mt}
                busy={translating ? !line.zh : done !== null && i >= done}
                onPick={setPicked}
                onLine={onLine}
                onZh={onZh}
              />
            ))}
          </div>
        )}
      </div>
      <aside className="learn-side">
        {word ? (
          <WordCard track={track} word={word} line={picked.line} index={picked.word} onClose={() => setPicked(null)} />
        ) : (
          <div className="bigcover">
            <Cover track={track} />
            {track.lines.length > 0 && <p>点歌词里的任意一个词，看读音、口型和用法</p>}
            {!track.real && <p className="dim">示例歌的旋律由软件合成，没有真人演唱</p>}
          </div>
        )}
      </aside>
    </div>
  )
}
