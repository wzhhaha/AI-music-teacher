// 导入音乐、AI 找歌、AI 接口和移除歌曲的对话框。
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { byline, HERE, native, phone, remember, trackById } from '../catalog'
import { VENDORS, type Kind, type ModelList, type Provider, type Vendor } from '../core/ai'
import type { ImportItem } from '../core/api'
import type { FindKind, FindResult } from '../core/find'
import { PACKS } from '../core/packs'
import type { Song } from '../core/song'
import { SAY } from '../core/speech'
import { LANG_NAME, type Lang } from '../core/words'
import { LANG_TAG } from '../data/songs'
import { isConvertible } from '../host/files'
import { startFollow, stopFollow } from '../player'
import { loadVoicePacks, sayers, speak, useVoicePacks } from '../speech'
import { go, runImport, useApp, usePackOn, usePaths, useProviders } from '../store'
import { useSync } from '../sync'
import { attempt, Btn, Dialog, Select, Switch, TrackRow } from './bits'
import { Cover } from './Cover'
import { Icon, type IconName } from './Icon'
import { PackRow } from './PackRow'

const close = () => useApp.getState().set({ modal: null })
/** 在浏览器里看样稿时，这些功能用不了。 */
const OnlyDesktop = ({ title }: { title: string }) => (
  <Dialog title={title}>
    <p className="dialog-text">这个功能要在电脑版里用。</p>
    <div className="row end"><Btn kind="main" onClick={close}>知道了</Btn></div>
  </Dialog>
)

