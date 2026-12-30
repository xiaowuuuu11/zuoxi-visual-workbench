import { useEffect, useRef, useState } from "react"
import { X, UploadCloud, Trash2, FolderOpen, Pencil, ZoomIn, GripVertical, Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import { DrawingCanvas } from "./DrawingCanvas"
import { ImageLightbox } from "./ImageLightbox"
import { ImageSourceDialog } from "./ImageSourceDialog"
import { AssetPickerDialog } from "./DropUploadBox"
import { useImageLimitGate } from "./ImageCompressDialog"
import {
  UPLOAD_EMPTY_BLOCK,
  UPLOAD_DRAG_ACTIVE,
  UPLOAD_PLUS,
  UPLOAD_CAPTION,
  UPLOAD_LINK,
  UPLOAD_TILE,
  UPLOAD_BANNER,
} from "./uploadTheme"

export interface SlotItem {
  id: string
  previewUrl: string
  serverUrl?: string
  file?: File
  status: "uploading" | "done" | "error"
}

interface MultiImageUploaderProps {
  label?: string
  description?: string
  items: SlotItem[]
  maxCount?: number
  onChange: (items: SlotItem[]) => void
  onUpload: (files: File[]) => void
  onPickLibrary?: () => void
  libraryLabel?: string
  uploading?: boolean
  onClearAll?: () => void
  /** 提示示例（缩略图 URL 数组），上传区底部展示 */
  examples?: string[]
  /** 缩略图左上角序号角标：传入起始序号，第 i 张显示 startIndex+i（用于提示词 @图N 引用） */
  badgeStartIndex?: number
  /** 所有缩略图显示同一个编号（批量参考图：每张都作为同一张 @图N 分别建任务） */
  badgeConstant?: number
  /** 多图时的说明文案 */
  hint?: string
  /** 输入卡片式紧凑变体：小方块缩略图 + 末尾「+」上传块，保留预览/画板编辑/删除 */
  composer?: boolean
  /** 紧凑变体配色：warm 米金（默认）/ cool 冷灰白（自由创作输入卡） */
  tone?: "warm" | "cool"
  /** 大图模式：缩略图放大到与服装/模特上传框接近的尺寸（换脸/换装参数栏用） */
  large?: boolean
  /** 横幅空态：整块虚线上传框 + 行内「+ 上传或选择图片」，高清放大专用 */
  banner?: boolean
  /** 横幅空态显示的文案（默认「上传或选择图片」） */
  bannerLabel?: string
}

const REORDER_MIME = "application/x-workbench-slot-index"

export function MultiImageUploader({
  label, items, maxCount = 10, onChange, onUpload, onPickLibrary,
  libraryLabel = "历史记录",
  onClearAll, examples, badgeStartIndex, badgeConstant, hint, composer, tone = "warm", large = false, banner = false,
  bannerLabel = "上传或选择图片",
}: MultiImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  /** 点上传框先弹「本地上传 / 历史记录」二选一 */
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
  const [fileDragOver, setFileDragOver] = useState(false)
  const [editingIdx, setEditingIdx] = useState<number | null>(null)
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)
  /** 预览地址被共享给任务快照/历史回填，绝不在这里 revoke；失效时按 file 重生 */
  const healCountRef = useRef<Map<string, number>>(new Map())
  const limitGate = useImageLimitGate()

  // items 整体替换时清掉修复计数
  useEffect(() => {
    healCountRef.current = new Map()
  }, [items.map((it) => it.id).join("|")])

  const healPreview = (idx: number) => {
    const it = items[idx]
    if (!it) return
    const tries = healCountRef.current.get(it.id) || 0
    if (tries >= 3) return
    healCountRef.current.set(it.id, tries + 1)
    const next = [...items]
    // 用副本建 URL，避免 IDB Blob / 旧 ArrayBuffer 造成的空图
    if (it.file && it.file.size >= 32) {
      try {
        const copy = new Blob([it.file], { type: it.file.type || "image/png" })
        next[idx] = { ...it, previewUrl: URL.createObjectURL(copy), status: "done" }
      } catch {
        return
      }
    } else if (it.serverUrl && /^https?:\/\//i.test(it.serverUrl)) {
      next[idx] = { ...it, previewUrl: it.serverUrl, status: "done" }
    } else {
      return
    }
    onChange(next)
  }

  // 主动巡检：即使同一 src 复用没触发 onError，也能把失效预览救回来
  useEffect(() => {
    if (!items.length) return
    let alive = true
    const check = async () => {
      for (let idx = 0; idx < items.length; idx++) {
        const url = items[idx]?.previewUrl
        if (!url || !url.startsWith("blob:")) continue
        const ok = await new Promise<boolean>((resolve) => {
          const im = new Image()
          im.onload = () => resolve(true)
          im.onerror = () => resolve(false)
          im.src = url
        })
        if (!ok && alive) healPreview(idx)
      }
    }
    void check()
    const timer = window.setInterval(() => { void check() }, 5000)
    return () => { alive = false; window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  const addFiles = (files: FileList | File[]) => {
    const arr = Array.from(files)
      .filter((f) => !f.type || f.type.startsWith("image/"))
      .slice(0, Math.max(0, maxCount - items.length))
    if (!arr.length) return
    void (async () => {
      const prepared = await limitGate.prepare(arr)
      if (!prepared || !prepared.length) return
      onUpload(prepared)
    })()
  }

  const removeAt = (idx: number) => {
    const next = [...items]
    next.splice(idx, 1)
    onChange(next)
  }

  const applyReplace = (idx: number, file: File) => {
    const next = [...items]
    const old = next[idx]
    next[idx] = {
      ...old,
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      previewUrl: URL.createObjectURL(file),
      file,
      // 清掉旧 serverUrl，让 useWorkbench 在生成时重新上传新文件
      serverUrl: undefined,
      status: "done",
    }
    onChange(next)
  }

  const replaceAt = (idx: number, file: File) => {
    void (async () => {
      const prepared = await limitGate.prepare([file])
      if (!prepared || !prepared[0]) return
      applyReplace(idx, prepared[0])
    })()
  }

  const moveItem = (from: number, to: number) => {
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= items.length ||
      to >= items.length
    ) {
      return
    }
    const next = [...items]
    const [picked] = next.splice(from, 1)
    next.splice(to, 0, picked)
    onChange(next)
  }

  const clearAll = () => {
    // 预览 URL 可能被其它快照共享，不在这里 revoke
    onChange([])
    onClearAll?.()
  }

  const endReorder = () => {
    setDragFromIdx(null)
    setDragOverIdx(null)
  }

  // 输入卡片内的紧凑模式：一排小方块缩略图 + 末尾「+」上传块。
  // 与大上传器共用同一套文件处理、压缩门禁、画板编辑与灯箱预览，功能不打折。
  // 支持两件事：把系统里的图片直接拖进来上传、拖动缩略图调整顺序。
  if (composer) {
    return (
      <>
        {limitGate.dialog}
        <div
          className={cn(
            "flex flex-wrap items-center gap-1.5 rounded-[14px] transition-colors",
            fileDragOver && dragFromIdx == null && "bg-[#EEF4FE] ring-2 ring-[#3B76E8]/35",
          )}
          onDragOver={(e) => {
            if (dragFromIdx != null || e.dataTransfer.types.includes(REORDER_MIME)) return
            if (!e.dataTransfer.types.includes("Files")) return
            e.preventDefault()
            e.stopPropagation()
            e.dataTransfer.dropEffect = "copy"
            setFileDragOver(true)
          }}
          onDragLeave={() => setFileDragOver(false)}
          onDrop={(e) => {
            if (dragFromIdx != null || e.dataTransfer.types.includes(REORDER_MIME)) return
            setFileDragOver(false)
            if (e.dataTransfer.files?.length) {
              e.preventDefault()
              e.stopPropagation()
              addFiles(e.dataTransfer.files)
            }
          }}
        >
          {items.map((it, idx) => {
            const isDragging = dragFromIdx === idx
            const isOver = dragOverIdx === idx && dragFromIdx != null && dragFromIdx !== idx
            return (
              <div
                key={it.id}
                draggable
                onDragStart={(e) => {
                  setDragFromIdx(idx)
                  setDragOverIdx(idx)
                  e.dataTransfer.effectAllowed = "move"
                  e.dataTransfer.setData(REORDER_MIME, String(idx))
                  e.dataTransfer.setData("text/plain", `图片${idx + 1}`)
                }}
                onDragEnd={endReorder}
                onDragOver={(e) => {
                  if (dragFromIdx == null && !e.dataTransfer.types.includes(REORDER_MIME)) return
                  e.preventDefault()
                  e.stopPropagation()
                  e.dataTransfer.dropEffect = "move"
                  if (dragOverIdx !== idx) setDragOverIdx(idx)
                }}
                onDrop={(e) => {
                  if (dragFromIdx == null && !e.dataTransfer.types.includes(REORDER_MIME)) return
                  e.preventDefault()
                  e.stopPropagation()
                  const raw = e.dataTransfer.getData(REORDER_MIME)
                  const from =
                    dragFromIdx != null
                      ? dragFromIdx
                      : raw
                        ? Number.parseInt(raw, 10)
                        : -1
                  if (Number.isFinite(from) && from >= 0) moveItem(from, idx)
                  endReorder()
                }}
                title="拖动可调整顺序"
                className={cn(
                  "group relative shrink-0 cursor-grab overflow-hidden bg-muted/30 active:cursor-grabbing",
                  large
                    ? "h-[112px] w-[112px] rounded-xl border border-border/60 shadow-sm"
                    : tone === "cool"
                      ? "h-[60px] w-[60px] rounded-[14px] border border-[#E4E8EF]"
                      : "h-[68px] w-[68px] rounded-xl border border-border/60 shadow-sm",
                  isDragging && "opacity-40",
                  isOver && "ring-2 ring-[#3B76E8] ring-offset-1",
                )}
              >
                <img
                  src={it.previewUrl}
                  alt={`图片${idx + 1}`}
                  onError={() => healPreview(idx)}
                  draggable={false}
                  className="pointer-events-none h-full w-full object-cover"
                />
                <span className="pointer-events-none absolute left-1 top-1 z-[1] flex h-4 w-4 items-center justify-center rounded-full bg-[#8C8C8C] text-[10px] font-semibold leading-none text-white shadow">
                  {badgeConstant ?? (badgeStartIndex ?? 1) + idx}
                </span>
                <div className="absolute right-0.5 top-0.5 z-[2] flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <button
                    type="button"
                    aria-label="预览"
                    onClick={() => setPreviewIdx(idx)}
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground/80 text-background shadow hover:bg-foreground"
                  >
                    <ZoomIn className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="编辑"
                    onClick={() => setEditingIdx(idx)}
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground/80 text-background shadow hover:bg-foreground"
                  >
                    <Pencil className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="删除"
                    onClick={() => removeAt(idx)}
                    className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground/80 text-background shadow hover:bg-destructive"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )
          })}
          {items.length < maxCount && (
            <button
              type="button"
              title="上传参考图"
              onClick={openSource}
              className={cn(
                "flex shrink-0 flex-col items-center justify-center transition-all",
                large ? "h-[112px] w-[112px] rounded-xl" : tone === "cool" ? "h-[60px] w-[60px] rounded-[14px]" : "h-[68px] w-[68px] rounded-xl",
                UPLOAD_EMPTY_BLOCK,
                fileDragOver && UPLOAD_DRAG_ACTIVE,
              )}
            >
              <Plus className={cn(tone === "cool" ? "h-4 w-4" : "h-5 w-5", UPLOAD_PLUS)} strokeWidth={1.7} />
            </button>
          )}
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files)
              e.target.value = ""
            }}
          />
        </div>
        {previewIdx !== null && items[previewIdx] && (
          <ImageLightbox
            images={items.map((i) => i.previewUrl)}
            index={previewIdx}
            open
            onClose={() => setPreviewIdx(null)}
          />
        )}
        {editingIdx !== null && items[editingIdx] && (
          <DrawingCanvas
            imageUrl={items[editingIdx].previewUrl}
            title="编辑参考图"
            onCancel={() => setEditingIdx(null)}
            onConfirm={(file) => {
              replaceAt(editingIdx, file)
              setEditingIdx(null)
            }}
          />
        )}
        <ImageSourceDialog
          open={sourceOpen}
          onClose={() => setSourceOpen(false)}
          onLocal={chooseLocal}
          onHistory={chooseHistory}
        />
        <AssetPickerDialog
          open={internalHistoryOpen}
          onClose={() => setInternalHistoryOpen(false)}
          onPick={(file) => addFiles([file])}
          title="从历史记录选择"
        />
      </>
    )
  }

  return (
    <div className="space-y-2">
      {label && (
        <div className="flex items-center justify-between px-0.5">
          <label className="flex items-center gap-1 text-sm font-semibold text-foreground">
            {label}
            {maxCount && (
              <span className="text-xs font-normal text-muted-foreground">
                {items.length}/{maxCount}
              </span>
            )}
          </label>
          {items.length > 0 && onClearAll && (
            <button
              type="button"
              onClick={clearAll}
              className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-destructive"
            >
              <Trash2 className="h-3 w-3" /> 清空
            </button>
          )}
        </div>
      )}

      <div
        className={cn(
          "relative rounded-xl transition-all",
          // 空态：外层透明，只留里面那块白方块（与单图位一致，不会白底套白底）
          items.length > 0
            ? banner
              ? "border border-dashed border-[#D5D0C2] bg-white/60"
              : "bg-transparent"
            : "bg-transparent",
          fileDragOver && dragFromIdx == null && UPLOAD_DRAG_ACTIVE,
        )}
        onDragOver={(e) => {
          // 内部排序：只允许 move，不切到「上传文件」高亮
          if (dragFromIdx != null || e.dataTransfer.types.includes(REORDER_MIME)) {
            e.preventDefault()
            e.dataTransfer.dropEffect = "move"
            return
          }
          e.preventDefault()
          setFileDragOver(true)
        }}
        onDragLeave={() => setFileDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setFileDragOver(false)
          if (dragFromIdx != null || e.dataTransfer.types.includes(REORDER_MIME)) {
            // 排序落在空白处：结束拖拽即可
            endReorder()
            return
          }
          if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files)
        }}
      >
        {items.length === 0 ? (
          banner ? (
            // 横幅空态（高清放大）：整块虚线框可点，行内「+ 上传或选择图片」
            <div className="px-1 py-1">
              <div className={cn(UPLOAD_BANNER, "cursor-default", fileDragOver && UPLOAD_DRAG_ACTIVE)}>
                <button
                  type="button"
                  onClick={openSource}
                  className="flex items-center justify-center gap-2 text-[13px] font-medium text-foreground"
                  aria-label="点击或拖拽上传图片"
                >
                  <Plus className="h-4 w-4 text-muted-foreground" strokeWidth={1.7} />
                  {bannerLabel}
                </button>
                {onPickLibrary && (
                  <button
                    type="button"
                    onClick={onPickLibrary}
                    className={cn("mt-1 text-[11px] font-medium", UPLOAD_LINK)}
                  >
                    或从{libraryLabel}导入
                  </button>
                )}
              </div>
            </div>
          ) : (
          // 空态统一：白底方块 + 居中蓝色加号（与「选择模特」等单图位一致），
          // 说明文字与导入入口放在方块外面，不再塞成一大段文案。
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-8">
            <button
              type="button"
              onClick={openSource}
              className={cn(UPLOAD_TILE, "cursor-pointer")}
              aria-label="点击或拖拽上传图片"
            >
              <Plus className={cn("h-6 w-6 shrink-0", UPLOAD_PLUS)} strokeWidth={1.8} />
            </button>
            <div className={cn("text-center", UPLOAD_CAPTION)}>点击或拖拽上传图片</div>
            {onPickLibrary && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onPickLibrary()
                }}
                className={cn("text-[11px] font-medium", UPLOAD_LINK)}
              >
                或从{libraryLabel}导入
              </button>
            )}
            {examples && examples.length > 0 && (
              <div className="mt-2 w-full max-w-sm">
                <div className="mb-1.5 text-center text-[11px] text-muted-foreground/70">
                  推荐示例
                </div>
                <div className="flex items-end justify-center gap-1.5">
                  {examples.map((src, i) => (
                    <div
                      key={i}
                      className="relative h-12 w-12 overflow-hidden rounded-lg border border-border/50 bg-card"
                    >
                      <img src={src} alt="" className="h-full w-full object-cover" />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          )
        ) : (
          <div className={banner ? "p-2" : "p-0"}>
            {/* 已上传：固定尺寸编号缩略图横向平铺，不随面板宽度拉伸（对齐参考设计） */}
            <div className="flex flex-wrap items-center gap-2">
              {items.map((it, idx) => {
                const isDragging = dragFromIdx === idx
                const isOver = dragOverIdx === idx && dragFromIdx != null && dragFromIdx !== idx
                return (
                  <div
                    key={it.id}
                    draggable
                    onDragStart={(e) => {
                      setDragFromIdx(idx)
                      setDragOverIdx(idx)
                      e.dataTransfer.effectAllowed = "move"
                      e.dataTransfer.setData(REORDER_MIME, String(idx))
                      // 部分浏览器需要 text/plain 才启动拖拽
                      e.dataTransfer.setData("text/plain", `图片${idx + 1}`)
                      try {
                        e.dataTransfer.setDragImage(e.currentTarget, 40, 40)
                      } catch {
                        /* ignore */
                      }
                    }}
                    onDragEnd={() => endReorder()}
                    onDragOver={(e) => {
                      if (dragFromIdx == null && !e.dataTransfer.types.includes(REORDER_MIME)) return
                      e.preventDefault()
                      e.stopPropagation()
                      e.dataTransfer.dropEffect = "move"
                      if (dragOverIdx !== idx) setDragOverIdx(idx)
                    }}
                    onDragEnter={(e) => {
                      if (dragFromIdx == null && !e.dataTransfer.types.includes(REORDER_MIME)) return
                      e.preventDefault()
                      setDragOverIdx(idx)
                    }}
                    onDrop={(e) => {
                      if (dragFromIdx == null && !e.dataTransfer.types.includes(REORDER_MIME)) return
                      e.preventDefault()
                      e.stopPropagation()
                      const raw = e.dataTransfer.getData(REORDER_MIME)
                      const from =
                        dragFromIdx != null
                          ? dragFromIdx
                          : raw
                            ? Number.parseInt(raw, 10)
                            : -1
                      if (Number.isFinite(from) && from >= 0) moveItem(from, idx)
                      endReorder()
                    }}
                    className={cn(
                      "group relative shrink-0 cursor-grab overflow-hidden rounded-[10px] bg-muted/30 ring-1 ring-border/50 active:cursor-grabbing",
                      large ? "h-[112px] w-[112px]" : "h-[76px] w-[76px]",
                      isDragging && "opacity-45 ring-2 ring-primary/50",
                      isOver && "ring-2 ring-primary scale-[1.03]",
                    )}
                    title="拖动可调整顺序"
                  >
                    <img
                      src={it.previewUrl}
                      alt={`图片${idx + 1}`}
                      className="pointer-events-none h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.01]"
                      draggable={false}
                      onError={() => healPreview(idx)}
                    />
                    <div className="pointer-events-none absolute inset-0 bg-foreground/0 transition-colors duration-200 group-hover:bg-foreground/10" />
                    {badgeConstant != null || badgeStartIndex != null ? (
                      <span className="pointer-events-none absolute left-1 top-1 z-[1] flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#8C8C8C] text-[10px] font-semibold leading-none text-white shadow">
                        {badgeConstant ?? (badgeStartIndex ?? 1) + idx}
                      </span>
                    ) : (
                      <div className="pointer-events-none absolute left-1 top-1 z-[1] flex items-center gap-0.5 rounded-md bg-foreground/75 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-background opacity-0 shadow-sm backdrop-blur-[2px] transition-opacity duration-200 group-hover:opacity-100">
                        <GripVertical className="h-3 w-3 opacity-80" />
                        图片{idx + 1}
                      </div>
                    )}
                    {it.status === "uploading" && (
                      <div className="absolute inset-0 flex items-center justify-center bg-foreground/40 text-background">
                        <UploadCloud className="h-4 w-4 animate-pulse" />
                      </div>
                    )}
                    {it.status === "error" && (
                      <div className="absolute inset-x-0 bottom-0 bg-destructive/90 px-1 py-0.5 text-center text-[10px] text-destructive-foreground">
                        失败
                      </div>
                    )}
                    <div className="absolute right-1 top-1 z-[2] flex gap-0.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
                      <button
                        type="button"
                        aria-label="预览"
                        onClick={(e) => {
                          e.stopPropagation()
                          setPreviewIdx(idx)
                        }}
                        className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-foreground/80 text-background shadow-md transition-transform hover:bg-foreground"
                      >
                        <ZoomIn className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="编辑"
                        onClick={(e) => {
                          e.stopPropagation()
                          setEditingIdx(idx)
                        }}
                        className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-foreground/80 text-background shadow-md transition-transform hover:bg-foreground"
                      >
                        <Pencil className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="删除"
                        onClick={(e) => {
                          e.stopPropagation()
                          removeAt(idx)
                        }}
                        className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-foreground/80 text-background shadow-md transition-transform hover:bg-destructive"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                )
              })}
              {items.length < maxCount && (
                <button
                  type="button"
                  title="添加图片"
                  aria-label="添加图片"
                  onClick={openSource}
                  className={cn(
                    "flex shrink-0 items-center justify-center rounded-[10px] transition-all",
                    large ? "h-[112px] w-[112px]" : "h-[76px] w-[76px]",
                    banner
                      ? "border border-dashed border-[#D5D0C2] bg-white/40 hover:border-[#C79A4B]"
                      : UPLOAD_EMPTY_BLOCK,
                  )}
                >
                  <Plus className={cn("h-5 w-5", UPLOAD_PLUS)} strokeWidth={1.8} />
                </button>
              )}
            </div>
            {!banner && items.length > 1 && (
              <p className="mt-2 px-0.5 text-[11px] text-muted-foreground">
                {hint ?? "拖动缩略图可调整顺序；提示词里的 @图片编号会自动跟着变"}
              </p>
            )}
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files)
            e.target.value = ""
          }}
        />
      </div>

      {limitGate.dialog}

      {previewIdx !== null && items[previewIdx] && (
        <ImageLightbox
          images={items.map((it) => it.previewUrl)}
          index={previewIdx}
          open
          onClose={() => setPreviewIdx(null)}
        />
      )}

      {editingIdx !== null && items[editingIdx] && (
        <DrawingCanvas
          imageUrl={items[editingIdx].previewUrl}
          title={label ? `编辑 ${label}` : "编辑图片"}
          onCancel={() => setEditingIdx(null)}
          onConfirm={(file) => {
            // 画板导出一般不大；仍走超限门禁
            replaceAt(editingIdx, file)
            setEditingIdx(null)
          }}
        />
      )}

      {items.length > 0 && !banner && onPickLibrary && (
        <button
          type="button"
          onClick={onPickLibrary}
          className="mt-1.5 inline-flex items-center gap-1 px-0.5 text-[11px] text-muted-foreground transition-colors hover:text-[#C08A3E]"
        >
          <FolderOpen className="h-3 w-3" /> {libraryLabel}
        </button>
      )}
      <ImageSourceDialog
        open={sourceOpen}
        onClose={() => setSourceOpen(false)}
        onLocal={chooseLocal}
        onHistory={chooseHistory}
      />
      <AssetPickerDialog
        open={internalHistoryOpen}
        onClose={() => setInternalHistoryOpen(false)}
        onPick={(file) => addFiles([file])}
        title="从历史记录选择"
      />
    </div>
  )
}
