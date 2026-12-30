import { pb, getPocketBaseUrl } from "./pb"
import { vibexAuthHeaders } from "./rhLogin"
import { getAiWalletKey, loadRhConfig } from "./rhStore"

export async function fileToDataUrl(f: File): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = reject
    reader.readAsDataURL(f)
  })
}

export interface AigcOutput {
  url: string
  type: "image" | "video" | "audio" | "3d" | "file"
}

export interface AigcSubmitResponse {
  ok: boolean
  taskId: string
  rhTaskId?: string
  status?: "running" | "queued" | "success" | "failed"
  model?: string
  error?: string
  errorCode?: string
  message?: string
}

// 兼容早期 scaffold 版 aigc.ts 的响应包络类型 (callAigc<AigcResponse<X>> 形式的存量页面代码)。
// 新代码不需要它: 标准模型直接用 AigcSubmitResponse / callAigcAndPoll, AI 应用用 AiAppRunResponse。
export interface AigcResponse<T = unknown> {
  taskId: string
  task_id?: string
  rhTaskId?: string
  results: T[]
  outputs: AigcOutput[]
}

export interface AigcPollResponse {
  ok: boolean
  taskId: string
  status: "RUNNING" | "QUEUED" | "SUCCESS" | "FAILED" | "CANCEL"
  outputs?: AigcOutput[]
  model?: string
  error?: string
  message?: string
  usage?: AigcUsage
}

// 真实扣费明细, 来自 RH /openapi/v2/query 终态响应的 usage 字段 (只在 SUCCESS/FAILED 等终态出现)。
// thirdPartyConsumeMoney 通常是实付金额; consumeMoney/consumeCoins 常为 null。全部按字符串处理,
// 避免浮点精度问题 —— 展示时直接拼 "¥" + thirdPartyConsumeMoney, 不要 parseFloat 再格式化。
export interface AigcUsage {
  consumeMoney: string | null
  consumeCoins: string | null
  taskCostTime: string | null
  thirdPartyConsumeMoney: string | null
}

// 价格预估响应。标准模型 endpoint 有真实单价, 通常 ok:true; AI 应用没有固定单价, RH price-preview
// 端点未必覆盖, 失败一律 ok:false —— 调用方应隐藏价格徽标而不是报错阻塞生成按钮。
export interface AigcPricePreview {
  ok: boolean
  reason?: string
  estimatedPrice?: number
  currency?: string
  priceText?: string
  freeLimit?: boolean
  isFreeThisCall?: boolean
  message?: string
}

// 标量参数契约 (来自 aigc_models_index.json, 经 GET /api/aigc/models 透出)。enum 存在时必须渲染成
// select/segmented 控件且用 default 预选; required=true 的参数不允许隐藏或写死常量。
export interface AigcScalarParam {
  name: string
  type?: "string" | "bool" | "number"
  required?: boolean
  enum?: string[]
  default?: string | number | boolean
}

// 媒体输入契约。multiple=true 必须用 uploadAigcMediaFiles 支持多图/多文件上传 (上限 max_num),
// 不能只做单图 uploadAigcMedia —— 图生图/图编辑类模型的 imageUrls 常见 max_num 5~10。
export interface AigcMediaParam {
  name: string
  type?: "image" | "video" | "audio" | "zip"
  required?: boolean
  multiple?: boolean
  max_num?: number
  accept?: string
  max_size?: number
}

export interface AigcModelInfo {
  model: string
  endpoint: string
  output_type: "image" | "video" | "audio" | "3d" | "file"
  primary_input?: { name: string; required?: boolean } | null
  scalar_params?: AigcScalarParam[]
  media_params?: AigcMediaParam[]
}

export interface AigcSuccess {
  status: "success"
  taskId: string
  rhTaskId?: string
  outputs: AigcOutput[]
  url: string
  model?: string
  // 真实扣费明细 (来自 RH usage), 结果详情面板默认展示 taskId + usage.thirdPartyConsumeMoney。
  usage?: AigcUsage
}

export interface AigcFailure {
  status: "failed"
  taskId?: string
  error: string
  /**
   * errorKind 是稳定的英文枚举, 页面层按这个分支显示中文文案:
   * - submit:         提交任务失败 (网络/服务器繁忙)
   * - poll:           轮询任务状态失败 (临时上游错)
   * - timeout:        超过 deadline 仍没出结果
   * - aborted:        被 AbortSignal 取消
   * - login_required: 412, 让用户重登 RunningHub
   * - insufficient_balance: RH 账户余额不足, 重试不解决, 引导充值
   * - content_audit:  内容审核未通过 (RH 内容安全规则拦截), 重试同 prompt 也救不回, 让用户换措辞
   * - task_failed:    其他业务失败 (上游模型推理失败 / 参数无效等)
   */
  errorKind:
    | "submit"
    | "poll"
    | "timeout"
    | "aborted"
    | "login_required"
    | "insufficient_balance"
    | "content_audit"
    | "task_failed"
  needsLogin?: boolean
  usage?: AigcUsage
}

export type AigcResult = AigcSuccess | AigcFailure

const AIGC_ERROR_MESSAGES_ZH: Record<AigcFailure["errorKind"], string> = {
  submit: "提交生成任务失败 (网络或服务器繁忙), 请稍后重试",
  poll: "查询生成结果失败, 请稍后重试",
  timeout: "AI 生成超时 (可能服务器繁忙), 请稍后重试",
  aborted: "已取消",
  login_required: "RunningHub 登录态已过期, 请重新登录",
  insufficient_balance: "RunningHub 账户余额不足, 请充值后重试",
  content_audit: "内容审核未通过",
  task_failed: "生成失败, 请稍后重试或换个 prompt",
}

// callAigcAndPoll 在没有真实上游文案时会把 error 设成这些内部占位字符串 (见本文件 poll 循环),
// 拼进 base 文案只会重复自己, 应该跳过。
const AIGC_ERROR_PLACEHOLDER_VALUES = new Set(["aborted", "submit failed", "poll timeout", "task_failed"])

// AigcFailure → 中文详情的默认安全格式化。对**所有** errorKind (不只 content_audit /
// insufficient_balance) 都会把 RunningHub 返回的真实原因拼在中文文案后面, 除非它是内部占位符
// 或者跟本地化文案完全一样。页面 hook 处理失败分支时应该直接调用这个函数, 不要自己写一份
// errorKind 白名单去挑着拼 result.error —— 白名单漏掉的分支 (最常见就是 task_failed) 会把
// RunningHub 的真实报错吞掉, 只剩一句通用文案, 用户看不出实际失败原因 (比如 "音频时长过短")。
export function formatAigcFailureMessage(result: AigcFailure): string {
  const base = AIGC_ERROR_MESSAGES_ZH[result.errorKind] || "生成失败, 请重试"
  const raw = result.error
  if (raw && !AIGC_ERROR_PLACEHOLDER_VALUES.has(raw) && raw !== base) {
    return `${base}: ${raw}`
  }
  return base
}

// 一条历史任务 (来自 pb_hooks 的 /api/aigc/history, 按当前 RH 用户过滤).
export interface AigcHistoryItem {
  jobId: string
  taskId: string
  status: string // running | success | failed
  page: string
  prompt: string
  resultUrl: string // 成功任务的 RH CDN URL, 失败/进行中为空串
  errorMessage: string
  rating: number
  favorite: boolean
  category: string
  note: string
  created: string
  updated: string
  // 提交时用的 RH 模型短名 (resumeAigcJob 恢复轮询时用它判断视频/音频类模型要用 30 分钟 deadline)。
  model: string
  // 真实扣费明细 (落库快照, 由 /jobs/<id>/poll 拿到终态时写入)。可能是空串 (usage 未知/未落库)。
  consumeMoney: string
  consumeCoins: string
  taskCostTime: string
  thirdPartyConsumeMoney: string
}

export interface AigcHistoryQuery {
  page?: number
  perPage?: number
  status?: string
  favorite?: boolean
  category?: string
  minRating?: number
  sort?: "newest" | "oldest" | "rating" | "favorite"
  signal?: AbortSignal
}

export type AigcHistoryPatch = Partial<Pick<AigcHistoryItem, "rating" | "favorite" | "category" | "note">>

