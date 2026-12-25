import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { append, collect } from './tools/licenses.mjs'
import { appendFileSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'"
const OLD = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AI-SING</title>
<body style="margin:0;height:100vh;display:grid;place-content:center;gap:12px;padding:0 32px;font:16px/1.7 sans-serif;background:#0f1014;color:#fff;text-align:center">
<b style="font-size:20px">系统组件太旧了</b><span style="color:#aaa">请到手机的应用商店更新“Android System WebView”（有的手机叫“系统 WebView”或“Chrome”），再打开 AI-SING。</span></body></html>`

/** 手机版用同一套界面，只换入口，再处理几个安卓打包时的特殊要求。 */
const phone = (): Plugin => ({
  name: 'phone',
  // 要赶在 Vite 处理网页之前换入口
  transformIndexHtml: { order: 'pre', handler: (html) => html.replace('/src/main.tsx', '/src/phone/main.ts').replace('<title>', `<meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <title>`) },
  closeBundle() {
    rmSync('dist-phone/shell', { recursive: true, force: true }) // 托盘图标，只有电脑用
    // 安卓打包时会擅自解压 .gz 并去掉后缀，换个名字它就不管了
    for (const f of readdirSync('dist-phone/dict')) if (f.endsWith('.gz')) renameSync('dist-phone/dict/' + f, 'dist-phone/dict/' + f + 'ip')
    writeFileSync('dist-phone/old.html', OLD)
  },
})

/** 开源许可的清单：npm 包的由 Vite 和 tools/licenses.mjs 收集，其余的写在 tools/licenses 里。设置页里能看到全文。 */
const notices = (dir: string): Plugin => ({
  name: 'notices',
  closeBundle() {
    append(dir + '/licenses.md')
    for (const f of ['NOTICE.txt', 'Apache-2.0.txt']) appendFileSync(dir + '/licenses.md', '\n\n' + readFileSync('tools/licenses/' + f, 'utf8'))
  },
})

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))

export default defineConfig(({ mode }) => {
  const onPhone = mode === 'phone'
  const outDir = onPhone ? 'dist-phone' : 'dist'
  return {
    plugins: [react(), onPhone && phone(), notices(outDir)],
    base: './',
    define: { 'import.meta.env.VITE_VERSION': JSON.stringify(version) },
    worker: { format: 'es', plugins: () => [collect()] },
    build: { outDir, license: { fileName: 'licenses.md' }, rolldownOptions: { input: onPhone ? ['index.html'] : ['index.html', 'desk.html'] } },
  }
})
