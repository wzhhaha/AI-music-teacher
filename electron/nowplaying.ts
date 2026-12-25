// 跟随播放：读取 Windows 的“正在播放”。只读歌名、歌手、封面和进度，不碰对方的文件。
import { spawn, type ChildProcess } from 'node:child_process'
import type { NowPlaying } from '../src/core/api'

// PowerShell 变量名不分大小写，类型变量统一用 T 开头，避免和循环变量重名。
// 有播放器刚退出时，Windows 给的 $mgr 可能一直停在旧样子，所以没有歌在放时每 4 秒、在放时每 15 秒重新要一份。
const SCRIPT = String.raw`
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
$out=New-Object IO.StreamWriter([Console]::OpenStandardOutput(),(New-Object Text.UTF8Encoding($false)));$out.AutoFlush=$true
$inp=New-Object IO.StreamReader([Console]::OpenStandardInput())
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$TMgr=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$TProp=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$TStream=[Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
$asTask=([WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1'})[0]
$toStream=[IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead',[Type[]]@([Windows.Storage.Streams.IInputStream,Windows.Storage.Streams,ContentType=WindowsRuntime]))
function Wait-Op($op,$kind){$job=$asTask.MakeGenericMethod($kind).Invoke($null,@($op));if(!$job.Wait(2500)){throw 'timeout'};$job.Result}
$mgr=$null;try{$mgr=Wait-Op ($TMgr::RequestAsync()) $TMgr}catch{}
$clock=[Diagnostics.Stopwatch]::StartNew();$ask=$null;$due=4000;$live=$false
$last='';$drawn=@{};$cmd=$inp.ReadLineAsync()
while($true){
  $now=$clock.ElapsedMilliseconds
  if($ask -and $ask.IsCompleted){if($ask.Status -eq 'RanToCompletion'){$mgr=$ask.Result};$ask=$null;$due=$now+4000}
  if($now -ge $due -and (!$live -or $now -ge $due+11000)){try{$ask=$asTask.MakeGenericMethod($TMgr).Invoke($null,@($TMgr::RequestAsync()))}catch{};$due=$now+15000}
  $all=@();if($mgr){try{$all=@($mgr.GetSessions())}catch{$mgr=$null;$due=$now}}
  if($cmd.IsCompleted){
    $line=$cmd.Result
    if($line -eq $null){break}
    $word=$line.Split('|')
    foreach($ses in $all){if($ses.SourceAppUserModelId -eq $word[1]){try{
      switch($word[0]){
        'play'{$null=Wait-Op ($ses.TryPlayAsync()) ([bool])}
        'pause'{$null=Wait-Op ($ses.TryPauseAsync()) ([bool])}
        'next'{$null=Wait-Op ($ses.TrySkipNextAsync()) ([bool])}
        'prev'{$null=Wait-Op ($ses.TrySkipPreviousAsync()) ([bool])}
        'seek'{$null=Wait-Op ($ses.TryChangePlaybackPositionAsync([long]$word[2])) ([bool])}
      }}catch{}}}
    $cmd=$inp.ReadLineAsync()
  }
  $list=New-Object Collections.ArrayList
  foreach($ses in $all){try{
    $prop=Wait-Op ($ses.TryGetMediaPropertiesAsync()) $TProp
    $info=$ses.GetPlaybackInfo();$time=$ses.GetTimelineProperties()
    $item=[ordered]@{app=$ses.SourceAppUserModelId;title=$prop.Title;artist=$prop.Artist;album=$prop.AlbumTitle;playing=([int]$info.PlaybackStatus -eq 4);pos=$time.Position.TotalSeconds;dur=$time.EndTime.TotalSeconds;at=$time.LastUpdatedTime.ToUnixTimeMilliseconds()}
    $null=$list.Add($item)
    $mark=$item.title+'|'+$item.artist
    if($drawn[$item.app] -ne $mark -and $prop.Thumbnail){
      $drawn[$item.app]=$mark
      try{
        $src=$toStream.Invoke($null,@(Wait-Op ($prop.Thumbnail.OpenReadAsync()) $TStream))
        $mem=New-Object IO.MemoryStream;$src.CopyTo($mem);$src.Dispose()
        if($mem.Length -gt 0 -and $mem.Length -lt 4MB){$out.WriteLine((ConvertTo-Json -Compress @{title=$item.title;artist=$item.artist;art=[Convert]::ToBase64String($mem.ToArray())}))}
      }catch{}
    }
  }catch{}}
  $live=@($list|?{$_.playing}).Count -gt 0
  $json=ConvertTo-Json -Compress -InputObject @{list=@($list)}
  if($json -ne $last){$out.WriteLine($json);$last=$json}
  Start-Sleep -Milliseconds 300
}`

const NAMES: [RegExp, string][] = [
  [/cloudmusic/i, '网易云音乐'], [/qqmusic/i, 'QQ 音乐'], [/kugou/i, '酷狗音乐'], [/kuwo|kwmusic/i, '酷我音乐'], [/spotify/i, 'Spotify'], [/applemusic/i, 'Apple Music'],
  [/msedge/i, 'Edge 浏览器'], [/chrome/i, 'Chrome 浏览器'], [/firefox|308046B0AF4A39CB/i, 'Firefox 浏览器'], [/ZuneMusic/i, '媒体播放器'], [/foobar/i, 'foobar2000'], [/potplayer/i, 'PotPlayer'],
]
export const appName = (app: string) => NAMES.find(([re]) => re.test(app))?.[1] ?? app.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '')

interface Hooks {
  self: string // 本软件自己的编号，要排除掉
  list: (list: NowPlaying[]) => void
  art: (title: string, artist: string, data: Buffer) => void
  down: () => void // 连续启动失败
}
export function makeFollower(h: Hooks) {
  let ps: ChildProcess | null = null
  let fails = 0
  function start() {
    if (ps) return
    const born = Date.now()
    const me = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    ps = me
    let rest = ''
    me.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        try {
          const m = JSON.parse(line)
          if (m.art) h.art(m.title, m.artist, Buffer.from(m.art, 'base64'))
          else h.list((m.list as NowPlaying[]).filter((x) => x.app !== h.self && x.title).map((x) => ({ ...x, name: appName(x.app) })))
        } catch {}
      }
    })
    me.stdin!.on('error', () => {})
    me.on('error', () => {})
    me.on('close', () => {
      if (ps !== me) return // 是主动停掉的
      ps = null
      fails = Date.now() - born > 20000 ? 0 : fails + 1
      if (fails < 3) setTimeout(start, 1000)
      else (h.list([]), h.down())
    })
  }
  return {
    start: () => ((fails = 0), start()),
    stop() {
      const me = ps
      ps = null
      me?.stdin?.end() // 输入关闭后脚本自己退出
      setTimeout(() => me?.exitCode === null && me.kill(), 3000).unref()
    },
    send: (cmd: string, app: string, at?: number) => void ps?.stdin?.write([cmd, app.replace(/[|\r\n]/g, ''), at === undefined ? '' : Math.round(at * 1e7)].join('|') + '\n'),
  }
}