// 哪些模型需要 30 分钟级 deadline 而不是 8 分钟. 视频 / 音频 / 3D 这类重任务都按长跑处理.
function _isLongRunningModel(modelName: string): boolean {
  const m = modelName.toLowerCase()
  return (
    m.includes("seedance") ||
    m.includes("sparkvideo") ||
    m.includes("happyhorse") ||
    m.includes("video") ||
    m.includes("audio") ||
    m.includes("music") ||
    m.includes("mureka") ||
    m.includes("song") ||
    m.includes("3d") ||
    m.includes("mesh") ||
    m.includes("hunyuan3d") ||
    m.includes("meshy") ||
    m.includes("marble")
  )
}

function buildHeaders(apiKey?: string, region?: "cn" | "intl"): Record<string, string> {
  // B1 沙箱域(*.apps.vibex.cn)上 vibexAuthHeaders() 返回 X-Vibex-Scoped-Token;
  // 老域返回空对象, 零影响。
  const headers: Record<string, string> = { "Content-Type": "application/json", ...vibexAuthHeaders() }
  headers["X-Rh-Region"] = region || (loadRhConfig().region === "intl" ? "intl" : "cn")
  const clientKey = String(apiKey || "").trim()
  if (clientKey) headers["X-Rh-Api-Key"] = clientKey
  if (pb.authStore.token) headers.Authorization = pb.authStore.token
  return headers
}

// 老代际后端兼容 (发布刷新契约, rh_vc_deploy 依赖 "legacyAigcRoutes" 这个标记判断
// 本模板可以安全刷进老 app):
// 2026-07-01 aa25af8 之前的 aigc.pb.js 注册的是按模型分路由
// (/api/aigc/<model>/submit|jobs/{id}/poll|history...), 没有扁平路由。发布刷新
// 只换前端 lib、不动 app 已装的 pb_hooks, 所以扁平路由 404 时自动降级到按模型
// 路由并记住 (同一个后端只有一种代际)。新后端永远不会命中 404, 零开销。
// upload / price-preview / models 是新代际才有的路由, 老页面代码不会调用, 不降级。
let legacyAigcRoutes: boolean | null = null

function aigcRouteUrl(flat: string, legacy: string | null): string {
  const base = getPocketBaseUrl()
  return `${base}${legacyAigcRoutes === true && legacy ? legacy : flat}`
}

function isTransientHttpStatus(status: number): boolean {
  // 预览网关 / PB 热重载 / 瞬时过载 / 上游抖动常见
  // 500 也视为可重试：上传路由曾因服务端 busy-wait 堵死返回 500
  return (
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  )
}

/**
 * 本地 Vite 代理兜底用的 URL。vite.local.config.ts 里 /__rh-ai → runninghub.ai，
 * /__rh → runninghub.cn，两者都会 rewrite 成 /openapi/v2/*。
 */
function rhAiProxyUrl(path: string, region: "cn" | "intl" = "intl"): string {
  const clean = path.startsWith("/") ? path : `/${path}`
  return `${window.location.origin}${region === "cn" ? "/__rh" : "/__rh-ai"}${clean}`
}

function isPocketBaseExternalNetworkFailure(text: string): boolean {
  return /dial tcp|socket in a way forbidden|connectex|network is unreachable|connection refused/i.test(text)
}

// 仅用于 PocketBase 被本机安全策略拦截时的本地 Vite 代理兜底。
const RH_AI_MODEL_ENDPOINTS: Record<string, string> = {
  "gpt-image-2-0-text-to-image-channel-low-price": "rhart-image-g-2/text-to-image",
  "gpt-image-2-0-edit-channel-low-price": "rhart-image-g-2/image-to-image",
  "gpt-image-2-image-to-image-official-stable": "rhart-image-g-2-official/image-to-image",
  "gpt-image-2.5/flare/image-to-image/stable-token": "rhart-image-g-2.5-official-token/flare/edit",
  "gpt-image-2.5/flare/image-to-image/economy": "rhart-image-g-2.5/flare/image-to-image",
  "gpt-image-2": "rhart-image-g-2-official/text-to-image",
  "nano-banana2": "rhart-image-n-g31-flash/text-to-image",
  "nano-banana2-gemini31flash-image-to-image-channel-low-price": "rhart-image-n-g31-flash/image-to-image",
  "nano-banana-pro": "rhart-image-n-pro/text-to-image",
  "nano-banana-pro-edit-channel-low-price": "rhart-image-n-pro/edit",
  "nano-banana-pro/edit/economy": "rhart-image-n-pro/edit",
  "nano-banana-2-lite/image-to-image/economy": "rhart-image-n-g31-flash-lite/image-to-image",
  "xai/grok-imagine-image/edit/stable": "rhart-image-x-official/edit",
  "seedream-v5-lite-图生图": "seedream-v5-lite/image-to-image",
  "悠船文生图-v8.1": "youchuan/text-to-image-v81",
  "xai/grok-imagine-image-quality/edit/stable": "rhart-imagine-image-quality/edit",
  "z-image-turbo/image-to-image": "rhart-image/z-image-turbo/image-to-image",
  "千问3.0Pro-图像编辑": "alibaba/qwen-image-3.0-pro/image-edit",
  "seedream-v4-5-text-to-image": "seedream-v4.5/text-to-image",
  "seedream-v4-5-image-to-image": "seedream-v4.5/image-to-image",
  "seedream-v5-pro-text-to-image": "seedream-v5-pro/text-to-image",
  "seedream-v5-pro-image-to-image": "seedream-v5-pro/image-to-image",
  "qwen-image-3-0-text-to-image": "alibaba/qwen-image-3.0/text-to-image",
  "qwen-image-3-0-image-edit": "alibaba/qwen-image-3.0/image-to-image",
}

async function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) throw new DOMException("aborted", "AbortError")
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException("aborted", "AbortError"))
    }
    if (signal) signal.addEventListener("abort", onAbort, { once: true })
  })
}

// 探测式 fetch: 扁平路由 404 且代际未定时, 改打老代际路由重试一次并记住结果;
// 重试仍 404 (后端两种路由都没有) 则复位探测状态并原样返回 404。
// 对 502/503/504 做短退避重试，避免预览网关瞬时抖动刷红错误。
async function fetchAigcRoute(flat: string, legacy: string | null, init: RequestInit): Promise<Response> {
  const signal = init.signal
  // poll 路径更容易撞网关抖动，多给两次机会
  const isPoll = /\/jobs\/[^/]+\/poll(?:\?|$)/.test(flat)
  const maxAttempts = isPoll ? 5 : 3
  let lastRes: Response | null = null

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError")
    let res = await fetch(aigcRouteUrl(flat, legacy), init)
    if (res.status === 404 && legacyAigcRoutes === null && legacy) {
      legacyAigcRoutes = true
      res = await fetch(aigcRouteUrl(flat, legacy), init)
      if (res.status === 404) legacyAigcRoutes = null
    }
    lastRes = res
    if (!isTransientHttpStatus(res.status) || attempt === maxAttempts - 1) {
      return res
    }
    // 350ms / 750ms / 1150ms … 退避，给 PB 或网关喘口气
    await sleep(350 + attempt * 400, signal)
  }
  return lastRes as Response
}

async function submitViaRhAiProxy(
  modelName: string,
  body: Record<string, unknown>,
  apiKey: string,
  signal?: AbortSignal,
  region: "cn" | "intl" = "intl",
): Promise<Response | null> {
  const endpoint = RH_AI_MODEL_ENDPOINTS[modelName]
  if (!endpoint || !apiKey) return null
  const directBody = { ...body }
  delete directBody.model
  delete directBody.page
  return fetch(rhAiProxyUrl(`/${endpoint}`, region), {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(directBody),
    signal,
  })
}

async function pollViaRhAiProxy(
  rhTaskId: string,
  apiKey: string,
  signal?: AbortSignal,
  region: "cn" | "intl" = "intl",
): Promise<Response> {
  return fetch(rhAiProxyUrl("/query", region), {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ taskId: rhTaskId }),
    signal,
  })
}

function classifySubmitBusinessError(data: Partial<AigcSubmitResponse> | null, fallback = ""): AigcFailure | null {
  const code = String(data?.errorCode || "")
  const rawError = String(data?.error || "")
  const message = String(data?.message || fallback || rawError || "")
  const hay = `${code} ${rawError} ${message}`.toLowerCase()
  if (
    rawError === "rh_insufficient_balance" ||
    code === "605" ||
    hay.includes("insufficient") ||
    hay.includes("balance") ||
    hay.includes("余额") ||
    hay.includes("点数") ||
    hay.includes("积分")
  ) {
    return { status: "failed", errorKind: "insufficient_balance", error: message || "RunningHub 账户余额不足" }
  }
  if (
    rawError === "rh_content_audit" ||
    /content security audit|内容安全审查|内容审查|审核未通过|content moderation/i.test(message)
  ) {
    return { status: "failed", errorKind: "content_audit", error: message || "内容审核未通过" }
  }
  if (rawError || code || message) {
    return { status: "failed", errorKind: "submit", error: message || rawError || "submit failed" }
  }
  return null
}

