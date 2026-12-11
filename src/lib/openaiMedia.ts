// 外部 OpenAI 兼容渠道生图客户端
// 对齐 gpt-best 等网关文档（https://gpt-best.apifox.cn）：
//   1) 同步：POST /v1/images/generations  JSON {model,prompt,size,aspect_ratio,image[]}
//   2) 异步：同一接口 + query async=true  -> {task_id}；GET /v1/images/tasks/{task_id}
//   3) 编辑：POST /v1/images/edits  multipart form (image/prompt/model[/size])
//   4) 兼容旧 media 协议：/v1/media/generate + /v1/media/status
//
// 浏览器一律经后端 /api/openai-proxy/* 转发，避免 CORS。

import { getPocketBaseUrl } from "./pb"
import { vibexAuthHeaders } from "./rhLogin"

function proxyBase(): string {
  return `${getPocketBaseUrl().replace(/\/+$/, "")}/api/openai-proxy`
}

function friendlyFetchError(err: unknown, fallback: string): Error {
  const msg = err instanceof Error ? err.message : String(err || "")
  const low = msg.toLowerCase()
  if (
    low.includes("failed to fetch") ||
    low.includes("networkerror") ||
    low.includes("load failed") ||
    low.includes("network request failed") ||
    (err instanceof TypeError && low.includes("fetch"))
  ) {
    return new Error(
      "无法连接外部渠道（可能是跨域、地址错误或网络不通）。已改为经服务端转发；若仍失败请检查 API 设置里的地址与密钥",
    )
  }
  if (low.includes("aborted") || (err instanceof DOMException && err.name === "AbortError")) {
    return new DOMException("已取消", "AbortError")
  }
  return err instanceof Error ? err : new Error(msg || fallback)
}

async function proxyJson(
  path: string,
  body: Record<string, unknown>,
  opts?: { signal?: AbortSignal },
): Promise<{ ok: boolean; status: number; data: any; rawText: string }> {
  const url = `${proxyBase()}${path.startsWith("/") ? path : `/${path}`}`
  let resp: Response
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...vibexAuthHeaders(),
      },
      body: JSON.stringify(body),
      signal: opts?.signal,
    })
  } catch (e) {
    throw friendlyFetchError(e, "外部渠道请求失败")
  }
  const rawText = await resp.text().catch(() => "")
  let data: any = null
  try {
    data = rawText ? JSON.parse(rawText) : null
  } catch {
    data = null
  }
  return { ok: resp.ok, status: resp.status, data, rawText }
}

function extractUpstreamError(data: any, rawText: string, status: number, fallback: string): string {
  const pick = (v: unknown): string => {
    if (v == null) return ""
    if (typeof v === "string") return v.trim()
    if (typeof v === "number" || typeof v === "boolean") return String(v)
    if (typeof v === "object") {
      const o = v as Record<string, unknown>
      return pick(o.message || o.msg || o.error || o.detail || o.error_description || o.fail_reason)
    }
    return ""
  }

  if (data && typeof data === "object") {
    const nested =
      pick(data.message) ||
      pick(data.msg) ||
      pick(data.errorMsg) ||
      pick(data.error_description) ||
      pick(data.detail) ||
      pick(data.fail_reason) ||
      pick((data as any).data?.fail_reason) ||
      pick(data.error) ||
      (Array.isArray((data as any).errors) ? pick((data as any).errors[0]) : "")
    if (nested) {
      if (/^bad gateway$/i.test(nested) || nested === "502") {
        return `${fallback}：外部渠道网关异常（HTTP 502），请检查 API 地址/密钥，或稍后再试`
      }
      return nested
    }
  }

  const raw = String(rawText || "").trim()
  if (raw) {
    if (/<\s*html|bad gateway|cloudflare/i.test(raw)) {
      return `${fallback}：外部渠道网关异常（HTTP ${status || 502}），请检查渠道是否可用`
    }
    return raw.slice(0, 280)
  }

  if (status === 401 || status === 403) return `${fallback}：外部渠道鉴权失败，请检查 API 密钥`
  if (status === 404) return `${fallback}：外部渠道接口不存在，请确认地址是否为 OpenAI 兼容根路径`
  if (status === 429) return `${fallback}：外部渠道请求过于频繁，请稍后再试`
  if (status === 502 || status === 503 || status === 504) {
    return `${fallback}：外部渠道暂时不可用（HTTP ${status}），请检查渠道或改用 RunningHub`
  }
  return `${fallback}（HTTP ${status || 0}）`
}

