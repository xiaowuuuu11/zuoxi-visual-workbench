/**
 * 任务消耗记录（本地持久化）。
 *
 * 每次生成任务走到终态（成功 / 失败 / 取消）时写一条记录，用于「消耗记录」页：
 * 时间、功能、本次消耗金额、成片张数、结果。金额优先按工具实时报价 × 张数估算，
 * 本机生成不扣费记 0，取不到报价记 null（页面显示 —）。
 */

import { resolveCreativeSlug, CREATIVE_MODEL_DEFS } from "@/config/creativeModels"
import { estimateCreativeUnitPrice } from "@/lib/creativePrice"

export type UsageStatus = "succeeded" | "failed" | "cancelled" | "running"

export interface UsageRecord {
  /** 任务 id（与生成历史一致） */
  id: string
  toolKey: string
  toolName: string
  status: UsageStatus
  /** 本次消耗（元），null 表示当时没拿到报价 */
  amount: number | null
  /** 成片张数 */
  count: number
  model?: string
  /** 失败原因 / 备注 */
  note?: string
  createdAt: number
  updatedAt: number
}

interface ToolQuote {
  unitPrice: number | null
  model?: string
  at: number
}

const LOG_KEY = "workbench_usage_log_v1"
const QUOTE_KEY = "workbench_tool_quote_v1"
const MAX_RECORDS = 1200

/** 工具名映射：与侧栏 / 首页板块保持一致 */
const TOOL_NAMES: Record<string, string> = {
  "freeform-gen": "自由创作",
  "outfit-change": "自由换衣",
  "face-swap": "换脸换背景",
  "model-set": "模特套图",
  "retouch-inpaint": "局部重绘",
  "retouch-outpaint": "图片扩图",
  "product-shoot": "商品图生成",
  "pose-transfer": "姿势迁移",
  "color-swap": "一键换色",
  "person-three-view": "人物三视图",
  "outdoor-shoot": "外景拍摄",
  "face-upscale": "人脸修复",
  "ai-chat": "AI 对话",
  "video": "视频生成",
}

export function toolDisplayName(toolKey: string): string {
  return TOOL_NAMES[toolKey] || toolKey || "未知功能"
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    const data = JSON.parse(raw)
    return data ?? fallback
  } catch {
    return fallback
  }
}

function readQuotes(): Record<string, ToolQuote> {
  const data = safeParse<Record<string, ToolQuote>>(
    typeof localStorage === "undefined" ? null : localStorage.getItem(QUOTE_KEY),
    {},
  )
  return data && typeof data === "object" ? data : {}
}

/**
 * 记住某个工具当前的实时报价（元 / 张）。
 * 工具在价格变化时调用即可，任务结束时按张数折算本次消耗。
 */
export function rememberToolQuote(
  toolKey: string,
  quote: { unitPrice: number | null; model?: string },
): void {
  if (!toolKey) return
  try {
    const map = readQuotes()
    const price =
      typeof quote.unitPrice === "number" && Number.isFinite(quote.unitPrice)
        ? quote.unitPrice
        : null
    map[toolKey] = { unitPrice: price, model: quote.model, at: Date.now() }
    localStorage.setItem(QUOTE_KEY, JSON.stringify(map))
  } catch {
    /* 存不下就算了，不影响生成 */
  }
}

/** 历史任务没存报价时的兜底参考价（元/张），避免云端任务一直显示 ¥0.00 */
const FALLBACK_UNIT_PRICE: Record<string, number> = {
  "freeform-gen": 0.15,
}

function readQuote(toolKey: string): ToolQuote | null {
  // 不再因「超过 2 小时」丢弃报价：历史任务补录发生在生成之后很久，
  // 旧报价总比显示 ¥0.00 / — 更接近真实消耗。at 仅保留作参考。
  return readQuotes()[toolKey] || null
}

/** 把「¥0.15/张」「0.15」等文本解析成金额数值 */
function parseMoney(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value !== "string") return null
  const matched = value.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/)
  if (!matched) return null
  const n = Number(matched[0])
  return Number.isFinite(n) ? n : null
}

export function readUsageLog(): UsageRecord[] {
  if (typeof localStorage === "undefined") return []
  const list = safeParse<UsageRecord[]>(localStorage.getItem(LOG_KEY), [])
  const arr = Array.isArray(list) ? list : []
  return arr.filter((r) => r && typeof r.id === "string").sort((a, b) => b.createdAt - a.createdAt)
}

