import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ClipboardEvent as ReactClipboardEvent,
} from "react"
import { createPortal } from "react-dom"
import { AtSign, Check, Copy } from "lucide-react"
import { cn } from "@/lib/utils"
import type { SlotItem } from "@/components/workbench/common/MultiImageUploader"

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function chipHtml(n: number, previewUrl: string, imageId?: string, invalid = false): string {
  const src = escapeHtml(previewUrl)
  const image = src
    ? `<img src="${src}" alt="" draggable="false" ` +
      `style="width:22px;height:22px;border-radius:9999px;object-fit:cover;` +
      `flex:0 0 auto;display:block;background:hsl(var(--muted));` +
      `box-shadow:0 0 0 1px hsl(var(--primary)/0.2);" />`
    : ""
  return (
    `<span contenteditable="false" data-mention="${n}" ${imageId ? `data-image-id="${escapeHtml(imageId)}" ` : ""}` +
    `style="display:inline-flex;align-items:center;gap:6px;max-width:min(100%,14rem);` +
    `margin:2px 2px;padding:2px 10px 2px 2px;border-radius:9999px;` +
    `border:1px solid hsl(var(--primary)/0.28);background:hsl(var(--primary)/0.12);` +
    `vertical-align:middle;font-size:12px;font-weight:600;line-height:1;` +
    `color:hsl(var(--primary));user-select:none;white-space:nowrap;">` +
      image +
      `<span style="overflow:hidden;text-overflow:ellipsis;${invalid ? "color:hsl(var(--destructive));" : ""}">${invalid ? `图片${n}已删除` : `图片${n}`}</span>` +
    `</span>`
  )
}

/** 统一全角 ＠ → @，方便匹配 */
function normalizeAt(text: string) {
  return text.replace(/＠/g, "@") // fullwidth commercial at
}

function plainToHtml(text: string, items: SlotItem[], mentionIds: string[] = []): string {
  const src = normalizeAt(text)
  if (!src) return ""
  const parts: string[] = []
  let last = 0
  const re = /@图片(\d+)/g
  let m: RegExpExecArray | null
  let mentionOrdinal = 0
  while ((m = re.exec(src))) {
    if (m.index > last) {
      parts.push(escapeHtml(src.slice(last, m.index)).replace(/\n/g, "<br>"))
    }
    const n = Number(m[1])
    const imageId = mentionIds[mentionOrdinal]
    const item = imageId ? items.find((it) => it.id === imageId) : items[n - 1]
    if (item?.previewUrl) {
      const displayIndex = imageId ? items.findIndex((it) => it.id === imageId) + 1 : n
      parts.push(chipHtml(displayIndex > 0 ? displayIndex : n, item.previewUrl, imageId))
    } else {
      parts.push(chipHtml(n, "", imageId, Boolean(imageId)))
    }
    mentionOrdinal += 1
    last = m.index + m[0].length
  }
  if (last < src.length) {
    parts.push(escapeHtml(src.slice(last)).replace(/\n/g, "<br>"))
  }
  return parts.join("")
}

function nodeToPlain(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return normalizeAt(node.textContent || "")
  if (node.nodeType !== Node.ELEMENT_NODE) return ""
  const el = node as HTMLElement
  if (el.dataset?.mention) return `@图片${el.dataset.mention}`
  if (el.tagName === "BR") return "\n"
  let out = ""
  el.childNodes.forEach((child) => {
    out += nodeToPlain(child)
  })
  if (el.tagName === "DIV" || el.tagName === "P") {
    if (out && !out.endsWith("\n")) out += "\n"
  }
  return out
}

function htmlRootToPlain(root: HTMLElement): string {
  let out = ""
  root.childNodes.forEach((child) => {
    out += nodeToPlain(child)
  })
  return normalizeAt(out.replace(/\n$/, ""))
}

function htmlRootMentionIds(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-mention]"))
    .map((el) => String(el.dataset.imageId || ""))
    .filter(Boolean)
}

function countPromptMentions(text: string): number {
  return (normalizeAt(text).match(/@图片\d+/g) || []).length
}

function pastedHtmlToPrompt(html: string, items: SlotItem[]): { text: string; mentionIds: string[] } | null {
  if (!html.includes("data-image-id")) return null
  const root = new DOMParser().parseFromString(html, "text/html").body
  const ids: string[] = []

  const read = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return normalizeAt(node.textContent || "")
    if (node.nodeType !== Node.ELEMENT_NODE) return ""
    const el = node as HTMLElement
    const imageId = el.dataset.imageId
    if (imageId) {
      const index = items.findIndex((item) => item.id === imageId)
      if (index >= 0) {
        ids.push(imageId)
        return `@图片${index + 1}`
      }
    }
    if (el.tagName === "BR") return "\n"
    let text = ""
    el.childNodes.forEach((child) => { text += read(child) })
    if ((el.tagName === "DIV" || el.tagName === "P") && text && !text.endsWith("\n")) text += "\n"
    return text
  }

  return { text: read(root).replace(/\n$/, ""), mentionIds: ids }
}

function plainOffsetBeforePoint(root: HTMLElement, container: Node, offset: number): number {
  try {
    const pre = document.createRange()
    pre.selectNodeContents(root)
    pre.setEnd(container, offset)
    const tmp = document.createElement("div")
    tmp.appendChild(pre.cloneContents())
    return htmlRootToPlain(tmp).length
  } catch {
    return htmlRootToPlain(root).length
  }
}

/** 读当前选区在 plain 文本中的 [start, end]；折叠时 start===end */
function getPlainSelection(root: HTMLElement): { start: number; end: number } {
  const full = htmlRootToPlain(root).length
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return { start: full, end: full }
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer)) return { start: full, end: full }
  const a = plainOffsetBeforePoint(root, range.startContainer, range.startOffset)
  const b = root.contains(range.endContainer)
    ? plainOffsetBeforePoint(root, range.endContainer, range.endOffset)
    : a
  return { start: Math.min(a, b), end: Math.max(a, b) }
}

function findPlainPoint(root: HTMLElement, offset: number): { node: Node; offset: number } | null {
  let remaining = Math.max(0, offset)

  const walk = (node: Node): { node: Node; offset: number } | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || ""
      const len = normalizeAt(text).length
      if (remaining <= len) {
        // 文本节点 offset 用原始 length 上限
        return { node, offset: Math.min(remaining, text.length) }
      }
      remaining -= len
      return null
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null
    const el = node as HTMLElement
    if (el.dataset?.mention) {
      const tokenLen = `@图片${el.dataset.mention}`.length
      if (remaining <= tokenLen) {
        // mention 不可部分选中：落在 chip 前/后边界
        if (remaining <= 0) {
          return { node: el.parentNode || root, offset: indexInParent(el) }
        }
        return { node: el.parentNode || root, offset: indexInParent(el) + 1 }
      }
      remaining -= tokenLen
      return null
    }
    if (el.tagName === "BR") {
      if (remaining <= 1) {
        return { node: el.parentNode || root, offset: indexInParent(el) + (remaining <= 0 ? 0 : 1) }
      }
      remaining -= 1
      return null
    }
    for (const child of Array.from(el.childNodes)) {
      const hit = walk(child)
      if (hit) return hit
    }
    return null
  }

  for (const child of Array.from(root.childNodes)) {
    const hit = walk(child)
    if (hit) return hit
  }
  return { node: root, offset: root.childNodes.length }
}

