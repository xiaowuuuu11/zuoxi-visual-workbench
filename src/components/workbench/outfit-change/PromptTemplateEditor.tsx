import { useState } from "react"
import { RotateCcw, X } from "lucide-react"
import { cn } from "@/lib/utils"

/** 换衣提示词模板：@图1=参考底图，@图2=服装，@图3=模特 */
export const OUTFIT_PROMPT_TEMPLATE = [
  "保持@图1 中的背景、构图、光照、背景色调、模特、姿势比例等所有细节不变的前提下，将@图2 中的服装和配饰，保持版型、长度、颜色等细节不变，自然移植至@图1 。",
  "保持@图1 中的模特姿势、表情不变，将@图3 中的模特换到@图1 ，包括@图3 模特的面部、发型、肤色等细节。",
  "忽略@图2 背景和人。保证换图后衣服细节清晰真实，材质和原来的一致。保证衣服的褶皱符合真实世界的褶皱规律，各方面完美融合。确保替换后整体图片的色调、后期、画质与@图1 完整一致。",
].join("\n")

/** 把文本里的 @图N 渲染成高亮 chip，其余保留纯文本 */
function renderHighlighted(text: string) {
  return text.split(/(@图\d+)/g).map((part, i) =>
    /^@图\d+$/.test(part) ? (
      <span
        key={i}
        className="mx-0.5 inline-flex items-center rounded bg-[#E9EFF8] px-1 py-px align-baseline text-[11px] font-semibold leading-tight text-[#3D6FA8]"
      >
        {part.slice(1)}
      </span>
    ) : (
      <span key={i} className="whitespace-pre-wrap">{part}</span>
    ),
  )
}

interface Props {
  value: string
  onChange: (v: string) => void
}

/**
 * 带图片引用高亮的提示词编辑器。
 * 展示态把 @图N 渲染成 chip，点击切换到纯文本编辑；底部提供「清除 / 重试」。
 */
export function PromptTemplateEditor({ value, onChange }: Props) {
  const [editing, setEditing] = useState(false)

  return (
    <div className="rounded-lg border border-border bg-[#FAFAF7]">
      {editing ? (
        <textarea
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setEditing(false)}
          placeholder="输入提示词，用 @图1 @图2 @图3 引用图片…"
          className="min-h-[80px] w-full resize-none rounded-lg bg-transparent p-2.5 text-[12px] leading-relaxed text-foreground outline-none"
        />
      ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => { if (e.key === "Enter") setEditing(true) }}
          className={cn(
            "min-h-[80px] cursor-text p-2.5 text-[12px] leading-relaxed text-foreground/80",
            !value && "text-muted-foreground",
          )}
        >
          {value ? renderHighlighted(value) : "点击输入提示词，用 @图1 @图2 @图3 引用图片…"}
        </div>
      )}
      <div className="flex items-center justify-end gap-1 border-t border-border/70 px-2 py-1">
        <button
          type="button"
          onClick={() => { onChange(""); setEditing(false) }}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          <X className="h-3 w-3" /> 清除
        </button>
        <button
          type="button"
          onClick={() => { onChange(OUTFIT_PROMPT_TEMPLATE); setEditing(false) }}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          <RotateCcw className="h-3 w-3" /> 重试
        </button>
      </div>
    </div>
  )
}
