/**
 * 姿势迁移：上传图片后自动生成的提示词模板（直连模型 API 使用）。
 *
 * 图片编号按「实际上传到 AIGC 的 imageUrls 顺序」生成，与 creativeAigc.ts 的
 * poseImageRoles() 共用同一套顺序，保证界面上的 @图N 与请求里的图一一对应：
 *   姿势参考图 → 人物图 → 模特形象图（可选）
 * 两张必填齐全时：@图1 姿势参考图 / @图2 人物图；上传形象图后追加 @图3 形象图。
 *
 * 参照选项（背景与道具参照 / 画幅比例参照 / 头上配饰参照 / 自定义要求）由用户
 * 在面板里选择、填写后点「提示词更新」生成最终文案，并同步到 scalars，历史任务
 * 复用参数时也会带回。
 */

export type PoseImageRole = "pose" | "person" | "model"
/** 背景与道具 / 画幅比例的参照来源：姿势参考图 / 人物图 */
export type PoseRefSource = "pose" | "person"
/** 人物头上配饰（帽子、发饰、眼镜、耳机等）的参照来源：人物图 / 形象图 */
export type PoseHeadSource = "person" | "model"

/** 上传给模型的图片顺序，也就是 @图N 的编号顺序 */
export const POSE_IMAGE_ORDER: PoseImageRole[] = ["pose", "person", "model"]

export const POSE_ROLE_LABEL: Record<PoseImageRole, string> = {
  pose: "姿势参考图",
  person: "人物图",
  model: "形象图",
}

export const POSE_REF_SOURCE_LABEL: Record<PoseRefSource, string> = {
  pose: "姿势参考图",
  person: "人物图",
}

export interface PosePromptState {
  /** 姿势参考图：提供目标肢体动作 */
  hasPose: boolean
  /** 人物图：提供服装穿搭、身材；未上传形象图时也提供五官与发型 */
  hasPerson: boolean
  /** 模特形象图（可选）：上传后人物五官/发型参照它 */
  hasModel?: boolean
}

export interface PosePromptOptions {
  /** 背景环境、场景、场景光线与整体构图参照哪张图 */
  bgRef: PoseRefSource
  /** 椅子/座椅等家具、手持道具及其摆放位置参照哪张图 */
  propRef: PoseRefSource
  /** 输出画幅比例参照哪张图 */
  ratioRef: PoseRefSource
  /** 人物头上配饰参照人物图还是形象图（仅上传形象图时生效） */
  headRef: PoseHeadSource
  /** 参照图识别出的比例（如 3:4）；空则只写「与@图N 一致」 */
  ratioText?: string
  /** 用户填写的额外要求（支持 @图N 引用），作为最高优先级写入 */
  customRequirement?: string
}

export const DEFAULT_POSE_PROMPT_OPTIONS: PosePromptOptions = {
  bgRef: "pose",
  propRef: "pose",
  ratioRef: "pose",
  headRef: "person",
  ratioText: "",
  customRequirement: "",
}

/** 从工作台 scalars 还原参照选项（历史任务 / 空 prompt 兜底时用） */
export function poseOptionsFromScalars(scalars: Record<string, unknown>): PosePromptOptions {
  // 旧数据只有 posePropRef（背景与道具合并），拆开前两者共用同一个来源
  const legacyProp = scalars.posePropRef === "person" ? "person" : "pose"
  return {
    bgRef: (scalars.poseBgRef ?? legacyProp) === "person" ? "person" : "pose",
    propRef: scalars.posePropRef === "person" ? "person" : "pose",
    ratioRef: scalars.poseRatioRef === "person" ? "person" : "pose",
    headRef: scalars.poseHeadRef === "model" ? "model" : "person",
    ratioText: String(scalars.poseRatioText ?? "").trim(),
    customRequirement: String(scalars.poseCustomRequirement ?? "").trim(),
  }
}

/** 当前实际上传了哪些角色的图（按送模型顺序排列）；只传了其中一部分也会返回对应角色 */
export function poseImageRoles(state: PosePromptState): PoseImageRole[] {
  return POSE_IMAGE_ORDER.filter((role) => {
    if (role === "pose") return state.hasPose
    if (role === "person") return state.hasPerson
    return Boolean(state.hasModel)
  })
}

