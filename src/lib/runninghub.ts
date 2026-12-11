import { getPocketBaseUrl } from "./pb"
import { vibexAuthHeaders } from "./rhLogin"

// 云端工作流通过应用后端调用 RunningHub 国内站；调用方参数仅为兼容旧接口保留。
//
// 三步调用：
//   1. POST /openapi/v2/media/upload/binary     上传文件（form-data: file），返回 fileName
//   2. POST /openapi/v2/run/workflow/{id}      提交任务 body = { nodeInfoList, ... }，返回 taskId
//   3. POST /openapi/v2/query                  body = { taskId }，返回 { status, results: [{url,...}] }
//
// 可选：
//   GET  /openapi/v2/workflow/{id}             获取工作流 schema/字段列表（用于"从 RH 导入"按钮）

const RH_DEFAULT_BASE = "https://www.runninghub.cn"

function proxyUrl(path: string): string {
  return `${getPocketBaseUrl()}${path}`
}

async function proxyError(resp: Response, fallback: string): Promise<Error> {
  const data = await resp.json().catch(() => null) as {
    error?: string
    message?: string
    errorCode?: string
    errorMessage?: string
    promptTips?: string
    upstreamStatus?: string
  } | null
  if (resp.status === 412 || data?.error === "rh_login_required") {
    return new Error(data?.message || "RunningHub Key 无效或已失效，请检查 API 设置")
  }
  const detail = data?.errorMessage || data?.message || data?.error || ""
  const code = data?.errorCode ? `[${data.errorCode}] ` : ""
  const upstream = data?.upstreamStatus ? `（RunningHub HTTP ${data.upstreamStatus}）` : ""
  const tips = data?.promptTips && data.promptTips !== detail ? `：${data.promptTips}` : ""
  return new Error(detail ? `${code}${detail}${tips}${upstream}` : fallback)
}

