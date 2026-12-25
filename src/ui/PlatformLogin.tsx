// 统一双平台登录弹窗：支持网易云音乐（App 扫码 + MUSIC_U Cookie）与 QQ 音乐（QQ 扫码 + uin/qqmusic_key Cookie）。
import encodeQR from 'qr'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { native } from '../catalog'
import { PLATFORM_NAME, type PlatformId, type PlatformQrKey, type PlatformQrPoll } from '../core/platforms'
import { loadDailySongs, loadPlatformPlaylists, remoteImgUrl, usePlatforms } from '../platforms'
import { useApp } from '../store'
import { Btn, Dialog, Seg } from './bits'
import { Icon } from './Icon'

const close = () => useApp.getState().set({ modal: null })

export function PlatformLoginDialog({ initial = 'netease' }: { initial?: PlatformId }) {
  const [platform, setPlatform] = useState<PlatformId>(initial)
  const [mode, setMode] = useState<'qr' | 'cookie'>('qr')
  const account = usePlatforms((s) => s.accounts[platform])
  return (
    <Dialog title={`${PLATFORM_NAME[platform]}登录`} wide>
      <div className="login-head">
        <Seg
          label="选择音乐平台"
          value={platform}
          onChange={(p) => setPlatform(p)}
          options={[['netease', '网易云音乐'], ['qqmusic', 'QQ 音乐']]}
        />
        <Seg
          label="登录方式"
          value={mode}
          onChange={setMode}
          options={[['qr', '扫码登录'], ['cookie', 'Cookie 登录']]}
        />
      </div>
      {account.loggedIn && account.user && (
        <div className="notice good login-current">
          <div className="login-user-mini">
            {account.user.avatarUrl ? <img className="avatar sm" src={remoteImgUrl(account.user.avatarUrl)} alt="" /> : <span className="avatar sm"><Icon n="user" /></span>}
            <span>当前已登录：<b>{account.user.nickname}</b>（{account.user.vipLabel}），再次登录将切换账号。</span>
          </div>
        </div>
      )}
      {mode === 'qr' ? <QrPanel key={platform} platform={platform} /> : <CookiePanel key={platform} platform={platform} />}
    </Dialog>
  )
}

