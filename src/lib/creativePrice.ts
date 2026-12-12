import { useEffect, useState } from "react"
import { previewAigcPrice } from "@/lib/aigc"
import { CREATIVE_AIGC_REGION, creativeAigcKey, creativeResolutionParams } from "@/config/creativeApi"

/**
 * 换衣 / 换脸的云端真实报价。
 *
 * 直接打本地后端的 /api/aigc/price-preview（它按 X-Rh-Region 转发到国内站），
 * 返回的是 RunningHub 的真实单价（CNY）。总消耗 = 单价 × 本次生成张数。
 * 分辨率、模型、张数一变就重新询价 —— 不同分辨率价格不同，实时反映。
 */
export interface CreativePriceQuery {
  model: string
  resolution: string
  imageCount: number
  toolKey?: string
  aspectRatio?: string
}

export interface CreativePrice {
  /** 单次调用的真实单价（元） */
  unitPrice: number | null
  /** 本次预计总消耗（元） */
  totalText: string | null
  loading: boolean
}

function formatMoney(n: number): string {
  return `¥${n.toFixed(2)}`
}

export function useCreativePrice(query: CreativePriceQuery | null): CreativePrice {
  const [state, setState] = useState<CreativePrice>({ unitPrice: null, totalText: null, loading: false })
  const key = query
    ? `${query.model}|${query.resolution}|${query.aspectRatio || "3:4"}|${query.imageCount}|${query.toolKey || ""}`
    : ""

  useEffect(() => {
    let alive = true
    if (!query || query.imageCount <= 0 || !query.model) {
      setState({ unitPrice: null, totalText: null, loading: false })
      return
    }
    const ctrl = new AbortController()
    setState((s) => ({ ...s, unitPrice: null, totalText: null, loading: true }))
    const timer = window.setTimeout(async () => {
      try {
        // 询价接口需要一个参考图 URL；用一张公开稳定的占位图即可，
        // 价格只取决于模型 / 分辨率 / 比例，与图片内容无关。
        const placeholder =
          "https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?w=256"
        const res = await previewAigcPrice(
          query.model,
          {
            prompt: "pricing preview",
            imageUrls: [placeholder],
            // 4K 必须走 width/height=4096，且 resolution 传 empty 让后端跳过；
            // 否则后端按默认 2k 回退，2K/4K 会显示同价。
            ...creativeResolutionParams(query.resolution, query.aspectRatio || "3:4"),
          },
          ctrl.signal,
          { region: CREATIVE_AIGC_REGION, apiKey: creativeAigcKey() },
        )
        if (!alive) return
        if (!res?.ok || typeof res.estimatedPrice !== "number" || !Number.isFinite(res.estimatedPrice)) {
          setState({ unitPrice: null, totalText: null, loading: false })
          return
        }
        const unitPrice = res.estimatedPrice
        setState({
          unitPrice,
          totalText: `${formatMoney(unitPrice * query.imageCount)} / ${query.imageCount} 张`,
          loading: false,
        })
      } catch {
        if (alive && !ctrl.signal.aborted) {
          setState({ unitPrice: null, totalText: null, loading: false })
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
