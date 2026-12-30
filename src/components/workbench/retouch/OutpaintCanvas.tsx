import { useCallback, useEffect, useRef, useState } from "react"

interface Props {
  imageUrl: string
  ratio: string
  onImageSize?: (w: number, h: number) => void
}

type Frame = { x: number; y: number; w: number; h: number }
type Handle = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"

const HANDLES: Array<Exclude<Handle, "move">> = ["nw", "n", "ne", "e", "se", "s", "sw", "w"]

/** "3:2" → 1.5；非法值回落到 3:2 */
function ratioValue(ratio: string): number {
  const m = String(ratio || "").match(/^(\d+)\s*:\s*(\d+)$/)
  if (!m) return 1.5
  const w = Number(m[1])
  const h = Number(m[2])
  return w > 0 && h > 0 ? w / h : 1.5
}

const HANDLE_POS: Record<Exclude<Handle, "move">, { left: string; top: string }> = {
  nw: { left: "0%", top: "0%" },
  n: { left: "50%", top: "0%" },
  ne: { left: "100%", top: "0%" },
  e: { left: "100%", top: "50%" },
  se: { left: "100%", top: "100%" },
  s: { left: "50%", top: "100%" },
  sw: { left: "0%", top: "100%" },
  w: { left: "0%", top: "50%" },
}

/**
 * 扩图画板：棋盘格透明底 + 按目标比例绘制的选框（8 个把手，可拖拽 / 等比缩放），
 * 上传的图片居中放在选框里。照格调大师「图片扩图」上传后的样子。
 */
export function OutpaintCanvas({ imageUrl, ratio, onImageSize }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [canvas, setCanvas] = useState({ w: 0, h: 0 })
  const [frame, setFrame] = useState<Frame | null>(null)
  const dragRef = useRef<{
    handle: Handle
    startX: number
    startY: number
    frame: Frame
  } | null>(null)
  const lastRatioRef = useRef(ratio)

  const rv = ratioValue(ratio)

  // 画布尺寸跟随容器；比例变化时把选框重置为居中，其余情况按比例缩放保留位置
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      setCanvas({ w: r.width, h: r.height })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!canvas.w || !canvas.h) return
    const ratioChanged = lastRatioRef.current !== ratio
    lastRatioRef.current = ratio
    setFrame((prev) => {
      if (ratioChanged || !prev) {
        const w = Math.min(canvas.w * 0.82, canvas.h * 0.82 * rv)
        const h = w / rv
        return { x: (canvas.w - w) / 2, y: (canvas.h - h) / 2, w, h }
      }
      // 容器尺寸变了（窗口缩放）：夹到新边界内，不丢用户拖好的构图
      return {
        x: Math.min(prev.x, canvas.w - 20),
        y: Math.min(prev.y, canvas.h - 20),
        w: Math.min(prev.w, canvas.w - prev.x),
        h: Math.min(prev.h, canvas.h - prev.y),
      }
    })
  }, [canvas.w, canvas.h, ratio, rv])

  const clamp = useCallback((f: Frame): Frame => {
    const w = Math.min(Math.max(f.w, 48), canvas.w)
    const h = Math.min(w / rv, canvas.h)
    const realW = h * rv
    return {
      w: realW,
      h,
      x: Math.max(0, Math.min(f.x, canvas.w - realW)),
      y: Math.max(0, Math.min(f.y, canvas.h - h)),
    }
  }, [canvas.w, canvas.h, rv])

  const onPointerDown = (e: React.PointerEvent, handle: Handle) => {
    if (!frame) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragRef.current = { handle, startX: e.clientX, startY: e.clientY, frame: { ...frame } }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    const s = d.frame
    if (d.handle === "move") {
      setFrame(clamp({ ...s, x: s.x + dx, y: s.y + dy }))
      return
    }
    // 角 / 边把手：锁定目标比例等比缩放，锚定在对侧
    let w = s.w
    const hOf = (ww: number) => ww / rv
    if (d.handle.includes("e")) w = s.w + dx
    if (d.handle.includes("w")) w = s.w - dx
    if (d.handle === "n") w = s.h * rv - dy * rv
    if (d.handle === "s") w = s.h * rv + dy * rv
    w = Math.max(48, w)
    let h = hOf(w)
    if (h > canvas.h) {
      h = canvas.h
      w = h * rv
    }
    if (w > canvas.w) {
      w = canvas.w
      h = w / rv
    }
    let x = s.x
    let y = s.y
    if (d.handle.includes("w")) x = s.x + s.w - w
    if (d.handle.includes("n")) y = s.y + s.h - h
    setFrame(clamp({ x, y, w, h }))
  }

  const onPointerUp = (e: React.PointerEvent) => {
    dragRef.current = null
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="space-y-1.5">
      <div
        ref={boxRef}
        className="relative h-[330px] w-full overflow-hidden rounded-xl border border-[#E5E4DC]"
        style={{
          backgroundColor: "#fff",
          backgroundImage:
            "linear-gradient(45deg,#ECEBE6 25%,transparent 25%),linear-gradient(-45deg,#ECEBE6 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ECEBE6 75%),linear-gradient(-45deg,transparent 75%,#ECEBE6 75%)",
          backgroundSize: "16px 16px",
          backgroundPosition: "0 0,0 8px,8px -8px,-8px 0",
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {frame && (
          <div
            className="absolute cursor-move select-none border border-[#C9A96A] shadow-[0_0_0_1px_rgba(255,255,255,0.7)]"
            style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
            onPointerDown={(e) => onPointerDown(e, "move")}
          >
            <div className="flex h-full w-full items-center justify-center overflow-hidden">
              <img
                src={imageUrl}
                alt="待扩图原图"
                className="max-h-full max-w-full object-contain"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget
                  onImageSize?.(img.naturalWidth, img.naturalHeight)
                }}
              />
            </div>
            {HANDLES.map((h) => (
              <span
                key={h}
                className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-[#C9A96A] bg-white"
                style={{ ...HANDLE_POS[h], cursor: h === "n" || h === "s" ? "ns-resize" : h === "e" || h === "w" ? "ew-resize" : "nwse-resize" }}
                onPointerDown={(e) => onPointerDown(e, h)}
              />
            ))}
          </div>
        )}
      </div>
      <p className="text-[10px] leading-snug text-muted-foreground">
        拖拽选框可调整位置，四角/四边可等比缩放；输出图片为 {ratio} 比例。
      </p>
    </div>
  )
}
