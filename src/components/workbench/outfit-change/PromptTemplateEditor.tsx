import { useState } from "react"
import { RotateCcw, X } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * 提示词编号规则（与 API imageUrls 顺序一致）：
 *   图1 = 参考图（待换装底图）
 *   图2..图(1+g) = 服装多图（上衣 / 下装 / 细节 / 配饰 / 鞋子，按上传顺序）
 *   图(2+g) = 模特图（有才编号）
 */
export interface OutfitPromptState {
  hasReference: boolean
  /** 服装图数量（可多张） */
  garmentCount: number
  hasModel: boolean
}

/** 服装引用串：@图2、@图3 … */
function garmentRefList(count: number): string {
  return Array.from({ length: Math.max(0, count) }, (_, i) => `@图${i + 2}`).join("、")
}

/**
 * 上传什么、才写什么：提示词只引用已经上传的 @图N。
 * - 一张图都没传 → 空提示词（输入框显示引导文案，不预置模板）
 * - 服装可多张：图2 起连续编号，模特编号顺延到服装之后
 */
export function buildOutfitPrompt({ hasReference, garmentCount, hasModel }: OutfitPromptState): string {
  if (!hasReference && garmentCount <= 0 && !hasModel) return ""
  const garmentRefs = garmentRefList(garmentCount)
  const modelRef = `@图${garmentCount + 2}`
  const lines: string[] = []

  if (hasReference && garmentCount > 0) {
    lines.push(
      `保持@图1 中的背景、构图、光照、背景色调、模特、姿势比例等所有细节不变的前提下，将${garmentRefs} 中的服装和配饰，保持版型、长度、颜色等细节不变，自然移植至@图1 。`,
    )
  } else if (garmentCount > 0) {
    lines.push(`将${garmentRefs} 中的服装和配饰，保持版型、长度、颜色等细节不变，自然移植至目标图。`)
  } else if (hasReference) {
    lines.push("保持@图1 中的背景、构图、光照、背景色调、模特、姿势比例等所有细节不变。")
  }

  if (hasReference && hasModel) {
    lines.push(
      `保持@图1 中的模特姿势、表情不变，将${modelRef} 中的模特换到@图1 ，包括${modelRef} 模特的面部、发型、肤色等细节。`,
    )
  } else if (hasModel) {
    lines.push(`将${modelRef} 中的模特换到目标图，包括${modelRef} 模特的面部、发型、肤色等细节。`)
  }

  if (hasReference && garmentCount > 0) {
    lines.push(
      `忽略${garmentRefs} 的背景和人；保证换图后衣服细节清晰真实，材质和原来的一致。保证衣服的褶皱符合真实世界的褶皱规律，各方面完美融合。确保替换后整体图片的色调、后期、画质与@图1 完整一致。`,
    )
  }
  return lines.join("\n")
}

/** 把文本里的 @图N 渲染成带缩略图的高亮 chip；未上传的引用置灰提示 */
function renderHighlighted(
  text: string,
  availableRefs?: number[],
  refImages?: Record<number, string>,
) {
  return text.split(/(@图\d+)/g).map((part, i) => {
    if (!/^@图\d+$/.test(part)) {
      return <span key={i} className="whitespace-pre-wrap">{part}</span>
    }
    const n = Number(part.slice(2))
    const active = !availableRefs || availableRefs.includes(n)
    const img = refImages?.[n]
    return (
      <span
        key={i}
        title={active ? `${part} 已上传` : `${part} 未上传，请先在上方上传对应图片`}
        className={cn(
          "mx-0.5 inline-flex items-center gap-1 rounded-full py-px pl-0.5 pr-1.5 align-baseline text-[11px] font-semibold leading-tight",
          active
            ? "bg-[#E9EFF8] text-[#3D6FA8] ring-1 ring-[#3D6FA8]/20"
            : "bg-muted text-muted-foreground/70 line-through",
        )}
      >
        {img && (
          <img
            src={img}
            alt=""
            draggable={false}
            className="h-4 w-4 shrink-0 rounded-full object-cover ring-1 ring-[#3D6FA8]/30"
          />
        )}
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
  /** 编号 → 缩略图，用于把 @图N 渲染成带图带框的 chip */
  refImages?: Record<number, string>
  /** 空态引导文案（换衣 / 换脸的编号含义不同） */
  emptyHint?: string
  /** 点「重新生成」且外部未传 onRegenerate 时的兜底模板 */
  regenerateDefault?: string
  /** 嵌入到统一的「提示词 + 模型/分辨率 + 生成」输入框时，去掉自身边框 */
  embedded?: boolean
}

/** 带图片引用高亮的提示词编辑器：展示态 chip，点击进入纯文本编辑。
 *  提示词区固定显示 3 行、超长内部滚动；清除/重新生成浮在右下角，不额外占一行。 */
export function PromptTemplateEditor({
  value, onChange, onClear, onRegenerate, availableRefs, refImages,
  emptyHint = "上传图片后自动生成对应提示词：@图1 参考图 / @图2 服装图 / @图3 模特图。也可点击手动输入。",
  regenerateDefault = "",
  embedded = false,
}: Props) {
  const [editing, setEditing] = useState(false)

  return (
    <div className={cn(
      "relative",
      embedded ? "bg-transparent" : "rounded-lg border border-border bg-[#FAFAF7]",
    )}>
      {editing ? (
        <textarea
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => setEditing(false)}
          placeholder="输入提示词；用 @图1 @图2 @图3 引用已上传的图片…"
          className="h-[76px] w-full resize-none overflow-y-auto rounded-lg bg-transparent p-2.5 text-[11px] leading-relaxed text-foreground outline-none"
        />
      ) : (
        <div
          role="button"
          tabIndex={0}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => { if (e.key === "Enter") setEditing(true) }}
          title={value || emptyHint}
          className={cn(
            "h-[76px] cursor-text overflow-y-auto p-2.5 text-[11px] leading-relaxed text-foreground/80",
            !value && "text-muted-foreground",
          )}
        >
          {value
            ? renderHighlighted(value, availableRefs, refImages)
            : emptyHint}
        </div>
      )}
      {/* 清除 / 重新生成：浮在提示词右下角，半透明底不遮挡文字，不额外占一行 */}
      <div className="pointer-events-none absolute bottom-1 right-2 flex items-center gap-1">
        <button
          type="button"
          onClick={() => { (onClear ?? (() => onChange("")))(); setEditing(false) }}
          className="pointer-events-auto inline-flex items-center gap-0.5 rounded bg-white/85 px-1.5 py-0.5 text-[10px] text-muted-foreground shadow-sm backdrop-blur-sm hover:bg-white hover:text-foreground"
        >
          <X className="h-3 w-3" /> 清除
        </button>
        <button
          type="button"
          onClick={() => { (onRegenerate ?? (() => onChange(regenerateDefault)))(); setEditing(false) }}
          className="pointer-events-auto inline-flex items-center gap-0.5 rounded bg-white/85 px-1.5 py-0.5 text-[10px] text-muted-foreground shadow-sm backdrop-blur-sm hover:bg-white hover:text-foreground"
        >
          <RotateCcw className="h-3 w-3" /> 重新生成
        </button>
      </div>
    </div>
  )
}
