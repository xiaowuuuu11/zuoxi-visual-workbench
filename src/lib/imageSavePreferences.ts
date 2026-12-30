import { useSyncExternalStore } from "react"

export type ImageSaveFormat = "png" | "jpg"
export type ImageSaveTarget = "local" | "history"
export type ImageSaveMode = "ask" | "direct"

export interface ImageSavePreferences {
  /** 下载图片的文件格式 */
  format: ImageSaveFormat
  /** 点击保存时的默认去向：本地下载 / 历史记录 */
  target: ImageSaveTarget
  /** target=local 时：每次询问保存位置 / 直接下载到浏览器默认文件夹 */
  mode: ImageSaveMode
}

export const IMAGE_SAVE_PREFERENCES_KEY = "image-save-preferences"
export const IMAGE_SAVE_CHANGED_EVENT = "workbench-image-save-changed"

const DEFAULT_PREFERENCES: ImageSavePreferences = {
  format: "png",
  target: "local",
  mode: "ask",
}

const listeners = new Set<() => void>()

function isFormat(v: unknown): v is ImageSaveFormat {
  return v === "png" || v === "jpg"
}

function isTarget(v: unknown): v is ImageSaveTarget {
  return v === "local" || v === "history"
}

function isMode(v: unknown): v is ImageSaveMode {
  return v === "ask" || v === "direct"
}

export function readImageSavePreferences(): ImageSavePreferences {
  if (typeof window === "undefined") return { ...DEFAULT_PREFERENCES }
  try {
    const raw = window.localStorage.getItem(IMAGE_SAVE_PREFERENCES_KEY)
    if (!raw) return { ...DEFAULT_PREFERENCES }
    const parsed = JSON.parse(raw) as Partial<ImageSavePreferences>
    return {
      format: isFormat(parsed?.format) ? parsed.format : DEFAULT_PREFERENCES.format,
      target: isTarget(parsed?.target) ? parsed.target : DEFAULT_PREFERENCES.target,
      mode: isMode(parsed?.mode) ? parsed.mode : DEFAULT_PREFERENCES.mode,
    }
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

export function writeImageSavePreferences(patch: Partial<ImageSavePreferences>): ImageSavePreferences {
  const next: ImageSavePreferences = {
    ...readImageSavePreferences(),
    ...patch,
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(IMAGE_SAVE_PREFERENCES_KEY, JSON.stringify(next))
    } catch {
      /* 隐私模式 / 存储满时忽略，本次会话仍用内存值 */
    }
    window.dispatchEvent(new CustomEvent(IMAGE_SAVE_CHANGED_EVENT, { detail: next }))
  }
  listeners.forEach((l) => l())
  return next
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (typeof window !== "undefined") {
    window.addEventListener(IMAGE_SAVE_CHANGED_EVENT, listener)
    window.addEventListener("storage", listener)
  }
  return () => {
    listeners.delete(listener)
    if (typeof window !== "undefined") {
      window.removeEventListener(IMAGE_SAVE_CHANGED_EVENT, listener)
      window.removeEventListener("storage", listener)
    }
  }
}

let snapshot: ImageSavePreferences | null = null
function getSnapshot(): ImageSavePreferences {
  const current = readImageSavePreferences()
  if (
    !snapshot ||
    snapshot.format !== current.format ||
    snapshot.target !== current.target ||
    snapshot.mode !== current.mode
  ) {
    snapshot = current
  }
  return snapshot
}

/** 组件里读取保存偏好；跨页面/跨标签改动会自动同步 */
export function useImageSavePreferences(): ImageSavePreferences {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** 把文件名统一成当前选择的扩展名（传入的名字可以带任意旧扩展名） */
export function withSaveExtension(filename: string, format: ImageSaveFormat): string {
  const base = String(filename || "image").replace(/\.[a-z0-9]{2,5}$/i, "") || "image"
  return `${base}.${format}`
}