export interface MediaCreateParams {
  model: string
  prompt: string
  params?: Record<string, unknown>
  [key: string]: unknown
}

export interface MediaCreateResp {
  task_id?: string
  taskId?: string
  id?: string
  [k: string]: unknown
}

export type MediaStatusState =
  | "pending"
  | "queued"
  | "running"
  | "processing"
  | "in_progress"
  | "success"
  | "succeeded"
  | "completed"
  | "failed"
  | "error"
  | "failure"
  | "cancelled"
  | string

export interface MediaStatusResp {
  state?: MediaStatusState
  status?: MediaStatusState
  is_final?: boolean
  isFinal?: boolean
  completed?: boolean
  result_url?: string
  resultUrl?: string
  url?: string
  result?: { url?: string; image_url?: string; images?: Array<{ url?: string }> } | string
  images?: Array<{ url?: string } | string>
  error?: { message?: string } | string
  message?: string
  fail_reason?: string
  data?: any
  [k: string]: unknown
}

export interface MediaPollOptions {
  intervalMs?: number
  deadlineMs?: number
  signal?: AbortSignal
  onStatus?: (state: MediaStatusState, resp: MediaStatusResp) => void
}

export interface MediaResult {
  images: string[]
  raw: MediaStatusResp
}

function extractTaskId(resp: any): string {
  if (!resp || typeof resp !== "object") throw new Error("创建任务成功但未返回 task_id")
  const direct = resp.task_id ?? resp.taskId ?? resp.id
  if (typeof direct === "string" && direct.trim()) return direct.trim()
  const nested = resp.data?.task_id ?? resp.data?.taskId ?? resp.data?.id
  if (typeof nested === "string" && nested.trim()) return nested.trim()
  throw new Error("创建任务成功但未返回 task_id")
}

function collectOpenAIImageUrls(data: any): string[] {
  const urls: string[] = []
  const push = (u: unknown) => {
    if (typeof u === "string" && u.trim()) {
      const s = u.trim()
      // bare base64 without prefix
      if (/^[A-Za-z0-9+/=\s]{200,}$/.test(s) && !/^https?:\/\//i.test(s) && !s.startsWith("data:")) {
        urls.push(`data:image/png;base64,${s.replace(/\s+/g, "")}`)
      } else {
        urls.push(s)
      }
    }
  }
  if (!data || typeof data !== "object") return urls

  const walk = (node: any, depth = 0) => {
    if (!node || depth > 6) return
    if (typeof node === "string") {
      push(node)
      return
    }
    if (Array.isArray(node)) {
      node.forEach((x) => walk(x, depth + 1))
      return
    }
    if (typeof node === "object") {
      push(node.url)
      push(node.b64_json)
      push(node.result_url)
      push(node.resultUrl)
      push(node.image_url)
      push(node.imageUrl)
      if (node.b64_json && typeof node.b64_json === "string" && !String(node.b64_json).startsWith("data:")) {
        // already handled by push with bare base64 heuristic; also force prefix path
        if (node.b64_json.length > 64) push(`data:image/png;base64,${node.b64_json}`)
      }
      if (Array.isArray(node.data)) walk(node.data, depth + 1)
      if (Array.isArray(node.images)) walk(node.images, depth + 1)
      if (node.result) walk(node.result, depth + 1)
      if (node.data && typeof node.data === "object" && !Array.isArray(node.data)) walk(node.data, depth + 1)
    }
  }
  walk(data)
  // filter non-image junk
  return Array.from(
    new Set(
      urls.filter(
        (u) =>
          /^https?:\/\//i.test(u) ||
          u.startsWith("data:image/") ||
          /^data:image\//i.test(u),
      ),
    ),
  )
}

function extractImageUrlsFromTask(resp: any): string[] {
  // 文档异步查询：data.data.data[].url / b64_json
  return collectOpenAIImageUrls(resp)
}

