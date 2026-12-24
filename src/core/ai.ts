// 多家 AI 接口。每家的联网搜索写法都不同，在这里统一成一个 ask()。
import Anthropic from '@anthropic-ai/sdk'

export type Kind = 'deepseek' | 'qwen' | 'glm' | 'openai' | 'gemini' | 'claude' | 'custom'
export interface Vendor {
  name: string
  color: string
  base: string
  model: string
  search: boolean // 支持联网搜索
  hint: string
  models?: string // 官方的模型说明网页
  price?: string // 官方的收费网页
  known?: string[] // 厂家没有公布“查询模型”的接口时，用官方文档里列出的模型
}
export const VENDORS: Record<Kind, Vendor> = {
  deepseek: { name: 'DeepSeek', color: '#4d6bfe', base: 'https://api.deepseek.com', model: 'deepseek-flash', search: true, hint: '在 platform.deepseek.com 创建 Key',
    models: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/', price: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/' },
  qwen: { name: '通义千问', color: '#6b4ef0', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen4-max', search: true, hint: '在阿里云百炼创建 Key。控制台给了专属地址时，填到下面的接口地址里',
    models: 'https://help.aliyun.com/zh/model-studio/models', price: 'https://help.aliyun.com/zh/model-studio/model-pricing' },
  glm: { name: '智谱 GLM', color: '#2f6bff', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-5.4', search: true, hint: '在 open.bigmodel.cn 创建 Key',
    models: 'https://docs.bigmodel.cn/cn/guide/start/model-overview', price: 'https://docs.bigmodel.cn/cn/guide/start/pricing',
    known: ['glm-5.4', 'glm-5.3', 'glm-5.3-flashx', 'glm-5.3-flash', 'glm-5.2', 'glm-5.1', 'glm-5-turbo', 'glm-5', 'glm-4.7', 'glm-4.7-flashx', 'glm-4.7-flash', 'glm-4.6', 'glm-4.5-air', 'glm-4.5-airx', 'glm-4.5-flash', 'glm-4-flashx-250414', 'glm-4-flash-250414'] },
  openai: { name: 'OpenAI', color: '#0f9d7a', base: 'https://api.openai.com/v1', model: 'gpt-6.2-sol', search: true, hint: '在 platform.openai.com 创建 Key，国内网络需要代理',
    models: 'https://developers.openai.com/api/docs/models', price: 'https://developers.openai.com/api/docs/pricing' },
  gemini: { name: 'Gemini', color: '#3b78e7', base: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.8-flash', search: true, hint: '在 aistudio.google.com 创建 Key，国内网络需要代理',
    models: 'https://aistudio.google.com/docs/models?hl=zh-cn', price: 'https://aistudio.google.com/docs/pricing?hl=zh-cn' },
  claude: { name: 'Claude', color: '#c96442', base: 'https://api.anthropic.com', model: 'claude-opus-5-6', search: true, hint: '在 platform.claude.com 创建 Key，国内网络需要代理。这个模型的请求会在 Anthropic 保留 30 天',
    models: 'https://platform.claude.com/docs/zh-CN/models/overview', price: 'https://platform.claude.com/docs/zh-CN/about-claude/pricing' },
  custom: { name: '自定义接口', color: '#5b6472', base: '', model: '', search: false, hint: '填兼容 OpenAI 格式的地址，例如 https://example.com/v1' },
}

/** 界面能看到的接口信息，不含 Key。 */
export interface Provider {
  id: string
  kind: Kind
  name: string
  model: string
  base: string
}
export interface Ask {
  system: string
  user: string
  search?: boolean
  max?: number
}
export interface Answer {
  text: string
  links: { url: string; title: string }[] // 联网搜索真正打开或引用过的网页
}
type Fetch = typeof fetch

