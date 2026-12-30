// 本地图片存储治理：
//  - AI 成片（kind=generated）永远保留原图，不自动删除/压缩
//  - 任务参考图（job-input / 带 ref 标签）超过 N 天后自动压成缩略图，仍可回填预览
//  - 素材库（kind=asset）由用户手动管理
import {
  ASSETS_CHANGED_EVENT,
  INPUT_REF_TAG,
  deleteAssets,
  listAssets,
  saveAsset,
  type AssetRecord,
} from "./assetStore"

/** 参考图已被压成缩略图的标记 tag */
export const REF_THUMB_TAG = "ref-thumb"

const POLICY_KEY = "workbench_storage_policy_v1"
const LAST_RUN_KEY = "workbench_storage_housekeeping_at_v1"
export const STORAGE_POLICY_EVENT = "workbench-storage-policy-changed"

/** 参考图缩略图长边上限 */
export const REF_THUMB_MAX_EDGE = 512
const REF_THUMB_QUALITY = 0.82
/** 体积已经很小（≤150KB）的参考图直接标记为轻量，不再重复解码 */
const ALREADY_LIGHT_BYTES = 150 * 1024
/** 自动整理最短间隔：6 小时 */
const AUTO_RUN_INTERVAL_MS = 6 * 60 * 60 * 1000

export interface StoragePolicy {
  /** 是否自动把超过天数的参考图压成缩略图 */
  autoThumbEnabled: boolean
  /** 参考图保留原图的天数，默认 30 天 */
  autoThumbDays: number
}

export const DEFAULT_STORAGE_POLICY: StoragePolicy = {
  autoThumbEnabled: true,
  autoThumbDays: 30,
}

export const STORAGE_DAY_OPTIONS = [7, 30, 60, 90] as const

export function readStoragePolicy(): StoragePolicy {
  try {
    const raw = localStorage.getItem(POLICY_KEY)
    if (!raw) return { ...DEFAULT_STORAGE_POLICY }
    const parsed = JSON.parse(raw) as Partial<StoragePolicy>
    const days = Number(parsed.autoThumbDays)
    return {
      autoThumbEnabled: parsed.autoThumbEnabled !== false,
      autoThumbDays: Number.isFinite(days) && days >= 1 ? Math.round(days) : DEFAULT_STORAGE_POLICY.autoThumbDays,
    }
  } catch {
    return { ...DEFAULT_STORAGE_POLICY }
  }
}

export function writeStoragePolicy(patch: Partial<StoragePolicy>): StoragePolicy {
  const next: StoragePolicy = { ...readStoragePolicy(), ...patch }
  if (!Number.isFinite(next.autoThumbDays) || next.autoThumbDays < 1) {
    next.autoThumbDays = DEFAULT_STORAGE_POLICY.autoThumbDays
  }
  next.autoThumbDays = Math.round(next.autoThumbDays)
  next.autoThumbEnabled = Boolean(next.autoThumbEnabled)
  try {
    localStorage.setItem(POLICY_KEY, JSON.stringify(next))
  } catch { /* ignore */ }
  try {
    window.dispatchEvent(new Event(STORAGE_POLICY_EVENT))
  } catch { /* ignore */ }
  return next
}

/** 是否任务参考图记录（含旧版 kind=asset 的参考图） */
export function isRefAsset(a: AssetRecord | null | undefined): boolean {
  if (!a) return false
  if (a.kind === "generated") return false
  if (a.kind === "job-input") return true
  return Boolean(a.tags?.includes(INPUT_REF_TAG))
}

export function isRefThumb(a: AssetRecord | null | undefined): boolean {
  if (!a) return false
  return Boolean(a.tags?.includes(REF_THUMB_TAG) || a.scalars?.refThumb === "1")
}

export interface AssetStorageStats {
  totalCount: number
  totalBytes: number
  generatedCount: number
  generatedBytes: number
  refCount: number
  refBytes: number
  refThumbCount: number
  /** 超过天数、仍是原图的参考图（待整理） */
  refOldOriginalCount: number
  refOldOriginalBytes: number
  libraryCount: number
  libraryBytes: number
}

export function summarizeAssetStorage(assets: AssetRecord[], days = DEFAULT_STORAGE_POLICY.autoThumbDays): AssetStorageStats {
  const cutoff = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000
  const stats: AssetStorageStats = {
    totalCount: 0,
    totalBytes: 0,
    generatedCount: 0,
    generatedBytes: 0,
    refCount: 0,
    refBytes: 0,
    refThumbCount: 0,
    refOldOriginalCount: 0,
    refOldOriginalBytes: 0,
    libraryCount: 0,
    libraryBytes: 0,
  }
  for (const a of assets) {
    const bytes = Number(a.blob?.size) || 0
    stats.totalCount += 1
    stats.totalBytes += bytes
    if (isRefAsset(a)) {
      stats.refCount += 1
      stats.refBytes += bytes
      if (isRefThumb(a)) {
        stats.refThumbCount += 1
      } else if (Number(a.createdAt) || 0) {
        if (Number(a.createdAt) < cutoff) {
          stats.refOldOriginalCount += 1
          stats.refOldOriginalBytes += bytes
        }
      }
      continue
    }
    if (a.kind === "generated") {
      stats.generatedCount += 1
      stats.generatedBytes += bytes
      continue
    }
    if (a.kind === "asset") {
      stats.libraryCount += 1
      stats.libraryBytes += bytes
    }
  }
  return stats
}

