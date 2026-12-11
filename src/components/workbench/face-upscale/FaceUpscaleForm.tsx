import { ScanFace, Sparkles, User } from "lucide-react"
import { Label } from "@/components/ui/label"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { PageModeSection } from "@/components/workbench/common/PageModeSwitcher"

const PERSON_OPTIONS = [
  { value: "generic", label: "通用版本" },
]

const REDRAW_CONFIG: Record<string, { min: number; max: number; defaultValue: number }> = {
  generic: { min: 0.2, max: 0.4, defaultValue: 0.34 },
  dingzhen: { min: 0.4, max: 0.7, defaultValue: 0.5 },
}

const REDRAW_STEP = 0.01
export const REDRAW_DEFAULT = 0.34

interface Props {
  images: SlotItem[]
  onImagesChange: (items: SlotItem[]) => void
  mode: "upscale-only" | "upscale+face"
  onModeChange: (m: "upscale-only" | "upscale+face") => void
  personKey: string
  onPersonChange: (key: string) => void
  /** 高清+脸部修复：重绘幅度 0.20–0.40 */
  redrawStrength: number
  onRedrawStrengthChange: (v: number) => void
  /** @deprecated 生成按钮已固定到底部，保留兼容 */
  onGenerate?: () => void
  generating?: boolean
  allowQueueWhileGenerating?: boolean
}

function getRedrawConfig(personKey: string) {
  return REDRAW_CONFIG[personKey] || REDRAW_CONFIG.generic
}

function clampRedraw(n: number, personKey: string) {
  const cfg = getRedrawConfig(personKey)
  const x = Math.round(n / REDRAW_STEP) * REDRAW_STEP
  return Math.min(cfg.max, Math.max(cfg.min, Number(x.toFixed(2))))
}

export function FaceUpscaleForm({
  images, onImagesChange,
  mode, onModeChange,
  personKey, onPersonChange,
  redrawStrength, onRedrawStrengthChange,
}: Props) {
  const handleUpload = (files: File[]) => {
    const newItems: SlotItem[] = files.map((f) => ({
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      previewUrl: URL.createObjectURL(f),
      file: f,
      status: "done" as const,
    }))
    onImagesChange([...images, ...newItems])
  }

  const redrawConfig = getRedrawConfig(personKey)
  const strength = clampRedraw(Number.isFinite(redrawStrength) ? redrawStrength : redrawConfig.defaultValue, personKey)

  return (
    <div className="space-y-5">
      <PageModeSection
        title="处理模式"
        value={mode}
        onChange={onModeChange}
        options={[
          { value: "upscale-only", label: "仅高清放大", labelParts: ["仅高清", "放大"], Icon: Sparkles },
          { value: "upscale+face", label: "高清 + 脸部修复", labelParts: ["高清 + 脸部", "修复"], Icon: ScanFace },
        ]}
      />

      <div className="space-y-5 border-t border-border/50 pt-5">
        {/* 脸部修复：模特 + 重绘幅度 */}
        {mode === "upscale+face" && (
          <div className="space-y-4 rounded-2xl border border-border/60 bg-muted/20 p-4">
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <User className="h-3.5 w-3.5 text-primary" /> 选择参考模特
              </Label>
              <Select value={personKey || "generic"} onValueChange={(v) => onPersonChange(v)}>
                <SelectTrigger className="h-10 rounded-xl border-border/60 bg-card/80 text-sm">
                  <SelectValue placeholder="选择参考模特" />
                </SelectTrigger>
                <SelectContent>
                  {PERSON_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Label className="text-sm font-semibold text-foreground">重绘幅度</Label>
                <span className="rounded-lg bg-card/80 px-2.5 py-1 font-mono text-sm font-semibold tabular-nums text-primary">
                  {strength.toFixed(2)}
                </span>
              </div>
              <Slider
                min={redrawConfig.min}
                max={redrawConfig.max}
                step={REDRAW_STEP}
                value={[strength]}
                onValueChange={(v) => onRedrawStrengthChange(clampRedraw(v[0] ?? redrawConfig.defaultValue, personKey))}
                className="w-full"
              />
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>更保守 {redrawConfig.min.toFixed(1)}</span>
                <span>更强重绘 {redrawConfig.max.toFixed(1)}</span>
              </div>
            </div>
          </div>
        )}

        {/* 上传图 */}
        <div className="space-y-2">
          <MultiImageUploader
            label="待高清图片"
            items={images}
            maxCount={20}
            onChange={onImagesChange}
            onUpload={handleUpload}
            onClearAll={() => onImagesChange([])}
          />
        </div>

        {/* 生成按钮已固定到参数栏底部 */}
      </div>
    </div>
  )
}