export class AiError extends Error {}
const explain = (status: number, body: string) => {
  const detail = body.replace(/\s+/g, ' ').slice(0, 160)
  if (status === 401 || status === 403 || /api[ _-]?key[^.]{0,30}(not valid|invalid)|API_KEY_INVALID/i.test(body)) return 'Key 不对，或者没有这个模型的使用权限。'
  if (status === 402 || /insufficient|余额|credit balance|arrears/i.test(body)) return '账户余额不足，充值后再试。'
  if (status === 404) return '找不到这个模型或地址，请检查模型名和接口地址。'
  if (status === 429) return '请求太频繁，或者额度用完了，请稍后再试。'
  if (status >= 500) return `对方服务器暂时出错（${status}），请稍后再试。`
  return `接口拒绝了请求（${status}）：${detail}`
}

/** 有 body 时用 POST，没有就用 GET。表单由 fetch 自己写 content-type。 */
export async function call(fetcher: Fetch, url: string, headers: Record<string, string>, body?: unknown, signal?: AbortSignal): Promise<any> {
  let r: Response
  try {
    r = await fetcher(url, body === undefined ? { headers, signal } : body instanceof FormData ? { method: 'POST', headers, body, signal } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal })
  } catch (e) {
    if (signal?.aborted) throw new AiError('等了太久没有回应，已经停止。')
    throw new AiError('连不上这个接口。请检查网络和接口地址，国外的接口需要代理。')
  }
  const text = await r.text()
  if (!r.ok) throw new AiError(explain(r.status, text))
  try {
    return JSON.parse(text)
  } catch {
    throw new AiError('接口返回的不是 JSON，请检查接口地址。')
  }
}

const link = (x: any) => ({ url: String(x?.url ?? x?.link ?? ''), title: String(x?.title ?? '') })
const flat = (list: any): any[] => (Array.isArray(list) ? list : [])

/** 对话补全格式：DeepSeek、通义、智谱和自定义接口。联网搜索的参数各不相同。 */
async function chat(p: Provider, key: string, a: Ask, fetcher: Fetch, signal?: AbortSignal): Promise<Answer> {
  const extra: Record<string, unknown> = !a.search
    ? {}
    : p.kind === 'deepseek'
      ? { tools: [{ type: 'deepseek_web_search' }], thinking: { type: 'enabled' } }
      : p.kind === 'qwen'
        ? { enable_search: true, search_options: { forced_search: true, search_strategy: 'max' } }
        : { tools: [{ type: 'web_search', web_search: { enable: true, search_engine: 'search_pro', search_result: true, count: 20 } }] }
  const r = await call(
    fetcher,
    `${p.base}/chat/completions`,
    { authorization: `Bearer ${key}` },
    { model: p.model, messages: [{ role: 'system', content: a.system }, { role: 'user', content: a.user }], max_tokens: a.max ?? 8000, stream: false, ...extra },
    signal,
  )
  const msg = r.choices?.[0]?.message
  if (!msg) throw new AiError('接口没有返回内容。')
  const links = [
    ...flat(msg.annotations).map((x) => link(x.url_citation)),
    ...flat(msg.server_tool_calls).flatMap((s) => flat(s.calls).flatMap((c) => [...flat(c.sources), ...(c.page ? [c.page] : [])].map(link))),
    ...flat(r.web_search).map(link),
  ]
  return { text: msg.content ?? '', links: links.filter((l) => l.url) }
}

async function openai(p: Provider, key: string, a: Ask, fetcher: Fetch, signal?: AbortSignal): Promise<Answer> {
  const r = await call(
    fetcher,
    `${p.base}/responses`,
    { authorization: `Bearer ${key}` },
    {
      model: p.model,
      instructions: a.system,
      input: a.user,
      max_output_tokens: a.max ?? 16000,
      ...(a.search && { tools: [{ type: 'web_search' }], include: ['web_search_call.action.sources'] }),
    },
    signal,
  )
  const parts = flat(r.output).flatMap((o) => (o.type === 'message' ? flat(o.content) : []))
  return {
    text: parts.map((c) => c.text ?? '').join(''),
    links: [...parts.flatMap((c) => flat(c.annotations)), ...flat(r.output).flatMap((o) => flat(o.action?.sources))].map(link).filter((l) => l.url),
  }
}

