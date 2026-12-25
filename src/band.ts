// 关掉原唱时用的伴奏：在本机把人声分离出去，压成文件存下来，每首歌只用算一次。
import { create } from 'zustand'
import { native, trackById } from './catalog'
import { oggWriter } from './lib/ogg'
import { RATE, walk } from './melody'
import { packOn } from './store'

export const useBand = create<{ id: string; done: number }>(() => ({ id: '', done: 0 }))
let turn = 0
export const stopBand = () => {
  turn++
  if (useBand.getState().id) useBand.setState({ id: '', done: 0 })
}

const known = new Map<string, Promise<string | null>>()
const failed = new Set<string>() // 做不了的歌，这次打开软件期间不再试
/** 这首歌做好的伴奏的地址，没有就是 null。 */
export function bandOf(id: string): Promise<string | null> {
  if (!native || !trackById(id).real) return Promise.resolve(null)
  let job = known.get(id)
  if (!job) known.set(id, (job = native.bandOf(id).catch(() => null)))
  return job
}
/** 文件读不出来时，当作没有。 */
export const loseBand = (id: string) => void known.set(id, Promise.resolve(null))

const SEAM = 0.05 // 相邻两段重叠一点再淡入淡出，接缝就听不出来
/** 在后台做一份伴奏，做好返回 true。没装“人声分离”，或者中途不要了，返回 false。 */
export async function makeBand(id: string): Promise<boolean> {
  if (useBand.getState().id === id) return false // 正在做
  stopBand()
  if (!packOn('split') || failed.has(id)) return false
  const mine = turn
  const live = () => mine === turn
  useBand.setState({ id, done: 0 })
  try {
    const out = oggWriter(RATE)
    const seam = Math.round(SEAM * RATE)
    let tail: Float32Array[] | null = null
    const dur = await walk(id, live, (l, r, skip, take) => native!.band(l, r, skip, take + SEAM), (part, at, dur) => {
      const from = tail
      if (from) part.forEach((x, c) => from[c].forEach((v, i) => (x[i] = (v * (seam - i) + x[i] * i) / seam)))
      const end = part[0].length - seam
      tail = part.map((x) => x.slice(end))
      out.add(part.map((x) => x.subarray(0, end)))
      useBand.setState({ id, done: Math.min(1, (at + part[0].length / RATE) / dur) })
    })
    const file = dur && (await out.end())
    if (!file || !live()) return false
    known.set(id, Promise.resolve(await native!.keepBand(id, file)))
    return live()
  } catch (e) {
    if (!live()) return false
    failed.add(id)
    throw e
  } finally {
    if (live()) useBand.setState({ id: '', done: 0 })
  }
}
