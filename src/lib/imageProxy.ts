import { getBasename } from "@/lib/pb"

/**
 * 判断是否为本机 ComfyUI /view 地址（用户浏览器可直连 127.0.0.1:8188）。
 */
export function isLocalComfyViewUrl(url: string): boolean {
  if (!url) return false
  try {
    const u = new URL(url, typeof window !== "undefined" ? window.location.href : "http://127.0.0.1")
    const host = u.hostname
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "0.0.0.0"
    if (!isLoopback) return false
    return u.pathname === "/view" || u.pathname.endsWith("/view")
  } catch {
    return false
  }
}

/**
 * 显示用地址：
 * - blob / data / 已是代理路径：原样
 * - 本机 Comfy /view：保持 http://127.0.0.1:8188/...（浏览器直连用户本机，img 可显示）
 * - 其它远程 https 图：原样（下载时再走后端代理）
 *
 * 注意：绝不能把本机 Comfy 改成远端 /__comfy_view——服务器碰不到用户电脑。
 */
export function proxiedImageUrl(url: string): string {
  if (!url) return url
  if (url.startsWith("data:") || url.startsWith("blob:")) return url
  // 已是代理路径：补上 app-preview basename，避免子路径部署 404
  if (url.startsWith("/__comfy_view")) {
    const base = getBasename()
    if (base && base !== "/" && !url.startsWith(base)) {
      return `${base.replace(/\/+$/, "")}${url}`
    }
    return url
  }
  // 本机 Comfy：显示层直连，不改写
  if (isLocalComfyViewUrl(url)) return url
  return url
}

/**
 * 仅在「同源 fetch」场景尝试把本机 /view 映射到开发代理。
 * 远端 VibeX 预览服务器上的代理访问不到用户 127.0.0.1，因此默认仍返回原 URL，
 * 让浏览器自己去拉本机图（loopback 混合内容通常允许）。
 */
export function comfyViewFetchUrl(url: string): string {
  if (!url) return url
  if (url.startsWith("/__comfy_view") || url.startsWith("data:") || url.startsWith("blob:")) {
    return proxiedImageUrl(url)
  }
  // 本地 vite dev（无 app-preview 前缀）时，可用 dev server 插件规避 CORS
  try {
    if (typeof window !== "undefined") {
      const path = window.location.pathname || ""
      const isVibexPreview = /^\/(?:app-preview|p)\/app-[0-9a-f]{32}/i.test(path)
      if (!isVibexPreview && isLocalComfyViewUrl(url)) {
        const u = new URL(url, window.location.href)
        const params = new URLSearchParams(u.search)
        params.set("_host", u.hostname === "0.0.0.0" ? "127.0.0.1" : u.hostname)
        params.set("_port", u.port || "8188")
        return `/__comfy_view?${params.toString()}`
      }
    }
  } catch {
    /* ignore */
  }
  return url
}
