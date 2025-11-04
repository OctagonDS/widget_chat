export const state = {
  typingNode: null,
  disabled: false,
}

export function setDisabled(el, v) {
  const els = Array.isArray(el) ? el : [el]
  state.disabled = v
  els.forEach(($el) => {
    if (!$el) return
    if (v) {
      $el.setAttribute('disabled', 'disabled')
      $el.classList.add('is-disabled')
    } else {
      $el.removeAttribute('disabled')
      $el.classList.remove('is-disabled')
    }
  })
  // фокусируем только textarea, если включаем
  const $ta = els.find((e) => e && e.tagName === 'TEXTAREA')
  if (!v && $ta) $ta.focus()
}
