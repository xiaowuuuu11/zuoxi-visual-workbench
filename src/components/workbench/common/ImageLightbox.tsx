import { useEffect, useState, useCallback, useRef } from "react"
import { createPortal } from "react-dom"
import { ChevronLeft, ChevronRight, Copy, Download, Minus, Plus, RotateCcw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { withSaveExtension } from "@/lib/imageSavePreferences"
import { promptImageSaveChoice } from "@/lib/imageSave"

interface ImageLightboxProps {
  images: string[]
  index: number
  open: boolean
  onClose: () => void
  onIndexChange?: (i: number) => void
  /** 对比图（左侧）：有则并排显示「对比 | 成片」 */
  compareUrl?: string | null
  /** 批量结果时按索引对应左侧对比图（优先于 compareUrl） */
  compareUrls?: Array<string | null | undefined>
  /** 左侧对比图标签，默认「主参考图」 */
  compareLabel?: string
  /** 右侧结果图标签，默认「生成结果」 */
  resultLabel?: string
}

const ZOOM_MIN = 0.5
const ZOOM_MAX = 5
const ZOOM_STEP = 0.25

type PaneKey = "compare" | "result"

function clampZoom(z: number) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100))
}

function emptyPane() {
  return { zoom: 1, offset: { x: 0, y: 0 } }
}

