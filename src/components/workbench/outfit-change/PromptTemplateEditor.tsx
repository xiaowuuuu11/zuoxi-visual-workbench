import { useCallback, useEffect, useRef, useState } from "react"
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

const CHIP_ACTIVE =
  "mx-0.5 inline-flex select-none items-center gap-1 rounded-full py-px pl-0.5 pr-1.5 align-baseline text-[11px] font-semibold leading-tight bg-[#E9EFF8] text-[#3D6FA8] ring-1 ring-[#3D6FA8]/20"
const CHIP_MISSING =
  "mx-0.5 inline-flex select-none items-center gap-1 rounded-full py-px pl-0.5 pr-1.5 align-baseline text-[11px] font-semibold leading-tight bg-muted text-muted-foreground/70 line-through"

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

/**
 * 提示词编辑器：始终可编辑的富文本区，@图N 一直是「带缩略图的 chip」，
 * 点进去不会掉回纯文本。输入 @ 或点「@图片」可在光标处插入图片引用。
 * 内部用 contenteditable 承载 chip，输入时把 DOM 序列化回纯文本交给上层。
 */
export function PromptTemplateEditor({
  value, onChange, onClear, onRegenerate, availableRefs, refImages,
  emptyHint = "上传图片后自动生成对应提示词：@图1 参考图 / @图2 服装图 / @图3 模特图。输入 @ 可插入图片引用。",
  regenerateDefault = "",
  embedded = false,
}: Props) {
  const editorRef = useRef<HTMLDivElement | null>(null)
  /** 上一次与 DOM 同步过的纯文本，用于区分「自己输入」和「外部赋值」 */
  const lastTextRef = useRef<string>("")
  /** 插入引用时用的光标位置（@ 触发时是那个 @ 的选区，按钮触发时是折叠光标） */
  const insertRangeRef = useRef<Range | null>(null)
  const [picker, setPicker] = useState<{ left: number; top: number } | null>(null)
  const [empty, setEmpty] = useState(!value)
  /** 上一次重绘时用的缩略图签名，避免无关 re-render 反复重建 DOM */
  const renderedSigRef = useRef<string>("")
  /**
   * 点「清除 / 重新生成」时置 true：这两个动作发生在编辑器仍有焦点的情况下
   * （按钮 mousedown 阻止了失焦），必须强制把新文本刷回 DOM，否则看起来像没反应。
   */
  const forceSyncRef = useRef(false)

  /** 生成一个 @图N chip 的 DOM 节点（contenteditable=false，整体当原子用） */
  const makeChip = useCallback(
    (n: number) => {
      const active = !availableRefs || availableRefs.includes(n)
      const chip = document.createElement("span")
      chip.dataset.ref = String(n)
      chip.contentEditable = "false"
      chip.className = active ? CHIP_ACTIVE : CHIP_MISSING
      chip.title = active ? `图${n} 已上传` : `图${n} 未上传，请先在上方上传对应图片`
      const img = refImages?.[n]
      if (img) {
        const el = document.createElement("img")
        el.src = img
        el.alt = ""
        el.draggable = false
        el.className = "h-4 w-4 shrink-0 rounded-full object-cover ring-1 ring-[#3D6FA8]/30"
        chip.appendChild(el)
      }
      chip.appendChild(document.createTextNode(`图${n}`))
      return chip
    },
    [availableRefs, refImages],
  )

  /** 纯文本 → DOM（文字节点 + chip 节点） */
  const renderValue = useCallback(
    (text: string) => {
      const el = editorRef.current
      if (!el) return
      el.innerHTML = ""
      for (const part of text.split(/(@图\d+)/g)) {
        if (!part) continue
        const m = /^@图(\d+)$/.exec(part)
        if (m) el.appendChild(makeChip(Number(m[1])))
        else el.appendChild(document.createTextNode(part))
      }
      lastTextRef.current = text
    },
    [makeChip],
  )

  /** DOM → 纯文本：chip 还原成 @图N，换行还原成 \n */
  const serialize = useCallback(() => {
    const el = editorRef.current
    if (!el) return ""
    let out = ""
    const walk = (node: Node) => {
      node.childNodes.forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          out += child.textContent || ""
          return
        }
        if (child.nodeName === "BR") {
          out += "\n"
          return
        }
        const childEl = child as HTMLElement
        if (childEl.dataset?.ref) {
          out += `@图${childEl.dataset.ref}`
          return
        }
        if (childEl.nodeName === "DIV" || childEl.nodeName === "P") {
          if (out && !out.endsWith("\n")) out += "\n"
          walk(childEl)
          return
        }
        walk(childEl)
      })
    }
    walk(el)
    return out
  }, [])

  /** 外部赋值 / 缩略图更新时重绘；自己输入时不打断光标 */
  const chipSig = `${(availableRefs || []).join(",")}|${Object.entries(refImages || {}).map(([k, v]) => `${k}:${v}`).join(",")}`
  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    const isFocused = document.activeElement === el
    if (value !== lastTextRef.current) {
      // 正在输入时不重绘，否则光标会跳；但「清除 / 重新生成」要强制刷
      if (isFocused && !forceSyncRef.current) return
      const forced = forceSyncRef.current
      forceSyncRef.current = false
      renderValue(value)
      setEmpty(!value)
      renderedSigRef.current = chipSig
      // 强制刷之后把光标放到末尾，方便接着输入
      if (forced && isFocused) {
        const r = document.createRange()
        r.selectNodeContents(el)
        r.collapse(false)
        const sel = window.getSelection()
        sel?.removeAllRanges()
        sel?.addRange(r)
      }
      return
    }
    // 文本没变：只有缩略图/编号变了才静默重绘，让新上传的图进 chip
    if (!isFocused && renderedSigRef.current !== chipSig) {
      renderValue(value)
      renderedSigRef.current = chipSig
    }
    forceSyncRef.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, chipSig, renderValue])

  const commit = () => {
    const text = serialize()
    lastTextRef.current = text
    setEmpty(!text)
    onChange(text)
  }

  /** 打开插入面板：把当前位置记下来（@ 场景会把那个 @ 一起选中） */
  const openPickerAtCaret = (deleteAt: boolean) => {
    const el = editorRef.current
    if (!el) return
    const box = el.getBoundingClientRect()
    let range: Range | null = null
    const sel = window.getSelection()
    if (sel && sel.rangeCount && el.contains(sel.anchorNode)) {
      const r = sel.getRangeAt(0).cloneRange()
      r.collapse(true)
      if (deleteAt && r.startContainer.nodeType === Node.TEXT_NODE && r.startOffset > 0) {
        r.setStart(r.startContainer, r.startOffset - 1)
      }
      range = r
    } else {
      const r = document.createRange()
      r.selectNodeContents(el)
      r.collapse(false)
      range = r
    }
    insertRangeRef.current = range
    const rect = range.getBoundingClientRect()
    setPicker({
      left: Math.max(0, Math.min(rect.left - box.left, Math.max(0, box.width - 190))),
      top: Math.max(0, rect.bottom - box.top + 4),
    })
  }

  const insertRef = (n: number) => {
    const el = editorRef.current
    setPicker(null)
    if (!el) return
    const range = insertRangeRef.current
    insertRangeRef.current = null
    el.focus()
    if (!range) {
      openPickerAtCaret(false)
      return
    }
    range.deleteContents()
    const chip = makeChip(n)
    range.insertNode(chip)
    const space = document.createTextNode(" ")
    chip.after(space)
    const after = document.createRange()
    after.setStartAfter(space)
    after.collapse(true)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(after)
    commit()
  }

  const handleInput = () => {
    forceSyncRef.current = false
    commit()
    const el = editorRef.current
    const sel = window.getSelection()
    if (!el || !sel || !sel.rangeCount) {
      setPicker(null)
      return
    }
    const range = sel.getRangeAt(0)
    const node = range.startContainer
    // 刚输入了一个 @ → 弹出图片列表
    if (node.nodeType === Node.TEXT_NODE && range.startOffset > 0) {
      const before = (node.textContent || "").slice(0, range.startOffset)
      if (before.endsWith("@")) {
        openPickerAtCaret(true)
        return
      }
    }
    setPicker(null)
  }

  /** 执行「清除 / 重新生成」：标记强制刷新，新值回到组件时立刻重绘 */
  const runExternal = (fn: () => void) => {
    forceSyncRef.current = true
    setPicker(null)
    fn()
  }

  const pickerRefs = availableRefs && availableRefs.length ? availableRefs : []

  return (
    <div className={cn("relative", embedded ? "bg-transparent" : "rounded-lg border border-border bg-[#FAFAF7]")}>
      {empty && (
        <div className="pointer-events-none absolute inset-x-0 top-0 p-2.5 pr-24 text-[11px] leading-relaxed text-muted-foreground">
          {emptyHint}
        </div>
      )}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline
        spellCheck={false}
        onInput={handleInput}
        onBlur={() => setPicker(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            document.execCommand("insertLineBreak")
            return
          }
          if (e.key === "Escape") setPicker(null)
        }}
        onPaste={(e) => {
          e.preventDefault()
          const text = e.clipboardData.getData("text/plain")
          document.execCommand("insertText", false, text)
        }}
        className="h-[84px] w-full cursor-text overflow-y-auto whitespace-pre-wrap break-words p-2.5 pb-6 text-[11px] leading-relaxed text-foreground outline-none"
      />

      {/* 清除 / 重新生成：浮在提示词右下角，半透明底不遮挡文字 */}
      <div className="pointer-events-none absolute bottom-1 right-2 flex items-center gap-1">
        <button
          type="button"
          title="清空提示词"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => runExternal(() => (onClear ?? (() => onChange("")))())}
          className="pointer-events-auto inline-flex h-[22px] items-center gap-1 rounded-md border border-[#E5E4DC] bg-white/90 px-2 text-[10.5px] leading-none text-[#5B6270] shadow-sm backdrop-blur-sm transition-colors hover:border-[#DCC9A4] hover:bg-white hover:text-foreground"
        >
          <X className="h-3 w-3" /> 清除
        </button>
        <button
          type="button"
          title="按当前已上传的图片重新生成提示词"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => runExternal(() => (onRegenerate ?? (() => onChange(regenerateDefault)))())}
          className="pointer-events-auto inline-flex h-[22px] items-center gap-1 rounded-md border border-[#E5E4DC] bg-white/90 px-2 text-[10.5px] leading-none text-[#5B6270] shadow-sm backdrop-blur-sm transition-colors hover:border-[#DCC9A4] hover:bg-white hover:text-foreground"
        >
          <RotateCcw className="h-3 w-3" /> 重新生成
        </button>
      </div>

      {picker && (
        <div
          style={{ left: picker.left, top: picker.top }}
          className="absolute z-30 w-[184px] rounded-[10px] border border-[#E5E4DC] bg-[var(--select-bg)] p-1 shadow-[var(--elev-raised)]"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="px-2 pb-1 pt-1 text-[11px] text-muted-foreground">插入图片引用</div>
          {pickerRefs.length === 0 ? (
            <div className="px-2 py-1.5 text-[12px] text-muted-foreground">先上传图片再引用</div>
          ) : (
            <div className="max-h-[132px] overflow-y-auto">
              {pickerRefs.map((n) => (
                <button
                  key={n}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); insertRef(n) }}
                  className="flex w-full items-center gap-2 rounded-[7px] px-2 py-[6px] text-left text-[13px] leading-[1.5] text-[var(--select-fg)] transition-colors hover:bg-[var(--select-hover)]"
                >
                  {refImages?.[n] ? (
                    <img src={refImages[n]} alt="" className="h-4 w-4 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="h-4 w-4 shrink-0 rounded-full bg-muted" />
                  )}
                  <span>图{n}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
