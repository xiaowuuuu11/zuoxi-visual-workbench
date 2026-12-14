/**
 * 上传/提交给 AIGC 前的图片收敛。
 *
 * 上游硬限制（报错原文）：
 * - 总像素 ≤ 36_000_000（"The input image exceeds the maximum allowed pixels (36,000,000)"）
 * - 长边 ≤ 8192 px
 * - 单张参考图文件 ≤ 20 MB
 *
 * 策略：只在超限时处理；先等比压到「上限内最大的合法分辨率」，再优先降 JPEG 质量控制体积，
 * 质量到底仍超才缩边长（二分逼近刚好够的尺寸），避免比必要更小、也避免原图直传被拒。
 */

export const RH_IMAGE_MAX_LONG_SIDE = 8192
export const RH_IMAGE_MAX_PIXELS = 36_000_000
/** 单张参考图体积上限（接口原文 20MB） */
export const RH_IMAGE_MAX_BYTES = 20 * 1024 * 1024

/** 略留余量，避免边界取整仍被拒 */
const SAFE_LONG_SIDE = 8190
const SAFE_MAX_PIXELS = 36_000_000
const SAFE_MAX_BYTES = 19 * 1024 * 1024

export type EnsureImageLimitsOptions = {
  /** 长边上限，默认 8190 */
  maxLongSide?: number
  /** 总像素上限，默认 ~3990 万 */
  maxPixels?: number
  /** 单文件体积上限（字节），默认 ~19MB */
  maxBytes?: number
  /** JPEG 起始质量 0–1，默认 0.93 */
  quality?: number
  /** 强制重编码（即使未超限） */
  force?: boolean
  /** 输出文件名提示 */
  nameHint?: string
  /**
   * 额外目标边长（用于网关失败后的降级重试）。
   * 会与 maxLongSide / maxPixels 取更严者。
   */
  targetMaxEdge?: number
}

function baseName(name: string, fallback = "image"): string {
  const n = (name || fallback).trim() || fallback
  return n.replace(/\.[^.]+$/, "") || fallback
}

function isImageLike(file: File | Blob): boolean {
  const t = String(file.type || "").toLowerCase()
  if (!t) return true
  return t.startsWith("image/")
}

async function decodeToBitmap(
  file: File | Blob,
): Promise<{ bitmap: ImageBitmap | HTMLImageElement; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file)
      return {
        bitmap,
        width: bitmap.width || 1,
        height: bitmap.height || 1,
        close: () => {
          try {
            bitmap.close()
          } catch {
            /* ignore */
          }
        },
      }
    } catch {
      /* fall through */
    }
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error("图片读取失败"))
      el.src = objectUrl
    })
    return {
      bitmap: img,
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
      close: () => {
        URL.revokeObjectURL(objectUrl)
      },
    }
  } catch (e) {
    URL.revokeObjectURL(objectUrl)
    throw e
  }
}

function clampDims(
  width: number,
  height: number,
  maxLongSide: number,
  maxPixels: number,
  targetMaxEdge?: number,
): { w: number; h: number } {
  const w0 = Math.max(1, width)
  const h0 = Math.max(1, height)
  const edgeCap = Math.min(maxLongSide, targetMaxEdge && targetMaxEdge > 0 ? targetMaxEdge : maxLongSide)
  const long = Math.max(w0, h0)
  const ratioW = w0 / long
  const ratioH = h0 / long

  // 按长边为基准等比取整，返回该边长下的像素数
  const at = (edge: number) => {
    const w = Math.max(1, Math.round(ratioW * edge))
    const h = Math.max(1, Math.round(ratioH * edge))
    return { w, h, pixels: w * h, ok: w * h <= maxPixels && Math.max(w, h) <= edgeCap }
  }

  // 原图本身合规（长边与总像素都不超）
  if (long <= edgeCap && w0 * h0 <= maxPixels) return { w: w0, h: h0 }

  // 二分找「上限内最大的等比尺寸」：像素随边长单调增，取不越界的最大值
  const top = Math.min(long, edgeCap)
  let lo = 1
  let hi = top
  let best = { w: 1, h: 1, pixels: 1 }
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const r = at(mid)
    if (r.ok) {
      if (r.pixels > best.pixels) best = { w: r.w, h: r.h, pixels: r.pixels }
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  // 取整会让像素数有 ±1px 的抖动，二分会停在略小的位置：在收敛点附近再扫几档补回
  const from = Math.max(1, hi - 8)
  const to = Math.min(top, hi + 8)
  for (let edge = from; edge <= to; edge++) {
    const r = at(edge)
    if (r.ok && r.pixels > best.pixels) best = { w: r.w, h: r.h, pixels: r.pixels }
  }
  return { w: best.w, h: best.h }
}

function drawToCanvas(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, width)
  canvas.height = Math.max(1, height)
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** 只取缩略图检测 alpha，避免超大图片读取整张像素导致页面卡顿。 */
function sourceHasTransparency(source: CanvasImageSource, width: number, height: number): boolean {
  const maxEdge = 512
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  const canvas = drawToCanvas(source, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
  const ctx = canvas?.getContext("2d")
  if (!canvas || !ctx) return false
  try {
    const alpha = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    for (let i = 3; i < alpha.length; i += 4) {
      if (alpha[i] < 255) return true
    }
  } catch {
    // 跨域 canvas 无法读像素时，后续仍按图片原格式处理。
  }
  return false
}

async function canvasToBlob(canvas: HTMLCanvasElement, type: "image/jpeg" | "image/png", quality?: number): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => canvas.toBlob((blob) => resolve(blob), type, quality))
}