function indexInParent(el: Node): number {
  const p = el.parentNode
  if (!p) return 0
  return Array.prototype.indexOf.call(p.childNodes, el)
}

function setPlainSelection(root: HTMLElement, start: number, end: number = start) {
  const sel = window.getSelection()
  if (!sel) return
  const a = findPlainPoint(root, Math.max(0, start))
  const b = findPlainPoint(root, Math.max(0, end))
  if (!a || !b) return
  try {
    const range = document.createRange()
    range.setStart(a.node, a.offset)
    range.setEnd(b.node, b.offset)
    sel.removeAllRanges()
    sel.addRange(range)
  } catch {
    // 回退：折叠到 end
    try {
      setPlainCaretOffset(root, end)
    } catch {
      /* ignore */
    }
  }
}

function setPlainCaretOffset(root: HTMLElement, offset: number) {
  setPlainSelection(root, offset, offset)
}

function paintEditor(
  el: HTMLElement,
  plain: string,
  items: SlotItem[],
  mentionIds: string[],
  selection: { start: number; end: number },
  opts?: { force?: boolean; restoreSelection?: boolean; trustSelection?: boolean },
) {
  const normalized = normalizeAt(plain)
  const html = plainToHtml(normalized, items, mentionIds)
  const itemSig = items.map((it) => `${it.id}:${it.previewUrl || ""}`).join("|")
  const sig = `${normalized}\n::\n${itemSig}`
  const restore = opts?.restoreSelection !== false
  const active = document.activeElement === el
  // 删除/插入等显式操作：必须信任传入的折叠光标，绝不能沿用浏览器旧选区
  // （旧选区的 [start,end) 套到新文本上，会「删完又框住下一段」）
  const trustSelection = opts?.trustSelection === true || opts?.force === true

  if (!opts?.force && el.getAttribute("data-plain") === sig) {
    const needChip = /@图片\d+/.test(normalized)
    const hasChip = !!el.querySelector("[data-mention]")
    if (!(needChip && !hasChip)) {
      // 内容未变：有非折叠选区时绝不要动选区（否则「刚选完就跳掉」）
      if (active && restore && !trustSelection) {
        const cur = getPlainSelection(el)
        if (cur.start !== cur.end) return
        if (selection.start === selection.end) {
          setPlainCaretOffset(el, selection.start)
        }
      } else if (active && restore && trustSelection) {
        setPlainSelection(el, selection.start, selection.end)
      }
      return
    }
  }

  let selStart = Math.max(0, selection.start)
  let selEnd = Math.max(selStart, selection.end)
  // 仅非信任路径、且调用方给的是折叠光标时，才考虑保留用户当前拖选
  if (active && !trustSelection) {
    try {
      const cur = getPlainSelection(el)
      if (cur.start !== cur.end && selStart === selEnd) {
        selStart = cur.start
        selEnd = cur.end
      }
    } catch {
      /* ignore */
    }
  }

  // 钳制到新文本长度，避免越界又选出「下一段」
  const maxLen = normalized.length
  selStart = Math.min(selStart, maxLen)
  selEnd = Math.min(selEnd, maxLen)

  el.innerHTML = html || ""
  el.setAttribute("data-plain", sig)
  if (active && restore) {
    // 折叠：强制 collapse，清掉残留高亮
    if (selStart === selEnd) {
      setPlainCaretOffset(el, selStart)
    } else {
      setPlainSelection(el, selStart, selEnd)
    }
  }
}

