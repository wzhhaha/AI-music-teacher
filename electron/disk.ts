// 音乐库在电脑上怎么读写文件。
import { createWriteStream, existsSync, watch } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Disk } from '../src/host/library'
import { fingerprint, readTags, walk } from './files'

const low = (s: string) => s.toLowerCase()
const slash = (dir: string) => (dir.endsWith(sep) ? dir : dir + sep)

/** 把一份数据存成文件，返回它的位置。重名时在后面加数字；没存完就删掉。 */
export async function store(from: Readable, total: number, dir: string, name: string, ext: string, stop?: AbortSignal, tell?: (got: number, total: number) => void): Promise<string> {
  await mkdir(dir, { recursive: true })
  let path = ''
  for (let n = 1; !path || existsSync(path) || existsSync(path + '.part'); n++) path = join(dir, `${name}${n > 1 ? ` (${n})` : ''}.${ext}`)
  const part = path + '.part'
  const quiet = new AbortController() // 30 秒收不到新数据就放弃
  const rest = () => setTimeout(() => quiet.abort(), 30000)
  let idle = rest()
  let got = 0
  const meter = new Transform({
    transform(chunk, _, next) {
      got += chunk.length
      clearTimeout(idle)
      idle = rest()
      tell?.(got, total)
      next(null, chunk)
    },
  })
  try {
    await pipeline(from, meter, createWriteStream(part), { signal: stop ? AbortSignal.any([stop, quiet.signal]) : quiet.signal })
    if (total && got !== total) throw new Error('下载中断了，文件不完整。')
    await rename(part, path)
    return path
  } catch (e) {
    await rm(part, { force: true }).catch(() => {})
    throw e
  } finally {
    clearTimeout(idle)
  }
}

export const makeDisk = (fetch: typeof globalThis.fetch, trash: (path: string) => Promise<void>): Disk => ({
  async stat(path) {
    const { size, mtimeMs } = await stat(path)
    return { size, mtime: Math.round(mtimeMs) }
  },
  here: existsSync,
  lost: (path) => existsSync(path.slice(0, 3)),
  under: (path, root) => low(path).startsWith(low(slash(root))),
  async walk(root) {
    const s = await stat(root).catch(() => null)
    return s?.isDirectory() ? walk(root) : s?.isFile() ? [root] : []
  },
  print: fingerprint,
  tags: readTags,
  remove: (path) => rm(path, { force: true }),
  trash,
  watch(dir, fn) {
    try {
      const w = watch(dir, { recursive: true }, fn)
      w.on('error', () => w.close())
      return () => w.close()
    } catch {
      return null
    }
  },
  busy: (e) => (e as NodeJS.ErrnoException).code === 'EBUSY',

  async save(url, dir, name, ext, stop, tell) {
    const late = new AbortController() // 30 秒没有回应也放弃
    const timer = setTimeout(() => late.abort(), 30000)
    const r = await fetch(url, { signal: AbortSignal.any([stop, late.signal]) }).finally(() => clearTimeout(timer))
    if (!r.ok || !r.body) throw new Error(r.status === 403 || r.status === 404 ? '来源网站上的文件已经不在了。' : `来源网站返回了错误（${r.status}）。`)
    return store(Readable.fromWeb(r.body as never), Number(r.headers.get('content-length')) || 0, dir, name, ext, stop, tell)
  },
})
