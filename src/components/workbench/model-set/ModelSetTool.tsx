import { useEffect, useMemo, useRef, useState } from "react"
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
import { rememberToolQuote } from "@/lib/usageLog"
import { creativeResolutionOptions, normalizeCreativeAspectRatio, normalizeCreativeResolution } from "@/config/creativeApi"
import { CreativeOutputSettings } from "@/components/workbench/common/CreativeOutputSettings"
import { CREATIVE_MODEL_DEFS, resolveCreativeSlug } from "@/config/creativeModels"
import {
  MODEL_SET_ANGLES,
  MODEL_SET_BG_MODES,
  MODEL_SET_COUNT_OPTIONS,
  MODEL_SET_MAX_GARMENTS,
  MODEL_SET_VIEWPOINTS,
  buildModelSetPrompt,
  calcModelSetPlan,
  modelSetInputImageCount,
  modelSetViewsFor,
  resolveModelSetProfile,
  type ModelSetAngleKey,
} from "@/config/modelSet"
import { getModelSetRecognitionError, recognizeModelSetImages } from "@/lib/modelSetRecognize"
import { cn } from "@/lib/utils"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { Wand2 } from "lucide-react"

interface Props {
  p: WorkbenchProps
}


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
  /** 「查看本次提示词」里预览哪个角度（侧面/背面才是真正有争议的那两张） */
  const [peekAngle, setPeekAngle] = useState<ModelSetAngleKey>("front")
  /** 自动识别（童装/成人、男/女、服装类型）状态，只读展示，不需要用户填 */
  const [recogStatus, setRecogStatus] = useState<"idle" | "loading" | "done" | "failed">("idle")
  const [recogError, setRecogError] = useState("")

  useEffect(() => {
    if (p.isGenerating) {
      setSelectedTaskId(null)
      setLocateNonce(0)
    }
  }, [p.isGenerating])

  // 首次进入补齐默认参数（历史任务回填过的不覆盖）
  useEffect(() => {
    if (!scalars.msModel) setScalar("msModel", "seedream5.0flash")
    if (!scalars.msRatio) setScalar("msRatio", "auto")
    if (!scalars.msResolution) setScalar("msResolution", "2k")
    if (!scalars.msBgMode) setScalar("msBgMode", "fixed")
    if (scalars.msFrontCount == null) setScalar("msFrontCount", "5")
    if (scalars.msSideCount == null) setScalar("msSideCount", "0")
    if (scalars.msBackCount == null) setScalar("msBackCount", "0")
  }, [scalars, setScalar])

  const garmentItems: SlotItem[] = multiSlots.garmentImages || []
  const modelSlot = slots.modelImage
  const setRefSlot = slots.setRefImage
  const hasModel = Boolean(modelSlot?.previewUrl || modelSlot?.file)
  const profile = resolveModelSetProfile(scalars)

  // 上传模特图 / 服装图后自动识别，结果直接写进参数（页面不再让用户手选分类）
  // setScalar 每次渲染都是新函数，不能放进依赖：否则识别写回 scalars 后 effect 重跑，
  // 状态被反复重置成「正在识别」，永远停不下来。
  const setScalarRef = useRef(setScalar)
  setScalarRef.current = setScalar
  const modelRecogSource = modelSlot?.file || modelSlot?.previewUrl || null
  const garmentRecogSource = garmentItems[0]?.file || garmentItems[0]?.previewUrl || null
  // 套图参考图只用来触发「重新判断」的刷新，不参与分类；分类始终看模特图 + 服装图。
  const setRefRecogSource = setRefSlot?.file || setRefSlot?.previewUrl || null
  useEffect(() => {
    if (!modelRecogSource) {
      setRecogStatus("idle")
      setRecogError("")
      return
    }
    let alive = true
    setRecogStatus("loading")
    setRecogError("")
    const timer = window.setTimeout(() => {
      void recognizeModelSetImages({ model: modelRecogSource, garment: garmentRecogSource }).then((r) => {
        if (!alive) return
        const apply = setScalarRef.current
        if (!r) {
          // 识别不可用：清空分类字段，提示词切到不假设人群的通用写法（不硬猜童装男童）
          apply("msModelGender", "")
          apply("msModelAge", "")
          apply("msGarmentType", "")
          apply("msGarmentGender", "")
          apply("msGarmentAge", "")
          setRecogError(getModelSetRecognitionError())
          setRecogStatus("failed")
          return
        }
        apply("msModelGender", r.modelGender)
        apply("msModelAge", r.modelAge)
        apply("msGarmentType", r.garmentType)
        apply("msGarmentGender", r.garmentGender)
        apply("msGarmentAge", r.garmentAge)
        setRecogStatus("done")
      })
    }, 250)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [modelRecogSource, garmentRecogSource, setRefRecogSource])

  const plan = useMemo(() => calcModelSetPlan(garmentItems.length, scalars), [garmentItems.length, scalars])

  const modelSlug = resolveCreativeSlug(
    String(scalars.msModel ?? "seedream5.0flash"), "image", CREATIVE_MODEL_DEFS,
  )
  const resolution = normalizeCreativeResolution(String(scalars.msResolution ?? "2k"))
  useEffect(() => {
    if (!creativeResolutionOptions(modelSlug).includes(resolution)) setScalar("msResolution", "2k")
  }, [modelSlug, resolution, setScalar])

  const creativePrice = useCreativePrice(
    plan.totalImages > 0
      ? {
          toolKey: "model-set",
          imageCount: plan.totalImages,
          inputImageCount: modelSetInputImageCount(true),
          model: modelSlug,
          resolution,
          aspectRatio: normalizeCreativeAspectRatio(scalars.msRatio),
        }
      : null,
  )
  const priceLabel = creativePrice.totalText
  // 记住当前实时报价（元/张）：任务结束后按成片张数折算本次消耗，写进「消耗记录」
  useEffect(() => {
    if (creativePrice.unitPrice == null) return
    rememberToolQuote("model-set", { unitPrice: creativePrice.unitPrice, model: modelSlug })
  }, [creativePrice.unitPrice, modelSlug])
  // 按钮里只放「≈22积分」这种紧凑写法：参数行要同时排 模型 / 比例 / 清晰度，
  // 带空格或「/ 2 张」会把分辨率挤成省略号。估算值前面加 ≈。
  const priceAmount = creativePrice.totalCredits != null
    ? `${creativePrice.estimated ? "≈" : ""}${creativePrice.totalCredits}积分`
    : null

  const bgMode = MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode ?? "fixed")) || MODEL_SET_BG_MODES[0]

  /** 预览：该角度按当前张数实际会发出的所有视角（张数为 0 时按 1 张演示） */
  const peekViews = useMemo(
    () => modelSetViewsFor(peekAngle, Math.max(1, plan.counts[peekAngle] || 0), scalars),
    [peekAngle, plan.counts, scalars],
  )
  const promptPreview = useMemo(
    () =>
      peekViews
        .map((v, i) => {
          const head = peekViews.length > 1 ? `—— 第 ${i + 1} 张 · ${v.label} ——\n` : ""
          return `${head}${buildModelSetPrompt(scalars, v)}`
        })
        .join("\n\n"),
    [peekViews, scalars],
  )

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
            <div className="grid grid-cols-2 items-start gap-2">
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
                  badgeConstant={2}
                  hint="请上传同一套服装的多张图（正面 / 背面 / 细节）。"
                  onChange={(items) => setMultiSlotItems("garmentImages", items)}
                  onUpload={(files) => void addMultiSlotFiles("garmentImages", files)}
                  onClearAll={() => setMultiSlotItems("garmentImages", [])}
                  onPickLibrary={() => setPicker({ open: true, target: "garment" })}
                  libraryLabel="从历史记录导入"
                />
              </div>

              <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
                <div className="mb-2 text-[13px] font-semibold text-foreground">
                  <span className="text-destructive">*</span> 选择模特
                </div>
                <div className="w-[104px]">
                  <DropUploadBox
                    label="模特图"
                    compact
                    badge={3}
                    value={modelSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("modelImage", f)}
                    onPickLibrary={() => setPicker({ open: true, target: "model" })}
                  />
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                  只用来定人脸与身材；姿势、机位、景别与背景以套图参考图为准
                </p>
              </div>
            </div>

            {/* 套图参考图：格调大师必填单张，姿势/道具/光影/构图全以它为准 */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-foreground">
                  <span className="text-destructive">*</span> 上传套图参考图
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">（单张）</span>
                </div>
                <span className="text-[10px] leading-snug text-muted-foreground">姿势 / 道具 / 光影 / 构图都参考它</span>
              </div>
              <div className="w-[128px]">
                <DropUploadBox
                  label="套图参考图"
                  compact
                  badge={1}
                  value={setRefSlot?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("setRefImage", f)}
                  onPickLibrary={() => setPicker({ open: true, target: "setRef" })}
                />
              </div>
              <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                生成图角度、构图、景别与穿搭层次都以这张参考图为准，只改变模特姿势；背景相似度在下面「选择方式」里调。
              </p>
            </div>

            {/* 自动识别：按模特图 / 服装图自动判断童装或成人、男孩或女孩、服装品类，只展示不让填 */}
            <div className="flex items-start gap-1.5 rounded-lg border border-[#EEEDE6] bg-[#F7F6F1] px-2.5 py-2 text-[10px] leading-snug text-muted-foreground">
              <span className="shrink-0 font-medium text-foreground/70">自动识别</span>
              <span>
                {recogStatus === "loading"
                  ? "正在识别模特与服装…"
                  : recogStatus === "failed"
                    ? `没能自动识别${recogError ? `（${recogError}）` : ""}，按通用提示词出图（不假定童装/成人与男女）`
                    : recogStatus === "done"
                      ? `已识别：${profile.title}${profile.garmentLabel ? ` · ${profile.garmentLabel}` : ""}（已自动写入提示词）`
                      : "上传模特图后自动判断人群与服装类型；识别不可用时按通用提示词出图，不需要手选"}
              </span>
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
                  生成图角度需与上传参考图的角度一致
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
                    title={MODEL_SET_VIEWPOINTS[angle.key].map((v) => v.label).join(" / ")}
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

            {/* 提示词透明化：把「到底给模型发了什么」直接摊给用户看 */}
            <details className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] px-2.5 py-2">
              <summary className="cursor-pointer select-none text-[12px] font-medium text-foreground/70">
                查看本次提示词
              </summary>
              <div className="mt-2 flex gap-1">
                {MODEL_SET_ANGLES.map((a) => (
                  <button
                    key={a.key}
                    type="button"
                    onClick={(e) => {
                      e.preventDefault()
                      setPeekAngle(a.key)
                    }}
                    className={cn(
                      "rounded-md border px-1.5 py-0.5 text-[10px] transition-colors",
                      peekAngle === a.key
                        ? "border-[#D9C49A] bg-[#FBF7ED] text-[#8A6A32]"
                        : "border-[#E7E6DF] bg-white text-muted-foreground hover:border-[#D9C49A]",
                    )}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
              <div className="mt-2 max-h-44 overflow-auto rounded-lg border border-[#E7E6DF] bg-white p-2">
                <div className="whitespace-pre-wrap break-words text-[10px] leading-[1.6] text-foreground/75">
                  {promptPreview}
                </div>
              </div>
              <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
图序：图1 套图参考（定构图/背景/光影）→ 图2 服装（定款式）→ 图3 模特（定人）。姿势按自动识别的人群与服装品类从内置姿势库匹配、按张数轮换（当前：{profile.title}）。
              </p>
            </details>
          </div>

          {/* 底部生成栏 */}
          <div className="shrink-0 border-t border-[#ECEBE4] bg-white p-3">
            <div className="rounded-xl border border-[#E5E4DC] bg-[#FAFAF7]">
              <textarea
                value={String(scalars.prompt ?? "")}
                onChange={(e) => setScalar("prompt", e.target.value)}
                rows={2}
                placeholder="请输入您的需求，例如让孩子笑得更开心、动作活泼一点等"
                className="block w-full resize-none bg-transparent px-3 py-2.5 text-[12px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/70"
              />
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-[#E5E4DC] px-2 py-1.5">
                <Select
                  value={CREATIVE_MODEL_DEFS.some((m) => m.id === String(scalars.msModel ?? "")) ? String(scalars.msModel) : "seedream5.0flash"}
                  onValueChange={(v) => setScalar("msModel", v)}
                >
                  <SelectTrigger
                    title="与格调一致：MQ-Flash（seedream5.0flash）。也可切换其他模型，但出图风格与速度会不同"
                    className="h-7 w-auto shrink-0 rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CREATIVE_MODEL_DEFS.map((m) => (
                      <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <CreativeOutputSettings
                  ratio={scalars.msRatio}
                  onRatioChange={(v) => setScalar("msRatio", v)}
                  resolution={resolution}
                  onResolutionChange={(v) => setScalar("msResolution", v)}
                  resolutionOptions={creativeResolutionOptions(modelSlug)}
                />
                <button
                  type="button"
                  disabled={!plan.totalImages || !hasModel || garmentItems.length === 0 || !p.canGenerate}
                  onClick={() => p.handleGenerate?.()}
                  title={priceLabel ? `本次预计消耗 ${priceLabel}` : `本次共 ${plan.totalImages} 张`}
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
            <p
              className="mt-1.5 text-[10px] leading-snug text-muted-foreground"
              title={creativePrice.error ? `实时报价未取到：${creativePrice.error}` : undefined}
            >
              {creativePrice.loading && creativePrice.totalText == null
                ? "正在查询本次消耗…"
                : creativePrice.totalText
                  ? creativePrice.estimated
                    ? `本次预计消耗 ${creativePrice.totalText}（按官方价目表估算，最终以实际调用为准）`
                    : `本次预计消耗 ${creativePrice.totalText}（按服装张数与角度张数实时计价，最终以实际调用为准）`
                  : plan.totalImages > 0
                    ? `本次共 ${plan.totalImages} 张，云端按所选模型调用 RunningHub API，费用以实际调用结算`
                    : "云端按所选模型调用 RunningHub API，费用以实际调用结算"}
            </p>
          </div>
        </div>

        {/* ============ 中：批次结果列表 ============ */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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
            allowMultiRunning
            runningTaskIds={p.cloudRunningTaskIds || []}
            runningTaskId={null}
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