function normalizeTaskState(resp: any): string {
  const s = String(
    resp?.status ??
      resp?.state ??
      resp?.data?.status ??
      resp?.data?.state ??
      "",
  ).toLowerCase()
  return s
}

function isTaskSuccess(state: string, resp: any): boolean {
  if (["success", "succeeded", "completed", "ok"].includes(state)) return true
  if (resp?.code === "success" && extractImageUrlsFromTask(resp).length) return true
  return false
}

function isTaskFailure(state: string): boolean {
  return ["failed", "failure", "error", "cancelled", "canceled"].includes(state)
}

function isTaskRunning(state: string): boolean {
  return (
    !state ||
    ["pending", "queued", "running", "processing", "in_progress", "in-progress", "submitted", "not_start", "not-start"].includes(
      state,
    )
  )
}

function extractTaskError(resp: any): string {
  return (
    String(
      resp?.fail_reason ||
        resp?.data?.fail_reason ||
        resp?.message ||
        resp?.error?.message ||
        resp?.error ||
        resp?.data?.message ||
        "",
    ).trim() || "任务失败"
  )
}

/** 把任意比例尺寸收敛到 OpenAI 常见合法 size */
export function normalizeOpenAIImageSize(raw?: string): string {
  const s = String(raw || "").trim().toLowerCase()
  const allowed = new Set(["1024x1024", "1024x1536", "1536x1024", "1024x1792", "1792x1024", "256x256", "512x512"])
  if (allowed.has(s)) return s
  const m = s.replace(/[×*]/g, "x").match(/^(\d+)\s*x\s*(\d+)$/)
  if (m) {
    const w = Number(m[1])
    const h = Number(m[2])
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      // 外部渠道可能支持 2K/4K 自定义尺寸；不要把大尺寸静默压回 OpenAI 的 1K 枚举。
      if (Math.max(w, h) > 1792 && Math.max(w, h) <= 8192) return `${w}x${h}`
      const r = w / h
      if (Math.abs(r - 1) < 0.08) return "1024x1024"
      if (r < 0.72) return "1024x1792"
      if (r < 0.9) return "1024x1536"
      if (r > 1.4) return "1792x1024"
      if (r > 1.1) return "1536x1024"
      return "1024x1024"
    }
  }
  // 常见比例标签
  if (s === "1:1") return "1024x1024"
  if (s === "2:3" || s === "3:4" || s === "9:16") return "1024x1536"
  if (s === "3:2" || s === "4:3" || s === "16:9") return "1536x1024"
  return "1024x1024"
}


function shouldFallbackOpenAIPath(status: number, msg: string): boolean {
  if (status === 404 || status === 405 || status === 501) return true
  if (
    /not found|unknown url|no route|does not exist|method not allowed|unsupported|invalid url|no such|not support|未实现|不支持|multipart/i.test(
      msg,
    )
  ) {
    return true
  }
  if ((status === 502 || status === 503 || status === 504) && /网关|gateway|bad gateway|暂时不可用|上游/i.test(msg)) {
    return true
  }
  return false
}

function isUndocumentedSeedanceProvider(baseUrl: string): boolean {
  return /(^|\/\/)api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(baseUrl)
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () => reject(reader.error || new Error("读取图片失败"))
    reader.readAsDataURL(file)
  })
}

export async function uploadSeedanceFile(
  baseUrl: string,
  apiKey: string,
  file: File,
  opts?: { signal?: AbortSignal },
): Promise<string> {
  const dataUrl = await fileToDataUrl(file)
  const proxied = await proxyJson(
    "/seedance/files/upload",
    { baseUrl, apiKey, filename: file.name || "image.png", dataUrl },
    opts,
  )
  if (!proxied.ok) {
    throw new Error(extractUpstreamError(proxied.data, proxied.rawText, proxied.status, "贞贞图片上传失败"))
  }
  const url =
    proxied.data?.url ||
    proxied.data?.download_url ||
    proxied.data?.downloadUrl ||
    proxied.data?.data?.url ||
    proxied.data?.data?.download_url ||
    proxied.data?.data?.downloadUrl ||
    ""
  if (!url) throw new Error("贞贞图片上传成功但未返回图片地址")
  return String(url)
}

