// API 设置：类型 + localStorage 读写 + 旧 key 迁移 + 模型分类
// v2 支持两种协议：
//   - "openai": OpenAI 兼容（同步 /v1/chat/completions、/v1/images/generations 等）
//   - "media":  异步媒体任务（POST /v1/media/generate -> GET /v1/media/status 轮询，优创 AIGC gpt-image-2 走这个）

export type ProviderProtocol = "openai" | "media" | "runninghub" | "comfyui"

export interface LoraItem {
  id: string
  name: string
  targetModel: string
  strength: number // 0-2, 默认 0.8
  enabled: boolean
  note: string
}

// RunningHub 工作流字段定义（从导出的 JSON 解析）
// 注意：这里的字段名用 slot/defaultValue，避开 RH 原生 payload 关键字（nodeId/slotName/slotValue），
// 由 runninghub.ts 在提交时再转换成 RH 需要的格式。
export type RhFieldType = "TEXT" | "NUMBER" | "SELECT" | "BOOLEAN" | "SLIDER" | "IMAGE" | "IMAGE_UPLOAD"

export interface RhWorkflowField {
  id: string               // "node::slot"
  node: string             // ComfyUI 节点 id
  slot: string             // 节点输入名
  fieldType: RhFieldType
  label: string
  defaultValue: string     // 默认值（导入时写入，用户可改）
  enabled: boolean         // 是否显示给用户
  required: boolean
  group?: string
  note?: string
  options?: string[]       // SELECT
  min?: number
  max?: number
  step?: number
  imageOrder?: number
}

export interface RhWorkflow {
  id: string               // 本地 id（不等于 workflowId）
  workflowId: string       // RunningHub 平台的工作流 id
  title: string
  note?: string
  thumbnail?: string
  fields: RhWorkflowField[]
  updatedAt: number
}

export interface Provider {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  protocol: ProviderProtocol
  isDefault: boolean
  /**
   * 前端可见/可选模型白名单（一句话改图等只读这里）。
   * 从平台拉取的全量目录见 catalog*；勾选后才进入本数组。
   */
  imageModels: string[]
  chatModels: string[]
  videoModels: string[]
  /** 平台拉取到的全量目录（不直接展示到业务页） */
  catalogImageModels?: string[]
  catalogChatModels?: string[]
  catalogVideoModels?: string[]
  loras: LoraItem[]
  workflows?: RhWorkflow[]
  createdAt: number
}

export const LS_KEY = "workbench_api_providers_v1"
export const LEGACY_KEY_BASE = "api_settings_base_url"
export const LEGACY_KEY_KEY = "api_settings_api_key"
export const LEGACY_KEY_COMFY = "comfyui_youchuang_api_key"

const ASCII_FALLBACK: Record<string, string> = {
  "新平台": "custom-api",
  "我的 API": "my-api",
  "我的API": "my-api",
}

function toAsciiSlug(input: string): string {
  const trimmed = input.trim()
  if (ASCII_FALLBACK[trimmed]) return ASCII_FALLBACK[trimmed]
  // 简单拼音化常见词
  const cnMap: Record<string, string> = {
    我: "wo",
    的: "de",
    平: "ping",
    台: "tai",
    新: "xin",
    默: "mo",
    认: "ren",
    接: "jie",
    入: "ru",
    测: "ce",
    试: "shi",
    图: "tu",
    对: "dui",
    话: "hua",
    视: "shi",
    频: "pin",
  }
  let out = ""
  for (const ch of trimmed) {
    if (/[A-Za-z0-9]/.test(ch)) {
      out += ch.toLowerCase()
    } else if (cnMap[ch]) {
      out += cnMap[ch]
    } else if (ch === " " || ch === "-" || ch === "_") {
      out += "-"
    }
  }
  out = out.replace(/-+/g, "-").replace(/^-|-$/g, "")
  if (!out) out = "custom-api"
  return out
}

export function deriveIdFromName(name: string, existingIds: string[]): string {
  const base = toAsciiSlug(name) || "custom-api"
  if (!existingIds.includes(base)) return base
  let n = 2
  while (existingIds.includes(`${base}-${n}`)) n++
  return `${base}-${n}`
}

