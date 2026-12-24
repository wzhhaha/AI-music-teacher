import { app, BrowserWindow, dialog, ipcMain, Menu, net, safeStorage, shell, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { ask, listModels, VENDORS, type Kind, type Provider } from '../src/core/ai'
import { CALLS, type Calls, type DeskDo, type DeskLine, type Events, type ShellState } from '../src/core/api'
import { findSong, siteOf } from '../src/core/find'
import { PACKS } from '../src/core/packs'
import { score, tokens, type Found } from '../src/core/song'
import { makeSources, type Json } from '../src/core/sources'
import { openDb } from './db'
import { lockedBy } from './files'
import { makeLessons } from './lessons'
import { makeSpeech } from './speech'
import { makeLibrary } from './library'
import { makeCovers, serve } from './media'
import { makeFollower } from './nowplaying'
import { makePacks } from './packs'
import { makeShell } from './shell'

const NAME = 'AI教唱'
const APP_ID = 'ai-jiaochang'
app.setName(NAME)
app.setAppUserModelId(APP_ID)
// 测试时换一个数据文件夹，不碰用户的真实数据
const testing = process.env.AIJC_TEST_DATA
app.setPath('userData', testing ? resolve(testing) : join(app.getPath('appData'), NAME))
if (testing) app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
// 窗口准备好之前是隐藏的，Chromium 会把隐藏窗口的进程设成最低优先级，电脑一忙就要等十几秒才打开
app.commandLine.appendSwitch('disable-renderer-backgrounding')

if (!app.requestSingleInstanceLock()) app.quit()
else void app.whenReady().then(main)

async function main() {
  // 覆盖安装时删不掉的旧文件，安装程序会挪到这里
  if (app.isPackaged) setTimeout(() => void rm(join(dirname(process.execPath), '~old'), { recursive: true, force: true }).catch(() => {}), 20000)
  const data = app.getPath('userData')
  mkdirSync(data, { recursive: true })
  const db = openDb(join(data, 'library.db'))
  const covers = makeCovers(join(data, 'covers'))
  let win: BrowserWindow | null = null
  const emit = <K extends keyof Events>(event: K, payload: Events[K]) => win && !win.isDestroyed() && win.webContents.send('event', event, payload)

  const fetcher = ((url: string, init?: RequestInit) => net.fetch(url, init as never)) as typeof fetch
  const json: Json = async (url) => {
    for (let round = 0; ; round++) {
      try {
        const r = await net.fetch(url, { signal: AbortSignal.timeout(15000) })
        if (r.ok) return JSON.parse(await r.text())
        if (r.status < 500 || round) throw new Error(`HTTP ${r.status}`)
      } catch (e) {
        if (round) throw e // 网络偶尔会断一下，重试一次
      }
    }
  }
  const sources = makeSources(json)
  const lib = makeLibrary({ db, fetch: fetcher, emit, saveCover: covers.save, trash: (p) => shell.trashItem(p) })

  const downloadDir = () => db.get('downloadDir', join(testing ? data : app.getPath('music'), NAME))
  const paths = () => ({ download: downloadDir(), dirs: lib.dirs() })

  const follower = makeFollower({
    self: APP_ID,
    list: (list) => emit('now', list),
    art: (title, artist, buf) => void covers.save(`fo:${title}|${artist}`, buf).then(() => emit('nowArt', { title, artist })),
    down: () => emit('failed', { id: 'follow', why: '读不到 Windows 的“正在播放”，跟随播放已关闭。' }),
  })

  /* ---------- AI 接口 ---------- */
  const seal = (key: string) => safeStorage.encryptStringAsync(key)
  async function unseal(id: string) {
    const secret = db.secret(id)
    if (!secret) throw new Error('请先在设置里添加这个 AI 接口。')
    return (await safeStorage.decryptStringAsync(Buffer.from(secret))).result
  }
  type Draft = Parameters<Calls['saveProvider']>[0]
  function clean(p: Draft, anyModel = false) {
    if (!(p.kind in VENDORS)) throw new Error('不认识的 AI 厂家。')
    const v = VENDORS[p.kind as Kind]
    const base = (p.base.trim() || v.base).replace(/\/+$/, '')
    let u: URL
    try {
      u = new URL(base)
    } catch {
      throw new Error('接口地址不完整，要以 https:// 开头。')
    }
    const local = ['localhost', '127.0.0.1'].includes(u.hostname)
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('接口地址要以 https:// 开头，否则 Key 可能被别人看到。')
    const model = p.model.trim() || v.model
    if (!model && !anyModel) throw new Error('请填写模型名。')
    return { kind: p.kind, name: p.name.trim().slice(0, 24) || v.name, model, base }
  }
  const keyOf = async (p: Draft) => {
    if (p.key?.trim()) return p.key.trim()
    if (!p.id) throw new Error('请填写 Key。')
    // 换了地址就要重新填 Key，避免旧 Key 被发到别的网站
    const old = db.providers().find((x) => x.id === p.id)
    if (old && old.base !== clean(p, true).base) throw new Error('接口地址变了，请重新填写 Key。')
    return unseal(p.id)
  }
  /** 只在明确“页面不存在”时返回 false。 */
  async function pageExists(url: string) {
    // 这两个音源能直接查，顺便确认真有授权
    if (['Internet Archive', 'Audius'].includes(siteOf(url)?.name ?? '')) return (await sources.fromUrl(url)).length > 0
    const r = await net.fetch(url, { signal: AbortSignal.timeout(9000) })
    void r.body?.cancel()
    return r.status !== 404 && r.status !== 410
  }

  const need = (id: string): Found => {
    const s = lib.get(id)
    if (!s) throw new Error('找不到这首歌，请重新搜索。')
    return s
  }
  const provider = async (id: string) => {
    const p = db.providers().find((x) => x.id === id)
    if (!p) throw new Error('请先在设置里添加并选好 AI 接口。')
    return { p, key: await unseal(id) }
  }
  const packs = makePacks({
    dir: join(data, 'models'),
    runtime: app.isPackaged ? join(process.resourcesPath, 'sherpa') : join(__dirname, '../node_modules/sherpa-onnx-win-x64'),
    worker: join(__dirname, 'worker.cjs'),
    fetch: ((url: string, init?: RequestInit) => fetcher(testing && process.env.AIJC_PACKS ? process.env.AIJC_PACKS + url.split('/').at(-1) : url, init)) as typeof fetch,
    emit: (s) => emit('pack', s),
    idle: testing && process.env.AIJC_IDLE ? +process.env.AIJC_IDLE : undefined,
  })
  const speech = makeSpeech({ dir: join(data, 'speech'), fetch: fetcher, provider, local: packs.hear })
  serve(join(__dirname, '../dist'), db, lib, covers, speech.file)
  const lessons = makeLessons({
    db, json, fetch: fetcher, emit, provider,
    async pick() {
      const r = await dialog.showOpenDialog(win!, { title: '选择歌词文件', filters: [{ name: '歌词', extensions: ['lrc', 'txt'] }], properties: ['openFile'] })
      return r.canceled ? null : r.filePaths[0]
    },
  })
  const same = (s: Found, t: Found) => score(tokens(s.title), t.title, '') > 0

  const calls: Calls = {
    search: async (q, from) => lib.note(await sources.search(q, from)),
    trending: async () => lib.note(await sources.trending()),
    keep: async (id) => lib.keep(id),
    download: async (id, tier) => lib.download(id, tier, downloadDir()),
    cancel: async (id) => lib.cancel(id),
    forget: (id, del) => lib.forget(id, del),
    async reveal(id) {
      const f = db.bySong(id).find((x) => existsSync(x.path))
      if (!f) throw new Error('文件已经不在原来的位置了。')
      shell.showItemInFolder(f.path)
    },
    async pick(kind) {
      const r = await dialog.showOpenDialog(win!, {
        title: kind === 'files' ? '选择音乐文件' : '选择音乐文件夹',
        properties: kind === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory'],
        ...(kind === 'files' && { filters: [{ name: '音乐文件', extensions: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'ncm'] }, { name: '所有文件', extensions: ['*'] }] }),
      })
      return r.canceled ? [] : lib.importPaths(r.filePaths)
    },
    importPaths: (list) => lib.importPaths(list.filter((p) => typeof p === 'string')),
    async addDir() {
      const r = await dialog.showOpenDialog(win!, { title: '选择要自动扫描的文件夹', properties: ['openDirectory'] })
      if (r.canceled) return []
      const items = lib.addDir(r.filePaths[0])
      emit('paths', paths())
      return items
    },
    async removeDir(dir) {
      lib.removeDir(dir)
      emit('paths', paths())
    },
    async setDownloadDir() {
      const r = await dialog.showOpenDialog(win!, { title: '选择下载位置', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory'] })
      if (!r.canceled) (db.set('downloadDir', r.filePaths[0]), emit('paths', paths()))
    },

    async saveProvider(p) {
      const key = await keyOf(p)
      const row: Provider = { id: p.id ?? randomUUID(), ...clean(p) }
      db.putProvider(row, await seal(key))
      emit('providers', db.providers())
      return row
    },
    async removeProvider(id) {
      db.delProvider(id)
      emit('providers', db.providers())
    },
    async testProvider(p) {
      const key = await keyOf(p)
      const r = await ask({ id: 'test', ...clean(p) }, key, { system: '你是连接测试。', user: '只回复两个字：你好', max: 200 }, fetcher, AbortSignal.timeout(45000))
      return r.text.trim().slice(0, 40)
    },
    async models(p) {
      const key = await keyOf(p)
      return listModels({ id: 'list', ...clean(p, true) }, key, fetcher, AbortSignal.timeout(30000))
    },
    /** 不花钱的一步：直接到两个可下载的音源里找同名的歌。 */
    async findDirect(id) {
      const s = need(id)
      const lists = await Promise.allSettled((['archive', 'audius'] as const).map((x) => sources.search(s.title, x)))
      if (lists.every((x) => x.status === 'rejected')) throw new Error('连不上音源网站，请检查网络。')
      return lib.note(lists.flatMap((x) => (x.status === 'fulfilled' ? x.value : [])).filter((t) => t.id !== s.id && same(s, t)).slice(0, 6))
    },
    async findAi(id, provider) {
      const s = need(id)
      const p = db.providers().find((x) => x.id === provider)
      if (!p) throw new Error('请先在设置里选一个联网找歌的接口。')
      if (!VENDORS[p.kind].search) throw new Error('这个接口不支持联网搜索，请换一个。')
      const r = await findSong(p, await unseal(p.id), s, fetcher, pageExists, AbortSignal.timeout(240000))
      // 能直接认出来的网址，换成可以在软件里播放和下载的歌
      const songs = (await Promise.all(r.hits.filter((h) => h.kind === 'free' || h.kind === 'cover').map((h) => sources.fromUrl(h.url).catch(() => [])))).flat()
      return { ...r, songs: lib.note(songs.filter((t) => same(s, t)).slice(0, 8)) }
    },

    ...lessons,
    ...speech.calls,

    async getPack(id, fromFile) {
      if (!fromFile) return packs.get(id).then(() => true)
      const name = PACKS[id]?.url.split('/').at(-1)
      const r = await dialog.showOpenDialog(win!, { title: `选择下载好的 ${name}`, defaultPath: app.getPath('downloads'), filters: [{ name: '模型压缩包', extensions: ['bz2'] }], properties: ['openFile'] })
      if (r.canceled) return false
      return packs.get(id, r.filePaths[0]).then(() => true)
    },
    stopPack: async (id) => packs.stop(id),
    dropPack: (id) => packs.drop(id),
    split: (left, right, skip, take) => packs.split(left, right, skip, take),

    async follow(on) {
      on ? follower.start() : follower.stop()
    },
    async lookup(title, artist) {
      const id = `fo:${title}|${artist}`
      const hit = await sources.lookup(title, artist)
      if (hit?.art && !existsSync(covers.file(id))) {
        const r = await net.fetch(hit.art, { signal: AbortSignal.timeout(15000) })
        if (r.ok) await covers.save(id, new Uint8Array(await r.arrayBuffer()))
      }
      return hit && { dur: hit.dur, art: existsSync(covers.file(id)) }
    },
    control: async (id, cmd, at) => follower.send(cmd, id, at),
    async open(url) {
      if (!/^https:\/\//i.test(url)) throw new Error('只能打开 https 网页。')
      await shell.openExternal(url)
    },
    async openLocked(path) {
      // 只打开导入时认得的那几种加密音乐，不能借它运行别的程序
      if (!isAbsolute(path) || path.startsWith('\\\\') || !lockedBy(path)) throw new Error('只能打开加密的音乐文件。')
      if (!existsSync(path)) throw new Error('文件已经不在原来的位置了。')
      const why = await shell.openPath(path)
      if (why) throw new Error('没有能打开它的程序。请先安装原来的客户端。')
    },
  }

  const ours = (e: { senderFrame: Electron.WebFrameMain | null }) => e.senderFrame?.parent === null && new URL(e.senderFrame.url).protocol === 'app:'
  ipcMain.handle('call', async (e: IpcMainInvokeEvent, name: string, args: unknown[]) => {
    if (!ours(e) || !(CALLS as readonly string[]).includes(name)) throw new Error('不允许的操作')
    try {
      return { ok: await (calls[name as keyof Calls] as (...a: unknown[]) => Promise<unknown>)(...args) }
    } catch (err) {
      const m = (err as Error).message
      return { error: /[\u4e00-\u9fff]/.test(m) ? m : /timeout|abort/i.test(m + (err as Error).name) ? '等了太久没有回应，请重试。' : '网络连接失败，请重试。' }
    }
  })
  ipcMain.on('boot', (e) => {
    e.returnValue = ours(e) ? { state: db.state(), songs: db.songs().map(lib.view), providers: db.providers(), packs: packs.list(), ...paths() } : null
  })
  ipcMain.on('save', (e, key: string, value: unknown) => {
    if (ours(e) && /^[a-zA-Z]{1,24}$/.test(key) && !['dirs', 'downloadDir', 'window', 'deskAt', 'miniAt'].includes(key)) db.set(key, value)
  })
  ipcMain.on('tone', (e, tone: string) => {
    if (ours(e)) win?.setTitleBarOverlay({ color: '#00000000', symbolColor: tone === 'dark' ? '#ffffff' : '#1d1d1f', height: 44 })
  })

  Menu.setApplicationMenu(null)
  const box = db.get<Electron.Rectangle | null>('window', null)
  const web = { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged }
  win = new BrowserWindow({
    ...(box ?? { width: 1320, height: 860 }),
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: NAME,
    backgroundColor: '#0f1014',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#888888', height: 44 },
    webPreferences: { ...web, backgroundThrottling: !testing || !!process.env.AIJC_THROTTLE },
  })
  const frame = makeShell({ win, db, web, icons: join(__dirname, '../dist/shell'), name: NAME, cmd: (c) => emit('cmd', c) })
  ipcMain.on('shell', (e, s: ShellState) => ours(e) && frame.update(s))
  ipcMain.on('desk', (e, line: DeskLine) => ours(e) && frame.line(line))
  ipcMain.on('deskDo', (e, what: DeskDo) => ours(e) && frame.act(what))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  // 只给自己的界面用麦克风，别的权限一律不给
  const { session } = win.webContents
  const own = (url?: string) => !!url && new URL(url).protocol === 'app:'
  session.setPermissionRequestHandler((_w, what, done, d) => done(what === 'media' && own(d.requestingUrl) && ((d as Electron.MediaAccessPermissionRequest).mediaTypes ?? []).every((t) => t === 'audio')))
  session.setPermissionCheckHandler((_w, what, origin, d) => what === 'media' && own(origin) && d.mediaType !== 'video')
  win.webContents.on('before-input-event', (_e, k) => {
    if (k.type === 'keyDown' && k.key === 'F12' && !app.isPackaged) win?.webContents.toggleDevTools()
  })
  let shown = false // 只显示一次：下面两处都会触发，用户刚缩到托盘的窗口不能再弹出来
  const reveal = () => {
    if (shown || !win || win.isDestroyed() || process.env.AIJC_HIDDEN) return
    shown = true
    win.show()
  }
  win.once('ready-to-show', reveal)
  setTimeout(reveal, 1500) // 有的电脑要好几秒才画出界面，先把窗口显示出来
  win.on('close', (e) => {
    if (!frame.closing(e) && win) db.set('window', frame.box())
  })
  win.on('closed', () => (frame.end(), (win = null)))
  app.on('second-instance', () => frame.show())
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    follower.stop()
    lib.stop()
    void packs.sleep()
    db.close()
    // 有的电脑上 Windows 要几十秒才收走旧进程。先放开“只能开一个”的锁，马上重开才不会失败
    app.releaseSingleInstanceLock()
  })

  await win.loadURL('app://ui/')
  await lib.start()
}
