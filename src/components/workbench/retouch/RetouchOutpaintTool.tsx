import { useEffect, useMemo, useState } from "react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Wand2 } from "lucide-react"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { BatchResultPanel } from "@/components/workbench/outfit-change/BatchResultPanel"
import { RecentTasks } from "@/components/workbench/common/RecentTasks"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { PARAM_PANEL_WIDTH_CLASS, RECENT_TASKS_RAIL_WIDTH_CLASS } from "@/components/workbench/common/layoutTheme"
import { useCreativePrice } from "@/lib/creativePrice"
import { rememberToolQuote } from "@/lib/usageLog"
import { CREATIVE_RESOLUTION_LABELS, creativeResolutionOptions, normalizeCreativeResolution } from "@/config/creativeApi"
import { CREATIVE_MODEL_DEFS, resolveCreativeSlug } from "@/config/creativeModels"
import { cn } from "@/lib/utils"
import { OutpaintCanvas } from "./OutpaintCanvas"

interface Props {
  p: WorkbenchProps
}

/** 格调大师「图片扩图」的 7 档比例 + 智能（跟随画面内容自动决定） */
const RATIOS = ["auto", "1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2"] as const

/** 默认仍走 seedream5.0flash（格调界面称 MQ-Flash），但可切换已接入的三款 Seedream */
const DEFAULT_OUTPAINT_MODEL_ID = "seedream5.0flash"

/** 小比例图标：外框固定，内块按真实比例 */
function RatioIcon({ ratio }: { ratio: string }) {
  const m = ratio.match(/^(\d+):(\d+)$/)
  const rw = m ? Number(m[1]) : 1
  const rh = m ? Number(m[2]) : 1
  const v = rw / rh
  const w = v >= 1 ? 13 : 13 * v
  const h = v >= 1 ? 13 / v : 13
  return (
    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
      <span className="block border border-current" style={{ width: w, height: h }} />
    </span>
  )
}

/**
 * 图片扩图 —— 照抄格调大师「智能修图 → 图片扩图」页：
 * 上传图片后在棋盘格画布上按目标比例画选框（可拖拽/缩放）→ 选 7 档扩图比例 → 选清晰度 → 生成。
 * 提示词内置（不暴露输入框），走 seedream5.0flash（界面称 MQ-Flash）图生图。
 * 中间批次结果卡片流 + 最右最近任务栏，与换衣/换脸/局部重绘同款。
 */
