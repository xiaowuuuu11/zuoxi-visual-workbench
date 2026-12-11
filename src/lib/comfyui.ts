// ComfyUI 本地直连 helper（浏览器 -> 本机 http://127.0.0.1:8188）
// 用户本地 ComfyUI 启动后，前端直接上传图片、提交工作流、轮询历史、下载结果

const DEFAULT_COMFY_BASE = "http://127.0.0.1:8188"

export function getComfyBaseUrl(): string {
  try {
    return localStorage.getItem("comfyui_base_url") || DEFAULT_COMFY_BASE
  } catch {
    return DEFAULT_COMFY_BASE
  }
}

export function setComfyBaseUrl(url: string) {
  try {
    localStorage.setItem("comfyui_base_url", url.replace(/\/$/, ""))
  } catch {}
}

export interface ComfySystemStats {
  system: {
    stats?: Record<string, unknown>
  }
}

// 用 XHR 而不是 fetch：避免 _rh_inspect 的 patchedFetch 把失败请求上报成 runtime error 刷屏
export function pingComfy(baseUrl = getComfyBaseUrl()): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const xhr = new XMLHttpRequest()
      xhr.open("GET", `${baseUrl}/system_stats`, true)
      xhr.timeout = 2500
      xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300)
      xhr.onerror = () => resolve(false)
      xhr.ontimeout = () => resolve(false)
      xhr.send()
    } catch {
      resolve(false)
    }
  })
}

/**
 * 上传图片到 ComfyUI，返回服务端 filename（放在 input 目录）
 * ComfyUI 官方返回字段是 name（不是 filename）
 * 使用 XHR 而不是 fetch：HTTPS 预览页 fetch 本机 http 会在 _rh_inspect 里刷 runtime error；
 * XHR 静默失败更干净。
 */
export function uploadImageToComfy(
  file: File,
  baseUrl = getComfyBaseUrl(),
): Promise<{ filename: string; subfolder: string; type: string }> {
  return new Promise((resolve, reject) => {
    try {
      // 给每次上传一个唯一文件名，避免同名互相覆盖（尤其是画板导出的 edited.png）
      const origName = file.name || "upload.png"
      const dot = origName.lastIndexOf(".")
      const base = dot > 0 ? origName.slice(0, dot) : origName
      const ext = dot > 0 ? origName.slice(dot) : ".png"
      const uniq = `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${ext}`
      const fd = new FormData()
      fd.append("image", file, uniq)
      fd.append("overwrite", "false")
      const xhr = new XMLHttpRequest()
      xhr.open("POST", `${baseUrl}/upload/image`, true)
      xhr.timeout = 60000
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error(`上传图片失败 (HTTP ${xhr.status}) ${xhr.responseText || ""}`.trim()))
          return
        }
        let data: { name?: string; filename?: string; subfolder?: string; type?: string }
        try {
          data = JSON.parse(xhr.responseText) as { name?: string; filename?: string; subfolder?: string; type?: string }
        } catch {
          reject(new Error("上传响应解析失败"))
          return
        }
        const name = String(data.name || data.filename || "").trim()
        if (!name) {
          reject(new Error("上传成功但未返回文件名，请检查 ComfyUI 版本或上传接口"))
          return
        }
        const subfolder = String(data.subfolder || "").replace(/^[/\\]+|[/\\]+$/g, "")
        const filename = subfolder ? `${subfolder}/${name}` : name
        resolve({
          filename,
          subfolder,
          type: data.type || "input",
        })
      }
      xhr.onerror = () => reject(new Error("无法连接到 ComfyUI（请确认它已启动，且地址在同一浏览器上下文）"))
      xhr.ontimeout = () => reject(new Error("上传图片超时"))
      xhr.send(fd)
    } catch (e) {
      reject(e instanceof Error ? e : new Error("上传失败"))
    }
  })
}

export interface ComfyQueuePromptResp {
  prompt_id: string
  number?: number
  node_errors?: Record<string, unknown>
  error?: { message?: string; details?: string }
}

/** 本机模型文件名别名：模板写了机器上没有的名字时，自动落到常见替代 */
const COMFY_MODEL_ALIASES: Record<string, string> = {
  // 仅高清：用户机上只有非 fp8 版
  "flux-2-klein-9b-kv-fp8.safetensors": "flux-2-klein-9b-kv.safetensors",
}

const MODEL_NAME_KEYS = new Set([
  "unet_name",
  "ckpt_name",
  "vae_name",
  "clip_name",
  "clip_name1",
  "clip_name2",
  "model_name",
  "lora_name",
])

/**
 * 兼容本机节点升级 / 模型文件名差异：
 * - InpaintCropImproved 新版本必填 device_mode
 * - UNET 等模型名若模板用了本机没有的文件，按别名替换
 */
export function normalizeComfyWorkflowForSubmit(
  workflow: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [nodeId, raw] of Object.entries(workflow || {})) {
    if (!raw || typeof raw !== "object") {
      out[nodeId] = raw
      continue
    }
    const node = raw as { class_type?: string; inputs?: Record<string, unknown>; [k: string]: unknown }
    const classType = String(node.class_type || "")
    const inputs = { ...(node.inputs || {}) }
    let changed = false

    if (classType === "InpaintCropImproved") {
      const existing =
        (typeof inputs.device_mode === "string" && inputs.device_mode.trim()) ||
        (typeof inputs.device === "string" && inputs.device.trim()) ||
        ""
      const mode = existing || "cpu (compatible)"
      // 新版读 device_mode；部分旧版仍读 device —— 两个都写上最稳
      if (inputs.device_mode !== mode) {
        inputs.device_mode = mode
        changed = true
      }
      if (!inputs.device) {
        inputs.device = mode
        changed = true
      }
    }

    for (const key of Object.keys(inputs)) {
      if (!MODEL_NAME_KEYS.has(key)) continue
      const val = inputs[key]
      if (typeof val !== "string") continue
      const alias = COMFY_MODEL_ALIASES[val]
      if (alias && alias !== val) {
        inputs[key] = alias
        changed = true
      }
    }

    out[nodeId] = changed ? { ...node, inputs } : raw
  }
  return out
}

