import { useEffect, useMemo, useRef, useState } from "react"
import type { DateRange as CalendarDateRange } from "react-day-picker"
import { createPortal } from "react-dom"
import {
  listAssets,
  listUserLibraryAssets,
  deleteAssets,
  updateAsset,
  saveUserAsset,
  assetObjectUrl,
  dedupeGeneratedAssets,
  INPUT_REF_TAG,
  type AssetRecord,
  type AssetCategory,
  CATEGORY_LABELS,
} from "@/lib/assetStore"
import { ImageLightbox } from "@/components/workbench/common/ImageLightbox"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { Heart, Trash2, Download, CheckSquare, Square, X, Images, HardDrive, Trash, RotateCcw, Upload, Pencil, CalendarDays, Search, ChevronLeft, ChevronRight, LayoutGrid } from "lucide-react"
import { CREATIVE_BOARDS } from "@/config/creativeBoards"
import { decodeRhToken } from "@/lib/rhLogin"
import { useAccount } from "@/hooks/useAccount"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { recordDownload } from "@/components/workbench/dashboard/Dashboard"

interface AssetLibraryProps {
  onReuseParams?: (asset: AssetRecord) => void
  defaultCategory?: AssetCategory | "all"
  favOnly?: boolean
}

type DateRange = "all" | "today" | "7d" | "30d"
type HistoryDateFilter = CalendarDateRange | undefined

function withinPresetDateRange(ts: number, range: DateRange): boolean {
  if (range === "all") return true
  const now = Date.now()
  const day = 24 * 60 * 60 * 1000
  if (range === "today") {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return ts >= start.getTime()
  }
  return ts >= now - (range === "7d" ? 7 : 30) * day
}

