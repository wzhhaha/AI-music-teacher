import type { ReactNode } from 'react'
import { native } from '../catalog'
import { VENDORS } from '../core/ai'
import { startFollow, stopFollow, useFollow, useFollowed } from '../player'
import { go, player, PROVIDERS, runImport, useApp, usePaths, useProviders } from '../store'
import { attempt, Btn, Seg, Switch } from '../ui/bits'
import { Icon, type IconName } from '../ui/Icon'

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
  ['explain', 'spark', '讲解与纠音', '点词讲解、跟唱纠正', []],
  ['find', 'search', '联网找歌', '只列出支持联网搜索的接口', []],
  ['listen', 'mic', '语音识别', '把跟唱录音转成文字', [['local', '电脑本地识别']]],
  ['speak', 'ear', 'AI 慢读', '自动时优先用系统语音', [['auto', '自动'], ['system', '系统语音']]],
  ['sing', 'wave', '用我的声音唱', '本地处理时，录音不离开这台电脑', [['local', '电脑本地'], ['cloud', '云端显卡']]],
]

/** 电脑版：真实的接口列表。还没做的功能写明在哪个阶段接入。 */
function RealProviders() {
  const list = useProviders((s) => s.list)
  const { assign } = useApp()
  const { set } = useApp.getState()
  const able = list.filter((p) => VENDORS[p.kind].search)
  /** 每项功能能选的接口，和没选时实际会用的那个。 */
  const options: Record<string, [string, string][]> = {
    translate: [['free', '免费机器翻译'], ...list.map((p): [string, string] => [p.id, p.name])],
    explain: list.map((p) => [p.id, p.name]),
    find: able.map((p) => [p.id, p.name]),
  }
  const LATER: Record<string, string> = { listen: '第 4 阶段接入', speak: '第 4 阶段接入', sing: '第 5 阶段接入' }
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
      {TASKS.map(([key, icon, name, hint]) => (
        <Row key={key} icon={icon} name={name} hint={hint}>
          {!options[key] ? (
            <small>{LATER[key]}</small>
          ) : options[key].length ? (
            <select className="input" aria-label={name + '使用的接口'} value={options[key].some(([id]) => id === assign[key]) ? assign[key] : options[key][0][0]} onChange={(e) => set({ assign: { ...assign, [key]: e.target.value } })}>
              {options[key].map(([id, text]) => <option key={id} value={id}>{text}</option>)}
            </select>
          ) : (
            <small>先添加接口</small>
          )}
        </Row>
      ))}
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

      <Section title="外观">
        <Row icon="palette" name="主题与背景" hint={{ apple: '苹果', qq: 'QQ', lol: '英雄联盟', genshin: '原神' }[theme]}>
          <Btn icon="palette" onClick={() => set({ themeOpen: true })}>更换</Btn>
        </Row>
        <Switch on={layers.hard} onChange={() => layer('hard')} hint="只给难发的音补拼音近似音和英文音标">难音提示</Switch>
      </Section>

      <Section title="播放与下载">
        <Row icon="headphones" name="默认音质" hint="音源没有这一档时，自动用最接近的">
          <Seg label="默认音质" value={quality} onChange={(v) => (set({ quality: v }), player.quality(v))} options={[['flac', '无损'], ['high', '高品质'], ['std', '标准']]} />
        </Row>
        {native ? <RealFolders /> : <Row icon="download" name="下载、自动扫描和跟随播放" hint="这些功能要在电脑版里用" />}
      </Section>

      <Section title="手机同步" hint="同一个 Wi-Fi 下，收藏、翻译、生词和进度会互相同步。API Key 不会同步。">
        <Row icon="wifi" name="配对手机" hint="用手机版扫码，不需要注册账号">
          <small>第 7 阶段接入</small>
        </Row>
      </Section>
    </div>
  )
}
