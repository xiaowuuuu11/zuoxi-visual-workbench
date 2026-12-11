/**
 * 侧栏 / 列表用的轻量缩略图。
 * 禁止把 2K 原图直接塞进 80px 方格——解码与网络都会拖垮最近任务栏。
 *
 * 注意：远端预览页（vibex）里的 127.0.0.1:8188/view 往往不可达；
 * 绝不能对这些地址发 fetch（巡检 patchedFetch 会刷运行时错误）。
 */

const thumbMemo = new Map<string, string>()
/** 明确失败过的 key，避免侧栏每几秒重试本机 Comfy 死链 */
const thumbFailMemo = new Set<string>()

function memoKey(source: Blob | File | string, maxEdge: number): string | null {
  if (typeof source === "string") {
    if (source.startsWith("data:image/") && source.length <= 140_000) return `d:${maxEdge}:${source.length}:${source.slice(0, 64)}`
    if (/^https?:\/\//i.test(source)) return `u:${maxEdge}:${source}`
    if (source.startsWith("blob:")) return `b:${maxEdge}:${source}`
    return null
  }
  const f = source as File
  const name = typeof f.name === "string" ? f.name : ""
  const t = typeof f.lastModified === "number" ? f.lastModified : 0
  return `f:${maxEdge}:${source.size}:${source.type || ""}:${name}:${t}`
}

/** 本机 loopback（含 Comfy /view） */
export function isLoopbackHttpUrl(url: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false
  try {
    const u = new URL(url, typeof window !== "undefined" ? window.location.href : "http://127.0.0.1")
    const host = u.hostname
    return host === "127.0.0.1" || host === "localhost" || host === "0.0.0.0" || host === "[::1]"
  } catch {
    return false
  }
}

/**
 * 当前页面是否适合去拉 loopback 图。
 * 远端 HTTPS 预览（vibex）上本机 Comfy 常关着 / 混合内容失败 → 直接跳过，避免刷错。
 */
export function canFetchLoopbackImageUrl(url: string): boolean {
  if (!isLoopbackHttpUrl(url)) return true
  if (typeof window === "undefined") return false
  const pageHost = window.location.hostname
  if (pageHost === "localhost" || pageHost === "127.0.0.1" || pageHost === "[::1]") return true
  // file:// 或用户本机其它环回：仍可试
  if (!pageHost) return true
  return false
}

function rememberFail(key: string | null): void {
  if (!key) return
  thumbFailMemo.add(key)
  if (thumbFailMemo.size > 400) {
    const first = thumbFailMemo.values().next().value
    if (first) thumbFailMemo.delete(first)
  }
}

/** 生成 ≤maxEdge 的 JPEG dataURL；失败返回 null（不抛错、不打噪声 fetch） */
export async function makeThumbDataUrl(
  source: Blob | File | string | null | undefined,
  maxEdge = 192,
): Promise<string | null> {
  try {
    if (!source) return null
    // 已经够小的 dataURL 直接复用
    if (typeof source === "string" && source.startsWith("data:image/") && source.length <= 90_000) {
      return source
    }
    const key = memoKey(source as Blob | File | string, maxEdge)
    if (key && thumbMemo.has(key)) return thumbMemo.get(key) || null
    if (key && thumbFailMemo.has(key)) return null

    // 远端预览页：本机 Comfy 死链直接放弃（不 fetch，避免巡检报错刷屏）
    if (typeof source === "string" && isLoopbackHttpUrl(source) && !canFetchLoopbackImageUrl(source)) {
      rememberFail(key)
      return null
    }

    let blob: Blob | null = null
    if (typeof source === "string") {
      if (source.startsWith("data:image/")) {
        try {
          const r = await fetch(source)
          blob = await r.blob()
        } catch {
          blob = null
        }
      } else if (source.startsWith("blob:") || /^https?:\/\//i.test(source)) {
        const isLoopback = isLoopbackHttpUrl(source)
        // loopback：只走 <img>，不发 fetch（失败也不会进 patchedFetch 错误流）
        // 远程：先静默 fetch，CORS 失败再 Image+canvas
        if (!isLoopback) {
          try {
            const r = await fetch(source, { mode: "cors", credentials: "omit" })
            if (r.ok) blob = await r.blob()
          } catch {
            blob = null
          }
        }
        if (!blob || blob.size < 32) {
          try {
            blob = await new Promise<Blob | null>((resolve) => {
              const img = new Image()
              // loopback 同源策略下 crossOrigin 反而易失败；远程才加 anonymous
              if (!isLoopback) img.crossOrigin = "anonymous"
              const timer = window.setTimeout(() => {
                try { img.src = "" } catch { /* ignore */ }
                resolve(null)
              }, isLoopback ? 2500 : 8000)
              img.onload = () => {
                window.clearTimeout(timer)
                try {
                  const w = img.naturalWidth || img.width || 1
                  const h = img.naturalHeight || img.height || 1
                  const c = document.createElement("canvas")
                  c.width = w
                  c.height = h
                  const ctx = c.getContext("2d")
                  if (!ctx) { resolve(null); return }
                  ctx.drawImage(img, 0, 0)
                  c.toBlob((b) => resolve(b && b.size >= 32 ? b : null), "image/jpeg", 0.92)
                } catch {
                  resolve(null)
                }
              }
              img.onerror = () => {
                window.clearTimeout(timer)
                resolve(null)
              }
              img.src = source
            })
          } catch {
            blob = null
          }
        }
      } else {
        return null
      }
    } else {
      blob = source
    }
    if (!blob || blob.size < 32) {
      rememberFail(key)
      return null
    }

    // createImageBitmap 比 Image 解码更快，失败再回退
    let bitmap: ImageBitmap | null = null
    try {
      if (typeof createImageBitmap === "function") {
        bitmap = await createImageBitmap(blob)
      }
    } catch {
      bitmap = null
    }

    let nw = 1
    let nh = 1
    let draw: CanvasImageSource
    let objectUrl: string | null = null
    if (bitmap) {
      nw = bitmap.width || 1
      nh = bitmap.height || 1
      draw = bitmap
    } else {
      objectUrl = URL.createObjectURL(blob)
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error("thumb decode failed"))
        el.src = objectUrl!
      })
      nw = img.naturalWidth || img.width || 1
      nh = img.naturalHeight || img.height || 1
      draw = img
    }

    try {
      const scale = Math.min(1, maxEdge / Math.max(nw, nh))
      const w = Math.max(1, Math.round(nw * scale))
      const h = Math.max(1, Math.round(nh * scale))
      const canvas = document.createElement("canvas")
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext("2d")
      if (!ctx) return null
      ctx.drawImage(draw, 0, 0, w, h)
      let q = 0.7
      let out = canvas.toDataURL("image/jpeg", q)
      while (out.length > 72_000 && q > 0.42) {
        q -= 0.08
        out = canvas.toDataURL("image/jpeg", q)
      }
      if (out.length > 120_000) {
        rememberFail(key)
        return null
      }
      if (key) {
        if (thumbMemo.size > 200) {
          const first = thumbMemo.keys().next().value
          if (first) thumbMemo.delete(first)
        }
        thumbMemo.set(key, out)
        thumbFailMemo.delete(key)
      }
      return out
    } finally {
      if (bitmap) {
        try {
          bitmap.close()
        } catch {
          /* ignore */
        }
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  } catch {
    try {
      const key = source ? memoKey(source as Blob | File | string, maxEdge) : null
      rememberFail(key)
    } catch {
      /* ignore */
    }
    return null
  }
}

/** 是否是适合侧栏直接展示的轻量 data 缩略 */
export function isLightThumbDataUrl(u: unknown): u is string {
  return (
    typeof u === "string" &&
    u.startsWith("data:image/") &&
    u.length > 32 &&
    u.length <= 140_000
  )
}
