// 计算进程：在这里跑本机模型，界面不会卡；进程一关，内存就全部还给系统。
import { createRequire } from 'node:module'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { HOP, type Frames } from '../src/core/packs'
import { pitchOf } from '../src/core/pitch'
import type { Lang } from '../src/core/words'

const [runtime, models] = process.argv.slice(-2)
const lib = createRequire(__filename)(join(runtime, 'sherpa-onnx.node'))
const numThreads = Math.max(1, Math.min(4, cpus().length >> 1)) // 留一半给系统，再多也快不了多少
/** 模型文件夹的路径里有中文，运行库可能认不出。先进到那个文件夹，用英文的相对路径载入，再退出来：不退的话文件夹会被占住，删不掉。 */
function load<T>(pack: string, make: () => T): T {
  process.chdir(join(models, pack))
  try {
    return make()
  } finally {
    process.chdir(runtime)
  }
}

let ear: unknown = null
let tuned = ''
function hear(lang: Lang, wav: Uint8Array): string {
  const language = lang === 'und' ? 'auto' : lang
  const config = { featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { senseVoice: { model: './model.int8.onnx', language, useInverseTextNormalization: 0 }, tokens: './tokens.txt', numThreads, provider: 'cpu', debug: 0 } }
  if (!ear) ear = load('hear', () => lib.createOfflineRecognizer(config))
  else if (tuned !== language) lib.offlineRecognizerSetConfig(ear, config) // 换语言不用重新载入，否则每种语言各占 300 MB
  tuned = language
  const pcm = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.byteLength))
  const stream = lib.createOfflineStream(ear)
  lib.acceptWaveformOffline(stream, { samples: Float32Array.from(pcm, (v) => v / 32768), sampleRate: 16000 })
  lib.decodeOfflineStream(ear, stream)
  return String(JSON.parse(lib.getOfflineStreamResultAsJson(stream)).text ?? '').trim()
}

let knife: unknown = null
/** 分成人声和伴奏两份，各有左右两个声道。 */
function cut(left: Float32Array, right: Float32Array) {
  knife ??= load('split', () => lib.createOfflineSourceSeparation({ model: { spleeter: { vocals: './vocals.int8.onnx', accompaniment: './accompaniment.int8.onnx' }, numThreads, provider: 'cpu', debug: 0 } }))
  const { stems, sampleRate: rate } = lib.offlineSourceSeparationProcess(knife, { samples: [left, right], sampleRate: 44100, enableExternalBuffer: false }) as { stems: Float32Array[][]; sampleRate: number }
  return { stems, rate }
}
/** 只要伴奏。前 skip 秒只是给模型看的上文，结果从 skip 开始，共 take 秒，不够的部分是静音。 */
function band(left: Float32Array, right: Float32Array, skip: number, take: number): Float32Array[] {
  const { stems, rate } = cut(left, right)
  const from = Math.round(skip * rate)
  return stems[1].map((x) => {
    const out = new Float32Array(Math.round(take * rate))
    out.set(x.subarray(from, from + out.length))
    return out
  })
}
/** 分出人声，再逐帧听音高。skip 和 take 同上。 */
function split(left: Float32Array, right: Float32Array, skip: number, take: number): Frames {
  const { stems, rate } = cut(left, right)
  const mono = ([l, r]: Float32Array[]) => l.map((v, i) => (v + (r ?? l)[i]) / 2)
  const [vocals, back] = stems.map(mono)
  const size = Math.round(rate * 0.046)
  const count = Math.floor(take / HOP)
  const out: Frames = { midi: new Float32Array(count), voice: new Float32Array(count), back: new Float32Array(count) }
  const loud = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / (x.length || 1))
  for (let i = 0; i < count; i++) {
    const from = Math.round((skip + i * HOP) * rate - size / 2)
    if (from < 0 || from + size > vocals.length) continue
    const x = vocals.subarray(from, from + size)
    out.voice[i] = loud(x)
    out.back[i] = loud(back.subarray(from, from + size))
    const p = pitchOf(x, rate)
    if (p) out.midi[i] = p.midi
  }
  return out
}

const can: Record<string, (...a: any[]) => unknown> = { hear, split, band }
process.parentPort.on('message', ({ data: { id, what, args } }) => {
  try {
    process.parentPort.postMessage({ id, ok: can[what](...args) })
  } catch (e) {
    process.parentPort.postMessage({ id, error: '本机模型出错了：' + String((e as Error).message ?? e).slice(0, 200) })
  }
})
