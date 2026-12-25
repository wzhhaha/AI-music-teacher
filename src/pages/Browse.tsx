import { useEffect, useState } from 'react'
import { has, native, phone, trackById, useCatalog } from '../catalog'
import { brief } from '../core/dict'
import { HARD, LANG_NAME, LANG_TAG, TRACKS, type Lang } from '../data/songs'
import { lookup, openLesson } from '../lesson'
import { go, inLibrary, player, useApp, usePlayer, useRoute, type Slip } from '../store'
import { speak, textOfLine } from '../speech'
import { Btn, HearSound, Heart, MoreMenu, Seg, TrackRow } from '../ui/bits'
import { Cover } from '../ui/Cover'
import { PhoneImport } from '../ui/Dialogs'
import { Icon } from '../ui/Icon'
import { CarryAll } from '../ui/Sync'
import { Online } from './Discover'
import { Reading } from './Learn'

export function LineDots({ id }: { id: string }) {
  const track = trackById(id)
  const learned = useApp((s) => s.learned[id]) ?? []
  return (
    <ol className="dots" aria-label={`已学会 ${learned.length} 句，共 ${track.lines.length} 句`}>
      {track.lines.map((_, i) => (
        <li key={i} className={learned.includes(i) ? 'done' : ''} />
      ))}
    </ol>
  )
}

export const Discover = () => (native ? <Online /> : <Samples />)

/** 浏览器里看样稿时的发现页，只有示例歌曲。 */
function Samples() {
  const query = useApp((s) => s.query)
  const learned = useApp((s) => s.learned)
  const due = useApp((s) => s.vocab.filter((v) => v.level < 3).length)
  const current = trackById(usePlayer((s) => s.trackId))
  const [lang, setLang] = useState<'all' | Lang>('all')
  const q = query.trim().toLowerCase()
  const hits = TRACKS.filter(
    (t) => (lang === 'all' || t.lang === lang) && (!q || [t.title, t.zh, t.artist, ...t.lines.flatMap((l) => [l.zh, l.words.map((w) => w?.t ?? '').join('')])].some((x) => x.toLowerCase().includes(q))),
  )
  const study = current.lines.length ? current : TRACKS[0]
  return (
    <div className="page">
      {!q && (
        <section className="resume">
          <button type="button" className="resume-main panel" onClick={() => (current.id === study.id || void player.load(study.id), go('learn'))}>
            <Cover track={study} />
            <div>
              <small>接着学</small>
              <h1 lang={LANG_TAG[study.lang]}>{study.title}</h1>
              <p>{study.zh} · {study.artist}</p>
              <LineDots id={study.id} />
              <span className="resume-go">
                <Icon n="play" fill /> 已学会 {learned[study.id]?.length ?? 0} / {study.lines.length} 句
              </span>
            </div>
          </button>
          <button type="button" className="resume-vocab panel" onClick={() => go('vocab')}>
            <Icon n="cards" />
            <b>{due}</b>
            <span>个词等你复习</span>
          </button>
        </section>
      )}
      <header className="page-head">
        <h2>{q ? `“${query.trim()}”的搜索结果` : '开放音源里的歌'}</h2>
        <Seg label="按语言筛选" value={lang} onChange={setLang} options={[['all', '全部'], ['ja', '日语'], ['ko', '韩语'], ['en', '英语'], ['yue', '粤语']]} />
      </header>
      {!q && (
        <ul className="covers">
          {hits.filter((t) => t.source !== 'preview').map((t) => (
            <li key={t.id}>
              <button type="button" className="cover-btn" aria-label={`播放 ${t.title}`} onClick={() => (void player.play(t.id, 0), go('learn'))}>
                <Cover track={t} />
                <span className="track-ov"><Icon n="play" fill /></span>
              </button>
              <Heart id={t.id} />
              <b lang={LANG_TAG[t.lang]}>{t.title}</b>
              <small>{t.zh} · {LANG_NAME[t.lang]}</small>
            </li>
          ))}
        </ul>
      )}
      {!q && <header className="page-head"><h2>全部结果</h2><p>只能试听的歌，可以让 AI 去找授权的完整版</p></header>}
      {hits.length ? (
        <ul className="tracks panel">{hits.map((t) => <TrackRow key={t.id} id={t.id} />)}</ul>
      ) : (
        <div className="empty">
          <Icon n="search" />
          <h2>示例曲库里没有这首歌</h2>
          <p>样稿只有 8 首示例歌曲，正式版会搜索 Internet Archive、Audius 和 iTunes 试听。</p>
          <Btn icon="x" onClick={() => useApp.getState().set({ query: '' })}>清空搜索</Btn>
        </div>
      )}
    </div>
  )
}

