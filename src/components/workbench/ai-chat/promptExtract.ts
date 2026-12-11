/** 从 AI 聊天回复里抽出可直接送去生图的提示词片段 */

export type ExtractedPrompt = {
  id: string
  index: number
  /** 送给一句话改图的正文 */
  text: string
  /** 选择列表里展示的短摘要 */
  preview: string
  /** 列表标题，如「基础版」「加强版」 */
  label?: string
  /** 来源：代码块 / 编号变体 / 段落 / 可选段合成 */
  source: "fence" | "numbered" | "paragraph" | "whole" | "optional-pair"
}

const META_LINE =
  /^(?:#{1,6}\s+|[-*•]\s+)?(?:说明|备注|注意|建议|补充|使用说明|温馨提示|tip|note|ps[:：]|可选|变体说明|修改说明)/i

const LEAD_IN =
  /^(?:好的|当然|可以|以下是|下面是|为你|给你|这是|最终|完整|提示词|方案|版本|变体)[^。！？\n]{0,40}[:：]\s*/i

const NUMBERED_HEAD =
  /^(?:#{1,6}\s*)?(?:提示词|方案|版本|变体|版本号)?\s*(?:第?\s*[一二三四五六七八九十\d]+\s*[版案个条]?\s*[:：.、)）\-]|\d+\s*[:：.、)）])\s*/i

/** 正文前说明：这段是「可加可不加 / 放最前加强」 */
const OPTIONAL_CONTEXT =
  /(?:可以(?:把|将)?下面|下面这段|以下这段|这段(?:话|文字)?|可选(?:的)?(?:加强|约束|前缀|补充)?|可加可不加|加上(?:或不加)?|加或不加|放在提示词最前面|放在最前面|加强主体|加强约束|如果(?:模型)?仍然|如果还是|如果出现|为了避免|防止模型)/i

const ADDON_BODY_HINT =
  /^(?:最重要的要求|重要要求|务必|必须|注意|强制|主体约束|画面主体)/i

function normalizeNewlines(s: string): string {
  return String(s || "")
    .replace(/\r\n/g, "\n")
    .replace(/ /g, " ")
    .trim()
}

function stripOuterFences(s: string): string {
  let t = s.trim()
  // 去掉整段包一层 ```...```
  const m = t.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n```\s*$/)
  if (m) t = m[1].trim()
  return t
}

function cleanPromptBody(raw: string): string {
  let t = stripOuterFences(normalizeNewlines(raw))
  // 去掉开头引导句
  t = t.replace(LEAD_IN, "")
  // 去掉行首编号标题残留
  t = t.replace(NUMBERED_HEAD, "")
  // 去掉明显的 meta 行（整行）
  const lines = t.split("\n")
  const kept = lines.filter((line) => {
    const s = line.trim()
    if (!s) return true
    if (META_LINE.test(s) && s.length < 80) return false
    if (/^[-*]{3,}$/.test(s)) return false
    return true
  })
  t = kept.join("\n").trim()
  // 压缩过多空行
  t = t.replace(/\n{3,}/g, "\n\n").trim()
  return t
}

function makePreview(text: string, max = 72): string {
  const one = text.replace(/\s+/g, " ").trim()
  if (one.length <= max) return one
  return `${one.slice(0, max)}…`
}

function isLikelyPrompt(text: string, opts?: { loose?: boolean }): boolean {
  const t = text.trim()
  const minLen = opts?.loose ? 12 : 24
  if (t.length < minLen) return false
  // 过短的列表/标题不要
  if (t.length < 40 && !/[，,。；;]/.test(t) && !opts?.loose) return false
  // 纯 markdown 标题
  if (/^#{1,6}\s+\S+$/.test(t) && t.length < 40) return false
  // 明显是解释性短句
  if (META_LINE.test(t) && t.length < 100) return false
  return true
}

function scorePrompt(text: string): number {
  let s = Math.min(text.length, 800) / 10
  // 画面描述常见词加分
  if (/(画面|构图|光影|背景|人物|服装|材质|色调|景深|镜头|氛围|细节|质感)/.test(text)) s += 18
  if (/(竖版|横版|比例|3:4|9:16|2K|4K|白底|外景|棚拍)/i.test(text)) s += 10
  // 解释/建议减分
  if (/(建议|注意|可以再|如果你|如果需要|以下说明)/.test(text)) s -= 12
  // 代码块通常更干净
  return s
}

type FenceHit = {
  text: string
  /** 代码块在原文中的起始下标 */
  start: number
  /** 代码块结束下标（不含） */
  end: number
}

/** 抽取 fenced code blocks（含位置，便于看前后文） */
function extractFenceHits(src: string): FenceHit[] {
  const out: FenceHit[] = []
  const re = /```(?:[a-zA-Z0-9_-]+)?[ \t]*\n?([\s\S]*?)```/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const body = cleanPromptBody(m[1] || "")
    // 代码块本身就是用户可复制内容，门槛放宽
    if (!isLikelyPrompt(body, { loose: true })) continue
    out.push({
      text: body,
      start: m.index,
      end: m.index + m[0].length,
    })
  }
  return out
}

/**
 * 判断短代码块是否为「可加可不加」的加强段，而不是独立完整提示词。
 */
function isOptionalAddon(addon: FenceHit, base: FenceHit, src: string): boolean {
  if (addon.text === base.text) return false
  // 加强段应明显更短
  if (addon.text.length >= base.text.length * 0.55) return false
  if (addon.text.length > 280 && addon.text.length > base.text.length * 0.35) return false

  // 短段已整段包含在长段里 → 不是独立方案，也不用再拼
  const compact = (s: string) => s.replace(/\s+/g, "")
  if (compact(base.text).includes(compact(addon.text))) return false

  // 看短块前方说明（上一代码块之后到本块之前）
  const ctxFrom = Math.max(0, addon.start - 280)
  const before = src.slice(ctxFrom, addon.start)
  if (OPTIONAL_CONTEXT.test(before)) return true

  // 短块本身像约束前缀
  if (ADDON_BODY_HINT.test(addon.text.trim()) && addon.text.length <= 220) return true

  // 极短且长段很完整时，也倾向于当加强碎片
  if (addon.text.length <= 120 && base.text.length >= 200) return true

  return false
}

/**
 * 主提示词 + 可选加强段 → 两个完整版本：
 * 基础版 = 主提示词
 * 加强版 = 加强段（通常放最前）+ 主提示词
 */
function buildOptionalPairVariants(
  src: string,
  fences: FenceHit[],
): Array<{ text: string; source: ExtractedPrompt["source"]; label: string }> | null {
  if (fences.length < 2) return null

  // 最长的当主提示词
  let baseIdx = 0
  for (let i = 1; i < fences.length; i++) {
    if (fences[i].text.length > fences[baseIdx].text.length) baseIdx = i
  }
  const base = fences[baseIdx]
  if (base.text.length < 80) return null

  const addons = fences.filter((f, i) => i !== baseIdx && isOptionalAddon(f, base, src))
  if (!addons.length) return null

  // 还有其它「看起来是完整独立方案」的代码块时，不走可选对合成
  const otherFull = fences.filter((f, i) => {
    if (i === baseIdx) return false
    if (addons.includes(f)) return false
    return f.text.length >= base.text.length * 0.45
  })
  if (otherFull.length > 0) return null

  // 多个加强段：合并成一段前缀（按出现顺序）
  const orderedAddons = addons.slice().sort((a, b) => a.start - b.start)
  const prefix = orderedAddons.map((a) => a.text.trim()).join("\n")
  const strengthened = `${prefix}\n\n${base.text}`.replace(/\n{3,}/g, "\n\n").trim()

  return [
    { text: base.text, source: "optional-pair", label: "基础版（不加加强句）" },
    { text: strengthened, source: "optional-pair", label: "加强版（已加约束）" },
  ]
}

/**
 * 按「编号变体」切分：
 * 方案1 / 变体 2 / 1. / 一、 等
 */
function extractNumberedVariants(src: string): string[] {
  const text = normalizeNewlines(src)
  // 去掉 fence，避免编号切在代码块内部重复
  const withoutFence = text.replace(/```[\s\S]*?```/g, "\n")
  const lines = withoutFence.split("\n")
  const starts: number[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    if (NUMBERED_HEAD.test(line) || /^(?:方案|版本|变体|提示词)\s*[A-Da-d一二三四五六七八九十\d]+/.test(line)) {
      starts.push(i)
    }
  }
  if (starts.length < 2) return []
  const chunks: string[] = []
  for (let i = 0; i < starts.length; i++) {
    const from = starts[i]
    const to = i + 1 < starts.length ? starts[i + 1] : lines.length
    const body = cleanPromptBody(lines.slice(from, to).join("\n"))
    if (isLikelyPrompt(body)) chunks.push(body)
  }
  return chunks.length >= 2 ? chunks : []
}

/** 按空行分段，取像提示词的长段落 */
function extractParagraphs(src: string): string[] {
  // 去掉 fence 后再分段，避免和 fence 重复
  const text = normalizeNewlines(src).replace(/```[\s\S]*?```/g, "\n")
  const parts = text
    .split(/\n\s*\n/)
    .map((p) => cleanPromptBody(p))
    .filter((p) => isLikelyPrompt(p))
  // 过滤掉太像说明的短段
  return parts.filter((p) => p.length >= 40)
}

/**
 * 从一条助手回复中抽出 1～N 条可送出的提示词。
 * 优先级：可选加强段合成双版本 > 多个完整代码块 > 编号变体 > 优质长段落 > 整段清洗
 */
export function extractPromptsFromAssistant(content: string): ExtractedPrompt[] {
  const src = normalizeNewlines(content)
  if (!src) return []

  const fenceHits = extractFenceHits(src)
  let candidates: Array<{ text: string; source: ExtractedPrompt["source"]; label?: string }> = []

  // 1) 主提示词 +「可加可不加」加强碎片 → 两个完整版
  const optionalPair = buildOptionalPairVariants(src, fenceHits)
  if (optionalPair) {
    candidates = optionalPair
  } else if (fenceHits.length >= 1) {
    candidates = fenceHits.map((h) => ({ text: h.text, source: "fence" as const }))
  }

  if (candidates.length < 2) {
    const numbered = extractNumberedVariants(src)
    if (numbered.length >= 2) {
      candidates = numbered.map((text) => ({ text, source: "numbered" as const }))
    } else if (candidates.length === 0 && numbered.length === 1) {
      candidates = numbered.map((text) => ({ text, source: "numbered" as const }))
    }
  }

  if (candidates.length === 0) {
    const paras = extractParagraphs(src)
    if (paras.length >= 2) {
      // 多段：按分数排序后保留较高的；若分数接近则全保留（最多 5）
      const ranked = paras
        .map((text) => ({ text, source: "paragraph" as const, score: scorePrompt(text) }))
        .sort((a, b) => b.score - a.score)
      const top = ranked[0]?.score ?? 0
      const kept = ranked.filter((r) => r.score >= top * 0.55).slice(0, 5)
      // 若最高分段落显著更长且更像成稿，只留高分
      if (kept.length >= 2 && kept[0].score > kept[1].score * 1.6 && kept[0].text.length > kept[1].text.length * 1.4) {
        candidates = [{ text: kept[0].text, source: "paragraph" }]
      } else {
        // 多段时按原文顺序展示
        const order = new Map(paras.map((t, i) => [t, i]))
        candidates = kept
          .slice()
          .sort((a, b) => (order.get(a.text) ?? 0) - (order.get(b.text) ?? 0))
          .map(({ text, source }) => ({ text, source }))
      }
    } else if (paras.length === 1) {
      candidates = [{ text: paras[0], source: "paragraph" }]
    }
  }

  if (candidates.length === 0) {
    const whole = cleanPromptBody(src)
    if (whole) candidates = [{ text: whole, source: "whole" }]
  }

  // 去重（忽略空白差异）
  const seen = new Set<string>()
  const uniq: typeof candidates = []
  for (const c of candidates) {
    const key = c.text.replace(/\s+/g, " ").trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    uniq.push(c)
  }

  return uniq.slice(0, 6).map((c, i) => ({
    id: `p-${i + 1}`,
    index: i + 1,
    text: c.text,
    preview: makePreview(c.text),
    label: c.label,
    source: c.source,
  }))
}

/** 单条默认：多候选时取分数最高；仅 1 条直接返回 */
export function pickDefaultPrompt(list: ExtractedPrompt[]): ExtractedPrompt | null {
  if (!list.length) return null
  if (list.length === 1) return list[0]
  // 有标注版本时默认加强版（通常更稳）；注意「不加加强句」也含「加强」字样
  const labeledStrong = list.find((x) => x.label?.includes("加强版") || x.label?.includes("已加约束"))
  if (labeledStrong) return labeledStrong
  return list.slice().sort((a, b) => scorePrompt(b.text) - scorePrompt(a.text))[0] || list[0]
}
