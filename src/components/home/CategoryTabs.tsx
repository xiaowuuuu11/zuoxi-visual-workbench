import { cn } from "@/lib/utils"
import type { HomeCategory } from "@/pages/Home/useHome"

interface CategoryTabsProps {
  categories: HomeCategory[]
  activeId: string
  counts: Map<string, number>
  onChange: (id: string) => void
}

export function CategoryTabs({
  categories,
  activeId,
  counts,
  onChange,
}: CategoryTabsProps) {
  return (
    <div className="sticky top-16 z-20 -mx-1 overflow-x-auto px-1 pb-1">
      <div className="inline-flex min-w-full items-center gap-2 rounded-2xl border border-border/60 bg-card/90 p-1.5 shadow-md backdrop-blur-md sm:min-w-0 sm:flex-wrap">
        {categories.map((cat) => {
          const active = cat.id === activeId
          const count = counts.get(cat.id) ?? 0
          // 空类目仍展示，但弱化
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onChange(cat.id)}
              className={cn(
                "shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition-all",
                "focus-visible:shadow-[var(--focus-ring)]",
                active
                  ? "bg-primary text-primary-foreground shadow-md"
                  : "bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                count === 0 && "opacity-50",
              )}
            >
              {cat.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