export async function queuePrompt(
  workflow: Record<string, unknown>,
  baseUrl = getComfyBaseUrl(),
): Promise<string> {
  const prompt = normalizeComfyWorkflowForSubmit(workflow)
  // 调试：确认裁剪节点是否带上 device_mode（用户本机 Comfy 升级后必填）
  try {
    const missing: string[] = []
    for (const [id, raw] of Object.entries(prompt)) {
      const n = raw as { class_type?: string; inputs?: Record<string, unknown> }
      if (n?.class_type === "InpaintCropImproved" && !String(n.inputs?.device_mode || "").trim()) {
        missing.push(id)
      }
    }
    if (missing.length) {
      // eslint-disable-next-line no-console
      console.warn("[Comfy] InpaintCropImproved still missing device_mode after normalize:", missing)
    } else {
      // eslint-disable-next-line no-console
      console.log(
        "[Comfy] queuePrompt normalized InpaintCropImproved device_mode ok",
        Object.entries(prompt)
          .filter(([, raw]) => (raw as any)?.class_type === "InpaintCropImproved")
          .map(([id, raw]) => `${id}=${String((raw as any)?.inputs?.device_mode || "")}`),
      )
    }
  } catch {
    /* ignore */
  }
  const res = await fetch(`${baseUrl}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`提交工作流失败 (HTTP ${res.status}) ${text}`)
  }
  const data = (await res.json()) as ComfyQueuePromptResp
  if (data.error) {
    const base = data.error.message || data.error.details || "工作流执行错误"
    const nodeErr = data.node_errors && typeof data.node_errors === "object"
      ? Object.entries(data.node_errors)
          .slice(0, 3)
          .map(([id, err]) => {
            const e = err as { errors?: Array<{ message?: string; details?: string }>; class_type?: string }
            const first = e?.errors?.[0]
            const msg = first?.message || first?.details || JSON.stringify(err).slice(0, 160)
            return `#${id}${e?.class_type ? `(${e.class_type})` : ""} ${msg}`
          })
          .join("；")
      : ""
    throw new Error(nodeErr ? `${base}：${nodeErr}` : base)
  }
  // 有的 Comfy 版本 error 为空但 node_errors 有内容，且仍可能不给 prompt_id
  if (data.node_errors && Object.keys(data.node_errors).length > 0 && !data.prompt_id) {
    const nodeErr = Object.entries(data.node_errors)
      .slice(0, 3)
      .map(([id, err]) => {
        const e = err as { errors?: Array<{ message?: string; details?: string }>; class_type?: string }
        const first = e?.errors?.[0]
        const msg = first?.message || first?.details || JSON.stringify(err).slice(0, 160)
        return `#${id}${e?.class_type ? `(${e.class_type})` : ""} ${msg}`
      })
      .join("；")
    throw new Error(`工作流节点校验失败：${nodeErr}`)
  }
  if (!data.prompt_id) throw new Error("未拿到任务 ID")
  return data.prompt_id
}

export interface ComfyHistoryImageRef {
  filename: string
  subfolder?: string
  type?: string
}

export interface ComfyHistoryEntry {
  outputs?: Record<string, {
    images?: ComfyHistoryImageRef[]
    gifs?: ComfyHistoryImageRef[]
    [k: string]: unknown
  }>
  status?: {
    status_str?: string
    completed?: boolean
    messages?: unknown[]
  }
  /** 少数自定义节点会把图挂在顶层 */
  images?: ComfyHistoryImageRef[]
}

export interface ComfyHistoryResp {
  [promptId: string]: ComfyHistoryEntry
}

function isImageRef(v: unknown): v is ComfyHistoryImageRef {
  if (!v || typeof v !== "object") return false
  const o = v as Record<string, unknown>
  return typeof o.filename === "string" && o.filename.length > 0
}

/** 从 status.messages 抽执行错误（RH 节点失败时常只在这里） */
export function extractComfyHistoryError(entry: ComfyHistoryEntry | null | undefined): string {
  if (!entry?.status) return ""
  const messages = entry.status.messages
  if (!Array.isArray(messages)) return ""
  for (const raw of messages) {
    if (!Array.isArray(raw) || raw.length < 2) continue
    const kind = String(raw[0] || "")
    if (!/error|exception|fail/i.test(kind) && kind !== "execution_error") continue
    const payload = raw[1]
    if (!payload || typeof payload !== "object") {
      const s = String(payload || "").trim()
      if (s) return s.slice(0, 400)
      continue
    }
    const p = payload as Record<string, unknown>
    const msg =
      String(p.exception_message || p.message || p.error || p.details || "").trim() ||
      String(p.traceback || "").split("\n").filter(Boolean).slice(-1)[0] ||
      ""
    const node = p.node_id != null ? `节点 ${p.node_id}` : p.node_type ? String(p.node_type) : ""
    const combined = [node, msg].filter(Boolean).join("：")
    if (combined) return combined.slice(0, 500)
  }
  if (String(entry.status.status_str || "").toLowerCase() === "error") {
    return "ComfyUI 执行出错"
  }
  return ""
}

function looksLikeHistoryEntry(v: unknown): v is ComfyHistoryEntry {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return Boolean(o.outputs || o.status || o.prompt || Array.isArray(o.images))
}

