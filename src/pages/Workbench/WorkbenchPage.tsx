import { useEffect, useState } from "react"
import { TopBar } from "@/components/workbench/layout/TopBar"
import { SideBar } from "@/components/workbench/layout/SideBar"
import { ComfyStatusBar } from "@/components/workbench/layout/ComfyStatusBar"
import { FaceSwapTool } from "@/components/workbench/face-swap/FaceSwapTool"
import { OutfitChangeTool } from "@/components/workbench/outfit-change/OutfitChangeTool"
import { FreeformGenTool } from "@/components/workbench/freeform-gen/FreeformGenTool"
import { AssetView, HistoryView } from "@/components/workbench/library/AssetLibrary"
import { PlatformSettings } from "@/components/workbench/settings/PlatformSettings"
import { UsageRecords } from "@/components/workbench/usage/UsageRecords"
import { LockScreen, isLocked } from "@/components/workbench/lock/AccessLock"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import type { WorkbenchProps } from "./useWorkbench"

const HISTORY_KEY = "history"
const LIBRARY_KEY = "asset-library"
const USAGE_KEY = "usage"
const RH_KEY = "runninghub"
const PLATFORM_SETTINGS_KEY = "platform-settings"
/** 旧「API 设置」入口已下线，统一落到平台设置 */
const LEGACY_KEYS = new Set(["api-settings", RH_KEY])

export function WorkbenchPage(p: WorkbenchProps) {
  const [historyFilter, setHistoryFilter] = useState<string | null>(null)
  const [locked, setLocked] = useState<boolean>(isLocked())
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (typeof detail === "string") {
        setHistoryFilter(null)
        p.switchTool(LEGACY_KEYS.has(detail) ? PLATFORM_SETTINGS_KEY : detail)
      } else if (detail && typeof detail === "object") {
        const key = (detail as any).tool
        const filter = (detail as any).filter
        if (key === "history") setHistoryFilter(filter || null)
        else setHistoryFilter(null)
        if (key) p.switchTool(LEGACY_KEYS.has(key) ? PLATFORM_SETTINGS_KEY : key)
      }
    }
    window.addEventListener('switch-tool', handler)
    return () => window.removeEventListener('switch-tool', handler)
  }, [p])

  // 兼容书签/旧状态：RunningHub 与 API 设置入口都已下线，统一落到平台设置
  useEffect(() => {
    if (LEGACY_KEYS.has(p.activeToolKey)) p.switchTool(PLATFORM_SETTINGS_KEY)
  }, [p.activeToolKey, p])

  const { activeToolKey, handleReuseAssetParams, sidebarOpen, setSidebarOpen } = p

  const activeKey = LEGACY_KEYS.has(activeToolKey) ? PLATFORM_SETTINGS_KEY : activeToolKey
  const isHistory = activeKey === HISTORY_KEY
  const isLibrary = activeKey === LIBRARY_KEY
  const isUsage = activeKey === USAGE_KEY
  const isPlatformSettings = activeKey === PLATFORM_SETTINGS_KEY
  const showLocalComfyBar =
    p.runtimeMode === "local" &&
    !isPlatformSettings &&
    !isUsage &&
    !isHistory &&
    !isLibrary

  if (locked) {
    return <LockScreen onUnlock={() => setLocked(false)} />
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-secondary/30 to-background">
      <TopBar
        onToggleSidebar={() => setSidebarOpen(true)}
        runtimeMode={p.runtimeMode}
        onRuntimeModeChange={p.setRuntimeMode}
        localOnline={p.comfyOnline}
        cloudReady={p.cloudReady}
      />
      <AlertDialog
        open={Boolean(p.pathBlockAlert)}
        onOpenChange={(open) => {
          if (!open) p.dismissPathBlockAlert?.()
        }}
      >
        <AlertDialogContent className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-[var(--elev-raised)]">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-primary/70 to-transparent"
          />
          <AlertDialogHeader>
            <div className="mb-1 inline-flex w-fit items-center rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary shadow-sm">
              温馨提示
            </div>
            <AlertDialogTitle className="text-foreground">
              {p.pathBlockAlert?.title || "暂时无法生成"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm leading-relaxed text-muted-foreground">
              {p.pathBlockAlert?.description || "请换一种方式后再试。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              className="rounded-xl bg-primary text-primary-foreground shadow-md hover:bg-primary/90 focus-visible:shadow-[var(--focus-ring)]"
              onClick={() => p.dismissPathBlockAlert?.()}
            >
              知道了
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="flex">
        <SideBar
          activeKey={activeKey}
          onSelect={(key) => p.switchTool(LEGACY_KEYS.has(key) ? PLATFORM_SETTINGS_KEY : key)}
          mobileOpen={sidebarOpen}
          onCloseMobile={() => setSidebarOpen(false)}
          unreadByTool={p.unreadByTool}
        />
        <main className="flex-1 min-w-0 px-4 py-5 lg:px-6 lg:py-6" style={{ contain: "layout style" }}>
          <div className="w-full space-y-5">
            {showLocalComfyBar && (
              <div className="animate-in fade-in duration-300">
                <ComfyStatusBar
                  online={p.comfyOnline}
                  url={p.comfyUrl}
                  refreshing={p.refreshing}
                  onUrlChange={p.setComfyUrl}
                  onRefresh={p.refreshComfy}
                />
              </div>
            )}

            {isPlatformSettings && (
              <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
                <h1 className="mb-4 text-2xl font-bold text-foreground">
                  <span className="text-primary">平台</span> 设置
                </h1>
                <PlatformSettings />
              </div>
            )}

            {/* 自由创作保留挂载，切换功能页时不丢失提示词、参考图和生成状态 */}
            <div className={activeToolKey === "freeform-gen" ? "block" : "hidden"} aria-hidden={activeToolKey !== "freeform-gen"}>
              <FreeformGenTool p={p} />
            </div>

            {isHistory ? (
              <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
                <HistoryView initialToolFilter={historyFilter} onReuseParams={handleReuseAssetParams} onSwitchTool={(k) => p.switchTool(k)} />
              </div>
            ) : isLibrary ? (
              <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
                <AssetView />
              </div>
            ) : isUsage ? (
              <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
                <UsageRecords />
              </div>
            ) : isPlatformSettings ? null : activeToolKey === "face-swap" ? (
              <FaceSwapTool p={p} />
            ) : activeToolKey === "outfit-change" ? (
              <OutfitChangeTool p={p} />
            ) : activeToolKey === "freeform-gen" ? null : (
              <OutfitChangeTool p={p} />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