// 单次 submit, 不 poll. 多数页面应使用 callAigcAndPoll, 它已内置 poll 循环 + 错误映射.
// 直接用本函数的场景: 用户希望非阻塞提交后自己手工 poll (例如把 taskId 存 PB 后异步处理).
// 泛型默认 AigcSubmitResponse; 存量代码 callAigc<AigcResponse<X>>(...) 也兼容。
export async function callAigc<T = AigcSubmitResponse>(path: string, body: unknown): Promise<T> {
  const base = getPocketBaseUrl()
  const url = `${base}${path.startsWith("/") ? path : "/" + path}`
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: buildHeaders(),
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw Object.assign(new Error(`AIGC ${path} failed: HTTP ${res.status}`), {
      status: res.status,
      body: text,
    })
  }
  return (await res.json()) as T
}

// AI 应用 (rh-app) 异步 job 形态的薄封装: run / jobs/<id>/poll / upload / history 都是 POST,
// 返回 envelope 跟标准模型不同 (rh-ai-app.v1)。复用 callAigc 的 buildHeaders + __pb 代理,
// 只放开返回类型, 由调用方按 AiAppRunResponse / AiAppUploadResponse 等断言。
// 前端**禁止**裸 fetch /api/aigc (发布 publish-aigc-auth-scan 会拦), AI 应用一律走这个。
export async function callAiApp<T>(path: string, body: unknown): Promise<T> {
  return (await callAigc(path, body)) as unknown as T
}

// AI 应用 (rh-app) 的输出条目, 来自 /run 与 /jobs/<id>/poll 的 outputs/results。
export interface AiAppOutput {
  id?: string
  type: "image" | "video" | "audio" | "text" | "file"
  url: string
  text?: string
  fileType?: string
  filename?: string
  nodeId?: string
}

// AI 应用 run/poll 的统一响应包络 (version: rh-ai-app.v1)。
// usage 只在终态 (succeeded/failed) 出现, 是真实扣费明细。
export interface AiAppRunResponse {
  ok: boolean
  version: "rh-ai-app.v1"
  state: "queued" | "running" | "succeeded" | "failed" | "partial"
  job?: { jobId: string; taskId: string; state: string }
  outputs?: AiAppOutput[]
  results?: AiAppOutput[]
  usage?: AigcUsage
  error?: { code: string; message: string; retryable: boolean; taskId?: string; failedNode?: unknown }
}

export interface AiAppUploadResponse {
  ok: boolean
  fileName: string
}

export interface AigcUploadResponse {
  ok: boolean
  type: string
  download_url: string
  downloadUrl: string
  fileName: string
  size?: string
}

// upload 的老代际路由是 /api/aigc/media/upload (返回 { ok, downloadUrl }), 新代际是
// /api/aigc/upload。发布刷新只换前端 lib、不动 app 已装的 pb_hooks, 老后端上新路由
// 404 (真实事故: app-bcbdf4c8 老 hook + 刷新后新 lib, 上传全 404) —— 与
// legacyAigcRoutes 同理探测降级并记住。rh_vc_deploy 依赖 "legacyAigcUploadRoute"
// 这个标记判断本模板可以安全刷进老代际后端的 app。
let legacyAigcUploadRoute: boolean | null = null

const AIGC_UPLOAD_FILE_TYPES = ["image", "audio", "video", "zip"] as const
type AigcUploadFileType = (typeof AIGC_UPLOAD_FILE_TYPES)[number]

// 契约兼容 (勿删): 老世代 lib 的签名是 uploadAigcMedia(file, filename) => Promise<string
// (URL)>, 而新世代是 (file, fileType) => Promise<AigcUploadResponse>。发布刷新只换本
// 文件、不动 app 页面代码, 老页面拿新 lib 会把响应对象塞进 image_url → RH/火山侧
// "content[N].image_url is invalid" (真实事故: app-bcbdf4c8 刷新后当天 190 个该错误)。
// 打包器不做类型检查, 这种同名不同契约的漂移不会在构建期暴露, 只能运行时多态:
// 第二参不在 fileType 白名单里 → 判定为老契约的 filename, 走老行为返回纯 URL 字符串。

