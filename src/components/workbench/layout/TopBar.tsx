import { Menu } from "lucide-react"
import { Button } from "@/components/ui/button"
import brandLogo from "@/assets/brand-logo.png"

interface TopBarProps {
  onToggleSidebar?: () => void
}

export function TopBar({ onToggleSidebar }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border/70 bg-card/90 px-4 backdrop-blur-md lg:px-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onToggleSidebar}>
          <Menu className="h-5 w-5" />
        </Button>
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-card shadow-[0_4px_14px_hsl(var(--primary)/0.18)] ring-1 ring-border/60">
            <img
              src={brandLogo}
              alt="左西电商"
              className="h-8 w-auto max-w-[2.25rem] object-contain"
              draggable={false}
            />
          </div>
          <div className="text-base font-bold tracking-tight text-foreground">左西电商视觉工作台</div>
        </div>
      </div>
    </header>
  )
}