type Tab = 'all' | 'liked' | 'down' | 'local'
export function Library() {
  const arg = useRoute((s) => s.arg)
  const { liked, downloaded, folders } = useApp()
  const { set, rename } = useApp.getState()
  const [editing, setEditing] = useState(false)
  const folder = folders.find((f) => f.id === arg)
  const tab: Tab = (['liked', 'down', 'local'] as Tab[]).find((t) => t === arg) ?? 'all'
  const { library, songs } = useCatalog()
  const mine = native ? library.filter((id) => inLibrary(id, { liked, folders })) : TRACKS.filter((t) => t.source !== 'preview').map((t) => t.id)
  const ids = folder
    ? folder.tracks
    : {
        all: mine,
        liked,
        down: native ? mine.filter((id) => songs[id]?.source !== 'import' && songs[id]?.have?.length) : downloaded,
        local: mine.filter((id) => trackById(id).source === 'import'),
      }[tab]
  const list = ids.map(trackById)
  const EMPTY: Record<Tab | 'folder', [string, string]> = {
    all: ['音乐库还是空的', phone ? '扫描手机里的歌，或者在网上搜一首，点爱心或下载，就会出现在这里。' : '导入电脑里的歌，或者在网上搜一首，点爱心或下载，就会出现在这里。'],
    liked: ['还没有喜欢的歌', '听到喜欢的歌，点一下爱心，就会出现在这里。'],
    down: ['还没有下载过歌', '搜索结果里有下载按钮的歌，都是作者允许下载的。'],
    local: ['还没有导入过歌', phone ? '可以扫描整个手机，也可以只选几首或一个文件夹。' : '把音乐文件拖进窗口就能导入，也可以在设置里添加自动扫描的文件夹。'],
    folder: ['这里还是空的', '在任意一首歌上点文件夹图标，就能收藏进来。'],
  }
  const [emptyTitle, emptyText] = EMPTY[folder ? 'folder' : tab]
  return (
    <div className="page">
      {folder ? (
        <header className="folder-head">
          <div className="collage">{(list.length ? list : [TRACKS[7]]).slice(0, 4).map((t) => <Cover key={t.id} track={t} small />)}</div>
          <div>
            <small>收藏夹 · {list.length} 首</small>
            {editing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const name = String(new FormData(e.currentTarget).get('name')).trim()
                  if (name) rename(folder.id, name)
                  setEditing(false)
                }}
              >
                <input className="input" name="name" aria-label="收藏夹名称" defaultValue={folder.name} maxLength={24} autoFocus />
                <Btn icon="check" label="保存名称" onClick={(e) => e.currentTarget.form?.requestSubmit()} />
              </form>
            ) : (
              <h1>{folder.name}</h1>
            )}
            <div className="row">
              <Btn icon="play" fill kind="main" disabled={!list.length} onClick={() => void player.play(ids[0], 0, ids)}>播放</Btn>
              <CarryAll ids={ids} />
              <Btn icon="pencil" onClick={() => setEditing(!editing)}>改名</Btn>
              <Btn icon="trash" onClick={() => set({ modal: { type: 'delete', folder: folder.id } })}>删除</Btn>
            </div>
          </div>
        </header>
      ) : (
        <>
          <header className="page-head">
            <h1>音乐库</h1>
            <Btn icon="upload" kind="main" onClick={() => set({ modal: { type: 'import' } })}>导入音乐</Btn>
          </header>
          <ul className="folders">
            <li>
              <button type="button" className="folder-card liked panel" onClick={() => go('library/liked')}>
                <span className="folder-art"><Icon n="heart" fill /></span>
                <b>我喜欢的</b>
                <small>{liked.length} 首</small>
              </button>
            </li>
            {folders.map((f) => (
              <li key={f.id}>
                <button type="button" className="folder-card panel" onClick={() => go('library/' + f.id)}>
                  <span className="folder-art">{f.tracks.length ? f.tracks.slice(0, 3).map((t) => <Cover key={t} track={trackById(t)} small />) : <Icon n="folder" />}</span>
                  <b>{f.name}</b>
                  <small>{f.tracks.length} 首</small>
                </button>
              </li>
            ))}
            <li>
              <button type="button" className="folder-card new" onClick={() => set({ modal: { type: 'folder' } })}>
                <span className="folder-art"><Icon n="plus" /></span>
                <b>新建收藏夹</b>
                <small>按心情或语言整理</small>
              </button>
            </li>
          </ul>
          <div className="row spread">
            <Seg label="音乐库分类" value={tab} onChange={(v) => go(v === 'all' ? 'library' : 'library/' + v)} options={[['all', '全部'], ['liked', '喜欢'], ['down', '已下载'], ['local', '本地导入']]} />
            {ids.length > 0 && <div className="row">{tab === 'liked' && <CarryAll ids={ids} />}<Btn icon="play" fill onClick={() => void player.play(ids[0], 0, ids)}>播放全部 {ids.length} 首</Btn></div>}
          </div>
        </>
      )}
      {list.length ? (
        <ul className="tracks panel">
          {list.map((t) => (
            <TrackRow
              key={t.id}
              id={t.id}
              list={ids}
              extra={folder ? <Btn icon="x" label="移出收藏夹" onClick={() => useApp.getState().toggleIn(folder.id, t.id)} /> : !phone && t.real && <MoreMenu song={t.real} />}
            />
          ))}
        </ul>
      ) : (
        <div className="empty">
          <Icon n={tab === 'liked' ? 'heart' : 'folder'} />
          <h2>{emptyTitle}</h2>
          <p>{emptyText}</p>
          {phone && (tab === 'local' || tab === 'all') && !folder ? (
            <PhoneImport />
          ) : tab === 'local' ? (
            <Btn icon="upload" kind="main" onClick={() => set({ modal: { type: 'import' } })}>导入音乐</Btn>
          ) : (
            <Btn icon="compass" kind="main" onClick={() => go('discover')}>去发现</Btn>
          )}
        </div>
      )}
    </div>
  )
}

