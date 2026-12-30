/**
 * 可靠下载图片。
 * 关键坑：跨域 a.download 无效；async fetch 太久会丢失用户手势，浏览器静默拦截 a.click()。
 * 策略：
 *  1) File System Access API：在点击同步链里先 showSaveFilePicker，再写文件
 *  2) blob:/data: 直接拉 blob 下载
 *  3) 后端代理拉远端图 → blob 下载
 *  4) 直拉 / 打开新标签兜底
 */

function pbBasePrefix(): string {
  try {
    const path = window.location.pathname || ""
    const m = path.match(/^(.*?\/app-preview\/[^/]+)/)
    if (m?.[1]) return `${m[1]}/__pb`
  } catch {
    /* ignore */
  }
  return "/__pb"
}

function guessExt(blob: Blob, filename: string): string {
  if (/\.[a-z0-9]{2,5}$/i.test(filename)) return filename
  const type = (blob.type || "").toLowerCase()
  if (type.includes("jpeg") || type.includes("jpg")) return `${filename}.jpg`
  if (type.includes("webp")) return `${filename}.webp`
  if (type.includes("gif")) return `${filename}.gif`
  if (type.includes("mp4") || type.includes("video")) return `${filename}.mp4`
  return `${filename}.png`
}

function base64ToBlob(b64: string, contentType: string): Blob {
  const bin = atob(b64)
  const len = bin.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: contentType || "image/png" })
}

export type ImageFormat = "png" | "jpg"

/** 按用户选择把图片转成 PNG / JPG；JPG 用白底避免透明区域变黑 */
export async function convertBlobToImageFormat(
  blob: Blob,
  format: ImageFormat,
  quality = 0.92,
): Promise<Blob> {
  const targetType = format === "jpg" ? "image/jpeg" : "image/png"
  if (!blob || blob.size < 32 || (blob.type || "").toLowerCase() === targetType) return blob

  try {
    let bitmap: ImageBitmap | null = null
    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(blob)
      } catch {
        bitmap = null
      }
    }

    let width = 0
    let height = 0
    let source: CanvasImageSource

    if (bitmap) {
      width = bitmap.width
      height = bitmap.height
      source = bitmap
    } else {
      // createImageBitmap 不可用时用 Image + objectURL 兜底
      const url = URL.createObjectURL(blob)
      try {
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const image = new Image()
          image.onload = () => resolve(image)
          image.onerror = () => resolve(null)
          image.src = url
        })
        if (!img || !img.naturalWidth || !img.naturalHeight) return blob
        width = img.naturalWidth
        height = img.naturalHeight
        source = img
      } finally {
        URL.revokeObjectURL(url)
      }
    }

    if (!width || !height) return blob
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) return blob
    if (format === "jpg") {
      ctx.fillStyle = "#FFFFFF"
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(source, 0, 0)
    try {
      bitmap?.close()
    } catch {
      /* ignore */
    }
    const out = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), targetType, format === "jpg" ? quality : undefined)
    })
    return out && out.size >= 32 ? out : blob
  } catch {
    return blob
  }
}

/**
 * 二进制代理：后端直接回原图字节（不转 base64）。
 * 老接口在 PocketBase(Goja) 里逐字节手写 base64，几 MB 的图要几十秒；
 * 这里直出字节，实测同一张 826KB 图从 80s 降到 ~1s。
 */
