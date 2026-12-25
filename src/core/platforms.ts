// 网易云音乐 + QQ 音乐双平台登录、搜歌播放下载、统一音质与本地 NCM/QMC 无损转换共用类型。
import type { Song, Tier } from './song'

export type PlatformId = 'netease' | 'qqmusic'

export const PLATFORM_NAME: Record<PlatformId, string> = {
  netease: '网易云音乐',
  qqmusic: 'QQ 音乐',
}

export type NeteaseLevel =
  | 'jymaster'
  | 'sky'
  | 'jyeffect'
  | 'hires'
  | 'lossless'
  | 'exhigh'
  | 'higher'
  | 'standard'

export type StreamQuality =
  | 'master'
  | 'atmos'
  | 'spatial'
  | 'hires'
  | 'lossless'
  | 'exhigh'
  | 'higher'
  | 'standard'

export interface QqFileSpec {
  prefix: string
  ext: 'flac' | 'mp3' | 'ogg' | 'm4a'
  code: string
  label: string
  br: number
  vsIdx?: number
}

export interface StreamQualityMeta {
  id: StreamQuality
  name: string
  short: string
  note: string
  neteaseLevel: NeteaseLevel
  neteaseName: string
  qqName: string
  qqSpecs: readonly QqFileSpec[]
  lossless: boolean
  tier: Tier
}

export const QQ_SPECS = {
  AI00: { prefix: 'AI00', ext: 'flac', code: 'AI00', label: '臻品母带 Master', br: 2304000, vsIdx: 3 } as QqFileSpec,
  Q000: { prefix: 'Q000', ext: 'flac', code: 'Q000', label: '臻品音质 2.0', br: 1411000, vsIdx: 4 } as QqFileSpec,
  Q001: { prefix: 'Q001', ext: 'flac', code: 'Q001', label: '臻品全景声 5.1', br: 1411000 } as QqFileSpec,
  RS01: { prefix: 'RS01', ext: 'flac', code: 'RS01', label: 'Hi-Res 无损', br: 1411000 } as QqFileSpec,
  F000: { prefix: 'F000', ext: 'flac', code: 'F000', label: '无损音质 SQ', br: 999000 } as QqFileSpec,
  M800: { prefix: 'M800', ext: 'mp3', code: 'M800', label: '极高音质 HQ 320k', br: 320000 } as QqFileSpec,
  O800: { prefix: 'O800', ext: 'ogg', code: 'O800', label: '高品质 OGG 320k', br: 320000 } as QqFileSpec,
  O600: { prefix: 'O600', ext: 'ogg', code: 'O600', label: '较高 OGG 192k', br: 192000 } as QqFileSpec,
  M500: { prefix: 'M500', ext: 'mp3', code: 'M500', label: '标准音质 128k', br: 128000 } as QqFileSpec,
  C400: { prefix: 'C400', ext: 'm4a', code: 'C400', label: '流畅音质 AAC', br: 96000 } as QqFileSpec,
} as const

