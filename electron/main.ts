// 主程序：窗口、文件和系统功能。查歌、歌词、AI 这些和手机共用的部分在 src/host。
import { app, BrowserWindow, dialog, ipcMain, Menu, net, safeStorage, shell, type IpcMainInvokeEvent } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { CALLS, type Calls, type DeskDo, type DeskLine, type Events, type ShellState } from '../src/core/api'
import { PACKS } from '../src/core/packs'
import { isStreamQuality, platformOfSongId, type PlatformAccounts, type PlatformId, type StreamQuality } from '../src/core/platforms'
import { CONVERTIBLE_EXTS, lockedBy, nameOf } from '../src/host/files'
import { makeLessons } from '../src/host/lessons'
import { makeLibrary } from '../src/host/library'
import { makeOnline, plain } from '../src/host/online'
import { makeSpeech } from '../src/host/speech'
import { makeRecords } from '../src/host/sync'
import { makeConvertManager } from './audioConverter'
import { openDb } from './db'
import { makeDisk } from './disk'
import { lyricsIn } from './files'
import { makeCovers, serve } from './media'
import { makeNetease } from './netease'
import { makeFollower } from './nowplaying'
import { makeStreamDownloader } from './onlineDownloader'
import { makePacks } from './packs'
import { makeQqMusic } from './qqMusic'
import { makeShell, seen } from './shell'
import { makeSync } from './sync'
import { makeVoice } from './voice'

