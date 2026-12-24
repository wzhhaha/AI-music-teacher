import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Calls, Native } from '../src/core/api'
import { CALLS } from '../src/core/api'

const calls = Object.fromEntries(
  CALLS.map((name) => [
    name,
    async (...args: unknown[]) => {
      const r = await ipcRenderer.invoke('call', name, args)
      if (r.error) throw new Error(r.error)
      return r.ok
    },
  ]),
)
const native: Omit<Native, keyof Calls> = {
  // 桌面歌词窗口用不到音乐库，不读
  boot: location.pathname === '/desk.html' ? null : ipcRenderer.sendSync('boot'),
  save: (key, value) => ipcRenderer.send('save', key, value),
  tone: (tone) => ipcRenderer.send('tone', tone),
  shell: (s) => ipcRenderer.send('shell', s),
  desk: (line) => ipcRenderer.send('desk', line),
  deskDo: (what) => ipcRenderer.send('deskDo', what),
  pathOf: (file) => webUtils.getPathForFile(file),
  on(event, fn) {
    const h = (_: unknown, name: string, data: any) => void (name === event && fn(data))
    ipcRenderer.on('event', h)
    return () => ipcRenderer.off('event', h)
  },
}
contextBridge.exposeInMainWorld('native', { ...calls, ...native })
