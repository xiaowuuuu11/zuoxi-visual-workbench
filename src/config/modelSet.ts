/**
 * 模特套图：批量排产 + 视角提示词。
 *
 * 规则（对齐格调「模特套图」）：
 * - 模特只有 1 个槽位、服装可多张，一个任务 = 1 张模特图 + 1 套服装；
 * - 每个任务按「正面 / 侧面 / 背面」三档分别出图，张数由用户选择，0 表示不出；
 * - 总张数 = 服装张数 × (正面 + 侧面 + 背面)。
 *
 * 提示词在这里统一生成：进入 imageUrls 的顺序固定为
 * 模特图(@图1) → 服装(@图2) → 套图参考(@图3，选填) → 姿态参考(@图3 或 @图4，选填)，
 * 模特图是底图。姿态参考是格调 slot 里 expression 素材的等价物：用一张图固定体态，
 * 但没有上传时就是格调的「单槽位降级模式」，纯靠底图 + 视角枚举。
 *
 * ── 视角不是「同一个角度重复 N 张」──
 * 格调套图只让用户选三档张数，服务端把计数展开成 5 个固定视角枚举：
 * Frontal_view / Profile_view / Side_90_view / Back_profile_view / Back_view。
 * 默认 1/2/1 出的 4 张正好是「正面、45°、90°、背面」—— 这也是它一套图
 * 看起来像同一人连拍的原因：视角是枚举递进，不是重复采样。
 * 所以这里同样把每个角度拆成一组视角变体，按张数依次取：
 * 侧面第 2 张自动变 90°，背面第 2 张自动变背身回眸。
 *
 * ── 为什么不再写「锁死姿势 / 机位不动 / 只允许最小幅度转向」──
 * 那段写法自相矛盾：既要求人物完全不动，又要求出侧面和背面。模型遇到
 * 冲突指令只有两种反应 —— 要么无视角度（三张全是正面），要么整段推翻重画
 * （换了一张脸、换了一个姿势）。格调的实际出图逻辑是「同一影棚、机位固定、
 * 模特原地转身的连续拍摄」：锁的是「人是谁 + 衣服是什么 + 在哪拍」，
 * 允许变的是「身体朝向」。所以角度段写成可执行的具象动作（转多少度、能看到
 * 什么、哪些姿势要素不许动），而不是抽象的「侧面机位」。
 */

export const MODEL_SET_MAX_GARMENTS = 8

export type ModelSetAngleKey = "front" | "side" | "back"

export interface ModelSetAngle {
  key: ModelSetAngleKey
  label: string
}

/** 三个可选角度档（UI 只有这三档计数，具体视角由张数展开） */
export const MODEL_SET_ANGLES: ModelSetAngle[] = [
  { key: "front", label: "正面" },
  { key: "side", label: "侧面" },
  { key: "back", label: "背面" },
]

export interface ModelSetView {
  /** 全局唯一标识，仅用于排查 */
  key: string
  angle: ModelSetAngleKey
  label: string
  /** 拼进提示词的视角描述 */
  prompt: string
}

/**
 * 每个角度可用的视角变体，顺序即张数取用顺序。
 * 前两档对齐格调的 5 个 viewpoint 枚举，超出部分按同视角补拍（自然微差）。
 */