// 全局串行上传：预览网关对并发 multipart 很敏感，多任务同时传图容易 Failed to fetch
let aigcUploadChain: Promise<void> = Promise.resolve()
function enqueueAigcUpload<T>(job: () => Promise<T>): Promise<T> {
  const run = aigcUploadChain.then(job, job)
  aigcUploadChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** 上传可选站点 / Key：默认沿用旧行为（国际 AI 站 + 国际站钱包 Key），三个创作板块显式传 cn。 */
export interface AigcUploadOpts {
  region?: "cn" | "intl"
  apiKey?: string
}

export async function uploadAigcMedia(file: File | Blob, fileType?: AigcUploadFileType, opts?: AigcUploadOpts): Promise<AigcUploadResponse>
export async function uploadAigcMedia(file: File | Blob, legacyFilename: string, opts?: AigcUploadOpts): Promise<string>
export async function uploadAigcMedia(
  file: File | Blob,
  second: string = "image",
  opts?: AigcUploadOpts,
): Promise<AigcUploadResponse | string> {
  return enqueueAigcUpload(async () => {
  const legacyCall = !(AIGC_UPLOAD_FILE_TYPES as readonly string[]).includes(second)
  const legacyFilename = legacyCall ? second : ""
  const fileType: AigcUploadFileType = legacyCall
    ? (AIGC_UPLOAD_FILE_TYPES.find((t) => file.type.startsWith(`${t}/`)) ?? "image")
    : (second as AigcUploadFileType)
  const base = getPocketBaseUrl()
  const headers: Record<string, string> = { ...vibexAuthHeaders() }
  // 默认沿用旧行为（国际 AI 站 + 同一站点的钱包 Key）；传 opts 时上传与提交必须用同一站点、同一把 Key。
  const uploadRegion: "cn" | "intl" = opts?.region === "cn" ? "cn" : "intl"
  headers["X-Rh-Region"] = uploadRegion
  if (pb.authStore.token) headers.Authorization = pb.authStore.token
  try {
    const key = String(opts?.apiKey || getAiWalletKey(loadRhConfig()) || "").trim()
    if (key) {
      headers["X-Rh-Api-Key"] = key
      headers.Authorization = `Bearer ${key}`
    }
  } catch {
    /* ignore malformed local settings */
  }
  // 必须带 ASCII filename：中文/特殊文件名会让上游 RH 报 failed to parse multipart form (EMaster)
  const ensureUploadName = (): string => {
    const mime = String((file as Blob).type || "").toLowerCase()
    const kind = String(fileType || "image")
    let ext = "jpg"
    if (mime.includes("png")) ext = "png"
    else if (mime.includes("webp")) ext = "webp"
    else if (mime.includes("gif")) ext = "gif"
    else if (mime.includes("mp4") || kind === "video") ext = "mp4"
    else if (mime.includes("audio") || kind === "audio") ext = "mp3"
    else if (mime.includes("jpeg") || mime.includes("jpg")) ext = "jpg"
    else {
      // 从原名猜扩展名，但最终文件名仍用 ASCII
      const raw = String(legacyFilename || (file instanceof File ? file.name : "") || "")
      const m = raw.match(/\.([A-Za-z0-9]{2,8})$/)
      if (m) {
        ext = m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase()
        if (!/^[a-z0-9]+$/.test(ext)) {
          ext = kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "jpg"
        }
      }
    }
    return `upload-${Date.now()}-${Math.floor(Math.random() * 1e6)}.${ext}`
  }
  const uploadFilename = ensureUploadName()
  // 再包一层 File，确保部分 WebView 不会丢掉第三参 filename
  const uploadBlob: Blob =
    file instanceof File
      ? new File([file], uploadFilename, { type: file.type || (fileType === "image" ? "image/jpeg" : file.type) })
      : new File([file], uploadFilename, { type: (file as Blob).type || "application/octet-stream" })
  const doPost = (path: string) => {
    const form = new FormData()
    form.append("fileType", fileType)
    form.append("file", uploadBlob, uploadFilename)
    // 不要设 Content-Type，让浏览器自动带 multipart boundary
    // 每次重试都重建 FormData，避免某些运行时消费 body 后二次发送空包
    return fetch(`${base}${path}`, { method: "POST", credentials: "include", headers, body: form })
  }

  // 预览网关 / 上游瞬时 5xx / 连接断开常见，上传必须短退避重试
  const maxAttempts = 6
  let res: Response | null = null
  let lastNetErr: unknown = null
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const path =
      legacyAigcUploadRoute === true ? "/api/aigc/media/upload" : "/api/aigc/upload"
    try {
      res = await doPost(path)
    } catch (netErr) {
      lastNetErr = netErr
      if (attempt < maxAttempts - 1) {
        await sleep(450 + attempt * 550)
        continue
      }
      throw Object.assign(
        new Error(
          "图片上传通道中断，请稍后重试（大图会自动压缩；若刚刷新页面请等 2 秒再试）",
        ),
        { status: 0, cause: netErr },
      )
    }

    if (res.status === 404 && legacyAigcUploadRoute === null) {
      legacyAigcUploadRoute = true
      try {
        res = await doPost("/api/aigc/media/upload")
      } catch (netErr) {
        lastNetErr = netErr
        if (attempt < maxAttempts - 1) {
          await sleep(350 + attempt * 400)
          continue
        }
        throw Object.assign(
          new Error(
            "图片上传通道中断，请稍后重试（大图会自动压缩；若刚刷新页面请等 2 秒再试）",
          ),
          { status: 0, cause: netErr },
        )
      }
      if (res.status === 404) legacyAigcUploadRoute = null
    }

    if (res.status === 412) {
      // 老契约调用方靠 .status === 412 识别"需要重新登录", 保持该语义。
      throw Object.assign(new Error("login_required"), { status: 412 })
    }

    if (isTransientHttpStatus(res.status) && attempt < maxAttempts - 1) {
      await sleep(450 + attempt * 550)
      continue
    }
    break
  }

  if (!res) {
    throw Object.assign(
      new Error(
        lastNetErr instanceof Error && !/failed to fetch/i.test(lastNetErr.message)
          ? lastNetErr.message
          : "图片上传通道中断，请稍后重试（大图会自动压缩；若刚刷新页面请等 2 秒再试）",
      ),
      { status: 0, cause: lastNetErr },
    )
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    // PocketBase 直连被 Windows 安全策略拦截时，改走同一个本地 Vite
    // 进程的 RunningHub AI 代理。这样用户无需手动改防火墙，也不会把任务
    // 停在“上传参考图”阶段。
    if (isPocketBaseExternalNetworkFailure(text)) {
      const directHeaders: Record<string, string> = {}
      try {
        const key = String(opts?.apiKey || getAiWalletKey(loadRhConfig()) || "").trim()
        if (key) directHeaders.Authorization = `Bearer ${key}`
      } catch { /* ignore malformed local settings */ }
      const directForm = new FormData()
      directForm.append("fileType", fileType)
      directForm.append("file", uploadBlob, uploadFilename)
      const directRes = await fetch(rhAiProxyUrl("/media/upload/binary", uploadRegion), {
        method: "POST",
        headers: directHeaders,
        body: directForm,
        signal: undefined,
      })
      if (directRes.ok) {
        const directData = (await directRes.json()) as AigcUploadResponse
        if (!directData.download_url && directData.downloadUrl) directData.download_url = directData.downloadUrl
        if (!directData.downloadUrl && directData.download_url) directData.downloadUrl = directData.download_url
        if (!directData.fileName) directData.fileName = uploadFilename
        if (legacyCall) return directData.downloadUrl || directData.download_url || ""
        return directData
      }
      const directText = await directRes.text().catch(() => "")
      throw Object.assign(new Error(directText || `AIGC upload failed: HTTP ${directRes.status}`), {
        status: directRes.status,
        body: directText,
      })
    }
    let detail = ""
    try {
      const j = text ? JSON.parse(text) : null
      detail = String(j?.message || j?.error || "").trim()
    } catch {
      detail = text.slice(0, 200)
    }
    const low = `${detail} ${text}`.toLowerCase()
    const friendly =
      /failed to parse multipart form|multipart form|emaster/.test(low)
        ? "图片上传格式被拒绝，请换 JPG/PNG 或稍后再试"
        : detail
          ? detail
          : `AIGC upload failed: HTTP ${res.status}`
    throw Object.assign(new Error(friendly), {
      status: res.status,
      body: text,
    })
  }
  const data = (await res.json()) as AigcUploadResponse
  // 老路由只返回 { ok, downloadUrl }; 补齐新契约字段, 让两代后端对调用方无差别。
  if (!data.download_url && data.downloadUrl) data.download_url = data.downloadUrl
  if (!data.downloadUrl && data.download_url) data.downloadUrl = data.download_url
  if (!data.fileName) data.fileName = uploadFilename || legacyFilename || (file instanceof File ? file.name : "upload.bin")
  if (legacyCall) return data.downloadUrl || data.download_url || ""
  return data
  })
}

// AI 应用媒体上传: 浏览器原生 FormData 把文件以二进制直传给后端, 后端用 Go 原生
// $filesystem.fileFromMultipart() 拿文件, 完全跳过 base64。**视频/音频/大图必须走这个**——
// 不要再用 fileToDataUrl 把几十 MB 视频转 base64 塞 JSON: Goja 单线程逐字符解码会锁死 PB → 502/524。
// 本文件是 publish-aigc-auth-scan 的唯一豁免文件, 这里裸 fetch 合规;
// 不要手动设 Content-Type, 让浏览器自动带 multipart boundary (buildHeaders 会设 json, 故这里手搓 header)。
export async function uploadAiAppMedia(
  slug: string,
  file: File,
  fileType: "image" | "audio" | "video",
): Promise<AiAppUploadResponse> {
  const base = getPocketBaseUrl()
  const url = `${base}/api/aigc/ai-app/${slug}/upload?fileType=${encodeURIComponent(fileType)}`
  const headers: Record<string, string> = { ...vibexAuthHeaders() }
  if (pb.authStore.token) headers.Authorization = pb.authStore.token
  const maxAttempts = 4
  let res: Response | null = null
  let lastNetErr: unknown = null
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // 每次重试重建 FormData，避免 body 被消费
    const form = new FormData()
    form.append("fileType", fileType)
    form.append("file", file)
    try {
      res = await fetch(url, { method: "POST", credentials: "include", headers, body: form })
    } catch (netErr) {
      lastNetErr = netErr
      if (attempt < maxAttempts - 1) {
        await sleep(350 + attempt * 400)
        continue
      }
      throw Object.assign(
        new Error(
          "图片上传通道中断，请稍后重试（大图会自动压缩；若刚刷新页面请等 2 秒再试）",
        ),
        { status: 0, cause: netErr },
      )
    }
    if (res.status === 412) {
      throw Object.assign(new Error("login_required"), { status: 412 })
    }
    if (isTransientHttpStatus(res.status) && attempt < maxAttempts - 1) {
      await sleep(350 + attempt * 400)
      continue
    }
    break
  }
  if (!res) {
    throw Object.assign(
      new Error(lastNetErr instanceof Error ? lastNetErr.message : "Failed to fetch"),
      { status: 0, cause: lastNetErr },
    )
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw Object.assign(new Error(`AI app upload failed: HTTP ${res.status}`), {
      status: res.status,
      body: text,
    })
  }
  return (await res.json()) as AiAppUploadResponse
}

