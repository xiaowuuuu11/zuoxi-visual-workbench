import { getPocketBaseUrl } from "./pb"
import { vibexAuthHeaders } from "./rhLogin"
import { getActiveLlmWalletKey, getLlmChatBaseUrl, loadRhConfig } from "./rhStore"

export interface LlmProviderInput {
  protocol?: "openai" | "media" | "runninghub" | "comfyui"
  baseUrl?: string
  apiKey?: string
}

export type LlmContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "video_url"; video_url: { url: string } }

export interface LlmMessage {
  role: "system" | "user" | "assistant"
  content: string | LlmContentPart[]
}

export interface LlmCallOptions {
  messages: LlmMessage[]
  page?: string
  max_tokens?: number
  temperature?: number
  signal?: AbortSignal
  request_id?: string
  apiKey?: string
  provider?: LlmProviderInput | null
}

export interface LlmCallResult {
  ok: boolean
  status: "success" | "failed" | "running" | "pending" | "not_found"
  text: string
  error?: string
  model?: string
  usage?: unknown
  needsLogin?: boolean
  raw?: unknown
}

export interface LlmModelInfo {
  model: string
  rh_model_id: string
  max_tokens: number
  timeout_s: number
  supports_temperature: boolean
}

// RunningHub LLM 是同步代理请求，正常响应可能超过几十秒；超时只作为最后兜底。
const CHAT_ABORT_MS = 180000
const CHAT_POLL_MS = 3000
const CHAT_POLL_LIMIT_MS = 90000
const POCKETBASE_BASE = getPocketBaseUrl().replace(/\/+$/, "")
const OPENAI_PROXY_BASE = `${getPocketBaseUrl().replace(/\/+$/, "")}/api/openai-proxy`

function proxyUrl(path: string): string {
  const clean = path.startsWith("/") ? path : `/${path}`
  return `${OPENAI_PROXY_BASE}${clean}`
}

function uuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `req-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`
}

function parseMaybeJson(value: string): unknown {
  const trimmed = value.trim()
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return value
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function isStatusOnlyText(value: unknown): boolean {
  return typeof value === "string" && /^(success|ok|accepted|queued|running|pending)$/i.test(String(value).trim())
}

function extractDeepText(value: unknown, depth = 0): string {
  if (depth > 10 || value == null) return ""
  if (typeof value === "string") {
    const parsed = parseMaybeJson(value)
    if (parsed !== value) return extractDeepText(parsed, depth + 1)
    return isStatusOnlyText(value) ? "" : value.trim()
  }
  if (Array.isArray(value)) {
    return value.map((item) => extractDeepText(item, depth + 1)).filter(Boolean).join("\n").trim()
  }
  if (typeof value !== "object") return ""
  const obj = value as Record<string, unknown>
  for (const key of ["text", "content", "output", "answer", "response", "result", "message", "value", "data", "contentText"]) {
    const found = extractDeepText(obj[key], depth + 1)
    if (found) return found
  }
  for (const nested of Object.values(obj)) {
    const found = extractDeepText(nested, depth + 1)
    if (found) return found
  }
  return ""
}

function extractLlmText(data: any): string {
  const candidates = [
    data?.choices?.[0]?.message?.content,
    data?.choices?.[0]?.text,
    data?.data?.choices?.[0]?.message?.content,
    data?.data?.choices?.[0]?.text,
    data?.result?.text,
    data?.result?.content,
    data?.data?.result?.text,
    data?.data?.result?.content,
    data?.content,
    data?.text,
    data?.data?.content,
    data?.data?.text,
    data?.output,
    data?.response,
    data?.answer,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      const parsed = parseMaybeJson(candidate)
      return parsed === candidate ? candidate.trim() : extractDeepText(parsed)
    }
    if (Array.isArray(candidate)) {
      const joined = candidate
        .map((part: any) => (typeof part === "string" ? part : extractDeepText(part)))
        .filter(Boolean)
        .join("\n")
        .trim()
      if (joined) return joined
    }
  }
  return extractDeepText(data)
}

