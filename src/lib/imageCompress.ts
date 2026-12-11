/**
 * 上传/提交给 AIGC 前的图片收敛。
 *
 * 上游常见硬限制（报错原文）：
 * - 长边 ≤ 8192 px
 * - 总像素 ≤ 40_000_000
 * - 单张参考图文件 ≤ 20 MB
 *
 * 策略：只在超限时处理；优先降 JPEG 质量，不够再等比缩小；尽量保清晰度。
 */

export const RH_IMAGE_MAX_LONG_SIDE = 8192
export const RH_IMAGE_MAX_PIXELS = 40_000_000
/** 单张参考图体积上限（接口原文 20MB） */
export const RH_IMAGE_MAX_BYTES = 20 * 1024 * 1024

/** 略留余量，避免边界取整仍被拒 */
const SAFE_LONG_SIDE = 8190
const SAFE_MAX_PIXELS = 39_900_000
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

function computeScale(
  width: number,
  height: number,
  maxLongSide: number,
  maxPixels: number,
  targetMaxEdge?: number,
): number {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  const long = Math.max(w, h)
  const pixels = w * h
  let scale = 1
  const edgeCap = Math.min(maxLongSide, targetMaxEdge && targetMaxEdge > 0 ? targetMaxEdge : maxLongSide)
  if (long > edgeCap) scale = Math.min(scale, edgeCap / long)
  if (pixels * scale * scale > maxPixels) {
    scale = Math.min(scale, Math.sqrt(maxPixels / pixels))
  }
  if (scale >= 0.999) return 1
  return scale
}

function clampDims(
  width: number,
  height: number,
  maxLongSide: number,
  maxPixels: number,
  targetMaxEdge?: number,
): { w: number; h: number } {
  const scale = computeScale(width, height, maxLongSide, maxPixels, targetMaxEdge)
  let finalW = Math.max(1, Math.floor(width * scale))
  let finalH = Math.max(1, Math.floor(height * scale))
  const long = Math.max(finalW, finalH)
  const edgeCap = Math.min(maxLongSide, targetMaxEdge && targetMaxEdge > 0 ? targetMaxEdge : maxLongSide)
  if (long > edgeCap) {
    const s2 = edgeCap / long
    finalW = Math.max(1, Math.floor(finalW * s2))
    finalH = Math.max(1, Math.floor(finalH * s2))
  }
  if (finalW * finalH > maxPixels) {
    const s3 = Math.sqrt(maxPixels / (finalW * finalH))
    finalW = Math.max(1, Math.floor(finalW * s3))
    finalH = Math.max(1, Math.floor(finalH * s3))
  }
  return { w: finalW, h: finalH }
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
    const scale = computeScale(width, height, maxLongSide, maxPixels, targetMaxEdge)
    const dimsOk = scale >= 1

    // 分辨率 + 体积都合规且不强制：原图直传
    if (!force && dimsOk && sizeOk) {
      return srcFile
    }

    let { w: finalW, h: finalH } = clampDims(width, height, maxLongSide, maxPixels, targetMaxEdge)
    const preserveTransparency = sourceHasTransparency(bitmap, width, height)
    const outName = `${baseName(srcFile.name || nameHint)}.${preserveTransparency ? "png" : "jpg"}`

    // 多轮：先当前尺寸压质量；仍超体积再缩边长
    const edgeFloors = [
      null as number | null, // 先用分辨率合规尺寸
      6144,
      5120,
      4096,
      3072,
      2560,
      2048,
      1600,
    ]

    let bestFile: File | null = null

    for (const edge of edgeFloors) {
      let w = finalW
      let h = finalH
      if (typeof edge === "number") {
        const long = Math.max(w, h)
        if (long > edge) {
          const s = edge / long
          w = Math.max(1, Math.floor(w * s))
          h = Math.max(1, Math.floor(h * s))
        }
      }

      const encoded = await encodeUnderBytes(bitmap, w, h, quality, maxBytes, preserveTransparency)
      if (!encoded) continue
      const candidate = new File([encoded.blob], outName, { type: preserveTransparency ? "image/png" : "image/jpeg" })
      if (!bestFile || candidate.size < bestFile.size) bestFile = candidate
      if (candidate.size <= maxBytes) {
        // 非强制且只是体积问题：若结果不小于原图且原图已合规尺寸——仍用压缩结果（体积必须过线）
        return candidate
      }
    }

    // 尽力了仍超：返回最小的那份（总比原图 30MB+ 更接近上限）
    if (bestFile) return bestFile
    return srcFile
  } catch {
    return srcFile
  } finally {
    decoded?.close()
  }
}

/**
 * 网关/体积失败时的分级压缩：在仍遵守 8192/40M/20MB 的前提下逐步缩小边长。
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
    /resolution is too large|8192|40\s*million|40 million|总像素|长边\s*8192|compress the image/i.test(t) ||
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
    reasons.push(`总像素约 ${(pixels / 1_000_000).toFixed(1)} 百万，上限 4000 万`)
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
