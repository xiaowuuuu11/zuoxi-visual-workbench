import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from "react"
import { createPortal } from "react-dom"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { ImageSaveSettings } from "@/components/workbench/common/ImageSaveSettings"
import { saveImageByPreference } from "@/lib/imageSave"
import { useImageSavePreferences } from "@/lib/imageSavePreferences"

/**
 * 结果图详情查看器（格调风格）：浅色全屏弹层 = 左侧「输入图 / 参考图」对比 +
 * 右侧「生成图」+ 最右侧「信息」出图参数侧栏。
 *
 * - 输入图与生成图各自独立缩放 / 拖动（滚轮落在哪张就缩放哪张，放大后可拖动），
 *   各自底部有缩略图条与页码（如 2/5、1/1），右下角有 − 100% + 缩放条。
 * - 右侧信息栏展示：描述（提示词）、创作模块、输出参数、参数、参考图参数、
 *   操作人、任务ID、备注名（可改）、创建时间，以及调用方传入的快捷操作。
 */

export type ViewerImage = { url: string; label?: string }

export interface ResultDetailViewerProps {
  open?: boolean
  /** 左侧对比图（输入 / 参考 / 服装 / 原图…），无则不显示左栏 */
  inputImages?: ViewerImage[]
  /** 右侧生成图列表 */
  resultImages: string[]
  /** 打开时定位到第几张生成图 */
  resultIndex?: number
  inputLabel?: string
  resultLabel?: string
  /** 描述 / 提示词 */
  prompt?: string
  /** 创作模块，如：自由换衣 / 换脸换背景 / 自由创作 */
  moduleLabel?: string
  /** 输出参数：模型 · 分辨率 · 张数 */
  outputParams?: string
  /** 额外参数（比例、张数等），展示为「参数」行 */
  extraParams?: string
  /** 参考图参数，如：参考图 1 张 · 服装图 3 张 · 模特图 1 张 */
  refParams?: string
  operator?: string
  taskId?: string
  name?: string
  onRename?: (name: string) => void
  createdAt?: string
  /** 快捷操作区（可选） */
  actions?: ReactNode
  onClose: () => void
  /** 下载文件名前缀 */
  downloadPrefix?: string
  /** 工具 key，存历史时用于归类 */
  toolKey?: string
}

const ZOOM_MIN = 0.5
const ZOOM_MAX = 5
const ZOOM_STEP = 0.25

type PaneKey = "input" | "result"
type PaneState = { zoom: number; offset: { x: number; y: number } }

function clampZoom(z: number) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100))
}

function emptyPane(): PaneState {
  return { zoom: 1, offset: { x: 0, y: 0 } }
}

/**
 * 详情查看器色板。浅色沿用原来的固定浅色；深色对齐格调的炭黑观感
 * （深灰卡片 + 浅灰文字），避免白色信息栏浮在暗色页面上的割裂感。
 * 用 CSS 变量下发，子组件（含调用方传入的快捷操作按钮）统一继承。
 */
const LIGHT_VARS = {
  "--v-shell": "#F3F4F6",
  "--v-card": "#FFFFFF",
  "--v-card-border": "#E6E8EC",
  "--v-pane": "#F7F8FA",
  "--v-pane-line": "#EEF0F3",
  "--v-pane-border": "#E3E6EB",
  "--v-focus": "#D8BE8A",
  "--v-focus-ring": "rgba(232,217,188,0.75)",
  "--v-chip": "rgba(255,255,255,0.95)",
  "--v-chip-fg": "#4A505A",
  "--v-icon": "#555B65",
  "--v-icon-hover": "#1F232B",
  "--v-hover": "#EEF0F3",
  "--v-thumb": "#FFFFFF",
  "--v-inner": "#FCFCFD",
  "--v-label": "#838A96",
  "--v-fg": "#333840",
  "--v-heading": "#2A2F38",
  "--v-accent": "#B98A3E",
  "--v-input-border": "#E5E4DC",
  "--v-action-bg": "#FFFFFF",
  "--v-action-fg": "#4A505A",
  "--v-action-border": "#E5E4DC",
  "--v-action-hover": "#F2F3F6",
  "--v-action-hover-fg": "#B98A3E",
} as unknown as CSSProperties

