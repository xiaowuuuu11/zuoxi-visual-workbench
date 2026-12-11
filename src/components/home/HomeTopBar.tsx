import { Link } from "react-router-dom"
import { HelpCircle, LayoutGrid } from "lucide-react"
import { Button } from "@/components/ui/button"
import brandLogo from "@/assets/brand-logo.png"

interface HomeTopBarProps {
  onEnterWorkbench: () => void
}

export function HomeTopBar({ onEnterWorkbench }: HomeTopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-border/70 bg-card/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-[1680px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 xl:px-10">
        <Link
          to="/"
          className="flex min-w-0 items-center gap-2.5 rounded-xl focus-visible:shadow-[var(--focus-ring)]"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-card shadow-md ring-1 ring-border/60">
            <img
              src={brandLogo}
              alt="左西电商"
              className="h-8 w-auto max-w-[2.25rem] object-contain"
              draggable={false}
            />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-base font-bold tracking-tight text-foreground">
              左西电商视觉工作台
            </div>
            <div className="hidden truncate text-xs text-muted-foreground sm:block">
              工作流驱动的电商视觉生产平台
            </div>
          </div>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="hidden gap-1.5 text-muted-foreground hover:text-foreground sm:inline-flex"
          >
            <HelpCircle className="h-4 w-4" />
            <span className="text-sm">使用说明</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={onEnterWorkbench}
            className="gap-1.5 bg-primary text-primary-foreground shadow-md hover:brightness-105 focus-visible:shadow-[var(--focus-ring)]"
          >
            <LayoutGrid className="h-4 w-4" />
            <span>进入工作台</span>
          </Button>
        </div>
      </div>
    </header>
  )
}
