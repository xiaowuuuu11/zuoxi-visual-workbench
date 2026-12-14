/**
 * 模特套图：批量排产 + 角度提示词。
 *
 * 规则（对齐格调「模特套图」）：
 * - 模特只有 1 个槽位、服装可多张，一个任务 = 1 张模特图 + 1 套服装；
 * - 每个任务按「正面 / 侧面 / 背面」三档分别出图，张数由用户选择，0 表示不出；
 * - 总张数 = 服装张数 × (正面 + 侧面 + 背面)。
 *
 * 提示词在这里统一生成：进入 imageUrls 的顺序固定为
 * 模特图(@图1) → 服装(@图2) → 套图参考(@图3)，模特图是底图。
 *
 * ── 为什么不再写「锁死姿势 / 机位不动 / 只允许最小幅度转向」──
 * 那段写法自相矛盾：既要求人物完全不动，又要求出侧面和背面。模型遇到
 * 冲突指令只有两种反应 —— 要么无视角度（三张全是正面，跟参考图对不上），
 * 要么整段推翻重画（换了一张脸、换了一个姿势）。
 * 格调的实际出图逻辑是「同一影棚、机位固定、模特原地转身的连续拍摄」：
 * 锁的是「人是谁 + 衣服是什么 + 在哪拍」，允许变的是「身体朝向」。
 * 所以这里按这个逻辑重写，且把角度写成可执行的具象动作（转多少度、能看到什么），
 * 而不是抽象的「侧面机位」。
 */

export const MODEL_SET_MAX_GARMENTS = 8

export interface ModelSetAngle {
  key: "front" | "side" | "back"
  label: string
  /** 拼进提示词的角度描述 */
  prompt: string
}

/**
 * 角度 = 模特在同一机位下的原地转身，不是「重新设计一个姿势」。
 * 每个角度都写清三件事：转到什么位置、身体哪些部位可见、姿势的哪些部分不许动。
 */
export const MODEL_SET_ANGLES: ModelSetAngle[] = [
  {
    key: "front",
    label: "正面",
    prompt:
      "【本次角度｜正面 · 0°】身体正对镜头，双肩平齐，脸朝向正前方，姿势直接沿用@图1；门襟、领口、胸前图案与口袋完整清晰可见。",
  },
  {
    key: "side",
    label: "侧面",
    prompt:
      "【本次角度｜3/4 侧身 · 45°~60°】同一个人站在同一位置，把身体向一侧转过约 45°~60°：双肩一前一后，脸随身体略侧、仍能看到一只完整的眼睛与鼻梁轮廓；重点展示肩线、侧缝、袖型与下摆侧影。转身只改变身体朝向，站姿重心、腿的站法、手臂垂放的自然位置保持不变。",
  },
  {
    key: "back",
    label: "背面",
    prompt:
      "【本次角度｜背面 · 180°】同一个人原地把身体完全转过去、背对镜头：后脑与发际线、后领、肩背拼缝、后摆与裤型完整可见；双臂自然垂放或按原姿势收在身侧，正面的手持小道具不必再出现。转身只改变身体朝向，站姿、身高与体型比例保持不变。",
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

/** 背景处理方式：与格调一致的三档单选 */
export const MODEL_SET_BG_MODES: ModelSetBgMode[] = [
  {
    value: "keep",
    label: "背景完全不变",
    hint: "沿用模特图的背景与光线",
    prompt:
      "背景处理：环境、地面、光位与色温与@图1 完全一致，不要重新布景；人物手持的小道具可随角度取舍。",
  },
  {
    value: "slight",
    label: "背景可以轻微变化",
    hint: "保持同一场景氛围",
    prompt:
      "背景处理：沿用@图1 的同一场景与光线，仅允许光影与局部陈设轻微变化，仍能看出是同一拍摄环境。",
  },
  {
    value: "newstyle",
    label: "背景和风格变化",
    hint: "按服装风格重新布景",
    prompt:
      "背景处理：可按服装风格重新布置影棚、纯色或生活化场景，但机位高度、景别与人物在画面中的位置不变。",
  },
]

/** 生成某角度的完整提示词（不含用户补充要求）
 *
 * 逻辑 = 商业套图拍摄现场的真实约束：
 * 「同一个人、同一套衣服、同一机位、同一盏灯，模特原地转身，连拍一组」。
 * @图1 定「人是谁 + 在哪拍」，@图2 定「穿什么」，角度段定「这一张转到什么位置」。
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
    "【任务】一组电商模特套图中的这一张：同一个人、同一套服装、同一个影棚，模特原地转身后按指定角度重新拍摄。把人物身上的衣服换成@图2 的整套服装，人物身份与拍摄条件保持不变。",
    "",
    "【@图1｜人物与影棚｜底图】这张图决定「人是谁」和「在哪拍」：脸型五官、发型与发长、肤色、年龄、身高体型比例、站姿体态、影棚背景、地面阴影与灯光方向，全部以它为准。",
    "【@图2｜服装｜只取衣服】只从这张图取服装：颜色、面料质感、版型、领口门襟、袖口裤长、纽扣走线与印花图案严格还原；不得改款、不得改色、不得换图案、不得增减配件。",
    "",
    "必须保持一致：",
    "1｜同一个人：脸、五官比例、发型与发长、肤色、年龄、身材比例不变，不能换成别的模特；侧面与背面也要能看出是@图1 的那个人（背面重点保持后脑发型、发色与头型）。",
    "2｜同一套衣服：各角度的衣服是同一件，颜色、版型与细节完全一致，只是观看方向不同。",
    "3｜同一场拍摄：镜头高度、焦段、景别（全身入画、头顶到脚底留少量余量）、画幅比例、人物在画面中的位置与四周留白不变；光源方向与色温不变。",
    "",
    "允许变化的只有：人物身体的朝向（按【本次角度】原地转身）以及由此自然带出的肢体侧影。不要重新设计动作，不要新增姿势、道具或场景元素。",
    "",
    angle.prompt,
    bg.prompt,
  ]
  if (hasSetRef) {
    lines.push("【@图3｜套图参考】只参考它的色调、用光与影棚质感，不要参考其中的人物、姿势与构图。")
  }
  if (extra) lines.push(`补充要求：${extra}`)
  lines.push("输出单张成品图：不要拼图、不要分格、不要加文字与水印；避免畸形手指、多余肢体与错位的五官。")
  return lines.join("\n")
}
