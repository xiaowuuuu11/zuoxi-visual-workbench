import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  CREATIVE_ASPECT_RATIO_OPTIONS,
  CREATIVE_RESOLUTION_LABELS,
  creativeAspectRatioLabel,
  normalizeCreativeAspectRatio,
  normalizeCreativeResolution,
  type CreativeResolution,
} from "@/config/creativeApi"
import { cn } from "@/lib/utils"

const DEFAULT_RES_OPTIONS: CreativeResolution[] = ["1k", "1.5k", "2k", "4k", "8k"]

/** 触发按钮上的简短档位：智能 2K → 2K、超清 4K → 4K */
function shortResLabel(r: string): string {
  return String(normalizeCreativeResolution(r)).toUpperCase()
}

/**
 * 合并式「比例 / 分辨率」选择框（按格调大师截图）：
 * 触发器显示「智能 2K / 3:4 4K」，点开后上面「选择比例」网格、下面「分辨率」列表。
 * 生成张数不在这里，仍是旁边独立的「1张」下拉。
 */
export function CreativeOutputSettings({
  ratio,
  onRatioChange,
  resolution,
  onResolutionChange,
  resolutionOptions,
  className,
}: {
  ratio: unknown
  onRatioChange: (v: string) => void
  resolution: unknown
  onResolutionChange: (v: string) => void
  resolutionOptions?: CreativeResolution[]
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const curRatio = normalizeCreativeAspectRatio(ratio)
  const curRes = normalizeCreativeResolution(String(resolution ?? "2k"))
  const resOpts = resolutionOptions && resolutionOptions.length ? resolutionOptions : DEFAULT_RES_OPTIONS

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="选择比例 / 分辨率"
          className={cn(
            "flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#E5E4DC] bg-white px-2 text-[11px] text-foreground/80 transition-colors hover:border-[#C6AE79]",
            className,
          )}
        >
          <span className="tabular-nums">
            {creativeAspectRatioLabel(curRatio)} {shortResLabel(curRes)}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" sideOffset={6} className="w-[300px] p-3">
        <div className="space-y-3">
          <div>
            <div className="mb-2 text-[12px] font-semibold text-foreground">选择比例</div>
            <div className="grid grid-cols-4 gap-1.5">
              {CREATIVE_ASPECT_RATIO_OPTIONS.map((r) => {
                const active = curRatio === r
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      onRatioChange(r)
                      setOpen(false)
                    }}
                    className={cn(
                      "flex h-[45px] flex-col items-center justify-center gap-1 rounded-lg border text-[10px] font-medium transition-colors",
                      active
                        ? "border-[#C6AE79] bg-[#F7F1E4] text-[#8A6A32]"
                        : "border-[#E5E4DC] bg-[#F7F6F1] text-foreground/80 hover:border-[#C6AE79]",
                    )}
                  >
                    <span
                      className={cn(
                        "block border border-current/60",
                        r === "auto" ? "h-3.5 w-3.5 rounded-full" : "h-3.5 w-2.5 rounded-[2px]",
                      )}
                    />
                    {r === "auto" ? "智能" : r}
                  </button>
                )
              })}
            </div>
          </div>
          <div>
            <div className="mb-2 text-[12px] font-semibold text-foreground">分辨率</div>
            <div className="space-y-1.5">
              {resOpts.map((r) => {
                const active = curRes === r
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => {
                      onResolutionChange(r)
                      setOpen(false)
                    }}
                    className={cn(
                      "flex h-8 w-full items-center justify-between rounded-lg border px-2.5 text-[12px] transition-colors",
                      active
                        ? "border-[#C6AE79] bg-[#F7F1E4] font-semibold text-[#8A6A32]"
                        : "border-[#E5E4DC] bg-[#F7F6F1] text-foreground/80 hover:border-[#C6AE79]",
                    )}
                  >
                    <span>{CREATIVE_RESOLUTION_LABELS[r] || r}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
