import { useEffect, useRef, useState } from "react"
import { Info, CalendarDays, ListChecks, Wand2 } from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SEEDREAM_MODEL_DEFS, resolveCreativeSlug } from "@/config/creativeModels"
import {
  buildFacePrompt, faceAvailableRefs, faceImageRoles, faceRefHint, faceRefLabel, faceRefNumbers,
  FACE_PROMPT_TEMPLATE,
} from "@/config/facePromptTemplate"
import { PromptTemplateEditor } from "@/components/workbench/outfit-change/PromptTemplateEditor"
import { BatchResultPanel } from "@/components/workbench/outfit-change/BatchResultPanel"
import { RecentTasks } from "@/components/workbench/common/RecentTasks"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { HINT_BAR } from "@/components/workbench/common/uploadTheme"
import { PARAM_PANEL_WIDTH_CLASS, RECENT_TASKS_RAIL_WIDTH_CLASS } from "@/components/workbench/common/layoutTheme"
import { cn } from "@/lib/utils"
import { useCreativePrice } from "@/lib/creativePrice"
import { rememberToolQuote } from "@/lib/usageLog"
import { CREATIVE_RESOLUTION_LABELS, creativeResolutionOptions, normalizeCreativeResolution } from "@/config/creativeApi"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"

interface Props {
  p: WorkbenchProps
}

type PickTarget = "poseBg" | "person" | "background" | null

