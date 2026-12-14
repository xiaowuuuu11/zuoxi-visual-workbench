/**
 * 模特套图：批量排产 + 角度提示词。
 *
 * 规则（对齐格调「模特套图」）：
 * - 每张服装图 = 一个套图任务（提交后分别创建）；
 * - 每个任务按「正面 / 侧面 / 背面」三档分别出图，张数由用户选择，0 表示不出；
 * - 总张数 = 服装张数 × (正面 + 侧面 + 背面)。
 *
 * 提示词在这里统一生成：服装 / 模特 / 套图参考图按上传顺序进 imageUrls，
 * 分别对应 @图1 / @图2 / @图3，角度描述拼在末尾。
 */

export const MODEL_SET_MAX_GARMENTS = 8

export interface ModelSetAngle {
  key: "front" | "side" | "back"
  label: string
  /** 拼进提示词的角度描述 */
  prompt: string
}

export const MODEL_SET_ANGLES: ModelSetAngle[] = [
  {
    key: "front",
    label: "正面",
    prompt: "生成正面全身图：模特身体正面朝向镜头，服装正面版型、门襟、领口与图案完整清晰。",
  },
  {
    key: "side",
    label: "侧面",
    prompt: "生成侧面全身图：模特侧身约 45 度朝向镜头，展示服装侧面剪裁、肩线与下摆轮廓。",
  },
  {
    key: "back",
    label: "背面",
    prompt: "生成背面全身图：模特背对镜头，展示服装背部版型、拼缝与后摆结构。",
  },
]

/** 每个角度的可选张数（0 = 不生成该角度） */
export const MODEL_SET_COUNT_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const

export function parseModelSetCount(raw: unknown): number {
  const n = Math.trunc(Number(raw))
  return Number.isFinite(n) && n >= 0 ? Math.min(8, n) : 0
}

export interface ModelSetPlan {
  garmentCount: number
  counts: Record<ModelSetAngle["key"], number>
  /** 单张服装图的出图张数 = 三个角度之和 */
  perGarment: number
  /** 本次总出图张数 = 服装张数 × perGarment */
  totalImages: number
}

export function calcModelSetPlan(
  garmentCount: number,
  scalars: Record<string, string | boolean | number | undefined | null>,
): ModelSetPlan {
  const garments = Math.max(0, Math.min(MODEL_SET_MAX_GARMENTS, Math.trunc(Number(garmentCount)) || 0))
  const counts = {
    front: parseModelSetCount(scalars.msFrontCount),
    side: parseModelSetCount(scalars.msSideCount),
    back: parseModelSetCount(scalars.msBackCount),
  }
  const perGarment = counts.front + counts.side + counts.back
  return { garmentCount: garments, counts, perGarment, totalImages: garments * perGarment }
}

export const MODEL_SET_GARMENT_TYPES = ["套装", "上装", "下装", "连衣裙", "外套", "配饰"]
export const MODEL_SET_GARMENT_GENDERS = ["女装", "男装", "中性"]
export const MODEL_SET_AGES = ["儿童", "青年", "中年", "老年"]
export const MODEL_SET_MODEL_GENDERS = ["女", "男"]

export interface ModelSetBgMode {
  value: "keep" | "slight" | "newstyle"
  label: string
  hint: string
  prompt: string
}

/** 背景处理方式：与格调一致的三档单选 */
export const MODEL_SET_BG_MODES: ModelSetBgMode[] = [
  {
    value: "keep",
    label: "背景完全不变",
    hint: "沿用模特图的背景与光线",
    prompt: "背景与上传的模特图完全一致，环境、光线、地面与道具都不要改变，只更换服装与角度。",
  },
  {
    value: "slight",
    label: "背景可以轻微变化",
    hint: "保持同一场景氛围",
    prompt: "延用模特图的场景氛围，允许背景光影与局部元素轻微变化，整体仍为同一拍摄环境。",
  },
  {
    value: "newstyle",
    label: "背景和风格变化",
    hint: "按服装风格重新布景",
    prompt: "按服装风格重新设计背景与场景氛围，可用更适配的影棚、纯色或生活化场景，风格可以明显变化。",
  },
]

function ageText(age: string): string {
  if (age === "儿童") return "儿童"
  if (age === "中年") return "中年"
  if (age === "老年") return "老年"
  return "青年"
}

/** 生成某角度的完整提示词（不含用户补充要求） */
export function buildModelSetPrompt(
  scalars: Record<string, string | boolean | number | undefined | null>,
  angle: ModelSetAngle,
  hasSetRef = false,
): string {
  const garmentType = String(scalars.msGarmentType || "套装")
  const garmentGender = String(scalars.msGarmentGender || "女装")
  const garmentAge = String(scalars.msGarmentAge || "青年")
  const modelGender = String(scalars.msModelGender || "女")
  const modelAge = String(scalars.msModelAge || "青年")
  const bg =
    MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode || "keep")) || MODEL_SET_BG_MODES[0]
  const extra = String(scalars.prompt || "").trim()

  const lines = [
    "电商模特套图，商业人像摄影，真实高清质感。",
    angle.prompt,
    `模特：${modelGender}性${ageText(modelAge)}模特，与@图2 为同一人，五官、发型、肤色保持一致。`,
    `服装：@图1 中的${garmentGender}${garmentType}（适穿年龄：${ageText(garmentAge)}），颜色、面料、版型、图案、纽扣与走线必须与@图1 完全一致，不得改款、不得增减配件。`,
    "整套服装需完整出镜，不要裁切、不要遮挡关键细节，人物比例自然、姿态舒展。",
    bg.prompt,
  ]
  if (hasSetRef) {
    lines.push("套图风格参考@图3 的构图、配色与画面质感，但服装仍以@图1 为准。")
  }
  if (extra) lines.push(`补充要求：${extra}`)
  lines.push("避免文字、水印、畸形手指与多余肢体。")
  return lines.join("\n")
}
