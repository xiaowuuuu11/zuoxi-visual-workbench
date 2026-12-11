import type { ReactNode } from "react"
import { Check, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type PageModeOption<T extends string> = {
  value: T
  label: string
  /** 可选的完整词组边界，允许词组整体换行而不逐字拆分。 */
  labelParts?: string[]
  desc?: string
  Icon?: LucideIcon
}

/** 页级大切换：切换会改整页表单结构，和参数区小分段区分开 */
export function PageModeSwitcher<T extends string>({
  value,
  options,
  onChange,
  columns,
  className,
}: {
  value: T
  options: PageModeOption<T>[]
  onChange: (v: T) => void
  /** 默认按选项数自适应：2 列 / 3 列 */
  columns?: 2 | 3
  className?: string
}) {
  const cols = columns ?? (options.length >= 3 ? 3 : 2)
  return (
    <div
      className={cn(
        "grid gap-4",
        cols === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2",
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value
        const Icon = opt.Icon
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "relative flex min-h-[72px] min-w-0 flex-row items-center gap-2.5 rounded-2xl border-2 px-2.5 py-2.5 text-left transition-all sm:gap-3 sm:px-3 sm:py-3",
              active
                ? "border-primary bg-primary/10 shadow-[0_6px_18px_hsl(var(--primary)/0.22)] ring-2 ring-primary/25"
                : "border-border/70 bg-muted/25 hover:border-primary/35 hover:bg-muted/45",
            )}
          >
            {Icon && (
              <span
                className={cn(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors",
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "bg-background text-muted-foreground ring-1 ring-border/60",
                )}
              >
                <Icon className="h-[18px] w-[18px]" />
              </span>
            )}
            <span className="min-w-0 flex-1 pr-7">
              <span
                className={cn(
                  "block min-h-10 max-w-full whitespace-normal text-sm font-semibold leading-5 tracking-normal [word-break:keep-all] [overflow-wrap:normal] sm:text-base",
                  active ? "text-primary" : "text-foreground",
                )}
              >
                {opt.labelParts ? (
                  opt.labelParts.map((part, index) => (
                    <span key={`${part}-${index}`} className="block whitespace-nowrap">
                      {part}
                    </span>
                  ))
                ) : (
                  opt.label
                )}
              </span>
              {opt.desc ? (
                <span className="mt-1 block truncate text-xs leading-4 text-muted-foreground">
                  {opt.desc}
                </span>
              ) : null}
            </span>
            {active && (
              <span className="absolute right-2.5 top-2.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                <Check className="h-3 w-3" strokeWidth={2.75} />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/** 页级切换外框：标题 +「整页切换」角标 + 切换器 + 说明 */
export function PageModeSection<T extends string>({
  title,
  hint,
  value,
  options,
  onChange,
  columns,
  footer,
  className,
}: {
  title: string
  /** 标题下短说明，默认通用话术 */
  hint?: string
  value: T
  options: PageModeOption<T>[]
  onChange: (v: T) => void
  columns?: 2 | 3
  footer?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "space-y-4 rounded-2xl border border-primary/20 bg-gradient-to-b from-primary/8 via-primary/4 to-transparent p-5 shadow-sm",
        className,
      )}
    >
      <div className="min-w-0">
        <div className="text-base font-semibold text-foreground">{title}</div>
        {hint ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </div>
      <PageModeSwitcher
        value={value}
        options={options}
        onChange={onChange}
        columns={columns}
      />
      {footer ? <div className="text-xs text-muted-foreground">{footer}</div> : null}
    </div>
  )
}
