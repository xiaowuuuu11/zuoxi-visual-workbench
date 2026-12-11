import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  Check,
  Copy,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  MessageSquare,
  MessageSquareQuote,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Eraser,
  Send,
  Square,
  Trash2,
  Video,
  Wand2,
  X,
} from "lucide-react"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { useAiChat } from "@/components/workbench/ai-chat/useAiChat"
import {
  extractPromptsFromAssistant,
  pickDefaultPrompt,
  type ExtractedPrompt,
} from "@/components/workbench/ai-chat/promptExtract"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { materializeImageFile } from "@/lib/download"
import { ImageLightbox } from "@/components/workbench/common/ImageLightbox"
import { MarkdownText } from "@/components/workbench/ai-chat/MarkdownText"
import type { ChatAttachment, ChatMessageItem } from "@/components/workbench/ai-chat/types"
// 只用第二张「电脑打字噜噜」，不再混用第一张
import luluAvatarGif from "@/assets/ai-chat/lulu-idle-v5.gif"
import luluAvatarPng from "@/assets/ai-chat/lulu-idle-v5.png"
import luluTypingGif from "@/assets/ai-chat/lulu-typing-v5.gif"
import luluTypingPng from "@/assets/ai-chat/lulu-typing-v5.png"

interface Props {
  p: WorkbenchProps
  active: boolean
}

const QUICK_CHIPS = [
  { title: "棚拍提示词", detail: "女装全身 · 干净背景 · 电商质感", icon: Wand2, prompt: "帮我写一条棚拍女装全身提示词，干净背景，电商质感" },
  { title: "外景改图", detail: "街拍氛围 · 保留服装细节", icon: ImageIcon, prompt: "根据参考图改成外景街拍风，保留服装细节" },
  { title: "种草文案", detail: "小红书风格 · 半身特写", icon: FileText, prompt: "出一条适合小红书种草的中文生图提示词，半身特写" },
]


function guessNameFromUrl(url: string, fallback = "image.png") {
  try {
    const u = new URL(url, window.location.href)
    const last = u.pathname.split("/").filter(Boolean).pop() || fallback
    return /\.[a-z0-9]{2,5}$/i.test(last) ? last : fallback
  } catch {
    return fallback
  }
}

function urlsFromDataTransfer(dt: DataTransfer): string[] {
  const out: string[] = []
  const push = (raw: string) => {
    const s = String(raw || "").trim()
    if (!s) return
    // html img
    const imgs = s.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)
    for (const m of imgs) if (m[1]) out.push(m[1])
    // uri list / plain urls
    for (const line of s.split(/\r?\n/)) {
      const lineT = line.trim()
      if (!lineT || lineT.startsWith("#")) continue
      if (/^(https?:|blob:|data:image\/)/i.test(lineT)) out.push(lineT)
    }
  }
  try {
    push(dt.getData("text/uri-list"))
  } catch { /* ignore */ }
  try {
    push(dt.getData("text/html"))
  } catch { /* ignore */ }
  try {
    push(dt.getData("text/plain"))
  } catch { /* ignore */ }
  // unique
  return Array.from(new Set(out)).slice(0, 12)
}

async function filesFromDataTransfer(dt: DataTransfer | null): Promise<File[]> {
  if (!dt) return []
  const files: File[] = []
  if (dt.files?.length) {
    for (const f of Array.from(dt.files)) {
      if (f && f.size > 0) files.push(f)
    }
  }
  // 浏览器拖图片时 items 里可能有 file
  if (!files.length && dt.items?.length) {
    for (const it of Array.from(dt.items)) {
      if (it.kind === "file") {
        const f = it.getAsFile()
        if (f && f.size > 0) files.push(f)
      }
    }
  }
  if (files.length) return files.slice(0, 12)

  const urls = urlsFromDataTransfer(dt)
  for (const url of urls) {
    try {
      const f = await materializeImageFile(url, guessNameFromUrl(url))
      if (f) files.push(f)
    } catch {
      /* ignore one */
    }
  }
  return files.slice(0, 12)
}

function dtHasDroppable(dt: DataTransfer | null): boolean {
  if (!dt) return false
  const types = Array.from(dt.types || [])
  if (types.includes("Files")) return true
  if (types.includes("text/uri-list")) return true
  if (types.includes("text/html")) return true
  if (types.includes("text/plain")) return true
  return false
}

function attachmentPreviewSrc(a: ChatAttachment): string {
  return (
    (a.previewUrl && !a.previewUrl.startsWith("blob:") ? a.previewUrl : "") ||
    a.dataUrl ||
    a.remoteUrl ||
    a.previewUrl ||
    ""
  )
}

function imageSrcsFromAtts(list?: ChatAttachment[]): string[] {
  const out: string[] = []
  for (const a of list || []) {
    if (a.kind !== "image") continue
    const src = attachmentPreviewSrc(a)
    if (src) out.push(src)
  }
  return out
}

