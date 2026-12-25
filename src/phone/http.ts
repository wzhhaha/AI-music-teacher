// 用原生部分上网，写法和浏览器的 fetch 一样。网页自己的 fetch 受跨域限制，调不了 AI 接口和音源。
import { fromBase64, Host, toBase64, type Ask, type NetMsg } from './host'

const jobs = new Map<string, (m: NetMsg) => void>()
void Host.addListener('net', (m) => jobs.get(m.id)?.(m))

let count = 0
const newId = () => 'n' + ++count
const oops = (m: string) => (m === 'timeout' ? new DOMException('timeout', 'TimeoutError') : new TypeError(m))

/** 发一个请求，把原生部分发回来的每条消息交给 each。结束时返回，出错或被中断时抛出。 */
function send(ask: Omit<Ask, 'id'>, signal: AbortSignal | null | undefined, each: (m: NetMsg) => void): Promise<void> {
  return new Promise((ok, no) => {
    if (signal?.aborted) return no(signal.reason)
    const id = newId()
    const stop = () => (end(), void Host.halt({ id }), no(signal!.reason))
    const end = () => (jobs.delete(id), signal?.removeEventListener('abort', stop))
    signal?.addEventListener('abort', stop)
    jobs.set(id, (m) => {
      if (m.error) return end(), no(oops(m.error))
      each(m)
      if (m.done) (end(), ok())
    })
    Host.fetch({ ...ask, id }).catch((e) => (end(), no(e)))
  })
}

/** pin 是对方证书的指纹，只用来连配对过的电脑；quiet 是多少毫秒收不到数据就放弃。 */
export const phoneFetch = async (input: RequestInfo | URL, init: RequestInit & Pick<Ask, 'pin' | 'quiet'> = {}): Promise<Response> => {
  const url = String(input instanceof Request ? input.url : input)
  const { method = 'GET', signal, pin, quiet } = init
  // 借用浏览器把表单、文字、二进制统一成字节，顺便得到正确的 Content-Type
  const wrap = new Request('https://localhost/', { method: method === 'GET' || method === 'HEAD' ? 'POST' : method, headers: init.headers, body: init.body })
  const headers = Object.fromEntries(wrap.headers)
  const body = init.body == null ? undefined : toBase64(new Uint8Array(await wrap.arrayBuffer()))
  return new Promise((ok, no) => {
    let out: ReadableStreamDefaultController<Uint8Array> | null = null
    const halt = new AbortController()
    const both = signal ? AbortSignal.any([signal, halt.signal]) : halt.signal
    const stream = new ReadableStream<Uint8Array>({ start: (c) => void (out = c), cancel: () => halt.abort() })
    send({ url, method, headers, body, pin, quiet }, both, (m) => {
      if (m.status) {
        const head = new Headers()
        for (const [k, v] of Object.entries(m.headers ?? {})) if (!/^content-(encoding|length)$/i.test(k)) try { head.set(k, v) } catch {}
        ok(new Response([204, 205, 304].includes(m.status) ? null : stream, { status: m.status, headers: head }))
      }
      if (m.data) out!.enqueue(fromBase64(m.data))
    }).then(
      () => { try { out!.close() } catch {} },
      (e) => (no(e), (() => { try { out!.error(e) } catch {} })()),
    )
  })
}

/** 文件直接存下来（save）或发出去（upload），不经过界面，几百 MB 也不占内存。返回存在哪里（存进软件自己的文件夹时没有）。 */
export async function carry(ask: Omit<Ask, 'id'> & ({ save: NonNullable<Ask['save']> } | { upload: string }), signal: AbortSignal, tell: (got: number, total: number) => void): Promise<string> {
  let saved = ''
  let status = 0
  await send(ask, signal, (m) => {
    if (m.saved) saved = m.saved
    if (m.status) status = m.status
    if (m.got !== undefined) tell(m.got, m.total ?? 0)
  })
  if (status >= 300) throw Object.assign(new Error(status === 403 || status === 404 ? '来源网站上的文件已经不在了。' : `来源网站返回了错误（${status}）。`), { status })
  return saved
}
