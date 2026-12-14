import { useEffect, useMemo, useState } from "react"
import { previewAigcPrice } from "@/lib/aigc"
import { CREATIVE_AIGC_REGION, creativeAigcKey, creativeResolutionParams } from "@/config/creativeApi"
import { toCredits } from "@/lib/credits"

/**
 * 换衣 / 换脸的云端真实报价。
 *
 * 直接打本地后端的 /api/aigc/price-preview（它按 X-Rh-Region 转发到国内站），
 * 返回 RunningHub 的单次调用真实报价（CNY）。总消耗 = 单次报价 × 本次调用次数。
 *
 * 官方计费页按「输出图像素档位 + 输入图张数」计价，所以询价必须带上真实的
 * 输入图数量：v5-pro 输入图 ¥0.018/张（首张免费），v5.5 输入图 ¥0.05/张；
 * 只传 1 张占位图会在多参考图时低估费用。模型 / 分辨率 / 比例 / 输入图数
 * 任一变化都会重新询价。
 */
export interface CreativePriceQuery {
  model: string
  resolution: string
  imageCount: number
  toolKey?: string
  aspectRatio?: string
  /** 每次调用实际传入的参考图张数（用于输入图计费），缺省按 1 张 */
  inputImageCount?: number
}

export interface CreativePrice {
  /** 单次调用的真实单价（元，内部记账用，不直接展示） */
  unitPrice: number | null
  /** 本次预计总消耗（积分，整数） */
  totalCredits: number | null
  /** 展示文案：「33 积分 / 1 张」 */
  totalText: string | null
  loading: boolean
  /** true = 远程询价失败，用的是官方价目表估算（文案要带「估算」） */
  estimated: boolean
  /** 远程询价失败原因，便于在界面上说清「为什么查不到」 */
  error: string | null
}

const EMPTY_PRICE: CreativePrice = {
  unitPrice: null,
  totalCredits: null,
  totalText: null,
  loading: false,
  estimated: false,
  error: null,
}

/**
 * 远程询价失败时的兜底单价（元/张），按 RunningHub 官方价目表写死。
 *
 * 存在的理由：price-preview 只覆盖部分端点，某些模型直接返回
 * price_preview_unavailable / price_endpoint_not_supported，界面就会变成
 * 「一句费用说明、一个积分都没有」。用户会以为功能坏了。这里用同样来源的
 * 官方价目表算一个估算值，保证选了图就至少有积分可看。
 *
 * 单位是元；输入图按张加价，5.0flash 参考图不另收费。
 */
interface FallbackPriceRow {
  /** 该模型常见档位的默认单价（元/张） */
  default: number
  /** 按分辨率覆盖的基础价（元/张） */
  byResolution?: Record<string, number>
  /** 每张输入图的加价（元） */
  inputPerImage?: number
  /** 5.0pro 首张输入图免费 */
  firstInputFree?: boolean
}

const FALLBACK_BASE_PRICE: Record<string, FallbackPriceRow> = {
  // Seedream 5.5：1.5K ¥0.13 / 2K ¥0.23 / 4K ¥0.52，输入图 ¥0.05/张
  "seedream-v5.5-image-to-image": { default: 0.23, byResolution: { "1k": 0.13, "1.5k": 0.13, "2k": 0.23, "4k": 0.52 }, inputPerImage: 0.05 },
  "seedream-v5.5-text-to-image": { default: 0.23, byResolution: { "1k": 0.13, "1.5k": 0.13, "2k": 0.23, "4k": 0.52 } },
  // Seedream 5.0 Pro：≤236 万像素 ¥0.27 / 更大 ¥0.54，输入图 ¥0.018/张（首张免费）
  "seedream-v5-pro-image-to-image": { default: 0.54, byResolution: { "1k": 0.27, "1.5k": 0.54, "2k": 0.54, "4k": 0.54 }, inputPerImage: 0.018, firstInputFree: true },
  "seedream-v5-pro-text-to-image": { default: 0.54, byResolution: { "1k": 0.27, "1.5k": 0.54, "2k": 0.54, "4k": 0.54 } },
  // Seedream 5.0 Flash：1K/1.5K/2K 同价 ¥0.11，参考图不另收费
  "seedream-v5-flash-image-to-image": { default: 0.11, byResolution: { "1k": 0.11, "1.5k": 0.11, "2k": 0.11 } },
  "seedream-v5-flash-text-to-image": { default: 0.11, byResolution: { "1k": 0.11, "1.5k": 0.11, "2k": 0.11 } },
}

/** 界面里传的是模型 id（seedream5.0flash），价目表按真实 slug 存，这里做一次归一 */
const MODEL_ID_ALIASES: Record<string, string> = {
  "seedream5.5": "seedream-v5.5-image-to-image",
  "seedream5.0pro": "seedream-v5-pro-image-to-image",
  "seedream5.0flash": "seedream-v5-flash-image-to-image",
}

