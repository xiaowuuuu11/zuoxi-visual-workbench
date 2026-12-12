import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * 绘蛙式参数栏：
 * - 中间参数区可上下滚动
 * - 底部生成条始终固定在参数栏可视区域下方（不跟着滚走）
 * - 不改变整页其它模块尺寸逻辑
 */
export function StickyParamsPanel({
  header,
  children,
  footer,
  className,
  bodyClassName,
  footerClassName,
}: {
  /** 如工具标题，固定在顶部不滚 */
  header?: ReactNode
  /** 可滚动的参数表单 */
  children: ReactNode
  /** 固定在底部的生成按钮区 */
  footer: ReactNode
  className?: string
  bodyClassName?: string
  footerClassName?: string
}) {
  return (
    <div
      className={cn(
        "flex h-[calc(100vh-8.5rem)] min-h-[480px] min-w-0 flex-col overflow-hidden rounded-2xl bg-card shadow-md hover-lift-composer",
        className,
      )}
    >
      {header ? (
        <div className="shrink-0 border-b border-border/50 px-6 pb-3 pt-5">{header}</div>
      ) : null}

      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4",
          bodyClassName,
        )}
      >
        {children}
      </div>

      <div
        className={cn(
          "shrink-0 border-t border-border/60 bg-card/95 px-4 py-3 backdrop-blur-md supports-[backdrop-filter]:bg-card/90",
          footerClassName,
        )}
      >
        {footer}
      </div>
    </div>
  )
}
