// RunningHub 平台配置持久化（localStorage）。
// 当前业务以国内站(.cn)为主：RH币 Key 鉴权 + 钱包 Key 注入工作流。
// 国内站字段仍保留兼容，但默认不使用。
import type { RhWorkflow } from "./apiSettings"

const RH_BASE_KEY = "workbench_runninghub_v1"

export type RhRegion = "cn" | "intl"

export interface RhUserParam {
  id: string
  node: string
  slot: string
  label?: string
  fieldType: "TEXT" | "NUMBER" | "BOOLEAN" | "SELECT" | "IMAGE"
  defaultValue: string
  required: boolean
  options?: string[]
}

export interface RhWorkflowExtended extends RhWorkflow {
  kind: "workflow" | "ai-app"
  note?: string
  params?: RhUserParam[]
}

export interface RhConfig {
  /** 当前选用站点：国内 cn / 国外 intl */
  region: RhRegion
  /** 用户是否在 UI 手动锁定过站点（锁定后不再自动纠到 intl） */
  regionUserLocked?: boolean
  cnBaseUrl: string
  intlBaseUrl: string
  /** 国内站 RH 币 Key（高清/姿势迁移等纯算力工作流鉴权） */
  cnApiKey: string
  /** 国内站钱包 Key（换脸/换装等 Settings 节点注入，或走现金计费） */
  cnWalletKey: string
  /** 国内站「企业级-共享 API Key」：标准模型 API（/openapi/v2/{endpoint}）专用 */
  cnSharedApiKey?: string
  zhenzhenWorkshopKey?: string
  /** 国外站 RH 币 Key */
  intlApiKey: string
  /** 国外站钱包 Key */
  intlWalletKey: string
  workflows: RhWorkflowExtended[]
}

export const CN_BASE = "https://www.runninghub.cn"
export const INTL_BASE = "https://www.runninghub.ai"

function emptyConfig(): RhConfig {
  return {
    region: "cn",
    cnBaseUrl: CN_BASE,
    intlBaseUrl: INTL_BASE,
    cnApiKey: "",
    cnWalletKey: "",
    cnSharedApiKey: "",
    zhenzhenWorkshopKey: "",
    intlApiKey: "",
    intlWalletKey: "",
    workflows: [],
  }
}

