import { useState } from "react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"

interface Props {
  p: WorkbenchProps
}

export function FaceSwapTool({ p }: Props) {
  const {
    slots,
    multiSlots,
    scalars,
    setScalar,
    handleSlotChange,
    addMultiSlotFiles,
    setMultiSlotItems,
      } = p
  const getSlot = (key: string) =>
    slots[key] as { previewUrl: string | null; status: string; fileName?: string | null; file?: File | null } | undefined

  const [picker, setPicker] = useState<{
    open: boolean
    category: AssetCategory | null
    target: "poseBg" | "person" | "personAngle1" | "personAngle2" | "personAngle3" | null
  }>({ open: false, category: null, target: null })

  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "face-swap" } }))

  const poseBgItems: SlotItem[] = multiSlots.poseBgImages || []
  const person = getSlot("personImage")
  const personAngle1 = getSlot("personAngleImage1")
  const personAngle2 = getSlot("personAngleImage2")
  const personAngle3 = getSlot("personAngleImage3")

  const onPoseBgChange = (items: SlotItem[]) => setMultiSlotItems("poseBgImages", items)
  const onPoseBgUpload = (files: File[]) => {
    void addMultiSlotFiles("poseBgImages", files)
  }

  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="face-swap"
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
          header={<ToolParamsHeader toolKey="face-swap" title="AI 换脸" className="mb-0" />}
          footer={
            <GenerateBar
              p={p}
              compact
              label={poseBgItems.length > 0 ? `立即生成（${poseBgItems.length} 张）` : "立即生成"}
              disabled={poseBgItems.length === 0 || !person?.previewUrl}
            />
          }
        >
          <div className="space-y-5">
            <div className="space-y-2">
              <Label className="text-base font-semibold text-foreground">
                <span className="text-destructive">*</span> 待换脸图片
              </Label>
              <MultiImageUploader
                label=""
                items={poseBgItems}
                maxCount={30}
                onChange={onPoseBgChange}
                onUpload={onPoseBgUpload}
                onClearAll={() => onPoseBgChange([])}
                onPickLibrary={() => setPicker({ open: true, category: "pose", target: "poseBg" })}
              />
            </div>

            <div className="space-y-3">
              <div className="space-y-2">
                <Label className="text-base font-semibold text-foreground">
                  <span className="text-destructive">*</span> 人物形象
                </Label>
                <div className="w-full sm:w-[calc(50%-0.5rem)]">
                  <DropUploadBox
                    label="人物形象"
                    value={person?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personImage", f)}
                    onPickLibrary={() => setPicker({ open: true, category: "person", target: "person" })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-semibold text-foreground">
                  其他角度
                  <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    可选
                  </span>
                </Label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <DropUploadBox
                    label="角度 1"
                    value={personAngle1?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personAngleImage1", f)}
                    onPickLibrary={() => setPicker({ open: true, category: "person", target: "personAngle1" })}
                    height={150}
                  />
                  <DropUploadBox
                    label="角度 2"
                    value={personAngle2?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personAngleImage2", f)}
                    onPickLibrary={() => setPicker({ open: true, category: "person", target: "personAngle2" })}
                    height={150}
                  />
                  <DropUploadBox
                    label="角度 3"
                    value={personAngle3?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personAngleImage3", f)}
                    onPickLibrary={() => setPicker({ open: true, category: "person", target: "personAngle3" })}
                    height={150}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-semibold text-foreground">补充说明（可选）</Label>
              <Textarea
                value={String(scalars.prompt ?? "")}
                onChange={(e) => setScalar("prompt", e.target.value)}
                placeholder="额外画面要求"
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
          if (picker.target === "poseBg") {
            void addMultiSlotFiles("poseBgImages", [file])
          } else if (picker.target === "person") {
            handleSlotChange("personImage", file)
          } else if (picker.target === "personAngle1") {
            handleSlotChange("personAngleImage1", file)
          } else if (picker.target === "personAngle2") {
            handleSlotChange("personAngleImage2", file)
          } else if (picker.target === "personAngle3") {
            handleSlotChange("personAngleImage3", file)
          }
          setPicker({ open: false, category: null, target: null })
        }}
      />
    </div>
  )
}