function authHeaders(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}` }
}

// 本地 PocketBase 代理需要把用户配置的 RH Key 转发给 RunningHub。
// VibeX 在线环境由登录态提供该 Key，本地运行没有这个隐式上下文。
function proxyAuthHeaders(apiKey: string, json = false): Record<string, string> {
  const key = String(apiKey || "").trim()
  return {
    ...vibexAuthHeaders(),
    ...(key ? { "X-Rh-Api-Key": key } : {}),
    ...(json ? { "Content-Type": "application/json" } : {}),
  }
}

function resolveBase(baseUrl: string | undefined | null): string {
  return (baseUrl || RH_DEFAULT_BASE).trim().replace(/\/+$/, "")
}

function rhUrl(base: string, path: string): string {
  return `${base}${path.startsWith("/") ? path : "/" + path}`
}

export interface RhUploadResp {
  code?: number
  message?: string
  data?: {
    fileName: string
    download_url?: string
    type?: string
    size?: number
  }
  fileName?: string
}

export interface RhUploadedMedia {
  /** RH 返回的原始 fileName（可能已含 openapi/ 前缀） */
  fileName: string
  downloadUrl?: string
  /**
   * 给 ComfyUI folder_paths.get_annotated_filepath 用的相对路径。
   * ImageLoader/LoadImage 需要能在 input 目录下定位到文件。
   * RH 上传常落到 input/openapi/xxx.png —— 只传 basename 会找不到 → 空图 → Setter StopIteration。
   */
  inputRelativePath: string
  /** 多种可能路径，供调用方失败重试 */
  inputPathCandidates: string[]
}

/** 去掉 URL / 查询串，只留路径 */
function stripUrlToPath(raw: string): string {
  const s = String(raw || "").trim()
  if (!s) return ""
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      return decodeURIComponent(u.pathname || "")
    } catch {
      return s.split("?")[0].split("#")[0]
    }
  }
  return s.split("?")[0].split("#")[0]
}

/**
 * 给 ImageLoader / LoadImage 用的候选相对路径（按优先级）。
 * RH 上传文件常见位置：
 * - input/openapi/<file>
 * - input/<file>
 * fileName 有时是 basename，有时已带 openapi/ 前缀。
 */
export function buildComfyInputPathCandidates(fileName: string, downloadUrl?: string): string[] {
  const out: string[] = []
  const add = (v: string) => {
    const x = String(v || "").trim().replace(/^\/+/, "")
    if (!x || /^https?:\/\//i.test(x)) return
    if (!out.includes(x)) out.push(x)
  }

  const fn = String(fileName || "").trim()
  const url = String(downloadUrl || "").trim()

  // A) fileName 原样（已是相对路径时最可靠）
  if (fn && !/^https?:\/\//i.test(fn)) add(fn)

  // B) download_url 里 /input/ 之后
  if (url) {
    const path = stripUrlToPath(url)
    const m = path.match(/\/input\/(.+)$/i)
    if (m && m[1]) add(decodeURIComponent(m[1]))
    // /openapi/xxx 即使没有 /input/ 前缀
    const m2 = path.match(/\/(openapi\/[^?&#]+)$/i)
    if (m2 && m2[1]) add(decodeURIComponent(m2[1]))
    const base = path.split("/").filter(Boolean).pop()
    if (base) {
      const b = decodeURIComponent(base)
      if (/openapi/i.test(path)) add(`openapi/${b}`)
      add(b)
    }
  }

  // C) basename 变体
  const baseFn = fn && !/^https?:\/\//i.test(fn)
    ? fn.includes("/") ? fn.split("/").pop()! : fn
    : ""
  if (baseFn) {
    add(baseFn)
    add(`openapi/${baseFn}`)
  }

  return out
}


export async function uploadMediaDetailed(
  _baseUrl: string | undefined,
  _apiKey: string,
  file: File | Blob,
  filename?: string,
): Promise<RhUploadedMedia> {
  const url = proxyUrl("/api/rh-cn-workflow/upload")
  const fd = new FormData()
  fd.append("file", file, filename || (file as File).name || "upload.png")
  const resp = await fetch(url, {
    method: "POST",
    headers: proxyAuthHeaders(_apiKey),
    body: fd,
  })
  if (!resp.ok) {
    throw await proxyError(resp, "图片上传失败，请稍后重试")
  }
  const data = (await resp.json()) as RhUploadResp
  const fileName = String(
    data.data?.fileName ||
    data.fileName ||
    "",
  ).trim()
  const downloadUrl = String(
    (data as any).data?.download_url ||
    (data as any).download_url ||
    "",
  ).trim()
  const fallback = fileName || downloadUrl
  if (!fallback) throw new Error(`上传成功但未返回 fileName：${JSON.stringify(data).slice(0, 200)}`)
  const resolvedName = fileName || fallback
  const inputPathCandidates = buildComfyInputPathCandidates(resolvedName, downloadUrl || undefined)
  const inputRelativePath = inputPathCandidates[0] || resolvedName
  // eslint-disable-next-line no-console
  console.log('[RH] upload resolved', { fileName: resolvedName, inputRelativePath, inputPathCandidates, hasUrl: !!downloadUrl })
  return {
    fileName: resolvedName,
    downloadUrl: downloadUrl || undefined,
    inputRelativePath,
    inputPathCandidates,
  }
}

export async function uploadMedia(
  baseUrl: string | undefined,
  apiKey: string,
  file: File | Blob,
  filename?: string,
): Promise<string> {
  const up = await uploadMediaDetailed(baseUrl, apiKey, file, filename)
  return up.fileName
}

export interface RhRunOptions {
  addMetadata?: boolean
  instanceType?: "default" | "plus" | string
  usePersonalQueue?: boolean
  retainSeconds?: number
  webhookUrl?: string
  /** 提交阶段取消信号（轮询另用 pollOpts.signal） */
  signal?: AbortSignal
  /**
   * 可选：覆盖发布工作流的 API 图（Comfy prompt 格式）。
   * 用于单件换装时裁掉未使用的服装 LoadImage 节点，避免工作流默认图仍参与多件换装。
   * 传对象或已 JSON.stringify 的字符串均可。
   */
  workflowOverride?: Record<string, any> | string
}

export interface RhRunResp {
  taskId: string
  status?: string
  errorCode?: string
  errorMessage?: string
  clientId?: string
  promptTips?: string
  data?: Partial<RhRunResp>
}

function normalizeRunResponse(value: RhRunResp): RhRunResp {
  const nested = value && value.data && typeof value.data === "object" ? value.data : null
  return nested && !value.taskId ? { ...value, ...nested } : value
}

/**
 * 提交工作流/AI 应用任务
 * @param kind "workflow" -> /run/workflow/{id}  ；"ai-app" -> /run/ai-app/{id}
 * @param workflowId 数字 ID
 * @param nodeInfoList 节点字段覆盖 [{nodeId, fieldName, fieldValue}]，图片字段是上传返回的 fileName
 */

export async function runWorkflow(
  _baseUrl: string | undefined,
  _apiKey: string,
  workflowId: string,
  nodeInfoList: Array<{ nodeId: string; fieldName: string; fieldValue: any }>,
  opts: RhRunOptions & { kind?: "workflow" | "ai-app" } = {},
): Promise<string> {
  if (!/^\d{10,}$/.test(String(workflowId || "").trim())) {
    throw new Error(`非法的工作流 ID：${workflowId}（应为纯数字）`)
  }
  const base = RH_DEFAULT_BASE
  const kind = opts.kind === "ai-app" ? "ai-app" : "workflow"
  const url = proxyUrl("/api/rh-cn-workflow/run")
  // easy float / denoise 必须保留数值类型；其余数字沿用 RH 已跑通的字符串提交格式。
  const normalizedList = (nodeInfoList || []).map((item) => ({
    nodeId: String(item.nodeId),
    fieldName: String(item.fieldName),
    fieldValue:
      item.fieldValue == null
        ? ""
        : typeof item.fieldValue === "number" && (item.fieldName === "value" || item.fieldName === "denoise")
          ? item.fieldValue
          : typeof item.fieldValue === "number" || typeof item.fieldValue === "boolean" && item.fieldName !== "boolean"
            ? String(item.fieldValue)
            : item.fieldValue,
  }))
  const body: Record<string, any> = {
    addMetadata: opts.addMetadata ?? true,
    nodeInfoList: normalizedList,
  }
  // instanceType：
  // - 不传 opts.instanceType → 默认 plus（换脸/换装等）
  // - 传 "default" / "plus" → 原样
  // - 传 "auto" → 不带该字段，交给 RH 网页同款默认
  if (opts.instanceType === "auto") {
    // omit
  } else {
    body.instanceType = opts.instanceType || "plus"
  }
  if (opts.usePersonalQueue) body.usePersonalQueue = true
  if (opts.retainSeconds) body.retainSeconds = opts.retainSeconds
  if (opts.webhookUrl) body.webhookUrl = opts.webhookUrl
  if (opts.workflowOverride != null) {
    const wf = opts.workflowOverride
    body.workflow = typeof wf === "string" ? wf : JSON.stringify(wf)
  }
  // eslint-disable-next-line no-console
  console.log('[RH] run body meta', { workflowId, instanceType: body.instanceType ?? '(rh-default)', addMetadata: body.addMetadata, nodeCount: normalizedList.length, hasWorkflowOverride: !!body.workflow, nodes: normalizedList.map(n => `${n.nodeId}.${n.fieldName}=${String(n.fieldValue).slice(0,40)}`) })

  if (kind === "ai-app") body.kind = "ai-app"
  body.workflowId = workflowId
  if (body.workflow != null && typeof body.workflow !== "string") body.workflow = JSON.stringify(body.workflow)
  const resp = await fetch(url, {
    method: "POST",
    headers: proxyAuthHeaders(_apiKey, true),
    body: JSON.stringify(body),
    signal: opts.signal,
  })
  if (!resp.ok) {
    const proxyErr = await proxyError(resp, "云端任务提交失败，请稍后重试")
    const detail = proxyErr.message
    throw new Error(`提交工作流失败 HTTP ${resp.status}${detail ? "：" + detail.slice(0, 200) : ""}`)
  }
  const data = normalizeRunResponse((await resp.json()) as RhRunResp)
  if (data.errorCode && data.errorMessage) {
    let msg = `${data.errorCode}: ${data.errorMessage}`
    // 380 常见原因：工作流发在国际站，却用国内站 Key/域名请求（或反过来）
    if (String(data.errorCode) === "380" || /workflow not exists/i.test(String(data.errorMessage || ""))) {
      const host = base.includes("runninghub.cn") ? "国内站(.cn)" : base.includes("runninghub.ai") ? "国外站(.ai)" : base
      msg += `。当前请求的是${host}，请到「API 设置 → RunningHub」切到工作流实际发布的站点后再试`
    }
    throw new Error(msg)
  }
  if (!data.taskId) throw new Error(`提交成功但未返回 taskId：${JSON.stringify(data).slice(0, 200)}`)
  return String(data.taskId)
}

export interface RhQueryResult {
  url: string
  nodeId?: string
  outputType?: string
  text?: string
  [key: string]: any
}

export interface RhQueryResp {
  taskId: string
  status: "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | string
  errorCode?: string
  errorMessage?: string
  failedReason?: any
  usage?: {
    consumeMoney?: string
    consumeCoins?: string
    taskCostTime?: string
  }
  results?: RhQueryResult[]
  outputs?: RhQueryResult[]
  output?: RhQueryResult[] | Record<string, any>
  clientId?: string
  parentTaskId?: string | null
  taskUsageList?: unknown[] | null
  data?: Partial<RhQueryResp>
  code?: number | string
}

function normalizeQueryResponse(value: RhQueryResp): RhQueryResp {
  const nested = value && value.data && typeof value.data === "object" ? value.data : null
  // RunningHub 不同版本会把 results 放在 data.results、outputs 或 output 中；
  // 不能因为外层已经有 status 就忽略嵌套结果。
  const result: any = nested ? { ...value, ...nested } : value
  const candidates = [result.results, result.outputs, result.output]
  const candidate =
    candidates.find((item) => Array.isArray(item) && item.length > 0) ||
    candidates.find((item) => item && typeof item === "object")
  const normalizeResultItem = (item: any, key?: string): RhQueryResult => {
    if (typeof item === "string") {
      const text = item.trim()
      return /^https?:\/\//i.test(text) ? { url: text } : { url: "", text }
    }
    const value = item && typeof item === "object" ? item : {}
    return {
      ...value,
      ...(key && !resultNodeId(value) ? { nodeId: key } : {}),
      url: String(value.url || value.imageUrl || value.download_url || value.fileUrl || value.file_url || ""),
      text: extractTextValue(value.text ?? value.output_text ?? value.enhanced_prompt ?? value.content ?? value.value ?? value.output ?? value.result),
    }
  }
  const normalizedResults = Array.isArray(candidate)
    ? candidate.map((item) => normalizeResultItem(item))
    : candidate && typeof candidate === "object"
      ? Object.entries(candidate).map(([key, item]) => normalizeResultItem(item, key))
      : []
  return {
    ...result,
    taskId: String(result.taskId || value.taskId || ""),
    status: String(result.status || "").toUpperCase(),
    results: normalizedResults,
  }
}

function extractTextValue(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined
  if (Array.isArray(value)) {
    const text = value.map(extractTextValue).filter(Boolean).join("\n").trim()
    return text || undefined
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    for (const key of ["text", "output_text", "enhanced_prompt", "content", "value", "output", "result"]) {
      const text = extractTextValue(record[key])
      if (text) return text
    }
  }
  return undefined
}

function resultNodeId(value: any): string {
  const raw = String(value?.nodeId ?? value?.node_id ?? value?.nodeID ?? value?.id ?? value?.node ?? "").trim()
  const match = raw.match(/(?:^|\D)(\d+)(?:\.0+)?(?:\D|$)/)
  return match?.[1] || raw
}

function resultItems(value: unknown): any[] {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== "object") return []
  const record = value as Record<string, unknown>
  for (const key of ["results", "outputs", "output", "data"]) {
    if (record[key] != null) {
      const items = resultItems(record[key])
      if (items.length) return items
    }
  }
  return Object.values(record).flatMap((item) => item && typeof item === "object" ? [item] : [])
}

export function extractPromptText(results: unknown, nodeIds: string[] = ["19", "18"]): string {
  const allowed = new Set(nodeIds.map(String))
  const items = resultItems(results)
  for (const item of items) {
    if (!allowed.has(resultNodeId(item))) continue
    const text = extractTextValue(item?.text ?? item?.output_text ?? item?.enhanced_prompt ?? item?.content ?? item?.value ?? item?.output ?? item?.result)
    if (text) return text
  }
  for (const item of items) {
    if (!/text|txt|prompt/i.test(String(item?.outputType || item?.output_type || item?.type || ""))) continue
    const text = extractTextValue(item?.text ?? item?.output_text ?? item?.enhanced_prompt ?? item?.content ?? item?.value ?? item?.output ?? item?.result)
    if (text) return text
  }
  for (const item of items) {
    const text = extractTextValue(item?.text ?? item?.output_text ?? item?.enhanced_prompt ?? item?.content ?? item?.value ?? item?.output ?? item?.result)
    if (text && !/^https?:\/\//i.test(text)) return text
  }
  const directText = extractTextValue(results)
  if (directText) return directText
  return ""
}

export function extractVideoUrl(results: unknown, nodeId = "12"): string {
  for (const item of resultItems(results)) {
    if (resultNodeId(item) !== String(nodeId)) continue
    const url = item?.url || item?.videoUrl || item?.download_url || item?.fileUrl || item?.file_url
    if (typeof url === "string" && url.trim()) return url.trim()
  }
  return ""
}

export async function queryTask(
  _baseUrl: string | undefined,
  _apiKey: string,
  taskId: string,
): Promise<RhQueryResp> {
  const url = proxyUrl("/api/rh-cn-workflow/query")
  const resp = await fetch(url, {
    method: "POST",
    headers: proxyAuthHeaders(_apiKey, true),
    body: JSON.stringify({ taskId }),
  })
  if (!resp.ok) {
    throw await proxyError(resp, "查询任务失败，请稍后重试")
  }
  return normalizeQueryResponse((await resp.json()) as RhQueryResp)
}

export async function cancelRhTask(
  _baseUrl: string | undefined,
  apiKey: string,
  taskId: string,
): Promise<void> {
  const id = String(taskId || "").trim()
  if (!id) throw new Error("缺少 RunningHub taskId")
  const resp = await fetch(proxyUrl("/api/rh-cn-workflow/cancel"), {
    method: "POST",
    headers: proxyAuthHeaders(apiKey, true),
    body: JSON.stringify({ taskId: id }),
  })
  if (!resp.ok) throw await proxyError(resp, "RunningHub 取消任务失败")
  const data = await resp.json().catch(() => null) as {
    code?: number | string
    errorCode?: string
    errorMessage?: string
    message?: string
  } | null
  const code = String(data?.errorCode ?? data?.code ?? "")
  const message = String(data?.errorMessage || data?.message || "")
  if (code && code !== "0" && code !== "200") {
    throw new Error(`${code}: ${message || "RunningHub 取消任务失败"}`)
  }
}

export type RhPollState = "queued" | "running" | "success" | "failed" | string

export interface PollOptions {
  intervalMs?: number
  deadlineMs?: number
  signal?: AbortSignal
  onStatus?: (state: RhPollState, resp: RhQueryResp) => void
  resultKind?: "media" | "prompt"
  outputNodeId?: string
}

export interface PollResult {
  images: string[]
  videos: string[]
  outputs: RhQueryResult[]
  texts: string[]
  raw: RhQueryResp
  prompt?: string
}

export interface RhTopOutfitParams {
  apiKey: string
  walletKey: string
  personImage: File | Blob
  garmentImage: File | Blob
  detailImage?: File | Blob
  personFilename?: string
  garmentFilename?: string
  detailFilename?: string
  prompt?: string
  resolution: "2k" | "4k" | string
  signal?: AbortSignal
  onTaskId?: (taskId: string) => void
}

export type RhBottomOutfitParams = RhTopOutfitParams

export interface RhMultiOutfitParams {
  apiKey: string
  walletKey: string
  personImage: File | Blob
  topImage: File | Blob
  topDetailImage?: File | Blob
  bottomImage: File | Blob
  bottomDetailImage?: File | Blob
  personFilename?: string
  topFilename?: string
  topDetailFilename?: string
  bottomFilename?: string
  bottomDetailFilename?: string
  prompt?: string
  aspectRatio?: string
  resolution: "2k" | "4k" | string
  signal?: AbortSignal
  onTaskId?: (taskId: string) => void
}

export interface RhFaceSwapParams {
  apiKey: string
  walletKey: string
  targetImage: File | Blob
  personImage: File | Blob
  angleImage1?: File | Blob
  angleImage2?: File | Blob
  angleImage3?: File | Blob
  targetFilename?: string
  personFilename?: string
  angleFilename1?: string
  angleFilename2?: string
  angleFilename3?: string
  prompt?: string
  signal?: AbortSignal
  onTaskId?: (taskId: string) => void
}

export async function pollWorkflow(
  baseUrl: string | undefined,
  apiKey: string,
  taskId: string,
  opts: PollOptions = {},
): Promise<PollResult> {
  const { intervalMs = 3000, deadlineMs = 10 * 60 * 1000, signal, onStatus } = opts
  const startedAt = Date.now()
  let emptySuccessCount = 0
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (signal?.aborted) throw new DOMException("已取消", "AbortError")
    if (Date.now() - startedAt > deadlineMs) throw new Error("任务超时")
    let r: RhQueryResp
    try {
      r = await queryTask(baseUrl, apiKey, taskId)
    } catch (error) {
      // 恢复页面时代理偶发抖动不应立即把仍在云端运行的任务判成失败。
      // 明确的鉴权/业务错误无需等待重试，直接交给上层展示。
      const message = error instanceof Error ? error.message : String(error || '')
      if (/Key 无效|已失效|登录|鉴权|权限|缺少|不存在|任务失败/i.test(message)) throw error
      let recovered: RhQueryResp | null = null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await new Promise((res) => setTimeout(res, 800 * (attempt + 1)))
        if (signal?.aborted) throw new DOMException("已取消", "AbortError")
        try {
          recovered = await queryTask(baseUrl, apiKey, taskId)
          break
        } catch (retryError) {
          if (attempt === 1) throw retryError
        }
      }
      r = recovered as RhQueryResp
    }
    const s = String(r.status || "").toUpperCase()
    const mapState = (): RhPollState => {
      if (s === "QUEUED") return "queued"
      if (s === "RUNNING") return "running"
      if (s === "SUCCESS") return "success"
      if (s === "FAILED") return "failed"
      return s.toLowerCase()
    }
    onStatus?.(mapState(), r)
    if (s === "SUCCESS") {
      const resultItems = Array.isArray(r.results) ? r.results : []
      const prompt = extractPromptText(r, ["19", "18"])
      if (opts.resultKind === "prompt") {
        if (prompt) return { images: [], videos: [], outputs: resultItems, texts: [prompt], prompt, raw: r }
        emptySuccessCount += 1
        if (emptySuccessCount < 5) {
          onStatus?.("waiting-result", r)
          await new Promise((res) => setTimeout(res, intervalMs))
          continue
        }
        throw new Error("提示词工作流已完成但没有返回 18/19 文本输出")
      }
      const outputs = resultItems.filter((x) => x && x.url)
      const videos = outputs.filter((x) => /video|mp4|webm|mov/i.test(String(x.outputType || x.url))).map((x) => x.url)
      const images = outputs
        .filter((x) => !videos.includes(x.url) && x.outputType !== "txt" && x.outputType !== "text")
        .map((x) => x.url)
      if (opts.outputNodeId && !extractVideoUrl(r, opts.outputNodeId)) {
        emptySuccessCount += 1
        if (emptySuccessCount < 5) {
          onStatus?.("waiting-result", r)
          await new Promise((res) => setTimeout(res, intervalMs))
          continue
        }
        throw new Error(`视频工作流已完成但没有返回节点 ${opts.outputNodeId} 的视频输出`)
      }
      const texts = (r.results || []).filter((x) => x.text).map((x) => x.text as string)
      if (!images.length && !videos.length) {
        // 给 RunningHub 短暂的结果落库窗口；连续 5 次仍为空就是工作流提前结束或未暴露输出，
        // 继续等待不会触发工作流剩余节点，也不能由上层重新创建付费任务。
        emptySuccessCount += 1
        if (emptySuccessCount < 5) {
          onStatus?.("waiting-result", r)
          await new Promise((res) => setTimeout(res, intervalMs))
          continue
        }
        const diagnostic = [
          r.errorCode ? `errorCode=${r.errorCode}` : "",
          r.errorMessage ? `errorMessage=${r.errorMessage}` : "",
          r.failedReason ? `failedReason=${typeof r.failedReason === "string" ? r.failedReason : JSON.stringify(r.failedReason).slice(0, 300)}` : "",
          `resultCount=${resultItems.length}`,
          `resultKeys=${resultItems.length ? Object.keys(resultItems[0] || {}).join(",") : "none"}`,
        ].filter(Boolean).join("；")
        throw new Error(`RunningHub 任务已完成但没有图片结果（${diagnostic}）`)
      }
      return { images, videos, outputs, texts, raw: r }
    }
    if (s === "FAILED") {
      // eslint-disable-next-line no-console
      console.warn('[RH] task failed', r)
      // eslint-disable-next-line no-console
      console.warn('[RH] failedReason=', r.failedReason)
      // eslint-disable-next-line no-console
      console.warn('[RH] exception_message=', r.failedReason?.exception_message)
      const reason = r.failedReason
      let detail = ''
      if (reason) {
        if (typeof reason === 'string') detail = reason
        else if (reason.exception_message) {
          detail = reason.exception_message
          const node = reason.node_name ? `（节点：${reason.node_name}）` : ''
          detail = `${detail}${node}`
        }
        else if (reason.message) detail = reason.message
        else detail = JSON.stringify(reason).slice(0, 500)
      }
      // 任意失败都尽量带上 traceback 末尾，方便定位 StopIteration
      if (reason?.traceback) {
        const tbRaw = Array.isArray(reason.traceback) ? reason.traceback.join("\n") : String(reason.traceback)
        const lines = tbRaw.split(/\r?\n/).map((x: string) => x.trim()).filter(Boolean)
        const tail = lines.slice(-3).join(" | ")
        if (tail && !detail.includes(tail.slice(0, 40))) {
          detail = `${detail}${detail ? " | " : ""}${tail.slice(0, 400)}`
        }
      }
      // 把 node / errorCode / 具体 exception 一并抛出。
      // 注意：RH 常返回笼统的 errorMessage=工作流运行失败，真正原因在 failedReason 里，不能被笼统文案盖掉。
      let nodeHint = reason?.node_name || reason?.nodeId || reason?.node_id || reason?.node || ''
      // 从 traceback 里再挖 node id（RH 有时只给 class 名 Setter）
      if (reason?.traceback) {
        const tbRaw = Array.isArray(reason.traceback) ? reason.traceback.join("\n") : String(reason.traceback)
        const m =
          tbRaw.match(/node[_ ]?id['"\s:=]+(\d+)/i) ||
          tbRaw.match(/unique_id['"\s:=]+(\d+)/i) ||
          tbRaw.match(/\bNode\s+(\d+)\b/i)
        if (m && m[1] && !String(nodeHint).includes(m[1])) {
          nodeHint = nodeHint ? `${nodeHint}#${m[1]}` : `#${m[1]}`
        }
      }
      const codeHint = r.errorCode ? `[${r.errorCode}] ` : ''
      const genericMsg = String(r.errorMessage || '').trim()
      const isGeneric = !genericMsg || /工作流运行失败|failed|error/i.test(genericMsg) && genericMsg.length < 20
      const main = (!isGeneric && genericMsg) ? genericMsg : (detail || genericMsg || "运行失败")
      // 若笼统文案 + 有 detail，拼在一起
      const combined = (!isGeneric && detail && !genericMsg.includes(detail.slice(0, 30)))
        ? `${genericMsg}｜${detail}`
        : main
      const withNode = nodeHint && !String(combined).includes(String(nodeHint))
        ? `${combined}（节点：${nodeHint}）`
        : combined
      throw new Error(`RunningHub 任务执行失败：${codeHint}${withNode}`)
    }
    await new Promise((res) => setTimeout(res, intervalMs))
  }
}

