import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import {
  callLlmWithFallback,
  type LlmContentPart,
  type LlmMessage,
} from "@/lib/llm"
import { fileToDataUrl, uploadAigcMedia } from "@/lib/aigc"
import { ensureImageWithinApiLimits } from "@/lib/imageCompress"
import { materializeImageFile } from "@/lib/download"
import { decodeRhToken, ensureScopedTokenSilent } from "@/lib/rhLogin"
import { getActiveLlmWalletKey, loadRhConfig } from "@/lib/rhStore"
import { loadProviders, type Provider } from "@/lib/apiSettings"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import {
  AI_CHAT_DEFAULT_MODEL,
  AI_CHAT_MODEL_CATALOG,
  AI_CHAT_SYSTEM_PROMPT,
  formatLlmErrorMessage,
  getModelMeta,
} from "@/components/workbench/ai-chat/modelOptions"
import type {
  ChatAttachment,
  ChatMessageItem,
  ChatQuoteRef,
  ChatSession,
} from "@/components/workbench/ai-chat/types"
import {
  idbLoadActiveId,
  idbLoadSessions,
  idbSaveActiveId,
  idbSaveSessions,
} from "@/lib/chatStore"

const STORAGE_PREFIX = "workbench_ai_chat_v1"
/** 固定键：不按登录用户分桶，避免未登录 anon ↔ 登录后 userId 切换导致「记录全没了」 */
const STORAGE_KEY = STORAGE_PREFIX
const MAX_SESSIONS = 40
/** 发给模型的最近消息条数（含 user/assistant）；再往前的只在界面里看得到 */
const MAX_HISTORY_MSGS = 40
const MAX_TEXT_FILE_CHARS = 12000
const AI_CHAT_PROVIDER_KEY = "workbench_ai_chat_provider"
const RUNNINGHUB_PROVIDER_ID = "runninghub"

/** 模块级缓存：切换工具卸载组件后，内存会话仍在，回来立刻恢复 */
let memorySessions: ChatSession[] | null = null
let memoryActiveId = ""

function sessionsRefSnapshot(): ChatSession[] {
  return memorySessions ? memorySessions.slice() : []
}

function uid(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function storageKeyCandidates(): string[] {
  const keys = [STORAGE_KEY]
  try {
    const sub = decodeRhToken()?.sub
    if (sub) keys.push(`${STORAGE_PREFIX}:${sub}`)
  } catch {
    /* ignore */
  }
  keys.push(`${STORAGE_PREFIX}:anon`)
  return Array.from(new Set(keys))
}


/** 置顶在前（同组按 pinnedAt/updatedAt 新→旧），数量不限 */
function sortSessions(list: ChatSession[]): ChatSession[] {
  return [...list].sort((a, b) => {
    const ap = a.pinned ? 1 : 0
    const bp = b.pinned ? 1 : 0
    if (ap !== bp) return bp - ap
    if (ap && bp) {
      const pa = Number(a.pinnedAt || a.updatedAt || 0)
      const pb = Number(b.pinnedAt || b.updatedAt || 0)
      if (pb !== pa) return pb - pa
    }
    return Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
  })
}

function parseSessionList(raw: string | null): ChatSession[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as ChatSession[] | { sessions?: ChatSession[]; activeId?: string }
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as any)?.sessions)
        ? (parsed as any).sessions
        : []
    return sortSessions(
      arr
        .filter((s: any) => s && typeof s.id === "string" && Array.isArray(s.messages))
        .map((s: any) => ({
          ...s,
          pinned: !!s.pinned,
          pinnedAt: Number(s.pinnedAt || 0) || 0,
          messages: (s.messages || []).map((m: any) => ({
            ...m,
            // 旧版本曾把上游任务字段列表写进气泡；迁移为可读提示，避免刷新后继续看到旧错误。
            ...(/^empty_model_response(?::|$)/i.test(String(m.errorText || m.content || ""))
              ? {
                  jobStatus: "failed",
                  content: "",
                  errorText: "模型没有返回文字，请确认模型名称和 RunningHub 钱包 Key 权限后重试",
                }
              : {}),
            // 页面刷新/上次异常退出后，sending 不可能继续被当前请求推进，
            // 统一恢复为已停止，避免永久显示“正在写提示词”。
            ...(m.jobStatus === "sending"
              ? { jobStatus: "cancelled", content: "已停止", errorText: "cancelled" }
              : {}),
            ...(String(m.errorText || "").trim().toLowerCase() === "[object object]"
              ? { jobStatus: "failed", content: "", errorText: "请求失败，请检查渠道和钱包 Key" }
              : {}),
            ...(String(m.errorText || "").trim().toLowerCase() === "aborted"
              ? { jobStatus: "failed", content: "", errorText: "timeout" }
              : {}),
            attachments: (m.attachments || []).map((a: any) =>
              normalizeAttachment(a as ChatAttachment),
            ),
          })),
        })),
    )
  } catch {
    return []
  }
}

function loadSessionsSync(): ChatSession[] {
  // 仅同步路径：内存 > localStorage（IDB 在 hook 里异步补齐）
  // 注意：读到空时不要把 memorySessions 写成 []，否则会在 IDB 水合前被 persist 清空磁盘
  if (memorySessions !== null) return sortSessions(memorySessions)
  try {
    let list = parseSessionList(localStorage.getItem(STORAGE_KEY))
    if (!list.length) {
      const merged: ChatSession[] = []
      const seen = new Set<string>()
      for (const k of storageKeyCandidates()) {
        for (const s of parseSessionList(localStorage.getItem(k))) {
          if (seen.has(s.id)) continue
          seen.add(s.id)
          merged.push(s)
        }
      }
      list = sortSessions(merged)
    }
    if (list.length) memorySessions = list
    return list
  } catch {
    return []
  }
}

function loadActiveId(sessions: ChatSession[]): string {
  if (memoryActiveId && sessions.some((s) => s.id === memoryActiveId)) return memoryActiveId
  try {
    const raw = localStorage.getItem(STORAGE_KEY + ":meta")
    if (raw) {
      const meta = JSON.parse(raw) as { activeId?: string }
      if (meta?.activeId && sessions.some((s) => s.id === meta.activeId)) return meta.activeId
    }
  } catch {
    /* ignore */
  }
  return sessions[0]?.id || ""
}

function slimAttachment(a: ChatAttachment) {
  const n = normalizeAttachment(a)
  // 预览优先压缩 dataUrl；过大则只留 remoteUrl，防止 localStorage 配额打满静默失败
  let dataUrl = n.dataUrl
  if (dataUrl && dataUrl.length > 350_000) dataUrl = undefined
  const previewUrl =
    dataUrl ||
    n.remoteUrl ||
    (n.previewUrl && !n.previewUrl.startsWith("blob:") ? n.previewUrl : "") ||
    ""
  return {
    id: n.id,
    kind: n.kind,
    fileName: n.fileName,
    mime: n.mime,
    size: n.size,
    previewUrl,
    dataUrl,
    remoteUrl: n.remoteUrl,
    textContent: n.textContent,
  }
}

