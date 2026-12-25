import { HERE, native, phone } from '../catalog'
import { diskOf, mb, PACKS, type PackId } from '../core/packs'
import { useApp, usePacks } from '../store'
import { attempt, Btn, Pop, Row, Seg } from './bits'

/** 本机模型：占硬盘和内存，所以要不要下载、用不用都由用户决定。 */
export function PackRow({ id }: { id: PackId }) {
  const p = PACKS[id]
  const s = usePacks((x) => x[id])
  const off = useApp((x) => x.packOff[id])
  const { set } = useApp.getState()
  const part = s.step === 'none' && s.got > 0
  const cost = `占${phone ? '存储' : '硬盘'} ${mb(diskOf(p))}，用的时候占内存约 ${p.ram}`
  const say = {
    none: part ? `下到 ${mb(s.got)} / ${mb(p.size)} 时停下了` : `下载 ${mb(p.size)}。${cost}`,
    get: `正在下载 ${mb(s.got)} / ${mb(p.size)}，可以去做别的`,
    check: '正在核对文件…',
    unpack: '正在解压，大约半分钟…',
    ready: off ? `已停用，不占内存。${cost.split('，')[0]}` : cost,
  }[s.step]
  return (
    <div className="pack">
      <Row icon={id === 'hear' ? 'ear' : 'wave'} name={p.name} hint={p.use.replace('这台电脑', HERE)}>
        {s.step === 'none' && <Btn icon="download" kind={part ? 'main' : 'plain'} onClick={() => attempt(native!.getPack(id, false))}>{part ? '继续下载' : '下载'}</Btn>}
        {s.step === 'get' && <Btn icon="pause" onClick={() => attempt(native!.stopPack(id))}>停下</Btn>}
        {s.step === 'ready' && <Seg label={p.name} value={off ? 'off' : 'on'} options={[['on', '使用'], ['off', '停用']]} onChange={(v) => (set({ packOff: { ...useApp.getState().packOff, [id]: v === 'off' } }), v === 'off' && attempt(native!.stopPack(id)))} />}
        {(s.step === 'ready' || part) && (
          <Pop width={260} button={(open, toggle) => <Btn icon="trash" on={open} label={`删除${p.name}`} onClick={toggle} />}>
            {(close) => (
              <div className="menu pad">
                <p className="dialog-text">{part ? '删掉已经下载的部分。' : `删掉以后空出 ${mb(diskOf(p))}。想用时可以再下载，已有的成绩和分析结果都留着。`}</p>
                <div className="row end">
                  <Btn onClick={close}>取消</Btn>
                  <Btn kind="main" danger onClick={() => (close(), attempt(native!.dropPack(id)))}>删除</Btn>
                </div>
              </div>
            )}
          </Pop>
        )}
      </Row>
      <p className="pack-state" role="status">
        {say}
        {s.step === 'none' && <> · <button type="button" className="link" onClick={() => attempt(native!.open(p.url))}>用浏览器下载</button> · <button type="button" className="link" onClick={() => attempt(native!.getPack(id, true))}>从文件安装</button></>}
      </p>
      {s.step !== 'none' && s.step !== 'ready' && <progress className="pack-bar" aria-label={`${p.name}的进度`} max={p.size} {...(s.step === 'get' && { value: s.got })} />}
    </div>
  )
}