interface RhFixedWorkflowParams {
  apiKey: string
  walletKey: string
  uploads: Array<{
    label: string
    nodeId: string
    file?: File | Blob
    filename?: string
  }>
  prompt?: string
  resolution?: string
  signal?: AbortSignal
  onTaskId?: (taskId: string) => void
}

interface RhFixedWorkflowContract {
  workflowId: string
  promptNode: string
  promptFieldName?: string
  resolutionNode?: string
  settings: Array<{ nodeId: string; fieldName: string; value: (params: RhFixedWorkflowParams) => string }>
}

async function runRhFixedWorkflow(
  params: RhFixedWorkflowParams,
  contract: RhFixedWorkflowContract,
): Promise<PollResult & { taskId: string }> {
  const baseUrl = "https://www.runninghub.cn"
  const stage = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error
      if (error instanceof Error && error.message === "已取消") {
        throw new DOMException("已取消", "AbortError")
      }
      const message = error instanceof Error ? error.message : String(error || "未知错误")
      throw new Error(`${label}失败：${message}`, { cause: error })
    }
  }

  const nodeInfoList: Array<{ nodeId: string; fieldName: string; fieldValue: string }> = []
  for (const upload of params.uploads) {
    const file = upload.file
    if (!file) continue
    const media = await stage(`上传${upload.label}`, () => uploadMediaDetailed(
        baseUrl,
        params.apiKey,
        file,
        upload.filename,
      ))
    nodeInfoList.push({ nodeId: upload.nodeId, fieldName: "image", fieldValue: media.fileName })
  }
  const prompt = String(params.prompt || "").trim()
  if (prompt) nodeInfoList.push({
    nodeId: contract.promptNode,
    fieldName: contract.promptFieldName || "prompt",
    fieldValue: prompt,
  })
  if (contract.resolutionNode) {
    nodeInfoList.push({
      nodeId: contract.resolutionNode,
      fieldName: "resolution",
      fieldValue: String(params.resolution || "2k").toLowerCase(),
    })
  }
  nodeInfoList.push(...contract.settings.map((item) => ({
    nodeId: item.nodeId,
    fieldName: item.fieldName,
    fieldValue: item.value(params),
  })))

  const taskId = await stage("提交 RunningHub 工作流", () => runWorkflow(
    baseUrl,
    params.apiKey,
    contract.workflowId,
    nodeInfoList,
    {
      addMetadata: true,
      instanceType: "default",
      usePersonalQueue: false,
      signal: params.signal,
    },
  ))
  params.onTaskId?.(taskId)
  const result = await stage("查询 RunningHub 结果", () => pollWorkflow(
    baseUrl,
    params.apiKey,
    taskId,
    { signal: params.signal },
  ))
  return { ...result, taskId }
}