// 共享 poll 循环, 被 callAigcAndPoll (提交后立即 poll) 和 resumeAigcJob (对已有 jobId 恢复 poll,
// 例如页面挂载时接着跑 loadAigcHistory() 里状态还是 running 的任务) 复用 —— 两者的轮询/超时/错误
// 映射语义必须完全一致, 不要各写一份容易漂移。
// opts.rhTaskId / opts.model 只用于成功时回填 AigcSuccess.rhTaskId/model 展示字段, 不影响请求本身
// (poll 请求只需要 jobId/taskId, 后端会自己查表拿 rh_task_id)。
async function pollAigcToResult(
  taskId: string,
  opts: {
    pollIntervalMs?: number
    deadlineMs?: number
    signal?: AbortSignal
    rhTaskId?: string
    model?: string
    apiKey?: string
    region?: "cn" | "intl"
    directRhTask?: boolean
  },
): Promise<AigcResult> {
  const defaultDeadline = _isLongRunningModel(opts.model || "") ? 30 * 60_000 : 8 * 60_000
  const pollFlat = `/api/aigc/jobs/${encodeURIComponent(taskId)}/poll`
  // 老代际 poll 路由带模型名; resume 场景 item.model 缺失时无法构造, 降级不可用
  const pollLegacy = opts.model
    ? `/api/aigc/${encodeURIComponent(opts.model)}/jobs/${encodeURIComponent(taskId)}/poll`
    : null
  const deadline = Date.now() + (opts.deadlineMs ?? defaultDeadline)
  let interval = opts.pollIntervalMs ?? 2500
  // 后端进程挂掉 / 重启时 fetch 会一直抛网络错，旧逻辑直接 continue 空转到 8 分钟 deadline：
  // 用户看到"生成中"卡几分钟，其实 RH 早就出图了。连续失败超过阈值就明确报错。
  let consecutiveErrors = 0
  const MAX_CONSECUTIVE_ERRORS = 6
  const serviceDownError =
    "服务连接中断（任务可能仍在后台生成），请稍后重试；恢复后刷新页面即可找回结果"

  while (Date.now() < deadline) {
    if (opts.signal?.aborted) {
      return { status: "failed", taskId, errorKind: "aborted", error: "aborted" }
    }
    await new Promise((r) => setTimeout(r, interval))
    interval = Math.min(interval + 500, 5000)

    let pollRes: Response
    try {
      pollRes = opts.directRhTask
        ? await pollViaRhAiProxy(String(opts.rhTaskId || taskId), String(opts.apiKey || ""), opts.signal, opts.region)
        : await fetchAigcRoute(pollFlat, pollLegacy, {
            method: "POST",
            credentials: "include",
            headers: buildHeaders(opts.apiKey, opts.region),
            body: "{}",
            signal: opts.signal,
          })
    } catch (e) {
      const aborted = (e as { name?: string })?.name === "AbortError"
      if (aborted) {
        return { status: "failed", taskId, errorKind: "aborted", error: "aborted" }
      }
      // 网络抖动 / PB 重启窗口 → 当作 RUNNING, 继续 poll；但连续失败太多次说明服务已断
      consecutiveErrors += 1
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        return { status: "failed", taskId, errorKind: "poll", error: serviceDownError }
      }
      continue
    }

    if (pollRes.status === 412) {
      const data = (await pollRes.json().catch(() => ({}))) as { error?: string; message?: string }
      return {
        status: "failed",
        taskId,
        errorKind: "login_required",
        error: data.message || "rh_login_required",
        needsLogin: true,
      }
    }
    // 两种代际路由都 404 = 后端根本没有这个 poll 路由, 快速失败, 不要空转到 deadline
    if (pollRes.status === 404) {
      return { status: "failed", taskId, errorKind: "poll", error: "poll route not found (HTTP 404)" }
    }
    if (!pollRes.ok) {
      // 5xx / 其它 4xx 当瞬时, 继续 poll；连续多次同样视为服务异常
      consecutiveErrors += 1
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        return { status: "failed", taskId, errorKind: "poll", error: serviceDownError }
      }
      continue
    }
    consecutiveErrors = 0

    const data = (await pollRes.json().catch(() => ({}))) as AigcPollResponse
    const status = String(data.status || "RUNNING").toUpperCase()
    if (status === "SUCCESS") {
      const outputs = data.outputs || []
      const media = outputs.filter((o) => !o.type || o.type === "image" || o.type === "video")
      const pool = media.length ? media : outputs
      // 多结果时避开 thumb/preview/small，优先更可能是原图的 URL（防 256 预览图冒充 2K）
      const score = (u: string) => {
        const s = String(u || "").toLowerCase()
        let n = 0
        if (/^https?:\/\//i.test(u)) n += 50
        if (/thumb|preview|small|_sm\b|\/256|\/512|thumbnail|icon/.test(s)) n -= 80
        if (/2048|4096|2k|4k|original|full|large|master/.test(s)) n += 30
        n += Math.min(40, Math.floor(s.length / 30))
        return n
      }
      const ranked = [...pool].sort((a, b) => score(String(b?.url || "")) - score(String(a?.url || "")))
      const best = ranked[0] || pool[0]
      return {
        status: "success",
        taskId,
        rhTaskId: opts.rhTaskId,
        outputs: ranked.length ? ranked : outputs,
        url: best?.url || "",
        model: data.model || opts.model,
        usage: data.usage,
      }
    }
    if (status === "FAILED" || status === "CANCEL") {
      const errMsg = (data.error || data.message || "task_failed") as string
      // RH 内容审核失败的固定特征 — 重试同 prompt 救不回, 必须用 content_audit 让前端
      // 显示"换个表达试试", 不能跟普通 poll 错混在一起
      const isContentAudit =
        /content security audit|内容安全审查|内容审查|审核未通过|content moderation/i.test(errMsg)
      return {
        status: "failed",
        taskId,
        errorKind: isContentAudit ? "content_audit" : "task_failed",
        error: errMsg,
        usage: data.usage,
      }
    }
    // RUNNING / QUEUED → 继续 loop
  }

  return { status: "failed", taskId, errorKind: "timeout", error: "poll timeout" }
}

// 提交 + 自动 poll, 一次调用拿到出图 / 视频 URL. 失败 / 超时 / 412 全部返回结构化 AigcResult, **不 throw**.
//
// 模型代码只需要:
//   const r = await callAigcAndPoll("nano-banana-pro", { prompt, ... })
//   if (r.status === "success") { /* r.url, r.outputs */ } else { /* r.error, r.errorKind, r.needsLogin? */ }
//
// modelName: RH 模型短名 (必须在后端 ALLOWED_MODELS 中)
//   实际请求路径: /api/aigc/submit(body.model) + /api/aigc/jobs/<taskId>/poll
// body: 模型专属字段, 跟 rh-openapi reference 对齐.
//   常见字段:
//     - prompt: string (文生图必填)
//     - aspectRatio: "1:1" | "3:4" | "16:9" 等
//     - resolution: "1k" | "2k" | "4k"  (具体取值看 reference)
//     - imageUrls: string[]  (图生图 / 图编辑必填, use uploadAigcMedia(file).downloadUrl or another public URL)
//     - duration / generateAudio / ratio / realPersonMode  (视频特有, 看 seedance reference)
//     - page: string  (推荐传页面 slug, 用于审计)
// opts.pollIntervalMs: 默认 2500ms, 每次 +500 至 5000ms 上限
// opts.deadlineMs: 默认 8 分钟 (image, 给 BananaPro 4k / 多参考图 + RH 队列繁忙留余量), **视频/音频/3D 模型自动延长到 30 分钟** (按 modelName 识别 seedance/sparkvideo/happyhorse/video/audio/music/3d/mesh 等)
// opts.signal: AbortSignal, 中止时 result 为 { status: "failed", errorKind: "aborted" }
export async function callAigcAndPoll(
  modelName: string,
  body: unknown,
  opts?: { pollIntervalMs?: number; deadlineMs?: number; signal?: AbortSignal; apiKey?: string; region?: "cn" | "intl" },
): Promise<AigcResult> {
  const submitFlat = `/api/aigc/submit`
  const submitLegacy = `/api/aigc/${encodeURIComponent(modelName)}/submit`
  const submitBody = { ...((body || {}) as Record<string, unknown>), model: modelName }

  // submit 撞 PB 热重载窗口 (1-2 秒) 时会拿到 connection refused / 5xx,
  // 这时不能直接 return failed (用户体验是"点生成没反应"), 等 1.5s retry, 最多 3 次.
  // 跟 poll 阶段的 fetch throw → continue 兜底对齐.
  let submitRes: Response | null = null
  let lastSubmitErr = ""
  for (let attempt = 0; attempt < 3; attempt++) {
    if (opts?.signal?.aborted) {
      return { status: "failed", errorKind: "aborted", error: "aborted" }
    }
    try {
      const r = await fetchAigcRoute(submitFlat, submitLegacy, {
        method: "POST",
        credentials: "include",
        headers: buildHeaders(opts?.apiKey, opts?.region),
        body: JSON.stringify(submitBody),
        signal: opts?.signal,
      })
      // 412 (登录态过期) 和 4xx (业务错) 不重试 — 重试也救不回来
      if (r.status === 412 || (r.status >= 400 && r.status < 500)) {
        submitRes = r
        break
      }
      // 5xx → 大概率 PB 热重载窗口或上游瞬时错, 重试
      if (!r.ok) {
        const text = await r.text().catch(() => "")
        lastSubmitErr = `submit HTTP ${r.status} ${text.slice(0, 200)}`
        if (attempt < 2) {
          await new Promise((res) => setTimeout(res, 1500))
          continue
        }
        submitRes = r
        break
      }
      // 2xx → 成功
      submitRes = r
      break
    } catch (e) {
      const aborted = (e as { name?: string })?.name === "AbortError"
      if (aborted) {
        return { status: "failed", errorKind: "aborted", error: "aborted" }
      }
      // 网络层错误 (connection refused / PB 进程没起 / DNS 等), 大概率 PB 热重载窗口
      lastSubmitErr = String((e as Error)?.message || e)
      if (attempt < 2) {
        await new Promise((res) => setTimeout(res, 1500))
        continue
      }
      return { status: "failed", errorKind: "submit", error: lastSubmitErr }
    }
  }

  if (!submitRes) {
    return { status: "failed", errorKind: "submit", error: lastSubmitErr || "submit failed" }
  }

  let directRhTask = false
  // PB 能正常响应，但其进程直连 RunningHub 被 Windows 拦截时，任务尚未真正提交。
  // 用本地 Vite 代理重发一次，避免前端误显示“生成中”却永远没有结果。
  if (!submitRes.ok && isPocketBaseExternalNetworkFailure(lastSubmitErr)) {
    try {
      const key = String(opts?.apiKey || getAiWalletKey(loadRhConfig()) || "").trim()
      const directRes = await submitViaRhAiProxy(modelName, submitBody, key, opts?.signal, opts?.region)
      if (directRes) {
        submitRes = directRes
        directRhTask = true
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") {
        return { status: "failed", errorKind: "aborted", error: "aborted" }
      }
    }
  }

  if (submitRes.status === 412) {
    const data = (await submitRes.json().catch(() => ({}))) as { error?: string; message?: string }
    return {
      status: "failed",
      errorKind: "login_required",
      error: data.message || "rh_login_required",
      needsLogin: true,
    }
  }
  if (!submitRes.ok) {
    const text = await submitRes.text().catch(() => "")
    let data: Partial<AigcSubmitResponse> | null = null
    try {
      data = JSON.parse(text || "{}") as Partial<AigcSubmitResponse>
    } catch {
      data = null
    }
    const businessErr = classifySubmitBusinessError(data, text.slice(0, 200))
    if (businessErr) return businessErr
    return {
      status: "failed",
      errorKind: "submit",
      error: `submit HTTP ${submitRes.status} ${text.slice(0, 200)}`,
    }
  }

  const sub = (await submitRes.json()) as AigcSubmitResponse
  const taskId = sub.taskId
  if (!taskId) {
    const businessErr = classifySubmitBusinessError(sub)
    if (businessErr) return businessErr
    return { status: "failed", errorKind: "submit", error: "submit returned no taskId" }
  }

  return pollAigcToResult(taskId, {
    pollIntervalMs: opts?.pollIntervalMs,
    deadlineMs: opts?.deadlineMs,
    signal: opts?.signal,
    rhTaskId: sub.rhTaskId,
    model: sub.model || modelName,
    apiKey: opts?.apiKey,
    region: opts?.region,
    directRhTask,
  })
}