export const MODEL_SET_VIEWPOINTS: Record<ModelSetAngleKey, ModelSetView[]> = {
  front: [
    {
      key: "frontal",
      angle: "front",
      label: "正面 0°",
      prompt:
        "【视角｜正面 0°】身体正对镜头，双肩平齐，脸朝向正前方、视线平视镜头。门襟、领口、胸前图案与口袋完整清晰可见。",
    },
    {
      key: "frontal-slight",
      angle: "front",
      label: "正面微侧 15°",
      prompt:
        "【视角｜正面微侧 15°】仍面向镜头，只把身体略向一侧偏约 15°，双肩轻微一前一后，脸基本朝正前方；构图、景别与@图1 一致。重点展示前片版型、袖型与门襟走向。",
    },
  ],
  side: [
    {
      key: "profile-45",
      angle: "side",
      label: "45° 侧身",
      prompt:
        "【视角｜45° 侧身】同一个人原地把身体转向一侧约 45°，双肩一前一后，脸随身体略侧、仍能看到一只完整的眼睛与鼻梁轮廓，视线偏离镜头；展示肩线、侧缝、袖型与下摆侧影。转身只改身体朝向，站姿重心、腿的站法与手臂垂放位置保持不变。",
    },
    {
      key: "side-90",
      angle: "side",
      label: "90° 侧面",
      prompt:
        "【视角｜90° 侧面】同一个人原地把身体转到接近纯侧向约 90°，呈侧脸轮廓：鼻梁、下颌线与耳朵清晰，视线与身体朝向一致；重点展示侧面剪裁、袖侧与侧缝。手臂自然垂放于体侧，站姿重心不变。",
    },
  ],
  back: [
    {
      key: "back-180",
      angle: "back",
      label: "背面 180°",
      prompt:
        "【视角｜背面 180°】同一个人原地把身体完全转过去、背对镜头：后脑与发际线、后领、肩背拼缝、后摆与裤型完整可见；双臂自然垂放或按原姿势收在身侧，正面的手持小道具不必再出现。发型、发色与头型必须与@图1 完全一致。",
    },
    {
      key: "back-profile",
      angle: "back",
      label: "背身回眸",
      prompt:
        "【视角｜背身回眸】身体背对镜头，头向一侧回转约 30°–45°，露出侧脸与下颌线，肩背仍是画面主视觉；展示背部版型、后领与后摆细节。头发自然垂落但不得遮挡衣领与拼缝，站姿重心不变。",
    },
  ],
}

/**
 * 取某角度第 index 张要用的视角。
 * 超过枚举数量时复用最后一档，并标注为同视角补拍（允许站姿自然微差），
 * 这样一次出 5 张以上也不会出现两张完全一样的图。
 */
export function modelSetViewFor(angle: ModelSetAngleKey, index: number): ModelSetView {
  const list = MODEL_SET_VIEWPOINTS[angle]
  const i = Math.max(0, Math.trunc(index) || 0)
  if (i < list.length) return list[i]
  const base = list[list.length - 1]
  return {
    ...base,
    key: `${base.key}#${i + 1}`,
    label: `${base.label} · 补拍 ${i + 1}`,
    prompt: `${base.prompt}这是同一视角的补拍：站姿与手部位置允许自然微差，其余（人物、服装、背景、机位）保持一致，便于后期挑选。`,
  }
}

/** 某角度在给定张数下实际会用的视角列表 */
export function modelSetViewsFor(angle: ModelSetAngleKey, count: number): ModelSetView[] {
  const n = Math.max(0, Math.trunc(count) || 0)
  return Array.from({ length: n }, (_, i) => modelSetViewFor(angle, i))
}

/** 每个角度的可选张数（0 = 不生成该角度） */
export const MODEL_SET_COUNT_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const

export function parseModelSetCount(raw: unknown): number {
  const n = Math.trunc(Number(raw))
  return Number.isFinite(n) && n >= 0 ? Math.min(8, n) : 0
}

