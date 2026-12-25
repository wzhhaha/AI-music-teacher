import { useEffect, useLayoutEffect, useState } from 'react'
import { native, phone as onPhone, useTrack } from './catalog'
import { bgById } from './data/themes'
import { isConvertible } from './host/files'
import { Discover, Library, ProgressPage, VocabPage } from './pages/Browse'
import { ConvertPage } from './pages/Convert'
import { Learn } from './pages/Learn'
import { PlatformPlaylistPage } from './pages/PlatformPlaylist'
import { Practice } from './pages/Practice'
import { Settings } from './pages/Settings'
import { VoicePage } from './pages/Voice'
import { go, player, runImport, SIZES, useApp, usePlayer, useRoute } from './store'
import { Backdrop } from './ui/Backdrop'
import { Icon } from './ui/Icon'
import { DeskLyric, MiniPlayer, Modals, PhoneFrame, PlayerBar, Sidebar, Tabs, ThemePanel, Topbar } from './ui/Shell'

const PAGES: Record<string, () => React.ReactNode> = {
  discover: Discover,
  playlist: PlatformPlaylistPage,
  learn: Learn,
  practice: Practice,
  voice: VoicePage,
  library: Library,
  convert: ConvertPage,
  vocab: VocabPage,
  progress: ProgressPage,
  settings: Settings,
}

function useDarkSystem() {
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const [dark, setDark] = useState(mq.matches)
  useEffect(() => {
    const on = () => setDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return dark
}

/** 把音乐文件拖到窗口任何位置都能导入。 */
function DropZone() {
  const [over, setOver] = useState(false)
  useEffect(() => {
    let leave = 0
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      clearTimeout(leave)
      leave = window.setTimeout(() => setOver(false), 160) // dragover 会一直触发，停了就说明离开了
      setOver(true)
    }
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length) return
      e.preventDefault()
      setOver(false)
      const paths = [...e.dataTransfer.files].map((f) => native!.pathOf(f)).filter(Boolean)
      const onConvert = useRoute.getState().page === 'convert'
      if (paths.length && (onConvert || paths.every((p) => isConvertible(p)))) {
        void native!
          .convertAddPaths(paths)
          .then((added) => {
            if (added.length) useApp.getState().say(`已加入 ${added.length} 个加密音频到无损转换队列`)
            if (!onConvert) go('convert')
          })
          .catch((err: Error) => useApp.getState().say(err.message))
        return
      }
      useApp.getState().set({ modal: { type: 'import' } })
      void runImport(() => native!.importPaths(paths))
    }
    addEventListener('dragover', drag)
    addEventListener('drop', drop)
    return () => (removeEventListener('dragover', drag), removeEventListener('drop', drop))
  }, [])
  return over ? <div className="drop-veil"><div className="drop"><Icon n="upload" /><b>松开就能导入</b></div></div> : null
}

export function App() {
  const { theme, bg: chosen, appearance, rotate, phone, mini, desk, themeOpen, toast, modal, readSize, lyricSize, zhSize } = useApp()
  const page = useRoute((s) => s.page)
  const track = useTrack(usePlayer((s) => s.trackId))
  const systemDark = useDarkSystem()
  const bg = theme === 'lol' || theme === 'genshin' ? bgById(chosen[theme]) : undefined
  const tone = bg ? bg.tone : theme === 'qq' ? 'light' : appearance === 'auto' ? (systemDark ? 'dark' : 'light') : appearance

  useLayoutEffect(() => {
    const el = document.documentElement
    // 换主题的瞬间关掉过渡，避免文字颜色一层层慢慢追上来
    el.classList.add('switching')
    const done = setTimeout(() => el.classList.remove('switching'), 60)
    Object.assign(el.dataset, { theme, tone, bg: bg?.id ?? '', shape: bg?.shape ?? '', page })
    const [accent, accent2] = bg ? [bg.accent, bg.accent2] : theme === 'apple' ? [track.accent[tone === 'dark' ? 1 : 0], track.colors[2]] : ['', '']
    for (const [k, v] of [['--accent', accent], ['--accent-2', accent2], ['--tint', bg?.tint ?? '']]) v ? el.style.setProperty(k, v) : el.style.removeProperty(k)
    return () => clearTimeout(done)
  }, [theme, tone, bg, track, page])

  const scanning = modal?.type === 'scan' // 相机画面上盖着黑色，状态栏的字要用白的
  useEffect(() => native?.tone(scanning ? 'dark' : tone), [tone, scanning])
  useLayoutEffect(() => {
    const ratio = { '--rd': readSize / lyricSize, '--zr': zhSize / lyricSize, '--ko': lyricSize / SIZES.lyricSize, '--kr': readSize / SIZES.readSize }
    for (const [k, v] of Object.entries(ratio)) document.documentElement.style.setProperty(k, v.toFixed(4))
  }, [readSize, lyricSize, zhSize])

  useEffect(() => {
    if (!rotate) return
    const t = setInterval(() => useApp.getState().nextBg(), rotate * 60000)
    return () => clearInterval(t)
  }, [rotate])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('input:not([type=range]), select, textarea, button, [role=dialog]')) return
      if (e.code === 'Space') (e.preventDefault(), player.toggle())
      if (e.code === 'ArrowRight' && e.ctrlKey) player.skip(1)
      if (e.code === 'ArrowLeft' && e.ctrlKey) player.skip(-1)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const Page = PAGES[page] ?? Discover
  return (
    <>
      <Backdrop bg={bg} track={track} />
      {phone ? (
        <PhoneFrame />
      ) : mini ? (
        <MiniPlayer />
      ) : (
        <div className="app" data-page={page}>
          <Sidebar />
          <div className="main">
            <Topbar />
            <main className="view" key={page}>
              <Page />
            </main>
          </div>
          <PlayerBar />
          <Tabs />
        </div>
      )}
      {desk && !phone && !native && <DeskLyric />}
      {themeOpen && <ThemePanel />}
      <Modals />
      {native && !onPhone && <DropZone />}
      {toast && <div className="toast" role="status" key={toast.id}>{toast.text}</div>}
    </>
  )
}
