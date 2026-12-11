/**
 * 自由换衣：批量出图与费用计算
 *
 * 规则（用户约定）：
 * - 参考图可上传多张，每张参考图 = 一个批量任务；
 * - 生成总张数 = 参考图张数 × 每张参考图的出图张数；
 * - 价格按最终生成张数叠加（预估单价 × 总张数）。
 *
 * 这里的单价仅用于界面预估展示；本机 ComfyUI 不扣费，
 * 云端按 RunningHub 实际扣费为准。
 */

/** 预估单价（元 / 张），与参考页生成按钮上的 0.53 对齐 */
export const OUTFIT_UNIT_PRICE = 0.53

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
  /** 总生成张数 = refCount × perImage */
  totalImages: number
  /** 预估总价（元），保留两位小数 */
  totalPrice: string
}

export function calcOutfitBatchPlan(refCount: number, perImageRaw: unknown): OutfitBatchPlan {
  const refs = Math.max(0, Math.min(OUTFIT_MAX_REFERENCE_IMAGES, Math.trunc(refCount) || 0))
  const perImage = parseOutfitPerImageCount(perImageRaw)
  const totalImages = refs * perImage
  return {
    refCount: refs,
    perImage,
    totalImages,
    totalPrice: (OUTFIT_UNIT_PRICE * totalImages).toFixed(2),
  }
}
