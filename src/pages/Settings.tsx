import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { HERE, native, phone } from '../catalog'
import { VENDORS } from '../core/ai'
import { DESK } from '../core/desk'
import { HEAR, SAY } from '../core/speech'
import { LANG_NAME, type Lang } from '../core/words'
import { PLATFORM_NAME, qualityToTier, STREAM_QUALITIES, type PlatformId, type StreamQuality } from '../core/platforms'
import { listMics, record, type Recording } from '../lib/mic'
import { startFollow, stopFollow, useFollow, useFollowed } from '../player'
import { remoteImgUrl, usePlatforms } from '../platforms'
import { go, player, PROVIDERS, runImport, useApp, usePackOn, usePaths, useProviders } from '../store'
import { hearers, loadVoicePacks, readable, readerOf, sayers, SUNG, useVoicePacks } from '../speech'
import { attempt, Btn, Row, Seg, Select, Slider, Switch } from '../ui/bits'
import { Icon, type IconName } from '../ui/Icon'
import { PackRow } from '../ui/PackRow'
import { SyncRows } from '../ui/Sync'
import { FontSizes } from './Learn'

const SOURCES = [
  ['网易云音乐', '官方 EAPI 协议直连（本机客户端签名，不经第三方后端）', 'https://music.163.com', '自有账号权益'],
  ['QQ 音乐', '官方 musicu.fcg 协议直连（本机客户端签名，不经第三方后端）', 'https://y.qq.com', '自有账号权益'],
  ['日语词典', '@langle/ja-zh（维基词典、JMdict 等）', 'https://www.npmjs.com/package/@langle/ja-zh', 'CC BY-SA 4.0'],
  ['韩语词典', '韩国国立国语院 韩国语基础词典', 'https://krdict.korean.go.kr', 'CC BY-SA 2.0 KR'],
  ['英语词典', 'ECDICT', 'https://github.com/skywind3000/ECDICT', 'MIT'],
  ['歌词', 'LRCLIB', 'https://lrclib.net', '公开歌词库'],
  ['免费翻译', 'MyMemory', 'https://mymemory.translated.net', '在线服务'],
  ['模型运行库', 'sherpa-onnx、ONNX Runtime', 'https://github.com/k2-fsa/sherpa-onnx', 'Apache-2.0、MIT'],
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

const SYS = phone ? '系统朗读' : ' Windows 语音'
const TASKS: [string, IconName, string, string, [string, string][]][] = [
  ['translate', 'translate', '翻译歌词', '不选接口时用免费机器翻译', [['free', '免费机器翻译']]],
  ['explain', 'spark', '讲解与纠音', '点词讲解、讲怎么改发音', []],
  ['find', 'search', '联网找歌', '只列出支持联网搜索的接口', []],
  ['listen', 'mic', '跟唱听写', '把你唱的一句转成文字来比对。选 AI 接口时，录音会发给它', []],
  ['read', 'note', 'AI 读和 AI 唱', '单词卡上这两个按钮用谁的声音。声音由 AI 生成', []],
  ['speak', 'ear', '慢读', `跟唱和生词本里用。自动 = 先用${SYS}，没有这种语言时用接口`, [['auto', '自动'], ['system', '只用' + SYS]]],
  ['sing', 'wave', '用我的声音唱', '本地处理时，录音不离开' + HERE, [['local', '电脑本地'], ['cloud', '云端显卡']]],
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
    read: sayers(list).map((p) => [p.id, p.name]),
    speak: [['auto', '自动'], ['system', '只用' + SYS], ...sayers(list).map((p): [string, string] => [p.id, p.name])],
  }
  const reader = readerOf(list, assign)
  const { models } = useApp.getState()
  /** 语音功能要用专门的模型，和聊天用的不是同一个。 */
  const voiceModel = (key: string) => {
    const [part, skills] = key === 'listen' ? (['hear', HEAR] as const) : (['say', SAY] as const)
    const p = key === 'read' ? reader : list.find((x) => x.id === assign[key])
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
            <Select label={name + '使用的接口'} value={key === 'read' ? reader.id : options[key].some(([id]) => id === assign[key]) ? assign[key] : options[key][0][0]} options={options[key]} onChange={(id) => set({ assign: { ...assign, [key]: id } })} />
          ) : (
            <small>{key === 'read' && list.length ? '现在的接口不会朗读' : '先添加接口'}</small>
          )}
        </Row>
        {(key === 'listen' || key === 'read' || (key === 'speak' && assign.speak !== reader?.id)) && voiceModel(key)}
        {key === 'speak' && <Voices />}
        </Fragment>
      ))}
      <MicRow />
    </>
  )
}

