import { useCallback, useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * 首页卡片用：左右对比 + 可拖竖线
 * 两图完全同框叠放（object-contain + 居中），用 clip-path 露左半边原图，避免错位
 */
export function CompareCover({
  beforeUrl,
  afterUrl,
  className,
}: {
  beforeUrl: string
  afterUrl: string
  className?: string
}) {
  const [pos, setPos] = useState(50)
  const boxRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  const moveTo = useCallback((clientX: number) => {
    const el = boxRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const p = ((clientX - rect.left) / rect.width) * 100
    setPos(Math.max(6, Math.min(94, p)))
  }, [])

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!dragging.current) return
      e.preventDefault()
      moveTo(e.clientX)
    }
    const onTouchMove = (e: TouchEvent) => {
      if (!dragging.current || !e.touches[0]) return
      moveTo(e.touches[0].clientX)
    }
    const stop = () => {
      dragging.current = false
    }
    window.addEventListener("mousemove", onMouseMove)
    window.addEventListener("touchmove", onTouchMove, { passive: true })
    window.addEventListener("mouseup", stop)
    window.addEventListener("touchend", stop)
    return () => {
      window.removeEventListener("mousemove", onMouseMove)
      window.removeEventListener("touchmove", onTouchMove)
      window.removeEventListener("mouseup", stop)
      window.removeEventListener("touchend", stop)
    }
  }, [moveTo])

  const startDrag = (
    clientX: number,
    e: { preventDefault: () => void; stopPropagation: () => void },
  ) => {
    e.preventDefault()
    e.stopPropagation()
    dragging.current = true
    moveTo(clientX)
  }

  // 右侧裁掉 (100 - pos)%，只露左边 pos%
  const clipRight = Math.max(0, Math.min(100, 100 - pos))

  return (
    <div
      ref={boxRef}
      className={cn(
        // 更扁一点，接近绘蛙大卡图区
        "relative aspect-[16/10] w-full select-none overflow-hidden bg-muted/10",
        className,
      )}
      onClick={(e) => e.stopPropagation()}
      role="presentation"
    >
      {/* 底层：高清结果 */}
      <img
        src={afterUrl}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
      />

      {/* 上层：原图同框，clip 露左半 */}
      <img
        src={beforeUrl}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
        style={{ clipPath: `inset(0 ${clipRight}% 0 0)` }}
      />

      {/* 竖线 + 手柄 */}
      <div
        className="absolute inset-y-0 z-10 flex w-10 -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none"
        style={{ left: `${pos}%` }}
        onMouseDown={(e) => startDrag(e.clientX, e)}
        onTouchStart={(e) => {
          if (e.touches[0]) startDrag(e.touches[0].clientX, e)
        }}
        onClick={(e) => e.stopPropagation()}
        role="slider"
        aria-valuemin={6}
        aria-valuemax={94}
        aria-valuenow={Math.round(pos)}
        aria-label="对比滑块"
        tabIndex={0}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === "ArrowLeft") setPos((p) => Math.max(6, p - 4))
          if (e.key === "ArrowRight") setPos((p) => Math.min(94, p + 4))
        }}
      >
        <div className="absolute inset-y-0 w-[3px] bg-background shadow-[0_0_8px_hsl(var(--foreground)/0.35)]" />
        <div className="relative flex h-9 w-9 items-center justify-center rounded-full border border-border/60 bg-background text-foreground shadow-md ring-2 ring-primary/25">
          <ChevronLeft className="h-3.5 w-3.5 text-primary" />
          <ChevronRight className="-ml-1 h-3.5 w-3.5 text-primary" />
        </div>
      </div>

      <span className="pointer-events-none absolute left-2 top-2 z-20 rounded-full bg-foreground/70 px-2 py-0.5 text-[10px] font-medium text-background">
        原图
      </span>
      <span className="pointer-events-none absolute right-2 top-2 z-20 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
        高清
      </span>
    </div>
  )
}