function writeUsageLog(list: UsageRecord[]): void {
  try {
    const trimmed = list
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_RECORDS)
    localStorage.setItem(LOG_KEY, JSON.stringify(trimmed))
    window.dispatchEvent(new Event("usage-updated"))
  } catch {
    /* 配额满时静默失败 */
  }
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100
}

function countOfTask(h: Record<string, unknown>): number {
  const resultCount = Number(h.resultCount) || 0
  const images = Array.isArray(h.images) ? h.images.length : 0
  const dataUrls = Array.isArray(h.imageDataUrls) ? h.imageDataUrls.length : 0
  const videos = Array.isArray(h.videoUrls) ? h.videoUrls.length : 0
  return Math.max(resultCount, images, dataUrls, videos)
}

function amountOfTask(h: Record<string, unknown>, count: number): number | null {
  // 1) 云端返回的真实扣费（RH usage.thirdPartyConsumeMoney）
  const usage = h.usage && typeof h.usage === "object"
    ? (h.usage as Record<string, unknown>)
    : null
  const real = usage
    ? (usage.thirdPartyConsumeMoney ?? usage.consumeMoney ?? h.cost ?? h.amount)
    : (h.cost ?? h.amount)
  const realNum = parseMoney(real)
  if (realNum != null) return roundMoney(realNum)

  // 2) 任务自带的单价快照（新生成时写入，优先级高于全局报价）
  const unit = parseMoney(h.unitPrice ?? h.price)
  if (unit != null) return roundMoney(unit * Math.max(1, count))

  // 3) 明确标记为本机的任务才记 0（外部渠道有时也会带 comfyPromptId，不能一刀切）
  if (h.runtimeMode === "local" || h.localOnly === true) return 0

  // 4) 记住的实时报价 × 张数（仅当模型一致时直接用；模型对不上说明任务用的是别的模型）
  const toolKey = String(h.toolKey || "")
  const quote = readQuote(toolKey)
  const quoteUnit = quote && quote.unitPrice != null ? quote.unitPrice : null
  const taskModel = modelFromHistory(h)
  if (quoteUnit != null && (!quote?.model || !taskModel || quote.model === taskModel)) {
    return roundMoney(quoteUnit * Math.max(1, count))
  }

  // 5) 纯本机 Comfy 任务
  const isLocal = Boolean(h.comfyPromptId) && !h.aigcJobId && !h.aigcJobIds
  if (isLocal) return 0

  // 6) 按任务自己的模型 / 清晰度用官方价目表估算（老任务没记真实扣费时的兜底）
  const est = estimateTaskUnitPrice(h)
  if (est != null) return roundMoney(est * Math.max(1, count))

  // 6.5) 模型对不上但手头有实时报价，按它折算
  if (quoteUnit != null) return roundMoney(quoteUnit * Math.max(1, count))

  // 7) 云端任务但历史里没存报价：用工具默认参考价估算，别再显示 ¥0.00
  const fallback = FALLBACK_UNIT_PRICE[toolKey]
  return fallback == null ? null : roundMoney(fallback * Math.max(1, count))
}

/** 各工具在 scalars 里存模型 / 清晰度用的参数键（历史条目里只有 scalars，没有 aigcModel） */
const TOOL_MODEL_KEYS: Record<string, string> = {
  "model-set": "msModel",
  "retouch-inpaint": "inpaintModel",
  "retouch-outpaint": "outpaintModel",
  "outfit-change": "outfitModel",
  "face-swap": "faceModel",
  "freeform-gen": "modelSlug",
}

const TOOL_RESOLUTION_KEYS: Record<string, string> = {
  "model-set": "msResolution",
  "retouch-inpaint": "inpaintResolution",
  "retouch-outpaint": "outpaintResolution",
  "outfit-change": "outfitResolution",
  "face-swap": "faceResolution",
  "freeform-gen": "resolution",
}

/** 各工具一次调用送几张参考图（仅影响按输入图加价的模型，flash 输入图不收费） */
const TOOL_INPUT_IMAGES: Record<string, number> = {
  "model-set": 3,
  "outfit-change": 3,
  "face-swap": 2,
  "retouch-inpaint": 1,
  "retouch-outpaint": 1,
  "freeform-gen": 1,
}

function scalarsOf(h: Record<string, unknown>): Record<string, unknown> | null {
  return h.scalars && typeof h.scalars === "object" ? (h.scalars as Record<string, unknown>) : null
}

