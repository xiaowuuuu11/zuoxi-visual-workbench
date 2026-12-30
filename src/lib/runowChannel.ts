import { getPocketBaseUrl } from "./pb"

/**
 * runow 网页通道（CN 站 quick-creation）。
 *
 * CN 站 openapi/v2 已下线 google/nano-banana-3（40310），其余全能图片系列
 * 虽然标准接口仍可用，但走 runow 网页通道可以复用登录态、统一按现金余额扣费。
 * 后端在 .env.local 配置 RH_RUNOW_TOKEN（网页登录态 Rh-Accesstoken）后，
 * /api/aigc/submit 与 poll 会自动把这些模型请求转成 runow quick-creation 流程。
 * 前端只需知道「通道是否开启」来决定参考图上传站点与 Key 校验。
 */

export type RunowParamStyle = "nanoV3" | "nanoBanana21" | "nanoBanana2Low" | "gptImage26"

export type RunowModelSpec = {
  /** runow 页面上的商品 bindingId */
  bindingId: string
  /** runow 页面上的 SKU id */
  skuId: string
  /** 是否必须带参考图 */
  edit: boolean
  /** 参数契约（分辨率大小写、是否带 outputFormat / thinkingLevel） */
  style: RunowParamStyle
  /** 参考图上限 */
  maxImages: number
}

/**
 * 已接入 runow 网页通道的模型目录。
 * bindingId / skuId 来自 runow 的 /qc-service/api/qc/v2/models 实时目录，
 * 和后端 pocketbase/pb_hooks/aigc.pb.js 的 RUNOW_MODEL_BINDINGS 必须一致。
 */
export const RUNOW_MODEL_SPECS: Record<string, RunowModelSpec> = {
  "google/nano-banana-3/edit": {
    bindingId: "2130673471095262976",
    skuId: "2130660904784318208",
    edit: true,
    style: "nanoV3",
    maxImages: 14,
  },
  "google/nano-banana-3/text-to-image": {
    bindingId: "2130673465428758272",
    skuId: "2130660845527110144",
    edit: false,
    style: "nanoV3",
    maxImages: 0,
  },
  "nano-banana-2.1/image-to-image-official-stable": {
    bindingId: "2111016845669699585",
    skuId: "2134101400000200002",
    edit: true,
    style: "nanoBanana21",
    maxImages: 14,
  },
  "nano-banana-2.1/text-to-image-official-stable": {
    bindingId: "2111016407234908162",
    skuId: "2134101400000200001",
    edit: false,
    style: "nanoBanana21",
    maxImages: 0,
  },
  "nano-banana2-gemini31flash/image-to-image-channel-low-price": {
    bindingId: "2043951705349238786",
    skuId: "2027196343409463297",
    edit: true,
    style: "nanoBanana2Low",
    maxImages: 10,
  },
  "nano-banana2-gemini31flash/text-to-image-channel-low-price": {
    bindingId: "2043954826653806594",
    skuId: "2027192837726294017",
    edit: false,
    style: "nanoBanana2Low",
    maxImages: 0,
  },
  // 全能图片 G-2.6-高质量（Sunburst）：尺寸走 size（auto 或 WxH），最多 16 张参考图
  "gpt-image-2.6/sunburst/image-to-image-official-stable-token": {
    bindingId: "2119678979312062465",
    skuId: "2134110200000200008",
    edit: true,
    style: "gptImage26",
    maxImages: 16,
  },
  "gpt-image-2.6/sunburst/text-to-image-official-stable-token": {
    bindingId: "2119679406258655233",
    skuId: "2134110200000200007",
    edit: false,
    style: "gptImage26",
    maxImages: 0,
  },
}

/** 取 runow 通道模型配置；非 runow 模型返回 null */
export function runowModelSpec(slug: string): RunowModelSpec | null {
  return RUNOW_MODEL_SPECS[String(slug || "").trim()] || null
}

/** 该模型是否属于 runow 网页通道 */
export function isRunowModelSlug(slug: string): boolean {
  return !!runowModelSpec(slug)
}

/**
 * 是否只能在 runow 网页通道里跑（标准 openapi 没有对应端点）。
 * V3 与全能图片 G-2.6 高质量都只在 runow 网页端开票；
 * V2.1 / 2.0 低价版在没配令牌时仍可退回标准接口。
 */
export function isRunowOnlyCreativeSlug(slug: string): boolean {
  return /nano-banana-3|gpt-image-2\.6\/sunburst/i.test(String(slug || ""))
}

let statusPromise: Promise<boolean> | null = null

export type RunowReconcileItem = {
  taskId: string
  status: "success" | "failed" | "running"
  url?: string
  error?: string
}

/**
 * 让后端把卡在 running 的 runow 记录（页面刷新/取消后没人轮询）跟 runow 对账落终态。
 * 返回本次已落终态/仍在跑的条目，调用方按 taskId 回填本地历史。
 */
export async function reconcileRunowTasks(): Promise<RunowReconcileItem[]> {
  try {
    const base = getPocketBaseUrl()
    const r = await fetch(`${base}/api/aigc/runow/reconcile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
    if (!r.ok) return []
    const d = (await r.json()) as { items?: RunowReconcileItem[] }
    return Array.isArray(d?.items) ? d.items : []
  } catch {
    return []
  }
}

/** 查询后端 runow 令牌是否已配置（结果缓存；force=true 强制重查） */
export function refreshRunowStatus(force = false): Promise<boolean> {
  if (!statusPromise || force) {
    const base = getPocketBaseUrl()
    statusPromise = fetch(`${base}/api/runow/status`, { method: "GET" })
      .then((r) => (r.ok ? r.json() : { configured: false }))
      .then((d: { configured?: boolean }) => Boolean(d && d.configured))
      .catch(() => false)
  }
  return statusPromise
}