function countMessages(list: ChatSession[]): number {
  return list.reduce((n, s) => n + (s.messages?.length || 0), 0)
}

function persistSessions(list: ChatSession[], activeId?: string, opts?: { allowEmpty?: boolean }) {
  const sorted = sortSessions(list).slice(0, MAX_SESSIONS)
  // 防护：空列表不得覆盖磁盘上仍有内容的会话（竞态/水合前误写）
  // 用户主动删光时传 allowEmpty
  if (sorted.length === 0 && !opts?.allowEmpty) {
    try {
      const existing = parseSessionList(localStorage.getItem(STORAGE_KEY))
      if (existing.length > 0 && countMessages(existing) > 0) {
        if (activeId !== undefined) memoryActiveId = activeId
        return
      }
    } catch {
      /* ignore */
    }
  }
  memorySessions = sorted
  if (activeId !== undefined) memoryActiveId = activeId

  const packForLs = () =>
    sorted.map((s) => ({
      ...s,
      messages: s.messages.map((m) => ({
        ...m,
        attachments: (m.attachments || []).map((a) => slimAttachment(a)),
      })),
    }))

  // 1) localStorage 快速恢复
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(packForLs()))
    localStorage.setItem(
      STORAGE_KEY + ":meta",
      JSON.stringify({ activeId: memoryActiveId || "", updatedAt: Date.now() }),
    )
  } catch {
    try {
      const light = sorted.map((s) => ({
        id: s.id,
        title: s.title,
        modelShort: s.modelShort,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        pinned: s.pinned,
        pinnedAt: s.pinnedAt,
        messages: s.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt,
          modelShort: m.modelShort,
          jobStatus: m.jobStatus,
          errorText: m.errorText,
          quote: m.quote
            ? {
                ...m.quote,
                attachments: (m.quote.attachments || []).map((a) => slimAttachment(a)),
              }
            : undefined,
          attachments: (m.attachments || []).map((a) => ({
            id: a.id,
            kind: a.kind,
            fileName: a.fileName,
            mime: a.mime,
            size: a.size,
            previewUrl: a.remoteUrl || "",
            remoteUrl: a.remoteUrl,
          })),
        })),
      }))
      localStorage.setItem(STORAGE_KEY, JSON.stringify(light))
      localStorage.setItem(
        STORAGE_KEY + ":meta",
        JSON.stringify({ activeId: memoryActiveId || "", updatedAt: Date.now() }),
      )
    } catch {
      /* ignore ls */
    }
  }

  // 2) IndexedDB 完整备份（含较大预览，不怕配额）
  // 空列表不 clear IDB，避免把未水合完的历史抹掉
  if (sorted.length > 0 || opts?.allowEmpty) {
    void idbSaveSessions(sorted).catch(() => undefined)
  }
  void idbSaveActiveId(memoryActiveId || "").catch(() => undefined)
}

function makeEmptySession(modelShort = AI_CHAT_DEFAULT_MODEL): ChatSession {
  const now = Date.now()
  return {
    id: uid("sess"),
    title: "新对话",
    modelShort,
    createdAt: now,
    updatedAt: now,
    pinned: false,
    pinnedAt: 0,
    messages: [],
  }
}


function stablePreviewUrl(a: Partial<ChatAttachment> | null | undefined): string {
  if (!a) return ""
  if (a.dataUrl && String(a.dataUrl).startsWith("data:")) return String(a.dataUrl)
  if (a.remoteUrl && /^(https?:|data:)/i.test(String(a.remoteUrl))) return String(a.remoteUrl)
  if (a.previewUrl && !String(a.previewUrl).startsWith("blob:")) return String(a.previewUrl)
  // blob 仅当前页有效；持久化/刷新后不可用
  if (a.previewUrl && String(a.previewUrl).startsWith("blob:")) return String(a.previewUrl)
  return ""
}

function normalizeAttachment(a: ChatAttachment): ChatAttachment {
  const previewUrl = stablePreviewUrl(a) || a.previewUrl || ""
  return {
    ...a,
    file: undefined,
    previewUrl,
    // 刷新后仍要能显示：优先保留 dataUrl；太大则至少留 remoteUrl
    dataUrl:
      a.kind === "image" && a.dataUrl && a.dataUrl.length <= 900_000
        ? a.dataUrl
        : a.kind === "image" && a.dataUrl && a.dataUrl.length > 900_000
          ? undefined
          : a.dataUrl && a.dataUrl.length <= 200_000
            ? a.dataUrl
            : undefined,
  }
}

async function readFileAsText(file: File): Promise<string> {
  const text = await file.text()
  return text.slice(0, MAX_TEXT_FILE_CHARS)
}


/** 生成较小的预览 dataURL（最长边 1280），用于列表展示，避免 blob 裂图且控制体积 */
async function makeImagePreviewDataUrl(file: File, maxEdge = 1280, quality = 0.82): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(file)
    const w = bmp.width || 1
    const h = bmp.height || 1
    const scale = Math.min(1, maxEdge / Math.max(w, h))
    const cw = Math.max(1, Math.round(w * scale))
    const ch = Math.max(1, Math.round(h * scale))
    const canvas = document.createElement("canvas")
    canvas.width = cw
    canvas.height = ch
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      bmp.close?.()
      return null
    }
    ctx.drawImage(bmp, 0, 0, cw, ch)
    const pixels = ctx.getImageData(0, 0, cw, ch).data
    let hasTransparency = false
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] < 255) {
        hasTransparency = true
        break
      }
    }
    bmp.close?.()
    // 聊天预览也必须保留透明通道，不能把透明 PNG 压成白底 JPEG。
    return canvas.toDataURL(hasTransparency ? "image/png" : "image/jpeg", quality)
  } catch {
    try {
      return await fileToDataUrl(file)
    } catch {
      return null
    }
  }
}

async function buildAttachment(file: File): Promise<ChatAttachment> {
  const id = uid("att")
  const mime = file.type || "application/octet-stream"
  const blobPreview = URL.createObjectURL(file)
  const base: ChatAttachment = {
    id,
    kind: "file",
    fileName: file.name || "file",
    mime,
    size: file.size,
    previewUrl: blobPreview,
    file,
  }

  if (mime.startsWith("image/")) {
    base.kind = "image"
    try {
      // 预览用压缩 dataURL（稳定、可持久化）；原图 file 保留供发送/上传
      const preview = await makeImagePreviewDataUrl(file)
      if (preview) {
        base.dataUrl = preview
        base.previewUrl = preview
        try {
          URL.revokeObjectURL(blobPreview)
        } catch {
          /* ignore */
        }
      }
      // 小图额外保留原图 dataUrl 也可直接给模型；大图发送时走 upload remoteUrl
      if (file.size <= 1.5 * 1024 * 1024) {
        try {
          const full = await fileToDataUrl(file)
          // 模型输入用 full；预览仍用压缩图
          base.dataUrl = full.length <= 900_000 ? full : preview || full
          if (preview) base.previewUrl = preview
          else base.previewUrl = base.dataUrl
        } catch {
          /* keep preview */
        }
      }
    } catch {
      /* 保留 blob 预览 */
    }
    return base
  }
  if (mime.startsWith("video/")) {
    base.kind = "video"
    return base
  }
  const lower = (file.name || "").toLowerCase()
  if (
    mime.startsWith("text/") ||
    lower.endsWith(".txt") ||
    lower.endsWith(".md") ||
    lower.endsWith(".csv") ||
    lower.endsWith(".json")
  ) {
    try {
      base.textContent = await readFileAsText(file)
    } catch {
      /* ignore */
    }
  }
  return base
}

