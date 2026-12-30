import { useCallback, useRef, useState } from "react"
import { Minimize2, ImageIcon, Loader2 } from "lucide-react"
import { WB_BTN_PRIMARY, WB_BTN_SECONDARY, WorkbenchDialog } from "./WorkbenchDialog"
import {
  ensureImageWithinApiLimits,
  formatBytes,
  inspectImageLimits,
  type ImageLimitInspect,
} from "@/lib/imageCompress"

export type OversizedImageItem = {
  file: File
  inspect: ImageLimitInspect
  /** 列表里的展示名 */
  label: string
}

type PendingGate = {
  items: OversizedImageItem[]
  /** 本批全部原始文件（含未超限的），按原顺序 */
  allFiles: File[]
  resolve: (files: File[] | null) => void
}

/**
 * 上传前拦截超限图：弹窗说明原因，一点「自动压缩」即可。
 * 用法：
 *   const gate = useImageLimitGate()
 *   const files = await gate.prepare(rawFiles)
 *   if (!files) return // 用户取消
 *   ...
 *   return (<>{gate.dialog}</>)
 */
export function useImageLimitGate() {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<OversizedImageItem[]>([])
  const [busy, setBusy] = useState(false)
  const pendingRef = useRef<PendingGate | null>(null)

  const closeWith = useCallback((result: File[] | null) => {
    const p = pendingRef.current
    pendingRef.current = null
    setOpen(false)
    setBusy(false)
    setItems([])
    p?.resolve(result)
  }, [])

  const prepare = useCallback(async (raw: File[]): Promise<File[] | null> => {
    const files = raw.filter((f) => f && (!f.type || f.type.startsWith("image/")))
    if (!files.length) return []

    const oversized: OversizedImageItem[] = []
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      try {
        const inspect = await inspectImageLimits(file)
        if (!inspect.ok) {
          oversized.push({
            file,
            inspect,
            label: file.name || `图片 ${i + 1}`,
          })
        }
      } catch {
        /* 检查失败不拦截 */
      }
    }

    if (!oversized.length) return files

    return await new Promise<File[] | null>((resolve) => {
      // 若已有弹窗在等，先取消上一次
      if (pendingRef.current) {
        pendingRef.current.resolve(null)
      }
      pendingRef.current = { items: oversized, allFiles: files, resolve }
      setItems(oversized)
      setOpen(true)
    })
  }, [])

  const onCancel = useCallback(() => {
    if (busy) return
    closeWith(null)
  }, [busy, closeWith])

  const onCompress = useCallback(async () => {
    const p = pendingRef.current
    if (!p || busy) return
    setBusy(true)
    try {
      const map = new Map<File, File>()
      for (const it of p.items) {
        const out = await ensureImageWithinApiLimits(it.file, {
          nameHint: it.file.name || "image.jpg",
          force: true,
        })
        map.set(it.file, out)
      }
      const next = p.allFiles.map((f) => map.get(f) || f)
      closeWith(next)
    } catch {
      setBusy(false)
      // 压缩失败：仍关掉并取消，避免塞超限原图
      closeWith(null)
    }
  }, [busy, closeWith])

  const dialog = (
    <WorkbenchDialog
      open={open}
      onClose={onCancel}
      title="图片超出接口限制"
      icon={<Minimize2 className="h-4 w-4" />}
      size="lg"
      footer={
        <>
          <button type="button" disabled={busy} onClick={onCancel} className={WB_BTN_SECONDARY}>
            取消上传
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onCompress()}
            className={WB_BTN_PRIMARY}
          >
            {busy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                压缩中…
              </>
            ) : (
              "自动压缩并继续"
            )}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          模型要求参考图：长边不超过 8192 像素、总像素不超过 3600 万、单张不超过约 20MB。
          下面这些图超了，点「自动压缩」即可——会等比缩到上限内最大的分辨率，再按需压体积，尽量保清晰。
        </p>

        <ul className="max-h-60 space-y-2 overflow-y-auto rounded-xl border border-[#F0EADF] bg-[#FAF8F3] p-2.5 dark:border-border dark:bg-background/50">
          {items.map((it, idx) => (
            <li
              key={`${it.label}-${idx}`}
              className="flex gap-3 rounded-xl border border-[#EEEAE0] bg-white px-3 py-2.5 dark:border-border dark:bg-card"
            >
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F5EBD8] text-[#B98A3E] dark:bg-background/60">
                <ImageIcon className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-foreground">{it.label}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {it.inspect.width > 0
                    ? `${it.inspect.width}×${it.inspect.height} · ${formatBytes(it.inspect.bytes)}`
                    : formatBytes(it.inspect.bytes)}
                </div>
                <ul className="mt-1 space-y-0.5">
                  {it.inspect.reasons.map((r) => (
                    <li key={r} className="text-[11px] leading-snug text-destructive/90">
                      · {r}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </WorkbenchDialog>
  )

  return { prepare, dialog, open }
}
