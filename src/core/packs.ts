// 本机模型：放在用户电脑上的大文件，由用户在设置里决定要不要下载。
export type PackId = 'hear' | 'split'
export interface PackInfo {
  name: string
  use: string
  url: string
  size: number // 要下载的字节数
  sha256: string
  files: Record<string, number> // 用到的文件和字节数，下载包里其余的不解压
  ram: string // 计算时大约占多少内存
}
const G = 'https://github.com/k2-fsa/sherpa-onnx/releases/'
export const PACKS: Record<PackId, PackInfo> = {
  hear: {
    name: '本机听写',
    use: '跟唱时在这台电脑上听写，不花钱，录音不发出去',
    url: G + 'download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',
    size: 163002883,
    sha256: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e',
    files: { 'model.int8.onnx': 239233841, 'tokens.txt': 315894 },
    ram: '450 MB',
  },
  split: {
    name: '人声分离',
    use: '关掉原唱时，做出干净的伴奏；还能听出原唱的旋律，教你每个词怎么唱、该升几个调还是降几个调',
    url: G + 'download/source-separation-models/sherpa-onnx-spleeter-2stems-int8.tar.bz2',
    size: 48623481,
    sha256: 'c5dc8edfa08cc9a6d82670fcca15cfe671e446385e1a28c9da8c1816d238ea17',
    files: { 'vocals.int8.onnx': 26238864, 'accompaniment.int8.onnx': 26238869 },
    ram: '750 MB',
  },
}
export interface PackState {
  id: PackId
  step: 'none' | 'get' | 'check' | 'unpack' | 'ready'
  got: number // step 是 get 时已经下载的字节数；none 时大于 0 表示上次没下完
}
export const diskOf = (p: PackInfo) => Object.values(p.files).reduce((a, b) => a + b, 0)
export const mb = (n: number) => `${n < 1e7 ? Math.max(0.1, n / 1e6).toFixed(1) : Math.round(n / 1e6)} MB`

/** 一段歌分离以后，每隔 HOP 秒听一次的结果。 */
export interface Frames {
  midi: Float32Array // 每一帧的音高，0 = 没有
  voice: Float32Array // 人声的响度
  back: Float32Array // 伴奏的响度
}
export const HOP = 0.02 // 每帧多少秒