function titleFromText(text: string) {
  const t = text.replace(/\s+/g, " ").trim()
  if (!t) return "新对话"
  return t.length > 28 ? `${t.slice(0, 28)}…` : t
}

function quoteFromMessage(msg: ChatMessageItem): ChatQuoteRef | null {
  const content = String(msg.content || "").replace(/\s+\n/g, "\n").trim()
  const attachments = (msg.attachments || [])
    .filter((a) => a.kind === "image")
    .map((a) => slimAttachment(a))
  const hasImage = attachments.length > 0
  if (!content && !hasImage) return null
  return {
    messageId: msg.id,
    role: msg.role,
    content: content || (hasImage ? "（图片消息）" : ""),
    hasImage,
    attachments,
  }
}

/** 把引用块拼进用户正文，方便模型明确「针对哪段上文」 */
function composeQuotedUserText(text: string, quote?: ChatQuoteRef | null): string {
  const body = String(text || "").trim()
  if (!quote) return body
  const who = quote.role === "assistant" ? "AI 回复" : quote.role === "user" ? "我之前说的" : "系统"
  const q = String(quote.content || "").trim()
  const imgNote = quote.hasImage ? "\n（该条含参考图）" : ""
  const block = `【引用${who}】\n${q || "（无文字）"}${imgNote}\n【引用结束】`
  if (!body) return `${block}\n\n请结合上面引用的内容继续，不要忽略引用里的要求。`
  return `${block}\n\n${body}`
}

function buildUserContent(
  text: string,
  attachments: ChatAttachment[],
  modelShort: string,
  opts?: { includeMedia?: boolean; excludeImageKeys?: Set<string> },
): string | LlmContentPart[] {
  const meta = getModelMeta(modelShort)
  const notes: string[] = []
  const mediaParts: LlmContentPart[] = []
  // 历史轮默认不塞大图，避免每次发送把整段对话图片再 POST 一遍（慢 + 易 Failed to fetch）
  const includeMedia = opts?.includeMedia !== false

  for (const a of attachments) {
    if (a.kind === "image") {
      if (opts?.excludeImageKeys?.has(attachmentKey(a))) continue
      // 公网 URL 优先；超大 dataUrl 只在本轮必要时使用
      const url = a.remoteUrl || a.dataUrl || ""
      if (includeMedia && meta.vision && url) {
        mediaParts.push({ type: "image_url", image_url: { url } })
      } else if (includeMedia && meta.vision && !url) {
        notes.push(`（参考图「${a.fileName}」未能上传成功，请结合用户文字理解）`)
      } else if (!includeMedia && a.fileName) {
        notes.push(`（上文曾附参考图「${a.fileName}」）`)
      } else if (!meta.vision) {
        notes.push(`（已附参考图「${a.fileName}」，当前模型不看图，请仅按文字理解）`)
      }
    } else if (a.kind === "video") {
      if (includeMedia && meta.video && a.remoteUrl) {
        mediaParts.push({ type: "video_url", video_url: { url: a.remoteUrl } })
        notes.push(`（已附参考视频「${a.fileName}」，请结合画面与用户描述写提示词。）`)
      } else if (includeMedia && meta.video && !a.remoteUrl) {
        notes.push(`（用户上传了视频「${a.fileName}」，上传未完成，请结合文件名与文字描述。）`)
      } else if (!includeMedia && a.fileName) {
        notes.push(`（上文曾附参考视频「${a.fileName}」）`)
      } else {
        notes.push(`（用户上传了视频「${a.fileName}」，当前模型不支持视频输入，请结合文字描述。）`)
      }
    } else if (a.textContent) {
      notes.push(`【附件文本 ${a.fileName}】\n${a.textContent}`)
    } else {
      notes.push(`（附件文件「${a.fileName}」，类型 ${a.mime || "unknown"}，请结合用户说明。）`)
    }
  }

  const body = [text.trim(), ...notes].filter(Boolean).join("\n\n")
  if (mediaParts.length === 0) return body || "请根据说明写可直接生图的中文提示词。"
  return [
    { type: "text", text: body || "请根据参考图/视频写可直接生图的中文提示词。" },
    ...mediaParts,
  ]
}

function attachmentKey(a: ChatAttachment): string {
  return a.remoteUrl || a.dataUrl || a.id || a.previewUrl || `${a.fileName}:${a.size}`
}

function mergeAttachments(primary: ChatAttachment[], quoted: ChatAttachment[]): ChatAttachment[] {
  const out: ChatAttachment[] = []
  const seen = new Set<string>()
  for (const a of [...primary, ...quoted]) {
    const key = attachmentKey(a)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(a)
  }
  return out
}

/**
 * 发送前尽量补公网 URL。
 * 图片已有 dataUrl 时不再强制上传（模型可直接吃 data URL），只在缺 dataUrl 或视频时上传。
 */
async function ensureAttachmentRemoteUrls(atts: ChatAttachment[]): Promise<ChatAttachment[]> {
  const out: ChatAttachment[] = []
  for (const a of atts) {
    if (a.remoteUrl) {
      out.push(a)
      continue
    }
    if (a.kind === "video" && a.file) {
      try {
        const up = await uploadAigcMedia(a.file, "video")
        const url = typeof up === "string" ? up : up?.downloadUrl || up?.download_url || ""
        if (url) {
          out.push({
            ...a,
            remoteUrl: url,
            previewUrl: a.previewUrl,
          })
        } else out.push(a)
      } catch {
        out.push(a)
      }
      continue
    }
    // 图片已有 dataUrl：直接用，跳过上传，发送更即时
    if (a.kind === "image" && a.dataUrl) {
      out.push({ ...a, previewUrl: a.dataUrl || a.previewUrl })
      continue
    }
    // 仅「有文件但没 dataUrl」时才上传（超大分辨率先收敛到接口上限）
    if (a.kind === "image" && a.file && !a.dataUrl) {
      try {
        const prepared = await ensureImageWithinApiLimits(a.file, {
          nameHint: a.fileName || a.file.name || "image.jpg",
        })
        const up = await uploadAigcMedia(prepared, "image")
        const url = typeof up === "string" ? up : up?.downloadUrl || up?.download_url || ""
        if (url) {
          const next: ChatAttachment = {
            ...a,
            remoteUrl: url,
            previewUrl: a.previewUrl || url,
          }
          if (a.previewUrl?.startsWith("blob:") && next.previewUrl !== a.previewUrl) {
            try {
              URL.revokeObjectURL(a.previewUrl)
            } catch {
              /* ignore */
            }
          }
          out.push(next)
        } else out.push(a)
      } catch {
        out.push(a)
      }
      continue
    }
    out.push(a)
  }
  return out
}

