import { useState } from "react"
import { Check, Images, X } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { AssetPickerDialog, DropUploadBox } from "@/components/workbench/common/DropUploadBox"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"

export function FlatTo3dTool({ p }: { p: WorkbenchProps }) {
  const { slots, scalars, setScalar, handleSlotChange } = p
  const [picker, setPicker] = useState<"reference" | null>(null)
  const [officialGalleryOpen, setOfficialGalleryOpen] = useState(false)
  const getSlot = (key: string) => slots[key] as { previewUrl?: string | null } | undefined
  const flat = getSlot("flatImage")
  const reference = getSlot("referenceImage")
  const goToHistory = () => window.dispatchEvent(new CustomEvent("switch-tool", { detail: { tool: "history", filter: "flat-to-3d" } }))

  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks p={p} filterToolKey="flat-to-3d" onDeleteTask={(id) => p.deleteHistoryItem?.(id)} onViewAll={goToHistory} />
      </div>
      <div className="min-w-0 flex-1">
        <StickyParamsPanel
          header={<ToolParamsHeader toolKey="flat-to-3d" title="平铺转3D" className="mb-0" />}
          footer={<GenerateBar p={p} compact label="立即生成" disabled={!flat?.previewUrl || !reference?.previewUrl} />}
        >
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-base font-semibold text-foreground"><span className="text-destructive">*</span> 平铺图</Label>
                <DropUploadBox label="上传平铺图" hint="支持 JPG、PNG、WEBP" value={flat?.previewUrl ?? null} onChange={(f) => handleSlotChange("flatImage", f)} />
              </div>
              <div className="space-y-2">
                <Label className="text-base font-semibold text-foreground"><span className="text-destructive">*</span> 参考图</Label>
                <DropUploadBox label="上传参考图" value={reference?.previewUrl ?? null} onChange={(f) => handleSlotChange("referenceImage", f)} onPickLibrary={() => setPicker("reference")} libraryLabel="从历史记录导入" />
                <button
                  type="button"
                  onClick={() => setOfficialGalleryOpen(true)}
                  className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 px-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                >
                  <Images className="h-3.5 w-3.5" />
                  官方参考图库
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label className="text-sm font-semibold text-foreground">图片比例</Label>
                <Select value={String(scalars.aspectRatio || "1:1")} onValueChange={(v) => setScalar("aspectRatio", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["1:1", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9"].map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-semibold text-foreground">分辨率</Label>
                <Select value={String(scalars.resolution || "2k").toLowerCase()} onValueChange={(v) => setScalar("resolution", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["1k", "2k", "4k"].map((v) => <SelectItem key={v} value={v}>{v.toUpperCase()}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </StickyParamsPanel>
      </div>
      <div className="flex min-h-0 min-w-0 flex-[2] flex-col"><div className="min-h-0 flex-1 overflow-hidden rounded-2xl bg-card p-5 shadow-md"><ResultPanel p={p} /></div></div>
      <AssetPickerDialog open={picker === "reference"} category={"outfit" as AssetCategory} title="选择参考图" onClose={() => setPicker(null)} onPick={(file) => { handleSlotChange("referenceImage", file); setPicker(null) }} />
      {officialGalleryOpen && (
        <OfficialReferenceGallery
          onClose={() => setOfficialGalleryOpen(false)}
          onPick={(file) => {
            handleSlotChange("referenceImage", file)
            setOfficialGalleryOpen(false)
          }}
        />
      )}
    </div>
  )
}

const OFFICIAL_REFERENCES = [
  { id: "zyy264006-front", label: "正面参考", src: "/flat-to-3d/references/zyy264006-front.png" },
  { id: "zyy264006-back", label: "背面参考", src: "/flat-to-3d/references/zyy264006-back.png" },
] as const

function OfficialReferenceGallery({ onClose, onPick }: { onClose: () => void; onPick: (file: File) => void }) {
  const [selected, setSelected] = useState<string>(OFFICIAL_REFERENCES[0].id)
  const [loading, setLoading] = useState(false)

  const confirm = async () => {
    const ref = OFFICIAL_REFERENCES.find((item) => item.id === selected)
    if (!ref || loading) return
    setLoading(true)
    try {
      const response = await fetch(ref.src)
      if (!response.ok) throw new Error("reference fetch failed")
      const blob = await response.blob()
      onPick(new File([blob], `${ref.id}.png`, { type: blob.type || "image/png" }))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-foreground/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-card shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div>
            <h3 className="text-base font-semibold text-foreground">官方参考图库</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">选择一张官方服装参考图</p>
          </div>
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted" aria-label="关闭参考图库">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 sm:grid-cols-2">
          {OFFICIAL_REFERENCES.map((ref) => {
            const active = ref.id === selected
            return (
              <button
                key={ref.id}
                type="button"
                onClick={() => setSelected(ref.id)}
                className={`group relative overflow-hidden rounded-xl border bg-muted/20 text-left transition-all ${active ? "border-primary ring-2 ring-primary/30" : "border-border hover:border-primary/50"}`}
              >
                <div className="aspect-square w-full">
                  <img src={ref.src} alt={ref.label} className="h-full w-full object-contain" />
                </div>
                <div className="flex items-center justify-between border-t border-border/60 px-3 py-2">
                  <span className="text-sm font-medium text-foreground">{ref.label}</span>
                  {active && <Check className="h-4 w-4 text-primary" />}
                </div>
              </button>
            )
          })}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-muted">取消</button>
          <button type="button" onClick={() => void confirm()} disabled={loading} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {loading ? "载入中…" : "确认选择"}
          </button>
        </div>
      </div>
    </div>
  )
}