async function gemini(p: Provider, key: string, a: Ask, fetcher: Fetch, signal?: AbortSignal): Promise<Answer> {
  const r = await call(
    fetcher,
    `${p.base}/interactions`,
    { 'x-goog-api-key': key, 'api-revision': '2026-05-20' },
    { model: p.model, system_instruction: a.system, input: a.user, ...(a.search && { tools: [{ type: 'google_search' }] }) },
    signal,
  )
  const parts = flat(r.steps).flatMap((s) => (s.type === 'model_output' ? flat(s.content) : []))
  return { text: parts.map((c) => c.text ?? '').join(''), links: parts.flatMap((c) => flat(c.annotations)).map(link).filter((l) => l.url) }
}

function claudeError(e: unknown) {
  if (e instanceof AiError) return e
  if (e instanceof Anthropic.APIUserAbortError) return new AiError('等了太久没有回应，已经停止。')
  if (e instanceof Anthropic.APIConnectionError) return new AiError('连不上 Claude 接口。请检查网络，国内需要代理。')
  if (e instanceof Anthropic.APIError) return new AiError(explain(e.status ?? 0, e.message))
  return e
}
async function claude(p: Provider, key: string, a: Ask, fetcher: Fetch, signal?: AbortSignal): Promise<Answer> {
  const client = new Anthropic({ apiKey: key, baseURL: p.base, fetch: fetcher, maxRetries: 1 })
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: a.user }]
  const blocks: Anthropic.Beta.BetaContentBlock[] = []
  try {
    // 搜索时间长时会先返回 pause_turn，把内容原样发回去就能接着搜
    for (let round = 0; round < 6; round++) {
      const msg = await client.beta.messages
        .stream(
          {
            model: p.model,
            max_tokens: a.max ?? 32000,
            system: a.system,
            messages,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            ...(a.search && { tools: [{ type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 8 }] }),
          },
          { signal },
        )
        .finalMessage()
      if (msg.stop_reason === 'refusal') throw new AiError('Claude 拒绝了这次请求。')
      blocks.push(...msg.content)
      if (msg.stop_reason !== 'pause_turn') break
      messages.push({ role: 'assistant', content: msg.content })
    }
  } catch (e) {
    throw claudeError(e)
  }
  return {
    text: blocks.map((b) => (b.type === 'text' ? b.text : '')).join(''),
    links: blocks.flatMap((b) => (b.type === 'web_search_tool_result' && Array.isArray(b.content) ? b.content.map(link) : [])),
  }
}

export const ask = (p: Provider, key: string, a: Ask, fetcher: Fetch, signal?: AbortSignal): Promise<Answer> =>
  ({ openai, gemini, claude }[p.kind as string] ?? chat)(p, key, a, fetcher, signal)

/* ---------- 查询能用的模型 ---------- */
export interface Model {
  id: string
  name?: string // 和 id 不同的显示名称
}
export interface ModelList {
  models: Model[]
  from: 'live' | 'docs' // docs = 厂家没有公布查询接口，用的是官方文档里的名单
}
/** 从名字看出不能对话的模型：画图、语音、向量、审核等。厂家没标明用途时才靠它。 */
const NOT_CHAT = /embed|image|dall-?e|\btts\b|speech|audio|transcri|whisper|asr|realtime|\blive\b|moderation|sora|video|veo|imagen|rerank|banana|lyria|robotics|\baqa\b|wanx|cosyvoice|paraformer|\bocr\b/i

