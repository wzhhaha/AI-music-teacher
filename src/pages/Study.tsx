// 学唱页里只和真实歌曲有关的部分：找歌词、对时间、译文版本和讲解。
import { useEffect, useState, type ReactNode } from 'react'
import { native, sourceName } from '../catalog'
import { VENDORS } from '../core/ai'
import { brief, type Found } from '../core/dict'
import type { Version } from '../core/lesson'
import { LANG_NAME, LANG_TAG, timingOf, type Lang, type Track, type Word } from '../data/songs'
import { explain, importLyricsFor, lookup, openLesson, patchLyrics, saveFix, translate, useJob, useStudy, change, viewVersion } from '../lesson'
import { player, segOf, useFollowed, usePlayer } from '../player'
import { useApp, useProviders } from '../store'
import { attempt, Btn, FolderMenu, Heart, Pop, Select, VocalSwitch } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { Icon } from '../ui/Icon'

export type Mode = '' | 'align' | 'tap' | 'edit' // 对时间 / 边听边打时间 / 改译文
const modal = (m: ReturnType<typeof useApp.getState>['modal']) => useApp.getState().set({ modal: m })
export const openLyrics = (track: string, tab: 'search' | 'text' = 'search') => modal({ type: 'lyrics', track, tab })
export const importLyrics = (id: string) => attempt(importLyricsFor(id))

