// Windows 语音。浏览器内核只认新版语音，像英语 Zira 这样的经典语音，要请系统自带的 .NET 来读。缺的语音可以请 Windows 装。
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { VoicePack } from '../src/core/api'
import { LANG_NAME, type Lang } from '../src/core/words'

// 一行一个请求：编号|语言|语速|文字（base64）。回一行：编号|结果（base64），没有这种语音就留空。
const SCRIPT = String.raw`
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
Add-Type -AssemblyName System.Speech
$tts=New-Object System.Speech.Synthesis.SpeechSynthesizer
$all=@($tts.GetInstalledVoices()|?{$_.Enabled}|%{$_.VoiceInfo})
while(($line=[Console]::In.ReadLine()) -ne $null){
  $ask=$line.Split('|');$res=''
  try{
    if($ask[1] -eq '?'){$res=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($all|%{$_.Culture.Name}) -join ','))}
    else{
      $who=$all|?{$_.Culture.Name -like $ask[1]}|select -First 1
      if($who){
        $mem=New-Object IO.MemoryStream
        $tts.SelectVoice($who.Name);$tts.Rate=[int]$ask[2];$tts.SetOutputToWaveStream($mem)
        $tts.Speak([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ask[3])));$tts.SetOutputToNull()
        $res=[Convert]::ToBase64String($mem.ToArray())
      }
    }
  }catch{}
  [Console]::Out.WriteLine($ask[0]+'|'+$res)
}`
const CULTURE: Partial<Record<Lang, string>> = { ja: 'ja-*', ko: 'ko-*', en: 'en-*', yue: 'zh-HK' }
const powershell = (script: string) => ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]

/* ---------- 语音包 ---------- */
/** 语音包在 Windows 里叫什么，装好后在注册表里是什么样。 */
const PACK: Partial<Record<Lang, [tag: string, token: RegExp]>> = { ja: ['ja-JP', /_ja-?JP_/i], ko: ['ko-KR', /_ko-?KR_/i], en: ['en-US', /_en-?[a-z]{2}_/i], yue: ['zh-HK', /_zh-?HK_/i] }
const SOFT = 'HKLM\\SOFTWARE\\Microsoft\\'
const WIN = process.env.SystemRoot ?? 'C:\\Windows'
const reg = (...query: string[]) => new Promise<string>((ok) => execFile(join(WIN, 'System32', 'reg.exe'), ['query', ...query], { windowsHide: true, maxBuffer: 1e7 }, (_, out) => ok(out ?? '')))

/** 用管理员身份运行 Windows 自己的程序，确认窗口由系统弹出。写出它的退出码；没能启动就写 e 加错误码，1223 是用户没有同意。owner 是我们的窗口，有它确认窗口才会出现在最前面。 */
export const asAdmin = (exe: string, args: string, owner: string, verb = 'runas') => `
$i=New-Object Diagnostics.ProcessStartInfo ([Environment]::SystemDirectory+'\\${exe}'),'${args}'
$i.Verb='${verb}';$i.WindowStyle='Hidden';$i.ErrorDialog=$true;$i.ErrorDialogParentHandle=[IntPtr]${owner}
try{$p=[Diagnostics.Process]::Start($i);$p.WaitForExit();[Console]::Out.Write($p.ExitCode)}
catch{$e=$_.Exception;while($e.InnerException){$e=$e.InnerException};[Console]::Out.Write('e'+$e.NativeErrorCode)}`

/** 没装上的原因。code 是 asAdmin 写出来的结果。 */
function whyNot(code: string) {
  if (code === 'e1223') return '没有得到管理员的同意，所以没有安装。'
  const hex = code.startsWith('e') ? code : '0x' + (+code >>> 0).toString(16)
  if (/^0x(8024(0438|4)|80072[ef]|800f0906)/.test(hex)) return `连不上 Windows 更新（${hex}）。请检查网络。开着代理软件的话，先关掉它再试。`
  if (/^0x800f09(07|54)/.test(hex)) return `这台电脑的 Windows 更新由单位统一管理，装不了语音（${hex}）。`
  return `Windows 没有装上（错误 ${hex}）。可以重启电脑再试一次。`
}

/** Windows 的安装记录里写着下载了多少。只看 since 以后的；看不到也没关系，只是不显示百分比。 */
async function downloaded(log: string, since: string) {
  const file = await open(log).catch(() => null)
  if (!file) return
  try {
    const { size } = await file.stat()
    const tail = Buffer.alloc(Math.min(size, 40000))
    await file.read(tail, 0, tail.length, size - tail.length)
    const last = [...tail.toString('latin1').matchAll(/^(\S+ [\d:]+),.*Downloading update \((\d+) of (\d+) bytes\)/gm)].at(-1)
    if (last && last[1] >= since && +last[3]) return +last[2] / +last[3]
  } catch {
  } finally {
    await file.close()
  }
}

