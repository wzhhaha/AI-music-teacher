// 本地加密音频统一无损转换工作台（网易云 .ncm + QQ 音乐 QMCv1 / QMCv2）：
// 支持批量导入文件与递归扫描文件夹、保留目录结构、3 种命名、同名跳过、失败重试、日志报告导出、手动 ekey 补填及转换前实时解壳试听。
import { useState, type FormEvent } from 'react'
import { native, phone, remember } from '../catalog'
import type { ConvertNamingMode, ConvertOptions, ConvertOutputMode, ConvertTaskItem } from '../core/platforms'
import { formatFileSize, usePlatforms } from '../platforms'
import { go, player, useApp, usePaths, usePlayer } from '../store'
import { attempt, Btn, Dialog, Seg, Switch } from '../ui/bits'
import { Icon } from '../ui/Icon'

export function EkeyModal({ taskId, title }: { taskId: string; title: string }) {
  const [ekey, setEkey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const close = () => useApp.getState().set({ modal: null })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!native || !ekey.trim()) return
    setBusy(true)
    setErr('')
    try {
      await native.convertSetEkey(taskId, ekey.trim())
      useApp.getState().say('ekey 验证成功，现在可以实时试听或开始无损转换。')
      close()
    } catch (error) {
      setErr((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="手动填入 QMCv2 ekey">
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <p className="dialog-text">文件：<b>{title}</b>。新版无内嵌密钥（STag / musicex）文件需要对应的 Base64 ekey 才能离线解壳；也可以直接在发现页登录 QQ 音乐重新无损下载。</p>
        <label className="field">
          Base64 ekey
          <textarea
            className="input cookie-input"
            rows={4}
            value={ekey}
            onChange={(e) => setEkey(e.target.value)}
            placeholder="粘贴该曲目对应的 Base64 ekey 字符串…"
            spellCheck={false}
            required
          />
        </label>
        {err && <p className="notice bad" role="alert">{err}</p>}
        <div className="row end">
          <Btn onClick={close}>取消</Btn>
          <button type="submit" className="btn btn-main" disabled={busy || !ekey.trim()}>
            <span>{busy ? '正在校验…' : '校验并解锁'}</span>
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function kindLabel(item: ConvertTaskItem) {
  if (item.kind === 'ncm') return 'NCM'
  if (item.kind === 'qmcv1') return 'QMCv1'
  return 'QMCv2'
}

export function ConvertPage() {
  const { items, running } = usePlatforms((s) => s.convert)
  const convertOptions = useApp((s) => s.convertOptions)
  const { download } = usePaths()
  const activeTrackId = usePlayer((s) => s.trackId)
  const activePlaying = usePlayer((s) => s.playing)
  const { set, say } = useApp.getState()
  const [previewBusy, setPreviewBusy] = useState('')

  const effectiveDir = convertOptions.outputDir || download
  const opts: ConvertOptions = { ...convertOptions, outputDir: effectiveDir }
  const patch = (p: Partial<ConvertOptions>) => set({ convertOptions: { ...convertOptions, ...p } })

  if (!native || phone) {
    return (
      <div className="page">
        <header className="page-head"><h1>无损转换</h1></header>
        <div className="empty">
          <Icon n="disc" />
          <h2>请在 Windows 电脑版使用本地无损转换</h2>
          <p>支持零重新编码无损还原网易云 .ncm 与 QQ 音乐 .qmc* / .mflac / .mgg 文件（安卓版原生适配将在下一阶段开放）。</p>
        </div>
      </div>
    )
  }
  const api = native

  const doneCount = items.filter((i) => i.status === 'done').length
  const skipCount = items.filter((i) => i.status === 'skipped').length
  const failCount = items.filter((i) => i.status === 'failed').length
  const retryableFailCount = items.filter((i) => i.status === 'failed' && (!i.needsEkey || Boolean(i.manualEkey))).length
  const readyCount = items.filter((i) => i.status === 'pending' || (i.status === 'failed' && (!i.needsEkey || Boolean(i.manualEkey)))).length

  const pick = async (kind: 'files' | 'folder') => {
    try {
      const added = await api.convertPick(kind)
      if (added.length) say(`已加入 ${added.length} 个加密音频文件`)
      else say('未发现新的可转换加密文件（.ncm / .qmc* / .mflac / .mgg）')
    } catch (e) {
      say((e as Error).message)
    }
  }

  const pickOutDir = async () => {
    try {
      const dir = await api.convertPickOutDir()
      if (dir) patch({ outputMode: 'custom', outputDir: dir })
    } catch (e) {
      say((e as Error).message)
    }
  }

  const exportLog = async () => {
    try {
      const path = await api.convertExportLog()
      if (path) say(`日志报告已导出到：${path}`)
    } catch (e) {
      say((e as Error).message)
    }
  }

  const preview = async (item: ConvertTaskItem) => {
    const songId = `cvt:${item.id}`
    if (activeTrackId === songId) {
      player.toggle()
      return
    }
    setPreviewBusy(item.id)
    try {
      const song = await api.convertPreparePreview(item.id)
      remember([song])
      await player.play(song.id, 0, [song.id])
    } catch (e) {
      say((e as Error).message)
    } finally {
      setPreviewBusy('')
    }
  }

  const searchOnQq = (item: ConvertTaskItem) => {
    const q = [item.title, item.artist && item.artist !== '未知歌手' && item.artist !== '解析失败' ? item.artist : ''].filter(Boolean).join(' ')
    set({ query: q })
    go('discover')
  }

  return (
    <div className="page convert-page">
      <header className="page-head">
        <div>
          <h1>无损转换</h1>
          <p>零重新编码逐字节还原网易云 <code>.ncm</code> 与 QQ 音乐 <code>QMCv1 / QMCv2</code>（64KB 流式低内存、自动保留高清封面与标签）</p>
        </div>
        <div className="row">
          <Btn icon="upload" kind="main" disabled={running} onClick={() => void pick('files')}>添加文件</Btn>
          <Btn icon="folder" disabled={running} onClick={() => void pick('folder')}>添加文件夹（递归）</Btn>
          {items.length > 0 && <Btn icon="download" onClick={() => void exportLog()}>导出日志</Btn>}
          {items.length > 0 && <Btn danger icon="trash" disabled={running} onClick={() => attempt(api.convertClear())}>清空列表</Btn>}
        </div>
      </header>

      <section className="set panel convert-opts">
        <div className="set-row">
          <Icon n="folder" />
          <span>
            导出位置
            <small>{opts.outputMode === 'source' ? '直接保存在原加密文件所在文件夹' : effectiveDir}</small>
          </span>
          <div className="set-ctl">
            <Seg<ConvertOutputMode>
              label="输出模式"
              value={opts.outputMode}
              onChange={(v) => patch({ outputMode: v })}
              options={[['custom', '指定目录'], ['source', '原目录']]}
            />
            {opts.outputMode === 'custom' && <Btn disabled={running} onClick={() => void pickOutDir()}>更改</Btn>}
          </div>
        </div>
        <div className="set-row">
          <Icon n="pencil" />
          <span>
            导出文件名规则
            <small>非法字符自动采用全角安全替换，避免 Windows 文件名冲突</small>
          </span>
          <div className="set-ctl">
            <Seg<ConvertNamingMode>
              label="文件命名规则"
              value={opts.namingMode}
              onChange={(v) => patch({ namingMode: v })}
              options={[['artist-title', '歌手 - 歌名'], ['original', '原文件名'], ['title', '仅歌名']]}
            />
          </div>
        </div>
        <div className="convert-toggles">
          {opts.outputMode === 'custom' && (
            <Switch on={opts.preserveStructure} onChange={() => patch({ preserveStructure: !opts.preserveStructure })}>
              保留原文件夹目录结构
            </Switch>
          )}
          <Switch on={opts.skipExisting} onChange={() => patch({ skipExisting: !opts.skipExisting })}>
            目标已存在时同名跳过
          </Switch>
          <Switch on={opts.writeMetadata} onChange={() => patch({ writeMetadata: !opts.writeMetadata })}>
            自动写回元数据与高清封面（ID3v2.3 / FLAC）
          </Switch>
          <Switch on={opts.autoImport} onChange={() => patch({ autoImport: !opts.autoImport })}>
            转换后自动加入 AI-SING 音乐库
          </Switch>
        </div>
      </section>

      {items.length === 0 ? (
        <div className="drop convert-drop">
          <Icon n="disc" />
          <b>拖入 .ncm / .qmc* / .mflac / .mgg 文件或整文件夹</b>
          <small>
            已支持：网易云 <code>.ncm</code>（含 v3.0+ 封面帧填充）、QQ 音乐 QMCv1（<code>.qmc0 / .qmc3 / .qmcflac / .qmcogg / .bkcmp3 / .bkcflac / .tkm</code>）及 QMCv2 内嵌密钥（<code>.mflac / .mflac0 / .mgg / .mgg1</code>）
          </small>
          <div className="row">
            <Btn icon="upload" kind="main" onClick={() => void pick('files')}>选择加密文件</Btn>
            <Btn icon="folder" onClick={() => void pick('folder')}>扫描整个文件夹</Btn>
          </div>
        </div>
      ) : (
        <>
          <div className="strip convert-bar">
            <div className="batch-sum">
              <b>共 {items.length} 个文件</b>
              {doneCount > 0 && <span className="tag good">成功 {doneCount}</span>}
              {skipCount > 0 && <span className="tag">跳过 {skipCount}</span>}
              {failCount > 0 && <span className="tag warn">失败 / 待处理 {failCount}</span>}
            </div>
            <div className="row">
              {running ? (
                <Btn danger icon="x" onClick={() => attempt(api.convertCancel())}>停止转换</Btn>
              ) : (
                <>
                  {retryableFailCount > 0 && (
                    <Btn icon="refresh" onClick={() => attempt(api.convertRetryFailed(opts))}>
                      重试失败 ({retryableFailCount})
                    </Btn>
                  )}
                  <Btn kind="main" icon="play" fill disabled={readyCount === 0} onClick={() => attempt(api.convertStart(opts))}>
                    开始无损转换 ({readyCount})
                  </Btn>
                </>
              )}
            </div>
          </div>

          <ul className="tracks panel convert-list">
            {items.map((item) => {
              const isPreviewing = activeTrackId === `cvt:${item.id}` && activePlaying
              const canPreview = !item.inspectError && !(item.needsEkey && !item.manualEkey)
              return (
                <li key={item.id} className={'cvt-row' + (item.status === 'converting' ? ' active' : '') + (item.needsEkey && !item.manualEkey ? ' off' : '')}>
                  <button
                    type="button"
                    className="track-play cvt-thumb"
                    disabled={!canPreview || previewBusy === item.id}
                    aria-label={isPreviewing ? `暂停试听 ${item.title}` : `实时解壳试听 ${item.title}`}
                    title={canPreview ? '无需落盘，转换前实时解壳试听' : '需先提供 ekey 后才能试听'}
                    onClick={() => void preview(item)}
                  >
                    {item.coverDataUrl ? (
                      <img className="cover" src={item.coverDataUrl} alt="" />
                    ) : (
                      <span className="cover cvt-disc"><Icon n="disc" /></span>
                    )}
                    {canPreview && (
                      <span className="track-ov">
                        <Icon n={isPreviewing ? 'pause' : 'play'} fill />
                      </span>
                    )}
                  </button>

                  <div className="cvt-main">
                    <b>
                      {item.title}
                      <span className={'tag cvt-kind-' + item.kind}>{kindLabel(item)} → {item.format.toUpperCase()}</span>
                    </b>
                    <small>
                      {item.artist}{item.album ? ` · ${item.album}` : ''} · {formatFileSize(item.fileSize)}
                      {item.relativeDir ? ` · 📁 ${item.relativeDir}` : ''}
                    </small>
                    <div className="cvt-status-line">
                      {item.status === 'converting' && <progress max={100} value={item.percent} />}
                      <small className={item.status === 'failed' ? 'txt-bad' : item.status === 'done' ? 'txt-ok' : ''}>
                        {item.message}
                      </small>
                    </div>
                  </div>

                  <div className="cvt-acts">
                    {item.needsEkey && !item.manualEkey ? (
                      <>
                        <Btn icon="key" onClick={() => set({ modal: { type: 'ekey', taskId: item.id, title: item.fileName } })}>填入 ekey</Btn>
                        <Btn icon="search" kind="main" onClick={() => searchOnQq(item)}>QQ 音乐下载</Btn>
                      </>
                    ) : (
                      <>
                        {canPreview && (
                          <Btn
                            icon={isPreviewing ? 'pause' : 'headphones'}
                            kind="ghost"
                            disabled={previewBusy === item.id}
                            onClick={() => void preview(item)}
                          >
                            {isPreviewing ? '暂停' : '试听'}
                          </Btn>
                        )}
                        {item.outputPath && (
                          <Btn icon="folder" label="打开导出文件所在文件夹" onClick={() => attempt(api.convertReveal(item.outputPath!))} />
                        )}
                      </>
                    )}
                    <span className={'tag' + (item.status === 'done' ? ' good' : item.status === 'failed' ? ' warn' : '')}>
                      {{ pending: '待转换', converting: `${item.percent}%`, done: '已完成', skipped: '已跳过', failed: item.needsEkey ? '缺 ekey' : '失败' }[item.status]}
                    </span>
                    <Btn icon="x" label="移出列表" disabled={running} onClick={() => attempt(api.convertRemove(item.id))} />
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}
