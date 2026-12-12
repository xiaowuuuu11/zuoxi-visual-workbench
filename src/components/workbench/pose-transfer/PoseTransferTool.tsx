import { useRef, useState } from "react"
import { ImageIcon, ZoomIn, Pencil, Trash2 } from "lucide-react"
import { DrawingCanvas } from "@/components/workbench/common/DrawingCanvas"
import { ImageLightbox } from "@/components/workbench/common/ImageLightbox"
import { AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { Label } from "@/components/ui/label"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import type { AssetCategory } from "@/lib/assetStore"
import { cn } from "@/lib/utils"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"


interface Props {
  p: WorkbenchProps
}

/** 单图虚线上传框（人物图用） */
function DropUploadBox({
  label, hint, value, onChange, onPickLibrary, libraryLabel = "或从素材库导入",
}: {
  label: string
  hint?: string
  value: string | null
  onChange: (f: File | null) => void
  onPickLibrary?: () => void
  libraryLabel?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [lightbox, setLightbox] = useState(false)
  const [editing, setEditing] = useState(false)

  const onFile = (f: File | null) => {
    if (!f) return
    if (!f.type.startsWith("image/")) return
    onChange(f)
  }

  // 默认铺满父级；单独一行时由外层 half-width 容器收窄
  const shellClass =
    "w-full rounded-2xl bg-muted/30 p-2.5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] sm:p-3"

  if (value) {
    return (
      <div className={shellClass}>
        <div className="group relative aspect-square w-full overflow-hidden rounded-xl border border-border bg-card">
          <img
            src={value}
            alt={label}
            className="absolute inset-0 h-full w-full object-contain p-1"
          />
          {/* 右上角三个操作按钮 */}
          <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
            <button type="button" onClick={() => setLightbox(true)} title="预览大图"
              className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow hover:bg-background">
              <ZoomIn className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => setEditing(true)} title="画板编辑"
              className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow hover:bg-background">
              <Pencil className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => onChange(null)} title="删除"
              className="flex h-8 w-8 items-center justify-center rounded-md bg-background/90 text-destructive shadow hover:bg-destructive hover:text-destructive-foreground">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-foreground/70 to-transparent p-2.5 text-center">
            <span className="block truncate text-center text-xs text-background sm:text-sm">{label}</span>
          </div>
        </div>
        {lightbox && <ImageLightbox images={[value]} index={0} open onClose={() => setLightbox(false)} />}
        {editing && (
          <DrawingCanvas
            imageUrl={value}
            title={`编辑${label}`}
            onCancel={() => setEditing(false)}
            onConfirm={(blob) => {
              const file = new File([blob], `edited-${Date.now()}.png`, { type: "image/png" })
              onChange(file)
              setEditing(false)
            }}
          />
        )}
      </div>
    )
  }

  return (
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
        )}
        style={{ textAlign: "center" }}
      >
        <div className="mx-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground/80 sm:h-12 sm:w-12">
          <ImageIcon className="h-5 w-5 sm:h-6 sm:w-6" strokeWidth={1.6} />
        </div>
        <div className="text-center text-xs font-normal text-foreground">点击或拖拽上传图片</div>
        {hint && (
          <div className="px-1 text-center text-[11px] leading-snug text-muted-foreground sm:text-xs">
            {hint}
          </div>
        )}
        {onPickLibrary && (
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
  )
}