export const STREAM_QUALITIES: readonly StreamQualityMeta[] = [
  {
    id: 'master',
    name: '超清母带 / 臻品母带',
    short: '母带',
    note: 'Master · FLAC 24bit/192kHz',
    neteaseLevel: 'jymaster',
    neteaseName: '超清母带',
    qqName: '臻品母带',
    qqSpecs: [QQ_SPECS.AI00, QQ_SPECS.Q000, QQ_SPECS.Q001, QQ_SPECS.F000, QQ_SPECS.M800, QQ_SPECS.O800, QQ_SPECS.O600, QQ_SPECS.M500, QQ_SPECS.C400],
    lossless: true,
    tier: 'flac',
  },
  {
    id: 'atmos',
    name: '沉浸环绕 / 臻品全景声',
    short: '环绕',
    note: 'Sky / Atmos · FLAC',
    neteaseLevel: 'sky',
    neteaseName: '沉浸环绕声',
    qqName: '臻品全景声',
    qqSpecs: [QQ_SPECS.Q001, QQ_SPECS.Q000, QQ_SPECS.F000, QQ_SPECS.M800, QQ_SPECS.O800, QQ_SPECS.O600, QQ_SPECS.M500, QQ_SPECS.C400],
    lossless: true,
    tier: 'flac',
  },
  {
    id: 'spatial',
    name: '高清环绕 / 臻品音质',
    short: '高清环绕',
    note: 'Spatial · FLAC',
    neteaseLevel: 'jyeffect',
    neteaseName: '高清环绕声',
    qqName: '臻品音质 2.0',
    qqSpecs: [QQ_SPECS.Q000, QQ_SPECS.Q001, QQ_SPECS.F000, QQ_SPECS.M800, QQ_SPECS.O800, QQ_SPECS.O600, QQ_SPECS.M500, QQ_SPECS.C400],
    lossless: true,
    tier: 'flac',
  },
  {
    id: 'hires',
    name: 'Hi-Res 无损',
    short: 'Hi-Res',
    note: 'Hi-Res · 高解析度 FLAC',
    neteaseLevel: 'hires',
    neteaseName: 'Hi-Res 无损',
    qqName: 'Hi-Res 无损',
    qqSpecs: [QQ_SPECS.RS01, QQ_SPECS.Q000, QQ_SPECS.F000, QQ_SPECS.M800, QQ_SPECS.O800, QQ_SPECS.O600, QQ_SPECS.M500, QQ_SPECS.C400],
    lossless: true,
    tier: 'flac',
  },
  {
    id: 'lossless',
    name: '无损音质 SQ',
    short: '无损 SQ',
    note: 'SQ · FLAC 无损',
    neteaseLevel: 'lossless',
    neteaseName: '无损音质 SQ',
    qqName: '无损 FLAC',
    qqSpecs: [QQ_SPECS.F000, QQ_SPECS.M800, QQ_SPECS.O800, QQ_SPECS.O600, QQ_SPECS.M500, QQ_SPECS.C400],
    lossless: true,
    tier: 'flac',
  },
  {
    id: 'exhigh',
    name: '极高音质 HQ',
    short: '极高 320k',
    note: 'HQ · MP3 320 kbps',
    neteaseLevel: 'exhigh',
    neteaseName: '极高音质 320k',
    qqName: 'HQ 极高 320k',
    qqSpecs: [QQ_SPECS.M800, QQ_SPECS.O800, QQ_SPECS.O600, QQ_SPECS.M500, QQ_SPECS.C400],
    lossless: false,
    tier: 'high',
  },
  {
    id: 'higher',
    name: '较高音质',
    short: '较高 192k',
    note: 'MP3 / OGG 192 kbps',
    neteaseLevel: 'higher',
    neteaseName: '较高音质 192k',
    qqName: '较高 192k',
    qqSpecs: [QQ_SPECS.O600, QQ_SPECS.M800, QQ_SPECS.M500, QQ_SPECS.C400],
    lossless: false,
    tier: 'high',
  },
  {
    id: 'standard',
    name: '标准音质',
    short: '标准 128k',
    note: 'MP3 128 kbps',
    neteaseLevel: 'standard',
    neteaseName: '标准音质 128k',
    qqName: '标准 128k',
    qqSpecs: [QQ_SPECS.M500, QQ_SPECS.O600, QQ_SPECS.C400],
    lossless: false,
    tier: 'std',
  },
] as const

export const STREAM_QUALITY_MAP = Object.fromEntries(STREAM_QUALITIES.map((q) => [q.id, q])) as Record<StreamQuality, StreamQualityMeta>

const NETEASE_TO_QUALITY: Record<string, StreamQuality> = Object.fromEntries(STREAM_QUALITIES.map((q) => [q.neteaseLevel, q.id]))

export function isStreamQuality(v: unknown): v is StreamQuality {
  return typeof v === 'string' && v in STREAM_QUALITY_MAP
}

export function qualityForPlatform(q: StreamQuality, platform: PlatformId): string {
  const m = STREAM_QUALITY_MAP[q]
  return platform === 'netease' ? m.neteaseName : m.qqName
}

export function qualityToNeteaseLevel(q: StreamQuality): NeteaseLevel {
  return (STREAM_QUALITY_MAP[q] ?? STREAM_QUALITY_MAP.lossless).neteaseLevel
}

export function qualityToTier(q: StreamQuality | string): Tier {
  if (isStreamQuality(q)) return STREAM_QUALITY_MAP[q].tier
  if (q in NETEASE_TO_QUALITY) return STREAM_QUALITY_MAP[NETEASE_TO_QUALITY[q]].tier
  if (/flac|AI00|Q000|Q001|RS01|F000/i.test(q)) return 'flac'
  if (/320|192|M800|O800|O600|exhigh|higher/i.test(q)) return 'high'
  return 'std'
}

export function formatActualLevelLabel(level: string, platform: PlatformId): string {
  if (platform === 'netease') {
    const q = NETEASE_TO_QUALITY[level]
    return q ? STREAM_QUALITY_MAP[q].neteaseName : level
  }
  const hit = Object.values(QQ_SPECS).find((s) => s.code === level || s.prefix === level)
  return hit ? hit.label : level
}

