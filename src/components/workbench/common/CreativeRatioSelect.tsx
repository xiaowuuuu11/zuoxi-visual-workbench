import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  CREATIVE_ASPECT_RATIO_OPTIONS,
  normalizeCreativeAspectRatio,
} from "@/config/creativeApi"
import { cn } from "@/lib/utils"

/**
 * 全局图片比例选择（所有云端创作工具共用）：
 * 「智能」= 不强制比例、跟随参考图 / 输入图；其余为显式比例。
 * 下拉项与格调大师一致：智能、3:4、1:1、9:16、16:9、4:3、3:2、2:3、5:4、4:5、21:9。
 */
export function CreativeRatioSelect({
  value,
  onChange,
  className,
  contentClassName,
}: {
  value: unknown
  onChange: (v: string) => void
  className?: string
  contentClassName?: string
}) {
  const current = normalizeCreativeAspectRatio(value)
  return (
    <Select value={current} onValueChange={onChange}>
      <SelectTrigger
        title="图片比例"
        className={cn(
          "h-7 w-auto rounded-lg border-[#E5E4DC] bg-white px-2 text-[11px] text-foreground/80",
          className,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={contentClassName}>
        {CREATIVE_ASPECT_RATIO_OPTIONS.map((r) => (
          <SelectItem key={r} value={r}>
            {r === "auto" ? "智能" : r}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
