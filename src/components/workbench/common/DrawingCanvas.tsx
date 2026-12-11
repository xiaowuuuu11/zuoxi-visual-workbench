import { useEffect, useRef, useState, useCallback, type ReactNode } from "react"
import {
  Eraser, Pencil, Undo2, X, Check, Trash2, Crop,
  Square, Circle, Type, ArrowRight, ZoomIn, ZoomOut, Move,
  Eye, EyeOff, Maximize2,
} from "lucide-react"
import { Button } from "@/components/ui/button"

interface Props {
  imageUrl: string
  title?: string
  onCancel: () => void
  onConfirm: (file: File) => void
}

type Tool = "pen" | "eraser" | "crop" | "select" | "rect" | "ellipse" | "arrow" | "text"

type AnnoColor = "primary" | "red" | "orange" | "yellow" | "green" | "cyan" | "white" | "black"

type CropRatio = { label: string; w: number; h: number } | null
const MIN_ZOOM = 0.03
const MAX_ZOOM = 5
const CROP_RATIOS: { label: string; value: CropRatio }[] = [
  { label: "自由", value: null },
  { label: "1:1 正方形", value: { label: "1:1", w: 1, h: 1 } },
  { label: "4:3", value: { label: "4:3", w: 4, h: 3 } },
  { label: "3:4", value: { label: "3:4", w: 3, h: 4 } },
  { label: "3:2", value: { label: "3:2", w: 3, h: 2 } },
  { label: "2:3", value: { label: "2:3", w: 2, h: 3 } },
  { label: "16:9", value: { label: "16:9", w: 16, h: 9 } },
  { label: "9:16", value: { label: "9:16", w: 9, h: 16 } },
  { label: "1:2 头像", value: { label: "1:2", w: 1, h: 2 } },
]

type Annotation =
  | { id: string; kind: "rect"; x: number; y: number; w: number; h: number; color: AnnoColor; lw: number }
  | { id: string; kind: "ellipse"; x: number; y: number; w: number; h: number; color: AnnoColor; lw: number }
  | { id: string; kind: "arrow"; x1: number; y1: number; x2: number; y2: number; color: AnnoColor; lw: number }
  | { id: string; kind: "text"; x: number; y: number; text: string; color: AnnoColor; fs: number }

const COLORS: { name: string; value: AnnoColor }[] = [
  { name: "主题蓝", value: "primary" },
  { name: "红", value: "red" },
  { name: "橙", value: "orange" },
  { name: "黄", value: "yellow" },
  { name: "绿", value: "green" },
  { name: "青", value: "cyan" },
  { name: "白", value: "white" },
  { name: "黑", value: "black" },
]

function readVar(name: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  if (!raw) return "0 0% 0%"
  return raw
}

function hslVarToRgba(varName: string, alpha = 1): string {
  const raw = readVar(varName)
  const [h, s, l] = raw.split(/\s+/).map(Number)
  const sat = (s || 0) / 100
  const lig = (l || 0) / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sat * Math.min(lig, 1 - lig)
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const r = Math.round(f(0) * 255)
  const g = Math.round(f(8) * 255)
  const b = Math.round(f(4) * 255)
  return `rgba(${r},${g},${b},${alpha})`
}

function resolveColor(value: AnnoColor): string {
  if (value === "primary") {
    return hslVarToRgba("--primary")
  }
  const map: Record<Exclude<AnnoColor, "primary">, string> = {
    red: "--anno-red", orange: "--anno-orange", yellow: "--anno-yellow",
    green: "--anno-green", cyan: "--anno-cyan", white: "--anno-white", black: "--anno-black",
  }
  const triple = readVar(map[value])
  const [r, g, b] = triple.split(/\s+/).map(Number)
  return `rgb(${r} ${g} ${b})`
}

function uid() {
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function textSizeLimit(w: number, h: number): number {
  return Math.max(160, Math.min(1200, Math.round(Math.max(w, h) * 0.35)))
}

function defaultTextSize(w: number, h: number): number {
  return Math.max(28, Math.min(240, Math.round(Math.max(w, h) * 0.04)))
}

function annoBBox(a: Annotation): { x: number; y: number; w: number; h: number } {
  if (a.kind === "rect" || a.kind === "ellipse") return { x: Math.min(a.x, a.x + a.w), y: Math.min(a.y, a.y + a.h), w: Math.abs(a.w), h: Math.abs(a.h) }
  if (a.kind === "arrow") {
    const x = Math.min(a.x1, a.x2); const y = Math.min(a.y1, a.y2)
    return { x, y, w: Math.abs(a.x2 - a.x1), h: Math.abs(a.y2 - a.y1) }
  }
  // text: 用离屏测量，确保选框能完整包住真实文字
  const c = document.createElement("canvas")
  const ctx = c.getContext("2d")!
  ctx.font = `bold ${a.fs}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
  const m = ctx.measureText(a.text)
  const left = m.actualBoundingBoxLeft || 0
  const right = m.actualBoundingBoxRight || m.width
  const ascent = m.actualBoundingBoxAscent || a.fs
  const descent = m.actualBoundingBoxDescent || a.fs * 0.25
  return {
    x: a.x - left,
    y: a.y,
    w: Math.max(right + left, m.width, 10),
    h: Math.max(ascent + descent, a.fs * 0.92),
  }
}

function pointInBBox(px: number, py: number, bb: { x: number; y: number; w: number; h: number }, pad = 6) {
  return px >= bb.x - pad && px <= bb.x + bb.w + pad && py >= bb.y - pad && py <= bb.y + bb.h + pad
}

function pointInResizeHandle(
  px: number,
  py: number,
  bb: { x: number; y: number; w: number; h: number },
  offsetX: number,
  offsetY: number,
  radius: number,
) {
  const hx = bb.x + bb.w + offsetX
  const hy = bb.y + bb.h + offsetY
  return Math.hypot(px - hx, py - hy) <= radius
}

function drawAnnotation(ctx: CanvasRenderingContext2D, a: Annotation, dashed = false) {
  ctx.save()
  ctx.strokeStyle = resolveColor(a.color)
  ctx.fillStyle = resolveColor(a.color)
  if (dashed) ctx.setLineDash([6, 4])
  if (a.kind === "rect") {
    ctx.lineWidth = a.lw
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.strokeRect(a.x, a.y, a.w, a.h)
  } else if (a.kind === "ellipse") {
    ctx.lineWidth = a.lw
    const x = Math.min(a.x, a.x + a.w); const y = Math.min(a.y, a.y + a.h)
    const w = Math.abs(a.w); const h = Math.abs(a.h)
    ctx.beginPath()
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    ctx.stroke()
  } else if (a.kind === "arrow") {
    drawArrow(ctx, a.x1, a.y1, a.x2, a.y2, a.lw, resolveColor(a.color))
  } else if (a.kind === "text") {
    ctx.font = `bold ${a.fs}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.textBaseline = "top"
    ctx.setLineDash([])
    ctx.fillText(a.text, a.x, a.y)
  }
  ctx.restore()
}

