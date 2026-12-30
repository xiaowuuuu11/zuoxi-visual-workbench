import { useState, useEffect } from "react"
import { cn } from "@/lib/utils"
import { CREATIVE_BOARDS } from "@/config/creativeBoards"
import { RETOUCH_BOARDS } from "@/config/retouchBoards"
import { UpdateVersionChip } from "@/components/workbench/common/AppUpdater"
import {
  LayoutGrid, Library, ReceiptText,
  KeyRound, PanelLeftClose, PanelLeftOpen, UserRound,
} from "lucide-react"

const COLLAPSE_KEY = "workbench_sidebar_collapsed"

interface SideBarProps {
  activeKey: string
  onSelect: (key: string) => void
  mobileOpen?: boolean
  onCloseMobile?: () => void
}

/**
 * 侧栏暴露创作板块 + 修图板块 + 必要的基础入口（历史/消耗/账号）。
 * 其余工具能力仍保留在代码与路由里，但不再出现在导航中。
 * 平台外观设置已隐藏，深浅色改用顶栏开关。
 */
const NAV_GROUPS = [
  {
    title: "创作板块",
    items: CREATIVE_BOARDS.map((b) => ({
      key: b.toolKey,
      label: b.name,
      Icon: b.icon,
      toolKey: b.toolKey,
    })),
  },
  {
    title: "修图板块",
    items: RETOUCH_BOARDS.map((b) => ({
      key: b.key,
      label: b.name,
      Icon: b.icon,
      toolKey: b.key,
    })),
  },
  {
    title: "我的资源",
    items: [
      { key: "history", label: "历史记录", Icon: Library },
      { key: "usage", label: "消耗记录", Icon: ReceiptText },
    ],
  },
  {
    title: "设置",
    items: [
      // 外观改用顶栏开关，平台设置入口已隐藏；RunningHub 密钥在 API 设置里自行填写
      { key: "api-settings", label: "API 设置", Icon: KeyRound },
      { key: "account", label: "账号管理", Icon: UserRound },
    ],
  },
]

export function SideBar({ activeKey, onSelect, mobileOpen, onCloseMobile }: SideBarProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === "1" } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0") } catch { /* ignore */ }
  }, [collapsed])

  const widthClass = collapsed ? "lg:w-[72px]" : "lg:w-[208px]"

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-foreground/30 backdrop-blur-sm lg:hidden" onClick={onCloseMobile} />
      )}
      <aside
        className={cn(
          "fixed left-0 top-16 z-50 flex h-[calc(100vh-4rem)] w-[208px] flex-col border-r border-border/60 bg-card py-3 transition-[width,transform] lg:sticky lg:top-16 lg:z-10 lg:translate-x-0",
          widthClass,
          mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full",
        )}
      >
        {/* 折叠按钮：参照格调大师，只留一个图标，不写文字 */}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className={cn(
            "mx-2 mb-1 flex h-8 items-center rounded-lg px-2.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground",
            collapsed ? "lg:justify-center lg:px-0" : "justify-end",
          )}
          title={collapsed ? "展开侧边栏" : "收起侧边栏"}
          aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>

        <nav className={cn("flex-1 space-y-5 overflow-y-auto px-2 py-1.5", collapsed && "lg:px-2")}>
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              {!collapsed && (
                <div className="px-2.5 pb-1 pt-1 text-[11px] font-medium leading-4 text-muted-foreground/55">{group.title}</div>
              )}
              {group.items.map((item) => {
                const toolKey = "toolKey" in item ? (item as { toolKey?: string }).toolKey : undefined
                const isActive = activeKey === item.key || (toolKey != null && activeKey === toolKey)
                const Icon = item.Icon
                return (
                  <button
                    key={item.key}
                    onClick={() => {
                      onSelect(item.key)
                      onCloseMobile?.()
                    }}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      "group relative flex w-full items-center gap-2 rounded-lg border border-transparent px-2.5 py-[7px] text-left text-[13px] font-normal transition-colors",
                      collapsed && "lg:justify-center lg:px-0",
                      isActive
                        ? "border-[#E7DCC4] bg-[#F8F2E5] font-medium text-[#6B5427]"
                        : "text-foreground/70 hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <span className="relative shrink-0">
                      <Icon
                        className={cn("h-4 w-4", isActive ? "text-[#B98A3E]" : "text-foreground/60")}
                        strokeWidth={1.7}
                      />
                    </span>
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        {!collapsed && (
          <div className="border-t border-border/60 px-4 py-2.5">
            <div className="flex items-center justify-between gap-1.5 text-[11px] text-muted-foreground/70">
              <div className="flex min-w-0 items-center gap-1.5">
                <LayoutGrid className="h-3 w-3 shrink-0" />
                <span className="truncate">左西视觉工作台</span>
              </div>
              <UpdateVersionChip />
            </div>
          </div>
        )}
      </aside>
    </>
  )
}
