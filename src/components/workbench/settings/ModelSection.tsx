import { useMemo, useState } from "react"
import { Image, MessageSquare, Video, Download, X, Plus, Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ProviderProtocol } from "@/lib/apiSettings"
import { MEDIA_PRESET_IMAGE_MODELS } from "@/lib/apiSettings"

export type ModelCategory = "image" | "chat" | "video"

interface CategoryMeta {
  key: ModelCategory
  title: string
  icon: React.ReactNode
  placeholder: string
  /** 全量目录 */
  catalog: string[]
  /** 前端可见白名单 */
  enabled: string[]
}

interface Props {
  imageModels: string[]
  chatModels: string[]
  videoModels: string[]
  catalogImageModels?: string[]
  catalogChatModels?: string[]
  catalogVideoModels?: string[]
  protocol: ProviderProtocol
  onFetch: () => void
  /** 勾选/取消勾选：是否在前端展示 */
  onToggleEnabled: (cat: ModelCategory, modelId: string, enabled: boolean) => void
  /** 批量勾选 */
  onSetEnabledMany?: (cat: ModelCategory, modelIds: string[], enabled: boolean) => void
  /** 手动加进目录（默认同时勾选） */
  onAddToCatalog: (cat: ModelCategory, modelId: string, enable?: boolean) => void
  /** 从目录删除 */
  onRemoveFromCatalog: (cat: ModelCategory, modelId: string) => void
  /** media 协议补常用到目录 */
  onSeedMediaPresets?: () => void
}

export function ModelSection({
  imageModels,
  chatModels,
  videoModels,
  catalogImageModels,
  catalogChatModels,
  catalogVideoModels,
  protocol,
  onFetch,
  onToggleEnabled,
  onSetEnabledMany,
  onAddToCatalog,
  onRemoveFromCatalog,
  onSeedMediaPresets,
}: Props) {
  const catalogImage = catalogImageModels?.length ? catalogImageModels : imageModels
  const catalogChat = catalogChatModels?.length ? catalogChatModels : chatModels
  const catalogVideo = catalogVideoModels?.length ? catalogVideoModels : videoModels

  const cats: CategoryMeta[] = [
    {
      key: "image",
      title: "生图模型",
      icon: <Image className="h-4 w-4" />,
      placeholder: "gpt-image-2 / gemini-3-pro / sdxl",
      catalog: catalogImage,
      enabled: imageModels,
    },
    {
      key: "chat",
      title: "聊天模型",
      icon: <MessageSquare className="h-4 w-4" />,
      placeholder: "gpt-4o / qwen-* / claude-*",
      catalog: catalogChat,
      enabled: chatModels,
    },
    {
      key: "video",
      title: "视频模型",
      icon: <Video className="h-4 w-4" />,
      placeholder: "kling / wan / sora",
      catalog: catalogVideo,
      enabled: videoModels,
    },
  ]

  const missingPresets =
    protocol === "media"
      ? MEDIA_PRESET_IMAGE_MODELS.filter((m) => !catalogImage.includes(m))
      : []

  const enabledImageCount = imageModels.length

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">模型目录与展示</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            拉取只更新目录；勾选后才会出现在「一句话改图」等前端选择里。当前生图已勾选{" "}
            <span className="font-medium text-foreground">{enabledImageCount}</span> 个
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {protocol === "media" && missingPresets.length > 0 && onSeedMediaPresets && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onSeedMediaPresets}
              className="gap-1.5"
              title="把优创 AIGC 常用模型加入目录（不会自动全选）"
            >
              <Plus className="h-3.5 w-3.5" />
              添加常用到目录
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={onFetch} className="gap-1.5">
            <Download className="h-3.5 w-3.5" />
            从平台拉取
          </Button>
        </div>
      </div>
      <p className="rounded-md border border-border/60 bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        勾选 = 前端可见。可随时取消勾选，不影响目录里的其它模型。
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        {cats.map((c) => (
          <ModelList
            key={c.key}
            meta={c}
            onToggleEnabled={onToggleEnabled}
            onSetEnabledMany={onSetEnabledMany}
            onAddToCatalog={onAddToCatalog}
            onRemoveFromCatalog={onRemoveFromCatalog}
          />
        ))}
      </div>
    </section>
  )
}