export function ImageLightbox({
  images,
  index: initialIndex,
  open,
  onClose,
  onIndexChange,
  compareUrl,
  compareUrls,
  compareLabel = "主参考图",
  resultLabel = "生成结果",
}: ImageLightboxProps) {
  const [index, setIndex] = useState(initialIndex)
  // 单图模式 / 当前聚焦的对比侧
  const [activePane, setActivePane] = useState<PaneKey>("result")
  const [panes, setPanes] = useState<Record<PaneKey, { zoom: number; offset: { x: number; y: number } }>>({
    compare: emptyPane(),
    result: emptyPane(),
  })
  const dragging = useRef(false)
  const dragPane = useRef<PaneKey>("result")
  const lastPos = useRef({ x: 0, y: 0 })
  const moved = useRef(false)

  const activeCompareUrl = (() => {
    const fromList = Array.isArray(compareUrls) ? compareUrls[index] : null
    const raw = (fromList && String(fromList).trim()) || (compareUrl && String(compareUrl).trim()) || ""
    return raw || null
  })()
  const compareMode = Boolean(activeCompareUrl)

  const resetAllPanes = useCallback(() => {
    setPanes({ compare: emptyPane(), result: emptyPane() })
    setActivePane("result")
  }, [])

  useEffect(() => {
    setIndex(initialIndex)
    resetAllPanes()
  }, [initialIndex, open, resetAllPanes])

  // 切图时重置缩放
  useEffect(() => {
    resetAllPanes()
  }, [index, resetAllPanes])

  // 对比图源变化时重置左侧
  useEffect(() => {
    setPanes((prev) => ({ ...prev, compare: emptyPane() }))
  }, [activeCompareUrl])

  useEffect(() => {
    onIndexChange?.(index)
  }, [index, onIndexChange])

  const close = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    onClose()
  }, [onClose])

  const prev = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    setIndex((i) => (i - 1 + images.length) % images.length)
  }, [images.length])

  const next = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    setIndex((i) => (i + 1) % images.length)
  }, [images.length])

  const setPaneZoom = useCallback((pane: PaneKey, updater: (z: number) => number) => {
    setPanes((prev) => {
      const cur = prev[pane]
      const nextZ = clampZoom(updater(cur.zoom))
      return {
        ...prev,
        [pane]: {
          zoom: nextZ,
          offset: nextZ <= 1 ? { x: 0, y: 0 } : cur.offset,
        },
      }
    })
  }, [])

  const zoomIn = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    const pane = compareMode ? activePane : "result"
    setPaneZoom(pane, (z) => z + ZOOM_STEP)
  }, [activePane, compareMode, setPaneZoom])

  const zoomOut = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    const pane = compareMode ? activePane : "result"
    setPaneZoom(pane, (z) => z - ZOOM_STEP)
  }, [activePane, compareMode, setPaneZoom])

  const resetZoom = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (compareMode) {
      setPanes((prev) => ({ ...prev, [activePane]: emptyPane() }))
    } else {
      setPanes((prev) => ({ ...prev, result: emptyPane() }))
    }
  }, [activePane, compareMode])

  const resetBothZoom = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    resetAllPanes()
  }, [resetAllPanes])

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    const prevOverscroll = document.body.style.overscrollBehavior
    document.body.style.overflow = "hidden"
    document.body.style.overscrollBehavior = "contain"
    const stopWheel = (e: WheelEvent) => {
      e.preventDefault()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close()
      if (e.key === "ArrowLeft") prev()
      if (e.key === "ArrowRight") next()
      if (e.key === "+" || e.key === "=") zoomIn()
      if (e.key === "-" || e.key === "_") zoomOut()
      if (e.key === "0") resetZoom()
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener("wheel", stopWheel, { passive: false })
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("wheel", stopWheel)
      document.body.style.overflow = prevOverflow
      document.body.style.overscrollBehavior = prevOverscroll
    }
  }, [open, close, prev, next, zoomIn, zoomOut, resetZoom])

  const onPaneWheel = useCallback((pane: PaneKey, e: React.WheelEvent) => {
    e.stopPropagation()
    e.preventDefault()
    setActivePane(pane)
    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
    setPaneZoom(pane, (z) => z + delta)
  }, [setPaneZoom])

  const onPointerDown = (pane: PaneKey, e: React.PointerEvent) => {
    setActivePane(pane)
    const z = panes[pane].zoom
    if (z <= 1) return
    e.stopPropagation()
    dragging.current = true
    dragPane.current = pane
    moved.current = false
    lastPos.current = { x: e.clientX, y: e.clientY }
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragging.current) return
    const pane = dragPane.current
    if (panes[pane].zoom <= 1) return
    e.stopPropagation()
    const dx = e.clientX - lastPos.current.x
    const dy = e.clientY - lastPos.current.y
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moved.current = true
    lastPos.current = { x: e.clientX, y: e.clientY }
    setPanes((prev) => ({
      ...prev,
      [pane]: {
        ...prev[pane],
        offset: { x: prev[pane].offset.x + dx, y: prev[pane].offset.y + dy },
      },
    }))
  }

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragging.current) return
    e.stopPropagation()
    dragging.current = false
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  if (!open || images.length === 0) return null
  const current = images[index]
  const toolbarPane = compareMode ? activePane : "result"
  const toolbarZoom = panes[toolbarPane].zoom
  const zoomPct = Math.round(toolbarZoom * 100)
  const anyZoomed = panes.compare.zoom !== 1 || panes.result.zoom !== 1

  const download = async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      const choice = await promptImageSaveChoice()
      if (!choice) return
      const { downloadImage } = await import("@/lib/download")
      await downloadImage(current, withSaveExtension(`product-${Date.now()}`, choice.format), {
        format: choice.format,
        // 素材预览不走历史归档，只跟随本次选择的本地下载方式
        saveMode: choice.mode,
      })
      const { recordDownload } = await import("@/lib/downloadStats")
      // 用序号作稳定键；纯 URL/blob 会变，不能用来去重
      recordDownload(`lightbox#${index}`)
    } catch {
      // 失败不计下载
    }
  }

  const copyImage = async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      const { copyImageToClipboard } = await import("@/lib/download")
      await copyImageToClipboard(current)
    } catch {
      // 浏览器不支持时静默
    }
  }

  const renderPane = (
    pane: PaneKey,
    src: string,
    label: string,
    emphasize: boolean,
  ) => {
    const st = panes[pane]
    const focused = !compareMode || activePane === pane
    return (
      <div
        className="relative flex min-w-0 flex-1 flex-col items-center gap-2"
        onMouseEnter={() => compareMode && setActivePane(pane)}
      >
        <div
          className={cn(
            "relative flex max-h-[76vh] w-full items-center justify-center overflow-hidden rounded-xl bg-black/30",
            emphasize ? "ring-1 ring-primary/30" : "ring-1 ring-white/10",
            focused && compareMode ? "ring-2 ring-background/70" : "",
            st.zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default",
          )}
          onWheel={(e) => onPaneWheel(pane, e)}
          onPointerDown={(e) => onPointerDown(pane, e)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={(e) => {
            e.stopPropagation()
            setActivePane(pane)
          }}
        >
          <img
            src={src}
            alt={label}
            draggable={false}
            className="max-h-[76vh] max-w-full select-none object-contain"
            style={{
              transform: `translate(${st.offset.x}px, ${st.offset.y}px) scale(${st.zoom})`,
              transformOrigin: "center center",
              transition: dragging.current && dragPane.current === pane ? "none" : "transform 0.12s ease-out",
            }}
          />
          <span
            className={cn(
              "absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs backdrop-blur",
              emphasize
                ? "bg-primary font-semibold text-primary-foreground shadow"
                : "bg-foreground/80 font-medium text-background",
            )}
          >
            {label}
          </span>
          {compareMode && (
            <span className="absolute bottom-3 right-3 rounded-full bg-background/15 px-2 py-0.5 text-[10px] text-background/80 backdrop-blur">
              {Math.round(st.zoom * 100)}%
            </span>
          )}
        </div>
      </div>
    )
  }

  const node = (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => {
        // 拖拽结束不关闭
        if (moved.current) {
          moved.current = false
          return
        }
        close(e)
      }}
      onWheel={(e) => {
        // 空白处滚轮：单图模式缩放成片；对比模式不联动两边
        if (compareMode) {
          e.preventDefault()
          return
        }
        e.stopPropagation()
        e.preventDefault()
        const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
        setPaneZoom("result", (z) => z + delta)
      }}
    >
      <button
        type="button"
        className="absolute right-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-background/10 text-background hover:bg-background/20 transition-colors"
        onClick={close}
        title="关闭"
      >
        <X className="h-5 w-5" />
      </button>
      <Button
        variant="ghost"
        size="icon"
        className="absolute right-16 top-4 z-10 h-10 w-10 rounded-full bg-background/10 text-background hover:bg-background/20"
        onClick={download}
        title="下载"
      >
        <Download className="h-5 w-5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="absolute right-28 top-4 z-10 h-10 w-10 rounded-full bg-background/10 text-background hover:bg-background/20"
        onClick={copyImage}
        title="复制图片"
      >
        <Copy className="h-5 w-5" />
      </Button>

      {/* 缩放控制：对比模式下作用于当前聚焦的那一侧 */}
      <div
        className="absolute left-1/2 top-4 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-background/10 p-1 text-background backdrop-blur"
        onClick={(e) => e.stopPropagation()}
      >
        {compareMode && (
          <span className="hidden px-2 text-[10px] text-background/70 sm:inline">
            {activePane === "compare" ? "左侧" : "右侧"}
          </span>
        )}
        <button
          type="button"
          onClick={zoomOut}
          disabled={toolbarZoom <= ZOOM_MIN}
          title="缩小（-）"
          className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-background/20 disabled:opacity-40"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={resetZoom}
          title="重置当前图为 100%"
          className="min-w-[3.5rem] rounded-full px-2 py-1.5 text-center text-xs font-medium tabular-nums hover:bg-background/20"
        >
          {zoomPct}%
        </button>
        <button
          type="button"
          onClick={zoomIn}
          disabled={toolbarZoom >= ZOOM_MAX}
          title="放大（+）"
          className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-background/20 disabled:opacity-40"
        >
          <Plus className="h-4 w-4" />
        </button>
        {anyZoomed && (
          <button
            type="button"
            onClick={compareMode ? resetBothZoom : resetZoom}
            title={compareMode ? "重置两侧缩放" : "重置缩放"}
            className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-background/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {images.length > 1 && (
        <>
          <button
            type="button"
            onClick={prev}
            className="absolute left-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-background/10 text-background hover:bg-background/20 transition-colors"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={next}
            className="absolute right-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-background/10 text-background hover:bg-background/20 transition-colors"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      )}

      <div
        className="relative flex max-h-full max-w-[96vw] flex-col items-center gap-3 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {compareMode ? (
          <div className="flex max-h-[82vh] w-[min(96vw,1400px)] items-stretch justify-center gap-3 overflow-hidden px-1">
            {renderPane("compare", String(activeCompareUrl), compareLabel, false)}
            {renderPane("result", current, resultLabel, true)}
          </div>
        ) : (
          <div
            className={cn(
              "flex max-h-[82vh] max-w-[92vw] items-center justify-center overflow-hidden rounded-xl",
              panes.result.zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default",
            )}
            onPointerDown={(e) => onPointerDown("result", e)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <img
              src={current}
              alt={`预览 ${index + 1}`}
              draggable={false}
              className="max-h-[82vh] max-w-full select-none rounded-xl object-contain shadow-2xl"
              style={{
                transform: `translate(${panes.result.offset.x}px, ${panes.result.offset.y}px) scale(${panes.result.zoom})`,
                transformOrigin: "center center",
                transition: dragging.current && dragPane.current === "result" ? "none" : "transform 0.12s ease-out",
              }}
            />
          </div>
        )}
        {images.length > 1 && (
          <div className="flex items-center gap-3 rounded-full bg-background/10 px-3 py-1.5 text-sm text-background backdrop-blur">
            <span>{index + 1} / {images.length}</span>
            <div className="flex gap-1">
              {images.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setIndex(i) }}
                  className={cn(
                    "h-1.5 rounded-full transition-all",
                    i === index ? "w-5 bg-background" : "w-1.5 bg-background/40 hover:bg-background/60",
                  )}
                />
              ))}
            </div>
          </div>
        )}
        <p className="text-[11px] text-background/55">
          {compareMode
            ? (images.length > 1
                ? "左右图独立缩放 · 滚轮落在哪张就放大哪张 · 左右键切结果"
                : "左右图独立缩放 · 滚轮落在哪张就放大哪张 · 放大后可拖动")
            : "滚轮缩放 · +/- 键 · 放大后可拖动查看"}
        </p>
      </div>
    </div>
  )
  return createPortal(node, document.body)
}