/** 单件上装固定合同。 */
export function runRhTopOutfitWorkflow(params: RhTopOutfitParams) {
  return runRhFixedWorkflow({
    ...params,
    uploads: [
      { label: "待换装图片", nodeId: "73", file: params.personImage, filename: params.personFilename },
      { label: "上衣图片", nodeId: "133", file: params.garmentImage, filename: params.garmentFilename },
      { label: "补充细节图", nodeId: "176", file: params.detailImage, filename: params.detailFilename },
    ],
  }, {
    workflowId: "2090659064454926338",
    promptNode: "77",
    resolutionNode: "139",
    settings: [
      { nodeId: "195", fieldName: "base_url", value: () => "https://www.runninghub.cn/openapi/v2" },
      { nodeId: "195", fieldName: "apiKey", value: (value) => value.walletKey },
    ],
  })
}

/** 单件下装固定合同。 */
export function runRhBottomOutfitWorkflow(params: RhBottomOutfitParams) {
  return runRhFixedWorkflow({
    ...params,
    uploads: [
      { label: "待换装图片", nodeId: "73", file: params.personImage, filename: params.personFilename },
      { label: "下装图片", nodeId: "71", file: params.garmentImage, filename: params.garmentFilename },
      { label: "补充细节图", nodeId: "136", file: params.detailImage, filename: params.detailFilename },
    ],
  }, {
    workflowId: "2091730964253855745",
    promptNode: "77",
    resolutionNode: "144",
    settings: [
      { nodeId: "162", fieldName: "apiKey", value: (value) => value.walletKey },
    ],
  })
}