/**
 * 角色 → @图N 编号：按槽位固定编号（@图1 姿势参考图 / @图2 人物图 / @图3 形象图）。
 * 固定编号不随「只传了其中几张」漂移，界面上的编号始终与提示词、实际请求顺序一致。
 */
export function poseRefNumbers(): Record<PoseImageRole, number> {
  return { pose: 1, person: 2, model: 3 }
}

/** 供提示词编辑器高亮 / 置灰使用的已上传编号（编号保持槽位固定值） */
export function poseAvailableRefs(state: PosePromptState): number[] {
  const n = poseRefNumbers()
  return poseImageRoles(state).map((role) => n[role])
}

/** 空态引导：保持简短，避免面板文字过多 */
export function poseRefHint(_state?: PosePromptState): string {
  return "上传姿势参考图和人物图后自动生成提示词"
}

/** 当前编号说明（提示词编辑器下方的短标签） */
export function poseRefLabel(state: PosePromptState): string {
  const roles = poseImageRoles(state)
  if (!roles.length) return ""
  const n = poseRefNumbers()
  return `编号：${roles.map((role) => `@图${n[role]} ${POSE_ROLE_LABEL[role]}`).join(" / ")}`
}

/**
 * 用户手输自定义要求时常见「图1」「图2」这种裸写编号，
 * 统一补成系统识别用的「@图N」（只补真实上传存在的编号，已带 @ 的不重复补）。
 */
export function normalizePoseCustomText(custom: string, refs: number[]): string {
  const raw = String(custom ?? "").trim()
  if (!raw) return ""
  return raw.replace(/(^|[^@])图\s*(\d+)/g, (whole, pre: string, digits: string) => {
    const n = Number(digits)
    return refs.includes(n) ? `${pre}@图${n}` : whole
  })
}

/**
 * 从自定义要求里提取用户明确要删除 / 不要的元素（如「不要图2的耳机，只保留图1的书本」→ ["耳机"]）。
 * 用于在提示词里追加显式的负面清单，模型对「必须彻底不存在」的响应明显更稳。
 */
export function extractPoseForbiddenItems(custom: string): string[] {
  const text = normalizePoseCustomText(String(custom ?? ""), [1, 2, 3, 4])
  const out: string[] = []
  const re =
    /(?:不要|不需要|不用|别要|别保留|别出现|别带|去掉|去除|删除|删掉|移除|取消|禁止|严禁|不能有|不得有|不保留|不可以有|不可有)(?:@?图\s*\d+)?(?:中|里|上|内)?的?/g
  while (re.exec(text)) {
    const rest = text.slice(re.lastIndex)
    const seg = rest.split(/[，。；,.;\n]|只|仅|而是|但是?|同时|保留|保持/)[0] || ""
    const cleaned = seg.replace(/^(?:的|任何|所有|一切|画面中|图片中|照片中|多余)+/g, "").trim()
    for (const piece of cleaned.split(/[和与及、/]/)) {
      const item = piece.replace(/^的+/, "").trim()
      if (item && item.length <= 18 && !out.includes(item)) out.push(item)
    }
  }
  return out
}

/** 自定义要求拆成「开头最高优先级段」+「结尾强制约束段」，buildPosePrompt 与 generate 前兜底共用 */
function poseCustomBlocks(custom: string, refs: number[]): { top: string[]; bottom: string[] } {
  const normalized = normalizePoseCustomText(custom, refs)
  if (!normalized) return { top: [], bottom: [] }
  const forbidden = extractPoseForbiddenItems(normalized)
  const top = [`【用户特别要求 · 最高优先级，必须逐字执行】${normalized}`]
  const bottom: string[] = []
  if (forbidden.length) {
    bottom.push(
      `【必须彻底删除的元素】成片中严禁出现${forbidden.map((x) => `「${x}」`).join("、")}。` +
        `即使参照图中原本存在这些元素，也必须完整移除：不得保留、不得补画、不得局部遮挡、不得挪到其他位置、不得替换成其他形式继续出现。`,
    )
  }
  bottom.push(
    `再次强调：必须严格执行开头的「用户特别要求」，其优先级高于以上所有描述。` +
      `凡用户要求去掉、不要、删除的元素（包括参照图中已有的物件，如耳机、椅子、道具等），成片中必须彻底不存在，严禁保留、补画、挪到其他位置或以其他方式摆放；` +
      `凡要求保留或强调的元素必须准确体现。` +
      `严禁为了放置、悬挂、展示任何被删除的元素或道具，而新增椅子、凳子、圆凳、桌子、架子、挂钩等参照图中不存在的家具或支撑物；参照图中没有的物件一律不得凭空生成。`,
  )
  return { top, bottom }
}

