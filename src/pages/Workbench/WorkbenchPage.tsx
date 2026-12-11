import { useMemo, useEffect, useState } from "react"
import { TopBar } from "@/components/workbench/layout/TopBar"
import { SideBar } from "@/components/workbench/layout/SideBar"
import { ComfyStatusBar } from "@/components/workbench/layout/ComfyStatusBar"
import { ProductShootTool } from "@/components/workbench/product-shoot/ProductShootTool"
import { FaceUpscaleTool } from "@/components/workbench/face-upscale/FaceUpscaleTool"
import { FaceSwapTool } from "@/components/workbench/face-swap/FaceSwapTool"
import { OutfitChangeTool } from "@/components/workbench/outfit-change/OutfitChangeTool"
import { ColorSwapTool } from "@/components/workbench/color-swap/ColorSwapTool"
import { PersonThreeViewTool } from "@/components/workbench/person-three-view/PersonThreeViewTool"
import { OutdoorShootTool } from "@/components/workbench/outdoor-shoot/OutdoorShootTool"
import { FreeformGenTool } from "@/components/workbench/freeform-gen/FreeformGenTool"
import { AiChatTool } from "@/components/workbench/ai-chat/AiChatTool"
import { AssetView, HistoryView } from "@/components/workbench/library/AssetLibrary"
import { ApiSettings } from "@/components/workbench/settings/ApiSettings"
import { PlatformSettings } from "@/components/workbench/settings/PlatformSettings"
import { Dashboard } from "@/components/workbench/dashboard/Dashboard"
import { BackgroundGenTool } from "@/components/workbench/background/BackgroundGenTool"
import { FlatTo3dTool } from "@/components/workbench/flat-to-3d/FlatTo3dTool"
import { LockScreen, isLocked } from "@/components/workbench/lock/AccessLock"
import { Lock, Rocket, Sparkles } from "lucide-react"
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
import { useVideoTasks } from "./useVideoTasks"
import { OutfitVideoTool, PromptGenerationTool, VideoUpscaleTool } from "@/components/workbench/video/VideoTools"

const HISTORY_KEY = "history"
const LIBRARY_KEY = "asset-library"
const API_KEY = "api-settings"
const RH_KEY = "runninghub"
const PLATFORM_SETTINGS_KEY = "platform-settings"

