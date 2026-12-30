import { useEffect, useRef, useState } from "react"
import { Check, RefreshCw, SlidersHorizontal, Wand2 } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { CREATIVE_MODEL_DEFS, resolveCreativeSlug } from "@/config/creativeModels"
import {
  buildPosePrompt,
  measurePoseImageSize,
  poseAvailableRefs,
  poseImageRoles,
  poseOptionsFromScalars,
  poseRefHint,
  poseRefLabel,
  poseRefNumbers,
  snapPoseAspectRatio,
  POSE_REF_SOURCE_LABEL,
  type PoseImageRole,
  type PosePromptOptions,
  type PoseRefSource,
} from "@/config/posePromptTemplate"
import { PromptEditable, PromptTemplateEditor } from "@/components/workbench/outfit-change/PromptTemplateEditor"
import { BatchResultPanel } from "@/components/workbench/outfit-change/BatchResultPanel"
import { RecentTasks } from "@/components/workbench/common/RecentTasks"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { HINT_BAR } from "@/components/workbench/common/uploadTheme"
import { PARAM_PANEL_WIDTH_CLASS, RECENT_TASKS_RAIL_WIDTH_CLASS } from "@/components/workbench/common/layoutTheme"
import { cn } from "@/lib/utils"
import { useCreativePrice } from "@/lib/creativePrice"
import { rememberToolQuote } from "@/lib/usageLog"
import { creativeResolutionOptions, normalizeCreativeAspectRatio, normalizeCreativeResolution } from "@/config/creativeApi"
import { CreativeOutputSettings } from "@/components/workbench/common/CreativeOutputSettings"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"

interface Props {
  p: WorkbenchProps
}

type PickTarget = "pose" | "person" | "model" | null