/** 从各种 Comfy history 响应形态里抽出 promptId 对应 entry */
function pickHistoryEntry(data: unknown, promptId: string): ComfyHistoryEntry | null {
  if (!data || typeof data !== "object") return null
  const pid = String(promptId || "").trim()
  if (!pid) return null

  // 常见：{ [promptId]: entry }
  const asMap = data as Record<string, unknown>
  if (looksLikeHistoryEntry(asMap[pid])) return asMap[pid] as ComfyHistoryEntry

  // 有的版本包一层 History / history / data
  for (const wrapKey of ["History", "history", "data", "items", "result"]) {
    const nested = asMap[wrapKey]
    if (!nested || typeof nested !== "object") continue
    const hit = pickHistoryEntry(nested, pid)
    if (hit) return hit
  }

  const pidLower = pid.toLowerCase()

  // 单 entry 直接返回（/history/<id> 偶发不包 id）——仅当路径/结构已暗示是该 id 时
  // 禁止把「任意唯一 history 条目」当成当前 prompt，否则会把上一单（如换色）图挂到外景
  if (looksLikeHistoryEntry(data) && !Object.keys(asMap).some((k) => looksLikeHistoryEntry(asMap[k]))) {
    const o = data as Record<string, unknown>
    const selfId = String(o.prompt_id || o.promptId || o.id || "").trim().toLowerCase()
    if (!selfId || selfId === pidLower) return data as ComfyHistoryEntry
  }

  // 宽松：id 大小写/前后空白不一致
  for (const [k, v] of Object.entries(asMap)) {
    if (String(k).trim().toLowerCase() === pidLower && looksLikeHistoryEntry(v)) {
      return v as ComfyHistoryEntry
    }
  }

  // 数组形态
  if (Array.isArray(data)) {
    for (const item of data) {
      if (!item || typeof item !== "object") continue
      const o = item as Record<string, unknown>
      const id = String(o.prompt_id || o.promptId || o.id || "").trim()
      if (id && id.toLowerCase() === pidLower && looksLikeHistoryEntry(item)) {
        return item as ComfyHistoryEntry
      }
      // [promptId, entry]
      if (Array.isArray(item) && item.length >= 2 && String(item[0]) === pid && looksLikeHistoryEntry(item[1])) {
        return item[1] as ComfyHistoryEntry
      }
    }
  }

  return null
}