// 恢复一个已提交、还没跑到终态的任务的 poll —— 用于页面挂载 (或用户手动点开"进行中"任务) 时,
// 把 loadAigcHistory() 里 status === "running" 的历史项接着跑完, 而不是让它在浏览器刷新/关闭重开后
// 就再也没人推进 (RH 那边任务其实早就跑完了, 只是没人来 poll 把结果写回 aigc_tasks)。
//
// 页面标准用法 (挂载时):
//   const items = await loadAigcHistory("nano-banana-pro")
//   const runningItems = items.filter((it) => it.status === "running")
//   runningItems.forEach((it) => {
//     // 先把 it 渲染成"进行中"卡片, 再后台续跑:
//     resumeAigcJob(it).then((r) => { /* 更新这张卡片: success → url, failed → error */ })
//   })
//
// 跟 callAigcAndPoll 的核心区别: 不需要重新 submit, 直接对已有 jobId 继续 poll。如果 RH 那边
// 早已完成, 第一次 poll 就会拿到终态并顺带把 PB 记录写成 success/failed —— 不会因为"用户来晚了"
// 就丢结果。deadline 仍按 item.model 是否为视频/音频等长任务模型选 8/30 分钟, 不是"从任务提交时刻
// 算起还剩多久", 而是"从这次 resume 调用开始, 最多再等这么久", 所以对一个已经跑了很久的任务重新
// resume 也不会立刻超时。
export async function resumeAigcJob(
  item: { jobId: string; model?: string },
  opts?: {
    pollIntervalMs?: number
    deadlineMs?: number
    signal?: AbortSignal
    apiKey?: string
    region?: "cn" | "intl"
  },
): Promise<AigcResult> {
  return pollAigcToResult(item.jobId, {
    pollIntervalMs: opts?.pollIntervalMs,
    deadlineMs: opts?.deadlineMs,
    signal: opts?.signal,
    model: item.model,
    apiKey: opts?.apiKey,
    region: opts?.region,
  })
}

// ============ AI 应用 (rh-app) 的提交/轮询/恢复 helper, 与标准模型的 callAigcAndPoll /
// resumeAigcJob / formatAigcFailureMessage 完全对称。页面不要自己写 while poll 循环。 ============

export interface AiAppPollOpts {
  // 默认 3000ms, 与旧版 useAiAppPage 模板行为一致
  pollIntervalMs?: number
  // 默认 60 分钟 (AI 应用是整条 workflow, 常远慢于单模型调用)
  deadlineMs?: number
  signal?: AbortSignal
}

function aiAppFailure(code: string, message: string, jobId: string, retryable = false): AiAppRunResponse {
  return {
    ok: false,
    version: "rh-ai-app.v1",
    state: "failed",
    job: { jobId, taskId: "", state: "failed" },
    outputs: [],
    results: [],
    error: { code, message, retryable },
  }
}

// 共享 poll 循环, 被 callAiAppAndPoll (提交后立即 poll) 和 resumeAiAppJob (对已有 jobId 恢复 poll)
// 复用。终态一律以 AiAppRunResponse 形式返回, **不 throw**:
// - 超时       → error.code = "TIMEOUT"
// - 连续断网   → error.code = "NETWORK"
// - 取消       → error.code = "ABORTED"
// - 412/登录错 → error.code = "RH_LOGIN_REQUIRED" (页面据此翻 needsRhLogin)
async function pollAiAppToResult(slug: string, jobId: string, opts?: AiAppPollOpts): Promise<AiAppRunResponse> {
  const interval = opts?.pollIntervalMs ?? 3000
  const deadline = Date.now() + (opts?.deadlineMs ?? 60 * 60_000)
  let consecutiveFails = 0
  while (true) {
    if (opts?.signal?.aborted) return aiAppFailure("ABORTED", "已取消", jobId)
    if (Date.now() > deadline) return aiAppFailure("TIMEOUT", "生成超时, 请重试", jobId, true)
    await new Promise((r) => setTimeout(r, interval))
    try {
      const pollRes = await callAiApp<AiAppRunResponse>(`/api/aigc/ai-app/${slug}/jobs/${encodeURIComponent(jobId)}/poll`, {})
      consecutiveFails = 0
      if (pollRes.state === "succeeded" || pollRes.state === "failed" || pollRes.state === "partial") {
        return pollRes
      }
      // queued / running → 继续 loop
    } catch (e) {
      const status = (e as { status?: number })?.status
      const msg = String((e as Error)?.message || e)
      if ((e as { name?: string })?.name === "AbortError") return aiAppFailure("ABORTED", "已取消", jobId)
      if (status === 412 || msg.toLowerCase().includes("login")) {
        return aiAppFailure("RH_LOGIN_REQUIRED", "RunningHub 登录态已过期, 请重新登录", jobId)
      }
      consecutiveFails++
      if (consecutiveFails >= 5) {
        return aiAppFailure("NETWORK", "网络连接不稳定, 请检查网络后重试", jobId, true)
      }
    }
  }
}

