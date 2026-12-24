// 导入音乐、AI 找歌、AI 接口和移除歌曲的对话框。
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { byline, native, remember, trackById } from '../catalog'
import { VENDORS, type Kind, type ModelList, type Provider, type Vendor } from '../core/ai'
import type { ImportItem } from '../core/api'
import type { FindKind, FindResult } from '../core/find'
import type { Song } from '../core/song'
import { LANG_TAG } from '../data/songs'
import { startFollow, stopFollow } from '../player'
import { go, runImport, useApp, useProviders } from '../store'
import { attempt, Btn, Dialog, Switch, TrackRow } from './bits'
import { Cover } from './Cover'
import { Icon, type IconName } from './Icon'

const close = () => useApp.getState().set({ modal: null })
/** 在浏览器里看样稿时，这些功能用不了。 */
const OnlyDesktop = ({ title }: { title: string }) => (
  <Dialog title={title}>
    <p className="dialog-text">这个功能要在电脑版里用。</p>
    <div className="row end"><Btn kind="main" onClick={close}>知道了</Btn></div>
  </Dialog>
)

/* ---------- 导入 ---------- */
export function ImportDialog() {
  const items = useApp((s) => s.imports)
  const busy = useApp((s) => s.importing)
  useEffect(() => () => useApp.getState().set({ imports: null }), [])
  if (!native) return <OnlyDesktop title="导入音乐" />
  const of = (state: ImportItem['state']) => (items ?? []).filter((x) => x.state === state)
  const [added, known, locked, bad] = [of('added'), of('known'), of('locked'), of('bad')]
  // 先开始跟随，再让原来的客户端放这首歌
  const listen = async (x: ImportItem) => {
    startFollow()
    try {
      await native!.openLocked(x.path!)
      close()
      go('learn')
    } catch (e) {
      stopFollow()
      useApp.getState().say((e as Error).message)
    }
  }
  const search = (x: ImportItem) => (useApp.getState().set({ query: [x.title, x.artist].filter(Boolean).join(' '), modal: null }), go('discover'))
  return (
    <Dialog title="导入音乐" wide>
      {busy ? (
        <div className="drop" role="status">
          <Icon n="upload" />
          <b>正在读取音乐文件{busy.total > 0 && ` ${busy.done} / ${busy.total}`}</b>
          <progress className="line-progress" value={busy.total ? busy.done : undefined} max={busy.total || 1} />
        </div>
      ) : (
        <div className="drop">
          <Icon n="upload" />
          <b>把音乐文件或文件夹拖进来</b>
          <small>支持 MP3、FLAC、WAV、M4A、AAC、OGG、OPUS。文件留在原处，不会复制。</small>
          <div className="row">
            <Btn icon="lyrics" kind="main" onClick={() => void runImport(() => native!.pick('files'))}>选择文件</Btn>
            <Btn icon="folder" onClick={() => void runImport(() => native!.pick('folder'))}>选择文件夹</Btn>
          </div>
        </div>
      )}
      {items && !busy && (
        <>
          <p className="import-sum" role="status">
            {added.length > 0 && <span className="tag good">新加入 {added.length} 首</span>}
            {known.length > 0 && <span className="tag">已经在库里 {known.length} 首</span>}
            {locked.length > 0 && <span className="tag warn">加密文件 {locked.length} 个</span>}
            {bad.length > 0 && <span className="tag warn">不能导入 {bad.length} 个</span>}
          </p>
          <ul className="find imports">
            {locked.length > 0 && (
              <li className="warn">
                <Icon n="key" />
                <div>
                  <b>{[...new Set(locked.map((x) => x.note))].join('、')}的加密文件，这里不能播放</b>
                  <p>点“打开”会用电脑上的默认程序播放，这边跟着同步。也可以导入同一首歌的 MP3 或 FLAC，或者搜一搜有没有授权的版本。</p>
                  <div className="row"><Btn icon="link" onClick={() => (close(), startFollow(), go('learn'))}>跟随播放</Btn></div>
                </div>
              </li>
            )}
            {locked.slice(0, 60).map((x) => (
              <li key={x.name} className="slim"><Icon n="key" /><div><b>{x.title}</b><p>{x.artist || x.name}</p></div><Btn icon="play" fill onClick={() => void listen(x)}>打开</Btn><Btn icon="search" onClick={() => search(x)}>搜这首歌</Btn></li>
            ))}
            {bad.slice(0, 60).map((x) => <li key={x.name} className="warn slim"><Icon n="x" /><div><b>{x.name}</b><p>{x.note}</p></div></li>)}
            {added.slice(0, 60).map((x) => <li key={x.name} className="slim"><Icon n="check" /><div><b>{x.song!.title}</b><p>{x.song!.artist} · {x.song!.qualities[0]?.note}{x.note && `。${x.note}`}</p></div></li>)}
          </ul>
          {added.length > 0 && <div className="row end"><Btn kind="main" icon="library" onClick={() => (close(), go('library/local'))}>去音乐库看看</Btn></div>}
        </>
      )}
    </Dialog>
  )
}