/** 多件上下装固定合同。 */
export function runRhMultiOutfitWorkflow(params: RhMultiOutfitParams) {
  // 多件换装使用通用上传路径候选：首次传 RH 原始 fileName，只有读图失败时
  // 才依次尝试 openapi/、inputRelativePath 和 downloadUrl，不重复上传文件。
  const preserveBodyPrompt = [
    "保持待换装主参考图的人物身高比例、头身比、肩宽、腰线、腿长、身体宽度、姿势、镜头距离和人物在画面中的位置不变。",
    "仅替换上衣和下装，不改变人物体型，不拉宽或压扁人物，不重塑身体轮廓，不改变原图构图和画面宽高比例。",
    String(params.prompt || "").trim(),
  ].filter(Boolean).join(" ")
  return runRhWorkflowFull({
    baseUrl: "https://www.runninghub.cn",
    apiKey: params.apiKey,
    workflowId: "2089616529817161730",
    files: [
      { node: "2", slot: "image", file: params.personImage, filename: params.personFilename },
      { node: "4", slot: "image", file: params.bottomImage, filename: params.bottomFilename },
      {
        node: "5",
        slot: "image",
        file: params.bottomDetailImage || params.bottomImage,
        filename: params.bottomDetailFilename || params.bottomFilename,
      },
      { node: "16", slot: "image", file: params.topImage, filename: params.topFilename },
      {
        node: "29",
        slot: "image",
        file: params.topDetailImage || params.topImage,
        filename: params.topDetailFilename || params.topFilename,
      },
    ],
    inputs: [
      { node: "6", slot: "prompt", value: preserveBodyPrompt },
      { node: "3", slot: "aspectRatio", value: String(params.aspectRatio || "3:4") },
      { node: "3", slot: "resolution", value: String(params.resolution || "2k").toLowerCase() },
      { node: "30", slot: "apiKey", value: params.walletKey },
    ],
    runOpts: {
      addMetadata: true,
      instanceType: "default",
      usePersonalQueue: false,
      signal: params.signal,
    },
    onTaskId: params.onTaskId,
  })
}