/** 只从任务自身记录里解析模型 slug（不回退到当前工具报价，避免拿今天选的模型套昨天任务） */
function modelFromHistory(h: Record<string, unknown>): string | undefined {
  const toolKey = String(h.toolKey || "")
  const scalars = scalarsOf(h)
  const keyed = TOOL_MODEL_KEYS[toolKey] ? scalars?.[TOOL_MODEL_KEYS[toolKey]] : undefined
  const direct = h.aigcModel ?? h.model ?? h.modelSlug ?? scalars?.modelSlug ?? keyed
  if (typeof direct !== "string" || !direct.trim()) return undefined
  const raw = direct.trim().replace(/^ext:/, "")
  const slug = resolveCreativeSlug(raw, "image", CREATIVE_MODEL_DEFS)
  return (slug || raw).trim()
}

/** 模型名：任务自身没记录时，回退到该工具记住的实时报价里的 model */
function modelOfTask(h: Record<string, unknown>): string | undefined {
  const own = modelFromHistory(h)
  if (own) return own
  const quote = readQuote(String(h.toolKey || ""))
  return quote?.model && String(quote.model).trim() ? String(quote.model).trim() : undefined
}

/** 按任务自身的模型 + 清晰度，用官方价目表估算「单张」价格（元） */
function estimateTaskUnitPrice(h: Record<string, unknown>): number | null {
  const toolKey = String(h.toolKey || "")
  const model = modelFromHistory(h)
  if (!model) return null
  const scalars = scalarsOf(h)
  const resKey = TOOL_RESOLUTION_KEYS[toolKey]
  const resolution = String((resKey && scalars?.[resKey]) || "2k")
  const inputCount = TOOL_INPUT_IMAGES[toolKey] || 1
  return estimateCreativeUnitPrice(model, resolution, inputCount)
}

function buildRecord(
  h: Record<string, unknown>,
  status: UsageStatus,
  now: number,
): UsageRecord {
  const toolKey = String(h.toolKey || "")
  const count = countOfTask(h)
  const failed = status === "failed" || status === "cancelled"
  const amount = status === "succeeded" || failed ? amountOfTask(h, count) : null
  return {
    id: String(h.id || ""),
    toolKey,
    toolName: toolDisplayName(toolKey),
    status,
    amount,
    // 失败任务按「尝试张数」记 1，避免全 0 看着像没跑
    count: status === "succeeded" ? count || 1 : failed ? count || 1 : count,
    model: modelOfTask(h),
    note: typeof h.statusMessage === "string" && h.statusMessage ? h.statusMessage : undefined,
    createdAt: Number(h.createdAt) || now,
    updatedAt: now,
  }
}

/**
 * 直接写一条消耗记录（不依赖「生成历史」里有没有这条任务）。
 *
 * 用在「开跑前就被拦下」的失败：例如密钥缺失、本机服务离线、参数不支持——
 * 这类失败根本进不了历史，靠 syncUsageFromHistory 永远记不到，
 * 结果就是「明明失败了很多次，消耗记录里一条失败都没有」。
 *
 * 带 id 时按 id 覆盖（同一任务同一记录只留一条），不带 id 时生成一条独立记录。
 */
export function logUsageTask(input: {
  id?: string
  toolKey: string
  status: UsageStatus
  count?: number
  note?: string
  amount?: number | null
  createdAt?: number
}): void {
  if (typeof localStorage === "undefined") return
  const toolKey = String(input.toolKey || "").trim()
  if (!toolKey) return
  const now = Date.now()
  const id =
    input.id && String(input.id).trim()
      ? String(input.id).trim()
      : `usage-${now}-${Math.random().toString(36).slice(2, 7)}`
  const count = Math.max(1, Number(input.count) || 1)
  const log = readUsageLog()
  const byId = new Map(log.map((r) => [r.id, r]))
  const existing = byId.get(id)
  let amount: number | null
  if (input.amount !== undefined) {
    amount = input.amount
  } else if (input.status === "succeeded" || input.status === "failed" || input.status === "cancelled") {
    const quote = readQuote(toolKey)
    amount = quote && quote.unitPrice != null ? roundMoney(quote.unitPrice * count) : null
  } else {
    amount = null
  }
  const record: UsageRecord = {
    id,
    toolKey,
    toolName: toolDisplayName(toolKey),
    status: input.status,
    amount,
    count,
    model: existing?.model || readQuote(toolKey)?.model || undefined,
    note: input.note,
    createdAt: existing?.createdAt || Number(input.createdAt) || now,
    updatedAt: now,
  }
  byId.set(id, existing ? { ...existing, ...record } : record)
  writeUsageLog(Array.from(byId.values()))
}

