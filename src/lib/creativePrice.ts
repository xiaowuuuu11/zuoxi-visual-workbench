import { useEffect, useState } from "react"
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
}

export function useCreativePrice(query: CreativePriceQuery | null): CreativePrice {
  const [state, setState] = useState<CreativePrice>({ unitPrice: null, totalCredits: null, totalText: null, loading: false })
  const key = query
    ? `${query.model}|${query.resolution}|${query.aspectRatio || "3:4"}|${query.imageCount}|${query.inputImageCount || 1}|${query.toolKey || ""}`
    : ""

  useEffect(() => {
    let alive = true
    if (!query || query.imageCount <= 0 || !query.model) {
      setState({ unitPrice: null, totalCredits: null, totalText: null, loading: false })
      return
    }
    const ctrl = new AbortController()
    setState((s) => ({ ...s, unitPrice: null, totalCredits: null, totalText: null, loading: true }))
    const timer = window.setTimeout(async () => {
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
          setState({ unitPrice: null, totalCredits: null, totalText: null, loading: false })
          return
        }
        const unitPrice = res.estimatedPrice
        const totalCredits = toCredits(unitPrice * query.imageCount)
        setState({
          unitPrice,
          totalCredits,
          totalText: `${totalCredits} 积分 / ${query.imageCount} 张`,
          loading: false,
        })
      } catch {
        if (alive && !ctrl.signal.aborted) {
          setState({ unitPrice: null, totalCredits: null, totalText: null, loading: false })
        }
      }
    }, 350)
    return () => {
      alive = false
      ctrl.abort()
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return state
}