// 提交 AI 应用 run + 自动 poll 到终态, 一次调用拿到 outputs。失败/超时/412 全部返回结构化
// AiAppRunResponse (state === "failed" + error), **不 throw**。
// 页面标准用法:
//   const r = await callAiAppAndPoll(SLUG, runBody)
//   if (r.state === "succeeded") { /* r.outputs, r.usage */ }
//   else { setErrorMsg(formatAiAppFailureMessage(r)); if (r.error?.code === "RH_LOGIN_REQUIRED") setNeedsRhLogin(true) }
export async function callAiAppAndPoll(slug: string, body: unknown, opts?: AiAppPollOpts): Promise<AiAppRunResponse> {
  let submitRes: AiAppRunResponse
  try {
    submitRes = await callAiApp<AiAppRunResponse>(`/api/aigc/ai-app/${slug}/run`, body)
  } catch (e) {
    const status = (e as { status?: number })?.status
    const msg = String((e as Error)?.message || e)
    if (status === 412 || msg.toLowerCase().includes("login")) {
      return aiAppFailure("RH_LOGIN_REQUIRED", "RunningHub 登录态已过期, 请重新登录", "")
    }
    return aiAppFailure("SUBMIT_FAILED", msg || "提交失败, 请重试", "", true)
  }
  if (submitRes.error?.code?.startsWith("APIKEY") || submitRes.error?.message?.includes("login")) {
    return aiAppFailure("RH_LOGIN_REQUIRED", submitRes.error?.message || "RunningHub 登录态已过期, 请重新登录", "")
  }
  const jobId = submitRes.job?.jobId
  if (!jobId) {
    // 同步完成 (部分 AI 应用 run 直接带 outputs 返回终态)
    if (submitRes.state === "succeeded" || submitRes.state === "failed") return submitRes
    return aiAppFailure(submitRes.error?.code || "SUBMIT_FAILED", submitRes.error?.message || "提交失败, 请重试", "", true)
  }
  return pollAiAppToResult(slug, jobId, opts)
}

// 恢复一个已提交、还没跑到终态的 AI 应用任务的 poll —— 用于页面挂载 (或用户手动点开"进行中"任务)
// 时, 把 history 里 status === "running" 的历史项接着跑完, 而不是让它在浏览器刷新/关闭重开后
// 就再也没人推进 (RH 那边任务其实早就跑完了, 只是没人来 poll 把结果写回 aigc_tasks)。
// 页面标准用法 (挂载时):
//   const r = await callAiApp<{ ok: boolean; items?: AigcHistoryItem[] }>(`/api/aigc/ai-app/${SLUG}/history`, {})
//   r.items?.filter((it) => it.status === "running").forEach((it) => {
//     // 先把 it 渲染成"进行中"卡片, 再后台续跑:
//     resumeAiAppJob(SLUG, it).then((res) => { /* 更新这张卡片: succeeded → url, failed → error */ })
//   })
// deadline 从这次 resume 调用开始计, 对已跑很久的任务重新 resume 不会立刻超时。
export async function resumeAiAppJob(
  slug: string,
  item: { jobId: string },
  opts?: AiAppPollOpts,
): Promise<AiAppRunResponse> {
  return pollAiAppToResult(slug, item.jobId, opts)
}

const AI_APP_ERROR_MESSAGES_ZH: Record<string, string> = {
  RH_LOGIN_REQUIRED: "RunningHub 登录态已过期, 请重新登录",
  TIMEOUT: "AI 生成超时 (可能服务器繁忙), 请稍后重试",
  NETWORK: "网络连接不稳定, 请检查网络后重试",
  ABORTED: "已取消",
  SUBMIT_FAILED: "提交生成任务失败 (网络或服务器繁忙), 请稍后重试",
}

// AiAppRunResponse 失败分支 → 中文详情的默认安全格式化, 镜像 formatAigcFailureMessage。
// 对**所有**错误码都把 RunningHub 返回的真实原因拼在中文文案后面 (除非与基础文案重复), 不做
// 白名单挑着拼 —— 白名单漏掉的分支会把 RH 真实报错 (如 "音频时长过短") 吞掉。
// 页面处理失败分支时直接调用这个函数, 不要自己按 error.code 写一份映射。
export function formatAiAppFailureMessage(res: AiAppRunResponse): string {
  const code = String(res.error?.code || "")
  const raw = String(res.error?.message || "")
  const hay = `${code} ${raw}`.toLowerCase()
  let base = AI_APP_ERROR_MESSAGES_ZH[code] || ""
  if (!base) {
    if (code.startsWith("APIKEY") || hay.includes("login")) base = AI_APP_ERROR_MESSAGES_ZH.RH_LOGIN_REQUIRED
    else if (hay.includes("insufficient") || hay.includes("balance") || hay.includes("余额") || hay.includes("点数") || hay.includes("积分")) base = "RunningHub 账户余额不足, 请充值后重试"
    else if (/content security audit|内容安全审查|内容审查|审核未通过|content moderation/i.test(raw)) base = "内容审核未通过"
    else base = "生成失败, 请稍后重试或换个 prompt"
  }
  if (raw && raw !== base) return `${base}: ${raw}`
  return base
}

// 加载当前 RH 用户在该模型下的历史任务 (默认按 -created 倒序). 用于页面挂载时恢复历史:
// 把最近一张成功结果 (status === "success" && resultUrl) 恢复到主展示区, 避免刷新后空白。
//   const items = await loadAigcHistory("nano-banana-pro")
//   const last = items.find((it) => it.status === "success" && it.resultUrl)
//   if (last) setResultUrl(last.resultUrl)
// 失败时返回 [] (不 throw), 让页面优雅降级到空历史。
export async function loadAigcHistory(
  modelName: string,
  opts?: AigcHistoryQuery,
): Promise<AigcHistoryItem[]> {
  try {
    const res = await fetchAigcRoute(`/api/aigc/history`, `/api/aigc/${encodeURIComponent(modelName)}/history`, {
      method: "POST",
      credentials: "include",
      headers: buildHeaders(),
      body: JSON.stringify({
        page: opts?.page ?? 1,
        perPage: opts?.perPage ?? 20,
        status: opts?.status,
        favorite: opts?.favorite,
        category: opts?.category,
        minRating: opts?.minRating,
        sort: opts?.sort,
        model: modelName,
      }),
      signal: opts?.signal,
    })
    if (!res.ok) return []
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; items?: AigcHistoryItem[] }
    return Array.isArray(data.items) ? data.items : []
  } catch {
    return []
  }
}

export async function updateAigcHistoryItem(
  modelName: string,
  jobId: string,
  patch: AigcHistoryPatch,
): Promise<AigcHistoryItem | null> {
  const res = await fetchAigcRoute(
    `/api/aigc/history/${encodeURIComponent(jobId)}/update`,
    `/api/aigc/${encodeURIComponent(modelName)}/history/${encodeURIComponent(jobId)}/update`,
    {
      method: "POST",
      credentials: "include",
      headers: buildHeaders(),
      body: JSON.stringify({ ...patch, model: modelName }),
    },
  )
  if (!res.ok) return null
  const data = (await res.json().catch(() => ({}))) as { item?: AigcHistoryItem }
  return data.item || null
}

export async function deleteAigcHistoryItem(modelName: string, jobId: string): Promise<boolean> {
  const res = await fetchAigcRoute(
    `/api/aigc/history/${encodeURIComponent(jobId)}/delete`,
    `/api/aigc/${encodeURIComponent(modelName)}/history/${encodeURIComponent(jobId)}/delete`,
    {
      method: "POST",
      credentials: "include",
      headers: buildHeaders(),
      body: JSON.stringify({ model: modelName }),
    },
  )
  if (!res.ok) return false
  const data = (await res.json().catch(() => ({}))) as { deleted?: boolean }
  return !!data.deleted
}

export async function listAigcModels(): Promise<AigcModelInfo[]> {
  const res = await fetch(`${getPocketBaseUrl()}/api/aigc/models`, {
    method: "GET",
    credentials: "include",
    headers: buildHeaders(),
  })
  if (!res.ok) return []
  const data = (await res.json().catch(() => ({}))) as { models?: AigcModelInfo[] }
  return Array.isArray(data.models) ? data.models : []
}

export async function listRunningHubAiModels(): Promise<AigcModelInfo[]> {
  try {
    const res = await fetch(`${getPocketBaseUrl()}/api/aigc/runninghub-ai/models`, {
      method: "GET",
      credentials: "include",
      headers: buildHeaders(),
    })
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { models?: AigcModelInfo[] }
      if (Array.isArray(data.models)) return data.models
    }
  } catch {
    /* fall back to the existing local catalog */
  }
  return listAigcModels()
}

