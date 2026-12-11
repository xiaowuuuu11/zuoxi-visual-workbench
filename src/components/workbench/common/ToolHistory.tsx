import { useState } from "react"
import { Star, Trash2, RotateCcw, Loader2, Copy, Heart } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { AigcHistoryItem } from "@/lib/aigc"
import { downloadAigcResult } from "@/lib/aigc"

interface ToolHistoryProps {
  items: AigcHistoryItem[]
  onReuse: (item: AigcHistoryItem) => void
  onDelete: (jobId: string) => void
  onToggleFavorite: (jobId: string, favorite: boolean) => void
  onRate: (jobId: string, rating: number) => void
  activeJobId?: string | null
}

export function ToolHistory({ items, onReuse, onDelete, onToggleFavorite, onRate, activeJobId }: ToolHistoryProps) {
  const [filter, setFilter] = useState<"all" | "running" | "success" | "favorite">("all")

  const filtered = items.filter((it) => {
    if (filter === "running") return it.status === "running"
    if (filter === "success") return it.status === "success"
    if (filter === "favorite") return !!it.favorite
    return true
  })

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card/60 p-6 text-center text-sm text-muted-foreground">
        还没有生成记录，首次生成后会出现在这里
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">历史记录</h3>
        <div className="flex gap-1 rounded-full bg-muted/60 p-0.5 text-xs">
          {([
            ["all", "全部"],
            ["running", "进行中"],
            ["success", "成功"],
            ["favorite", "收藏"],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={cn(
                "rounded-full px-3 py-1 transition-colors",
                filter === k ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {filtered.map((it) => {
          const isRunning = it.status === "running"
          const isActive = it.taskId === activeJobId
          return (
            <div
              key={it.taskId}
              className={cn(
                "group relative overflow-hidden rounded-xl border bg-card transition-all",
                isActive ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-primary/40",
              )}
            >
              <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted/30">
                {it.resultUrl ? (
                  <img src={it.resultUrl} alt="历史" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    {isRunning ? (
                      <Loader2 className="h-6 w-6 animate-spin text-primary" />
                    ) : (
                      <span className="text-xs text-muted-foreground">未完成</span>
                    )}
                  </div>
                )}
                <button
                  onClick={() => onToggleFavorite(it.taskId, !it.favorite)}
                  className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-background/80 backdrop-blur transition-opacity opacity-0 group-hover:opacity-100"
                >
                  <Heart className={cn("h-3.5 w-3.5", it.favorite ? "fill-primary text-primary" : "text-muted-foreground")} />
                </button>
                {isRunning && (
                  <div className="absolute left-1.5 top-1.5 rounded-full bg-primary/90 px-2 py-0.5 text-[10px] font-medium text-primary-foreground">
                    生成中
                  </div>
                )}
              </div>
              <div className="p-2">
                <div className="mb-1 flex items-center gap-0.5 text-muted-foreground">
                  {[1, 2, 3, 4, 5].map((r) => (
                    <button
                      key={r}
                      onClick={() => onRate(it.taskId, r)}
                      className="transition-colors hover:text-primary"
                    >
                      <Star className={cn("h-3 w-3", it.rating && it.rating >= r ? "fill-primary text-primary" : "")} />
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[11px] text-muted-foreground">
                    {it.created ? new Date(it.created).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}
                  </span>
                  <div className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => onReuse(it)} title="复用参数">
                      <RotateCcw className="h-3 w-3" />
                    </Button>
                    {it.resultUrl && (
                      <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => downloadAigcResult(it.resultUrl!)} title="下载">
                        <Copy className="h-3 w-3" />
                      </Button>
                    )}
                    <Button size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={() => onDelete(it.taskId)} title="删除">
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
