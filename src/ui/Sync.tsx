// 手机同步的界面：设置里的几行、电脑上的配对码、手机上的扫码、从电脑挑歌。
import encodeQR from 'qr'
import { useEffect, useMemo, useRef, useState } from 'react'
import { native, phone, useCatalog, useDownloads } from '../catalog'
import { mb } from '../core/packs'
import { nearest } from '../core/song'
import { readInvite, type Offer, type Peer } from '../core/sync'
import { useApp } from '../store'
import { give, take, useSync } from '../sync'
import { attempt, Btn, Dialog, mmss, Row } from './bits'
import { Icon } from './Icon'
import { useLayer } from './layers'

const close = () => useApp.getState().set({ modal: null })
const show = (modal: NonNullable<ReturnType<typeof useApp.getState>['modal']>) => useApp.getState().set({ modal })
function ago(t: number) {
  const m = Math.floor((Date.now() - t) / 60000)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  const d = new Date(t)
  const time = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === new Date().toDateString() ? `今天 ${time}` : `${d.getMonth() + 1}月${d.getDate()}日 ${time}`
}
const last = (p: Peer) => (p.seen ? `上次同步：${ago(p.seen)}` : '还没有同步过')

/* ---------- 设置 ---------- */
export function SyncRows() {
  const { peers, busy, why, offers } = useSync()
  if (!native) return <Row icon="wifi" name="配对手机" hint="这个功能要在电脑版和手机版里用" />
  if (!phone)
    return (
      <>
        {peers.map((p) => (
          <Row key={p.id} icon="phone" name={p.name} hint={(p.online ? '已连接，有变化会马上同步' : last(p)) + (p.queue ? ` · 还有 ${p.queue} 首歌等着传` : '')}>
            <Btn onClick={() => show({ type: 'unpair', peer: p })}>解除配对</Btn>
          </Row>
        ))}
        <Row icon="scan" name={peers.length ? '再配对一部手机' : '配对手机'} hint="用手机版扫一下二维码就行，不需要注册账号">
          <Btn icon="scan" kind={peers.length ? 'plain' : 'main'} onClick={() => show({ type: 'pair' })}>显示配对码</Btn>
        </Row>
      </>
    )
  const [pc] = peers
  if (!pc)
    return (
      <Row icon="scan" name="配对电脑" hint={why || '在电脑版的“设置 → 手机同步”里点“显示配对码”，再用这里扫'}>
        <Btn icon="scan" kind="main" onClick={() => show({ type: 'scan' })}>扫码配对</Btn>
      </Row>
    )
  return (
    <>
      <Row icon="desk" name={pc.name} hint={busy ? '正在同步…' : pc.online ? '已连接，有变化会马上同步' : why || last(pc)}>
        <Btn icon="sync" disabled={busy} onClick={() => attempt(native!.syncNow())}>立即同步</Btn>
        <Btn onClick={() => show({ type: 'unpair', peer: pc })}>解除配对</Btn>
      </Row>
      <Row icon="download" name="从电脑传歌" hint={pc.online ? `电脑上有 ${Object.keys(offers).length} 首歌，挑想带在手机上的` : '连上电脑以后可以挑'}>
        <Btn icon="list" disabled={!pc.online} onClick={() => show({ type: 'fromPc' })}>挑歌</Btn>
      </Row>
    </>
  )
}
export function UnpairDialog({ peer }: { peer: Peer }) {
  return (
    <Dialog title="解除配对">
      <p className="dialog-text">不再和“{peer.name}”同步。两边已经有的歌、收藏、译文和进度都会留着，以后可以重新扫码配对。</p>
      <div className="row end">
        <Btn onClick={close}>取消</Btn>
        <Btn kind="main" danger onClick={() => (close(), attempt(native!.syncDrop(peer.id)))}>解除</Btn>
      </div>
    </Dialog>
  )
}

