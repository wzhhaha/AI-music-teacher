// 纯 Node 转换执行核心（无 electron 依赖），供主进程管理器与 utilityProcess 后台工作进程共用。
import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ConvertOptions, ConvertTaskItem } from '../src/core/platforms'
import { safeName } from '../src/host/files'
import { decryptNcmToFile } from './ncmDecoder'
import { decryptQmcToFile } from './qmcDecoder'

export function resolveConvertOutputPath(
  item: Pick<ConvertTaskItem, 'filePath' | 'baseName' | 'relativeDir' | 'format' | 'title' | 'artist'>,
  options: ConvertOptions,
): string {
  const ext = `.${item.format}`
  let fileStem = item.baseName
  if (options.namingMode === 'artist-title' && item.title) {
    fileStem = item.artist && item.artist !== '未知歌手' && item.artist !== '解析失败' ? `${item.artist} - ${item.title}` : item.title
  } else if (options.namingMode === 'title' && item.title) {
    fileStem = item.title
  }
  const cleanFileName = `${safeName(fileStem)}${ext}`

  if (options.outputMode === 'source' || !options.outputDir) {
    return join(dirname(item.filePath), cleanFileName)
  }

  const relParts = options.preserveStructure && item.relativeDir
    ? item.relativeDir.split(/[\\/]+/).filter(Boolean).map(safeName)
    : []
  const targetDir = relParts.length ? join(options.outputDir, ...relParts) : options.outputDir
  return join(targetDir, cleanFileName)
}

export function convertSingleItem(
  item: ConvertTaskItem,
  options: ConvertOptions,
  callbacks: { onProgress?: (done: number, total: number) => void; isCancelled?: () => boolean } = {},
) {
  const targetPath = resolveConvertOutputPath(item, options)
  if (options.skipExisting && existsSync(targetPath)) {
    return {
      status: 'skipped' as const,
      outputPath: targetPath,
      format: item.format,
      outputSize: statSync(targetPath).size,
      message: '目标文件已存在，已自动跳过',
    }
  }

  if (item.kind === 'ncm') {
    const result = decryptNcmToFile(item.filePath, targetPath, {
      writeMetadata: options.writeMetadata,
      onProgress: callbacks.onProgress,
      isCancelled: callbacks.isCancelled,
    })
    return {
      status: 'done' as const,
      outputPath: result.outputPath,
      format: result.format,
      outputSize: result.outputSize,
      message: `已无损还原为 ${result.format.toUpperCase()}`,
    }
  }

  const result = decryptQmcToFile(item.filePath, targetPath, {
    manualEkey: item.manualEkey,
    onProgress: callbacks.onProgress,
    isCancelled: callbacks.isCancelled,
  })
  return {
    status: 'done' as const,
    outputPath: result.outputPath,
    format: result.format,
    outputSize: result.outputSize,
    message: `已无损还原为 ${result.format.toUpperCase()}`,
  }
}
