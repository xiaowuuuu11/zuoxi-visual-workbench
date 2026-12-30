/**
 * RunningHub 账号绑定与余额查询。
 *
 * RunningHub 没有面向第三方客户端的 OAuth 扫码授权，因此「绑定自己的 RH 账号」
 * 采用用户自己的 API Key 作为凭证：通过官方 POST /uc/openapi/accountStatus 校验，
 * 读取真实 RH 币余额 / 钱包余额 / 积分 / Key 类型，再按类型把最合适的 Key
 * 自动填入 API 设置（rhStore）。所有凭证只保存在本机 localStorage。
 *
 * 支持团队多人本地部署绑定同一个 RH 账号 / 同一把企业级-共享 Key：
 * 不做设备独占或唯一性校验，余额与并发上限按 RH 账号共享（企业级-共享并发 100）。
 */

import { loadRhConfig, saveRhConfig, type RhRegion } from "./rhStore"

const STORE_KEY = "zuoxi_rh_account_v1"
export const RH_ACCOUNT_UPDATED = "zuoxi-rh-account-updated"
export const RH_CONFIG_UPDATED = "zuoxi-rh-config-updated"

export type RhApiType = "NORMAL" | "SHARED" | "EXCLUSIVE" | string

export interface RhBoundKey {
  /** 完整 API Key（仅存本机） */
  key: string
  /** 备注名 */
  label: string
  region: RhRegion
  apiType: RhApiType
  verifiedAt: number
}

export interface RhQueueStatus {
  apiKeyType: string
  concurrentLimit: number
  runningCount: number
  queuedCount: number
  totalCurrentTasks: number
}

export interface RhAccountStatus {
  /** RH 币余额 */
  remainCoins: number
  /** 钱包余额（元） */
  remainMoney: number
  currency: string
  /** 积分余额（若接口返回） */
  remainPoint: number | null
  currentTaskCounts: number
  apiType: RhApiType
  queue: RhQueueStatus | null
}

export interface RhKeyListItem {
  key: string
  apiKeyName?: string
  status?: number | string
  quotaLimit?: number
  quotaUsed?: number
  expireAt?: number | string | null
}

export interface RhAccountStore {
  keys: RhBoundKey[]
  activeKey: string
  autoFill: boolean
  lastStatus: (RhAccountStatus & { key: string; checkedAt: number }) | null
  updatedAt: number
}

function emptyStore(): RhAccountStore {
  return { keys: [], activeKey: "", autoFill: true, lastStatus: null, updatedAt: 0 }
}

export function loadRhAccountStore(): RhAccountStore {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return emptyStore()
    const data = JSON.parse(raw)
    const keys: RhBoundKey[] = Array.isArray(data.keys)
      ? data.keys
          .filter((k: any) => k && typeof k.key === "string" && k.key.trim())
          .map((k: any) => ({
            key: String(k.key).trim(),
            label: String(k.label || ""),
            region: k.region === "intl" ? "intl" : "cn",
            apiType: String(k.apiType || "NORMAL"),
            verifiedAt: Number(k.verifiedAt) || Date.now(),
          }))
      : []
    return {
      keys,
      activeKey: typeof data.activeKey === "string" ? data.activeKey : (keys[0]?.key || ""),
      autoFill: data.autoFill !== false,
      lastStatus: data.lastStatus || null,
      updatedAt: Number(data.updatedAt) || 0,
    }
  } catch {
    return emptyStore()
  }
}

export function saveRhAccountStore(store: RhAccountStore): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...store, updatedAt: Date.now() }))
  } catch {
    /* ignore */
  }
  try { window.dispatchEvent(new CustomEvent(RH_ACCOUNT_UPDATED, { detail: store })) } catch { /* ignore */ }
}

export function emitRhConfigUpdated(): void {
  try { window.dispatchEvent(new Event(RH_CONFIG_UPDATED)) } catch { /* ignore */ }
}

export function apiTypeLabel(type: string | undefined | null): string {
  if (type === "SHARED") return "企业级-共享"
  if (type === "EXCLUSIVE") return "企业级-独占"
  if (type === "NORMAL") return "消费级-会员"
  return "未知类型"
}

export function maskKey(key: string): string {
  const k = String(key || "").trim()
  if (k.length <= 10) return k ? `${k.slice(0, 2)}****` : ""
  return `${k.slice(0, 4)}********${k.slice(-5)}`
}

const ERROR_MAP: Record<string, string> = {
  APIKEY_USER_NOT_FOUND: "API Key 无效或未找到对应账号，请检查是否复制完整",
  APIKEY_INVALID: "API Key 无效，请重新复制",
  APIKEY_EXPIRED: "API Key 已过期，请在 RunningHub 控制台重新创建",
  APIKEY_DISABLED: "API Key 已停用，请在 RunningHub 控制台启用",
  INSUFFICIENT_BALANCE: "账号余额不足，请先充值",
  USER_NOT_VIP: "该 Key 需要账号开通基础版及以上会员",
}

export function translateRhError(msg: string | undefined | null, code?: number): string {
  const raw = String(msg || "").trim()
  if (ERROR_MAP[raw]) return ERROR_MAP[raw]
  if (code === 806) return ERROR_MAP.APIKEY_USER_NOT_FOUND
  if (code === 401 || code === 403) return "鉴权失败：请确认 Key 类型与站点（国内站 / 国际站）是否匹配"
  if (!raw) return "无法连接 RunningHub，请检查网络后重试"
  return `RunningHub 返回：${raw}`
}

