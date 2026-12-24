import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { native } from '../catalog'
import { VENDORS } from '../core/ai'
import { diskOf, mb, PACKS, type PackId } from '../core/packs'
import { HEAR, SAY } from '../core/speech'
import { listMics, record, type Recording } from '../lib/mic'
import { startFollow, stopFollow, useFollow, useFollowed } from '../player'
import { go, player, PROVIDERS, runImport, useApp, usePackOn, usePacks, usePaths, useProviders } from '../store'
import { hearers, sayers } from '../speech'
import { attempt, Btn, Pop, Seg, Slider, Switch } from '../ui/bits'
import { Icon, type IconName } from '../ui/Icon'
import { FontSizes } from './Learn'

const SOURCES = [
  ['日语词典', '@langle/ja-zh（维基词典、JMdict 等）', 'https://www.npmjs.com/package/@langle/ja-zh', 'CC BY-SA 4.0'],
  ['韩语词典', '韩国国立国语院 韩国语基础词典', 'https://krdict.korean.go.kr', 'CC BY-SA 2.0 KR'],
  ['英语词典', 'ECDICT', 'https://github.com/skywind3000/ECDICT', 'MIT'],
  ['歌词', 'LRCLIB', 'https://lrclib.net', '公开歌词库'],
  ['免费翻译', 'MyMemory', 'https://mymemory.translated.net', '在线服务'],
  ['本机模型运行库', 'sherpa-onnx、ONNX Runtime', 'https://github.com/k2-fsa/sherpa-onnx', 'Apache-2.0、MIT'],
  ['本机听写', 'SenseVoice Small（FunAudioLLM）', 'https://github.com/FunAudioLLM/SenseVoice', 'FunASR 模型许可'],
  ['人声分离', 'Spleeter 2stems（Deezer）', 'https://github.com/deezer/spleeter', 'MIT'],
] as const
const Section = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <section className="set panel">
    <header>
      <h2>{title}</h2>
      {hint && <p>{hint}</p>}
    </header>
    {children}
  </section>
)
const Row = ({ icon, name, hint, children }: { icon: IconName; name: string; hint?: string; children?: ReactNode }) => (
  <div className="set-row">
    <Icon n={icon} />
    <span>
      {name}
      {hint && <small>{hint}</small>}
    </span>
    <div className="set-ctl">{children}</div>
  </div>
)

const TASKS: [string, IconName, string, string, [string, string][]][] = [
  ['translate', 'translate', '翻译歌词', '不选接口时用免费机器翻译', [['free', '免费机器翻译']]],
  ['explain', 'spark', '讲解与纠音', '点词讲解、讲怎么改发音', []],
  ['find', 'search', '联网找歌', '只列出支持联网搜索的接口', []],
  ['listen', 'mic', '跟唱听写', '把你唱的一句转成文字来比对。选 AI 接口时，录音会发给它', []],
  ['speak', 'ear', 'AI 慢读', '自动 = 先用 Windows 语音，没有这种语言时用接口', [['auto', '自动'], ['system', '只用 Windows 语音']]],
  ['sing', 'wave', '用我的声音唱', '本地处理时，录音不离开这台电脑', [['local', '电脑本地'], ['cloud', '云端显卡']]],
]

