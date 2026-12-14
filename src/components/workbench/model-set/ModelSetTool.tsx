import { useEffect, useMemo, useState } from "react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { BatchResultPanel } from "@/components/workbench/outfit-change/BatchResultPanel"
import { RecentTasks } from "@/components/workbench/common/RecentTasks"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { HINT_BAR } from "@/components/workbench/common/uploadTheme"
import { PARAM_PANEL_WIDTH_CLASS, RECENT_TASKS_RAIL_WIDTH_CLASS } from "@/components/workbench/common/layoutTheme"
import { useCreativePrice } from "@/lib/creativePrice"
import { CREATIVE_RESOLUTION_LABELS, creativeResolutionOptions, normalizeCreativeResolution } from "@/config/creativeApi"
import { SEEDREAM_MODEL_DEFS, resolveCreativeSlug } from "@/config/creativeModels"
import {
  MODEL_SET_AGES,
  MODEL_SET_ANGLES,
  MODEL_SET_BG_MODES,
  MODEL_SET_COUNT_OPTIONS,
  MODEL_SET_GARMENT_GENDERS,
  MODEL_SET_GARMENT_TYPES,
  MODEL_SET_MAX_GARMENTS,
  MODEL_SET_MODEL_GENDERS,
  calcModelSetPlan,
} from "@/config/modelSet"
import { cn } from "@/lib/utils"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { Info, Wand2 } from "lucide-react"

interface Props {
  p: WorkbenchProps
}

const RATIO_OPTIONS = ["3:4", "4:5", "1:1", "9:16", "16:9", "4:3"]

/** 小号属性下拉：面板窄，三个一行也要塞得下 */
const MINI_TRIGGER =
  "h-6 min-w-0 flex-1 rounded-md border-[#E5E4DC] bg-white px-1.5 text-[10px] [&>span]:truncate [&>svg]:h-3 [&>svg]:w-3"

/**
 * 模特套图 —— 对照格调「模特套图」页：
 * 左参数面板（服装 / 模特 / 套图参考 / 背景方式 / 角度张数 / 提示词 / 生成栏）
 * + 中间批次结果流 + 右侧最近任务栏。
 * 生成链路走 creativeAigc 的纯 AIGC 计划（每张服装图 × 每个角度张数 = 一次调用）。
 */
