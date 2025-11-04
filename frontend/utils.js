export const qs = (root, sel) => root.querySelector(sel)

/**
 * Умный авто-ресайз textarea.
 * - высота не падает ниже "базы" (1 строка + paddings + borders)
 * - ограничение сверху 140px
 * - базовая высота кешируется в свойстве элемента
 */
export function autoResize(textarea, max = 140) {
  // посчитаем "базовую" высоту один раз
  if (!textarea.__ocBaseHeight) {
    const css = getComputedStyle(textarea)
    const pt = parseFloat(css.paddingTop) || 0
    const pb = parseFloat(css.paddingBottom) || 0
    const bt = parseFloat(css.borderTopWidth) || 0
    const bb = parseFloat(css.borderBottomWidth) || 0
    const line =
      parseFloat(css.lineHeight) ||
      (parseFloat(css.fontSize) ? parseFloat(css.fontSize) * 1.3 : 20)

    const baseByCalc = Math.ceil(line + pt + pb + bt + bb)
    const baseByMin = parseFloat(css.minHeight) || 0
    textarea.__ocBaseHeight = Math.max(baseByCalc, baseByMin, 40) // не ниже 40
    textarea.style.height = textarea.__ocBaseHeight + 'px'
    textarea.style.minHeight = textarea.__ocBaseHeight + 'px'
    textarea.style.boxSizing = 'border-box'
  }

  // собственно ресайз
  textarea.style.height = 'auto'
  const target = Math.min(
    Math.max(textarea.scrollHeight, textarea.__ocBaseHeight),
    max
  )
  textarea.style.height = target + 'px'
}

/** Enter = send, Shift+Enter = перенос строки */
export function onEnterSendShiftNewline(el, onSend) {
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (!e.shiftKey) {
        e.preventDefault()
        onSend()
      }
      // с Shift+Enter — перенос строки по умолчанию
    }
  })
}