async function fetchHistoryJson(url: string): Promise<unknown | null> {
  // 优先 XHR：HTTPS 预览页打本机 http 时，比 patched fetch 更少误报，也更稳
  try {
    const viaXhr = await new Promise<unknown | null>((resolve) => {
      try {
        const xhr = new XMLHttpRequest()
        xhr.open("GET", url, true)
        xhr.timeout = 12000
        xhr.onload = () => {
          if (xhr.status < 200 || xhr.status >= 300) {
            resolve(null)
            return
          }
          try {
            resolve(JSON.parse(xhr.responseText || "null"))
          } catch {
            resolve(null)
          }
        }
        xhr.onerror = () => resolve(null)
        xhr.ontimeout = () => resolve(null)
        xhr.send()
      } catch {
        resolve(null)
      }
    })
    if (viaXhr != null) return viaXhr
  } catch {
    /* fall through */
  }
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

export async function getHistory(
  promptId: string,
  baseUrl = getComfyBaseUrl(),
): Promise<ComfyHistoryEntry | null> {
  const root = String(baseUrl || "").replace(/\/+$/, "")
  const pid = String(promptId || "").trim()
  if (!root || !pid) return null

  // 1) 精确路径
  const exact = await fetchHistoryJson(`${root}/history/${encodeURIComponent(pid)}`)
  const fromExact = pickHistoryEntry(exact, pid)
  if (fromExact) return fromExact

  // 2) 分页/限额 history（多任务时 64 条可能挤掉刚完成的）
  for (const q of ["max_items=200", "max_items=500", "max_items=64", ""]) {
    const url = q ? `${root}/history?${q}` : `${root}/history`
    const data = await fetchHistoryJson(url)
    const hit = pickHistoryEntry(data, pid)
    if (hit) return hit
  }

  return null
}

/** 当精确 prompt 丢失时：在近期 history 里找带目标 SaveImage 输出的最新一条 */
export async function findRecentHistoryWithSaves(
  saveNodeIds: string[],
  baseUrl = getComfyBaseUrl(),
  opts?: { withinMs?: number; notBeforeMs?: number },
): Promise<ComfyHistoryEntry | null> {
  const root = String(baseUrl || "").replace(/\/+$/, "")
  if (!root) return null
  const preferred = new Set((saveNodeIds || []).map(String).filter(Boolean))
  if (preferred.size === 0) return null
  const withinMs = opts?.withinMs ?? 30 * 60 * 1000
  // 默认只认「很近」的完成项，避免批量时误拿上一张
  const notBeforeMs = opts?.notBeforeMs ?? Date.now() - withinMs
  const now = Date.now()

  const data =
    (await fetchHistoryJson(`${root}/history?max_items=200`)) ||
    (await fetchHistoryJson(`${root}/history`))
  if (!data || typeof data !== "object") return null

  let best: { entry: ComfyHistoryEntry; ts: number } | null = null
  const bag = data as Record<string, unknown>
  const candidates: Array<[string, unknown]> = Array.isArray(data)
    ? (data as unknown[]).map((v, i) => [String(i), v])
    : Object.entries(bag)

  for (const [, raw] of candidates) {
    if (!looksLikeHistoryEntry(raw)) continue
    const entry = raw as ComfyHistoryEntry
    const outputs = entry.outputs || {}
    let hasSave = false
    for (const id of preferred) {
      const nodeOut = outputs[id] as { images?: unknown[] } | undefined
      if (nodeOut && Array.isArray(nodeOut.images) && nodeOut.images.length > 0) {
        hasSave = true
        break
      }
      // 有的节点输出不在 images，而在更深结构——有 outputs[id] 也算候选
      if (nodeOut && typeof nodeOut === "object") {
        const blob = JSON.stringify(nodeOut)
        if (/"filename"\s*:/.test(blob)) {
          hasSave = true
          break
        }
      }
    }
    if (!hasSave) continue

    // 尽量读完成时间；没有时间戳的条目只有在「很近窗口」才接受
    let ts = 0
    const messages = entry.status?.messages
    if (Array.isArray(messages)) {
      for (const m of messages) {
        if (!Array.isArray(m) || m.length < 2) continue
        const payload = m[1]
        if (payload && typeof payload === "object") {
          const t = Number((payload as Record<string, unknown>).timestamp || 0)
          if (t > ts) ts = t
        }
      }
    }
    // Comfy 时间戳有时是秒
    if (ts > 0 && ts < 1e12) ts *= 1000
    if (ts > 0) {
      if (ts < notBeforeMs - 3000) continue
      if (now - ts > withinMs) continue
    } else {
      // 无时间戳：仅当窗口很短（本次任务内）才考虑，降低误取旧图概率
      if (now - notBeforeMs > 20 * 60 * 1000) continue
      ts = now
    }
    if (!best || ts >= best.ts) best = { entry, ts }
  }
  return best?.entry || null
}

export async function getQueue(baseUrl = getComfyBaseUrl()): Promise<{
  queue_running: { [k: number]: unknown }[]
  queue_pending: { [k: number]: unknown }[]
}> {
  const root = String(baseUrl || "").replace(/\/+$/, "")
  const empty = { queue_running: [] as { [k: number]: unknown }[], queue_pending: [] as { [k: number]: unknown }[] }
  if (!root) return empty
  const data = await fetchHistoryJson(`${root}/queue`)
  if (!data || typeof data !== "object") return empty
  const o = data as { queue_running?: unknown; queue_pending?: unknown }
  return {
    queue_running: Array.isArray(o.queue_running) ? (o.queue_running as { [k: number]: unknown }[]) : [],
    queue_pending: Array.isArray(o.queue_pending) ? (o.queue_pending as { [k: number]: unknown }[]) : [],
  }
}

function queueHasPromptId(
  jobs: unknown[] | undefined,
  promptId: string,
): boolean {
  const pid = String(promptId || "")
  if (!pid || !Array.isArray(jobs)) return false
  return jobs.some((job) => {
    if (Array.isArray(job)) {
      // 官方：[number, prompt_id, prompt, extra, outputs]
      if (String(job[1] || "") === pid) return true
      // 兼容偶发把 id 放在 [0]
      if (String(job[0] || "") === pid) return true
      return job.some((x) => x === pid)
    }
    if (job && typeof job === "object") {
      const o = job as Record<string, unknown>
      return String(o.prompt_id || o.promptId || o.id || "") === pid
    }
    return String(job || "") === pid
  })
}

export function viewImageUrl(filename: string, subfolder: string, type = "output", baseUrl = getComfyBaseUrl()): string {
  const params = new URLSearchParams({ filename, subfolder, type })
  // 必须返回用户浏览器可直连的地址（通常 http://127.0.0.1:8188/view）。
  // 不要改成 /__comfy_view：那是跑在远端预览服务器上的代理，访问不到用户本机 Comfy，
  // 会导致「本地已出图、平台全白/加载失败」。
  return `${String(baseUrl || "").replace(/\/+$/, "")}/view?${params.toString()}`
}

/** 把 input 相对路径（name 或 subfolder/name）转成可预览的 ComfyUI /view URL */
export function viewImageUrlFromRef(ref: string, type = "input", baseUrl = getComfyBaseUrl()): string {
  const cleaned = String(ref || "").trim().replace(/\\/g, "/").replace(/^\/+/, "")
  if (!cleaned) return ""
  const parts = cleaned.split("/").filter(Boolean)
  const filename = parts.pop() || cleaned
  const subfolder = parts.join("/")
  return viewImageUrl(filename, subfolder, type, baseUrl)
}

function dedupeUrls(urls: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const u of urls) {
    if (!u || seen.has(u)) continue
    seen.add(u)
    out.push(u)
  }
  return out
}

