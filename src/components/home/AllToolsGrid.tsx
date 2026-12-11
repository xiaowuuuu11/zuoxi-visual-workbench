import { Lock } from "lucide-react"
import { cn } from "@/lib/utils"
import type { HomeToolCard } from "@/pages/Home/useHome"

interface AllToolsGridProps {
  cards: HomeToolCard[]
  onOpen: (key: string, enabled: boolean) => void
}

/**
 * 次要工具：不重构大图，轻量「图标 + 名称」方块
 */
export function AllToolsGrid({ cards, onOpen }: AllToolsGridProps) {
  if (!cards.length) return null

  return (
    <section className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        {cards.map((card) => {
          const Icon = card.icon
          const disabled = !card.enabled
          return (
            <button
              key={card.key}
              type="button"
              disabled={disabled}
              onClick={() => onOpen(card.key, card.enabled)}
              className={cn(
                "group flex min-h-[7.5rem] flex-col items-start rounded-2xl border border-border/60 bg-card p-4 text-left shadow-sm transition-all",
                !disabled &&
                  "hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md focus-visible:shadow-[var(--focus-ring)]",
                disabled && "cursor-not-allowed opacity-70",
              )}
            >
              <div className="flex w-full items-start justify-between gap-2">
                <div
                  className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-xl",
                    disabled
                      ? "bg-muted text-muted-foreground"
                      : "bg-primary/10 text-primary",
                  )}
                >
                  {disabled ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Icon className="h-5 w-5" />
                  )}
                </div>
                {disabled && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {card.badge || "即将上线"}
                  </span>
                )}
              </div>
              <div className="mt-3 space-y-1">
                <h3 className="text-sm font-semibold text-foreground">
                  {card.title}
                </h3>
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  {card.description}
                </p>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
