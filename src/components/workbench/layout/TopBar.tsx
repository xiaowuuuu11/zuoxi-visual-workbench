import { useEffect, useState } from "react"
import { Download, Menu, Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ImageSaveSettings } from "@/components/workbench/common/ImageSaveSettings"
import { WorkbenchDialog } from "@/components/workbench/common/WorkbenchDialog"
import brandLogoNew from "@/assets/brand-logo-new.png"
import { cn } from "@/lib/utils"
import { isDarkBg, readAppearanceState, setAppearance } from "@/lib/appearance"
import { useAccount } from "@/hooks/useAccount"
import { surnameOf } from "@/lib/account"
import { loadRhAccountStore, maskKey } from "@/lib/rhAccount"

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

/** 顶栏右上角：深浅色开关 + RunningHub 账号状态 + 本机账号入口 */
export function TopBar({ onToggleSidebar }: TopBarProps) {
  const { account } = useAccount()
  const [saveOpen, setSaveOpen] = useState(false)
  const [rhStore, setRhStore] = useState(() => loadRhAccountStore())

  useEffect(() => {
    const sync = () => setRhStore(loadRhAccountStore())
    window.addEventListener("zuoxi-rh-account-updated", sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener("zuoxi-rh-account-updated", sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const rhKey = rhStore.keys.find((k) => k.key === rhStore.activeKey) || rhStore.keys[0] || null
  const rhStatus = rhStore.lastStatus?.key === rhKey?.key ? rhStore.lastStatus : null
  const fmt = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : Number(n).toLocaleString("zh-CN", { maximumFractionDigits: 2 }))

  const openAccount = () => {
    window.dispatchEvent(new CustomEvent("switch-tool", { detail: "account" }))
  }

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between bg-card/90 px-4 backdrop-blur-md lg:px-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onToggleSidebar}>
          <Menu className="h-5 w-5" />
        </Button>
        <img
          src={brandLogoNew}
          alt="左西视觉工作台"
          className="h-10 w-auto object-contain dark:invert"
          draggable={false}
        />
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setSaveOpen(true)}
          title="下载与保存设置"
          className="flex h-8 items-center gap-1.5 rounded-full border border-[#E8E5DC] bg-white px-2.5 text-[12px] text-foreground/80 transition-colors hover:border-[#E8D9BC] hover:bg-[#FDFAF4]"
        >
          <Download className="h-3.5 w-3.5 text-[#B98A3E]" />
          <span className="hidden sm:block">保存设置</span>
        </button>
        <ThemeToggle />
        <button
          type="button"
          onClick={openAccount}
          title={rhKey
            ? `RunningHub 账号 ${maskKey(rhKey.key)} · RH 币 ${fmt(rhStatus?.remainCoins)} · 钱包 ${fmt(rhStatus?.remainMoney)} ${rhStatus?.currency || "CNY"} · 积分 ${fmt(rhStatus?.remainPoint)}（点击管理）`
            : "未绑定 RunningHub 账号（点击绑定）"}
          className="flex h-8 items-center gap-1.5 rounded-full border border-[#E8E5DC] bg-white px-2.5 text-[12px] text-foreground/80 transition-colors hover:border-[#E8D9BC] hover:bg-[#FDFAF4]"
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", rhKey ? "bg-emerald-500" : "bg-[#C4C9D2]")} />
          <span className="hidden sm:block">
            {rhKey ? `${fmt(rhStatus?.remainCoins)} RH币` : "未绑定 RH"}
          </span>
        </button>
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

      <WorkbenchDialog
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="下载与保存"
        icon={<Download className="h-4 w-4" />}
        size="md"
      >
        <div className="space-y-2.5">
          <ImageSaveSettings compact />
          <p className="text-[10.5px] leading-relaxed text-muted-foreground">
            点击任意下载按钮时会先弹窗选择 JPG / PNG；保存位置（询问位置 / 直接下载）统一按这里的设置生效，「询问位置」会弹出系统「另存为」窗口。
          </p>
        </div>
      </WorkbenchDialog>
    </header>
  )
}
