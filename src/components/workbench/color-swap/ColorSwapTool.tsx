import { useState } from "react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"

interface Props {
  p: WorkbenchProps
}

type PickTarget = "garment" | "colorRef"

export function ColorSwapTool({ p }: Props) {
  const { slots, scalars, setScalar, handleSlotChange } = p
  const getSlot = (key: string) =>
    slots[key] as { previewUrl: string | null; status: string; fileName?: string | null; file?: File | null } | undefined

  const [picker, setPicker] = useState<{
    open: boolean
    category: AssetCategory | null
    target: PickTarget | null
  }>({ open: false, category: null, target: null })

  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "color-swap" } }))

  const garment = getSlot("garmentImage")
  const colorRef = getSlot("colorRefImage")
  const canSubmit = Boolean(garment?.previewUrl && colorRef?.previewUrl)

  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="color-swap"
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
          header={<ToolParamsHeader toolKey="color-swap" title="一键换色" className="mb-0" />}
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
                <span className="text-destructive">*</span> 待换色款式
              </Label>
              <div className="w-full sm:w-[calc(50%-0.5rem)]">
                <DropUploadBox
                  label="款式图"
                  value={garment?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("garmentImage", f)}
                  onPickLibrary={() => setPicker({ open: true, category: "outfit", target: "garment" })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">
                <span className="text-destructive">*</span> 参考色
              </Label>
              <div className="w-full sm:w-[calc(50%-0.5rem)]">
                <DropUploadBox
                  label="参考色"
                  value={colorRef?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("colorRefImage", f)}
                  onPickLibrary={() => setPicker({ open: true, category: "outfit", target: "colorRef" })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-semibold text-foreground">补充说明（可选）</Label>
              <Textarea
                value={String(scalars.prompt ?? "")}
                onChange={(e) => setScalar("prompt", e.target.value)}
                placeholder="材质、光泽、保留印花等"
                className="min-h-[88px] resize-none rounded-xl border-border bg-muted/30 text-sm"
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
        category={picker.category || undefined}
        onClose={() => setPicker({ open: false, category: null, target: null })}
        onPick={(file) => {
          if (picker.target === "garment") {
            handleSlotChange("garmentImage", file)
          } else if (picker.target === "colorRef") {
            handleSlotChange("colorRefImage", file)
          }
          setPicker({ open: false, category: null, target: null })
        }}
      />
    </div>
  )
}