const NAME = 'AI-SING'
const OLD_NAME = 'AI教唱' // 0.5.0 和更早的名字
const APP_ID = 'ai-jiaochang' // Windows 靠它认出是同一个软件，改名也不能动
app.setName(NAME)
app.setAppUserModelId(APP_ID)
/** 改名以前就有的文件夹接着用，里面的歌和记录才不会丢。has 是文件夹里一定有的文件。 */
const folder = (root: string, has = '') => join(root, [NAME, OLD_NAME].find((n) => existsSync(join(root, n, has))) ?? NAME)
// 测试时换一个数据文件夹，不碰用户的真实数据。TEST_HOME 代替系统的“应用数据”文件夹，用来测试改名后还认不认得旧数据
const home = process.env.AIJC_TEST_HOME
const testing = process.env.AIJC_TEST_DATA ?? (home && folder(home, 'library.db'))
app.setPath('userData', testing ? resolve(testing) : folder(app.getPath('appData'), 'library.db'))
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
  const emit = <K extends keyof Events>(event: K, payload: Events[K]) => {
    if (win && !win.isDestroyed()) win.webContents.send('event', event, payload)
    if (event === 'songs' || event === 'gone') sync.bump() // 能传到手机的歌变了
  }

  const fetcher = ((url: string, init?: RequestInit) => net.fetch(url, init as never)) as typeof fetch
  const lib = makeLibrary({ db, disk: makeDisk(fetcher, (p) => shell.trashItem(p)), emit, saveCover: covers.save })

  const downloadDir = () => db.get('downloadDir', folder(testing ? data : app.getPath('music')))
  const paths = () => ({ download: downloadDir(), dirs: lib.dirs() })

  const follower = makeFollower({
    self: APP_ID,
    list: (list) => emit('now', list),
    art: (title, artist, buf) => void covers.save(`fo:${title}|${artist}`, buf).then(() => emit('nowArt', { title, artist })),
    down: () => emit('failed', { id: 'follow', why: '读不到 Windows 的“正在播放”，跟随播放已关闭。' }),
  })

  const sealStr = async (text: string) => (await safeStorage.encryptStringAsync(text)).toString('base64')
  const unsealStr = async (secret: string) => (await safeStorage.decryptStringAsync(Buffer.from(secret, 'base64'))).result

  const emitAccounts = () => emit('platformAccounts', { netease: netease.account(), qqmusic: qqMusic.account() })
  const netease = makeNetease({ db, seal: sealStr, unseal: unsealStr, onAccount: emitAccounts })
  const qqMusic = makeQqMusic({ db, seal: sealStr, unseal: unsealStr, onAccount: emitAccounts })
  const platformAccounts = (): PlatformAccounts => ({ netease: netease.account(), qqmusic: qqMusic.account() })

  const downloader = makeStreamDownloader({
    netease,
    qqMusic,
    lib,
    getDownloadDir: downloadDir,
    emitBatch: (s) => emit('streamBatch', s),
    emitProgress: (p) => emit('progress', p),
    emitFailed: (f) => emit('failed', f),
  })
  const converter = makeConvertManager({
    workerPath: join(__dirname, 'convertWorker.cjs'),
    lib,
    emit: (s) => emit('convertQueue', s),
    onImportedIds(outputPath, ids) {
      const f = db.byPath(outputPath)
      const s = f?.song ? db.song(f.song) : undefined
      if (!s) return
      db.putSong({ ...s, ...(ids.musicId && { musicId: ids.musicId }), ...(ids.qqSongId && { qqSongId: ids.qqSongId }) })
      emit('songs', [lib.view(db.song(s.id)!)])
    },
  })

  const { json, sources, provider, calls: online } = makeOnline({
    db, lib, fetch: fetcher, emit,
    seal: (key) => safeStorage.encryptStringAsync(key),
    unseal: async (secret) => (await safeStorage.decryptStringAsync(Buffer.from(secret as Uint8Array))).result,
    platformSearch: (platform, q) => (platform === 'netease' ? netease.searchSongs(q, 30) : qqMusic.searchSongs(q, 30)),
  })
  const sync = makeSync({
    db, lib, emit, dir: downloadDir, records: makeRecords({ db, lib, emit }),
    seal: sealStr,
    unseal: unsealStr,
    only: testing && process.env.AIJC_SYNC ? { bind: '127.0.0.1', host: process.env.AIJC_SYNC } : undefined,
  })
  const packs = makePacks({
    dir: join(data, 'models'),
    runtime: app.isPackaged ? join(process.resourcesPath, 'sherpa') : join(__dirname, '../node_modules/sherpa-onnx-win-x64'),
    worker: join(__dirname, 'worker.cjs'),
    fetch: ((url: string, init?: RequestInit) => fetcher(testing && process.env.AIJC_PACKS ? process.env.AIJC_PACKS + url.split('/').at(-1) : url, init)) as typeof fetch,
    emit: (s) => emit('pack', s),
    idle: testing && process.env.AIJC_IDLE ? +process.env.AIJC_IDLE : undefined,
  })
  const sha1 = (text: string) => createHash('sha1').update(text).digest('hex')
  const spoken = (name: string) => join(data, 'speech', sha1(name))
  mkdirSync(join(data, 'speech'), { recursive: true })
  const speech = makeSpeech({
    fetch: fetcher, provider, local: packs.hear,
    store: { has: (name) => existsSync(spoken(name)), put: (name, bytes) => writeFile(spoken(name), bytes), url: (name) => `media://speech/${encodeURIComponent(name)}` },
  })
  const voice = makeVoice({
    emit: (p) => emit('voicePack', p),
    owner: () => String(win?.getNativeWindowHandle().readBigUInt64LE() ?? 0),
    fake: testing && process.env.AIJC_VOICE ? JSON.parse(process.env.AIJC_VOICE) : undefined,
  })
  // 关掉原唱时用的伴奏。每首约 5 MB，只留最近做的 60 首
  const bands = join(data, 'band')
  mkdirSync(bands, { recursive: true })
  const bandName = (id: string) => sha1(id) + '.ogg'
  const bandUrl = (id: string) => `media://band/${bandName(id)}`
  async function keepBand(id: string, file: Uint8Array) {
    if (!db.song(id) || !(file instanceof Uint8Array) || file.length > 1e8) throw new Error('存不下这份伴奏。')
    await writeFile(join(bands, bandName(id)), file)
    const all = await Promise.all((await readdir(bands)).map(async (n) => ({ n, at: (await stat(join(bands, n))).mtimeMs })))
    for (const { n } of all.sort((a, b) => b.at - a.at).slice(60)) await rm(join(bands, n), { force: true })
    return bandUrl(id)
  }
  serve(join(__dirname, '../dist'), db, lib, covers, spoken, (name) => join(bands, name), {
    netease,
    qqMusic,
    converter,
    emitPlayMeta: (meta) => emit('streamPlayMeta', meta),
    emitPlayError: (err) => emit('streamPlayError', err),
  })
  const lessons = makeLessons({
    db, json, fetch: fetcher, emit, provider, sha1,
    async *texts(id) {
      for (const f of db.bySong(id)) {
        if (!existsSync(f.path)) continue
        const side = f.path.replace(/\.[^.\\/]+$/, '.lrc')
        yield { side: existsSync(side) ? await readFile(side) : undefined, tag: await lyricsIn(f.path).catch(() => '') }
      }
    },
    async pick() {
      const r = await dialog.showOpenDialog(win!, { title: '选择歌词文件', filters: [{ name: '歌词', extensions: ['lrc', 'txt'] }], properties: ['openFile'] })
      return r.canceled ? null : { name: nameOf(r.filePaths[0]), data: await readFile(r.filePaths[0]) }
    },
    async platformLyric({ musicId, qqMid, qqSongId }) {
      if (musicId) {
        const r = await netease.getSongLyrics(musicId)
        return { from: 'netease', ...r }
      }
      if (qqMid) {
        const r = await qqMusic.getSongLyrics(qqMid, qqSongId)
        return { from: 'qqmusic', ...r }
      }
      return null
    },
    songIdsOf(id) {
      const s = lib.get(id) ?? converter.getPreviewSong(id)
      return s ? { musicId: s.musicId, qqMid: s.qqMid, qqSongId: s.qqSongId } : converter.songIdsOf(id)
    },
  })

  const phoneOnly = async (): Promise<never> => { throw new Error('这个功能要在手机版里用。') }
  const calls: Calls = {
    ...online,
    keep: async (id) => lib.keep(id),
    async download(id, tier) {
      if (platformOfSongId(id)) {
        const savedQ = db.get<string>('streamDownloadQuality', 'lossless')
        const mapped: StreamQuality =
          tier === 'flac' && isStreamQuality(savedQ) && ['master', 'atmos', 'spatial', 'hires', 'lossless'].includes(savedQ)
            ? savedQ
            : tier === 'flac'
              ? 'lossless'
              : tier === 'high'
                ? 'exhigh'
                : 'standard'
        downloader.enqueue([id], { quality: mapped, writeMetadata: true, skipExisting: true })
        return
      }
      return lib.download(id, tier, downloadDir())
    },
    cancel: async (id) => {
      if (platformOfSongId(id)) downloader.cancelOne(id)
      else lib.cancel(id)
    },
    async forget(id, del) {
      await lib.forget(id, del)
      await rm(join(bands, bandName(id)), { force: true }).catch(() => {})
    },
    async reveal(id) {
      const f = db.bySong(id).find((x) => existsSync(x.path))
      if (!f) throw new Error('文件已经不在原来的位置了。')
      shell.showItemInFolder(f.path)
    },
    async pick(kind) {
      const r = await dialog.showOpenDialog(win!, {
        title: kind === 'files' ? '选择音乐文件' : '选择音乐文件夹',
        properties: kind === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory'],
        ...(kind === 'files' && { filters: [{ name: '音乐文件', extensions: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', ...CONVERTIBLE_EXTS] }, { name: '所有文件', extensions: ['*'] }] }),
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

    ...lessons,
    ...speech,
    ...voice,
    voiceSettings: () => shell.openExternal('ms-settings:speech'),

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
    band: (left, right, skip, take) => packs.band(left, right, skip, take),
    bandOf: async (id) => (existsSync(join(bands, bandName(id))) ? bandUrl(id) : null),
    keepBand,

    syncInvite: (on) => sync.invite(on),
    syncDrop: async (id) => sync.drop(id),
    giveSongs: async (ids) => sync.give(ids),
    syncPair: phoneOnly, syncNow: phoneOnly, takeSongs: phoneOnly,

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

    /* ---------- 双平台在线音乐 ---------- */
    async platformStatus() {
      await Promise.allSettled([netease.getAccountInfo(), qqMusic.getAccountInfo()])
      const acc = platformAccounts()
      emit('platformAccounts', acc)
      return acc
    },
    platformQrCreate: (p: PlatformId) => (p === 'netease' ? netease.createQrKey() : qqMusic.createQrKey()),
    platformQrCheck: (p: PlatformId, key: string) => (p === 'netease' ? netease.checkQrStatus(key) : qqMusic.checkQrStatus(key)),
    platformCookieLogin: (p: PlatformId, cookie: string) => (p === 'netease' ? netease.loginWithCookie(cookie) : qqMusic.loginWithCookie(cookie)),
    platformLogout: (p: PlatformId) => (p === 'netease' ? netease.logout() : qqMusic.logout()),
    async platformDaily(p: PlatformId) {
      return lib.note(p === 'netease' ? await netease.getDailyRecommendSongs() : await qqMusic.getRecommendSongs())
    },
    platformPlaylists: (p: PlatformId) => (p === 'netease' ? netease.getUserPlaylists() : qqMusic.getUserPlaylists()),
    async platformPlaylistTracks(p: PlatformId, playlistId: string) {
      const res = p === 'netease' ? await netease.getPlaylistTracks(playlistId) : await qqMusic.getPlaylistTracks(playlistId)
      return { playlist: res.playlist, songs: lib.note(res.songs) }
    },
    streamDownload: async (ids, options) => downloader.enqueue(ids, options),
    streamCancelDownload: async () => downloader.cancelAll(),
    streamRetryFailed: async () => downloader.retryFailed(),
    streamClearDownload: async () => downloader.clear(),

    /* ---------- 本地无损转换（NCM + QMCv1 + QMCv2） ---------- */
    async convertPick(kind) {
      const r = await dialog.showOpenDialog(win!, {
        title: kind === 'files' ? '选择加密音乐文件（NCM / QMC / MFLAC / MGG）' : '选择包含加密音乐的文件夹',
        properties: kind === 'files' ? ['openFile', 'multiSelections'] : ['openDirectory'],
        ...(kind === 'files' && { filters: [{ name: '加密音乐文件', extensions: [...CONVERTIBLE_EXTS] }, { name: '所有文件', extensions: ['*'] }] }),
      })
      return r.canceled ? [] : converter.addPaths(r.filePaths)
    },
    convertAddPaths: (list) => converter.addPaths(list.filter((p) => typeof p === 'string')),
    convertRemove: async (id) => converter.remove(id),
    convertClear: async () => converter.clear(),
    convertSetEkey: (id, ekey) => converter.setEkey(id, ekey),
    async convertPickOutDir() {
      const r = await dialog.showOpenDialog(win!, { title: '选择转换导出文件夹', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory'] })
      return r.canceled ? null : r.filePaths[0]
    },
    convertStart: (options) => converter.start(options),
    convertCancel: async () => converter.cancel(),
    convertRetryFailed: (options) => converter.retryFailed(options),
    async convertExportLog() {
      const r = await dialog.showSaveDialog(win!, {
        title: '导出无损转换日志报告',
        defaultPath: join(downloadDir(), `AI-SING-转换日志-${new Date().toISOString().slice(0, 10)}.txt`),
        filters: [{ name: '文本文件', extensions: ['txt'] }],
      })
      if (r.canceled || !r.filePath) return null
      await writeFile(r.filePath, converter.logText(), 'utf8')
      return r.filePath
    },
    async convertReveal(path) {
      if (!isAbsolute(path) || !existsSync(path)) throw new Error('文件不存在或已被移走。')
      shell.showItemInFolder(path)
    },
    async convertPreparePreview(id) {
      const found = await converter.preparePreview(id)
      const [view] = lib.note([found])
      return view
    },
  }

  const ours = (e: { senderFrame: Electron.WebFrameMain | null }) => e.senderFrame?.parent === null && new URL(e.senderFrame.url).protocol === 'app:'
  ipcMain.handle('call', async (e: IpcMainInvokeEvent, name: string, args: unknown[]) => {
    if (!ours(e) || !(CALLS as readonly string[]).includes(name)) throw new Error('不允许的操作')
    try {
      return { ok: await (calls[name as keyof Calls] as (...a: unknown[]) => Promise<unknown>)(...args) }
    } catch (err) {
      return { error: plain(err) }
    }
  })
  ipcMain.on('boot', (e) => {
    e.returnValue = ours(e) ? { state: db.state(), songs: db.songs().map(lib.view), providers: db.providers(), packs: packs.list(), sync: sync.state(), platforms: platformAccounts(), ...paths() } : null
  })
  ipcMain.on('save', (e, key: string, value: unknown) => {
    if (ours(e) && /^[a-zA-Z]{1,24}$/.test(key) && !['dirs', 'downloadDir', 'window', 'deskAt', 'miniAt'].includes(key)) db.set(key, value)
  })
  ipcMain.on('tone', (e, tone: string) => {
    if (ours(e)) win?.setTitleBarOverlay({ color: '#00000000', symbolColor: tone === 'dark' ? '#ffffff' : '#1d1d1f', height: 44 })
  })

  Menu.setApplicationMenu(null)
  const last = db.get<Electron.Rectangle | null>('window', null)
  const size = { width: last?.width ?? 1320, height: last?.height ?? 860 }
  const web = { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged }
  win = new BrowserWindow({
    ...(last && seen(last) && { x: last.x, y: last.y }),
    ...size,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: NAME,
    backgroundColor: '#0f1014',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#888888', height: 44 },
    webPreferences: { ...web, backgroundThrottling: !testing || !!process.env.AIJC_THROTTLE },
  })
  // 缩放不是整数的屏幕上，开出来会比要的大几个像素。存的时候减掉，不然每开一次就大一圈
  const made = win.getNormalBounds()
  const frame = makeShell({ win, db, web, icons: join(__dirname, '../dist/shell'), name: NAME, cmd: (c) => emit('cmd', c), resized: (size) => emit('deskSize', size) })
  ipcMain.on('shell', (e, s: ShellState) => ours(e) && frame.update(s))
  ipcMain.on('desk', (e, line: DeskLine) => ours(e) && frame.line(line))
  ipcMain.on('deskDo', (e, what: DeskDo) => ours(e) && frame.act(what))
  const page = (url: string) => url.split('#')[0]
  win.webContents.on('will-navigate', (e) => page(e.url) !== page(win!.webContents.getURL()) && e.preventDefault()) // 只准重新载入自己，不准去别的网页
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
    if (frame.closing(e) || !win) return
    const b = frame.box()
    db.set('window', { ...b, width: b.width - made.width + size.width, height: b.height - made.height + size.height })
  })
  win.on('closed', () => (frame.end(), (win = null)))
  app.on('second-instance', () => frame.show())
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    follower.stop()
    downloader.cancelAll()
    converter.stop()
    lib.stop()
    sync.stop()
    void packs.sleep()
    db.close()
    // 有的电脑上 Windows 要几十秒才收走旧进程。先放开“只能开一个”的锁，马上重开才不会失败
    app.releaseSingleInstanceLock()
  })

  await win.loadURL('app://ui/')
  void Promise.allSettled([netease.restore(), qqMusic.restore()]).then(emitAccounts)
  void sync.start()
  await lib.start()
}