const DARK_VARS = {
  "--v-shell": "#111113",
  "--v-card": "#1C1C1F",
  "--v-card-border": "#303036",
  "--v-pane": "#141416",
  "--v-pane-line": "#29292E",
  "--v-pane-border": "#36363C",
  "--v-focus": "#C9A15A",
  "--v-focus-ring": "rgba(201,161,90,0.45)",
  "--v-chip": "rgba(38,38,44,0.92)",
  "--v-chip-fg": "#C9CAD0",
  "--v-icon": "#A7A9B2",
  "--v-icon-hover": "#FFFFFF",
  "--v-hover": "#33333A",
  "--v-thumb": "#26262B",
  "--v-inner": "#212125",
  "--v-label": "#8B8D97",
  "--v-fg": "#D9DAE0",
  "--v-heading": "#ECECF0",
  "--v-accent": "#D2A75E",
  "--v-input-border": "#3A3A42",
  "--v-action-bg": "#26262B",
  "--v-action-fg": "#C9CAD0",
  "--v-action-border": "#38383F",
  "--v-action-hover": "#33333A",
  "--v-action-hover-fg": "#E4C58C",
} as unknown as CSSProperties

/** 跟随页面主题：html.dark 或自定义深色配色时切到暗色板 */
function useViewerDark(open: boolean) {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.classList.contains("dark"),
  )
  useEffect(() => {
    if (!open) return
    const sync = () => setDark(document.documentElement.classList.contains("dark"))
    sync()
    window.addEventListener("workbench-appearance-changed", sync)
    return () => window.removeEventListener("workbench-appearance-changed", sync)
  }, [open])
  return dark
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 text-[12px] leading-relaxed">
      <span className="shrink-0 text-[var(--v-label)]">{label}</span>
      <span className="min-w-0 break-words text-right text-[var(--v-fg)]">{children}</span>
    </div>
  )
}