/**
 * 透明图始终编码为 PNG，绝不能转 JPEG，否则透明底会被烘焙成实色。
 * 不透明图仍优先 JPEG，以控制文件体积。
 */
async function encodeUnderBytes(
  source: CanvasImageSource,
  width: number,
  height: number,
  startQuality: number,
  maxBytes: number,
  preserveTransparency: boolean,
): Promise<{ blob: Blob; quality: number } | null> {
  const canvas = drawToCanvas(source, width, height)
  if (!canvas) return null
  if (preserveTransparency) {
    const blob = await canvasToBlob(canvas, "image/png")
    return blob ? { blob, quality: 1 } : null
  }

  let q = Math.min(0.97, Math.max(0.72, startQuality))
  let best = await canvasToBlob(canvas, "image/jpeg", q)
  if (!best) return null
  let bestQ = q
  if (best.size <= maxBytes) return { blob: best, quality: bestQ }

  const steps = [0.9, 0.86, 0.82, 0.78, 0.74, 0.7, 0.66, 0.62, 0.58, 0.54]
  for (const nextQ of steps) {
    if (nextQ >= q) continue
    const blob = await canvasToBlob(canvas, "image/jpeg", nextQ)
    if (!blob) continue
    best = blob
    bestQ = nextQ
    if (blob.size <= maxBytes) return { blob, quality: nextQ }
  }
  return { blob: best, quality: bestQ }
}

type EncodedFit = { blob: Blob; quality: number; w: number; h: number }

/**
 * 在体积上限内保留最大分辨率：
 * 1) 先按目标尺寸降 JPEG 质量；压到下限仍超，才缩边长；
 * 2) 缩边用二分逼近「刚好不超体积」的最大尺寸，而不是固定阶梯，
 *    避免 6000px 的图被一口气压到 2048px。
 */
async function encodeLargestFit(
  source: CanvasImageSource,
  baseW: number,
  baseH: number,
  startQuality: number,
  maxBytes: number,
  preserveTransparency: boolean,
): Promise<EncodedFit | null> {
  const direct = await encodeUnderBytes(source, baseW, baseH, startQuality, maxBytes, preserveTransparency)
  if (!direct) return null
  if (direct.blob.size <= maxBytes) {
    return { blob: direct.blob, quality: direct.quality, w: baseW, h: baseH }
  }

  // 体积仍超：二分最大边长。透明 PNG 无法降质量，也用同一条路径。
  const longBase = Math.max(baseW, baseH)
  const ratioW = baseW / longBase
  const ratioH = baseH / longBase
  const encodeAt = async (edge: number): Promise<EncodedFit | null> => {
    const w = Math.max(1, Math.round(ratioW * edge))
    const h = Math.max(1, Math.round(ratioH * edge))
    const canvas = drawToCanvas(source, w, h)
    if (!canvas) return null
    const q = preserveTransparency ? undefined : Math.min(0.9, Math.max(0.72, startQuality))
    const blob = await canvasToBlob(canvas, preserveTransparency ? "image/png" : "image/jpeg", q)
    if (!blob) return null
    return { blob, quality: preserveTransparency ? 1 : q ?? 0.9, w, h }
  }

  let lo = Math.min(512, longBase)
  let hi = longBase
  let best: EncodedFit | null = null
  // 7 轮内把区间收到 1% 以内，编码次数可控（每次只编一次，不跑质量阶梯）
  for (let i = 0; i < 7 && hi - lo > Math.max(16, longBase * 0.01); i++) {
    const mid = Math.round((lo + hi) / 2)
    const enc = await encodeAt(mid)
    if (!enc) break
    if (enc.blob.size <= maxBytes) {
      best = enc
      lo = mid
    } else {
      hi = mid
    }
  }
  if (best) return best

  // 最小尺寸仍超：返回最小那份，尽力贴近上限
  const fallback = await encodeAt(lo)
  if (fallback) return fallback
  return { blob: direct.blob, quality: direct.quality, w: baseW, h: baseH }
}

/**
 * 保证图片不超过上游分辨率 + 体积限制；未超限则原样返回（除非 force）。
 * 失败时返回原 File，不阻断上传（由上游再报错）。
 */