function ModelList({
  meta,
  onToggleEnabled,
  onSetEnabledMany,
  onAddToCatalog,
  onRemoveFromCatalog,
}: {
  meta: CategoryMeta
  onToggleEnabled: (cat: ModelCategory, modelId: string, enabled: boolean) => void
  onSetEnabledMany?: (cat: ModelCategory, modelIds: string[], enabled: boolean) => void
  onAddToCatalog: (cat: ModelCategory, modelId: string, enable?: boolean) => void
  onRemoveFromCatalog: (cat: ModelCategory, modelId: string) => void
}) {
  const [adding, setAdding] = useState(false)
  const [newId, setNewId] = useState("")
  const [addCat, setAddCat] = useState<ModelCategory>(meta.key)
  const [q, setQ] = useState("")

  const enabledSet = useMemo(() => new Set(meta.enabled), [meta.enabled])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return meta.catalog
    return meta.catalog.filter((m) => m.toLowerCase().includes(s))
  }, [meta.catalog, q])

  const submit = () => {
    const v = newId.trim()
    if (v) {
      onAddToCatalog(addCat, v, true)
      setNewId("")
      setAdding(false)
    }
  }

  const allVisibleEnabled =
    filtered.length > 0 && filtered.every((m) => enabledSet.has(m))

  return (
    <div className="rounded-xl border border-border/60 bg-card/60 p-3">
      <div className="mb-2 flex items-center gap-2 text-sm font-medium text-foreground">
        <span className="text-primary">{meta.icon}</span>
        {meta.title}
        <span className="ml-auto text-xs text-muted-foreground">
          勾选 {meta.enabled.length}/{meta.catalog.length}
        </span>
      </div>

      {meta.catalog.length > 6 && (
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索模型…"
          className="mb-2 h-8 text-xs"
        />
      )}

      {meta.catalog.length > 0 && onSetEnabledMany && (
        <div className="mb-2 flex gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 flex-1 text-[11px]"
            onClick={() => onSetEnabledMany(meta.key, filtered, true)}
          >
            {q.trim() ? "勾选筛选结果" : "全选目录"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 flex-1 text-[11px]"
            onClick={() =>
              onSetEnabledMany(meta.key, q.trim() ? filtered : meta.catalog, false)
            }
          >
            {q.trim() ? "取消筛选勾选" : allVisibleEnabled ? "全部取消" : "清空勾选"}
          </Button>
        </div>
      )}

      <div className="max-h-64 space-y-1 overflow-y-auto">
        {meta.catalog.length === 0 && !adding && (
          <div className="py-4 text-center text-xs text-muted-foreground">
            暂无模型，请先「从平台拉取」或手动添加
          </div>
        )}
        {filtered.map((m) => {
          const on = enabledSet.has(m)
          return (
            <div
              key={m}
              className="group flex items-center gap-2 rounded-md border border-transparent bg-background/60 px-2 py-1.5 text-xs"
            >
              <button
                type="button"
                onClick={() => onToggleEnabled(meta.key, m, !on)}
                className={
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors " +
                  (on
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-transparent hover:border-primary/50")
                }
                title={on ? "取消前端展示" : "展示到前端"}
                aria-pressed={on}
              >
                <Check className="h-3 w-3" />
              </button>
              <span
                className={
                  "min-w-0 flex-1 truncate font-mono " +
                  (on ? "text-foreground" : "text-muted-foreground")
                }
                title={m}
              >
                {m}
              </span>
              {on && (
                <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  前端
                </span>
              )}
              <button
                type="button"
                onClick={() => onRemoveFromCatalog(meta.key, m)}
                className="opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                aria-label="从目录删除"
                title="从目录删除"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
        {adding && (
          <div className="space-y-1.5 pt-1">
            <Input
              autoFocus
              value={newId}
              onChange={(e) => setNewId(e.target.value)}
              placeholder={meta.placeholder}
              className="h-8 text-xs"
              onKeyDown={(e) => {
                if (e.key === "Enter") submit()
                if (e.key === "Escape") {
                  setAdding(false)
                  setNewId("")
                }
              }}
            />
            <div className="flex items-center gap-1.5">
              <Select value={addCat} onValueChange={(v) => setAddCat(v as ModelCategory)}>
                <SelectTrigger className="h-7 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="image">图像</SelectItem>
                  <SelectItem value="chat">对话</SelectItem>
                  <SelectItem value="video">视频</SelectItem>
                </SelectContent>
              </Select>
              <Button type="button" size="sm" className="h-7 px-2 text-xs" onClick={submit}>
                添加并勾选
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setAdding(false)
                  setNewId("")
                }}
              >
                取消
              </Button>
            </div>
          </div>
        )}
      </div>
      {!adding && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setAddCat(meta.key)
            setAdding(true)
          }}
          className="mt-2 h-7 w-full justify-start gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <Plus className="h-3.5 w-3.5" />
          手动添加
        </Button>
      )}
    </div>
  )
}
