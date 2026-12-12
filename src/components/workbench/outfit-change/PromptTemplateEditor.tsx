import { useState } from "react"
import { RotateCcw, X } from "lucide-react"
import { cn } from "@/lib/utils"

/** 三张图齐全时的完整提示词：@图1=参考底图，@图2=服装，@图3=模特 */
const LINE_GARMENT =
  "保持@图1 中的背景、构图、光照、背景色调、模特、姿势比例等所有细节不变的前提下，将@图2 中的服装和配饰，保持版型、长度、颜色等细节不变，自然移植至@图1 。"
const LINE_MODEL =
  "保持@图1 中的模特姿势、表情不变，将@图3 中的模特换到@图1 ，包括@图3 模特的面部、发型、肤色等细节。"
const LINE_QUALITY =
  "忽略@图2 背景和人。保证换图后衣服细节清晰真实，材质和原来的一致。保证衣服的褶皱符合真实世界的褶皱规律，各方面完美融合。确保替换后整体图片的色调、后期、画质与@图1 完整一致。"

export const OUTFIT_PROMPT_TEMPLATE = [LINE_GARMENT, LINE_MODEL, LINE_QUALITY].join("\n")

export interface OutfitPromptState {
  hasReference: boolean
  hasGarment: boolean
  hasModel: boolean
}

/**
 * 上传什么、才写什么：提示词只引用已经上传的 @图N。
 * - 一张图都没传 → 空提示词（输入框显示引导文案，不预置模板）
 * - 三图齐全 → 完整模板（与用户给定文案逐字一致）
 * - 其它组合 → 只拼接涉及已上传图片的句子
 */
export function buildOutfitPrompt({ hasReference, hasGarment, hasModel }: OutfitPromptState): string {
  if (!hasReference && !hasGarment && !hasModel) return ""
  if (hasReference && hasGarment && hasModel) return OUTFIT_PROMPT_TEMPLATE

  const lines: string[] = []
  if (hasReference && hasGarment) {
    lines.push(LINE_GARMENT, LINE_QUALITY)
  } else if (hasGarment) {
    lines.push("将@图2 中的服装和配饰，保持版型、长度、颜色等细节不变，自然移植至目标图。")
    lines.push("忽略@图2 背景和人。保证换图后衣服细节清晰真实，材质和原来的一致，衣服褶皱符合真实世界的褶皱规律。")
  } else if (hasReference) {
    lines.push("保持@图1 中的背景、构图、光照、背景色调、模特、姿势比例等所有细节不变。")
  }
  if (hasReference && hasModel) {
    lines.push(LINE_MODEL)
  } else if (hasModel) {
    lines.push("将@图3 中的模特换到目标图，包括@图3 模特的面部、发型、肤色等细节。")
  }
  return lines.join("\n")
}

/** 把文本里的 @图N 渲染成高亮 chip；未上传的引用置灰提示 */
function renderHighlighted(text: string, availableRefs?: number[]) {
  return text.split(/(@图\d+)/g).map((part, i) => {
    if (!/^@图\d+$/.test(part)) {
      return <span key={i} className="whitespace-pre-wrap">{part}</span>
    }
    const n = Number(part.slice(2))
    const active = !availableRefs || availableRefs.includes(n)
    return (
      <span
        key={i}
        title={active ? `${part} 已上传` : `${part} 未上传，请先在上方上传对应图片`}
        className={cn(
          "mx-0.5 inline-flex items-center rounded px-1 py-px align-baseline text-[11px] font-semibold leading-tight",
          active ? "bg-[#E9EFF8] text-[#3D6FA8]" : "bg-muted text-muted-foreground/70 line-through",
        )}
      >
        {part.slice(1)}
      </span>
    )
  })
}

interface Props {
  value: string
  /** 用户手动编辑（之后不再随上传状态自动覆盖） */
  onChange: (v: string) => void
  onClear?: () => void
  /** 按当前已上传图片重新生成提示词 */
  onRegenerate?: () => void
  /** 当前实际已上传的 @图N 编号 */
  availableRefs?: number[]
  /** 空态引导文案（换衣 / 换脸的编号含义不同） */
  emptyHint?: string
  /** 点「重新生成」且外部未传 onRegenerate 时的兜底模板 */
  regenerateDefault?: string
  /** 嵌入到统一的「提示词 + 模型/分辨率 + 生成」输入框时，去掉自身边框 */
  embedded?: boolean
}

/** 带图片引用高亮的提示词编辑器：展示态 chip，点击进入纯文本编辑。
 *  提示词区固定高度、超长内部滚动，避免长模板把参数栏撑得很高。 */
export function PromptTemplateEditor({
  value, onChange, onClear, onRegenerate, availableRefs,
  emptyHint = "上传图片后自动生成对应提示词：@图1 参考图 / @图2 服装图 / @图3 模特图。也可点击手动输入。",
  regenerateDefault = OUTFIT_PROMPT_TEMPLATE,
  embedded = false,
}: Props) {
  const [editing, setEditing] = useState(false)

  return (
    <div className={cn(
      embedded ? "bg-transparent" : "rounded-lg border border-border bg-[#FAFAF7]",
    )}>
      {editing ? (
        <textarea
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setEditing(false)}
          placeholder="输入提示词；用 @图1 @图2 @图3 引用已上传的图片…"
          className="h-[52px] w-full resize-none overflow-y-auto rounded-lg bg-transparent p-2.5 text-[11px] leading-relaxed text-foreground outline-none"
        />
      ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => { if (e.key === "Enter") setEditing(true) }}
          title={value || emptyHint}
          className={cn(
            "h-[52px] cursor-text overflow-y-auto p-2.5 text-[11px] leading-relaxed text-foreground/80",
            !value && "text-muted-foreground",
          )}
        >
          {value
            ? renderHighlighted(value, availableRefs)
            : emptyHint}
        </div>
      )}
      <div className={cn(
        "flex items-center justify-between gap-1 px-2 py-1",
        !embedded && "border-t border-border/70",
      )}>
        <span className="truncate text-[10px] text-muted-foreground">
          {availableRefs && availableRefs.length > 0
            ? `已引用 ${availableRefs.map((n) => `@图${n}`).join(" / ")}`
            : "未上传图片"}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => { (onClear ?? (() => onChange("")))(); setEditing(false) }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          >
            <X className="h-3 w-3" /> 清除
          </button>
          <button
            type="button"
            onClick={() => { (onRegenerate ?? (() => onChange(regenerateDefault)))(); setEditing(false) }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          >
            <RotateCcw className="h-3 w-3" /> 重新生成
          </button>
        </div>
      </div>
    </div>
  )
}
