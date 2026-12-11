import { Wand2, ListPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { cn } from "@/lib/utils"

interface Props {
  p: WorkbenchProps
  /** 贴在参数栏底部时更紧凑，去掉外层卡片阴影 */
  compact?: boolean
  /** 覆盖主按钮文案（如「生成外景图」） */
  label?: string
  /** 覆盖 disabled（如外景 canSubmit） */
  disabled?: boolean
  onGenerate?: () => void
}

export function GenerateBar({ p, compact, label, disabled, onGenerate }: Props) {
  const {
    canGenerate,
    isGenerating,
    handleGenerate,
    priceText,
    comfyOnline,
    runtimeMode,
    effectiveRuntimeMode,
    cloudReady,
  } = p

  const runMode = effectiveRuntimeMode || runtimeMode
  const blockedByLocal = runMode === "local" && comfyOnline === false
  const isLocal = runMode === "local"
  // 本地生成中：主按钮改为加入排队
  // 云端：始终「立即生成」；满了点下去由上层弹窗提醒（不假排队、不假消失）
  const showQueueLabel = isLocal && Boolean(isGenerating)

  const primaryLabel = showQueueLabel ? "加入排队" : (label || "立即生成")

  const hint = (() => {
    if (blockedByLocal) return "本机服务未连接"
    if (!isLocal && !cloudReady) return "请先完成云端账号设置"
    if (showQueueLabel) return "当前任务完成后自动开始"
    if (isLocal) return priceText || "本机生成"
    return priceText || "云端生成"
  })()

  const isDisabled =
    disabled !== undefined
      ? disabled || blockedByLocal
      : !canGenerate || blockedByLocal

  return (
    <div className={cn(!compact && "rounded-2xl bg-card p-4 shadow-[0_4px_20px_rgba(20,20,20,0.05)]")}>
      <Button
        size="lg"
        className="group relative h-12 w-full overflow-hidden rounded-xl bg-primary text-base font-semibold text-primary-foreground shadow-[0_6px_20px_hsl(var(--primary)/0.35)] transition-all hover:brightness-105 hover:shadow-[0_8px_24px_hsl(var(--primary)/0.45)] disabled:opacity-50"
        disabled={isDisabled}
        onClick={() => (onGenerate ? onGenerate() : handleGenerate())}
      >
        <span className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/20 to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
        <span className="relative flex items-center gap-2">
          {showQueueLabel ? <ListPlus className="h-4 w-4" /> : <Wand2 className="h-4 w-4" />}
          {primaryLabel}
        </span>
      </Button>
      {hint ? (
        <p className="mt-2 text-center text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}