/** 兼容旧版单 Key / 双 Key 存储，尽量不丢用户已填内容 */
export function loadRhConfig(): RhConfig {
  const base = emptyConfig()
  try {
    const raw = localStorage.getItem(RH_BASE_KEY)
    if (!raw) return base
    const data = JSON.parse(raw)
    let cfg: RhConfig = base

    // 新结构
    if (data && (data.cnApiKey != null || data.intlApiKey != null || data.region || data.cnWalletKey != null || data.intlWalletKey != null)) {
      // 当前版本统一使用国内站；保留 intl 字段供未来迁移。
      let region: RhRegion = data.region === "cn" ? "cn" : data.region === "intl" ? "intl" : "cn"
      if (!data.region) {
        const hint = String(data.baseUrl || data.intlBaseUrl || data.cnBaseUrl || "")
        if (/runninghub\.cn/i.test(hint)) region = "cn"
      }
      cfg = {
        region,
        regionUserLocked: !!data.regionUserLocked,
        cnBaseUrl: String(data.cnBaseUrl || CN_BASE).replace(/\/+$/, "") || CN_BASE,
        intlBaseUrl: String(data.intlBaseUrl || INTL_BASE).replace(/\/+$/, "") || INTL_BASE,
        cnApiKey: String(data.cnApiKey || ""),
        cnWalletKey: String(data.cnWalletKey || data.cnWallet || ""),
        cnSharedApiKey: String(data.cnSharedApiKey || ""),
        zhenzhenWorkshopKey: String(data.zhenzhenWorkshopKey || ""),
        intlApiKey: String(data.intlApiKey || ""),
        intlWalletKey: String(data.intlWalletKey || data.intlWallet || ""),
        workflows: Array.isArray(data.workflows) ? data.workflows.map(normalize) : [],
      }
    } else {
      // 旧：baseUrl + apiKey (+ walletKey/useWallet) —— 一律迁到国际站字段（当前业务不依赖 cn）
      const oldBase = String(data.baseUrl || data.intlBaseUrl || INTL_BASE)
      const coin = String(data.apiKey || data.intlApiKey || data.cnApiKey || "")
      const wallet = String(data.walletKey || data.intlWalletKey || data.cnWalletKey || "")
      cfg.region = "intl"
      cfg.intlBaseUrl = (/runninghub\.cn/i.test(oldBase) ? INTL_BASE : oldBase).replace(/\/+$/, "") || INTL_BASE
      cfg.intlApiKey = coin
      cfg.intlWalletKey = wallet
      // 仍保留 cn 字段若旧数据显式有
      if (data.cnApiKey) cfg.cnApiKey = String(data.cnApiKey)
      if (data.cnWalletKey) cfg.cnWalletKey = String(data.cnWalletKey)
      if (data.cnSharedApiKey) cfg.cnSharedApiKey = String(data.cnSharedApiKey)
      if (data.zhenzhenWorkshopKey) cfg.zhenzhenWorkshopKey = String(data.zhenzhenWorkshopKey)
      cfg.workflows = Array.isArray(data.workflows) ? data.workflows.map(normalize) : []
    }

    // 保留用户在 RunningHub 设置页选择的站点；不要让国内/国际钱包 Key 串用。
    if (/runninghub\.cn/i.test(String(cfg.intlBaseUrl || ""))) cfg.intlBaseUrl = INTL_BASE
    if (!String(cfg.intlBaseUrl || "").trim()) cfg.intlBaseUrl = INTL_BASE
    if (!String(cfg.cnBaseUrl || "").trim()) cfg.cnBaseUrl = CN_BASE
    return cfg
  } catch {
    return base
  }
}

export function saveRhConfig(cfg: RhConfig): void {
  try {
    localStorage.setItem(RH_BASE_KEY, JSON.stringify(cfg))
  } catch {
    /* ignore */
  }
}

/** 当前站点请求根地址（上传/提交/轮询鉴权用） */
export function getActiveBaseUrl(cfg: RhConfig): string {
  const url = cfg.region === "cn" ? (cfg.cnBaseUrl || CN_BASE) : (cfg.intlBaseUrl || INTL_BASE)
  return String(url || (cfg.region === "cn" ? CN_BASE : INTL_BASE)).replace(/\/+$/, "")
}

/** 当前站点 RH 币 Key（OpenAPI Bearer：高清/姿势迁移等） */
export function getActiveKey(cfg: RhConfig): string {
  const v = cfg.region === "cn" ? cfg.cnApiKey : cfg.intlApiKey
  return String(v || "").trim()
}

/** 当前站点钱包 Key（Settings 节点注入：换脸/换装等） */
export function getActiveWalletKey(cfg: RhConfig): string {
  const v = cfg.region === "cn" ? cfg.cnWalletKey : cfg.intlWalletKey
  return String(v || "").trim()
}

/** AI 聊天只允许使用当前站点的钱包 Key，不回退到 RH 币 Key。 */
export function getActiveLlmWalletKey(cfg: RhConfig): string {
  return getActiveWalletKey(cfg)
}

export function getLlmChatBaseUrl(cfg: RhConfig): string {
  return cfg.region === "intl"
    ? "https://llm.runninghub.ai/v1"
    : "https://llm.runninghub.cn/v1"
}

/**
 * Settings 节点要注入的 base_url。
 * 跟当前站点一致，固定带 /openapi/v2。
 */
export function getRhNodeBaseUrl(cfg: RhConfig): string {
  const active = getActiveBaseUrl(cfg).toLowerCase()
  if (active.includes("runninghub.cn") || cfg.region === "cn") {
    return "https://www.runninghub.cn/openapi/v2"
  }
  return "https://www.runninghub.ai/openapi/v2"
}