/* ---------- 导入 ---------- */
/** 手机上的三种导入办法。 */
export function PhoneImport() {
  usePaths() // 开始扫描后，按钮上的字跟着变
  const paired = useSync((s) => !!s.peers[0]?.online)
  const run = (job: () => Promise<ImportItem[]>) => (useApp.getState().set({ modal: { type: 'import' } }), void runImport(job))
  return (
    <div className="phone-import">
      <Btn icon="phone" kind="main" onClick={() => run(phone!.scanAll)}>{phone!.scanning() ? '重新扫描手机里的歌' : '扫描手机里的歌'}</Btn>
      <Btn icon="lyrics" onClick={() => run(() => native!.pick('files'))}>只选几首</Btn>
      <Btn icon="folder" onClick={() => run(() => native!.addDir())}>选一个文件夹</Btn>
      {paired && <Btn icon="desk" onClick={() => useApp.getState().set({ modal: { type: 'fromPc' } })}>从电脑传</Btn>}
    </div>
  )
}
export function ImportDialog() {
  const items = useApp((s) => s.imports)
  const busy = useApp((s) => s.importing)
  useEffect(() => () => useApp.getState().set({ imports: null }), [])
  if (!native) return <OnlyDesktop title="导入音乐" />
  const of = (state: ImportItem['state']) => (items ?? []).filter((x) => x.state === state)
  const [added, known, locked, bad] = [of('added'), of('known'), of('locked'), of('bad')]
  const convertible = locked.filter((x) => isConvertible(x.path ?? x.name))
  const otherLocked = locked.filter((x) => !isConvertible(x.path ?? x.name))
  const sendToConvert = async (targets: ImportItem[]) => {
    const paths = targets.map((x) => x.path).filter((p): p is string => Boolean(p))
    if (!paths.length) return
    try {
      await native!.convertAddPaths(paths)
      close()
      go('convert')
    } catch (e) {
      useApp.getState().say((e as Error).message)
    }
  }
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
          <b>{phone ? '把手机里的歌加进来' : '把音乐文件或文件夹拖进来'}</b>
          <small>支持 MP3、FLAC、WAV、M4A、AAC、OGG、OPUS；网易云 .ncm 与 QQ 音乐 .qmc* / .mflac / .mgg 可一键送往内置无损转换。{phone && '扫描过的地方，以后放进去的新歌会自动加入。'}</small>
          {phone ? <PhoneImport /> : <div className="row">
            <Btn icon="lyrics" kind="main" onClick={() => void runImport(() => native!.pick('files'))}>选择文件</Btn>
            <Btn icon="folder" onClick={() => void runImport(() => native!.pick('folder'))}>选择文件夹</Btn>
          </div>}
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
            {convertible.length > 0 && (
              <li className="warn">
                <Icon n="disc" />
                <div>
                  <b>发现 {convertible.length} 个网易云 / QQ 音乐加密文件，可内置无损解壳还原</b>
                  <p>{phone ? '电脑版支持内置无损解壳还原为标准 FLAC / MP3，也可直接通过在线搜索播放。' : '支持零重新编码无损还原为标准 FLAC / MP3 / OGG 并自动写入封面与元数据，转换后可自动入库。'}</p>
                  {!phone && (
                    <div className="row">
                      <Btn icon="disc" kind="main" onClick={() => void sendToConvert(convertible)}>全部送到无损转换 ({convertible.length})</Btn>
                      <Btn icon="link" onClick={() => (close(), startFollow(), go('learn'))}>或跟随播放</Btn>
                    </div>
                  )}
                </div>
              </li>
            )}
            {convertible.slice(0, 60).map((x) => (
              <li key={x.name} className="slim">
                <Icon n="disc" />
                <div><b>{x.title}</b><p>{x.artist || x.name}</p></div>
                {!phone && <Btn icon="disc" kind="main" onClick={() => void sendToConvert([x])}>无损转换</Btn>}
                <Btn icon="search" onClick={() => search(x)}>搜这首歌</Btn>
              </li>
            ))}
            {otherLocked.length > 0 && (
              <li className="warn">
                <Icon n="key" />
                <div>
                  <b>{[...new Set(otherLocked.map((x) => x.note))].join('、')}的加密文件，暂不能直接播放</b>
                  <p>{phone ? '可以导入同一首歌的 MP3 或 FLAC，或者搜一搜有没有其他版本。' : '点“打开”会用电脑上的默认程序播放，这边跟着同步；也可以直接在发现页搜索网易云 / QQ 音乐版本。'}</p>
                  {!phone && <div className="row"><Btn icon="link" onClick={() => (close(), startFollow(), go('learn'))}>跟随播放</Btn></div>}
                </div>
              </li>
            )}
            {otherLocked.slice(0, 60).map((x) => (
              <li key={x.name} className="slim"><Icon n="key" /><div><b>{x.title}</b><p>{x.artist || x.name}</p></div>{!phone && <Btn icon="play" fill onClick={() => void listen(x)}>打开</Btn>}<Btn icon="search" onClick={() => search(x)}>搜这首歌</Btn></li>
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
        <p className="searching slim" role="status"><Icon n="search" />正在查网易云音乐、QQ 音乐、Internet Archive 和 Audius…</p>
      ) : songs.length ? (
        <ul className="tracks flat">{songs.map((s) => <TrackRow key={s.id} id={s.id} />)}</ul>
      ) : (
        <p className="dialog-text">{typeof direct === 'string' ? direct : '网易云、QQ 音乐和公开音源里暂时没有同名的歌，可以让 AI 帮你联网找。'}</p>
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
            {phone && !phone.scanning() ? '买好的歌下载到手机后，扫描一下就会加入音乐库。' : '买好的歌放进扫描文件夹，会自动加入音乐库。'}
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

/** say 是想听 AI 读哪种语言，这时要挑会朗读的厂家。 */
export function ProviderDialog({ edit, say }: { edit?: Provider; say?: Lang }) {
  const able = (Object.keys(SAY) as Kind[]).filter((k) => !say || say === 'und' || SAY[k]!.langs.includes(say))
  const [kind, setKind] = useState<Kind>(edit?.kind ?? (say ? able[0] : 'deepseek'))
  const [state, setState] = useState<{ busy?: 'test' | 'save' | 'models'; ok?: string; bad?: string }>({})
  const [model, setModel] = useState(edit?.model ?? VENDORS[kind].model)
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
      const { assign, set, say: toast } = useApp.getState()
      const patch: Record<string, string> = {}
      if (VENDORS[saved.kind].search && !useProviders.getState().list.some((p) => p.id === assign.find && p.id !== saved.id)) patch.find = saved.id
      if (say && assign.speak === 'system' && able.includes(saved.kind)) patch.speak = 'auto'
      if (Object.keys(patch).length) set({ assign: { ...assign, ...patch } })
      close()
      toast(`已保存“${saved.name}”`)
    } catch (e) {
      setState({ bad: (e as Error).message })
    }
  }
  return (
    <Dialog title={edit ? '修改 AI 接口' : '添加 AI 接口'}>
      <form className="stack" autoComplete="off" onChange={() => (state.ok || state.bad) && setState({})} onSubmit={(e: FormEvent<HTMLFormElement>) => (e.preventDefault(), void run(e.currentTarget, 'save'))}>
        {say && !edit && <p className="notice">“AI 读”和“AI 唱”要用会读{LANG_NAME[say]}的接口：{able.map((k) => VENDORS[k].name).join('、')}。{!able.includes(kind) && <b>{v.name}还不会读。</b>}</p>}
        <div className="field">
          <label htmlFor="vendor">厂家</label>
          <Select id="vendor" value={kind} options={(Object.keys(VENDORS) as Kind[]).map((k) => [k, k === 'custom' ? '自定义（兼容 OpenAI 格式）' : VENDORS[k].name] as const)} onChange={change} />
          <small>{v.hint}{!v.search && '。自定义接口不能用来联网找歌'}</small>
          <VendorLinks v={v} />
        </div>
        <label className="field">
          API Key
          <input className="input" name="key" type="password" autoComplete="new-password" spellCheck={false} placeholder={edit ? '已经保存，不改就留空' : '粘贴你的 Key'} required={!edit} onChange={(e) => (setHasKey(!!edit || !!e.target.value.trim()), setList(null))} />
          <small>用{phone ? '手机系统' : ' Windows '}的加密功能保存在{HERE}上，不会显示出来，也不会同步到{phone ? '电脑' : '手机'}。</small>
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

/* ---------- 语音包 ---------- */
/** 电脑上没有某种语言的语音时，请 Windows 装一个，或者改用云端接口。text 是刚才想读的那一句。 */
export function VoiceDialog({ lang, text }: { lang: Lang; text?: string }) {
  const packs = useVoicePacks()
  useEffect(loadVoicePacks, [])
  const { step = 'none', part, why } = packs[lang] ?? {}
  const other = Object.values(packs).find((p) => p.step === 'busy' && p.lang !== lang)
  const name = LANG_NAME[lang] + '语音'
  const { set, say } = useApp.getState()
  if (step === 'busy')
    return (
      <Dialog title={`安装${name}`}>
        <p role="status">{part === undefined ? 'Windows 正在准备…' : part < 1 ? `Windows 正在下载 ${Math.floor(part * 100)}%` : 'Windows 正在安装…'}</p>
        <progress className="dialog-bar" aria-label={`${name}的进度`} max={1} value={part !== undefined && part < 1 ? part : undefined} />
        <p className="dialog-text">可以关掉这个窗口去做别的，装好了会告诉你。</p>
        <div className="row end"><Btn onClick={close}>关闭</Btn></div>
      </Dialog>
    )
  if (step !== 'none')
    return (
      <Dialog title={`${name}装好了`}>
        <p className="dialog-text">{step === 'has' ? '现在可以用它读和唱了。如果没有声音，请退出本软件再打开一次。' : '重启电脑后就能用。'}</p>
        <div className="row end">
          {step === 'has' && text && <Btn icon="ear" onClick={() => void speak(text, lang)}>听一下</Btn>}
          <Btn kind="main" onClick={close}>知道了</Btn>
        </div>
      </Dialog>
    )
  // 装不上的原因会写进 packs，这里只处理还没开始装就被拒绝的情况
  const add = () => native!.addVoice(lang).catch((e: Error) => useVoicePacks.getState()[lang]?.why || say(e.message))
  const useAi = () => {
    const { assign } = useApp.getState()
    const able = sayers(useProviders.getState().list, lang)
    if (able.length) {
      const next = assign.speak === 'system' ? { assign: { ...assign, speak: 'auto' } } : {}
      set({ ...next, modal: null })
      if (text) void speak(text, lang)
      else say(`将使用 ${able[0].name} 朗读${LANG_NAME[lang]}。`)
      return
    }
    set({ modal: { type: 'provider', say: lang } })
  }
  return (
    <Dialog title={`没有${name}`}>
      {why && <p className="notice bad" role="alert">{why}</p>}
      <p className="dialog-text">{!why && `这台电脑还没有${name}。Windows 有免费的，装好以后不用联网就能读。`}要下载几百 MB。点“{why ? '再试一次' : '安装'}”后，Windows 会问你是否允许，请选“是”。</p>
      <div className="row end">
        <Btn onClick={useAi}>用 AI 接口朗读</Btn>
        <Btn kind="main" icon="download" disabled={!!other} onClick={() => void add()}>{other ? `等${LANG_NAME[other.lang]}语音装完` : why ? '再试一次' : '安装'}</Btn>
      </div>
      <p className="dialog-note">也可以<button type="button" className="link" onClick={() => attempt(native!.voiceSettings())}>去 Windows 设置里添加</button>。那里看不到进度，点“添加”后要等几分钟到十几分钟。</p>
    </Dialog>
  )
}

/* ---------- 还不知道旋律 ---------- */
/** 点了“唱”，但还没有这首歌的旋律：要先从歌里听出原唱。 */
export function TuneDialog() {
  const ready = usePackOn('split')
  return (
    <Dialog title={ready ? '可以唱了' : '还不知道这首歌的旋律'}>
      <p className="dialog-text">
        {phone
          ? '唱要照着原唱的旋律，手机上还听不出来。在电脑版的“我的声音”里分析一次这首歌，同步过来就能唱。也可以在手机的“我的声音”里自己唱一段，就照你唱的来。'
          : `唱要照着原唱的旋律。有了“${PACKS.split.name}”，软件会先听出这一句原唱的旋律，再照着唱。只在这台电脑上算，不会上传。`}
      </p>
      {!phone && <PackRow id="split" />}
      <div className="row end"><Btn kind="main" onClick={close}>知道了</Btn></div>
    </Dialog>
  )
}

/* ---------- 移除歌曲 ---------- */
export function ForgetDialog({ id }: { id: string }) {
  const { title, real } = trackById(id)
  const mine = real?.source !== 'import' || !!real.ours
  return (
    <Dialog title={mine ? '删除下载的文件' : '从音乐库移除'}>
      <p className="dialog-text">
        {mine ? `《${title}》的文件会${phone ? '从手机里删除，不能恢复' : '移到回收站，需要时可以恢复'}。喜欢和收藏夹里的记录会保留，${real?.source !== 'import' ? '还能在线听' : phone ? '以后还能从电脑传过来' : '以后还能从手机传过来'}。` : `《${title}》会从音乐库、喜欢和收藏夹里移除。${phone ? '手机' : '电脑'}上的音乐文件不会删除。`}
      </p>
      <div className="row end">
        <Btn onClick={close}>取消</Btn>
        <Btn kind="main" danger onClick={() => (close(), attempt(native?.forget(id, mine)))}>{mine ? (phone ? '删除' : '移到回收站') : '移除'}</Btn>
      </div>
    </Dialog>
  )
}

/** 清单在打包时生成，见 vite.config.ts。 */
export function LicensesDialog() {
  const [text, setText] = useState('正在读取…')
  useEffect(() => void fetch('/licenses.md').then((r) => r.text()).then(setText, () => setText('清单读不出来。')), [])
  return (
    <Dialog title="开源许可" wide>
      <pre className="licenses" tabIndex={0}>{text}</pre>
    </Dialog>
  )
}
