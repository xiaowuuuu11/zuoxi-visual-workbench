import { useRef, useState } from "react"
import { Pencil, Trash2, Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  UPLOAD_EMPTY_BLOCK,
  UPLOAD_DRAG_ACTIVE,
  UPLOAD_PLUS,
  UPLOAD_CAPTION,
  UPLOAD_LINK,
} from "./uploadTheme"
import { type AssetCategory } from "@/lib/assetStore"
import { AssetPickerDialog } from "./DropUploadBox"
import { DrawingCanvas } from "./DrawingCanvas"
import { useImageLimitGate } from "./ImageCompressDialog"

interface ImageUploaderProps {
  label: string
  required?: boolean
  value?: string | null
  onChange: (file: File | null) => void
  accent?: boolean
  disabled?: boolean
  /** 兼容旧调用：分类已不再用于素材库，仅保留字段 */
  libraryCategory?: AssetCategory
  /** 禁用画板编辑入口 */
  disableEdit?: boolean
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
              // 空态统一：白底方块 + 居中蓝色加号；说明文字放到方块外面
              "flex aspect-square w-full cursor-pointer items-center justify-center rounded-xl transition-all",
              UPLOAD_EMPTY_BLOCK,
              dragOver && UPLOAD_DRAG_ACTIVE,
            )}
          >
            <Plus
              className={cn("h-6 w-6 shrink-0 transition-transform", UPLOAD_PLUS, dragOver && "scale-110")}
              strokeWidth={1.8}
            />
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
          <div className="mt-1.5 text-center">
            <div className={UPLOAD_CAPTION}>点击或拖拽上传图片</div>
            <button
              type="button"
              className={cn("mt-0.5 text-[11px] font-medium", UPLOAD_LINK)}
              onClick={(e) => {
                e.stopPropagation()
                setPickerOpen(true)
              }}
            >
              从历史记录导入
            </button>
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