/** 批量图片虚线上传框（姿势图用）：每张都是和人物图同尺寸的大图预览，"+"方块在右侧 */
function MultiDropUploadBox({
  hint, items, onAdd, onRemove, onReplace, onPickLibrary,
}: {
  hint?: string
  items: { id: string; previewUrl: string; file?: File | null }[]
  onAdd: (files: File[]) => void
  onRemove: (id: string) => void
  onReplace?: (id: string, file: File) => void
  onPickLibrary?: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const [editingItem, setEditingItem] = useState<{ id: string; url: string } | null>(null)
  const handleFiles = (fs: FileList | null) => {
    if (!fs || fs.length === 0) return
    onAdd(Array.from(fs).filter((f) => f.type.startsWith("image/")))
  }
  return (
    <div
      className={cn(
        "rounded-2xl bg-muted/30 p-2.5 shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] sm:p-3",
        // 还没图时只有一个添加格：收成半宽，不占满整行
        items.length === 0 && "w-full sm:w-[calc(50%-0.5rem)]",
      )}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files) }}
    >
      <div className={cn("grid gap-3", items.length === 0 ? "grid-cols-1" : "grid-cols-2")}>
        {items.map((it) => (
          <div key={it.id} className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-card hover-lift">
            <img
              src={it.previewUrl}
              alt=""
              className="absolute inset-0 h-full w-full object-contain p-1"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-foreground/70 to-transparent p-2.5 text-center">
              <span className="block truncate text-center text-xs text-background sm:text-sm">姿势参考图</span>
            </div>
            <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
              <button type="button" onClick={() => setLightboxUrl(it.previewUrl)} title="预览大图"
                className="flex h-7 w-7 items-center justify-center rounded-md bg-background/90 text-foreground hover:bg-background">
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => setEditingItem({ id: it.id, url: it.previewUrl })} title="画板编辑"
                className="flex h-7 w-7 items-center justify-center rounded-md bg-background/90 text-foreground hover:bg-background">
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => onRemove(it.id)} title="删除"
                className="flex h-7 w-7 items-center justify-center rounded-md bg-background/90 text-destructive hover:bg-destructive hover:text-destructive-foreground">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
        {/* "+" 添加方块：与预览同为 1:1 */}
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className={cn(
            "flex aspect-square w-full cursor-pointer flex-col items-stretch justify-center gap-2 rounded-xl border border-dashed px-3 transition-all",
            dragOver ? "border-primary bg-primary/5" : "border-border/50 bg-card/40 hover:border-primary/40 hover:bg-primary/[0.03]",
          )}
          style={{ textAlign: "center" }}
        >
          <div className="mx-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted/60 text-muted-foreground/80 sm:h-12 sm:w-12">
            <ImageIcon className="h-5 w-5 sm:h-6 sm:w-6" strokeWidth={1.6} />
          </div>
          <div className="text-center text-xs font-normal text-foreground">
            {items.length === 0 ? "点击或拖拽上传姿势图" : "继续添加"}
          </div>
          {items.length === 0 && hint && (
            <div className="px-1 text-center text-[11px] leading-snug text-muted-foreground sm:text-xs">
              {hint}
            </div>
          )}
          {items.length === 0 && onPickLibrary && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onPickLibrary() }}
              className="mt-0.5 text-center text-xs font-medium text-primary hover:underline"
            >或从素材库导入</button>
          )}
        </button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => { handleFiles(e.target.files); e.target.value = "" }}
      />
      {lightboxUrl && <ImageLightbox images={[lightboxUrl]} index={0} open onClose={() => setLightboxUrl(null)} />}
      {editingItem && (
        <DrawingCanvas
          imageUrl={editingItem.url}
          title="编辑姿势图"
          onCancel={() => setEditingItem(null)}
          onConfirm={(blob) => {
            const file = new File([blob], `edited-${Date.now()}.png`, { type: "image/png" })
            onReplace?.(editingItem.id, file)
            setEditingItem(null)
          }}
        />
      )}
    </div>
  )
}