interface Options {
  emit: (p: VoicePack) => void
  owner: () => string // 主窗口的句柄
  idle?: number
  fake?: { run: string[]; tokens: string; log: string } // 测试时用：代替 Windows 的安装程序、注册表位置和安装记录
}
/** 朗读的程序用到时才启动，idle 毫秒没人用就关掉。它只在启动时看一遍有哪些语音。 */
export function makeVoice({ emit, owner, idle = 120000, fake }: Options) {
  let ps: ChildProcess | null = null
  let last = 0
  let rest: NodeJS.Timeout | undefined
  const waiting = new Map<string, (res: Buffer) => void>()
  function start() {
    const me = spawn('powershell.exe', powershell(SCRIPT), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let tail = ''
    me.stdout!.setEncoding('latin1').on('data', (chunk: string) => {
      const lines = (tail + chunk).split('\n')
      tail = lines.pop()!
      for (const line of lines) {
        const [no, res = ''] = line.trim().split('|')
        waiting.get(no)?.(Buffer.from(res, 'base64'))
      }
    })
    const gone = () => {
      if (ps !== me) return
      ps = null
      for (const done of waiting.values()) done(Buffer.alloc(0))
    }
    me.stdin!.on('error', () => {})
    me.on('error', gone)
    me.on('close', gone)
    return me
  }
  function stop() {
    const me = ps
    ps = null
    me?.stdin?.end() // 输入关闭后脚本自己退出
  }
  const ask = (lang: string, rate = 0, text = '') =>
    new Promise<Buffer>((ok) => {
      const no = String(++last)
      const done = (res: Buffer) => (clearTimeout(late), waiting.delete(no), ok(res))
      const late = setTimeout(() => done(Buffer.alloc(0)), 20000)
      waiting.set(no, done)
      ps ??= start()
      ps.stdin!.write([no, lang, rate, Buffer.from(text).toString('base64')].join('|') + '\n')
      clearTimeout(rest)
      rest = setTimeout(stop, idle)
      rest.unref()
    })

  /** 注册表里登记的语音，新版和经典的都算。 */
  const tokens = async () => (await Promise.all((fake ? [fake.tokens] : ['Speech_OneCore', 'Speech'].map((x) => `${SOFT}${x}\\Voices\\Tokens`)).map((key) => reg(key)))).join('\n')
  async function stepOf(lang: Lang, have: string): Promise<VoicePack['step']> {
    const [tag, token] = PACK[lang]!
    if (token.test(have)) return 'has'
    // 文件已经装好、等重启生效的包，状态是 60、65 或 70
    const keys = (await reg(SOFT + 'Windows\\CurrentVersion\\Component Based Servicing\\Packages', '/k', '/f', `LanguageFeatures-TextToSpeech-${tag}-Package~`)).match(/^HKEY.+/gm) ?? []
    const states = await Promise.all(keys.map((key) => reg(key.trim(), '/v', 'CurrentState')))
    return states.some((s) => /0x(60|65|70)\b/.test(s)) ? 'restart' : 'none'
  }
  let job: VoicePack | null = null // 正在装的那一种，一次只装一种
  const install = (tag: string) =>
    new Promise<string>((ok) => {
      const args = `/Online /NoRestart /Quiet /Add-Capability /CapabilityName:Language.TextToSpeech~~~${tag}~0.0.1.0`
      const [exe, ...rest] = fake ? [...fake.run, tag] : ['powershell.exe', ...powershell(asAdmin('dism.exe', args, owner()))]
      execFile(exe, rest, { windowsHide: true }, (_, out) => ok(String(out ?? '').trim() || 'e0'))
    })

  return {
    async voicePacks() {
      const have = await tokens()
      return Promise.all((Object.keys(PACK) as Lang[]).map(async (lang): Promise<VoicePack> => (job?.lang === lang ? job : { lang, step: await stepOf(lang, have) })))
    },
    async addVoice(lang: Lang) {
      if (!PACK[lang]) throw new Error('Windows 没有这种语音。')
      if (job) throw new Error(`正在装${LANG_NAME[job.lang]}语音，等它装完再装别的。`)
      emit((job = { lang, step: 'busy' }))
      const since = new Date().toLocaleString('sv') // 和安装记录里的时间一样的写法
      const watch = setInterval(async () => {
        const part = await downloaded(fake?.log ?? join(WIN, 'Logs', 'CBS', 'CBS.log'), since)
        const next = part ?? (job?.part === undefined ? undefined : 1) // 下完以后，记录里就不再写下载了多少
        if (job && job.part !== next) emit((job = { ...job, part: next }))
      }, 2000)
      const code = await install(PACK[lang][0])
      clearInterval(watch)
      stop() // 下次朗读时重新启动，就认得新装的语音了
      const step = await stepOf(lang, await tokens())
      job = null
      const end: VoicePack = step === 'none' ? (code === '0' || code === '3010' ? { lang, step: 'restart' } : { lang, step, why: whyNot(code) }) : { lang, step }
      emit(end)
      if (end.why) throw new Error(end.why)
    },
    async voices() {
      const names = (await ask('?')).toString().split(',')
      return (Object.keys(CULTURE) as Lang[]).filter((l) => names.some((n) => n.startsWith(CULTURE[l]!.replace('*', ''))))
    },
    /** rate 1 是正常语速。系统的语速分 -10 到 10 档，正负 10 档是三倍快慢。 */
    async read(lang: Lang, text: string, rate: number) {
      const to = CULTURE[lang]
      if (!to || !text.trim()) return null
      const say = () => ask(to, Math.max(-10, Math.min(10, Math.round((10 * Math.log(rate || 1)) / Math.log(3)))), text.slice(0, 500))
      let wav = await say()
      // 用户刚在 Windows 设置里装好的语音，已经开着的朗读程序不认得，重开一次
      if (wav.length <= 44 && PACK[lang]![1].test(await tokens())) (stop(), (wav = await say()))
      return wav.length > 44 ? new Uint8Array(wav) : null
    },
  }
}