export function RetouchOutpaintTool({ p }: Props) {
  const { slots, scalars, setScalar, handleSlotChange } = p
  const [picker, setPicker] = useState(false)
  const [imageSize, setImageSize] = useState<{ w: number; h: number } | null>(null)

  const sourceSlot = slots.outpaintImage
  const hasImage = Boolean(sourceSlot?.file || sourceSlot?.previewUrl)
  const imageUrl = String(sourceSlot?.previewUrl || "")
  const count = Math.max(1, Math.min(4, Number(scalars.outpaintCount) || 1))

  const ratio = RATIOS.includes(String(scalars.outpaintRatio) as (typeof RATIOS)[number])
    ? String(scalars.outpaintRatio)
    : "auto"
  // 智能比例：画板不强制目标比例，按原图比例展示（最终画幅由模型按画面内容决定）
  const canvasRatio =
    ratio === "auto"
      ? imageSize
        ? `${imageSize.w}:${imageSize.h}`
        : "1:1"
      : ratio
  const resolution = normalizeCreativeResolution(String(scalars.outpaintResolution || "2k"))
  const modelId = CREATIVE_MODEL_DEFS.some((m) => m.id === String(scalars.outpaintModel ?? ""))
    ? String(scalars.outpaintModel)
    : DEFAULT_OUTPAINT_MODEL_ID
  const modelSlug = resolveCreativeSlug(modelId, "image", CREATIVE_MODEL_DEFS)
  useEffect(() => {
    if (!creativeResolutionOptions(modelSlug).includes(resolution)) setScalar("outpaintResolution", "2k")
  }, [modelSlug, resolution, setScalar])

  const creativePrice = useCreativePrice(
    hasImage
      ? {
          toolKey: "retouch-outpaint",
          imageCount: count,
          inputImageCount: 1,
          model: modelSlug,
          resolution,
          aspectRatio: ratio,
        }
      : null,
  )
  const priceAmount =
    creativePrice.totalCredits != null
      ? `${creativePrice.estimated ? "≈" : ""}${creativePrice.totalCredits}积分`
      : null

  // 记住当前实时报价（元/张）：任务结束后按成片张数折算本次消耗，写进「消耗记录」
  useEffect(() => {
    if (creativePrice.unitPrice == null) return
    rememberToolQuote("retouch-outpaint", { unitPrice: creativePrice.unitPrice, model: modelSlug })
  }, [creativePrice.unitPrice, modelSlug])

  const canRun = hasImage && p.canGenerate
  const priceTitle = useMemo(
    () => (creativePrice.error ? `实时报价未取到：${creativePrice.error}` : undefined),
    [creativePrice.error],
  )

  /** 右侧最近任务点选：只定位到中间对应卡片，不回填参数 */
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [locateNonce, setLocateNonce] = useState(0)
  const locateTask = (id: string) => {
    setSelectedTaskId(id)
    setLocateNonce((n) => n + 1)
  }
  useEffect(() => {
    if (p.isGenerating) {
      setSelectedTaskId(null)
      setLocateNonce(0)
    }
  }, [p.isGenerating])

  const goToHistory = () =>
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "retouch-outpaint" } }))

  return (
    <div className="!mt-0 flex h-[calc(100vh-108px)] flex-col overflow-hidden bg-[#FAFAF7] lg:h-[calc(100vh-116px)]">
      <div className="flex min-h-0 flex-1 items-stretch">
        {/* 左：上传 + 比例 + 清晰度 + 固定底部生成条 */}
        <div className={cn("flex shrink-0 flex-col border-r border-[#ECEBE4] bg-white", PARAM_PANEL_WIDTH_CLASS)}>
          <StickyParamsPanel
            className="!h-full min-h-0 rounded-none shadow-none"
            bodyClassName="px-4 py-4"
            footerClassName="px-4 py-3"
            footer={
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-white px-3 py-2 shadow-sm">
                  <Select value={modelId} onValueChange={(v) => setScalar("outpaintModel", v)}>
                    <SelectTrigger className="h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CREATIVE_MODEL_DEFS.map((m) => (
                        <SelectItem key={m.id} value={m.id}>{m.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={String(count)}
                    onValueChange={(v) => setScalar("outpaintCount", v)}
                  >
                    <SelectTrigger className="h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4].map((n) => (
                        <SelectItem key={n} value={String(n)}>{n}张</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <button
                    type="button"
                    disabled={!canRun}
                    onClick={() => p.handleGenerate?.()}
                    title={priceTitle ?? (priceAmount ? `本次预计消耗 ${priceAmount}` : "开始生成")}
                    className="ml-auto flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[#B98A3E] px-2.5 text-[11px] font-semibold text-white shadow-sm transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {p.isGenerating ? "生成中" : "开始生成"}
                    {priceAmount && (
                      <span className="ml-0.5 rounded bg-white/20 px-1 py-0.5 text-[10px] font-medium tabular-nums">
                        {priceAmount}
                      </span>
                    )}
                  </button>
                </div>
                <p className="px-1 text-[10px] leading-snug text-muted-foreground" title={priceTitle}>
                  {creativePrice.loading && creativePrice.totalText == null
                    ? "正在查询本次消耗…"
                    : creativePrice.totalText
                      ? creativePrice.estimated
                        ? `本次预计消耗 ${creativePrice.totalText}（按官方价目表估算，最终以实际调用为准）`
                        : `本次预计消耗 ${creativePrice.totalText}（按所选模型实时计价，最终以实际调用为准）`
                      : "云端按所选模型调用 RunningHub API，费用以实际调用结算"}
                </p>
              </div>
            }
          >
            <div className="space-y-4">
              {/* 上传图片 / 扩图画板 */}
              <section className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-3">
                <div className="mb-2 text-[13px] font-semibold text-foreground">上传图片</div>
                {hasImage ? (
                  <OutpaintCanvas
                    imageUrl={imageUrl}
                    ratio={canvasRatio}
                    onImageSize={(w, h) => setImageSize({ w, h })}
                  />
                ) : (
                  <>
                    <div className="w-full">
                      <DropUploadBox
                        label="原图"
                        value={null}
                        onChange={(f) => handleSlotChange("outpaintImage", f)}
                        onPickLibrary={() => setPicker(true)}
                      />
                    </div>
                    <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                      上传要扩展的图片，AI 会按所选比例向外补全画面
                    </p>
                  </>
                )}
              </section>

              {/* 扩图比例 */}
              <section className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-3">
                <div className="mb-2 text-[13px] font-semibold text-foreground">扩图比例</div>
                <div className="flex flex-wrap gap-2">
                  {RATIOS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setScalar("outpaintRatio", r)}
                      className={cn(
                        "flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] transition-colors",
                        ratio === r
                          ? "border-[#D8BE8A] bg-[#F3E9D6] text-[#8A6B33]"
                          : "border-[#E5E4DC] bg-white text-foreground/70 hover:border-[#D8BE8A]",
                      )}
                    >
                      {r === "auto" ? (
                        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                          <span className="block h-3.5 w-3.5 rounded-full border border-current" />
                        </span>
                      ) : (
                        <RatioIcon ratio={r} />
                      )}
                      {r === "auto" ? "智能" : r}
                    </button>
                  ))}
                </div>
                {ratio === "auto" && (
                  <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                    智能：不限制扩图画幅，由 AI 根据画面内容自动决定比例与延展方向。
                  </p>
                )}
              </section>

              {/* 清晰度 */}
              <section className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-3">
                <div className="mb-2 text-[13px] font-semibold text-foreground">清晰度</div>
                <p className="mb-2 text-[10px] leading-snug text-muted-foreground">
                  {imageSize ? `检测到图片分辨率为 ${imageSize.w}×${imageSize.h}` : "选择输出图片的清晰度"}
                </p>
                <div className="flex gap-2">
                  {creativeResolutionOptions(modelSlug).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setScalar("outpaintResolution", r)}
                      className={cn(
                        "h-8 flex-1 rounded-full border text-[11px] font-medium transition-colors",
                        resolution === r
                          ? "border-[#D8BE8A] bg-[#F3E9D6] text-[#8A6B33]"
                          : "border-[#E5E4DC] bg-white text-foreground/70 hover:border-[#D8BE8A]",
                      )}
                    >
                      {CREATIVE_RESOLUTION_LABELS[r].replace("标准 ", "").replace("智能 ", "")}
                    </button>
                  ))}
                </div>
              </section>

              {p.errorMsg && !p.isGenerating && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] leading-snug text-destructive">
                  {p.errorMsg}
                </div>
              )}
            </div>
          </StickyParamsPanel>
        </div>

        {/* 中：批次结果卡片流 */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <BatchResultPanel
              p={p}
              filterToolKey="retouch-outpaint"
              selectedTaskId={selectedTaskId}
              locateNonce={locateNonce}
            />
          </div>
        </div>

        {/* 右：最近任务栏 */}
        <div className={cn("shrink-0 border-l border-[#ECEBE4] bg-white", RECENT_TASKS_RAIL_WIDTH_CLASS)}>
          <RecentTasks
            p={p}
            filterToolKey="retouch-outpaint"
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
      </div>

      <AssetPickerDialog
        open={picker}
        onClose={() => setPicker(false)}
        onPick={(file) => { handleSlotChange("outpaintImage", file); setPicker(false) }}
        title="从历史记录选择图片"
      />
    </div>
  )
}