export function ResultDetailViewer({
  open = true,
  inputImages = [],
  resultImages,
  resultIndex = 0,
  inputLabel = "参考图",
  resultLabel = "生成图",
  prompt,
  moduleLabel,
  outputParams,
  extraParams,
  refParams,
  operator,
  taskId,
  name,
  onRename,
  createdAt,
  actions,
  onClose,
  downloadPrefix = "result",
  toolKey,
}: ResultDetailViewerProps) {
  const dark = useViewerDark(open)
  const savePref = useImageSavePreferences()
  const inputs = useMemo(
    () => inputImages.filter((it) => Boolean(it?.url)),
    [inputImages],
  )
  const results = useMemo(
    () => resultImages.map((u) => String(u || "")).filter(Boolean),
    [resultImages],
  )
  const hasInput = inputs.length > 0

  const [inputIdx, setInputIdx] = useState(0)
  const [resIdx, setResIdx] = useState(0)
  const [activePane, setActivePane] = useState<PaneKey>("result")
  const [panes, setPanes] = useState<Record<PaneKey, PaneState>>({
    input: emptyPane(),
    result: emptyPane(),
  })

  // 备注名编辑
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(name || "未命名")
  const [saveSettingsOpen, setSaveSettingsOpen] = useState(false)
  const [saveNotice, setSaveNotice] = useState("")

  const dragRef = useRef<{ pane: PaneKey; x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState<PaneKey | null>(null)

  const resetPanes = useCallback(() => {
    setPanes({ input: emptyPane(), result: emptyPane() })
  }, [])

  useEffect(() => {
    if (!open) return
    setInputIdx(0)
    setResIdx(Math.min(Math.max(0, resultIndex), Math.max(0, results.length - 1)))
    setActivePane("result")
    resetPanes()
    setEditingName(false)
    setDraftName(name || "未命名")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, resultIndex, inputs.length, results.length])

  useEffect(() => {
    if (!editingName) setDraftName(name || "未命名")
  }, [name, editingName])

  const setPaneZoom = useCallback((pane: PaneKey, updater: (z: number) => number) => {
    setPanes((prev) => {
      const cur = prev[pane]
      const nextZ = clampZoom(updater(cur.zoom))
      return {
        ...prev,
        [pane]: { zoom: nextZ, offset: nextZ <= 1 ? { x: 0, y: 0 } : cur.offset },
      }
    })
  }, [])

  const zoomIn = useCallback(() => {
    const pane = hasInput ? activePane : "result"
    setPaneZoom(pane, (z) => z + ZOOM_STEP)
  }, [activePane, hasInput, setPaneZoom])

  const zoomOut = useCallback(() => {
    const pane = hasInput ? activePane : "result"
    setPaneZoom(pane, (z) => z - ZOOM_STEP)
  }, [activePane, hasInput, setPaneZoom])

  const resetActiveZoom = useCallback(() => {
    const pane = hasInput ? activePane : "result"
    setPanes((prev) => ({ ...prev, [pane]: emptyPane() }))
  }, [activePane, hasInput])

  const switchResult = useCallback((updater: (i: number) => number) => {
    if (results.length <= 1) return
    setResIdx((i) => {
      const next = ((updater(i) % results.length) + results.length) % results.length
      return next
    })
    setPanes((prev) => ({ ...prev, result: emptyPane() }))
    setActivePane("result")
  }, [results.length])

  const prevResult = useCallback(() => switchResult((i) => i - 1), [switchResult])
  const nextResult = useCallback(() => switchResult((i) => i + 1), [switchResult])

  const switchInput = useCallback((updater: (i: number) => number) => {
    if (inputs.length <= 1) return
    setInputIdx((i) => ((updater(i) % inputs.length) + inputs.length) % inputs.length)
    setPanes((prev) => ({ ...prev, input: emptyPane() }))
    setActivePane("input")
  }, [inputs.length])

  // 打开时锁滚动 + 键盘快捷键
  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const stopWheel = (e: WheelEvent) => e.preventDefault()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
      if (e.key === "ArrowLeft") prevResult()
      if (e.key === "ArrowRight") nextResult()
      if (e.key === "+" || e.key === "=") zoomIn()
      if (e.key === "-" || e.key === "_") zoomOut()
      if (e.key === "0") resetActiveZoom()
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener("wheel", stopWheel, { passive: false })
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("wheel", stopWheel)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose, prevResult, nextResult, zoomIn, zoomOut, resetActiveZoom])

  const onPaneWheel = (pane: PaneKey, e: ReactWheelEvent) => {
    e.stopPropagation()
    e.preventDefault()
    setActivePane(pane)
    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
    setPaneZoom(pane, (z) => z + delta)
  }

  const onPointerDown = (pane: PaneKey, e: ReactPointerEvent) => {
    setActivePane(pane)
    // 放大后图上的按钮（下载 / 复制 / 缩放条）不能进入拖动捕获：
    // 否则 setPointerCapture 会把 pointerup 重定向到画布容器，click 不再落到按钮上，点了没反应。
    const target = e.target as HTMLElement | null
    if (target?.closest("button, a, input, textarea, select, [role='button']")) return
    if (panes[pane].zoom <= 1) return
    e.stopPropagation()
    dragRef.current = { pane, x: e.clientX, y: e.clientY }
    setDragging(pane)
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    d.x = e.clientX
    d.y = e.clientY
    setPanes((prev) => ({
      ...prev,
      [d.pane]: {
        ...prev[d.pane],
        offset: { x: prev[d.pane].offset.x + dx, y: prev[d.pane].offset.y + dy },
      },
    }))
  }

  const onPointerUp = (e: ReactPointerEvent) => {
    if (!dragRef.current) return
    dragRef.current = null
    setDragging(null)
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  const download = async (url: string, filename: string) => {
    try {
      const result = await saveImageByPreference(url, filename, {
        jobId: taskId || downloadPrefix,
        toolKey: toolKey || downloadPrefix.split("-")[0] || "result",
        prompt,
        name: name || filename.replace(/\.[^.]+$/, ""),
      })
      if (result === "history") {
        setSaveNotice("已保存到历史记录")
      } else {
        setSaveNotice("")
        const { recordDownload } = await import("@/lib/downloadStats")
        recordDownload(`viewer#${filename}`)
      }
    } catch (e) {
      setSaveNotice(e instanceof Error ? e.message : "保存失败")
    }
  }

  const copyImage = async (url: string) => {
    try {
      const { copyImageToClipboard } = await import("@/lib/download")
      await copyImageToClipboard(url)
    } catch {
      /* ignore */
    }
  }

  if (!open || results.length === 0) return null

  const curInput = inputs[Math.min(inputIdx, inputs.length - 1)]

  const saveName = () => {
    const next = draftName.trim() || "未命名"
    onRename?.(next)
    setEditingName(false)
  }

  const renderPane = (
    pane: PaneKey,
    images: ViewerImage[],
    idx: number,
    setIdx: (updater: (i: number) => number) => void,
    label: string,
    emphasized: boolean,
    isResult: boolean,
  ) => {
    const st = panes[pane]
    const cur = images[Math.min(idx, images.length - 1)]
    if (!cur) return null
    const focused = !hasInput || activePane === pane
    const zoomPct = Math.round(st.zoom * 100)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        <div
          className={cn(
            "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border bg-[var(--v-pane)]",
            emphasized ? "border-[color:var(--v-pane-border)]" : "border-[color:var(--v-pane-line)]",
            hasInput && focused ? "border-[color:var(--v-focus)] ring-1 ring-[color:var(--v-focus-ring)]" : "",
            st.zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default",
          )}
          onWheel={(e) => onPaneWheel(pane, e)}
          onPointerDown={(e) => onPointerDown(pane, e)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={(e) => {
            e.stopPropagation()
            setPaneZoom(pane, (z) => (z > 1 ? 1 : 2))
          }}
          onClick={(e) => {
            e.stopPropagation()
            setActivePane(pane)
          }}
        >
          {/* 左上角标题标签 */}
          <span className="pointer-events-none absolute left-3 top-3 z-10 rounded-full bg-[var(--v-chip)] px-2.5 py-1 text-[11px] font-medium text-[var(--v-chip-fg)] shadow-sm ring-1 ring-[color:var(--v-pane-line)]">
            {label}
          </span>

          {/* 右上角操作：下载 / 复制 */}
          <div className="absolute right-3 top-3 z-10 flex items-center gap-1.5">
            <button
              type="button"
              title={`保存图片（${savePref.format.toUpperCase()} · ${savePref.target === "history" ? "历史记录" : savePref.mode === "direct" ? "直接下载" : "询问位置"}）`}
              onClick={(e) => {
                e.stopPropagation()
                void download(cur.url, `${downloadPrefix}-${isResult ? resIdx + 1 : idx + 1}`)
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--v-chip)] text-[var(--v-icon)] shadow-sm ring-1 ring-[color:var(--v-pane-line)] transition-colors hover:text-[var(--v-icon-hover)]"
            >
              <Download className="h-4 w-4" />
            </button>
            {isResult && (
              <button
                type="button"
                title="复制图片"
                onClick={(e) => {
                  e.stopPropagation()
                  void copyImage(cur.url)
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--v-chip)] text-[var(--v-icon)] shadow-sm ring-1 ring-[color:var(--v-pane-line)] transition-colors hover:text-[var(--v-icon-hover)]"
              >
                <Copy className="h-4 w-4" />
              </button>
            )}
          </div>

          <img
            src={cur.url}
            alt={cur.label || label}
            draggable={false}
            className="max-h-full max-w-full select-none object-contain"
            style={{
              transform: `translate(${st.offset.x}px, ${st.offset.y}px) scale(${st.zoom})`,
              transformOrigin: "center center",
              transition: dragging === pane ? "none" : "transform 0.12s ease-out",
            }}
          />

          {/* 右下角缩放条：− 100% + */}
          <div
            className="absolute bottom-3 right-3 z-10 flex items-center gap-0.5 rounded-full bg-[var(--v-chip)] px-1 py-1 text-[var(--v-chip-fg)] shadow-sm ring-1 ring-[color:var(--v-pane-line)]"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setActivePane(pane)
                setPaneZoom(pane, (z) => z - ZOOM_STEP)
              }}
              disabled={st.zoom <= ZOOM_MIN}
              title="缩小（-）"
              className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-[var(--v-hover)] disabled:opacity-40"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setActivePane(pane)
                setPanes((prev) => ({ ...prev, [pane]: emptyPane() }))
              }}
              title="重置为 100%"
              className="min-w-[2.75rem] rounded-full px-1 py-0.5 text-center text-[11px] font-medium tabular-nums hover:bg-[var(--v-hover)]"
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setActivePane(pane)
                setPaneZoom(pane, (z) => z + ZOOM_STEP)
              }}
              disabled={st.zoom >= ZOOM_MAX}
              title="放大（+）"
              className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-[var(--v-hover)] disabled:opacity-40"
            >
              <Plus className="h-3 w-3" />
            </button>
            {st.zoom !== 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setPaneZoom(pane, () => 1)
                }}
                title="重置缩放"
                className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-[var(--v-hover)]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* 底部缩略图条 + 页码（如 2/5、1/1） */}
        <div className="flex shrink-0 items-center gap-2 px-1">
          {images.length > 1 && (
            <button
              type="button"
              title="上一张"
              onClick={() => setIdx((i) => i - 1)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[color:var(--v-pane-line)] bg-[var(--v-thumb)] text-[var(--v-icon)] shadow-sm hover:text-[var(--v-icon-hover)]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          {images.length > 1 && (
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
              {images.map((it, i) => (
                <button
                  key={`${it.url}-${i}`}
                  type="button"
                  title={it.label || `${label} ${i + 1}`}
                  onClick={() => {
                    setIdx(() => i)
                    setPanes((prev) => ({ ...prev, [pane]: emptyPane() }))
                    setActivePane(pane)
                  }}
                  className={cn(
                    "h-11 w-11 shrink-0 overflow-hidden rounded-lg border bg-[var(--v-thumb)] transition-all",
                    i === idx
                      ? "border-[color:var(--v-focus)] ring-1 ring-[color:var(--v-focus-ring)]"
                      : "border-[color:var(--v-pane-line)] opacity-75 hover:opacity-100",
                  )}
                >
                  <img src={it.url} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
          {images.length > 1 && (
            <button
              type="button"
              title="下一张"
              onClick={() => setIdx((i) => i + 1)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[color:var(--v-pane-line)] bg-[var(--v-thumb)] text-[var(--v-icon)] shadow-sm hover:text-[var(--v-icon-hover)]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[var(--v-label)]">
            {Math.min(idx, images.length - 1) + 1}/{images.length}
          </span>
        </div>
      </div>
    )
  }

  const node = (
    <div
      style={dark ? DARK_VARS : LIGHT_VARS}
      className="fixed inset-0 z-[9999] flex gap-3 bg-[var(--v-shell)] p-3 text-[var(--v-heading)] backdrop-blur-sm animate-in fade-in duration-150"
      onClick={(e) => {
        e.stopPropagation()
      }}
    >
      {/* 主图区：左输入图 + 右生成图 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[color:var(--v-card-border)] bg-[var(--v-card)] shadow-sm">
        <div className="flex min-h-0 flex-1 gap-4 p-4">
          {hasInput && renderPane(
            "input",
            inputs,
            inputIdx,
            (updater) => switchInput(updater),
            curInput?.label || inputLabel,
            false,
            false,
          )}
          {renderPane(
            "result",
            results.map((url) => ({ url })),
            resIdx,
            (updater) => switchResult(updater),
            resultLabel,
            true,
            true,
          )}
        </div>
      </div>

      {/* 右侧「信息」面板 */}
      <aside className="flex w-[300px] shrink-0 flex-col overflow-hidden rounded-2xl border border-[color:var(--v-card-border)] bg-[var(--v-card)] shadow-sm">
        <div className="flex shrink-0 items-center justify-between px-4 py-3">
          <h3 className="text-[14px] font-semibold text-[var(--v-heading)]">信息</h3>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSaveSettingsOpen((v) => !v)}
              title="下载与保存设置"
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded-full text-[var(--v-label)] transition-colors hover:bg-[var(--v-hover)] hover:text-[var(--v-icon-hover)]",
                saveSettingsOpen && "bg-[var(--v-hover)] text-[var(--v-accent)]",
              )}
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="关闭"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--v-label)] transition-colors hover:bg-[var(--v-hover)] hover:text-[var(--v-icon-hover)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4">
          {saveSettingsOpen && (
            <div className="rounded-xl border border-[color:var(--v-pane-line)] bg-[var(--v-inner)] p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[var(--v-heading)]">下载与保存</span>
                <button
                  type="button"
                  onClick={() => setSaveSettingsOpen(false)}
                  title="收起"
                  className="text-[var(--v-label)] hover:text-[var(--v-icon-hover)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <ImageSaveSettings compact />
            </div>
          )}
          {saveNotice && (
            <div className="rounded-lg border border-[color:var(--v-pane-line)] bg-[var(--v-hover)] px-2.5 py-1.5 text-[11px] text-[var(--v-fg)]">
              {saveNotice}
            </div>
          )}
          <div className="space-y-2.5 rounded-xl border border-[color:var(--v-pane-line)] bg-[var(--v-inner)] p-3">
            {prompt && (
              <div className="space-y-1">
                <div className="text-[12px] text-[var(--v-label)]">描述</div>
                <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[var(--v-fg)]">
                  {prompt}
                </p>
              </div>
            )}
            {moduleLabel && <InfoRow label="创作模块">{moduleLabel}</InfoRow>}
            {outputParams && <InfoRow label="输出参数">{outputParams}</InfoRow>}
            {extraParams && <InfoRow label="参数">{extraParams}</InfoRow>}
            {refParams && <InfoRow label="参考图参数">{refParams}</InfoRow>}
            {operator && <InfoRow label="操作人">{operator}</InfoRow>}
            {taskId && (
              <InfoRow label="任务ID">
                <span className="tabular-nums">{taskId}</span>
              </InfoRow>
            )}
            {onRename ? (
              <div className="flex items-start justify-between gap-3 text-[12px] leading-relaxed">
                <span className="shrink-0 text-[var(--v-label)]">备注名</span>
                {editingName ? (
                  <span className="flex min-w-0 flex-1 items-center justify-end gap-1">
                    <input
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") saveName()
                        if (e.key === "Escape") setEditingName(false)
                      }}
                      autoFocus
                      className="h-6 w-28 rounded border border-[color:var(--v-input-border)] bg-[var(--v-thumb)] px-1.5 text-[12px] text-[var(--v-fg)] outline-none focus:border-[color:var(--v-accent)]"
                    />
                    <button type="button" onClick={saveName} className="text-[var(--v-accent)]" title="保存">
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingName(false)}
                      className="text-[var(--v-label)]"
                      title="取消"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(name || "未命名")
                      setEditingName(true)
                    }}
                    className="flex min-w-0 items-center justify-end gap-1 text-right text-[var(--v-fg)] hover:text-[var(--v-accent)]"
                  >
                    <span className="truncate">{name || "未命名"}</span>
                    <Pencil className="h-3 w-3 shrink-0" />
                  </button>
                )}
              </div>
            ) : (
              name && <InfoRow label="备注名">{name}</InfoRow>
            )}
            {createdAt && <InfoRow label="创建时间"><span className="tabular-nums">{createdAt}</span></InfoRow>}
          </div>

          {actions && (
            <div className="rounded-xl border border-[color:var(--v-pane-line)] bg-[var(--v-inner)] p-3">
              <div className="mb-2 text-[12px] font-semibold text-[var(--v-heading)]">快捷操作</div>
              {/*
                快捷操作节点由调用方传入，自带浅色写死样式；这里在查看器作用域内统一覆盖，
                保证深色弹层里的按钮同样是可读的炭黑底 + 浅色文字，而不是白块 / 黑字。
              */}
              <div
                className={cn(
                  "grid grid-cols-2 gap-2",
                  "[&_button]:!border-[color:var(--v-action-border)] [&_button]:!bg-[var(--v-action-bg)] [&_button]:!text-[var(--v-action-fg)]",
                  "[&_button:hover]:!border-[color:var(--v-accent)] [&_button:hover]:!bg-[var(--v-action-hover)] [&_button:hover]:!text-[var(--v-action-hover-fg)]",
                )}
              >
                {actions}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  )

  return createPortal(node, document.body)
}
