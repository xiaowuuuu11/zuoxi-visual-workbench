import { useEffect, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Info, Trash2, X } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * 工作台统一弹窗（新版暖金视觉）。
 *
 * 所有确认框 / 提示框 / 表单弹窗统一走这里，不再使用旧版 shadcn Dialog / AlertDialog
 * 的默认黑底与蓝色主按钮；视觉与「选择图片来源 / 保存图片」保持一致：
 * 暖米色描边、大圆角、金色图标徽标、金色主按钮、浅米底脚栏。
 */

export const WB_BTN_PRIMARY =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#B98A3E] px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:opacity-50"

export const WB_BTN_SECONDARY =
  "inline-flex h-9 items-center justify-center rounded-lg border border-[#E5E4DC] bg-white px-4 text-[12.5px] text-[#4A505A] transition-colors hover:bg-[#F7F6F1] disabled:cursor-not-allowed disabled:opacity-50 dark:border-border dark:bg-muted dark:text-foreground dark:hover:bg-muted/70"

export const WB_BTN_DANGER =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#C94F4F] px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-[#B24343] disabled:cursor-not-allowed disabled:opacity-50"

const SIZE_CLASS = {
  sm: "max-w-[380px]",
  md: "max-w-[440px]",
  lg: "max-w-[540px]",
  xl: "max-w-[680px]",
  "2xl": "max-w-[900px]",
} as const

export type WorkbenchDialogSize = keyof typeof SIZE_CLASS

export function WorkbenchDialog({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  footer,
  size = "md",
  tone = "gold",
  zIndex = 10050,
  closeOnBackdrop = true,
  hideClose = false,
  bodyClassName,
  className,
}: {
  open: boolean
  onClose?: () => void
  title: string
  subtitle?: string
  icon?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  size?: WorkbenchDialogSize
  tone?: "gold" | "danger"
  zIndex?: number
  closeOnBackdrop?: boolean
  hideClose?: boolean
  bodyClassName?: string
  className?: string
}) {
  useEffect(() => {
    if (!open || !onClose) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [open, onClose])

  if (!open || typeof document === "undefined") return null

  const node = (
    <div
      className="fixed inset-0 flex items-center justify-center bg-[#2B2418]/45 p-4 backdrop-blur-[3px] animate-in fade-in duration-150"
      style={{ zIndex }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && closeOnBackdrop) onClose?.()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          "relative flex max-h-[86vh] w-full flex-col overflow-hidden rounded-[20px] border border-[#E7E1D2] bg-card text-foreground shadow-[0_24px_70px_rgba(60,52,34,0.26)] animate-in fade-in zoom-in-95 duration-150 dark:border-border",
          SIZE_CLASS[size],
          className,
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-[#F0EADF] px-5 py-4 dark:border-border">
          {icon != null && (
            <span
              className={cn(
                "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                tone === "danger"
                  ? "bg-[#FBEAEA] text-[#C94F4F] dark:bg-destructive/15"
                  : "bg-[#F5EBD8] text-[#B98A3E] dark:bg-background/60",
              )}
            >
              {icon}
            </span>
          )}
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 className="truncate text-[15px] font-semibold leading-5 text-foreground">{title}</h2>
            {subtitle && (
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">{subtitle}</p>
            )}
          </div>
          {!hideClose && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              title="关闭"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#6B717C] transition-colors hover:bg-[#F3EFE6] hover:text-foreground dark:hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {children != null && (
          <div className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-4", bodyClassName)}>
            {children}
          </div>
        )}

        {footer != null && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F0EADF] bg-[#FCFBF8] px-5 py-3.5 dark:border-border dark:bg-background/40">
            {footer}
          </div>
        )}
      </div>
    </div>
  )

  return createPortal(node, document.body)
}

/** 统一确认框：删除等破坏性操作传 tone="danger" */
export function WorkbenchConfirmDialog({
  open,
  title,
  description,
  confirmText = "确认",
  cancelText = "取消",
  tone = "gold",
  icon,
  onConfirm,
  onCancel,
  busy = false,
  children,
}: {
  open: boolean
  title: string
  description?: string
  confirmText?: string
  cancelText?: string
  tone?: "gold" | "danger"
  icon?: ReactNode
  onConfirm: () => void
  onCancel: () => void
  busy?: boolean
  children?: ReactNode
}) {
  return (
    <WorkbenchDialog
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      tone={tone}
      icon={icon ?? (tone === "danger" ? <Trash2 className="h-4 w-4" /> : <Info className="h-4 w-4" />)}
      footer={
        <>
          <button type="button" className={WB_BTN_SECONDARY} onClick={onCancel} disabled={busy}>
            {cancelText}
          </button>
          <button
            type="button"
            className={tone === "danger" ? WB_BTN_DANGER : WB_BTN_PRIMARY}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "处理中…" : confirmText}
          </button>
        </>
      }
    >
      {children ?? (
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">{description}</p>
      )}
    </WorkbenchDialog>
  )
}