export async function runSeedanceImageGeneration(opts: {
  baseUrl: string
  apiKey: string
  model: string
  prompt: string
  imageUrls?: string[]
  resolution?: string
  size?: string
  n?: number
  signal?: AbortSignal
  onStatus?: (text: string) => void
}): Promise<{ images: string[]; taskId?: string; raw?: unknown }> {
  const body: Record<string, unknown> = {
    model: opts.model,
    prompt: opts.prompt,
    n: opts.n ?? 1,
    resolution: opts.resolution || "1k",
    size: opts.size || "auto",
    nsfw_check: false,
  }
  const refs = Array.from(new Set((opts.imageUrls || []).map(String).filter(Boolean)))
  if (refs.length) body.images = refs
  opts.onStatus?.("贞贞任务提交中…")
  const created = await proxyJson(
    "/seedance/image/generations",
    { baseUrl: opts.baseUrl, apiKey: opts.apiKey, body },
    { signal: opts.signal },
  )
  if (!created.ok) {
    throw new Error(extractUpstreamError(created.data, created.rawText, created.status, "贞贞生成失败"))
  }
  const direct = collectOpenAIImageUrls(created.data)
  const taskId = (() => {
    try { return extractTaskId(created.data || {}) } catch { return "" }
  })()
  if (direct.length) return { images: direct, taskId: taskId || undefined, raw: created.data }
  if (!taskId) throw new Error("贞贞提交成功但未返回任务 ID 或图片地址")

  const startedAt = Date.now()
  while (true) {
    if (opts.signal?.aborted) throw new DOMException("已取消", "AbortError")
    if (Date.now() - startedAt > 10 * 60 * 1000) throw new Error("贞贞任务超时")
    const result = await proxyJson(
      "/seedance/image/generations/status",
      { baseUrl: opts.baseUrl, apiKey: opts.apiKey, taskId },
      { signal: opts.signal },
    )
    if (!result.ok) {
      throw new Error(extractUpstreamError(result.data, result.rawText, result.status, "贞贞查询任务失败"))
    }
    const state = normalizeTaskState(result.data)
    opts.onStatus?.(state === "success" || state === "succeeded" || state === "completed" ? "生成完成" : "贞贞生成中…")
    const images = collectOpenAIImageUrls(result.data)
    if (isTaskFailure(state)) throw new Error(extractTaskError(result.data))
    if (images.length && (isTaskSuccess(state, result.data) || !isTaskRunning(state))) {
      return { images, taskId, raw: result.data }
    }
    await new Promise((resolve) => setTimeout(resolve, 2500))
  }
}

// ---------------- 旧 media 协议（保留兼容） ----------------

function extractImageUrls(resp: MediaStatusResp): string[] {
  return collectOpenAIImageUrls(resp)
}

function extractErrorMessage(resp: MediaStatusResp): string {
  if (typeof resp.error === "string") return resp.error
  if (resp.error && typeof resp.error === "object" && (resp.error as { message?: string }).message) {
    return (resp.error as { message: string }).message
  }
  if (resp.message) return String(resp.message)
  if (resp.fail_reason) return String(resp.fail_reason)
  return "任务失败"
}

export async function createMediaTask(
  baseUrl: string,
  apiKey: string,
  params: MediaCreateParams,
  extraHeaders?: Record<string, string>,
): Promise<string> {
  const { params: innerParams, ...rest } = params
  const upstreamBody: Record<string, unknown> = { ...rest }
  if (innerParams && typeof innerParams === "object") {
    upstreamBody.params = innerParams
  }
  const proxied = await proxyJson("/media/generate", {
    baseUrl,
    apiKey,
    body: upstreamBody,
    headers: extraHeaders || undefined,
  })
  if (!proxied.ok) {
    throw new Error(extractUpstreamError(proxied.data, proxied.rawText, proxied.status, "创建任务失败"))
  }
  return extractTaskId(proxied.data || {})
}

export async function getMediaStatus(
  baseUrl: string,
  apiKey: string,
  taskId: string,
  extraHeaders?: Record<string, string>,
): Promise<MediaStatusResp> {
  const proxied = await proxyJson("/media/status", {
    baseUrl,
    apiKey,
    taskId,
    headers: extraHeaders || undefined,
  })
  if (!proxied.ok) {
    throw new Error(extractUpstreamError(proxied.data, proxied.rawText, proxied.status, "查询任务失败"))
  }
  return (proxied.data || {}) as MediaStatusResp
}