function extractLlmError(data: any): string {
  const code = readableValue(data?.errorCode || data?.error || data?.code)
  const reason = extractLlmText(data?.failedReason) || readableValue(data?.errorMessage || data?.message)
  if (code === "empty_model_response") return "model_empty_response"
  return reason || code
}

function readableValue(value: unknown): string {
  if (typeof value === "string") return value.trim()
  if (value == null) return ""
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>
    for (const key of ["message", "errorMessage", "error", "text", "content", "reason", "code"]) {
      const found = readableValue(obj[key])
      if (found) return found
    }
    return ""
  }
  return String(value).trim()
}

function parseProxyPayload(data: any): any {
  if (!data || typeof data !== "object") return data
  if (typeof data.raw !== "string" || !data.raw.trim()) return data
  const raw = data.raw.trim()
  const json = parseMaybeJson(raw)
  if (json !== raw) return json
  // 兼容代理以 raw 返回的 SSE：只提取 data: 行中的 JSON 增量。
  const chunks: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const value = line.replace(/^data:\s*/i, "").trim()
    if (!value || value === "[DONE]") continue
    const parsed = parseMaybeJson(value)
    const text = extractLlmText(parsed)
    if (text) chunks.push(text)
  }
  return chunks.length ? { text: chunks.join("") } : data
}

function buildHeaders(explicitKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...vibexAuthHeaders(),
  }
  if (explicitKey) headers["X-Rh-Api-Key"] = explicitKey
  return headers
}

function normalizeBusinessError(data: any, httpStatus?: number): LlmCallResult | null {
  const blob = `${readableValue(data?.error || data?.fingerprint)}\n${readableValue(data?.message || data?.text)}`
  if (data?.error === "insufficient_balance" || httpStatus === 402 || /insufficient|余额不足|\bquota\b|funds|payment/i.test(blob)) {
    return { ok: false, status: "failed", text: "", error: "insufficient_balance", needsLogin: false }
  }
  if (data?.error === "api_key_invalid" || /api_key_invalid|APIKEY_INVALID|APIKEY_USER_NOT_FOUND/i.test(blob)) {
    return { ok: false, status: "failed", text: "", error: "api_key_invalid", needsLogin: false }
  }
  if (data?.error === "api_key_required" || /api_key_required|未找到可用密钥|未配置.*密钥/i.test(blob)) {
    return { ok: false, status: "failed", text: "", error: "api_key_required", needsLogin: false }
  }
  if (httpStatus === 412 || data?.error === "rh_login_required") {
    return { ok: false, status: "failed", text: "", error: readableValue(data?.error) || "rh_login_required", needsLogin: false }
  }
  return null
}

async function readJsonSafe(res: Response): Promise<any> {
  return res.json().catch(() => ({} as any))
}

async function pollLlmJob(requestId: string, signal: AbortSignal, deadline: number): Promise<LlmCallResult | null> {
  while (Date.now() < deadline) {
    if (signal.aborted) return { ok: false, status: "failed", text: "", error: "aborted" }
    try {
      const res = await fetch(`${POCKETBASE_BASE}/api/llm/poll`, {
        method: "POST",
        credentials: "include",
        headers: buildHeaders(),
        body: JSON.stringify({ request_id: requestId }),
        signal,
      })
      const data = await readJsonSafe(res)
      if (data?.status === "success") {
        const text = extractLlmText(data)
        return text
          ? { ok: true, status: "success", text, model: data.model }
          : { ok: false, status: "failed", text: "", error: "empty_model_response" }
      }
      if (data?.status === "failed" || data?.status === "not_found") {
        return { ok: false, status: "failed", text: "", error: extractLlmError(data) || data.status }
      }
    } catch (error) {
      if (signal.aborted) return { ok: false, status: "failed", text: "", error: "aborted" }
    }
    await new Promise<void>((resolve) => window.setTimeout(resolve, CHAT_POLL_MS))
  }
  return null
}

