import { useEffect, useRef, useState } from "react"
import { Download, MoveHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { downloadAigcResult } from "@/lib/aigc"

interface CompareViewerProps {
  originalUrl?: string | null
  resultUrl?: string | null
  emptyHint?: string
}

export function CompareViewer({ originalUrl, resultUrl, emptyHint = "上传参考图并点击「开始生成」，结果会显示在这里" }: CompareViewerProps) {
  const [pos, setPos] = useState(50)
  const [dragging, setDragging] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!dragging) return
    const onMove = (clientX: number) => {
      const el = boxRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const next = Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100))
      setPos(next)
    }
    const onMouseMove = (e: MouseEvent) => onMove(e.clientX)
    const onTouchMove = (e: TouchEvent) => onMove(e.touches[0].clientX)
    const onUp = () => setDragging(false)
    window.addEventListener("mousemove", onMouseMove)
    window.addEventListener("mouseup", onUp)
    window.addEventListener("touchmove", onTouchMove)
    window.addEventListener("touchend", onUp)
    return () => {
      window.removeEventListener("mousemove", onMouseMove)
      window.removeEventListener("mouseup", onUp)
      window.removeEventListener("touchmove", onTouchMove)
      window.removeEventListener("touchend", onUp)
    }
  }, [dragging])

  if (!resultUrl) {
    return (
      <div className="flex h-full min-h-[480px] flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/30 p-8 text-center">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MoveHorizontal className="h-6 w-6" strokeWidth={1.8} />
        </div>
        <p className="text-sm text-muted-foreground max-w-[260px] leading-relaxed">{emptyHint}</p>
      </div>
    )
  }

  const beforeUrl = originalUrl || resultUrl

  return (
    <div className="flex h-full flex-col gap-3">
      <div
        ref={boxRef}
        className="relative w-full overflow-hidden rounded-xl border border-border bg-card shadow-[var(--elev-raised)] select-none"
        style={{ aspectRatio: "3 / 4", maxHeight: 640 }}
        onMouseDown={() => setDragging(true)}
        onTouchStart={() => setDragging(true)}
      >
        <img src={resultUrl} alt="结果图" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        >
          <img src={beforeUrl} alt="参考图" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
          <div className="absolute left-3 top-3 rounded-full bg-foreground/80 px-2.5 py-1 text-xs font-medium text-background backdrop-blur">
            参考
          </div>
        </div>
        <div className="absolute right-3 top-3 rounded-full bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-md">
          AI 生成
        </div>
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-primary shadow-[0_0_0_3px_rgba(37,99,235,0.18)]"
          style={{ left: `${pos}%` }}
        >
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg cursor-ew-resize">
            <MoveHorizontal className="h-4 w-4" />
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <span>← 向左拖动对比原图与结果 →</span>
        <Button variant="default" size="sm" onClick={() => downloadAigcResult(resultUrl, `product-shoot-${Date.now()}.png`)} className="rounded-full">
          <Download className="mr-1.5 h-3.5 w-3.5" />
          下载结果
        </Button>
      </div>
    </div>
  )
}