// listAigcModels() 的便捷查找: 拿到单个模型的参数契约 (scalar_params 的 enum/required/default,
// media_params 的 multiple/max_num), 用于页面挂载时驱动分辨率/比例/多图上传等控件的渲染。
// 找不到时返回 null —— 调用方应回退到"只渲染主文本输入", 不要因此崩溃或整页报错。
export async function getAigcModelInfo(modelName: string): Promise<AigcModelInfo | null> {
  const models = await listAigcModels()
  return models.find((m) => m.model === modelName) || null
}

// 多图/多文件上传的标准通路 —— media_params.multiple=true 的参数 (如图生图 imageUrls) 必须走这个,
// 不能只接单图。逐个错峰 (~300ms) 发起, 避免同一时刻打满 /api/aigc/upload; 单个文件上传失败会被
// 跳过而不是让整批失败。opts.maxCount 通常传契约里的 max_num, 超出的文件直接截断丢弃。
// 返回的 downloadUrl 顺序对应输入 files 里成功项的相对顺序 (失败项被过滤掉, 不占位)。
export async function uploadAigcMediaFiles(
  files: File[],
  fileType: "image" | "audio" | "video" | "zip" = "image",
  opts?: { maxCount?: number },
): Promise<string[]> {
  const capped = opts?.maxCount ? files.slice(0, opts.maxCount) : files
  const results = await Promise.all(
    capped.map(
      (file, i) =>
        new Promise<string>((resolve) => {
          setTimeout(() => {
            uploadAigcMedia(file, fileType)
              .then((res) => resolve(res.downloadUrl || ""))
              .catch(() => resolve(""))
          }, i * 300)
        }),
    ),
  )
  return results.filter((url) => !!url)
}

// 标准模型价格预估: body 跟提交 callAigcAndPoll(modelName, body) 时完全一样的参数即可 (会自动加
// model 字段)。**从不 throw**, 网络错误/端点不存在/模型不允许都归一成 { ok: false }。
// 页面用法: 参数变化时 debounce (~500ms) 调用一次, 更新生成按钮旁的预计费用徽标;
// ok:false 或 estimatedPrice 缺失时隐藏徽标, 绝不能因为预估失败而挡住用户点击生成。
export async function previewAigcPrice(
  modelName: string,
  body: unknown,
  signal?: AbortSignal,
  opts?: { region?: "cn" | "intl"; apiKey?: string },
): Promise<AigcPricePreview> {
  try {
    // 走统一路由层：含 5xx 短重试；询价失败只隐藏徽标，绝不抛错
    const payload = JSON.stringify({
      ...((body || {}) as Record<string, unknown>),
      model: modelName,
    })
    let lastStatus = 0
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchAigcRoute("/api/aigc/price-preview", null, {
          method: "POST",
          credentials: "include",
          // 默认沿用国际站；调用方可传 region/apiKey，让询价与提交走同一站点、同一把 Key。
          headers: buildHeaders(opts?.apiKey, opts?.region ?? "intl"),
          body: payload,
          signal,
        })
        lastStatus = res.status
        if (res.ok) {
          return (await res.json().catch(() => ({ ok: false }))) as AigcPricePreview
        }
        if (!isTransientHttpStatus(res.status) || attempt === 2) {
          return { ok: false, message: `HTTP ${res.status}` }
        }
        await sleep(300 + attempt * 400)
      } catch (netErr) {
        if (attempt === 2) {
          return { ok: false, message: String((netErr as Error)?.message || netErr) }
        }
        await sleep(300 + attempt * 400)
      }
    }
    return { ok: false, message: lastStatus ? `HTTP ${lastStatus}` : "price_preview_unavailable" }
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message || e) }
  }
}

// AI 应用价格预估: body 跟提交 callAiApp(.../run, body) 时完全一样的参数 (manifest.fields[].key
// 逐个平铺在顶层)。AI 应用没有固定单价, RH price-preview 端点未必覆盖这类任务, 失败(含 404)一律
// 归一成 { ok: false } —— 页面应隐藏价格徽标, 改显示"按 RunningHub 实际扣费", 不阻塞提交。
export async function previewAiAppPrice(slug: string, body: unknown): Promise<AigcPricePreview> {
  try {
    return await callAiApp<AigcPricePreview>(`/api/aigc/ai-app/${slug}/price-preview`, body)
  } catch (e) {
    return { ok: false, message: String((e as Error)?.message || e) }
  }
}

export async function updateAiAppHistoryItem(
  slug: string,
  jobId: string,
  patch: AigcHistoryPatch,
): Promise<AigcHistoryItem | null> {
  const res = await callAiApp<{ ok: boolean; item?: AigcHistoryItem }>(
    `/api/aigc/ai-app/${slug}/history/${encodeURIComponent(jobId)}/update`,
    patch,
  )
  return res.item || null
}

export async function deleteAiAppHistoryItem(slug: string, jobId: string): Promise<boolean> {
  const res = await callAiApp<{ ok: boolean; deleted?: boolean }>(
    `/api/aigc/ai-app/${slug}/history/${encodeURIComponent(jobId)}/delete`,
    {},
  )
  return !!res.deleted
}

/**
 * 跨域结果图/视频下载。直接用 a.href + a.download 对跨域 URL 无效(浏览器忽略
 * download 属性, 退化成新标签打开), 必须先 fetch 拿 blob, 再用本地 blob URL 触发下载。
 */
export async function downloadAigcResult(url: string, filename?: string): Promise<void> {
  try {
    const res = await fetch(url)
    const blob = await res.blob()
    const ext = blob.type.includes("video")
      ? "mp4"
      : blob.type.includes("png")
      ? "png"
      : "jpg"
    const name = filename ?? `result-${Date.now()}.${ext}`
    const blobUrl = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = blobUrl
    a.download = name
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(blobUrl)
  } catch {
    window.open(url, "_blank") // 兜底: 至少能看到
  }
}

// ---- 历史代际兼容导出（新代码不要使用, 上传请用 uploadAigcMedia / uploadAiAppMedia）----
// 2026-06 一代 lib 的页面代码 import { uploadRefImage(s) }（base64 dataURL 上传）。
// 发布刷新（rh_vc_deploy 把旧 lib 刷成本模板）要求本文件导出面是全部历史拷贝的
// 超集，否则 vite build 失败触发回滚保险丝，连 rhLogin.ts 一起退回旧版，沙箱域
// (*.apps.vibex.cn) 登录态直接失效（真实事故: prompt.apps.vibex.cn）。这里用当前
// 上传链路实现同签名薄包装：dataURL → File → uploadAigcMedia（multipart）。
export async function uploadRefImage(
  dataUrl: string,
): Promise<{ download_url: string; fileName: string }> {
  const blob = await (await fetch(dataUrl)).blob()
  const ext = (blob.type.split("/")[1] || "png").split("+")[0]
  const file = new File([blob], `ref-${Date.now()}.${ext}`, { type: blob.type || "image/png" })
  const res = await uploadAigcMedia(file, "image")
  return { download_url: res.download_url || res.downloadUrl || "", fileName: res.fileName || "" }
}

// 批量版本: 与老签名一致, 并发上传, 任意一张失败整体抛错。
export async function uploadRefImages(
  dataUrls: string[],
): Promise<Array<{ download_url: string; fileName: string }>> {
  return Promise.all(dataUrls.map((u) => uploadRefImage(u)))
}

// 相对路径 → 当前 origin 绝对 URL（老代际导出, persistMediaUrl 依赖）。
export function toAbsoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  if (typeof window === "undefined") return path
  return `${window.location.origin}${path}`
}

// 老代际"外链落地到 PB media_assets"接口（/api/media/persist 是老 pb_hooks 路由,
// 发布刷新不动 app 已装的 hooks, 所以端点仍在）。失败一律返回原 URL 不阻塞主流程。
export async function persistMediaUrl(url: string, kind: string): Promise<string> {
  if (!url) return url
  if (url.includes("/api/files/media_assets/")) return toAbsoluteUrl(url)
  const base = getPocketBaseUrl()
  try {
    const res = await fetch(`${base}/api/media/persist`, {
      method: "POST",
      credentials: "include",
      headers: buildHeaders(),
      body: JSON.stringify({ url, kind }),
    })
    if (!res.ok) return url
    const data = (await res.json().catch(() => null)) as { ok?: boolean; url?: string } | null
    if (data?.ok && data.url) return toAbsoluteUrl(`${base}${data.url}`)
  } catch {
    // 落地失败时先用原 URL 不阻塞主流程
  }
  return url
}

export async function persistMediaUrls(urls: string[], kind: string): Promise<string[]> {
  return Promise.all(urls.map((u) => persistMediaUrl(u, kind)))
}
