import { cn } from "@/lib/utils"
import type { ToolCoverTone } from "@/pages/Home/useHome"

/** 绘蛙式封面：有真实图用真实图，否则 token 渐变示意 */
export function ToolCover({
  tone,
  title,
  compact,
  className,
  imageUrl,
}: {
  tone: ToolCoverTone
  title: string
  compact?: boolean
  className?: string
  /** 真实效果图 / 拼图封面 */
  imageUrl?: string
}) {
  const scene = COVER_SCENES[tone] || COVER_SCENES.default

  if (imageUrl) {
    // 真实封面：高度跟图片比例走，避免固定宽高比挤出大块白边
    return (
      <div className={cn("relative w-full overflow-hidden bg-card", className)}>
        <img
          src={imageUrl}
          alt={title}
          className="block h-auto w-full transition-transform duration-500 group-hover:scale-[1.01]"
          loading="lazy"
          draggable={false}
          onError={(e) => {
            e.currentTarget.style.display = "none"
          }}
        />
      </div>
    )
  }

  return (
    <div
      className={cn(
        "relative overflow-hidden bg-muted/40",
        compact ? "aspect-[4/3]" : "aspect-[16/10]",
        className,
      )}
    >
      {/* 底渐变 */}
      <div className={cn("absolute inset-0", scene.bg)} />

      {/* 装饰光斑 */}
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute rounded-full blur-2xl opacity-70",
          scene.blob,
          compact ? "h-16 w-16 -right-2 -top-2" : "h-28 w-28 -right-4 -top-6",
        )}
      />

      {/* 左右对比示意 */}
      <div
        className={cn(
          "absolute inset-0 flex items-center justify-center gap-2 sm:gap-3",
          compact ? "px-3" : "px-5 sm:px-8",
        )}
      >
        <CoverPanel
          compact={compact}
          label={scene.leftLabel}
          variant={scene.leftVariant}
        />
        <div
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full bg-card/90 text-primary shadow-md ring-1 ring-border/50",
            compact ? "h-6 w-6 text-[10px]" : "h-8 w-8 text-xs",
          )}
        >
          →
        </div>
        <CoverPanel
          compact={compact}
          label={scene.rightLabel}
          variant={scene.rightVariant}
          highlight
        />
      </div>

      {/* 底部标题条（小卡可隐藏，由外层写名称） */}
      {!compact && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-foreground/55 via-foreground/20 to-transparent px-4 pb-3 pt-10">
          <div className="truncate text-sm font-semibold text-background drop-shadow-sm">
            {title}
          </div>
        </div>
      )}
    </div>
  )
}

function CoverPanel({
  compact,
  label,
  variant,
  highlight,
}: {
  compact?: boolean
  label: string
  variant: "cloth" | "person" | "face" | "grid" | "pose" | "bg" | "swatch" | "box"
  highlight?: boolean
}) {
  return (
    <div
      className={cn(
        "relative flex flex-col items-center justify-end overflow-hidden rounded-xl border border-border/40 bg-card/85 shadow-md backdrop-blur-sm",
        compact ? "h-[72%] w-[38%] min-w-[4.5rem]" : "h-[78%] w-[40%] max-w-[9.5rem]",
        highlight && "ring-2 ring-primary/35",
      )}
    >
      <div className={cn("absolute inset-0", panelFill(variant))} />
      {/* 简易人形/衣物剪影 */}
      <div className={cn("absolute inset-x-0", silhouette(variant, compact))} />
      <div
        className={cn(
          "relative z-[1] mb-1.5 rounded-full bg-background/85 px-2 py-0.5 font-medium text-foreground shadow-sm",
          compact ? "text-[9px]" : "text-[10px] sm:text-xs",
        )}
      >
        {label}
      </div>
    </div>
  )
}

function panelFill(variant: string) {
  switch (variant) {
    case "cloth":
      return "bg-gradient-to-br from-secondary via-card to-primary/10"
    case "person":
      return "bg-gradient-to-b from-secondary/80 to-muted"
    case "face":
      return "bg-gradient-to-br from-primary/15 via-card to-secondary"
    case "grid":
      return "bg-gradient-to-br from-muted via-card to-primary/10"
    case "pose":
      return "bg-gradient-to-t from-primary/20 via-card to-secondary"
    case "bg":
      return "bg-gradient-to-br from-primary/25 via-secondary to-card"
    case "swatch":
      return "bg-gradient-to-r from-primary/30 via-secondary to-primary/10"
    case "box":
      return "bg-gradient-to-br from-muted to-card"
    default:
      return "bg-muted"
  }
}

