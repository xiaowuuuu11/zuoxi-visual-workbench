import { useEffect, useRef, useState } from "react"
import { Link2, Loader2, CheckCircle2, XCircle, AlertTriangle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  buildOpenAIUrl,
  classifyModelId,
  mergeModelCatalog,
  parseModelsResponse,
  type Provider,
} from "@/lib/apiSettings"

type VerifyState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "success"; total: number; image: number; chat: number; video: number; note?: string }
  | { kind: "error"; message: string }

interface Props {
  provider: Provider
  onModelsFetched: (patch: Partial<Provider>) => void
  fetchTrigger?: number
}

export function VerifyRow({ provider, onModelsFetched, fetchTrigger = 0 }: Props) {
  const [verifyState, setVerifyState] = useState<VerifyState>({ kind: "idle" })
  const runVerifyRef = useRef<() => void>(() => {})

  const onVerify = async () => {
    const key = provider.apiKey.trim()
    const base = provider.baseUrl.trim()
    if (!base) {
      setVerifyState({ kind: "error", message: "请先填写 Base URL" })
      toast.error("请先填写 Base URL")
      return
    }
    if (!key) {
      setVerifyState({ kind: "error", message: "请先填写 API Key" })
      toast.error("请先填写 API Key")
      return
    }
    setVerifyState({ kind: "loading" })

    // 统一拉 /v1/models（两种协议都支持这个端点用于列出模型）
    const url = buildOpenAIUrl(base, "/models")
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 20000)
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${key}` },
        signal: ctrl.signal,
      })
      clearTimeout(timer)
      if (!resp.ok) {
        let detail = ""
        try {
          const t = await resp.text()
          if (t) detail = t.slice(0, 200)
        } catch {
          // ignore
        }
        const msg = `HTTP ${resp.status} ${resp.statusText}${detail ? "：" + detail : ""}`
        setVerifyState({ kind: "error", message: msg })
        toast.error(`验证失败：${msg}`)
        return
      }
      const data = await resp.json()
      const models = parseModelsResponse(data)

      const image: string[] = []
      const chat: string[] = []
      const video: string[] = []
      for (const m of models) {
        const c = classifyModelId(m)
        if (c === "image") image.push(m)
        else if (c === "video") video.push(m)
        else chat.push(m)
      }
      // 只更新目录；不覆盖前端勾选白名单（避免一句话改图突然冒出全部模型）
      const catalogImage = mergeModelCatalog(provider.catalogImageModels, image, provider.imageModels)
      const catalogChat = mergeModelCatalog(provider.catalogChatModels, chat, provider.chatModels)
      const catalogVideo = mergeModelCatalog(provider.catalogVideoModels, video, provider.videoModels)
      // 已勾选里若出现目录没有的孤儿 id，保留；勾选仍只读 imageModels
      onModelsFetched({
        catalogImageModels: catalogImage,
        catalogChatModels: catalogChat,
        catalogVideoModels: catalogVideo,
      })

      // 协议 = media 但没识别到 gpt-image-2，给个提示（用户可手动加）
      let note: string | undefined
      if (provider.protocol === "media" && !catalogImage.includes("gpt-image-2")) {
        note = "未自动识别到 gpt-image-2，可在下方目录里「添加常用到目录」后再勾选展示"
      } else if (models.length > 0 && provider.imageModels.length === 0) {
        note = "模型已进目录。请在下方勾选要出现在「一句话改图」里的生图模型"
      }

      setVerifyState({
        kind: "success",
        total: models.length,
        image: image.length,
        chat: chat.length,
        video: video.length,
        note,
      })
      toast.success(`验证成功，目录更新 ${models.length} 个模型（不会自动全选到前端）`)
    } catch (e: any) {
      const msg =
        e?.name === "AbortError"
          ? "连接超时（20s）"
          : e?.message || "网络请求失败，请检查 Base URL 或网络"
      setVerifyState({ kind: "error", message: msg })
      toast.error(`验证失败：${msg}`)
    }
  }

  runVerifyRef.current = onVerify

  useEffect(() => {
    if (fetchTrigger > 0) {
      runVerifyRef.current()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchTrigger])

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          onClick={onVerify}
          disabled={verifyState.kind === "loading"}
          className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
          size="sm"
        >
          {verifyState.kind === "loading" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Link2 className="h-4 w-4" />
          )}
          验证地址并拉取模型
        </Button>
        <span className="text-xs text-muted-foreground">
          协议：{provider.protocol === "media" ? "Media 异步任务" : "OpenAI 标准"}
        </span>
        {verifyState.kind === "success" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
            <CheckCircle2 className="h-3.5 w-3.5" />
            验证成功，共 {verifyState.total} 个模型（图像 {verifyState.image} / 对话 {verifyState.chat} / 视频 {verifyState.video}）
          </span>
        )}
        {verifyState.kind === "error" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive">
            <XCircle className="h-3.5 w-3.5" />
            {verifyState.message}
          </span>
        )}
      </div>
      {verifyState.kind === "success" && verifyState.note && (
        <p className="flex items-start gap-1.5 rounded-md border border-border/60 bg-muted/60 px-3 py-2 text-xs text-foreground/80">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <span>{verifyState.note}</span>
        </p>
      )}
    </section>
  )
}