/* ---------- 电脑：配对码 ---------- */
export function PairDialog() {
  const { invite, paired, peers } = useSync()
  const [why, setWhy] = useState('')
  const [opened, setOpened] = useState(false)
  const start = () => (setWhy(''), native!.syncInvite(true).then(() => setOpened(true), (e: Error) => setWhy(e.message)))
  useEffect(() => {
    void start()
    return () => void native!.syncInvite(false)
  }, [])
  const svg = useMemo(() => (invite ? encodeQR(invite.url, 'svg', { border: 2 }) : ''), [invite?.url])
  const mate = opened && !invite && peers.find((p) => p.id === paired)
  if (mate)
    return (
      <Dialog title="配对成功">
        <div className="paired">
          <span className="paired-ok"><Icon n="check" /></span>
          <b>{mate.name}</b>
          <p>收藏、歌词、译文、生词和进度会自动同步。歌曲文件由你挑：在歌曲的“更多”菜单或收藏夹里点“传到手机”。</p>
        </div>
        <div className="row end"><Btn kind="main" onClick={close}>好</Btn></div>
      </Dialog>
    )
  return (
    <Dialog title="用手机扫码配对" wide>
      <div className="pair">
        <div className={'pair-qr' + (invite ? '' : ' off')}>
          {invite ? <div role="img" aria-label="配对二维码" dangerouslySetInnerHTML={{ __html: svg }} /> : opened || why ? <Btn icon="sync" kind="main" onClick={() => void start()}>重新生成</Btn> : <Icon n="sync" />}
        </div>
        <ol className="pair-steps">
          <li>让手机和这台电脑连着同一个 Wi-Fi。</li>
          <li>在手机上打开 AI-SING，进入“设置 → 手机同步”，点“扫码配对”。</li>
          <li>对准这个二维码。</li>
        </ol>
      </div>
      <p className="dialog-text pair-note">{why || (opened && !invite ? '这个配对码已经失效，请重新生成一个。' : 'Windows 如果弹出防火墙提示，请点“允许”，手机才连得上。配对码 5 分钟内有效，只能用一次。')}</p>
    </Dialog>
  )
}

/* ---------- 手机：扫码 ---------- */
/** 配对成功后关掉窗口。返回失败的原因。 */
const join = (text: string) => native!.syncPair(text).then((name) => (close(), useApp.getState().say(`已经和“${name}”配对，正在同步。`), ''), (e: Error) => e.message)
export function ScanDialog() {
  const video = useRef<HTMLVideoElement>(null)
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  useLayer(true, close)
  useEffect(() => {
    let off = false
    let stream: MediaStream | undefined
    const stop = () => stream?.getTracks().forEach((t) => t.stop())
    void (async () => {
      const [{ decodeQR }, cam] = await Promise.all([import('qr/decode.js'), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } })])
      stream = cam
      if (off) return stop()
      const v = video.current!
      v.srcObject = cam
      await v.play()
      const cv = document.createElement('canvas')
      const g = cv.getContext('2d', { willReadFrequently: true })!
      let old = ''
      while (!off) {
        const side = Math.min(v.videoWidth, v.videoHeight)
        if (side) {
          cv.width = cv.height = Math.min(720, side)
          g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, cv.width, cv.width)
          let text = ''
          try {
            text = decodeQR(g.getImageData(0, 0, cv.width, cv.width))
          } catch {} // 画面里没有二维码
          if (text && text !== old) {
            old = text
            setBusy(!!readInvite(text))
            setWhy(await join(text))
            setBusy(false)
          }
        }
        await new Promise((ok) => setTimeout(ok, 100))
      }
    })().catch((e: Error) => setWhy(e.name === 'NotAllowedError' ? '没有相机权限。请到手机设置里打开 AI-SING 的相机权限，或者直接用手机自带的相机扫。' : '相机打不开。可以用手机自带的相机扫这个二维码。'))
    return () => ((off = true), stop())
  }, [])
  return (
    <div className="scan" role="dialog" aria-modal="true" aria-label="扫码配对">
      <video ref={video} muted playsInline />
      <div className="scan-box" />
      <Btn icon="x" label="关闭" className="scan-x" onClick={close} />
      <div className="scan-text" role="status">
        <b>{busy ? '正在配对…' : '对准电脑上的二维码'}</b>
        <p>{why || '在电脑版的“设置 → 手机同步”里点“显示配对码”'}</p>
      </div>
    </div>
  )
}
/** 用手机自带的相机扫码，或者点了配对链接。别的网页也能发起，所以要用户点头。 */
export function LinkDialog({ url }: { url: string }) {
  const [busy, setBusy] = useState(false)
  const [why, setWhy] = useState('')
  const invite = readInvite(url)
  if (!invite)
    return (
      <Dialog title="打不开这个链接">
        <p className="dialog-text">这不是 AI-SING 的配对码，或者内容不完整。请在电脑版的“设置 → 手机同步”里重新显示一个。</p>
        <div className="row end"><Btn kind="main" onClick={close}>知道了</Btn></div>
      </Dialog>
    )
  return (
    <Dialog title="和这台电脑配对？">
      <div className="paired">
        <span className="paired-ok"><Icon n="desk" /></span>
        <b>{invite.name}</b>
        <p>{why || '配对以后，喜欢、收藏夹、歌词、译文、生词和学习进度会和它同步。只有配对码是你自己电脑上显示的，才点配对。'}</p>
      </div>
      <div className="row end">
        <Btn onClick={close}>取消</Btn>
        <Btn kind="main" disabled={busy} onClick={() => (setBusy(true), void join(url).then((w) => (setWhy(w), setBusy(false))))}>{busy ? '正在配对…' : '配对'}</Btn>
      </div>
    </Dialog>
  )
}

