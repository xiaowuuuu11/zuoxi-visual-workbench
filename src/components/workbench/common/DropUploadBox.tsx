import { useRef, useState, useEffect } from "react"
import { ZoomIn, Pencil, Trash2, ImageOff, Plus, Loader2, Images } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  UPLOAD_EMPTY_BLOCK,
  UPLOAD_DRAG_ACTIVE,
  UPLOAD_PLUS,
  UPLOAD_CAPTION,
  UPLOAD_LINK,
} from "./uploadTheme"
import { listGeneratedAssets, assetObjectUrl, ASSETS_CHANGED_EVENT, type AssetCategory, type AssetRecord } from "@/lib/assetStore"
import { DrawingCanvas } from "./DrawingCanvas"
import { ImageLightbox } from "./ImageLightbox"
import { ImageSourceDialog } from "./ImageSourceDialog"
import { useImageLimitGate } from "./ImageCompressDialog"
import { WB_BTN_PRIMARY, WB_BTN_SECONDARY, WorkbenchDialog } from "./WorkbenchDialog"

/**
 * 历史成片列表缓存：IndexedDB getAll 较慢，弹窗每次现读会先空后刷，非常误导。
 * 这里做一次进程内缓存 + 启动预热，资产库变更时通过 ASSETS_CHANGED_EVENT 失效。
 */
let generatedCache: AssetRecord[] | null = null
let generatedPromise: Promise<AssetRecord[]> | null = null

