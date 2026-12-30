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
import { creativeResolutionOptions, normalizeCreativeAspectRatio, normalizeCreativeResolution } from "@/config/creativeApi"
import { CreativeOutputSettings } from "@/components/workbench/common/CreativeOutputSettings"
import { CREATIVE_MODEL_DEFS, resolveCreativeSlug } from "@/config/creativeModels"
import { cn } from "@/lib/utils"

interface Props {
  p: WorkbenchProps
}

/** 截图里的三条示例，点一下直接填进输入框 */
const EXAMPLES = [
  "给模特脖子上黑色的项链",
  "让模特手里拿着咖啡杯",
  "给模特戴上墨镜",
]

/**
 * 局部重绘 —— 照抄格调大师「智能修图 → 局部重绘」页：
 * 左侧「上传图片 + 请输入要重绘的内容（含示例）+ 底部参数栏」，
 * 中间批次结果卡片流 + 最右最近任务栏，与换衣/换脸/套图完全同款
 * （不再用旧的 ResultPanel「大圆圈 + 请稍候」结果框）。
 * 本质是「一张图 + 文字描述 → 图生图编辑」，生成链路走 creativeAigc 的云端 AIGC，
 * 与换衣/换脸共用并发、历史、积分能力。界面不显示免责声明（按用户要求）。
 */
export function RetouchInpaintTool({ p }: Props) {
  const { slots, scalars, setScalar, handleSlotChange } = p
  const [picker, setPicker] = useState(false)

  /** 右侧最近任务点选：只定位到中间对应卡片，不回填参数（与换衣/换脸一致） */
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
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "retouch-inpaint" } }))

  const sourceSlot = slots.inpaintImage
  const hasImage = Boolean(sourceSlot?.file || sourceSlot?.previewUrl)
  const promptText = String(scalars.prompt ?? "")
  const count = Math.max(1, Math.min(4, Number(scalars.inpaintCount) || 1))

  const modelId = CREATIVE_MODEL_DEFS.some((m) => m.id === String(scalars.inpaintModel ?? ""))
    ? String(scalars.inpaintModel)
    : "seedream5.0flash"
  const modelSlug = resolveCreativeSlug(modelId, "image", CREATIVE_MODEL_DEFS)
  const resolution = normalizeCreativeResolution(String(scalars.inpaintResolution ?? "2k"))
  useEffect(() => {
    if (!creativeResolutionOptions(modelSlug).includes(resolution)) setScalar("inpaintResolution", "2k")
  }, [modelSlug, resolution, setScalar])

  const creativePrice = useCreativePrice(
    hasImage && promptText.trim()
      ? {
          toolKey: "retouch-inpaint",
          imageCount: count,
          inputImageCount: 1,
          model: modelSlug,
          resolution,
          aspectRatio: normalizeCreativeAspectRatio(scalars.inpaintRatio),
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
    rememberToolQuote("retouch-inpaint", { unitPrice: creativePrice.unitPrice, model: modelSlug })
  }, [creativePrice.unitPrice, modelSlug])

  const canRun = hasImage && Boolean(promptText.trim()) && p.canGenerate
  const priceTitle = useMemo(
    () => (creativePrice.error ? `实时报价未取到：${creativePrice.error}` : undefined),
    [creativePrice.error],
  )

  return (
    <div className="!mt-0 flex h-[calc(100vh-108px)] flex-col overflow-hidden bg-[#FAFAF7] lg:h-[calc(100vh-116px)]">
      <div className="flex min-h-0 flex-1 items-stretch">
      {/* 左：上传 + 描述 + 示例 + 固定底部生成条 */}
      <div className={cn("flex shrink-0 flex-col border-r border-[#ECEBE4] bg-white", PARAM_PANEL_WIDTH_CLASS)}>
        <StickyParamsPanel
          className="!h-full min-h-0 rounded-none shadow-none"
          bodyClassName="px-4 py-4"
          footerClassName="px-4 py-3"
          footer={
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-white px-3 py-2 shadow-sm">
                <Select
                  value={modelId}
                  onValueChange={(v) => setScalar("inpaintModel", v)}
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
                  ratio={scalars.inpaintRatio}
                  onRatioChange={(v) => setScalar("inpaintRatio", v)}
                  resolution={resolution}
                  onResolutionChange={(v) => setScalar("inpaintResolution", v)}
                  resolutionOptions={creativeResolutionOptions(modelSlug)}
                />
                <Select
                  value={String(count)}
                  onValueChange={(v) => setScalar("inpaintCount", v)}
                >
                  <SelectTrigger className="h-7 w-auto shrink-0 rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px]">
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
            {/* 上传图片 */}
            <section className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-3">
              <div className="mb-2 text-[13px] font-semibold text-foreground">
                <span className="text-destructive">*</span> 上传图片
              </div>
              <div className="w-[132px]">
                <DropUploadBox
                  label="原图"
                  compact
                  value={sourceSlot?.previewUrl ?? null}
                  onChange={(f) => handleSlotChange("inpaintImage", f)}
                  onPickLibrary={() => setPicker(true)}
                />
              </div>
              <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                上传要局部修改的原图，只改你描述的地方，其余保持不变
              </p>
            </section>

            {/* 请输入要重绘的内容 */}
            <section className="rounded-xl border border-[#EEEDE6] bg-[#F7F6F1] p-3">
              <div className="mb-2 text-[13px] font-semibold text-foreground">
                <span className="text-destructive">*</span> 请输入要重绘的内容
              </div>
              <textarea
                value={promptText}
                onChange={(e) => setScalar("prompt", e.target.value)}
                placeholder="例如：给模特脖子上黑色的项链"
                rows={4}
                className="w-full resize-y rounded-lg border border-[#E5E4DC] bg-white px-2.5 py-2 text-[12px] leading-relaxed text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-[#C79A4B]"
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground">示例</span>
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setScalar("prompt", ex)}
                    className="rounded-full border border-[#E5E4DC] bg-white px-2 py-1 text-[10px] leading-none text-foreground/70 transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33]"
                  >
                    {ex}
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

      {/* 中：批次结果卡片流（与换衣/换脸同款） */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <BatchResultPanel
            p={p}
            filterToolKey="retouch-inpaint"
            selectedTaskId={selectedTaskId}
            locateNonce={locateNonce}
          />
        </div>
      </div>

      {/* 右：最近任务栏 */}
      <div className={cn("shrink-0 border-l border-[#ECEBE4] bg-white", RECENT_TASKS_RAIL_WIDTH_CLASS)}>
        <RecentTasks
          p={p}
          filterToolKey="retouch-inpaint"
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
        onPick={(file) => { handleSlotChange("inpaintImage", file); setPicker(false) }}
        title="从历史记录选择图片"
      />
    </div>
  )
}
