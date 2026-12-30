import { useState } from "react"
import { Info } from "lucide-react"
import { WB_BTN_SECONDARY, WorkbenchDialog } from "@/components/workbench/common/WorkbenchDialog"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"

interface Props {
  images: SlotItem[]
  onImagesChange: (items: SlotItem[]) => void
  mode: "upscale-only" | "upscale+face"
  onModeChange: (m: "upscale-only" | "upscale+face") => void
}

/** 高清放大表单：上传图片 + 一个「脸部肌肤增加真实肌理」开关，其余参数走默认值 */
export function FaceUpscaleForm({
  images, onImagesChange, mode, onModeChange,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [compareOpen, setCompareOpen] = useState(false)

  const handleUpload = (files: File[]) => {
    const newItems: SlotItem[] = files.slice(0, Math.max(0, 20 - images.length)).map((f) => ({
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      previewUrl: URL.createObjectURL(f),
      file: f,
      status: "done" as const,
    }))
    onImagesChange([...images, ...newItems])
  }

  const pickHistory = (file: File) => {
    if (images.length >= 20) return
    onImagesChange([...images, {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      previewUrl: URL.createObjectURL(file),
      file,
      status: "done" as const,
    }])
  }

  return (
    <div className="space-y-3">
      {/* 上传图片 */}
      <section className="rounded-2xl border border-border/60 bg-white p-4 shadow-sm">
        <div className="mb-3">
          <div className="text-[14px] font-semibold text-foreground">上传图片</div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">支持上传多图</div>
        </div>
        <MultiImageUploader
          items={images}
          maxCount={20}
          banner
          badgeStartIndex={1}
          onChange={onImagesChange}
          onUpload={handleUpload}
          onPickLibrary={() => setPickerOpen(true)}
          onClearAll={() => onImagesChange([])}
        />
      </section>

      {/* 脸部肌肤增加真实肌理 */}
      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/60 bg-white px-4 py-3 shadow-sm">
        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
          <input
            type="checkbox"
            checked={mode === "upscale+face"}
            onChange={(e) => onModeChange(e.target.checked ? "upscale+face" : "upscale-only")}
            className="h-4 w-4 rounded border-[#D5D0C2] accent-[#B98A3E]"
          />
          脸部肌肤增加真实肌理
        </label>
        <button
          type="button"
          onClick={() => setCompareOpen(true)}
          className="ml-auto flex items-center gap-1 text-[11px] font-medium text-[#B98A3E] transition-colors hover:text-[#8A6B33]"
          title="查看两种处理模式的区别"
        >
          <Info className="h-3.5 w-3.5" /> 不同模式对比效果
        </button>
      </section>

      <AssetPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={pickHistory}
        title="从历史记录选择"
      />

      <WorkbenchDialog
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="不同模式对比效果"
        icon={<Info className="h-4 w-4" />}
        size="lg"
        footer={
          <button type="button" onClick={() => setCompareOpen(false)} className={WB_BTN_SECONDARY}>
            知道了
          </button>
        }
      >
        <div className="space-y-3 text-[12.5px] leading-relaxed text-muted-foreground">
          <p>
            <span className="font-semibold text-foreground">仅高清放大：</span>
            不勾选，只做整体清晰度与细节增强，保留原有五官和皮肤质感，速度更快。
          </p>
          <p>
            <span className="font-semibold text-foreground">脸部肌肤增加真实肌理：</span>
            勾选后在高清放大的同时重绘脸部，补充真实皮肤纹理与五官细节，适合人像特写。
          </p>
        </div>
      </WorkbenchDialog>
    </div>
  )
}
