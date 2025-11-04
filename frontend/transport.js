export function makeSocket(socketUrl) {
  // авто-URL по умолчанию
  const url =
    socketUrl ||
    (location.protocol.startsWith('http')
      ? (location.protocol === 'https:' ? 'wss://' : 'ws://') +
        location.host +
        '/ws'
      : 'ws://127.0.0.1:8000/ws')
  const ws = new WebSocket(url)
  return ws
}