export function PromptMentionInput({
  value,
  onChange,
  items,
  placeholder,
  className,
  disabled,
  registerClear,
  registerUndo,
  onCanUndoChange,
  mentionIds = [],
  onMentionIdsChange,
}: {
  value: string
  onChange: (next: string) => void
  items: SlotItem[]
  placeholder?: string
  className?: string
  disabled?: boolean
  /** 父组件注册清空函数，用于标题旁「清空」按钮 */
  registerClear?: (clear: (() => void) | null) => void
  /** 父组件注册撤回函数，用于标题旁「撤回」按钮 */
  registerUndo?: (undo: (() => void) | null) => void
  /** 撤回是否可用 */
  onCanUndoChange?: (canUndo: boolean) => void
  /** 按提示词中出现顺序保存每个 @图片引用对应的稳定图片 ID */
  mentionIds?: string[]
  onMentionIdsChange?: (ids: string[]) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuQuery, setMenuQuery] = useState("")
  const [menuIndex, setMenuIndex] = useState(0)
  const atPlainPosRef = useRef<number | null>(null)
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const [copiedMentionId, setCopiedMentionId] = useState<string | null>(null)
  const caretRef = useRef(0)
  const selEndRef = useRef(0)
  const lastValueRef = useRef(normalizeAt(value))
  const mentionIdsRef = useRef<string[]>(mentionIds.slice())
  const itemsRef = useRef(items)
  const composingRef = useRef(false)
  const selfEditRef = useRef(false)
  /** 用户正在拖选时，禁止任何重绘/抢焦点 */
  const selectingRef = useRef(false)
  const rememberSelection = useCallback((start: number, end: number = start) => {
    caretRef.current = start
    selEndRef.current = end
  }, [])

  const setOpenAtPos = useCallback((at: number | null) => {
    atPlainPosRef.current = at
  }, [])

  /** 提示词撤回栈（contentEditable 自绘会打断浏览器原生 Ctrl+Z） */
  const undoStackRef = useRef<Array<{ plain: string; caret: number }>>([])
  const applyingUndoRef = useRef(false)
  const onCanUndoChangeRef = useRef(onCanUndoChange)
  onCanUndoChangeRef.current = onCanUndoChange
  itemsRef.current = items
  mentionIdsRef.current = mentionIds.slice()

  const notifyCanUndo = useCallback((next: boolean) => {
    try {
      onCanUndoChangeRef.current?.(next)
    } catch {
      /* ignore */
    }
  }, [])

  const pushUndoSnapshot = useCallback(
    (plain: string, caret?: number) => {
      if (applyingUndoRef.current) return
      const snapPlain = normalizeAt(plain)
      const snapCaret = Math.max(0, Math.min(typeof caret === "number" ? caret : snapPlain.length, snapPlain.length))
      const stack = undoStackRef.current
      const last = stack[stack.length - 1]
      // 连续相同内容不重复入栈
      if (last && last.plain === snapPlain) return
      stack.push({ plain: snapPlain, caret: snapCaret })
      if (stack.length > 80) stack.shift()
      notifyCanUndo(stack.length > 0)
    },
    [notifyCanUndo],
  )

  const applyPlainToEditor = useCallback(
    (plain: string, caret: number) => {
      const el = editorRef.current
      const next = normalizeAt(plain)
      const nextCaret = Math.max(0, Math.min(caret, next.length))
      selectingRef.current = false
      rememberSelection(nextCaret, nextCaret)
      lastValueRef.current = next
      selfEditRef.current = true
      onChange(next)
      if (el) {
        paintEditor(
          el,
          next,
          itemsRef.current,
          mentionIdsRef.current,
          { start: nextCaret, end: nextCaret },
          { force: true, restoreSelection: true, trustSelection: true },
        )
        requestAnimationFrame(() => {
          const ed = editorRef.current
          if (!ed) return
          try {
            ed.focus()
            setPlainCaretOffset(ed, nextCaret)
            rememberSelection(nextCaret, nextCaret)
          } catch {
            /* ignore */
          }
        })
      }
      setMenuOpen(false)
      setOpenAtPos(null)
      setMenuQuery("")
    },
    [onChange, rememberSelection, setOpenAtPos],
  )

  const performUndo = useCallback(() => {
    const stack = undoStackRef.current
    if (!stack.length) return
    const prev = stack.pop()!
    notifyCanUndo(stack.length > 0)
    applyingUndoRef.current = true
    try {
      applyPlainToEditor(prev.plain, prev.caret)
    } finally {
      // 下一帧再允许入栈，避免 apply 过程中的 onChange 回写把刚恢复的状态再压进去
      requestAnimationFrame(() => {
        applyingUndoRef.current = false
      })
    }
  }, [applyPlainToEditor, notifyCanUndo])


  const filtered = useMemo(() => {
    const rows = items.map((it, idx) => ({ it, n: idx + 1, label: `图片${idx + 1}` }))
    const q = menuQuery.trim().toLowerCase()
    // 刚输入 @ 或查询为空：始终列出全部参考图
    if (!q) return rows
    const matched = rows.filter((row) => {
      const label = row.label.toLowerCase()
      return (
        label.includes(q) ||
        String(row.n) === q ||
        String(row.n).startsWith(q) ||
        `图片${row.n}`.includes(q) ||
        q === "图" ||
        q === "图片" ||
        q === "tu"
      )
    })
    // 过滤无结果时回退全部，避免「输入了 @ 却看不到图」
    return matched.length > 0 ? matched : rows
  }, [items, menuQuery])

  /** 从 Range 取第一个有效客户区矩形 */
  const firstClientRect = useCallback((range: Range): DOMRect | null => {
    try {
      const rects = range.getClientRects()
      if (rects && rects.length > 0) {
        const r = rects[0]
        if (r && (r.width > 0 || r.height > 0 || r.top !== 0 || r.left !== 0)) return r
      }
      const b = range.getBoundingClientRect()
      if (b && (b.width > 0 || b.height > 0 || b.top !== 0 || b.left !== 0)) return b
    } catch {
      /* ignore */
    }
    return null
  }, [])

  /**
   * 量 plain 偏移处的视口矩形。
   * 优先：不改 DOM 的 range 矩形；失败再插 1px 探针（测完立刻移除并恢复选区）。
   */
  const measurePlainOffsetRect = useCallback(
    (plainOffset: number): DOMRect | null => {
      const editor = editorRef.current
      if (!editor) return null
      const saved = (() => {
        try {
          return getPlainSelection(editor)
        } catch {
          return null
        }
      })()
      try {
        const point = findPlainPoint(editor, Math.max(0, plainOffset))
        if (!point) return null
        const range = document.createRange()
        try {
          range.setStart(point.node, point.offset)
          range.collapse(true)
        } catch {
          return null
        }

        let rect = firstClientRect(range)
        if (rect) return rect

        // 折叠 caret 无矩形：短探针
        const marker = document.createElement("span")
        marker.textContent = "​"
        marker.setAttribute("data-caret-probe", "1")
        marker.style.cssText =
          "display:inline-block;width:1px;height:1em;padding:0;margin:0;border:0;overflow:hidden;vertical-align:baseline;"
        try {
          range.insertNode(marker)
          rect = marker.getBoundingClientRect()
        } finally {
          const markerParent = marker.parentNode
          if (markerParent) markerParent.removeChild(marker)
          try {
            markerParent?.normalize()
          } catch {
            /* ignore */
          }
          // 恢复选区，避免探针打乱拖选/光标
          if (saved) {
            try {
              setPlainSelection(editor, saved.start, saved.end)
            } catch {
              try {
                setPlainCaretOffset(editor, plainOffset)
              } catch {
                /* ignore */
              }
            }
          } else {
            try {
              setPlainCaretOffset(editor, plainOffset)
            } catch {
              /* ignore */
            }
          }
        }
        if (rect && (rect.width > 0 || rect.height > 0 || rect.top !== 0 || rect.left !== 0)) {
          return rect
        }
      } catch {
        /* ignore */
      }
      return null
    },
    [firstClientRect],
  )

  const updateMenuPosition = useCallback(() => {
    const wrap = wrapRef.current
    const editor = editorRef.current
    if (!wrap) return

    const vw = typeof window !== "undefined" ? window.innerWidth : 1200
    const vh = typeof window !== "undefined" ? window.innerHeight : 800
    const pad = 8
    const editorRect = editor?.getBoundingClientRect()
    const menuWidth = Math.min(
      Math.max(editor?.clientWidth || wrap.getBoundingClientRect().width || 240, 220),
      Math.min(320, vw - pad * 2),
    )

    // 视口坐标：菜单 portal 到 body + position:fixed，不受父级 transform 影响
    let caretRect: DOMRect | null = null

    // 1) 未完成 @ 的字符位置（最准）
    const atPos = atPlainPosRef.current
    if (atPos != null && atPos >= 0) {
      caretRect = measurePlainOffsetRect(atPos)
      // 也试 @ 后一格（光标通常在 @ 后）
      if (!caretRect) caretRect = measurePlainOffsetRect(atPos + 1)
    }

    // 2) 当前选区末端
    if (!caretRect && editor) {
      try {
        const sel = window.getSelection()
        if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
          const r = sel.getRangeAt(0).cloneRange()
          if (!r.collapsed) r.collapse(false)
          caretRect = firstClientRect(r)
          if (!caretRect) {
            const plainSel = getPlainSelection(editor)
            caretRect = measurePlainOffsetRect(plainSel.end)
          }
        }
      } catch {
        /* ignore */
      }
    }

    // 3) 编辑器左上内侧
    if (!caretRect && editorRect) {
      caretRect = new DOMRect(editorRect.left + 16, editorRect.top + 16, 0, 18)
    }
    if (!caretRect) {
      const wr = wrap.getBoundingClientRect()
      caretRect = new DOMRect(wr.left + 16, wr.top + 48, 0, 18)
    }

    const estH = Math.min(5, Math.max(1, itemsRef.current.length || 1)) * 52 + 16
    const gap = 6

    // 默认贴在 @ / 光标正下方
    let menuTop = caretRect.bottom + gap
    // 下方不够 → 翻到上方
    if (menuTop + Math.min(estH, 260) > vh - pad) {
      const above = caretRect.top - gap - Math.min(estH, 260)
      if (above >= pad) menuTop = above
      else menuTop = Math.max(pad, vh - pad - Math.min(estH, 260))
    }

    // 水平：从 @ 左缘展开，右溢出则左移
    let menuLeft = caretRect.left
    if (menuLeft + menuWidth > vw - pad) menuLeft = Math.max(pad, vw - pad - menuWidth)
    if (menuLeft < pad) menuLeft = pad

    // 尽量别超出编辑器右边界太多（仍允许略宽）
    if (editorRect && menuLeft < editorRect.left - 4) {
      menuLeft = Math.max(pad, editorRect.left)
    }

    setMenuPos({
      top: menuTop,
      left: menuLeft,
      width: menuWidth,
    })
  }, [measurePlainOffsetRect, firstClientRect])

  const openMenuAt = useCallback(
    (at: number, query: string) => {
      setOpenAtPos(at)
      // 方向键触发的重新检测仍属于同一个查询，不能把用户刚选中的索引重置为第一项。
      if (!menuOpen || menuQuery !== query) setMenuIndex(0)
      setMenuQuery(query)
      setMenuOpen(true)
      // 连续两帧：等 @ 进 DOM / 布局稳定后再量
      requestAnimationFrame(() => {
        updateMenuPosition()
        requestAnimationFrame(() => updateMenuPosition())
      })
    },
    [menuOpen, menuQuery, updateMenuPosition, setOpenAtPos],
  )

  /** 判断 plain[at..caret) 是否是「未完成的 @ 查询」（不是已完成的 @图片N） */
  const isOpenAtQuery = useCallback((plain: string, at: number, caret: number) => {
    if (at < 0 || at >= plain.length) return false
    if (plain[at] !== "@") return false
    if (at > 0 && /[A-Za-z0-9_]/.test(plain[at - 1] || "")) return false
    if (caret < at + 1) return false
    const frag = plain.slice(at + 1, caret)
    // 已是完整 mention，不算 open
    if (/^图片\d+$/.test(frag)) return false
    // 查询中出现空白或过长 → 结束
    if (/\s/.test(frag) || frag.length > 16) return false
    return true
  }, [])

  const detectAtMenu = useCallback(
    (plain: string, caret: number) => {
      const src = normalizeAt(plain)
      const before = src.slice(0, caret)
      // 从光标往前找「未完成的 @query」，跳过已完成的 @图片N
      // 注意：lastIndexOf(x, -1) 在 JS 里等价于从 0 搜，at===0 时绝不能再 lastIndexOf("@", -1)
      let at = before.lastIndexOf("@")
      while (at >= 0) {
        if (isOpenAtQuery(src, at, caret)) {
          openMenuAt(at, before.slice(at + 1))
          return
        }
        // 若是完整 @图片N，继续往前找更早的 open @
        const frag = before.slice(at + 1)
        const completed = frag.match(/^图片\d+/)
        if (completed && at + 1 + completed[0].length <= caret) {
          if (at <= 0) break
          at = before.lastIndexOf("@", at - 1)
          continue
        }
        break
      }
      setMenuOpen(false)
      setOpenAtPos(null)
    },
    [openMenuAt, isOpenAtQuery, setOpenAtPos],
  )

  // 外部 value / items 变化时重绘；自己输入触发的 onChange 跳过一轮，避免抢光标
  useLayoutEffect(() => {
    const el = editorRef.current
    if (!el) return
    if (composingRef.current) return
    if (selectingRef.current) return
    if (selfEditRef.current) {
      selfEditRef.current = false
      // 自己改的内容：以 rememberSelection 为准（删除后已是折叠光标）
      const plain = normalizeAt(value)
      const wantStart = caretRef.current
      const wantEnd = selEndRef.current
      // 删除/插入后若仍是折叠光标，强制信任它，避免 DOM 残留 range 被「保留」
      if (wantStart === wantEnd) {
        if (/@图片\d+/.test(plain) || el.getAttribute("data-plain") !== `${plain}\n::\n${items.map((it) => `${it.id}:${it.previewUrl || ""}`).join("|")}`) {
          paintEditor(
            el,
            plain,
            items,
            mentionIdsRef.current,
            { start: wantStart, end: wantEnd },
            { force: true, restoreSelection: true, trustSelection: true },
          )
        } else if (document.activeElement === el) {
          setPlainCaretOffset(el, wantStart)
        }
      } else if (/@图片\d+/.test(plain)) {
        paintEditor(
          el,
          plain,
          items,
          mentionIdsRef.current,
          { start: wantStart, end: wantEnd },
          { restoreSelection: true, trustSelection: true },
        )
      }
      lastValueRef.current = plain
      return
    }
    // 外部写入：若用户正在选区且内容没变，先别动 DOM
    if (document.activeElement === el) {
      const cur = getPlainSelection(el)
      const nextPlain = normalizeAt(value)
      if (cur.start !== cur.end && nextPlain === lastValueRef.current) {
        rememberSelection(cur.start, cur.end)
        return
      }
      // 内容变了：用记忆光标（通常是折叠），不要把旧选区套到新文本上
      const start = caretRef.current
      const end = selEndRef.current
      const useSel =
        start === end
          ? { start, end }
          : nextPlain === lastValueRef.current
            ? cur
            : { start, end: start }
      rememberSelection(useSel.start, useSel.end)
      paintEditor(el, value, items, mentionIdsRef.current, useSel, {
        force: nextPlain !== lastValueRef.current,
        restoreSelection: true,
        trustSelection: true,
      })
    } else {
      paintEditor(
        el,
        value,
        items,
        mentionIdsRef.current,
        { start: caretRef.current, end: caretRef.current },
        { restoreSelection: false },
      )
    }
    const synced = normalizeAt(value)
    if (synced !== lastValueRef.current) {
      // 外部写入新内容：撤回栈对新任务无意义
      undoStackRef.current = []
      notifyCanUndo(false)
    }
    lastValueRef.current = synced
  }, [value, items, rememberSelection, notifyCanUndo])

  const readEditor = useCallback(() => {
    const el = editorRef.current
    if (!el) return { plain: "", caret: 0, selStart: 0, selEnd: 0 }
    const plain = htmlRootToPlain(el)
    const sel = getPlainSelection(el)
    return { plain, caret: sel.start, selStart: sel.start, selEnd: sel.end }
  }, [])

  const handlePaste = useCallback((event: ReactClipboardEvent<HTMLDivElement>) => {
    const html = event.clipboardData.getData("text/html")
    const pasted = pastedHtmlToPrompt(html, itemsRef.current)
    if (!pasted) return
    event.preventDefault()

    const current = readEditor()
    const plain = normalizeAt(current.plain)
    const start = current.selStart
    const end = current.selEnd
    const next = `${plain.slice(0, start)}${pasted.text}${plain.slice(end)}`
    const beforeCount = countPromptMentions(plain.slice(0, start))
    const removedCount = countPromptMentions(plain.slice(start, end))
    const nextMentionIds = mentionIdsRef.current.slice()
    nextMentionIds.splice(beforeCount, removedCount, ...pasted.mentionIds)

    const nextCaret = start + pasted.text.length
    pushUndoSnapshot(plain, start)
    mentionIdsRef.current = nextMentionIds
    onMentionIdsChange?.(nextMentionIds)
    rememberSelection(nextCaret, nextCaret)
    lastValueRef.current = next
    selfEditRef.current = true
    onChange(next)
    paintEditor(
      editorRef.current!,
      next,
      itemsRef.current,
      nextMentionIds,
      { start: nextCaret, end: nextCaret },
      { force: true, restoreSelection: true, trustSelection: true },
    )
  }, [onChange, onMentionIdsChange, pushUndoSnapshot, readEditor, rememberSelection])

  const emitFromEditor = useCallback(
    (opts?: { fromInput?: boolean }) => {
      const el = editorRef.current
      if (!el || composingRef.current) return
      // 拖选过程中：只记选区，绝不重绘
      if (selectingRef.current && !opts?.fromInput) {
        try {
          const sel = getPlainSelection(el)
          rememberSelection(sel.start, sel.end)
        } catch {
          /* ignore */
        }
        return
      }

      let { plain, selStart, selEnd } = readEditor()
      rememberSelection(selStart, selEnd)

      // 有非折叠选区时：不要 paint、不要因 click/keyup 打断选区
      const hasRange = selStart !== selEnd
      if (hasRange && !opts?.fromInput) {
        // 仅关闭 @ 菜单（选区中不弹）
        setMenuOpen(false)
        setOpenAtPos(null)
        return
      }

      // 浏览器删文本后可能残留 contenteditable=false 的空壳 / 孤立 chip
      const chips = el.querySelectorAll("[data-mention]")
      const domMentionIds = htmlRootMentionIds(el)
      const matches = Array.from(plain.matchAll(/@图片(\d+)/g))
      const nextMentionIds = matches.map((match, index) =>
        domMentionIds[index] ||
        mentionIdsRef.current[index] ||
        itemsRef.current[Number(match[1]) - 1]?.id ||
        "",
      )
      if (nextMentionIds.join("|") !== mentionIdsRef.current.join("|")) {
        mentionIdsRef.current = nextMentionIds
        onMentionIdsChange?.(nextMentionIds)
      }
      if (!plain.trim() && chips.length > 0) {
        el.innerHTML = ""
        plain = ""
        rememberSelection(0, 0)
        selStart = 0
        selEnd = 0
      }

      // 内容变化时：补 chip / 同步 DOM（折叠光标）
      const contentChanged = plain !== lastValueRef.current
      if (contentChanged && selStart === selEnd) {
        // 浏览器原生删除后：折叠光标并信任位置，防止残留高亮框住下一段
        paintEditor(
          el,
          plain,
          itemsRef.current,
          mentionIdsRef.current,
          { start: selStart, end: selEnd },
          { force: true, restoreSelection: true, trustSelection: true },
        )
        rememberSelection(selStart, selEnd)
      }

      if (contentChanged) {
        // 入栈「改之前」的内容，供撤回
        pushUndoSnapshot(lastValueRef.current, caretRef.current)
        lastValueRef.current = plain
        selfEditRef.current = true
        onChange(plain)
      }

      // 折叠光标才检测 @ 菜单
      if (selStart === selEnd) {
        detectAtMenu(plain, selStart)
      } else {
        setMenuOpen(false)
        setOpenAtPos(null)
      }
    },
    [onChange, onMentionIdsChange, detectAtMenu, readEditor, rememberSelection, setOpenAtPos, pushUndoSnapshot],
  )

  const insertMention = useCallback(
    (n: number, opts?: { forceInsert?: boolean }) => {
      const el = editorRef.current
      if (!el) return
      selectingRef.current = false

      // 优先读当前选区；若焦点已离开（点了工具栏按钮），用上次记录的 caret
      let plain: string
      let selStart: number
      let selEnd: number
      if (document.activeElement === el) {
        const cur = readEditor()
        plain = normalizeAt(cur.plain)
        selStart = cur.selStart
        selEnd = cur.selEnd
        rememberSelection(selStart, selEnd)
      } else {
        plain = normalizeAt(lastValueRef.current || htmlRootToPlain(el))
        selStart = Math.max(0, Math.min(caretRef.current, plain.length))
        selEnd = Math.max(selStart, Math.min(selEndRef.current || selStart, plain.length))
      }
      const caret = selStart === selEnd ? selStart : selEnd

      const token = `@图片${n}`

      // 仅当存在「未完成的 @query」时才替换该段；否则在光标/选区后插入
      // 绝不能 lastIndexOf("@") 误伤已有的 @图片N chip
      // forceInsert：快捷 chip 按钮强制在光标后插入，不替换
      let replaceAt: number | null = null
      if (!opts?.forceInsert && selStart === selEnd) {
        const openAt = atPlainPosRef.current
        if (openAt != null && openAt >= 0 && isOpenAtQuery(plain, openAt, caret)) {
          replaceAt = openAt
        } else {
          const before = plain.slice(0, caret)
          let at = before.lastIndexOf("@")
          while (at >= 0) {
            if (isOpenAtQuery(plain, at, caret)) {
              replaceAt = at
              break
            }
            const frag = before.slice(at + 1)
            const completed = frag.match(/^图片\d+/)
            if (completed && at + 1 + completed[0].length <= caret) {
              // at===0 时 lastIndexOf("@", -1) 仍会命中 0 → 死循环卡死页面
              if (at <= 0) break
              at = before.lastIndexOf("@", at - 1)
              continue
            }
            break
          }
        }
      }

      let next: string
      let nextCaret: number
      if (replaceAt != null) {
        const head = plain.slice(0, replaceAt)
        const tail = plain.slice(caret)
        next = `${head}${token} ${tail}`
        nextCaret = head.length + token.length + 1
      } else if (selStart !== selEnd) {
        // 有选区：用 mention 替换选中段
        const head = plain.slice(0, selStart)
        const tail = plain.slice(selEnd)
        const needSpace = head.length > 0 && !/[\s\n]$/.test(head)
        const piece = `${needSpace ? " " : ""}${token} `
        next = `${head}${piece}${tail}`
        nextCaret = head.length + piece.length
      } else {
        const head = plain.slice(0, caret)
        const tail = plain.slice(caret)
        // 光标前若不是空白，自动补一个空格，避免粘在汉字后
        const needSpace = head.length > 0 && !/[\s\n]$/.test(head)
        const piece = `${needSpace ? " " : ""}${token} `
        next = `${head}${piece}${tail}`
        nextCaret = head.length + piece.length
      }

      pushUndoSnapshot(plain, selStart)
      const mentionId = itemsRef.current[n - 1]?.id
      if (mentionId) {
        const insertionStart = replaceAt != null ? replaceAt : selStart
        const beforeCount = countPromptMentions(plain.slice(0, insertionStart))
        const removedCount = replaceAt != null ? 0 : countPromptMentions(plain.slice(selStart, selEnd))
        const nextMentionIds = mentionIdsRef.current.slice()
        nextMentionIds.splice(beforeCount, removedCount, mentionId)
        mentionIdsRef.current = nextMentionIds
        onMentionIdsChange?.(nextMentionIds)
      }
      rememberSelection(nextCaret, nextCaret)
      lastValueRef.current = next
      selfEditRef.current = true
      onChange(next)
      setMenuOpen(false)
      setOpenAtPos(null)
      setMenuQuery("")
      paintEditor(
        el,
        next,
        itemsRef.current,
        mentionIdsRef.current,
        { start: nextCaret, end: nextCaret },
        { force: true, restoreSelection: true },
      )
      requestAnimationFrame(() => {
        el.focus()
        setPlainCaretOffset(el, nextCaret)
      })
    },
    [onChange, onMentionIdsChange, readEditor, isOpenAtQuery, setOpenAtPos, rememberSelection, pushUndoSnapshot],
  )

  const copyMention = useCallback(async (item: SlotItem, index: number) => {
    const token = `@图片${index + 1}`
    const html = `<span data-image-id="${escapeHtml(item.id)}">${token}</span>`
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([token], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          }),
        ])
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(token)
      } else {
        const ta = document.createElement("textarea")
        ta.value = token
        ta.style.position = "fixed"
        ta.style.left = "-9999px"
        document.body.appendChild(ta)
        ta.select()
        document.execCommand("copy")
        document.body.removeChild(ta)
      }
      setCopiedMentionId(item.id)
      window.setTimeout(() => setCopiedMentionId((current) => current === item.id ? null : current), 1400)
    } catch {
      // 剪贴板权限不足时不打断编辑。
    }
  }, [])

  /** 工具栏按钮：强制打开引用菜单（列出全部参考图） */
  const openPicker = useCallback(() => {
    const el = editorRef.current
    if (!el) return

    // 先记住光标，再 focus，避免 focus 把 caret 拉到末尾
    let plain: string
    let caret: number
    if (document.activeElement === el) {
      const cur = readEditor()
      plain = normalizeAt(cur.plain)
      caret = cur.caret
    } else {
      plain = normalizeAt(lastValueRef.current || htmlRootToPlain(el))
      caret = Math.max(0, Math.min(caretRef.current, plain.length))
    }
    const before = plain.slice(0, caret)

    // 已有未完成 @query → 直接打开，query 清空以展示全部图
    let openAt = -1
    let at = before.lastIndexOf("@")
    while (at >= 0) {
      if (isOpenAtQuery(plain, at, caret)) {
        openAt = at
        break
      }
      const frag = before.slice(at + 1)
      const completed = frag.match(/^图片\d+/)
      if (completed && at + 1 + completed[0].length <= caret) {
        // at===0 时 lastIndexOf("@", -1) 仍会命中 0 → 死循环卡死页面
        if (at <= 0) break
        at = before.lastIndexOf("@", at - 1)
        continue
      }
      break
    }

    if (openAt >= 0) {
      el.focus()
      openMenuAt(openAt, "")
      requestAnimationFrame(() => setPlainCaretOffset(el, caret))
      return
    }

    // 否则在光标处插入 @ 并弹出全部图片
    const next = `${before}@${plain.slice(caret)}`
    const nextCaret = before.length + 1
    pushUndoSnapshot(plain, caret)
    rememberSelection(nextCaret, nextCaret)
    lastValueRef.current = next
    selfEditRef.current = true
    onChange(next)
    paintEditor(
      el,
      next,
      itemsRef.current,
      mentionIdsRef.current,
      { start: nextCaret, end: nextCaret },
      { force: true, restoreSelection: true },
    )
    openMenuAt(before.length, "")
    requestAnimationFrame(() => {
      el.focus()
      setPlainCaretOffset(el, nextCaret)
    })
  }, [onChange, openMenuAt, readEditor, isOpenAtQuery, rememberSelection, pushUndoSnapshot])

  const clearAllContent = useCallback(() => {
    const el = editorRef.current
    if (!el) return
    selectingRef.current = false
    const prevPlain = normalizeAt(lastValueRef.current || htmlRootToPlain(el))
    if (prevPlain) pushUndoSnapshot(prevPlain, caretRef.current)
    el.innerHTML = ""
    el.setAttribute("data-plain", "\n::\n" + itemsRef.current.map((it) => `${it.id}:${it.previewUrl || ""}`).join("|"))
    rememberSelection(0, 0)
    lastValueRef.current = ""
    selfEditRef.current = true
    onChange("")
    setMenuOpen(false)
    setOpenAtPos(null)
    setMenuQuery("")
    // 保持焦点
    requestAnimationFrame(() => {
      el.focus()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(true)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
    })
  }, [onChange, setOpenAtPos, rememberSelection, pushUndoSnapshot])

  /** 删除当前选中的 plain 片段（含整颗 mention chip） */
  const deleteSelectionRange = useCallback(() => {
    const el = editorRef.current
    if (!el) return false
    selectingRef.current = false
    const plain = normalizeAt(htmlRootToPlain(el))
    // 优先用记忆中的选区（keydown 瞬间更稳），再回退 DOM 选区
    let selStart = caretRef.current
    let selEnd = selEndRef.current
    try {
      const live = getPlainSelection(el)
      if (live.start !== live.end) {
        selStart = live.start
        selEnd = live.end
      }
    } catch {
      /* ignore */
    }
    if (selStart === selEnd) return false
    if (selStart > selEnd) {
      const t = selStart
      selStart = selEnd
      selEnd = t
    }
    const next = `${plain.slice(0, selStart)}${plain.slice(selEnd)}`
    const nextCaret = Math.min(selStart, next.length)
    pushUndoSnapshot(plain, selStart)
    // 关键：删除后必须折叠，且信任这个光标；绝不能保留旧 range
    rememberSelection(nextCaret, nextCaret)
    lastValueRef.current = next
    selfEditRef.current = true
    onChange(next)
    paintEditor(
      el,
      next,
      itemsRef.current,
      mentionIdsRef.current,
      { start: nextCaret, end: nextCaret },
      { force: true, restoreSelection: true, trustSelection: true },
    )
    // 再清一次浏览器选区高亮，防止「框住下一段」
    requestAnimationFrame(() => {
      const ed = editorRef.current
      if (!ed) return
      try {
        ed.focus()
        setPlainCaretOffset(ed, nextCaret)
        rememberSelection(nextCaret, nextCaret)
      } catch {
        /* ignore */
      }
    })
    setMenuOpen(false)
    setOpenAtPos(null)
    return true
  }, [onChange, rememberSelection, setOpenAtPos, pushUndoSnapshot])

  useEffect(() => {
    if (!registerClear) return
    registerClear(clearAllContent)
    return () => registerClear(null)
  }, [registerClear, clearAllContent])

  useEffect(() => {
    if (!registerUndo) return
    registerUndo(performUndo)
    return () => registerUndo(null)
  }, [registerUndo, performUndo])

  // 挂载时同步一次 canUndo
  useEffect(() => {
    notifyCanUndo(undoStackRef.current.length > 0)
  }, [notifyCanUndo])

  const selectionCoversAll = useCallback(() => {
    const el = editorRef.current
    const sel = window.getSelection()
    if (!el || !sel || sel.rangeCount === 0) return false
    const plain = htmlRootToPlain(el)
    if (!plain) return false
    // 选区覆盖整个编辑器，或纯文本视角已全选
    try {
      if (sel.isCollapsed) return false
      const range = sel.getRangeAt(0)
      if (!el.contains(range.commonAncestorContainer)) return false
      // 用前后 plain 长度判断是否几乎全选
      const pre = range.cloneRange()
      pre.selectNodeContents(el)
      pre.setEnd(range.startContainer, range.startOffset)
      const beforeLen = htmlRootToPlain(
        (() => {
          const d = document.createElement("div")
          d.appendChild(pre.cloneContents())
          return d
        })(),
      ).length
      const mid = document.createElement("div")
      mid.appendChild(range.cloneContents())
      const selectedLen = htmlRootToPlain(mid).length
      // 允许首尾空白误差
      return selectedLen >= Math.max(1, plain.length - 1) || beforeLen === 0 && selectedLen >= plain.length * 0.9
    } catch {
      return false
    }
  }, [])

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const el = editorRef.current
    const isMod = e.metaKey || e.ctrlKey

    // Ctrl/Cmd + Z：撤回（自定义编辑器必须自管历史）
    if (isMod && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
      e.preventDefault()
      e.stopPropagation()
      performUndo()
      return
    }

    // Ctrl/Cmd + A：显式全选（含 mention chip）
    if (isMod && (e.key === "a" || e.key === "A")) {
      if (!el) return
      e.preventDefault()
      selectingRef.current = false
      const range = document.createRange()
      range.selectNodeContents(el)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      try {
        const plainLen = htmlRootToPlain(el).length
        rememberSelection(0, plainLen)
      } catch {
        /* ignore */
      }
      setMenuOpen(false)
      return
    }

    // 有选区时 Backspace/Delete：按 plain 范围删除（含 chip），删完强制折叠光标
    if ((e.key === "Backspace" || e.key === "Delete") && el) {
      // 先记下当前选区，防止 preventDefault 前后 DOM 抖动
      try {
        const live = getPlainSelection(el)
        rememberSelection(live.start, live.end)
      } catch {
        /* ignore */
      }
      if (selectionCoversAll()) {
        e.preventDefault()
        e.stopPropagation()
        clearAllContent()
        return
      }
      try {
        const selStart = caretRef.current
        const selEnd = selEndRef.current
        if (selStart !== selEnd) {
          e.preventDefault()
          e.stopPropagation()
          deleteSelectionRange()
          return
        }
      } catch {
        /* fall through */
      }
      if (isMod && e.key === "Backspace") {
        e.preventDefault()
        clearAllContent()
        return
      }
      const plain = htmlRootToPlain(el)
      if (!plain && el.querySelector("[data-mention]")) {
        e.preventDefault()
        clearAllContent()
        return
      }
    }

    // 半角 @ / 部分键盘 Shift+2
    if (e.key === "@" || (e.code === "Digit2" && e.shiftKey)) {
      requestAnimationFrame(() => emitFromEditor({ fromInput: true }))
    }
    // 全角 ＠ 在部分输入法下 key 可能是 Process，靠 input 检测

    if (!menuOpen) return
    if (e.key === "ArrowDown") {
      e.preventDefault()
      if (filtered.length) setMenuIndex((i) => (i + 1) % filtered.length)
      return
    }
    if (e.key === "ArrowUp") {
      e.preventDefault()
      if (filtered.length) setMenuIndex((i) => (i - 1 + filtered.length) % filtered.length)
      return
    }
    if ((e.key === "Enter" || e.key === "Tab") && filtered.length > 0) {
      e.preventDefault()
      insertMention(filtered[menuIndex]?.n)
      return
    }
    if (e.key === "Escape") {
      e.preventDefault()
      setMenuOpen(false)
    }
  }

  const onBeforeInput = (e: FormEvent<HTMLDivElement>) => {
    const ne = e.nativeEvent as InputEvent
    const inputType = String(ne.inputType || "")
    // 拦截浏览器原生「删选区」：统一走 plain 删除，避免删完高亮粘到下一段
    if (
      inputType === "deleteContentBackward" ||
      inputType === "deleteContentForward" ||
      inputType === "deleteByCut" ||
      inputType === "deleteByDrag"
    ) {
      const el = editorRef.current
      if (el) {
        try {
          const sel = getPlainSelection(el)
          rememberSelection(sel.start, sel.end)
          if (sel.start !== sel.end) {
            e.preventDefault()
            deleteSelectionRange()
            return
          }
        } catch {
          /* ignore */
        }
      }
    }
    const data = ne.data || ""
    if (data === "@" || data === "＠") {
      requestAnimationFrame(() => emitFromEditor({ fromInput: true }))
    }
  }

  useEffect(() => {
    if (!menuOpen) return
    const onScroll = () => updateMenuPosition()
    window.addEventListener("resize", onScroll)
    window.addEventListener("scroll", onScroll, true)
    return () => {
      window.removeEventListener("resize", onScroll)
      window.removeEventListener("scroll", onScroll, true)
    }
  }, [menuOpen, updateMenuPosition])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (ev: MouseEvent) => {
      const t = ev.target as Node
      if (wrapRef.current?.contains(t)) return
      if (document.getElementById("ff-mention-menu")?.contains(t)) return
      setMenuOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [menuOpen])

  return (
    <div ref={wrapRef} className="relative space-y-2 overflow-visible">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={openPicker}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground shadow-sm",
            "hover:border-primary/40 hover:bg-primary/5 hover:text-primary",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <AtSign className="h-3.5 w-3.5" />
          引用图片
        </button>
        {items.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {items.map((it, idx) => (
              <div key={it.id} className="inline-flex items-center rounded-full border border-border/70 bg-muted/40 py-0.5 pl-0.5 text-[11px] font-medium text-foreground">
                <button
                  type="button"
                  disabled={disabled}
                  // mousedown 阻止默认，避免抢走编辑器焦点/选区；在当前光标后插入
                  onMouseDown={(e) => {
                    e.preventDefault()
                    insertMention(idx + 1, { forceInsert: true })
                  }}
                  className="inline-flex items-center gap-1 rounded-l-full py-0.5 pr-1.5 hover:bg-primary/10"
                  title={`在光标处插入 @图片${idx + 1}`}
                >
                  <img src={it.previewUrl} alt="" className="h-5 w-5 rounded-full object-cover" />
                  图片{idx + 1}
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`复制 @图片${idx + 1}`}
                  title={`复制 @图片${idx + 1}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void copyMention(it, idx)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-r-full text-muted-foreground hover:bg-primary/10 hover:text-primary"
                >
                  {copiedMentionId === it.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-placeholder={placeholder || ""}
        onInput={() => {
          selectingRef.current = false
          emitFromEditor({ fromInput: true })
        }}
        onPaste={handlePaste}
        onKeyUp={(e) => {
          // ArrowDown/ArrowUp 已在 keydown 中更新菜单索引，抬键时不要再次检测并重置菜单。
          if (menuOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) return
          // 方向键扩展选区时不要重绘
          if (e.shiftKey) {
            try {
              const ed = editorRef.current
              if (ed) {
                const sel = getPlainSelection(ed)
                rememberSelection(sel.start, sel.end)
                if (sel.start !== sel.end) {
                  setMenuOpen(false)
                  return
                }
              }
            } catch {
              /* ignore */
            }
          }
          emitFromEditor()
        }}
        onClick={() => {
          // 单击落点：结束拖选标记后同步
          selectingRef.current = false
          emitFromEditor()
        }}
        onMouseDown={() => {
          selectingRef.current = true
        }}
        onMouseUp={() => {
          selectingRef.current = false
          const ed = editorRef.current
          if (!ed) return
          try {
            const sel = getPlainSelection(ed)
            rememberSelection(sel.start, sel.end)
            // 有选区就保持，不要 paint
            if (sel.start !== sel.end) {
              setMenuOpen(false)
              setOpenAtPos(null)
              return
            }
          } catch {
            /* ignore */
          }
          emitFromEditor()
        }}
        onSelect={() => {
          const ed = editorRef.current
          if (!ed) return
          try {
            const sel = getPlainSelection(ed)
            rememberSelection(sel.start, sel.end)
            if (sel.start !== sel.end) {
              setMenuOpen(false)
              setOpenAtPos(null)
            }
          } catch {
            /* ignore */
          }
        }}
        onBlur={() => {
          selectingRef.current = false
        }}
        onKeyDown={onKeyDown}
        onBeforeInput={onBeforeInput}
        onCompositionStart={() => {
          composingRef.current = true
        }}
        onCompositionEnd={() => {
          composingRef.current = false
          selectingRef.current = false
          emitFromEditor({ fromInput: true })
        }}
        className={cn(
          "min-h-[6.5rem] w-full whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm outline-none",
          "focus:border-primary focus-visible:shadow-[var(--focus-ring)]",
          "[&:empty]:before:pointer-events-none [&:empty]:before:text-muted-foreground [&:empty]:before:content-[attr(data-placeholder)]",
          "select-text",
          disabled && "pointer-events-none opacity-60",
          className,
        )}
      />

      {menuOpen &&
        menuPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id="ff-mention-menu"
            className="overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            style={{
              position: "fixed",
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              zIndex: 9999,
            }}
          >
            {!items.length ? (
              <div className="px-3 py-3 text-xs text-muted-foreground">
                请先在上方上传参考图，再引用
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-3 py-3 text-xs text-muted-foreground">没有匹配的图片</div>
            ) : (
              <ul className="max-h-64 overflow-y-auto py-1">
                {filtered.map((row, i) => (
                  <li key={row.it.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        insertMention(row.n)
                      }}
                      className={cn(
                        "flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm transition-colors",
                        i === menuIndex
                          ? "bg-primary/10 text-foreground"
                          : "text-foreground/90 hover:bg-muted/60",
                      )}
                    >
                      <img
                        src={row.it.previewUrl}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-border/60"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{row.label}</div>
                        <div className="text-[11px] text-muted-foreground">点击插入 @{row.label}</div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}

export function remapPromptMentions(
  prompt: string,
  oldItems: SlotItem[],
  newItems: SlotItem[],
): string {
  const src = normalizeAt(prompt)
  if (!src.includes("@图片")) return src
  const idToOldN = new Map(oldItems.map((it, i) => [it.id, i + 1]))
  const idToNewN = new Map(newItems.map((it, i) => [it.id, i + 1]))
  const oldIds = new Set(oldItems.map((it) => it.id))
  const oldNToNewN = new Map<number, number | null>()
  for (const [id, oldN] of idToOldN) {
    const mapped = idToNewN.get(id)
    if (mapped != null) {
      oldNToNewN.set(oldN, mapped)
      continue
    }
    // 上传新图后拖到原位置再删除旧图：同位置若是新 ID，保留原 @图片引用。
    const replacement = newItems[oldN - 1]
    oldNToNewN.set(oldN, replacement && !oldIds.has(replacement.id) ? oldN : null)
  }
  // 新图被拖到旧图的位置时，先把该位置的引用绑定到新图。
  // 否则排序阶段会让 @图片1 先跟着旧图变成 @图片2，随后删除旧图就无法恢复。
  newItems.forEach((item, index) => {
    if (!oldIds.has(item.id) && oldItems[index]) {
      oldNToNewN.set(index + 1, index + 1)
    }
  })
  return src
    .replace(/@图片(\d+)/g, (_full, num) => {
      const oldN = Number(num)
      const mapped = oldNToNewN.has(oldN) ? oldNToNewN.get(oldN) : null
      if (mapped == null) return ""
      return `@图片${mapped}`
    })
    .replace(/[ \t]{2,}/g, " ")
}

/** 按提示词中每次出现的稳定图片 ID，重新计算当前显示编号。 */
export function remapPromptMentionsByIds(
  prompt: string,
  mentionIds: string[],
  items: SlotItem[],
): string {
  let ordinal = 0
  return normalizeAt(prompt).replace(/@图片(\d+)/g, (full) => {
    const imageId = mentionIds[ordinal++]
    if (!imageId) return full
    const nextIndex = items.findIndex((it) => it.id === imageId)
    return nextIndex >= 0 ? `@图片${nextIndex + 1}` : full
  })
}