export async function pollForResult(
  promptId: string,
  opts: {
    onStatus?: (text: string) => void
    /** 中途已出的成片（可边生成边展示） */
    onImages?: (images: string[]) => void
    /** 已用时长（秒）回调，每秒一次 */
    onElapsed?: (seconds: number) => void
    intervalMs?: number
    deadlineMs?: number
    /** 只收集这些节点的输出（如 SaveImage 节点 id），避免 PreviewImage 姿势预览混进结果 */
    saveNodeIds?: string[]
    /** 期望最少张数（姿势 loop：上传几张姿势就期望几张）。未完成前即使已有部分图也不提前返回 */
    expectMinImages?: number
    /** 硬上限张数（外景/换色=1）。RH 节点偶发一次吐多张近似成片时截断 */
    maxImages?: number
    /** 取消信号 */
    signal?: AbortSignal
    /** 目标 ComfyUI/API 平台地址，默认读 localStorage */
    baseUrl?: string
  } = {},
): Promise<{ images: string[] }> {
  const {
    intervalMs = 2000,
    deadlineMs = 15 * 60 * 1000,
    saveNodeIds,
    expectMinImages = 0,
    maxImages = 0,
    signal,
    baseUrl = getComfyBaseUrl(),
  } = opts
  const hardMax = Math.max(0, Number(maxImages) || 0)
  const startedAt = Date.now()
  const seenStatus = new Set<string>()
  const preferred = new Set((saveNodeIds || []).map(String))
  let lastTickAt = startedAt
  if (signal?.aborted) throw new Error("已取消")
  // 姿势预览 / 中间节点，永不收进最终结果
  // 含外景人物影调预览 111/112/115、换色中间预览 8/44 等
  const blockNodes = new Set([
    "422", "420", "416", "380", "347", "346", "83", "5", "4", "6", "302", "349",
    "8", "44", "111", "112", "115", "343",
  ])
  let lastEmitted = ""

  const pushImageRef = (images: string[], img: ComfyHistoryImageRef, allowTemp: boolean) => {
    const t = String(img.type || "output").toLowerCase()
    // 默认跳过 temp；兜底时可收 temp（有的工作流只把成片写到 temp）
    if (!allowTemp && t === "temp") return
    const filename = String(img.filename || "").trim()
    if (!filename) return
    images.push(viewImageUrl(filename, String(img.subfolder || ""), img.type || "output", baseUrl))
  }

  /** 递归扫节点输出：兼容 images/gifs/ui/url 等多种 RH/自定义节点形态 */
  const collectFromNode = (
    _nodeId: string,
    nodeOut: unknown,
    allowTemp = false,
  ): string[] => {
    const images: string[] = []
    const seen = new Set<unknown>()
    const walk = (val: unknown, depth: number) => {
      if (val == null || depth > 6) return
      if (typeof val === "string") {
        const s = val.trim()
        // 直链成片（部分 RH 节点会把 http(s) 图链写在输出里）
        if (/^https?:\/\//i.test(s) && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(s)) {
          images.push(s)
        }
        return
      }
      if (typeof val !== "object") return
      if (seen.has(val)) return
      seen.add(val)
      if (isImageRef(val)) {
        pushImageRef(images, val, allowTemp)
        return
      }
      if (Array.isArray(val)) {
        for (const item of val) walk(item, depth + 1)
        return
      }
      const o = val as Record<string, unknown>
      // 常见：{ images: [...] } / { gifs: [...] }
      if (Array.isArray(o.images)) for (const img of o.images) walk(img, depth + 1)
      if (Array.isArray(o.gifs)) for (const img of o.gifs) walk(img, depth + 1)
      // 有的节点：{ ui: { images: [...] } }
      if (o.ui && typeof o.ui === "object") walk(o.ui, depth + 1)
      // 有的节点：{ result: [image, ...] } / { output: ... }
      if (o.result != null) walk(o.result, depth + 1)
      if (o.output != null) walk(o.output, depth + 1)
      // 其余字段继续浅扫（避免漏自定义 key）
      for (const [k, v] of Object.entries(o)) {
        if (k === "images" || k === "gifs" || k === "ui" || k === "result" || k === "output") continue
        if (v && typeof v === "object") walk(v, depth + 1)
      }
    }
    walk(nodeOut, 0)
    return images
  }

  const collectAllOutputs = (
    outputs: NonNullable<ComfyHistoryEntry["outputs"]> | undefined,
    optsCollect?: { allowTemp?: boolean; forceAll?: boolean },
  ): string[] => {
    const images: string[] = []
    const allowTemp = Boolean(optsCollect?.allowTemp)
    const forceAll = Boolean(optsCollect?.forceAll)
    const bag = outputs || {}
    // 1) 指定了最终 SaveImage 时：只收这些节点，绝不扫 Preview / 中间图 / 其它工具节点。
    // 旧逻辑在 expectMin=1 且 Save 尚未落盘时，会把人物预览（外景 #111/#112）甚至其它任务图当成成片。
    if (preferred.size > 0) {
      for (const nodeId of preferred) {
        const nodeOut = bag[nodeId]
        if (nodeOut) images.push(...collectFromNode(nodeId, nodeOut, allowTemp))
      }
      return dedupeUrls(images)
    }
    // 2) 未指定最终节点：张数不够 / 强制全扫时扫其他节点（仍屏蔽姿势预览）
    if (forceAll || images.length < Math.max(1, expectMinImages)) {
      for (const [nodeId, nodeOut] of Object.entries(bag)) {
        if (blockNodes.has(nodeId)) continue
        images.push(...collectFromNode(nodeId, nodeOut, allowTemp))
      }
    }
    return dedupeUrls(images)
  }

  const collectFromEntry = (
    entry: ComfyHistoryEntry | null | undefined,
    optsCollect?: { allowTemp?: boolean; forceAll?: boolean },
  ): string[] => {
    if (!entry) return []
    const fromOutputs = collectAllOutputs(entry.outputs || {}, optsCollect)
    if (fromOutputs.length) return fromOutputs
    // 顶层 images 兜底
    if (Array.isArray(entry.images) && entry.images.length) {
      return dedupeUrls(collectFromNode("root", { images: entry.images }, Boolean(optsCollect?.allowTemp)))
    }
    return []
  }

  const isPromptStillInQueue = async (): Promise<boolean> => {
    try {
      const q = await getQueue(baseUrl)
      return queueHasPromptId(q.queue_running, promptId) || queueHasPromptId(q.queue_pending, promptId)
    } catch {
      return true // 队列读失败时保守当作还在跑
    }
  }

  const clampImages = (images: string[]): string[] => {
    const list = dedupeUrls(images || [])
    if (hardMax > 0 && list.length > hardMax) return list.slice(0, hardMax)
    return list
  }

  const emitImages = (images: string[]) => {
    if (!opts.onImages || images.length === 0) return
    const clamped = clampImages(images)
    if (!clamped.length) return
    const key = clamped.join("|")
    if (key === lastEmitted) return
    lastEmitted = key
    opts.onImages(clamped)
  }

  /** 精确 history 丢了时：用近期 SaveImage 输出兜底（换装/棚拍等） */
  const tryRecentSaveFallback = async (): Promise<string[]> => {
    if (preferred.size === 0) return []
    try {
      const recent = await findRecentHistoryWithSaves(Array.from(preferred), baseUrl, {
        withinMs: Math.max(10 * 60 * 1000, Date.now() - startedAt + 5 * 60 * 1000),
        // 只认本次任务开始后的成片，避免批量串图
        notBeforeMs: startedAt - 2000,
      })
      if (!recent) return []
      // 兜底也只收目标 Save 节点（可含 temp），绝不 forceAll 扫其它节点
      return collectFromEntry(recent, { allowTemp: true })
    } catch {
      return []
    }
  }

  // WebSocket 辅助：execution_success / executed 后立刻去拉 history，减少“队列已空但 history 延迟”空窗
  let wsNudge = 0
  let ws: WebSocket | null = null
  try {
    const root = String(baseUrl || "").replace(/\/+$/, "")
    if (root) {
      const u = new URL(root)
      u.protocol = u.protocol === "https:" ? "wss:" : "ws:"
      u.pathname = "/ws"
      u.search = `?clientId=${encodeURIComponent(`wb-${Date.now().toString(36)}`)}`
      ws = new WebSocket(u.toString())
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data || "{}")) as { type?: string; data?: Record<string, unknown> }
          const t = String(msg.type || "")
          const d = msg.data || {}
          const pid = String(d.prompt_id || d.promptId || "")
          if (pid && pid !== promptId) return
          if (
            t === "execution_success" ||
            t === "execution_error" ||
            t === "executed" ||
            t === "executing" ||
            t === "status"
          ) {
            wsNudge++
          }
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    ws = null
  }
  const closeWs = () => {
    try {
      ws?.close()
    } catch {
      /* ignore */
    }
    ws = null
  }
  if (signal) {
    const onAbort = () => closeWs()
    if (signal.aborted) closeWs()
    else signal.addEventListener("abort", onAbort, { once: true })
  }

  try {
    while (Date.now() - startedAt < deadlineMs) {
      if (signal?.aborted) {
        throw new DOMException("已取消", "AbortError")
      }
      // 实时计时回调
      const now = Date.now()
      if (opts.onElapsed && now - lastTickAt >= 1000) {
        lastTickAt = now
        opts.onElapsed(Math.floor((now - startedAt) / 1000))
      }
      // 消费 ws 唤醒（不改变逻辑，只减少等待）
      if (wsNudge > 0) wsNudge = 0

      const entry = await getHistory(promptId, baseUrl).catch(() => null)
      if (entry) {
        const histErrEarly = extractComfyHistoryError(entry)
        if (entry.status?.status_str === "error" || histErrEarly) {
          // 即便 status=error，也先扫最终 SaveImage（部分节点失败但成片已写盘）
          // 指定了最终节点时只认 SaveImage，绝不 forceAll 扫预览/中间图
          let maybe = collectFromEntry(entry, { allowTemp: preferred.size > 0 })
          if (maybe.length === 0 && preferred.size === 0) {
            maybe = collectFromEntry(entry, { forceAll: true, allowTemp: true })
          }
          if (maybe.length > 0) {
            emitImages(maybe)
            return { images: clampImages(maybe) }
          }
          throw new Error(histErrEarly || "ComfyUI 执行出错，请检查本机控制台日志")
        }

        // 有 preferred（最终 SaveImage）时：中途只收这些节点，绝不拿 Preview 中间图
        let images = collectFromEntry(entry)
        const stillQueued = await isPromptStillInQueue()
        const statusStr = String(entry.status?.status_str || "").toLowerCase()
        const completedFlag =
          entry.status?.completed === true ||
          statusStr === "success" ||
          statusStr === "completed"
        // 无 status 时：不在队列 + 已跑过一段时间 → 也当完成
        const completed =
          completedFlag ||
          (!stillQueued && Date.now() - startedAt > 5000 && Boolean(entry.outputs || entry.images)) ||
          // 未指定最终节点时：不在队列且已有图 → 完成
          (preferred.size === 0 && images.length > 0 && !stillQueued)

        // 未指定 preferred 且还没图：允许全量扫
        if (images.length === 0 && preferred.size === 0) {
          images = collectFromEntry(entry, { forceAll: true })
          if (images.length === 0) {
            images = collectFromEntry(entry, { forceAll: true, allowTemp: true })
          }
        }
        // 只有拿到「可信成片」才推 UI：
        // - 有 preferred：必须是最终 Save 节点的图
        // - 无 preferred：任意收集到的图
        if (images.length > 0) emitImages(images)

        // 任务未完成：继续等（有 preferred 时即使中间节点已有图也不提前返回）
        if (!completed) {
          if (opts.onStatus) {
            if (expectMinImages > 1) {
              opts.onStatus(
                images.length > 0
                  ? `已生成 ${images.length}/${expectMinImages} 张，姿势循环继续中…`
                  : `姿势循环生成中，预计 ${expectMinImages} 张…`,
              )
            } else if (images.length > 0) {
              opts.onStatus(`已生成 ${images.length} 张，任务继续中…`)
            } else if (preferred.size > 0) {
              opts.onStatus("生成中，等待最终成片…")
            }
          }
        } else {
          // 任务已结束：再等最终 SaveImage 落盘
          if (images.length === 0) {
            if (opts.onStatus) {
              opts.onStatus(preferred.size > 0 ? "任务已结束，正在回收最终成片…" : "任务已结束，正在回收成片…")
            }
            const retryN = preferred.size > 0 ? 20 : 14
            for (let i = 0; i < retryN && images.length === 0; i++) {
              await new Promise((r) => setTimeout(r, preferred.size > 0 ? 900 : 1100))
              if (signal?.aborted) throw new DOMException("已取消", "AbortError")
              const again = await getHistory(promptId, baseUrl).catch(() => null)
              if (again) {
                // 始终先只收最终节点；指定了 Save 时允许 temp，但绝不扫 Preview
                images = collectFromEntry(again, { allowTemp: preferred.size > 0 })
                // 仅未指定最终节点时才全量扫
                if (images.length === 0 && preferred.size === 0) {
                  images = collectFromEntry(again, { forceAll: true, allowTemp: true })
                }
                if (images.length > 0) emitImages(images)
                const errMid = extractComfyHistoryError(again)
                if (images.length === 0 && errMid && i >= 4) throw new Error(errMid)
              }
              // 精确 id 一直空：中后段用近期 Save 节点兜底
              if (images.length === 0 && preferred.size > 0 && i >= 6) {
                images = await tryRecentSaveFallback()
                if (images.length > 0) emitImages(images)
              }
            }
          }
          if (images.length > 0) {
            // history 落盘偶发延迟：张数不够再确认几次
            if (expectMinImages > 1 && images.length < expectMinImages) {
              if (opts.onStatus) {
                opts.onStatus(`任务结束，已收到 ${images.length}/${expectMinImages} 张，再确认一下…`)
              }
              for (let i = 0; i < 5 && images.length < expectMinImages; i++) {
                await new Promise((r) => setTimeout(r, 1500))
                const again = await getHistory(promptId, baseUrl).catch(() => null)
                if (again) {
                  let next = collectFromEntry(again, { allowTemp: preferred.size > 0 })
                  if (next.length === 0 && preferred.size === 0) {
                    next = collectFromEntry(again, { forceAll: true, allowTemp: true })
                  }
                  if (next.length > images.length) {
                    images = next
                    emitImages(images)
                  }
                }
              }
            }
            return { images: clampImages(images) }
          }
          // 最后兜底：仍无图才失败；优先透出 history 里的真实错误
          const histErr = extractComfyHistoryError(entry)
          if (histErr) throw new Error(histErr)
          // 再试一次近期 Save
          const fallback = await tryRecentSaveFallback()
          if (fallback.length > 0) {
            emitImages(fallback)
            return { images: clampImages(fallback) }
          }
          const outKeys = Object.keys(entry.outputs || {})
          const tip =
            outKeys.length === 0
              ? "本机任务结束但没有任何节点输出（请打开本机 Comfy 看节点是否失败）"
              : `本机任务结束但未识别到成片（history 节点: ${outKeys.slice(0, 8).join(",")}）。请确认 SaveImage 有输出`
          throw new Error(tip)
        }
      } else {
        // history 还没有该 prompt：可能还在队列，也可能 history 索引延迟
        const stillQueued = await isPromptStillInQueue()
        if (!stillQueued && Date.now() - startedAt > 8000) {
          // 已不在队列但 history 迟迟不出现：再扫几次 history
          if (opts.onStatus) opts.onStatus("任务似乎已结束，正在查找成片…")
          for (let i = 0; i < 12; i++) {
            await new Promise((r) => setTimeout(r, 1000))
            if (signal?.aborted) throw new DOMException("已取消", "AbortError")
            const again = await getHistory(promptId, baseUrl).catch(() => null)
            if (again) {
              let images = collectFromEntry(again, { allowTemp: preferred.size > 0 })
              if (images.length === 0 && preferred.size === 0) {
                images = collectFromEntry(again, { forceAll: true, allowTemp: true })
              }
              emitImages(images)
              if (images.length > 0) return { images: clampImages(images) }
              const errLate = extractComfyHistoryError(again)
              if (errLate) throw new Error(errLate)
            }
            // 精确 id 找不到：用近期带目标 SaveImage 的 history 兜底
            if (preferred.size > 0 && i >= 3) {
              const fb = await tryRecentSaveFallback()
              if (fb.length > 0) {
                emitImages(fb)
                return { images: clampImages(fb) }
              }
            }
          }
          throw new Error("本机任务已结束，但 history 里找不到成片（请确认 Comfy 地址正确，且 SaveImage 有输出）")
        }
      }

      if (opts.onStatus) {
        try {
          const q = await getQueue(baseUrl)
          const isRunning = queueHasPromptId(q.queue_running, promptId)
          const isPending = queueHasPromptId(q.queue_pending, promptId)
          const st = isRunning ? "running" : isPending ? "pending" : "unknown"
          if (!seenStatus.has(st) && !lastEmitted) {
            seenStatus.add(st)
            opts.onStatus(isRunning ? "AI 生成中…" : isPending ? "排队中…" : "等待任务入队…")
          }
        } catch {}
      }
      await new Promise((r) => setTimeout(r, intervalMs))
    }
    throw new Error("生成超时（超过 15 分钟）")
  } finally {
    closeWs()
  }
}