async function pages(turn: (at: string, n: number) => Promise<{ list: Model[]; next?: string }>) {
  const all = new Map<string, Model>()
  let at = ''
  for (let n = 1; n <= 40; n++) {
    const { list, next } = await turn(at, n)
    for (const m of list) if (m.id && !all.has(m.id)) all.set(m.id, m.name && m.name !== m.id ? m : { id: m.id })
    if (!next) break
    at = next
  }
  return [...all.values()]
}
export async function listModels(p: Provider, key: string, fetcher: Fetch, signal?: AbortSignal): Promise<ModelList> {
  const bearer = { authorization: `Bearer ${key}` }
  const get = (url: string, headers: Record<string, string> = bearer) => call(fetcher, url, headers, undefined, signal)
  /** OpenAI 格式：{ data: [{ id, name? }] } */
  const common = () =>
    pages(async (after) => {
      const r = await get(`${p.base}/models${after ? `?after=${encodeURIComponent(after)}` : ''}`)
      if (!Array.isArray(r?.data)) throw new AiError('这个接口没有返回模型列表，请手动填写模型名。')
      const list = r.data.filter((m: any) => typeof m?.id === 'string' && (Array.isArray(m.output_modalities) ? m.output_modalities.includes('text') : !NOT_CHAT.test(m.id)))
      return { list: list.map((m: any) => ({ id: m.id, name: m.name ?? m.display_name })), next: r.has_more && r.last_id !== after ? r.last_id : undefined }
    })
  /** 百炼自己的格式，能按用途筛选，比兼容格式多了显示名称。 */
  const qwen = () =>
    pages(async (_, n) => {
      const r = await get(`${new URL(p.base).origin}/api/v1/models?capabilities=TG&page_no=${n}&page_size=100`)
      const rows = r?.output?.models
      if (!Array.isArray(rows)) throw new AiError('这个接口没有返回模型列表，请手动填写模型名。')
      const size = Number(r.output.page_size) || rows.length
      return { list: rows.filter((m: any) => !Array.isArray(m.capabilities) || m.capabilities.includes('TG')).map((m: any) => ({ id: m.model, name: m.name })), next: rows.length && n * size < r.output.total ? 'more' : undefined }
    })
  let models: Model[]
  if (p.kind === 'gemini')
    models = await pages(async (token) => {
      const r = await get(`${p.base}/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, { 'x-goog-api-key': key })
      const list = flat(r?.models).filter((m) => flat(m.supportedGenerationMethods).includes('generateContent') && !NOT_CHAT.test(m.name))
      return { list: list.map((m) => ({ id: String(m.name).replace(/^models\//, ''), name: m.displayName })), next: r?.nextPageToken }
    })
  else if (p.kind === 'claude') {
    try {
      models = []
      for await (const m of new Anthropic({ apiKey: key, baseURL: p.base, fetch: fetcher, maxRetries: 1 }).models.list({ limit: 1000 }, { signal })) models.push({ id: m.id, name: m.display_name })
    } catch (e) {
      throw claudeError(e)
    }
  } else if (p.kind === 'qwen') models = await qwen().catch((e) => (e instanceof AiError && /Key|停止|连不上/.test(e.message) ? Promise.reject(e) : common()))
  else if (p.kind === 'glm') {
    // 智谱的文档没有写查询模型的接口：能查到就用，查不到就用文档里的名单
    models = await common().catch(() => [])
    if (!models.length) return { models: VENDORS.glm.known!.map((id) => ({ id })), from: 'docs' }
  } else models = await common()
  if (!models.length) throw new AiError('没有查到能对话的模型，请手动填写模型名。')
  return { models, from: 'live' }
}

/** 从回答里取出 JSON 数组。有的模型会在前后加说明文字或代码框。 */
export function jsonList(text: string): any[] {
  for (let i = text.lastIndexOf(']'); i > 0; i = text.lastIndexOf(']', i - 1))
    for (let j = text.indexOf('['); j >= 0 && j < i; j = text.indexOf('[', j + 1))
      try {
        const v = JSON.parse(text.slice(j, i + 1))
        if (Array.isArray(v) && v.every((x) => x && typeof x === 'object')) return v
      } catch {}
  return []
}