export function ModelSetTool({ p }: Props) {
  const { slots, multiSlots, scalars, setScalar, handleSlotChange, addMultiSlotFiles, setMultiSlotItems } = p
  const [picker, setPicker] = useState<{
    open: boolean
    target: "model" | "setRef" | "garment" | null
  }>({ open: false, target: null })
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [locateNonce, setLocateNonce] = useState(0)

  useEffect(() => {
    if (p.isGenerating) {
      setSelectedTaskId(null)
      setLocateNonce(0)
    }
  }, [p.isGenerating])

  // 首次进入补齐默认参数（历史任务回填过的不覆盖）
  useEffect(() => {
    if (!scalars.msModel) setScalar("msModel", "seedream5.5")
    if (!scalars.msRatio) setScalar("msRatio", "3:4")
    if (!scalars.msResolution) setScalar("msResolution", "2k")
    if (!scalars.msGarmentType) setScalar("msGarmentType", "套装")
    if (!scalars.msGarmentGender) setScalar("msGarmentGender", "女装")
    if (!scalars.msGarmentAge) setScalar("msGarmentAge", "青年")
    if (!scalars.msModelGender) setScalar("msModelGender", "女")
    if (!scalars.msModelAge) setScalar("msModelAge", "青年")
    if (!scalars.msBgMode) setScalar("msBgMode", "keep")
    if (scalars.msFrontCount == null) setScalar("msFrontCount", "3")
    if (scalars.msSideCount == null) setScalar("msSideCount", "1")
    if (scalars.msBackCount == null) setScalar("msBackCount", "1")
  }, [scalars, setScalar])

  const garmentItems: SlotItem[] = multiSlots.garmentImages || []
  const modelSlot = slots.modelImage
  const setRefSlot = slots.setRefImage
  const hasModel = Boolean(modelSlot?.previewUrl || modelSlot?.file)
  const hasSetRef = Boolean(setRefSlot?.previewUrl || setRefSlot?.file)
  const isLocalRuntime = (p.effectiveRuntimeMode || p.runtimeMode) === "local"

  const plan = useMemo(() => calcModelSetPlan(garmentItems.length, scalars), [garmentItems.length, scalars])

  const modelSlug = resolveCreativeSlug(
    String(scalars.msModel ?? "seedream5.5"), "image", SEEDREAM_MODEL_DEFS,
  )
  const resolution = normalizeCreativeResolution(String(scalars.msResolution ?? "2k"))
  useEffect(() => {
    if (!creativeResolutionOptions(modelSlug).includes(resolution)) setScalar("msResolution", "2k")
  }, [modelSlug, resolution, setScalar])

  const creativePrice = useCreativePrice(
    !isLocalRuntime && plan.totalImages > 0
      ? {
          toolKey: "model-set",
          imageCount: plan.totalImages,
          inputImageCount: hasSetRef ? 3 : 2,
          model: modelSlug,
          resolution,
          aspectRatio: String(scalars.msRatio ?? "3:4"),
        }
      : null,
  )
  const priceLabel = isLocalRuntime ? null : creativePrice.totalText
  const priceAmount = priceLabel ? priceLabel.split("/")[0].trim() : null

  const bgMode = MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode ?? "keep")) || MODEL_SET_BG_MODES[0]

  const locateTask = (id: string) => {
    setSelectedTaskId(id)
    setLocateNonce((n) => n + 1)
  }
  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "model-set" } }))

  const setCount = (key: "msFrontCount" | "msSideCount" | "msBackCount", v: string) => setScalar(key, v)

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
              {plan.garmentCount > 0
                ? `已上传 ${plan.garmentCount} 张服装，将分别创建 ${plan.garmentCount} 个套图任务，每个任务出 ${plan.perGarment} 张。`
                : "可上传多张服装/原图，提交后，每张服装/原图将分别创建一个任务。"}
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
                    {garmentItems.length}/{MODEL_SET_MAX_GARMENTS}
                  </span>
                </div>
                <MultiImageUploader
                  label=""
                  items={garmentItems}
                  maxCount={MODEL_SET_MAX_GARMENTS}
                  badgeConstant={1}
                  hint="请上传同一套服装的多张图（正面 / 背面 / 细节）。"
                  onChange={(items) => setMultiSlotItems("garmentImages", items)}
                  onUpload={(files) => void addMultiSlotFiles("garmentImages", files)}
                  onClearAll={() => setMultiSlotItems("garmentImages", [])}
                  onPickLibrary={() => setPicker({ open: true, target: "garment" })}
                  libraryLabel="从历史记录导入"
                />
                <div className="mt-2 flex items-center gap-1">
                  <Select
                    value={String(scalars.msGarmentType ?? "套装")}
                    onValueChange={(v) => setScalar("msGarmentType", v)}
                  >
                    <SelectTrigger className={MINI_TRIGGER}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MODEL_SET_GARMENT_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={String(scalars.msGarmentGender ?? "女装")}
                    onValueChange={(v) => setScalar("msGarmentGender", v)}
                  >
                    <SelectTrigger className={MINI_TRIGGER}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MODEL_SET_GARMENT_GENDERS.map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={String(scalars.msGarmentAge ?? "青年")}
                    onValueChange={(v) => setScalar("msGarmentAge", v)}
                  >
                    <SelectTrigger className={MINI_TRIGGER}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MODEL_SET_AGES.map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">
                  <span className="text-destructive">*</span> 选择模特
                </div>
                <div className="w-[104px]">
                  <DropUploadBox
                    label="模特图"
                    compact
                    badge={2}
                    value={modelSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("modelImage", f)}
                    onPickLibrary={() => setPicker({ open: true, target: "model" })}
                  />
                </div>
                <div className="mt-2 flex items-center gap-1">
                  <Select
                    value={String(scalars.msModelGender ?? "女")}
                    onValueChange={(v) => setScalar("msModelGender", v)}
                  >
                    <SelectTrigger className={MINI_TRIGGER}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MODEL_SET_MODEL_GENDERS.map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={String(scalars.msModelAge ?? "青年")}
                    onValueChange={(v) => setScalar("msModelAge", v)}
                  >
                    <SelectTrigger className={MINI_TRIGGER}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {MODEL_SET_AGES.map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* 套图参考图（选填） */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 text-[13px] font-semibold text-foreground">
                上传套图参考图
                <span className="ml-1 text-[11px] font-normal text-muted-foreground">（选填）</span>
              </div>
              <div className="w-[104px]">
                <DropUploadBox
                  label="套图参考图"
                  compact
                  badge={hasSetRef ? 3 : undefined}
                  value={setRefSlot?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("setRefImage", f)}
                  onPickLibrary={() => setPicker({ open: true, target: "setRef" })}
                />
              </div>
            </div>

            {/* 选择方式：背景处理（三档横排，对齐格调） */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 text-[13px] font-semibold text-foreground">选择方式</div>
              <div className="grid grid-cols-3 gap-1.5">
                {MODEL_SET_BG_MODES.map((m) => {
                  const active = bgMode.value === m.value
                  return (
                    <button
                      key={m.value}
                      type="button"
                      title={m.hint}
                      onClick={() => setScalar("msBgMode", m.value)}
                      className={cn(
                        "flex items-start gap-1.5 rounded-lg border px-1.5 py-1.5 text-left transition-colors",
                        active
                          ? "border-[#D9C49A] bg-[#FBF7ED]"
                          : "border-[#E7E6DF] bg-white hover:border-[#D9C49A]",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-[2px] flex h-3 w-3 shrink-0 items-center justify-center rounded-full border",
                          active ? "border-[#B98A3E]" : "border-[#C9C7BE]",
                        )}
                      >
                        {active && <span className="h-1.5 w-1.5 rounded-full bg-[#B98A3E]" />}
                      </span>
                      <span className="min-w-0 text-[10.5px] leading-[1.35] text-foreground/85">
                        {m.label}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 生成图角度 */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-foreground">选择生成图角度</div>
                <span className="text-[10px] leading-snug text-muted-foreground">
                  生成图角度需与上传模特图的角度一致
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {MODEL_SET_ANGLES.map((angle) => {
                  const key = (
                    angle.key === "front" ? "msFrontCount" : angle.key === "side" ? "msSideCount" : "msBackCount"
                  ) as "msFrontCount" | "msSideCount" | "msBackCount"
                  const value = String(scalars[key] ?? "0")
                  return (
                    <div
                      key={angle.key}
                      className="rounded-lg border border-[#E7E6DF] bg-white px-1.5 py-1.5"
                      title={angle.prompt}
                    >
                      <div className="mb-1 text-[10.5px] text-muted-foreground">{angle.label}</div>
                      <Select value={value} onValueChange={(v) => setCount(key, v)}>
                        <SelectTrigger className="h-6 w-full rounded-md border-[#E5E4DC] bg-white px-1.5 text-[10px] [&>svg]:h-3 [&>svg]:w-3">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MODEL_SET_COUNT_OPTIONS.map((n) => (
                            <SelectItem key={n} value={String(n)}>{n}张</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 底部生成栏 */}
          <div className="shrink-0 border-t border-[#ECEBE4] bg-white p-3">
            <div className="rounded-xl border border-[#E5E4DC] bg-[#FAFAF7]">
              <textarea
                value={String(scalars.prompt ?? "")}
                onChange={(e) => setScalar("prompt", e.target.value)}
                rows={2}
                placeholder="请输入您的需求，例如模特姿势幅度大一些等"
                className="block w-full resize-none bg-transparent px-3 py-2.5 text-[12px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/70"
              />
              <div className="flex flex-nowrap items-center gap-1.5 border-t border-[#E5E4DC] px-2 py-1.5">
                <span
                  className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-muted-foreground"
                  title="云端按实际调用计费，生成结果以实际出图为准"
                >
                  免责声明 <Info className="h-3 w-3" />
                </span>
                <Select
                  value={SEEDREAM_MODEL_DEFS.some((m) => m.id === String(scalars.msModel ?? "")) ? String(scalars.msModel) : "seedream5.5"}
                  onValueChange={(v) => setScalar("msModel", v)}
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
                  value={String(scalars.msRatio ?? "3:4")}
                  onValueChange={(v) => setScalar("msRatio", v)}
                >
                  <SelectTrigger className="h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RATIO_OPTIONS.map((r) => (
                      <SelectItem key={r} value={r}>{r}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={resolution}
                  onValueChange={(v) => setScalar("msResolution", v)}
                >
                  <SelectTrigger className="h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {creativeResolutionOptions(modelSlug).map((r) => (
                      <SelectItem key={r} value={r}>{CREATIVE_RESOLUTION_LABELS[r]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="shrink-0 rounded-md bg-[#EFEDE5] px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                  {plan.totalImages}张
                </span>
                <button
                  type="button"
                  disabled={!plan.totalImages || !hasModel || garmentItems.length === 0 || p.isGenerating || !p.canGenerate}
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
            <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
              {isLocalRuntime
                ? "模特套图只支持云端生成，请在顶部切换到「云端」"
                : creativePrice.loading
                  ? "正在查询本次消耗…"
                  : creativePrice.totalText
                    ? `本次预计消耗 ${creativePrice.totalText}（按服装张数与角度张数实时计价，最终以实际调用为准）`
                    : "云端按所选模型调用 RunningHub API，费用以实际调用结算"}
            </p>
          </div>
        </div>

        {/* ============ 中：批次结果列表 ============ */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <BatchResultPanel
              p={p}
              filterToolKey="model-set"
              selectedTaskId={selectedTaskId}
              locateNonce={locateNonce}
            />
          </div>
        </div>

        {/* ============ 右：最近任务栏 ============ */}
        <div className={cn("shrink-0 border-l border-[#ECEBE4] bg-white", RECENT_TASKS_RAIL_WIDTH_CLASS)}>
          <RecentTasks
            p={p}
            filterToolKey="model-set"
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
          kind="generated"
          title="选择图片"
          onClose={() => setPicker({ open: false, target: null })}
          onPick={(file) => {
            if (picker.target === "garment") void addMultiSlotFiles("garmentImages", [file])
            else if (picker.target === "model") handleSlotChange("modelImage", file)
            else if (picker.target === "setRef") handleSlotChange("setRefImage", file)
            setPicker({ open: false, target: null })
          }}
        />
      </div>
    </div>
  )
}