/** 系统语音现在会读哪几种语言。缺的语言朗读时要靠接口。 */
function Voices() {
  const [list, setList] = useState<Lang[]>()
  const packs = useVoicePacks()
  useEffect(() => (loadVoicePacks(), void readable().then(setList)), [])
  if (!list || (native && !phone && !Object.keys(packs).length)) return null // 没查完就画出来，会先闪过一排“安装”
  const has = SUNG.filter((l) => list?.includes(l) || packs[l]?.step === 'has')
  const state = (l: Lang) => {
    const { step, part } = packs[l] ?? {}
    return step === 'busy' ? (part !== undefined && part < 1 ? `${Math.floor(part * 100)}%` : '正在装') : step === 'restart' ? '重启后可用' : '安装'
  }
  return (
    <div className="set-sub voices">
      <span>{HERE}能直接读{has.length < SUNG.length && <small> · {phone ? '缺的可以在手机设置里搜“文字转语音”下载' : '缺的可以免费安装，装好后不用联网'}</small>}</span>
      <ul>
        {SUNG.map((l) => (
          <li key={l} className={has.includes(l) ? 'has' : ''} aria-label={LANG_NAME[l] + (has.includes(l) ? '：有' : '：没有')}>
            <Icon n={has.includes(l) ? 'check' : 'x'} />
            {LANG_NAME[l]}
            {!has.includes(l) && !phone && <button type="button" className="link" aria-label={`${LANG_NAME[l]}语音：${state(l)}`} onClick={() => useApp.getState().set({ modal: { type: 'voice', lang: l } })}>{state(l)}</button>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 选麦克风并试一下音量。没授权之前，系统不告诉我们麦克风的名字。 */
function MicRow() {
  const { mic, headset } = useApp()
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
        <Select
          label="麦克风"
          value={list.some((d) => d.deviceId === mic) ? mic : ''}
          options={[['', '系统默认'], ...list.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i): [string, string] => [d.deviceId, d.label || `麦克风 ${i + 1}`])]}
          onChange={(id) => (stop(), useApp.getState().set({ mic: id }))}
        />
        <Btn icon={level === null ? 'wave' : 'pause'} onClick={() => void start()}>{level === null ? '试音' : '停止'}</Btn>
      </Row>
      {level !== null && <div className="set-sub mic-level" role="meter" aria-label="麦克风音量" aria-valuenow={Math.round(level * 100)}><i style={{ width: level * 100 + '%' }} /></div>}
      <div className="set-row">
        <Icon n="headphones" />
        <Switch on={headset} onChange={() => useApp.getState().set({ headset: !headset })} hint={headset ? '跟着歌唱时只录到你的声音，最准' : '会尽量消掉音箱里的歌声，但会听漏一些音'}>我戴着耳机唱</Switch>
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
        {!phone && <Btn onClick={() => attempt(native!.setDownloadDir())}>更改</Btn>}
      </Row>
      {phone && !phone.scanning() && (
        <Row icon="phone" name="扫描手机里的所有歌" hint="以后新放进手机的歌也会自动加入">
          <Btn icon="search" disabled={!!busy} onClick={() => void runImport(phone!.scanAll)}>扫描</Btn>
        </Row>
      )}
      <Row icon="folder" name="自动扫描的文件夹" hint={busy ? `正在扫描 ${busy.done} / ${busy.total}` : '新放进去的歌会自动加入音乐库'}>
        <Btn icon="plus" disabled={!!busy} onClick={() => void runImport(() => native!.addDir())}>添加</Btn>
      </Row>
      {dirs.map((d) => (
        <div key={d} className="set-sub"><span title={d}>{phone ? phone.dirName(d) : d}</span><Btn icon="x" label={`不再扫描 ${phone ? phone.dirName(d) : d}，已经入库的歌会留着`} onClick={() => attempt(native!.removeDir(d))} /></div>
      ))}
      {!phone && <div className="set-row">
        <Icon n="link" />
        <Switch on={on} onChange={() => (on ? stopFollow() : startFollow())} hint={on ? (now ? `正在跟随${now.name}：${now.title}` : '等待别的播放器开始放歌') : '歌在网易云等客户端里播放，这里同步显示。对方没有封面或时长时，会用歌名到 iTunes 查一次'}>跟随其他播放器</Switch>
      </div>}
    </>
  )
}

function DeskRows() {
  const { desk, deskLock, deskSize, toTray } = useApp()
  const { set } = useApp.getState()
  return (
    <>
      <div className="set-row"><Icon n="desk" /><Switch on={desk} onChange={() => set({ desk: !desk })} hint="浮在所有窗口上面，跟着唱到的字变色。拖中间移动，拖边沿或四个角放大缩小">桌面歌词</Switch></div>
      <div className="set-row"><Icon n="target" /><Switch on={deskLock} onChange={() => set({ deskLock: !deskLock })} hint="鼠标会穿过歌词。要解锁，把鼠标移到歌词上点小锁，或在托盘菜单里取消">锁定桌面歌词</Switch></div>
      <Row icon="size" name="桌面歌词字号" hint={`${Math.round(deskSize)}`}><Slider label="桌面歌词字号" min={DESK.min} max={DESK.max} value={deskSize} onChange={(v) => set({ deskSize: v })} /></Row>
      <Row icon="x" name="点关闭按钮时" hint={toTray ? '音乐继续放，从右下角的托盘图标再打开' : '停止播放并退出'}>
        <Seg label="点关闭按钮时" value={toTray ? 'tray' : 'quit'} options={[['quit', '退出'], ['tray', '缩到托盘']]} onChange={(v) => set({ toTray: v === 'tray' })} />
      </Row>
    </>
  )
}

function PlatformAccountsRows() {
  const accounts = usePlatforms((s) => s.accounts)
  const { set, say } = useApp.getState()
  const logout = async (p: PlatformId) => {
    try {
      await native!.platformLogout(p)
      say(`已退出${PLATFORM_NAME[p]}账号`)
    } catch (e) {
      say((e as Error).message)
    }
  }
  return (
    <ul className="providers platform-accounts">
      {(['netease', 'qqmusic'] as const).map((p) => {
        const acc = accounts[p]
        const u = acc.user
        return (
          <li key={p}>
            {u?.avatarUrl ? (
              <img className="avatar" src={remoteImgUrl(u.avatarUrl)} alt="" />
            ) : (
              <i className={'prov-dot plat-' + p}>{p === 'netease' ? '云' : 'Q'}</i>
            )}
            <span>
              <b>{PLATFORM_NAME[p]}{u ? ` · ${u.nickname}` : ''}</b>
              <small>{u ? `${u.vipLabel}${u.signature ? ` · ${u.signature}` : ''}` : '未登录 · 支持扫码或粘贴 Cookie，凭证仅加密存在本机'}</small>
            </span>
            {u && <span className={'tag' + (u.vipType > 0 ? ' good' : '')}>{u.vipLabel}</span>}
            {u ? (
              <div className="row">
                <Btn onClick={() => set({ modal: { type: 'platformLogin', platform: p } })}>切换</Btn>
                <Btn danger onClick={() => void logout(p)}>退出</Btn>
              </div>
            ) : (
              <Btn kind="main" icon="scan" onClick={() => set({ modal: { type: 'platformLogin', platform: p } })}>登录</Btn>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function Settings() {
  const { assign, quality, streamPlayQuality, streamDownloadQuality, theme, layers } = useApp()
  const { set, layer } = useApp.getState()
  const qualityOptions = STREAM_QUALITIES.map((q): [StreamQuality, string] => [q.id, `${q.name}（${q.short}）`])
  return (
    <div className="page settings">
      <header className="page-head"><h1>设置</h1></header>
      <nav className="me-links">
        {([['voice', 'wave', '我的声音'], ['vocab', 'cards', '生词本'], ['progress', 'flag', '学习进度'], ['convert', 'disc', '无损转换']] as [string, IconName, string][]).map(([to, icon, name]) => (
          <button key={to} type="button" className="panel" onClick={() => go(to)}>
            <Icon n={icon} />
            {name}
            <Icon n="right" />
          </button>
        ))}
      </nav>

      {native && !phone && (
        <Section title="在线曲库账号" hint="直连官方接口获取每日推荐、个人歌单、同步双语歌词与对应会员音质；登录凭证仅用系统加密存在本机，不会跨设备同步。">
          <PlatformAccountsRows />
        </Section>
      )}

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
            <Select label={name + '使用的接口'} value={assign[key] ?? extra[0]?.[0]} options={[...extra, ...PROVIDERS.filter((p) => key !== 'sing' && (key !== 'find' || p.id !== 'c')).map((p): [string, string] => [p.id, p.name])]} onChange={(id) => set({ assign: { ...assign, [key]: id } })} />
          </Row>
        ))}
          </>
        )}
      </Section>

      {native && (
        <Section title="本机模型" hint="都是可选的，不下载也能听歌、翻译和学习。用到时才载入内存，闲置 1 分钟自动释放。">
          <PackRow id="hear" />
          {!phone && <PackRow id="split" />}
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
        <Row icon="headphones" name="默认在线播放音质" hint="网易云与 QQ 音乐共用 8 档音质，永久记住；无权获取时自动降级">
          <Select
            label="默认在线播放音质"
            value={streamPlayQuality}
            options={qualityOptions}
            onChange={(v) => player.streamQuality(v)}
          />
        </Row>
        <Row icon="download" name="默认下载音质" hint="单曲、多选与整张歌单下载均使用此档位，下载后自动入库">
          <Select
            label="默认下载音质"
            value={streamDownloadQuality}
            options={qualityOptions}
            onChange={(v) => set({ streamDownloadQuality: v, quality: qualityToTier(v) })}
          />
        </Row>
        <Row icon="wave" name="公开音源默认音质" hint="Internet Archive / Audius 无此档时自动选用最接近音质">
          <Seg label="公开音源默认音质" value={quality} onChange={(v) => (set({ quality: v }), player.quality(v))} options={[['flac', '无损'], ['high', '高品质'], ['std', '标准']]} />
        </Row>
        {native ? <RealFolders /> : <Row icon="download" name="下载、自动扫描和跟随播放" hint="这些功能要在电脑版里用" />}
      </Section>

      {native && !phone && <Section title="桌面"><DeskRows /></Section>}

      <Section title="手机同步" hint="连着同一个 Wi-Fi 时，喜欢、收藏夹、歌词、译文、生词和进度自动同步，歌曲文件由你挑着传。只在你的两台设备之间传，不经过网站。API Key 和录音不会同步。">
        <SyncRows />
      </Section>

      <Section title="数据来源" hint="词典内容经过精简和改写">
        <ul className="sources">
          {SOURCES.filter(([what]) => !(phone && what === '人声分离')).map(([what, name, url, license]) => (
            <li key={name}>
              <span>{what}</span>
              <a href={url} target="_blank" rel="noreferrer" onClick={(e) => native && (e.preventDefault(), attempt(native.open(url)))}>{name}</a>
              <small>{license}</small>
            </li>
          ))}
        </ul>
        <div className="row spread about-app">
          {native && <Btn onClick={() => useApp.getState().set({ modal: { type: 'licenses' } })}>用到的开源库和许可</Btn>}
          <small>AI-SING {import.meta.env.VITE_VERSION}</small>
        </div>
      </Section>
    </div>
  )
}
