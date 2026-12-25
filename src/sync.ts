// 手机同步在界面这边的部分：显示状态、合并对方的改动、发起传歌。
import { create } from 'zustand'
import { native, phone } from './catalog'
import { nearest } from './core/song'
import { merge, type Offer, type SyncState } from './core/sync'
import { refresh, useStudy } from './lesson'
import { useApp } from './store'

export const useSync = create<SyncState & { offers: Record<string, Offer> }>(() => ({ ...(native?.boot.sync ?? { peers: [], invite: null, paired: '', busy: false, why: '' }), offers: {} }))
native?.on('sync', (s) => useSync.setState(s))
native?.on('offers', (list) => useSync.setState({ offers: Object.fromEntries(list.map((o) => [o.id, o])) }))
// 主程序合并时，这里可能刚点过一次爱心还没存下去，所以用合并前的样子再合一次
native?.on('merged', (list) => useApp.setState((s) => Object.fromEntries(list.map(({ key, was, val }) => [key, merge(key, was, s[key as 'liked'], val)]))))
native?.on('lessons', (ids) => {
  for (const [id, { state }] of Object.entries(useStudy.getState())) if (state !== 'loading' && (ids.includes(id) || ids.includes('*'))) void refresh(id)
})

const { say } = useApp.getState()
const fail = (e: Error) => say(e.message)
/** 从电脑传过来，音质用设置里选的那一档。 */
export function take(ids: string[]) {
  const { offers } = useSync.getState()
  const { quality } = useApp.getState()
  native!.takeSongs(ids.flatMap((id) => (offers[id] ? [{ id, tier: nearest(quality, offers[id].files.map((f) => f.tier))! }] : []))).catch(fail)
}
/** 把这里的歌传给另一台设备。 */
export function give(ids: string[]) {
  const { peers } = useSync.getState()
  native!.giveSongs(ids).then(() => {
    if (!phone) say(peers.some((p) => p.online) ? `正在把 ${ids.length} 首歌传到手机。` : `${ids.length} 首歌已经排好，手机打开 AI-SING 就会开始传。`)
  }, fail)
}
