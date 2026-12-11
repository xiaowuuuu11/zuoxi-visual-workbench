import { useRef, useState, useCallback, useEffect } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

interface Props {
  before: string
  after: string
  className?: string
}

/** 标准 before/after 对比滑块：两张图对齐叠放，拖动竖线切割显示 */
export function BeforeAfter({ before, after, className }: Props) {
  const [pos, setPos] = useState(50)
  const containerRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  const onMove = useCallback((clientX: number) => {
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const p = ((clientX - rect.left) / rect.width) * 100
    setPos(Math.max(3, Math.min(97, p)))
  }, [])

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => { if (dragging.current) onMove(e.clientX) }
    const onTouchMove = (e: TouchEvent) => { if (dragging.current && e.touches[0]) onMove(e.touches[0].clientX) }
    const stop = () => { dragging.current = false }
    window.addEventListener("mousemove", onMouseMove)
    window.addEventListener("touchmove", onTouchMove)
    window.addEventListener("mouseup", stop)
    window.addEventListener("touchend", stop)
    return () => {
      window.removeEventListener("mousemove", onMouseMove)
      window.removeEventListener("touchmove", onTouchMove)
      window.removeEventListener("mouseup", stop)
      window.removeEventListener("touchend", stop)
    }
  }, [onMove])

  return (
    <div
      ref={containerRef}
      className={cn("relative overflow-hidden rounded-xl border border-border bg-card select-none", className)}
      style={{ maxHeight: "70vh" }}
    >
      {/* after（结果）：底层，整宽 */}
      <img src={after} alt="结果" draggable={false}
        className="block w-full select-none"
        style={{ maxHeight: "70vh", objectFit: "contain" }}
      />
      {/* before（原图）：上层，宽度按 pos 裁剪 */}
      <div
        className="absolute inset-0 overflow-hidden border-r-[3px] border-background"
        style={{ width: `${pos}%`, boxShadow: "3px 0 10px rgba(0,0,0,0.35)" }}
      >
        <img src={before} alt="原图" draggable={false}
          className="block h-full select-none"
          style={{ width: containerRef.current?.clientWidth, maxHeight: "70vh", objectFit: "contain", objectPosition: "left center" }}
        />
      </div>
      {/* 标签 */}
      <span className="absolute left-2 top-2 rounded-full bg-foreground/70 px-2 py-0.5 text-[11px] font-medium text-background">原图</span>
      <span className="absolute right-2 top-2 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">结果</span>
      {/* 手柄 */}
      <div
        onMouseDown={() => { dragging.current = true }}
        onTouchStart={() => { dragging.current = true }}
        className="absolute top-0 bottom-0 z-10 flex cursor-ew-resize items-center justify-center"
        style={{ left: `${pos}%`, transform: "translateX(-50%)", width: 40 }}
      >
        <div className="absolute inset-y-0 w-[3px] bg-background" style={{ boxShadow: "0 0 6px rgba(0,0,0,0.4)" }} />
        <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-background text-foreground shadow-lg">
          <ChevronLeft className="h-3.5 w-3.5" />
          <ChevronRight className="h-3.5 w-3.5 -ml-1" />
        </div>
      </div>
    </div>
  )
}