/* ---------- 还没有歌词 ---------- */
export function Listening({ track }: { track: Track }) {
  const song = track.real!
  const study = useStudy((s) => s[track.id])
  const looking = !study || study.state === 'loading' || study.state === 'ready'
  return (
    <div className="listening">
      <Cover track={track} />
      <div className="about">
        <h1 lang={LANG_TAG[track.lang]}>{track.title}</h1>
        <p className="who">{track.artist}</p>
        <dl>
          {song.album && <><dt>专辑</dt><dd>{song.album}</dd></>}
          <dt>来源</dt><dd>{sourceName(track)}</dd>
          {song.license && <><dt>授权</dt><dd>{song.license}</dd></>}
        </dl>
        {track.source !== 'follow' && (
          <div className="row">
            <Heart id={track.id} />
            <FolderMenu id={track.id} />
            <VocalSwitch id={track.id} />
            {song.page && <Btn icon="link" onClick={() => attempt(native?.open(song.page!))}>来源网页</Btn>}
            {track.source === 'preview' && <Btn icon="spark" onClick={() => modal({ type: 'find', track: track.id })}>找完整版</Btn>}
          </div>
        )}
        <section className={'soon panel' + (looking ? ' looking' : '')} aria-live="polite">
          <Icon n="lyrics" />
          {looking ? (
            <div>
              <b>正在找歌词…</b>
              <p>先看歌曲文件里有没有，再到 LRCLIB 歌词库匹配。</p>
              <i className="load" />
              <div className="row late">
                <Btn icon="upload" onClick={() => importLyrics(track.id)}>导入文件</Btn>
                <Btn icon="pencil" onClick={() => openLyrics(track.id, 'text')}>粘贴</Btn>
              </div>
            </div>
          ) : (
            <div>
              <b>{study.state === 'failed' ? '歌词没有取到' : '没有自动找到歌词'}</b>
              <p>{study.state === 'failed' ? study.why : '可以换个歌名再搜，也可以导入歌词文件，或者把歌词粘贴进来。纯音乐没有歌词。'}</p>
              <div className="row">
                {study.state === 'failed' && <Btn icon="repeat" kind="main" onClick={() => void openLesson(track.id)}>再试一次</Btn>}
                <Btn icon="search" kind={study.state === 'failed' ? 'plain' : 'main'} onClick={() => openLyrics(track.id)}>搜索歌词</Btn>
                <Btn icon="upload" onClick={() => importLyrics(track.id)}>导入文件</Btn>
                <Btn icon="pencil" onClick={() => openLyrics(track.id, 'text')}>粘贴</Btn>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

/* ---------- 歌词菜单 ---------- */
export function LyricMenu({ track, setMode }: { track: Track; setMode: (m: Mode) => void }) {
  const lyrics = useStudy((s) => s[track.id]?.data?.lyrics)
  if (!lyrics) return null
  const id = track.id
  const timed = lyrics.lines.every((l) => l.t !== null)
  const shift = (d: number) => attempt(patchLyrics(id, { offset: Math.round((lyrics.offset + d) * 10) / 10 }))
  const item = (icon: Parameters<typeof Icon>[0]['n'], name: string, hint: string, run: () => void) => (
    <button type="button" className="menu-item" onClick={run}>
      <Icon n={icon} />
      <span>{name}<small>{hint}</small></span>
    </button>
  )
  return (
    <Pop width={310} button={(open, toggle) => <Btn icon="lyrics" on={open} onClick={toggle}>歌词</Btn>}>
      {(close) => {
        const then = (f: () => void) => () => (close(), f())
        return (
          <div className="menu">
            <p className="menu-title">{{ lrclib: 'LRCLIB', netease: '网易云音乐', qqmusic: 'QQ 音乐', file: '歌词文件', tag: '歌曲文件', paste: '手动填写' }[lyrics.from]}{lyrics.note && ` · ${lyrics.note}`}</p>
            {timed ? (
              <>
                <div className="shift">
                  <span>整体时间<small>{lyrics.offset ? `${lyrics.offset > 0 ? '推后' : '提前'} ${Math.abs(lyrics.offset).toFixed(1)} 秒` : '没有调整'}</small></span>
                  <button type="button" title="歌词提前 0.5 秒" onClick={() => shift(-0.5)}>−0.5</button>
                  <button type="button" title="歌词提前 0.1 秒" onClick={() => shift(-0.1)}>−0.1</button>
                  <button type="button" title="歌词推后 0.1 秒" onClick={() => shift(0.1)}>+0.1</button>
                  <button type="button" title="歌词推后 0.5 秒" onClick={() => shift(0.5)}>+0.5</button>
                </div>
                {item('target', '听着对时间', '听到哪句开始唱，就点哪句', then(() => setMode('align')))}
              </>
            ) : null}
            {item('clock', timed ? '重新打时间轴' : '边听边打时间轴', '每句开头按一下空格', then(() => setMode('tap')))}
            {item('search', '换一份歌词', '在 LRCLIB 里搜索', then(() => openLyrics(id)))}
            {item('pencil', '修改歌词', '改错字，或者粘贴新的歌词', then(() => openLyrics(id, 'text')))}
            {item('upload', '导入歌词文件', '支持 LRC 和 TXT', then(() => importLyrics(id)))}
            <label className="field-row menu-pick">
              语言
              <Select value={lyrics.lang} options={(['ja', 'ko', 'en', 'yue', 'und'] as Lang[]).map((l) => [l, LANG_NAME[l] || '普通话或其他'] as const)} onChange={(lang) => attempt(patchLyrics(id, { lang, sure: true }))} />
            </label>
          </div>
        )
      }}
    </Pop>
  )
}

/* ---------- 歌词上方的提示条，一次只出现一个 ---------- */
const Strip = ({ icon, text, children }: { icon: Parameters<typeof Icon>[0]['n']; text: ReactNode; children?: ReactNode }) => (
  <div className="strip" role="status">
    <Icon n={icon} />
    <p>{text}</p>
    {children && <div className="row">{children}</div>}
  </div>
)
export function StudyStrip({ track, mode, setMode, cursor, tap, back }: { track: Track; mode: Mode; setMode: (m: Mode) => void; cursor: number; tap: () => void; back: () => void }) {
  const lyrics = useStudy((s) => s[track.id]?.data?.lyrics)
  const id = track.id
  if (!lyrics) return null
  if (mode === 'align')
    return <Strip icon="target" text="播放这首歌，听到哪一句刚开始唱，就点那一句。"><Btn onClick={() => setMode('')}>取消</Btn></Strip>
  if (mode === 'tap')
    return (
      <Strip icon="clock" text={<>每句开始唱的那一刻按<kbd>空格</kbd>。已标 {cursor} / {track.lines.length} 句</>}>
        <Btn icon="undo" disabled={!cursor} onClick={back}>退回一句</Btn>
        <Btn kind="main" onClick={tap}>标记这一句</Btn>
        <Btn onClick={() => setMode('')}>放弃</Btn>
      </Strip>
    )
  if (mode === 'edit') return <Strip icon="pencil" text="直接点译文修改，改完点别处就会保存。"><Btn kind="main" onClick={() => setMode('')}>完成</Btn></Strip>
  if (!lyrics.sure)
    return (
      <Strip icon="lyrics" text="歌词里只有汉字，这首歌唱的是？">
        <Btn kind="main" onClick={() => attempt(patchLyrics(id, { lang: 'yue', sure: true }))}>粤语</Btn>
        <Btn onClick={() => attempt(patchLyrics(id, { lang: 'und', sure: true }))}>普通话</Btn>
      </Strip>
    )
  if (track.sync?.timed) return null
  if (lyrics.lines.some((l) => l.t === null))
    return (
      <Strip icon="clock" text="这份歌词没有时间轴，不会跟着歌走。">
        <Btn kind="main" onClick={() => setMode('tap')}>边听边打时间轴</Btn>
        <Btn onClick={() => openLyrics(id)}>换一份</Btn>
      </Strip>
    )
  return <Strip icon="target" text="试听片段从歌曲中间开始。对一次时间，歌词就能跟着走。"><Btn kind="main" onClick={() => (setMode('align'), void player.play())}>开始对时间</Btn></Strip>
}

/* ---------- 译文版本 ---------- */
const day = (at: number) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
export function VersionMenu({ track, mode, setMode }: { track: Track; mode: Mode; setMode: (m: Mode) => void }) {
  const data = useStudy((s) => s[track.id]?.data)
  const job = useJob()
  const providers = useProviders((s) => s.list)
  const last = useApp((s) => s.assign.translate)
  const [drop, setDrop] = useState(0)
  if (!data?.lyrics || track.lang === 'und') return null
  const { versions, now } = data
  const busy = job.id === track.id
  const run = (by: string, close: () => void) => {
    const { set, assign, say } = useApp.getState()
    set({ assign: { ...assign, translate: by } })
    close()
    attempt(translate(track.id, by).then(() => say('译文已保存，下次打开不用重新翻译。')))
  }
  const row = (v: Version) => (
    <div className="ver" key={v.id}>
      <button type="button" className="menu-item" aria-pressed={v.id === now} onClick={() => attempt(viewVersion(track.id, v.id))}>
        <Icon n={v.kind === 'ai' ? 'spark' : v.kind === 'file' ? 'lyrics' : 'translate'} />
        <span>
          {v.by}
          <small>{[v.model, day(v.at), v.mine?.length && `改过 ${v.mine.length} 句`].filter(Boolean).join(' · ')}</small>
        </span>
        {v.id === now && <Icon n="check" />}
      </button>
      <Btn icon="trash" danger={drop === v.id} label={drop === v.id ? '再点一次，删除这一版' : '删除这一版译文'} onClick={() => (drop === v.id ? (setDrop(0), attempt(change(track.id, native!.dropVersion(track.id, v.id)))) : setDrop(v.id))} />
    </div>
  )
  const source = (id: string, name: string, hint: string, color: string, close: () => void) => (
    <button key={id} type="button" className="menu-item" onClick={() => run(id, close)}>
      <i className="dot" style={{ background: color }} />
      <span>{name}<small>{hint}</small></span>
      {last === id && <small className="end">上次用的</small>}
    </button>
  )
  return (
    <Pop
      width={320}
      button={(open, toggle) => (
        <Btn icon="translate" kind={versions.length ? 'plain' : 'main'} on={open} disabled={busy} onClick={() => (setDrop(0), toggle())}>
          {busy ? `正在翻译 ${job.done} / ${job.total}` : versions.length ? '译文' : '翻译'}
        </Btn>
      )}
    >
      {(close) => (
        <div className="menu versions">
          {versions.length > 0 && (
            <>
              <p className="menu-title">已保存的译文</p>
              {versions.map(row)}
              <button type="button" className="menu-item" onClick={() => (close(), setMode(mode === 'edit' ? '' : 'edit'))}>
                <Icon n="pencil" />
                <span>修改正在看的这一版</span>
              </button>
            </>
          )}
          <p className="menu-title">{versions.length ? '重新翻译，存成新的一版' : '用哪个翻译'}</p>
          {source('free', '免费机器翻译', '不用 Key，每天约 5000 字', '#7a7f8a', close)}
          {providers.map((p) => source(p.id, p.name, `${p.model} · 顺便检查读音`, VENDORS[p.kind].color, close))}
          <button type="button" className="menu-item accent" onClick={() => (close(), modal({ type: 'provider' }))}>
            <Icon n="plus" />
            <span>添加 AI 接口<small>译文更自然，还能检查多音字</small></span>
          </button>
        </div>
      )}
    </Pop>
  )
}

/* ---------- 讲解卡片里的真实歌曲部分 ---------- */
const TYPE: Partial<Record<Lang, [string, string]>> = { ja: ['填假名，按实际发音写', '例如 わたし'], ko: ['填韩文，按实际发音写', '例如 보미'], yue: ['填粤拼，字之间空一格', '例如 nei5 hou2'], en: ['填国际音标', '例如 laɪt'] }
/** 词义：先用 AI 讲解里的，再查离线词典，都没有才用免费翻译。 */
export function useMeaning(track: Track, word: Word) {
  const [got, setGot] = useState<{ t: string; m?: string; found?: Found; bad?: boolean }>({ t: '' })
  const lang = word.l ?? track.lang
  const need = !!track.real && lang !== 'und'
  const known = !!word.m
  useEffect(() => {
    if (!need) return
    let live = true
    setGot({ t: word.t })
    const put = (x: Partial<typeof got>) => live && setGot({ t: word.t, ...x })
    lookup(lang, word)
      .catch((e) => (console.error('查词典失败', e), null))
      .then(async (found) => {
        if (found) return put({ found })
        if (known || !live) return
        const m = await native?.meaning(lang, word.t).catch(() => '')
        put(m ? { m } : { bad: true })
      })
    return () => void (live = false)
  }, [need, lang, word.t, known])
  const found = got.t === word.t ? got.found : undefined
  if (known || !need) return { text: word.m, from: '', found }
  if (found) return { text: brief(found), from: 'dict', found }
  if (got.t !== word.t || (!got.m && !got.bad)) return { text: '正在查…', from: 'wait' }
  return got.m ? { text: got.m, from: 'free' } : { text: '没有查到意思', from: 'bad' }
}
export function WordExtra({ track, word, line }: { track: Track; word: Word; line: number }) {
  const text = useStudy((s) => s[track.id]?.data?.lyrics?.lines[line]?.text)
  const note = useStudy((s) => (text ? s[track.id]?.data?.notes[text] : undefined))
  const providers = useProviders((s) => s.list)
  const chosen = useApp((s) => s.assign.explain)
  const [busy, setBusy] = useState(false)
  const [fixing, setFixing] = useState(false)
  useEffect(() => setFixing(false), [word.t, line])
  if (!text) return null
  const by = providers.find((p) => p.id === chosen) ?? providers[0]
  const lang = word.l ?? track.lang
  const ask = async () => {
    if (!by) return modal({ type: 'provider' })
    setBusy(true)
    try {
      await explain(track.id, line, by.id)
    } catch (e) {
      useApp.getState().say((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {note?.about && <p className="wc-about"><b>整句</b>{note.about}</p>}
      <div className="wc-more">
        {!note && (
          <button type="button" className="ext" disabled={busy} onClick={() => void ask()}>
            <Icon n="spark" />
            {busy ? `${by!.name} 正在讲解…` : by ? 'AI 讲解这一句' : '添加 AI 接口，查看语法讲解'}
          </button>
        )}
        {TYPE[lang] && (
          <button type="button" className="ext" aria-expanded={fixing} onClick={() => setFixing(!fixing)}>
            <Icon n="pencil" />
            {word.fix === 'ai' ? '读音由 AI 改过' : word.fix ? '读音是你改的' : '读音不对？'}
          </button>
        )}
      </div>
      {fixing && (
        <form className="fix" onSubmit={(e) => (e.preventDefault(), setFixing(false), attempt(saveFix(track.id, text, word.t, String(new FormData(e.currentTarget).get('r')).trim())))}>
          <label className="field">
            “{word.t}”的正确读音
            <input className="input" name="r" defaultValue={word.k ?? word.r} placeholder={TYPE[lang]![1]} lang={LANG_TAG[lang]} spellCheck={false} autoFocus required />
            <small>{TYPE[lang]![0]}。同样的句子会一起改，重新翻译也不会覆盖。</small>
          </label>
          <div className="row end">
            {word.fix && <Btn onClick={() => (setFixing(false), attempt(saveFix(track.id, text, word.t, '')))}>恢复自动注音</Btn>}
            <button type="submit" className="btn btn-main"><span>保存</span></button>
          </div>
        </form>
      )}
    </>
  )
}
/** 听这个词的原唱。时间没对好、不在试听范围里或正在跟随时不显示。 */
export function useClip(track: Track, line: number, index: number) {
  const dur = usePlayer((s) => s.dur)
  const following = !!useFollowed()
  const seg = timingOf(track).lines[line]
  const w = seg?.words[index]
  if (!w || following || !Number.isFinite(seg.start) || seg.end <= 0 || (track.real && dur && seg.start >= dur)) return null
  const exact = !track.real || Boolean(track.sync?.times[line]?.marks?.length)
  // 无逐字时间轴时，词的位置是按音节估算的，前后留出缓冲避免切掉词头或词尾
  const lead = exact ? 0.08 : 0.35
  const tail = exact ? 0.12 : 0.25
  const from = Math.max(0, Math.max(seg.start - 0.1, w.s - lead))
  const to = Math.min(seg.end, Math.max(w.e, w.s + 0.3) + tail)
  return () => segOf(line) && void player.clip(from, to, 0.5)
}
