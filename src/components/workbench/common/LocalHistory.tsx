import { useState } from "react"
import { Star, Trash2, RotateCcw, Heart, Download, CheckSquare, Square, Images, X, Trash } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ImageLightbox } from "./ImageLightbox"
import { recordDownload } from "@/components/workbench/dashboard/Dashboard"

export interface LocalHistoryItem {
  id: string
  toolKey: string
  images: string[]
  createdAt: number
  prompt: string
  scalars: Record<string, string | boolean>
  favorite: boolean
  rating: number
}

interface Props {
  items: LocalHistoryItem[]
  onReuse: (item: LocalHistoryItem) => void
  onDelete: (id: string) => void
  onBatchDelete: (ids: string[]) => void
  onToggleFavorite: (id: string, favorite: boolean) => void
  onRate: (id: string, rating: number) => void
  activeId?: string | null
}

export function LocalHistory({ items, onReuse, onDelete, onBatchDelete, onToggleFavorite, onRate, activeId }: Props) {
  const [filter, setFilter] = useState<"all" | "favorite">("all")
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null)

  const filtered = items.filter((it) => filter === "all" || it.favorite)

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  const selectAll = () => {
    if (selected.size === filtered.length) setSelected(new Set())
    else setSelected(new Set(filtered.map((it) => it.id)))
  }
  const exitSelect = () => { setSelectMode(false); setSelected(new Set()) }
  const batchDelete = () => {
    onBatchDelete(Array.from(selected))
    exitSelect()
  }
  const batchDownload = () => {
    const targetItems = items.filter((it) => selected.has(it.id))
    void (async () => {
      const { downloadImage } = await import("@/lib/download")
      for (const it of targetItems) {
        for (let j = 0; j < it.images.length; j++) {
          const url = it.images[j]
          if (!url) continue
          try {
            await downloadImage(url, `product-${it.id.slice(0, 8)}-${j + 1}.png`)
            recordDownload(`${it.id}#${j}`)
          } catch {
            /* 单张失败跳过，不计下载 */
          }
        }
      }
    })()
  }

  const previewItem = (item: LocalHistoryItem, startIndex = 0) => {
    if (selectMode) { toggleSelect(item.id); return }
    setLightbox({ images: item.images, index: startIndex })
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl p-6 text-center text-sm text-muted-foreground">
        还没有生成记录，首次生成后会出现在这里（保存在本地浏览器）
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">历史记录</h3>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{items.length} 条</span>
        </div>
        <div className="flex items-center gap-2">
          {selectMode ? (
            <>
              <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={selectAll}>
                {selected.size === filtered.length ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                全选
              </Button>
              <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={batchDownload} disabled={selected.size === 0}>
                <Download className="h-3.5 w-3.5" />
                批量下载
              </Button>
              <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs text-destructive hover:text-destructive" onClick={batchDelete} disabled={selected.size === 0}>
                <Trash2 className="h-3.5 w-3.5" />
                删除 {selected.size > 0 ? `(${selected.size})` : ""}
              </Button>
              <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={exitSelect}>
                <X className="h-3.5 w-3.5" /> 取消
              </Button>
            </>
          ) : (
            <>
              <div className="flex gap-1 rounded-full bg-muted/60 p-0.5 text-xs">
                {([["all", "全部"], ["favorite", "收藏"]] as const).map(([k, label]) => (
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
              <Button size="sm" variant="outline" className="h-7 gap-1 rounded-full text-xs" onClick={() => setSelectMode(true)}>
                <CheckSquare className="h-3.5 w-3.5" /> 批量操作
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {filtered.map((it) => {
          const isActive = it.id === activeId
          const isSelected = selected.has(it.id)
          const multi = it.images.length > 1
          return (
            <div
              key={it.id}
              className={cn(
                "group relative overflow-hidden rounded-xl border bg-card transition-all",
                isActive ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-primary/40",
                isSelected && "ring-2 ring-primary border-primary",
                selectMode && "cursor-pointer",
              )}
              onClick={() => selectMode && toggleSelect(it.id)}
            >
              <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted/30">
                {it.images[0] ? (
                  <img
                    src={it.images[0]}
                    alt="历史"
                    className={cn("h-full w-full object-cover transition-transform", !selectMode && "group-hover:scale-[1.03]")}
                    onClick={(e) => { if (!selectMode) { e.stopPropagation(); previewItem(it, 0) } }}
                  />
                ) : (
                  <span className="text-xs text-muted-foreground">无图</span>
                )}
                {selectMode && (
                  <div className={cn(
                    "absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-background/90 shadow",
                    isSelected ? "text-primary" : "text-muted-foreground",
                  )}>
                    {isSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                  </div>
                )}
                {multi && (
                  <button
                    onClick={(e) => { e.stopPropagation(); previewItem(it, 0) }}
                    className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-foreground/80 px-2 py-0.5 text-[10px] font-medium text-background backdrop-blur hover:bg-foreground"
                  >
                    <Images className="h-3 w-3" />{it.images.length}
                  </button>
                )}
                {!selectMode && (
                  <button
                    onClick={(e) => { e.stopPropagation(); onToggleFavorite(it.id, !it.favorite) }}
                    className="absolute right-1.5 bottom-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-background/80 backdrop-blur transition-opacity opacity-0 group-hover:opacity-100"
                  >
                    <Heart className={cn("h-3.5 w-3.5", it.favorite ? "fill-primary text-primary" : "text-muted-foreground")} />
                  </button>
                )}
              </div>

              {multi && !selectMode && (
                <div className="flex gap-1 overflow-x-auto border-t border-border/60 p-1.5">
                  {it.images.slice(0, 5).map((url, idx) => (
                    <button
                      key={idx}
                      onClick={(e) => { e.stopPropagation(); previewItem(it, idx) }}
                      className="relative h-8 w-8 shrink-0 overflow-hidden rounded-md border border-border/60 hover:border-primary"
                    >
                      <img src={url} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}

              <div className="p-2">
                <div className="mb-1 flex items-center gap-0.5 text-muted-foreground">
                  {[1, 2, 3, 4, 5].map((r) => (
                    <button
                      key={r}
                      onClick={(e) => { e.stopPropagation(); onRate(it.id, r) }}
                      className="transition-colors hover:text-primary"
                    >
                      <Star className={cn("h-3 w-3", it.rating >= r ? "fill-primary text-primary" : "")} />
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[11px] text-muted-foreground">
                    {new Date(it.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  </span>
                  {!selectMode && (
                    <div className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <Button size="icon" variant="ghost" className="h-6 w-6" onClick={(e) => { e.stopPropagation(); onReuse(it) }} title="查看结果">
                        <RotateCcw className="h-3 w-3" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        title={multi ? "下载全部" : "下载"}
                        onClick={(e) => {
                          e.stopPropagation()
                          void (async () => {
                            const { downloadImage } = await import("@/lib/download")
                            for (let j = 0; j < it.images.length; j++) {
                              const url = it.images[j]
                              if (!url) continue
                              try {
                                await downloadImage(url, `product-${it.id.slice(0, 8)}-${j + 1}.png`)
                                recordDownload(`${it.id}#${j}`)
                              } catch {
                                /* 单张失败跳过，不计下载 */
                              }
                            }
                          })()
                        }}
                      >
                          <Download className="h-3 w-3" />
                        </Button>
                      <Button size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={(e) => { e.stopPropagation(); onDelete(it.id) }} title="删除">
                        <Trash className="h-3 w-3" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          index={lightbox.index}
          open={true}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  )
}
