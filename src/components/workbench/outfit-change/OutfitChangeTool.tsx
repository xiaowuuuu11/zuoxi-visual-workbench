import { useCallback, useEffect, useState } from "react"
import { Info, Shirt, Layers, CalendarDays, ListChecks } from "lucide-react"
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
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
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

/**
 * 自由换衣工作台 —— 按格调大师界面复刻：
 * 左参数面板（提示条 / 选择服装+模特 / 参考图 / 生成栏）
 * + 中间结果列表 + 最右侧竖排最近任务栏。
 * 底层参数与工作流完全沿用原有 outfit-change 逻辑，画板编辑由上传组件内建提供。
 */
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

  useEffect(() => {
    if (String(scalars.modelVariant ?? "") !== method) {
      setScalar("modelVariant", method)
    }
  }, [method, scalars.modelVariant, setScalar])

  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "outfit-change" } }))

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
      handleSlotChange("detailImage", null)
      return
    }
    setScalar("outfitMode", "single")
    setScalar("singlePart", next)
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

  const methodOptions: { value: OutfitMethod; label: string; Icon: typeof Shirt }[] = [
    { value: "top", label: "单件上装", Icon: Shirt },
    { value: "bottom", label: "单件下装", Icon: Shirt },
    { value: "multi", label: "多件换装", Icon: Layers },
  ]

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-stretch bg-[#FAFAF7]">
      {/* ============ 左：参数面板 ============ */}
      <div className="flex w-[340px] shrink-0 flex-col border-r border-border/60 bg-white">
        {/* 顶部提示条 */}
        <div className="m-3 flex items-start gap-2 rounded-lg border border-[#F1E7C8] bg-[#FFFBF0] px-3 py-2 text-[12px] leading-relaxed text-[#8B7A3E]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>可上传多张参考图；提交后，每张参考图将分别创建一个任务。</span>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-3 pb-4">
          {/* 换装方式 */}
          <div>
            <div className="mb-2 text-[13px] font-semibold text-foreground">换装方式</div>
            <div className="flex gap-1 rounded-lg bg-[#F4F3EE] p-1">
              {methodOptions.map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMethod(value)}
                  className={`flex flex-1 flex-col items-center gap-1 rounded-md px-1 py-2 text-[12px] font-medium transition-all ${
                    method === value
                      ? "bg-white text-primary shadow-sm"
                      : "text-foreground/60 hover:text-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.8} />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 选择服装 + 待换装图片 */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 text-[13px] font-semibold text-foreground">
                <span className="text-destructive">*</span> 选择服装
              </div>
              {method === "multi" ? (
                <div className="space-y-2">
                  <DropUploadBox
                    label="上衣"
                    hint="上传上衣参考图"
                    value={topSlot?.previewUrl ?? null}
                    onChange={(f) => onPickFile("top", f)}
                    compact
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "top" })}
                  />
                  <DropUploadBox
                    label="上装细节"
                    compact
                    hint="领口、印花、面料等"
                    value={topDetailSlot?.previewUrl ?? null}
                    onChange={(f) => onPickFile("topDetail", f)}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "topDetail" })}
                  />
                  <DropUploadBox
                    label="下装"
                    compact
                    hint="上传下装参考图"
                    value={bottom?.previewUrl ?? null}
                    onChange={(f) => onPickFile("bottom", f)}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "bottom" })}
                  />
                  <DropUploadBox
                    label="下装细节"
                    compact
                    hint="裤脚、印花、面料等"
                    value={bottomDetailSlot?.previewUrl ?? null}
                    onChange={(f) => onPickFile("bottomDetail", f)}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "bottomDetail" })}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <DropUploadBox
                    label={singlePart === "top" ? "服装图" : "下装图"}
                    compact
                    hint={singlePart === "top" ? "上传服装参考图" : "上传下装参考图"}
                    value={(singlePart === "top" ? topSlot : bottom)?.previewUrl ?? null}
                    onChange={(f) => onPickFile(singlePart, f)}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: singlePart })}
                  />
                  <DropUploadBox
                    label="细节图"
                    compact
                    hint="领口、印花、面料等特写"
                    value={detailSlot?.previewUrl ?? null}
                    onChange={(f) => onPickFile("detail", f)}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "detail" })}
                  />
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 text-[13px] font-semibold text-foreground">选择模特</div>
              <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">
                模特来自下方参考图；也可从素材库选一张作为形象参考。
              </p>
              <button
                type="button"
                onClick={() => setPicker({ open: true, kind: "asset", category: "person", target: "person" })}
                className="flex h-[90px] w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-white text-[12px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Shirt className="h-5 w-5" strokeWidth={1.5} />
                从素材库选模特
              </button>
            </div>
          </div>

          {/* 参考图 tab（沿用待换装图片同一组，视觉对齐参考页） */}
          <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[13px] font-semibold text-foreground">
                <span className="text-destructive">*</span> 选择参考图
                <span className="ml-1 text-[11px] font-normal text-muted-foreground">（多选）</span>
              </div>
            </div>
            <div className="mb-2 flex gap-4 border-b border-[#E8E7E0] text-[12px]">
              <span className="border-b-2 border-primary pb-1.5 font-semibold text-primary">上传参考图</span>
              <span className="pb-1.5 text-muted-foreground">系统生成参考图</span>
              <span className="pb-1.5 text-muted-foreground">自动设计</span>
            </div>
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

          {/* 清晰度 / 比例 */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label className="text-[12px] font-normal text-foreground">清晰度</Label>
              <Select
                value={String(scalars.outfitResolution ?? "2k")}
                onValueChange={(v) => setScalar("outfitResolution", v)}
              >
                <SelectTrigger className="h-9 rounded-lg border-border bg-white text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2k">2K</SelectItem>
                  <SelectItem value="4k">4K</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12px] font-normal text-foreground">图片比例</Label>
              <Select
                value={String(scalars.outfitAspectRatio ?? "3:4")}
                onValueChange={(v) => setScalar("outfitAspectRatio", v)}
              >
                <SelectTrigger className="h-9 rounded-lg border-border bg-white text-[12px]">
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
          </div>
        </div>

        {/* 底部生成栏 */}
        <div className="space-y-2 border-t border-border/60 bg-white p-3">
          <Textarea
            value={String(scalars.prompt ?? "")}
            onChange={(e) => setScalar("prompt", e.target.value)}
            placeholder="可继续补充描述..."
            className="min-h-[60px] resize-none rounded-lg border-border bg-[#FAFAF7] text-[12px]"
          />
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>免责声明</span>
            <span>MO-Pro · 标准</span>
          </div>
          <GenerateBar
            p={p}
            compact
            label={personItems.length > 0 ? `开始生成（${personItems.length} 张）` : "开始生成"}
            disabled={personItems.length === 0}
          />
        </div>
      </div>

      {/* ============ 中：结果列表 ============ */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-border/60 bg-white px-4 py-2.5">
          <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-2.5 py-1.5 text-[12px] font-medium text-foreground/70 hover:bg-muted/50">
            <ListChecks className="h-3.5 w-3.5" />
            批量操作
          </button>
          <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-2.5 py-1.5 text-[12px] font-medium text-foreground/70 hover:bg-muted/50">
            <CalendarDays className="h-3.5 w-3.5" />
            日期筛选
          </button>
        </div>
        <div className="min-h-0 flex-1 p-4">
          <ResultPanel p={p} />
        </div>
      </div>

      {/* ============ 右：最近任务栏 ============ */}
      <div className="w-[86px] shrink-0 border-l border-border/60 bg-white">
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
