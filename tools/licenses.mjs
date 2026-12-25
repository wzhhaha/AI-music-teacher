// 收集打包进来的 npm 库的许可。界面的由 Vite 自己收集；它看不到后台线程和电脑版的主程序，用这个补上。
import { appendFileSync, readdirSync, readFileSync } from 'node:fs'

const found = new Set()
/** 打包时记下用到了哪些库。 */
export const collect = () => ({
  name: 'collect-licenses',
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) for (const id of file.moduleIds ?? []) found.add(/^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id)?.[1])
  },
})
/** 把清单里还没有的接在后面。 */
export function append(list) {
  const old = readFileSync(list, 'utf8')
  for (const dir of [...found].filter(Boolean).sort()) {
    const { name, version, license } = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
    if (old.includes(`## ${name} - `)) continue
    const text = readdirSync(dir).find((f) => /^licen[sc]e/i.test(f))
    appendFileSync(list, `\n\n## ${name} - ${version} (${license})\n\n${text ? readFileSync(`${dir}/${text}`, 'utf8').trim() : ''}\n`)
  }
}