export function neteaseSongId(id: string): number | null {
  if (!id.startsWith('ne:')) return null
  const n = Number(id.slice(3))
  return Number.isFinite(n) && n > 0 ? n : null
}

export function qqSongMid(id: string): string | null {
  if (!id.startsWith('qq:')) return null
  const mid = id.slice(3).trim()
  return mid || null
}

export function platformOfSongId(id: string): PlatformId | null {
  if (id.startsWith('ne:')) return 'netease'
  if (id.startsWith('qq:')) return 'qqmusic'
  return null
}

/* ---------- 账号与扫码 ---------- */
export interface PlatformUser {
  userId: string
  nickname: string
  avatarUrl: string
  vipType: number
  vipLabel: string
  signature: string
}

export interface PlatformAccount {
  platform: PlatformId
  loggedIn: boolean
  user: PlatformUser | null
}

export type PlatformAccounts = Record<PlatformId, PlatformAccount>

export const EMPTY_ACCOUNTS: PlatformAccounts = {
  netease: { platform: 'netease', loggedIn: false, user: null },
  qqmusic: { platform: 'qqmusic', loggedIn: false, user: null },
}

export interface PlatformQrKey {
  platform: PlatformId
  key: string
  qrUrl?: string // 网易云：前端用 qr 包渲染 SVG
  qrImage?: string // QQ 音乐：ptqrshow 返回的 data:image/png;base64,...
}

export interface PlatformQrPoll {
  state: 'waiting' | 'scanned' | 'expired' | 'done' | 'error'
  code: number
  message: string
  nickname?: string
  avatarUrl?: string
  account?: PlatformAccount
}

/* ---------- 歌单与在线播放 ---------- */
export interface PlatformPlaylist {
  platform: PlatformId
  id: string
  dirid?: number
  name: string
  coverImgUrl: string
  trackCount: number
  creatorName: string
  subscribed: boolean
  specialType?: number
}

export interface PlatformPlaylistDetail {
  playlist: PlatformPlaylist
  songs: Song[]
}

export interface StreamPlayMeta {
  songId: string
  platform: PlatformId
  requestedQuality: StreamQuality
  actualLevel: string
  actualName: string
  type: string
  br: number
  size: number
  isTrial: boolean
}

/* ---------- 统一批量下载 ---------- */
export type ConvertNamingMode = 'original' | 'artist-title' | 'title'
export type ConvertOutputMode = 'custom' | 'source'

export interface StreamDownloadOptions {
  quality: StreamQuality
  subfolder?: string
  namingMode?: ConvertNamingMode
  writeMetadata?: boolean
  skipExisting?: boolean
  allowTrialDownload?: boolean
}

export interface StreamBatchItem {
  id: string
  platform: PlatformId
  title: string
  artist: string
  status: 'pending' | 'downloading' | 'done' | 'skipped' | 'failed' | 'cancelled'
  percent: number
  got: number
  total: number
  format?: string
  level?: string
  outputPath?: string
  message: string
}

export interface StreamBatchState {
  running: boolean
  total: number
  done: number
  skipped: number
  failed: number
  items: StreamBatchItem[]
}

/* ---------- 本地无损转换（NCM + QMCv1 + QMCv2） ---------- */
export type ConvertKind = 'ncm' | 'qmcv1' | 'qmcv2'

export interface ConvertOptions {
  outputMode: ConvertOutputMode
  outputDir: string
  preserveStructure: boolean
  namingMode: ConvertNamingMode
  skipExisting: boolean
  writeMetadata: boolean
  autoImport: boolean
}

export interface ConvertTaskItem {
  id: string
  kind: ConvertKind
  sourceExt: string
  filePath: string
  fileName: string
  baseName: string
  rootDir: string
  relativeDir: string
  fileSize: number
  format: 'mp3' | 'flac' | 'ogg' | 'm4a'
  musicId: number | null
  qqSongId: number | null
  title: string
  artist: string
  album: string
  durationMs: number
  bitrate: number
  hasCover: boolean
  coverDataUrl: string
  needsEkey?: boolean
  manualEkey?: string
  inspectError: string | null
  status: 'pending' | 'converting' | 'done' | 'skipped' | 'failed'
  percent: number
  outputPath?: string
  outputSize?: number
  message: string
  timestamp?: string
}

export interface ConvertQueueState {
  running: boolean
  items: ConvertTaskItem[]
}
