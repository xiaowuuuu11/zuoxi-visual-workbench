import { useEffect, useState } from "react"

/**
 * 动态报价：前端不再计算价格，也不内置任何单价。
 *
 * 后台/调用方可以通过两种方式给出本次生成的价格（返回的是「最终展示文本」或金额，
 * 前端只负责显示，绝不做 × 张数之类的计算）：
 *   1. window.__ZOSSE_PRICE_QUOTE__(query) —— 直接注入一个询价函数（可 async）
 *   2. VITE_PRICE_QUOTE_ENDPOINT / window.__ZOSSE_PRICE_ENDPOINT__ —— POST JSON 的报价接口
 *
 * 响应兼容项目已有的 AigcPricePreview：{ ok, estimatedPrice | totalPrice | price, currency, priceText }，
 * 也可以是纯数字、纯字符串，或 { text: "¥1.20" }。
 * 没有配置报价源、请求失败、ok:false 时统一返回 null —— 界面隐藏价格，不阻塞生成。
 */
export interface PriceQuery {
  toolKey: string
  /** 本次预计生成的总张数，仅作为后台询价入参，不参与前端计算 */
  imageCount: number
  model?: string
  runtimeMode?: string
}

type QuoteFn = (query: PriceQuery) => Promise<unknown> | unknown

declare global {
  interface Window {
    __ZOSSE_PRICE_QUOTE__?: QuoteFn
    __ZOSSE_PRICE_ENDPOINT__?: string
  }
}

function normalizeQuote(raw: unknown): string | null {
  if (raw == null) return null
  if (typeof raw === "string") {
    const t = raw.trim()
    return t && !t.includes("{price}") ? t : null
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? `¥${raw.toFixed(2)}` : null
  }
  if (typeof raw !== "object") return null
  const o = raw as Record<string, unknown>
  if (o.ok === false) return null
  const text = o.priceText ?? o.totalPriceText ?? o.text
  if (typeof text === "string" && text.trim() && !text.includes("{price}")) return text.trim()
  const amount = o.estimatedPrice ?? o.totalPrice ?? o.price ?? o.amount
  if (typeof amount === "number" && Number.isFinite(amount)) {
    const cur = String(o.currency || "CNY").toUpperCase()
    const symbol = cur === "CNY" || cur === "RMB" ? "¥" : cur === "USD" ? "$" : `${cur} `
    return `${symbol}${amount.toFixed(2)}`
  }
  if (typeof amount === "string" && /^[\d.]+$/.test(amount.trim())) {
    return `¥${Number(amount.trim()).toFixed(2)}`
  }
  return null
}

function priceEndpoint(): string | null {
  const injected = window.__ZOSSE_PRICE_ENDPOINT__
  if (injected && injected.trim()) return injected.trim()
  const env = (import.meta as { env?: Record<string, string | undefined> }).env
  const value = env?.VITE_PRICE_QUOTE_ENDPOINT
  return value && value.trim() ? value.trim() : null
}

/** 把后台返回的报价文本规范成可展示文案；已有货币符号时原样保留 */
export function formatPriceLabel(text: string | null): string | null {
  if (!text) return null
  const t = text.trim()
  if (!t) return null
  if (/^[¥$€£]/.test(t)) return t
  if (/^[\d.]+$/.test(t)) {
    const n = Number(t)
    return Number.isFinite(n) ? `¥${n.toFixed(2)}` : t
  }
  return t
}

export function useDynamicPrice(query: PriceQuery | null): { text: string | null; loading: boolean } {
  const [state, setState] = useState<{ text: string | null; loading: boolean }>({
    text: null,
    loading: false,
  })
  // query 用序列化值作依赖，避免对象字面量每次渲染都触发新请求
  const key = query ? JSON.stringify(query) : ""

  useEffect(() => {
    let alive = true
    if (!query || query.imageCount <= 0) {
      setState({ text: null, loading: false })
      return
    }
    const quoteFn = window.__ZOSSE_PRICE_QUOTE__
    const endpoint = priceEndpoint()
    if (!quoteFn && !endpoint) {
      setState({ text: null, loading: false })
      return
    }
    const ctrl = new AbortController()
    setState({ text: null, loading: true })
    const timer = window.setTimeout(async () => {
      try {
        let raw: unknown
        if (quoteFn) {
          raw = await quoteFn(query)
        } else {
          const res = await fetch(endpoint as string, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(query),
            signal: ctrl.signal,
          })
          if (!res.ok) {
            if (alive) setState({ text: null, loading: false })
            return
          }
          raw = await res.json().catch(() => null)
        }
        const text = normalizeQuote(raw)
        if (alive) setState({ text, loading: false })
      } catch {
        if (alive && !ctrl.signal.aborted) setState({ text: null, loading: false })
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