/** AI 换脸固定合同。 */
export function runRhFaceSwapWorkflow(params: RhFaceSwapParams) {
  // 发布工作流保留了 102/107/108 的示例角度图；不覆盖时，模型仍会读取云端示例。
  // 未上传额外角度时，用用户自己的主人物图覆盖这三个节点，禁止示例图参与推理。
  const fallbackAngleFilename = (suffix: string) => {
    const base = String(params.personFilename || "person.png")
    const dot = base.lastIndexOf(".")
    return dot > 0 ? `${base.slice(0, dot)}-${suffix}${base.slice(dot)}` : `${base}-${suffix}.png`
  }
  return runRhFixedWorkflow({
    ...params,
    uploads: [
      { label: "待换脸图片", nodeId: "1", file: params.targetImage, filename: params.targetFilename },
      { label: "人物形象图", nodeId: "13", file: params.personImage, filename: params.personFilename },
      {
        label: "人物角度图 1",
        nodeId: "102",
        file: params.angleImage1 || params.personImage,
        filename: params.angleFilename1 || fallbackAngleFilename("angle1"),
      },
      {
        label: "人物角度图 2",
        nodeId: "107",
        file: params.angleImage2 || params.personImage,
        filename: params.angleFilename2 || fallbackAngleFilename("angle2"),
      },
      {
        label: "人物角度图 3",
        nodeId: "108",
        file: params.angleImage3 || params.personImage,
        filename: params.angleFilename3 || fallbackAngleFilename("angle3"),
      },
    ],
  }, {
    workflowId: "2090714248283516929",
    promptNode: "101",
    promptFieldName: "text",
    settings: [
      { nodeId: "93", fieldName: "base_url", value: () => "https://www.runninghub.cn/openapi/v2" },
      { nodeId: "93", fieldName: "apiKey", value: (value) => value.walletKey },
    ],
  })
}

/** fetchWorkflowSchema 返回的字段结构 */
export interface RhSchemaField {
  node: string
  slot: string
  fieldType?: "TEXT" | "NUMBER" | "SELECT" | "BOOLEAN" | "IMAGE" | "SLIDER" | string
  defaultValue?: any
  label?: string
  required?: boolean
  options?: string[]
  min?: number
  max?: number
  step?: number
}

