import { useRef, useState } from "react"
import { ImagePlus, ZoomIn, Pencil, Trash2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { DrawingCanvas } from "./DrawingCanvas"
import { ImageLightbox } from "./ImageLightbox"
import { useImageLimitGate } from "./ImageCompressDialog"
import { UPLOAD_EMPTY_BLOCK, UPLOAD_DRAG_ACTIVE, UPLOAD_ICON, UPLOAD_HINT, UPLOAD_LINK, UPLOAD_TITLE } from "./uploadTheme"

/**
 * 网格用单图上传槽 — 视觉与 DropUploadBox 统一：
 * 外层柔和底 + 内层 1:1 虚线/预览，图自适应完整显示。
 */
export function SlotBox({
  label,
  required,
  value,
  onChange,
  onPickLibrary,
  libraryLabel = "或从素材库导入",
  hint,
}: {
  label: string
  required?: boolean
  value: string | null
  onChange: (f: File | null) => void
  onPickLibrary?: () => void
  libraryLabel?: string
  hint?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [lightbox, setLightbox] = useState(false)
  const [editing, setEditing] = useState(false)
  const [dragOver, setDragOver] = useState(false)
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

  const shellClass =
    "w-full rounded-2xl bg-muted/30 p-2.5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] sm:p-3"

  if (value) {
    return (
      <>
        {limitGate.dialog}
        <div className={shellClass}>
          <div className="group relative aspect-square w-full overflow-hidden rounded-xl border border-border bg-card">
            <img
              src={value}
              alt={label}
              title="点击重新上传"
              className="absolute inset-0 h-full w-full cursor-pointer object-contain p-1"
              onClick={() => inputRef.current?.click()}
              // 预览加载失败（缺文件/HTML 回退）时直接清掉，回到空上传格，不显示破图图标
              onError={() => onChange(null)}
            />
            <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
              <button
                type="button"
                onClick={() => setLightbox(true)}
                title="预览大图"
                className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow hover:bg-background"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setEditing(true)}
                title="画板编辑"
                className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow hover:bg-background"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onChange(null)}
                title="删除"
                className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-destructive shadow hover:bg-destructive hover:text-destructive-foreground"
              >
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
          {lightbox && (
            <ImageLightbox images={[value]} index={0} open onClose={() => setLightbox(false)} />
          )}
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
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") inputRef.current?.click()
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            onFile(e.dataTransfer.files?.[0] || null)
          }}
          className={cn(
            "flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl px-2 transition-all sm:px-3",
            UPLOAD_EMPTY_BLOCK,
            dragOver && UPLOAD_DRAG_ACTIVE,
          )}
          style={{ textAlign: "center" }}
        >
          <ImagePlus className={cn("mb-1 h-7 w-7 shrink-0", UPLOAD_ICON)} strokeWidth={1.4} />
          <div className={cn("px-1 text-center text-[13px] font-medium", UPLOAD_TITLE)}>
            {required && <span className="text-destructive">*</span>}
            {required ? " " : null}
            {label}
          </div>
          {hint ? (
            <div className="px-1 text-center text-[11px] leading-snug text-muted-foreground">
              {hint}
            </div>
          ) : (
            <div className={cn("text-center text-[11px]", UPLOAD_HINT)}>点击或拖拽上传</div>
          )}
          {onPickLibrary && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onPickLibrary()
              }}
              className={cn("mt-0.5 text-center text-xs font-medium", UPLOAD_LINK)}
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
