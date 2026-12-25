// 双平台（网易云音乐 / QQ 音乐）歌单与每日推荐详情页：播放全部、多选勾选、按歌单名自动建夹批量下载与实时进度面板。
import { useEffect, useState } from 'react'
import { native, remember, useTrack } from '../catalog'
import {
  PLATFORM_NAME,
  STREAM_QUALITIES,
  type PlatformId,
  type PlatformPlaylist,
  type StreamQuality,
} from '../core/platforms'
import { formatFileSize, remoteImgUrl, startBatchDownload, usePlatforms } from '../platforms'
import { go, player, useApp, usePlayer, useRoute } from '../store'
import { attempt, Btn, Select, Switch, TrackRow } from '../ui/bits'
import { Icon } from '../ui/Icon'

/** 复用型批量下载进度条面板（歌单页与搜索页共用）。 */
export function BatchDownloadPanel() {
  const batch = usePlatforms((s) => s.batch)
  const [expanded, setExpanded] = useState(false)
  if (!batch.items.length) return null
  const active = batch.items.filter((i) => i.status === 'downloading' || i.status === 'pending').length
  return (
    <section className="batch-panel panel" aria-label="批量下载任务">
      <header className="row spread">
        <div className="batch-sum">
          <Icon n="download" />
          <b>{batch.running ? `正在批量下载（进行中 ${active}）` : '批量下载已完成'}</b>
          <span className="tag good">成功 {batch.done}</span>
          {batch.skipped > 0 && <span className="tag">跳过 {batch.skipped}</span>}
          {batch.failed > 0 && <span className="tag warn">失败 {batch.failed}</span>}
          <small>共 {batch.total} 首 · 保存至下载目录并自动入库</small>
        </div>
        <div className="row">
          {batch.running ? (
            <Btn danger icon="x" onClick={() => attempt(native?.streamCancelDownload())}>取消全部</Btn>
          ) : (
            <>
              {batch.failed > 0 && <Btn icon="refresh" onClick={() => attempt(native?.streamRetryFailed())}>重试失败</Btn>}
              <Btn kind="ghost" onClick={() => attempt(native?.streamClearDownload())}>清空记录</Btn>
            </>
          )}
          <Btn kind="ghost" icon={expanded ? 'x' : 'list'} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起明细' : '查看明细'}
          </Btn>
        </div>
      </header>
      <progress className="batch-bar" max={Math.max(1, batch.total)} value={batch.done + batch.skipped + batch.failed} />
      {expanded && (
        <ul className="batch-list">
          {batch.items.map((it) => (
            <li key={it.id}>
              <span className="batch-name">
                <b>{it.title}</b>
                <small>{it.artist} · {PLATFORM_NAME[it.platform]}</small>
              </span>
              <span className="batch-msg">
                {it.status === 'downloading' && <progress max={100} value={it.percent} />}
                <small className={it.status === 'failed' ? 'txt-bad' : it.status === 'done' ? 'txt-ok' : ''}>
                  {it.message}{it.total > 0 && it.status === 'downloading' ? ` (${formatFileSize(it.got)} / ${formatFileSize(it.total)})` : ''}
                </small>
              </span>
              <span className={'tag' + (it.status === 'done' ? ' good' : it.status === 'failed' ? ' warn' : '')}>
                {{ pending: '等待', downloading: `${it.percent}%`, done: it.format?.toUpperCase() || '完成', skipped: '跳过', failed: '失败', cancelled: '已取消' }[it.status]}
              </span>
              {it.outputPath && (
                <Btn icon="folder" label="打开所在文件夹" onClick={() => attempt(native?.convertReveal(it.outputPath!))} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function SelectableTrackRow({ id, list, selected, onToggle }: { id: string; list: string[]; selected: boolean; onToggle: () => void }) {
  const t = useTrack(id)
  const playing = usePlayer((s) => s.trackId === id && s.playing)
  return (
    <li className={'track sel-track' + (selected ? ' checked' : '')}>
      <button type="button" className="sel-box" role="checkbox" aria-checked={selected} aria-label={`勾选 ${t.title}`} onClick={onToggle}>
        <span className="tick"><Icon n="check" /></span>
      </button>
      <button type="button" className="track-main" onClick={onToggle}>
        <b>{t.title}{t.real?.isVip && <span className="tag vip-tag">VIP</span>}</b>
        <small>{t.artist}{t.real?.album ? ` · ${t.real.album}` : ''}</small>
      </button>
      <span className="track-q">{t.real?.hasHiRes ? 'Hi-Res' : t.real?.hasLossless ? '无损' : '标准'}</span>
      <Btn icon={playing ? 'pause' : 'play'} fill label="试听" onClick={() => void player.play(id, 0, list)} />
    </li>
  )
}

export function PlatformPlaylistPage() {
  const arg = useRoute((s) => s.arg ?? '')
  const [rawPlatform, rawId = ''] = arg.split(':')
  const platform: PlatformId = rawPlatform === 'qqmusic' ? 'qqmusic' : 'netease'
  const isDaily = rawId === 'daily'

  const [playlist, setPlaylist] = useState<PlatformPlaylist | null>(null)
  const [ids, setIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [makeSubfolder, setMakeSubfolder] = useState(true)
  const downloadQuality = useApp((s) => s.streamDownloadQuality)
  const [quality, setQuality] = useState<StreamQuality>(downloadQuality)

  useEffect(() => setQuality(downloadQuality), [downloadQuality])

  const load = async () => {
    if (!native) return
    setLoading(true)
    setErr('')
    setSelected(new Set())
    try {
      if (isDaily) {
        const songs = await native.platformDaily(platform)
        remember(songs)
        setPlaylist({
          platform,
          id: 'daily',
          name: '每日推荐',
          coverImgUrl: songs[0]?.art || '',
          trackCount: songs.length,
          creatorName: PLATFORM_NAME[platform],
          subscribed: false,
        })
        setIds(songs.map((s) => s.id))
      } else {
        const detail = await native.platformPlaylistTracks(platform, rawId)
        remember(detail.songs)
        setPlaylist(detail.playlist)
        setIds(detail.songs.map((s) => s.id))
      }
    } catch (e) {
      setErr((e as Error).message || '加载歌单失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [platform, rawId])

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })

  const selectAll = () => setSelected(selected.size === ids.length ? new Set() : new Set(ids))

  const downloadList = (targetIds: string[]) => {
    if (!targetIds.length) return
    const sub = makeSubfolder && playlist?.name ? playlist.name : ''
    void startBatchDownload(targetIds, { quality, subfolder: sub })
  }

  const qualityOptions = STREAM_QUALITIES.map((q): [StreamQuality, string] => [q.id, `${q.short} · ${platform === 'netease' ? q.neteaseName : q.qqName}`])

  return (
    <div className="page">
      <div className="row spread">
        <Btn icon="undo" kind="ghost" onClick={() => go('discover')}>返回发现</Btn>
        <Btn icon="refresh" disabled={loading} onClick={() => void load()}>刷新歌单</Btn>
      </div>

      {playlist && (
        <header className="folder-head panel pl-head">
          {playlist.coverImgUrl ? (
            <img className="cover pl-cover" src={remoteImgUrl(playlist.coverImgUrl)} alt={playlist.name} />
          ) : (
            <span className="folder-art pl-cover"><Icon n="lyrics" /></span>
          )}
          <div className="pl-meta">
            <div className="row">
              <span className={'tag plat-tag-' + platform}>{PLATFORM_NAME[platform]}</span>
              <small>{playlist.creatorName ? `${playlist.creatorName} · ` : ''}{ids.length || playlist.trackCount} 首</small>
            </div>
            <h1>{playlist.name}</h1>
            <div className="row">
              <Btn icon="play" fill kind="main" disabled={!ids.length} onClick={() => void player.play(ids[0], 0, ids)}>播放全部</Btn>
              <Btn icon="download" disabled={!ids.length} onClick={() => downloadList(ids)}>下载全部 {ids.length} 首</Btn>
              <Btn icon="list" on={selectMode} disabled={!ids.length} onClick={() => setSelectMode(!selectMode)}>
                {selectMode ? '退出多选' : '多选下载'}
              </Btn>
            </div>
            <div className="row pl-opts">
              <Select label="本次下载音质" value={quality} options={qualityOptions} onChange={setQuality} />
              <Switch on={makeSubfolder} onChange={() => setMakeSubfolder(!makeSubfolder)}>按歌单名自动建子夹</Switch>
            </div>
          </div>
        </header>
      )}

      <BatchDownloadPanel />

      {selectMode && ids.length > 0 && (
        <div className="strip sel-bar">
          <p>已选 <b>{selected.size}</b> / {ids.length} 首（自动跳过仅返回 30 秒试听的 VIP 曲目）</p>
          <div className="row">
            <Btn onClick={selectAll}>{selected.size === ids.length ? '取消全选' : '全选'}</Btn>
            <Btn kind="main" icon="download" disabled={!selected.size} onClick={() => downloadList([...selected])}>
              下载已选 {selected.size} 首
            </Btn>
          </div>
        </div>
      )}

      {loading ? (
        <ul className="tracks panel" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => (
            <li key={i} className="track ghost"><i className="cover" /><span><i /><i /></span></li>
          ))}
        </ul>
      ) : err ? (
        <div className="notice bad row spread">
          <span>{err}</span>
          <div className="row">
            <Btn onClick={() => useApp.getState().set({ modal: { type: 'platformLogin', platform } })}>重新登录</Btn>
            <Btn icon="refresh" onClick={() => void load()}>重试</Btn>
          </div>
        </div>
      ) : ids.length ? (
        <ul className="tracks panel">
          {selectMode
            ? ids.map((id) => <SelectableTrackRow key={id} id={id} list={ids} selected={selected.has(id)} onToggle={() => toggle(id)} />)
            : ids.map((id) => <TrackRow key={id} id={id} list={ids} />)}
        </ul>
      ) : (
        <div className="empty">
          <Icon n="lyrics" />
          <h2>这个歌单里还没有歌曲</h2>
        </div>
      )}
    </div>
  )
}
