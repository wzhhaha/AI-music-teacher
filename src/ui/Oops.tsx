import { Component, type ReactNode } from 'react'
import { native } from '../catalog'
import { useApp, usePlayer } from '../store'

/** 只管外观和用法的设置。恢复默认时只动这些，歌曲、歌词、收藏和学习记录都不碰。 */
const LOOKS = ['theme', 'appearance', 'bg', 'blur', 'dim', 'fx', 'rotate', 'readSize', 'lyricSize', 'zhSize', 'layers', 'assign', 'quality', 'tts', 'mic', 'vocal', 'music', 'headset', 'desk', 'deskLock', 'deskSize', 'toTray', 'align'] as const
function reset() {
  const plain = useApp.getInitialState()
  usePlayer.setState({ mode: 'list', queue: [] })
  if (native) for (const k of LOOKS) native.save(k, plain[k])
  else useApp.setState(Object.fromEntries(LOOKS.map((k) => [k, plain[k]])))
  location.reload()
}

/** 界面出错时不留一片空白：说清楚情况，给两条出路。 */
export class Oops extends Component<{ children: ReactNode }, { why: string }> {
  state = { why: '' }
  static getDerivedStateFromError = (e: Error) => ({ why: e?.message || '没有说明原因' })
  render() {
    if (!this.state.why) return this.props.children
    return (
      <div className="oops">
        <h1>界面出错了</h1>
        <p>你的歌曲、歌词和学习记录都还在。先重新载入试试；如果还是这样，就把外观和播放设置恢复成默认。</p>
        <div className="row">
          <button type="button" className="btn btn-main" onClick={() => location.reload()}>重新载入</button>
          <button type="button" className="btn btn-plain" onClick={reset}>恢复默认设置</button>
        </div>
        <small>{this.state.why}</small>
      </div>
    )
  }
}
