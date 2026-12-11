import { useCallback, useEffect, useState } from "react"
import { Info, CalendarDays, ListChecks } from "lucide-react"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { BatchResultPanel } from "./BatchResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { Wand2 } from "lucide-react"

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

/** 参考图顶部的二级功能 tab（来自格调大师换衣页；本工具只实现「自由换衣」入口） */
const SUB_TABS = [
  "自由换衣", "模特图", "双人换衣", "内衣泳衣换装", "模特套图", "服装转平铺",
  "服装转3D", "细节图", "换头换背景", "批量出图",
]

type OutfitMethod = "top" | "bottom" | "multi"

const methodOptions: { value: OutfitMethod; label: string }[] = [
  { value: "top", label: "单件上装" },
  { value: "bottom", label: "单件下装" },
  { value: "multi", label: "多件换装" },
]

/**
 * 自由换衣工作台 —— 完全按格调大师「自由换衣」页复刻：
 * 顶部二级 tab / 左参数面板（服装图+细节图 / 模特 / 参考图 0-8 / 生成栏）
 * + 中间批次结果卡片流 + 最右侧竖排最近任务栏。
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

  // 「选择模特」= 人物图第 1 张；「选择参考图」管理全部人物图。
  // 两者共用 personImages，避免底层工作流出现无对应槽位的死图。
  const modelItem = personItems[0] || null
  const onModelChange = (f: File | null) => {
    if (!f) {
      setMultiSlotItems("personImages", personItems.slice(1))
      return
    }
    const item: SlotItem = {
      id: `model-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      previewUrl: URL.createObjectURL(f),
      file: f,
      status: "done",
    }
    setMultiSlotItems("personImages", [item, ...personItems.slice(1)])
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
  const detailSlot = getSlot("detailImage")

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col bg-[#FAFAF7]">
      {/* ============ 顶部二级 tab ============ */}
      <div className="flex shrink-0 items-center gap-6 overflow-x-auto border-b border-[#ECEBE4] bg-white px-5">
        {SUB_TABS.map((tab, i) => (
          <button
            key={tab}
            type="button"
            onClick={() => { if (i !== 0) setScalar("outfitMode", method === "multi" ? "multi" : "single") }}
            className={`shrink-0 whitespace-nowrap py-3 text-[13px] transition-colors ${
              i === 0
                ? "border-b-2 border-[#C08A3E] font-semibold text-[#8A6A32]"
                : "text-foreground/55 hover:text-foreground"
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 items-stretch">
        {/* ============ 左：参数面板 ============ */}
        <div className="flex w-[340px] shrink-0 flex-col border-r border-[#ECEBE4] bg-white">
          {/* 顶部提示条 */}
          <div className="m-3 flex items-start gap-2 rounded-lg border border-[#F1E7C8] bg-[#FFFBF0] px-3 py-2 text-[12px] leading-relaxed text-[#8B7A3E]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>可上传多张参考图：提交后，每张参考图将分别创建一个任务。</span>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-3 pb-4">
            {/* 选择服装 + 选择模特 */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">
                  <span className="text-destructive">*</span> 选择服装
                </div>
                <div className="space-y-2">
                  <DropUploadBox
                    label="服装图"
                    compact
                    value={topSlot?.previewUrl ?? null}
                    onChange={(f) => onPickFile("top", f)}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "top" })}
                  />
                  <DropUploadBox
                    label="细节图"
                    compact
                    value={detailSlot?.previewUrl ?? null}
                    onChange={(f) => onPickFile("detail", f)}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "outfit", target: "detail" })}
                  />
                  <p className="text-[10px] leading-snug text-muted-foreground">
                    请确认上传的多张图片属于同一套服装
                  </p>
                  <Select
                    value={String(scalars.outfitCategory ?? "类型")}
                    onValueChange={(v) => setScalar("outfitCategory", v)}
                  >
                    <SelectTrigger className="h-8 w-full rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px] text-foreground/70">
                      <SelectValue placeholder="类型 | 性别 | 年龄" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="类型">类型 | 性别 | 年龄</SelectItem>
                      <SelectItem value="上装">上装 · 女 · 成人</SelectItem>
                      <SelectItem value="下装">下装 · 女 · 成人</SelectItem>
                      <SelectItem value="连衣裙">连衣裙 · 女 · 成人</SelectItem>
                      <SelectItem value="童装">童装 · 中性 · 儿童</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">选择模特</div>
                <div className="space-y-2">
                  <DropUploadBox
                    label="模特图"
                    compact
                    value={modelItem?.previewUrl ?? null}
                    onChange={onModelChange}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "person", target: "person" })}
                  />
                  <Select
                    value={String(scalars.modelGender ?? "性别")}
                    onValueChange={(v) => setScalar("modelGender", v)}
                  >
                    <SelectTrigger className="h-8 w-full rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px] text-foreground/70">
                      <SelectValue placeholder="性别 | 年龄" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="性别">性别 | 年龄</SelectItem>
                      <SelectItem value="女成人">女 · 成人</SelectItem>
                      <SelectItem value="男成人">男 · 成人</SelectItem>
                      <SelectItem value="女童">女 · 儿童</SelectItem>
                      <SelectItem value="男童">男 · 儿童</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* 换装方式（内部使用；参考页不直接展示段控，用隐藏 select 保留能力） */}
            <div className="hidden">
              {methodOptions.map(({ value, label }) => (
                <button key={value} type="button" onClick={() => setMethod(value)}>{label}</button>
              ))}
            </div>

            {/* 选择参考图 */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-[13px] font-semibold text-foreground">
                  <span className="text-destructive">*</span> 选择参考图
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">（多选）</span>
                </div>
                <button type="button" className="flex items-center gap-0.5 text-[11px] text-[#C08A3E] hover:underline">
                  <Info className="h-3 w-3" /> 上传规则
                </button>
              </div>
              <div className="mb-2 flex gap-4 border-b border-[#E8E7E0] text-[12px]">
                <span className="border-b-2 border-[#C08A3E] pb-1.5 font-semibold text-[#8A6A32]">上传参考图</span>
                <span className="pb-1.5 text-muted-foreground">系统生成参考图</span>
                <span className="pb-1.5 text-muted-foreground">自动设计</span>
              </div>
              <MultiImageUploader
                label=""
                items={personItems}
                maxCount={8}
                onChange={onPersonChange}
                onUpload={onPersonUpload}
                onClearAll={() => onPersonChange([])}
                onPickLibrary={() => setPicker({ open: true, kind: "generated", category: null, target: "person" })}
                libraryLabel="历史记录"
              />
              <div className="mt-2 flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={Boolean(scalars.removeWatermark)}
                    onChange={(e) => setScalar("removeWatermark", e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-border accent-[#C08A3E]"
                  />
                  去除水印 <Info className="h-3 w-3" />
                </label>
                <span className="rounded-full bg-[#E9E8E1] px-2 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                  {personItems.length}/8
                </span>
              </div>
            </div>
          </div>

          {/* 底部生成栏 */}
          <div className="space-y-2 border-t border-[#ECEBE4] bg-white p-3">
            <Textarea
              value={String(scalars.prompt ?? "")}
              onChange={(e) => setScalar("prompt", e.target.value)}
              placeholder="可继续补充描述..."
              className="min-h-[56px] resize-none rounded-lg border-border bg-[#FAFAF7] text-[12px]"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                免责声明 <Info className="h-3 w-3" />
              </span>
              <Select
                value={String(scalars.outfitModel ?? "MG-Pro")}
                onValueChange={(v) => setScalar("outfitModel", v)}
              >
                <SelectTrigger className="h-8 w-auto rounded-lg border-[#E5E4DC] bg-[#F7F6F1] px-2 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MG-Pro">MG-Pro | 标准</SelectItem>
                  <SelectItem value="MG">MG | 快速</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={String(scalars.outfitResolution ?? "2k")}
                onValueChange={(v) => setScalar("outfitResolution", v)}
              >
                <SelectTrigger className="h-8 w-auto rounded-lg border-[#E5E4DC] bg-[#F7F6F1] px-2 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2k">智能 2K</SelectItem>
                  <SelectItem value="4k">超清 4K</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={String(scalars.outfitCount ?? "1")}
                onValueChange={(v) => setScalar("outfitCount", v)}
              >
                <SelectTrigger className="h-8 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1张</SelectItem>
                  <SelectItem value="2">2张</SelectItem>
                  <SelectItem value="4">4张</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <button
              type="button"
              disabled={personItems.length === 0 || p.isGenerating || !p.canGenerate}
              onClick={() => p.handleGenerate?.()}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#B98A3E] text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Wand2 className="h-4 w-4" />
              开始生成
              <span className="ml-1 rounded bg-white/20 px-1.5 py-0.5 text-[11px] font-medium">
                {p.priceText || "0.53"}
              </span>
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
            <BatchResultPanel p={p} filterToolKey="outfit-change" />
          </div>
        </div>

        {/* ============ 右：最近任务栏 ============ */}
        <div className="w-[86px] shrink-0 border-l border-[#ECEBE4] bg-white">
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
    </div>
  )
}
