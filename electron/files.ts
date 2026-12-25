// 读取这台电脑上的音乐文件：找文件、读标签、算指纹。
import { createHash } from 'node:crypto'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseFile } from 'music-metadata'
import { isKnown, tagLyrics, tagsOf } from '../src/host/files'

export const readTags = async (path: string) => tagsOf(await parseFile(path, { duration: true }), path)
export const lyricsIn = async (path: string) => tagLyrics((await parseFile(path, { skipCovers: true })).common)

export async function walk(dir: string, found: string[] = []): Promise<string[]> {
  let list
  try {
    list = await readdir(dir, { withFileTypes: true })
  } catch {
    return found // 没有权限的文件夹直接跳过
  }
  for (const d of list) {
    if (/^[.$]|^(node_modules|System Volume Information)$/i.test(d.name)) continue
    const path = join(dir, d.name)
    if (d.isDirectory()) await walk(path, found)
    else if (d.isFile() && isKnown(path)) found.push(path)
  }
  return found
}

/** 用文件大小、开头 256 KB 和结尾 64 KB 算指纹，不必读完整个文件。 */
export async function fingerprint(path: string, size: number) {
  const f = await open(path)
  try {
    const hash = createHash('sha1').update(String(size))
    for (const [at, len] of [[0, 262144], [Math.max(0, size - 65536), 65536]]) {
      const buf = Buffer.alloc(Math.min(len, size))
      const { bytesRead } = await f.read(buf, 0, buf.length, at)
      hash.update(buf.subarray(0, bytesRead))
    }
    return hash.digest('hex')
  } finally {
    await f.close()
  }
}