function readGeneratedAssets(): Promise<AssetRecord[]> {
  return listGeneratedAssets().then((list) => {
    const next = list
      .filter(
        (a) =>
          a.kind === "generated" &&
          ((a.blob && a.blob.size > 0) || (!!a.url && /^https?:\/\//i.test(a.url))),
      )
      .sort((a, b) => b.createdAt - a.createdAt)
    generatedCache = next
    return next
  })
}

function getGeneratedAssets(): Promise<AssetRecord[]> {
  if (generatedCache) return Promise.resolve(generatedCache)
  if (!generatedPromise) {
    generatedPromise = readGeneratedAssets().finally(() => { generatedPromise = null })
  }
  return generatedPromise
}

// 进入工作台就预热，用户点「历史记录」时通常已就绪；资产变更后全局失效
if (typeof window !== "undefined") {
  window.addEventListener(ASSETS_CHANGED_EVENT, () => {
    generatedCache = null
    generatedPromise = null
  })
}
void getGeneratedAssets().catch(() => { /* ignore */ })

/**
 * 图库选择弹窗：只展示历史成片。
 * 素材库模块已隐藏，调用方仍可传 category / kind 兼容旧代码，但这里统一按历史记录取图。
 */
export function AssetPickerDialog({
  open, onClose, onPick, title,
}: {
  open: boolean
  category?: AssetCategory
  kind?: "asset" | "generated"
  onClose: () => void
  onPick: (file: File) => void
  title?: string
}) {
  const [items, setItems] = useState<AssetRecord[]>(() => generatedCache || [])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    if (generatedCache) setItems(generatedCache)
    void getGeneratedAssets().then((list) => {
      if (!alive) return
      setItems(list)
      setLoading(false)
    }).catch(() => {
      if (alive) setLoading(false)
    })
    const onChanged = () => {
      void getGeneratedAssets().then((list) => {
        if (alive) setItems(list)
      }).catch(() => { /* ignore */ })
    }
    window.addEventListener(ASSETS_CHANGED_EVENT, onChanged)
    return () => {
      alive = false
      window.removeEventListener(ASSETS_CHANGED_EVENT, onChanged)
    }
  }, [open])

  useEffect(() => {
    const next: Record<string, string> = {}
    items.forEach((it) => { next[it.id] = assetObjectUrl(it) })
    setUrls(next)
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
    <WorkbenchDialog
      open={open}
      onClose={onClose}
      title={title || "从历史记录选择"}
      icon={<Images className="h-4 w-4" />}
      size="2xl"
      footer={
        <>
          <button type="button" onClick={onClose} className={WB_BTN_SECONDARY}>
            取消
          </button>
          <button type="button" onClick={confirm} disabled={!selectedId} className={WB_BTN_PRIMARY}>
            确认选择
          </button>
        </>
      }
    >
      <div className="min-h-[300px]">
        {loading && items.length === 0 ? (
          <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="h-8 w-8 animate-spin text-[#B98A3E]/70" />
            <p className="text-[12.5px]">正在读取历史成片…</p>
            <p className="text-[11px]">稍等一下，马上就好</p>
          </div>
        ) : items.length === 0 ? (
          <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 text-muted-foreground">
            <ImageOff className="h-10 w-10 opacity-40" />
            <p className="text-[12.5px]">还没有历史记录</p>
            <p className="text-[11px]">先去生成几张图再来选择</p>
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
                    "group relative aspect-square overflow-hidden rounded-xl border transition-all",
                    active
                      ? "border-[#B98A3E] ring-2 ring-[#B98A3E]/35"
                      : "border-[#E7E1D2] hover:border-[#C9A15C] dark:border-border",
                  )}
                >
                  {url && <img src={url} alt="" className="h-full w-full object-cover" />}
                  {active && (
                    <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#B98A3E] text-[11px] font-bold text-white shadow">
                      ✓
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </WorkbenchDialog>
  )
}

/** 单图虚线上传框：固定 1:1，图在框内自适应（object-contain） */
export function DropUploadBox({
  label, hint, value, onChange, onPickLibrary, libraryLabel = "从历史记录导入", compact = false, badge,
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
  /** 点空上传框或已有图（重新上传）先弹二选一 */
  const [sourceOpen, setSourceOpen] = useState(false)
  /** 调用方没接 onPickLibrary 时，用内置的历史成片弹窗 */
  const [internalHistoryOpen, setInternalHistoryOpen] = useState(false)
  const openSource = () => setSourceOpen(true)
  const chooseLocal = () => {
    setSourceOpen(false)
    inputRef.current?.click()
  }
  const chooseHistory = () => {
    setSourceOpen(false)
    if (onPickLibrary) onPickLibrary()
    else setInternalHistoryOpen(true)
  }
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
    : "w-full rounded-2xl bg-[#F6F5F0] p-2.5 sm:p-3"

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
              onClick={openSource}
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
              onConfirm={(file) => {
                onFile(file)
                setEditing(false)
              }}
            />
          )}
        </div>
        <ImageSourceDialog
          open={sourceOpen}
          onClose={() => setSourceOpen(false)}
          onLocal={chooseLocal}
          onHistory={chooseHistory}
        />
        <AssetPickerDialog
          open={internalHistoryOpen}
          onClose={() => setInternalHistoryOpen(false)}
          onPick={(file) => onFile(file)}
          title="从历史记录选择"
        />
      </>
    )
  }

  return (
    <>
      {limitGate.dialog}
      <div className={shellClass}>
        <div
          role="button"
          aria-label={label}
          tabIndex={0}
          onClick={openSource}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") openSource() }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault(); setDragOver(false)
            onFile(e.dataTransfer.files?.[0] || null)
          }}
          className={cn(
            // 空态统一：白底方块 + 居中蓝色加号；说明文字放到方块外面
            "flex aspect-square w-full cursor-pointer items-center justify-center rounded-xl transition-all",
            UPLOAD_EMPTY_BLOCK,
            compact && "rounded-lg",
            dragOver && UPLOAD_DRAG_ACTIVE,
          )}
        >
          <Plus
            className={cn(
              "h-6 w-6 shrink-0 transition-transform",
              UPLOAD_PLUS,
              dragOver && "scale-110",
            )}
            strokeWidth={1.8}
          />
        </div>
        {/* 文件输入框必须放在可点击区域外面：程序化 input.click() 会冒泡触发外层 onClick，
            否则「本地上传」选完图后会把「选择图片来源」弹窗重新顶出来 */}
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0] || null)}
        />
        {!compact && (
          <div className="mt-1.5 text-center">
            <div className={UPLOAD_CAPTION}>{hint ?? "点击或拖拽上传图片"}</div>
            {onPickLibrary && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onPickLibrary() }}
                className={cn("mt-0.5 text-[11px] font-medium", UPLOAD_LINK)}
              >
                {libraryLabel}
              </button>
            )}
          </div>
        )}
      </div>
      <ImageSourceDialog
        open={sourceOpen}
        onClose={() => setSourceOpen(false)}
        onLocal={chooseLocal}
        onHistory={chooseHistory}
      />
      <AssetPickerDialog
        open={internalHistoryOpen}
        onClose={() => setInternalHistoryOpen(false)}
        onPick={(file) => onFile(file)}
        title="从历史记录选择"
      />
    </>
  )
}
