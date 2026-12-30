import { History, ImagePlus, Upload } from "lucide-react"
import { WorkbenchDialog } from "./WorkbenchDialog"

/**
 * 图片来源二选一：点任意上传框先弹这一层。
 * 样式对齐新版暖金视觉——图标在上、文字在下，只保留「本地上传 / 历史记录」两项。
 * 历史记录统一只取已生成的成片（AssetPickerDialog 内部已限定 kind=generated）。
 */
export function ImageSourceDialog({
  open,
  onClose,
  onLocal,
  onHistory,
}: {
  open: boolean
  onClose: () => void
  onLocal: () => void
  onHistory: () => void
}) {
  const choose = (fn: () => void) => {
    onClose()
    fn()
  }
  return (
    <WorkbenchDialog
      open={open}
      onClose={onClose}
      title="选择图片来源"
      icon={<ImagePlus className="h-4 w-4" />}
      size="md"
    >
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => choose(onLocal)}
          className="flex flex-col items-center gap-2 rounded-xl border border-[#E7E1D2] bg-[#F7F6F1] px-3 py-5 text-[13px] font-medium text-foreground transition-all hover:border-[#C9A15C] hover:bg-[#FBF7EC] hover:shadow-sm dark:border-border dark:bg-muted dark:hover:bg-muted/70"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F0E6D2] text-[#C08A3E] dark:bg-background/60">
            <Upload className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </span>
          本地上传
        </button>
        <button
          type="button"
          onClick={() => choose(onHistory)}
          className="flex flex-col items-center gap-2 rounded-xl border border-[#E7E1D2] bg-[#F7F6F1] px-3 py-5 text-[13px] font-medium text-foreground transition-all hover:border-[#C9A15C] hover:bg-[#FBF7EC] hover:shadow-sm dark:border-border dark:bg-muted dark:hover:bg-muted/70"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F0E6D2] text-[#C08A3E] dark:bg-background/60">
            <History className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </span>
          历史记录
        </button>
      </div>
    </WorkbenchDialog>
  )
}
