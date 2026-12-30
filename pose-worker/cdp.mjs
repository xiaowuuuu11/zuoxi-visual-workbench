/**
 * 极简 CDP 客户端（仅用 Node 内置 WebSocket/fetch，不引入第三方依赖）。
 * 用于姿势迁移模块驱动本机 Edge 浏览器里的 RunningHub 工作流画布。
 */

export class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.ws = null
    this.seq = 0
    this.pending = new Map()
    this.listeners = new Map()
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl)
      this.ws = ws
      const timer = setTimeout(() => {
        try { ws.close() } catch { /* ignore */ }
        reject(new Error("CDP 连接超时"))
      }, 8000)
      ws.onopen = () => { clearTimeout(timer); resolve(this) }
      ws.onerror = () => { clearTimeout(timer); reject(new Error("CDP 连接失败")) }
      ws.onclose = () => {
        clearTimeout(timer)
        for (const [, p] of this.pending) p.reject(new Error("CDP 连接已断开"))
        this.pending.clear()
      }
      ws.onmessage = (ev) => {
        let msg
        try { msg = JSON.parse(String(ev.data)) } catch { return }
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id)
          this.pending.delete(msg.id)
          if (msg.error) p.reject(new Error(msg.error.message || "CDP 命令失败"))
          else p.resolve(msg.result || {})
          return
        }
        if (msg.method) {
          const set = this.listeners.get(msg.method)
          if (set) {
            for (const entry of Array.from(set)) {
              try { entry.fn(msg.params || {}) } catch { /* ignore */ }
            }
          }
        }
      }
    })
  }

  send(method, params = {}, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) { reject(new Error("CDP 未连接")); return }
      const id = ++this.seq
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP 命令超时：${method}`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v) },
        reject: (e) => { clearTimeout(timer); reject(e) },
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  /** 监听事件；返回取消函数 */
  on(method, fn) {
    let set = this.listeners.get(method)
    if (!set) { set = new Set(); this.listeners.set(method, set) }
    const entry = { fn }
    set.add(entry)
    return () => { set.delete(entry) }
  }

  waitForEvent(method, predicate, timeoutMs = 5000) {
    return new Promise((resolve) => {
      let done = false
      const off = this.on(method, (params) => {
        if (done) return
        if (predicate && !predicate(params)) return
        done = true
        clearTimeout(timer)
        off()
        resolve(params)
      })
      const timer = setTimeout(() => {
        if (done) return
        done = true
        off()
        resolve(null)
      }, timeoutMs)
    })
  }

  close() {
    try { this.ws && this.ws.close() } catch { /* ignore */ }
  }
}

export async function connectDebugTarget(port, targetId) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
  const t = list.find((x) => x.id === targetId && x.type === "page")
  if (!t || !t.webSocketDebuggerUrl) throw new Error("找不到目标标签页")
  const cdp = new CDP(t.webSocketDebuggerUrl)
  await cdp.connect()
  return cdp
}

export async function connectBrowser(port) {
  const v = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) })).json()
  const cdp = new CDP(v.webSocketDebuggerUrl)
  await cdp.connect()
  return cdp
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
