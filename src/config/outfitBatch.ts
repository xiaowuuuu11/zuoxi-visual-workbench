/**
 * 自由换衣：批量排产
 *
 * 规则（用户约定）：
 * - 参考图可上传多张，每张参考图 = 一个批量任务；
 * - 生成总张数 = 参考图张数 × 每张参考图的出图张数。
 *
 * 价格不在这里计算：由后台 / 实际调用的 API 报价，前端只显示返回值。
 */

/** 「每张参考图出图张数」可选值 */
export const OUTFIT_PER_IMAGE_OPTIONS = [1, 2, 4] as const

/** 解析每张参考图的出图张数，非法值回退为 1 */
export function parseOutfitPerImageCount(raw: unknown): number {
  const n = Number.parseInt(String(raw ?? "1"), 10)
  return (OUTFIT_PER_IMAGE_OPTIONS as readonly number[]).includes(n) ? n : 1
}

/** 参考图最多上传张数（批量上限） */
export const OUTFIT_MAX_REFERENCE_IMAGES = 8

export interface OutfitBatchPlan {
  /** 参考图张数（= 批量任务数） */
  refCount: number
  /** 每张参考图出图张数 */
  perImage: number
  /** 总生成张数 = refCount × perImage（仅作为后台询价入参，不用于前端计价） */
  totalImages: number
}

export function calcOutfitBatchPlan(refCount: number, perImageRaw: unknown): OutfitBatchPlan {
  const refs = Math.max(0, Math.min(OUTFIT_MAX_REFERENCE_IMAGES, Math.trunc(refCount) || 0))
  const perImage = parseOutfitPerImageCount(perImageRaw)
  return {
    refCount: refs,
    perImage,
    totalImages: refs * perImage,
  }
}
