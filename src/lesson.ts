// 真实歌曲的学习资料：取歌词、注音、合并译文，变成学唱页能直接用的歌词行。
import { create } from 'zustand'
import { has, native, trackById, useCatalog } from './catalog'
import type { Lesson, Meta, Version } from './core/lesson'
import type { Fix, LyricLine, Lyrics } from './core/lyrics'
import type { Found } from './core/dict'
import type { Lang, Line, Word } from './core/words'
import type { Ask, Job } from './lib/reading.worker'
import { usePlayer } from './player'
import { useApp } from './store'

type Words = Line['words']
export interface Study {
  state: 'loading' | 'none' | 'ready' | 'failed'
  why?: string
  data?: Lesson
}
export const useStudy = create<Record<string, Study>>(() => ({}))
const put = (id: string, s: Study) => useStudy.setState({ [id]: s })

export const metaOf = (id: string): Meta => {
  const { title, artist, real } = trackById(id)
  return { id, title, artist, dur: real?.dur, full: real?.full, source: real!.source }
}

/* ---------- 注音 ---------- */
let worker: Worker | null = null
let turn = 0
const waiting = new Map<number, { ok: (x: any) => void; no: (e: Error) => void }>()
function start() {
  const w = new Worker(new URL('./lib/reading.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = ({ data }: MessageEvent<{ id: number; words?: Words[]; found?: Found | null; error?: string }>) => {
    const p = waiting.get(data.id)
    waiting.delete(data.id)
    data.error ? p?.no(new Error(data.error)) : p?.ok(data.words ?? data.found)
  }
  w.onerror = (e) => {
    for (const p of waiting.values()) p.no(new Error(e.message || '注音程序没有启动'))
    waiting.clear()
    worker = null
  }
  return w
}
function send<T>(job: Omit<Job, 'id'> | Omit<Ask, 'id'>): Promise<T> {
  worker ??= start()
  const id = ++turn
  return new Promise((ok, no) => {
    waiting.set(id, { ok, no })
    worker!.postMessage({ id, ...job })
  })
}
const readLines = (lang: Lang, lines: string[], fixes: Record<string, Fix[]>) => send<Words[]>({ lang, lines, fixes })
/** 给任意一句话注音，跟唱比对用。 */
export const readText = async (lang: Lang, text: string) => (await readLines(lang, [text], {}))[0]
/** 离线词典里的意思，没有就是 null。 */
export const lookup = (lang: Lang, { t, p, k }: Word) => send<Found | null>({ lang, word: { t, p, k } })
/** 注音失败时至少把原文显示出来。 */
const bare = (lines: LyricLine[]): Words[] => lines.map((l) => l.text.split(/(\s+)/).filter(Boolean).map((t) => (/^\s+$/.test(t) ? null : { t, r: '', m: '' })))

/* ---------- 显示 ---------- */
/** 试听片段从歌曲中间截取，要先对一次时间，时间轴才有用。 */
export const aligned = (id: string, l: Lyrics) => l.lines.every((x) => x.t !== null) && !(trackById(id).source === 'preview' && !l.offset)
/** 换歌词后，“已学会”按句子内容跟过去。 */
function carry(id: string, from: LyricLine[], to: LyricLine[]) {
  const { learned, set } = useApp.getState()
  if (!learned[id]?.length || from === to || (from.length === to.length && from.every((l, i) => l.text === to[i].text))) return
  const known = new Set(learned[id].map((i) => from[i]?.text))
  set({ learned: { ...learned, [id]: to.flatMap((l, i) => (known.has(l.text) ? [i] : [])) } })
}
const memo = new Map<string, { key: string; words: Words[] }>()
async function show(id: string, data: Lesson, synced = false) {
  const { lyrics } = data
  if (!lyrics) {
    useCatalog.setState(({ sheets: { [id]: _, ...sheets } }) => ({ sheets }))
    return put(id, { state: 'none', data })
  }
  // 只换译文或对时间轴时不用重新注音
  const key = JSON.stringify([lyrics.lang, lyrics.lines.map((l) => l.text), data.fixes])
  let hit = memo.get(id)
  if (hit?.key !== key) {
    const words = await readLines(lyrics.lang, lyrics.lines.map((l) => l.text), data.fixes).catch((e) => (console.error('注音失败', e), null))
    hit = { key, words: words ?? bare(lyrics.lines) }
    if (words) memo.set(id, hit)
  }
  const old = useStudy.getState()[id]?.data?.lyrics
  if (old && !synced) carry(id, old.lines, lyrics.lines) // 同步来的“已学会”在对方那边已经换算过
  const now = data.versions.find((v) => v.id === data.now)
  const lines = lyrics.lines.map((l, i): Line => {
    const note = data.notes[l.text]
    return {
      words: note ? hit!.words[i].map((w) => {
        const n = w && !w.mark && note.words.find((x) => x.t === w.t)
        return n ? { ...w, m: n.m, p: n.p ?? w.p, n: n.n ?? w.n } : w
      }) : hit!.words[i],
      zh: now?.zh[l.text] ?? '',
      mt: '',
    }
  })
  useCatalog.setState((s) => ({ sheets: { ...s.sheets, [id]: { lang: lyrics.lang, lines, times: lyrics.lines, offset: lyrics.offset, timed: aligned(id, lyrics) } } }))
  put(id, { state: 'ready', data })
}

/** 打开学唱页时调用。已经取过就不再取。 */
export async function openLesson(id: string, again = false) {
  const cur = useStudy.getState()[id]
  if (!native || !has(id) || !trackById(id).real || (cur && !(again && cur.state !== 'loading') && cur.state !== 'failed')) return
  put(id, { state: 'loading' })
  const waiting = () => useStudy.getState()[id]?.state === 'loading' // 等的时候可以自己导入，那样就不用再管这次的结果
  try {
    const data = await native.lesson(metaOf(id))
    if (waiting()) await show(id, data)
  } catch (e) {
    if (waiting()) put(id, { state: 'failed', why: (e as Error).message })
  }
}
/** 同步后重新读一遍。 */
export const refresh = (id: string) => native!.lesson(metaOf(id)).then((data) => show(id, data, true)).catch(() => {})
/** 执行一次修改，并刷新显示。出错时原样抛出，由调用的界面提示。 */
export async function change(id: string, job: Promise<Lesson | null>) {
  const data = await job
  if (data) await show(id, data)
  return data
}
/** 返回 false 表示用户没有选文件。 */
export async function importLyricsFor(id: string) {
  const ok = !!(await change(id, native!.pickLyrics(id)))
  // 选文件要一会儿，这时可能已经放到下一首了，不说一声会以为没导入成功
  if (ok && usePlayer.getState().trackId !== id) useApp.getState().say(`《${trackById(id).title}》的歌词导入好了。`)
  return ok
}
const of = (id: string) => useStudy.getState()[id]?.data
export const saveLyrics = (id: string, lyrics: Lyrics) => change(id, native!.saveLesson(id, { lyrics }))
export const patchLyrics = (id: string, more: Partial<Lyrics>) => saveLyrics(id, { ...of(id)!.lyrics!, ...more })
export const viewVersion = (id: string, now: number) => change(id, native!.saveLesson(id, { now }))
/** 改一个词的读音；r 为空表示撤销修正。 */
export function saveFix(id: string, text: string, t: string, r: string) {
  const { fixes } = of(id)!
  const rest = (fixes[text] ?? []).filter((f) => f.t !== t)
  return change(id, native!.saveLesson(id, { fixes: { ...fixes, [text]: r ? [...rest, { t, r, by: 'me' }] : rest } }))
}
export async function saveZh(id: string, version: Version, text: string, zh: string) {
  const next: Version = { ...version, zh: { ...version.zh, [text]: zh }, mine: [...new Set([...(version.mine ?? []), text])] }
  await native!.saveVersion(next)
  const data = of(id)!
  await show(id, { ...data, versions: data.versions.map((v) => (v.id === next.id ? next : v)) })
}

/* ---------- 翻译 ---------- */
const IDLE = { id: '', done: 0, total: 0 }
export const useJob = create<{ id: string; done: number; total: number }>(() => IDLE)
native?.on('translating', (p) => useJob.getState().id === p.id && useJob.setState(p))
/** 要翻译的句子：去掉重复的和本来就是中文的。带上注音，方便 AI 检查读音。 */
function rowsOf(id: string) {
  const { lines, lang } = trackById(id)
  const { lines: texts } = of(id)!.lyrics!
  const rows = new Map<string, string>()
  texts.forEach(({ text }, i) => rows.has(text) || rows.set(text, lines[i].words.map((w) => (w && !w.l && !w.mark ? (lang === 'ko' || lang === 'ja' ? (w.k ?? w.r) : w.r) : '')).filter(Boolean).join(' ')))
  return [...rows].map(([text, read]) => ({ text, read }))
}
export async function translate(id: string, by: string) {
  if (useJob.getState().id) throw new Error('正在翻译另一首歌，请等它翻完。')
  const rows = rowsOf(id)
  useJob.setState({ id, done: 0, total: rows.length })
  try {
    await change(id, native!.translate(metaOf(id), by, rows))
  } finally {
    useJob.setState(IDLE)
  }
}
export async function explain(id: string, line: number, by: string) {
  const { lines, lang } = trackById(id)
  const words = lines[line].words.flatMap((w) => (w && !w.mark ? [{ t: w.t, r: w.k ?? w.r }] : []))
  await change(id, native!.explain(metaOf(id), lang, of(id)!.lyrics!.lines[line].text, words, by))
}