async function fetchViaProxyBinary(remoteUrl: string, timeoutMs = 90000): Promise<Blob | null> {
  if (!/^https?:\/\//i.test(remoteUrl)) return null
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${pbBasePrefix()}/api/aigc/fetch-binary`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: remoteUrl }),
      signal: ctrl.signal,
    })
    if (!res.ok) return null
    const blob = await res.blob()
    return blob && blob.size >= 32 ? blob : null
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

/** 同一次会话里重复下载同一张图时，直接复用已拿到的 blob */
const proxyBlobCache = new Map<string, Blob>()
const PROXY_CACHE_MAX = 12

function cacheProxyBlob(url: string, blob: Blob): Blob {
  try {
    if (proxyBlobCache.size >= PROXY_CACHE_MAX) {
      const first = proxyBlobCache.keys().next().value
      if (first) proxyBlobCache.delete(first)
    }
    proxyBlobCache.set(url, blob)
  } catch { /* ignore */ }
  return blob
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = objectUrl
  a.download = filename || "download.png"
  a.rel = "noopener"
  a.style.position = "fixed"
  a.style.left = "-9999px"
  document.body.appendChild(a)
  // 某些 WebView 需要 MouseEvent
  try {
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }))
  } catch {
    a.click()
  }
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
}

function savePickerTypes(format?: ImageFormat) {
  if (format === "jpg") {
    return [{ description: "JPG 图片", accept: { "image/jpeg": [".jpg", ".jpeg"] } }]
  }
  if (format === "png") {
    return [{ description: "PNG 图片", accept: { "image/png": [".png"] } }]
  }
  return [
    {
      description: "Image",
      accept: {
        "image/png": [".png"],
        "image/jpeg": [".jpg", ".jpeg"],
        "image/webp": [".webp"],
      },
    },
  ]
}

async function writeWithSavePicker(blob: Blob, filename: string, format?: ImageFormat): Promise<boolean> {
  const w = window as any
  if (typeof w.showSaveFilePicker !== "function") return false
  // 注意：showSaveFilePicker 必须尽量贴近用户点击。调用方应在 click 后尽早进入本函数。
  try {
    const handle = await w.showSaveFilePicker({
      suggestedName: filename,
      types: savePickerTypes(format),
    })
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
    return true
  } catch (e: any) {
    // 用户取消
    if (e && (e.name === "AbortError" || e.name === "NotAllowedError")) {
      throw new Error("已取消下载")
    }
    return false
  }
}

/** 在仍有用户手势时先弹出保存框，拿到 handle 后再写（解决 async 丢手势） */
async function openSavePickerHandle(filename: string, format?: ImageFormat): Promise<any | null> {
  const w = window as any
  if (typeof w.showSaveFilePicker !== "function") return null
  try {
    return await w.showSaveFilePicker({
      suggestedName: filename,
      types: savePickerTypes(format),
    })
  } catch (e: any) {
    if (e && (e.name === "AbortError" || e.name === "NotAllowedError")) {
      throw new Error("已取消下载")
    }
    return null
  }
}

async function writeToHandle(handle: any, blob: Blob): Promise<void> {
  const writable = await handle.createWritable()
  await writable.write(blob)
  await writable.close()
}

async function fetchViaProxy(remoteUrl: string, timeoutMs = 20000): Promise<Blob | null> {
  if (!/^https?:\/\//i.test(remoteUrl)) return null

  const cached = proxyBlobCache.get(remoteUrl)
  if (cached) return cached

  // 快路：后端直出字节
  const binary = await fetchViaProxyBinary(remoteUrl)
  if (binary) return cacheProxyBlob(remoteUrl, binary)

  // 慢路（兜底）：老的 base64 JSON，只在二进制端点不可用时才走
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(`${pbBasePrefix()}/api/aigc/fetch-result`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: remoteUrl }),
        signal: ctrl.signal,
      })
      if (!res.ok) {
        if (attempt === 0 && (res.status === 502 || res.status === 503 || res.status === 504)) {
          await new Promise((r) => setTimeout(r, 350))
          continue
        }
        return null
      }
      const data = (await res.json()) as { ok?: boolean; base64?: string; contentType?: string }
      if (!data?.ok || !data.base64) return null
      const blob = base64ToBlob(data.base64, data.contentType || "image/png")
      return blob.size >= 32 ? cacheProxyBlob(remoteUrl, blob) : null
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350))
        continue
      }
      return null
    } finally {
      window.clearTimeout(timer)
    }
  }
  return null
}

/**
 * 直拉远程/同源 URL。
 * 注意：blob:/data: 不要走 window.fetch —— 预览页的 patchedFetch 会把失败 blob 记成 runtime error，
 * 且部分环境下 blob fetch 会被拦截。blob/data 用 XHR 或 Image+canvas。
 */
async function fetchDirect(url: string, timeoutMs = 15000): Promise<Blob | null> {
  if (!url) return null

  // blob: / data: —— 优先 XHR（不经过 patchedFetch）
  if (url.startsWith("blob:") || url.startsWith("data:")) {
    const viaXhr = await new Promise<Blob | null>((resolve) => {
      try {
        const xhr = new XMLHttpRequest()
        xhr.open("GET", url, true)
        xhr.responseType = "blob"
        xhr.timeout = timeoutMs
        xhr.onload = () => {
          const blob = xhr.response as Blob | null
          resolve(blob && blob.size >= 32 ? blob : null)
        }
        xhr.onerror = () => resolve(null)
        xhr.ontimeout = () => resolve(null)
        xhr.send()
      } catch {
        resolve(null)
      }
    })
    if (viaXhr) return viaXhr

    // 再试 Image + canvas（blob 仍有效但 XHR 异常时）
    const viaImg = await blobFromUrlViaImage(url)
    if (viaImg) return viaImg
    return null
  }

  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      signal: ctrl.signal,
    })
    if (!res.ok) return null
    const blob = await res.blob()
    return blob && blob.size >= 32 ? blob : null
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

/** 用 Image 解码 URL 再导出（避开 fetch；适合 blob:/同源图） */
async function blobFromUrlViaImage(url: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const img = new Image()
      // data/blob 不需要 crossOrigin；http(s) 才试
      if (/^https?:\/\//i.test(url)) img.crossOrigin = "anonymous"
      const done = (blob: Blob | null) => resolve(blob && blob.size >= 32 ? blob : null)
      img.onload = () => {
        try {
          if (!img.naturalWidth || !img.naturalHeight) {
            done(null)
            return
          }
          const canvas = document.createElement("canvas")
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          const ctx = canvas.getContext("2d")
          if (!ctx) {
            done(null)
            return
          }
          ctx.drawImage(img, 0, 0)
          canvas.toBlob((b) => done(b), "image/png")
        } catch {
          done(null)
        }
      }
      img.onerror = () => done(null)
      img.src = url
    } catch {
      resolve(null)
    }
  })
}

/** 从已显示的 <img> 导出（同源/blob 才可用；跨域会 tainted） */
async function blobFromImageElement(img: HTMLImageElement): Promise<Blob | null> {
  try {
    if (!img.naturalWidth || !img.naturalHeight) return null
    const canvas = document.createElement("canvas")
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    ctx.drawImage(img, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/png")
    })
    return blob && blob.size >= 32 ? blob : null
  } catch {
    return null
  }
}

export type DownloadImageOpts = {
  /** 页面上已显示的 img，可优先从中导出 */
  imgEl?: HTMLImageElement | null
  /** 强制输出格式；不传时保留源图格式 */
  format?: ImageFormat
  /** ask=弹系统另存为；direct=直接下载到浏览器默认文件夹 */
  saveMode?: "ask" | "direct"
}

export async function downloadImage(
  url: string,
  filename = "image.png",
  opts?: DownloadImageOpts,
): Promise<void> {
  if (!url) throw new Error("没有可下载的图片")

  const format = opts?.format
  const baseName = format ? filename.replace(/\.[a-z0-9]{2,5}$/i, "") : filename
  const safeName = format ? `${baseName}.${format}` : filename.includes(".") ? filename : `${filename}.png`
  const direct = opts?.saveMode === "direct"

  // —— 关键：在用户点击的同步延续里，先弹出系统保存框（若支持）——
  // 这样后面无论 fetch 多慢，都还能写入，不会被浏览器当“无手势下载”拦掉。
  // 选择「直接下载」时跳过 picker，交给浏览器默认下载目录。
  let saveHandle: any | null = null
  if (!direct) {
    try {
      saveHandle = await openSavePickerHandle(safeName, format)
    } catch (e) {
      // 用户取消
      if (e instanceof Error && e.message.includes("取消")) throw e
      saveHandle = null
    }
  }

  const finish = async (blob: Blob) => {
    const converted = format ? await convertBlobToImageFormat(blob, format) : blob
    const finalName = format ? safeName : guessExt(converted, safeName)
    if (saveHandle) {
      await writeToHandle(saveHandle, converted)
      return
    }
    if (!direct) {
      // 再试一次 picker（部分环境第一次失败）
      const ok = await writeWithSavePicker(converted, finalName, format)
      if (ok) return
    }
    triggerBlobDownload(converted, finalName)
  }

  // 1) 已显示的 img
  if (opts?.imgEl) {
    const fromImg = await blobFromImageElement(opts.imgEl)
    if (fromImg) {
      await finish(fromImg)
      return
    }
  }

  // 2) blob / data
  if (url.startsWith("blob:") || url.startsWith("data:")) {
    const blob = await fetchDirect(url)
    if (!blob) throw new Error("本地图片读取失败，请重新生成后再下载")
    await finish(blob)
    return
  }

  // 3) 同源
  if (url.startsWith("/") || url.includes(window.location.host)) {
    const blob = await fetchDirect(url)
    if (blob) {
      await finish(blob)
      return
    }
  }

  // 4) 远端：代理
  if (/^https?:\/\//i.test(url)) {
    const proxied = await fetchViaProxy(url)
    if (proxied) {
      await finish(proxied)
      return
    }
    const direct = await fetchDirect(url)
    if (direct) {
      await finish(direct)
      return
    }
  }

  // 5) 兜底：若已有 saveHandle 却拿不到 blob，关掉意义不大，直接打开原图
  try {
    window.open(url, "_blank", "noopener,noreferrer")
  } catch {
    /* ignore */
  }
  throw new Error("自动下载失败，已打开原图，请右键图片另存为")
}

export async function downloadImages(
  items: { url: string; filename: string }[],
  gapMs = 450,
): Promise<{ ok: number; successIndexes: number[] }> {
  let ok = 0
  const successIndexes: number[] = []
  let lastErr: unknown = null
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    try {
      // 批量时不抢 picker（每次弹框体验差），走 blob 下载
      await downloadImage(it.url, it.filename)
      ok++
      successIndexes.push(i)
    } catch (e) {
      lastErr = e
      console.warn("download failed", it.url, e)
    }
    if (i < items.length - 1) {
      await new Promise((r) => setTimeout(r, gapMs))
    }
  }
  if (ok === 0 && lastErr) {
    throw lastErr instanceof Error ? lastErr : new Error("下载失败")
  }
  return { ok, successIndexes }
}

/**
 * 把结果图 URL 物化成 File，供「送至其它工具」。
 * 顺序：已显示 img → data/blob(XHR/canvas) → 本机 Comfy → 同源 → 代理 → 直拉。
 * blob: 绝不走 patched fetch，避免预览页刷 Failed to fetch。
 */
export async function materializeImageFile(
  url: string,
  filename = "result.png",
  opts?: { imgEl?: HTMLImageElement | null },
): Promise<File | null> {
  if (!url) return null
  const base = filename.replace(/\.[a-z0-9]+$/i, "") || "result"
  const toFile = (blob: Blob) =>
    new File([blob], guessExt(blob, base), { type: blob.type || "image/png" })

  // 1) 页面上正在显示的那张
  if (opts?.imgEl) {
    const fromImg = await blobFromImageElement(opts.imgEl)
    if (fromImg) return toFile(fromImg)
  }

  // 2) data: 最稳
  if (url.startsWith("data:")) {
    const blob = await fetchDirect(url)
    if (blob) return toFile(blob)
  }

  // 3) blob: XHR → Image+canvas（不走 fetch）
  if (url.startsWith("blob:")) {
    const blob = await fetchDirect(url)
    if (blob) return toFile(blob)
    // 再扫一遍页面上 src 匹配的 img
    try {
      const nodes = Array.from(document.images || [])
      for (const img of nodes) {
        if (img?.src === url) {
          const b = await blobFromImageElement(img)
          if (b) return toFile(b)
        }
      }
    } catch { /* ignore */ }
  }

  // 4) 本机 Comfy
  if (isLocalComfyView(url)) {
    const blob = await fetchDirect(url)
    if (blob) return toFile(blob)
    const viaImg = await blobFromUrlViaImage(url)
    if (viaImg) return toFile(viaImg)
  }

  // 5) 同源路径
  if (url.startsWith("/") || (typeof window !== "undefined" && url.includes(window.location.host))) {
    const blob = await fetchDirect(url)
    if (blob) return toFile(blob)
  }

  // 6) 远程 https
  if (/^https?:\/\//i.test(url)) {
    if (!isLocalComfyView(url)) {
      const proxied = await fetchViaProxy(url)
      if (proxied) return toFile(proxied)
    }
    const direct = await fetchDirect(url)
    if (direct) return toFile(direct)
    const viaImg = await blobFromUrlViaImage(url)
    if (viaImg) return toFile(viaImg)
  }

  return null
}

/**
 * 复制图片到系统剪贴板（PNG），便于粘贴到 AI 聊天 / 微信 / 设计软件。
 * 优先 ClipboardItem + image/png；不支持时降级为复制图片链接。
 */
export async function copyImageToClipboard(
  url: string,
  opts?: { imgEl?: HTMLImageElement | null },
): Promise<"image" | "link"> {
  if (!url) throw new Error("没有可复制的图片")

  const file =
    (await materializeImageFile(url, "copy.png", { imgEl: opts?.imgEl })) || null
  let blob: Blob | null = file

  // 统一转成 PNG，兼容性最好（部分环境拒绝 jpeg ClipboardItem）
  if (blob && blob.type && blob.type !== "image/png") {
    try {
      const bmp = await createImageBitmap(blob)
      const canvas = document.createElement("canvas")
      canvas.width = bmp.width
      canvas.height = bmp.height
      const ctx = canvas.getContext("2d")
      if (ctx) {
        ctx.drawImage(bmp, 0, 0)
        const png = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), "image/png"),
        )
        if (png) blob = png
      }
      try {
        bmp.close()
      } catch {
        /* ignore */
      }
    } catch {
      /* 保持原 blob */
    }
  }

  if (blob && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      const item = new ClipboardItem({
        [blob.type || "image/png"]: blob,
      })
      await navigator.clipboard.write([item])
      return "image"
    } catch {
      // 再试强制 png type
      try {
        const pngBlob =
          blob.type === "image/png"
            ? blob
            : new Blob([await blob.arrayBuffer()], { type: "image/png" })
        await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })])
        return "image"
      } catch {
        /* fall through */
      }
    }
  }

  // 降级：复制可访问链接（data/blob 无意义，跳过）
  if (/^https?:\/\//i.test(url) && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(url)
    return "link"
  }

  throw new Error("当前浏览器不支持复制图片，请改用下载")
}

function isLocalComfyView(url: string): boolean {
  if (!url) return false
  try {
    const u = new URL(url, typeof window !== "undefined" ? window.location.href : "http://127.0.0.1")
    const host = u.hostname
    if (!(host === "127.0.0.1" || host === "localhost" || host === "0.0.0.0")) return false
    return u.pathname === "/view" || u.pathname.endsWith("/view")
  } catch {
    return false
  }
}