/** 有 API Key 时不必卡登录兑换；无 Key 时给静默兑换一个短超时，避免白等 8s */
async function prepareAuthFast(): Promise<void> {
  try {
    const key = getActiveLlmWalletKey(loadRhConfig())
    if (key) return
  } catch {
    /* ignore */
  }
  try {
    await Promise.race([
      ensureScopedTokenSilent().catch(() => false),
      new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 1200)),
    ])
  } catch {
    /* ignore */
  }
}

export function useAiChat(p: WorkbenchProps) {
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadSessionsSync())
  const [activeSessionId, setActiveSessionId] = useState(() => loadActiveId(loadSessionsSync()))
  const activeSessionIdRef = useRef(activeSessionId)
  /** 未完成 IDB/LS 合并前禁止回写，避免空数组把历史冲掉 */
  const [storageReady, setStorageReady] = useState(false)
  const storageReadyRef = useRef(false)

  // 挂载时：IDB + LS + 内存 三方合并；完成前不 persist
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const fromIdb = await idbLoadSessions()
        const activeFromIdb = await idbLoadActiveId()
        if (cancelled) return

        const map = new Map<string, ChatSession>()
        for (const s of fromIdb) map.set(s.id, s)

        // LS（含旧分桶）
        try {
          let list = parseSessionList(localStorage.getItem(STORAGE_KEY))
          if (!list.length) {
            const merged: ChatSession[] = []
            const seen = new Set<string>()
            for (const k of storageKeyCandidates()) {
              for (const s of parseSessionList(localStorage.getItem(k))) {
                if (seen.has(s.id)) continue
                seen.add(s.id)
                merged.push(s)
              }
            }
            list = merged
          }
          for (const s of list) {
            const old = map.get(s.id)
            if (!old || (s.updatedAt || 0) >= (old.updatedAt || 0)) map.set(s.id, s)
          }
        } catch {
          /* ignore */
        }

        // 当前 React/内存态（可能已有本轮新建）
        const mem = memorySessions || sessionsRefSnapshot()
        for (const s of mem) {
          const old = map.get(s.id)
          if (!old || (s.updatedAt || 0) >= (old.updatedAt || 0)) map.set(s.id, s)
        }

        let merged = sortSessions(Array.from(map.values()))
        memorySessions = merged
        sessionsRef.current = merged
        setSessions(merged)

        const pickActive = (list: ChatSession[]) => {
          if (memoryActiveId && list.some((s) => s.id === memoryActiveId)) return memoryActiveId
          if (activeFromIdb && list.some((s) => s.id === activeFromIdb)) {
            memoryActiveId = activeFromIdb
            return activeFromIdb
          }
          try {
            const metaRaw = localStorage.getItem(STORAGE_KEY + ":meta")
            if (metaRaw) {
              const meta = JSON.parse(metaRaw)
              const aid = String(meta?.activeId || "")
              if (aid && list.some((s) => s.id === aid)) {
                memoryActiveId = aid
                return aid
              }
            }
          } catch {
            /* ignore */
          }
          return list[0]?.id || ""
        }
        const nextActive = pickActive(merged)
        memoryActiveId = nextActive
        activeSessionIdRef.current = nextActive
        setActiveSessionId(nextActive)
      } catch {
        if (memorySessions === null) memorySessions = []
      } finally {
        if (!cancelled) {
          if (memorySessions === null) memorySessions = []
          storageReadyRef.current = true
          setStorageReady(true)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const [draftText, setDraftText] = useState("")
  const [draftAtts, setDraftAtts] = useState<ChatAttachment[]>([])
  /** 待发送的引用（点消息「引用」写入；发送后清空） */
  const [draftQuote, setDraftQuote] = useState<ChatQuoteRef | null>(null)
  const draftQuoteRef = useRef<ChatQuoteRef | null>(null)
  draftQuoteRef.current = draftQuote
  const [sending, setSending] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const activeRequestRef = useRef<{ sessionId: string; assistantId: string } | null>(null)
  const lastModelRef = useRef<string>(AI_CHAT_DEFAULT_MODEL)
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  activeSessionIdRef.current = activeSessionId

  // 确保 activeSessionId 有效；列表为空时保持空，不自动造会话
  useEffect(() => {
    if (!storageReady) return
    if (!activeSessionId) return
    if (!sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0]?.id || "")
    }
  }, [sessions, activeSessionId, storageReady])

  useEffect(() => {
    if (!storageReady) return
    persistSessions(sessions, activeSessionId)
  }, [sessions, activeSessionId, storageReady])

  const activeSession = useMemo(
    () => (activeSessionId ? sessions.find((s) => s.id === activeSessionId) || null : null),
    [sessions, activeSessionId],
  )

  const orderedSessions = useMemo(() => sortSessions(sessions), [sessions])

  const modelShort = activeSession?.modelShort || lastModelRef.current || AI_CHAT_DEFAULT_MODEL
  useEffect(() => {
    if (activeSession?.modelShort) lastModelRef.current = activeSession.modelShort
  }, [activeSession?.modelShort])
  const modelMeta = getModelMeta(modelShort)
  const providerList = p.providerList || loadProviders()
  const [chatProviderId, setChatProviderIdState] = useState(() => {
    try {
      const saved = localStorage.getItem(AI_CHAT_PROVIDER_KEY)
      return saved || RUNNINGHUB_PROVIDER_ID
    } catch {
      return RUNNINGHUB_PROVIDER_ID
    }
  })
  const chatProvider = useMemo<Provider | null>(() => {
    if (chatProviderId === RUNNINGHUB_PROVIDER_ID) return null
    return providerList.find((provider) => provider.id === chatProviderId) || null
  }, [chatProviderId, providerList])
  const chatModelCatalog = useMemo(() => {
    if (!chatProvider) return AI_CHAT_MODEL_CATALOG
    return chatProvider.chatModels.map((short) => ({
      ...getModelMeta(short),
      short,
      label: short,
      group: "外部渠道",
    }))
  }, [chatProvider])
  const chatChannelLabel = chatProvider?.name || "RunningHub"

  const patchSession = useCallback((sessionId: string, fn: (s: ChatSession) => ChatSession) => {
    setSessions((prev) => sortSessions(prev.map((s) => (s.id === sessionId ? fn(s) : s))))
  }, [])

  const createSession = useCallback(() => {
    // 当前激活会话还是空壳时直接复用，避免连点「新对话」叠出一排空会话。
    const activeEmpty = sessionsRef.current.find(
      (s) => s.id === activeSessionIdRef.current && (s.messages || []).length === 0,
    )
    if (activeEmpty) {
      memoryActiveId = activeEmpty.id
      activeSessionIdRef.current = activeEmpty.id
      setActiveSessionId(activeEmpty.id)
      setDraftText("")
      return activeEmpty.id
    }
    const session = makeEmptySession(lastModelRef.current || modelShort || AI_CHAT_DEFAULT_MODEL)
    // 新会话必须同步写入引用；用户紧接着输入并发送时，不能因为 React 尚未重绘而被误判为无会话。
    const next = sortSessions([session, ...sessionsRef.current]).slice(0, MAX_SESSIONS)
    sessionsRef.current = next
    memorySessions = next
    memoryActiveId = session.id
    activeSessionIdRef.current = session.id
    setSessions(next)
    setActiveSessionId(session.id)
    setDraftText("")
    setDraftAtts((prev) => {
      prev.forEach((a) => {
        if (a.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(a.previewUrl)
      })
      return []
    })
    return session.id
  }, [modelShort])

  const deleteSession = useCallback(
    (sessionId: string) => {
      setSessions((prev) => {
        const next = sortSessions(prev.filter((s) => s.id !== sessionId))
        if (activeSessionId === sessionId) {
          memoryActiveId = next[0]?.id || ""
          setActiveSessionId(memoryActiveId)
        }
        memorySessions = next
        // 用户删光时允许空写盘
        if (storageReadyRef.current) {
          persistSessions(next, memoryActiveId, { allowEmpty: true })
        }
        return next
      })
      setDraftText("")
      setDraftAtts((prev) => {
        prev.forEach((a) => {
          if (a.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(a.previewUrl)
        })
        return []
      })
    },
    [activeSessionId],
  )

  const renameSession = useCallback(
    (sessionId: string, title: string) => {
      const next = title.replace(/\s+/g, " ").trim()
      if (!next) return
      setSessions((prev) =>
        sortSessions(
          prev.map((s) =>
            s.id === sessionId ? { ...s, title: next.slice(0, 40), updatedAt: Date.now() } : s,
          ),
        ),
      )
    },
    [],
  )

  const togglePinSession = useCallback((sessionId: string) => {
    setSessions((prev) =>
      sortSessions(
        prev.map((s) => {
          if (s.id !== sessionId) return s
          const pinned = !s.pinned
          return {
            ...s,
            pinned,
            pinnedAt: pinned ? Date.now() : 0,
            updatedAt: Date.now(),
          }
        }),
      ),
    )
  }, [])

  const setModelShort = useCallback(
    (short: string) => {
      const sid =
        activeSessionId ||
        sessionsRef.current.find((s) => s.id === activeSessionId)?.id ||
        sessionsRef.current[0]?.id
      if (!sid) return
      lastModelRef.current = short
      patchSession(sid, (s) => ({ ...s, modelShort: short, updatedAt: Date.now() }))
    },
    [activeSessionId, patchSession],
  )

  const setChatProvider = useCallback((id: string) => {
    const nextId = id === RUNNINGHUB_PROVIDER_ID ? RUNNINGHUB_PROVIDER_ID : id
    const nextProvider = nextId === RUNNINGHUB_PROVIDER_ID
      ? null
      : providerList.find((provider) => provider.id === nextId) || null
    if (nextId !== RUNNINGHUB_PROVIDER_ID && !nextProvider) return
    setChatProviderIdState(nextId)
    try { localStorage.setItem(AI_CHAT_PROVIDER_KEY, nextId) } catch { /* ignore */ }
    const firstModel = nextProvider?.chatModels[0] || AI_CHAT_DEFAULT_MODEL
    if (!sessionsRef.current.some((session) => session.id === activeSessionIdRef.current)) {
      createSession()
    }
    window.setTimeout(() => setModelShort(firstModel), 0)
  }, [createSession, providerList, setModelShort])

  useEffect(() => {
    if (chatProviderId !== RUNNINGHUB_PROVIDER_ID && !chatProvider) {
      setChatProviderIdState(RUNNINGHUB_PROVIDER_ID)
      try { localStorage.setItem(AI_CHAT_PROVIDER_KEY, RUNNINGHUB_PROVIDER_ID) } catch { /* ignore */ }
      return
    }
    const allowed = chatModelCatalog.map((model) => model.short)
    if (!allowed.includes(modelShort) && allowed[0]) {
      setModelShort(allowed[0])
    }
  }, [chatModelCatalog, chatProvider, chatProviderId, modelShort, setModelShort])

  const addFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0)
    if (!files.length) return
    const built = await Promise.all(files.slice(0, 8).map((f) => buildAttachment(f)))
    setDraftAtts((prev) => [...prev, ...built].slice(0, 12))
  }, [])

  const removeDraftAtt = useCallback((id: string) => {
    setDraftAtts((prev) => {
      const hit = prev.find((a) => a.id === id)
      if (hit?.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(hit.previewUrl)
      return prev.filter((a) => a.id !== id)
    })
  }, [])

  const stopSending = useCallback(() => {
    try {
      abortRef.current?.abort()
    } catch {
      /* ignore */
    }
    abortRef.current = null
    const active = activeRequestRef.current
    if (active) {
      patchSession(active.sessionId, (s) => ({
        ...s,
        updatedAt: Date.now(),
        messages: s.messages.map((m) =>
          m.id === active.assistantId && m.jobStatus === "sending"
            ? { ...m, jobStatus: "cancelled", content: "已停止", errorText: "cancelled" }
            : m,
        ),
      }))
      activeRequestRef.current = null
    }
    setSending(false)
  }, [patchSession])

  const sendMessage = useCallback(
    (override?: { text?: string; atts?: ChatAttachment[]; quote?: ChatQuoteRef | null }) => {
    if (sending) return
    const requestedSessionId = activeSessionIdRef.current
    let session = sessionsRef.current.find((s) => s.id === requestedSessionId) || null
    const quoteSnapshot =
      override && "quote" in override ? override.quote ?? null : draftQuoteRef.current
    // 不允许发送动作悄悄创建另一个会话。若当前会话尚未同步完成，保留输入并等待下一次点击，
    // 避免第二个新对话的内容跳进额外的新窗口。
    if (!session) return
    const text = (override?.text != null ? override.text : draftText).trim()
    const attsSnapshot = (override?.atts != null ? override.atts : draftAtts).slice()
    if (!text && attsSnapshot.length === 0 && !quoteSnapshot) return

    const priceText = "按实际对话用量计费（token）"
    // 界面气泡只显示用户新输入；引用单独展示
    const textSnapshot = text
    // 发给模型：引用块 + 正文
    const modelUserText = composeQuotedUserText(textSnapshot, quoteSnapshot)
    const sessionId = session.id
    const modelShort = session.modelShort
    const userMsgId = uid("msg")
    const assistantId = uid("msg")
    const nextTitle =
      session.messages.length === 0
        ? titleFromText(textSnapshot || quoteSnapshot?.content || attsSnapshot[0]?.fileName || "新对话")
        : session.title

    // 立刻上屏 + 清空输入：不等鉴权/上传，手感即时
    const userMsg: ChatMessageItem = {
      id: userMsgId,
      role: "user",
      content: textSnapshot,
      createdAt: Date.now(),
      attachments: attsSnapshot,
      quote: quoteSnapshot || undefined,
      jobStatus: "success",
    }
    const assistantMsg: ChatMessageItem = {
      id: assistantId,
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      modelShort,
      jobStatus: "sending",
    }
    patchSession(sessionId, (s) => ({
      ...s,
      title: nextTitle,
      updatedAt: Date.now(),
      messages: [...s.messages, userMsg, assistantMsg],
    }))
    setDraftText("")
    setDraftAtts([])
    setDraftQuote(null)
    setSending(true)
    activeRequestRef.current = { sessionId, assistantId }
    const channelPrefix = `${chatChannelLabel}：`

    const action = () => {
      void (async () => {
        const ctrl = new AbortController()
        abortRef.current = ctrl
        try {
          // 有 Key 时几乎 0 等待；无 Key 时静默兑换最多约 1.2s，不再白等 8s
          await prepareAuthFast()
          if (ctrl.signal.aborted) return

          // 仅本轮附件补 URL；已有 dataUrl 的图不再上传
          const preparedAtts = await ensureAttachmentRemoteUrls(attsSnapshot)
          if (ctrl.signal.aborted) return

          // 把上传后的稳定 URL 回写到用户气泡（预览更稳）
          if (preparedAtts !== attsSnapshot) {
            patchSession(sessionId, (s) => ({
              ...s,
              messages: s.messages.map((m) =>
                m.id === userMsgId ? { ...m, attachments: preparedAtts } : m,
              ),
            }))
          }

          const manual: LlmMessage[] = [{ role: "system", content: AI_CHAT_SYSTEM_PROMPT }]
          const live = sessionsRef.current.find((s) => s.id === sessionId)
          const quotedSource = quoteSnapshot
            ? live?.messages.find((m) => m.id === quoteSnapshot.messageId)
            : undefined
          const quotedAtts = (quotedSource?.attachments || quoteSnapshot?.attachments || [])
            .filter((a) => a.kind === "image")
          const preparedQuotedAtts = quotedAtts.length
            ? await ensureAttachmentRemoteUrls(quotedAtts)
            : []
          const requestAtts = mergeAttachments(preparedAtts, preparedQuotedAtts)
          const quotedImageKeys = new Set(preparedQuotedAtts.map(attachmentKey))
          const histSource = (live?.messages || []).filter((m) => m.id !== assistantId)
          const hasUser = histSource.some((m) => m.id === userMsgId)
          const hist = (hasUser ? histSource : [...histSource, { ...userMsg, attachments: preparedAtts }])
            .filter((m) => m.role === "user" || m.role === "assistant")
            .filter(
              (m) =>
                m.jobStatus !== "failed" &&
                m.jobStatus !== "cancelled" &&
                m.jobStatus !== "sending",
            )
            .slice(-MAX_HISTORY_MSGS)

          // 本轮图必带；再带「最近一轮带图用户消息」的图，方便模型对照着改，又不把整段历史大图全塞进去
          const recentImageUserIds = new Set<string>()
          for (let i = hist.length - 1; i >= 0; i--) {
            const m = hist[i]
            if (m.role !== "user") continue
            const imgs = (m.id === userMsgId ? preparedAtts : m.attachments || []).filter(
              (a) => a.kind === "image",
            )
            if (!imgs.length) continue
            recentImageUserIds.add(m.id)
            if (recentImageUserIds.size >= 2) break
          }

          const seen = new Set<string>()
          for (const m of hist) {
            if (seen.has(m.id)) continue
            seen.add(m.id)
            if (m.role === "assistant") {
              if (m.content) manual.push({ role: "assistant", content: m.content })
            } else {
              const isCurrent = m.id === userMsgId
              // 本轮发给模型用「引用+正文」；历史轮仍用气泡原文（历史里已有 quote 展示）
              const histText = isCurrent
                ? modelUserText
                : composeQuotedUserText(m.content || "", m.quote || null)
              manual.push({
                role: "user",
                content: buildUserContent(
                  histText,
                  isCurrent ? requestAtts : m.attachments || [],
                  modelShort,
                  // 本轮 + 最近一轮带图：带图；更早轮次只带文字，避免请求过大
                  {
                    includeMedia: isCurrent || recentImageUserIds.has(m.id),
                    excludeImageKeys: isCurrent ? undefined : quotedImageKeys,
                  },
                ),
              })
            }
          }
          if (!seen.has(userMsgId)) {
            manual.push({
              role: "user",
              content: buildUserContent(modelUserText, requestAtts, modelShort, {
                includeMedia: true,
              }),
            })
          }

          let settingsKey = ""
          try {
            settingsKey = getActiveLlmWalletKey(loadRhConfig())
          } catch {
            settingsKey = ""
          }
          const activeProvider = chatProvider
          const providerKey = String(activeProvider?.apiKey || "").trim()
          if (!settingsKey && !providerKey) {
            patchSession(sessionId, (s) => ({
              ...s,
              updatedAt: Date.now(),
              messages: s.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      jobStatus: "failed",
                      content: "",
                      errorText: `${channelPrefix}${formatLlmErrorMessage("api_key_required")}`,
                    }
                  : m,
              ),
            }))
            return
          }

          const result = await callLlmWithFallback(modelShort, {
            messages: manual,
            page: "ai-chat",
            max_tokens: 8192,
            signal: ctrl.signal,
            apiKey: activeProvider ? providerKey : settingsKey,
            provider: activeProvider,
          })

          if (ctrl.signal.aborted) {
            patchSession(sessionId, (s) => ({
              ...s,
              updatedAt: Date.now(),
              messages: s.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      jobStatus: "cancelled",
                      content: "已停止",
                      errorText: "cancelled",
                    }
                  : m,
              ),
            }))
            return
          }

          if (!result.ok || result.status !== "success") {
            void result.needsLogin
            let errCode = result.error || result.status || "unknown"
            // 已带设置 Key 仍报缺 Key → 多半是鉴权/通道问题，不要再叫用户去填
            if (settingsKey && (errCode === "api_key_required" || errCode === "rh_login_required")) {
              errCode = "api_key_invalid"
            }
            // 网络中断类统一成人话
            if (/failed to fetch|networkerror|load failed|fetch/i.test(String(errCode))) {
              errCode = "网络不稳定，请稍后重试"
            }
            patchSession(sessionId, (s) => ({
              ...s,
              updatedAt: Date.now(),
              messages: s.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      jobStatus: "failed",
                      content: "",
                      errorText: `${channelPrefix}${formatLlmErrorMessage(errCode)}`,
                    }
                  : m,
              ),
            }))
            return
          }

          const finalText = String(result.text || "").trim()
          const statusOnly = /^(success|ok|accepted|queued|running|pending)$/i.test(finalText)
          if (statusOnly || !finalText) {
            patchSession(sessionId, (s) => ({
              ...s,
              updatedAt: Date.now(),
              messages: s.messages.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      jobStatus: "failed",
                      content: "",
                      errorText: `${channelPrefix}接口只返回了任务状态，没有返回文字内容。请检查模型接口。`,
                    }
                  : m,
              ),
            }))
            return
          }

          patchSession(sessionId, (s) => ({
            ...s,
            updatedAt: Date.now(),
            messages: s.messages.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    jobStatus: "success",
                    content: finalText,
                    errorText: undefined,
                  }
                : m,
            ),
          }))
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err || "")
            const isAbort = /^(?:abort(?:ed)?|cancel(?:led)?)$/i.test(msg.trim())
          const isNet = /failed to fetch|networkerror|load failed|fetch/i.test(msg)
          patchSession(sessionId, (s) => ({
            ...s,
            updatedAt: Date.now(),
            messages: s.messages.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    jobStatus: isAbort ? "cancelled" : "failed",
                    content: isAbort ? "已停止" : "",
                    errorText: `${channelPrefix}${formatLlmErrorMessage(
                      isAbort ? "cancelled" : isNet ? "网络不稳定，请稍后重试" : msg,
                    )}`,
                  }
                : m,
            ),
          }))
        } finally {
          if (abortRef.current === ctrl) abortRef.current = null
          if (activeRequestRef.current?.assistantId === assistantId) activeRequestRef.current = null
          setSending(false)
        }
      })()
    }

    if (typeof p.runWithCostConfirm === "function") {
      // workbench stub: (action) => void
      void priceText
      p.runWithCostConfirm(action)
    } else {
      action()
    }
  }, [activeSessionId, chatChannelLabel, chatProvider, draftAtts, draftText, p, patchSession, sending])

  const attachmentToFile = useCallback(async (a: ChatAttachment): Promise<File | null> => {
    if (a.kind !== "image") return null
    if (a.file instanceof File && a.file.size > 0) return a.file
    const sources = Array.from(new Set([
      a.dataUrl,
      a.previewUrl,
      a.remoteUrl,
    ].filter((value): value is string => Boolean(value))))
    for (const source of sources) {
      const file = await materializeImageFile(source, a.fileName || `ref-${Date.now()}.png`)
      if (file && file.size >= 32) return file
    }
    return null
  }, [])

  const sendToFreeform = useCallback(
    async (message: ChatMessageItem, opts?: { promptText?: string }) => {
      // 允许外部传入「已抽取的精准提示词」；未传时回退整段（兼容旧调用）
      const promptText = String(opts?.promptText ?? message.content ?? "").trim()
      if (!promptText) {
        toast.message("没有可送出的提示词", { description: "请先生成或选择一条有内容的回复" })
        return
      }

      const session =
        sessionsRef.current.find((s) => s.id === activeSessionId) || activeSession
      const seen = new Set<string>()
      const atts: ChatAttachment[] = []
      const pushAtt = (list?: ChatAttachment[]) => {
        for (const a of list || []) {
          if (a.kind !== "image") continue
          const key =
            a.id ||
            a.remoteUrl ||
            a.dataUrl ||
            a.previewUrl ||
            `${a.fileName || "img"}:${a.size || 0}`
          if (seen.has(key)) continue
          seen.add(key)
          atts.push(a)
        }
      }

      /**
       * 只带「这条回复对应的参考图」，绝不扫整段会话：
       * - 先找该助手回复紧前面的用户句（本轮提问）
       * - 若本轮有图 → 只用本轮图
       * - 若本轮是纯文字追问 → 再往前跨过助手，取最近一轮带图用户句（仍只取那一轮）
       * - 助手消息自身附件（极少）一并带上
       */
      const msgs = session?.messages || []
      const selfIdx = msgs.findIndex((m) => m.id === message.id)
      const end = selfIdx >= 0 ? selfIdx : msgs.length
      pushAtt(message.attachments)

      let ownerUserIdx = -1
      for (let i = end - 1; i >= 0; i--) {
        if (msgs[i].role === "user") {
          ownerUserIdx = i
          break
        }
      }
      if (ownerUserIdx >= 0) {
        const ownerImgs = (msgs[ownerUserIdx].attachments || []).filter((a) => a.kind === "image")
        if (ownerImgs.length > 0) {
          pushAtt(ownerImgs)
        } else {
          // 纯文字追问：只回退到「上一轮带图用户」，遇到后立刻停，不合并更早轮次
          for (let i = ownerUserIdx - 1; i >= 0; i--) {
            if (msgs[i].role !== "user") continue
            const imgs = (msgs[i].attachments || []).filter((a) => a.kind === "image")
            if (imgs.length > 0) {
              pushAtt(imgs)
              break
            }
          }
        }
      }

      const imageFiles: File[] = []
      for (const a of atts.slice(0, 8)) {
        const f = await attachmentToFile(a)
        if (f) imageFiles.push(f)
      }
      if (atts.length > 0 && imageFiles.length === 0) {
        toast.error("参考图读取失败", {
          description: "图片预览已失效，请重新上传图片后再传送",
        })
        return
      }

      const stashPrompt = () => {
        try {
          const anyWin = window as any
          anyWin.__freeform_import_prompt = promptText
          anyWin.__freeform_import_keep_prompt = true
          sessionStorage.setItem("freeform_import_prompt", promptText)
          sessionStorage.setItem("freeform_import_keep_prompt", "1")
          // 若改图页已挂载，直接写入编辑器
          if (typeof anyWin.__freeform_set_prompt === "function") {
            anyWin.__freeform_set_prompt(promptText)
          }
        } catch {
          /* ignore */
        }
      }

      const stashFiles = () => {
        try {
          const anyWin = window as any
          // 显式替换模式：即使 0 张图也要清掉改图页旧参考图
          anyWin.__freeform_import_files = imageFiles.slice()
          anyWin.__freeform_import_ts = Date.now()
          anyWin.__freeform_import_replace = true
          sessionStorage.setItem("freeform_import", "1")
          sessionStorage.setItem("freeform_import_replace", "1")
          sessionStorage.setItem("freeform_import_count", String(imageFiles.length))
        } catch {
          /* ignore */
        }
      }

      // 先落提示词 + 文件清单，再送图/切页
      stashPrompt()
      stashFiles()

      // 有工作台统一送图则走它（会 switchTool）；否则手动切
      // 0 张图也要切过去并清空旧参考图，不能沿用改图页里上次留下的图
      if (imageFiles.length > 0 && typeof p.sendFilesToTool === "function") {
        try {
          await p.sendFilesToTool("freeform-gen", { refImages: imageFiles })
        } catch {
          p.switchTool("freeform-gen")
        }
      } else {
        p.switchTool("freeform-gen")
      }

      // 切页/送图后可能被覆盖，再写回一次
      stashPrompt()
      stashFiles()

      // 多次派发：改图页可能稍晚挂载；提示词与参考图分开事件
      const fire = () => {
        stashPrompt()
        stashFiles()
        window.dispatchEvent(new Event("freeform_import_request"))
        window.dispatchEvent(new Event("freeform_import"))
        window.dispatchEvent(new Event("freeform_import_prompt"))
      }
      fire()
      window.setTimeout(fire, 80)
      window.setTimeout(fire, 220)
      window.setTimeout(fire, 480)
      window.setTimeout(fire, 900)

      toast.success("已送到一句话改图", {
        description: imageFiles.length
          ? `已带入提示词和本轮 ${imageFiles.length} 张参考图`
          : "已带入提示词（未附带参考图）",
      })
    },
    [activeSession, activeSessionId, attachmentToFile, p],
  )


  const writeClipboard = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      try {
        const ta = document.createElement("textarea")
        ta.value = text
        document.body.appendChild(ta)
        ta.select()
        document.execCommand("copy")
        document.body.removeChild(ta)
        return true
      } catch {
        return false
      }
    }
  }, [])

  const copyText = useCallback(async (text: string) => writeClipboard(text), [writeClipboard])

  /** 只复制消息正文文字，不附带参考附件清单 */
  const copyMessageBundle = useCallback(
    async (message: ChatMessageItem) => {
      const text = String(message.content || "").trim()
      if (!text) return false
      return writeClipboard(text)
    },
    [writeClipboard],
  )


  /**
   * 重新生成：保留该用户消息，删掉其后全部回复，再按同一用户内容重跑。
   * 可点用户气泡，也可点助手气泡（会回退到对应上一轮用户）。
   */
  const regenerateAssistant = useCallback(
    (fromMsg: ChatMessageItem) => {
      if (sending) return
      const session =
        sessionsRef.current.find((s) => s.id === activeSessionId) || sessionsRef.current[0]
      if (!session) return
      const idx = session.messages.findIndex((m) => m.id === fromMsg.id)
      if (idx < 0) return

      let userIdx = -1
      if (fromMsg.role === "user") {
        userIdx = idx
      } else {
        for (let i = idx - 1; i >= 0; i--) {
          if (session.messages[i].role === "user") {
            userIdx = i
            break
          }
        }
      }
      if (userIdx < 0) return
      const userMsg = session.messages[userIdx]
      // 该用户轮之后若还没有任何助手回复，也允许重发
      patchSession(session.id, (s) => ({
        ...s,
        updatedAt: Date.now(),
        messages: s.messages.slice(0, userIdx + 1),
      }))
      const snapText = userMsg.content || ""
      const snapAtts = (userMsg.attachments || []).map((a) => ({ ...a }))
      setDraftText("")
      setDraftAtts([])
      // 直接带快照重发，不依赖 draft state
      window.setTimeout(() => {
        sendMessage({ text: snapText, atts: snapAtts, quote: userMsg.quote || null })
      }, 0)
    },
    [activeSessionId, patchSession, sendMessage, sending],
  )

  /** 清空底部输入框文案、待发送附件与引用 */
  const clearDraft = useCallback(() => {
    setDraftText("")
    setDraftQuote(null)
    setDraftAtts((prev) => {
      for (const a of prev) {
        if (a.previewUrl?.startsWith("blob:")) {
          try {
            URL.revokeObjectURL(a.previewUrl)
          } catch {
            /* ignore */
          }
        }
      }
      return []
    })
  }, [])

  /** 引用某条消息到输入区（覆盖当前引用） */
  const quoteMessage = useCallback((msg: ChatMessageItem) => {
    const q = quoteFromMessage(msg)
    if (!q) return
    setDraftQuote(q)
  }, [])

  const clearDraftQuote = useCallback(() => {
    setDraftQuote(null)
  }, [])

  /**
   * 编辑后再发送：只把该轮内容装回输入框，**不删除**原对话记录。
   * 用户改完点发送 = 追加一轮新消息，历史完整保留。
   */
  const editAndResend = useCallback(
    (fromMsg: ChatMessageItem) => {
      if (sending) return
      const session =
        sessionsRef.current.find((s) => s.id === activeSessionId) || sessionsRef.current[0]
      if (!session) return
      let userMsg = fromMsg
      let userIdx = session.messages.findIndex((m) => m.id === fromMsg.id)
      if (fromMsg.role === "assistant") {
        // 点助手气泡的编辑：取对应上一轮用户话 + 也可直接用助手正文（更常改用户原话）
        for (let i = userIdx - 1; i >= 0; i--) {
          if (session.messages[i].role === "user") {
            userMsg = session.messages[i]
            userIdx = i
            break
          }
        }
      }
      // 用户消息：装回用户原文与附件；若点的是助手且找不到用户轮，则装回助手正文
      if (userMsg.role === "user" && userIdx >= 0) {
        setDraftText(userMsg.content || "")
        setDraftAtts((userMsg.attachments || []).map((a) => ({ ...a })))
        setDraftQuote(userMsg.quote ? { ...userMsg.quote, attachments: userMsg.quote.attachments?.map((a) => ({ ...a })) } : null)
      } else if (fromMsg.role === "assistant") {
        setDraftText(fromMsg.content || "")
        setDraftAtts([])
        setDraftQuote(null)
      } else {
        return
      }
      // 不 patch messages：原记录全部保留
    },
    [activeSessionId, sending],
  )

  const selectSession = useCallback((id: string) => {
    if (!sessionsRef.current.some((session) => session.id === id)) return
    memoryActiveId = id
    activeSessionIdRef.current = id
    setActiveSessionId(id)
  }, [])

  return {
    sessions: orderedSessions,
    activeSession,
    activeSessionId,
    setActiveSessionId: selectSession,
    createSession,
    deleteSession,
    renameSession,
    togglePinSession,
    modelShort,
    modelMeta,
    setModelShort,
    modelCatalog: chatModelCatalog,
    chatProviderId,
    chatProvider,
    chatChannelLabel,
    chatProviders: providerList,
    setChatProvider,
    draftText,
    setDraftText,
    draftAtts,
    draftQuote,
    quoteMessage,
    clearDraftQuote,
    addFiles,
    removeDraftAtt,
    sending,
    sendMessage,
    stopSending,
    sendToFreeform,
    copyText,
    copyMessageBundle,
    regenerateAssistant,
    clearDraft,
    editAndResend,
  }
}


export type AiChatApi = ReturnType<typeof useAiChat>