export function WorkbenchPage(p: WorkbenchProps) {
  const videoTasks = useVideoTasks(p)
  const [historyFilter, setHistoryFilter] = useState<string | null>(null)
  const [locked, setLocked] = useState<boolean>(isLocked())
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (typeof detail === "string") {
        setHistoryFilter(null)
        // 旧 RunningHub 独立入口 → 并入 API 设置
        p.switchTool(detail === RH_KEY ? API_KEY : detail)
      } else if (detail && typeof detail === "object") {
        const key = (detail as any).tool
        const filter = (detail as any).filter
        if (key === "history") setHistoryFilter(filter || null)
        else setHistoryFilter(null)
        if (key) p.switchTool(key === RH_KEY ? API_KEY : key)
      }
    }
    window.addEventListener('switch-tool', handler)
    return () => window.removeEventListener('switch-tool', handler)
  }, [p])

  // 兼容书签/旧状态：侧栏已去掉 RunningHub，落到 API 设置
  useEffect(() => {
    if (p.activeToolKey === RH_KEY) p.switchTool(API_KEY)
  }, [p.activeToolKey, p])

  const { tool, activeToolKey, handleReuseAssetParams, sidebarOpen, setSidebarOpen } = p
  void historyFilter

  const activeKey = activeToolKey === RH_KEY ? API_KEY : activeToolKey
  const isHistory = activeKey === HISTORY_KEY
  const isLibrary = activeKey === LIBRARY_KEY
  const isDashboard = activeKey === "dashboard"
  const isApi = activeKey === API_KEY
  const isPlatformSettings = activeKey === PLATFORM_SETTINGS_KEY
  const showLocalComfyBar =
    p.runtimeMode === "local" &&
    !isApi &&
    !isPlatformSettings &&
    !isHistory &&
    !isLibrary &&
    !isDashboard

  const currentTool = useMemo(() => tool, [tool])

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
          onSelect={(key) => p.switchTool(key === RH_KEY ? API_KEY : key)}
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

            {isApi && (
              <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
                <h1 className="mb-4 text-2xl font-bold text-foreground">
                  <span className="text-primary">API</span> 设置
                </h1>
                <ApiSettings initialSelectRh />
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

            {/* AI 聊天常驻挂载：切走工具不卸载，避免会话丢失 */}
            <div className={activeToolKey === "ai-chat" ? "block" : "hidden"} aria-hidden={activeToolKey !== "ai-chat"}>
              <AiChatTool p={p} active={activeToolKey === "ai-chat"} />
            </div>
            {/* 一句话改图保留挂载，切换功能页时不丢失提示词、参考图和生成状态 */}
            <div className={activeToolKey === "freeform-gen" ? "block" : "hidden"} aria-hidden={activeToolKey !== "freeform-gen"}>
              <FreeformGenTool p={p} />
            </div>
            {activeToolKey === "ai-chat" ? null : isHistory ? (

              <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
                <HistoryView initialToolFilter={historyFilter} onReuseParams={handleReuseAssetParams} onSwitchTool={(k) => p.switchTool(k)} />
              </div>
            ) : isLibrary ? (
              <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md">
                <AssetView />
              </div>
            ) : isDashboard ? (
              <Dashboard />
            ) : isApi || isPlatformSettings ? null : activeToolKey === "face-upscale" ? (
              <FaceUpscaleTool p={p} active={activeToolKey === "face-upscale"} />
            ) : activeToolKey === "face-swap" ? (
              <FaceSwapTool p={p} />
            ) : activeToolKey === "outfit-change" ? (
              <OutfitChangeTool p={p} />
            ) : activeToolKey === "color-swap" ? (
              <ColorSwapTool p={p} />
            ) : activeToolKey === "person-three-view" ? (
              <PersonThreeViewTool p={p} />
            ) : activeToolKey === "flat-to-3d" ? (
              <FlatTo3dTool p={p} />
            ) : activeToolKey === "outdoor-shoot" ? (
              <OutdoorShootTool p={p} />
            ) : activeToolKey === "prompt-generation" ? (
              <PromptGenerationTool tasks={videoTasks} p={p} />
            ) : activeToolKey === "outfit-video" ? (
              <OutfitVideoTool tasks={videoTasks} />
            ) : activeToolKey === "video-upscale" ? (
              <VideoUpscaleTool tasks={videoTasks} />
            ) : activeToolKey === "freeform-gen" ? null : activeToolKey === "ai-background" ? (
              <BackgroundGenTool p={p} />
            ) : currentTool.enabled ? (
              <ProductShootTool p={p} />
            ) : (
              <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-card shadow-[var(--elev-raised)]">
                <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_18%_12%,hsl(var(--primary)/0.18),transparent_42%),radial-gradient(circle_at_88%_0%,hsl(var(--primary)/0.10),transparent_34%)]" />
                <div className="relative flex min-h-[480px] flex-col items-center justify-center gap-5 px-6 py-12 text-center sm:px-10">
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-[0_10px_28px_hsl(var(--primary)/0.28)]">
                    {activeToolKey === "virtual-launch" ? (
                      <Rocket className="h-7 w-7" />
                    ) : currentTool.comingSoon === "暂时下线" ? (
                      <Lock className="h-7 w-7" />
                    ) : (
                      <Sparkles className="h-7 w-7" />
                    )}
                  </div>
                  <div className="space-y-2">
                    <div className="inline-flex items-center rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                      {currentTool.comingSoon || "即将上线"}
                    </div>
                    <h3 className="text-2xl font-bold tracking-tight text-foreground">
                      {currentTool.name}
                    </h3>
                    <p className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">
                      {currentTool.description || "新能力正在接入中，上线后可在侧栏直接使用。"}
                    </p>
                  </div>

                  {activeToolKey === "virtual-launch" ? (
                    <div className="grid w-full max-w-xl grid-cols-1 gap-3 sm:grid-cols-3">
                      {[
                        { t: "无样可出图", d: "款式图 / 参考图就能做上新主图" },
                        { t: "多场景", d: "棚拍、外景、种草风一键切换" },
                        { t: "快速试款", d: "先看成片再决定是否打样" },
                      ].map((x) => (
                        <div
                          key={x.t}
                          className="rounded-2xl border border-border/70 bg-background/80 px-3 py-3 text-left shadow-sm"
                        >
                          <div className="text-sm font-semibold text-foreground">{x.t}</div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{x.d}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <p className="max-w-sm text-xs text-muted-foreground">
                    {currentTool.comingSoon === "暂时下线"
                      ? "该能力暂时下线维护，恢复后可继续使用。"
                      : "功能打磨中，上线后这里会直接开放完整操作台。"}
                  </p>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
