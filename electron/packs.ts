// 本机模型的下载、核对、解压和删除，以及用它们计算的进程。
import { utilityProcess, type UtilityProcess } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { rename, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { diskOf, mb, PACKS, type Frames, type PackId, type PackState } from '../src/core/packs'
import type { Lang } from '../src/core/words'

interface Deps {
  dir: string // 模型放在哪里
  runtime: string // 运行库的文件夹
  worker: string // 计算进程的程序文件
  fetch: typeof globalThis.fetch
  emit: (s: PackState) => void
  idle?: number // 闲置多少毫秒就关掉计算进程，还回内存
}

export function makePacks({ dir, runtime, worker, fetch, emit, idle: quiet = 60000 }: Deps) {
  mkdirSync(dir, { recursive: true })
  const jobs = new Map<PackId, { stop: AbortController; state: PackState }>()
  const home = (id: PackId) => join(dir, id)
  const part = (id: PackId) => join(dir, id + '.part')
  const sizeOf = (path: string) => (existsSync(path) ? statSync(path).size : -1)
  const ready = (id: PackId) => Object.entries(PACKS[id].files).every(([name, size]) => sizeOf(join(home(id), name)) === size)
  const state = (id: PackId): PackState => jobs.get(id)?.state ?? (ready(id) ? { id, step: 'ready', got: 0 } : { id, step: 'none', got: Math.max(0, sizeOf(part(id))) })
  const list = () => (Object.keys(PACKS) as PackId[]).map(state)

  /* ---------- 下载 ---------- */
  async function download(id: PackId, stop: AbortSignal, tell: (got: number) => void) {
    const { url, size } = PACKS[id]
    const file = part(id)
    for (let miss = 0; ; ) {
      const have = Math.max(0, sizeOf(file))
      if (have === size) return
      if (have > size) await rm(file)
      try {
        const quiet = new AbortController() // 40 秒收不到新数据就重连，从断开的地方接着下
        let timer = setTimeout(() => quiet.abort(), 40000)
        const from = have > size ? 0 : have
        const r = await fetch(url, { headers: from ? { range: `bytes=${from}-` } : {}, signal: AbortSignal.any([stop, quiet.signal]) })
        if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`)
        let got = r.status === 206 ? from : 0
        const out = createWriteStream(file, { flags: got ? 'a' : 'w' })
        try {
          await pipeline(async function* () {
            for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
              clearTimeout(timer)
              timer = setTimeout(() => quiet.abort(), 40000)
              got += chunk.length
              miss = 0
              tell(got)
              yield chunk
            }
          }, out)
        } finally {
          clearTimeout(timer)
        }
      } catch (e) {
        if (stop.aborted || (e as NodeJS.ErrnoException).code === 'ENOSPC') throw e
        if (++miss > 5) throw new Error('下载断了好几次。已经下好的部分会留着，过一会儿再点“继续下载”；也可以用浏览器下载后点“从文件安装”。')
        await new Promise((ok) => setTimeout(ok, 1500 * miss))
      }
    }
  }
  async function digest(path: string) {
    const hash = createHash('sha256')
    await pipeline(createReadStream(path, { highWaterMark: 1 << 20 }), hash)
    return hash.digest('hex')
  }
  /** Windows 自带的 tar 能解 bz2。文件从管道送进去，路径里有中文也不要紧。 */
  async function unpack(id: PackId, path: string, stop: AbortSignal) {
    const tmp = home(id) + '.tmp'
    await rm(tmp, { recursive: true, force: true })
    mkdirSync(tmp, { recursive: true })
    const names = Object.keys(PACKS[id].files).map((n) => '*/' + n)
    const tar = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xjf', '-', '--strip-components', '1', ...names], { cwd: tmp, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, signal: stop })
    const end = new Promise<number | null>((ok, no) => tar.on('error', no).on('close', ok))
    end.catch(() => {}) // 下面会等它；先接住，免得在管道还没写完时报“没人处理”
    await pipeline(createReadStream(path), tar.stdin!).catch(() => {}) // 要的文件都解出来后，tar 可能提前关掉管道
    if ((await end) !== 0) throw new Error('解压失败，请重试。')
    await rm(home(id), { recursive: true, force: true })
    await rename(tmp, home(id))
    if (!ready(id)) throw new Error('解压出来的文件不完整，请重试。')
  }

  /** from 是用户自己下载好的文件；没有就从网上下。 */
  async function get(id: PackId, from?: string) {
    if (!(id in PACKS)) throw new Error('没有这个模型。')
    if (jobs.has(id) || ready(id)) return
    const { size, sha256, name } = PACKS[id]
    const job = { stop: new AbortController(), state: { id, step: from ? 'check' : 'get', got: 0 } as PackState }
    const { signal } = job.stop
    let last = 0
    const to = (step: PackState['step'], got = 0) => {
      const now = Date.now()
      if (step === job.state.step && now - last < 250) return void (job.state = { id, step, got })
      last = now
      emit((job.state = { id, step, got }))
    }
    jobs.set(id, job)
    emit(job.state)
    try {
      const disk = await statfs(dir)
      const need = diskOf(PACKS[id]) + (from ? 0 : size - Math.max(0, sizeOf(part(id)))) + 5e7
      if (disk.bavail * disk.bsize < need) throw new Error(`硬盘空间不够，至少要空出 ${mb(need)}。`)
      if (from && (await stat(from)).size !== size) throw new Error(`这个文件不对。要选的是 ${PACKS[id].url.split('/').at(-1)}。`)
      if (!from) await download(id, signal, (got) => to('get', got))
      to('check')
      if ((await digest(from ?? part(id))) !== sha256) {
        if (!from) await rm(part(id), { force: true })
        throw new Error(from ? `这个文件和“${name}”对不上，可能没有下载完整。` : '下载的文件不完整，请重新下载。')
      }
      signal.throwIfAborted()
      to('unpack')
      await unpack(id, from ?? part(id), signal)
      await rm(part(id), { force: true })
    } catch (e) {
      await rm(home(id) + '.tmp', { recursive: true, force: true }).catch(() => {})
      if (signal.aborted) return
      throw (e as NodeJS.ErrnoException).code === 'ENOSPC' ? new Error('硬盘满了，清出一些空间再试。') : e
    } finally {
      jobs.delete(id)
      emit(state(id))
    }
  }
  async function drop(id: PackId) {
    if (!(id in PACKS)) return
    jobs.get(id)?.stop.abort()
    await sleep()
    await rm(part(id), { force: true })
    await rm(home(id), { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) // 计算进程刚关，文件可能还锁着
    emit(state(id))
  }

  /* ---------- 计算进程 ---------- */
  let proc: UtilityProcess | null = null
  let idle: ReturnType<typeof setTimeout> | undefined
  let turn = 0
  const waiting = new Map<number, { ok: (x: any) => void; no: (e: Error) => void }>()
  const rest = () => {
    clearTimeout(idle)
    if (proc && !waiting.size) idle = setTimeout(() => void sleep(), quiet)
  }
  function wake() {
    if (proc) return proc
    const p = utilityProcess.fork(worker, [runtime, dir], { serviceName: 'AI-SING 本机模型', stdio: 'ignore' })
    p.on('message', ({ id, ok, error }) => {
      const w = waiting.get(id)
      waiting.delete(id)
      if (w) error ? w.no(new Error(error)) : w.ok(ok)
      if (p === proc) rest()
    })
    p.on('exit', () => {
      if (p !== proc) return
      proc = null
      for (const w of waiting.values()) w.no(new Error('本机模型意外停止了，请再试一次。'))
      waiting.clear()
    })
    return (proc = p)
  }
  function sleep() {
    clearTimeout(idle)
    const p = proc
    proc = null
    if (!p) return
    for (const w of waiting.values()) w.no(new Error('已经停止。'))
    waiting.clear()
    return new Promise<void>((ok) => (p.once('exit', () => ok()), p.kill(), setTimeout(ok, 1500)))
  }
  const run = <T>(pack: PackId, what: string, args: unknown[]) => {
    if (!ready(pack)) return Promise.reject(new Error(`还没有下载“${PACKS[pack].name}”，请到设置里的“本机模型”下载。`))
    clearTimeout(idle)
    return new Promise<T>((ok, no) => {
      const id = ++turn
      waiting.set(id, { ok, no })
      wake().postMessage({ id, what, args })
    })
  }
  return {
    list, get, drop, sleep,
    /** 停止下载；没有在计算的话，内存也马上还回去。 */
    stop(id: PackId) {
      jobs.get(id)?.stop.abort()
      if (!waiting.size) void sleep()
    },
    hear: (lang: Lang, wav: Uint8Array) => run<string>('hear', 'hear', [lang, wav]),
    split: (left: Float32Array, right: Float32Array, skip: number, take: number) => run<Frames>('split', 'split', [left, right, skip, take]),
    band: (left: Float32Array, right: Float32Array, skip: number, take: number) => run<Float32Array[]>('split', 'band', [left, right, skip, take]),
  }
}