/* ---------- 找完整版 ---------- */
const KINDS: [FindKind, IconName, string, string][] = [
  ['free', 'download', '授权的免费下载', '打开网页'],
  ['buy', 'link', '正版付费下载', '打开商店'],
  ['cover', 'mic', '授权的翻唱或伴奏', '打开'],
  ['stream', 'headphones', '只能在线听', '打开'],
]
export function FindDialog({ id }: { id: string }) {
  const song = trackById(id)
  const providers = useProviders((s) => s.list).filter((p) => VENDORS[p.kind].search)
  const assigned = useApp((s) => s.assign.find)
  const using = providers.find((p) => p.id === assigned) ?? providers[0]
  const [direct, setDirect] = useState<Song[] | string | null>(null)
  const [found, setFound] = useState<(FindResult & { songs: Song[] }) | string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    native?.findDirect(id).then((l) => live && (remember(l), setDirect(l)), (e: Error) => live && setDirect(e.message))
    return () => void (live = false)
  }, [id])
  if (!native) return <OnlyDesktop title="找完整版" />
  const start = async () => {
    setBusy(true)
    setFound(null)
    try {
      const r = await native!.findAi(id, using.id)
      remember(r.songs)
      setFound(r)
    } catch (e) {
      setFound((e as Error).message)
    }
    setBusy(false)
  }
  const songs = [...(Array.isArray(direct) ? direct : []), ...(found && typeof found === 'object' ? found.songs : [])].filter((s, i, a) => a.findIndex((x) => x.id === s.id) === i)
  return (
    <Dialog title="找完整版" wide>
      <div className="find-head"><Cover track={song} small /><div><b lang={LANG_TAG[song.lang]}>{song.title}</b><small>{byline(song)}</small></div></div>
      <h3 className="sub">可以直接播放的同名歌曲</h3>
      {direct === null ? (
        <p className="searching slim" role="status"><Icon n="search" />正在查 Internet Archive 和 Audius…</p>
      ) : songs.length ? (
        <ul className="tracks flat">{songs.map((s) => <TrackRow key={s.id} id={s.id} />)}</ul>
      ) : (
        <p className="dialog-text">{typeof direct === 'string' ? direct : '这两个网站上没有同名的歌。流行歌一般要去正版商店买，可以让 AI 帮你找。'}</p>
      )}
      {songs.length > 0 && <p className="dialog-text">同名不一定是原唱，先听一下再下载。</p>}

      <h3 className="sub">AI 联网查找</h3>
      {busy ? (
        <p className="searching slim" role="status"><Icon n="spark" />{using?.name}正在联网查找，可能要等一两分钟…</p>
      ) : !using ? (
        <div className="row spread">
          <p className="dialog-text">还没有支持联网搜索的 AI 接口。</p>
          <Btn icon="plus" onClick={() => useApp.getState().set({ modal: { type: 'provider' } })}>添加接口</Btn>
        </div>
      ) : (
        <div className="row spread">
          <p className="dialog-text">查正版商店、授权下载和官方收听页面。会用掉一点 {using.name} 的额度。</p>
          <Btn icon="spark" kind={found ? 'plain' : 'main'} onClick={() => void start()}>{found ? '再找一次' : '开始找'}</Btn>
        </div>
      )}
      {typeof found === 'string' && <p className="notice bad" role="alert">{found}</p>}
      {found && typeof found === 'object' && (
        <>
          <ul className="find">
            {KINDS.map(([kind, icon, name, act]) => {
              const hits = found.hits.filter((h) => h.kind === kind)
              if (!hits.length) return <li key={kind} className="none slim"><Icon n={icon} /><div><small>{name}</small><p>没有找到</p></div></li>
              return hits.map((h, i) => (
                <li key={h.url}>
                  <Icon n={icon} />
                  <div>{i === 0 && <small>{name}</small>}<b>{h.site} · {h.title}</b><p>{h.note}</p></div>
                  <Btn onClick={() => attempt(native!.open(h.url))}>{act}</Btn>
                </li>
              ))
            })}
          </ul>
          <p className="dialog-text">
            {found.hidden > 0 && `另有 ${found.hidden} 个网站不在可信名单里，没有列出。`}
            {found.dead > 0 && `${found.dead} 个网页打不开，已去掉。`}
            买好的歌放进扫描文件夹，会自动加入音乐库。
          </p>
        </>
      )}
    </Dialog>
  )
}