/** 电脑版：真实的接口列表。还没做的功能会写明。 */
function RealProviders() {
  const list = useProviders((s) => s.list)
  const { assign } = useApp()
  usePackOn('hear') // 下载好或停用时，下面的选项跟着变
  const { set } = useApp.getState()
  const able = list.filter((p) => VENDORS[p.kind].search)
  /** 每项功能能选的接口，和没选时实际会用的那个。 */
  const options: Record<string, [string, string][]> = {
    translate: [['free', '免费机器翻译'], ...list.map((p): [string, string] => [p.id, p.name])],
    explain: list.map((p) => [p.id, p.name]),
    find: able.map((p) => [p.id, p.name]),
    listen: [['', '不听写，自己对比'], ...hearers(list).map((p): [string, string] => [p.id, p.name])],
    speak: [['auto', '自动'], ['system', '只用 Windows 语音'], ...sayers(list).map((p): [string, string] => [p.id, p.name])],
  }
  const { models } = useApp.getState()
  /** 语音功能要用专门的模型，和聊天用的不是同一个。 */
  const voiceModel = (key: string) => {
    const [part, skills] = key === 'listen' ? (['hear', HEAR] as const) : (['say', SAY] as const)
    const p = list.find((x) => x.id === assign[key])
    const skill = p && skills[p.kind]
    if (!p || !skill) return null
    const name = part + '|' + p.id
    return (
      <div className="set-sub" key={key + '-model'}>
        <span>{name.startsWith('hear') ? '听写' : '朗读'}用的模型{skill.note && <small> · {skill.note}</small>}</span>
        <input key={name} className="input" aria-label={(part === 'hear' ? '听写' : '朗读') + '用的模型'} defaultValue={models[name] ?? ''} placeholder={skill.model || p.model} onBlur={(e) => set({ models: { ...useApp.getState().models, [name]: e.target.value.trim() } })} />
      </div>
    )
  }
  return (
    <>
      {list.length === 0 && <p className="set-empty">还没有添加接口。不添加也能听歌、导入和下载；添加后，AI 可以翻译歌词、讲解每个词，还能联网找正版和授权下载。</p>}
      <ul className="providers">
        {list.map((p) => (
          <li key={p.id}>
            <i className="prov-dot" style={{ background: VENDORS[p.kind].color }}>{p.name[0]}</i>
            <span>{p.name}<small>{p.model}</small></span>
            <span className="tag">Key 已加密保存</span>
            <Btn icon="pencil" label={`修改 ${p.name}`} onClick={() => set({ modal: { type: 'provider', edit: p } })} />
          </li>
        ))}
      </ul>
      <Btn icon="plus" onClick={() => set({ modal: { type: 'provider' } })}>添加接口</Btn>
      <div className="set-split" />
      {TASKS.filter(([key]) => options[key]).map(([key, icon, name, hint]) => (
        <Fragment key={key}>
        <Row icon={icon} name={name} hint={hint}>
          {options[key].length ? (
            <select className="input" aria-label={name + '使用的接口'} value={options[key].some(([id]) => id === assign[key]) ? assign[key] : options[key][0][0]} onChange={(e) => set({ assign: { ...assign, [key]: e.target.value } })}>
              {options[key].map(([id, text]) => <option key={id} value={id}>{text}</option>)}
            </select>
          ) : (
            <small>先添加接口</small>
          )}
        </Row>
        {(key === 'listen' || key === 'speak') && voiceModel(key)}
        </Fragment>
      ))}
      <MicRow />
    </>
  )
}

/** 选麦克风并试一下音量。没授权之前，系统不告诉我们麦克风的名字。 */
function MicRow() {
  const { mic, phones } = useApp()
  const [list, setList] = useState<MediaDeviceInfo[]>([])
  const [level, setLevel] = useState<number | null>(null)
  const test = useRef<Recording | null>(null)
  const turn = useRef(0)
  const load = () => void listMics().then(setList)
  const stop = () => (turn.current++, test.current?.cancel(), (test.current = null), setLevel(null))
  useEffect(() => (load(), navigator.mediaDevices?.addEventListener('devicechange', load), () => (stop(), navigator.mediaDevices?.removeEventListener('devicechange', load))), [])
  const start = async () => {
    if (level !== null) return stop()
    const mine = ++turn.current
    setLevel(0)
    try {
      const r = await record({ device: useApp.getState().mic, quiet: false, max: 15, onLevel: setLevel, onEnd: stop })
      if (mine !== turn.current) return r.cancel()
      test.current = r
      load()
    } catch (e) {
      stop()
      useApp.getState().say((e as Error).message)
    }
  }
  return (
    <>
      <Row icon="mic" name="麦克风" hint="跟唱和测音域时使用">
        <select className="input" aria-label="麦克风" value={list.some((d) => d.deviceId === mic) ? mic : ''} onChange={(e) => (stop(), useApp.getState().set({ mic: e.target.value }))}>
          <option value="">系统默认</option>
          {list.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `麦克风 ${i + 1}`}</option>)}
        </select>
        <Btn icon={level === null ? 'wave' : 'pause'} onClick={() => void start()}>{level === null ? '试音' : '停止'}</Btn>
      </Row>
      {level !== null && <div className="set-sub mic-level" role="meter" aria-label="麦克风音量" aria-valuenow={Math.round(level * 100)}><i style={{ width: level * 100 + '%' }} /></div>}
      <div className="set-row">
        <Icon n="headphones" />
        <Switch on={phones} onChange={() => useApp.getState().set({ phones: !phones })} hint={phones ? '跟着歌唱时只录到你的声音，最准' : '会尽量消掉音箱里的歌声，但会听漏一些音'}>我戴着耳机唱</Switch>
      </div>
    </>
  )
}