/**
 * 工作流入口 Settings 节点要注入的 apiKey。
 * 工作流提交/排队按国内站规则使用 RH 币 Key；钱包 Key 只给工作流内部
 * 的 AI 节点使用（见 getAiWalletKey）。
 */
export function getRhNodeApiKey(cfg: RhConfig): string {
  return getActiveKey(cfg) || getActiveWalletKey(cfg)
}

/**
 * ComfyUI 本地工作流里的 AI/大模型节点走全球 AI OpenAPI。
 * RunningHub 已明确部分图像/语言模型在 CN 节点下线（40310），
 * 而普通工作流提交仍由 rh-cn-workflow 走国内站，两条通道不要混用。
 */
export function getAiNodeBaseUrl(): string {
  return "https://www.runninghub.ai/openapi/v2"
}

/** AI 站图像/语言接口只使用国际站钱包 Key，不回退到其它 Key。 */
export function getAiWalletKey(cfg: RhConfig): string {
  return String(cfg.intlWalletKey || "").trim()
}

/** AI 站余额不足时，一句话改图允许改用 CN 站钱包 Key重试一次。 */
export function getCnWalletKey(cfg: RhConfig): string {
  return String(cfg.cnWalletKey || "").trim()
}

/** 国内站「企业级-共享 API Key」：标准模型 API 专用（消费级/会员 Key 不能调模型 API） */
export function getCnSharedApiKey(cfg: RhConfig): string {
  // 绝不回退到消费级钱包 Key —— 模型 API 会直接判定 Key 类型不符
  return String(cfg.cnSharedApiKey || "").trim()
}

/** 当前站点是否至少有一把可用 Key（币或钱包） */
export function hasAnyActiveKey(cfg: RhConfig): boolean {
  return Boolean(getActiveKey(cfg) || getActiveWalletKey(cfg))
}

/**
 * 模型/对话/中转统一使用国内站钱包 Key。
 * 国内 RH 币 Key 仅在未填写钱包 Key 时回退；国际站字段仅为旧配置展示兼容，
 * 不参与当前国内站运行时请求。
 */
export function getAnyRhApiKey(cfg: RhConfig): string {
  const ordered = [
    cfg.cnWalletKey,
    cfg.cnApiKey,
    getAiWalletKey(cfg),
    getActiveWalletKey(cfg),
    getActiveKey(cfg),
  ]
  for (const k of ordered) {
    const v = String(k || "").trim()
    if (v) return v
  }
  return ""
}

function normalize(w: any): RhWorkflowExtended {
  return {
    id: String(w.id || `wf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    workflowId: String(w.workflowId || ""),
    kind: w.kind === "ai-app" ? "ai-app" : "workflow",
    title: String(w.title || "未命名"),
    note: w.note ? String(w.note) : undefined,
    fields: Array.isArray(w.fields) ? w.fields : [],
    params: Array.isArray(w.params) ? w.params.map(normalizeParam) : [],
    updatedAt: typeof w.updatedAt === "number" ? w.updatedAt : Date.now(),
  }
}

function normalizeParam(p: any): RhUserParam {
  return {
    id: String(p.id || `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    node: String(p.node || ""),
    slot: String(p.slot || ""),
    label: p.label ? String(p.label) : undefined,
    fieldType: p.fieldType || "TEXT",
    defaultValue: String(p.defaultValue ?? ""),
    required: !!p.required,
    options: Array.isArray(p.options) ? p.options.map(String) : undefined,
  }
}

/** 从路径 /run/workflow/{id} 或 /run/ai-app/{id} 解析出 kind 和数字 id */
export function parseRhPath(raw: string): { kind: "workflow" | "ai-app"; id: string } | null {
  const m = raw.match(/\/run\/(workflow|ai-app)\/(\d{10,})/)
  if (!m) return null
  return { kind: m[1] === "ai-app" ? "ai-app" : "workflow", id: m[2] }
}
