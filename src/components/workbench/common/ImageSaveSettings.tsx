import { Download, History, Image as ImageIcon, Save } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  useImageSavePreferences,
  writeImageSavePreferences,
  type ImageSaveFormat,
  type ImageSaveMode,
  type ImageSaveTarget,
} from "@/lib/imageSavePreferences"

function OptionButton<T extends string>({
  active,
  value,
  label,
  hint,
  onSelect,
  disabled,
}: {
  active: boolean
  value: T
  label: string
  hint?: string
  onSelect: (value: T) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onSelect(value)}
      className={cn(
        "flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        active
          ? "border-[#C79A4B] bg-[#FBF6EC] font-medium text-[#8A6B33]"
          : "border-border bg-background text-muted-foreground hover:border-[#C79A4B]/60 hover:text-foreground",
      )}
    >
      {label}
      {hint && !active && <span className="hidden text-[10px] opacity-70 sm:inline">{hint}</span>}
    </button>
  )
}

/**
 * 图片保存偏好：格式 + 默认保存去向 + 本地下载方式。
 * 账号管理页用完整卡片，结果大图里用 compact 内联版。
 */
export function ImageSaveSettings({ compact = false }: { compact?: boolean }) {
  const pref = useImageSavePreferences()
  const setFormat = (format: ImageSaveFormat) => writeImageSavePreferences({ format })
  const setTarget = (target: ImageSaveTarget) => writeImageSavePreferences({ target })
  const setMode = (mode: ImageSaveMode) => writeImageSavePreferences({ mode })

  const body = (
    <div className={cn("space-y-2.5", compact && "space-y-2")}>
      <div className="flex items-start gap-2">
        <span className="mt-[1px] text-[11px] text-muted-foreground">图片格式</span>
        <div className="flex flex-1 gap-1.5">
          <OptionButton
            active={pref.format === "png"}
            value="png"
            label="PNG"
            hint="无损"
            onSelect={setFormat}
          />
          <OptionButton
            active={pref.format === "jpg"}
            value="jpg"
            label="JPG"
            hint="体积小"
            onSelect={setFormat}
          />
        </div>
      </div>

      <div className="flex items-start gap-2">
        <span className="mt-[1px] text-[11px] text-muted-foreground">默认保存到</span>
        <div className="flex flex-1 gap-1.5">
          <OptionButton
            active={pref.target === "local"}
            value="local"
            label="本地下载"
            onSelect={setTarget}
          />
          <OptionButton
            active={pref.target === "history"}
            value="history"
            label="历史记录"
            onSelect={setTarget}
          />
        </div>
      </div>

      <div className="flex items-start gap-2">
        <span className="mt-[1px] text-[11px] text-muted-foreground">下载方式</span>
        <div className="flex flex-1 gap-1.5">
          <OptionButton
            active={pref.mode === "ask"}
            value="ask"
            label="询问位置"
            onSelect={setMode}
            disabled={pref.target !== "local"}
          />
          <OptionButton
            active={pref.mode === "direct"}
            value="direct"
            label="直接下载"
            onSelect={setMode}
            disabled={pref.target !== "local"}
          />
        </div>
      </div>

      {!compact && (
        <p className="pt-0.5 text-[10px] leading-relaxed text-muted-foreground">
          PNG 保留透明与细节；JPG 体积更小。存到历史记录时不会重复弹保存窗口，已生成的成片本身也会自动归档。
        </p>
      )}
    </div>
  )

  if (compact) return <div className="rounded-lg border border-border bg-muted/30 p-2.5">{body}</div>

  return (
    <section className="rounded-2xl border border-[#ECEBE4] bg-white px-5 py-4">
      <div className="mb-3 flex items-center gap-2">
        <Download className="h-4 w-4 text-[#B98A3E]" />
        <h2 className="border-b-2 border-[#C79A4B] pb-0.5 text-[13px] font-semibold text-foreground">下载与保存</h2>
        <span className="text-[11px] text-muted-foreground">所有结果图统一生效</span>
      </div>
      {body}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[10.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1"><ImageIcon className="h-3 w-3" /> 格式</span>
        <span className="inline-flex items-center gap-1"><Save className="h-3 w-3" /> 本地下载</span>
        <span className="inline-flex items-center gap-1"><History className="h-3 w-3" /> 历史记录</span>
      </div>
    </section>
  )
}
