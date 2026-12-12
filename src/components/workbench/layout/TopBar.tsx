import { Menu } from "lucide-react"
import { Button } from "@/components/ui/button"
import brandLogo from "@/assets/brand-logo.png"
import { useAccount } from "@/hooks/useAccount"
import { surnameOf } from "@/lib/account"

interface TopBarProps {
  onToggleSidebar?: () => void
}

/** 顶栏右上角账号入口：圆形头像取昵称首字（姓），点击进账号管理 */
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
    </header>
  )
}