export interface RhWorkflowSchema {
  workflowId: string
  title?: string
  fields: RhSchemaField[]
}

/**
 * 从 RunningHub 拉取工作流配置（字段列表）。
 * 官方文档没明确写这个端点，但前端常用 /openapi/v2/workflow/{id}；拉不到就返回 null，UI 会让用户手动填/导 JSON
 */
export async function fetchWorkflowSchema(
  baseUrl: string | undefined,
  apiKey: string,
  workflowId: string,
): Promise<RhWorkflowSchema | null> {
  const base = resolveBase(baseUrl)
  const candidates = [
    rhUrl(base, `/openapi/v2/workflow/${workflowId}`),
    rhUrl(base, `/openapi/v2/workflow/info/${workflowId}`),
    rhUrl(base, `/openapi/v2/my/workflow/${workflowId}`),
  ]
  for (const url of candidates) {
    try {
      const resp = await fetch(url, { headers: authHeaders(apiKey) })
      if (!resp.ok) continue
      const raw = await resp.json().catch(() => null)
      if (!raw || typeof raw !== "object") continue
      // RH 返回 { code, msg, data: {...} }；code !== 0 视为失败
      if (typeof (raw as any).code === "number" && (raw as any).code !== 0) continue
      const data = (raw as any).data && typeof (raw as any).data === "object" ? (raw as any).data : raw
      // 找字段数组：兼容多种可能的字段名
      const rawFields: any[] =
        data.nodeInfoList ||
        data.fields ||
        data.inputs ||
        data.inputFields ||
        data.params ||
        data.nodes?.flatMap?.((n: any) => n.inputs || n.fields || []) ||
        (Array.isArray(data) ? data : [])
      if (!Array.isArray(rawFields) || rawFields.length === 0) continue
      const fields: RhSchemaField[] = rawFields
        .filter((f: any) => f && typeof f === "object")
        .map((f: any) => {
          // 字段名兼容：可能在 fieldName/name/key/inputName/slot 里
          const slotName = String(
            f.fieldName ?? f.name ?? f.key ?? f.inputName ?? f.field ?? f.slot ?? "",
          )
          const nodeName = String(
            f.nodeId ?? f.node_id ?? f.node ?? f.id ?? f.workflowNodeId ?? "",
          )
          const rawType = String(f.fieldType ?? f.type ?? f.inputType ?? "TEXT").toUpperCase()
          // 把常见类型名归一化
          let fieldType = rawType
          if (/(IMAGE|IMAGEUPLOAD|IMAGE_INPUT)/.test(rawType)) fieldType = "IMAGE"
          else if (/(SELECT|DROPDOWN|COMBO)/.test(rawType)) fieldType = "SELECT"
          else if (/(BOOLEAN|BOOL|CHECKBOX)/.test(rawType)) fieldType = "BOOLEAN"
          else if (/(NUMBER|INT|FLOAT|INTEGER|SLIDER)/.test(rawType)) fieldType = "NUMBER"
          return {
            node: nodeName,
            slot: slotName,
            fieldType,
            defaultValue: f.fieldValue ?? f.default ?? f.value ?? "",
            label: f.label ?? f.title ?? slotName,
            required: !!f.required,
            options: Array.isArray(f.options)
              ? f.options.map(String)
              : Array.isArray(f.choices)
                ? f.choices.map(String)
                : undefined,
            min: f.min != null ? Number(f.min) : undefined,
            max: f.max != null ? Number(f.max) : undefined,
            step: f.step != null ? Number(f.step) : undefined,
          }
        })
        .filter((f) => f.node && f.slot)
      if (fields.length === 0) continue
      return {
        workflowId,
        title: data.title || data.name || `工作流 ${workflowId}`,
        fields,
      }
    } catch {
      // try next candidate
    }
  }
  return null
}

/** 单个输入项：UI 用 node/slot/value 三个字段，RH 原生 payload 细节在 lib 内部转 */
export interface RhInput {
  node: string
  slot: string
  value: unknown
}
export interface RhFileInput {
  file?: File | Blob
  filename?: string
  node: string
  slot: string
  /** 传数组（BatchImage 批量图片节点） */
  batch?: boolean
  /**
   * 写入 nodeInfoList 的值形态：
   * - fileName：RH 原始 fileName
   * - inputRelativePath：Comfy input 相对路径（推荐给 ImageLoader/LoadImage）
   * - downloadUrl：完整 URL
   * - preferFileName：兼容旧逻辑
   */
  valueMode?: "fileName" | "inputRelativePath" | "downloadUrl" | "preferFileName"
  /** 已上传好的字段值（跳过再次 upload，用于路径重试） */
  preuploadedValue?: string
}
/**
 * 仅「上传路径/读图失败」才换路径重试。
 * 注意：Setter StopIteration 也可能出在流程后段（如 PreviewImage→Set_第一次高清），
 * 那种情况换 openapi/ 前缀只会白白再跑一整轮，故不纳入自动重试。
 */
function isLikelyUploadPathFailure(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "")
  return /Invalid image|Image not found|cannot identify image|No such file|LoadImage|file.?not.?found|无法读取|找不到.*图|does not exist|No image|image file is invalid|is not a valid image/i.test(msg)
}

/**
 * 为单个上传结果生成「写入 LoadImage.image」的候选值。
 * RH 有时返回 basename，实际文件在 input/openapi/ 下；只传一种路径会空图 → Setter StopIteration。
 */
function buildImageValueCandidates(
  up: RhUploadedMedia,
  mode: NonNullable<RhFileInput["valueMode"]> | "preferFileName" = "preferFileName",
  preuploaded?: string,
): string[] {
  const out: string[] = []
  const add = (v?: string) => {
    const x = String(v || "").trim()
    if (!x || out.includes(x)) return
    out.push(x)
  }
  if (preuploaded) add(preuploaded)

  if (mode === "downloadUrl") {
    add(up.downloadUrl)
    for (const c of up.inputPathCandidates) add(c)
    add(up.fileName)
    return out
  }
  if (mode === "inputRelativePath") {
    add(up.inputRelativePath)
    for (const c of up.inputPathCandidates) add(c)
    add(up.fileName)
    return out
  }
  if (mode === "fileName") {
    add(up.fileName)
    for (const c of up.inputPathCandidates) add(c)
    return out
  }

  // preferFileName：
  // 1) RH 原始 fileName（姿势迁移/换装主路径）
  // 2) 若 fileName 只是 basename，立刻补 openapi/basename（RH 上传常落在 input/openapi/）
  // 3) 其余候选
  const rawName = String(up.fileName || "").trim()
  const base = rawName.split("/").filter(Boolean).pop() || ""
  add(rawName)
  if (base && !rawName.includes("/")) {
    add(`openapi/${base}`)
  }
  add(up.inputRelativePath)
  for (const c of up.inputPathCandidates) add(c)
  add(up.downloadUrl)
  if (base) {
    add(base)
    add(`openapi/${base}`)
  }
  return out
}

