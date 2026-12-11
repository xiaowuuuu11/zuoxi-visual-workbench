import { Cloud, HardDrive } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  RUNTIME_MODE_OPTIONS,
  type RuntimeMode,
} from "@/lib/runtimeMode"

interface Props {
  mode: RuntimeMode
  onChange: (mode: RuntimeMode) => void
  /** 本地 Comfy 在线态：true / false / null(检测中) */
  localOnline?: boolean | null
  /** 云端是否已具备 VibeX 登录态或本地 RunningHub Key */
  cloudReady?: boolean
  className?: string
  /** 紧凑：窄屏只显示短标签 */
  compact?: boolean
}

export function RuntimeModeSwitch({
  mode,
  onChange,
  localOnline,
  cloudReady,
  className,
  compact = false,
}: Props) {
  return (
    <div
      className={cn(
        "inline-flex items-center rounded-full border border-border/70 bg-muted/40 p-0.5 shadow-[var(--elev-ring)]",
        className,
      )}
      role="radiogroup"
      aria-label="运行版本"
    >
      {RUNTIME_MODE_OPTIONS.map((opt) => {
        const active = mode === opt.value
        const Icon = opt.value === "local" ? HardDrive : Cloud
        const statusDot =
          opt.value === "local"
            ? localOnline === true
              ? "bg-primary"
              : localOnline === false
                ? "bg-destructive"
                : "bg-muted-foreground/50"
            : cloudReady
              ? "bg-primary"
              : "bg-muted-foreground"

        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.description}
            onClick={() => {
              if (!active) onChange(opt.value)
            }}
            className={cn(
              "relative flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-all sm:px-3",
              active
                ? "bg-primary text-primary-foreground shadow-[0_4px_12px_hsl(var(--primary)/0.35)]"
                : "text-muted-foreground hover:bg-background/80 hover:text-foreground",
              compact && "px-2",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span className={cn(compact ? "hidden sm:inline" : undefined)}>
              {compact ? opt.shortLabel : opt.label}
            </span>
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                active ? "bg-primary-foreground/90" : statusDot,
              )}
              aria-hidden
            />
          </button>
        )
      })}
    </div>
  )
}