function AttThumb({
  a,
  onRemove,
  onPreview,
  size = "md",
}: {
  a: ChatAttachment
  onRemove?: () => void
  onPreview?: () => void
  size?: "sm" | "md" | "lg"
}) {
  const src = attachmentPreviewSrc(a)
  const box =
    size === "lg"
      ? "h-28 w-28 sm:h-32 sm:w-32"
      : size === "sm"
        ? "h-14 w-14"
        : "h-16 w-16"
  const clickable = a.kind === "image" && !!src && typeof onPreview === "function"
  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-xl border-0 bg-muted/50 shadow-sm",
        box,
        clickable && "cursor-zoom-in transition hover:opacity-95",
      )}
    >
      {a.kind === "image" ? (
        <button
          type="button"
          className="block h-full w-full"
          onClick={(e) => {
            e.stopPropagation()
            if (clickable) onPreview?.()
          }}
          title={clickable ? "点击预览大图" : a.fileName}
          disabled={!clickable}
        >
          <img
            src={src}
            alt={a.fileName}
            className="h-full w-full object-cover"
            draggable={false}
            onError={(e) => {
              const el = e.currentTarget
              const fb = a.dataUrl || a.remoteUrl || ""
              if (fb && el.src !== fb) el.src = fb
            }}
          />
        </button>
      ) : a.kind === "video" ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 p-1 text-muted-foreground">
          <Video className="h-4 w-4" />
          <span className="line-clamp-2 px-0.5 text-[9px] leading-tight">{a.fileName}</span>
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 p-1 text-muted-foreground">
          <FileText className="h-4 w-4" />
          <span className="line-clamp-2 px-0.5 text-[9px] leading-tight">{a.fileName}</span>
        </div>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-background/90 text-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
          title="移除"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}


function IconAction({
  title,
  onClick,
  children,
  active,
}: {
  title: string
  onClick: () => void
  children: ReactNode
  active?: boolean
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        active && "text-primary",
      )}
    >
      {children}
    </button>
  )
}

/**
 * 水豚噜噜头像：
 * - 平时：普通噜噜
 * - 回复中：切换成「电脑打字」噜噜
 */
function LuluAvatar({
  className,
  typing = false,
}: {
  className?: string
  typing?: boolean
}) {
  const preferred = typing ? luluTypingGif : luluAvatarGif
  const fallback = typing ? luluTypingPng : luluAvatarPng
  const [src, setSrc] = useState(preferred)

  useEffect(() => {
    setSrc(preferred)
  }, [preferred])

  return (
    <div
      className={cn(
        "lulu-avatar group relative h-12 w-12 shrink-0 overflow-visible bg-transparent",
        typing && "lulu-typing",
        className,
      )}
      aria-hidden
      title={typing ? "噜噜助手正在输入…" : "噜噜助手"}
    >
      <style>{`
        @keyframes lulu-float {
          0%, 100% { transform: translateY(0) scale(1); }
          50% { transform: translateY(-2px) scale(1.04); }
        }
        @keyframes lulu-pop {
          0%, 100% { transform: translateY(0) scale(1) rotate(0deg); }
          25% { transform: translateY(-3px) scale(1.1) rotate(-4deg); }
          50% { transform: translateY(-1px) scale(1.06) rotate(3deg); }
          75% { transform: translateY(-3px) scale(1.1) rotate(-2deg); }
        }
        @keyframes lulu-type {
          0%, 100% { transform: translateY(0) scale(1) rotate(0deg); }
          20% { transform: translateY(-1px) scale(1.05) rotate(-2deg); }
          40% { transform: translateY(1px) scale(1.03) rotate(2deg); }
          60% { transform: translateY(-2px) scale(1.07) rotate(-1deg); }
          80% { transform: translateY(0px) scale(1.04) rotate(1deg); }
        }
        .lulu-avatar .lulu-face {
          animation: lulu-float 2.2s ease-in-out infinite;
          transform-origin: 50% 60%;
          will-change: transform;
        }
        .lulu-avatar.lulu-typing .lulu-face {
          animation-name: lulu-type;
          animation-duration: 0.65s;
        }
        .lulu-avatar:hover .lulu-face {
          animation-name: lulu-pop;
          animation-duration: 0.65s;
        }
        .lulu-avatar.lulu-typing:hover .lulu-face {
          animation-name: lulu-type;
          animation-duration: 0.45s;
        }
      `}</style>
      {/* key 强制切换，避免浏览器沿用旧图缓存 */}
      <img
        key={typing ? "typing" : "idle"}
        src={src}
        alt="噜噜助手"
        draggable={false}
        className="lulu-face h-full w-full object-contain"
        onError={() => {
          if (src !== fallback) setSrc(fallback)
        }}
      />
    </div>
  )
}

