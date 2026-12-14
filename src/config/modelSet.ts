/**
 * 模特套图：批量排产 + 角度提示词。
 *
 * 规则（对齐格调「模特套图」）：
 * - 每张服装图 = 一个套图任务（提交后分别创建）；
 * - 每个任务按「正面 / 侧面 / 背面」三档分别出图，张数由用户选择，0 表示不出；
 * - 总张数 = 服装张数 × (正面 + 侧面 + 背面)。
 *
 * 提示词在这里统一生成：进入 imageUrls 的顺序固定为
 * 模特图(@图1) → 服装(@图2) → 套图参考(@图3)，模特图作为底图，
 * 姿势 / 机位 / 构图 / 背景全部以它为准，只替换身上的服装。
 */

export const MODEL_SET_MAX_GARMENTS = 8

export interface ModelSetAngle {
  key: "front" | "side" | "back"
  label: string
  /** 拼进提示词的角度描述 */
  prompt: string
}

/**
 * 角度 = 镜头相对人物的朝向，不是「重新设计一个姿势」。
 * @图1 是构图与姿势的基准：机位一致时直接沿用；不一致时只允许小幅转向，
 * 不要为了凑角度把动作、景别、留白改掉。
 */
export const MODEL_SET_ANGLES: ModelSetAngle[] = [
  {
    key: "front",
    label: "正面",
    prompt: "角度：正面机位，人物正面朝向镜头，服装正面版型、门襟、领口与图案完整清晰。",
  },
  {
    key: "side",
    label: "侧面",
    prompt: "角度：侧面机位，人物相对镜头侧身约 45°，展示侧面剪裁、肩线与下摆轮廓。",
  },
  {
    key: "back",
    label: "背面",
    prompt: "角度：背面机位，人物背部朝向镜头，展示背部版型、拼缝与后摆结构。",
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

export interface ModelSetBgMode {
  value: "keep" | "slight" | "newstyle"
  label: string
  hint: string
  prompt: string
}

/** 背景处理方式：与格调一致的三档单选（构图与姿势在三种模式下都不许变） */
export const MODEL_SET_BG_MODES: ModelSetBgMode[] = [
  {
    value: "keep",
    label: "背景完全不变",
    hint: "沿用模特图的背景与光线",
    prompt: "背景处理：环境、地面、道具、光位与色温与@图1 完全一致，不要重新布景。",
  },
  {
    value: "slight",
    label: "背景可以轻微变化",
    hint: "保持同一场景氛围",
    prompt: "背景处理：沿用@图1 的同一场景与光线，仅允许光影与局部陈设轻微变化，仍能看出是同一拍摄环境。",
  },
  {
    value: "newstyle",
    label: "背景和风格变化",
    hint: "按服装风格重新布景",
    prompt: "背景处理：可按服装风格重新布置影棚、纯色或生活化场景，但机位、景别、人物在画面中的位置与姿势仍与@图1 一致。",
  },
]

/** 生成某角度的完整提示词（不含用户补充要求）
 *
 * 关键：这是「换装编辑」而不是「从零生成模特图」。
 * 图序固定为 模特图(@图1) → 服装图(@图2) → 套图参考(@图3)，
 * @图1 就是底图——姿势、机位、构图、背景、光线全部锁死，
 * 只允许替换身上的衣服。之前写成「生成正面全身图…」结果模型完全
 * 无视参考图重新编了个姿势，套图之间对不齐。
 */
export function buildModelSetPrompt(
  scalars: Record<string, string | boolean | number | undefined | null>,
  angle: ModelSetAngle,
  hasSetRef = false,
): string {
  const bg =
    MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode || "keep")) || MODEL_SET_BG_MODES[0]
  const extra = String(scalars.prompt || "").trim()

  const lines = [
    "【任务】电商模特套图：只把人物身上的衣服换成服装图里的这一套，其它画面元素保持不变。",
    "【@图1｜人物与画面｜底图】最终成片的构图、机位、姿势、人物长相、背景、光线全部以这张图为准。",
    "【@图2｜服装｜只取衣服】只从这张图取服装：颜色、面料质感、版型、领口门襟、袖口裤长、纽扣走线与印花图案严格还原；不得改款、不得改色、不得换图案、不得增减配件。",
    "",
    "必须保持不变：",
    "1｜人物：同一张脸、同一发型与妆容、同一肤色与体型，年龄与性别不变，不能换人。",
    "2｜姿势：站姿、重心、身体朝向、手臂与腿部摆放、手指动作全部与@图1 一致，不要重新设计动作。",
    "3｜机位与构图：镜头高度、焦段、景别、画幅比例、人物在画面中的位置与四周留白一致，不要裁切、不要拉近、不要换视角。",
    "4｜光线与环境：光源方向、色温、地面阴影与道具与@图1 一致。",
    "",
    "唯一允许改动的是人物身上所穿的整套服装（含内搭、下装与鞋）。",
    angle.prompt,
    "角度以@图1 的实际机位为基准：若@图1 已经是该角度，直接沿用；若不是，只允许绕人物做最小幅度转向，姿势、景别与留白不得改变。",
    bg.prompt,
  ]
  if (hasSetRef) {
    lines.push("【@图3｜套图参考】只参考它的色调、用光与影棚质感，不要参考其中的人物、姿势与构图。")
  }
  if (extra) lines.push(`补充要求：${extra}`)
  lines.push("输出单张成品图：不要拼图、不要分格、不要加文字与水印，避免畸形手指与多余肢体。")
  return lines.join("\n")
}
