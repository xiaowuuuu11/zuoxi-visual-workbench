import { useCallback, useEffect, useState } from "react"
import { Layers, Shirt } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { PageModeSection } from "@/components/workbench/common/PageModeSwitcher"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"

interface Props {
  p: WorkbenchProps
}

type PickTarget = "top" | "bottom" | "detail" | "topDetail" | "bottomDetail" | "person"

const SLOT_BY_TARGET: Record<Exclude<PickTarget, "person">, string> = {
  top: "topImage",
  bottom: "bottomImage",
  detail: "detailImage",
  topDetail: "topDetailImage",
  bottomDetail: "bottomDetailImage",
}

export function OutfitChangeTool({ p }: Props) {
  const { slots, multiSlots, scalars, setScalar, handleSlotChange, addMultiSlotFiles, setMultiSlotItems } = p
  const getSlot = (key: string) =>
    slots[key] as { previewUrl: string | null; status: string; fileName?: string | null; file?: File | null } | undefined

  const [picker, setPicker] = useState<{
    open: boolean
    kind: "asset" | "generated"
    category: AssetCategory | null
    target: PickTarget | null
  }>({ open: false, kind: "asset", category: null, target: null })

  // 三种换装对应三个独立工作流：multi / top / bottom
  type OutfitMethod = "top" | "bottom" | "multi"
  const outfitMode = String(scalars.outfitMode ?? "single") === "multi" ? "multi" : "single"
  const singlePart = String(scalars.singlePart ?? "top") === "bottom" ? "bottom" : "top"
  const method: OutfitMethod =
    outfitMode === "multi" ? "multi" : singlePart === "bottom" ? "bottom" : "top"

  useEffect(() => {
    if (!scalars.outfitMode) setScalar("outfitMode", "single")
    if (!scalars.singlePart) setScalar("singlePart", "top")
    if (!scalars.outfitResolution) setScalar("outfitResolution", "2k")
    if (!scalars.outfitAspectRatio) setScalar("outfitAspectRatio", "3:4")
  }, [scalars.outfitMode, scalars.singlePart, scalars.outfitResolution, scalars.outfitAspectRatio, setScalar])

  // 同步 modelVariant = 当前换装方式（提交时按此选工作流）
  useEffect(() => {
    if (String(scalars.modelVariant ?? "") !== method) {
      setScalar("modelVariant", method)
    }
  }, [method, scalars.modelVariant, setScalar])

  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "outfit-change" } }))

  // 最近任务按换装方式隔离（参照外景 free/fixed）：单件上装 / 单件下装 / 多件互不串台；
  // 无标记旧任务按 single+top 兜底
  const outfitRecentMatch = useCallback(
    (item: {
      scalars?: Record<string, string | boolean>
      paramsSnapshot?: { scalars?: Record<string, string | boolean> } | null
    }) => {
      const s = item.scalars || item.paramsSnapshot?.scalars || {}
      const variant = String(s.modelVariant || "").toLowerCase()
      const taskMethod =
        variant === "multi" || variant === "top" || variant === "bottom"
          ? variant
          : String(s.outfitMode || "single") === "multi"
            ? "multi"
            : String(s.singlePart || "top") === "bottom"
              ? "bottom"
              : "top"
      return taskMethod === method
    },
    [method],
  )

  const onPickFile = (target: Exclude<PickTarget, "person">, f: File | null) => {
    handleSlotChange(SLOT_BY_TARGET[target], f)
  }

  const personItems: SlotItem[] = multiSlots.personImages || []
  const onPersonChange = (items: SlotItem[]) => setMultiSlotItems("personImages", items)
  const onPersonUpload = (files: File[]) => {
    void addMultiSlotFiles("personImages", files)
  }

  const setMethod = (next: OutfitMethod) => {
    if (next === "multi") {
      setScalar("outfitMode", "multi")
      // 单件细节槽与多件双细节槽分开，切多件时清掉单件细节避免串图
      handleSlotChange("detailImage", null)
      return
    }
    setScalar("outfitMode", "single")
    setScalar("singlePart", next)
    // 单件只保留当前部位；多件双细节槽清掉，避免误传
    handleSlotChange("topDetailImage", null)
    handleSlotChange("bottomDetailImage", null)
    if (next === "top") handleSlotChange("bottomImage", null)
    else handleSlotChange("topImage", null)
  }

  const topSlot = getSlot("topImage")
  const bottom = getSlot("bottomImage")
  const detailSlot = getSlot("detailImage")
  const topDetailSlot = getSlot("topDetailImage")
  const bottomDetailSlot = getSlot("bottomDetailImage")

  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="outfit-change"
          filterMatch={outfitRecentMatch}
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
          header={<ToolParamsHeader toolKey="outfit-change" title="AI 换装" className="mb-0" />}
          footer={
            <GenerateBar
              p={p}
              compact
              label={personItems.length > 0 ? `立即生成（${personItems.length} 张）` : "立即生成"}
              disabled={personItems.length === 0}
            />
          }
        >
          <div className="space-y-5">
            <PageModeSection
              title="换装方式"
              value={method}
              onChange={setMethod}
              columns={3}
              options={[
                { value: "top", label: "单件上装", labelParts: ["单件", "上装"], Icon: Shirt },
                { value: "bottom", label: "单件下装", labelParts: ["单件", "下装"], Icon: Shirt },
                { value: "multi", label: "多件换装", labelParts: ["多件", "换装"], Icon: Layers },
              ]}
            />

            <div className="space-y-5 border-t border-border/50 pt-5">
            {method === "multi" ? (
              <div className="space-y-4">
                <Label className="text-base font-normal text-foreground">
                  <span className="text-destructive">*</span> 服装参考
                </Label>
                <div className="space-y-2">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <div className="text-sm font-medium text-foreground">
                        <span className="text-destructive">*</span> 上衣
                      </div>
                      <DropUploadBox
                        label="上衣"
                        hint="上传上衣参考图"
                        value={topSlot?.previewUrl ?? null}
                        onChange={(f) => onPickFile("top", f)}
                        onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "top" })}
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="text-sm font-medium text-foreground">上装细节图（可选）</div>
                      <DropUploadBox
                        label="上装细节"
                        hint="领口、印花、面料等特写"
                        value={topDetailSlot?.previewUrl ?? null}
                        onChange={(f) => onPickFile("topDetail", f)}
                        onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "topDetail" })}
                      />
                    </div>
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <div className="text-sm font-medium text-foreground">
                        <span className="text-destructive">*</span> 下装
                      </div>
                      <DropUploadBox
                        label="下装"
                        hint="上传下装参考图"
                        value={bottom?.previewUrl ?? null}
                        onChange={(f) => onPickFile("bottom", f)}
                        onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "bottom" })}
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="text-sm font-medium text-foreground">下装细节图（可选）</div>
                      <DropUploadBox
                        label="下装细节"
                        hint="裤脚、印花、面料等特写"
                        value={bottomDetailSlot?.previewUrl ?? null}
                        onChange={(f) => onPickFile("bottomDetail", f)}
                        onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "bottomDetail" })}
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : singlePart === "top" ? (
              <div className="space-y-2">
                <Label className="text-base font-normal text-foreground">服装参考</Label>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-foreground">
                      <span className="text-destructive">*</span> 上衣
                    </div>
                    <DropUploadBox
                      label="上衣"
                      hint="上传上衣参考图"
                      value={topSlot?.previewUrl ?? null}
                      onChange={(f) => onPickFile("top", f)}
                      onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "top" })}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-foreground">补充细节图（可选）</div>
                    <DropUploadBox
                      label="细节图"
                      hint="领口、印花、面料等特写"
                      value={detailSlot?.previewUrl ?? null}
                      onChange={(f) => onPickFile("detail", f)}
                      onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "detail" })}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Label className="text-base font-normal text-foreground">服装参考</Label>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-foreground">
                      <span className="text-destructive">*</span> 下装
                    </div>
                    <DropUploadBox
                      label="下装"
                      hint="上传下装参考图"
                      value={bottom?.previewUrl ?? null}
                      onChange={(f) => onPickFile("bottom", f)}
                      onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "bottom" })}
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="text-sm font-medium text-foreground">补充细节图（可选）</div>
                    <DropUploadBox
                      label="细节图"
                      hint="裤脚、印花、面料等特写"
                      value={detailSlot?.previewUrl ?? null}
                      onChange={(f) => onPickFile("detail", f)}
                      onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "detail" })}
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-base font-normal text-foreground">
                <span className="text-destructive">*</span> 待换装图片
              </Label>
              <MultiImageUploader
                label=""
                items={personItems}
                maxCount={30}
                onChange={onPersonChange}
                onUpload={onPersonUpload}
                onClearAll={() => onPersonChange([])}
                onPickLibrary={() => setPicker({ open: true, kind: "generated", category: null, target: "person" })}
                libraryLabel="历史记录"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-normal text-foreground">清晰度</Label>
              <Select
                value={String(scalars.outfitResolution ?? "2k")}
                onValueChange={(v) => setScalar("outfitResolution", v)}
              >
                <SelectTrigger className="h-10 rounded-xl border-border bg-muted/30 text-sm transition-shadow focus:shadow-[var(--focus-ring)]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2k">2K</SelectItem>
                  <SelectItem value="4k">4K</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {method === "multi" && (
              <div className="space-y-2">
                <Label className="text-sm font-normal text-foreground">图片比例</Label>
                <Select
                  value={String(scalars.outfitAspectRatio ?? "3:4")}
                  onValueChange={(v) => setScalar("outfitAspectRatio", v)}
                >
                  <SelectTrigger className="h-10 rounded-xl border-border bg-muted/30 text-sm transition-shadow focus:shadow-[var(--focus-ring)]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1:1">1:1</SelectItem>
                    <SelectItem value="3:4">3:4</SelectItem>
                    <SelectItem value="4:3">4:3</SelectItem>
                    <SelectItem value="9:16">9:16</SelectItem>
                    <SelectItem value="16:9">16:9</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <Label className="text-sm font-normal text-foreground">补充说明（可选）</Label>
              <Textarea
                value={String(scalars.prompt ?? "")}
                onChange={(e) => setScalar("prompt", e.target.value)}
                placeholder="贴合、面料、保留五官等"
                className="min-h-[88px] resize-none rounded-xl border-border bg-muted/30 text-sm"
              />
            </div>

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
          if (picker.target === "person") {
            void addMultiSlotFiles("personImages", [file])
          } else if (picker.target) {
            onPickFile(picker.target, file)
          }
          setPicker({ open: false, kind: "asset", category: null, target: null })
        }}
      />
    </div>
  )
}
