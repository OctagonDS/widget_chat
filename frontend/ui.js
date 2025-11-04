import { qs, autoResize } from './utils.js'
import { state } from './state.js'

export function createLauncher() {
  const btn = document.createElement('div')
  btn.className = 'oc-launcher'
  const asset = (p) => new URL(p, import.meta.url).toString()
  const img = document.createElement('img')
  img.src = asset('./img/chat.svg')
  img.alt = 'chat'
  btn.appendChild(img)
  document.body.appendChild(btn)
  return btn
}

export function createChatDOM() {
  const box = document.createElement('div')
  box.className = 'oc-chat'
  const asset = (p) => new URL(p, import.meta.url).toString()
  box.innerHTML = `
    <div class="oc-header">
      <div class="oc-header-title">
        <div>KI-Support-Agent</div>
        <div class="oc-header-title-sub">Ihr TraderIQ-Assistent</div>
      </div>
      <div class="oc-header-minus">
        <img src="${asset('./img/minus.svg')}" alt="minus">
      </div>
    </div>
    <div class="oc-messages" id="chat-messages"></div>
    <div class="oc-input">
      <textarea id="chat-input" rows="1" placeholder="Schreiben Sie eine Nachricht..."></textarea>
      <button id="chat-send" class="oc-send" aria-label="Send" title="Send">➤</button>
    </div>`
  document.body.appendChild(box)

  const $messages = qs(box, '#chat-messages')
  const $input = qs(box, '#chat-input')
  const $send = qs(box, '#chat-send')
  const $minus = box.querySelector('.oc-header-minus')

  // первый расчёт + подписка
  autoResize($input)
  $input.addEventListener('input', () => autoResize($input))

  return { box, $messages, $input, $send, $minus }
}

// export function toggleChat(box, $messages, $input) {
//   box.style.display = box.style.display === 'flex' ? 'none' : 'flex'
//   $messages.scrollTop = $messages.scrollHeight
//   $input.focus()
// }

export function toggleChat(box, $messages, $input) {
  const isHiddenNow =
    box.style.display === 'none' ||
    (box.style.display === '' && getComputedStyle(box).display === 'none')

  // если скрыт — открываем, если открыт — скрываем
  if (isHiddenNow) {
    box.style.display = 'flex'
    // фокус/скролл — только при открытии
    $messages.scrollTop = $messages.scrollHeight
    $input.focus()
  } else {
    box.style.display = 'none'
  }
}

export function appendBubble($messages, text, role) {
  const row = document.createElement('div')
  row.className = `oc-msg ${role}`
  const avatar = document.createElement('div')
  avatar.className = `oc-avatar ${role}`
  avatar.textContent = role === 'agent' ? 'KI' : 'U'
  const bubble = document.createElement('div')
  bubble.className = 'oc-bubble'
  bubble.textContent = text

  if (role === 'agent') {
    row.appendChild(avatar)
    row.appendChild(bubble)
  } else {
    row.appendChild(bubble)
    row.appendChild(avatar)
  }

  $messages.appendChild(row)
  $messages.scrollTop = $messages.scrollHeight
  return bubble
}

export function showTyping($messages) {
  if (state.typingNode) return
  const row = document.createElement('div')
  row.className = 'oc-msg agent oc-typing'
  row.innerHTML = `
    <div class="oc-avatar agent">KI</div>
    <div class="oc-bubble"><span class="oc-dots">
      <span class="oc-dot"></span><span class="oc-dot"></span><span class="oc-dot"></span>
    </span></div>`
  $messages.appendChild(row)
  $messages.scrollTop = $messages.scrollHeight
  state.typingNode = row
}

export function hideTyping() {
  if (state.typingNode && state.typingNode.parentNode)
    state.typingNode.parentNode.removeChild(state.typingNode)
  state.typingNode = null
}