const IMAGE_RE = /image|dall|sdxl|sd-?xl|flux|midjourney|wan|kling|seedream|seedance|sora|img|t2i|i2i|draw|paint|gen-?img|gpt-?image|stable|diffusion|kolors|cogview|ideogram|recraft|imagen|veo/i
const VIDEO_RE = /video|t2v|i2v|wan|kling|sora|seedance|veo|runway|pika|luma|hailuo|minimax|movie/i

export function classifyModelId(id: string): "image" | "chat" | "video" | "unknown" {
  if (!id) return "unknown"
  const lower = id.toLowerCase()
  // 视频优先（因为 wan/kling 同时出现在图片和视频里，按更明显的 video token 判定）
  if (/video|t2v|i2v|runway|pika|luma|hailuo|sora|veo/.test(lower)) return "video"
  if (IMAGE_RE.test(lower)) return "image"
  if (VIDEO_RE.test(lower)) return "video"
  // 常见生图别名：banana / mj / niji / imagen 等（/v1/models 常只给短名）
  if (/banana|niji|mj[_-]?|imagen|ideogram|recraft|kolors|cogview|playground|sd3|sdxl|flux/.test(lower)) {
    return "image"
  }
  if (/chat|gpt|claude|gemini|llama|qwen|deepseek|o1|o3|o4|glm|mistral|yi-|moonshot|doubao/.test(lower)) return "chat"
  return "chat" // 默认归为 chat
}

function normalizeBaseUrl(u: string): string {
  // 去空白、去末尾 /、去末尾 /v1（用户可能把 /v1 一起填进来）
  return u.trim().replace(/\/+$/, "").replace(/\/v1$/i, "")
}

/**
 * 拼 OpenAI 兼容接口的完整 URL。自动处理 baseUrl 末尾是否带 /v1：
 *   buildOpenAIUrl("https://api.openai.com", "/models")      -> "https://api.openai.com/v1/models"
 *   buildOpenAIUrl("https://api.lk888.ai/v1", "/models")    -> "https://api.lk888.ai/v1/models"
 *   buildOpenAIUrl("https://api.lk888.ai/v1/", "/models")   -> "https://api.lk888.ai/v1/models"
 */
export function buildOpenAIUrl(baseUrl: string, path: string): string {
  const normalized = normalizeBaseUrl(baseUrl)
  const cleanPath = path.startsWith("/") ? path : `/${path}`
  return `${normalized}/v1${cleanPath}`
}

export function loadProviders(): Provider[] {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        // 确保字段完整
        return parsed.map((p) => normalizeProvider(p))
      }
    }
  } catch {
    // ignore
  }
  // 迁移旧 key
  const legacyBase = localStorage.getItem(LEGACY_KEY_BASE) || ""
  const legacyKey = localStorage.getItem(LEGACY_KEY_KEY) || ""
  const legacyComfy = localStorage.getItem(LEGACY_KEY_COMFY) || ""
  const key = legacyKey || legacyComfy
  if (legacyBase || key) {
    const migrated: Provider = {
      id: "my-api",
      name: "我的 API",
      baseUrl: normalizeBaseUrl(legacyBase),
      apiKey: key,
      protocol: "openai",
      isDefault: true,
      imageModels: [],
      chatModels: [],
      videoModels: [],
      loras: [],
      createdAt: Date.now(),
    }
    try {
      localStorage.setItem(LS_KEY, JSON.stringify([migrated]))
    } catch {
      // ignore
    }
    return [migrated]
  }
  return []
}

function normalizeField(f: any): RhWorkflowField {
  // 兼容旧版数据（nodeId/fieldName/fieldValue）和新版数据（node/slot/defaultValue）
  const node = String(f.node ?? f.nodeId ?? "")
  const slot = String(f.slot ?? f.fieldName ?? "")
  return {
    id: String(f.id || `${node}::${slot}`),
    node,
    slot,
    fieldType: (f.fieldType as RhFieldType) || "TEXT",
    label: String(f.label ?? slot ?? ""),
    defaultValue: String(f.defaultValue ?? f.fieldValue ?? ""),
    enabled: f.enabled !== false,
    required: !!f.required,
    group: f.group ? String(f.group) : undefined,
    note: f.note ? String(f.note) : undefined,
    options: Array.isArray(f.options) ? f.options.map((x: any) => String(x)) : undefined,
    min: f.min !== "" && f.min != null ? Number(f.min) : undefined,
    max: f.max !== "" && f.max != null ? Number(f.max) : undefined,
    step: f.step !== "" && f.step != null ? Number(f.step) : undefined,
    imageOrder: typeof f.imageOrder === "number" ? f.imageOrder : undefined,
  }
}