function silhouette(variant: string, compact?: boolean) {
  const base = compact ? "bottom-6 h-[55%]" : "bottom-8 h-[58%]"
  if (variant === "cloth") {
    return cn(
      base,
      "mx-auto w-[55%] rounded-t-[40%] bg-primary/35 shadow-inner",
    )
  }
  if (variant === "face") {
    return cn(
      "bottom-7 left-1/2 w-[42%] -translate-x-1/2 rounded-full bg-primary/30",
      compact ? "h-[38%]" : "h-[42%]",
    )
  }
  if (variant === "swatch") {
    return cn(
      "bottom-6 left-1/2 flex w-[70%] -translate-x-1/2 gap-1",
      compact ? "h-3" : "h-4",
    )
  }
  // person / pose / default torso
  return cn(
    base,
    "left-1/2 w-[48%] -translate-x-1/2 rounded-t-full bg-foreground/15",
  )
}

const COVER_SCENES: Record<
  ToolCoverTone,
  {
    bg: string
    blob: string
    leftLabel: string
    rightLabel: string
    leftVariant: "cloth" | "person" | "face" | "grid" | "pose" | "bg" | "swatch" | "box"
    rightVariant: "cloth" | "person" | "face" | "grid" | "pose" | "bg" | "swatch" | "box"
  }
> = {
  shoot: {
    bg: "bg-gradient-to-br from-secondary via-background to-primary/10",
    blob: "bg-primary/25",
    leftLabel: "参考",
    rightLabel: "棚拍",
    leftVariant: "cloth",
    rightVariant: "person",
  },
  outfit: {
    bg: "bg-gradient-to-br from-background via-secondary/60 to-primary/15",
    blob: "bg-primary/20",
    leftLabel: "原穿搭",
    rightLabel: "换装后",
    leftVariant: "person",
    rightVariant: "cloth",
  },
  face: {
    bg: "bg-gradient-to-br from-primary/10 via-background to-secondary",
    blob: "bg-primary/30",
    leftLabel: "待换脸",
    rightLabel: "形象",
    leftVariant: "person",
    rightVariant: "face",
  },
  upscale: {
    bg: "bg-gradient-to-br from-muted via-background to-primary/10",
    blob: "bg-primary/20",
    leftLabel: "原图",
    rightLabel: "高清",
    leftVariant: "grid",
    rightVariant: "face",
  },
  pose: {
    bg: "bg-gradient-to-br from-secondary via-background to-primary/10",
    blob: "bg-primary/25",
    leftLabel: "人物",
    rightLabel: "姿势",
    leftVariant: "person",
    rightVariant: "pose",
  },
  background: {
    bg: "bg-gradient-to-br from-primary/15 via-background to-secondary",
    blob: "bg-primary/20",
    leftLabel: "原背景",
    rightLabel: "新场景",
    leftVariant: "person",
    rightVariant: "bg",
  },
  color: {
    bg: "bg-gradient-to-br from-background via-secondary to-primary/10",
    blob: "bg-primary/25",
    leftLabel: "原色",
    rightLabel: "换色",
    leftVariant: "cloth",
    rightVariant: "swatch",
  },
  flat: {
    bg: "bg-gradient-to-br from-muted via-background to-secondary",
    blob: "bg-primary/15",
    leftLabel: "平铺",
    rightLabel: "立体",
    leftVariant: "box",
    rightVariant: "cloth",
  },
  chat: {
    bg: "bg-gradient-to-br from-primary/15 via-background to-secondary",
    blob: "bg-primary/25",
    leftLabel: "对话",
    rightLabel: "提示词",
    leftVariant: "face",
    rightVariant: "grid",
  },
  default: {
    bg: "bg-gradient-to-br from-secondary to-background",
    blob: "bg-primary/15",
    leftLabel: "输入",
    rightLabel: "结果",
    leftVariant: "box",
    rightVariant: "person",
  },
}
