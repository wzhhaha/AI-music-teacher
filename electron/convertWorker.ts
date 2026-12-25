// 本地无损转换后台进程（NCM + QMCv1 + QMCv2）：通过 Electron utilityProcess 运行，零 electron 依赖。
import type { ConvertOptions, ConvertTaskItem } from '../src/core/platforms'
import { convertSingleItem } from './convertCore'

process.parentPort.on('message', ({ data }: { data: { item: ConvertTaskItem; options: ConvertOptions } }) => {
  try {
    let lastReport = 0
    const result = convertSingleItem(data.item, data.options, {
      onProgress(done, total) {
        const now = Date.now()
        if (now - lastReport >= 60 || done >= total) {
          lastReport = now
          const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100
          process.parentPort.postMessage({ type: 'progress', percent, done, total })
        }
      },
    })
    process.parentPort.postMessage({ type: 'result', result })
    process.exit(0)
  } catch (err) {
    process.parentPort.postMessage({
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    })
    process.exit(1)
  }
})