function QuoteChip({
  who,
  text,
  onClear,
  tone = "soft",
}: {
  who: string
  text: string
  onClear?: () => void
  tone?: "soft" | "onPrimary"
}) {
  const preview = text.replace(/\s+/g, " ").trim()
  const short = preview.length > 96 ? `${preview.slice(0, 96)}…` : preview
  return (
    <div
      className={cn(
        "flex w-full max-w-full items-start gap-2 rounded-xl border-0 px-2.5 py-2 text-left",
        tone === "onPrimary"
          ? "bg-primary-foreground/12 text-primary-foreground"
          : "bg-primary/8 text-foreground",
      )}
    >
      <MessageSquareQuote
        className={cn(
          "mt-0.5 h-3.5 w-3.5 shrink-0",
          tone === "onPrimary" ? "text-primary-foreground/80" : "text-primary",
        )}
      />
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "text-[11px] font-medium",
            tone === "onPrimary" ? "text-primary-foreground/80" : "text-primary",
          )}
        >
          引用 · {who}
        </div>
        <p
          className={cn(
            "mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs leading-relaxed",
            tone === "onPrimary" ? "text-primary-foreground/90" : "text-muted-foreground",
          )}
        >
          {short || "（无文字）"}
        </p>
      </div>
      {onClear && (
        <button
          type="button"
          title="取消引用"
          onClick={onClear}
          className={cn(
            "mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md",
            tone === "onPrimary"
              ? "text-primary-foreground/70 hover:bg-primary-foreground/15"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}

function MessageBubble({
  msg,
  onCopyBundle,
  onRegenerate,
  onEdit,
  onQuote,
  onSendToFreeform,
  showSendToFreeform,
  onPreviewImages,
  busy,
}: {
  msg: ChatMessageItem
  onCopyBundle: (m: ChatMessageItem) => Promise<boolean>
  onRegenerate: (m: ChatMessageItem) => void
  onEdit: (m: ChatMessageItem) => void
  onQuote?: (m: ChatMessageItem) => void
  onSendToFreeform?: (m: ChatMessageItem) => void
  /** 仅最新一条成功助手回复展示「送到一句话改图」，避免和输入框抢视线 */
  showSendToFreeform?: boolean
  onPreviewImages?: (images: string[], index: number) => void
  busy?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const isUser = msg.role === "user"
  const isSending = msg.jobStatus === "sending"
  const isFailed = msg.jobStatus === "failed"
  // 助手：复制 + 引用 +（最新一条）送到改图；用户：复制 + 引用 + 重新生成 + 编辑
  const showAssistantActions =
    !isUser && (msg.jobStatus === "success" || msg.jobStatus === "failed") && !isSending
  const showUserActions = isUser && !isSending
  const atts = msg.attachments || []
  const imageAtts = atts.filter((a) => a.kind === "image")
  const otherAtts = atts.filter((a) => a.kind !== "image")
  const imageSrcs = imageSrcsFromAtts(imageAtts)
  const canQuote =
    !isSending &&
    (Boolean(String(msg.content || "").trim()) || imageAtts.length > 0) &&
    (msg.jobStatus === "success" || msg.jobStatus === "failed" || isUser)
  const hasTextBody =
    isSending ||
    isFailed ||
    Boolean(String(msg.content || "").trim()) ||
    otherAtts.length > 0

  return (
    <div className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "flex w-full min-w-0 max-w-[min(100%,760px)] gap-2.5",
          isUser ? "flex-row-reverse" : "flex-row",
        )}
      >
        {/* AI 左侧：会动的水豚噜噜（回复中切打字态） */}
        {!isUser && (
          <div className="sticky top-0 self-start pt-0.5">
            <LuluAvatar typing={isSending} />
          </div>
        )}

        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-1.5",
            isUser ? "items-end" : "items-start",
          )}
        >
          {!isUser && (
            <div
              className="px-1 text-sm font-bold tracking-wide text-primary"
              style={{
                // 与外观配色按钮同色相，略加深；换主题时跟着 --primary 走
                color: "color-mix(in oklab, hsl(var(--primary)) 78%, black 22%)",
              }}
            >
              {isSending ? "噜噜助手正在输入…" : "噜噜助手"}
            </div>
          )}

          {/* 参考图放在对话框外，独立于文字气泡 */}
          {imageAtts.length > 0 && (
            <div
              className={cn(
                "flex max-w-full flex-wrap gap-2",
                isUser ? "justify-end" : "justify-start",
              )}
            >
              {imageAtts.map((a, imgIdx) => (
                <AttThumb
                  key={a.id}
                  a={a}
                  size="lg"
                  onPreview={() => onPreviewImages?.(imageSrcs, imgIdx)}
                />
              ))}
            </div>
          )}

          {/* 引用是上下文信息，不嵌入正文气泡，避免消息层级套消息层级。 */}
          {msg.quote && (
            <div className="w-full max-w-full">
              <QuoteChip
                who={msg.quote.role === "assistant" ? "AI" : "我"}
                text={msg.quote.content || (msg.quote.hasImage ? "（图片）" : "")}
                tone="soft"
              />
            </div>
          )}

          {hasTextBody && (
            <div
              className={cn(
                "min-w-0 max-w-[760px] overflow-x-hidden text-sm leading-relaxed",
                isUser
                  ? "rounded-2xl rounded-br-md bg-primary px-4 py-3 text-primary-foreground shadow-sm"
                  : "w-full px-0 py-1 text-foreground",
              )}
            >
              {otherAtts.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {otherAtts.map((a) => (
                    <AttThumb key={a.id} a={a} size="sm" />
                  ))}
                </div>
              )}

              {isSending && !msg.content ? (
                <div
                  className={cn(
                    "flex items-center gap-2",
                    isUser ? "text-primary-foreground/90" : "text-muted-foreground",
                  )}
                >
                  <Loader2 className={cn("h-4 w-4 animate-spin", isUser ? "text-primary-foreground" : "text-primary")} />
                  <span>正在写提示词…</span>
                </div>
              ) : isFailed ? (
                <p className={cn("min-w-0 max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere]", isUser ? "text-primary-foreground/90" : "text-destructive")}>
                  {msg.errorText || "生成失败，请重试"}
                </p>
              ) : msg.content ? (
                isUser ? (
                  <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                ) : (
                  <MarkdownText text={msg.content} />
                )
              ) : null}
            </div>
          )}

          {/* 助手：复制 + 引用 + 送到改图；用户：复制 + 引用 + 重新生成 + 编辑 */}
          {(showAssistantActions || showUserActions) && (
            <div
              className={cn(
                "flex flex-wrap items-center gap-1 px-1",
                isUser ? "justify-end" : "justify-start",
              )}
            >
              <IconAction
                title={copied ? "已复制" : isUser ? "复制内容" : "复制提示词"}
                active={copied}
                onClick={() => {
                  void onCopyBundle(msg).then((ok) => {
                    if (!ok) return
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1500)
                  })
                }}
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </IconAction>
              {canQuote && (
                <IconAction
                  title="引用这条"
                  onClick={() => {
                    if (!busy) onQuote?.(msg)
                  }}
                >
                  <MessageSquareQuote className={cn("h-3.5 w-3.5", busy && "opacity-40")} />
                </IconAction>
              )}
              {isUser && (
                <>
                  <IconAction
                    title="重新生成"
                    onClick={() => {
                      if (!busy) onRegenerate(msg)
                    }}
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", busy && "opacity-40")} />
                  </IconAction>
                  <IconAction
                    title="填入输入框再改（不删原记录）"
                    onClick={() => {
                      if (!busy) onEdit(msg)
                    }}
                  >
                    <Pencil className={cn("h-3.5 w-3.5", busy && "opacity-40")} />
                  </IconAction>
                </>
              )}
              {!isUser && showSendToFreeform && msg.jobStatus === "success" && (
                <button
                  type="button"
                  title="把这条提示词送到一句话改图"
                  onClick={() => onSendToFreeform?.(msg)}
                  className="ml-1 inline-flex h-7 items-center gap-1 rounded-full bg-primary px-2.5 text-[11px] font-medium text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  一键送到一句话改图
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function AiChatTool({ p, active }: Props) {
  const chat = useAiChat(p)
  const fileRef = useRef<HTMLInputElement>(null)
  const messageScrollRef = useRef<HTMLDivElement>(null)
  const previousLastMessageIdRef = useRef<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const dragDepthRef = useRef(0)
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null)
  const [renameDraft, setRenameDraft] = useState("")
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null)
  const lastMessage = chat.activeSession?.messages.at(-1)
  const lastMessageKey = lastMessage
    ? `${lastMessage.id}:${lastMessage.role}:${lastMessage.jobStatus || ""}:${String(lastMessage.content || "").length}:${String(lastMessage.errorText || "")}`
    : ""

  useLayoutEffect(() => {
    const el = messageScrollRef.current
    if (!active || !el) return

    let frame1 = 0
    let frame2 = 0
    let animationFrame = 0
    const scrollLatest = () => {
      const start = el.scrollTop
      const target = Math.max(0, el.scrollHeight - el.clientHeight)
      const distance = target - start
      if (distance <= 1) return
      const startedAt = performance.now()
      const duration = 360
      const animate = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / duration)
        const eased = 1 - Math.pow(1 - progress, 3)
        el.scrollTop = start + distance * eased
        if (progress < 1) animationFrame = window.requestAnimationFrame(animate)
      }
      animationFrame = window.requestAnimationFrame(animate)
    }

    frame1 = window.requestAnimationFrame(() => {
      frame2 = window.requestAnimationFrame(scrollLatest)
    })

    return () => {
      window.cancelAnimationFrame(frame1)
      window.cancelAnimationFrame(frame2)
      window.cancelAnimationFrame(animationFrame)
    }
  }, [active, chat.activeSessionId])

  useEffect(() => {
    const el = messageScrollRef.current
    if (!active || !el) return
    const lastMessageId = lastMessage?.id || null
    const forceLatest = previousLastMessageIdRef.current !== lastMessageId
    previousLastMessageIdRef.current = lastMessageId
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 120
    if (!forceLatest && !nearBottom) return

    let frame1 = 0
    let frame2 = 0
    frame1 = window.requestAnimationFrame(() => {
      frame2 = window.requestAnimationFrame(() => {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
      })
    })
    return () => {
      window.cancelAnimationFrame(frame1)
      window.cancelAnimationFrame(frame2)
    }
  }, [active, chat.activeSessionId, lastMessageKey, lastMessage?.id])

  const openImagePreview = useCallback((images: string[], index: number) => {
    const list = (images || []).filter(Boolean)
    if (!list.length) return
    const safeIdx = Math.max(0, Math.min(index, list.length - 1))
    setLightbox({ images: list, index: safeIdx })
  }, [])

  const groups = useMemo(() => {
    const map = new Map<string, typeof chat.modelCatalog>()
    for (const m of chat.modelCatalog) {
      const arr = map.get(m.group) || []
      arr.push(m)
      map.set(m.group, arr)
    }
    return Array.from(map.entries())
  }, [chat.modelCatalog])

  const lastSendableAssistant = useMemo(() => {
    const msgs = chat.activeSession?.messages || []
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]
      if (m.role === "assistant" && m.jobStatus === "success" && String(m.content || "").trim()) return m
    }
    return null
  }, [chat.activeSession?.messages])

  /** 多段提示词选择：识别到 ≥2 条时弹出 */
  const [promptPick, setPromptPick] = useState<{
    message: ChatMessageItem
    options: ExtractedPrompt[]
    selectedId: string
  } | null>(null)

  const handleSendToFreeform = async (message: ChatMessageItem) => {
    const options = extractPromptsFromAssistant(message.content || "")
    if (options.length === 0) {
      // 抽不出也尽量送清洗后的整段
      await chat.sendToFreeform(message)
      return
    }
    if (options.length === 1) {
      await chat.sendToFreeform(message, { promptText: options[0].text })
      return
    }
    const preferred = pickDefaultPrompt(options)
    setPromptPick({
      message,
      options,
      selectedId: preferred?.id || options[0].id,
    })
  }

  const confirmPromptPick = async () => {
    if (!promptPick) return
    const chosen =
      promptPick.options.find((o) => o.id === promptPick.selectedId) || promptPick.options[0]
    const msg = promptPick.message
    setPromptPick(null)
    if (!chosen) return
    await chat.sendToFreeform(msg, { promptText: chosen.text })
  }

  // 拖出浏览器窗口 / 取消拖拽时清掉遮罩，避免聊天区一直隐去
  useEffect(() => {
    const clearDrag = () => {
      dragDepthRef.current = 0
      setDragOver(false)
    }
    window.addEventListener("dragend", clearDrag)
    window.addEventListener("drop", clearDrag)
    window.addEventListener("blur", clearDrag)
    return () => {
      window.removeEventListener("dragend", clearDrag)
      window.removeEventListener("drop", clearDrag)
      window.removeEventListener("blur", clearDrag)
    }
  }, [])

  const onPickFiles = (files: FileList | null) => {
    if (files?.length) void chat.addFiles(files)
  }

  const ingestDrop = async (dt: DataTransfer | null) => {
    const files = await filesFromDataTransfer(dt)
    if (files.length) await chat.addFiles(files)
  }

  const onRootDragEnter = (e: React.DragEvent) => {
    if (!dtHasDroppable(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current += 1
    setDragOver(true)
    try {
      e.dataTransfer.dropEffect = "copy"
    } catch { /* ignore */ }
  }

  const onRootDragOver = (e: React.DragEvent) => {
    if (!dtHasDroppable(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    try {
      e.dataTransfer.dropEffect = "copy"
    } catch { /* ignore */ }
    if (!dragOver) setDragOver(true)
  }

  const onRootDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragOver(false)
  }

  const onRootDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepthRef.current = 0
    setDragOver(false)
    void ingestDrop(e.dataTransfer)
  }

  const hasSession = Boolean(chat.activeSession)
  const empty = !hasSession || !chat.activeSession?.messages.length
  const pendingDeleteTitle =
    chat.sessions.find((s) => s.id === pendingDeleteId)?.title || "该对话"

  return (
    <div
      className={cn(
        "relative flex h-[calc(100dvh-8rem)] min-h-[560px] flex-col overflow-hidden rounded-2xl border-0 bg-background shadow-none",
        dragOver && "ring-2 ring-inset ring-primary/30",
      )}
      onDragEnter={onRootDragEnter}
      onDragOver={onRootDragOver}
      onDragLeave={onRootDragLeave}
      onDrop={onRootDrop}
    >
      {/* 拖入时整片聊天内容隐去，只留居中上传提示；松手/拖离后恢复 */}
      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-background/92 backdrop-blur-md">
          <div className="flex max-w-sm flex-col items-center px-6 text-center">
            <div className="relative mb-5 h-20 w-28">
              <div className="absolute left-1/2 top-0 h-14 w-14 -translate-x-1/2 rounded-xl border-2 border-border/80 bg-card shadow-sm" />
              <div className="absolute bottom-1 left-2 flex h-9 w-9 items-center justify-center rounded-xl bg-secondary text-secondary-foreground shadow-md">
                <X className="h-4 w-4 stroke-[2.5]" />
              </div>
              <div className="absolute bottom-0 left-1/2 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-md">
                <ImageIcon className="h-5 w-5" />
              </div>
              <div className="absolute bottom-1 right-2 flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-accent-foreground shadow-md">
                <FileText className="h-4 w-4" />
              </div>
            </div>
            <div className="text-base font-semibold tracking-tight text-foreground">
              文件和图片拖动到此处即可上传
            </div>
            <div className="mt-2 text-xs leading-relaxed text-muted-foreground">
              松手后添加到当前对话 · 支持图片 / 视频 / 文本
            </div>
          </div>
        </div>
      )}

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col transition-opacity duration-150",
          dragOver && "pointer-events-none select-none opacity-0",
        )}
        aria-hidden={dragOver || undefined}
      >
      <div className="px-4 py-3 sm:px-5">
        <ToolParamsHeader toolKey="ai-chat" title="AI 聊天" className="mb-0" />
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 会话列表：单行紧凑 + 三点菜单，无硬分割线 */}
        <aside className="hidden w-48 shrink-0 flex-col bg-muted/30 md:flex lg:w-52">
          <div className="p-2.5">
            <Button
              type="button"
              className="h-8 w-full rounded-lg bg-primary text-xs text-primary-foreground"
              onClick={() => chat.createSession()}
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              新对话
            </Button>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 pb-2">
            {chat.sessions.length === 0 ? (
              <div className="px-2 py-6 text-center text-[11px] text-muted-foreground">
                暂无对话
              </div>
            ) : (
              chat.sessions.map((s) => {
                const active = s.id === chat.activeSessionId
                return (
                  <div
                    key={s.id}
                    className={cn(
                      "group flex h-10 items-center gap-0.5 rounded-xl border px-2 shadow-sm transition-colors",
                      active
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "border-border/50 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
                    )}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate px-1 text-left text-xs font-medium"
                      title={s.title}
                      onClick={() => chat.setActiveSessionId(s.id)}
                    >
                      {s.pinned ? (
                        <span className="mr-1 inline-flex align-middle text-primary">
                          <Pin className="inline h-3 w-3" />
                        </span>
                      ) : null}
                      <span className="truncate">{s.title}</span>
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          title="更多"
                          className={cn(
                            "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground",
                            active ? "opacity-80" : "opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100",
                          )}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-36">
                        <DropdownMenuItem
                          onClick={() => chat.togglePinSession(s.id)}
                          className="gap-2 text-xs"
                        >
                          <Pin className="h-3.5 w-3.5" />
                          {s.pinned ? "取消置顶" : "置顶"}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => {
                            setRenameTarget({ id: s.id, title: s.title })
                            setRenameDraft(s.title)
                          }}
                          className="gap-2 text-xs"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          重命名
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => setPendingDeleteId(s.id)}
                          className="gap-2 text-xs text-destructive focus:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          删除
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )
              })
            )}
          </div>
        </aside>

        {/* 主对话区 */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-end px-4 py-2 md:hidden">
            <Button type="button" size="sm" variant="secondary" className="h-8 rounded-lg" onClick={() => chat.createSession()}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              新对话
            </Button>
          </div>

          <div ref={messageScrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden sm:px-6">
            {!hasSession ? (
              <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                  <MessageSquare className="h-7 w-7" />
                </div>
                <h3 className="text-base font-semibold text-foreground">还没有对话</h3>
                <p className="mt-1 max-w-md text-sm text-muted-foreground">
                  点击左侧「新对话」开始，或直接点下方按钮。
                </p>
                <Button
                  type="button"
                  className="mt-5 rounded-xl bg-primary px-5 text-primary-foreground"
                  onClick={() => chat.createSession()}
                >
                  <Plus className="mr-1.5 h-4 w-4" />
                  新建对话
                </Button>
              </div>
            ) : empty ? (
              <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                  <Wand2 className="h-7 w-7" />
                </div>
                <h3 className="text-base font-semibold text-foreground">开始对话</h3>
                <p className="mt-1 max-w-md text-sm text-muted-foreground">
                  描述画面，或上传参考图
                </p>
                <div className="mt-6 grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {QUICK_CHIPS.map((c) => {
                    const Icon = c.icon
                    return (
                    <button
                      key={c.title}
                      type="button"
                      onClick={() => chat.setDraftText(c.prompt)}
                      className="group flex min-h-[72px] items-start gap-2.5 rounded-xl border border-border/60 bg-card/70 px-3.5 py-3 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:bg-primary/5 hover:shadow-md"
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-foreground">{c.title}</span>
                        <span className="mt-1 block text-[11px] leading-4 text-muted-foreground">{c.detail}</span>
                      </span>
                    </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              chat.activeSession?.messages.map((m) => (
                <MessageBubble
                  key={m.id}
                  msg={m}
                  busy={chat.sending}
                  onCopyBundle={(msg) => chat.copyMessageBundle(msg)}
                  onRegenerate={(msg) => chat.regenerateAssistant(msg)}
                  onEdit={(msg) => chat.editAndResend(msg)}
                  onQuote={(msg) => chat.quoteMessage(msg)}
                  onSendToFreeform={(msg) => void handleSendToFreeform(msg)}
                  showSendToFreeform={Boolean(lastSendableAssistant && m.id === lastSendableAssistant.id)}
                  onPreviewImages={openImagePreview}
                />
              ))
            )}
          </div>

          <div className="shrink-0 px-3 pb-4 pt-1 sm:px-5">
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              multiple
              accept="image/*,video/*,.txt,.md,.csv,.json,application/pdf"
              onChange={(e) => {
                onPickFiles(e.target.files)
                e.target.value = ""
              }}
            />
            <div className="rounded-[1.5rem] border-0 bg-card/90 px-3 pb-2.5 pt-3 shadow-[var(--elev-raised)] outline-none backdrop-blur-xl transition-[background-color,box-shadow] focus-within:bg-card focus-within:shadow-[var(--elev-raised)]">
              {chat.draftQuote && (
                <div className="mb-2 px-0.5">
                  <QuoteChip
                    who={chat.draftQuote.role === "assistant" ? "AI" : "我"}
                    text={
                      chat.draftQuote.content ||
                      (chat.draftQuote.hasImage ? "（图片）" : "")
                    }
                    onClear={() => chat.clearDraftQuote()}
                  />
                </div>
              )}
              {chat.draftAtts.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-2 px-0.5">
                  {chat.draftAtts.map((a, idx) => {
                    const draftImgs = imageSrcsFromAtts(chat.draftAtts)
                    const imgIndex = draftImgs.indexOf(attachmentPreviewSrc(a))
                    return (
                      <AttThumb
                        key={a.id}
                        a={a}
                        size="md"
                        onRemove={() => chat.removeDraftAtt(a.id)}
                        onPreview={
                          a.kind === "image" && imgIndex >= 0
                            ? () => openImagePreview(draftImgs, imgIndex >= 0 ? imgIndex : idx)
                            : undefined
                        }
                      />
                    )
                  })}
                </div>
              )}
              <div className="relative">
                <Textarea
                  value={chat.draftText}
                  onChange={(e) => chat.setDraftText(e.target.value)}
                  placeholder={chat.draftQuote ? "针对引用补充说明…" : "尽管问，带图也行"}
                  className="min-h-[88px] max-h-48 w-full resize-none border-0 bg-transparent px-1 py-0 text-sm shadow-none focus-visible:ring-0"
                  rows={3}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault()
                      if (!chat.sending) chat.sendMessage()
                    }
                  }}
                  onPaste={(e) => {
                    const items = e.clipboardData?.items
                    if (!items?.length) return
                    const files: File[] = []
                    for (const it of Array.from(items)) {
                      if (it.kind === "file") {
                        const f = it.getAsFile()
                        if (f && f.size > 0) files.push(f)
                      }
                    }
                    if (files.length) {
                      e.preventDefault()
                      void chat.addFiles(files)
                    }
                  }}
                  disabled={chat.sending}
                />
                {(chat.draftText.trim() || chat.draftAtts.length > 0 || chat.draftQuote) &&
                  !chat.sending && (
                  <button
                    type="button"
                    title="清空"
                    onClick={() => chat.clearDraft()}
                    className="absolute right-0 top-0 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <button
                  type="button"
                  title="上传图片 / 视频 / 文件"
                  onClick={() => fileRef.current?.click()}
                  disabled={chat.sending}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <Plus className="h-5 w-5" />
                </button>
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    title="用当前模型和对应站点 Key 测试连接"
                    disabled={chat.sending}
                    onClick={() => {
                      chat.setDraftText("连接测试：请只回复‘连接成功’。")
                      window.setTimeout(() => chat.sendMessage(), 0)
                    }}
                    className="hidden h-8 shrink-0 items-center gap-1 rounded-full border border-border/60 px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 sm:inline-flex"
                  >
                    测试连接
                  </button>
                  <Select
                    value={chat.chatProviderId}
                    onValueChange={(v) => chat.setChatProvider(v)}
                  >
                    <SelectTrigger
                      className="h-8 max-w-[8.5rem] shrink rounded-full border-0 bg-background/50 px-2.5 text-xs text-muted-foreground shadow-none hover:bg-background/70 focus:ring-0 sm:max-w-[11rem]"
                      title="AI 聊天渠道"
                    >
                      <SelectValue placeholder="聊天渠道" />
                    </SelectTrigger>
                    <SelectContent align="end">
                      <SelectItem value="runninghub">RunningHub</SelectItem>
                      {chat.chatProviders
                        .filter((provider) => provider.protocol === "openai" && provider.chatModels.length > 0)
                        .map((provider) => (
                          <SelectItem key={provider.id} value={provider.id}>
                            {provider.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={chat.modelShort}
                    onValueChange={(v) => {
                      if (!chat.activeSession) {
                        chat.createSession()
                      }
                      // createSession 同步写 ref 前 setState 批处理；短延迟设置模型
                      window.setTimeout(() => chat.setModelShort(v), 0)
                    }}
                  >
                    <SelectTrigger className="h-8 max-w-[9.5rem] shrink rounded-full border-0 bg-background/50 px-2.5 text-xs text-muted-foreground shadow-none hover:bg-background/70 focus:ring-0 sm:max-w-[12rem]">
                      <SelectValue placeholder="模型" />
                    </SelectTrigger>
                    <SelectContent align="end">
                      {groups.map(([group, items]) => (
                        <SelectGroup key={group}>
                          <SelectLabel>{group}</SelectLabel>
                          {items.map((m) => (
                            <SelectItem key={m.short} value={m.short}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                  {chat.sending ? (
                    <button
                      type="button"
                      title="停止"
                      onClick={() => chat.stopSending()}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-0 bg-background/70 text-foreground shadow-sm transition-colors hover:bg-background"
                    >
                      <Square className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      title="发送"
                      onClick={() => chat.sendMessage()}
                      disabled={
                        !chat.draftText.trim() &&
                        chat.draftAtts.length === 0 &&
                        !chat.draftQuote
                      }
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>
      {/* 删除确认 */}
      <AlertDialog
        open={Boolean(pendingDeleteId)}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteId(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除这个对话？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除「{pendingDeleteTitle}」及其全部消息，此操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (pendingDeleteId) chat.deleteSession(pendingDeleteId)
                setPendingDeleteId(null)
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={!!promptPick}
        onOpenChange={(open) => {
          if (!open) setPromptPick(null)
        }}
      >
        <DialogContent className="max-w-lg gap-0 overflow-hidden p-0 sm:rounded-2xl">
          <DialogHeader className="border-b border-border/60 px-5 py-4 text-left">
            <DialogTitle className="text-base font-semibold">选择要送出的提示词</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {promptPick?.options.some((o) => o.source === "optional-pair")
                ? "识别到可加可不加的加强句，已整理成两个完整版本，请选一个送到一句话改图"
                : `识别到 ${promptPick?.options.length || 0} 段可直接生图的内容，请选一段送到一句话改图`}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[min(60vh,420px)] space-y-2 overflow-y-auto px-4 py-3">
            {(promptPick?.options || []).map((opt) => {
              const active = promptPick?.selectedId === opt.id
              const title = opt.label || `提示词 ${opt.index}`
              const sourceHint =
                opt.source === "optional-pair"
                  ? opt.label?.includes("加强版") || opt.label?.includes("已加约束")
                    ? " · 含加强句"
                    : " · 不含加强句"
                  : opt.source === "fence"
                    ? " · 代码块"
                    : opt.source === "numbered"
                      ? " · 编号方案"
                      : ""
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    setPromptPick((prev) => (prev ? { ...prev, selectedId: opt.id } : prev))
                  }
                  className={
                    "w-full rounded-xl border px-3 py-3 text-left transition-colors " +
                    (active
                      ? "border-primary bg-primary/10 shadow-sm"
                      : "border-border/70 bg-card hover:border-primary/40 hover:bg-muted/40")
                  }
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">{title}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {opt.text.length} 字
                      {sourceHint}
                    </span>
                  </div>
                  <p className="line-clamp-4 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                    {opt.preview}
                  </p>
                </button>
              )
            })}
          </div>
          <DialogFooter className="gap-2 border-t border-border/60 bg-muted/20 px-4 py-3 sm:justify-between">
            <Button type="button" variant="ghost" className="rounded-xl" onClick={() => setPromptPick(null)}>
              取消
            </Button>
            <Button
              type="button"
              className="rounded-xl bg-primary text-primary-foreground"
              onClick={() => void confirmPromptPick()}
            >
              <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
              送到一句话改图
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 重命名 */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>重命名对话</DialogTitle>
          </DialogHeader>
          <Input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            placeholder="输入对话名称"
            maxLength={40}
            className="rounded-xl"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                if (renameTarget && renameDraft.trim()) {
                  chat.renameSession(renameTarget.id, renameDraft)
                  setRenameTarget(null)
                }
              }
            }}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRenameTarget(null)}>
              取消
            </Button>
            <Button
              type="button"
              className="bg-primary text-primary-foreground"
              disabled={!renameDraft.trim()}
              onClick={() => {
                if (renameTarget && renameDraft.trim()) {
                  chat.renameSession(renameTarget.id, renameDraft)
                  setRenameTarget(null)
                }
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ImageLightbox
        images={lightbox?.images || []}
        index={lightbox?.index || 0}
        open={Boolean(lightbox)}
        onClose={() => setLightbox(null)}
      />
    </div>
  )
}
