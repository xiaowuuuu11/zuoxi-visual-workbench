import { useRef, useState, useEffect } from "react"
import { createPortal } from "react-dom"
import { X, ImageOff, Pencil, ImageIcon, Trash2 } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  listUserLibraryAssets,
  isUserLibraryAsset,
  assetObjectUrl,
  type AssetCategory,
  type AssetRecord,
} from "@/lib/assetStore"
import { Button } from "@/components/ui/button"
import { DrawingCanvas } from "./DrawingCanvas"
import { useImageLimitGate } from "./ImageCompressDialog"

interface ImageUploaderProps {
  label: string
  required?: boolean
  value?: string | null
  onChange: (file: File | null) => void
  accent?: boolean
  disabled?: boolean
  /** 从素材库选择时只显示该分类 */
  libraryCategory?: AssetCategory
  /** 禁用画板编辑入口 */
  disableEdit?: boolean
}

// 简单的素材选择弹窗
function AssetPickerDialog({
  open, category, onClose, onPick,
}: {
  open: boolean
  category?: AssetCategory
  onClose: () => void
  onPick: (file: File) => void
}) {
  const [items, setItems] = useState<AssetRecord[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    // 只展示用户素材库，绝不混入历史成片 / 任务参考图
    listUserLibraryAssets().then((list) => {
      let filtered = list
      if (category) {
        const byCat = list.filter((a) => {
          if (a.category === category) return true
          if (!a.category && category === "person") return true
          return false
        })
        filtered = byCat.length > 0 ? byCat : list.filter(isUserLibraryAsset)
      }
      setItems(filtered.sort((a, b) => b.createdAt - a.createdAt))
    })
  }, [open, category])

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
      onClose()
    })()
  }

  const node = (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-foreground/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <h3 className="text-base font-semibold text-foreground">从素材库选择</h3>
          <button onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {items.length === 0 ? (
            <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 text-muted-foreground">
              <ImageOff className="h-12 w-12 opacity-40" />
              <p className="text-sm">素材库是空的</p>
              <p className="text-xs">去左侧栏「素材库」上传一些素材后再使用</p>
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
                      <div className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1 py-0.5 text-[10px] text-white">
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
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button disabled={!selectedId} onClick={confirm}>使用</Button>
        </div>
      </div>
    </div>
  )
  return createPortal(node, document.body)
}

export function ImageUploader({
  label, required, value, onChange, accent, disabled, libraryCategory, disableEdit,
}: ImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const limitGate = useImageLimitGate()

  const acceptFile = (f: File | null) => {
    if (!f) {
      onChange(null)
      return
    }
    if (f.type && !f.type.startsWith("image/")) return
    void (async () => {
      const prepared = await limitGate.prepare([f])
      if (!prepared || !prepared[0]) return
      onChange(prepared[0])
    })()
  }

  // 与 DropUploadBox / SlotBox 统一：外层柔和底 + 内层 1:1
  const shellClass =
    "w-full rounded-2xl bg-muted/30 p-2.5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] sm:p-3"

  return (
    <div className={cn("flex flex-col gap-1.5", disabled && "opacity-50 pointer-events-none")}>
      {limitGate.dialog}
      {label && (
        <span className={cn(
          "text-xs font-medium leading-tight truncate",
          accent && !disabled ? "text-foreground" : "text-muted-foreground",
        )}>
          {label}
          {required && !disabled && <span className="ml-0.5 text-destructive">*</span>}
        </span>
      )}

      {disabled ? (
        <div className={shellClass}>
          <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-dashed border-border/40 bg-muted/20 p-2 text-center">
            <span className="text-xs text-muted-foreground/70 leading-tight">已关闭</span>
          </div>
        </div>
      ) : value ? (
        <div className={shellClass}>
          <div className="group relative aspect-square w-full overflow-hidden rounded-xl border border-border bg-card">
            <img
              src={value}
              alt={label}
              title="点击重新上传"
              className="absolute inset-0 h-full w-full cursor-pointer object-contain p-1"
              onClick={() => inputRef.current?.click()}
              onError={(e) => {
                ;(e.target as HTMLImageElement).style.display = "none"
                onChange(null)
              }}
            />
            <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
              {!disableEdit && (
                <button
                  type="button"
                  aria-label="编辑"
                  title="画板编辑"
                  className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow hover:bg-background"
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                aria-label="删除"
                title="删除"
                className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-destructive shadow hover:bg-destructive hover:text-destructive-foreground"
                onClick={() => onChange(null)}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-foreground/70 to-transparent p-2.5 text-center">
              <span className="block truncate text-center text-xs text-background sm:text-sm">
                {label || "已上传"}
              </span>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                acceptFile(f)
                e.target.value = ""
              }}
            />
          </div>
        </div>
      ) : (
        <div className={shellClass}>
          <div
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") inputRef.current?.click()
            }}
            onDragOver={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setDragOver(true)
            }}
            onDragLeave={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setDragOver(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setDragOver(false)
              const f = e.dataTransfer.files?.[0]
              if (f) acceptFile(f)
            }}
            className={cn(
              "flex aspect-square w-full cursor-pointer flex-col items-stretch justify-center gap-2 rounded-xl border border-dashed px-3 transition-all",
              dragOver
                ? "border-primary bg-primary/5"
                : "border-border/50 bg-card/40 hover:border-primary/40 hover:bg-primary/[0.03]",
            )}
            style={{ textAlign: "center" }}
          >
            <div className="mx-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground/80 sm:h-12 sm:w-12">
              <ImageIcon className="h-5 w-5 sm:h-6 sm:w-6" strokeWidth={1.6} />
            </div>
            <div className="text-center text-xs font-normal text-foreground">点击或拖拽上传图片</div>
            <button
              type="button"
              className="mt-0.5 text-center text-xs font-medium text-primary hover:underline"
              onClick={(e) => {
                e.stopPropagation()
                setPickerOpen(true)
              }}
            >
              或从素材库导入
            </button>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                acceptFile(f)
                e.target.value = ""
              }}
            />
          </div>
        </div>
      )}

      <AssetPickerDialog
        open={pickerOpen}
        category={libraryCategory}
        onClose={() => setPickerOpen(false)}
        onPick={(f) => acceptFile(f)}
      />
      {editing && value && (
        <DrawingCanvas
          imageUrl={value}
          title={label ? `编辑 ${label}` : "编辑图片"}
          onCancel={() => setEditing(false)}
          onConfirm={(file) => {
            acceptFile(file)
            setEditing(false)
          }}
        />
      )}
    </div>
  )
}
