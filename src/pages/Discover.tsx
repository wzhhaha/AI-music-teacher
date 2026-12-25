// 电脑版的发现页：搜索三个公开音源和自己的音乐库。
import { useEffect, useState } from 'react'
import { byline, native, phone, remember, trackById, useCatalog, useTrack } from '../catalog'
import { score, tokens, type Song } from '../core/song'
import type { OnlineSource } from '../core/sources'
import { LANG_NAME, LANG_TAG, TRACKS } from '../data/songs'
import { startFollow } from '../player'
import { go, inLibrary, player, runImport, useApp, usePlayer } from '../store'
import { Btn, Heart, Seg, TrackRow } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { Icon } from '../ui/Icon'
import { PhoneImport } from '../ui/Dialogs'
import { LineDots } from './Browse'

interface Result {
  ids: string[]
  busy: boolean
  err: string
}
const kept = new Map<string, string[]>() // 搜过的结果留着，来回切换时不用重搜

function useLoad(key: string, load: () => Promise<Song[]>, wait: number): Result & { retry: () => void } {
  const [state, setState] = useState<Result & { key: string }>({ key: '', ids: [], busy: true, err: '' })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (kept.has(key)) return
    let live = true
    const t = setTimeout(async () => {
      try {
        const list = await load()
        remember(list)
        kept.set(key, list.map((s) => s.id))
        if (live) setState({ key, ids: kept.get(key)!, busy: false, err: '' })
      } catch (e) {
        if (live) setState({ key, ids: [], busy: false, err: (e as Error).message })
      }
    }, wait)
    return () => ((live = false), clearTimeout(t))
  }, [key, round])
  const retry = () => (setState({ key: '', ids: [], busy: true, err: '' }), setRound(round + 1))
  const ids = kept.get(key)
  if (ids) return { ids, busy: false, err: '', retry }
  return state.key === key ? { ...state, retry } : { ids: [], busy: true, err: '', retry }
}

const Waiting = ({ rows }: { rows: number }) => (
  <ul className="tracks panel" aria-hidden="true">
    {Array.from({ length: rows }, (_, i) => (
      <li key={i} className="track ghost"><i className="cover" /><span><i /><i /></span></li>
    ))}
  </ul>
)

function Section({ title, hint, res, few }: { title: string; hint: string; res: Result & { retry?: () => void }; few: number }) {
  const [all, setAll] = useState(false)
  const rows = all ? res.ids : res.ids.slice(0, few)
  return (
    <section className="result" aria-busy={res.busy}>
      <header className="page-head"><h2>{title}</h2><p>{hint}</p></header>
      {res.busy ? (
        <Waiting rows={3} />
      ) : res.err ? (
        <div className="notice row spread"><span>{res.err}</span><Btn icon="repeat" onClick={res.retry}>重试</Btn></div>
      ) : res.ids.length ? (
        <>
          <ul className="tracks panel">{rows.map((id) => <TrackRow key={id} id={id} list={res.ids} />)}</ul>
          {res.ids.length > few && <Btn kind="ghost" icon={all ? undefined : 'down'} onClick={() => setAll(!all)}>{all ? '收起' : `展开全部 ${res.ids.length} 首`}</Btn>}
        </>
      ) : (
        <p className="notice">这里没有找到。</p>
      )}
    </section>
  )
}

type From = 'all' | 'mine' | OnlineSource
function Search({ q }: { q: string }) {
  const [from, setFrom] = useState<From>('all')
  const library = useCatalog((s) => s.library)
  const { liked, folders } = useApp()
  const words = tokens(q)
  const mine = library
    .filter((id) => inLibrary(id, { liked, folders }))
    .map((id) => ({ id, n: score(words, trackById(id).title, trackById(id).artist, trackById(id).real?.album) }))
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.id)
  const archive = useLoad('archive ' + q, () => native!.search(q, 'archive'), 500)
  const audius = useLoad('audius ' + q, () => native!.search(q, 'audius'), 500)
  const preview = useLoad('preview ' + q, () => native!.search(q, 'preview'), 500)
  const few = from === 'all' ? 5 : 100
  const show = (x: From) => from === 'all' || from === x
  return (
    <div className="page">
      <header className="page-head">
        <h1 className="q-title">{q}</h1>
        <Seg label="按来源筛选" value={from} onChange={setFrom} options={[['all', '全部'], ['mine', '我的音乐库'], ['preview', '30 秒试听'], ['archive', 'Internet Archive'], ['audius', 'Audius']]} />
      </header>
      {(from === 'mine' || (from === 'all' && mine.length > 0)) && <Section key={'m' + from} title="我的音乐库" hint="" res={{ ids: mine, busy: false, err: '' }} few={few} />}
      {show('preview') && <Section key={'p' + from} title="30 秒试听" hint="流行歌大多在这里，完整版可以点“找完整版”" res={preview} few={few} />}
      {show('archive') && <Section key={'i' + from} title="Internet Archive" hint="知识共享授权的歌，都能下载" res={archive} few={few} />}
      {show('audius') && <Section key={'a' + from} title="Audius" hint="独立音乐人发布，部分能下载" res={audius} few={few} />}
    </div>
  )
}

