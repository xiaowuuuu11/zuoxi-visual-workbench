import { useCallback, useEffect, useRef, useState } from "react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { PromptTemplateEditor, buildOutfitPrompt } from "./PromptTemplateEditor"
import { BatchResultPanel } from "./BatchResultPanel"
import {
  calcOutfitBatchPlan,
  OUTFIT_MAX_REFERENCE_IMAGES,
  OUTFIT_PER_IMAGE_OPTIONS,
} from "@/config/outfitBatch"
import { useCreativePrice } from "@/lib/creativePrice"
import { rememberToolQuote } from "@/lib/usageLog"
import { creativeResolutionOptions, normalizeCreativeAspectRatio, normalizeCreativeResolution } from "@/config/creativeApi"
import { CreativeOutputSettings } from "@/components/workbench/common/CreativeOutputSettings"
import { CREATIVE_MODEL_DEFS, resolveCreativeSlug } from "@/config/creativeModels"
import { RecentTasks } from "@/components/workbench/common/RecentTasks"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { HINT_BAR } from "@/components/workbench/common/uploadTheme"
import { PARAM_PANEL_WIDTH_CLASS, RECENT_TASKS_RAIL_WIDTH_CLASS } from "@/components/workbench/common/layoutTheme"
import { cn } from "@/lib/utils"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { Wand2 } from "lucide-react"

interface Props {
  p: WorkbenchProps
}

type PickTarget = "top" | "bottom" | "detail" | "topDetail" | "bottomDetail" | "model" | "ref" | "garment" | "garmentDetail"

const SLOT_BY_TARGET: Record<Exclude<PickTarget, "ref" | "garment" | "garmentDetail">, string> = {
  top: "topImage",
  bottom: "bottomImage",
  detail: "detailImage",
  topDetail: "topDetailImage",
  bottomDetail: "bottomDetailImage",
  model: "modelImage",
}

type OutfitMethod = "top" | "bottom" | "multi"

const methodOptions: { value: OutfitMethod; label: string }[] = [
  { value: "top", label: "单件上装" },
  { value: "bottom", label: "单件下装" },
  { value: "multi", label: "多件换装" },
]

