import { useEffect, useCallback, useRef } from "react"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { FaceUpscaleForm } from "./FaceUpscaleForm"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"

interface Props {
  p: WorkbenchProps
  active?: boolean
}

export function FaceUpscaleTool({ p, active }: Props & { active: boolean }) {
  const importPendingFile = useCallback(() => {
    // 批量送图：优先 files 数组；兼容旧的单 file
    // 只要 window 上还有待导入文件就吃，不强依赖 session 标记（避免竞态被提前清掉）
    const many = (
      (window as any).__faceupscale_pending_files ||
      (window as any).__faceupscale_import_files
    ) as File[] | undefined
    const one = (
      (window as any).__faceupscale_pending_file ||
      (window as any).__faceupscale_import_file
    ) as File | undefined
    const files = (Array.isArray(many) && many.length > 0)
      ? many.filter((f) => f instanceof File && f.size >= 32)
      : (one instanceof File && one.size >= 32 ? [one] : [])
    // 没有待导入文件时绝不清空当前槽（防止二次事件把刚写入的图冲掉）
    if (files.length === 0) return

    // 送至高清 = 整批覆盖，不要和旧图混在一起，也不要只追加第 1 张
    const replace = (window as any).__faceupscale_import_replace !== false
    const current = p.multiSlots.images || []
    // 覆盖前回收旧预览
    if (replace) {
      try {
        for (const it of current) {
          if (it?.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(it.previewUrl)
        }
      } catch { /* ignore */ }
    }
    const base = replace ? [] : [...current]
    const next = [...base]
    for (const file of files) {
      if (next.some((i: any) => i.file?.name === file.name && i.file?.size === file.size && i.file?.lastModified === file.lastModified)) {
        continue
      }
      next.push({
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${next.length}`,
        previewUrl: URL.createObjectURL(file),
        file,
        status: "done" as const,
      })
    }
    if (next.length === 0) return
    // 先写入槽位，成功后再清 pending（避免另一路 import 读到空）
    p.setMultiSlotItems("images", next)
    // 旧传送入口也统一落到仅高清，脸部修复由用户进入页面后主动选择。
    try {
      p.setScalar("mode", "upscale-only")
      p.setScalar("personKey", "generic")
      p.setScalar("redrawStrength", "0.34")
    } catch { /* ignore */ }
    try {
      sessionStorage.removeItem("faceupscale_import")
      sessionStorage.removeItem("faceupscale_import_count")
      sessionStorage.removeItem("faceupscale_import_scalars")
    } catch { /* ignore */ }
    ;(window as any).__faceupscale_pending_files = undefined
    ;(window as any).__faceupscale_pending_file = undefined
    ;(window as any).__faceupscale_import_files = undefined
    ;(window as any).__faceupscale_import_file = undefined
    ;(window as any).__faceupscale_import_replace = undefined
    ;(window as any).__faceupscale_import_scalars = undefined
  }, [p])

  useEffect(() => {
    if (!active) return
    importPendingFile()
    // 切页后组件刚挂载：再补几次，覆盖 switch/bank 竞态
    const t0 = window.setTimeout(() => importPendingFile(), 0)
    const t1 = window.setTimeout(() => importPendingFile(), 60)
    const t2 = window.setTimeout(() => importPendingFile(), 180)
    return () => {
      window.clearTimeout(t0)
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
  }, [active, importPendingFile])

  useEffect(() => {
    window.addEventListener("faceupscale_import", importPendingFile)
    window.addEventListener("faceupscale_import_request", importPendingFile)
    return () => {
      window.removeEventListener("faceupscale_import", importPendingFile)
      window.removeEventListener("faceupscale_import_request", importPendingFile)
    }
  }, [importPendingFile])

  const lastPersonKeyRef = useRef(String(p.scalars.personKey || "generic"))
  useEffect(() => {
    const person = String(p.scalars.personKey || "generic")
    if (person === lastPersonKeyRef.current) return
    lastPersonKeyRef.current = person
    if (person === "dingzhen") p.setScalar("redrawStrength", "0.5")
    else if (person === "student") p.setScalar("redrawStrength", "0.34")
    else p.setScalar("redrawStrength", "0.34")
  }, [p, p.scalars.personKey])

  // 当前界面只开放通用版，清理旧任务/旧缓存残留的丁真选择。
  useEffect(() => {
    if (!active || String(p.scalars.mode || "upscale-only") !== "upscale+face") return
    if (String(p.scalars.personKey || "generic") !== "generic") p.setScalar("personKey", "generic")
  }, [active, p, p.scalars.mode, p.scalars.personKey])

  const goToHistory = () => window.dispatchEvent(new CustomEvent('switch-tool', { detail: { tool: 'history', filter: 'face-upscale' } }))

  // 最近任务按模式隔离（参照外景 free/fixed）：仅高清 / 高清+脸部修复 互不串台；
  // 无标记旧任务归到仅高清
  const upscaleMode = String(p.scalars.mode || "upscale-only") === "upscale+face" ? "upscale+face" : "upscale-only"
  const upscaleRecentMatch = useCallback(
    (item: {
      scalars?: Record<string, string | boolean>
      paramsSnapshot?: { scalars?: Record<string, string | boolean> } | null
    }) => {
      const s = item.scalars || item.paramsSnapshot?.scalars || {}
      const taskMode = String(s.mode || "") === "upscale+face" ? "upscale+face" : "upscale-only"
      return taskMode === upscaleMode
    },
    [upscaleMode],
  )
  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="face-upscale"
          filterMatch={upscaleRecentMatch}
          allowMultiRunning={(p.effectiveRuntimeMode || p.runtimeMode) === "cloud"}
          runningTaskIds={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? (p.cloudRunningTaskIds || [])
              : undefined
          }
          runningTaskId={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? null
              : undefined
          }
          onDeleteTask={(id) => p.deleteHistoryItem?.(id)}
          onViewAll={goToHistory}
        />
      </div>
      {/* 表单：参数可滚，生成固定底部 */}
      <div className="min-w-0 flex-1">
        <StickyParamsPanel
          header={<ToolParamsHeader toolKey="face-upscale" title="高清放大" className="mb-0" />}
          footer={
            <GenerateBar
              p={p}
              compact
              label={
                (p.multiSlots.images || []).length > 0
                  ? `立即处理（${(p.multiSlots.images || []).length} 张）`
                  : "立即处理"
              }
              disabled={(p.multiSlots.images || []).length === 0}
            />
          }
        >
          <FaceUpscaleForm
            images={p.multiSlots.images || []}
            onImagesChange={(items) => p.setMultiSlotItems("images", items)}
            mode={(p.scalars.mode as any) || "upscale-only"}
            onModeChange={(m) => p.setScalar("mode", m)}
            personKey={(p.scalars.personKey as string) || "generic"}
            onPersonChange={(k) => p.setScalar("personKey", k)}
            redrawStrength={Number(p.scalars.redrawStrength ?? 0.34)}
            onRedrawStrengthChange={(v) => p.setScalar("redrawStrength", String(v))}
            onGenerate={p.handleGenerate}
            generating={p.isGenerating}
            allowQueueWhileGenerating={true}
          />
        </StickyParamsPanel>
      </div>

      {/* 右：结果 */}
      <div className="flex min-h-0 min-w-0 flex-[2] flex-col">
        <div className="min-h-0 flex-1 overflow-hidden rounded-2xl bg-card p-5 shadow-[0_4px_20px_rgba(20,20,20,0.05)]">
          <ResultPanel p={p} />
        </div>
      </div>
    </div>
  )
}
