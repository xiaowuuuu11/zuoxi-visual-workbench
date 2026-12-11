import type { LucideIcon } from "lucide-react"
import {
  ArrowRight,
  Image as ImageIcon,
  Lock,
  Package,
  Rocket,
  UserCog,
  UserSquare2,
  Wand2,
  Box,
} from "lucide-react"
import { cn } from "@/lib/utils"
import type { HomeToolCard } from "@/pages/Home/useHome"

export type ToolkitItem = {
  key: string
  title: string
  description: string
  enabled: boolean
  badge?: string
  Icon: LucideIcon
}

interface ToolkitPackProps {
  items: ToolkitItem[]
  onOpen: (key: string, enabled: boolean) => void
}

const FALLBACK_ICON: Record<string, LucideIcon> = {
  "pose-transfer": UserCog,
  "face-upscale": ImageIcon,
  "color-swap": Wand2,
  "person-three-view": UserSquare2,
  "flat-to-3d": Box,
  "virtual-launch": Rocket,
}

/**
 * 首页「小工具包」：一张主卡里放多个轻量入口，不再各自占精选大图位。
 */
export function ToolkitPack({ items, onOpen }: ToolkitPackProps) {
  if (!items.length) return null

  const readyN = items.filter((i) => i.enabled).length

  return (
    <section className="space-y-3">
      <div className="overflow-hidden rounded-2xl border border-border/50 bg-card shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Package className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-tight text-foreground">
                小工具包
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                姿势、高清、换色、三视图等常用修补能力，点开即用
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
            {readyN}/{items.length} 可用
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 p-3 sm:grid-cols-3 sm:gap-3 sm:p-4 lg:grid-cols-4 xl:grid-cols-6">
          {items.map((item) => {
            const Icon = item.Icon || FALLBACK_ICON[item.key] || Package
            const disabled = !item.enabled
            return (
              <button
                key={item.key}
                type="button"
                disabled={disabled}
                onClick={() => onOpen(item.key, item.enabled)}
                className={cn(
                  "group flex min-h-[5.75rem] flex-col items-start rounded-xl border border-border/50 bg-background/70 p-3 text-left transition-all",
                  !disabled &&
                    "hover:-translate-y-0.5 hover:border-primary/30 hover:bg-primary/[0.04] hover:shadow-sm focus-visible:shadow-[var(--focus-ring)]",
                  disabled && "cursor-not-allowed opacity-65",
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-lg",
                      disabled
                        ? "bg-muted text-muted-foreground"
                        : "bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground",
                    )}
                  >
                    {disabled ? <Lock className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                  </div>
                  {!disabled ? (
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                  ) : (
                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {item.badge || "即将上线"}
                    </span>
                  )}
                </div>
                <div className="mt-2.5 space-y-0.5">
                  <h3 className="text-sm font-semibold leading-tight text-foreground">
                    {item.title}
                  </h3>
                  <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                    {item.description}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}

export function toToolkitItems(cards: HomeToolCard[]): ToolkitItem[] {
  return cards.map((c) => ({
    key: c.key,
    title: c.shortLabel || c.title,
    description: c.description,
    enabled: c.enabled,
    badge: c.badge,
    Icon: c.icon,
  }))
}
