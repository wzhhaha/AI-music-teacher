// 换歌词：在 LRCLIB 里搜索，或者粘贴、修改。
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { native, trackById } from '../catalog'
import { langOf, parseLyrics, type LyricHit, type Lyrics } from '../core/lyrics'
import { change, importLyricsFor, metaOf, saveLyrics, useStudy } from '../lesson'
import { useApp } from '../store'
import { Btn, Dialog, Seg } from './bits'
import { Icon } from './Icon'

const close = () => useApp.getState().set({ modal: null })
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const stamp = (t: number) => `[${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}]`
/** 转成可以编辑的文字，有时间轴的带上时间。 */
const toText = (l?: Lyrics | null) => l?.lines.map((x) => (x.t === null ? '' : stamp(x.t)) + x.text).join('\n') ?? ''

export function LyricsDialog({ id, tab: first }: { id: string; tab: 'search' | 'text' }) {
  const [tab, setTab] = useState(first)
  const [fetching, setFetching] = useState(false)
  const real = trackById(id).real
  const hasPlatformId = Boolean(real?.musicId || real?.qqMid || id.startsWith('ne:') || id.startsWith('qq:'))
  const platformLabel = real?.qqMid || id.startsWith('qq:') ? 'QQ 音乐' : '网易云'
  const fetchOfficial = async () => {
    if (!native) return
    setFetching(true)
    try {
      await change(id, native.platformFetchLyrics(id))
      close()
    } catch (e) {
      useApp.getState().say((e as Error).message)
    } finally {
      setFetching(false)
    }
  }
  return (
    <Dialog title="歌词" wide>
      <div className="row spread lyrics-head">
        <Seg label="歌词来源" value={tab} onChange={setTab} options={[['search', '在线搜索'], ['text', '粘贴或修改']]} />
        <div className="row">
          {hasPlatformId && native && (
            <Btn icon="refresh" disabled={fetching} onClick={() => void fetchOfficial()}>
              {fetching ? '拉取中…' : `拉取${platformLabel}双语歌词`}
            </Btn>
          )}
          <Btn icon="upload" onClick={() => void importLyricsFor(id).then((ok) => ok && close(), (e: Error) => useApp.getState().say(e.message))}>导入文件</Btn>
        </div>
      </div>
      {tab === 'search' ? <Search id={id} /> : <Edit id={id} />}
    </Dialog>
  )
}

function Search({ id }: { id: string }) {
  const { title, artist, real } = trackById(id)
  const [q, setQ] = useState('')
  const [state, setState] = useState<{ hits?: LyricHit[]; bad?: string; busy?: boolean }>({ busy: true })
  const [taking, setTaking] = useState(0)
  const turn = useRef(0)
  const run = async (text?: string) => {
    const mine = ++turn.current
    setState((s) => ({ hits: s.hits, busy: true }))
    try {
      const hits = await native!.lyricHits(metaOf(id), text)
      if (mine === turn.current) setState({ hits })
    } catch (e) {
      if (mine === turn.current) setState({ bad: (e as Error).message })
    }
  }
  useEffect(() => {
    void run()
    return () => void turn.current++
  }, [id])
  const dur = real?.full ?? (real?.source === 'preview' ? undefined : real?.dur)
  const take = async (hit: LyricHit) => {
    setTaking(hit.id)
    try {
      await change(id, native!.useHit(id, hit.id))
      close()
    } catch (e) {
      setTaking(0)
      setState((s) => ({ ...s, bad: (e as Error).message }))
    }
  }
  return (
    <>
      <form className="with-btn" onSubmit={(e: FormEvent) => (e.preventDefault(), void run(q.trim() || undefined))}>
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`${title} ${artist}`} aria-label="搜索歌词" spellCheck={false} />
        <button type="submit" className="btn btn-main" disabled={state.busy}><span>{state.busy ? '搜索中…' : '搜索'}</span></button>
      </form>
      {dur && <p className="dialog-text lyrics-tip">这首歌长 {clock(dur)}。挑时长最接近的，时间轴才对得上。</p>}
      {state.bad && <p className="notice bad" role="alert">{state.bad}</p>}
      <ul className={'hits' + (state.busy ? ' dimmed' : '')}>
        {state.hits?.map((h) => {
          const close2 = dur !== undefined && Math.abs(h.dur - dur) <= 3
          return (
            <li key={h.id}>
              <button type="button" disabled={!!taking} onClick={() => void take(h)}>
                <span className="hit-name"><b>{h.title}</b><small>{h.artist}{h.album && h.album !== h.title && ` · ${h.album}`}</small></span>
                <span className="hit-tags">
                  <span className={'tag' + (close2 ? ' good' : '')}>{clock(h.dur)}</span>
                  <span className={'tag' + (h.synced ? '' : ' warn')}>{h.words ? '逐字时间' : h.synced ? '有时间轴' : '没有时间轴'}</span>
                </span>
                <span className="hit-peek">{taking === h.id ? '正在换…' : h.peek}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {state.hits && !state.hits.length && !state.busy && (
        <div className="empty small">
          <Icon n="lyrics" />
          <h2>没有搜到</h2>
          <p>换个写法试试，例如只写歌名，或者用原文歌名。也可以切到“粘贴或修改”自己填。</p>
        </div>
      )}
    </>
  )
}

function Edit({ id }: { id: string }) {
  const old = useStudy((s) => s[id]?.data?.lyrics)
  const [text, setText] = useState(() => toText(old))
  const [bad, setBad] = useState('')
  const { lines, zh } = parseLyrics(text)
  const timed = lines.length > 0 && lines.every((l) => l.t !== null)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    // 只改了几个字时，语言、时间偏移都保持原样；换成了别的歌词才重新判断
    const same = !!old && lines.filter((l) => old.lines.some((o) => o.text === l.text)).length >= lines.length / 2
    // 没改过的句子保留逐字时间
    const kept = lines.map((l) => ({ ...l, ...(old?.lines.find((o) => o.text === l.text && o.t !== null && l.t !== null && Math.abs(o.t - l.t) < 0.02) ?? {}) }))
    const next: Lyrics = same ? { ...old, lines: kept } : { from: 'paste', note: '', offset: 0, lines, ...langOf(lines), ...(zh && { zh }) }
    try {
      await saveLyrics(id, next)
      close()
    } catch (err) {
      setBad((err as Error).message)
    }
  }
  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <label className="field">
        <span className="sr">歌词</span>
        <textarea className="input lyrics-text" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder={'一行一句。\n也可以粘贴带时间的 LRC，例如：\n[00:12.50]第一句\n[00:16.80]第二句'} />
        <small>{lines.length ? `${lines.length} 句，${timed ? '有时间轴' : '没有时间轴，保存后可以边听边打'}${zh ? '，带中文译文' : ''}` : '支持双语 LRC：同一时间的第二行会当作译文。'}</small>
      </label>
      {bad && <p className="notice bad" role="alert">{bad}</p>}
      <div className="row end">
        <Btn onClick={close}>取消</Btn>
        <button type="submit" className="btn btn-main" disabled={!lines.length}><span>保存</span></button>
      </div>
    </form>
  )
}
