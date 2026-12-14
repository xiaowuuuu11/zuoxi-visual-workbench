import { useEffect, useState } from "react"
import { Menu, Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import brandLogo from "@/assets/brand-logo.png"
import { cn } from "@/lib/utils"
import { isDarkBg, readAppearanceState, setAppearance } from "@/lib/appearance"
import { useAccount } from "@/hooks/useAccount"
import { surnameOf } from "@/lib/account"

interface TopBarProps {
  onToggleSidebar?: () => void
}

/** 当前是否处于深色外观（自定义配色按底色亮度判断） */
function currentIsDark() {
  const s = readAppearanceState()
  if (s.mode === "dark") return true
  if (s.mode === "custom" && s.custom) return isDarkBg(s.custom.bg)
  return false
}

/** 顶栏深浅色开关：只切浅色 / 深色，不做自定义配色 */
function ThemeToggle() {
  const [dark, setDark] = useState(currentIsDark)

  useEffect(() => {
    const sync = () => setDark(currentIsDark())
    window.addEventListener("workbench-appearance-changed", sync)
    return () => window.removeEventListener("workbench-appearance-changed", sync)
  }, [])

  const toggle = () => {
    const next = dark ? "light" : "dark"
    setAppearance(next)
    setDark(next === "dark")
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "切换到浅色模式" : "切换到深色模式"}
      title={dark ? "切换到浅色模式" : "切换到深色模式"}
      className="flex h-8 items-center gap-1.5 rounded-full border border-[#E8E5DC] bg-white px-2 transition-colors hover:border-[#E8D9BC] hover:bg-[#FDFAF4]"
    >
      {dark ? <Moon className="h-3.5 w-3.5 text-[#8A6B33]" /> : <Sun className="h-3.5 w-3.5 text-[#B98A3E]" />}
      <span className="hidden text-[12px] text-foreground/80 sm:block">{dark ? "深色模式" : "浅色模式"}</span>
      <span
        className={cn(
          "relative h-4 w-7 shrink-0 rounded-full transition-colors",
          dark ? "bg-[#B98A3E]" : "bg-[#E3E7EE]",
        )}
      >
        <span
          className={cn(
            "absolute top-[2px] h-3 w-3 rounded-full bg-white shadow-sm transition-all",
            dark ? "left-[14px]" : "left-[2px]",
          )}
        />
      </span>
    </button>
  )
}

/** 顶栏右上角：深浅色开关 + 账号入口（圆形头像取昵称首字，点击进账号管理） */
export function TopBar({ onToggleSidebar }: TopBarProps) {
  const { account } = useAccount()

  const openAccount = () => {
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: "account" }))
  }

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

      <div className="flex items-center gap-2">
        <ThemeToggle />
        {account && (
          <button
            type="button"
            onClick={openAccount}
            title={`${account.name} · 账号管理`}
            className="flex items-center gap-2 rounded-full border border-[#E8E5DC] bg-white py-1 pl-1 pr-3 transition-colors hover:border-[#E8D9BC] hover:bg-[#FDFAF4]"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#F3E7CF] text-[12px] font-semibold text-[#8A6B33] ring-1 ring-[#E8D9BC]">
              {surnameOf(account.name)}
            </span>
            <span className="hidden text-[12px] text-foreground/80 sm:block">{account.name}</span>
          </button>
        )}
      </div>
    </header>
  )
}
