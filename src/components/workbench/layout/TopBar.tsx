import { Link } from "react-router-dom"
import { Home, Menu } from "lucide-react"
import { Button } from "@/components/ui/button"
import brandLogo from "@/assets/brand-logo.png"
import { RuntimeModeSwitch } from "@/components/workbench/layout/RuntimeModeSwitch"
import type { RuntimeMode } from "@/lib/runtimeMode"

interface TopBarProps {
  onToggleSidebar?: () => void
  runtimeMode?: RuntimeMode
  onRuntimeModeChange?: (mode: RuntimeMode) => void
  localOnline?: boolean | null
  cloudReady?: boolean
}

export function TopBar({
  onToggleSidebar,
  runtimeMode = "cloud",
  onRuntimeModeChange,
  localOnline = null,
  cloudReady = false,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border/70 bg-card/90 px-4 backdrop-blur-md lg:px-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onToggleSidebar}>
          <Menu className="h-5 w-5" />
        </Button>
        <Link
          to="/"
          title="返回工具首页"
          className="flex items-center gap-2.5 rounded-xl focus-visible:shadow-[var(--focus-ring)]"
        >
          <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-card shadow-[0_4px_14px_hsl(var(--primary)/0.18)] ring-1 ring-border/60">
            <img
              src={brandLogo}
              alt="左西电商"
              className="h-8 w-auto max-w-[2.25rem] object-contain"
              draggable={false}
            />
          </div>
          <div className="leading-tight">
            <div className="text-base font-bold tracking-tight text-foreground">左西电商视觉工作台</div>
            <div className="hidden text-[11px] text-muted-foreground sm:block">
              点此回首页 · {runtimeMode === "local" ? "本地" : "云端"}
            </div>
          </div>
        </Link>
      </div>
      <div className="flex items-center gap-2 sm:gap-3">
        <Button
          asChild
          variant="outline"
          size="sm"
          className="gap-1.5 rounded-xl border-primary/25 bg-primary/5 text-primary shadow-sm hover:bg-primary/10 hover:text-primary focus-visible:shadow-[var(--focus-ring)]"
        >
          <Link to="/" title="返回工具首页">
            <Home className="h-4 w-4" />
            <span className="text-sm font-medium">回首页</span>
          </Link>
        </Button>
        {onRuntimeModeChange && (
          <RuntimeModeSwitch
            mode={runtimeMode}
            onChange={onRuntimeModeChange}
            localOnline={localOnline}
            cloudReady={cloudReady}
            compact
          />
        )}
      </div>
    </header>
  )
}
