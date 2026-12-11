import { useMemo, useState } from "react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import {
  MultiImageUploader,
  type SlotItem,
} from "@/components/workbench/common/MultiImageUploader"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"

interface Props {
  p: WorkbenchProps
}

type PickTarget = "person" | "ratio" | "outfit"

export function PersonThreeViewTool({ p }: Props) {
  const {
    slots,
    scalars,
    setScalar,
    handleSlotChange,
    multiSlots,
    setMultiSlotItems,
    addMultiSlotFiles,
  } = p

  const getSlot = (key: string) =>
    slots[key] as
      | { previewUrl: string | null; status: string; fileName?: string | null; file?: File | null }
      | undefined

  const [picker, setPicker] = useState<{
    open: boolean
    category: AssetCategory | null
    target: PickTarget | null
  }>({ open: false, category: null, target: null })

  const goToHistory = () =>
    window.dispatchEvent(
      new CustomEvent("switch-tool", { detail: { tool: "history", filter: "person-three-view" } }),
    )

  const person = getSlot("personImage")
  const ratio = getSlot("ratioImage")
  const outfitItems = useMemo(() => {
    const raw = (multiSlots?.outfitImages || []) as SlotItem[]
    return Array.isArray(raw) ? raw : []
  }, [multiSlots])
  const isCloud = (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"

  const canSubmit = Boolean(person?.previewUrl)

  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="person-three-view"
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
          header={<ToolParamsHeader toolKey="person-three-view" title="人物三视图" className="mb-0" />}
          footer={
            <GenerateBar
              p={p}
              compact
              label="立即生成"
              disabled={!canSubmit}
            />
          }
        >
          <div className="space-y-5">
            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">
                <span className="text-destructive">*</span> 人物形象
              </Label>
              <div className="w-full sm:w-[calc(50%-0.5rem)]">
                <DropUploadBox
                  label="人物形象"
                  value={person?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("personImage", f)}
                  onPickLibrary={() =>
                    setPicker({ open: true, category: "person", target: "person" })
                  }
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">
                比例图
                <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  可选
                </span>
              </Label>
              <div className="w-full sm:w-[calc(50%-0.5rem)]">
                <DropUploadBox
                  label="比例参考"
                  value={ratio?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("ratioImage", f)}
                  onPickLibrary={() =>
                    setPicker({ open: true, category: "person", target: "ratio" })
                  }
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">
                服装图
                <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  可选 · 最多 3 张
                </span>
              </Label>
              <MultiImageUploader
                label=""
                items={outfitItems}
                maxCount={3}
                onChange={(items) => setMultiSlotItems("outfitImages", items)}
                onUpload={(files) => {
                  void addMultiSlotFiles("outfitImages", files)
                }}
                onClearAll={() => setMultiSlotItems("outfitImages", [])}
                onPickLibrary={() =>
                  setPicker({ open: true, category: "outfit", target: "outfit" })
                }
              />
            </div>

            {!isCloud ? (
              <div className="space-y-2">
                <Label className="text-sm font-semibold text-foreground">补充说明（可选）</Label>
                <Textarea
                  value={String(scalars.prompt ?? "")}
                  onChange={(e) => setScalar("prompt", e.target.value)}
                  placeholder="气质、发型、配饰等"
                  className="min-h-[88px] resize-none rounded-xl border-border bg-muted/30 text-sm"
                />
              </div>
            ) : null}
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
        category={picker.category || undefined}
        onClose={() => setPicker({ open: false, category: null, target: null })}
        onPick={(file) => {
          if (picker.target === "person") {
            handleSlotChange("personImage", file)
          } else if (picker.target === "ratio") {
            handleSlotChange("ratioImage", file)
          } else if (picker.target === "outfit") {
            void addMultiSlotFiles("outfitImages", [file])
          }
          setPicker({ open: false, category: null, target: null })
        }}
      />
    </div>
  )
}