function QrPanel({ platform }: { platform: PlatformId }) {
  const [qr, setQr] = useState<PlatformQrKey | null>(null)
  const [poll, setPoll] = useState<PlatformQrPoll | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const turn = useRef(0)

  const refresh = async () => {
    if (!native) return
    const mine = ++turn.current
    setLoading(true)
    setErr('')
    setPoll(null)
    setQr(null)
    try {
      const created = await native.platformQrCreate(platform)
      if (mine !== turn.current) return
      setQr(created)
      setLoading(false)
    } catch (e) {
      if (mine !== turn.current) return
      setErr((e as Error).message || '获取二维码失败')
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    return () => {
      turn.current++
    }
  }, [platform])

  useEffect(() => {
    if (!qr || !native) return
    let active = true
    const mine = turn.current
    const tick = async () => {
      try {
        const res = await native!.platformQrCheck(platform, qr.key)
        if (!active || mine !== turn.current) return
        setPoll(res)
        if (res.state === 'done') {
          useApp.getState().say(`${PLATFORM_NAME[platform]}登录成功${res.nickname ? `：${res.nickname}` : ''}`)
          void loadPlatformPlaylists(platform, true)
          if (platform === 'netease') void loadDailySongs(true)
          close()
          return
        }
        if (res.state === 'expired') return
        if (res.state === 'error') {
          setErr(res.message || '扫码登录失败，请刷新重试。')
          setPoll(null)
          return
        }
      } catch (e) {
        if (!active || mine !== turn.current) return
        setPoll(null)
        setErr((e as Error).message)
        return
      }
      if (active) timer = window.setTimeout(() => void tick(), 2000)
    }
    let timer = window.setTimeout(() => void tick(), 1800)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [qr, platform])

  const svg = useMemo(() => (qr?.qrUrl ? encodeQR(qr.qrUrl, 'svg', { border: 2 }) : ''), [qr?.qrUrl])
  const expired = poll?.state === 'expired'
  const scanned = poll?.state === 'scanned'

  return (
    <div className="login-body">
      <div className="pair">
        <div className={'pair-qr login-qr' + (loading || err ? ' off' : '')}>
          {loading ? (
            <Icon n="sync" />
          ) : qr?.qrImage ? (
            <img src={qr.qrImage} alt={`${PLATFORM_NAME[platform]}登录二维码`} />
          ) : svg ? (
            <div dangerouslySetInnerHTML={{ __html: svg }} />
          ) : (
            <Icon n="x" />
          )}
          {(expired || err) && (
            <button type="button" className="qr-mask" onClick={() => void refresh()}>
              <Icon n="refresh" />
              <span>{expired ? '二维码已过期，点击刷新' : '点击重试'}</span>
            </button>
          )}
        </div>
        <div className="login-side">
          <ol className="pair-steps">
            {platform === 'netease' ? (
              <>
                <li><span>打开手机上的 <b>网易云音乐 App</b></span></li>
                <li><span>点击左上角菜单 → <b>扫一扫</b> 扫描左侧二维码</span></li>
                <li><span>在手机上确认授权，本软件直连网易云官方接口完成登录</span></li>
              </>
            ) : (
              <>
                <li><span>打开手机上的 <b>手机 QQ</b>（暂不支持微信扫码）</span></li>
                <li><span>使用右上角 <b>扫一扫</b> 扫描左侧二维码</span></li>
                <li><span>确认 QQ 互联授权后，自动换取并保存 QQ 音乐登录凭证</span></li>
              </>
            )}
          </ol>
          <div className="login-status">
            {err ? (
              <p className="notice bad">{err}</p>
            ) : scanned ? (
              <p className="notice good">
                {poll?.avatarUrl && <img className="avatar xs" src={remoteImgUrl(poll.avatarUrl)} alt="" />}
                <span>{poll?.nickname ? `${poll.nickname}：` : ''}{poll?.message || '已扫码，请在手机上确认登录…'}</span>
              </p>
            ) : (
              <p className="notice">{poll?.message || (loading ? '正在生成二维码…' : '等待扫码中…')}</p>
            )}
            <div className="row">
              <Btn icon="refresh" disabled={loading} onClick={() => void refresh()}>刷新二维码</Btn>
            </div>
          </div>
        </div>
      </div>
      <p className="dialog-note">直连官方接口，无需任何第三方中转服务器；登录凭证仅用 Windows 系统加密保存在本机，不会跨设备同步。</p>
    </div>
  )
}

function CookiePanel({ platform }: { platform: PlatformId }) {
  const [cookie, setCookie] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!native || !cookie.trim()) return
    setBusy(true)
    setErr('')
    try {
      const acc = await native.platformCookieLogin(platform, cookie.trim())
      useApp.getState().say(`${PLATFORM_NAME[platform]}登录成功：${acc.user?.nickname ?? ''}`)
      void loadPlatformPlaylists(platform, true)
      if (platform === 'netease') void loadDailySongs(true)
      close()
    } catch (error) {
      setErr((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack login-body" onSubmit={(e) => void submit(e)}>
      <label className="field">
        {platform === 'netease' ? '粘贴 MUSIC_U 或完整 Cookie' : '粘贴 QQ 音乐 Cookie（含 uin 与 qqmusic_key / qm_keyst）'}
        <textarea
          className="input cookie-input"
          rows={5}
          value={cookie}
          onChange={(e) => setCookie(e.target.value)}
          spellCheck={false}
          placeholder={
            platform === 'netease'
              ? '可直接粘贴纯 MUSIC_U token，或浏览器开发者工具里复制的完整 Cookie 字符串，例如：\nMUSIC_U=xxxx; __csrf=yyyy;'
              : '请粘贴 y.qq.com 登录后的 Cookie 字符串（需含 uin 与 qqmusic_key / qm_keyst），例如：\nuin=123456789; qqmusic_key=Q_H_L_xxxx;'
          }
          required
        />
        <small>仅加密保存在本机，用于直接向{PLATFORM_NAME[platform]}获取个人歌单、同步双语歌词及对应会员音质直链。</small>
      </label>
      {err && <p className="notice bad" role="alert">{err}</p>}
      <div className="row end">
        <Btn onClick={close}>取消</Btn>
        <button type="submit" className="btn btn-main" disabled={busy || !cookie.trim()}>
          <span>{busy ? '正在验证…' : '验证并登录'}</span>
        </button>
      </div>
    </form>
  )
}