/**
 * 换脸换背景工作台 —— 按格调大师「换头换背景」页的板块内部排版复刻（视觉沿用本平台配色）：
 * 左参数面板（上传原图多图 / 选择模特 / 背景参考图单张 / 生成栏）
 * + 中间批次结果列表 + 最右侧最近任务栏。
 * 上传项严格对齐参考站，不再保留原项目自带的「其他角度」槽位。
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
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "face-swap" } }))

  const poseBgItems: SlotItem[] = multiSlots.poseBgImages || []
  const person = getSlot("personImage")
  const background = getSlot("backgroundImage")

  const onPoseBgChange = (items: SlotItem[]) => setMultiSlotItems("poseBgImages", items)
  const onPoseBgUpload = (files: File[]) => {
    void addMultiSlotFiles("poseBgImages", files)
  }

  // 提示词随上传状态生成，编号 = 实际送进模型的图片顺序（背景 → 原图 → 模特）：
  // 三图齐全 @图1 背景 / @图2 原图 / @图3 模特；缺背景则 @图1 原图 / @图2 模特，
  // 且只输出换脸那一段；缺模特则只输出换背景那三段。
  // 用户手动编辑或清除后不再被自动覆盖，直到点「重新生成」。
  const promptState = {
    hasReference: poseBgItems.length > 0,
    hasModel: Boolean(person?.previewUrl),
    hasBackground: Boolean(background?.previewUrl),
  }
  const autoPrompt = buildFacePrompt(promptState)
  const availableRefs = faceAvailableRefs(promptState)
  const originalRefNumber = faceRefNumbers(promptState).original
  // 提示词 chip 里的缩略图：按 faceImageRoles 的实际送图顺序取对应已上传图
  const refImages: Record<number, string> = {}
  faceImageRoles(promptState).forEach((role, i) => {
    const url =
      role === "background" ? background?.previewUrl
      : role === "model" ? person?.previewUrl
      : poseBgItems[0]?.previewUrl
    if (url) refImages[i + 1] = url
  })
  const refLabel = faceRefLabel(promptState)
  const canRun = promptState.hasReference && (promptState.hasModel || promptState.hasBackground)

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

  const isLocalRuntime = (p.effectiveRuntimeMode || p.runtimeMode) === "local"
  const faceModelSlug = resolveCreativeSlug(
    String(scalars.faceModel ?? "seedream5.5"), "image", SEEDREAM_MODEL_DEFS,
  )
  // 切模型后旧分辨率档位可能不受支持（如 v5-flash 无 4K），归位到 2k
  useEffect(() => {
    const r = normalizeCreativeResolution(String(scalars.faceResolution ?? "2k"))
    if (!creativeResolutionOptions(faceModelSlug).includes(r)) setScalar("faceResolution", "2k")
  }, [faceModelSlug, scalars.faceResolution, setScalar])
  // 真实报价：官方价格表按输出像素档位 + 输入图张数计价，换脸仅云端链路参与计价。
  // availableRefs 即每次调用实际传入的参考图（原图 / 模特 / 背景参考图）数量。
  const faceResolution = normalizeCreativeResolution(String(scalars.faceResolution ?? "2k"))
  const creativePrice = useCreativePrice(
    !isLocalRuntime && poseBgItems.length > 0
      ? {
          toolKey: "face-swap",
          imageCount: poseBgItems.length,
          inputImageCount: Math.max(1, availableRefs.length),
          model: faceModelSlug,
          resolution: faceResolution,
        }
      : null,
  )
  const priceLabel = isLocalRuntime ? null : creativePrice.totalText
  // 按钮上只显示金额（¥0.33），不显示「/ 1 张」，避免按钮过长排不进一行
  const priceAmount = priceLabel ? priceLabel.split("/")[0].trim() : null

  // 记住当前实时报价（元/张）：任务结束时按成片张数折算本次消耗
  useEffect(() => {
    if (isLocalRuntime || creativePrice.unitPrice == null) return
    rememberToolQuote("face-swap", { unitPrice: creativePrice.unitPrice, model: faceModelSlug })
  }, [isLocalRuntime, creativePrice.unitPrice, faceModelSlug])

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
              {poseBgItems.length > 0
                ? `已上传 ${poseBgItems.length} 张原图，将分别创建批量任务。`
                : "可上传多张原图：每张原图分别创建一个批量任务。"}
            </span>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-4">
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
                  // 空态用大块上传区（图标 + 文案 + 蓝色导入入口），与格调大师一致；
                  // 不再用一排小「+ 参考图」方格，避免出现「旧设计」的空框。
                  badgeConstant={originalRefNumber || 1}
                  hint="可上传多张原图，分别创建批量任务"
                  onChange={onPoseBgChange}
                  onUpload={onPoseBgUpload}
                  onClearAll={() => onPoseBgChange([])}
                  onPickLibrary={() => setPicker({ open: true, category: "pose", target: "poseBg" })}
                  libraryLabel="从历史记录导入"
                />
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                  可上传多图批量处理
                </p>
              </div>

              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">选择模特</div>
                <div className="w-[104px]">
                  <DropUploadBox
                    label="模特图"
                    compact
                    value={person?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("personImage", f)}
                    onPickLibrary={() => setPicker({ open: true, category: "person", target: "person" })}
                  />
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                  上传要替换的人物脸部照片
                </p>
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
                <span className="pb-1.5 text-muted-foreground">自动设计</span>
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

          {/* 底部生成栏：提示词 + 模型/分辨率 + 生成按钮 合在一个框内（格调大师排版） */}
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
                emptyHint={faceRefHint(promptState)}
                regenerateDefault={autoPrompt || FACE_PROMPT_TEMPLATE}
              />
              <div className="flex flex-nowrap items-center gap-1.5 border-t border-[#E5E4DC] px-2 py-1.5">
                <Select
                  value={SEEDREAM_MODEL_DEFS.some((m) => m.id === String(scalars.faceModel ?? "")) ? String(scalars.faceModel) : "seedream5.5"}
                  onValueChange={(v) => setScalar("faceModel", v)}
                >
                  <SelectTrigger className="h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SEEDREAM_MODEL_DEFS.map((m) => (
                      <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={faceResolution}
                  onValueChange={(v) => setScalar("faceResolution", v)}
                >
                  <SelectTrigger className="h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {creativeResolutionOptions(faceModelSlug).map((r) => (
                      <SelectItem key={r} value={r}>{CREATIVE_RESOLUTION_LABELS[r]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <button
                  type="button"
                  disabled={!canRun || p.isGenerating || !p.canGenerate}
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
              {isLocalRuntime
                ? "本机生成走本地 ComfyUI 工作流（模型选择仅云端生效），不计费；只换背景需切换云端"
                : creativePrice.loading
                  ? "正在查询本次消耗…"
                  : creativePrice.totalText
                    ? `本次预计消耗 ${creativePrice.totalText}（按分辨率与参考图数实时计价，最终以实际调用为准）`
                    : promptState.hasModel && promptState.hasBackground
                      ? "云端同时换脸 + 换背景，按所选模型调用 RunningHub API"
                      : promptState.hasBackground
                        ? "云端只换背景（不生成换脸段落），按所选模型调用 RunningHub API"
                        : "云端只换脸（不生成换背景段落），按所选模型调用 RunningHub API"}
            </p>
            {p.errorMsg && !p.isGenerating && (
              <div className="mt-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-snug text-destructive">
                {p.errorMsg}
              </div>
            )}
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
            <BatchResultPanel
              p={p}
              filterToolKey="face-swap"
              selectedTaskId={selectedTaskId}
              locateNonce={locateNonce}
            />
          </div>
        </div>

        {/* ============ 右：最近任务栏 ============ */}
        <div className={cn("shrink-0 border-l border-[#ECEBE4] bg-white", RECENT_TASKS_RAIL_WIDTH_CLASS)}>
          <RecentTasks
            p={p}
            filterToolKey="face-swap"
            activeTaskIdOverride={selectedTaskId}
            onSelectTask={locateTask}
            onNewTask={() => setSelectedTaskId(null)}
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
            }
            setPicker({ open: false, category: null, target: null })
          }}
        />
      </div>
    </div>
  )
}