/* ---------- AI 接口 ---------- */
/** 厂家官网上的模型说明和收费标准，在浏览器里打开。 */
function VendorLinks({ v }: { v: Vendor }) {
  if (!v.models || !v.price) return null
  const link = (name: string, url: string) => (
    <button type="button" className="ext" title={url} onClick={() => attempt(native!.open(url))}>
      {name}
      <Icon n="link" />
    </button>
  )
  return (
    <nav className="ext-links" aria-label={`${v.name} 官方网页`}>
      {v.models === v.price ? link('支持的模型和收费标准', v.models) : <>{link('支持的模型', v.models)}{link('收费标准', v.price)}</>}
    </nav>
  )
}

/** 查到的模型列表，点一下就填进去。 */
function ModelPicker({ list, value, onPick }: { list: ModelList; value: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState('')
  const box = useRef<HTMLUListElement>(null)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = list.models.filter((m) => words.every((w) => `${m.id} ${m.name ?? ''}`.toLowerCase().includes(w)))
  useEffect(() => {
    void box.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [list])
  return (
    <section className="models" aria-label="可选的模型">
      <header>
        <b>{list.from === 'live' ? `这个 Key 查到 ${list.models.length} 个模型` : `官方文档列出的 ${list.models.length} 个模型`}</b>
        {list.models.length > 8 && <input className="input" type="search" value={q} placeholder="筛选" aria-label="筛选模型" spellCheck={false} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />}
      </header>
      {list.from === 'docs' && <small>这个厂家没有提供查询模型的接口，下面是官方文档里的名单，新模型可以手动填写。</small>}
      <ul ref={box}>
        {shown.map((m) => (
          <li key={m.id}>
            <button type="button" className="menu-item" aria-pressed={m.id === value} onClick={() => onPick(m.id)}>
              <span>{m.name ?? m.id}{m.name && <small>{m.id}</small>}</span>
              {m.id === value && <Icon n="check" />}
            </button>
          </li>
        ))}
        {!shown.length && <li className="none">没有名字里带“{q}”的模型</li>}
      </ul>
    </section>
  )
}

export function ProviderDialog({ edit }: { edit?: Provider }) {
  const [kind, setKind] = useState<Kind>(edit?.kind ?? 'deepseek')
  const [state, setState] = useState<{ busy?: 'test' | 'save' | 'models'; ok?: string; bad?: string }>({})
  const [model, setModel] = useState(edit?.model ?? VENDORS.deepseek.model)
  const [list, setList] = useState<ModelList | null>(null)
  const [hasKey, setHasKey] = useState(!!edit)
  const [sure, setSure] = useState(false)
  const [more, setMore] = useState(edit ? edit.base !== VENDORS[edit.kind].base : false)
  if (!native) return <OnlyDesktop title="AI 接口" />
  const v = VENDORS[kind]
  const custom = kind === 'custom'
  const change = (k: Kind) => {
    setKind(k)
    setMore(false)
    setList(null)
    setModel(edit?.kind === k ? edit.model : VENDORS[k].model)
  }
  const run = async (form: HTMLFormElement, busy: 'test' | 'save' | 'models') => {
    const f = new FormData(form)
    const text = (k: string) => String(f.get(k) ?? '')
    const draft = { id: edit?.id, kind, name: text('name') || (edit?.kind === kind ? edit.name : ''), model, base: text('base') || (more || custom ? '' : (edit?.kind === kind ? edit.base : '')), key: text('key') }
    setState({ busy })
    try {
      if (busy === 'models') {
        const found = await native!.models(draft)
        setList(found)
        return setState({})
      }
      if (busy === 'test') return setState({ ok: `连上了，对方回复：${await native!.testProvider(draft)}` })
      const saved = await native!.saveProvider(draft)
      const { assign, set, say } = useApp.getState()
      if (VENDORS[saved.kind].search && !useProviders.getState().list.some((p) => p.id === assign.find && p.id !== saved.id)) set({ assign: { ...assign, find: saved.id } })
      close()
      say(`已保存“${saved.name}”`)
    } catch (e) {
      setState({ bad: (e as Error).message })
    }
  }
  return (
    <Dialog title={edit ? '修改 AI 接口' : '添加 AI 接口'}>
      <form className="stack" autoComplete="off" onChange={() => (state.ok || state.bad) && setState({})} onSubmit={(e: FormEvent<HTMLFormElement>) => (e.preventDefault(), void run(e.currentTarget, 'save'))}>
        <div className="field">
          <label htmlFor="vendor">厂家</label>
          <select className="input" id="vendor" value={kind} onChange={(e) => change(e.target.value as Kind)}>
            {Object.entries(VENDORS).map(([k, x]) => <option key={k} value={k}>{k === 'custom' ? '自定义（兼容 OpenAI 格式）' : x.name}</option>)}
          </select>
          <small>{v.hint}{!v.search && '。自定义接口不能用来联网找歌'}</small>
          <VendorLinks v={v} />
        </div>
        <label className="field">
          API Key
          <input className="input" name="key" type="password" autoComplete="new-password" spellCheck={false} placeholder={edit ? '已经保存，不改就留空' : '粘贴你的 Key'} required={!edit} onChange={(e) => (setHasKey(!!edit || !!e.target.value.trim()), setList(null))} />
          <small>用 Windows 的加密功能保存在这台电脑上，不会显示出来，也不会同步到手机。</small>
        </label>
        <div className="field">
          <label htmlFor="model">模型</label>
          <div className="with-btn">
            <input className="input" id="model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="填写模型名，或者从列表里选" spellCheck={false} autoComplete="off" required />
            <Btn icon="list" disabled={!hasKey || !!state.busy} onClick={(e) => void run(e.currentTarget.form!, 'models')}>{state.busy === 'models' ? '正在获取…' : '获取模型列表'}</Btn>
          </div>
          {!hasKey && <small>填好 Key 以后，可以获取这个接口支持的全部模型。</small>}
          {list && <ModelPicker list={list} value={model} onPick={setModel} />}
        </div>
        {(more || custom) ? (
          <>
            <label className="field">接口地址<input className="input" name="base" key={'b' + kind} defaultValue={edit?.kind === kind ? edit.base : v.base} placeholder="https://" spellCheck={false} required={custom} /></label>
            <label className="field">显示名称<input className="input" name="name" key={'n' + kind} defaultValue={edit?.kind === kind ? edit.name : custom ? '' : v.name} maxLength={24} /></label>
          </>
        ) : (
          <Switch on={false} onChange={() => setMore(true)} hint="一般不用改。用专属地址或中转时才需要">自己填接口地址</Switch>
        )}
        {state.ok && <p className="notice good" role="status">{state.ok}</p>}
        {state.bad && <p className="notice bad" role="alert">{state.bad}</p>}
        <div className="row end">
          {edit && (
            <Btn icon="trash" danger={sure} className="push" onClick={() => (sure ? (attempt(native!.removeProvider(edit.id)), close()) : setSure(true))}>{sure ? '确定移除' : '移除'}</Btn>
          )}
          <Btn disabled={!!state.busy} onClick={(e) => e.currentTarget.form!.reportValidity() && void run(e.currentTarget.form!, 'test')}>{state.busy === 'test' ? '正在测试…' : '测试连接'}</Btn>
          <button type="submit" className="btn btn-main" disabled={!!state.busy}><span>保存</span></button>
        </div>
      </form>
    </Dialog>
  )
}

/* ---------- 移除歌曲 ---------- */
export function ForgetDialog({ id }: { id: string }) {
  const { title, real } = trackById(id)
  const mine = real?.source !== 'import'
  return (
    <Dialog title={mine ? '删除下载的文件' : '从音乐库移除'}>
      <p className="dialog-text">
        {mine ? `《${title}》的文件会移到回收站，需要时可以恢复。喜欢和收藏夹里的记录会保留，还能在线听。` : `《${title}》会从音乐库、喜欢和收藏夹里移除。电脑上的音乐文件不会删除。`}
      </p>
      <div className="row end">
        <Btn onClick={close}>取消</Btn>
        <Btn kind="main" danger onClick={() => (close(), attempt(native?.forget(id, mine)))}>{mine ? '移到回收站' : '移除'}</Btn>
      </div>
    </Dialog>
  )
}