/** 官方价目表估算的「单次调用」价格（元）；未收录的模型返回 null */
export function estimateCreativeUnitPrice(
  model: string,
  resolution: string,
  inputImageCount = 1,
): number | null {
  const raw = String(model || "").trim()
  const row = FALLBACK_BASE_PRICE[raw] || FALLBACK_BASE_PRICE[MODEL_ID_ALIASES[raw]]
  if (!row) return null
  const res = String(resolution || "").toLowerCase()
  const base = row.byResolution?.[res] ?? row.default
  if (!Number.isFinite(base)) return null
  const n = Math.max(0, Math.min(10, Math.floor(inputImageCount) || 0))
  const chargeableInputs = row.firstInputFree ? Math.max(0, n - 1) : n
  const inputCost = (row.inputPerImage || 0) * chargeableInputs
  return Number((base + inputCost).toFixed(4))
}

/** 选中即出价的保底报价：直接按官方价目表算，不依赖后端询价 */
function seededPrice(query: CreativePriceQuery | null): CreativePrice {
  if (!query || query.imageCount <= 0 || !query.model) return EMPTY_PRICE
  const inputCount = Math.max(1, Math.min(10, Math.floor(query.inputImageCount || 1)))
  const est = estimateCreativeUnitPrice(query.model, query.resolution, inputCount)
  if (est == null) return EMPTY_PRICE
  const totalCredits = toCredits(est * query.imageCount)
  return {
    unitPrice: est,
    totalCredits,
    totalText: `${totalCredits} 积分 / ${query.imageCount} 张`,
    loading: false,
    estimated: true,
    error: null,
  }
}

export function useCreativePrice(query: CreativePriceQuery | null): CreativePrice {
  const key = query
    ? `${query.model}|${query.resolution}|${query.aspectRatio || "3:4"}|${query.imageCount}|${query.inputImageCount || 1}|${query.toolKey || ""}`
    : ""
  /* 关键：先用官方价目表同步算一个，界面第一帧就有积分。
     以前是先清空再等后端；只要询价失败（后端没起 / 端点不支持 / Key 过期），
     用户的感受就是「选了图却一个积分都不显示」，功能像是坏了。 */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const seed = useMemo(() => seededPrice(query), [key])
  const [result, setResult] = useState<{ key: string; price: CreativePrice }>({ key: "", price: EMPTY_PRICE })

  useEffect(() => {
    if (!query || query.imageCount <= 0 || !query.model) return
    let alive = true
    const ctrl = new AbortController()
    setResult({ key, price: { ...seed, loading: true } })
    const timer = window.setTimeout(async () => {
      const settle = (price: CreativePrice) => {
        if (alive) setResult({ key, price: { ...price, loading: false } })
      }
      /** 远程询价失败：已算好的保底报价原样保留，只补一条失败原因 */
      const fallback = (reason: string) => settle({ ...seed, error: reason })
      try {
        // 价格与图片内容无关，但按「输入图张数」计费，所以占位图要按真实数量重复。
        // 上游不去重，实测 v5-pro 1K：1 张 ¥0.27、2 张 ¥0.288、3 张 ¥0.306。
        const placeholder =
          "https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?w=256"
        const inputCount = Math.max(1, Math.min(10, Math.floor(query.inputImageCount || 1)))
        const res = await previewAigcPrice(
          query.model,
          {
            prompt: "pricing preview",
            imageUrls: Array.from({ length: inputCount }, () => placeholder),
            // 4K 必须走 width/height=4096，且 resolution 传 empty 让后端跳过；
            // 否则后端按默认 2k 回退，2K/4K 会显示同价。
            ...creativeResolutionParams(query.resolution, query.aspectRatio || "3:4", query.model),
          },
          ctrl.signal,
          { region: CREATIVE_AIGC_REGION, apiKey: creativeAigcKey() },
        )
        if (!alive) return
        if (!res?.ok || typeof res.estimatedPrice !== "number" || !Number.isFinite(res.estimatedPrice)) {
          fallback(String((res as { message?: string })?.message || "price_preview_unavailable"))
          return
        }
        const unitPrice = res.estimatedPrice
        const totalCredits = toCredits(unitPrice * query.imageCount)
        settle({
          unitPrice,
          totalCredits,
          totalText: `${totalCredits} 积分 / ${query.imageCount} 张`,
          estimated: false,
          error: null,
          loading: false,
        })
      } catch (e) {
        fallback(String((e as Error)?.message || "price_preview_unavailable"))
      }
    }, 350)
    return () => {
      alive = false
      ctrl.abort()
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // 参数已变但远程还没回来时，先给保底报价，不要显示上一组参数的价格
  return result.key === key ? result.price : seed
}