export async function getAssetStorageStats(days = readStoragePolicy().autoThumbDays): Promise<AssetStorageStats> {
  const all = await listAssets()
  return summarizeAssetStorage(all, days)
}

/** 把一张图片等比缩小并转为 JPEG Blob（透明底铺白），失败返回 null */
export async function makeStorageThumbBlob(
  blob: Blob,
  maxEdge = REF_THUMB_MAX_EDGE,
  quality = REF_THUMB_QUALITY,
): Promise<Blob | null> {
  if (!blob || blob.size <= 0) return null
  let bitmap: ImageBitmap | null = null
  let objectUrl: string | null = null
  try {
    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(blob)
      } catch {
        bitmap = null
      }
    }
    let sourceW = 1
    let sourceH = 1
    let draw: CanvasImageSource
    if (bitmap) {
      sourceW = bitmap.width || 1
      sourceH = bitmap.height || 1
      draw = bitmap
    } else {
      objectUrl = URL.createObjectURL(blob)
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error("decode failed"))
        el.src = objectUrl!
      })
      sourceW = img.naturalWidth || img.width || 1
      sourceH = img.naturalHeight || img.height || 1
      draw = img
    }
    const scale = Math.min(1, maxEdge / Math.max(sourceW, sourceH))
    const w = Math.max(1, Math.round(sourceW * scale))
    const h = Math.max(1, Math.round(sourceH * scale))
    const canvas = document.createElement("canvas")
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(draw, 0, 0, w, h)
    const out = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/jpeg", quality)
    })
    return out && out.size > 0 ? out : null
  } catch {
    return null
  } finally {
    if (bitmap) {
      try { bitmap.close() } catch { /* ignore */ }
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
}

export interface ShrinkResult {
  processed: number
  savedBytes: number
  skipped: number
}

/**
 * 把超过 days 天的任务参考图压成缩略图。
 * 成片、素材库不受影响；压过的记录加 ref-thumb 标记，下次不再重复处理。
 */
export async function shrinkOldReferenceImages(days = readStoragePolicy().autoThumbDays): Promise<ShrinkResult> {
  const keepDays = Math.max(1, Math.round(Number(days) || DEFAULT_STORAGE_POLICY.autoThumbDays))
  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000
  const all = await listAssets()
  const targets = all.filter(
    (a) => isRefAsset(a) && !isRefThumb(a) && a.blob && a.blob.size > 0 && Number(a.createdAt || 0) < cutoff,
  )
  let processed = 0
  let skipped = 0
  let savedBytes = 0
  for (const a of targets) {
    const oldBlob = a.blob
    const baseTags = Array.from(new Set([...(a.tags || []), REF_THUMB_TAG]))
    const nextScalars = { ...(a.scalars || {}), refThumb: "1" }
    if (oldBlob.size <= ALREADY_LIGHT_BYTES) {
      await saveAsset({ ...a, tags: baseTags, scalars: nextScalars })
      processed += 1
      continue
    }
    const thumb = await makeStorageThumbBlob(oldBlob)
    if (!thumb || thumb.size >= oldBlob.size) {
      // 解码失败或压不小：保留原图，下次再试
      skipped += 1
      continue
    }
    await saveAsset({ ...a, blob: thumb, tags: baseTags, scalars: nextScalars })
    savedBytes += oldBlob.size - thumb.size
    processed += 1
  }
  if (processed) {
    try { window.dispatchEvent(new Event(ASSETS_CHANGED_EVENT)) } catch { /* ignore */ }
  }
  return { processed, savedBytes, skipped }
}

/** 清空全部任务参考图（只影响旧任务「重新编辑」回填；成片与素材库保留） */
export async function clearReferenceImageCache(): Promise<{ count: number; bytes: number }> {
  const all = await listAssets()
  const targets = all.filter(isRefAsset)
  const bytes = targets.reduce((sum, a) => sum + (Number(a.blob?.size) || 0), 0)
  if (targets.length) await deleteAssets(targets.map((a) => a.id))
  return { count: targets.length, bytes }
}

/**
 * 启动后按需自动整理：默认开关开启时，每 6 小时最多扫描一次，
 * 把超过保留天数的参考图压成缩略图。
 */
export async function runAssetHousekeepingIfDue(force = false): Promise<ShrinkResult | null> {
  const policy = readStoragePolicy()
  if (!policy.autoThumbEnabled) return null
  const now = Date.now()
  if (!force) {
    try {
      const last = Number(localStorage.getItem(LAST_RUN_KEY) || 0)
      if (Number.isFinite(last) && now - last < AUTO_RUN_INTERVAL_MS) return null
    } catch { /* ignore */ }
  }
  try {
    localStorage.setItem(LAST_RUN_KEY, String(now))
  } catch { /* ignore */ }
  try {
    return await shrinkOldReferenceImages(policy.autoThumbDays)
  } catch {
    return null
  }
}