/** 取消正在执行的 ComfyUI 任务（/interrupt） */
export async function interruptPrompt(baseUrl = getComfyBaseUrl()): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const root = String(baseUrl || getComfyBaseUrl() || "").replace(/\/+$/, "")
      if (!root) return resolve(false)
      const xhr = new XMLHttpRequest()
      xhr.open("POST", `${root}/interrupt`, true)
      xhr.setRequestHeader("Content-Type", "application/json")
      xhr.timeout = 4000
      xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300)
      xhr.onerror = () => resolve(false)
      xhr.ontimeout = () => resolve(false)
      xhr.send(JSON.stringify({}))
    } catch {
      resolve(false)
    }
  })
}

/** 从队列中删除指定 prompt（如果还在排队） */
export async function deleteFromQueue(promptId: string, baseUrl = getComfyBaseUrl()): Promise<boolean> {
  const pid = String(promptId || "").trim()
  if (!pid) return false
  return new Promise((resolve) => {
    try {
      const root = String(baseUrl || getComfyBaseUrl() || "").replace(/\/+$/, "")
      if (!root) return resolve(false)
      const xhr = new XMLHttpRequest()
      xhr.open("POST", `${root}/queue`, true)
      xhr.setRequestHeader("Content-Type", "application/json")
      xhr.timeout = 4000
      xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300)
      xhr.onerror = () => resolve(false)
      xhr.ontimeout = () => resolve(false)
      // Comfy 官方：{ delete: [prompt_id, ...] }
      xhr.send(JSON.stringify({ delete: [pid] }))
    } catch {
      resolve(false)
    }
  })
}

