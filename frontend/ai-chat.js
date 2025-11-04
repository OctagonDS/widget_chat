import {
  createLauncher,
  createChatDOM,
  toggleChat,
  appendBubble,
  showTyping,
  hideTyping,
} from './ui.js'
import { onEnterSendShiftNewline } from './utils.js'
import { setDisabled } from './state.js'
import { makeSocket } from './transport.js'

// --- идентификаторы в браузере
const STORAGE_EMAIL = 'octagon.email'
const STORAGE_SESSION = 'octagon.session'

function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15) >> 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function ensureIdentityUI($messages, $input, $send, onReady) {
  let email = localStorage.getItem(STORAGE_EMAIL)
  let sessionId = localStorage.getItem(STORAGE_SESSION)
  if (!sessionId) {
    sessionId = uuidv4()
    localStorage.setItem(STORAGE_SESSION, sessionId)
  }

  // --- FIX #1: если email уже сохранён → сразу включаем ввод
  if (email) {
    setDisabled([$input, $send], false)
    onReady({ email, sessionId })
    return
  }

  // рендер мини-формы прямо в области сообщений
  const wrapper = document.createElement('div')
  wrapper.className = 'oc-msg agent'
  wrapper.innerHTML = `
    <div class="oc-avatar agent">KI</div>
    <div class="oc-bubble" style="white-space: normal;">
      <div style="margin-bottom:6px"><b>Bitte stellen Sie sich vor</b></div>
      <div style="font-size:13px;opacity:.85;margin-bottom:8px">
        Bitte geben Sie Ihre E-Mail-Adresse an, damit wir den Chat-Verlauf speichern und später fortsetzen können.
      </div>
      <form id="oc-ident-form" style="display:flex; gap:8px;">
        <input id="oc-ident-email" type="email" required placeholder="you@example.com"
               style="flex:1; padding:8px 10px; border:1px solid #e1e4ec; border-radius:8px; outline:none;">
        <button type="submit" style="padding:8px 12px; border:0; border-radius:8px; background:#EE7619; color:#fff; cursor:pointer">OK</button>
      </form>
    </div>
  `
  $messages.appendChild(wrapper)
  $messages.scrollTop = $messages.scrollHeight

  const form = wrapper.querySelector('#oc-ident-form')
  const input = wrapper.querySelector('#oc-ident-email')
  setDisabled([$input, $send], true)
  input.focus()

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const val = input.value.trim()
    if (!val) return
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
      input.focus()
      input.select()
      return
    }
    localStorage.setItem(STORAGE_EMAIL, val)
    email = val
    wrapper.querySelector(
      '.oc-bubble'
    ).innerHTML = `<div><b>Danke!</b> Der Chatverlauf wird mit der Adresse <code>${email}</code> verknüpft.</div>`
    setDisabled([$input, $send], false)
    onReady({ email, sessionId })
  })
}

export function mountChat({ socketUrl } = {}) {
  // 1) DOM
  const launcher = createLauncher()
  const { box, $messages, $input, $send } = createChatDOM()
  setDisabled([$input, $send], true)
  launcher.addEventListener('click', () => toggleChat(box, $messages, $input))
  box.addEventListener('click', (e) => {
    if (e.target.closest('.oc-header-minus')) {
      e.preventDefault()
      e.stopPropagation()
      toggleChat(box, $messages, $input)
    }
  })

  // 2) WS
  const socket = makeSocket(socketUrl)
  socket.onerror = (e) => console.error('[AI-Chat] WS error:', e)
  socket.onclose = (e) => console.warn('[AI-Chat] WS closed:', e.code, e.reason)

  // безопасная отправка + очередь до OPEN
  const pending = []
  function sendJSON(objOrStr) {
    const payload =
      typeof objOrStr === 'string' ? objOrStr : JSON.stringify(objOrStr)
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(payload)
    } else if (socket.readyState === WebSocket.CONNECTING) {
      pending.push(payload)
    } else {
      console.warn('[AI-Chat] WS not open, drop message:', objOrStr)
    }
  }
  socket.addEventListener('open', () => {
    while (pending.length) socket.send(pending.shift())
  })

  // обработка входящих
  let identity = { email: null, sessionId: null }

  socket.onmessage = (e) => {
    const raw = e.data || ''
    if (raw && raw[0] === '{') {
      try {
        const msg = JSON.parse(raw)

        if (msg.type === 'history' && Array.isArray(msg.items)) {
          msg.items.forEach((m) =>
            appendBubble(
              $messages,
              m.content,
              m.role === 'user' ? 'user' : 'agent'
            )
          )
          // --- FIX #2: после истории включаем ввод, если личность уже известна
          if (identity.email) setDisabled([$input, $send], false)
          return
        }

        if (msg.type === 'reply' && msg.text) {
          hideTyping()
          if (identity.email) setDisabled([$input, $send], false)
          appendBubble($messages, msg.text, 'agent')
          return
        }

        if (msg.type === 'error') {
          hideTyping()
          if (identity.email) setDisabled([$input, $send], false)
          appendBubble($messages, '⚠️ ' + (msg.message || 'Ошибка'), 'agent')
          return
        }
      } catch (_) {
        /* fallthrough to plain text */
      }
    }
    // plain text от бэка (на всякий случай)
    hideTyping()
    if (identity.email) setDisabled([$input, $send], false)
    appendBubble($messages, raw, 'agent')
  }

  // 3) Идентификация → init на сервер и просим историю
  ensureIdentityUI($messages, $input, $send, (id) => {
    identity = id
    sendJSON({
      type: 'init',
      email: id.email,
      session_id: id.sessionId,
    })
  })

  // 4) Отправка
  function sendCurrent() {
    const text = $input.value.trim()
    if (!text || !identity.email) return
    appendBubble($messages, text, 'user')
    showTyping($messages)
    setDisabled([$input, $send], true)

    sendJSON({
      type: 'msg',
      email: identity.email,
      session_id: identity.sessionId,
      text,
    })

    $input.value = ''
    $input.dispatchEvent(new Event('input')) // авто-ресайз
  }

  onEnterSendShiftNewline($input, sendCurrent)
  $send.addEventListener('click', sendCurrent)

  // API
  return {
    send: (text) => {
      if (!identity.email) return
      appendBubble($messages, text, 'user')
      sendJSON({
        type: 'msg',
        email: identity.email,
        session_id: identity.sessionId,
        text,
      })
    },
    destroy: () => {
      try {
        socket.close()
      } catch {}
      box.remove()
      launcher.remove()
    },
  }
}