export interface ModelSetPlan {
  garmentCount: number
  counts: Record<ModelSetAngleKey, number>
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

/** 背景处理方式：与格调一致的三档单选（fixed / adjust / restyle） */
export const MODEL_SET_BG_MODES: ModelSetBgMode[] = [
  {
    value: "keep",
    label: "背景完全不变",
    hint: "沿用模特图的背景与光线",
    prompt:
      "背景处理：完全复刻@图1 的影棚背景，环境、地面与墙体材质、光位与色温一致，不要重新布景；人物手持的小道具可随视角取舍。",
  },
  {
    value: "slight",
    label: "背景可以轻微变化",
    hint: "保持同一场景氛围",
    prompt:
      "背景处理：沿用@图1 的同一场景与光线，仅允许光位与局部陈设轻微变化，仍能看出是同一拍摄环境。",
  },
  {
    value: "newstyle",
    label: "背景和风格变化",
    hint: "按服装风格重新布景",
    prompt:
      "背景处理：可按服装风格重新布置影棚、纯色或生活化场景，但机位高度、景别与人物在画面中的位置不变。",
  },
]

export interface ModelSetPromptContext {
  /** 是否上传了套图参考（固定在服装之后的 @图3） */
  hasSetRef?: boolean
  /** 姿态参考图的 @图N 序号；未上传时传 undefined */
  poseRefIndex?: number
}

/** 姿态参考图排在最后：套图参考占用了 @图3 时顺延到 @图4 */
export function modelSetPoseRefIndex(hasSetRef: boolean): number {
  return hasSetRef ? 4 : 3
}

/** 一次调用实际传入的参考图张数（模特 + 服装 + 可选参考），上游按输入图张数计价 */
export function modelSetInputImageCount(hasSetRef: boolean, hasPoseRef: boolean): number {
  return 2 + (hasSetRef ? 1 : 0) + (hasPoseRef ? 1 : 0)
}

/** 生成某个视角的完整提示词（不含用户补充要求）
 *
 * 骨架对齐格调服务端模板的分段：一致性约束（服装 / 模特 / 背景 / 体态）→ 本次画面
 * → 光线与画质 → 禁止项。四张共用前置段，只换视角段，这是一套图能保持一致的原因。
 *
 * 姿态参考（可选）等价于格调 slot 里的 expression 素材：只用一张图固定体态，
 * 人物身份仍以模特图为准。它的朝向与本次视角冲突时以视角段为准，只借用站姿气质，
 * 否则一旦传了正面姿态图，侧面和背面又会被拉回正面。
 */
export function buildModelSetPrompt(
  scalars: Record<string, string | boolean | number | undefined | null>,
  view: ModelSetView,
  ctx: ModelSetPromptContext = {},
): string {
  const bg =
    MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode || "keep")) || MODEL_SET_BG_MODES[0]
  const extra = String(scalars.prompt || "").trim()
  const poseRefIndex = ctx.poseRefIndex

  const lines = [
    "【任务】一组电商模特套图中的这一张：同一个人、同一套服装、同一个影棚，模特原地转身后按指定视角重新拍摄。把人物身上的衣服换成@图2 的整套服装，人物身份与拍摄条件保持不变。",
    "",
    "【一致性约束】",
    "服装：与@图2 为同一件，严格保留品类、廓形、颜色、面料织法与光泽、领型、袖长与裤长、口袋与拉链位置、印花图案的大小与位置，不得改款、改色、增减配饰或改变衣长。",
    "模特：与@图1 为同一人，严格保留五官比例、发型与发长、肤色、年龄、身高与体态比例；侧面与背面同样要能认出是@图1 的那个人（背面重点保持后脑发型、发色与头型），不得美化、不得换脸。",
    bg.prompt,
  ]
  if (poseRefIndex) {
    lines.push(
      `体态：站姿、重心落在哪条腿、双腿站法、手臂与手的摆放，参考@图${poseRefIndex}；但人的长相、发型、肤色与所穿服装仍只认@图1、@图2。`,
    )
  }
  lines.push(
    "",
    "【本次画面】",
    "机位与构图：镜头高度、焦段、景别（全身入画、头顶到脚底留少量余量）、画幅比例、人物在画面中的位置与四周留白与@图1 一致，不要裁切、不要拉近、不要换视角。",
    "允许变化的只有：人物身体的朝向（按下方视角原地转身）以及由此自然带出的肢体侧影。不要重新设计动作，不要新增姿势、道具或场景元素。",
    view.prompt,
  )
  if (poseRefIndex) {
    lines.push(
      `【@图${poseRefIndex}｜姿态参考】只借用它的体态语言（重心、站法、手臂与手的摆放、肩背张力），不要参考其中的人物长相、发型、服装与背景。若它的朝向与上面【视角】段不一致，以【视角】段为准：保留它的站姿气质，按视角要求把身体转到位。视角段里凡出现「姿势/站姿保持不变」的地方，都理解为「保持@图${poseRefIndex} 给出的这同一套站姿，只改变身体朝向」。`,
    )
  }
  if (ctx.hasSetRef) {
    lines.push("【@图3｜套图参考】只参考它的色调、用光与影棚质感，不要参考其中的人物、姿势与构图。")
  }
  lines.push(
    "",
    "【光线与画质】光源方向、色温与@图1 一致；面料纹理与织法清晰，皮肤保留真实质感，边缘干净无抠图白边，商业级锐度。",
    "",
    "【禁止】不出现文字、水印、logo；不新增人物、道具或家具；不改变服装结构与图案位置。",
  )
  if (extra) lines.push(`补充要求：${extra}`)
  lines.push("输出单张成品图：不要拼图、不要分格；避免畸形手指、多余肢体与错位的五官。")
  return lines.join("\n")
}