/** 单选参照来源按钮组（背景与道具 / 图片比例 / 头上配饰共用） */
function PoseChoiceRadioGroup<T extends string>({
  label,
  hint,
  value,
  onChange,
  options,
}: {
  label: string
  hint?: string
  value: T
  onChange: (v: T) => void
  options: Array<{ value: T; label: string; refNo: number }>
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium text-foreground/90">{label}</span>
        {hint ? <span className="truncate text-[10px] text-muted-foreground">{hint}</span> : null}
      </div>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1.5">
        {options.map((opt) => {
          const active = value === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(opt.value)}
              className={cn(
                "flex h-7 items-center justify-center gap-1 rounded-lg border text-[11px] font-medium transition-colors",
                active
                  ? "border-[#C6AE79] bg-[#F8F2E5] text-[#8A6B33]"
                  : "border-[#E5E4DC] bg-[#F7F6F1] text-foreground/80 hover:border-[#C6AE79]",
              )}
            >
              <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full border-[3px]", active ? "border-[#B98A3E]" : "border-[#E5E4DC] bg-white")} />
              {opt.label}
              {opt.refNo > 0 && <span className="text-[10px] opacity-75">@图{opt.refNo}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * 姿势迁移工作台 —— 直接调用 RunningHub 标准模型 API（AIGC 图生图），
 * 不再依赖本机 pose-worker 或云端 ComfyUI 工作流页面。
 * 布局与「换脸换背景」「自由换衣」一致：
 * 左参数面板（上传姿势参考多图 / 人物图 / 可选模特形象图 + 参照选项 + 底部提示词模型生成栏）
 * + 中间批次结果列表 + 最右侧最近任务栏。
 */
export function PoseTransferTool({ p }: Props) {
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

  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "pose-transfer" } }))

  const poseItems: SlotItem[] = multiSlots.poseImages || []
  const person = getSlot("personImage")
  const model = getSlot("modelImage")

  const onPoseItemsChange = (items: SlotItem[]) => setMultiSlotItems("poseImages", items)
  const onPoseUpload = (files: File[]) => {
    void addMultiSlotFiles("poseImages", files)
  }

  // 提示词随上传状态与参照选项自动生成：编号 = 实际送进模型的图片顺序（姿势参考图 → 人物图 → 形象图）。
  // 参照选项 / 自定义要求改完立即重建提示词（不再要求先点「提示词更新」才生效）；
  // 只有用户直接手改底部提示词框后，才锁定提示词、需要点「提示词更新」覆盖。
  const promptState = {
    hasPose: poseItems.length > 0,
    hasPerson: Boolean(person?.previewUrl || person?.file),
    hasModel: Boolean(model?.previewUrl || model?.file),
  }
  const options = poseOptionsFromScalars(scalars)
  const autoPrompt = buildPosePrompt(promptState, options)
  const refNumbers = poseRefNumbers()
  const availableRefs = poseAvailableRefs(promptState)
  const poseRefNumber = refNumbers.pose
  const personRefNumber = refNumbers.person
  const modelRefNumber = refNumbers.model
  const refImages: Record<number, string> = {}
  poseImageRoles(promptState).forEach((role: PoseImageRole) => {
    const url =
      role === "pose"
        ? poseItems[0]?.previewUrl
        : role === "person"
          ? person?.previewUrl
          : model?.previewUrl
    if (url) refImages[refNumbers[role]] = url
  })
  const refLabel = poseRefLabel(promptState)
  const canRun = promptState.hasPose && promptState.hasPerson

  /** 用户是否直接手改过底部提示词框（只有这种情况才需要手动点「提示词更新」） */
  const promptManualRef = useRef(false)
  useEffect(() => {
    if (promptManualRef.current) return
    if (String(scalars.prompt ?? "") === autoPrompt) return
    setScalar("prompt", autoPrompt)
  }, [autoPrompt, scalars.prompt, setScalar])

  const onPromptUserChange = (v: string) => {
    promptManualRef.current = true
    setScalar("prompt", v)
  }
  const onPromptClear = () => {
    promptManualRef.current = true
    setScalar("prompt", "")
  }
  const onPromptRegenerate = () => {
    promptManualRef.current = false
    setOptionsDirty(false)
    setScalar("prompt", autoPrompt)
  }

  // 参照选项：改完暂存并立刻重建提示词（未手改提示词时）；点「提示词更新」额外识别比例并强制覆盖
  const [optionsDirty, setOptionsDirty] = useState(false)
  const [justUpdated, setJustUpdated] = useState(false)
  const [measuringRatio, setMeasuringRatio] = useState(false)
  useEffect(() => {
    if (!justUpdated) return
    const t = window.setTimeout(() => setJustUpdated(false), 2200)
    return () => window.clearTimeout(t)
  }, [justUpdated])

  const updateOption = (
    key: "poseBgRef" | "posePropRef" | "poseRatioRef" | "poseHeadRef" | "poseCustomRequirement",
    value: string,
  ) => {
    setScalar(key, value)
    const field =
      key === "poseBgRef"
        ? "bgRef"
        : key === "posePropRef"
          ? "propRef"
          : key === "poseRatioRef"
            ? "ratioRef"
            : key === "poseHeadRef"
              ? "headRef"
              : "customRequirement"
    const nextOptions = { ...options, [field]: value } as PosePromptOptions
    if (promptManualRef.current) {
      // 底部提示词被手改过：不覆盖用户原文，只提示需要点「提示词更新」；
      // 生成前 creativeAigc 会把自定义要求强制并入请求，保证不会丢。
      setOptionsDirty(true)
      return
    }
    setScalar("prompt", buildPosePrompt(promptState, nextOptions))
    setOptionsDirty(false)
  }

  const applyPoseOptions = async () => {
    const ratioSource = options.ratioRef === "pose"
      ? (poseItems[0]?.file || poseItems[0]?.previewUrl)
      : (person?.file || person?.previewUrl)
    let snapped = ""
    if (ratioSource) {
      setMeasuringRatio(true)
      try {
        const dims = await measurePoseImageSize(ratioSource)
        if (dims) snapped = snapPoseAspectRatio(dims.width, dims.height)
      } finally {
        setMeasuringRatio(false)
      }
    }
    const ratioText = snapped || options.ratioText || ""
    if (snapped) setScalar("poseAspectRatio", snapped)
    setScalar("poseRatioText", ratioText)
    promptManualRef.current = false
    setScalar("prompt", buildPosePrompt(promptState, { ...options, ratioText }))
    setOptionsDirty(false)
    setJustUpdated(true)
  }

  const poseModelSlug = resolveCreativeSlug(
    String(scalars.poseModel ?? "seedream5.5"), "image", CREATIVE_MODEL_DEFS,
  )
  const poseResolution = normalizeCreativeResolution(String(scalars.poseResolution ?? "2k"))
  // 切模型后旧分辨率档位可能不受支持（如 v5-flash 无 4K），归位到 2k
  useEffect(() => {
    const r = normalizeCreativeResolution(String(scalars.poseResolution ?? "2k"))
    if (!creativeResolutionOptions(poseModelSlug).includes(r)) setScalar("poseResolution", "2k")
  }, [poseModelSlug, scalars.poseResolution, setScalar])

  // 真实报价：每张姿势参考图 = 1 次模型调用，按输出分辨率 + 每次输入图张数计价
  const creativePrice = useCreativePrice(
    poseItems.length > 0
      ? {
          toolKey: "pose-transfer",
          imageCount: poseItems.length,
          inputImageCount: Math.max(1, availableRefs.length),
          model: poseModelSlug,
          resolution: poseResolution,
          aspectRatio: normalizeCreativeAspectRatio(scalars.poseAspectRatio ?? "auto"),
        }
      : null,
  )
  const priceLabel = creativePrice.totalText
  const priceAmount = creativePrice.totalCredits != null
    ? `${creativePrice.estimated ? "≈" : ""}${creativePrice.totalCredits}积分`
    : null

  useEffect(() => {
    if (creativePrice.unitPrice == null) return
    rememberToolQuote("pose-transfer", { unitPrice: creativePrice.unitPrice, model: poseModelSlug })
  }, [creativePrice.unitPrice, poseModelSlug])

  const refOptions: Array<{ value: PoseRefSource; label: string; refNo: number }> = [
    { value: "pose", label: POSE_REF_SOURCE_LABEL.pose, refNo: refNumbers.pose },
    { value: "person", label: POSE_REF_SOURCE_LABEL.person, refNo: refNumbers.person },
  ]
  const headOptions: Array<{ value: "person" | "model"; label: string; refNo: number }> = [
    { value: "person", label: "人物图", refNo: refNumbers.person },
    { value: "model", label: "形象图", refNo: refNumbers.model },
  ]

  return (
    <div className="!mt-0 flex h-[calc(100vh-108px)] flex-col overflow-hidden bg-[#FAFAF7] lg:h-[calc(100vh-116px)]">
      <div className="flex min-h-0 flex-1 items-stretch">
        {/* ============ 左：参数面板 ============ */}
        <div className={cn("flex shrink-0 flex-col border-r border-[#ECEBE4] bg-white", PARAM_PANEL_WIDTH_CLASS)}>
          <div className={cn(HINT_BAR, "m-3")}>
            <span className="mt-[2px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-[#C6AE79]">
              <span className="text-[8px] font-bold leading-none">i</span>
            </span>
            <span>
              {poseItems.length > 0
                ? `已上传 ${poseItems.length} 张姿势参考图，将生成 ${poseItems.length} 张成片。`
                : "上传姿势参考图与人物图即可生成"}
            </span>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-4">
            <div className="grid grid-cols-2 gap-2">
              {/* 姿势参考图（多图批量） */}
              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 flex items-center justify-between gap-1">
                  <div className="text-[13px] font-semibold text-foreground">
                    <span className="text-destructive">*</span> 姿势参考图
                  </div>
                  {promptState.hasPose && (
                    <span className="rounded bg-[#F8F2E5] px-1.5 py-0.5 text-[10px] font-medium text-[#8A6B33]">@图{poseRefNumber}</span>
                  )}
                </div>
                <MultiImageUploader
                  label=""
                  items={poseItems}
                  maxCount={8}
                  badgeConstant={poseRefNumber || 1}
                  hint="可上传多张姿势参考图，分别生成"
                  onChange={onPoseItemsChange}
                  onUpload={onPoseUpload}
                  onClearAll={() => onPoseItemsChange([])}
                  onPickLibrary={() => setPicker({ open: true, category: "pose", target: "pose" })}
                  libraryLabel="从历史记录导入"
                />
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">可传多张，按张批量生成</p>
              </div>

              {/* 人物图（单张） */}
              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 flex items-center justify-between gap-1">
                  <div className="text-[13px] font-semibold text-foreground">
                    <span className="text-destructive">*</span> 人物图
                  </div>
                  {promptState.hasPerson && (
                    <span className="rounded bg-[#F8F2E5] px-1.5 py-0.5 text-[10px] font-medium text-[#8A6B33]">@图{personRefNumber}</span>
                  )}
                </div>
                <DropUploadBox
                  label="人物图"
                  compact
                  value={person?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("personImage", f)}
                  onPickLibrary={() => setPicker({ open: true, category: "person", target: "person" })}
                />
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">保留穿搭与身材</p>
              </div>

              {/* 模特形象图（可选，单张，整行） */}
              <div className="col-span-2 rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="flex items-center gap-3">
                  <div className="w-[104px] shrink-0">
                    <DropUploadBox
                      label="形象图"
                      compact
                      badge={promptState.hasModel ? modelRefNumber : undefined}
                      value={model?.previewUrl ?? null}
                      onChange={(f) => handleSlotChange("modelImage", f)}
                      onPickLibrary={() => setPicker({ open: true, category: "person", target: "model" })}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <div className="text-[13px] font-semibold text-foreground">
                        模特形象图
                        <span className="ml-1.5 rounded bg-[#F1EFE8] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">可选</span>
                      </div>
                      {promptState.hasModel && (
                        <span className="rounded bg-[#F8F2E5] px-1.5 py-0.5 text-[10px] font-medium text-[#8A6B33]">@图{modelRefNumber}</span>
                      )}
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                      上传后五官、发型参照此图；不上传沿用人物图
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* 参照选项：背景与道具 / 画幅比例 / 头上配饰 / 自定义要求 + 提示词更新 */}
            <div className="rounded-xl border border-[#E8D9BC] bg-[#FCFAF5] p-3">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#B98A3E]" />
                  参照与出图选项
                </div>
                {optionsDirty && (
                  <span className="text-[10px] text-[#8A6B33]">提示词已手动修改，点「提示词更新」应用选项</span>
                )}
              </div>
              <div className="space-y-2.5">
                <PoseChoiceRadioGroup
                  label="背景参照"
                  value={options.bgRef}
                  onChange={(v) => updateOption("poseBgRef", v)}
                  options={refOptions}
                />
                <PoseChoiceRadioGroup
                  label="道具参照"
                  value={options.propRef}
                  onChange={(v) => updateOption("posePropRef", v)}
                  options={refOptions}
                />
                <PoseChoiceRadioGroup
                  label="图片比例参照"
                  value={options.ratioRef}
                  onChange={(v) => updateOption("poseRatioRef", v)}
                  options={refOptions}
                />
                {promptState.hasModel && (
                  <PoseChoiceRadioGroup
                    label="头上配饰参照"
                    value={options.headRef}
                    onChange={(v) => updateOption("poseHeadRef", v)}
                    options={headOptions}
                  />
                )}
                <div>
                  <div className="mb-1 flex items-baseline justify-between gap-2">
                    <span className="text-[11px] font-medium text-foreground/90">自定义要求</span>
                    <span className="truncate text-[10px] text-muted-foreground">输入 @ 引用图片</span>
                  </div>
                  <div className="rounded-lg border border-[#E5E4DC] bg-white transition-colors focus-within:border-[#C6AE79]">
                    <PromptEditable
                      hideActions
                      value={options.customRequirement ?? ""}
                      onChange={(v) => updateOption("poseCustomRequirement", v)}
                      availableRefs={availableRefs}
                      refImages={refImages}
                      emptyHint="可选，输入 @ 引用图片"
                      emptyHintClassName="p-2.5 leading-relaxed"
                      editorClassName="max-h-[92px] min-h-[54px] w-full overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-2.5 py-1.5 text-[11px] leading-relaxed text-foreground outline-none"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={measuringRatio || !canRun}
                  onClick={() => void applyPoseOptions()}
                  className="flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-[#C6AE79] bg-[#F8F2E5] text-[11px] font-semibold text-[#8A6B33] transition-colors hover:bg-[#F1E6CE] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {justUpdated ? <Check className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  {measuringRatio ? "正在识别比例…" : justUpdated ? "提示词已更新" : "更新提示词"}
                </button>
              </div>
            </div>
          </div>

          {/* 底部生成栏：提示词 + 模型/比例/分辨率 + 生成按钮 合在一个框内（与换脸换背景一致） */}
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
                emptyHint={poseRefHint(promptState)}
                regenerateDefault={autoPrompt}
              />
              <div className="flex flex-nowrap items-center gap-1.5 border-t border-[#E5E4DC] px-2 py-1.5">
                <Select
                  value={CREATIVE_MODEL_DEFS.some((m) => m.id === String(scalars.poseModel ?? "")) ? String(scalars.poseModel) : "seedream5.5"}
                  onValueChange={(v) => setScalar("poseModel", v)}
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
                  ratio={scalars.poseAspectRatio ?? "auto"}
                  onRatioChange={(v) => {
                    setScalar("poseAspectRatio", v)
                    setScalar("poseRatioText", v === "auto" ? "" : v)
                    if (promptManualRef.current) {
                      setOptionsDirty(true)
                    } else {
                      setScalar("prompt", buildPosePrompt(promptState, { ...options, ratioText: v === "auto" ? "" : v }))
                    }
                  }}
                  resolution={poseResolution}
                  onResolutionChange={(v) => setScalar("poseResolution", v)}
                  resolutionOptions={creativeResolutionOptions(poseModelSlug)}
                />
                <button
                  type="button"
                  disabled={!canRun || !p.canGenerate}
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
            {refLabel && (
              <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">{refLabel}</p>
            )}
            <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
              {creativePrice.loading && creativePrice.totalText == null
                ? "正在查询本次消耗…"
                : creativePrice.totalText
                  ? `本次预计消耗 ${creativePrice.totalText}${creativePrice.estimated ? "（预估）" : ""}，以实际调用为准`
                  : ""}
            </p>
            {p.errorMsg && !p.isGenerating && (
              <div className="mt-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-snug text-destructive">
                {p.errorMsg}
              </div>
            )}
          </div>
        </div>

        {/* ============ 中：批次结果列表 ============ */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <BatchResultPanel
              p={p}
              filterToolKey="pose-transfer"
              selectedTaskId={selectedTaskId}
              locateNonce={locateNonce}
            />
          </div>
        </div>

        {/* ============ 右：最近任务栏 ============ */}
        <div className={cn("shrink-0 border-l border-[#ECEBE4] bg-white", RECENT_TASKS_RAIL_WIDTH_CLASS)}>
          <RecentTasks
            p={p}
            filterToolKey="pose-transfer"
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
          category={picker.category || undefined}
          onClose={() => setPicker({ open: false, category: null, target: null })}
          onPick={(file) => {
            if (picker.target === "pose") {
              void addMultiSlotFiles("poseImages", [file])
            } else if (picker.target === "person") {
              handleSlotChange("personImage", file)
            } else if (picker.target === "model") {
              handleSlotChange("modelImage", file)
            }
            setPicker({ open: false, category: null, target: null })
          }}
        />
      </div>
    </div>
  )
}