export async function callLlmWithFallback(modelName: string, opts: LlmCallOptions): Promise<LlmCallResult> {
  const provider = opts.provider || null
  const isRunningHub = !provider || provider.protocol === "runninghub"
  const rhConfig = isRunningHub ? loadRhConfig() : null
  const requestId = opts.request_id || uuid()
  const clientKey = String(provider?.apiKey || opts.apiKey || (rhConfig ? getActiveLlmWalletKey(rhConfig) : "")).trim()
  if (!clientKey) {
    return { ok: false, status: "failed", text: "", error: "api_key_required", needsLogin: false }
  }

  const payload: Record<string, unknown> = {
    model: modelName,
    messages: opts.messages,
    max_tokens: opts.max_tokens,
    temperature: opts.temperature,
    stream: false,
  }
  if (opts.page) payload.metadata = { page: opts.page, request_id: requestId }

  const ctrl = new AbortController()
  const timeoutId = window.setTimeout(() => ctrl.abort(), CHAT_ABORT_MS)
  const onAbort = () => ctrl.abort()
  opts.signal?.addEventListener("abort", onAbort, { once: true })

  try {
    const proxyPath = isRunningHub ? "/api/llm/chat" : "/forward"
    const requestBody = isRunningHub
      ? {
          model: modelName,
          messages: opts.messages,
          max_tokens: opts.max_tokens,
          temperature: opts.temperature,
          stream: false,
          apiKey: clientKey,
          page: opts.page,
          request_id: requestId,
          region: rhConfig?.region || "cn",
          llm_base_url: rhConfig ? getLlmChatBaseUrl(rhConfig) : undefined,
        }
      : {
          baseUrl: String(provider?.baseUrl || "").trim(),
          apiKey: clientKey,
          method: "POST",
          path: "/chat/completions",
          body: payload,
        }
    if (!isRunningHub && !String(provider?.baseUrl || "").trim()) {
      return { ok: false, status: "failed", text: "", error: "base_url_required" }
    }
    const targetUrl = isRunningHub
      ? `${POCKETBASE_BASE}${proxyPath}`
      : proxyUrl("/forward")
    const res = await fetch(targetUrl, {
      method: "POST",
      credentials: "include",
      headers: buildHeaders(clientKey),
      body: JSON.stringify(requestBody),
      signal: ctrl.signal,
    })
    const data = parseProxyPayload(await readJsonSafe(res))

    if (res.status === 404) return { ok: false, status: "failed", text: "", error: "not_found", raw: data }
    if (!res.ok && data?.ok !== true) {
      const norm = normalizeBusinessError(data, res.status)
      if (norm) return norm
      return { ok: false, status: "failed", text: "", error: readableValue(data?.message) || readableValue(data?.error) || "unknown", model: data?.model }
    }
    if (data?.ok === false) {
      const norm = normalizeBusinessError(data, res.status)
      if (norm) return norm
      return { ok: false, status: "failed", text: "", error: readableValue(data?.message) || readableValue(data?.error) || "unknown", model: data?.model }
    }

    const text = extractLlmText(data)
    if (!text) {
      return { ok: false, status: "failed", text: "", error: extractLlmError(data) || "empty_model_response", model: data?.model || modelName, usage: data?.usage }
    }
    return { ok: true, status: "success", text, error: extractLlmError(data), model: data?.model || modelName, usage: data?.usage }
  } catch (error) {
    if (opts.signal?.aborted) return { ok: false, status: "failed", text: "", error: "aborted" }
    if (ctrl.signal.aborted && isRunningHub) {
      const polled = await pollLlmJob(requestId, opts.signal || new AbortController().signal, Date.now() + CHAT_POLL_LIMIT_MS)
      return polled || { ok: false, status: "failed", text: "", error: "timeout" }
    }
    return { ok: false, status: "failed", text: "", error: readableValue(error instanceof Error ? error.message : error) || "network_error" }
  } finally {
    window.clearTimeout(timeoutId)
    opts.signal?.removeEventListener("abort", onAbort)
  }
}

export async function listLlmModels(): Promise<LlmModelInfo[]> {
  return []
}
