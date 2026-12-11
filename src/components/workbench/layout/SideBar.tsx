import { useState, useEffect } from "react"
import { Link } from "react-router-dom"
import { cn } from "@/lib/utils"
import { TOOL_REGISTRY } from "@/config/toolRegistry"
import {
  LayoutGrid, Sparkles, Image as ImageIcon, Wand2, Library, FolderOpen,
  PanelLeftClose, PanelLeftOpen, BarChart3, Repeat2, Scissors, Box,
  Home, ImagePlus, KeyRound, SlidersHorizontal, Trees, MessageSquare, Rocket,
  UserSquare2, Video,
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

const NAV_GROUPS = [
  {
    title: "AI 聊天",
    items: [
      { key: "ai-chat", label: "AI 聊天", Icon: MessageSquare, toolKey: "ai-chat" },
    ],
  },
  {
    title: "一句话改图",
    items: [
      { key: "freeform-gen", label: "一句话改图", Icon: ImagePlus, toolKey: "freeform-gen" },
    ],
  },
  {
    title: "AI 图像",
    items: [
      { key: "product-shoot", label: "棚拍图生成", Icon: Sparkles, toolKey: "product-shoot" },
      { key: "outdoor-shoot", label: "外景图生成", Icon: Trees, toolKey: "outdoor-shoot" },
      { key: "face-swap", label: "AI 换脸", Icon: Repeat2, toolKey: "face-swap" },
      { key: "outfit-change", label: "AI 换装", Icon: Scissors, toolKey: "outfit-change" },
    ],
  },
  {
    title: "AI 视频",
    items: [
      { key: "prompt-generation", label: "提示词生成", Icon: Video, toolKey: "prompt-generation" },
      { key: "outfit-video", label: "服装展示视频", Icon: Video, toolKey: "outfit-video" },
      { key: "video-upscale", label: "视频放大", Icon: Video, toolKey: "video-upscale" },
    ],
  },
  {
    title: "小工具包",
    items: [
      { key: "face-upscale", label: "高清放大", Icon: ImageIcon, toolKey: "face-upscale" },
      { key: "color-swap", label: "一键换色", Icon: Wand2, toolKey: "color-swap" },
      { key: "person-three-view", label: "人物三视图", Icon: UserSquare2, toolKey: "person-three-view" },
      { key: "flat-to-3d", label: "平铺转3D", Icon: Box, toolKey: "flat-to-3d" },
      { key: "virtual-launch", label: "无实物上新", Icon: Rocket, toolKey: "virtual-launch" },
    ],
  },
  {
    title: "我的资源",
    items: [
      { key: "asset-library", label: "素材库", Icon: FolderOpen },
      { key: "history", label: "历史记录", Icon: Library },
      { key: "dashboard", label: "数据看板", Icon: BarChart3 },
    ],
  },
  {
    title: "平台",
    items: [
      { key: "api-settings", label: "API 设置", Icon: KeyRound },
    ],
  },
  {
    title: "设置",
    items: [
      { key: "platform-settings", label: "平台设置", Icon: SlidersHorizontal },
    ],
  },
]

export function SideBar({ activeKey, onSelect, mobileOpen, onCloseMobile, unreadByTool }: SideBarProps) {
  const toolMap = new Map(TOOL_REGISTRY.map((t) => [t.toolKey, t]))
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === "1" } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0") } catch { /* ignore */ }
  }, [collapsed])

  const widthClass = collapsed ? "lg:w-[72px]" : "lg:w-56"

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-foreground/30 backdrop-blur-sm lg:hidden" onClick={onCloseMobile} />
      )}
      <aside
        className={cn(
          "fixed left-0 top-16 z-50 flex h-[calc(100vh-4rem)] w-56 flex-col border-r border-border/60 bg-card py-4 transition-[width,transform] lg:sticky lg:top-16 lg:z-10 lg:translate-x-0",
          widthClass,
          mobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full",
        )}
      >
        {/* 折叠按钮：放在侧栏底部，展开时显示「收起菜单」文字，收起时显示展开图标 */}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className={cn(
            "mt-2 flex items-center justify-center gap-2 border-t border-border/60 px-3 py-3 text-xs text-muted-foreground transition-colors hover:text-primary",
            collapsed && "lg:px-0",
          )}
          title={collapsed ? "展开侧边栏" : "收起侧边栏"}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <>
              <PanelLeftClose className="h-4 w-4" />
              <span>收起菜单</span>
            </>
          )}
        </button>

        <nav className={cn("flex-1 space-y-6 overflow-y-auto px-2 py-2", collapsed && "lg:px-2")}>
          <div className="space-y-1">
            {!collapsed && (
              <div className="px-3 pb-1 text-xs font-normal tracking-wider text-muted-foreground/60 uppercase">
                导航
              </div>
            )}
            <Link
              to="/"
              onClick={() => onCloseMobile?.()}
              title={collapsed ? "回首页" : undefined}
              className={cn(
                "group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-base font-normal transition-all",
                "text-primary hover:bg-primary/[0.14] focus-visible:shadow-[var(--focus-ring)]",
                collapsed && "lg:justify-center lg:px-0",
              )}
            >
              <Home className="h-5 w-5 shrink-0 transition-transform group-hover:scale-105" strokeWidth={1.8} />
              {!collapsed && <span className="truncate font-medium">回首页</span>}
            </Link>
          </div>
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              {!collapsed && (
                <div className="px-3 pb-1 text-xs font-normal tracking-wider text-muted-foreground/60 uppercase">{group.title}</div>
              )}
              {group.items.map((item) => {
                const toolKey = "toolKey" in item ? (item as { toolKey?: string }).toolKey : undefined
                const tool = toolKey ? toolMap.get(toolKey) : null
                // 即将上线 / 暂时下线：仍可点进预告页；只有显式 disabled 才真正禁点
                const comingSoon = Boolean(tool && !tool.enabled && tool.comingSoon)
                const hardDisabled = Boolean((item as { disabled?: boolean }).disabled)
                const isActive = activeKey === item.key || (toolKey != null && activeKey === toolKey)
                const Icon = item.Icon
                const unreadN = toolKey ? Math.max(0, Number(unreadByTool?.[toolKey] || 0)) : 0
                const unreadLabel = unreadN > 99 ? "99+" : String(unreadN)
                return (
                  <button
                    key={item.key}
                    disabled={hardDisabled}
                    onClick={() => {
                      if (hardDisabled) return
                      if (item.key === "asset-library" || item.key === "my-assets") onSelect("asset-library")
                      else if (item.key === "history") onSelect("history")
                      else if (tool) onSelect(tool.toolKey)
                      else onSelect(item.key)
                      onCloseMobile?.()
                    }}
                    title={
                      collapsed
                        ? comingSoon
                          ? `${item.label}（${tool?.comingSoon || "即将上线"}）`
                          : unreadN > 0
                            ? `${item.label}（${unreadN} 个新完成）`
                            : item.label
                        : undefined
                    }
                    className={cn(
                      "group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-base font-normal transition-all",
                      collapsed && "lg:justify-center lg:px-0",
                      isActive
                        ? "bg-primary text-primary-foreground shadow-[0_4px_14px_hsl(var(--primary)/0.4)]"
                        : comingSoon
                          ? "text-foreground/55 hover:bg-muted/60 hover:text-foreground"
                          : "text-foreground/65 hover:bg-primary/[0.14] hover:text-foreground",
                      hardDisabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
                    )}
                  >
                    <span className="relative shrink-0">
                      <Icon className={cn("h-5 w-5 transition-transform group-hover:scale-105", isActive && "text-primary-foreground")} strokeWidth={1.8} />
                      {/* 收起侧栏时角标贴在图标右上 */}
                      {collapsed && unreadN > 0 && !comingSoon && (
                        <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold leading-none text-white shadow-sm ring-2 ring-card">
                          {unreadLabel}
                        </span>
                      )}
                      {collapsed && comingSoon && (
                        <span className={cn(
                          "absolute -right-1 -top-1 h-2 w-2 rounded-full",
                          isActive ? "bg-background" : "bg-primary",
                        )} />
                      )}
                    </span>
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && comingSoon && (
                      <span
                        className={cn(
                          "ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                          isActive
                            ? "bg-background/95 text-primary"
                            : "bg-primary/12 text-primary",
                        )}
                      >
                        {tool?.comingSoon || "即将上线"}
                      </span>
                    )}
                    {!collapsed && !comingSoon && unreadN > 0 && (
                      <span className={cn(
                        "ml-auto flex min-w-[42px] items-center justify-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-bold leading-none shadow-sm",
                        isActive
                          ? "bg-white text-emerald-700 ring-1 ring-white/70"
                          : "bg-emerald-500 text-white ring-1 ring-emerald-600/20",
                      )} title={`${unreadLabel} 个新完成任务`}>
                        <span className={cn(
                          "h-2.5 w-2.5 rounded-full shadow-[0_0_7px_rgb(16_185_129/0.75)]",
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
          <div className="border-t border-border px-3 py-3">
            <div className="flex items-center gap-2 rounded-lg bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
              <span>新工具持续接入中</span>
            </div>
          </div>
        )}
      </aside>
    </>
  )
}