function withinHistoryDateRange(ts: number, range: HistoryDateFilter): boolean {
  if (!range?.from && !range?.to) return true
  const from = new Date(range.from || range.to as Date)
  from.setHours(0, 0, 0, 0)
  const to = new Date(range.to || range.from as Date)
  to.setHours(23, 59, 59, 999)
  return ts >= from.getTime() && ts <= to.getTime()
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function AssetLibrary(props: AssetLibraryProps) { return <AssetView {...props} /> }
export function AssetView({ defaultCategory = "all", favOnly: initFav = false }: AssetLibraryProps) {
  const [items, setItems] = useState<AssetRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [favOnly, setFavOnly] = useState(initFav)
  const [catFilter, setCatFilter] = useState<string>(defaultCategory as string)
  const [dateFilter, setDateFilter] = useState<DateRange>("all")
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null)
  const [objectUrls, setObjectUrls] = useState<Record<string, string>>({})
  const uploadRef = useRef<HTMLInputElement>(null)
  // 上传后弹出分类选择：预设分类或自定义
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pendingCat, setPendingCat] = useState<AssetCategory | string>("")
  const [customCat, setCustomCat] = useState("")
  const [renameTarget, setRenameTarget] = useState<AssetRecord | null>(null)
  const [renameDraft, setRenameDraft] = useState("")
  // 自定义分类（持久化）
  const [customCats, setCustomCats] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("asset_custom_cats") || "[]") } catch { return [] }
  })
  useEffect(() => {
    try { localStorage.setItem("asset_custom_cats", JSON.stringify(customCats)) } catch {}
  }, [customCats])

  const refresh = async () => {
    setLoading(true)
    // 素材库只展示用户手动上传的；AI 成片在「历史记录」，任务参考图不展示
    const list = await listUserLibraryAssets()
    setItems(list)
    setLoading(false)
  }

  useEffect(() => { refresh() }, [])

  useEffect(() => {
    const urls: Record<string, string> = {}
    items.forEach((it) => { urls[it.id] = assetObjectUrl(it) })
    setObjectUrls(urls)
    return () => {
      Object.values(urls).forEach((u) => {
        if (u.startsWith("blob:")) URL.revokeObjectURL(u)
      })
    }
  }, [items])

  const filtered = useMemo(() => {
    return items.filter((it) => {
      if (favOnly && !it.favorite) return false
      if (catFilter !== "all") {
        if (String(catFilter).startsWith("__custom:")) {
          const tag = String(catFilter).slice("__custom:".length)
          if (!it.tags?.includes(`custom:${tag}`)) return false
        } else {
          if (it.category !== catFilter) return false
        }
      }
      if (!withinPresetDateRange(it.createdAt, dateFilter)) return false
      return true
    })
  }, [items, favOnly, catFilter, dateFilter])

  const totalBytes = useMemo(
    () => items.reduce((s, it) => s + (it.blob?.size || 0), 0),
    [items],
  )

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const n = new Set(prev)
      if (n.has(id)) n.delete(id); else n.add(id)
      return n
    })
  }
  const selectAll = () => {
    if (selected.size === filtered.length) setSelected(new Set())
    else setSelected(new Set(filtered.map((i) => i.id)))
  }
  const exitSelect = () => { setSelectMode(false); setSelected(new Set()) }
  const doBatchDelete = async () => {
    await deleteAssets(Array.from(selected))
    exitSelect()
    refresh()
  }
  const doBatchDownload = () => {
    void (async () => {
      const { downloadImage } = await import("@/lib/download")
      const targets = Array.from(selected)
        .map((id) => items.find((i) => i.id === id))
        .filter((it): it is AssetRecord => !!it && !!objectUrls[it.id])
      for (const it of targets) {
        try {
          await downloadImage(objectUrls[it.id], `asset-${it.id.slice(0, 10)}.png`)
          recordDownload(it.id || objectUrls[it.id])
        } catch {
          /* 单张失败跳过，不计下载 */
        }
      }
    })()
  }
  const toggleFav = async (it: AssetRecord) => {
    await updateAsset(it.id, { favorite: !it.favorite })
    refresh()
  }
  const deleteOne = async (id: string) => {
    await deleteAssets([id])
    refresh()
  }

  const openRename = (it: AssetRecord) => {
    setRenameTarget(it)
    setRenameDraft((it.name || "").trim())
  }

  const confirmRename = async () => {
    if (!renameTarget) return
    const next = renameDraft.trim()
    if (!next) return
    await updateAsset(renameTarget.id, { name: next })
    setRenameTarget(null)
    setRenameDraft("")
    await refresh()
  }

  // 选择文件后弹出分类选择器
  const onFileChosen = (files: FileList | null) => {
    if (!files || files.length === 0) return
    setPendingFiles(Array.from(files).filter((f) => f.type.startsWith("image/")))
    setPendingCat("")
    setCustomCat("")
    setPickerOpen(true)
  }
  // 在弹层里确认分类后真正保存
  const confirmUpload = async () => {
    let cat: string = pendingCat
    if (!cat) {
      const trimmed = customCat.trim()
      if (trimmed) {
        cat = trimmed
        if (!customCats.includes(trimmed)) setCustomCats((c) => [...c, trimmed])
      }
    }
    if (!cat) return
    // 保存：预设分类用 AssetCategory，自定义分类存在 tags 里、category 留 "custom"
    const isPreset = (Object.keys(CATEGORY_LABELS) as string[]).includes(cat)
    for (const f of pendingFiles) {
      if (isPreset) {
        await saveUserAsset(f, cat as AssetCategory)
      } else {
        const rec = await saveUserAsset(f, "person") // 占位 category
        await updateAsset(rec.id, {
          category: undefined,
          tags: [...(rec.tags || []), `custom:${cat}`],
          name: f.name,
        })
      }
    }
    setPickerOpen(false)
    setPendingFiles([])
    refresh()
  }

  // 显示用的分类（预设 + 自定义）
  const allCategories = useMemo(() => {
    const presets = (Object.keys(CATEGORY_LABELS) as AssetCategory[]).map((k) => ({ key: k, label: CATEGORY_LABELS[k] }))
    const customs = customCats.map((c) => ({ key: `__custom:${c}`, label: c, custom: true }))
    return [...presets, ...customs]
  }, [customCats])

  const openLightbox = (start: AssetRecord) => {
    const urls = filtered.map((it) => objectUrls[it.id]).filter(Boolean)
    const idx = filtered.findIndex((it) => it.id === start.id)
    setLightbox({ images: urls, index: idx < 0 ? 0 : idx })
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/80 text-primary-foreground shadow-md">
                <Images className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight text-foreground">素材库</h2>
                <p className="text-[11px] text-muted-foreground">人物/姿势/服装/背景/配饰分类管理；从这里选图也能上传到棚拍图生成</p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <HardDrive className="h-3.5 w-3.5" />
            <span>{items.length} 张 · {formatSize(totalBytes)}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 rounded-full bg-muted/60 p-0.5 text-xs">
            <button
              onClick={() => setCatFilter("all")}
              className={cn(
                "rounded-full px-2.5 py-1 transition-colors",
                catFilter === "all" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              全部
            </button>
            {allCategories.map((t) => (
              <button
                key={t.key}
                onClick={() => setCatFilter(t.key as AssetCategory | string)}
                className={cn(
                  "rounded-full px-2.5 py-1 transition-colors",
                  catFilter === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
              </button>
            ))}
            <button
              onClick={() => setFavOnly((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors",
                favOnly ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Heart className="h-3 w-3" /> 收藏
            </button>
          </div>

          <Select value={dateFilter} onValueChange={(v) => setDateFilter(v as DateRange)}>
            <SelectTrigger className="h-8 w-[120px] rounded-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部时间</SelectItem>
              <SelectItem value="today">今天</SelectItem>
              <SelectItem value="7d">近 7 天</SelectItem>
              <SelectItem value="30d">近 30 天</SelectItem>
            </SelectContent>
          </Select>

          <span className="text-xs text-muted-foreground">共 {filtered.length} 张</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="h-8 gap-1 rounded-full text-xs bg-primary text-primary-foreground" onClick={() => uploadRef.current?.click()}>
            <Upload className="h-3 w-3" /> 上传素材
          </Button>
          <input
            ref={uploadRef}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => { onFileChosen(e.target.files); e.target.value = "" }}
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2">
        {selectMode ? (
          <>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={selectAll}>
              {selected.size === filtered.length ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
              全选
            </Button>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={doBatchDownload} disabled={selected.size === 0}>
              <Download className="h-3.5 w-3.5" /> 批量下载
            </Button>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs text-destructive hover:text-destructive" onClick={doBatchDelete} disabled={selected.size === 0}>
              <Trash2 className="h-3.5 w-3.5" /> 删除 {selected.size > 0 ? `(${selected.size})` : ""}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={exitSelect}>
              <X className="h-3.5 w-3.5" /> 取消
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" className="h-7 gap-1 rounded-full text-xs" onClick={() => setSelectMode(true)}>
            <CheckSquare className="h-3.5 w-3.5" /> 批量操作
          </Button>
        )}
      </div>

{loading ? (
        <div className="p-12 text-center text-sm text-muted-foreground">加载中…</div>
      ) : filtered.length === 0 ? (
        <div className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 p-10 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Images className="h-6 w-6" />
          </div>
          <p className="text-sm font-medium text-foreground">还没有素材</p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            在这里上传人物形象、姿势、服装、背景、配饰等素材；上传商品图时可以从本地或素材库选图
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {filtered.map((it) => {
            const url = objectUrls[it.id]
            const isSelected = selected.has(it.id)
            const date = new Date(it.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
            return (
              <div
                key={it.id}
                className={cn(
                  "group relative overflow-hidden rounded-xl border bg-card transition-all",
                  isSelected ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-primary/40",
                  selectMode && "cursor-pointer",
                )}
                onClick={() => selectMode && toggleSelect(it.id)}
              >
                <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted/30">
                  {url && (
                    <img
                      src={url}
                      alt=""
                      className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
                      onClick={(e) => { if (!selectMode) { e.stopPropagation(); openLightbox(it) } }}
                    />
                  )}
                  {selectMode && (
                    <div className={cn(
                      "absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-background/90 shadow",
                      isSelected ? "text-primary" : "text-muted-foreground",
                    )}>
                      {isSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                    </div>
                  )}
                  {it.category && (
                    <span className="absolute left-1.5 top-1.5 rounded bg-foreground/70 px-1.5 py-0.5 text-[10px] text-background">
                      {CATEGORY_LABELS[it.category]}
                    </span>
                  )}
                  {!selectMode && (
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleFav(it) }}
                      className="absolute right-1.5 bottom-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-background/80 opacity-0 backdrop-blur transition-opacity group-hover:opacity-100"
                    >
                      <Heart className={cn("h-3.5 w-3.5", it.favorite ? "fill-primary text-primary" : "text-muted-foreground")} />
                    </button>
                  )}
                </div>
                <div className="p-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] text-muted-foreground">{date}</span>
                    {!selectMode && (
                      <div className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          title="重命名文件"
                          onClick={(e) => { e.stopPropagation(); openRename(it) }}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-foreground hover:bg-muted"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        {url && (
                          <button
                            type="button"
                            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-muted"
                            title="下载"
                            onClick={(e) => {
                              e.stopPropagation()
                              void (async () => {
                                try {
                                  const { downloadImage } = await import("@/lib/download")
                                  {
                                    const base = (it.name || `asset-${it.id.slice(0, 10)}`).replace(/\.[^.]+$/, "")
                                    await downloadImage(url, `${base || "asset"}.png`)
                                  }
                                  recordDownload(it.id || url)
                                } catch {
                                  /* 失败不计下载 */
                                }
                              })()
                            }}
                          >
                            <Download className="h-3 w-3" />
                          </button>
                        )}
                        <button onClick={(e) => { e.stopPropagation(); deleteOne(it.id) }} className="flex h-6 w-6 items-center justify-center rounded-md text-destructive hover:bg-destructive/10">
                          <Trash className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    title="重命名文件"
                    onClick={(e) => { e.stopPropagation(); openRename(it) }}
                    className="mt-0.5 block w-full truncate text-left text-[11px] text-foreground/80 hover:text-primary"
                  >
                    {it.name?.trim() || "未命名"}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {lightbox && (
        <ImageLightbox images={lightbox.images} index={lightbox.index} open onClose={() => setLightbox(null)} />
      )}

      {/* 上传后弹分类选择 */}
      {pickerOpen && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-foreground/60 p-4 backdrop-blur-sm" onClick={() => setPickerOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-foreground">选择分类</h3>
            <p className="mt-1 text-xs text-muted-foreground">共 {pendingFiles.length} 张图片将保存到所选分类</p>

            <div className="mt-4 grid grid-cols-2 gap-2">
              {(Object.keys(CATEGORY_LABELS) as AssetCategory[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPendingCat(k)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm transition-colors",
                    pendingCat === k ? "border-primary bg-primary/10 text-primary" : "border-border hover:border-primary/40",
                  )}
                >
                  {CATEGORY_LABELS[k]}
                </button>
              ))}
              {customCats.map((c: string) => (
                <button
                  key={`__c:${c}`}
                  type="button"
                  onClick={() => setPendingCat(c)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm transition-colors",
                    pendingCat === c ? "border-primary bg-primary/10 text-primary" : "border-border hover:border-primary/40",
                  )}
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="mt-4 flex items-center gap-2">
              <input
                type="text"
                placeholder="新建自定义分类..."
                value={customCat}
                onChange={(e) => { setCustomCat(e.target.value); setPendingCat("") }}
                className="flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPickerOpen(false)}>取消</Button>
              <Button disabled={!pendingCat && !customCat.trim()} onClick={() => void confirmUpload()}>保存</Button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null)
            setRenameDraft("")
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>重命名文件</DialogTitle>
          </DialogHeader>
          <Input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            placeholder="输入文件名"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                void confirmRename()
              }
            }}
          />
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setRenameTarget(null)
                setRenameDraft("")
              }}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={!renameDraft.trim()}
              onClick={() => void confirmRename()}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------- HistoryView：只读 AI 成片时间线（按任务合并，避免同次生成刷出多张重复卡） ----------
interface HistoryJobGroup {
  key: string
  jobId: string
  toolKey: string
  createdAt: number
  assets: AssetRecord[]
  cover: AssetRecord
}

/** 从参数快照里按优先级取一个标量值 */
function pickScalar(scalars: Record<string, string | boolean> | undefined, keys: string[]): string {
  if (!scalars) return ""
  for (const k of keys) {
    const v = scalars[k]
    if (v == null || v === "") continue
    const text = String(v)
    if (text === "false" || text === "undefined" || text === "null") continue
    return text
  }
  return ""
}

/** 历史详情左/中栏：可切换多张图的图片查看器 */
function HistoryImagePane({ title, assets, urls, onOpen }: {
  title: string
  assets: AssetRecord[]
  urls: Record<string, string>
  onOpen: (id: string) => void
}) {
  const [idx, setIdx] = useState(0)
  const safeIdx = Math.min(idx, Math.max(0, assets.length - 1))
  const current = assets[safeIdx]
  const url = current ? urls[current.id] : ""
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[#ECEBE4] bg-[#F7F6F1]">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#ECEBE4] px-3">
        <span className="text-[12px] font-medium text-foreground/70">
          {title}{assets.length > 1 ? ` ${safeIdx + 1}/${assets.length}` : ""}
        </span>
        <span className="text-[10px] text-muted-foreground">点击图片放大</span>
      </div>
      <div className="flex min-h-[300px] flex-1 items-center justify-center bg-[#F1EFEA] p-3">
        {url ? (
          <img
            src={url}
            alt={title}
            className="max-h-[520px] w-full cursor-zoom-in object-contain"
            onClick={() => onOpen(current.id)}
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <Images className="h-7 w-7 opacity-50" />
            <span className="text-[11px]">暂无{title}</span>
          </div>
        )}
      </div>
      {assets.length > 1 && (
        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-[#ECEBE4] bg-[#F7F6F1] p-2">
          {assets.map((a, i) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setIdx(i)}
              className={cn(
                "h-12 w-12 shrink-0 overflow-hidden rounded-md border bg-white transition-all",
                i === safeIdx ? "border-[#B98A3E] ring-2 ring-[#B98A3E]/40" : "border-[#E5E4DC] hover:border-[#B98A3E]",
              )}
              title={`${title} ${i + 1}`}
            >
              {urls[a.id] ? <img src={urls[a.id]} alt="" className="h-full w-full object-cover" /> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** 历史详情右栏：除输入/成片之外的全部参数信息 */
function HistoryInfoPane({ title, rows, prompt, actions }: {
  title: string
  rows: Array<{ label: string; value: string }>
  prompt: string
  actions?: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-[#ECEBE4] bg-white">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#ECEBE4] px-3">
        <span className="text-[12px] font-semibold text-foreground">{title}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {rows.map((r) => (
          <div key={r.label} className="flex items-start justify-between gap-3 text-[12px] leading-5">
            <span className="shrink-0 text-muted-foreground/80">{r.label}</span>
            <span className="min-w-0 break-all text-right text-foreground/85">{r.value || "—"}</span>
          </div>
        ))}
        <div className="border-t border-[#F1F0EA] pt-2.5">
          <div className="mb-1 text-[12px] text-muted-foreground/80">提示词</div>
          <div className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-[#F7F6F1] p-2 text-[11px] leading-relaxed text-foreground/80">
            {prompt || "—"}
          </div>
        </div>
      </div>
      {actions && <div className="shrink-0 border-t border-[#F1F0EA] p-3">{actions}</div>}
    </div>
  )
}

interface HistoryViewProps {
  onReuseParams?: (asset: AssetRecord) => void
  onSwitchTool?: (key: string) => void
  initialToolFilter?: string | null
}

/** 历史记录卡片上的时间：2026-12-12 16:35 */
function formatHistoryTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 历史记录左侧功能筛选（只列出有记录的模块） */
/** 左侧筛选只保留当前三大功能板块，名称与图标直接取 creativeBoards，避免各处叫法不一致 */
const HISTORY_FILTER_DEFS = CREATIVE_BOARDS.map((b) => ({ key: b.toolKey, label: b.name, Icon: b.icon }))

const HISTORY_FILTER_OPTIONS = [
  { key: "all", label: "全部", Icon: LayoutGrid },
  ...HISTORY_FILTER_DEFS,
]

/** 分页页码：1 … 4 5 6 … 93 */
function historyPageNumbers(current: number, total: number): Array<number | "gap"> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const marks = [...new Set([1, current - 1, current, current + 1, total])]
    .filter((n) => n >= 1 && n <= total)
    .sort((a, b) => a - b)
  const out: Array<number | "gap"> = []
  marks.forEach((n, i) => {
    if (i > 0 && n - marks[i - 1] > 1) out.push("gap")
    out.push(n)
  })
  return out
}
export function HistoryView({ onReuseParams, onSwitchTool, initialToolFilter }: HistoryViewProps) {
  const [items, setItems] = useState<AssetRecord[]>([])
  const [inputAssets, setInputAssets] = useState<AssetRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null)

  const refresh = async () => {
    setLoading(true)
    try {
      await dedupeGeneratedAssets()
    } catch {
      /* 清理失败不阻断列表 */
    }
    const all = await listAssets()
    const list = all
      .filter((a) => a.kind === "generated")
      .sort((a, b) => b.createdAt - a.createdAt)
    const inputs = all.filter(
      (a) => a.kind === "job-input" && a.tags?.includes(INPUT_REF_TAG) && Boolean(a.blob?.size || a.url),
    )
    setItems(list)
    setInputAssets(inputs)
    setLoading(false)
  }
  useEffect(() => {
    void refresh()
    refreshVideoHistory()
    const onHist = () => { void refresh() }
    window.addEventListener("gen-history-updated", onHist)
    window.addEventListener("gen-history-updated", refreshVideoHistory)
    return () => {
      window.removeEventListener("gen-history-updated", onHist)
      window.removeEventListener("gen-history-updated", refreshVideoHistory)
    }
  }, [])
  useEffect(() => {
    const next: Record<string, string> = {}
    ;[...items, ...inputAssets].forEach((it) => { next[it.id] = assetObjectUrl(it) })
    setUrls(next)
    return () => {
      Object.values(next).forEach((u) => {
        if (u.startsWith("blob:")) URL.revokeObjectURL(u)
      })
    }
  }, [items, inputAssets])

  const [filterTool, setFilterTool] = useState<string>(initialToolFilter || "all")
  const [dateFilter, setDateFilter] = useState<HistoryDateFilter>()
  const [imagePage, setImagePage] = useState(1)
  const [videoPage, setVideoPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [batchMode, setBatchMode] = useState(false)
  /** 点开某条历史后进入三栏详情；null 时保持原来的卡片列表 */
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null)
  const [keyword, setKeyword] = useState("")
  const [pageSize, setPageSize] = useState(10)
  const [jumpDraft, setJumpDraft] = useState("")
  const { account: currentAccount } = useAccount()
  // 账户名优先取本机登录账号（账号管理里可改），其次回退到 RunningHub SSO 昵称
  const accountName = useMemo(() => {
    if (currentAccount?.name) return currentAccount.name
    try {
      return decodeRhToken()?.nickName || "本机"
    } catch {
      return "本机"
    }
  }, [currentAccount])
  const [videoHistory, setVideoHistory] = useState<Array<{ id: string; toolKey: string; status: string; message: string; createdAt: number; videoUrl?: string; previewUrl?: string; generatedPrompt?: string; prompt?: string }>>([])

  const refreshVideoHistory = () => {
    try {
      const current = JSON.parse(localStorage.getItem("workbench_video_tasks_v2") || "[]")
      const legacy = JSON.parse(localStorage.getItem("workbench_video_tasks_v1") || "[]")
      const raw = Array.isArray(current) && current.length ? current : Array.isArray(legacy) ? legacy : []
      if ((!Array.isArray(current) || current.length === 0) && raw.length) {
        localStorage.setItem("workbench_video_tasks_v2", JSON.stringify(raw))
      }
      setVideoHistory(raw.filter((item) => item?.status === "succeeded" && Boolean(item.videoUrl || item.previewUrl)))
    } catch { setVideoHistory([]) }
  }

  useEffect(() => {
    if (initialToolFilter) setFilterTool(initialToolFilter)
  }, [initialToolFilter])

  const filteredItems = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return items.filter((it) => {
      if (filterTool !== "all" && it.toolKey !== filterTool) return false
      if (!withinHistoryDateRange(it.createdAt, dateFilter)) return false
      if (!kw) return true
      return (
        String(it.jobId || "").toLowerCase().includes(kw) ||
        it.id.toLowerCase().includes(kw) ||
        String(it.name || "").toLowerCase().includes(kw) ||
        String(it.prompt || "").toLowerCase().includes(kw)
      )
    })
  }, [items, filterTool, dateFilter, keyword])

  const groups = useMemo(() => {
    const filtered = filteredItems
    const map = new Map<string, AssetRecord[]>()
    for (const a of filtered) {
      const key = String(a.jobId || a.id)
      const arr = map.get(key) || []
      arr.push(a)
      map.set(key, arr)
    }
    const out: HistoryJobGroup[] = []
    for (const [jobId, assets] of map) {
      const sorted = [...assets].sort((a, b) => a.createdAt - b.createdAt)
      const cover = sorted[sorted.length - 1] || sorted[0]
      out.push({
        key: jobId,
        jobId,
        toolKey: cover?.toolKey || assets[0]?.toolKey || "",
        createdAt: Math.max(...assets.map((a) => a.createdAt || 0)),
        assets: sorted,
        cover,
      })
    }
    out.sort((a, b) => b.createdAt - a.createdAt)
    return out
  }, [filteredItems])

  /** 每个任务对应的输入图（按上传序号排序），用于三栏视图左栏 */
  const inputByJob = useMemo(() => {
    const map = new Map<string, AssetRecord[]>()
    for (const a of inputAssets) {
      const key = String(a.jobId || "")
      if (!key) continue
      const arr = map.get(key) || []
      arr.push(a)
      map.set(key, arr)
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => Number(a.scalars?.refIndex ?? 0) - Number(b.scalars?.refIndex ?? 0))
    }
    return map
  }, [inputAssets])

  const imageCount = filteredItems.length
  const imagePageCount = Math.max(1, Math.ceil(groups.length / pageSize))
  const pagedGroups = groups.slice((imagePage - 1) * pageSize, imagePage * pageSize)
  const filteredVideoHistory = useMemo(
    () => videoHistory.filter((item) => (filterTool === "all" || item.toolKey === filterTool) && withinHistoryDateRange(item.createdAt, dateFilter)),
    [videoHistory, filterTool, dateFilter],
  )
  const videoPageCount = Math.max(1, Math.ceil(filteredVideoHistory.length / 10))
  const pagedVideoHistory = filteredVideoHistory.slice((videoPage - 1) * 10, videoPage * 10)

  useEffect(() => {
    setImagePage(1)
    setVideoPage(1)
    setSelected(new Set())
    setActiveGroupKey(null)
  }, [filterTool, dateFilter, keyword, pageSize])

  useEffect(() => {
    if (imagePage > imagePageCount) setImagePage(imagePageCount)
  }, [imagePage, imagePageCount])

  useEffect(() => {
    if (videoPage > videoPageCount) setVideoPage(videoPageCount)
  }, [videoPage, videoPageCount])

  const allSelected = groups.length > 0 && groups.every((g) => selected.has(g.key))
  const activeGroup = activeGroupKey ? (groups.find((g) => g.key === activeGroupKey) || null) : null

  const openLB = (assets: AssetRecord[], startId?: string) => {
    const imgs = assets.map((a) => urls[a.id]).filter(Boolean)
    if (!imgs.length) return
    let idx = 0
    if (startId) {
      const i = assets.findIndex((a) => a.id === startId)
      if (i >= 0) {
        const u = urls[assets[i].id]
        const j = imgs.indexOf(u)
        if (j >= 0) idx = j
      }
    }
    setLightbox({ images: imgs, index: idx })
  }

  const toggleAll = () => {
    if (allSelected) setSelected(new Set())
    else setSelected(new Set(groups.map((g) => g.key)))
  }

  const idsOfSelectedGroups = () => {
    const ids: string[] = []
    for (const g of groups) {
      if (!selected.has(g.key)) continue
      for (const a of g.assets) ids.push(a.id)
    }
    return ids
  }

  const batchDelete = async () => {
    if (!selected.size) return
    if (!confirm(`确认删除 ${selected.size} 条历史记录？`)) return
    await deleteAssets(idsOfSelectedGroups())
    setSelected(new Set())
    refresh()
  }

  const batchDownload = async () => {
    if (!selected.size) return
    const { downloadImage } = await import("@/lib/download")
    for (const g of groups) {
      if (!selected.has(g.key)) continue
      for (const a of g.assets) {
        const url = urls[a.id]
        if (!url) continue
        try {
          await downloadImage(url, `generated-${a.id.slice(0, 10)}.png`)
          recordDownload(a.id || url)
        } catch {
          /* 单张失败跳过 */
        }
      }
    }
  }

  /** 功能名：当前三大板块用新叫法；旧记录沿用原工具名，仅用于历史卡片展示 */
  const TOOL_LABEL: Record<string, string> = {
    "outfit-change": "自由换衣",
    "face-swap": "换脸换背景",
    "freeform-gen": "自由创作",
    "product-shoot": "棚拍图生成",
    "face-upscale": "高清放大",
    "pose-transfer": "姿势迁移",
    "outdoor-shoot": "外景图生成",
    "color-swap": "一键换色",
    "person-three-view": "人物三视图",
    "flat-to-3d": "平铺转3D",
    "outfit-video": "服装展示视频",
    "prompt-generation": "提示词生成",
    "video-upscale": "视频放大",
    "ai-background": "背景生成",
    "virtual-launch": "虚拟试穿",
  }

  /** 左侧筛选：全部 + 当前三大功能板块（固定展示，便于切换） */
  const filterOptions = HISTORY_FILTER_OPTIONS

  const currentFilterLabel = filterTool === "all"
    ? "全部"
    : (HISTORY_FILTER_DEFS.find((d) => d.key === filterTool)?.label || TOOL_LABEL[filterTool] || filterTool)

  const pickFilter = (key: string) => {
    setFilterTool(key)
    setSelected(new Set())
  }

  /** 三栏详情右栏的信息行 */
  const historyInfoRows = (group: HistoryJobGroup) => {
    const it = group.cover
    const scalars = { ...(it.scalars || {}), ...(it.paramsSnapshot?.scalars || {}) }
    const jobShort = String(group.jobId || it.id).replace(/[^0-9a-zA-Z]/g, "").slice(-8) || it.id.slice(0, 8)
    return [
      { label: "创作模块", value: TOOL_LABEL[group.toolKey] || group.toolKey || "未知功能" },
      { label: "任务 ID", value: jobShort },
      { label: "分辨率", value: pickScalar(scalars, ["outfitResolution", "faceResolution", "resolution", "imageResolution", "upscaleResolution"]) },
      { label: "模型", value: pickScalar(scalars, ["modelFamily", "model", "modelSlug", "outfitModel", "faceModel", "aiModel"]) },
      { label: "比例", value: pickScalar(scalars, ["outfitAspectRatio", "faceAspectRatio", "aspectRatio", "imageAspectRatio"]) },
      { label: "张数", value: `${group.assets.length} 张` },
      { label: "创建时间", value: formatHistoryTime(group.createdAt) },
      { label: "账户", value: accountName },
    ]
  }

  /** 三栏详情右栏的操作区 */
  const historyActions = (group: HistoryJobGroup) => {
    const it = group.cover
    return (
      <div className="grid grid-cols-2 gap-2">
        {onReuseParams && (
          <button
            type="button"
            onClick={() => onReuseParams(it)}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-[#E5E4DC] bg-white px-2 text-[11px] text-foreground/75 transition-colors hover:border-[#B98A3E] hover:text-[#B98A3E]"
          >
            <RotateCcw className="h-3.5 w-3.5" /> 复用参数
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            void (async () => {
              try {
                const { downloadImage } = await import("@/lib/download")
                for (const a of group.assets) {
                  const u = urls[a.id]
                  if (!u) continue
                  await downloadImage(u, `generated-${a.id.slice(0, 10)}.png`)
                  recordDownload(a.id || u)
                }
              } catch { /* 单张失败跳过 */ }
            })()
          }}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-[#E5E4DC] bg-white px-2 text-[11px] text-foreground/75 transition-colors hover:border-[#B98A3E] hover:text-[#B98A3E]"
        >
          <Download className="h-3.5 w-3.5" /> 下载成片
        </button>
        {onSwitchTool && urls[it.id] && (
          <button
            type="button"
            onClick={() => {
              void (async () => {
                try {
                  const resp = await fetch(urls[it.id])
                  const blob = await resp.blob()
                  const file = new File([blob], `generated-${it.id.slice(0, 8)}.png`, { type: blob.type || "image/png" })
                  const onlyUpscale = { mode: "upscale-only", personKey: "generic", redrawStrength: "0.34" }
                  ;(window as any).__faceupscale_import_file = file
                  ;(window as any).__faceupscale_import_files = [file]
                  ;(window as any).__faceupscale_pending_file = file
                  ;(window as any).__faceupscale_pending_files = [file]
                  ;(window as any).__faceupscale_import_replace = true
                  ;(window as any).__faceupscale_import_scalars = onlyUpscale
                  ;(window as any).__faceupscale_import_ts = Date.now()
                  try {
                    sessionStorage.setItem("faceupscale_import", "1")
                    sessionStorage.setItem("faceupscale_import_count", "1")
                    sessionStorage.setItem("faceupscale_import_scalars", JSON.stringify(onlyUpscale))
                  } catch { /* ignore */ }
                  window.dispatchEvent(new Event("faceupscale_import_request"))
                  onSwitchTool("face-upscale")
                } catch { onSwitchTool("face-upscale") }
              })()
            }}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-[#E5E4DC] bg-white px-2 text-[11px] text-foreground/75 transition-colors hover:border-[#B98A3E] hover:text-[#B98A3E]"
          >
            <Images className="h-3.5 w-3.5" /> 高清放大
          </button>
        )}
        <button
          type="button"
          onClick={async () => {
            if (!confirm("确认删除该历史记录？")) return
            await deleteAssets(group.assets.map((a) => a.id))
            setActiveGroupKey(null)
            refresh()
          }}
          className="inline-flex h-8 items-center justify-center gap-1 rounded-md border border-destructive/30 bg-white px-2 text-[11px] text-destructive transition-colors hover:bg-destructive/5"
        >
          <Trash2 className="h-3.5 w-3.5" /> 删除
        </button>
      </div>
    )
  }

  const commitJump = () => {
    const n = parseInt(jumpDraft, 10)
    if (!Number.isFinite(n)) {
      setJumpDraft("")
      return
    }
    setImagePage(Math.min(Math.max(1, n), imagePageCount))
    setJumpDraft("")
  }

  return (
    <div className="flex gap-4">
      {/* 左侧：按功能筛选（格调大师式二级导航） */}
      <aside className="hidden w-[150px] shrink-0 md:block">
        <nav className="sticky top-20 space-y-0.5" aria-label="按功能筛选">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground/70">按功能</div>
          {filterOptions.map(({ key, label, Icon }) => {
            const active = filterTool === key
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => pickFilter(key)}
                className={cn(
                  "group flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-left text-[13px] transition-colors",
                  active
                    ? "bg-[#F6EFE0] font-medium text-[#6B5427] ring-1 ring-[#E7DCC4]"
                    : "text-foreground/70 hover:bg-muted/50 hover:text-foreground",
                )}
              >
                <Icon
                  className={cn("h-4 w-4 shrink-0", active ? "text-[#B98A3E]" : "text-muted-foreground")}
                  strokeWidth={1.7}
                />
                <span className="truncate">{label}</span>
              </button>
            )
          })}
        </nav>
      </aside>

      <div className="min-w-0 flex-1 space-y-3">
      {/* 顶部：历史记录 · 当前分类 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[13px]">
          <span className="font-semibold text-foreground">历史记录</span>
          <span className="text-muted-foreground/50">·</span>
          <span className="text-muted-foreground">{currentFilterLabel}</span>
        </div>
        <span className="text-[11px] text-muted-foreground">自动保存的生成成片，可预览、下载或删除</span>
      </div>

      {/* 筛选条：搜索 + 创建时间 + 批量操作 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[190px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" />
          <input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索任务 ID / 备注名…"
            className="h-8 w-full rounded-md border border-border bg-card pl-8 pr-2 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus:border-primary/50 focus:outline-none"
          />
        </div>
        <select
          className="h-8 rounded-md border border-border bg-card px-2 text-[12px] text-foreground focus:border-primary/50 focus:outline-none md:hidden"
          value={filterTool}
          onChange={(e) => pickFilter(e.target.value)}
        >
          {filterOptions.map((o) => (
            <option key={o.key} value={o.key}>{o.key === "all" ? "全部模块" : o.label}</option>
          ))}
        </select>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 gap-1.5 rounded-md px-2 text-[12px] font-normal">
              <span className="text-muted-foreground">创建时间</span>
              <span className="tabular-nums">
                {dateFilter?.from
                  ? `${dateFilter.from.toLocaleDateString("zh-CN")} - ${(dateFilter.to || dateFilter.from).toLocaleDateString("zh-CN")}`
                  : "全部时间"}
              </span>
              <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-auto p-0">
            <Calendar mode="range" selected={dateFilter} onSelect={setDateFilter} numberOfMonths={1} />
            <div className="flex items-center justify-between border-t border-border p-2">
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { const d = new Date(); setDateFilter({ from: d, to: d }) }}>今天</Button>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { const d = new Date(Date.now() - 86400000); setDateFilter({ from: d, to: d }) }}>昨天</Button>
              </div>
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setDateFilter(undefined)}>清空</Button>
            </div>
          </PopoverContent>
        </Popover>
        {!batchMode ? (
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1 rounded-md px-2.5 text-[12px] font-normal"
            onClick={() => setBatchMode(true)}
          >
            <CheckSquare className="h-3.5 w-3.5" /> 批量操作
          </Button>
        ) : (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleAll}
              className="flex h-8 items-center gap-1 rounded-md border border-border px-2 text-[12px] text-muted-foreground hover:text-foreground"
            >
              {allSelected ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
              已选 {selected.size}/{groups.length}
            </button>
            <Button size="sm" variant="outline" className="h-8 gap-1 rounded-md px-2 text-[12px] font-normal" disabled={!selected.size} onClick={batchDownload}>
              <Download className="h-3.5 w-3.5" /> 下载
            </Button>
            <Button size="sm" variant="outline" className="h-8 gap-1 rounded-md px-2 text-[12px] font-normal text-destructive" disabled={!selected.size} onClick={batchDelete}>
              <Trash2 className="h-3.5 w-3.5" /> 删除
            </Button>
            <Button size="sm" variant="ghost" className="h-8 rounded-md px-2 text-[12px] font-normal" onClick={() => { setBatchMode(false); setSelected(new Set()) }}>
              取消
            </Button>
          </div>
        )}
      </div>

      {!activeGroup && filteredVideoHistory.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold">视频任务</div>
            {videoPageCount > 1 && <div className="flex items-center gap-2 text-xs text-muted-foreground"><button type="button" disabled={videoPage === 1} onClick={() => setVideoPage((p) => p - 1)} className="disabled:opacity-40">上一页</button><span>第 {videoPage} / {videoPageCount} 页</span><button type="button" disabled={videoPage === videoPageCount} onClick={() => setVideoPage((p) => p + 1)} className="disabled:opacity-40">下一页</button></div>}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pagedVideoHistory.map((item) => (
              <div key={item.id} className="overflow-hidden rounded-xl border border-border bg-card">
                <div className="aspect-video bg-black">
                  {(item.videoUrl || item.previewUrl) ? <video src={item.videoUrl || item.previewUrl} controls className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center text-xs text-muted-foreground">{item.message || "排队中"}</div>}
                </div>
                <div className="flex items-center justify-between gap-2 p-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <span className="block truncate">{item.toolKey === "prompt-generation" ? "提示词生成" : item.toolKey === "outfit-video" ? "服装展示视频" : "视频放大"} · {item.message}</span>
                    {(item.generatedPrompt || item.prompt) && <p className="mt-1 max-h-16 overflow-y-auto whitespace-pre-wrap break-words text-[11px] text-muted-foreground">{item.generatedPrompt || item.prompt}</p>}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {(item.videoUrl || item.previewUrl) && <a className="text-primary hover:underline" href={item.videoUrl || item.previewUrl} download="zuoxi-video.mp4">下载</a>}
                    <button type="button" className="text-destructive hover:underline" onClick={() => { if (!confirm("确认删除该视频任务？")) return; const next = videoHistory.filter((x) => x.id !== item.id); setVideoHistory(next); localStorage.setItem("workbench_video_tasks_v2", JSON.stringify(next)) }}>删除</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeGroup ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px]">
              <button
                type="button"
                onClick={() => setActiveGroupKey(null)}
                className="inline-flex items-center gap-1 rounded-md border border-[#E5E4DC] bg-white px-2 py-1 text-[12px] text-foreground/75 transition-colors hover:border-[#B98A3E] hover:text-[#B98A3E]"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> 返回列表
              </button>
              <span className="text-muted-foreground/50">·</span>
              <span className="font-semibold text-foreground">历史记录详情</span>
              <span className="text-muted-foreground">
                {TOOL_LABEL[activeGroup.toolKey] || activeGroup.toolKey || "未知功能"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {formatHistoryTime(activeGroup.createdAt)}
              </span>
              <button
                type="button"
                onClick={() => setActiveGroupKey(null)}
                title="返回列表"
                aria-label="返回列表"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E4DC] bg-white text-foreground/65 transition-colors hover:border-[#B98A3E] hover:text-[#B98A3E]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_300px]">
            <HistoryImagePane
              title="输入图"
              assets={inputByJob.get(activeGroup.key) || []}
              urls={urls}
              onOpen={(id) => openLB(inputByJob.get(activeGroup.key) || [], id)}
            />
            <HistoryImagePane
              title="生成结果"
              assets={activeGroup.assets}
              urls={urls}
              onOpen={(id) => openLB(activeGroup.assets, id)}
            />
            <div className="min-w-0 lg:col-span-2 xl:col-span-1">
              <HistoryInfoPane
                title="信息"
                rows={historyInfoRows(activeGroup)}
                prompt={String(activeGroup.cover.prompt || activeGroup.cover.paramsSnapshot?.prompt || "")}
                actions={historyActions(activeGroup)}
              />
            </div>
          </div>
        </div>
      ) : loading ? (
        <div className="p-12 text-center text-sm text-muted-foreground">加载中…</div>
      ) : items.length === 0 ? (
        <div className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 p-10 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Images className="h-6 w-6" />
          </div>
          <p className="text-sm font-medium text-foreground">还没有生成记录</p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">生成成功后，成片会自动出现在这里</p>
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/60 py-10 text-center text-xs text-muted-foreground">
          {keyword.trim() ? `没有匹配「${keyword.trim()}」的记录` : "该模块暂无历史记录"}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {pagedGroups.map((group) => {
              const it = group.cover
              const url = urls[it.id]
              const isSel = selected.has(group.key)
              const toolName = TOOL_LABEL[group.toolKey] || group.toolKey || "未知功能"
              const count = group.assets.length
              const jobShort = String(group.jobId || it.id).replace(/[^0-9a-zA-Z]/g, "").slice(-8) || it.id.slice(0, 8)
              const remark = (it.name || "").trim() || "未命名"
              const timeText = formatHistoryTime(group.createdAt)
              return (
                <div
                  key={group.key}
                  className={cn(
                    "group relative overflow-hidden rounded-xl border bg-card transition-all",
                    batchMode && "cursor-pointer",
                    !batchMode && "cursor-pointer",
                    isSel
                      ? "border-primary ring-[3px] ring-primary/40 shadow-[0_0_0_1px_hsl(var(--primary))]"
                      : "border-border hover:border-primary/40",
                  )}
                  onClick={() => {
                    if (!batchMode) {
                      setActiveGroupKey(group.key)
                      return
                    }
                    setSelected((prev) => {
                      const next = new Set(prev)
                      if (next.has(group.key)) next.delete(group.key)
                      else next.add(group.key)
                      return next
                    })
                  }}
                >
                  {batchMode && (
                    <div
                      className={cn(
                        "absolute left-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-md bg-card/90 shadow-sm backdrop-blur transition-all",
                        isSel ? "text-primary" : "text-muted-foreground",
                      )}
                    >
                      {isSel
                        ? <CheckSquare className="h-4 w-4" />
                        : <Square className="h-4 w-4" />}
                    </div>
                  )}

                  <div className={cn("relative aspect-[3/4] w-full overflow-hidden bg-muted/30", isSel && batchMode && "brightness-[0.96]")}>
                    {url && (
                      <img
                        src={url}
                        alt=""
                        className={cn("h-full w-full object-cover", !batchMode && "cursor-pointer")}
                        onClick={(e) => { if (!batchMode) { e.stopPropagation(); setActiveGroupKey(group.key) } }}
                      />
                    )}
                    <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-foreground/65 px-1.5 py-0.5 text-[10px] font-medium leading-none text-background backdrop-blur-sm">
                      共{count}张
                    </span>
                    {!batchMode && (
                    <div className="absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                      {onReuseParams && (
                        <button type="button" title="复用参数"
                          onClick={(e) => { e.stopPropagation(); onReuseParams(it) }}
                          className="flex h-6 w-6 items-center justify-center rounded-md bg-foreground/60 text-background backdrop-blur-sm transition-colors hover:bg-foreground/80">
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {onSwitchTool && url && (
                        <button type="button" onClick={async () => {
                          try {
                            const resp = await fetch(url)
                            const blob = await resp.blob()
                            const file = new File([blob], `generated-${it.id.slice(0, 8)}.png`, { type: blob.type || "image/png" })
                            const onlyUpscale = {
                              mode: "upscale-only",
                              personKey: "generic",
                              redrawStrength: "0.34",
                            }
                            ;(window as any).__faceupscale_import_file = file
                            ;(window as any).__faceupscale_import_files = [file]
                            ;(window as any).__faceupscale_pending_file = file
                            ;(window as any).__faceupscale_pending_files = [file]
                            ;(window as any).__faceupscale_import_replace = true
                            ;(window as any).__faceupscale_import_scalars = onlyUpscale
                            ;(window as any).__faceupscale_import_ts = Date.now()
                            try {
                              sessionStorage.setItem("faceupscale_import", "1")
                              sessionStorage.setItem("faceupscale_import_count", "1")
                              sessionStorage.setItem("faceupscale_import_scalars", JSON.stringify(onlyUpscale))
                            } catch { /* ignore */ }
                            window.dispatchEvent(new Event("faceupscale_import_request"))
                            onSwitchTool("face-upscale")
                          } catch { onSwitchTool("face-upscale") }
                        }} title="高清放大"
                          className="flex h-6 w-6 items-center justify-center rounded-md bg-foreground/60 text-background backdrop-blur-sm transition-colors hover:bg-foreground/80">
                          <Images className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {url && (
                        <button type="button" onClick={() => {
                          void (async () => {
                            try {
                              const { downloadImage } = await import("@/lib/download")
                              for (const a of group.assets) {
                                const u = urls[a.id]
                                if (!u) continue
                                await downloadImage(u, `generated-${a.id.slice(0, 10)}.png`)
                                recordDownload(a.id || u)
                              }
                            } catch {
                              /* 失败不计下载 */
                            }
                          })()
                        }} title="下载"
                          className="flex h-6 w-6 items-center justify-center rounded-md bg-foreground/60 text-background backdrop-blur-sm transition-colors hover:bg-foreground/80">
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button type="button" onClick={async () => {
                        if (!confirm("确认删除该历史记录？")) return
                        await deleteAssets(group.assets.map((a) => a.id))
                        refresh()
                      }} title="删除"
                        className="flex h-6 w-6 items-center justify-center rounded-md bg-foreground/60 text-background backdrop-blur-sm transition-colors hover:bg-destructive">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    )}
                  </div>

                  <div className="space-y-[3px] border-t border-border/60 px-2.5 py-2 text-[11px] leading-[16px] text-muted-foreground">
                    <div className="truncate">
                      <span className="text-muted-foreground/80">功能：</span>
                      <span className="text-foreground/85">{toolName}（{jobShort}）</span>
                    </div>
                    <div className="truncate">
                      <span className="text-muted-foreground/80">备注名：</span>
                      <span className="text-foreground/85">{remark}</span>
                    </div>
                    <div className="truncate">
                      <span className="text-muted-foreground/80">时间：</span>
                      <span className="tabular-nums text-foreground/85">{timeText}</span>
                    </div>
                    <div className="truncate">
                      <span className="text-muted-foreground/80">账户：</span>
                      <span className="text-foreground/85">{accountName}</span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card/70 px-3 py-1.5">
            <span className="text-[11px] text-muted-foreground">
              共 {groups.length} 条 · {imageCount} 张
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="上一页"
                disabled={imagePage === 1}
                onClick={() => setImagePage((p) => Math.max(1, p - 1))}
                className="flex h-6 w-6 items-center justify-center rounded border border-border text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              {historyPageNumbers(imagePage, imagePageCount).map((n, i) =>
                n === "gap" ? (
                  <span key={`gap-${i}`} className="px-1 text-[11px] text-muted-foreground">…</span>
                ) : (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setImagePage(n)}
                    className={cn(
                      "h-6 min-w-6 rounded px-1.5 text-[11px] tabular-nums transition-colors",
                      n === imagePage
                        ? "border border-primary/40 bg-primary/10 font-semibold text-primary"
                        : "border border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    {n}
                  </button>
                ),
              )}
              <button
                type="button"
                aria-label="下一页"
                disabled={imagePage === imagePageCount}
                onClick={() => setImagePage((p) => Math.min(imagePageCount, p + 1))}
                className="flex h-6 w-6 items-center justify-center rounded border border-border text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-6 rounded border border-border bg-card px-1 text-[11px] text-foreground focus:border-primary/50 focus:outline-none"
              >
                {[10, 20, 50].map((n) => (
                  <option key={n} value={n}>{n} 条/页</option>
                ))}
              </select>
              <span className="ml-1">跳至</span>
              <input
                value={jumpDraft}
                inputMode="numeric"
                onChange={(e) => setJumpDraft(e.target.value.replace(/[^0-9]/g, ""))}
                onKeyDown={(e) => { if (e.key === "Enter") commitJump() }}
                onBlur={commitJump}
                className="h-6 w-9 rounded border border-border bg-card text-center text-[11px] tabular-nums text-foreground focus:border-primary/50 focus:outline-none"
              />
              <span>页</span>
            </div>
          </div>
        </>
      )}

      {lightbox && (
        <ImageLightbox images={lightbox.images} index={lightbox.index} open onClose={() => setLightbox(null)} />
      )}
      </div>
    </div>
  )
}
