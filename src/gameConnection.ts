import type { Member } from './model'

export type Packet = { players: Member[]; state: unknown; best: number }

const backoff = [800, 1800, 4000]
const transient = [1001, 1005, 1006, 1011, 1012, 1013, 4004, 4006]

export function gameConnection(
  url: URL,
  alias: number,
  frame: (packet: Packet) => void,
  reconnecting: (attempt: number) => void,
  failure: (error: string) => void,
  protocol?: string,
) {
  let socket: WebSocket | undefined
  let attempts = 0
  let retry: ReturnType<typeof setTimeout>
  let watchdog: ReturnType<typeof setTimeout>
  let heartbeat: ReturnType<typeof setInterval>
  let stable: ReturnType<typeof setTimeout>
  let background: ReturnType<typeof setTimeout>
  let deferred = false
  let picking = false
  let hiddenSince: number | undefined
  let hiddenSent = false
  let lastSent = 0
  let played = false
  let probeAt = 0
  const page = globalThis.document
  const network = page?.defaultView
  function detach() {
    hiddenSent = false
    deferred = false
    clearTimeout(retry)
    clearTimeout(watchdog)
    clearTimeout(stable)
    clearInterval(heartbeat)
    const old = socket
    socket = undefined
    if (old && old.readyState < 2) old.close()
  }
  function close() {
    clearTimeout(background)
    page?.removeEventListener('visibilitychange', visibility)
    network?.removeEventListener('online', resumeDeferred)
    detach()
  }
  function resumeDeferred() {
    // An online event cannot shorten a running backoff, replace a healthy
    // socket, or create a new retry after the existing budget runs out.
    if (deferred) open()
  }
  function pause() {
    close()
    failure('后台停留满 1 分钟，已断开连接。队友可能仍在玩，可尝试重新入座。')
  }
  function hide() {
    // Older rooms ignore this hint and still understand the normal ping on return.
    if (!hiddenSent && page?.hidden && socket?.readyState === 1) {
      socket.send(JSON.stringify({ type: 'hidden' }))
      hiddenSent = true
    }
  }
  function visibility() {
    clearTimeout(background)
    if (page.hidden) {
      hiddenSince ??= Date.now()
      hide()
      background = setTimeout(pause, Math.max(0, hiddenSince + 60_000 - Date.now()))
    } else {
      if (hiddenSince !== undefined && Date.now() - hiddenSince >= 60_000) return pause()
      hiddenSince = undefined
      if (deferred) open()
      else if (socket?.readyState === 1 && (hiddenSent || Date.now() - lastSent >= 15_000)) {
        // Resume the existing seat and request a fresh snapshot even after a short switch.
        hiddenSent = false
        socket.send('ping')
        probeAt = lastSent = Date.now()
      }
    }
  }
  function disconnected(code: number, reason: string) {
    detach()
    if (code === 4005) globalThis.window?.dispatchEvent(new Event('signed-out'))
    // A dropped transport can still be closing when the first retry reaches the server.
    // A real second tab, a full room and revoked sessions stay manual.
    if ((transient.includes(code) || (attempts > 0 && code === 4002)) && attempts < backoff.length) {
      retry = setTimeout(open, backoff[attempts++])
      reconnecting(attempts)
    } else {
      close()
      failure(reason || '联机连接已断开，请重试或重新登录。')
    }
  }
  function open() {
    deferred = !!page?.hidden || picking || network?.navigator.onLine === false
    if (deferred) return
    const current = protocol ? new WebSocket(url, protocol) : new WebSocket(url)
    socket = current
    let last = 0
    const timedOut = () => disconnected(4004, '连接已超时，请重新连接。')
    watchdog = setTimeout(timedOut, 15000)
    current.onmessage = (event) => {
      if (socket !== current) return
      const packet: Packet = JSON.parse(event.data)
      if (!last) {
        clearTimeout(watchdog)
        if (!packet.players.some((p) => p.alias === alias))
          return disconnected(4005, '账号已切换，请刷新页面。')
        // A server which sends one frame and immediately drops must not get
        // unlimited retries. Only a stable connection restores the retry budget.
        stable = setTimeout(() => {
          attempts = 0
        }, 30_000)
        lastSent = Date.now()
        // The tab may have been hidden while the socket was still connecting.
        hide()
        // The server replies to a ping with a normal frame even when the game is idle.
        heartbeat = setInterval(() => {
          if (page?.hidden) return
          const now = Date.now()
          if (now - probeAt <= 5000) return
          if (now - last > 45000) return timedOut()
          if (current.readyState === 1 && (now - lastSent >= 25_000 || now - last >= 25_000)) {
            current.send('ping')
            lastSent = now
          }
        }, 15000)
      }
      last = Date.now()
      frame(packet)
    }
    current.onclose = (event) => {
      if (socket === current) disconnected(event.code, event.reason)
    }
  }
  if (page) {
    page.addEventListener('visibilitychange', visibility)
    network?.addEventListener('online', resumeDeferred)
    if (page.hidden) visibility()
  }
  open()
  return {
    // A connected player keeps their seat while browsing. Only postpone a
    // new handshake if its backoff expires with the picker still open.
    holdRetry(openPicker: boolean) {
      picking = openPicker
      if (!picking && deferred) open()
    },
    get played() {
      return played
    },
    send(action: unknown) {
      if (socket?.readyState === 1) {
        socket.send(JSON.stringify(action))
        played = true
        lastSent = Date.now()
      }
    },
    close,
  }
}