function RealFolders() {
  const { download, dirs } = usePaths()
  const busy = useApp((s) => s.importing)
  const on = useFollow((s) => s.on)
  const now = useFollowed()
  return (
    <>
      <Row icon="download" name="下载位置" hint={download}>
        <Btn onClick={() => attempt(native!.setDownloadDir())}>更改</Btn>
      </Row>
      <Row icon="folder" name="自动扫描的文件夹" hint={busy ? `正在扫描 ${busy.done} / ${busy.total}` : '新放进去的歌会自动加入音乐库'}>
        <Btn icon="plus" disabled={!!busy} onClick={() => void runImport(() => native!.addDir())}>添加</Btn>
      </Row>
      {dirs.map((d) => (
        <div key={d} className="set-sub"><span title={d}>{d}</span><Btn icon="x" label={`不再扫描 ${d}，已经入库的歌会留着`} onClick={() => attempt(native!.removeDir(d))} /></div>
      ))}
      <div className="set-row">
        <Icon n="link" />
        <Switch on={on} onChange={() => (on ? stopFollow() : startFollow())} hint={on ? (now ? `正在跟随${now.name}：${now.title}` : '等待别的播放器开始放歌') : '歌在网易云等客户端里播放，这里同步显示。对方没有封面或时长时，会用歌名到 iTunes 查一次'}>跟随其他播放器</Switch>
      </div>
    </>
  )
}

/** 本机模型：占硬盘和内存，所以要不要下载、用不用都由用户决定。 */
function PackRow({ id }: { id: PackId }) {
  const p = PACKS[id]
  const s = usePacks((x) => x[id])
  const off = useApp((x) => x.packOff[id])
  const { set } = useApp.getState()
  const part = s.step === 'none' && s.got > 0
  const cost = `占硬盘 ${mb(diskOf(p))}，用的时候占内存约 ${p.ram}`
  const say = {
    none: part ? `下到 ${mb(s.got)} / ${mb(p.size)} 时停下了` : `下载 ${mb(p.size)}。${cost}`,
    get: `正在下载 ${mb(s.got)} / ${mb(p.size)}，可以去做别的`,
    check: '正在核对文件…',
    unpack: '正在解压，大约半分钟…',
    ready: off ? `已停用，不占内存。${cost.split('，')[0]}` : cost,
  }[s.step]
  return (
    <div className="pack">
      <Row icon={id === 'hear' ? 'ear' : 'wave'} name={p.name} hint={p.use}>
        {s.step === 'none' && <Btn icon="download" kind={part ? 'main' : 'plain'} onClick={() => attempt(native!.getPack(id, false))}>{part ? '继续下载' : '下载'}</Btn>}
        {s.step === 'get' && <Btn icon="pause" onClick={() => attempt(native!.stopPack(id))}>停下</Btn>}
        {s.step === 'ready' && <Seg label={p.name} value={off ? 'off' : 'on'} options={[['on', '使用'], ['off', '停用']]} onChange={(v) => (set({ packOff: { ...useApp.getState().packOff, [id]: v === 'off' } }), v === 'off' && attempt(native!.stopPack(id)))} />}
        {(s.step === 'ready' || part) && (
          <Pop width={260} button={(open, toggle) => <Btn icon="trash" on={open} label={`删除${p.name}`} onClick={toggle} />}>
            {(close) => (
              <div className="menu pad">
                <p className="dialog-text">{part ? '删掉已经下载的部分。' : `删掉以后空出 ${mb(diskOf(p))}。想用时可以再下载，已有的成绩和分析结果都留着。`}</p>
                <div className="row end">
                  <Btn onClick={close}>取消</Btn>
                  <Btn kind="main" danger onClick={() => (close(), attempt(native!.dropPack(id)))}>删除</Btn>
                </div>
              </div>
            )}
          </Pop>
        )}
      </Row>
      <p className="pack-state" role="status">
        {say}
        {s.step === 'none' && <> · <button type="button" className="link" onClick={() => attempt(native!.open(p.url))}>用浏览器下载</button> · <button type="button" className="link" onClick={() => attempt(native!.getPack(id, true))}>从文件安装</button></>}
      </p>
      {s.step !== 'none' && s.step !== 'ready' && <progress className="pack-bar" aria-label={`${p.name}的进度`} max={p.size} {...(s.step === 'get' && { value: s.got })} />}
    </div>
  )
}