/** 从 queue 条目里抠 prompt_id */
export function extractPromptIdFromQueueJob(job: unknown): string {
  if (Array.isArray(job)) {
    const a = String(job[1] || "").trim()
    if (a) return a
    const b = String(job[0] || "").trim()
    // 第 0 位有时是序号数字，只有像 uuid 的才认
    if (b && /[a-zA-Z-]/.test(b) && b.length >= 8) return b
    for (const x of job) {
      if (typeof x === "string" && x.length >= 8 && /[a-zA-Z-]/.test(x)) return x
    }
    return ""
  }
  if (job && typeof job === "object") {
    const o = job as Record<string, unknown>
    return String(o.prompt_id || o.promptId || o.id || "").trim()
  }
  const s = String(job || "").trim()
  return s.length >= 8 ? s : ""
}

/**
 * 真正取消本机 Comfy 任务：
 * 1) 若在 pending，从队列删除
 * 2) 若在 running（或删完仍在跑），发 /interrupt
 * 3) 再扫一遍队列，确保该 promptId 不在 pending/running
 * 不依赖前端当前是「本地/云端」模式——只要有本机 promptId 就该调。
 */
export async function cancelComfyJob(
  promptId: string,
  baseUrl = getComfyBaseUrl(),
): Promise<{ deleted: boolean; interrupted: boolean }> {
  const pid = String(promptId || "").trim()
  const root = String(baseUrl || getComfyBaseUrl() || "").replace(/\/+$/, "")
  if (!pid || !root) return { deleted: false, interrupted: false }

  let deleted = false
  let interrupted = false

  try {
    // 先尝试从 pending 删除（running 里 delete 通常无效，但不伤）
    deleted = await deleteFromQueue(pid, root)

    let inRunning = false
    let inPending = false
    try {
      const q = await getQueue(root)
      inRunning = queueHasPromptId(q.queue_running, pid)
      inPending = queueHasPromptId(q.queue_pending, pid)
    } catch {
      // 读队列失败时仍 interrupt，避免本机空转
      inRunning = true
    }

    if (inPending && !deleted) {
      deleted = await deleteFromQueue(pid, root)
      try {
        const q2 = await getQueue(root)
        inPending = queueHasPromptId(q2.queue_pending, pid)
        inRunning = queueHasPromptId(q2.queue_running, pid)
      } catch { /* ignore */ }
    }

    // 正在跑，或不确定状态：打断当前执行
    if (inRunning || (!deleted && !inPending)) {
      interrupted = await interruptPrompt(root)
      // interrupt 后 running 里的任务会停；再删一次 pending 兜底
      await deleteFromQueue(pid, root)
    }
  } catch {
    try {
      interrupted = await interruptPrompt(root)
      deleted = await deleteFromQueue(pid, root)
    } catch { /* ignore */ }
  }

  return { deleted, interrupted }
}

