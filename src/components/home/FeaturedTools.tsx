import { ArrowRight, Lock, MessageSquare, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { CompareCover } from "@/components/home/CompareCover"
import type { HomeToolCard } from "@/pages/Home/useHome"

interface FeaturedToolsProps {
  cards: HomeToolCard[]
  onOpen: (key: string, enabled: boolean) => void
}

/**
 * 绘蛙式大卡：白底圆角、标题左上、箭头右上、中间大图 before→after 铺满
 */
export function FeaturedTools({ cards, onOpen }: FeaturedToolsProps) {
  if (!cards.length) return null

  return (
    <section className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:gap-5 2xl:grid-cols-3">
        {cards.map((card) => {
          const disabled = !card.enabled
          const isCompare = Boolean(card.compareBefore && card.compareAfter)

          return (
            <div
              key={card.key}
              className={cn(
                "group flex flex-col overflow-hidden rounded-2xl border border-border/50 bg-card shadow-md transition-all duration-300",
                !disabled && "hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-lg",
                disabled && "opacity-75",
              )}
            >
              {/* 顶栏：标题 + 圆箭头 */}
              <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5">
                <h3 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
                  {card.title}
                </h3>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onOpen(card.key, card.enabled)}
                  className={cn(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all",
                    disabled
                      ? "cursor-not-allowed bg-muted text-muted-foreground"
                      : "bg-foreground/80 text-background shadow-sm hover:bg-primary hover:text-primary-foreground focus-visible:shadow-[var(--focus-ring)]",
                  )}
                  title={disabled ? card.badge || "即将上线" : `进入${card.title}`}
                >
                  {disabled ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowRight className="h-4 w-4" />
                  )}
                </button>
              </div>

              {/* 主图区 */}
              <div className="relative mx-3 mb-3.5 overflow-hidden rounded-xl bg-muted/20">
                {isCompare ? (
                  <CompareCover
                    beforeUrl={card.compareBefore!}
                    afterUrl={card.compareAfter!}
                  />
                ) : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onOpen(card.key, card.enabled)}
                    className={cn(
                      "block w-full",
                      disabled ? "cursor-not-allowed" : "cursor-pointer",
                    )}
                  >
                    {card.coverImage ? (
                      // 固定 16:10 功能块高度，封面按原比例居中；更宽/更高时两侧或上下留白，不裁切、不撑大卡片
                      <div className="relative aspect-[16/10] w-full overflow-hidden bg-muted/30">
                        <img
                          src={card.coverImage}
                          alt={card.title}
                          className="absolute inset-0 h-full w-full object-contain object-center"
                          loading="lazy"
                          draggable={false}
                        />
                      </div>
                    ) : card.coverTone === "chat" || card.key === "ai-chat" ? (
                      <div className="relative flex aspect-[16/10] w-full flex-col justify-between overflow-hidden bg-gradient-to-br from-primary/15 via-secondary/50 to-background p-5 text-left">
                        <div
                          aria-hidden
                          className="pointer-events-none absolute -right-6 -top-6 h-28 w-28 rounded-full bg-primary/20 blur-2xl"
                        />
                        <div
                          aria-hidden
                          className="pointer-events-none absolute bottom-0 left-8 h-20 w-20 rounded-full bg-primary/10 blur-xl"
                        />
                        <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-md">
                          <MessageSquare className="h-5 w-5" />
                        </div>
                        <div className="relative space-y-1.5">
                          <p className="inline-flex items-center gap-1 rounded-full bg-background/70 px-2 py-0.5 text-[11px] font-medium text-primary backdrop-blur-sm">
                            <Sparkles className="h-3 w-3" />
                            写词入口
                          </p>
                          <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
                            {card.description || "多轮对话写提示词，一键送到一句话改图"}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="flex aspect-[16/10] items-center justify-center bg-muted text-sm text-muted-foreground">
                        {card.shortLabel}
                      </div>
                    )}
                  </button>
                )}
              </div>

              </div>
          )
        })}
      </div>
    </section>
  )
}
