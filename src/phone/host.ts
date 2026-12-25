// 和安卓原生部分（android/app/src/main/java/…/Host.java）打交道的地方。
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/** 屏幕四边要留的空，单位是网页像素。 */
export type Room = Record<'t' | 'r' | 'b' | 'l', number>
export interface FileInfo {
  path: string
  name: string
  size: number
  mtime: number
}
export interface NetMsg {
  id: string
  status?: number
  headers?: Record<string, string>
  data?: string // base64
  got?: number
  total?: number
  saved?: string
  done?: boolean
  error?: string
}
export interface Ask {
  id: string
  url: string
  method?: string
  headers?: Record<string, string>
  body?: string
  upload?: string
  pin?: string
  quiet?: number // 多少毫秒收不到数据就放弃
  save?: { name: string; mime: string } | { own: string }
}
interface HostPlugin {
  fetch(o: Ask): Promise<void>
  halt(o: { id: string }): Promise<void>
  find(o: { id: string; port: number }): Promise<{ at?: string }>
  askAudio(): Promise<{ ok: boolean }>
  settings(): Promise<void>
  music(): Promise<{ files: FileInfo[] }>
  tree(o: { uri: string }): Promise<{ files: FileInfo[] }>
  stat(o: { path: string }): Promise<FileInfo>
  print(o: { path: string; size: number }): Promise<{ fp: string }>
  sha256(o: { path: string }): Promise<{ sum: string }>
  remove(o: { path: string }): Promise<{ ok: boolean }>
  write(o: { path: string; data: string }): Promise<void>
  cover(o: { path: string; data: string }): Promise<void>
  length(o: { path: string }): Promise<{ sec: number }>
  space(): Promise<{ free: number }>
  pick(o: { kind: 'music' | 'lyrics' | 'pack' | 'folder' }): Promise<{ files: FileInfo[]; uri?: string; name?: string }>
  unpack(o: { path: string; to: string; names: string[] }): Promise<void>
  seal(o: { text: string }): Promise<{ data: string }>
  unseal(o: { data: string }): Promise<{ text: string }>
  now(o: { title: string; artist: string; album: string; playing: boolean; pos: number; dur: number; rate: number; art?: string }): Promise<void>
  voices(): Promise<{ list: string[] }>
  speak(o: { text: string; lang: string; rate: number }): Promise<void>
  record(o: { text: string; lang: string; rate: number }): Promise<{ path: string }>
  hush(): Promise<void>
  hear(o: { dir: string; lang: string; wav: string }): Promise<{ text: string }>
  deaf(): Promise<void>
  open(o: { url: string }): Promise<void>
  leave(): Promise<void>
  tone(o: { dark: boolean }): Promise<void>
  awake(o: { on: boolean }): Promise<void>
  /** 界面画好了，可以收起启动画面。 */
  ready(): Promise<void>
  /** 状态栏、手势条和摄像头占了多少地方。之后有变化时由 room 事件通知。 */
  room(): Promise<Partial<Room>>
  addListener(event: 'room', fn: (m: Room) => void): Promise<PluginListenerHandle>
  addListener(event: 'net', fn: (m: NetMsg) => void): Promise<PluginListenerHandle>
  addListener(event: 'play', fn: (m: { what: 'play' | 'pause' | 'next' | 'prev' | 'seek'; at: number }) => void): Promise<PluginListenerHandle>
  addListener(event: 'link', fn: (m: { url: string }) => void): Promise<PluginListenerHandle>
  addListener(event: 'back' | 'resume', fn: () => void): Promise<PluginListenerHandle>
}
export const Host = registerPlugin<HostPlugin>('Host')

/** 立刻返回结果的那几个，读数据库就靠它。 */
interface Now {
  info(): string
  sha1(text: string): string
  here(path: string): boolean
  audio(): boolean
  sql(sql: string, args: string): string
}
export const now = (window as unknown as { AijcHost: Now }).AijcHost
export const info = JSON.parse(now.info()) as { sdk: number; name: string }

/** 手机里的文件、软件自己的文件，都用这个地址读。 */
export const fileUrl = (path: string, type = '') => `/_/file?u=${encodeURIComponent(path)}${type && `&t=${encodeURIComponent(type)}`}`
export const read = async (path: string) => {
  const r = await fetch(fileUrl(path))
  if (!r.ok) throw new Error('文件打不开。')
  return new Uint8Array(await r.arrayBuffer())
}

export function toBase64(data: Uint8Array): string {
  let s = ''
  for (let i = 0; i < data.length; i += 32768) s += String.fromCharCode(...data.subarray(i, i + 32768))
  return btoa(s)
}
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