/**
 * 取消某台 Comfy 上「所有」排队 + 打断当前执行。
 * 用于：前端已切到云端，但本机还挂着旧任务；或取消时找不到具体 promptId。
 */
export async function cancelAllComfyJobs(baseUrl = getComfyBaseUrl()): Promise<{
  deleted: number
  interrupted: boolean
}> {
  const root = String(baseUrl || getComfyBaseUrl() || "").replace(/\/+$/, "")
  if (!root) return { deleted: 0, interrupted: false }
  let deleted = 0
  let interrupted = false
  try {
    const q = await getQueue(root)
    const ids = new Set<string>()
    for (const job of [...(q.queue_running || []), ...(q.queue_pending || [])]) {
      const id = extractPromptIdFromQueueJob(job)
      if (id) ids.add(id)
    }
    for (const id of ids) {
      if (await deleteFromQueue(id, root)) deleted += 1
    }
    // clear 排队（兼容部分前端实现）
    try {
      await new Promise<boolean>((resolve) => {
        try {
          const xhr = new XMLHttpRequest()
          xhr.open("POST", `${root}/queue`, true)
          xhr.setRequestHeader("Content-Type", "application/json")
          xhr.timeout = 4000
          xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300)
          xhr.onerror = () => resolve(false)
          xhr.ontimeout = () => resolve(false)
          xhr.send(JSON.stringify({ clear: true }))
        } catch {
          resolve(false)
        }
      })
    } catch { /* ignore */ }
    interrupted = await interruptPrompt(root)
  } catch {
    interrupted = await interruptPrompt(root)
  }
  return { deleted, interrupted }
}

// 把远程 URL 的图片下载下来再上传到 ComfyUI（用于历史重跑等场景）
export async function fetchAndUpload(url: string, filenameHint: string, baseUrl = getComfyBaseUrl()): Promise<{ filename: string; subfolder: string; type: string }> {
  const resp = await fetch(url)
  const blob = await resp.blob()
  const file = new File([blob], filenameHint, { type: blob.type || "image/png" })
  return uploadImageToComfy(file, baseUrl)
}