/**
 * 自由换衣工作台 —— 按格调大师「自由换衣」页的排版复刻（视觉沿用本平台配色）：
 * 左参数面板（服装图+细节图 / 模特 / 参考图 0-8 / 生成栏）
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

  /** 右侧最近任务点选：只定位到中间对应卡片，不回填参数 */
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [locateNonce, setLocateNonce] = useState(0)
  const locateTask = (id: string) => {
    setSelectedTaskId(id)
    setLocateNonce((n) => n + 1)
  }
  // 新一轮生成开始后，旧的手动选中态让位给当前任务
  useEffect(() => {
    if (p.isGenerating) {
      setSelectedTaskId(null)
      setLocateNonce(0)
    }
  }, [p.isGenerating])

  const outfitMode = String(scalars.outfitMode ?? "single") === "multi" ? "multi" : "single"
  const singlePart = String(scalars.singlePart ?? "top") === "bottom" ? "bottom" : "top"
  const method: OutfitMethod =
    outfitMode === "multi" ? "multi" : singlePart === "bottom" ? "bottom" : "top"

  useEffect(() => {
    if (!scalars.outfitMode) setScalar("outfitMode", "single")
    if (!scalars.singlePart) setScalar("singlePart", "top")
    if (!scalars.outfitResolution) setScalar("outfitResolution", "2k")
    if (!scalars.outfitAspectRatio) setScalar("outfitAspectRatio", "auto")
    if (!scalars.outfitCount) setScalar("outfitCount", "1")
  }, [scalars.outfitMode, scalars.singlePart, scalars.outfitResolution, scalars.outfitAspectRatio, scalars.outfitCount, setScalar])

  const outfitModelSlug = resolveCreativeSlug(
    String(scalars.outfitModel ?? "seedream5.5"), "image", CREATIVE_MODEL_DEFS,
  )
  // 切模型后旧分辨率档位可能不受支持（如 v5-flash 无 4K），归位到 2k
  useEffect(() => {
    const r = normalizeCreativeResolution(String(scalars.outfitResolution ?? "2k"))
    if (!creativeResolutionOptions(outfitModelSlug).includes(r)) setScalar("outfitResolution", "2k")
  }, [outfitModelSlug, scalars.outfitResolution, setScalar])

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

  const onPickFile = (
    target: Exclude<PickTarget, "ref" | "garment" | "garmentDetail">,
    f: File | null,
  ) => {
    handleSlotChange(SLOT_BY_TARGET[target], f)
  }

  const personItems: SlotItem[] = multiSlots.personImages || []
  // 格调式分组：服装主图 + 细节图，最终按「服装图 → 细节图」顺序合并进 imageUrls
  const garmentItems: SlotItem[] = multiSlots.garmentImages || []
  const detailItems: SlotItem[] = multiSlots.garmentDetailImages || []
  // 批量规则：参考图 N 张 = N 个任务；总出图 = N × 每张出图张数；价格按总张数叠加
  const batchPlan = calcOutfitBatchPlan(personItems.length, scalars.outfitCount)
  // 与 buildCreativeAigcPlan 保持一致：每次调用 = 参考图 + 服装多图 + 模特图（缺槽不占位）。
  // 官方价格表按输入图张数另计 ¥0.018/张（v5-pro）或 ¥0.05/张（v5.5）。
  const modelSlot = getSlot("modelImage")
  const hasModel = Boolean(modelSlot?.previewUrl || modelSlot?.file)
  const outfitInputImageCount =
    (personItems.length > 0 ? 1 : 0) + garmentItems.length + detailItems.length + (hasModel ? 1 : 0)
  // 真实报价：按当前模型 / 分辨率 / 输入图数实时询价，总消耗 = 单次报价 × 调用次数
  const creativePrice = useCreativePrice(
    batchPlan.refCount > 0
      ? {
          toolKey: "outfit-change",
          imageCount: batchPlan.totalImages,
          inputImageCount: outfitInputImageCount,
          model: outfitModelSlug,
          resolution: normalizeCreativeResolution(String(scalars.outfitResolution ?? "2k")),
          aspectRatio: normalizeCreativeAspectRatio(scalars.outfitAspectRatio),
        }
      : null,
  )
  const priceLabel = creativePrice.totalText
  // 按钮里只放「≈22积分」这种紧凑写法，避免把参数行其他下拉挤成省略号；
  // 询价失败走官方价目表估算时加 ≈，避免被误当成实时报价
  const priceAmount = creativePrice.totalCredits != null
    ? `${creativePrice.estimated ? "≈" : ""}${creativePrice.totalCredits}积分`
    : null

  // 记住当前实时报价（元/张）：任务结束后按成片张数折算本次消耗
  useEffect(() => {
    if (creativePrice.unitPrice == null) return
    rememberToolQuote("outfit-change", { unitPrice: creativePrice.unitPrice, model: outfitModelSlug })
  }, [creativePrice.unitPrice, outfitModelSlug])
  const onPersonChange = (items: SlotItem[]) => setMultiSlotItems("personImages", items)
  const onPersonUpload = (files: File[]) => {
    void addMultiSlotFiles("personImages", files)
  }

  // 四个上传位：参考图 personImages（批量）/ 服装图 garmentImages / 细节图 garmentDetailImages / 模特图 modelImage。
  const hasReference = personItems.length > 0
  const garmentCount = garmentItems.length
  const detailCount = detailItems.length
  // 编号：图1=参考图；图2..图(1+g)=服装；图(2+g)..图(1+g+d)=细节；之后=模特
  const modelBadge = 2 + garmentCount + detailCount
  const autoPrompt = buildOutfitPrompt({ hasReference, garmentCount, detailCount, hasModel })
  const availableRefs: number[] = []
  if (hasReference) availableRefs.push(1)
  garmentItems.forEach((_, i) => availableRefs.push(i + 2))
  detailItems.forEach((_, i) => availableRefs.push(garmentCount + 2 + i))
  if (hasModel) availableRefs.push(modelBadge)
  // 提示词里 @图N 的缩略图（带图带框 chip）
  const refImages: Record<number, string> = {}
  if (hasReference && personItems[0]?.previewUrl) refImages[1] = personItems[0].previewUrl
  garmentItems.forEach((it, i) => {
    if (it.previewUrl) refImages[i + 2] = it.previewUrl
  })
  detailItems.forEach((it, i) => {
    if (it.previewUrl) refImages[garmentCount + 2 + i] = it.previewUrl
  })
  if (hasModel && modelSlot?.previewUrl) refImages[modelBadge] = modelSlot.previewUrl

  // 提示词随上传状态生成；用户手动编辑 / 清除后不再被自动覆盖，直到点「重新生成」。
  const promptLockedRef = useRef(false)
  useEffect(() => {
    if (promptLockedRef.current) return
    if (String(scalars.prompt ?? "") === autoPrompt) return
    setScalar("prompt", autoPrompt)
  }, [autoPrompt, scalars.prompt, setScalar])

  const onPromptUserChange = (v: string) => {
    promptLockedRef.current = true
    setScalar("prompt", v)
  }
  const onPromptClear = () => {
    promptLockedRef.current = true
    setScalar("prompt", "")
  }
  const onPromptRegenerate = () => {
    promptLockedRef.current = false
    setScalar("prompt", autoPrompt)
  }

  const onModelChange = (f: File | null) => handleSlotChange("modelImage", f)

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

  return (
    <div className="!mt-0 flex h-[calc(100vh-108px)] flex-col overflow-hidden bg-[#FAFAF7] lg:h-[calc(100vh-116px)]">
      <div className="flex min-h-0 flex-1 items-stretch">
        {/* ============ 左：参数面板 ============ */}
        <div className={cn("flex shrink-0 flex-col border-r border-[#ECEBE4] bg-white", PARAM_PANEL_WIDTH_CLASS)}>
          {/* 顶部提示条 */}
          <div className={cn(HINT_BAR, "m-3")}>
            <span className="mt-[2px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-[#C6AE79]">
              <span className="text-[8px] font-bold leading-none">i</span>
            </span>
            <span>
              {batchPlan.refCount > 0
                ? `已上传 ${batchPlan.refCount} 张参考图，将分别创建批量任务，每张出 ${batchPlan.perImage} 张。`
                : "可上传多张参考图：每张参考图分别创建一个批量任务。"}
            </span>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-4">
            {/* 选择服装 + 选择模特 */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 flex items-center justify-between">
                  <div className="text-[13px] font-semibold text-foreground">
                    <span className="text-destructive">*</span> 选择服装
                  </div>
                  <span className="rounded-full bg-[#E9E8E1] px-2 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                    {garmentItems.length + detailItems.length}/12
                  </span>
                </div>
                <MultiImageUploader
                  label=""
                  items={garmentItems}
                  maxCount={6}
                  badgeStartIndex={2}
                  banner
                  bannerLabel="服装图"
                  hint="按上传顺序对应 @图2、@图3…；可传上衣 / 下装 / 整套主图。"
                  onChange={(items) => setMultiSlotItems("garmentImages", items)}
                  onUpload={(files) => void addMultiSlotFiles("garmentImages", files)}
                  onClearAll={() => setMultiSlotItems("garmentImages", [])}
                  onPickLibrary={() => setPicker({ open: true, kind: "generated", category: null, target: "garment" })}
                  libraryLabel="从历史记录导入"
                />
                {/* 格调：细节图独立上传，上传后提示词自动追加细节一致性段落 */}
                <div className="mt-2">
                  <MultiImageUploader
                    label=""
                    items={detailItems}
                    maxCount={6}
                    badgeStartIndex={garmentCount + 2}
                    banner
                    bannerLabel="细节图"
                    hint="局部特写：领口 / 袖口 / 印花 / 面料；会追加到提示词末尾。"
                    onChange={(items) => setMultiSlotItems("garmentDetailImages", items)}
                    onUpload={(files) => void addMultiSlotFiles("garmentDetailImages", files)}
                    onClearAll={() => setMultiSlotItems("garmentDetailImages", [])}
                    onPickLibrary={() => setPicker({ open: true, kind: "generated", category: null, target: "garmentDetail" })}
                    libraryLabel="从历史记录导入"
                  />
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                  请确认上传的多张图片属于同一套服装
                </p>
              </div>

              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">选择模特</div>
                <div className="w-[104px]">
                  <DropUploadBox
                    label="模特图"
                    compact
                    badge={modelBadge}
                    value={modelSlot?.previewUrl ?? null}
                    onChange={onModelChange}
                    onPickLibrary={() => setPicker({ open: true, kind: "asset", category: "person", target: "model" })}
                  />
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
              </div>
              <MultiImageUploader
                label=""
                items={personItems}
                maxCount={OUTFIT_MAX_REFERENCE_IMAGES}
                badgeConstant={1}
                hint="多张参考图会分别创建批量任务；每张都作为 @图1 使用。"
                onChange={onPersonChange}
                onUpload={onPersonUpload}
                onClearAll={() => onPersonChange([])}
                onPickLibrary={() => setPicker({ open: true, kind: "generated", category: null, target: "ref" })}
                libraryLabel="从历史记录导入"
              />
            </div>
          </div>

          {/* 底部生成栏：提示词 + 模型/分辨率/张数 + 生成按钮 合在一个框内（格调大师排版） */}
          <div className="shrink-0 border-t border-[#ECEBE4] bg-white p-3">
            <div className="rounded-xl border border-[#E5E4DC] bg-[#FAFAF7]">
              <PromptTemplateEditor
                embedded
                value={String(scalars.prompt ?? "")}
                onChange={onPromptUserChange}
                onClear={onPromptClear}
                onRegenerate={onPromptRegenerate}
                availableRefs={availableRefs}
                refImages={refImages}
              />
              <div className="flex flex-nowrap items-center gap-1.5 border-t border-[#E5E4DC] px-2 py-1.5">
                <Select
                  value={CREATIVE_MODEL_DEFS.some((m) => m.id === String(scalars.outfitModel ?? "")) ? String(scalars.outfitModel) : "seedream5.5"}
                  onValueChange={(v) => setScalar("outfitModel", v)}
                >
                  <SelectTrigger className="h-7 w-auto shrink-0 rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CREATIVE_MODEL_DEFS.map((m) => (
                      <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <CreativeOutputSettings
                  ratio={scalars.outfitAspectRatio}
                  onRatioChange={(v) => setScalar("outfitAspectRatio", v)}
                  resolution={scalars.outfitResolution ?? "2k"}
                  onResolutionChange={(v) => setScalar("outfitResolution", v)}
                  resolutionOptions={creativeResolutionOptions(outfitModelSlug)}
                />
                <Select
                  value={String(scalars.outfitCount ?? "1")}
                  onValueChange={(v) => setScalar("outfitCount", v)}
                >
                  <SelectTrigger className="h-7 w-auto shrink-0 rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OUTFIT_PER_IMAGE_OPTIONS.map((n) => (
                      <SelectItem key={n} value={String(n)}>{n}张</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  disabled={batchPlan.refCount === 0 || !p.canGenerate}
                  onClick={() => p.handleGenerate?.()}
                  title={priceLabel ? `本次预计消耗 ${priceLabel}` : "开始生成"}
                  className="ml-auto flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg bg-[#B98A3E] px-2.5 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  开始生成
                  {priceAmount && (
                    <span className="ml-0.5 rounded bg-white/20 px-1 py-0.5 text-[10px] font-medium tabular-nums">
                      {priceAmount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {p.errorMsg && !p.isGenerating && (
              <div className="mt-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-snug text-destructive">
                {p.errorMsg}
              </div>
            )}
            {/* 费用：真实报价，随分辨率 / 模型 / 张数实时变化 */}
            <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
              {creativePrice.loading && creativePrice.totalText == null
                ? "正在查询本次消耗…"
                : creativePrice.totalText
                  ? creativePrice.estimated
                    ? `本次预计消耗 ${creativePrice.totalText}（按官方价目表估算，最终以实际调用为准）`
                    : `本次预计消耗 ${creativePrice.totalText}（按分辨率与参考图数实时计价，最终以实际调用为准）`
                  : "云端按所选模型调用 RunningHub API，费用按实际调用结算"}
            </p>
          </div>
        </div>

        {/* ============ 中：批次结果列表 ============ */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <BatchResultPanel
              p={p}
              filterToolKey="outfit-change"
              selectedTaskId={selectedTaskId}
              locateNonce={locateNonce}
            />
          </div>
        </div>

        {/* ============ 右：最近任务栏 ============ */}
        <div className={cn("shrink-0 border-l border-[#ECEBE4] bg-white", RECENT_TASKS_RAIL_WIDTH_CLASS)}>
          <RecentTasks
            p={p}
            filterToolKey="outfit-change"
            filterMatch={outfitRecentMatch}
            activeTaskIdOverride={selectedTaskId}
            onSelectTask={locateTask}
            onNewTask={() => setSelectedTaskId(null)}
            allowMultiRunning
            runningTaskIds={p.cloudRunningTaskIds || []}
            runningTaskId={null}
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
            if (picker.target === "ref") {
              void addMultiSlotFiles("personImages", [file])
            } else if (picker.target === "garment") {
              void addMultiSlotFiles("garmentImages", [file])
            } else if (picker.target === "garmentDetail") {
              void addMultiSlotFiles("garmentDetailImages", [file])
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
