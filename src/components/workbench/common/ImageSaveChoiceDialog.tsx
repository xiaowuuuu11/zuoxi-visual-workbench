import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { Download, Image as ImageIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { useImageSavePreferences, type ImageSaveFormat } from "@/lib/imageSavePreferences"
import {
  answerImageSaveChoice,
  getImageSavePromptRequest,
  subscribeImageSavePrompt,
} from "@/lib/imageSavePrompt"
import { WB_BTN_PRIMARY, WB_BTN_SECONDARY, WorkbenchDialog } from "./WorkbenchDialog"

function ChoiceCard({
  active,
  onClick,
  title,
  hint,
  icon,
}: {
  active: boolean
  onClick: () => void
  title: string
  hint?: string
  icon?: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-1 flex-col items-start gap-0.5 rounded-xl border px-3 py-2.5 text-left transition-colors",
        active
          ? "border-[#C79A4B] bg-[#FBF6EC] text-[#8A6B33] ring-1 ring-[#E8D9BC] dark:bg-[#2B2822]"
          : "border-[#E5E4DC] bg-white text-[#333840] hover:border-[#C79A4B]/60 dark:border-border dark:bg-muted dark:text-foreground",
      )}
    >
      <span className="flex items-center gap-1.5 text-[13px] font-medium">
        {icon}
        {title}
      </span>
      {hint && (
        <span className={cn("text-[10.5px] leading-snug", active ? "text-[#8A6B33]/80 dark:text-[#D9C08B]" : "text-muted-foreground")}>
          {hint}
        </span>
      )}
    </button>
  )
}

/**
 * 全局唯一的下载格式选择弹窗：点击任意下载入口时弹出，只选格式（PNG/JPG）。
 * 保存位置走顶栏「保存设置」里的默认方式，不在每次下载时重复询问。
 * 统一用 WorkbenchDialog（默认 z-index 高于结果大图查看器 z-[9999]）。
 */
export function ImageSaveChoiceDialog() {
  const req = useSyncExternalStore(
    subscribeImageSavePrompt,
    getImageSavePromptRequest,
    getImageSavePromptRequest,
  )
  const pref = useImageSavePreferences()
  const [format, setFormat] = useState<ImageSaveFormat>(pref.format)
  const [remember, setRemember] = useState(true)
  const [seenId, setSeenId] = useState(0)

  // 每次打开新请求时，用当前默认格式重置选项
  useEffect(() => {
    if (req && req.id !== seenId) {
      setSeenId(req.id)
      setFormat(pref.format)
      setRemember(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req?.id])

  const open = Boolean(req)

  const cancel = () => answerImageSaveChoice(null)
  const confirm = () => {
    answerImageSaveChoice({ format, mode: pref.mode, remember })
  }

  return (
    <WorkbenchDialog
      open={open}
      onClose={cancel}
      title="保存图片"
      icon={<Download className="h-4 w-4" />}
      size="sm"
      footer={
        <>
          <button type="button" onClick={cancel} className={WB_BTN_SECONDARY}>
            取消
          </button>
          <button type="button" onClick={confirm} className={WB_BTN_PRIMARY}>
            <Download className="h-3.5 w-3.5" />
            保存{format.toUpperCase()}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="text-[11.5px] font-medium text-muted-foreground">图片格式</div>
          <div className="flex gap-2">
            <ChoiceCard
              active={format === "png"}
              onClick={() => setFormat("png")}
              title="PNG"
              hint="无损画质，保留透明"
              icon={<ImageIcon className="h-3.5 w-3.5" />}
            />
            <ChoiceCard
              active={format === "jpg"}
              onClick={() => setFormat("jpg")}
              title="JPG"
              hint="体积更小，便于传输"
              icon={<ImageIcon className="h-3.5 w-3.5" />}
            />
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-muted-foreground">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#B98A3E]"
          />
          记住我的选择为默认格式（保存方式仍走顶栏「保存设置」）
        </label>
      </div>
    </WorkbenchDialog>
  )
}
