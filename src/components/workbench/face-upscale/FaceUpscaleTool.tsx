import { useEffect, useCallback } from "react"
import { Coins, Info, Wand2 } from "lucide-react"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { FaceUpscaleForm } from "./FaceUpscaleForm"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { PARAM_PANEL_WIDTH_CLASS } from "@/components/workbench/common/layoutTheme"
import { cn } from "@/lib/utils"

interface Props {
  p: WorkbenchProps
  active?: boolean
}

type PendingWindow = Window & {
  __faceupscale_pending_files?: File[]
  __faceupscale_import_files?: File[]
  __faceupscale_pending_file?: File
  __faceupscale_import_file?: File
  __faceupscale_import_replace?: boolean
  __faceupscale_import_scalars?: unknown
}

/** 高清放大：左上传 + 开关，右结果；生成逻辑全部复用 p.handleGenerate */
export function FaceUpscaleTool({ p, active }: Props & { active: boolean }) {
  const importPendingFile = useCallback(() => {
    const w = window as PendingWindow
    const many = w.__faceupscale_pending_files || w.__faceupscale_import_files
    const one = w.__faceupscale_pending_file || w.__faceupscale_import_file
    const files = (Array.isArray(many) && many.length > 0)
      ? many.filter((f) => f instanceof File && f.size >= 32)
      : (one instanceof File && one.size >= 32 ? [one] : [])
    if (files.length === 0) return

    const replace = w.__faceupscale_import_replace !== false
    const current = p.multiSlots.images || []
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
      if (next.some((i) => i.file?.name === file.name && i.file?.size === file.size && i.file?.lastModified === file.lastModified)) {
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
    p.setMultiSlotItems("images", next)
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
    w.__faceupscale_pending_files = undefined
    w.__faceupscale_pending_file = undefined
    w.__faceupscale_import_files = undefined
    w.__faceupscale_import_file = undefined
    w.__faceupscale_import_replace = undefined
    w.__faceupscale_import_scalars = undefined
  }, [p])

  useEffect(() => {
    if (!active) return
    importPendingFile()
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

  // 界面只剩通用版，清理旧任务/缓存残留的丁真选择。
  useEffect(() => {
    if (!active) return
    if (String(p.scalars.personKey || "generic") !== "generic") p.setScalar("personKey", "generic")
    if (Number(p.scalars.redrawStrength ?? 0.34) !== 0.34) p.setScalar("redrawStrength", "0.34")
  }, [active, p, p.scalars.personKey, p.scalars.redrawStrength])

  const images = p.multiSlots.images || []
  const mode = (p.scalars.mode as "upscale-only" | "upscale+face") || "upscale-only"
  const runMode = p.effectiveRuntimeMode || p.runtimeMode
  const blockedByLocal = runMode === "local" && p.comfyOnline === false
  const canGenerate = images.length > 0 && !blockedByLocal && p.canGenerate
  const priceText = p.priceText || ""
  const isFree = /不扣费|免费|本机/.test(priceText) || runMode === "local"

  return (
    <div className="flex items-stretch gap-5">
      {/* 左：上传 + 开关 + 固定底部生成条；宽度与换衣/换脸共用同一全局常量 */}
      <div className={cn(PARAM_PANEL_WIDTH_CLASS, "shrink-0")}>
        <StickyParamsPanel
          bodyClassName="px-4 py-4"
          footerClassName="px-4 py-3"
          footer={
            <div className="flex items-center gap-2 rounded-xl border border-border/60 bg-white px-3 py-2 shadow-sm">
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground" title="本机生成不扣费；云端生成按渠道实际扣费">
                免费消耗 <span className="tabular-nums text-foreground/80">{isFree ? 0 : "—"}</span> <Info className="h-3 w-3" />
              </span>
              <span className="ml-auto rounded-lg border border-[#E6E2D7] bg-card px-2.5 py-1 text-[12px] font-medium tabular-nums text-foreground">
                {images.length || 1}张
              </span>
              <button
                type="button"
                disabled={!canGenerate}
                onClick={() => p.handleGenerate?.()}
                title={priceText ? `本次：${priceText}` : "开始生成"}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#B98A3E] px-3 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {p.isGenerating ? "生成中" : "开始生成"}
                <span className="flex items-center gap-0.5 rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-medium tabular-nums">
                  {isFree ? "0" : "0.4"} <Coins className="h-3 w-3" />
                </span>
              </button>
            </div>
          }
        >
          <FaceUpscaleForm
            images={images}
            onImagesChange={(items) => p.setMultiSlotItems("images", items)}
            mode={mode}
            onModeChange={(m) => p.setScalar("mode", m)}
          />
        </StickyParamsPanel>
      </div>

      {/* 右：结果区，空态按参考图为一行浅灰文字 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-hidden rounded-2xl bg-[#F6F5F2] shadow-[0_4px_20px_rgba(20,20,20,0.05)]">
          <ResultPanel p={p} plainEmpty emptyTitle="暂无智能修图记录" />
        </div>
      </div>
    </div>
  )
}
