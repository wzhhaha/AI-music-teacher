import { useEffect, useRef } from 'react'

/** 正打开着的弹层，后开的排后面。Esc 和手机的返回键每次只关最上面的一个。 */
const layers: (() => void)[] = []
export function useLayer(open: boolean, close: () => void) {
  const now = useRef(close)
  now.current = close
  useEffect(() => {
    if (!open) return
    const layer = () => now.current()
    layers.push(layer)
    return () => void layers.splice(layers.indexOf(layer), 1)
  }, [open])
}
/** 正展开的下拉框。它的列表由浏览器管，不在上面这些弹层里。 */
const opened = () => CSS.supports('selector(:open)') && !!document.querySelector('select:open')
/** 关掉最上面的弹层。没有弹层时返回 false。 */
export function closeTop() {
  if (opened()) {
    // 浏览器没有给收起列表的方法。开一个空的弹出层，它就会把别的都收起来
    const none = Object.assign(document.createElement('div'), { popover: 'auto' })
    document.body.append(none)
    none.showPopover()
    none.remove()
    return true
  }
  const top = layers.at(-1)
  top?.()
  return !!top
}
addEventListener('keydown', (e) => e.key === 'Escape' && !e.isComposing && !opened() && closeTop()) // 下拉列表按 Esc，浏览器自己会收