function normalizeWorkflow(w: any): RhWorkflow {
  return {
    id: String(w.id || `wf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    workflowId: String(w.workflowId || ""),
    title: String(w.title || "未命名工作流"),
    note: w.note ? String(w.note) : undefined,
    thumbnail: w.thumbnail ? String(w.thumbnail) : undefined,
    fields: Array.isArray(w.fields) ? w.fields.map(normalizeField) : [],
    updatedAt: typeof w.updatedAt === "number" ? w.updatedAt : Date.now(),
  }
}

function normalizeProvider(p: any): Provider {
  let proto: ProviderProtocol = "openai"
  if (p.protocol === "media") proto = "media"
  else if (p.protocol === "runninghub") proto = "runninghub"
  return {
    id: String(p.id || "custom-api"),
    name: String(p.name || "新平台"),
    baseUrl: normalizeBaseUrl(String(p.baseUrl || "")),
    apiKey: String(p.apiKey || ""),
    protocol: proto,
    isDefault: !!p.isDefault,
    imageModels: Array.isArray(p.imageModels) ? p.imageModels.map((x: any) => String(x)) : [],
    chatModels: Array.isArray(p.chatModels) ? p.chatModels.map((x: any) => String(x)) : [],
    videoModels: Array.isArray(p.videoModels) ? p.videoModels.map((x: any) => String(x)) : [],
    // 旧数据没有 catalog：用已选列表回填，避免设置页空白
    catalogImageModels: Array.isArray(p.catalogImageModels)
      ? p.catalogImageModels.map((x: any) => String(x))
      : Array.isArray(p.imageModels)
        ? p.imageModels.map((x: any) => String(x))
        : [],
    catalogChatModels: Array.isArray(p.catalogChatModels)
      ? p.catalogChatModels.map((x: any) => String(x))
      : Array.isArray(p.chatModels)
        ? p.chatModels.map((x: any) => String(x))
        : [],
    catalogVideoModels: Array.isArray(p.catalogVideoModels)
      ? p.catalogVideoModels.map((x: any) => String(x))
      : Array.isArray(p.videoModels)
        ? p.videoModels.map((x: any) => String(x))
        : [],
    loras: Array.isArray(p.loras)
      ? p.loras.map((l: any) => ({
          id: String(l.id || ""),
          name: String(l.name || ""),
          targetModel: String(l.targetModel || ""),
          strength: typeof l.strength === "number" ? l.strength : 0.8,
          enabled: l.enabled !== false,
          note: String(l.note || ""),
        }))
      : [],
    workflows: Array.isArray(p.workflows) ? p.workflows.map(normalizeWorkflow) : [],
    createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
  }
}

export function saveProviders(list: Provider[]): void {
  // 不再维护「默认渠道」；字段保留仅兼容旧数据
  const cleaned = list.map((p) => ({
    ...p,
    baseUrl: normalizeBaseUrl(p.baseUrl),
    isDefault: false,
  }))
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(cleaned))
  } catch {
    // ignore
  }
  // 兼容旧 ComfyUI 路径：取列表里第一个有 Key 的平台
  const withKey = cleaned.find((p) => p.apiKey) || cleaned[0]
  try {
    if (withKey?.apiKey) localStorage.setItem(LEGACY_KEY_COMFY, withKey.apiKey)
    else localStorage.removeItem(LEGACY_KEY_COMFY)
  } catch {
    // ignore
  }
}

/** 兜底取平台：优先用户上次选中的，否则列表第一项（不再使用 isDefault） */
export function getDefaultProvider(list: Provider[]): Provider | undefined {
  return list[0]
}

function uniqStrings(list: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const s = String(raw || "").trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/** 合并模型目录（拉取结果 ∪ 已有目录 ∪ 已勾选） */
export function mergeModelCatalog(existing: string[] | undefined, incoming: string[], enabled?: string[]): string[] {
  return uniqStrings([...(existing || []), ...(incoming || []), ...(enabled || [])])
}

/** 业务页只读已勾选；若勾选为空但目录有值，不回退全量（强制用户勾选） */
export function listEnabledImageModels(p: Provider | null | undefined): string[] {
  if (!p) return []
  return uniqStrings(Array.isArray(p.imageModels) ? p.imageModels : [])
}

// Media 异步协议下的常用图像模型（优创 AIGC 等平台）
export const MEDIA_PRESET_IMAGE_MODELS = [
  "gpt-image-2",
  "gemini-3-pro-image-preview",
  "nano-banana-pro",
  "gemini-3.1-flash-image-preview",
  "nano-banana",
  "doubao-seedream-5-0-pro-260628",
  "doubao-seedream-4-0-250828",
  "wan2.7-image",
  "wanx2.7-t2i",
  "mj_imagine",
  "mj_v6",
  "niji6",
]

export function makeEmptyProvider(name: string, existingIds: string[], protocol: ProviderProtocol = "openai"): Provider {
  return {
    id: deriveIdFromName(name, existingIds),
    name,
    baseUrl: "",
    apiKey: "",
    protocol,
    isDefault: false,
    // Media 协议：新建时自动带常用图像模型（平台 /v1/models 不返回这些）
    // 新建：目录可预填常用模型，但默认不勾选到前端（media 除外给一组常用可选）
    imageModels: [],
    chatModels: [],
    videoModels: [],
    catalogImageModels: protocol === "media" ? [...MEDIA_PRESET_IMAGE_MODELS] : [],
    catalogChatModels: [],
    catalogVideoModels: [],
    loras: [],
    workflows: [],
    createdAt: Date.now(),
  }
}

/**
 * 解析 RunningHub 导出的工作流 JSON。
 * 兼容多种结构：
 *   - 直接包含 data.nodeInfoList（从 /openapi/workflow/{id} 拉到的原始结构）
 *   - 包含 fields 数组（本应用导出 / 保存后的简化结构）
 *   - 裸 nodeInfoList
 * 返回 { workflowId, title, fields }；失败抛错。
 */
export function parseRhWorkflowJson(json: any): {
  workflowId: string
  title: string
  fields: RhWorkflowField[]
} {
  if (!json || typeof json !== "object") throw new Error("JSON 无效")
  // 顶层 data 包装
  const data = json.data && typeof json.data === "object" ? json.data : json
  const workflowId = String(
    json.workflowId || json.id || data.workflowId || data.id || data.workflow_id || "",
  )
  if (!workflowId) throw new Error("JSON 中找不到 workflowId")
  const title = String(json.title || data.title || data.name || `工作流 ${workflowId}`)

  // 已是本应用保存过的结构（带 fields 数组）
  let rawFields: any[] = []
  if (Array.isArray(data.fields)) {
    rawFields = data.fields
  } else if (Array.isArray(data.nodeInfoList)) {
    // 原始 RunningHub 结构：nodeInfoList 每个元素是 { nodeId, fieldName, fieldType, fieldValue, ... }
    rawFields = data.nodeInfoList
  } else if (Array.isArray(json.nodeInfoList)) {
    rawFields = json.nodeInfoList
  }
  const fields = rawFields.map(normalizeField)
  return { workflowId, title, fields }
}

/**
 * 健壮解析 /v1/models 返回值，兼容多种格式：
 *  - OpenAI 标准：{ object: "list", data: [{ id, ... }] }
 *  - 裸数组：[{ id }] 或 [{ name }] 或 ["model-id"]
 *  - { models: [...] }
 *  - { data: { models: [...] } }
 * 返回去重后的模型 id 字符串数组。
 */
export function parseModelsResponse(data: any): string[] {
  const out: string[] = []
  const push = (m: any) => {
    if (!m) return
    if (typeof m === "string") {
      if (m.trim()) out.push(m.trim())
      return
    }
    const id = String(m.id ?? m.name ?? m.model ?? m.model_id ?? "").trim()
    if (id) out.push(id)
  }
  if (Array.isArray(data)) {
    data.forEach(push)
  } else if (data && typeof data === "object") {
    if (Array.isArray(data.data)) {
      // OpenAI：data 是对象数组
      data.data.forEach(push)
    } else if (Array.isArray(data.models)) {
      data.models.forEach(push)
    } else if (data.data && typeof data.data === "object" && Array.isArray((data.data as any).models)) {
      ;(data.data as any).models.forEach(push)
    } else if (Array.isArray((data as any).result)) {
      ;(data as any).result.forEach(push)
    }
  }
  // 去重
  return Array.from(new Set(out))
}