/**
 * 兜底：生成前若界面提示词还是旧模板（用户改完自定义要求后没点「提示词更新」），
 * 只要自定义要求还没进提示词，就强制合并进去，保证自定义要求一定送达模型。
 */
export function mergePoseCustomIntoPrompt(
  prompt: string,
  options: PosePromptOptions,
  refs: number[] = [1, 2, 3],
): string {
  const custom = String(options.customRequirement ?? "").trim()
  if (!custom) return prompt
  const normalized = normalizePoseCustomText(custom, refs)
  if (prompt.includes(custom) || (normalized && prompt.includes(normalized))) return prompt
  const { top, bottom } = poseCustomBlocks(custom, refs)
  return [top[0], prompt, ...bottom].filter(Boolean).join("\n")
}

/**
 * 姿势参考图 + 人物图齐全才自动生成完整姿势迁移提示词；
 * 只传其中一张时返回空串，提示用户补齐（与换脸换背景的交互一致）。
 */
export function buildPosePrompt(
  state: PosePromptState,
  options: PosePromptOptions = DEFAULT_POSE_PROMPT_OPTIONS,
): string {
  if (!state.hasPerson || !state.hasPose) return ""
  const n = poseRefNumbers()
  const pose = n.pose
  const person = n.person
  const hasModel = Boolean(state.hasModel) && n.model > 0
  const model = n.model
  const bgRefNum = options.bgRef === "person" ? person : pose
  const bgOtherNum = options.bgRef === "person" ? pose : person
  const propRefNum = options.propRef === "person" ? person : pose
  const propOtherNum = options.propRef === "person" ? pose : person
  const ratioRefNum = options.ratioRef === "person" ? person : pose
  const ratioDesc = options.ratioText ? `（约 ${options.ratioText}）` : ""
  const custom = String(options.customRequirement ?? "").trim()
  const refs = poseImageRoles(state).map((_, i) => i + 1)
  const customBlocks = poseCustomBlocks(custom, refs)
  const headRefNum = hasModel && options.headRef === "model" ? model : person
  const headOtherNum = headRefNum === model ? person : model

  const lines: string[] = []

  // 用户自定义要求放在最前面，明确最高优先级
  lines.push(...customBlocks.top)

  lines.push(
    `姿势与动作：以@图${person} 人物作为画面中唯一的人物主体，将@图${person} 人物的肢体动作与姿势精准替换为@图${pose} 中的姿势，包括头部朝向、肩颈角度、躯干倾斜方向、手臂与肩肘弯曲角度、手腕与手部摆放位置、腿部与脚部站位关系以及整体重心分布，保留@图${pose} 的姿势线条感与自然不对称性。`,
  )

  if (hasModel) {
    lines.push(
      `人物形象：面部五官、脸型、肤色与发型严格参照@图${model} 形象图，保留@图${model} 人物的面部特征、五官比例与发型发色；服装穿搭、身材比例、鞋子与身体配饰严格保留@图${person} 人物图。` +
        `注意：@图${model} 形象图只作为五官、脸型、肤色与发型的参考，只用来替换@图${person} 这个主体的脸；严禁把@图${model} 的人物整体画进画面，严禁出现@图${model} 的服装、身体或姿势，也不要增加第二个人。`,
    )
    lines.push(
      `头上配饰：人物头上的配饰（帽子、发箍、发饰、耳饰、眼镜、耳机等）严格参照@图${headRefNum}，只保留@图${headRefNum} 中的头饰，不要带入@图${headOtherNum} 中头顶或脸部的任何配饰。`,
    )
  } else {
    lines.push(
      `人物形象：严格保留@图${person} 人物的面部特征、五官比例、发型发色、妆容肤色、头上配饰（帽子、发箍、发饰、耳饰、眼镜、耳机等）、身材比例，以及服装的版型结构、领口与袖口细节、面料质感、颜色花纹、鞋子和配饰。`,
    )
  }
  lines.push(
    `画面中的人物数量：成片里只能出现一个人，也就是@图${person} 的人物换成@图${pose} 的姿势后的这一个人。@图${pose} 只借用动作姿势与场景，@图${pose} 中的人物本身不得留存在画面中（严禁作为第二个人出现）；${hasModel ? `@图${model} 也不得作为第二个人出现；` : ""}严禁出现双人、旁人、围观者、多余的人影或重影，也不要复制出两个人。`,
  )
  lines.push(
    `@图${pose} 仅作为动作姿势参考，严禁照搬@图${pose} 人物的面部长相、发型、头饰、身材比例或服装穿搭。`,
  )

  lines.push(
    `背景：画面的背景环境、场景、场景光线与整体构图严格参照@图${bgRefNum}；忽略@图${bgOtherNum} 中的背景环境与场景，不要混搭两张图的场景；除@图${bgRefNum} 中已有且未被用户要求去除的元素外，背景中不得出现任何多余的物件或家具。`,
  )
  lines.push(
    `道具：画面中出现的椅子/座椅等家具、手持杂志等道具及其款式材质、摆放位置严格参照@图${propRefNum}；忽略@图${propOtherNum} 中的家具与道具；除@图${propRefNum} 中已有且未被用户要求去除的物件外，画面中不得出现任何多余的物件、家具、椅子、凳子、桌子、架子或支撑物，尤其不得为了摆放、悬挂或展示某个道具而新增任何参照图中不存在的家具或道具。`,
  )

  lines.push(
    `画幅比例：输出画幅比例严格参照@图${ratioRefNum} 的原始画幅比例${ratioDesc}，不得拉伸、裁切或变形，人物与道具在画面中的占比自然协调。`,
  )

  // 自定义要求的强制约束段（含显式负面清单 + 禁止加椅子等支撑物）放在描述之后、收尾之前
  lines.push(...customBlocks.bottom)

  lines.push(
    `迁移后的姿势自然舒展、符合人体结构，肢体比例协调、关节衔接真实无扭曲，人物与画面背景、透视和光影自然融合，商业视觉大片质感，输出单张完整成片。成片中只保留唯一一个主体人物（@图${person} 人物换姿势后），不得出现第二个人。`,
  )
  return lines.join("\n")
}

