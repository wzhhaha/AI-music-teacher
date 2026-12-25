// 麦克风：录一句话、看音量、说完自动停。录音只留在内存里。
import { phone } from '../catalog'
import { pitchOf } from '../core/pitch'
import { toWav } from './wav'

export interface Take {
  pcm: Float32Array // 单声道，RATE 采样率，已经去掉头尾的安静部分
  wav: Uint8Array
  url: string // 回放用
  sec: number
}
export const RATE = 16000

const WHY: Record<string, string> = {
  NotAllowedError: phone ? '没有使用麦克风的权限。请到手机设置 → 应用 → AI-SING → 权限里，允许使用麦克风。' : '没有使用麦克风的权限。请打开 Windows 设置 → 隐私和安全性 → 麦克风，允许桌面应用使用麦克风。',
  NotFoundError: '没有找到麦克风。请插上麦克风或带麦的耳机，再试一次。',
  NotReadableError: '麦克风打不开，可能正被别的程序占用。',
  OverconstrainedError: '上次选的麦克风不在了，请在设置里重新选一个。',
}
export async function openMic(device = '', along = false): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('这个环境不能录音。')
  const want = { echoCancellation: along, noiseSuppression: false, autoGainControl: true, channelCount: 1 }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...want, ...(device && { deviceId: { exact: device } }) } })
  } catch (e) {
    const { name } = e as Error
    if (device && (name === 'OverconstrainedError' || name === 'NotFoundError')) return openMic('', along) // 选过的麦克风拔掉了，用默认的
    throw new Error(WHY[name] ?? '麦克风打不开，请重试。')
  }
}
export const listMics = async () => (await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? []).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications')

let ctx: AudioContext | null = null
export const audioContext = async () => {
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') await ctx.resume()
  return ctx
}
const rms = (b: Float32Array) => Math.sqrt(b.reduce((s, v) => s + v * v, 0) / b.length)

export interface Recording {
  /** 停下并取回录音。skip = 丢掉开头几秒（放前奏的时间）。没有声音时返回 null。 */
  stop(skip?: number): Promise<Take | null>
  cancel(): void
}
interface Watch {
  device?: string
  along?: boolean // 同时放着原唱
  max?: number // 最多录多少秒
  onLevel?: (level: number) => void // 0 到 1
  onEnd?: () => void // 说完了，或者到了最长时间
  quiet?: boolean // 说完后自动停
}
export async function record({ device, along, max = 20, onLevel, onEnd, quiet = true }: Watch): Promise<Recording> {
  const stream = await openMic(device, along)
  const ac = await audioContext()
  const node = ac.createMediaStreamSource(stream)
  const eye = ac.createAnalyser()
  eye.fftSize = 1024
  node.connect(eye)
  const type = ['audio/webm;codecs=pcm', 'audio/webm;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t))
  const rec = new MediaRecorder(stream, { mimeType: type })
  const parts: Blob[] = []
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data)
  const done = new Promise<void>((ok) => (rec.onstop = () => ok()))
  rec.start(500)

  const buf = new Float32Array(eye.fftSize)
  const born = performance.now()
  let floor = 0.004 // 环境噪声
  let spoke = 0 // 出声多久了，毫秒
  let calm = born // 从什么时候开始安静
  let last = born
  const timer = setInterval(() => {
    eye.getFloatTimeDomainData(buf)
    const level = rms(buf)
    const now = performance.now()
    const loud = level > Math.max(0.012, floor * 3)
    if (now - born < 300) floor = Math.max(floor, Math.min(level, 0.03))
    if (loud) (spoke += now - last), (calm = now)
    last = now
    onLevel?.(Math.min(1, Math.sqrt(level) * 2.2))
    if ((quiet && spoke > 350 && now - calm > 1500) || now - born > max * 1000) (clearInterval(timer), onEnd?.())
  }, 50)
  const close = () => {
    clearInterval(timer)
    node.disconnect()
    stream.getTracks().forEach((t) => t.stop())
  }
  return {
    async stop(skip = 0) {
      clearInterval(timer)
      if (rec.state !== 'inactive') rec.stop()
      await done
      close()
      const raw = await new Blob(parts, { type }).arrayBuffer()
      const audio = await ac.decodeAudioData(raw)
      const pcm = trim(await mono(audio, skip))
      if (!pcm) return null
      const wav = toWav(pcm, RATE)
      return { pcm, wav, url: URL.createObjectURL(new Blob([wav as BlobPart], { type: 'audio/wav' })), sec: pcm.length / RATE }
    },
    cancel() {
      if (rec.state !== 'inactive') rec.stop()
      close()
    },
  }
}
/** 混成单声道并换成 16 kHz。 */
export async function mono(audio: AudioBuffer, skip = 0, rate = RATE): Promise<Float32Array> {
  const sec = audio.duration - skip
  if (sec < 0.1) return new Float32Array()
  const off = new OfflineAudioContext(1, Math.ceil(sec * rate), rate)
  const src = off.createBufferSource()
  src.buffer = audio
  src.connect(off.destination)
  src.start(0, skip)
  return (await off.startRendering()).getChannelData(0)
}
/** 去掉头尾的安静部分，各留 0.2 秒。整段都没有人声时返回 null。 */
export function trim(pcm: Float32Array): Float32Array | null {
  const step = RATE / 50
  const levels: number[] = []
  for (let i = 0; i + step <= pcm.length; i += step) levels.push(rms(pcm.subarray(i, i + step)))
  if (levels.length < 10) return null
  const sorted = [...levels].sort((a, b) => a - b)
  const top = sorted[Math.floor(sorted.length * 0.97)]
  const floor = sorted[Math.floor(sorted.length * 0.1)]
  if (top < 0.006) return null
  const line = Math.max(0.004, Math.min(top * 0.12, floor * 3 || Infinity))
  const from = levels.findIndex((l) => l > line)
  const to = levels.findLastIndex((l) => l > line)
  if (from < 0 || to - from < 6) return null
  return pcm.slice(Math.max(0, from - 10) * step, Math.min(levels.length, to + 11) * step)
}

/** 实时听音高。环境声不算；along 表示同时放着歌，会消掉音箱里的声音。返回停止函数。 */
export async function hearPitch(device: string, along: boolean, on: (p: { midi: number; clear: number } | null, sec: number) => void) {
  const stream = await openMic(device, along)
  const ac = await audioContext()
  const node = ac.createMediaStreamSource(stream)
  const eye = ac.createAnalyser()
  eye.fftSize = 4096
  node.connect(eye)
  const buf = new Float32Array(eye.fftSize)
  const born = performance.now()
  let floor = 0.004
  const timer = setInterval(() => {
    eye.getFloatTimeDomainData(buf)
    const sec = (performance.now() - born) / 1000
    const level = rms(buf)
    if (sec < 0.5) return void (sec > 0.15 && (floor = Math.max(floor, Math.min(level, 0.02))))
    on(level > floor * 2.5 ? pitchOf(buf, ac.sampleRate) : null, sec)
  }, 25)
  return () => {
    clearInterval(timer)
    node.disconnect()
    stream.getTracks().forEach((t) => t.stop())
  }
}
