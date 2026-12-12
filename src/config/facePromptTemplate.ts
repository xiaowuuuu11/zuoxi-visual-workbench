/**
 * 换脸换背景：上传后自动生成的提示词模板（用户给定正式格式）。
 *
 * 图片编号按「实际上传到 AIGC 的 imageUrls 顺序」生成，与 creativeAigc.ts 的
 * faceImageRoles() 共用同一套顺序，保证界面上的 @图N 与请求里的图一一对应：
 *   背景参考图 → 上传原图 → 选择模特
 * 三图齐全时：@图1 背景参考图 / @图2 原图 / @图3 模特图（= 用户给的原始文案）
 * 缺背景时：@图1 原图 / @图2 模特图（不生成任何换背景段落）
 * 缺模特时：@图1 背景参考图 / @图2 原图（只生成换背景段落）
 */

export type FaceImageRole = "background" | "original" | "model"

/** 上传给模型的图片顺序，也就是 @图N 的编号顺序 */
export const FACE_IMAGE_ORDER: FaceImageRole[] = ["background", "original", "model"]

export const FACE_ROLE_LABEL: Record<FaceImageRole, string> = {
  background: "背景参考图",
  original: "原图",
  model: "模特图",
}

export interface FacePromptState {
  /** 上传原图（必填：所有操作的目标图） */
  hasReference: boolean
  /** 选择模特：只换脸 / 都换 */
  hasModel: boolean
  /** 背景参考图：只换背景 / 都换 */
  hasBackground: boolean
}

/** 当前实际会送进请求的图片顺序；没有原图时返回空（没有可修改的目标） */
export function faceImageRoles({ hasReference, hasModel, hasBackground }: FacePromptState): FaceImageRole[] {
  if (!hasReference) return []
  return FACE_IMAGE_ORDER.filter((role) =>
    role === "original" ? true : role === "background" ? hasBackground : hasModel,
  )
}

/** 角色 → @图N 编号（0 表示该图未上传） */
export function faceRefNumbers(state: FacePromptState): Record<FaceImageRole, number> {
  const out: Record<FaceImageRole, number> = { background: 0, original: 0, model: 0 }
  faceImageRoles(state).forEach((role, i) => { out[role] = i + 1 })
  return out
}

/** 供提示词编辑器高亮 / 置灰使用的已上传编号 */
export function faceAvailableRefs(state: FacePromptState): number[] {
  return faceImageRoles(state).map((_, i) => i + 1)
}

/** 空态引导 & 编号说明 */
export function faceRefHint(state: FacePromptState): string {
  const roles = faceImageRoles(state)
  const mapping = roles.length
    ? roles.map((role, i) => `@图${i + 1} ${FACE_ROLE_LABEL[role]}`).join(" / ")
    : "@图1 背景参考图 / @图2 原图 / @图3 模特图"
  return `上传图片后自动生成对应提示词（${mapping}，编号按实际上传顺序）。只换脸：原图+模特；只换背景：原图+背景参考图；都换：三张齐全。也可点击手动输入。`
}

/** 当前编号说明（提示词编辑器下方的短标签） */
export function faceRefLabel(state: FacePromptState): string {
  const roles = faceImageRoles(state)
  if (!roles.length) return ""
  return `当前编号：${roles.map((role, i) => `@图${i + 1} ${FACE_ROLE_LABEL[role]}`).join(" / ")}`
}

const lineFace = (target: number, model: number) =>
  `保持@图${target} 中的模特姿势、表情不变，图片的构图不变，将@图${model} 中的模特换到@图${target} ，包括@图${model} 模特的面部、发型、肤色等细节。`

const lineBackground = (bg: number, target: number) =>
  `保持@图${target} 的构图、人物不变，用@图${bg} 背景替换@图${target} 的背景。@图${bg} 的背景保持像素级不变。严禁出现@图${target} 背景中的任何素材，以此作为唯一的环境基底。严禁出现@图${bg} 的前景人物。`

const lineLight = (bg: number, target: number) =>
  `融合之后以@图${bg} 的布光为绝对基准，调整@图${target} 身体与面部的受光方向、色温及反差度，使其完全符合@图${bg} 的布光逻辑。`

const lineShadow = (bg: number) =>
  `在模特与@图${bg} 背景的接触面（如脚下）生成符合物理规律的自然投影。`

/**
 * 上传什么、才写什么：
 * - 只上传原图（既无模特也无背景）→ 空提示词
 * - 只换脸（原图+模特）→ 仅换脸那一段，且编号自动顺延
 * - 只换背景（原图+背景）→ 仅换背景那三段
 * - 都换 → 完整四段，与用户给定文案逐字一致
 */
export function buildFacePrompt(state: FacePromptState): string {
  if (!state.hasReference || (!state.hasModel && !state.hasBackground)) return ""
  const n = faceRefNumbers(state)
  const lines: string[] = []
  if (state.hasModel) lines.push(lineFace(n.original, n.model))
  if (state.hasBackground) {
    lines.push(
      lineBackground(n.background, n.original),
      lineLight(n.background, n.original),
      lineShadow(n.background),
    )
  }
  return lines.join("\n")
}

/** 三张齐全时的完整模板（用于「重新生成」的兜底文案） */
export const FACE_PROMPT_TEMPLATE = buildFacePrompt({
  hasReference: true,
  hasModel: true,
  hasBackground: true,
})
