import { useState } from "react"
import { Info, CalendarDays, ListChecks, Wand2 } from "lucide-react"
import { Textarea } from "@/components/ui/textarea"
import { BatchResultPanel } from "@/components/workbench/outfit-change/BatchResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { formatPriceLabel, useDynamicPrice } from "@/lib/dynamicPrice"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"

interface Props {
  p: WorkbenchProps
}

type PickTarget =
  | "poseBg"
  | "person"
  | "personAngle1"
  | "personAngle2"
  | "personAngle3"
  | "background"
  | null

/**
 * 换脸换背景工作台 —— 按格调大师「换头换背景」页的板块内部排版复刻（视觉沿用本平台配色）：
 * 左参数面板（上传原图多图 / 选择模特 + 其它角度 / 背景参考图单张 / 生成栏）
 * + 中间批次结果列表 + 最右侧最近任务栏。
 * 所有上传框都绑定真实槽位，沿用上传组件内建的画板编辑能力。
 */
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
    target: PickTarget
  }>({ open: false, category: null, target: null })

  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "face-swap" } }))

  const poseBgItems: SlotItem[] = multiSlots.poseBgImages || []
  const person = getSlot("personImage")
  const personAngle1 = getSlot("personAngleImage1")
  const personAngle2 = getSlot("personAngleImage2")
  const personAngle3 = getSlot("personAngleImage3")
  const background = getSlot("backgroundImage")

  const onPoseBgChange = (items: SlotItem[]) => setMultiSlotItems("poseBgImages", items)
  const onPoseBgUpload = (files: File[]) => {
    void addMultiSlotFiles("poseBgImages", files)
  }

  const isLocalRuntime = (p.effectiveRuntimeMode || p.runtimeMode) === "local"
  // 价格只认后台 / 实际调用 API 的报价，前端不做任何计算
  const dynamicPrice = useDynamicPrice(
    poseBgItems.length > 0
      ? {
          toolKey: "face-swap",
          imageCount: poseBgItems.length,
          runtimeMode: isLocalRuntime ? "local" : "cloud",
        }
      : null,
  )
  const priceLabel = formatPriceLabel(dynamicPrice.text)

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col bg-[#FAFAF7]">
      <div className="flex min-h-0 flex-1 items-stretch">
        {/* ============ 左：参数面板 ============ */}
        <div className="flex w-[340px] shrink-0 flex-col border-r border-[#ECEBE4] bg-white">
          <div className="m-3 flex items-start gap-2 rounded-lg border border-[#F1E7C8] bg-[#FFFBF0] px-3 py-2 text-[12px] leading-relaxed text-[#8B7A3E]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {poseBgItems.length > 0
                ? `已上传 ${poseBgItems.length} 张原图，将分别创建批量任务。`
                : "可上传多张原图：每张原图分别创建一个批量任务。"}
            </span>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-3 pb-4">
            {/* 上传原图 + 选择模特（两列） */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">
                  <span className="text-destructive">*</span> 上传原图
                </div>
                <MultiImageUploader
                  label=""
                  items={poseBgItems}
                  maxCount={8}
                  composer
                  badgeStartIndex={1}
                  onChange={onPoseBgChange}
                  onUpload={onPoseBgUpload}
                  onClearAll={() => onPoseBgChange([])}
                  onPickLibrary={() => setPicker({ open: true, category: "pose", target: "poseBg" })}
                />
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                  可上传多图批量处理
                </p>
              </div>

              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">选择模特</div>
                <DropUploadBox
                  label="模特图"
                  compact
                  value={person?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("personImage", f)}
                  onPickLibrary={() => setPicker({ open: true, category: "person", target: "person" })}
                />
                <div className="mt-2 text-[11px] font-medium text-muted-foreground">其他角度（可选）</div>
                <div className="mt-1 grid grid-cols-3 gap-1">
                  <DropUploadBox
                    label="角度1"
                    compact
                    value={personAngle1?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personAngleImage1", f)}
                  />
                  <DropUploadBox
                    label="角度2"
                    compact
                    value={personAngle2?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personAngleImage2", f)}
                  />
                  <DropUploadBox
                    label="角度3"
                    compact
                    value={personAngle3?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personAngleImage3", f)}
                  />
                </div>
              </div>
            </div>

            {/* 选择背景参考图（单张） */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-[13px] font-semibold text-foreground">
                  选择背景参考图
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">（单张）</span>
                </div>
                <button type="button" className="flex items-center gap-0.5 text-[11px] text-[#C08A3E] hover:underline">
                  <Info className="h-3 w-3" /> 上传规则
                </button>
              </div>
              <div className="mb-2 flex gap-4 border-b border-[#E8E7E0] text-[12px]">
                <span className="border-b-2 border-[#C08A3E] pb-1.5 font-semibold text-[#8A6A32]">上传参考图</span>
                <span className="pb-1.5 text-muted-foreground">系统生成参考图</span>
              </div>
              <div className="w-[104px]">
                <DropUploadBox
                  label="背景参考图"
                  compact
                  value={background?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("backgroundImage", f)}
                  onPickLibrary={() => setPicker({ open: true, category: null, target: "background" })}
                />
              </div>
            </div>
          </div>

          {/* 底部生成栏 */}
          <div className="space-y-2 border-t border-[#ECEBE4] bg-white p-3">
            <Textarea
              value={String(scalars.prompt ?? "")}
              onChange={(e) => setScalar("prompt", e.target.value)}
              placeholder="可继续补充描述…"
              className="min-h-[64px] resize-none rounded-lg border-[#E5E4DC] bg-[#FAFAF7] text-[12px] leading-relaxed"
            />
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="flex items-center gap-0.5">免责声明 <Info className="h-3 w-3" /></span>
              <span className="tabular-nums">{poseBgItems.length} 张原图</span>
            </div>
            <p className="text-[10px] leading-snug text-muted-foreground">
              {isLocalRuntime ? "本机生成不计费" : "费用按实际 API 调用结算"}
            </p>
            <button
              type="button"
              disabled={poseBgItems.length === 0 || !person?.previewUrl || p.isGenerating || !p.canGenerate}
              onClick={() => p.handleGenerate?.()}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#B98A3E] text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Wand2 className="h-4 w-4" />
              开始生成
              {priceLabel && (
                <span className="ml-1 rounded bg-white/20 px-1.5 py-0.5 text-[11px] font-medium tabular-nums">
                  {priceLabel}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* ============ 中：批次结果列表 ============ */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-[#ECEBE4] bg-white px-4 py-2.5">
            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E4DC] px-2.5 py-1.5 text-[12px] font-medium text-foreground/70 hover:bg-muted/50">
              <ListChecks className="h-3.5 w-3.5" />
              批量操作
            </button>
            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E4DC] px-2.5 py-1.5 text-[12px] font-medium text-foreground/70 hover:bg-muted/50">
              <CalendarDays className="h-3.5 w-3.5" />
              日期筛选
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <BatchResultPanel p={p} filterToolKey="face-swap" />
          </div>
        </div>

        {/* ============ 右：最近任务栏 ============ */}
        <div className="w-[86px] shrink-0 border-l border-[#ECEBE4] bg-white">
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

        <AssetPickerDialog
          open={picker.open}
          category={picker.category || undefined}
          onClose={() => setPicker({ open: false, category: null, target: null })}
          onPick={(file) => {
            if (picker.target === "poseBg") {
              void addMultiSlotFiles("poseBgImages", [file])
            } else if (picker.target === "person") {
              handleSlotChange("personImage", file)
            } else if (picker.target === "background") {
              handleSlotChange("backgroundImage", file)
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
    </div>
  )
}