export async function ensureImageWithinApiLimits(
  file: File | Blob,
  opts?: EnsureImageLimitsOptions,
): Promise<File> {
  const nameHint = opts?.nameHint || (file instanceof File ? file.name : "image.jpg")
  const srcFile =
    file instanceof File ? file : new File([file], nameHint, { type: file.type || "image/jpeg" })

  if (!isImageLike(srcFile)) return srcFile

  const maxLongSide = opts?.maxLongSide ?? SAFE_LONG_SIDE
  const maxPixels = opts?.maxPixels ?? SAFE_MAX_PIXELS
  const maxBytes = opts?.maxBytes ?? SAFE_MAX_BYTES
  const quality = opts?.quality ?? 0.93
  const force = Boolean(opts?.force)
  const targetMaxEdge = opts?.targetMaxEdge

  const sizeOk = srcFile.size > 0 && srcFile.size <= maxBytes

  let decoded: Awaited<ReturnType<typeof decodeToBitmap>> | null = null
  try {
    decoded = await decodeToBitmap(srcFile)
    const { bitmap, width, height } = decoded
    const dims = clampDims(width, height, maxLongSide, maxPixels, targetMaxEdge)
    const dimsOk = dims.w === width && dims.h === height

    // 分辨率 + 体积都合规且不强制：原图直传
    if (!force && dimsOk && sizeOk) {
      return srcFile
    }

    const { w: finalW, h: finalH } = dims
    const preserveTransparency = sourceHasTransparency(bitmap, width, height)
    const outName = `${baseName(srcFile.name || nameHint)}.${preserveTransparency ? "png" : "jpg"}`

    const fit = await encodeLargestFit(bitmap, finalW, finalH, quality, maxBytes, preserveTransparency)
    if (!fit) return srcFile
    return new File([fit.blob], outName, {
      type: preserveTransparency ? "image/png" : "image/jpeg",
    })
  } catch {
    return srcFile
  } finally {
    decoded?.close()
  }
}

/**
 * 网关/体积失败时的分级压缩：在仍遵守 8192/3600 万/20MB 的前提下逐步缩小边长。
 * level 0 = 仅收敛到 API 上限；1+ = 更小边长。
 */
export async function compressImageForUploadLevel(
  file: File | Blob,
  level: number,
  nameHint = "image.jpg",
): Promise<File> {
  const edges = [undefined, 4096, 3072, 2560, 2048, 1600] as const
  const qualities = [0.93, 0.9, 0.88, 0.86, 0.84, 0.8] as const
  const idx = Math.max(0, Math.min(level, edges.length - 1))
  const targetMaxEdge = edges[idx]
  return ensureImageWithinApiLimits(file, {
    nameHint,
    quality: qualities[idx],
    // level 0 也可能因体积强制重编码；level>0 再强制缩边
    force: idx > 0,
    targetMaxEdge,
  })
}

/** 是否为「分辨率/体积超限」类上游错误文案 */
export function isImageLimitErrorText(text: string): boolean {
  const t = text || ""
  return (
    /resolution is too large|8192|40\s*million|40 million|36\s*million|36[\s,]*000[\s,]*000|36,?000,?000|3600\s*万|总像素|长边\s*8192|maximum allowed pixels|compress the image/i.test(t) ||
    /cannot exceed\s*20\s*MB|超过\s*20\s*MB|单张.*20\s*MB|file size.*20|20MB/i.test(t) ||
    /reference image.*too large|参考图.*(过大|太大|超限)/i.test(t)
  )
}

export type ImageLimitInspect = {
  ok: boolean
  width: number
  height: number
  bytes: number
  /** 超限原因（中文，给弹窗用） */
  reasons: string[]
  longSide: number
  pixels: number
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "-"
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 检查图片是否超过接口限制（不修改文件）。
 * 解码失败时：仅按体积判断；体积也未知则视为 ok（交给后续上传报错）。
 */
export async function inspectImageLimits(
  file: File | Blob,
  opts?: Pick<EnsureImageLimitsOptions, "maxLongSide" | "maxPixels" | "maxBytes">,
): Promise<ImageLimitInspect> {
  const maxLongSide = opts?.maxLongSide ?? SAFE_LONG_SIDE
  const maxPixels = opts?.maxPixels ?? SAFE_MAX_PIXELS
  const maxBytes = opts?.maxBytes ?? SAFE_MAX_BYTES
  const bytes = file.size || 0
  const reasons: string[] = []

  let width = 0
  let height = 0
  try {
    const decoded = await decodeToBitmap(file)
    try {
      width = decoded.width
      height = decoded.height
    } finally {
      decoded.close()
    }
  } catch {
    /* 只靠体积 */
  }

  const longSide = Math.max(width, height)
  const pixels = width > 0 && height > 0 ? width * height : 0

  if (bytes > maxBytes) {
    reasons.push(`文件 ${formatBytes(bytes)}，上限约 ${formatBytes(maxBytes)}`)
  }
  if (longSide > maxLongSide) {
    reasons.push(`长边 ${longSide}px，上限 ${maxLongSide}px`)
  }
  if (pixels > maxPixels) {
    reasons.push(
      `总像素约 ${(pixels / 1_000_000).toFixed(1)} 百万，上限 ${(maxPixels / 1_000_000).toFixed(0)} 百万`,
    )
  }

  return {
    ok: reasons.length === 0,
    width,
    height,
    bytes,
    reasons,
    longSide,
    pixels,
  }
}