/** 一键：上传 + 提交 + 轮询。图片路径若触发空图类失败，会按候选自动重试（不重复上传）。 */
export async function runRhWorkflowFull(params: {
  baseUrl?: string
  apiKey: string
  workflowId: string
  kind?: "workflow" | "ai-app"
  inputs?: RhInput[]
  files?: RhFileInput[]
  runOpts?: RhRunOptions
  pollOpts?: PollOptions
  /** 提交成功立刻回调（在轮询前），便于刷新后续接 */
  onTaskId?: (taskId: string) => void
  /** 上传与提交阶段状态，供前端区分失败发生在哪一步 */
  onStage?: (stage: string) => void
}): Promise<PollResult & { taskId: string }> {
  const { baseUrl, apiKey, workflowId, kind, inputs = [], files = [], runOpts, pollOpts, onTaskId, onStage } = params

  type PreparedFile = {
    node: string
    slot: string
    batch?: boolean
    candidates: string[]
  }

  const prepared: PreparedFile[] = []
  let uploadIndex = 0
  for (const f of files) {
    uploadIndex += 1
    onStage?.(`正在上传第${uploadIndex}张图片（节点 ${f.node}.${f.slot}）`)
    const mode = f.valueMode || "preferFileName"
    let candidates: string[] = []
    if (String(f.preuploadedValue || "").trim()) {
      candidates = [String(f.preuploadedValue).trim()]
      // eslint-disable-next-line no-console
      console.log("[RH] reuse uploaded value", {
        node: f.node,
        slot: f.slot,
        valPreview: candidates[0].slice(0, 160),
      })
    } else {
      if (!f.file) throw new Error(`缺少上传文件（node=${f.node}）`)
      const up = await uploadMediaDetailed(baseUrl, apiKey, f.file, f.filename)
      candidates = buildImageValueCandidates(up, mode)
      // eslint-disable-next-line no-console
      console.log("[RH] uploaded", {
        node: f.node,
        slot: f.slot,
        mode,
        fileName: up.fileName,
        inputRelativePath: up.inputRelativePath,
        candidates,
        hasUrl: !!up.downloadUrl,
        valPreview: String(candidates[0] || "").slice(0, 160),
      })
    }
    candidates = candidates.map((c) => String(c || "").trim()).filter(Boolean)
    if (!candidates.length) {
      throw new Error(`上传成功但无法得到可用文件名（node=${f.node}）`)
    }
    prepared.push({
      node: f.node,
      slot: f.slot,
      batch: !!(f as any).batch,
      candidates,
    })
  }

  // 每个文件各自的候选指针；笛卡尔积太贵，改为「同步推进」：第 k 次尝试取每个文件的第 min(k, last) 个候选
  const maxAttempts = Math.max(1, ...prepared.map((p) => p.candidates.length), 1)
  let lastErr: unknown = null
  let submittedTaskId: string | null = null

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (pollOpts?.signal?.aborted) throw new DOMException("已取消", "AbortError")

    const payload: Array<{ nodeId: string; fieldName: string; fieldValue: any }> = inputs.map((f) => ({
      nodeId: f.node,
      fieldName: f.slot,
      fieldValue: f.value,
    }))

    for (const p of prepared) {
      const idx = Math.min(attempt, p.candidates.length - 1)
      // 第 0 次用 candidates[0]；失败后换下一个尚未用过的
      const val = p.candidates[idx]
      payload.push({
        nodeId: p.node,
        fieldName: p.slot,
        fieldValue: p.batch ? JSON.stringify([val]) : val,
      })
    }

    // eslint-disable-next-line no-console
    console.log(
      "[RH] submit",
      kind || "workflow",
      workflowId,
      `attempt=${attempt + 1}/${maxAttempts}`,
      "nodeInfoList=",
      payload.map((x) => ({
        nodeId: x.nodeId,
        fieldName: x.fieldName,
        fieldValue:
          typeof x.fieldValue === "string"
            ? x.fieldValue.length > 80
              ? x.fieldValue.slice(0, 40) + "…"
              : x.fieldValue
            : x.fieldValue,
      })),
    )

    try {
      onStage?.('图片上传成功，正在提交工作流')
      const taskId = await runWorkflow(baseUrl, apiKey, workflowId, payload, { ...runOpts, kind })
      submittedTaskId = taskId
      onStage?.(`RunningHub 已接收，任务号 ${String(taskId)}`)
      try {
        onTaskId?.(String(taskId))
      } catch {
        /* ignore bind errors */
      }
      const res = await pollWorkflow(baseUrl, apiKey, taskId, pollOpts)
      if (attempt > 0) {
        // eslint-disable-next-line no-console
        console.log("[RH] path-retry succeeded on attempt", attempt + 1)
      }
      return { ...res, taskId }
    } catch (err) {
      lastErr = err
      const canRetry =
        !submittedTaskId &&
        attempt < maxAttempts - 1 &&
        isLikelyUploadPathFailure(err) &&
        prepared.some((p) => p.candidates.length > attempt + 1)
      // eslint-disable-next-line no-console
      console.warn("[RH] submit/poll failed", {
        attempt: attempt + 1,
        canRetry,
        message: String((err as any)?.message || err).slice(0, 240),
      })
      if (!canRetry) throw err
      // 继续用下一组路径候选；不重复上传
      if (pollOpts?.onStatus) {
        try {
          pollOpts.onStatus("running" as any, { status: "RUNNING" } as any)
        } catch {
          /* ignore */
        }
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || "运行失败"))
}
