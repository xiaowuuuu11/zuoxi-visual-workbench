import { useRef, useState, useEffect } from "react"
import { ImageIcon, ZoomIn, Pencil, Trash2, X, ImageOff, Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import { listAssets, listUserLibraryAssets, isUserLibraryAsset, assetObjectUrl, type AssetCategory, type AssetRecord } from "@/lib/assetStore"
import { DrawingCanvas } from "./DrawingCanvas"
import { ImageLightbox } from "./ImageLightbox"
import { useImageLimitGate } from "./ImageCompressDialog"

/** 素材选择弹窗：kind=asset 素材库；kind=generated 历史成片 */
export function AssetPickerDialog({
  open, category, kind = "asset", onClose, onPick, title,
}: {
  open: boolean
  category?: AssetCategory
  kind?: "asset" | "generated"
  onClose: () => void
  onPick: (file: File) => void
  title?: string
}) {
  const [items, setItems] = useState<AssetRecord[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    // 素材库 / 历史成片严格分库：asset 只看用户上传素材，generated 只看成片
    const load = kind === "asset"
      ? listUserLibraryAssets()
      : listAssets().then((list) =>
          list.filter(
            (a) =>
              a.kind === "generated" &&
              ((a.blob && a.blob.size > 0) ||
                (!!a.url && /^https?:\/\//i.test(a.url))),
          ),
        )
    load.then((list) => {
      let filtered = list
      if (kind === "asset" && category) {
        const byCat = filtered.filter((a) => {
          if (a.category === category) return true
          if (!a.category && category === "person") return true
          return false
        })
        // 分类没命中时仍只在用户素材库内放宽，绝不回落到历史/任务参考图
        filtered = byCat.length > 0 ? byCat : filtered.filter(isUserLibraryAsset)
      }
      setItems(filtered.sort((a, b) => b.createdAt - a.createdAt))
    })
  }, [open, category, kind])

  useEffect(() => {
    const next: Record<string, string> = {}
    items.forEach((it) => { next[it.id] = assetObjectUrl(it) })
    setUrls(next)
    return () => {
      Object.values(next).forEach((u) => {
        if (u.startsWith("blob:")) URL.revokeObjectURL(u)
      })
    }
  }, [items])

  if (!open) return null

  const confirm = () => {
    const it = items.find((i) => i.id === selectedId)
    if (!it) return
    void (async () => {
      let blob = it.blob
      if ((!blob || blob.size === 0) && it.url && /^https?:\/\//i.test(it.url)) {
        try {
          const res = await fetch(it.url)
          if (res.ok) blob = await res.blob()
        } catch {
          /* ignore */
        }
      }
      if (!blob || blob.size === 0) return
      const f = new File([blob], it.name || "asset.png", { type: blob.type || "image/png" })
      onPick(f)
    })()
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-foreground/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <h3 className="text-base font-semibold text-foreground">{title || (kind === "generated" ? "从历史记录选择" : "从素材库选择")}</h3>
          <button onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {items.length === 0 ? (
            <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 text-muted-foreground">
              <ImageOff className="h-12 w-12 opacity-40" />
              <p className="text-sm">{kind === "generated" ? "还没有历史记录" : "素材库是空的"}</p>
              <p className="text-xs">{kind === "generated" ? "先去生成几张图再来选择" : "去左侧栏「素材库」上传一些素材后再使用"}</p>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
              {items.map((it) => {
                const url = urls[it.id]
                const active = selectedId === it.id
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => setSelectedId(it.id)}
                    className={cn(
                      "group relative aspect-square overflow-hidden rounded-lg border transition-all",
                      active ? "border-primary ring-2 ring-primary/30" : "border-border hover:border-primary/40",
                    )}
                  >
                    {url && <img src={url} alt="" className="h-full w-full object-cover" />}
                    {it.name && (
                      <div className="absolute inset-x-0 bottom-0 truncate bg-foreground/50 px-1 py-0.5 text-[10px] text-background">
                        {it.name}
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-muted">取消</button>
          <button
            onClick={confirm}
            disabled={!selectedId}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-[0_4px_12px_hsl(var(--primary)/0.35)] disabled:cursor-not-allowed disabled:opacity-50"
          >确认选择</button>
        </div>
      </div>
    </div>
  )
}

/** 单图虚线上传框：固定 1:1，图在框内自适应（object-contain） */
export function DropUploadBox({
  label, hint, value, onChange, onPickLibrary, libraryLabel = "或从素材库导入", compact = false, badge,
}: {
  label: string
  hint?: string
  value: string | null
  onChange: (f: File | null) => void
  onPickLibrary?: () => void
  libraryLabel?: string
  /** 紧凑模式：参考格调大师的「+ 上传框」小卡片，不显示长说明文字 */
  compact?: boolean
  /** 有图时在左上角显示的序号角标（如 "2" 代表 @图2） */
  badge?: string | number
  /** @deprecated 已统一为 1:1，保留仅为兼容旧调用 */
  height?: number
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [lightbox, setLightbox] = useState(false)
  const [editing, setEditing] = useState(false)
  const limitGate = useImageLimitGate()

  const onFile = (f: File | null) => {
    if (!f) return
    if (f.type && !f.type.startsWith("image/")) return
    void (async () => {
      const prepared = await limitGate.prepare([f])
      if (!prepared || !prepared[0]) return
      onChange(prepared[0])
    })()
  }

  // 默认铺满父级：放进双列网格时与邻格同大；单独一行时由外层 half-width 容器收窄
  const shellClass = compact
    ? "w-full"
    : "w-full rounded-2xl bg-muted/30 p-2.5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] sm:p-3"

  if (value) {
    return (
      <>
        {limitGate.dialog}
        <div className={shellClass}>
          <div className={cn("group relative aspect-square w-full overflow-hidden rounded-xl border border-border bg-card", compact && "rounded-lg")}>
            <img
              src={value}
              alt={label}
              title="点击重新上传"
              className="absolute inset-0 h-full w-full cursor-pointer object-contain p-1"
              onClick={() => inputRef.current?.click()}
            />
            {badge != null && (
              <span className="pointer-events-none absolute left-1 top-1 z-[1] flex h-5 w-5 items-center justify-center rounded-full bg-[#8C8C8C] text-[11px] font-semibold leading-none text-white shadow">
                {badge}
              </span>
            )}
            <div className={cn("absolute right-2 top-2 flex gap-1 transition-opacity", compact && "right-1 top-1 gap-0.5")}>
              <button type="button" onClick={() => setLightbox(true)} title="预览大图"
                className={cn("flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow hover:bg-background", compact && "h-6 w-6")}>
                <ZoomIn className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setEditing(true)} title="画板编辑"
                className={cn("flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow hover:bg-background", compact && "h-6 w-6")}>
                <Pencil className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => onChange(null)} title="删除"
                className={cn("flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-destructive shadow hover:bg-destructive hover:text-destructive-foreground", compact && "h-6 w-6")}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-foreground/70 to-transparent p-2.5 text-center">
              <span className="block truncate text-center text-xs text-background sm:text-sm">{label}</span>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0] || null)}
            />
          </div>
          {lightbox && <ImageLightbox images={[value]} index={0} open onClose={() => setLightbox(false)} />}
          {editing && (
            <DrawingCanvas
              imageUrl={value}
              title={`编辑${label}`}
              onCancel={() => setEditing(false)}
              onConfirm={(blob) => {
                const file = new File([blob], `edited-${Date.now()}.png`, { type: "image/png" })
                onFile(file)
                setEditing(false)
              }}
            />
          )}
        </div>
      </>
    )
  }

  return (
    <>
      {limitGate.dialog}
      <div className={shellClass}>
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") inputRef.current?.click() }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault(); setDragOver(false)
            onFile(e.dataTransfer.files?.[0] || null)
          }}
          className={cn(
            "flex aspect-square w-full cursor-pointer flex-col items-stretch justify-center gap-2 rounded-xl border border-dashed px-3 transition-all",
            dragOver ? "border-primary bg-primary/5" : "border-border/50 bg-card/40 hover:border-primary/40 hover:bg-primary/[0.03]",
            compact && "gap-1 rounded-lg bg-white px-1",
          )}
          style={{ textAlign: "center" }}
        >
          <div className={cn(
            "mx-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground/80 sm:h-12 sm:w-12",
            compact && "h-7 w-7 bg-transparent text-primary sm:h-8 sm:w-8",
          )}>
            {compact ? <Plus className="h-5 w-5" strokeWidth={1.8} /> : <ImageIcon className="h-5 w-5 sm:h-6 sm:w-6" strokeWidth={1.6} />}
          </div>
          {compact ? (
            <div className="truncate text-center text-[11px] font-medium text-foreground">{label}</div>
          ) : (
            <>
              <div className="text-center text-xs font-normal text-foreground">点击或拖拽上传图片</div>
              {hint && (
                <div className="px-1 text-center text-[11px] leading-snug text-muted-foreground sm:text-xs">
                  {hint}
                </div>
              )}
            </>
          )}
          {onPickLibrary && !compact && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onPickLibrary() }}
              className="mt-0.5 text-center text-xs font-medium text-primary hover:underline"
            >
              {libraryLabel}
            </button>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => onFile(e.target.files?.[0] || null)}
          />
        </div>
      </div>
    </>
  )
}