export function PoseTransferTool({ p }: Props) {
  const { slots, multiSlots, setMultiSlotItems, scalars, setScalar, handleSlotChange } = p
  const getSlot = (key: string) => slots[key] as { previewUrl: string | null; status: string; fileName?: string | null; file?: File | null } | undefined

  const [picker, setPicker] = useState<{ open: boolean; kind: "asset" | "generated"; category: AssetCategory | null; target: "person" | null }>({ open: false, kind: "asset", category: null, target: null })

  const goToHistory = () => window.dispatchEvent(new CustomEvent('switch-tool', { detail: { tool: 'history', filter: 'pose-transfer' } }))

  const onPickPersonFile = (f: File | null) => {
    handleSlotChange("personImage", f)
  }
  // 姿势：多图批量，直接塞到 multiSlots.poseImages
  const poseItems = multiSlots.poseImages || []
  const onPickPoseFiles = (files: File[]) => {
    if (!files.length) return
    const items = files.map((f, i) => ({
      id: `pose-${Date.now()}-${i}`,
      previewUrl: URL.createObjectURL(f),
      file: f,
      status: "done" as const,
    }))
    setMultiSlotItems("poseImages", [...poseItems, ...items])
  }
  const removePoseItem = (id: string) => {
    setMultiSlotItems("poseImages", poseItems.filter((x) => x.id !== id))
  }
  const replacePoseItem = (id: string, file: File) => {
    setMultiSlotItems("poseImages", poseItems.map((x) =>
      x.id === id ? { ...x, previewUrl: URL.createObjectURL(file), file, status: "done" as const } : x,
    ))
  }

  const person = getSlot("personImage")

  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="pose-transfer"
          allowMultiRunning={(p.effectiveRuntimeMode || p.runtimeMode) === "cloud"}
          runningTaskIds={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? (p.cloudRunningTaskIds || [])
              : undefined
          }
          runningTaskId={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? null
              : undefined
          }
          onDeleteTask={(id) => p.deleteHistoryItem?.(id)}
          onViewAll={goToHistory}
        />
      </div>

      <div className="min-w-0 flex-1">
        <StickyParamsPanel
          header={<ToolParamsHeader toolKey="pose-transfer" title="姿势迁移" className="mb-0" />}
          footer={<GenerateBar p={p} compact label="立即生成" />}
        >
          <div className="space-y-5">
            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">模型</Label>
              <Select value={String(scalars.modelVariant ?? "1")} onValueChange={(v) => setScalar("modelVariant", v)}>
                <SelectTrigger className="h-11 rounded-xl border-border bg-muted/20 text-sm">
                  <SelectValue placeholder="选择模型" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">模型一</SelectItem>
                  <SelectItem value="2">模型二</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">
                <span className="text-destructive">*</span> 模特图
              </Label>
              <div className="w-full sm:w-[calc(50%-0.5rem)]">
                <DropUploadBox
                  label="模特图"
                  hint="上传人物形象"
                  value={person?.previewUrl ?? null}
                  onChange={onPickPersonFile}
                  onPickLibrary={() => setPicker({ open: true, kind: "generated", category: null, target: "person" })}
                  libraryLabel="历史记录"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">
                <span className="text-destructive">*</span> 姿势图
              </Label>
              <MultiDropUploadBox
                hint="可一次选多张，逐张生成"
                items={poseItems.map((i) => ({ id: i.id, previewUrl: i.previewUrl || "", file: i.file as File | null }))}
                onAdd={onPickPoseFiles}
                onRemove={removePoseItem}
                onReplace={replacePoseItem}
                onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "pose", target: "person" })}
              />
            </div>

            </div>
        </StickyParamsPanel>
      </div>

      <div className="flex min-h-0 min-w-0 flex-[2] flex-col">
        <div className="min-h-0 flex-1 overflow-hidden rounded-2xl bg-card p-5 shadow-md">
          <ResultPanel p={p} />
        </div>
      </div>

      <AssetPickerDialog
        open={picker.open}
        kind={picker.kind}
        category={picker.category || undefined}
        onClose={() => setPicker({ open: false, kind: "asset", category: null, target: null })}
        onPick={(file) => {
          if (picker.target === "person") onPickPersonFile(file)
          setPicker({ open: false, kind: "asset", category: null, target: null })
        }}
      />
    </div>
  )
}
