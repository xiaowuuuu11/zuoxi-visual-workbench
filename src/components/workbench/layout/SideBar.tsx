import { useState, useEffect } from "react"
import { Link } from "react-router-dom"
import { cn } from "@/lib/utils"
import { CREATIVE_BOARDS } from "@/config/creativeBoards"
import {
  LayoutGrid, Library, FolderOpen, ReceiptText,
  PanelLeftClose, PanelLeftOpen, Home, SlidersHorizontal,
} from "lucide-react"

const COLLAPSE_KEY = "workbench_sidebar_collapsed"

interface SideBarProps {
  activeKey: string
  onSelect: (key: string) => void
  mobileOpen?: boolean
  onCloseMobile?: () => void
  /** 各工具「完成未查看」数量，显示在菜单角标 */
  unreadByTool?: Record<string, number>
}

/**
 * 侧栏只暴露三大创作板块 + 必要的基础入口（素材库/历史/设置）。
 * 其余工具能力仍保留在代码与路由里，但不再出现在导航中。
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
    title: "我的资源",
    items: [
      { key: "asset-library", label: "素材库", Icon: FolderOpen },
      { key: "history", label: "历史记录", Icon: Library },
      { key: "usage", label: "消耗记录", Icon: ReceiptText },
    ],
  },
  {
    title: "设置",
    items: [
      // API 全部内置，不再暴露密钥配置入口
      { key: "platform-settings", label: "平台设置", Icon: SlidersHorizontal },
    ],
  },
]

export function SideBar({ activeKey, onSelect, mobileOpen, onCloseMobile, unreadByTool }: SideBarProps) {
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
        {/* 折叠按钮 */}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className={cn(
            "mt-1 flex items-center justify-center gap-1.5 border-t border-border/60 px-3 py-2 text-[12px] text-muted-foreground transition-colors hover:text-foreground",
            collapsed && "lg:px-0",
          )}
          title={collapsed ? "展开侧边栏" : "收起侧边栏"}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" />
          ) : (
            <>
              <PanelLeftClose className="h-3.5 w-3.5" />
              <span>收起菜单</span>
            </>
          )}
        </button>

        <nav className={cn("flex-1 space-y-5 overflow-y-auto px-2 py-1.5", collapsed && "lg:px-2")}>
          <div className="space-y-1">
            <Link
              to="/"
              onClick={() => onCloseMobile?.()}
              title={collapsed ? "回首页" : undefined}
              className={cn(
                "group flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-left text-[13px] font-normal transition-colors",
                "text-foreground/70 hover:bg-muted/60 hover:text-foreground focus-visible:shadow-[var(--focus-ring)]",
                collapsed && "lg:justify-center lg:px-0",
              )}
            >
              <Home className="h-4 w-4 shrink-0" strokeWidth={1.7} />
              {!collapsed && <span className="truncate">回首页</span>}
            </Link>
          </div>

          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              {!collapsed && (
                <div className="px-2.5 pb-1 pt-1 text-[11px] font-medium leading-4 text-muted-foreground/55">{group.title}</div>
              )}
              {group.items.map((item) => {
                const toolKey = "toolKey" in item ? (item as { toolKey?: string }).toolKey : undefined
                const isActive = activeKey === item.key || (toolKey != null && activeKey === toolKey)
                const Icon = item.Icon
                const unreadN = toolKey ? Math.max(0, Number(unreadByTool?.[toolKey] || 0)) : 0
                const unreadLabel = unreadN > 99 ? "99+" : String(unreadN)
                return (
                  <button
                    key={item.key}
                    onClick={() => {
                      onSelect(item.key)
                      onCloseMobile?.()
                    }}
                    title={collapsed ? (unreadN > 0 ? `${item.label}（${unreadN} 个新完成）` : item.label) : undefined}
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
                      {collapsed && unreadN > 0 && (
                        <span className="absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-bold leading-none text-white shadow-sm ring-2 ring-card">
                          {unreadLabel}
                        </span>
                      )}
                    </span>
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && unreadN > 0 && (
                      <span className={cn(
                        "ml-auto flex min-w-[18px] items-center justify-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none shadow-sm",
                        isActive
                          ? "bg-white text-emerald-700 ring-1 ring-emerald-600/20"
                          : "bg-emerald-500 text-white ring-1 ring-emerald-600/20",
                      )} title={`${unreadLabel} 个新完成任务`}>
                        <span className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          isActive ? "bg-emerald-500" : "bg-white",
                        )} aria-hidden />
                        <span>{unreadLabel}</span>
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        {!collapsed && (
          <div className="border-t border-border/60 px-4 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
              <LayoutGrid className="h-3 w-3 shrink-0" />
              <span>左西电商视觉工作台</span>
            </div>
          </div>
        )}
      </aside>
    </>
  )
}
