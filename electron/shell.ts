// 主窗口之外的东西：托盘、任务栏按钮、迷你窗口、桌面歌词窗口。
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, screen, Tray, type Rectangle, type WebPreferences } from 'electron'
import { join } from 'node:path'
import type { Cmd, DeskDo, DeskLine, ShellState, Side } from '../src/core/api'
import { deskWidth } from '../src/core/desk'
import type { Db } from '../src/host/db'

interface Setup {
  win: BrowserWindow
  db: Db
  web: WebPreferences
  icons: string
  name: string
  cmd: (c: Cmd) => void
  resized: (size: number) => void // 拖桌面歌词的边沿，松手了
}
const MINI = { width: 600, height: 236 }
const hidden = !!process.env.AIJC_HIDDEN // 测试用。1 全部不显示，main 只有桌面歌词真的显示

export function makeShell({ win, db, web, icons, name, cmd, resized }: Setup) {
  let now: ShellState = { title: '', artist: '', playing: false, desk: false, lock: false, mini: false, toTray: false }
  let quitting = false
  app.on('before-quit', () => (quitting = true))
  win.on('session-end', () => (quitting = true))

  const show = () => {
    if (hidden) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  /* ---------- 托盘 ---------- */
  let tray: Tray | null = null
  if (!hidden) {
    tray = new Tray(join(icons, 'tray.ico'))
    tray.on('click', show)
  }
  const menu = () =>
    Menu.buildFromTemplate([
      { label: now.title ? short(`${now.title} · ${now.artist}`) : name, enabled: false },
      { type: 'separator' },
      { label: now.playing ? '暂停' : '播放', click: () => cmd('toggle') },
      { label: '上一首', click: () => cmd('prev') },
      { label: '下一首', click: () => cmd('next') },
      { type: 'separator' },
      { label: '桌面歌词', type: 'checkbox', checked: now.desk, click: () => cmd('desk') },
      { label: '锁定桌面歌词', type: 'checkbox', checked: now.lock, enabled: now.desk, click: () => cmd('lock') },
      { label: '迷你播放器', type: 'checkbox', checked: now.mini, click: () => (show(), cmd('mini')) },
      { type: 'separator' },
      { label: '打开主窗口', click: () => (now.mini && cmd('mini'), show()) },
      { label: '退出', click: () => ((quitting = true), app.quit()) },
    ])

  /* ---------- 任务栏缩略图上的按钮 ---------- */
  const icon = (n: string) => nativeImage.createFromPath(join(icons, n + (nativeTheme.shouldUseDarkColors ? '' : '-d') + '.png'))
  const thumbs = () => {
    if (win.isDestroyed() || !win.isVisible()) return
    win.setThumbarButtons([
      { icon: icon('prev'), tooltip: '上一首', click: () => cmd('prev') },
      { icon: icon(now.playing ? 'pause' : 'play'), tooltip: now.playing ? '暂停' : '播放', click: () => cmd('toggle') },
      { icon: icon('next'), tooltip: '下一首', click: () => cmd('next') },
    ])
  }
  win.on('show', thumbs)
  nativeTheme.on('updated', thumbs)

  /* ---------- 迷你窗口：把主窗口缩小，音乐不会断 ---------- */
  let full: { box: Rectangle; max: boolean } | null = null
  const [minW, minH] = win.getMinimumSize()
  function mini(on: boolean) {
    if (on === !!full) return
    if (on) {
      full = { max: win.isMaximized(), box: win.getNormalBounds() }
      if (full.max) win.unmaximize()
      win.setMinimumSize(MINI.width, MINI.height)
      moveTo(win, { ...cornerOf(db.get('miniAt', null), MINI), ...MINI })
      win.setResizable(false)
      win.setAlwaysOnTop(true)
    } else {
      const { box, max } = full!
      const { x, y } = win.getBounds()
      db.set('miniAt', { x, y })
      full = null
      win.setAlwaysOnTop(false)
      win.setResizable(true)
      win.setMinimumSize(minW, minH)
      moveTo(win, box)
      if (max) win.maximize()
    }
  }

  /* ---------- 桌面歌词 ---------- */
  let desk: BrowserWindow | null = null
  let line: DeskLine | null = null
  let height = 150
  let told = 0 // 主窗口上次说的字号
  let box: Rectangle | null = null // 自己要的位置和大小
  let grip: { side: Side; box: Rectangle } | null = null // 正在拖的边，和刚开始拖时的窗口
  const widthOf = (at?: Rectangle) => deskWidth(line?.size ?? 30, (at ? screen.getDisplayMatching(at) : screen.getPrimaryDisplay()).workArea.width)
  const send = () => desk && !desk.isDestroyed() && line && desk.webContents.send('event', 'desk', line)
  /**
   * 由主窗口打开，和它共用一个界面进程。单独开的话，有的电脑光启动新进程就要等 10 秒。
   * 除了这一个页面，界面不能打开任何新窗口。
   */
  const DESK = 'app://ui/desk.html'
  let opening = false
  function openDesk() {
    if (opening) return
    opening = true
    void win.webContents.executeJavaScript(`void window.open('${DESK}')`, true).catch(() => (opening = false))
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url !== DESK || !opening || desk) return { action: 'deny' }
    const size = { width: widthOf(), height }
    box = { ...cornerOf(db.get('deskAt', null), size, true), ...size }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...box,
        show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
        minWidth: 0, minHeight: 0, titleBarStyle: 'default', titleBarOverlay: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, title: '桌面歌词',
        webPreferences: web,
      },
    }
  })
  win.webContents.on('did-create-window', (w) => {
    opening = false
    desk = w
    w.setAlwaysOnTop(true, 'screen-saver')
    // 一定要让它藏起来时休息：不休息的窗口，Electron 藏起来再显示后会忘了恢复接收点击的那一层，所有按钮都点不动
    w.webContents.setBackgroundThrottling(true)
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.url !== DESK && e.preventDefault()) // 第一次加载也算跳转
    w.webContents.on('did-finish-load', send)
    w.on('closed', () => (unwatch(), (desk = null)))
    pass(now.lock)
  })
  /**
   * 鼠标移到歌词上以后盯着它，离开时说一声。不能等系统报“离开”：锁定（鼠标穿透）过一次，
   * Electron 就把这个消息吞掉了，按钮会一直露着，锁住的歌词也会一直挡着后面的窗口。
   */
  let watch: NodeJS.Timeout | undefined
  const unwatch = () => (clearInterval(watch), (watch = undefined))
  const near = (w: BrowserWindow) => {
    watch ??= setInterval(() => {
      const { x, y } = screen.getCursorScreenPoint()
      const b = w.getBounds()
      if (w.isVisible() && x >= b.x - 1 && x <= b.x + b.width && y >= b.y - 1 && y <= b.y + b.height) return
      unwatch()
      w.webContents.send('event', 'deskAway', null)
    }, 120)
  }
  const reveal = () => desk && now.desk && process.env.AIJC_HIDDEN !== '1' && !desk.isVisible() && desk.showInactive()
  /** 锁定后鼠标穿过歌词，点到后面的窗口；鼠标移动仍然告诉歌词窗口，才能露出解锁按钮。 */
  const pass = (on: boolean) => desk?.setIgnoreMouseEvents(on, { forward: true })
  /** 缩放不是整数的屏幕上，读回来的窗口位置会差一点，一直拿它来算会越挪越偏，所以优先用自己要的值。 */
  const boxOf = (w: BrowserWindow) => {
    const b = w.getBounds()
    return box && (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(b[k] - box![k]) < 3) ? box : b
  }
  /** 按现在的字号和内容定窗口大小。平时左右居中、底边不动，一行变两行时往上长；拖边沿时对面那条边不动。 */
  const fit = (b = grip?.box ?? (desk && boxOf(desk))) => {
    if (!desk || !b) return
    const [x, y] = grip?.side ?? [0, -1]
    const width = widthOf(b)
    box = { x: Math.round(x < 0 ? b.x + b.width - width : x > 0 ? b.x : b.x + (b.width - width) / 2), y: y > 0 ? b.y : b.y + b.height - height, width, height }
    moveTo(desk, box)
  }

  return {
    show,
    update(s: ShellState) {
      const was = now
      now = s
      if (s.title !== was.title || s.artist !== was.artist) tray?.setToolTip(s.title ? short(`${s.title} · ${s.artist}`) : name)
      tray?.setContextMenu(menu())
      if (s.playing !== was.playing) thumbs()
      mini(s.mini)
      if (s.desk && !desk) openDesk()
      else if (s.desk !== was.desk && desk) {
        // 关闭时只是藏起来：有的电脑上重新建一个窗口，整个界面会卡住好几秒。
        // 重新打开时不在这里显示，等新的一句画好、报来高度再显示，不会先闪一下旧的
        if (!s.desk) desk.hide()
      }
      if (s.lock !== was.lock) pass(s.lock)
    },
    line(l: DeskLine) {
      // 主窗口改了字号才换。拖边沿时以拖出来的为准，主窗口要松手后才知道，这期间它说的还是旧的
      const size = line && l.size === told ? line.size : l.size
      const grow = size !== line?.size
      told = l.size
      line = { ...l, size }
      if (grow) fit()
      send()
    },
    act(what: DeskDo) {
      if ('cmd' in what) return cmd(what.cmd)
      if (!desk) return
      if ('near' in what) return near(desk)
      if ('solid' in what) return void (now.lock && pass(!what.solid))
      const b = boxOf(desk)
      if ('move' in what) return fit({ ...b, x: b.x + Math.round(what.move[0]), y: b.y + Math.round(what.move[1]) })
      if ('side' in what) {
        if (what.side) return void (grip = { side: what.side, box: b })
        if (grip && line) resized(line.size)
        grip = null
        return db.set('deskAt', { x: b.x, y: b.y + b.height, cx: b.x + Math.round(b.width / 2) })
      }
      height = Math.max(60, Math.min(screen.getDisplayMatching(b).workArea.height, Math.ceil(what.h)))
      if ('size' in what && line) line = { ...line, size: what.size }
      if (height !== b.height || widthOf(b) !== b.width) fit()
      reveal()
    },
    /** 点了关闭：设置成缩到托盘时只是藏起来。返回 true 表示没有真的关。 */
    closing(e: { preventDefault(): void }) {
      if (quitting || !now.toTray) return false
      e.preventDefault()
      win.hide()
      return true
    },
    box: () => full?.box ?? win.getNormalBounds(),
    end() {
      quitting = true
      if (desk && !desk.isDestroyed()) desk.destroy()
      tray?.destroy()
      tray = null
    },
  }
}
/** 几块屏幕的缩放不同时，搬到另一块屏幕上，Windows 会按那块屏的缩放再改一次大小。不对就再设一次。 */
function moveTo(w: BrowserWindow, to: Rectangle) {
  w.setBounds(to)
  const b = w.getBounds()
  if (Math.abs(b.width - to.width) > 2 || Math.abs(b.height - to.height) > 2) w.setBounds(to)
}
/** 窗口最上面那条能不能看见、能不能抓住。显示器拔掉以后，上次的位置可能已经在屏幕外面了。 */
export const seen = ({ x, y, width }: Rectangle) => screen.getAllDisplays().some(({ workArea: a }) => x + width > a.x + 80 && x < a.x + a.width - 80 && y > a.y - 20 && y < a.y + a.height - 40)
const short = (s: string) => (s.length > 60 ? s.slice(0, 59) + '…' : s)

/** 上次放的位置；显示器拔掉了或第一次用，就放到默认位置。wide 是桌面歌词：居中靠下，记的是底边中点。 */
function cornerOf(at: { x: number; y: number; cx?: number } | null, size: { width: number; height: number }, wide = false) {
  if (at) {
    const p = wide ? { x: (at.cx ?? at.x) - Math.round(size.width / 2), y: at.y - size.height } : { x: at.x, y: at.y }
    const mid = { x: p.x + size.width / 2, y: p.y + size.height / 2 }
    if (screen.getAllDisplays().some(({ workArea: a }) => mid.x > a.x && mid.x < a.x + a.width && mid.y > a.y && mid.y < a.y + a.height)) return p
  }
  const a = screen.getPrimaryDisplay().workArea
  return wide ? { x: Math.round(a.x + (a.width - size.width) / 2), y: a.y + a.height - size.height - 40 } : { x: a.x + a.width - size.width - 24, y: a.y + a.height - size.height - 24 }
}
