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
  MODEL_SET_ANGLES,
  MODEL_SET_BG_MODES,
  MODEL_SET_FRAMINGS,
  MODEL_SET_POSES,
  MODEL_SET_COUNT_OPTIONS,
  MODEL_SET_MAX_GARMENTS,
  MODEL_SET_VIEWPOINTS,
  buildModelSetPrompt,
  calcModelSetPlan,
  modelSetInputImageCount,
  modelSetPoseRefIndex,
  modelSetViewsFor,
  type ModelSetAngleKey,
} from "@/config/modelSet"
import { cn } from "@/lib/utils"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { Wand2 } from "lucide-react"

interface Props {
  p: WorkbenchProps
}

const RATIO_OPTIONS = ["3:4", "4:5", "1:1", "9:16", "16:9", "4:3"]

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
    target: "model" | "setRef" | "poseRef" | "garment" | null
  }>({ open: false, target: null })
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [locateNonce, setLocateNonce] = useState(0)
  /** 「查看本次提示词」里预览哪个角度（侧面/背面才是真正有争议的那两张） */
  const [peekAngle, setPeekAngle] = useState<ModelSetAngleKey>("front")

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
    if (!scalars.msBgMode) setScalar("msBgMode", "keep")
    if (!scalars.msFraming) setScalar("msFraming", "auto")
    if (!scalars.msPose) setScalar("msPose", "follow")
    if (scalars.msFrontCount == null) setScalar("msFrontCount", "3")
    if (scalars.msSideCount == null) setScalar("msSideCount", "1")
    if (scalars.msBackCount == null) setScalar("msBackCount", "1")
  }, [scalars, setScalar])

  const garmentItems: SlotItem[] = multiSlots.garmentImages || []
  const modelSlot = slots.modelImage
  const setRefSlot = slots.setRefImage
  const poseRefSlot = slots.poseRefImage
  const hasModel = Boolean(modelSlot?.previewUrl || modelSlot?.file)
  const hasSetRef = Boolean(setRefSlot?.previewUrl || setRefSlot?.file)
  const hasPoseRef = Boolean(poseRefSlot?.previewUrl || poseRefSlot?.file)
  /** 姿态参考排最后：套图参考在时是 @图4，不在时是 @图3 */
  const poseRefIndex = hasPoseRef ? modelSetPoseRefIndex(hasSetRef) : undefined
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
          inputImageCount: modelSetInputImageCount(hasSetRef, hasPoseRef),
          model: modelSlug,
          resolution,
          aspectRatio: String(scalars.msRatio ?? "3:4"),
        }
      : null,
  )
  const priceLabel = isLocalRuntime ? null : creativePrice.totalText
  // 按钮里只放「≈22积分」这种紧凑写法：参数行要同时排 模型 / 比例 / 清晰度，
  // 带空格或「/ 2 张」会把分辨率挤成省略号。估算值前面加 ≈。
  const priceAmount = !isLocalRuntime && creativePrice.totalCredits != null
    ? `${creativePrice.estimated ? "≈" : ""}${creativePrice.totalCredits}积分`
    : null

  const bgMode = MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode ?? "keep")) || MODEL_SET_BG_MODES[0]
  const framing =
    MODEL_SET_FRAMINGS.find((f) => f.value === String(scalars.msFraming ?? "auto")) || MODEL_SET_FRAMINGS[0]
  const pose =
    MODEL_SET_POSES.find((f) => f.value === String(scalars.msPose ?? "follow")) || MODEL_SET_POSES[0]

  /** 预览：该角度按当前张数实际会发出的所有视角（张数为 0 时按 1 张演示） */
  const peekViews = useMemo(
    () => modelSetViewsFor(peekAngle, Math.max(1, plan.counts[peekAngle] || 0)),
    [peekAngle, plan.counts],
  )
  const promptPreview = useMemo(
    () =>
      peekViews
        .map((v, i) => {
          const head = peekViews.length > 1 ? `—— 第 ${i + 1} 张 · ${v.label} ——\n` : ""
          return `${head}${buildModelSetPrompt(scalars, v, {
            hasSetRef,
            poseRefIndex,
            // 侧/背面会以同一套服装的正面成片为底图续拍（正面出图张数 > 0 时）
            anchored: peekAngle !== "front" && plan.counts.front > 0,
          })}`
        })
        .join("\n\n"),
    [peekViews, scalars, hasSetRef, poseRefIndex, peekAngle, plan.counts.front],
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
                    badge={1}
                    value={modelSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("modelImage", f)}
                    onPickLibrary={() => setPicker({ open: true, target: "model" })}
                  />
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                  长相、机位、景别与背景以此图为准。最好是一张单人全身照；多格头像拼图也能用，但身体会被重画
                </p>
              </div>
            </div>

            {/* 参考图（选填）：套图参考定调性，姿态参考定体态 */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-foreground">
                  上传参考图
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">（选填）</span>
                </div>
                <span className="text-[10px] leading-snug text-muted-foreground">都不传也能出，只是更依赖底图</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="max-w-[128px]">
                  <div className="mb-1 text-[10.5px] font-medium text-foreground/75">套图参考</div>
                  <DropUploadBox
                    label="套图参考图"
                    compact
                    badge={hasSetRef ? 3 : undefined}
                    value={setRefSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("setRefImage", f)}
                    onPickLibrary={() => setPicker({ open: true, target: "setRef" })}
                  />
                  <p className="mt-1 text-[10px] leading-snug text-muted-foreground">定构图/姿势/道具/色调</p>
                </div>
                <div className="max-w-[128px]">
                  <div className="mb-1 text-[10.5px] font-medium text-foreground/75">姿态参考</div>
                  <DropUploadBox
                    label="姿态参考图"
                    compact
                    badge={hasPoseRef ? poseRefIndex : undefined}
                    value={poseRefSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("poseRefImage", f)}
                    onPickLibrary={() => setPicker({ open: true, target: "poseRef" })}
                  />
                  <p className="mt-1 text-[10px] leading-snug text-muted-foreground">定站姿、手势与道具；给出侧/背面真图最稳</p>
                </div>
              </div>
              <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
                姿势与道具按「姿态参考 → 套图参考 → 模特图」依次取用；朝向永远按所选视角走，不吃参考图的正面站姿。
              </p>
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

            {/* 景别：默认跟随参考图，避免半身图被补成全身 */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-foreground">画面景别</div>
                <span className="text-[10px] leading-snug text-muted-foreground">参考图半身就出半身</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {MODEL_SET_FRAMINGS.map((f) => {
                  const active = framing.value === f.value
                  return (
                    <button
                      key={f.value}
                      type="button"
                      title={f.prompt}
                      onClick={() => setScalar("msFraming", f.value)}
                      className={cn(
                        "rounded-lg border px-1 py-1.5 text-center transition-colors",
                        active
                          ? "border-[#D9C49A] bg-[#FBF7ED]"
                          : "border-[#E7E6DF] bg-white hover:border-[#D9C49A]",
                      )}
                    >
                      <span className={cn("block text-[10.5px] leading-tight", active ? "text-foreground" : "text-foreground/80")}>
                        {f.label}
                      </span>
                      <span className="mt-0.5 block text-[9px] leading-tight text-muted-foreground">{f.hint}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 姿态：视角定朝向、姿态定四肢，两者分开控制 */}
            <div className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-foreground">姿态</div>
                <span className="text-[10px] leading-snug text-muted-foreground">决定双脚、重心与双手怎么摆</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {MODEL_SET_POSES.map((m) => {
                  const active = pose.value === m.value
                  return (
                    <button
                      key={m.value}
                      type="button"
                      title={m.prompt}
                      onClick={() => setScalar("msPose", m.value)}
                      className={cn(
                        "rounded-lg border px-1 py-1.5 text-center transition-colors",
                        active
                          ? "border-[#D9C49A] bg-[#FBF7ED]"
                          : "border-[#E7E6DF] bg-white hover:border-[#D9C49A]",
                      )}
                    >
                      <span className={cn("block text-[10.5px] leading-tight", active ? "text-foreground" : "text-foreground/80")}>
                        {m.label}
                      </span>
                      <span className="mt-0.5 block text-[9px] leading-tight text-muted-foreground">{m.hint}</span>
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
                  同一模特原地转身，人的身份以模特图为准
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
              {plan.counts.side + plan.counts.back > 0 && (
                <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
                  {plan.counts.side >= 2 || plan.counts.back >= 2
                    ? "同档多张按视角递进：侧面 2 张 = 45° + 90°，背面 2 张 = 正背面 + 背身回眸；人物与背景始终以模特图为准。"
                    : "侧/背由模型把身体转过去重画，朝向按视角段强制；想稳一点，就在姿态参考里放一张同方向的真图。"}
                </p>
              )}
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
                图序固定：@图1 模特图（定人物、机位与背景）→ @图2 服装 → @图3 套图参考 → 姿态参考排最后（@图3 或 @图4）。侧/背面会自动把 @图1 换成同一套服装刚出的正面成片（续拍），正面张数为 0 时才退回模特图。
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
                placeholder="请输入您的需求，例如模特姿势幅度大一些等"
                className="block w-full resize-none bg-transparent px-3 py-2.5 text-[12px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/70"
              />
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-[#E5E4DC] px-2 py-1.5">
                <Select
                  value={SEEDREAM_MODEL_DEFS.some((m) => m.id === String(scalars.msModel ?? "")) ? String(scalars.msModel) : "seedream5.5"}
                  onValueChange={(v) => setScalar("msModel", v)}
                >
                  <SelectTrigger
                    title="套图对参考图保真要求高：优先 seedream5.5 / 5.0pro；5.0flash 出图快，但容易忽略模特图的姿势与构图"
                    className="h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]"
                  >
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
                <button
                  type="button"
                  disabled={!plan.totalImages || !hasModel || garmentItems.length === 0 || p.isGenerating || !p.canGenerate}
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
              {isLocalRuntime
                ? "模特套图只支持云端生成，请在顶部切换到「云端」"
                : creativePrice.loading && creativePrice.totalText == null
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
            else if (picker.target === "poseRef") handleSlotChange("poseRefImage", file)
            setPicker({ open: false, target: null })
          }}
        />
      </div>
    </div>
  )
}