/** 两张齐全时的完整模板（用于「重新生成」的兜底文案，默认参照姿势图） */
export const POSE_PROMPT_TEMPLATE = buildPosePrompt({ hasPose: true, hasPerson: true })

/** 模型实际支持的画幅比例（与 CREATIVE_ASPECT_RATIO_OPTIONS 去掉 auto 保持一致） */
export const POSE_RATIO_CHOICES = [
  "3:4", "1:1", "9:16", "16:9", "4:3", "3:2", "2:3", "5:4", "4:5", "21:9",
] as const

/** 把一张图的真实像素尺寸吸附到最接近的模型支持比例（用对数比值，横竖对称） */
export function snapPoseAspectRatio(width: number, height: number): string {
  const target = width > 0 && height > 0 ? width / height : 3 / 4
  let best: string = POSE_RATIO_CHOICES[0]
  let bestDiff = Number.POSITIVE_INFINITY
  for (const r of POSE_RATIO_CHOICES) {
    const [w, h] = r.split(":").map(Number)
    const diff = Math.abs(Math.log(target / (w / h)))
    if (diff < bestDiff) {
      bestDiff = diff
      best = r
    }
  }
  return best
}

/** 读取图片（File 或 URL）的真实像素尺寸，用于自动计算参照比例 */
export async function measurePoseImageSize(
  src: File | string | null | undefined,
): Promise<{ width: number; height: number } | null> {
  if (!src) return null
  const isFile = typeof src !== "string"
  const url = isFile ? URL.createObjectURL(src) : src
  try {
    const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => reject(new Error("decode failed"))
      img.src = url
    })
    return dims.width > 0 && dims.height > 0 ? dims : null
  } catch {
    return null
  } finally {
    if (isFile) URL.revokeObjectURL(url)
  }
}