/* ---------- 传歌 ---------- */
/** 收藏夹和“我喜欢的”上面的按钮：把整个列表传到另一台设备。 */
export function CarryAll({ ids }: { ids: string[] }) {
  const { peers, offers } = useSync()
  const songs = useCatalog((s) => s.songs)
  const jobs = useDownloads()
  if (!peers.length) return null
  const here = ids.filter((id) => songs[id]?.have?.length && !jobs[id])
  if (!phone) return here.length > 0 && <Btn icon="phone" onClick={() => give(here)}>传到手机</Btn>
  const down = ids.filter((id) => offers[id] && !songs[id]?.have?.length && !jobs[id])
  const up = peers[0].online ? here.filter((id) => !offers[id]) : []
  return (
    <>
      {down.length > 0 && <Btn icon="download" onClick={() => take(down)}>从电脑传 {down.length} 首</Btn>}
      {up.length > 0 && <Btn icon="upload" onClick={() => give(up)}>传到电脑 {up.length} 首</Btn>}
    </>
  )
}
const MOST = 200
export function FromPc() {
  const offers = useSync((s) => s.offers)
  const songs = useCatalog((s) => s.songs)
  const { liked, folders, quality } = useApp()
  const [q, setQ] = useState('')
  const [on, setOn] = useState<ReadonlySet<string>>(new Set())
  const all = Object.values(offers).filter((o) => !songs[o.id]?.have?.length)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const list = all.filter((o) => words.every((w) => `${o.title} ${o.artist}`.toLowerCase().includes(w)))
  const sizeOf = (o: Offer) => o.files.find((f) => f.tier === nearest(quality, o.files.map((x) => x.tier)))!.size
  const picked = all.filter((o) => on.has(o.id))
  const flip = (ids: string[]) => {
    const next = new Set(on)
    const full = ids.every((id) => next.has(id))
    for (const id of ids) full ? next.delete(id) : next.add(id)
    setOn(next)
  }
  const free = new Set(all.map((o) => o.id))
  const groups = [{ id: 'liked', name: '我喜欢的', tracks: liked }, ...folders].map((f) => ({ ...f, tracks: f.tracks.filter((id) => free.has(id)) })).filter((f) => f.tracks.length)
  return (
    <Dialog title="从电脑传歌" wide>
      {!all.length ? (
        <p className="dialog-text">{Object.keys(offers).length ? '电脑上的歌，手机里都有了。' : '电脑的音乐库里还没有歌曲文件。'}</p>
      ) : (
        <div className="from-pc">
          <input className="input" type="search" aria-label="找歌" placeholder={`在 ${all.length} 首歌里找`} value={q} onChange={(e) => setQ(e.target.value)} />
          {groups.length > 0 && !q && (
            <div className="picks">
              {groups.map((f) => <button key={f.id} type="button" className="pick" aria-pressed={f.tracks.every((id) => on.has(id))} onClick={() => flip(f.tracks)}><Icon n={f.id === 'liked' ? 'heart' : 'folder'} />{f.name} {f.tracks.length} 首</button>)}
            </div>
          )}
          <ul>
            {list.slice(0, MOST).map((o) => (
              <li key={o.id}>
                <button type="button" role="checkbox" aria-checked={on.has(o.id)} onClick={() => flip([o.id])}>
                  <i className="tick"><Icon n="check" /></i>
                  <span><b>{o.title}</b><small>{[o.artist, o.dur && mmss(o.dur)].filter(Boolean).join(' · ')}</small></span>
                  <small className="num">{mb(sizeOf(o))}</small>
                </button>
              </li>
            ))}
            {!list.length && <li className="dialog-text">没有找到这首歌。</li>}
            {list.length > MOST && <li className="dialog-text">还有 {list.length - MOST} 首，输入歌名可以找到。</li>}
          </ul>
        </div>
      )}
      <div className="row end">
        {all.length > 0 && <Btn onClick={() => flip(list.map((o) => o.id))}>{list.every((o) => on.has(o.id)) ? '全不选' : '全选'}</Btn>}
        {all.length ? (
          <Btn icon="download" kind="main" disabled={!picked.length} onClick={() => (close(), take(picked.map((o) => o.id)))}>
            {picked.length ? `传 ${picked.length} 首（${mb(picked.reduce((n, o) => n + sizeOf(o), 0))}）` : '传到手机'}
          </Btn>
        ) : <Btn kind="main" onClick={close}>知道了</Btn>}
      </div>
    </Dialog>
  )
}