export async function pollMediaTask(
  baseUrl: string,
  apiKey: string,
  taskId: string,
  opts: MediaPollOptions = {},
): Promise<MediaResult> {
  const { intervalMs = 3000, deadlineMs = 10 * 60 * 1000, signal, onStatus } = opts
  const startedAt = Date.now()
  while (true) {
    if (signal?.aborted) throw new DOMException("已取消", "AbortError")
    if (Date.now() - startedAt > deadlineMs) throw new Error("任务超时")

    const resp = await getMediaStatus(baseUrl, apiKey, taskId)
    const state = String((resp.state ?? resp.status ?? "pending") as MediaStatusState).toLowerCase()
    onStatus?.(state, resp)

    const done =
      resp.is_final === true ||
      resp.isFinal === true ||
      resp.completed === true ||
      isTaskSuccess(state, resp) ||
      isTaskFailure(state)

    if (done) {
      if (isTaskFailure(state)) throw new Error(extractErrorMessage(resp))
      const images = extractImageUrls(resp)
      if (!images.length && isTaskSuccess(state, resp)) throw new Error("任务成功但未返回图片")
      if (images.length) return { images, raw: resp }
    }

    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

export async function runMediaGeneration(
  baseUrl: string,
  apiKey: string,
  params: MediaCreateParams,
  opts: MediaPollOptions & { extraHeaders?: Record<string, string> } = {},
): Promise<MediaResult & { taskId: string }> {
  const { extraHeaders, ...pollOpts } = opts
  const taskId = await createMediaTask(baseUrl, apiKey, params, extraHeaders)
  const res = await pollMediaTask(baseUrl, apiKey, taskId, pollOpts)
  return { ...res, taskId }
}

// ---------------- 文档异步：/images/generations?async=true + /images/tasks/{id} ----------------

export async function createOpenAIAsyncImageTask(
  baseUrl: string,
  apiKey: string,
  body: Record<string, unknown>,
  opts?: { signal?: AbortSignal },
): Promise<string> {
  const proxied = await proxyJson(
    "/images/generations",
    {
      baseUrl,
      apiKey,
      async: true,
      body,
    },
    { signal: opts?.signal },
  )
  if (!proxied.ok) {
    throw new Error(extractUpstreamError(proxied.data, proxied.rawText, proxied.status, "创建异步任务失败"))
  }
  return extractTaskId(proxied.data || {})
}

export async function getOpenAIImageTask(
  baseUrl: string,
  apiKey: string,
  taskId: string,
  opts?: { signal?: AbortSignal },
): Promise<any> {
  const proxied = await proxyJson(
    "/images/tasks",
    {
      baseUrl,
      apiKey,
      taskId,
    },
    { signal: opts?.signal },
  )
  if (!proxied.ok) {
    throw new Error(extractUpstreamError(proxied.data, proxied.rawText, proxied.status, "查询异步任务失败"))
  }
  return proxied.data
}

export async function pollOpenAIImageTask(
  baseUrl: string,
  apiKey: string,
  taskId: string,
  opts: MediaPollOptions = {},
): Promise<MediaResult & { taskId: string }> {
  const { intervalMs = 2500, deadlineMs = 10 * 60 * 1000, signal, onStatus } = opts
  const startedAt = Date.now()
  while (true) {
    if (signal?.aborted) throw new DOMException("已取消", "AbortError")
    if (Date.now() - startedAt > deadlineMs) throw new Error("任务超时")

    const resp = await getOpenAIImageTask(baseUrl, apiKey, taskId, { signal })
    const state = normalizeTaskState(resp)
    onStatus?.(state || "processing", resp as MediaStatusResp)

    if (isTaskFailure(state)) throw new Error(extractTaskError(resp))
    if (isTaskSuccess(state, resp) || (!isTaskRunning(state) && extractImageUrlsFromTask(resp).length)) {
      const images = extractImageUrlsFromTask(resp)
      if (!images.length) throw new Error("任务成功但未返回图片")
      return { images, raw: resp as MediaStatusResp, taskId }
    }

    // 有的网关 status 空但已带图
    const early = extractImageUrlsFromTask(resp)
    if (early.length && (state === "success" || resp?.code === "success" || String(resp?.data?.progress || "").includes("100"))) {
      return { images: early, raw: resp as MediaStatusResp, taskId }
    }

    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

export async function runOpenAIAsyncImageGeneration(
  baseUrl: string,
  apiKey: string,
  body: {
    model: string
    prompt: string
    n?: number
    size?: string
    quality?: string
    response_format?: "url" | "b64_json"
    image?: string | string[]
    images?: string[]
    aspect_ratio?: string
    aspectRatio?: string
    resolution?: string
  },
  opts?: MediaPollOptions,
): Promise<{ images: string[]; taskId: string; raw: unknown }> {
  const size = normalizeOpenAIImageSize(body.size)
  const aspect = String(body.aspect_ratio || body.aspectRatio || "").trim() || undefined
  const payload: Record<string, unknown> = {
    model: body.model,
    prompt: body.prompt,
    n: body.n ?? 1,
    size,
    response_format: body.response_format || "url",
  }
  if (body.quality) payload.quality = body.quality
  // 兼容 RH 风格网关的分辨率枚举（标准 OpenAI 会忽略未知字段）
  if (body.resolution) payload.resolution = body.resolution
  if (aspect) {
    payload.aspect_ratio = aspect
    payload.aspectRatio = aspect
  }
  // 文档 generations 支持 image: string[]
  const refs: string[] = []
  if (Array.isArray(body.images)) refs.push(...body.images.map(String).filter(Boolean))
  if (typeof body.image === "string" && body.image.trim()) refs.push(body.image.trim())
  if (Array.isArray(body.image)) refs.push(...body.image.map(String).filter(Boolean))
  if (refs.length) {
    payload.image = Array.from(new Set(refs))
    payload.images = Array.from(new Set(refs))
  }

  opts?.onStatus?.("submitting", {} as MediaStatusResp)
  const taskId = await createOpenAIAsyncImageTask(baseUrl, apiKey, payload, { signal: opts?.signal })
  const res = await pollOpenAIImageTask(baseUrl, apiKey, taskId, opts)
  return { images: res.images, taskId, raw: res.raw }
}

// ---------------- 同步 generations / edits ----------------

/** OpenAI 兼容同步生图；有参考图时优先 multipart edits，再回退 generations JSON */
export async function runOpenAIImageGeneration(
  baseUrl: string,
  apiKey: string,
  body: {
    model: string
    prompt: string
    n?: number
    size?: string
    quality?: string
    response_format?: "url" | "b64_json"
    image?: string | string[]
    images?: string[]
    aspect_ratio?: string
    aspectRatio?: string
    resolution?: string
  },
  opts?: { signal?: AbortSignal },
): Promise<{ images: string[]; raw: unknown; usedPath?: string }> {
  const size = normalizeOpenAIImageSize(body.size)
  const aspect = String(body.aspect_ratio || body.aspectRatio || "").trim() || undefined
  const refs: string[] = []
  if (Array.isArray(body.images)) refs.push(...body.images.map(String).filter(Boolean))
  if (typeof body.image === "string" && body.image.trim()) refs.push(body.image.trim())
  if (Array.isArray(body.image)) refs.push(...body.image.map(String).filter(Boolean))
  const uniqRefs = Array.from(new Set(refs.map((x) => x.trim()).filter(Boolean)))

  const basePayload: Record<string, unknown> = {
    response_format: body.response_format || "url",
    n: body.n ?? 1,
    model: body.model,
    prompt: body.prompt,
    size,
  }
  if (body.quality) basePayload.quality = body.quality
  // 兼容 RH 风格网关的分辨率枚举（标准 OpenAI 会忽略未知字段）
  if (body.resolution) basePayload.resolution = body.resolution
  if (aspect) {
    basePayload.aspect_ratio = aspect
    basePayload.aspectRatio = aspect
  }
  if (uniqRefs.length) {
    basePayload.image = uniqRefs
    basePayload.images = uniqRefs
  }

  type Attempt = { path: string; body: Record<string, unknown>; multipart?: boolean }
  const attempts: Attempt[] = []
  if (uniqRefs.length) {
    // 文档 edits 为 multipart；同时兼容 JSON image 数组的 generations
    attempts.push({
      path: "/images/edits",
      multipart: true,
      body: {
        ...basePayload,
        image: uniqRefs[0],
        images: uniqRefs,
      },
    })
    attempts.push({
      path: "/images/edits",
      body: {
        ...basePayload,
        image: uniqRefs[0],
        images: uniqRefs,
      },
    })
    attempts.push({
      path: "/images/generations",
      body: {
        ...basePayload,
        image: uniqRefs,
      },
    })
  } else {
    attempts.push({ path: "/images/generations", body: basePayload })
  }

  let lastErr: Error | null = null
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i]
    const proxied = await proxyJson(
      a.path,
      {
        baseUrl,
        apiKey,
        body: a.body,
        multipart: a.multipart === true,
      },
      { signal: opts?.signal },
    )
    if (proxied.ok) {
      // 同步接口偶发直接回 task_id
      try {
        const maybeTask = extractTaskId(proxied.data || {})
        if (maybeTask && !collectOpenAIImageUrls(proxied.data).length) {
          const polled = await pollOpenAIImageTask(baseUrl, apiKey, maybeTask, {
            signal: opts?.signal,
          })
          return { images: polled.images, raw: polled.raw, usedPath: `${a.path}+async-task` }
        }
      } catch {
        // 不是 task_id 响应，走图片解析
      }
      const urls = collectOpenAIImageUrls(proxied.data)
      if (!urls.length) throw new Error("生图成功但未返回图片地址")
      return { images: urls, raw: proxied.data, usedPath: a.path + (a.multipart ? "+multipart" : "") }
    }

    const err = new Error(
      `HTTP ${proxied.status} ${a.path}: ${extractUpstreamError(proxied.data, proxied.rawText, proxied.status, "生图失败")}`,
    )
    lastErr = err
    const msg = err.message || ""
    const canFallback = i < attempts.length - 1 && shouldFallbackOpenAIPath(proxied.status, msg)
    if (!canFallback && i === attempts.length - 1) throw err
    if (!canFallback) {
      // 仍尝试下一策略（multipart vs json）
      if (i < attempts.length - 1) continue
      throw err
    }
  }
  throw lastErr || new Error("生图失败")
}

/**
 * 外部渠道统一入口。
 * 优先顺序（对齐 gpt-best 文档）：
 *   openai-async（generations?async=true + tasks 查询）
 *   openai-sync（generations / edits）
 *   media（旧 /media/generate）
 */
export async function runExternalImageGeneration(opts: {
  baseUrl: string
  apiKey: string
  protocol?: "openai" | "media" | string
  model: string
  prompt: string
  aspectRatio?: string
  size?: string
  /** RH 风格网关的分辨率枚举（1k/2k/4k），标准 OpenAI 网关会忽略 */
  resolution?: string
  imageUrls?: string[]
  signal?: AbortSignal
  onStatus?: (text: string) => void
}): Promise<{ images: string[]; taskId?: string; usedProtocol: "openai" | "media"; raw?: unknown }> {
  const baseUrl = String(opts.baseUrl || "").trim()
  const apiKey = String(opts.apiKey || "").trim()
  const model = String(opts.model || "").trim()
  const prompt = String(opts.prompt || "").trim()
  if (!baseUrl) throw new Error("缺少外部渠道地址")
  if (!apiKey) throw new Error("缺少外部渠道密钥")
  if (!model) throw new Error("请先选择图像模型")
  if (!prompt) throw new Error("请先填写提示词")
  if (isUndocumentedSeedanceProvider(baseUrl)) {
    const result = await runSeedanceImageGeneration({
      baseUrl,
      apiKey,
      model,
      prompt,
      imageUrls: opts.imageUrls,
      resolution: opts.resolution,
      size: opts.size === "1024x1024" ? "auto" : opts.size,
      onStatus: opts.onStatus,
      signal: opts.signal,
    })
    return { ...result, usedProtocol: "openai" }
  }

  const refs = (opts.imageUrls || []).map(String).filter((u) => u.trim())
  const size = normalizeOpenAIImageSize(opts.size)
  const aspect = String(opts.aspectRatio || "").trim() || undefined
  const resHint = String(opts.resolution || "").trim().toLowerCase() || undefined

  const preferMedia = String(opts.protocol || "").toLowerCase() === "media"
  // 文档型 OpenAI 兼容网关：默认走 openai 异步（避免同步超时/502）
  const order: Array<"openai-async" | "openai-sync" | "media"> = preferMedia
    ? ["media", "openai-async", "openai-sync"]
    : ["openai-async", "openai-sync", "media"]

  let lastErr: Error | null = null

  for (let i = 0; i < order.length; i++) {
    const proto = order[i]
    try {
      if (proto === "media") {
        opts.onStatus?.("渠道任务提交中…")
        const mediaParams: Record<string, unknown> = { n: 1, size }
        if (resHint) mediaParams.resolution = resHint
        if (aspect) {
          mediaParams.aspect_ratio = aspect
          mediaParams.aspectRatio = aspect
        }
        if (refs.length) {
          mediaParams.images = refs
          mediaParams.image = refs[0]
          mediaParams.image_urls = refs
          mediaParams.imageUrls = refs
        }
        const mediaRes = await runMediaGeneration(
          baseUrl,
          apiKey,
          { model, prompt, params: mediaParams },
          {
            signal: opts.signal,
            onStatus: (st) => opts.onStatus?.(String(st || "处理中")),
          },
        )
        if (!mediaRes.images?.length) throw new Error("渠道未返回图片")
        return {
          images: mediaRes.images,
          taskId: mediaRes.taskId,
          usedProtocol: "media",
          raw: mediaRes.raw,
        }
      }

      if (proto === "openai-async") {
        opts.onStatus?.("渠道异步任务提交中…")
        const asyncRes = await runOpenAIAsyncImageGeneration(
          baseUrl,
          apiKey,
          {
            model,
            prompt,
            n: 1,
            size,
            aspect_ratio: aspect,
            ...(resHint ? { resolution: resHint } : {}),
            ...(refs.length ? { image: refs, images: refs } : {}),
          },
          {
            signal: opts.signal,
            onStatus: (st) => {
              const map: Record<string, string> = {
                submitting: "渠道任务提交中…",
                pending: "排队中…",
                queued: "排队中…",
                in_progress: "渠道生成中…",
                processing: "渠道生成中…",
                running: "渠道生成中…",
                success: "生成完成",
                succeeded: "生成完成",
                completed: "生成完成",
              }
              opts.onStatus?.(map[String(st).toLowerCase()] || `渠道状态：${st}`)
            },
          },
        )
        if (!asyncRes.images?.length) throw new Error("渠道未返回图片")
        return {
          images: asyncRes.images,
          taskId: asyncRes.taskId,
          usedProtocol: "openai",
          raw: asyncRes.raw,
        }
      }

      // openai-sync
      opts.onStatus?.("渠道生图中…")
      const openaiRes = await runOpenAIImageGeneration(
        baseUrl,
        apiKey,
        {
          model,
          prompt,
          n: 1,
          size,
          aspect_ratio: aspect,
          ...(resHint ? { resolution: resHint } : {}),
          ...(refs.length ? { image: refs, images: refs } : {}),
        },
        { signal: opts.signal },
      )
      if (!openaiRes.images?.length) throw new Error("渠道未返回图片")
      return {
        images: openaiRes.images,
        usedProtocol: "openai",
        raw: openaiRes.raw,
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e || "渠道生成失败"))
      if (err.name === "AbortError") throw err
      lastErr = err
      const msg = err.message || ""
      const canFallback =
        i < order.length - 1 &&
        !/鉴权|api key|unauthorized|401|403|请先填写|缺少外部|请先选择|请先填写提示词|内容安全|audit|moderation|敏感/i.test(
          msg,
        )
      if (!canFallback) throw err
      opts.onStatus?.(
        proto === "openai-async"
          ? "异步接口未通，改用同步接口重试…"
          : proto === "openai-sync"
            ? "同步接口未通，改用备用协议重试…"
            : "备用协议未通，继续重试…",
      )
    }
  }
  throw lastErr || new Error("外部渠道生成失败")
}
