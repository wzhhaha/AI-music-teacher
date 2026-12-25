import { existsSync } from 'node:fs'
import { defineConfig } from 'rolldown'
import { append, collect } from './tools/licenses.mjs'

// 主程序和预加载脚本。预加载脚本在沙盒里运行，必须是单个 CommonJS 文件。
const common = { platform: 'node', external: ['electron'], tsconfig: 'electron/tsconfig.json' }
export default defineConfig([
  { ...common, input: 'electron/main.ts', plugins: [collect(), { name: 'list', closeBundle: () => existsSync('dist/licenses.md') && append('dist/licenses.md') }], output: { dir: 'build', format: 'cjs', entryFileNames: 'main.cjs', chunkFileNames: '[name]-[hash].cjs', cleanDir: true } },
  { ...common, input: 'electron/worker.ts', output: { file: 'build/worker.cjs', format: 'cjs' } },
  { ...common, input: 'electron/convertWorker.ts', output: { file: 'build/convertWorker.cjs', format: 'cjs' } },
  { ...common, input: 'electron/preload.ts', output: { file: 'build/preload.cjs', format: 'cjs' } },
])
