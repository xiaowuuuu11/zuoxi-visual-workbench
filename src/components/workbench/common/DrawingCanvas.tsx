import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  Brush, Check, ChevronDown, Crop, Eraser, Maximize2, Plus, Redo2, Scan, Trash2, Undo2, X, ZoomIn, ZoomOut,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { ensureImageWithinApiLimits } from "@/lib/imageCompress"

interface Props {
  imageUrl: string
  title?: string
  onCancel: () => void
  onConfirm: (file: File) => void
}

type Mode = "crop" | "select" | "paint"
type BrushKind = "paint" | "erase"
type Box = { x: number; y: number; w: number; h: number }
type SelectShape = "rect" | "round" | "ellipse"
/** 一个已画好的选区：坐标是原图像素；样式跟随画的时候的设置，彼此独立 */
type SelectionBox = Box & {
  id: number
  shape: SelectShape
  color: string
  width: number
  dashed: boolean
}

const MIN_ZOOM = 0.05
const MAX_ZOOM = 6
const GOLD = "#C0A16B"

/** 画框/裁剪时的十字光标：白色主体 + 深色描边，明暗背景上都看得清 */
const CROSSHAIR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><g fill="none" stroke-linecap="round"><path d="M14 1v8M14 19v8M1 14h8M19 14h8" stroke="rgba(0,0,0,.6)" stroke-width="3"/><path d="M14 1v8M14 19v8M1 14h8M19 14h8" stroke="#fff" stroke-width="1.3"/><circle cx="14" cy="14" r="2.4" stroke="rgba(0,0,0,.6)" stroke-width="2"/><circle cx="14" cy="14" r="2.4" stroke="#fff" stroke-width="1"/></g></svg>`
const CROSSHAIR_CURSOR = `url("data:image/svg+xml;utf8,${encodeURIComponent(CROSSHAIR_SVG)}") 14 14, crosshair`

/* ---------------- 笔刷默认值 ---------------- */
/** 笔刷上限 / 下限（下限用于自适应时的最小值） */
const BRUSH_MAX = 300
const BRUSH_MIN_AUTO = 48
/** 默认笔刷按图片短边的比例取，避免大图进去笔刷细得像根针 */
const BRUSH_RATIO = 0.045
/** 用户手动调过的笔刷大小，记住下次直接沿用 */
const BRUSH_STORE_KEY = "drawing-brush-size"

/** 读取上次手动设置的笔刷（没有 / 读到脏值都返回 null） */
function readStoredBrush(): number | null {
  try {
    const v = Number(window.localStorage.getItem(BRUSH_STORE_KEY))
    if (Number.isFinite(v) && v >= 4) return Math.min(BRUSH_MAX, Math.max(4, Math.round(v)))
  } catch {
    /* 隐私模式下取不到，忽略 */
  }
  return null
}

/** 统一的滑杆外观：浅灰轨道 + 金色圆点（覆盖全局深色轨道） */
const RANGE_CLS = cn(
  "mt-1 w-full cursor-pointer appearance-none bg-transparent",
  "[&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[#E3E6EB]",
  "[&::-webkit-slider-thumb]:mt-[-4.5px] [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3",
  "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full",
  "[&::-webkit-slider-thumb]:border-0 [&::-webkit-slider-thumb]:bg-[#C0A16B]",
  "[&::-moz-range-track]:h-[3px] [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[#E3E6EB]",
  "[&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full",
  "[&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#C0A16B]",
)

/** 比例按钮：w/h 为 0 表示自由；-1 表示原始（整图） */
const CROP_RATIOS: { label: string; w: number; h: number }[] = [
  { label: "自由", w: 0, h: 0 },
  { label: "原始", w: -1, h: -1 },
  { label: "1:1", w: 1, h: 1 },
  { label: "3:4", w: 3, h: 4 },
  { label: "4:3", w: 4, h: 3 },
  { label: "9:16", w: 9, h: 16 },
  { label: "16:9", w: 16, h: 9 },
  { label: "2:3", w: 2, h: 3 },
  { label: "3:2", w: 3, h: 2 },
]

const PAINT_COLORS = [
  { label: "白色", value: "#ffffff" },
  { label: "黑色", value: "#000000" },
]

const SELECT_SHAPES: { label: string; value: SelectShape }[] = [
  { label: "矩形", value: "rect" },
  { label: "圆角矩形", value: "round" },
  { label: "椭圆", value: "ellipse" },
]
const SELECT_COLORS = [
  { label: "红", value: "#FF453A" },
  { label: "橙", value: "#FF9F0A" },
  { label: "黄", value: "#FFD60A" },
  { label: "绿", value: "#30D158" },
  { label: "蓝", value: "#0A84FF" },
  { label: "白", value: "#FFFFFF" },
  { label: "黑", value: "#111318" },
]
const SELECT_WIDTH_MIN = 1
const SELECT_WIDTH_MAX = 30

type Adjust = {
  brightness: number
  contrast: number
  exposure: number
  vibrance: number
  hue: number
  saturation: number
}
const DEFAULT_ADJUST: Adjust = { brightness: 0, contrast: 0, exposure: 0, vibrance: 0, hue: 0, saturation: 0 }

const ADJUST_ROWS: { key: keyof Adjust; label: string; min: number; max: number }[] = [
  { key: "brightness", label: "亮度", min: -100, max: 100 },
  { key: "contrast", label: "对比度", min: -100, max: 100 },
  { key: "exposure", label: "曝光度", min: -100, max: 100 },
  { key: "vibrance", label: "自然饱和度", min: -100, max: 100 },
  { key: "hue", label: "色相", min: -180, max: 180 },
  { key: "saturation", label: "饱和度", min: -100, max: 100 },
]

/** 把调色参数翻译成 canvas filter（预览用 CSS，导出用 ctx.filter） */
function filterCss(a: Adjust): string {
  const parts: string[] = []
  const bright = 1 + a.brightness / 100 + a.exposure / 220
  if (Math.abs(bright - 1) > 0.001) parts.push(`brightness(${Math.max(0.05, bright).toFixed(3)})`)
  if (a.contrast) parts.push(`contrast(${Math.max(0, 1 + a.contrast / 100).toFixed(3)})`)
  const sat = 1 + a.saturation / 100 + a.vibrance / 220
  if (Math.abs(sat - 1) > 0.001) parts.push(`saturate(${Math.max(0, sat).toFixed(3)})`)
  if (a.hue) parts.push(`hue-rotate(${a.hue}deg)`)
  return parts.length ? parts.join(" ") : "none"
}

/** 撤销快照：图像像素 + 橡皮擦底图 + 全部框，保证 Ctrl+Z 对框操作也生效 */
type Snap = { w: number; h: number; data: ImageData; base: ImageData; boxes: SelectionBox[] }

export function DrawingCanvas({ imageUrl, title = "编辑图片", onCancel, onConfirm }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  /** 框选图层：只画选区描边，确认时合成进导出图，不影响底图与撤销栈 */
  const boxCanvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  /** 包住画布的内层容器：滚轮缩放时用它的位置换算「鼠标下那一点」 */
  const wrapRef = useRef<HTMLDivElement>(null)
  /** 滚轮缩放前记住鼠标指向的图片相对位置，缩放后在新布局里把这一点滚回鼠标下方 */
  const pendingAnchorRef = useRef<{ rx: number; ry: number; cx: number; cy: number } | null>(null)
  const zoomRef = useRef(1)
  /** 画笔光标的圆圈（跟随指针显示当前笔刷大小） */
  const cursorRef = useRef<HTMLDivElement>(null)
  /** 未涂抹的原图：橡皮擦只从这里恢复，不影响底图 */
  const baseRef = useRef<HTMLCanvasElement | null>(null)

  const [size, setSize] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(1)
  zoomRef.current = zoom
  const [mode, setMode] = useState<Mode>("crop")
  const [brushKind, setBrushKind] = useState<BrushKind>("paint")
  const [paintColor, setPaintColor] = useState("#ffffff")
  const [brushSize, setBrushSize] = useState<number>(() => readStoredBrush() ?? 72)
  /** 本次是否手动拖过滑杆：调过之后就不再被「按图片尺寸自适应」覆盖 */
  const brushTouchedRef = useRef(false)
  const [cropBox, setCropBox] = useState<Box | null>(null)
  /** 框选 */
  const [selectShape, setSelectShape] = useState<SelectShape>("rect")
  const [selectColor, setSelectColor] = useState("#FF453A")
  const [selectWidth, setSelectWidth] = useState(3)
  const [selectDashed, setSelectDashed] = useState(true)
  const [boxes, setBoxes] = useState<SelectionBox[]>([])
  /** 与 boxes 同步的 ref：撤销快照读它，避免拿到过期的 state */
  const boxesRef = useRef<SelectionBox[]>([])
  /** 所有框的增删/移动都走这里，保证 ref 与 state 同时更新 */
  const updateBoxes = (next: SelectionBox[] | ((prev: SelectionBox[]) => SelectionBox[])) => {
    const val = typeof next === "function" ? next(boxesRef.current) : next
    boxesRef.current = val
    setBoxes(val)
  }
  const [draftBox, setDraftBox] = useState<SelectionBox | null>(null)
  const [selectedBoxId, setSelectedBoxId] = useState<number | null>(null)
  /** 鼠标悬停在可拖动的框上：显示四边/四角手把并切换 move 光标 */
  const [hoverBoxId, setHoverBoxId] = useState<number | null>(null)
  const hoverBoxIdRef = useRef<number | null>(null)
  const setHover = (id: number | null) => {
    if (hoverBoxIdRef.current === id) return
    hoverBoxIdRef.current = id
    setHoverBoxId(id)
  }
  /** 正在整体拖动某个框：光标变 grabbing */
  const [boxDragging, setBoxDragging] = useState(false)
  /** 拖动中是否已入过撤销栈（只有真正移动了才记一步） */
  const boxDragMovedRef = useRef(false)
  const boxSeqRef = useRef(1)
  /** 草稿框用 ref 同步，endStroke 读它落定，避免 setState updater 里再 setState 被严格模式执行两次 */
  const draftBoxRef = useRef<SelectionBox | null>(null)
  const updateDraft = (b: SelectionBox | null) => { draftBoxRef.current = b; setDraftBox(b) }
  /** 点了「新增框」后，下一次拖拽强制新建（即使在已有框内部），画完自动解除 */
  const newBoxArmedRef = useRef(false)
  const [newBoxArmed, setNewBoxArmed] = useState(false)
  const armNewBox = () => {
    newBoxArmedRef.current = true
    setNewBoxArmed(true)
    setSelectedBoxId(null)
    setHover(null)
    boxDragRef.current = null
  }
  const [ratioIdx, setRatioIdx] = useState(0)
  const [showFull, setShowFull] = useState(true)
  const [adjust, setAdjust] = useState<Adjust>(DEFAULT_ADJUST)
  const [ready, setReady] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [cropOpen, setCropOpen] = useState(true)
  const [adjustOpen, setAdjustOpen] = useState(true)

  const drawingRef = useRef(false)
  const lastRef = useRef<{ x: number; y: number } | null>(null)
  const cropStartRef = useRef<{ x: number; y: number } | null>(null)
  const boxStartRef = useRef<{ x: number; y: number } | null>(null)
  const boxDragRef = useRef<{ id: number; dx: number; dy: number } | null>(null)
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const spaceRef = useRef(false)
  const undoRef = useRef<Snap[]>([])
  const redoRef = useRef<Snap[]>([])
  const imgRef = useRef<HTMLImageElement | null>(null)

  const ratio = CROP_RATIOS[ratioIdx]
  const cssFilter = useMemo(() => filterCss(adjust), [adjust])

  /* ---------------- 打开时锁滚动 ---------------- */
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = prev }
  }, [])

  /* ---------------- 图片加载 ---------------- */
  const fitToView = useCallback((w: number, h: number) => {
    const stage = stageRef.current
    if (!stage || !w || !h) return
    // 打开瞬间 flex 布局可能还没算出尺寸，此时不要退回最小值
    let cw = stage.clientWidth
    let ch = stage.clientHeight
    if (cw < 80 || ch < 80) {
      const parent = stage.parentElement
      cw = Math.max(cw, parent?.clientWidth || 0, Math.round(window.innerWidth * 0.62))
      ch = Math.max(ch, parent?.clientHeight || 0, Math.round(window.innerHeight * 0.6))
    }
    const availW = Math.max(160, cw - 48)
    const availH = Math.max(160, ch - 48)
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(availW / w, availH / h)))
    setZoom(+next.toFixed(3))
  }, [])

  useEffect(() => {
    let dead = false
    const canvas = canvasRef.current
    const overlay = overlayRef.current
    if (!canvas || !overlay) return

    const apply = (img: HTMLImageElement) => {
      if (dead) return
      const w = img.naturalWidth
      const h = img.naturalHeight
      if (!w || !h) return
      imgRef.current = img
      canvas.width = w
      canvas.height = h
      overlay.width = w
      overlay.height = h
      if (boxCanvasRef.current) { boxCanvasRef.current.width = w; boxCanvasRef.current.height = h }
      updateBoxes([])
      updateDraft(null)
      setSelectedBoxId(null)
      setHover(null)
      boxSeqRef.current = 1
      const ctx = canvas.getContext("2d")
      if (ctx) {
        ctx.clearRect(0, 0, w, h)
        ctx.drawImage(img, 0, 0, w, h)
      }
      const base = document.createElement("canvas")
      base.width = w
      base.height = h
      base.getContext("2d")?.drawImage(img, 0, 0, w, h)
      baseRef.current = base
      undoRef.current = []
      redoRef.current = []
      setCanUndo(false)
      setCanRedo(false)
      setSize({ w, h })
      // 笔刷粗细按图片短边自适应：2000px 的图上 32px 笔刷只占 1.6%，涂起来太细
      if (!brushTouchedRef.current && readStoredBrush() == null) {
        const short = Math.min(w, h)
        setBrushSize(Math.min(BRUSH_MAX, Math.max(BRUSH_MIN_AUTO, Math.round(short * BRUSH_RATIO))))
      }
      setCropBox(null)
      setRatioIdx(0)
      setAdjust(DEFAULT_ADJUST)
      setReady(true)
      requestAnimationFrame(() => fitToView(w, h))
    }

    const load = (url: string) => {
      const img = new Image()
      img.crossOrigin = "anonymous"
      img.onload = () => apply(img)
      img.onerror = () => {
        const fallback = new Image()
        fallback.onload = () => apply(fallback)
        fallback.src = url
      }
      img.src = url
    }

    if (imageUrl.startsWith("blob:") || imageUrl.startsWith("data:")) {
      load(imageUrl)
    } else {
      fetch(imageUrl, { mode: "cors" })
        .then((r) => r.blob())
        .then((blob) => load(URL.createObjectURL(blob)))
        .catch(() => load(imageUrl))
    }
    return () => { dead = true }
  }, [imageUrl, fitToView])

  /* ---------------- 撤销 / 重做 ---------------- */
  const snapshot = (): Snap | null => {
    const canvas = canvasRef.current
    const base = baseRef.current
    if (!canvas || !base) return null
    const ctx = canvas.getContext("2d")
    const bctx = base.getContext("2d")
    if (!ctx || !bctx) return null
    return {
      w: canvas.width,
      h: canvas.height,
      data: ctx.getImageData(0, 0, canvas.width, canvas.height),
      base: bctx.getImageData(0, 0, base.width, base.height),
      boxes: boxesRef.current.map((b) => ({ ...b })),
    }
  }

  const pushUndo = () => {
    const snap = snapshot()
    if (!snap) return
    undoRef.current.push(snap)
    const limit = snap.w * snap.h > 4_000_000 ? 6 : 14
    while (undoRef.current.length > limit) undoRef.current.shift()
    redoRef.current = []
    setCanUndo(true)
    setCanRedo(false)
  }

  const restore = (snap: Snap) => {
    const canvas = canvasRef.current
    const overlay = overlayRef.current
    if (!canvas || !overlay) return
    // 只有画布尺寸真的变了（如撤回裁剪）才重新适应窗口；
    // 普通笔画撤回/重做保留当前缩放和滚动位置，不把用户放大后的画布缩回去。
    const sizeChanged = canvas.width !== snap.w || canvas.height !== snap.h
    canvas.width = snap.w
    canvas.height = snap.h
    overlay.width = snap.w
    overlay.height = snap.h
    if (boxCanvasRef.current) { boxCanvasRef.current.width = snap.w; boxCanvasRef.current.height = snap.h }
    canvas.getContext("2d")?.putImageData(snap.data, 0, 0)
    const base = document.createElement("canvas")
    base.width = snap.w
    base.height = snap.h
    base.getContext("2d")?.putImageData(snap.base, 0, 0)
    baseRef.current = base
    setSize({ w: snap.w, h: snap.h })
    setCropBox(null)
    // 框也跟着一起回滚，选中/悬停态清掉，避免指向已不存在的框
    updateBoxes((snap.boxes || []).map((b) => ({ ...b })))
    updateDraft(null)
    setSelectedBoxId(null)
    setHover(null)
    boxDragRef.current = null
    boxDragMovedRef.current = false
    setBoxDragging(false)
    if (sizeChanged) requestAnimationFrame(() => fitToView(snap.w, snap.h))
  }

  const undo = () => {
    const snap = undoRef.current.pop()
    if (!snap) return
    const cur = snapshot()
    if (cur) redoRef.current.push(cur)
    restore(snap)
    setCanUndo(undoRef.current.length > 0)
    setCanRedo(true)
  }

  const redo = () => {
    const snap = redoRef.current.pop()
    if (!snap) return
    const cur = snapshot()
    if (cur) undoRef.current.push(cur)
    restore(snap)
    setCanRedo(redoRef.current.length > 0)
    setCanUndo(true)
  }

  /* ---------------- 裁剪预览层 ---------------- */
  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay || !size.w) return
    const ctx = overlay.getContext("2d")
    if (!ctx) return
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    if (mode !== "crop" || !cropBox || cropBox.w < 2 || cropBox.h < 2) return
    const { x, y, w, h } = cropBox
    ctx.fillStyle = showFull ? "rgba(17,20,26,0.45)" : "#EFF0F2"
    ctx.fillRect(0, 0, overlay.width, overlay.height)
    ctx.clearRect(x, y, w, h)
    const lw = Math.max(1, 1.6 / zoom)
    ctx.strokeStyle = GOLD
    ctx.lineWidth = lw
    ctx.strokeRect(x, y, w, h)
    // 三分线
    ctx.strokeStyle = "rgba(192,161,107,0.55)"
    ctx.lineWidth = Math.max(0.5, 1 / zoom)
    ctx.beginPath()
    for (let i = 1; i <= 2; i++) {
      ctx.moveTo(x + (w * i) / 3, y)
      ctx.lineTo(x + (w * i) / 3, y + h)
      ctx.moveTo(x, y + (h * i) / 3)
      ctx.lineTo(x + w, y + (h * i) / 3)
    }
    ctx.stroke()
    // 四角
    const arm = Math.min(w, h) * 0.12
    ctx.strokeStyle = GOLD
    ctx.lineWidth = lw * 2.6
    ctx.beginPath()
    ctx.moveTo(x, y + arm); ctx.lineTo(x, y); ctx.lineTo(x + arm, y)
    ctx.moveTo(x + w - arm, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + arm)
    ctx.moveTo(x + w, y + h - arm); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - arm, y + h)
    ctx.moveTo(x + arm, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - arm)
    ctx.stroke()
  }, [mode, cropBox, showFull, size, zoom])

  /* ---------------- 框选图层 ---------------- */
  /** 画单个选区：形状只影响描边路径，坐标/尺寸用原图像素 */
  const strokeBox = (ctx: CanvasRenderingContext2D, b: SelectionBox, lineScale: number, active: boolean) => {
    const { x, y, w, h } = b
    const lw = Math.max(1, b.width * lineScale)
    ctx.save()
    ctx.strokeStyle = b.color
    ctx.lineWidth = lw
    ctx.setLineDash(b.dashed ? [6 * lineScale, 4 * lineScale] : [])
    ctx.beginPath()
    if (b.shape === "ellipse") {
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2)
    } else if (b.shape === "round") {
      const r = Math.min(w, h) * 0.16
      ctx.moveTo(x + r, y)
      ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r)
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r)
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y)
      ctx.closePath()
    } else {
      ctx.rect(x, y, w, h)
    }
    ctx.stroke()
    if (active) {
      // 悬停 / 选中框：四角 + 四边中点共 8 个拖手把，提示可以整体拖动
      // 白色底衬 + 框色实心，任何图片上都能看清
      ctx.setLineDash([])
      const s = Math.max(4, 5 * lineScale)
      const pad = Math.max(1, 1.2 * lineScale)
      const pts: [number, number][] = [
        [x, y], [x + w / 2, y], [x + w, y],
        [x + w, y + h / 2], [x + w, y + h],
        [x + w / 2, y + h], [x, y + h], [x, y + h / 2],
      ]
      ctx.fillStyle = "#fff"
      for (const [px, py] of pts) ctx.fillRect(px - s / 2 - pad, py - s / 2 - pad, s + pad * 2, s + pad * 2)
      ctx.fillStyle = b.color
      for (const [px, py] of pts) ctx.fillRect(px - s / 2, py - s / 2, s, s)
    }
    ctx.restore()
  }

  useEffect(() => {
    const boxCanvas = boxCanvasRef.current
    if (!boxCanvas || !size.w) return
    const ctx = boxCanvas.getContext("2d")
    if (!ctx) return
    ctx.clearRect(0, 0, boxCanvas.width, boxCanvas.height)
    // 线宽按缩放反向补偿，屏幕上看起来的粗细不随缩放变化
    const lineScale = 1 / zoom
    for (const b of boxes) strokeBox(ctx, b, lineScale, b.id === selectedBoxId || b.id === hoverBoxId)
    if (draftBox) strokeBox(ctx, draftBox, lineScale, false)
  }, [boxes, draftBox, selectedBoxId, hoverBoxId, size, zoom])

  /* ---------------- 画笔光标 ---------------- */
  /** 把圆圈移到指针位置（相对画布显示坐标，已含缩放） */
  const placeCursor = (clientX: number, clientY: number) => {
    const el = cursorRef.current
    const canvas = canvasRef.current
    if (!el || !canvas) return
    const rect = canvas.getBoundingClientRect()
    const half = el.offsetWidth / 2
    el.style.transform = `translate3d(${clientX - rect.left - half}px, ${clientY - rect.top - half}px, 0)`
    el.style.opacity = "1"
  }

  const hideCursor = () => {
    const el = cursorRef.current
    if (el) el.style.opacity = "0"
  }

  /** 指针离开画布：隐藏笔刷圈并清掉框悬停态（正在拖拽/画框时不打断） */
  const handlePointerLeave = () => {
    hideCursor()
    if (!boxDragRef.current && !boxStartRef.current && !drawingRef.current) setHover(null)
  }

  // 笔刷大小 / 缩放 / 模式变化后，旧位置不再准确，先隐藏等下一次移动
  useEffect(() => {
    hideCursor()
  }, [brushSize, zoom, mode])

  /* ---------------- 坐标 ---------------- */
  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left) / zoom,
      y: (e.clientY - rect.top) / zoom,
    }
  }

  /* ---------------- 涂抹 ---------------- */
  /** 橡皮擦：从原图画布恢复笔刷覆盖区域，而不是把整图擦成透明 */
  const restoreDot = (p: { x: number; y: number }) => {
    const canvas = canvasRef.current
    const base = baseRef.current
    if (!canvas || !base) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const r = brushSize / 2
    const x = Math.max(0, Math.floor(p.x - r))
    const y = Math.max(0, Math.floor(p.y - r))
    const x2 = Math.min(canvas.width, Math.ceil(p.x + r))
    const y2 = Math.min(canvas.height, Math.ceil(p.y + r))
    const w = x2 - x
    const h = y2 - y
    if (w <= 0 || h <= 0) return
    ctx.save()
    ctx.beginPath()
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    ctx.clip()
    // 先清掉这一笔刷范围的涂抹，再把原图对应区域画回来
    ctx.globalCompositeOperation = "destination-out"
    ctx.fillStyle = "#000"
    ctx.fillRect(x, y, w, h)
    ctx.globalCompositeOperation = "source-over"
    ctx.drawImage(base, x, y, w, h, x, y, w, h)
    ctx.restore()
  }

  const paintDot = (p: { x: number; y: number }) => {
    if (brushKind === "erase") {
      restoreDot(p)
      return
    }
    const ctx = canvasRef.current?.getContext("2d")
    if (!ctx) return
    ctx.save()
    ctx.globalCompositeOperation = "source-over"
    ctx.fillStyle = paintColor
    ctx.beginPath()
    ctx.arc(p.x, p.y, brushSize / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const paintLine = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    if (brushKind === "erase") {
      const dist = Math.hypot(to.x - from.x, to.y - from.y)
      const steps = Math.max(1, Math.ceil(dist / Math.max(1, brushSize / 4)))
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        restoreDot({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
      }
      return
    }
    const ctx = canvasRef.current?.getContext("2d")
    if (!ctx) return
    ctx.save()
    ctx.globalCompositeOperation = "source-over"
    ctx.strokeStyle = paintColor
    ctx.lineWidth = brushSize
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
    ctx.restore()
  }

  /* ---------------- 指针 ---------------- */
  const clampBox = (box: Box, w: number, h: number): Box => {
    const x1 = Math.max(0, Math.min(box.x, w))
    const y1 = Math.max(0, Math.min(box.y, h))
    const x2 = Math.max(0, Math.min(box.x + box.w, w))
    const y2 = Math.max(0, Math.min(box.y + box.h, h))
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
  }

  /** 命中检测：只认边线/角点附近——框内部点击是「画新框」，不是拖动 */
  const hitBox = (p: { x: number; y: number }): SelectionBox | null => {
    const tol = 9 / zoom
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i]
      const { x, y, w, h } = b
      if (b.shape !== "ellipse") {
        // 四角小方块（和选中态画的一致）
        const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
        if (corners.some(([cx, cy]) => Math.abs(p.x - cx) <= tol * 1.6 && Math.abs(p.y - cy) <= tol * 1.6)) return b
        // 四条边线
        const inX = p.x >= x - tol && p.x <= x + w + tol
        const inY = p.y >= y - tol && p.y <= y + h + tol
        const nearV = Math.abs(p.x - x) <= tol || Math.abs(p.x - (x + w)) <= tol
        const nearH = Math.abs(p.y - y) <= tol || Math.abs(p.y - (y + h)) <= tol
        if (inX && inY && (nearV || nearH)) return b
      } else {
        // 椭圆：归一化距离接近 1 才算命中边线
        const rx = w / 2, ry = h / 2
        if (rx > 0 && ry > 0) {
          const nx = (p.x - (x + rx)) / rx
          const ny = (p.y - (y + ry)) / ry
          if (Math.abs(Math.hypot(nx, ny) - 1) * Math.min(rx, ry) <= tol) return b
        }
      }
    }
    return null
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    const canvas = canvasRef.current
    if (!canvas || !ready) return
    canvas.setPointerCapture(e.pointerId)
    placeCursor(e.clientX, e.clientY)
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      const stage = stageRef.current
      if (stage) panRef.current = { x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop }
      return
    }
    if (mode === "crop") {
      const p = getPos(e)
      cropStartRef.current = p
      setCropBox({ x: p.x, y: p.y, w: 0, h: 0 })
      return
    }
    if (mode === "select") {
      const p = getPos(e)
      const armed = newBoxArmedRef.current
      if (armed) { newBoxArmedRef.current = false; setNewBoxArmed(false) }
      const hit = armed ? null : hitBox(p)
      if (hit) {
        // 点中已有选区：选中并进入整体拖动
        setSelectedBoxId(hit.id)
        setBoxDragging(true)
        boxDragMovedRef.current = false
        boxDragRef.current = { id: hit.id, dx: p.x - hit.x, dy: p.y - hit.y }
      } else {
        // 空白处：开始画新框
        setSelectedBoxId(null)
        setBoxDragging(false)
        boxDragMovedRef.current = false
        boxStartRef.current = p
        updateDraft({
          x: p.x, y: p.y, w: 0, h: 0, id: -1,
          shape: selectShape, color: selectColor, width: selectWidth, dashed: selectDashed,
        })
      }
      return
    }
    pushUndo()
    drawingRef.current = true
    const p = getPos(e)
    lastRef.current = p
    paintDot(p)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // 画笔圆圈跟着指针走（涂抹模式）
    if (mode === "paint") placeCursor(e.clientX, e.clientY)
    if (panRef.current && stageRef.current) {
      const stage = stageRef.current
      stage.scrollLeft = panRef.current.left - (e.clientX - panRef.current.x)
      stage.scrollTop = panRef.current.top - (e.clientY - panRef.current.y)
      return
    }
    if (mode === "crop" && cropStartRef.current) {
      const start = cropStartRef.current
      const cur = getPos(e)
      let w = Math.abs(cur.x - start.x)
      let h = Math.abs(cur.y - start.y)
      if (ratio.w > 0 && ratio.h > 0) {
        const r = ratio.w / ratio.h
        if (w / Math.max(1, h) > r) h = w / r
        else w = h * r
      }
      const x = cur.x < start.x ? start.x - w : start.x
      const y = cur.y < start.y ? start.y - h : start.y
      setCropBox(clampBox({ x, y, w, h }, size.w, size.h))
      return
    }
    if (mode === "select") {
      const cur = getPos(e)
      if (boxDragRef.current) {
        // 第一次真正移动时记一步撤销（只点选没拖动不算）
        if (!boxDragMovedRef.current) {
          boxDragMovedRef.current = true
          pushUndo()
        }
        const { id, dx, dy } = boxDragRef.current
        updateBoxes((prev) => prev.map((b) => {
          if (b.id !== id) return b
          const x = Math.max(0, Math.min(cur.x - dx, size.w - b.w))
          const y = Math.max(0, Math.min(cur.y - dy, size.h - b.h))
          return { ...b, x, y }
        }))
        return
      }
      if (boxStartRef.current) {
        setHover(null)
        const start = boxStartRef.current
        const box = clampBox(
          { x: Math.min(start.x, cur.x), y: Math.min(start.y, cur.y), w: Math.abs(cur.x - start.x), h: Math.abs(cur.y - start.y) },
          size.w, size.h,
        )
        updateDraft({
          ...box, id: -1, shape: selectShape, color: selectColor, width: selectWidth, dashed: selectDashed,
        })
      } else {
        // 空闲悬停：命中已有框的边线/手把时高亮并显示拖手把
        setHover(newBoxArmedRef.current ? null : (hitBox(cur)?.id ?? null))
      }
      return
    }
    if (!drawingRef.current) return
    const p = getPos(e)
    if (lastRef.current) paintLine(lastRef.current, p)
    lastRef.current = p
  }

  const endStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (panRef.current) { panRef.current = null; return }
    if (drawingRef.current) {
      drawingRef.current = false
      lastRef.current = null
    }
    if (mode === "crop") cropStartRef.current = null
    if (mode === "select") {
      boxStartRef.current = null
      boxDragRef.current = null
      setBoxDragging(false)
      const d = draftBoxRef.current
      if (d && d.w >= 4 && d.h >= 4) {
        // 画成的新框也记一步撤销（拖动是在首次 move 时记）
        pushUndo()
        const next = { ...d, id: boxSeqRef.current++ }
        updateBoxes((prev) => [...prev, next])
        setSelectedBoxId(next.id)
      }
      updateDraft(null)
      // 抬手后按当前位置恢复悬停态，手把继续显示
      setHover(newBoxArmedRef.current ? null : (hitBox(getPos(e))?.id ?? null))
    }
    try { canvasRef.current?.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
  }

  /* ---------------- 快捷键 ---------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      }
      if (e.code === "Space") { spaceRef.current = true; e.preventDefault() }
      if (e.key === "Escape") {
        if (draftBox || selectedBoxId != null) {
          updateDraft(null); setSelectedBoxId(null); setHover(null)
          boxDragRef.current = null; setBoxDragging(false); boxDragMovedRef.current = false
        } else if (cropBox) setCropBox(null)
        else onCancel()
      }
      if ((e.key === "Delete" || e.key === "Backspace") && mode === "select" && selectedBoxId != null) {
        e.preventDefault()
        pushUndo()
        updateBoxes((prev) => prev.filter((b) => b.id !== selectedBoxId))
        setSelectedBoxId(null)
        setHover(null)
      }
    }
    const onUp = (e: KeyboardEvent) => { if (e.code === "Space") spaceRef.current = false }
    window.addEventListener("keydown", onKey)
    window.addEventListener("keyup", onUp)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("keyup", onUp)
    }
  })

  /* ---------------- 滚轮缩放（以鼠标位置为中心） ---------------- */
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (e: WheelEvent) => {
      // 直接滚轮即可缩放（不再要求按住 Ctrl）；触控板双指捏合也会走这里
      e.preventDefault()
      const wrap = wrapRef.current
      if (!wrap) return
      // deltaMode: 0=像素, 1=行, 2=页 —— 统一换算成像素，避免不同鼠标滚一格跳太多
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1
      const delta = e.deltaY * unit
      if (!delta) return
      const cur = zoomRef.current
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, +(cur * Math.exp(-delta * 0.0015)).toFixed(3)))
      if (next === cur) return
      const rect = wrap.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        pendingAnchorRef.current = {
          rx: (e.clientX - rect.left) / rect.width,
          ry: (e.clientY - rect.top) / rect.height,
          cx: e.clientX,
          cy: e.clientY,
        }
      }
      setZoom(next)
    }
    stage.addEventListener("wheel", onWheel, { passive: false })
    return () => stage.removeEventListener("wheel", onWheel)
  }, [])

  // 缩放后（新布局已渲染）把鼠标下的那个点滚回鼠标正下方：鼠标指哪就放大哪，不用拖画布
  useLayoutEffect(() => {
    const anchor = pendingAnchorRef.current
    if (!anchor) return
    pendingAnchorRef.current = null
    const stage = stageRef.current
    const wrap = wrapRef.current
    if (!stage || !wrap) return
    const rect = wrap.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    stage.scrollLeft += rect.left + anchor.rx * rect.width - anchor.cx
    stage.scrollTop += rect.top + anchor.ry * rect.height - anchor.cy
  }, [zoom])

  /* ---------------- 裁剪 ---------------- */
  const applyCrop = useCallback((box?: Box | null) => {
    const canvas = canvasRef.current
    const target = box || cropBox
    if (!canvas || !target || target.w < 4 || target.h < 4) return
    pushUndo()
    const x = Math.round(target.x)
    const y = Math.round(target.y)
    const w = Math.max(1, Math.round(target.w))
    const h = Math.max(1, Math.round(target.h))
    const tmp = document.createElement("canvas")
    tmp.width = w
    tmp.height = h
    tmp.getContext("2d")?.drawImage(canvas, x, y, w, h, 0, 0, w, h)
    const base = baseRef.current
    let tmpBase: HTMLCanvasElement | null = null
    if (base) {
      tmpBase = document.createElement("canvas")
      tmpBase.width = w
      tmpBase.height = h
      tmpBase.getContext("2d")?.drawImage(base, x, y, w, h, 0, 0, w, h)
    }
    const overlay = overlayRef.current
    canvas.width = w
    canvas.height = h
    if (overlay) { overlay.width = w; overlay.height = h }
    if (boxCanvasRef.current) { boxCanvasRef.current.width = w; boxCanvasRef.current.height = h }
    canvas.getContext("2d")?.drawImage(tmp, 0, 0)
    if (tmpBase) baseRef.current = tmpBase
    // 框坐标跟随裁剪区域平移，完全落在裁剪区外的框丢掉
    updateBoxes((prev) => prev
      .map((b) => ({ ...b, x: b.x - x, y: b.y - y }))
      .filter((b) => b.x + b.w > 0 && b.y + b.h > 0 && b.x < w && b.y < h))
    setSelectedBoxId(null)
    setHover(null)
    setSize({ w, h })
    setCropBox(null)
    requestAnimationFrame(() => fitToView(w, h))
  }, [cropBox, fitToView])

  /** 切 tab 时把未确认的裁剪落定，保证两种编辑可以来回叠加 */
  const switchMode = (next: Mode) => {
    if (next === mode) return
    if (mode === "crop" && cropBox && cropBox.w > 4 && cropBox.h > 4) applyCrop(cropBox)
    setMode(next)
  }

  const pickRatio = (idx: number) => {
    setRatioIdx(idx)
    const r = CROP_RATIOS[idx]
    if (r.w === -1) {
      setCropBox({ x: 0, y: 0, w: size.w, h: size.h })
      return
    }
    if (!r.w) { setCropBox(null); return }
    // 有比例：以画布中心生成一个最大可用框
    const rr = r.w / r.h
    let w = size.w
    let h = w / rr
    if (h > size.h) { h = size.h; w = h * rr }
    setCropBox({ x: (size.w - w) / 2, y: (size.h - h) / 2, w, h })
  }

  /* ---------------- 确认 ---------------- */
  const handleConfirm = () => {
    if (exporting) return
    const canvas = canvasRef.current
    if (!canvas) return
    const pending = mode === "crop" && cropBox && cropBox.w > 4 && cropBox.h > 4 ? cropBox : null
    let src: HTMLCanvasElement = canvas
    if (pending) {
      const tmp = document.createElement("canvas")
      tmp.width = Math.round(pending.w)
      tmp.height = Math.round(pending.h)
      tmp.getContext("2d")?.drawImage(
        canvas,
        Math.round(pending.x), Math.round(pending.y), tmp.width, tmp.height,
        0, 0, tmp.width, tmp.height,
      )
      src = tmp
    }
    const out = document.createElement("canvas")
    out.width = src.width
    out.height = src.height
    const octx = out.getContext("2d")
    if (!octx) return
    const f = filterCss(adjust)
    if (f !== "none") octx.filter = f
    octx.drawImage(src, 0, 0)
    // 框选：把选区描边合成进导出图（裁剪后尺寸变了就按裁剪区域重新定位）
    if (boxes.length) {
      octx.filter = "none"
      const boxCanvas = boxCanvasRef.current
      if (boxCanvas && boxCanvas.width === src.width && boxCanvas.height === src.height) {
        octx.drawImage(boxCanvas, 0, 0)
      } else {
        // 裁剪过的图：按裁剪偏移重画每个框
        const pendingX = Math.round(pending?.x || 0)
        const pendingY = Math.round(pending?.y || 0)
        const tmp = document.createElement("canvas")
        tmp.width = src.width; tmp.height = src.height
        const tctx = tmp.getContext("2d")
        if (tctx) {
          for (const b of boxes) {
            const shifted: SelectionBox = { ...b, x: b.x - pendingX, y: b.y - pendingY }
            strokeBox(tctx, shifted, 1, false)
          }
          octx.drawImage(tmp, 0, 0)
        }
      }
    }
    setExporting(true)
    out.toBlob((blob) => {
      if (!blob) {
        setExporting(false)
        return
      }
      void (async () => {
        let file = new File([blob], "edited.png", { type: "image/png" })
        try {
          // 编辑导出直接按接口限制收敛（超限才压），避免上传时再弹一次压缩确认
          file = await ensureImageWithinApiLimits(file, { nameHint: "edited.png" })
        } catch {
          /* 保持原导出，交给后续门禁兜底 */
        }
        setExporting(false)
        onConfirm(file)
      })()
    }, "image/png")
  }

  const resetAdjust = () => setAdjust(DEFAULT_ADJUST)

  /* ---------------- 渲染 ---------------- */
  const dispW = size.w * zoom
  const dispH = size.h * zoom

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-[#F4F5F7]/85 p-4 backdrop-blur-[3px] select-none">
      <div className="flex h-[min(780px,94vh)] w-[min(1180px,96vw)] flex-col overflow-hidden rounded-[18px] bg-white shadow-[0_18px_60px_rgba(15,20,30,0.18)] ring-1 ring-black/5">
        {/* 顶栏 */}
        <div className="relative flex h-[58px] shrink-0 items-center justify-between border-b border-[#F0F1F3] px-5">
          <span className="text-[15px] font-medium text-[#1F2430]">{title}</span>
          <div className="absolute left-1/2 flex -translate-x-1/2 items-center gap-1.5">
            {([
              { key: "crop" as Mode, label: "裁剪", icon: <Crop className="h-3.5 w-3.5" /> },
              { key: "select" as Mode, label: "框选", icon: <Scan className="h-3.5 w-3.5" /> },
              { key: "paint" as Mode, label: "涂抹", icon: <Brush className="h-3.5 w-3.5" /> },
            ]).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => switchMode(t.key)}
                className={cn(
                  "flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-[13px] transition-colors",
                  mode === t.key
                    ? "border-[#D9C08C] bg-[#FDF6E9] text-[#8A6A24]"
                    : "border-transparent text-[#5B6270] hover:bg-[#F7F8FA]",
                )}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="关闭"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8A909B] transition-colors hover:bg-[#F5F6F8] hover:text-[#1F2430]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主体 */}
        <div className="flex min-h-0 flex-1">
          {/* 画布 */}
          <div className="flex min-w-0 flex-1 p-4">
          <div
            ref={stageRef}
            className="relative flex min-w-0 flex-1 overflow-auto rounded-[10px] bg-[#F2F2F3] p-5"
          >
            {!ready && <span className="text-[12px] text-[#8A909B]">图片加载中…</span>}
            <div
              ref={wrapRef}
              className="relative m-auto shrink-0"
              style={{ width: dispW, height: dispH }}
            >
              <canvas
                ref={canvasRef}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endStroke}
                onPointerCancel={endStroke}
                onPointerLeave={handlePointerLeave}
                className="absolute left-0 top-0 rounded-[2px] shadow-[0_6px_24px_rgba(16,20,28,0.18)] touch-none"
                style={{
                  width: dispW,
                  height: dispH,
                  filter: cssFilter,
                  // 涂抹模式隐藏系统光标改用圆圈；框选时画框显示十字，悬停/拖动可移动框显示抓手
                  cursor: mode === "paint"
                    ? "none"
                    : mode === "select" && (boxDragging || hoverBoxId != null)
                      ? (boxDragging ? "grabbing" : "move")
                      : CROSSHAIR_CURSOR,
                }}
              />
              {mode === "paint" && (
                <div
                  ref={cursorRef}
                  aria-hidden
                  className="pointer-events-none absolute left-0 top-0 z-20 rounded-full border border-white opacity-0 transition-opacity duration-100"
                  style={{
                    width: Math.max(6, brushSize * zoom),
                    height: Math.max(6, brushSize * zoom),
                    boxShadow:
                      "0 0 0 1px rgba(15,20,30,0.55), inset 0 0 0 1px rgba(15,20,30,0.35)",
                  }}
                />
              )}
              <canvas
                ref={overlayRef}
                className="pointer-events-none absolute left-0 top-0"
                style={{ width: dispW, height: dispH }}
              />
              {/* 框选图层：描边画在这层，指针事件仍由底下的主 canvas 接收 */}
              <canvas
                ref={boxCanvasRef}
                className="pointer-events-none absolute left-0 top-0"
                style={{ width: dispW, height: dispH }}
              />
            </div>
          </div>
          </div>

          {/* 右侧面板 */}
          <aside className="flex w-[276px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-[#F0F1F3] p-4">
            {mode === "crop" ? (
              <>
                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <button
                    type="button"
                    onClick={() => setCropOpen((v) => !v)}
                    className="mb-3 flex w-full items-center justify-between"
                  >
                    <span className="text-[13px] font-medium text-[#1F2430]">裁剪</span>
                    <ChevronDown className={cn("h-3.5 w-3.5 text-[#A7ADB8] transition-transform", !cropOpen && "-rotate-90")} />
                  </button>
                  {cropOpen && (
                  <>
                  <div className="grid grid-cols-3 gap-2">
                    {CROP_RATIOS.map((r, i) => (
                      <button
                        key={r.label}
                        type="button"
                        onClick={() => pickRatio(i)}
                        className={cn(
                          "h-8 rounded-md border text-[12px] transition-colors",
                          ratioIdx === i
                            ? "border-[#D9C08C] bg-[#FDF6E9] text-[#8A6A24]"
                            : "border-[#E5E7EB] bg-white text-[#374151] hover:border-[#DCC9A4]",
                        )}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[#5B6270]">
                      <input
                        type="checkbox"
                        checked={showFull}
                        onChange={(e) => setShowFull(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#C0A16B]"
                      />
                      展示完整图片
                    </label>
                    <button
                      type="button"
                      disabled={!cropBox}
                      onClick={() => setCropBox(null)}
                      className="text-[12px] text-[#8A909B] transition-colors hover:text-[#1F2430] disabled:opacity-40"
                    >
                      取消裁剪
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!cropBox || cropBox.w < 5 || cropBox.h < 5}
                    onClick={() => applyCrop()}
                    className="mt-2.5 h-8 w-full rounded-md bg-[#F6EFDF] text-[12px] font-medium text-[#8A6A24] transition-colors hover:bg-[#F1E6CE] disabled:cursor-not-allowed disabled:bg-[#F5F6F8] disabled:text-[#B4BAC4]"
                  >
                    应用裁剪
                  </button>
                  </>
                  )}
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-3 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setAdjustOpen((v) => !v)}
                      className="flex items-center gap-1 text-[13px] font-medium text-[#1F2430]"
                    >
                      调色
                      <ChevronDown className={cn("h-3.5 w-3.5 text-[#A7ADB8] transition-transform", !adjustOpen && "-rotate-90")} />
                    </button>
                    <button
                      type="button"
                      onClick={resetAdjust}
                      className="text-[11px] text-[#8A909B] hover:text-[#8A6A24]"
                    >
                      重置
                    </button>
                  </div>
                  {adjustOpen && (
                  <div className="space-y-3">
                    {ADJUST_ROWS.map((row) => (
                      <div key={row.key}>
                        <div className="flex items-center justify-between">
                          <span className="text-[12px] text-[#5B6270]">{row.label}</span>
                          <input
                            type="number"
                            value={adjust[row.key]}
                            min={row.min}
                            max={row.max}
                            onChange={(e) => {
                              const v = Math.max(row.min, Math.min(row.max, Number(e.target.value) || 0))
                              setAdjust((a) => ({ ...a, [row.key]: v }))
                            }}
                            className="h-6 w-12 rounded border border-[#E5E7EB] text-center text-[11px] tabular-nums text-[#374151] outline-none focus:border-[#C9AC73]"
                          />
                        </div>
                        <input
                          type="range"
                          min={row.min}
                          max={row.max}
                          value={adjust[row.key]}
                          onChange={(e) => setAdjust((a) => ({ ...a, [row.key]: Number(e.target.value) }))}
                          className={RANGE_CLS}
                        />
                      </div>
                    ))}
                  </div>
                  )}
                </section>
              </>
            ) : mode === "select" ? (
              <>
                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-2.5 text-[13px] font-medium text-[#1F2430]">框选形状</div>
                  <div className="grid grid-cols-3 gap-2">
                    {SELECT_SHAPES.map((sh) => (
                      <button
                        key={sh.value}
                        type="button"
                        onClick={() => setSelectShape(sh.value)}
                        className={cn(
                          "h-8 rounded-md border text-[12px] transition-colors",
                          selectShape === sh.value
                            ? "border-[#D9C08C] bg-[#FDF6E9] text-[#8A6A24]"
                            : "border-[#E5E7EB] bg-white text-[#374151] hover:border-[#DCC9A4]",
                        )}
                      >
                        {sh.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-[#9AA0AA]">新画的框用此形状；已画好的框各自保留原形状。</p>
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-2.5 text-[13px] font-medium text-[#1F2430]">框线颜色</div>
                  <div className="flex flex-wrap gap-2">
                    {SELECT_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        title={c.label}
                        onClick={() => setSelectColor(c.value)}
                        className={cn(
                          "flex h-8 w-8 items-center justify-center rounded-md border transition-colors",
                          selectColor === c.value
                            ? "border-[#8A6A24] ring-2 ring-[#D9C08C]"
                            : "border-[#E5E7EB] hover:border-[#DCC9A4]",
                        )}
                      >
                        <span className="h-4 w-4 rounded-sm border border-black/10" style={{ background: c.value }} />
                      </button>
                    ))}
                  </div>
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#1F2430]">框线粗细</span>
                    <span className="text-[12px] tabular-nums text-[#8A909B]">{selectWidth}px</span>
                  </div>
                  <input
                    type="range"
                    min={SELECT_WIDTH_MIN}
                    max={SELECT_WIDTH_MAX}
                    value={selectWidth}
                    onChange={(e) => setSelectWidth(Number(e.target.value))}
                    className={RANGE_CLS}
                  />
                  <label className="mt-3 flex cursor-pointer items-center gap-1.5 text-[12px] text-[#5B6270]">
                    <input
                      type="checkbox"
                      checked={selectDashed}
                      onChange={(e) => setSelectDashed(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#C0A16B]"
                    />
                    虚线描边
                  </label>
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#1F2430]">选区（{boxes.length}）</span>
                    <button
                      type="button"
                      disabled={!boxes.length}
                      onClick={() => { pushUndo(); updateBoxes([]); setSelectedBoxId(null); setHover(null) }}
                      className="text-[12px] text-[#8A909B] transition-colors hover:text-[#B4433B] disabled:opacity-40"
                    >
                      清空全部
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={armNewBox}
                    className={cn(
                      "mb-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium transition-colors",
                      newBoxArmed
                        ? "border-[#D9C08C] bg-[#FDF6E9] text-[#8A6A24]"
                        : "border-[#DCC9A4] bg-white text-[#8A6A24] hover:bg-[#FBF7ED]",
                    )}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {newBoxArmed ? "在图片上拖拽画新框…" : "新增框"}
                  </button>
                  {boxes.length === 0 ? (
                    <p className="text-[11px] leading-relaxed text-[#9AA0AA]">在左侧图片上按住拖拽即可画框，数量不限。</p>
                  ) : (
                    <div className="space-y-1.5">
                      {boxes.map((b, i) => (
                        <div
                          key={b.id}
                          onClick={() => setSelectedBoxId(b.id)}
                          className={cn(
                            "flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-[12px] transition-colors",
                            selectedBoxId === b.id ? "border-[#D9C08C] bg-[#FDF6E9]" : "border-[#EDEEF1] hover:bg-[#F7F8FA]",
                          )}
                        >
                          <span className="h-3 w-3 shrink-0 rounded-sm border border-black/10" style={{ background: b.color }} />
                          <span className="flex-1 text-[#5B6270]">
                            选区 {i + 1} · {SELECT_SHAPES.find((sh) => sh.value === b.shape)?.label || b.shape}
                          </span>
                          <button
                            type="button"
                            title="删除此框"
                            onClick={(e) => {
                              e.stopPropagation()
                              pushUndo()
                              updateBoxes((prev) => prev.filter((x) => x.id !== b.id))
                              if (selectedBoxId === b.id) setSelectedBoxId(null)
                              if (hoverBoxIdRef.current === b.id) setHover(null)
                            }}
                            className="flex h-5 w-5 items-center justify-center rounded text-[#A7ADB8] hover:bg-white hover:text-[#B4433B]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mt-2.5 text-[11px] leading-relaxed text-[#9AA0AA]">
                    画框时鼠标是十字光标；移到框边线/角上会出现手把，按住即可拖动。框内或空白处拖拽 = 画新框；Ctrl+Z 撤销上一步，Delete 删除选中框。框会画进导出的图片里。
                  </p>
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-2.5 text-[13px] font-medium text-[#1F2430]">历史</div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!canUndo}
                      onClick={undo}
                      className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-[#E5E7EB] text-[12px] text-[#5B6270] transition-colors hover:border-[#DCC9A4] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      撤销 Ctrl+Z
                    </button>
                    <button
                      type="button"
                      disabled={!canRedo}
                      onClick={redo}
                      className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-[#E5E7EB] text-[12px] text-[#5B6270] transition-colors hover:border-[#DCC9A4] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Redo2 className="h-3.5 w-3.5" />
                      重做 Ctrl+Shift+Z
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-[#9AA0AA]">新增框、移动、删除、裁剪和涂抹都可以逐步回退。</p>
                </section>
              </>
            ) : (
              <>
                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-2.5 text-[13px] font-medium text-[#1F2430]">编辑工具</div>
                  <div className="flex gap-1 rounded-lg bg-[#F3F4F6] p-1">
                    {([
                      { key: "paint" as BrushKind, label: "画笔", icon: <Brush className="h-3.5 w-3.5" /> },
                      { key: "erase" as BrushKind, label: "橡皮擦", icon: <Eraser className="h-3.5 w-3.5" /> },
                    ]).map((b) => (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() => setBrushKind(b.key)}
                        className={cn(
                          "flex h-8 flex-1 items-center justify-center gap-1 rounded-md text-[12px] transition-colors",
                          brushKind === b.key
                            ? "bg-white text-[#1F2430] shadow-[0_1px_2px_rgba(16,20,28,0.12)]"
                            : "text-[#5B6270] hover:text-[#1F2430]",
                        )}
                      >
                        {b.icon}
                        {b.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-2.5 text-[13px] font-medium text-[#1F2430]">涂抹颜色</div>
                  <div className="flex gap-2">
                    {PAINT_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => { setPaintColor(c.value); setBrushKind("paint") }}
                        className={cn(
                          "flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border text-[12px] transition-colors",
                          paintColor === c.value && brushKind === "paint"
                            ? "border-[#D9C08C] bg-[#FDF6E9] text-[#8A6A24]"
                            : "border-[#E5E7EB] bg-white text-[#5B6270] hover:border-[#DCC9A4]",
                        )}
                      >
                        <span
                          className="h-3 w-3 rounded-full border border-[#D5D8DE]"
                          style={{ background: c.value }}
                        />
                        {c.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[13px] font-medium text-[#1F2430]">笔刷大小</span>
                    <span className="text-[12px] tabular-nums text-[#8A909B]">{brushSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={BRUSH_MAX}
                    value={brushSize}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      brushTouchedRef.current = true
                      setBrushSize(v)
                      try {
                        window.localStorage.setItem(BRUSH_STORE_KEY, String(v))
                      } catch {
                        /* 存不进去也不影响本次使用 */
                      }
                    }}
                    className={RANGE_CLS}
                  />
                </section>

                <section className="rounded-xl border border-[#EDEEF1] p-3.5">
                  <div className="mb-2.5 text-[13px] font-medium text-[#1F2430]">视图与历史</div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(MIN_ZOOM, +(z - 0.1).toFixed(3)))}
                      className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E5E7EB] text-[#5B6270] hover:border-[#DCC9A4]"
                      aria-label="缩小"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => fitToView(size.w, size.h)}
                      className="flex h-8 flex-1 items-center justify-center gap-1 rounded-md border border-[#E5E7EB] text-[12px] tabular-nums text-[#5B6270] hover:border-[#DCC9A4]"
                      title="适应窗口"
                    >
                      <Maximize2 className="h-3 w-3" />
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(MAX_ZOOM, +(z + 0.1).toFixed(3)))}
                      className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E5E7EB] text-[#5B6270] hover:border-[#DCC9A4]"
                      aria-label="放大"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!canUndo}
                      onClick={undo}
                      className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E5E7EB] text-[#5B6270] hover:border-[#DCC9A4] disabled:opacity-40"
                      aria-label="撤销"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!canRedo}
                      onClick={redo}
                      className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E5E7EB] text-[#5B6270] hover:border-[#DCC9A4] disabled:opacity-40"
                      aria-label="重做"
                    >
                      <Redo2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-2.5 text-[11px] leading-relaxed text-[#9AA0AA]">
                    白色画笔可遮盖画面元素，橡皮擦可擦掉涂抹并恢复原图。滚轮缩放以鼠标所在位置为中心，指哪放大哪，不用拖动画布；按住空格或鼠标中键拖动可平移。切换回「裁剪」可继续裁切，最后统一确认。
                  </p>
                </section>
              </>
            )}
          </aside>
        </div>

        {/* 底栏 */}
        <div className="flex h-[60px] shrink-0 items-center justify-end gap-2 border-t border-[#F0F1F3] px-5">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-lg border border-[#E1E4E9] bg-white px-4 text-[13px] text-[#374151] transition-colors hover:bg-[#F7F8FA]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!ready || exporting}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-[#C6A96E] px-5 text-[13px] font-medium text-white transition-colors hover:bg-[#B99A5C] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Check className="h-3.5 w-3.5" />
            {exporting ? "处理中…" : "确认"}
          </button>
        </div>
      </div>
    </div>
  )
}

export default DrawingCanvas