function CoverWall({ ids }: { ids: string[] }) {
  return (
    <ul className="covers">
      {ids.map((id) => <CoverCard key={id} id={id} list={ids} />)}
    </ul>
  )
}
function CoverCard({ id, list }: { id: string; list: string[] }) {
  const t = useTrack(id)
  const playing = usePlayer((s) => s.trackId === id && s.playing)
  const active = usePlayer((s) => s.trackId === id)
  return (
    <li className={active ? 'active' : ''}>
      <button type="button" className="cover-btn" aria-label={`${playing ? '暂停' : '播放'} ${t.title}`} onClick={() => (active ? player.toggle() : void player.play(id, 0, list), t.lines.length && go('learn'))}>
        <Cover track={t} />
        <span className="track-ov"><Icon n={playing ? 'pause' : 'play'} fill /></span>
      </button>
      <Heart id={id} />
      <b lang={LANG_TAG[t.lang]}>{t.title}</b>
      <small>{t.real ? t.artist : `${t.zh} · ${LANG_NAME[t.lang]}`}</small>
    </li>
  )
}

const SAMPLES = TRACKS.filter((t) => t.lines.length).map((t) => t.id)
function Home() {
  const track = useTrack(usePlayer((s) => s.trackId))
  const playing = usePlayer((s) => s.playing)
  const { liked, folders, learned, vocab, set } = useApp()
  const due = vocab.filter((v) => v.level < 3).length
  const empty = !useCatalog((s) => s.library).some((id) => inLibrary(id, { liked, folders }))
  const hot = useLoad('trending', () => native!.trending(), 0)
  return (
    <div className="page">
      <section className="resume">
        <button type="button" className="resume-main panel" onClick={() => (track.real ? player.toggle() : go('learn'))}>
          <Cover track={track} />
          <div>
            <small>{track.source === 'follow' ? '正在跟随播放' : track.real ? (playing ? '正在播放' : '接着听') : '示例歌曲，体验学唱'}</small>
            <h1 lang={LANG_TAG[track.lang]}>{track.title}</h1>
            <p>{byline(track)}</p>
            {track.lines.length > 0 && <LineDots id={track.id} />}
            <span className="resume-go">
              <Icon n={playing && track.real ? 'pause' : 'play'} fill />
              {track.real ? (playing ? '暂停' : '播放') : `已学会 ${learned[track.id]?.length ?? 0} / ${track.lines.length} 句`}
            </span>
          </div>
        </button>
        <button type="button" className="resume-vocab panel" onClick={() => go('vocab')}>
          <Icon n="cards" />
          <b>{due}</b>
          <span>个词等你复习</span>
        </button>
      </section>
      {empty && (
        <section className="starter panel">
          <div>
            <h2>先把你的歌放进来</h2>
            <p>三种办法，随时都能再加。也可以直接在上面搜歌名。</p>
          </div>
          {phone ? <PhoneImport /> : <div className="row">
            <Btn icon="upload" kind="main" onClick={() => set({ modal: { type: 'import' } })}>导入音乐文件</Btn>
            <Btn icon="folder" onClick={() => void runImport(() => native!.addDir())}>添加自动扫描的文件夹</Btn>
            <Btn icon="link" onClick={() => (startFollow(), go('learn'))}>跟随网易云等播放器</Btn>
          </div>}
        </section>
      )}
      <header className="page-head"><h2>示例歌曲</h2><p>歌词、注音和翻译都已做好，可以先体验学唱</p></header>
      <CoverWall ids={SAMPLES} />
      <header className="page-head"><h2>Audius 热门</h2><p>独立音乐人发布的歌，可以整首听</p></header>
      {hot.busy ? (
        <ul className="covers" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <li key={i} className="ghost"><i className="cover" /><i /><i /></li>)}</ul>
      ) : hot.err ? (
        <div className="notice row spread"><span>{hot.err}</span><Btn icon="repeat" onClick={hot.retry}>重试</Btn></div>
      ) : (
        <CoverWall ids={hot.ids} />
      )}
    </div>
  )
}

export function Online() {
  const q = useApp((s) => s.query).trim()
  return q ? <Search q={q} /> : <Home />
}