const LEVEL = ['新词', '学过一次', '快记住了', '已记住']
export function VocabPage() {
  const vocab = useApp((s) => s.vocab)
  const [open, setOpen] = useState(false)
  const [skip, setSkip] = useState(0)
  const due = vocab.filter((v) => v.level < 3)
  const card = due.length ? due[skip % due.length] : null
  // 以前没查到意思的词，用离线词典补上
  useEffect(() => {
    for (const v of vocab.filter((x) => !x.m && x.lang !== 'und'))
      void lookup(v.lang, { t: v.t, r: v.r, m: '' }).then((found) => {
        if (found) useApp.setState((s) => ({ vocab: s.vocab.map((x) => (x.key === v.key && !x.m ? { ...x, m: brief(found) } : x)) }))
      }, () => {})
  }, [vocab.length])
  const grade = (d: number) => {
    const { set } = useApp.getState()
    set({ vocab: vocab.map((v) => (v.key === card!.key ? { ...v, level: Math.max(0, Math.min(3, d < 0 ? 0 : v.level + d)) } : v)) })
    setOpen(false)
    setSkip(skip + (d > 0 && card!.level + d >= 3 ? 0 : 1))
  }
  return (
    <div className="page vocab">
      <header className="page-head"><h1>生词本</h1><p>{vocab.length} 个词，{due.length} 个待复习</p></header>
      {card ? (
        <section className="review">
          <button type="button" className={'flash panel' + (open ? ' open' : '')} aria-label={open ? '收起答案' : '翻开答案'} onClick={() => setOpen(!open)}>
            <small>{LANG_NAME[card.lang]} · {LEVEL[card.level]}</small>
            <span className="flash-r">{open ? <Reading text={card.r} lang={card.lang} /> : '…'}</span>
            <b lang={LANG_TAG[card.lang]}>{card.t}</b>
            <span className="flash-m">{open ? card.m || '还没有意思，点歌词里的这个词可以查' : '点一下看读音和意思'}</span>
          </button>
          <div className="row grade">
            <Btn onClick={() => grade(-1)}>忘了</Btn>
            <Btn onClick={() => grade(1)}>有点模糊</Btn>
            <Btn kind="main" onClick={() => grade(2)}>记得</Btn>
            <Btn icon="ear" label="听慢读" onClick={() => void speak(card.t, card.lang)} />
          </div>
        </section>
      ) : (
        <div className="empty">
          <Icon n="cards" />
          <h2>{vocab.length ? '今天都复习完了' : '生词本还是空的'}</h2>
          <p>学唱时点歌词里的词，就能收进来。</p>
          <Btn icon="lyrics" kind="main" onClick={() => (trackById(usePlayer.getState().trackId).lines.length || void player.load('ja1'), go('learn'))}>去学唱</Btn>
        </div>
      )}
      {vocab.length > 0 && (
        <ul className="words-list panel">
          {vocab.map((v) => (
            <li key={v.key}>
              <b lang={LANG_TAG[v.lang]}>{v.t}</b>
              <span className="wl-r"><Reading text={v.r} lang={v.lang} /></span>
              <span className="wl-m">{v.m || '还没有意思'}</span>
              {has(v.trackId) ? <button type="button" className="link" onClick={() => (void player.load(v.trackId), go('learn'))}>《{trackById(v.trackId).title}》</button> : <small>歌已经移除</small>}
              <span className={'tag lv' + v.level}>{LEVEL[v.level]}</span>
              <Btn icon="trash" label="移出生词本" onClick={() => useApp.getState().saveWord(v)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const OFTEN: [string, Slip][] = [['tsu', 5, 'ja1', 4], ['eo', 4, 'ko1', 2], ['th', 3, 'en1', 2], ['ng', 2, 'yue1', 2]].map(([h, n, id, line]) => [h as string, { n: n as number, id: id as string, text: textOfLine(id as string, line as number) }])
export function ProgressPage() {
  const { learned, takes, often } = useApp()
  const ids = [...new Set([...Object.keys(learned).filter((id) => learned[id].length), ...Object.keys(takes)])]
  const mine = ids.filter((id) => has(id) && trackById(id).real)
  useCatalog((s) => s.sheets) // 歌词读出来后刷新总句数
  useEffect(() => mine.slice(0, 30).forEach((id) => void openLesson(id)), [])
  const total = Object.values(learned).reduce((a, b) => a + b.length, 0)
  const scores = Object.values(takes).flatMap((t) => Object.values(t))
  const slips = (native ? Object.entries(often) : OFTEN).filter(([h]) => HARD[h]).sort((a, b) => b[1].n - a[1].n).slice(0, 8)
  const lineOf = (id: string, text: string) => trackById(id).lines.findIndex((_, i) => (trackById(id).sync?.times[i]?.text ?? textOfLine(id, i)) === text)
  return (
    <div className="page">
      <header className="page-head"><h1>学习进度</h1><p>一共学会 {total} 句{scores.length > 0 && `，跟唱练过 ${scores.reduce((a, s) => a + s.n, 0)} 次`}</p></header>
      <ul className="prog panel">
        {[...mine.map(trackById), ...TRACKS.filter((t) => t.lines.length)].map((t) => {
          const list = Object.values(takes[t.id] ?? {})
          return (
            <li key={t.id}>
              <Cover track={t} />
              <div>
                <b lang={LANG_TAG[t.lang]}>{t.title}</b>
                <small>{t.real ? t.artist : t.zh}{LANG_NAME[t.lang] && ` · ${LANG_NAME[t.lang]}`}{list.length > 0 && ` · 跟唱平均 ${Math.round(list.reduce((a, s) => a + s.best, 0) / list.length)} 分（${list.length} 句）`}</small>
              </div>
              <LineDots id={t.id} />
              <span className="prog-n">{learned[t.id]?.length ?? 0} / {t.lines.length || '…'}</span>
              <Btn icon="right" label={`继续学《${t.title}》`} onClick={() => (void player.load(t.id), go('learn'))} />
            </li>
          )
        })}
      </ul>
      {slips.length > 0 && (
        <>
          <header className="page-head"><h2>常错的音</h2><p>{native ? '来自跟唱的比对结果' : '示例数据'}</p></header>
          <ul className="often">
            {slips.map(([h, { n, id, text }]) => (
              <li key={h} className="panel">
                <b>{HARD[h].s}</b><code>{HARD[h].ipa}</code><HearSound h={h} />
                <p>{HARD[h].tip}</p>
                <footer>
                  <small>错过 {n} 次</small>
                  {has(id) && <Btn icon="mic" onClick={() => void Promise.all([player.load(id), openLesson(id)]).then(() => go('practice/' + Math.max(0, lineOf(id, text))))}>练这一句</Btn>}
                </footer>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