function proxyPrefix(region: RhRegion): string {
  return region === "intl" ? "/__rh-ai-account" : "/__rh-account"
}

function cleanKey(raw: string): string {
  return String(raw || "").trim().replace(/^Bearer\s+/i, "").trim()
}

function toNum(v: any, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

async function parseJson(res: Response): Promise<any> {
  const text = await res.text()
  try { return JSON.parse(text) } catch { return null }
}

/** 用一把 Key 向 RunningHub 校验并拉取账户信息/余额 */
export async function verifyRhKey(rawKey: string, region: RhRegion = "cn"): Promise<
  { ok: true; key: string; apiType: RhApiType; status: RhAccountStatus } | { ok: false; error: string }
> {
  const key = cleanKey(rawKey)
  if (!key) return { ok: false, error: "请先粘贴 RunningHub API Key" }
  const prefix = proxyPrefix(region)
  try {
    const res = await fetch(`${prefix}/uc/openapi/accountStatus`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ apikey: key }),
      cache: "no-store",
    })
    const json = await parseJson(res)
    if (!res.ok || !json || Number(json.code) !== 0) {
      return { ok: false, error: translateRhError(json?.msg, Number(json?.code)) }
    }
    const d = json.data || {}
    let queue: RhQueueStatus | null = null
    try {
      const qr = await fetch(`${prefix}/openapi/v2/queue/status`, {
        headers: { Authorization: `Bearer ${key}` },
        cache: "no-store",
      })
      const qj = await parseJson(qr)
      if (qr.ok && qj && Number(qj.code) === 0 && qj.data) {
        queue = {
          apiKeyType: String(qj.data.apiKeyType || ""),
          concurrentLimit: toNum(qj.data.concurrentLimit),
          runningCount: toNum(qj.data.runningCount),
          queuedCount: toNum(qj.data.queuedCount),
          totalCurrentTasks: toNum(qj.data.totalCurrentTasks),
        }
      }
    } catch { /* 队列接口为可选增强，失败不影响绑定 */ }

    return {
      ok: true,
      key,
      apiType: String(d.apiType || queue?.apiKeyType || "NORMAL"),
      status: {
        remainCoins: toNum(d.remainCoins),
        remainMoney: toNum(d.remainMoney),
        currency: String(d.currency || "CNY"),
        remainPoint: d.remainPoint == null ? null : toNum(d.remainPoint),
        currentTaskCounts: toNum(d.currentTaskCounts),
        apiType: String(d.apiType || queue?.apiKeyType || "NORMAL"),
        queue,
      },
    }
  } catch (e) {
    return { ok: false, error: `请求失败：${e instanceof Error ? e.message : "网络异常"}` }
  }
}

/** 查询该 Key 名下已创建的 API Key 列表（官方标注开发中，失败时静默返回空） */
export async function fetchRhKeyList(rawKey: string, region: RhRegion = "cn"): Promise<RhKeyListItem[]> {
  const key = cleanKey(rawKey)
  if (!key) return []
  try {
    const res = await fetch(`${proxyPrefix(region)}/openapi/v2/api-key/list`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
    })
    const json = await parseJson(res)
    if (!res.ok || !json || Number(json.code) !== 0) return []
    return Array.isArray(json.data) ? json.data : []
  } catch {
    return []
  }
}

/**
 * 按「哪个更合适」从已绑定的 Key 中挑选并填入 API 设置：
 * - 企业级-共享（SHARED）：唯一支持模型 API / LLM API 的类型，优先给 cnSharedApiKey 与 cnWalletKey；
 * - 消费级-会员（NORMAL）：消耗 RH 币，优先给 cnApiKey；
 * - 企业级-独占（EXCLUSIVE）：兜底。
 * 只覆盖当前绑定集合能提供的字段，不清除用户手填的其他站字段。
 */
export function pickBestRhKeys(boundKeys: RhBoundKey[]) {
  const cn = boundKeys.filter((k) => k.region === "cn")
  const intl = boundKeys.filter((k) => k.region === "intl")
  const byType = (list: RhBoundKey[], type: RhApiType) => list.find((k) => k.apiType === type)?.key || ""
  const cnShared = byType(cn, "SHARED")
  const cnNormal = byType(cn, "NORMAL")
  const cnExclusive = byType(cn, "EXCLUSIVE")
  const intlShared = byType(intl, "SHARED")
  const intlNormal = byType(intl, "NORMAL")
  const intlExclusive = byType(intl, "EXCLUSIVE")

  return {
    cnSharedApiKey: cnShared,
    cnApiKey: cnNormal || cnShared || cnExclusive,
    cnWalletKey: cnShared || cnNormal || cnExclusive,
    intlApiKey: intlNormal || intlShared || intlExclusive,
    intlWalletKey: intlShared || intlNormal || intlExclusive,
  }
}

/** 把挑选结果写入 API 设置，并通知页面刷新 */
export function applyRhKeysToApiSettings(boundKeys: RhBoundKey[]) {
  if (!boundKeys.length) return null
  const picked = pickBestRhKeys(boundKeys)
  const cfg = loadRhConfig()
  const next = {
    ...cfg,
    cnSharedApiKey: picked.cnSharedApiKey || cfg.cnSharedApiKey,
    cnApiKey: picked.cnApiKey || cfg.cnApiKey,
    cnWalletKey: picked.cnWalletKey || cfg.cnWalletKey,
    intlApiKey: picked.intlApiKey || cfg.intlApiKey,
    intlWalletKey: picked.intlWalletKey || cfg.intlWalletKey,
  }
  saveRhConfig(next)
  emitRhConfigUpdated()
  return next
}