function drawArrow(ctx: CanvasRenderingContext2D, sx: number, sy: number, ex: number, ey: number, lw: number, col: string) {
  const angle = Math.atan2(ey - sy, ex - sx)
  const len = Math.hypot(ex - sx, ey - sy)
  const headLen = Math.min(Math.max(18, lw * 4), Math.max(18, len * 0.28))
  const headAngle = Math.PI / 7
  const lineEndX = ex - Math.cos(angle) * Math.min(headLen * 0.35, len * 0.18)
  const lineEndY = ey - Math.sin(angle) * Math.min(headLen * 0.35, len * 0.18)
  ctx.save()
  ctx.strokeStyle = col
  ctx.lineWidth = lw
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.beginPath()
  ctx.moveTo(sx, sy)
  ctx.lineTo(lineEndX, lineEndY)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(ex, ey)
  ctx.lineTo(ex - headLen * Math.cos(angle - headAngle), ey - headLen * Math.sin(angle - headAngle))
  ctx.moveTo(ex, ey)
  ctx.lineTo(ex - headLen * Math.cos(angle + headAngle), ey - headLen * Math.sin(angle + headAngle))
  ctx.stroke()
  ctx.restore()
}

export function DrawingCanvas({ imageUrl, title = "编辑图片", onCancel, onConfirm }: Props) {
  const baseCanvasRef = useRef<HTMLCanvasElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  /** 隐藏底图后只保留笔迹/标注，方便描摹姿势后导出线稿 */
  const [showBaseImage, setShowBaseImage] = useState(true)
  const [tool, setTool] = useState<Tool>("pen")
  const [size, setSize] = useState(8)
  const [brushOpacity, setBrushOpacity] = useState(100)
  const [color, setColor] = useState<AnnoColor>("primary")
  const [textInput, setTextInput] = useState("")
  const [fontSize, setFontSize] = useState(28)
  const [zoom, setZoom] = useState(1)
  const [canvasSize, setCanvasSize] = useState({ w: 720, h: 720 })
  // 保存裁剪比例（相对于 canvasSize 归一化 0-1），导出时按原图尺寸裁
  const cropRatioRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null)
  // 保存原图 HTMLImageElement（用于原分辨率导出）
  const originalImgRef = useRef<HTMLImageElement | null>(null)
  const drawingRef = useRef(false)
  const lastRef = useRef<{ x: number; y: number } | null>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const strokeBaseRef = useRef<ImageData | null>(null)
  const strokeLayerRef = useRef<HTMLCanvasElement | null>(null)
  const historyRef = useRef<ImageData[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const spacePressedRef = useRef(false)
  const maxTextSize = textSizeLimit(canvasSize.w, canvasSize.h)

  const fitCanvas = useCallback(() => {
    const scroll = scrollRef.current
    if (!scroll || !canvasSize.w || !canvasSize.h) return
    const availableW = Math.max(160, scroll.clientWidth - 32)
    const availableH = Math.max(160, scroll.clientHeight - 32)
    const next = Math.min(1, availableW / canvasSize.w, availableH / canvasSize.h)
    const fit = +Math.max(MIN_ZOOM, next).toFixed(2)
    setZoom(fit)
    requestAnimationFrame(() => {
      scroll.scrollLeft = Math.max(0, (canvasSize.w * fit - scroll.clientWidth) / 2)
      scroll.scrollTop = Math.max(0, (canvasSize.h * fit - scroll.clientHeight) / 2)
    })
  }, [canvasSize])

  // 标注对象层（可拖动/可删除）
  const [annos, setAnnos] = useState<Annotation[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [hoverResize, setHoverResize] = useState(false)
  const [creatingAnno, setCreatingAnno] = useState<Annotation | null>(null)
  const dragRef = useRef<{ id: string; offX: number; offY: number; mode?: "move" | "resize"; baseFs?: number; baseW?: number } | null>(null)
  const [pendingTextPos, setPendingTextPos] = useState<{ x: number; y: number } | null>(null)
  const [editingTextId, setEditingTextId] = useState<string | null>(null)

  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [cropRatio, setCropRatio] = useState<CropRatio>(null)
  const cropStartRef = useRef<{ x: number; y: number } | null>(null)

  const redrawOverlay = useCallback(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    const octx = overlay.getContext("2d")!
    octx.clearRect(0, 0, overlay.width, overlay.height)
    // 裁剪工具下绘制遮罩 + 裁剪框
    if (tool === "crop" && cropRect && cropRect.w > 1 && cropRect.h > 1) {
      const { x, y, w, h } = cropRect
      octx.fillStyle = hslVarToRgba("--foreground", 0.45)
      octx.fillRect(0, 0, overlay.width, overlay.height)
      octx.clearRect(x, y, w, h)
      octx.strokeStyle = resolveColor(color)
      octx.lineWidth = 2
      octx.strokeRect(x, y, w, h)
      const label = cropRatio ? cropRatio.label : `${Math.round(w)}×${Math.round(h)}`
      const labelW = cropRatio ? 44 : 72
      octx.fillStyle = hslVarToRgba("--foreground", 0.7)
      octx.fillRect(x + 6, y + 6, labelW, 22)
      octx.fillStyle = hslVarToRgba("--background")
      octx.font = "12px system-ui, sans-serif"
      octx.textBaseline = "top"
      octx.fillText(label, x + 12, y + 11)
      return
    }
    for (const a of annos) {
      drawAnnotation(octx, a, a.id === selectedId)
    }
    if (creatingAnno) drawAnnotation(octx, creatingAnno, true)
    const activeFrameId = hoveredId || (dragRef.current ? selectedId : null)
    if (activeFrameId) {
      const a = annos.find((x) => x.id === activeFrameId)
      if (a) {
        const bb = annoBBox(a)
        octx.save()
        octx.strokeStyle = hslVarToRgba("--primary", 0.95)
        octx.lineWidth = 2
        octx.setLineDash([])
        const padX = a.kind === "text" ? Math.max(8, a.fs * 0.16) : 7
        const padTop = a.kind === "text" ? Math.max(4, a.fs * 0.06) : 7
        const padBottom = a.kind === "text" ? Math.max(4, a.fs * 0.04) : 7
        const radius = Math.min(18, Math.max(8, padX))
        octx.beginPath()
        octx.roundRect(bb.x - padX, bb.y - padTop, bb.w + padX * 2, bb.h + padTop + padBottom, radius)
        octx.stroke()
        if (a.kind === "text") {
          const handleRadius = Math.max(12, Math.min(80, 12 / Math.max(0.03, zoom)))
          const hx = bb.x + bb.w + padX
          const hy = bb.y + bb.h + padBottom
          octx.fillStyle = "rgba(255,255,255,0.98)"
          octx.strokeStyle = hslVarToRgba("--primary", 0.95)
          octx.lineWidth = Math.max(2, 2 / Math.max(0.03, zoom))
          octx.beginPath()
          octx.arc(hx, hy, handleRadius, 0, Math.PI * 2)
          octx.fill()
          octx.stroke()
          octx.strokeStyle = hslVarToRgba("--primary", 0.95)
          octx.lineWidth = Math.max(1.8, 1.8 / Math.max(0.03, zoom))
          octx.beginPath()
          const mark = handleRadius * 0.42
          octx.moveTo(hx - mark, hy + mark)
          octx.lineTo(hx + mark, hy - mark)
          octx.moveTo(hx - mark * 0.25, hy - mark)
          octx.lineTo(hx + mark, hy - mark)
          octx.lineTo(hx + mark, hy + mark * 0.25)
          octx.stroke()
        }
        octx.restore()
      }
    }
  }, [annos, selectedId, hoveredId, creatingAnno, tool, cropRect, cropRatio, color, zoom])

  // 打开画板时锁定 body 滚动，关闭时恢复；弹窗自身滚动固定从顶部开始
  useEffect(() => {
    const prev = document.body.style.overflow
    const prevScrollY = window.scrollY
    document.body.style.overflow = "hidden"
    window.scrollTo(0, 0)
    return () => {
      document.body.style.overflow = prev
      window.scrollTo(0, prevScrollY)
    }
  }, [])

  // 打开画板后首次图片加载完会自动居中（通过 initialFit 标记只做一次）
  const initialFitRef = useRef(false)
  useEffect(() => {
    if (!canvasSize.w || !canvasSize.h) return
    if (initialFitRef.current) return
    const scroll = scrollRef.current
    if (!scroll) return
    initialFitRef.current = true
    // 等两帧，让 zoom 应用后再居中
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const dispW = canvasSize.w * zoom
      const dispH = canvasSize.h * zoom
      scroll.scrollLeft = Math.max(0, (dispW - scroll.clientWidth) / 2)
      scroll.scrollTop = Math.max(0, (dispH - scroll.clientHeight) / 2)
    }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasSize])

  useEffect(() => { redrawOverlay() }, [redrawOverlay, zoom])

  useEffect(() => {
    const canvas = canvasRef.current
    const overlay = overlayRef.current
    const scroll = scrollRef.current
    if (!canvas || !overlay) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    // 图片加载完后把图片滚动到视口中央
    const centerImage = (w: number, h: number, zoomVal: number) => {
      if (!scroll) return
      const dispW = w * zoomVal
      const dispH = h * zoomVal
      // 下一帧等布局完成再滚动
      requestAnimationFrame(() => {
        scroll.scrollLeft = Math.max(0, (dispW - scroll.clientWidth) / 2)
        scroll.scrollTop = Math.max(0, (dispH - scroll.clientHeight) / 2)
      })
    }

    let revoked: string | null = null
    const loadFromUrl = (url: string) => {
      const img = new Image()
      img.crossOrigin = "anonymous"
      img.onload = () => {
        imgRef.current = img
        originalImgRef.current = img
        const w = img.naturalWidth
        const h = img.naturalHeight
        setFontSize(defaultTextSize(w, h))
        const base = baseCanvasRef.current
        canvas.width = w
        canvas.height = h
        overlay.width = w
        overlay.height = h
        if (base) {
          base.width = w
          base.height = h
        }
        setCanvasSize({ w, h })
        const avail = Math.min(window.innerWidth - 64, window.innerHeight - 200)
        const fit = Math.min(1, avail / Math.max(w, h))
        setZoom(+fit.toFixed(2))
        // 底图单独一层；主画布只存笔迹（透明底）
        if (base) {
          const bctx = base.getContext("2d")
          if (bctx) {
            bctx.clearRect(0, 0, w, h)
            bctx.drawImage(img, 0, 0, w, h)
          }
        }
        ctx.clearRect(0, 0, w, h)
        historyRef.current = [ctx.getImageData(0, 0, w, h)]
        if (revoked) URL.revokeObjectURL(revoked)
        centerImage(w, h, +fit.toFixed(2))
      }
      img.onerror = () => {
        // CORS 失败再尝试不加 crossOrigin 重加载（本地 blob 可直接用）
        const fallback = new Image()
        fallback.onload = () => {
          imgRef.current = fallback
          originalImgRef.current = fallback
          const w = fallback.naturalWidth
          const h = fallback.naturalHeight
          setFontSize(defaultTextSize(w, h))
          const base = baseCanvasRef.current
          canvas.width = w
          canvas.height = h
          overlay.width = w
          overlay.height = h
          if (base) {
            base.width = w
            base.height = h
          }
          setCanvasSize({ w, h })
          const avail = Math.min(window.innerWidth - 64, window.innerHeight - 200)
          const fit = Math.min(1, avail / Math.max(w, h))
          setZoom(+fit.toFixed(2))
          if (base) {
            const bctx = base.getContext("2d")
            if (bctx) {
              bctx.clearRect(0, 0, w, h)
              bctx.drawImage(fallback, 0, 0, w, h)
            }
          }
          ctx.clearRect(0, 0, w, h)
          historyRef.current = [ctx.getImageData(0, 0, w, h)]
          centerImage(w, h, +fit.toFixed(2))
        }
        fallback.src = url
      }
      img.src = url
    }

    // 打开时先重置滚动位置到顶部，避免继承页面滚动位置
    if (scroll) { scroll.scrollTop = 0; scroll.scrollLeft = 0 }

    // 远端 URL（非 blob:/data:）先 fetch 成 blob，避免 CORS 污染画布导致 toBlob 失败
    if (imageUrl.startsWith("blob:") || imageUrl.startsWith("data:")) {
      loadFromUrl(imageUrl)
    } else {
      fetch(imageUrl, { mode: "cors" })
        .then((r) => r.blob())
        .then((blob) => {
          const objUrl = URL.createObjectURL(blob)
          revoked = objUrl
          loadFromUrl(objUrl)
        })
        .catch(() => loadFromUrl(imageUrl))
    }
  }, [imageUrl])

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const inv = 1 / zoom
    return {
      x: (e.clientX - rect.left) * inv,
      y: (e.clientY - rect.top) * inv,
    }
  }

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const delta = e.deltaY < 0 ? 0.1 : -0.1
      setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, +(z + delta).toFixed(2))))
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable
      if (typing && e.key !== "Escape") return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault()
        undo()
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault()
        handleConfirm()
      }
      if (e.code === "Space") spacePressedRef.current = true
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") spacePressedRef.current = false
    }
    const onBlur = () => { spacePressedRef.current = false }
    window.addEventListener("keydown", onKey)
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", onBlur)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingTextPos, selectedId])

  const pushHistory = () => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext("2d")!
    historyRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height))
    if (historyRef.current.length > 40) historyRef.current.shift()
  }

  const hitTestAnno = (x: number, y: number): Annotation | null => {
    // 后画的在上，优先选
    for (let i = annos.length - 1; i >= 0; i--) {
      const bb = annoBBox(annos[i])
      if (pointInBBox(x, y, bb, 8)) return annos[i]
    }
    return null
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.setPointerCapture(e.pointerId)
    const wantsPan = e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey || spacePressedRef.current))
    if (wantsPan) {
      const scroll = scrollRef.current
      if (scroll) {
        panRef.current = { x: e.clientX, y: e.clientY, left: scroll.scrollLeft, top: scroll.scrollTop }
        drawingRef.current = false
      }
      return
    }
    const pos = getPos(e)
    const clickCount = (e.detail || 1)

    // 只有「选择」工具才命中/拖动已有标注。
    // 画笔/橡皮/形状模式下点到框上必须继续画画，不能被当成移动选区。
    if (tool === "select") {
      const selectedAnno = selectedId ? annos.find((a) => a.id === selectedId) : null
      const selectedHandleHit = selectedAnno?.kind === "text" && pointInResizeHandle(
        pos.x,
        pos.y,
        annoBBox(selectedAnno),
        Math.max(8, selectedAnno.fs * 0.16),
        Math.max(4, selectedAnno.fs * 0.04),
        Math.max(12, Math.min(80, 12 / Math.max(0.03, zoom))),
      )
      const hit = selectedHandleHit ? selectedAnno : hitTestAnno(pos.x, pos.y)
      if (hit) {
        setSelectedId(hit.id)
        if (clickCount >= 2 && hit.kind === "text") {
          setEditingTextId(hit.id)
          setPendingTextPos({ x: hit.x, y: hit.y })
          setTextInput(hit.text)
          setFontSize(hit.fs)
          setColor(hit.color)
          return
        }
        const bb = annoBBox(hit)
        if (
          hit.kind === "text" &&
          pointInResizeHandle(
            pos.x,
            pos.y,
            bb,
            Math.max(8, hit.fs * 0.16),
            Math.max(4, hit.fs * 0.04),
            Math.max(12, Math.min(80, 12 / Math.max(0.03, zoom))),
          )
        ) {
          dragRef.current = { id: hit.id, offX: pos.x, offY: pos.y, mode: "resize", baseFs: hit.fs, baseW: Math.max(1, bb.w) }
        } else {
          dragRef.current = { id: hit.id, offX: pos.x - bb.x, offY: pos.y - bb.y, mode: "move" }
        }
        drawingRef.current = true
        return
      }
      // 选择工具点空白处时直接进入画布拖拽，避免必须使用中键。
      setSelectedId(null)
      const scroll = scrollRef.current
      if (scroll) {
        panRef.current = { x: e.clientX, y: e.clientY, left: scroll.scrollLeft, top: scroll.scrollTop }
        drawingRef.current = false
      }
      return
    }

    if (tool === "text") {
      setPendingTextPos(pos)
      setTextInput("")
      return
    }

    if (tool === "crop") {
      cropStartRef.current = pos
      setCropRect({ x: pos.x, y: pos.y, w: 0, h: 0 })
      return
    }

    // 画笔/橡皮：画笔先落到临时层，整笔结束再按透明度合成，避免同一笔划反复叠色
    if (tool === "pen" || tool === "eraser") {
      drawingRef.current = true
      lastRef.current = pos
      const ctx = canvas.getContext("2d")!
      pushHistory()
      if (tool === "pen") {
        strokeBaseRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const layer = document.createElement("canvas")
        layer.width = canvas.width
        layer.height = canvas.height
        strokeLayerRef.current = layer
        const lctx = layer.getContext("2d")!
        lctx.fillStyle = resolveColor(color)
        lctx.beginPath()
        lctx.arc(pos.x, pos.y, size / 2, 0, Math.PI * 2)
        lctx.fill()
        ctx.save()
        ctx.globalCompositeOperation = "source-over"
        ctx.globalAlpha = brushOpacity / 100
        ctx.drawImage(layer, 0, 0)
        ctx.restore()
      } else {
        ctx.save()
        ctx.beginPath()
        ctx.globalCompositeOperation = "destination-out"
        ctx.arc(pos.x, pos.y, size / 2, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
      return
    }

    // 形状/箭头：开始创建（走 overlay 预览）
    drawingRef.current = true
    startRef.current = pos
    if (tool === "rect" || tool === "ellipse") {
      setCreatingAnno({ id: uid(), kind: tool, x: pos.x, y: pos.y, w: 0, h: 0, color, lw: size })
    } else if (tool === "arrow") {
      setCreatingAnno({ id: uid(), kind: "arrow", x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y, color, lw: size })
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    if (panRef.current) {
      const scroll = scrollRef.current
      if (scroll) {
        scroll.scrollLeft = panRef.current.left - (e.clientX - panRef.current.x)
        scroll.scrollTop = panRef.current.top - (e.clientY - panRef.current.y)
      }
      return
    }
    const pos = getPos(e)

    // 悬停高亮/缩放手柄：仅选择工具
    if (tool === "select" && !drawingRef.current) {
      const selectedAnno = selectedId ? annos.find((a) => a.id === selectedId) : null
      const selectedHandleHit = selectedAnno?.kind === "text" && pointInResizeHandle(
        pos.x,
        pos.y,
        annoBBox(selectedAnno),
        Math.max(8, selectedAnno.fs * 0.16),
        Math.max(4, selectedAnno.fs * 0.04),
        Math.max(12, Math.min(80, 12 / Math.max(0.03, zoom))),
      )
      const hit = selectedHandleHit ? selectedAnno : hitTestAnno(pos.x, pos.y)
      setHoveredId(hit?.id || null)
        setHoverResize(Boolean(
          hit?.kind === "text" && pointInResizeHandle(
            pos.x,
            pos.y,
            annoBBox(hit),
            Math.max(8, hit.fs * 0.16),
            Math.max(4, hit.fs * 0.04),
            Math.max(12, Math.min(80, 12 / Math.max(0.03, zoom))),
          ),
        ))
    } else if (!dragRef.current) {
      setHoveredId(null)
      setHoverResize(false)
    }

    // 拖动/缩放已有标注：仅选择工具
    if (tool === "select" && drawingRef.current && dragRef.current) {
      const drag = dragRef.current
      setAnnos((prev) => prev.map((a) => {
        if (a.id !== drag.id) return a
        if (drag.mode === "resize" && a.kind === "text") {
          const ratio = Math.max(0.08, (drag.baseW! + pos.x - drag.offX) / Math.max(1, drag.baseW || 1))
          return { ...a, fs: Math.max(12, Math.min(maxTextSize, Math.round((drag.baseFs || a.fs) * ratio))) }
        }
        const nx = pos.x - drag.offX
        const ny = pos.y - drag.offY
        if (a.kind === "rect" || a.kind === "ellipse") {
          return { ...a, x: nx, y: ny }
        }
        if (a.kind === "text") {
          return { ...a, x: nx, y: ny }
        }
        // arrow：整体平移
        const dx = nx - Math.min(a.x1, a.x2)
        const dy = ny - Math.min(a.y1, a.y2)
        return { ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy }
      }))
      return
    }

    if (tool === "crop" && cropStartRef.current) {
      const start = cropStartRef.current
      const cw = canvasSize.w
      const ch = canvasSize.h
      let dx = pos.x - start.x
      let dy = pos.y - start.y
      let w = Math.abs(dx)
      let h = Math.abs(dy)
      if (cropRatio) {
        const r = cropRatio.w / cropRatio.h
        if (Math.abs(dx) > Math.abs(dy) * r) {
          h = Math.max(1, Math.abs(dx) / r)
        } else {
          w = Math.max(1, Math.abs(dy) * r)
        }
        const sx = dx < 0 ? -1 : 1
        const sy = dy < 0 ? -1 : 1
        if (start.x + sx * w < 0) w = start.x
        if (start.x + sx * w > cw) w = sx > 0 ? cw - start.x : start.x
        if (start.y + sy * h < 0) h = start.y
        if (start.y + sy * h > ch) h = sy > 0 ? ch - start.y : start.y
        if (w / h > r) w = h * r
        else h = w / r
        dx = sx * w
        dy = sy * h
      }
      const x = Math.min(start.x, start.x + dx)
      const y = Math.min(start.y, start.y + dy)
      w = Math.abs(dx)
      h = Math.abs(dy)
      const clampedX = Math.max(0, Math.min(x, cw - w))
      const clampedY = Math.max(0, Math.min(y, ch - h))
      setCropRect({ x: clampedX, y: clampedY, w, h })
      const overlay = overlayRef.current!
      const octx = overlay.getContext("2d")!
      octx.clearRect(0, 0, overlay.width, overlay.height)
      octx.fillStyle = hslVarToRgba("--foreground", 0.45)
      octx.fillRect(0, 0, overlay.width, overlay.height)
      octx.clearRect(clampedX, clampedY, w, h)
      octx.strokeStyle = resolveColor(color)
      octx.lineWidth = 2
      octx.strokeRect(clampedX, clampedY, w, h)
      const label = cropRatio ? cropRatio.label : `${Math.round(w)}×${Math.round(h)}`
      const labelW = cropRatio ? 44 : 72
      octx.fillStyle = hslVarToRgba("--foreground", 0.7)
      octx.fillRect(clampedX + 6, clampedY + 6, labelW, 22)
      octx.fillStyle = hslVarToRgba("--background")
      octx.font = "12px system-ui, sans-serif"
      octx.textBaseline = "top"
      octx.fillText(label, clampedX + 12, clampedY + 11)
      return
    }

    if (tool === "pen" || tool === "eraser") {
      if (!drawingRef.current) return
      const ctx = canvas.getContext("2d")!
      const last = lastRef.current
      if (!last) return
      if (tool === "pen") {
        const layer = strokeLayerRef.current
        const base = strokeBaseRef.current
        if (!layer || !base) return
        const lctx = layer.getContext("2d")!
        lctx.strokeStyle = resolveColor(color)
        lctx.lineWidth = size
        lctx.lineCap = "round"
        lctx.lineJoin = "round"
        lctx.beginPath()
        lctx.moveTo(last.x, last.y)
        lctx.lineTo(pos.x, pos.y)
        lctx.stroke()
        ctx.putImageData(base, 0, 0)
        ctx.save()
        ctx.globalCompositeOperation = "source-over"
        ctx.globalAlpha = brushOpacity / 100
        ctx.drawImage(layer, 0, 0)
        ctx.restore()
      } else {
        ctx.save()
        ctx.globalCompositeOperation = "destination-out"
        ctx.strokeStyle = resolveColor(color)
        ctx.lineWidth = size
        ctx.lineCap = "round"
        ctx.lineJoin = "round"
        ctx.beginPath()
        ctx.moveTo(last.x, last.y)
        ctx.lineTo(pos.x, pos.y)
        ctx.stroke()
        ctx.restore()
      }
      lastRef.current = pos
      return
    }

    if (creatingAnno && drawingRef.current && startRef.current) {
      const start = startRef.current
      if (creatingAnno.kind === "rect" || creatingAnno.kind === "ellipse") {
        setCreatingAnno({ ...creatingAnno, x: start.x, y: start.y, w: pos.x - start.x, h: pos.y - start.y })
      } else if (creatingAnno.kind === "arrow") {
        setCreatingAnno({ ...creatingAnno, x2: pos.x, y2: pos.y })
      }
    }
  }

  const onPointerUp = () => {
    if (panRef.current) {
      panRef.current = null
      return
    }
    if (dragRef.current) {
      dragRef.current = null
      drawingRef.current = false
      setHoveredId(null)
      setHoverResize(false)
      return
    }
    if (creatingAnno) {
      // 仅当尺寸非零时入栈
      let valid = false
      if (creatingAnno.kind === "rect" || creatingAnno.kind === "ellipse") {
        valid = Math.abs(creatingAnno.w) > 4 && Math.abs(creatingAnno.h) > 4
      } else if (creatingAnno.kind === "arrow") {
        valid = Math.hypot(creatingAnno.x2 - creatingAnno.x1, creatingAnno.y2 - creatingAnno.y1) > 6
      }
      if (valid) {
        setAnnos((prev) => [...prev, creatingAnno])
        setSelectedId(creatingAnno.id)
      }
      setCreatingAnno(null)
    }
    drawingRef.current = false
    lastRef.current = null
    startRef.current = null
    strokeBaseRef.current = null
    strokeLayerRef.current = null
    cropStartRef.current = null
  }

  const commitText = () => {
    if (!pendingTextPos) return
    const text = textInput.trim()
    const creatingText = !editingTextId
    if (editingTextId) {
      if (text) {
        setAnnos((prev) => prev.map((a) => a.id === editingTextId && a.kind === "text" ? { ...a, text, fs: fontSize, color } : a))
        setSelectedId(editingTextId)
      } else {
        setAnnos((prev) => prev.filter((a) => a.id !== editingTextId))
        setSelectedId(null)
      }
    } else if (text) {
      const newAnno: Annotation = {
        id: uid(), kind: "text", x: pendingTextPos.x, y: pendingTextPos.y,
        text, color, fs: fontSize,
      }
      setAnnos((prev) => [...prev, newAnno])
      setSelectedId(newAnno.id)
    }
    setPendingTextPos(null)
    setEditingTextId(null)
    setTextInput("")
    // 创建完成后进入选择工具，下一步可直接拖动、缩放和改色。
    if (creatingText && text) setTool("select")
  }

  const selectedText = selectedId
    ? annos.find((a): a is Extract<Annotation, { kind: "text" }> => a.id === selectedId && a.kind === "text") || null
    : null

  const updateSelectedText = (patch: Partial<Extract<Annotation, { kind: "text" }>>) => {
    if (!selectedText) return
    setAnnos((prev) => prev.map((a) => a.id === selectedText.id && a.kind === "text" ? { ...a, ...patch } : a))
  }

  const undo = () => {
    // 如果有标注，先撤回最近一个标注
    if (annos.length > 0) {
      setAnnos((prev) => prev.slice(0, -1))
      setSelectedId(null)
      return
    }
    const canvas = canvasRef.current!
    const ctx = canvas.getContext("2d")!
    if (historyRef.current.length <= 1) return
    historyRef.current.pop()
    const prev = historyRef.current[historyRef.current.length - 1]
    ctx.putImageData(prev, 0, 0)
  }

  const deleteSelected = () => {
    if (!selectedId) return
    setAnnos((prev) => prev.filter((a) => a.id !== selectedId))
    setSelectedId(null)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pendingTextPos) return
      if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
        e.preventDefault()
        deleteSelected()
      }
      if (e.key === "Escape") {
        setSelectedId(null)
        setCreatingAnno(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, pendingTextPos])

  const clear = () => {
    pushHistory()
    const canvas = canvasRef.current
    const ctx = canvas?.getContext("2d")
    if (canvas && ctx) {
      ctx.globalCompositeOperation = "source-over"
      // 只清空笔迹层；底图在 baseCanvas，不受影响
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
    setAnnos([])
    setSelectedId(null)
    setCropRect(null)
  }

  const applyCrop = () => {
    const canvas = canvasRef.current
    const base = baseCanvasRef.current
    const overlay = overlayRef.current
    if (!canvas || !overlay || !cropRect || cropRect.w < 4 || cropRect.h < 4) return
    // 保存裁剪比例（归一化 0-1，导出时按原图尺寸裁）
    const cw = canvas.width, ch = canvas.height
    cropRatioRef.current = { x: cropRect.x / cw, y: cropRect.y / ch, w: cropRect.w / cw, h: cropRect.h / ch }
    // 先把所有标注 stamp 到笔迹层
    stampAnnotations()
    const ctx = canvas.getContext("2d")!
    const { x, y, w, h } = cropRect
    const strokeData = ctx.getImageData(x, y, w, h)
    let baseData: ImageData | null = null
    if (base) {
      const bctx = base.getContext("2d")
      if (bctx) baseData = bctx.getImageData(x, y, w, h)
    }
    canvas.width = w
    canvas.height = h
    overlay.width = w
    overlay.height = h
    if (base) {
      base.width = w
      base.height = h
    }
    setCanvasSize({ w, h })
    ctx.clearRect(0, 0, w, h)
    ctx.putImageData(strokeData, 0, 0)
    if (base && baseData) {
      const bctx = base.getContext("2d")!
      bctx.clearRect(0, 0, w, h)
      bctx.putImageData(baseData, 0, 0)
    }
    // 裁剪会把标注像素化进笔迹层，标注列表清空
    setAnnos([])
    setSelectedId(null)
    setCropRect(null)
    setTool("pen")
    historyRef.current = [ctx.getImageData(0, 0, w, h)]
  }

  const stampAnnotations = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")!
    pushHistory()
    for (const a of annos) drawAnnotation(ctx, a)
    setAnnos([])
    setSelectedId(null)
  }

  const handleConfirm = useCallback(() => {
    if (pendingTextPos) commitText()
    if (tool === "crop" && cropRect && cropRect.w > 3 && cropRect.h > 3) {
      applyCrop()
      return
    }
    const canvas = canvasRef.current
    const base = baseCanvasRef.current
    if (!canvas) return

    const finishBlob = (out: HTMLCanvasElement) => {
      out.toBlob((blob) => {
        if (!blob) return
        const file = new File([blob], "edited.png", { type: "image/png" })
        onConfirm(file)
      }, "image/png")
    }

    // 如果做过裁剪，按原图尺寸导出高清结果
    const crop = cropRatioRef.current
    const origImg = originalImgRef.current
    if (crop && origImg) {
      const ow = origImg.naturalWidth, oh = origImg.naturalHeight
      const sx = Math.round(crop.x * ow), sy = Math.round(crop.y * oh)
      const sw = Math.round(crop.w * ow), sh = Math.round(crop.h * oh)
      const out = document.createElement("canvas")
      out.width = sw
      out.height = sh
      const octx = out.getContext("2d")!
      octx.clearRect(0, 0, sw, sh)
      if (showBaseImage) {
        octx.drawImage(origImg, sx, sy, sw, sh, 0, 0, sw, sh)
      }
      // 当前笔迹层（显示尺寸）拉伸到原图像素
      octx.drawImage(canvas, 0, 0, sw, sh)
      for (const a of annos) {
        // 标注坐标在显示画布空间，需按比例映射到原图
        const scaleX = sw / Math.max(1, canvas.width)
        const scaleY = sh / Math.max(1, canvas.height)
        octx.save()
        octx.scale(scaleX, scaleY)
        drawAnnotation(octx, a)
        octx.restore()
      }
      finishBlob(out)
      return
    }

    // 没裁剪：底图（可选）+ 笔迹 + 标注
    const out = document.createElement("canvas")
    out.width = canvas.width
    out.height = canvas.height
    const octx = out.getContext("2d")!
    octx.clearRect(0, 0, out.width, out.height)
    if (showBaseImage) {
      if (base) octx.drawImage(base, 0, 0)
      else if (imgRef.current) octx.drawImage(imgRef.current, 0, 0, canvas.width, canvas.height)
    }
    octx.drawImage(canvas, 0, 0)
    for (const a of annos) drawAnnotation(octx, a)
    finishBlob(out)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cropRect, tool, pendingTextPos, textInput, annos, onConfirm, showBaseImage])

  const switchTool = (t: Tool) => {
    if (pendingTextPos) commitText()
    // 切工具时清掉交互残留，避免「切到画笔却还在拖选区」
    drawingRef.current = false
    dragRef.current = null
    cropStartRef.current = null
    startRef.current = null
    lastRef.current = null
    strokeLayerRef.current = null
    strokeBaseRef.current = null
    panRef.current = null
    setCreatingAnno(null)
    setHoveredId(null)
    setHoverResize(false)
    setTool(t)
    setCropRect(null)
    setCropRatio(null)
    if (t !== "select") setSelectedId(null)
  }

  const btnIdle = "bg-primary/15 text-background hover:bg-primary/25"

  const toolButtons: { t: Tool; icon: ReactNode; label: string }[] = [
    { t: "select", icon: <Move className="h-3.5 w-3.5" />, label: "选择" },
    { t: "pen", icon: <Pencil className="h-3.5 w-3.5" />, label: "画笔" },
    { t: "eraser", icon: <Eraser className="h-3.5 w-3.5" />, label: "橡皮" },
    { t: "rect", icon: <Square className="h-3.5 w-3.5" />, label: "矩形框" },
    { t: "ellipse", icon: <Circle className="h-3.5 w-3.5" />, label: "圆形框" },
    { t: "arrow", icon: <ArrowRight className="h-3.5 w-3.5" />, label: "箭头" },
    { t: "text", icon: <Type className="h-3.5 w-3.5" />, label: "文字" },
    { t: "crop", icon: <Crop className="h-3.5 w-3.5" />, label: "裁剪" },
  ]

  return (
    <div className="fixed inset-0 z-[200] flex flex-col bg-foreground/85 backdrop-blur-sm">
      <div className="flex items-center justify-between border-b border-primary/20 px-4 py-2 text-background">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 text-sm font-semibold">{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={onCancel} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-primary/20" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-primary/20 px-4 py-2 text-background">
        {toolButtons.map((b) => (
          <Button
            key={b.t}
            size="sm"
            variant={tool === b.t ? "default" : "secondary"}
            className={tool === b.t ? "" : btnIdle}
            onClick={() => switchTool(b.t)}
            title={b.label}
            aria-label={b.label}
            aria-pressed={tool === b.t}
          >
            {b.icon} <span className="hidden sm:inline">{b.label}</span>
          </Button>
        ))}

        <Button
          size="sm"
          variant={showBaseImage ? "secondary" : "default"}
          className={showBaseImage ? btnIdle : "bg-primary text-primary-foreground"}
          onClick={() => setShowBaseImage((v) => !v)}
          title={showBaseImage ? "隐藏底图，只保留描线" : "重新显示底图"}
        >
          {showBaseImage ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          {showBaseImage ? "隐藏底图" : "显示底图"}
        </Button>

        <div className="mx-2 h-5 w-px bg-primary/25" />

        {tool !== "crop" && tool !== "text" && tool !== "select" && (
          <label className="flex items-center gap-1 text-xs">
            粗细
            <input type="range" min={1} max={150} value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="w-32 accent-primary" />
            <span className="w-8 text-center tabular-nums">{size}</span>
          </label>
        )}

        {tool === "pen" && (
          <label className="flex items-center gap-1 text-xs">
            透明度
            <input type="range" min={10} max={100} step={5} value={brushOpacity}
              onChange={(e) => setBrushOpacity(Number(e.target.value))}
              className="w-24 accent-primary" />
            <span className="w-9 text-center">{brushOpacity}%</span>
          </label>
        )}

        {tool === "select" && selectedId && (
          <div className="flex items-center gap-1">
            {selectedText && (
              <Button
                size="sm"
                variant="secondary"
                className={btnIdle}
                onClick={() => {
                  const a = annos.find((x) => x.id === selectedId)
                  if (a?.kind !== "text") return
                  setEditingTextId(a.id)
                  setPendingTextPos({ x: a.x, y: a.y })
                  setTextInput(a.text)
                  setFontSize(a.fs)
                  setColor(a.color)
                }}
              >
                编辑文字
              </Button>
            )}
            <Button size="sm" variant="destructive" onClick={deleteSelected} className="gap-1">
              <Trash2 className="h-3.5 w-3.5" /> 删除
            </Button>
          </div>
        )}

        {selectedText && (
          <div className="flex items-center gap-2 rounded-md bg-background/10 px-2 py-1">
            <label className="flex items-center gap-1 text-[11px] text-background/80">
              字号
              <input
                type="range"
                min={12}
                max={maxTextSize}
                value={Math.min(selectedText.fs, maxTextSize)}
                onChange={(e) => updateSelectedText({ fs: Number(e.target.value) })}
                className="w-24 accent-primary"
                aria-label="文字大小"
              />
              <span className="w-7 text-center tabular-nums">{selectedText.fs}</span>
            </label>
          </div>
        )}

        {((tool !== "crop" && tool !== "select") || selectedText) && (
          <div className="flex items-center gap-1">
            <span className="text-xs text-background/70">颜色</span>
            {COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                title={c.name}
                onClick={() => {
                  setColor(c.value)
                  if (selectedText) updateSelectedText({ color: c.value })
                }}
                className={
                  "h-5 w-5 rounded-full border transition-all " +
                  (color === c.value ? "ring-2 ring-background ring-offset-1 ring-offset-foreground scale-110" : "border-background/40")
                }
                style={{ backgroundColor: resolveColor(c.value) }}
              />
            ))}
          </div>
        )}

        {tool === "crop" && (
          <div className="flex items-center gap-1 rounded-md bg-background/10 px-1 py-0.5">
            <span className="px-1 text-[11px] text-background/70">比例</span>
            {CROP_RATIOS.map((r) => {
              const active =
                (cropRatio === null && r.value === null) ||
                (cropRatio && r.value && cropRatio.w === r.value.w && cropRatio.h === r.value.h)
              return (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => {
                    setCropRatio(r.value)
                    setCropRect(null)
                  }}
                  className={
                    "rounded px-1.5 py-0.5 text-[11px] transition-colors " +
                    (active ? "bg-primary text-primary-foreground" : "text-background/80 hover:bg-background/15")
                  }
                >
                  {r.label}
                </button>
              )
            })}
          </div>
        )}

        {tool === "crop" && cropRect && cropRect.w > 3 && cropRect.h > 3 && (
          <Button size="sm" onClick={applyCrop} className="gap-1">
            <Check className="h-3.5 w-3.5" /> 应用裁剪
          </Button>
        )}

        <div className="flex items-center gap-1 rounded-md bg-background/10 px-1 py-0.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, +(z - 0.1).toFixed(2)))}
            className="flex h-6 w-6 items-center justify-center rounded text-background hover:bg-primary/25"
            aria-label="缩小"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[40px] text-center text-xs tabular-nums text-background">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, +(z + 0.1).toFixed(2)))}
            className="flex h-6 w-6 items-center justify-center rounded text-background hover:bg-primary/25"
            aria-label="放大"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={fitCanvas}
            className="flex h-6 items-center justify-center gap-1 rounded px-1.5 text-[11px] text-background/80 hover:bg-primary/25 hover:text-background"
            aria-label="适应窗口"
            title="适应窗口大小"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            适应
          </button>
        </div>

        <div className="flex-1" />

        <Button size="sm" variant="secondary" className={btnIdle} onClick={undo}>
          <Undo2 className="h-3.5 w-3.5" /> 撤销
        </Button>
        <Button size="sm" variant="secondary" className={btnIdle} onClick={clear} title="清空笔迹和标注，不改变原图">
          <Trash2 className="h-3.5 w-3.5" /> 清空
        </Button>

        <Button size="sm" onClick={handleConfirm} className="gap-1">
          <Check className="h-3.5 w-3.5" /> 确认使用
        </Button>
      </div>

      {tool === "select" && (
        <div className="flex items-center gap-2 border-b border-primary/15 bg-foreground/50 px-4 py-1 text-[11px] text-background/70">
            <span>点击文字后可直接拖动，右下角手柄缩放；字号和颜色可即时调整，双击编辑，按 <kbd className="rounded bg-background/20 px-1">Delete</kbd> 删除</span>
        </div>
      )}

      <div ref={scrollRef} className="relative flex-1 overflow-auto p-4">
        <div className="relative mx-auto" style={{ width: canvasSize.w * zoom, height: canvasSize.h * zoom }}>
          {/* 底图层：可隐藏，隐藏后只剩笔迹/标注 */}
          <canvas
            ref={baseCanvasRef}
            className="pointer-events-none absolute left-0 top-0 rounded-lg shadow-2xl"
            style={{
              width: canvasSize.w * zoom,
              height: canvasSize.h * zoom,
              opacity: showBaseImage ? 1 : 0,
              transition: "opacity 120ms ease",
              background: showBaseImage ? undefined : "transparent",
            }}
          />
          {/* 无底图时给笔迹层一个淡棋盘/深色底，方便看清线条 */}
          {!showBaseImage && (
            <div
              className="pointer-events-none absolute left-0 top-0 rounded-lg"
              style={{
                width: canvasSize.w * zoom,
                height: canvasSize.h * zoom,
                background:
                  "repeating-conic-gradient(rgba(255,255,255,0.06) 0% 25%, rgba(0,0,0,0.12) 0% 50%) 50% / 16px 16px",
              }}
            />
          )}
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => { if (!drawingRef.current && !panRef.current) { setHoveredId(null); setHoverResize(false) } }}
            className="absolute left-0 top-0 rounded-lg touch-none"
            style={{
              width: canvasSize.w * zoom, height: canvasSize.h * zoom,
              // 透明底，叠在底图之上；隐藏底图时仍可看见笔迹
              background: "transparent",
              cursor: panRef.current || spacePressedRef.current
                ? "grabbing"
                : tool === "select" && hoverResize
                  ? "nwse-resize"
                  : tool === "select" && (hoveredId || selectedId)
                    ? "move"
                    : tool === "select"
                      ? "default"
                      : "crosshair",
            }}
          />
          <canvas
            ref={overlayRef}
            className="pointer-events-none absolute left-0 top-0"
            style={{ width: canvasSize.w * zoom, height: canvasSize.h * zoom }}
          />
          {pendingTextPos && (() => {
            const posLeft = pendingTextPos.x * zoom
            const posTop = pendingTextPos.y * zoom
            return (
              <div
                className="absolute z-10 flex items-center gap-1"
                style={{ left: posLeft, top: posTop }}
              >
                <input
                  autoFocus
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitText()
                    if (e.key === "Escape") { setPendingTextPos(null); setTextInput("") }
                  }}
                  placeholder="输入文字后回车"
                  className="w-48 rounded-md border border-primary bg-background px-2 py-1 text-sm text-foreground shadow-md outline-none"
                />
                <button onClick={commitText} className="rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground">确定</button>
              </div>
            )
          })()}
        </div>
      </div>
    </div>
  )
}
