import { useMemo, type ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * 轻量 Markdown 渲染（无第三方依赖，纯 React 节点，不注入 HTML）。
 * 支持：代码块 / 行内代码 / 加粗 / 斜体 / 标题 / 有序无序列表 / 引用 / 链接 / 分隔线。
 * 用于 AI 聊天的助手回复，避免原始符号看起来像草稿。
 */

type InlineTok = {
  text: string
  kind: "text" | "code" | "bold" | "italic" | "link"
  href?: string
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = []
  let toks: InlineTok[] = [{ text, kind: "text" }]

  const splitWith = (
    re: RegExp,
    kind: InlineTok["kind"],
    keepHref = false,
    contentGroup = 1,
    prefixGroup = 0,
  ) => {
    const next: InlineTok[] = []
    for (const t of toks) {
      if (t.kind !== "text") {
        next.push(t)
        continue
      }
      let rest = t.text
      let m: RegExpExecArray | null
      re.lastIndex = 0
      while ((m = re.exec(rest))) {
        if (m.index > 0) next.push({ text: rest.slice(0, m.index), kind: "text" })
        if (prefixGroup && m[prefixGroup]) next.push({ text: m[prefixGroup], kind: "text" })
        next.push({
          text: m[contentGroup] ?? "",
          kind,
          ...(keepHref ? { href: m[2] || m[contentGroup] || "" } : {}),
        })
        rest = rest.slice(m.index + m[0].length)
        re.lastIndex = 0
      }
      if (rest) next.push({ text: rest, kind: "text" })
    }
    toks = next
  }

  // 顺序：行内代码 → 加粗 → 斜体 → 链接
  splitWith(/`([^`\n]+)`/g, "code")
  splitWith(/\*\*([^*\n]+)\*\*/g, "bold")
  splitWith(/__([^_\n]+)__/g, "bold")
  splitWith(/(^|[^*\w])\*([^*\n]+)\*/g, "italic", false, 2, 1)
  splitWith(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, "link", true)

  toks.forEach((t, i) => {
    const key = `${keyPrefix}-${i}`
    if (t.kind === "code") {
      out.push(
        <code
          key={key}
          className="rounded-md bg-primary/10 px-1 py-0.5 font-mono text-xs text-primary"
        >
          {t.text}
        </code>,
      )
    } else if (t.kind === "bold") {
      out.push(
        <strong key={key} className="font-semibold">
          {t.text}
        </strong>,
      )
    } else if (t.kind === "italic") {
      out.push(<em key={key}>{t.text}</em>)
    } else if (t.kind === "link") {
      out.push(
        <a
          key={key}
          href={t.href}
          target="_blank"
          rel="noreferrer noopener"
          className="text-primary underline underline-offset-2"
        >
          {t.text}
        </a>,
      )
    } else if (t.text) {
      out.push(<span key={key}>{t.text}</span>)
    }
  })
  return out
}

type Block =
  | { kind: "code"; lang: string; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[]; start: number }
  | { kind: "quote"; text: string }
  | { kind: "hr" }
  | { kind: "p"; lines: string[] }

function parseBlocks(src: string): Block[] {
  const lines = String(src || "").replace(/\r\n/g, "\n").split("\n")
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()

    // 代码块
    const fence = trimmed.match(/^```(\w*)/)
    if (fence) {
      const buf: string[] = []
      i += 1
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        buf.push(lines[i])
        i += 1
      }
      i += 1 // 跳过收尾 ```（缺失则自然到末尾）
      blocks.push({ kind: "code", lang: fence[1] || "", text: buf.join("\n") })
      continue
    }

    if (!trimmed) {
      i += 1
      continue
    }

    // 标题
    const heading = trimmed.match(/^(#{1,4})\s+(.*)$/)
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] })
      i += 1
      continue
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: "hr" })
      i += 1
      continue
    }

    // 引用
    if (/^>\s?/.test(trimmed)) {
      const buf: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        buf.push(lines[i].trim().replace(/^>\s?/, ""))
        i += 1
      }
      blocks.push({ kind: "quote", text: buf.join("\n") })
      continue
    }

    // 无序列表
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ""))
        i += 1
      }
      blocks.push({ kind: "ul", items })
      continue
    }

    // 有序列表
    const olFirst = trimmed.match(/^(\d+)[.、)]\s+(.*)$/)
    if (olFirst) {
      const items: string[] = []
      const start = parseInt(olFirst[1], 10) || 1
      while (i < lines.length) {
        const m = lines[i].trim().match(/^(\d+)[.、)]\s+(.*)$/)
        if (!m) break
        items.push(m[2])
        i += 1
      }
      blocks.push({ kind: "ol", items, start })
      continue
    }

    // 普通段落：收集连续非空行
    const buf: string[] = [trimmed]
    i += 1
    while (i < lines.length) {
      const next = lines[i].trim()
      if (
        !next ||
        /^```/.test(next) ||
        /^#{1,4}\s/.test(next) ||
        /^[-*•]\s+/.test(next) ||
        /^\d+[.、)]\s+/.test(next) ||
        /^>\s?/.test(next)
      ) {
        break
      }
      buf.push(next)
      i += 1
    }
    blocks.push({ kind: "p", lines: buf })
  }
  return blocks
}

export function MarkdownText({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text])

  if (!blocks.length) return null

  return (
    <div className={cn("min-w-0 max-w-full space-y-2 overflow-x-hidden break-words [overflow-wrap:anywhere]", className)}>
      {blocks.map((b, bi) => {
        const key = `b${bi}`
        switch (b.kind) {
          case "code":
            return (
              <pre
                key={key}
                className="max-w-full overflow-x-hidden whitespace-pre-wrap break-words rounded-xl bg-secondary/80 px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]"
              >
                <code className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{b.text}</code>
              </pre>
            )
          case "heading":
            return (
              <div key={key} className={cn("font-semibold text-foreground", b.level <= 2 ? "text-sm" : "text-xs")}>
                {renderInline(b.text, key)}
              </div>
            )
          case "ul":
            return (
              <ul key={key} className="space-y-1 pl-1">
                {b.items.map((it, ii) => (
                  <li key={`${key}-${ii}`} className="flex gap-1.5">
                    <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary/70" />
                    <span className="min-w-0 flex-1">{renderInline(it, `${key}-${ii}`)}</span>
                  </li>
                ))}
              </ul>
            )
          case "ol":
            return (
              <ol key={key} className="space-y-1 pl-1">
                {b.items.map((it, ii) => (
                  <li key={`${key}-${ii}`} className="flex gap-1.5">
                    <span className="shrink-0 font-medium text-primary/80">{b.start + ii}.</span>
                    <span className="min-w-0 flex-1">{renderInline(it, `${key}-${ii}`)}</span>
                  </li>
                ))}
              </ol>
            )
          case "quote":
            return (
              <div
                key={key}
                className="max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-r-lg border-l-2 border-primary/50 bg-primary/5 px-3 py-1.5 text-xs text-muted-foreground"
              >
                {renderInline(b.text, key)}
              </div>
            )
          case "hr":
            return <div key={key} className="h-px w-full bg-border/70" />
          case "p":
          default:
            return (
              <p key={key} className="min-w-0 max-w-full whitespace-pre-wrap leading-relaxed break-words">
                {b.lines.map((ln, li) => (
                  <span key={`${key}-l${li}`}>
                    {li > 0 && <br />}
                    {renderInline(ln, `${key}-l${li}`)}
                  </span>
                ))}
              </p>
            )
        }
      })}
    </div>
  )
}
