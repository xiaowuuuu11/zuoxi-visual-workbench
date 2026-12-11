import { Fragment, useState } from "react"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import type { UploadStatus } from "@/pages/Workbench/useWorkbench"
import type { AssetCategory } from "@/lib/assetStore"
import { SlotBox } from "@/components/workbench/common/SlotBox"
import { AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader } from "@/components/workbench/common/MultiImageUploader"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"

interface Props {
  p: WorkbenchProps
}

/** 构图等二选一：分段按钮（与外景「要不要文字」同款） */
function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="flex rounded-xl border border-border bg-muted/30 p-1">
      {options.map((opt) => {
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex-1 rounded-lg px-3 py-1.5 text-sm font-normal transition-all",
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-background/70 hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

/** 模特预设：下拉选中后自动填充人物形象图 + 身材比例图 */
const MODEL_PRESETS = [
  {
    value: "dingzhen",
    label: "丁真",
    description: "默认男模",
    person: "/models/dingzhen-person.png",
    figure: "/models/dingzhen-figure.png",
  },
  {
    value: "student",
    label: "初中生",
    description: "少年模特",
    person: "/models/student-person.png",
    figure: "/models/student-figure.png",
  },
  {
    value: "custom",
    label: "自定义",
    description: "手动上传参考图",
    person: "",
    figure: "",
  },
] as const

type ModelPresetValue = typeof MODEL_PRESETS[number]["value"]

export function ParamsForm({ p }: ParamsProps) {
  const {
    tool, slots, multiSlots, scalars, setScalar,
    handleSlotChange, addMultiSlotFiles, setMultiSlotItems,
    setModelPreset, currentModel,
  } = p
  const imageFields = tool.fields.filter((f) => f.type === "image")
  const multiImageFields = tool.fields.filter((f) => f.type === "images")
  const textFields = tool.fields.filter((f) => f.type === "text")
  const compositionField = tool.fields.find((f) => f.type === "switch" && f.key === "fullBody")

  const getSlot = (key: string) => slots[key] as { previewUrl: string | null; status: UploadStatus; fileName?: string | null } | undefined

  const CATEGORY_MAP: Record<string, AssetCategory> = {
    personImage: "person",
    figureImage: "person",
    styleImage: "outfit",
    outfitImage: "outfit",
    hatImage: "accessory",
    shoesImage: "accessory",
    bagImage: "accessory",
    bgImage: "bg",
  }
  const [picker, setPicker] = useState<{ open: boolean; category: AssetCategory | null; target: string | null }>({ open: false, category: null, target: null })

  function renderImageCard(fieldKey: string) {
    const f = imageFields.find((x) => x.key === fieldKey)
    if (!f) return null
    const s = getSlot(fieldKey)
    const previewVal = s?.previewUrl ?? null
    return (
      <SlotBox
        key={fieldKey}
        label={f.label}
        required={Boolean(f.required)}
        value={previewVal}
        onChange={(file) => handleSlotChange(fieldKey, file)}
        onPickLibrary={() => setPicker({ open: true, category: CATEGORY_MAP[fieldKey] || null, target: fieldKey })}
      />
    )
  }

  const onFormDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }
  const onFormDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // 让子组件（已绑定自己的 drop）自己处理；这里只拦没被拦下的
    if (e.defaultPrevented) return
    if (p.handleGlobalDrop) p.handleGlobalDrop(e.dataTransfer.files)
  }

  return (
    <div
      className="space-y-6"
      onDragOver={onFormDragOver}
      onDrop={onFormDrop}
    >
      {/* 模特选择 */}
      <section className="space-y-2">
        <Label className="text-base font-semibold text-foreground">选择模特</Label>
        <Select
          value={currentModel}
          onValueChange={(v: ModelPresetValue) => setModelPreset(v)}
        >
          <SelectTrigger className="h-11 rounded-xl border-border bg-muted/30 text-sm transition-shadow focus:shadow-[var(--focus-ring)]">
            <SelectValue placeholder="选择模特" />
          </SelectTrigger>
          <SelectContent>
            {MODEL_PRESETS.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </section>

      <div className="h-px bg-border/60" />

      {/* 参考图上传 */}
      <section className="space-y-4">
        <Label className="text-base font-semibold text-foreground">参考图上传</Label>
        <div>
          <Label className="mb-2 block text-xs font-medium text-muted-foreground">人物</Label>
          <div className="grid grid-cols-3 gap-3">
            {renderImageCard("personImage")}
            {renderImageCard("figureImage")}
            {renderImageCard("bgImage")}
          </div>
        </div>
        <div>
          <Label className="mb-2 block text-xs font-medium text-muted-foreground">服装</Label>
          <div className="grid grid-cols-2 gap-3">
            {renderImageCard("styleImage")}
            {renderImageCard("outfitImage")}
          </div>
        </div>
        <div>
          <Label className="mb-2 block text-xs font-medium text-muted-foreground">其他搭配</Label>
          <div className="grid grid-cols-3 gap-3">
            {renderImageCard("hatImage")}
            {renderImageCard("shoesImage")}
            {renderImageCard("bagImage")}
          </div>
        </div>
      </section>

      {compositionField && (
        <>
          <div className="h-px bg-border/60" />
          <section className="space-y-2">
            <Label className="text-base font-semibold text-foreground">构图</Label>
            <Segmented
              value={scalars[compositionField.key] === false ? "half" : "full"}
              onChange={(v) => setScalar(compositionField.key, v === "full")}
              options={[
                { value: "full", label: "全身构图" },
                { value: "half", label: "半身构图" },
              ]}
            />
          </section>
        </>
      )}

      {multiImageFields.map((f) => (
        <Fragment key={f.key}>
          <div className="h-px bg-border/60" />
          <section className="space-y-2">
            <Label className="text-base font-semibold text-foreground">{f.label}</Label>
            <MultiImageUploader
              items={multiSlots[f.key] || []}
              maxCount={f.maxCount ?? 10}
              uploading={(multiSlots[f.key] || []).some((i) => i.status === "uploading")}
              onUpload={(files) => addMultiSlotFiles(f.key, files)}
              onChange={(items) => setMultiSlotItems(f.key, items)}
            />
          </section>
        </Fragment>
      ))}

      <>
        <div className="h-px bg-border/60" />
        <section className="space-y-3">
          <Label className="text-base font-semibold text-foreground">画面设置</Label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {tool.scalarControls
              .filter((ctrl) => ctrl.type === "select" && Array.isArray(ctrl.options) && ctrl.options.length > 0)
              .map((ctrl) => (
              <div key={ctrl.name} className="space-y-1.5">
                <Label className="text-sm font-semibold text-foreground">
                  {ctrl.name === "aspectRatio" ? "图片比例" : ctrl.name === "resolution" ? "分辨率" : ctrl.label}
                </Label>
                <Select value={String(scalars[ctrl.name] ?? ctrl.defaultValue)} onValueChange={(v) => setScalar(ctrl.name, v)}>
                  <SelectTrigger className="h-10 rounded-xl border-border bg-muted/30 text-sm transition-shadow focus:shadow-[var(--focus-ring)]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(ctrl.options ?? []).map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>

          {textFields.map((f) => (
            <div key={f.key} className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">{f.label}</Label>
              <Input
                className="h-9 rounded-lg border-border bg-muted/30 transition-shadow focus:shadow-[var(--focus-ring)]"
                placeholder={f.placeholder}
                value={String(scalars[f.key] ?? "")}
                onChange={(e) => setScalar(f.key, e.target.value)}
              />
            </div>
          ))}
        </section>
      </>

      {/* 生成按钮已固定到参数栏底部 StickyParamsPanel.footer */}

      <AssetPickerDialog
        open={picker.open}
        category={picker.category || undefined}
        onClose={() => setPicker({ open: false, category: null, target: null })}
        onPick={(file) => {
          if (picker.target) handleSlotChange(picker.target, file)
          setPicker({ open: false, category: null, target: null })
        }}
      />
    </div>
  )
}

// 重命名 Props（避免未使用告警）
type ParamsProps = Props
