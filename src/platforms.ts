// 双平台（网易云音乐 + QQ 音乐）账号、歌单、实时音质、批量下载与本地无损转换前端状态。
import { create } from 'zustand'
import { native, phone, remember } from './catalog'
import {
  EMPTY_ACCOUNTS,
  type ConvertQueueState,
  type PlatformAccounts,
  type PlatformId,
  type PlatformPlaylist,
  type StreamBatchState,
  type StreamDownloadOptions,
  type StreamPlayMeta,
} from './core/platforms'
import type { Song } from './core/song'
import { useApp } from './store'

export const EMPTY_BATCH: StreamBatchState = { running: false, total: 0, done: 0, skipped: 0, failed: 0, items: [] }
export const EMPTY_CONVERT: ConvertQueueState = { running: false, items: [] }

/** 将外网头像与歌单封面统一经由主程序代理加载，严格遵守 CSP 策略。 */
export function remoteImgUrl(url?: string): string {
  if (!url) return ''
  if (url.startsWith('data:') || url.startsWith('media:') || url.startsWith('/_/')) return url
  const https = url.replace(/^http:\/\//i, 'https://')
  if (!native) return https
  return phone ? `/_/img?u=${encodeURIComponent(https)}` : `media://remote/?u=${encodeURIComponent(https)}`
}

interface PlatformsStore {
  accounts: PlatformAccounts
  playMeta: Record<string, StreamPlayMeta>
  batch: StreamBatchState
  convert: ConvertQueueState
  playlists: Partial<Record<PlatformId, PlatformPlaylist[]>>
  daily: Song[]
  loadingPlaylists: Partial<Record<PlatformId, boolean>>
  loadingDaily: boolean
}

export const usePlatforms = create<PlatformsStore>(() => ({
  accounts: native?.boot.platforms ?? EMPTY_ACCOUNTS,
  playMeta: {},
  batch: EMPTY_BATCH,
  convert: EMPTY_CONVERT,
  playlists: {},
  daily: [],
  loadingPlaylists: {},
  loadingDaily: false,
}))

const trialNotified = new Set<string>()
const recentPlayErrors = new Map<string, { reason: string; at: number }>()

native?.on('streamPlayError', ({ songId, reason }) => {
  if (songId && reason) recentPlayErrors.set(songId, { reason, at: Date.now() })
})

/** 读取主程序刚回报的在线播放失败原因（如 VIP 权限不足、无版权、数字专辑等），并在兜底时按账号状态给出明确提示。 */
export function takeStreamPlayError(song?: Song): string {
  if (!song) return ''
  const hit = recentPlayErrors.get(song.id)
  if (hit) {
    recentPlayErrors.delete(song.id)
    if (Date.now() - hit.at < 8000) return hit.reason
  }
  if (song.source === 'qqmusic') {
    const acc = usePlatforms.getState().accounts.qqmusic
    if (song.isVip) {
      if (!acc.loggedIn) return '这是 QQ 音乐 VIP 曲目，请先登录绿钻 / 超级会员账号'
      if ((acc.user?.vipType ?? 0) <= 0) return '这是 QQ 音乐 VIP 曲目，当前账号未开通绿钻 / 超级会员'
      return 'QQ 音乐未返回播放直链，该曲可能需单独购买数字专辑或受版权限制'
    }
    return 'QQ 音乐未返回播放直链，该曲可能无版权或需登录账号'
  }
  if (song.source === 'netease') {
    const acc = usePlatforms.getState().accounts.netease
    if (song.isPaidAlbum) return '这是网易云数字专辑曲目，需单独购买后才能播放'
    if (song.isVip) {
      if (!acc.loggedIn) return '这是网易云 VIP 曲目，请先登录黑胶 VIP 账号'
      if ((acc.user?.vipType ?? 0) <= 0) return '这是网易云 VIP 曲目，当前账号未开通黑胶 VIP'
      return '网易云未返回播放直链，该曲可能需单独购买数字专辑或受版权限制'
    }
    return '网易云未返回播放直链，该曲可能暂无版权或已下架'
  }
  return ''
}

native?.on('platformAccounts', (accounts) => {
  usePlatforms.setState({ accounts })
  // 登录状态变化时清理旧缓存歌单，便于拉取新账号歌单
  for (const p of ['netease', 'qqmusic'] as const) {
    if (!accounts[p].loggedIn) {
      usePlatforms.setState((s) => ({
        playlists: { ...s.playlists, [p]: undefined },
        ...(p === 'netease' ? { daily: [] } : {}),
      }))
    }
  }
})

native?.on('streamPlayMeta', (meta) => {
  usePlatforms.setState((s) => ({ playMeta: { ...s.playMeta, [meta.songId]: meta } }))
  if (meta.isTrial && !trialNotified.has(meta.songId)) {
    trialNotified.add(meta.songId)
    useApp.getState().say('当前账号仅返回 30 秒试听片段，登录对应平台 VIP / 绿钻账号可畅听完整无损版。')
  }
})

native?.on('streamBatch', (batch) => usePlatforms.setState({ batch }))
native?.on('convertQueue', (convert) => usePlatforms.setState({ convert }))

export async function refreshPlatformStatus() {
  if (!native) return EMPTY_ACCOUNTS
  const accounts = await native.platformStatus()
  usePlatforms.setState({ accounts })
  return accounts
}

export async function loadPlatformPlaylists(platform: PlatformId, force = false) {
  if (!native) return []
  const st = usePlatforms.getState()
  if (!force && st.playlists[platform]) return st.playlists[platform]!
  if (!st.accounts[platform].loggedIn) return []
  usePlatforms.setState((s) => ({ loadingPlaylists: { ...s.loadingPlaylists, [platform]: true } }))
  try {
    const list = await native.platformPlaylists(platform)
    usePlatforms.setState((s) => ({ playlists: { ...s.playlists, [platform]: list } }))
    return list
  } finally {
    usePlatforms.setState((s) => ({ loadingPlaylists: { ...s.loadingPlaylists, [platform]: false } }))
  }
}

export async function loadDailySongs(force = false) {
  if (!native) return []
  const st = usePlatforms.getState()
  if (!force && st.daily.length) return st.daily
  if (!st.accounts.netease.loggedIn) return []
  usePlatforms.setState({ loadingDaily: true })
  try {
    const list = await native.platformDaily('netease')
    remember(list)
    usePlatforms.setState({ daily: list })
    return list
  } finally {
    usePlatforms.setState({ loadingDaily: false })
  }
}

export async function startBatchDownload(ids: string[], opts?: Partial<StreamDownloadOptions>) {
  if (!native || !ids.length) return
  const quality = opts?.quality ?? useApp.getState().streamDownloadQuality
  await native.streamDownload(ids, {
    quality,
    subfolder: opts?.subfolder ?? '',
    namingMode: opts?.namingMode ?? 'artist-title',
    writeMetadata: opts?.writeMetadata ?? true,
    skipExisting: opts?.skipExisting ?? true,
    allowTrialDownload: opts?.allowTrialDownload ?? false,
  })
  useApp.getState().say(`已加入 ${ids.length} 首下载任务（默认音质：${quality}）`)
}

export function formatBitrate(br?: number): string {
  if (!br || br <= 0) return ''
  return br >= 1000 ? `${Math.round(br / 1000)} kbps` : `${br} bps`
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}