/**
 * 从生成历史的状态变化里同步终态任务。
 * 同一任务同一状态只记一次；状态变化（如失败后再成功）会更新原记录。
 */
export function syncUsageFromHistory(
  prev: Array<Record<string, unknown>>,
  next: Array<Record<string, unknown>>,
): void {
  if (typeof localStorage === "undefined" || !Array.isArray(next) || !next.length) return
  const prevStatus = new Map<string, unknown>()
  for (const h of prev) {
    if (h && h.id) prevStatus.set(String(h.id), h.status)
  }
  const log = readUsageLog()
  const byId = new Map(log.map((r) => [r.id, r]))
  let changed = false
  const now = Date.now()

  for (const h of next) {
    if (!h || !h.id) continue
    const st = h.status
    if (st !== "succeeded" && st !== "failed" && st !== "cancelled") continue
    const id = String(h.id)
    const status = st as UsageStatus
    if (prevStatus.get(id) === status) continue
    const existing = byId.get(id)
    if (existing && existing.status === status) continue
    const record = buildRecord(h, status, now)
    if (existing) {
      byId.set(id, { ...existing, ...record, createdAt: existing.createdAt || record.createdAt })
    } else {
      byId.set(id, record)
    }
    changed = true
  }

  if (changed) writeUsageLog(Array.from(byId.values()))
}

/**
 * 把生成历史里已终结的任务补录成消耗记录（金额多为 —，只补状态与时间）。
 *
 * 每次都完整扫一遍：按 id 去重，缺失才补，因此可重复调用、不会重写已有记录。
 * 不再只跑一次——「只跑一次」会让功能上线之后才失败的旧任务永远补不进来。
 */
export function backfillUsageFromHistory(): void {
  if (typeof localStorage === "undefined") return
  try {
    const raw = localStorage.getItem("workbench_history_v1")
    const arr = safeParse<Array<Record<string, unknown>>>(raw, [])
    const list = Array.isArray(arr) ? arr : []
    if (!list.length) return
    const log = readUsageLog()
    const byId = new Map(log.map((r) => [r.id, r]))
    const now = Date.now()
    let changed = false
    for (const h of list) {
      if (!h || !h.id) continue
      const st = h.status
      if (st !== "succeeded" && st !== "failed" && st !== "cancelled") continue
      const id = String(h.id)
      const existing = byId.get(id)
      if (!existing) {
        const record = buildRecord(h, st as UsageStatus, now)
        byId.set(id, record)
        changed = true
        continue
      }
      // 修正旧记录：金额按 真实扣费 > 任务单价快照 > 记住的报价 重算；
      // 模型名在历史没存时从该工具记住的报价里补回来。
      const patch: Partial<UsageRecord> = {}
      if (existing.amount === 0 || existing.amount == null) {
        const nextAmount = amountOfTask(h, countOfTask(h))
        if (nextAmount != null && nextAmount !== existing.amount) patch.amount = nextAmount
      }
      if (!existing.model) {
        const nextModel = modelOfTask(h)
        if (nextModel) patch.model = nextModel
      }
      if (Object.keys(patch).length) {
        byId.set(id, { ...existing, ...patch, updatedAt: now })
        changed = true
      }
    }
    if (changed) writeUsageLog(Array.from(byId.values()))
  } catch {
    /* ignore */
  }
}

export interface UsageSummary {
  totalAmount: number
  successCount: number
  failedCount: number
  cancelledCount: number
  successRate: number | null
  taskCount: number
  imageCount: number
}

export function summarizeUsage(list: UsageRecord[]): UsageSummary {
  let totalAmount = 0
  let successCount = 0
  let failedCount = 0
  let cancelledCount = 0
  let imageCount = 0
  for (const r of list) {
    if (typeof r.amount === "number") totalAmount += r.amount
    if (r.status === "succeeded") {
      successCount += 1
      imageCount += Number(r.count) || 0
    } else if (r.status === "failed") {
      failedCount += 1
    } else if (r.status === "cancelled") {
      cancelledCount += 1
    }
  }
  const taskCount = successCount + failedCount + cancelledCount
  return {
    totalAmount: roundMoney(totalAmount),
    successCount,
    failedCount,
    cancelledCount,
    successRate: taskCount ? (successCount / taskCount) * 100 : null,
    taskCount,
    imageCount,
  }
}

export function dateKeyOf(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function timeOf(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}