function DeskRows() {
  const { desk, deskLock, deskSize, toTray } = useApp()
  const { set } = useApp.getState()
  return (
    <>
      <div className="set-row"><Icon n="desk" /><Switch on={desk} onChange={() => set({ desk: !desk })} hint="浮在所有窗口上面，跟着唱到的字变色，可以拖动">桌面歌词</Switch></div>
      <div className="set-row"><Icon n="target" /><Switch on={deskLock} onChange={() => set({ deskLock: !deskLock })} hint="鼠标会穿过歌词。要解锁，把鼠标移到歌词上点小锁，或在托盘菜单里取消">锁定桌面歌词</Switch></div>
      <Row icon="size" name="桌面歌词字号" hint={`${deskSize}`}><Slider label="桌面歌词字号" min={18} max={60} step={3} value={deskSize} onChange={(v) => set({ deskSize: v })} /></Row>
      <Row icon="x" name="点关闭按钮时" hint={toTray ? '音乐继续放，从右下角的托盘图标再打开' : '停止播放并退出'}>
        <Seg label="点关闭按钮时" value={toTray ? 'tray' : 'quit'} options={[['quit', '退出'], ['tray', '缩到托盘']]} onChange={(v) => set({ toTray: v === 'tray' })} />
      </Row>
    </>
  )
}

export function Settings() {
  const { assign, quality, theme, layers } = useApp()
  const { set, layer } = useApp.getState()
  return (
    <div className="page settings">
      <header className="page-head"><h1>设置</h1></header>
      <nav className="me-links">
        {([['voice', 'wave', '我的声音'], ['vocab', 'cards', '生词本'], ['progress', 'flag', '学习进度']] as [string, IconName, string][]).map(([to, icon, name]) => (
          <button key={to} type="button" className="panel" onClick={() => go(to)}>
            <Icon n={icon} />
            {name}
            <Icon n="right" />
          </button>
        ))}
      </nav>

      <Section title="AI 接口" hint="可以添加多家，下面每项功能单独选用">
        {native ? <RealProviders /> : (
          <>
        <ul className="providers">
          {PROVIDERS.map((p) => (
            <li key={p.id}>
              <i className="prov-dot" style={{ background: p.color }}>{p.name[0]}</i>
              <span>
                {p.name}
                <small>{p.model}</small>
              </span>
              <span className="tag">示例 · 未填 Key</span>
              <Btn icon="pencil" label={`编辑 ${p.name}`} onClick={() => set({ modal: { type: 'provider' } })} />
            </li>
          ))}
        </ul>
        <Btn icon="plus" onClick={() => set({ modal: { type: 'provider' } })}>添加接口</Btn>
        <div className="set-split" />
        {TASKS.map(([key, icon, name, hint, extra]) => (
          <Row key={key} icon={icon} name={name} hint={hint}>
            <select className="input" aria-label={name + '使用的接口'} value={assign[key] ?? extra[0]?.[0]} onChange={(e) => set({ assign: { ...assign, [key]: e.target.value } })}>
              {extra.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
              {PROVIDERS.filter((p) => key !== 'sing' && (key !== 'find' || p.id !== 'c')).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Row>
        ))}
          </>
        )}
      </Section>

      {native && (
        <Section title="本机模型" hint="都是可选的，不下载也能听歌、翻译和学习。用到时才载入内存，闲置 1 分钟自动释放。">
          <PackRow id="hear" />
          <PackRow id="split" />
        </Section>
      )}

      <Section title="外观">
        <Row icon="palette" name="主题与背景" hint={{ apple: '苹果', qq: 'QQ', lol: '英雄联盟', genshin: '原神' }[theme]}>
          <Btn icon="palette" onClick={() => set({ themeOpen: true })}>更换</Btn>
        </Row>
        <Switch on={layers.hard} onChange={() => layer('hard')} hint="只给难发的音补拼音近似音和英文音标">难音提示</Switch>
        <FontSizes />
      </Section>

      <Section title="播放与下载">
        <Row icon="headphones" name="默认音质" hint="音源没有这一档时，自动用最接近的">
          <Seg label="默认音质" value={quality} onChange={(v) => (set({ quality: v }), player.quality(v))} options={[['flac', '无损'], ['high', '高品质'], ['std', '标准']]} />
        </Row>
        {native ? <RealFolders /> : <Row icon="download" name="下载、自动扫描和跟随播放" hint="这些功能要在电脑版里用" />}
      </Section>

      {native && <Section title="桌面"><DeskRows /></Section>}

      <Section title="手机同步" hint="同一个 Wi-Fi 下，收藏、翻译、生词和进度会互相同步。API Key 不会同步。">
        <Row icon="wifi" name="配对手机" hint="用手机版扫码，不需要注册账号">
          <small>等安卓版做好</small>
        </Row>
      </Section>

      <Section title="数据来源" hint="词典内容经过精简和改写">
        <ul className="sources">
          {SOURCES.map(([what, name, url, license]) => (
            <li key={name}>
              <span>{what}</span>
              <a href={url} target="_blank" rel="noreferrer" onClick={(e) => native && (e.preventDefault(), attempt(native.open(url)))}>{name}</a>
              <small>{license}</small>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}
