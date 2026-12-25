// 音乐库在手机上怎么读写文件。path 是系统给的 content:// 地址；MEDIA 代表系统音乐库里的所有歌。
import { parseBlob } from 'music-metadata'
import { extOf, isKnown, MIME, tagLyrics, tagsOf } from '../host/files'
import type { Disk } from '../host/library'
import { fileUrl, Host, now, type FileInfo } from './host'
import { carry } from './http'

export const MEDIA = 'media:'
const isTree = (path: string) => /^content:\/\/[^/]+\/tree\/[^/]+$/.test(path)

const seen = new Map<string, FileInfo>() // 刚扫描到的文件，不用再逐个去问系统
const list = async (root: string) => {
  const { files } = root === MEDIA ? await Host.music() : await Host.tree({ uri: root })
  for (const path of [...seen.keys()]) if (inside(path, root)) seen.delete(path)
  const known = files.filter((f) => isKnown(f.name))
  for (const f of known) seen.set(f.path, f)
  return known.map((f) => f.path)
}
const inside = (path: string, root: string) => path.startsWith(root === MEDIA ? 'content://media/' : root + '/')

/** 看起来像一个 Blob，读到哪里才向手机要哪里。标签一般只在开头和结尾，不用把整首歌读进内存。 */
function lazy(path: string, name: string, size: number): Blob {
  const step = 1 << 18
  const parts = new Map<number, Promise<Uint8Array>>()
  const part = (i: number) => {
    let p = parts.get(i)
    if (!p) {
      p = fetch(fileUrl(path), { headers: { range: `bytes=${i * step}-${Math.min(size, (i + 1) * step) - 1}` } }).then(async (r) => {
        if (!r.ok) throw new Error('文件打不开。')
        return new Uint8Array(await r.arrayBuffer())
      })
      parts.set(i, p)
      if (parts.size > 8) parts.delete(parts.keys().next().value!)
    }
    return p
  }
  return {
    size, name, type: MIME[extOf(name)] ?? '',
    slice: (a = 0, b = size) => ({
      async arrayBuffer() {
        const out = new Uint8Array(Math.max(0, Math.min(b, size) - a))
        for (let at = a; at < a + out.length; ) {
          const i = Math.floor(at / step)
          const piece = (await part(i)).subarray(at - i * step)
          if (!piece.length) throw new Error('文件打不开。')
          out.set(piece.subarray(0, a + out.length - at), at - a)
          at += piece.length
        }
        return out.buffer
      },
    }),
  } as unknown as Blob
}
export const lyricsIn = async (path: string) => {
  const { name, size } = await Host.stat({ path })
  return tagLyrics((await parseBlob(lazy(path, name, size), { skipCovers: true })).common)
}

export const disk: Disk = {
  stat: (path) => (seen.has(path) ? Promise.resolve(seen.get(path)!) : Host.stat({ path })),
  here: (path) => (path === MEDIA ? now.audio() : seen.has(path) || now.here(path)),
  lost: (path) => !path.startsWith('content://media/') || now.audio(), // 没有权限时看不到文件，不等于文件没了
  under: inside,
  walk: async (root) => (root === MEDIA || isTree(root) ? list(root) : [root]),
  print: async (path, size) => (await Host.print({ path, size })).fp,
  async tags(path, name) {
    const { size } = await disk.stat(path) as FileInfo
    const meta = await parseBlob(lazy(path, name, size), { duration: false })
    const duration = Number(meta.format.duration) >= 1 ? meta.format.duration : (await Host.length({ path })).sec
    return tagsOf({ ...meta, format: { ...meta.format, duration } }, name)
  },
  async save(url, _dir, name, ext, stop, tell) {
    return carry({ url, quiet: 30000, save: { name: `${name}.${ext}`, mime: MIME[ext] ?? 'audio/mpeg' } }, stop, tell)
  },
  remove: async (path) => void (await Host.remove({ path })),
  async trash(path) {
    if (!(await Host.remove({ path })).ok && now.here(path)) throw new Error('系统不让删这个文件。请到手机的文件管理里删除。')
    seen.delete(path)
  },
  watch(_, fn) {
    // 系统不通知文件变化，回到软件时再看一遍
    const h = Host.addListener('resume', fn)
    return () => void h.then((x) => x.remove())
  },
}
/** 给用户看的文件夹名字。 */
export const dirName = (dir: string) => {
  if (dir === MEDIA) return '手机里的所有歌曲'
  const id = decodeURIComponent(dir.slice(dir.lastIndexOf('/') + 1))
  return id.slice(id.indexOf(':') + 1) || '整个存储空间'
}
