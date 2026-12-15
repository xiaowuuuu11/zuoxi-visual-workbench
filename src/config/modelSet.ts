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
 * 没有上传时就降级为「套图参考定姿势与道具」，再没有才回到纯底图 + 视角枚举。
 *
 * ── 景别不写死 ──
 * 参考图常是半身（裁到腰胯），提示词若写死「全身入画、头顶到脚底」，模型会补出
 * 一条腿和一双鞋，构图与参考图彻底无关。所以景别默认「跟随@图1 的裁切」，
 * 需要别的景别由用户在界面显式选择（见 MODEL_SET_FRAMINGS）。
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
      key: "front",
      angle: "front",
      label: "正面（同参考图）",
      prompt:
        "【角度｜正面，与@图1 一致】参考图里人物面朝镜头，这一组每一张都保持这个朝向：不要转成侧面或背面，也不要换机位。重复的是同一角度的相似款，不是转身连拍。",
    },
  ],
  side: [
    {
      key: "side",
      angle: "side",
      label: "侧面（同参考图）",
      prompt:
        "【角度｜侧面，与@图1 一致】参考图里人物是侧向的，这一组每一张都保持这个侧面朝向与身体侧影：不要转正，也不要转到背面。重复的是同一角度的相似款。",
    },
  ],
  back: [
    {
      key: "back",
      angle: "back",
      label: "背面（同参考图）",
      prompt:
        "【角度｜背面，与@图1 一致】参考图里人物背对镜头，这一组每一张都保持背面朝向：不要转成正面或侧面。背影、后脑发型与随身道具的背面形态要一致。",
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
    prompt: `${base.prompt}这是同一角度的另一次拍摄：发丝、手部、衣摆允许自然微差，其余（姿势、道具、人物、服装、背景、机位）全部保持一致，便于后期挑选。`,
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
    hint: "完全沿用参考图的背景",
    prompt:
      "背景处理：完全复刻@图1 的背景，环境、地面与墙体材质、光位与色温都一致，不重新布景、不改光位。",
  },
  {
    value: "slight",
    label: "背景可以轻微角度调整",
    hint: "同一场景，光位与陈设可微调",
    prompt:
      "背景处理：沿用@图1 的同一场景与光线，仅允许拍摄角度、光位与局部陈设轻微变化，仍能看出是同一个拍摄环境。",
  },
  {
    value: "newstyle",
    label: "背景做同风格变化",
    hint: "同风格重新布景",
    prompt:
      "背景处理：在与@图1 相同的风格与色调下重新布景，可以换具体的影棚陈设，但机位高度、景别与人物在画面中的位置不变。",
  },
]

export interface ModelSetPromptContext {
  /** 是否上传了套图参考（固定在服装之后的 @图3） */
  hasSetRef?: boolean
  /** 姿态参考图的 @图N 序号；未上传时传 undefined */
  poseRefIndex?: number
  /**
   * 这一张是否以「同一套服装刚出的正面成片」为底图续拍（侧/背面默认开启）。
   * 图生图模型几乎不会凭空把一个人转过去，但给它一张已经穿好这套衣服的
   * 正面成片再要求转身，成功率高得多——这才是侧背面能真出来的关键。
   */
  anchored?: boolean
}

/** 姿态参考图排在最后：套图参考占用了 @图3 时顺延到 @图4 */
export function modelSetPoseRefIndex(hasSetRef: boolean): number {
  return hasSetRef ? 4 : 3
}

export interface ModelSetFraming {
  value: "auto" | "half" | "threeQuarter" | "full"
  label: string
  hint: string
  /** 拼进【本次画面】的景别句；auto 跟随底图，其余为强制档 */
  prompt: string
}

/**
 * 景别：默认跟随参考图，绝不写死全身。
 *
 * 之前的版本把「全身入画、头顶到脚底」写进提示词，导致拿半身参考图
 * （裁到腰胯）也会被模型补出一条腿、一个鞋，构图直接和参考图无关。
 * 现在 auto 就照抄底图的取景范围，想换景别由用户显式选。
 */
export const MODEL_SET_FRAMINGS: ModelSetFraming[] = [
  {
    value: "auto",
    label: "跟随参考图",
    hint: "参考图裁到哪就出到哪",
    prompt:
      "机位与景别：沿用参考图里那张单人照的取景范围与裁切比例——它裁到腰胯就只出到腰胯、不补画腿和鞋；七分身就取到膝下；全身才到脚底。不擅自拉成全身，也不要额外裁切。参考图若是多格拼图或只有头肩特写，按服装品类给到能看清版型的半身到七分身。",
  },
  {
    value: "half",
    label: "半身",
    hint: "取到腰胯",
    prompt:
      "机位与景别：半身构图，画面取到腰胯位置，头顶留少量余量，衣服只展示上半身（领口、门襟、袖型、胸背版型），不出现腿与鞋。",
  },
  {
    value: "threeQuarter",
    label: "七分身",
    hint: "取到膝下",
    prompt:
      "机位与景别：七分身构图，画面取到膝盖或小腿位置，完整展示上衣与裤装的大半，不出现鞋底。",
  },
  {
    value: "full",
    label: "全身",
    hint: "头顶到脚底",
    prompt:
      "机位与景别：全身构图，头顶到脚底完整入画并留少量余量，人物不裁切。",
  },
]

export interface ModelSetPose {
  value: "follow" | "stand" | "bag" | "pocket" | "walk"
  label: string
  hint: string
  /** 拼进【姿态】段的具体动作。follow 走单独分支（照抄参考图） */
  prompt: string
}

/**
 * 姿态：必须逐项写成可执行的肢体动作，不能只说「参考@图3」。
 *
 * 「参考某张图」对模型来说不等于任何指令——它不知道要抄什么，最后退回
 * 默认的正面站直。所以这里把姿态拆成「双脚怎么站 / 重心在哪条腿 / 两只手
 * 放在哪 / 背包怎么背」四项，每一项都给死值；follow 档则明确列出要照抄
 * 的这四项，让模型知道"参考"具体指哪几件事。
 */
export const MODEL_SET_POSES: ModelSetPose[] = [
  {
    value: "follow",
    label: "照抄参考图",
    hint: "原样搬它的站姿",
    prompt:
      "逐项照抄@图1 里那个人的姿势与感觉，不要换成模板化的站姿：双脚怎么站（分开多少、有没有前后错开、哪只脚在前）、重心压在哪条腿、膝盖直还是微屈、双肩是否一高一低、两只手分别在哪（抓包带 / 插兜 / 垂放 / 扶衣摆）、背包是单肩还是双肩、包体挎在哪一侧、头有没有歪、整体情绪与身体松弛度。",
  },
]

/** 一次调用实际传入的参考图张数（模特 + 服装 + 可选参考），上游按输入图张数计价 */export function modelSetInputImageCount(hasSetRef: boolean, hasPoseRef: boolean): number {
  return 2 + (hasSetRef ? 1 : 0) + (hasPoseRef ? 1 : 0)
}

/** 生成某个视角的完整提示词（不含用户补充要求）
 *
 * 骨架对齐格调服务端模板的分段：一致性约束（服装 / 模特 / 背景 / 体态）
 * → 本次画面（景别 + 构图 + 视角）→ 光线与画质 → 禁止项。
 * 同一批图共用前置段，只换视角段，这是一套图能保持一致的原因。
 *
 * ── 为什么视角段必须排在景别段前面、而且必须带「可见 / 不可见」清单 ──
 * 图像编辑模型对「侧面机位」这类抽象说法几乎没有反应，它只认画面证据：
 * 看得到几只眼睛、几片前襟、门襟在画面哪个位置。之前视角段排在景别和
 * 「构图沿用参考图」后面，模型读到的最后一条硬指令是「沿用参考图」，
 * 于是把参考图里那个正面站直的人原样复刻一遍——这就是「永远出正面」的直接原因。
 *
 * ── 三条来源优先级（用户实测反馈后确定） ──
 * 1) 景别跟参考图走，绝不写死全身——半身参考图必须出半身；
 * 2) 姿势与随身道具：姿态参考图 > 套图参考图 > 模特图；
 * 3) 禁止项只禁「参考图里没有的东西」，不再把参考图自带的背包/帽子当成多余道具删掉。
 */
export function buildModelSetPrompt(
  scalars: Record<string, string | boolean | number | undefined | null>,
  view: ModelSetView,
  _ctx: ModelSetPromptContext = {},
): string {
  const bg =
    MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode || "keep")) || MODEL_SET_BG_MODES[0]
  const framing = MODEL_SET_FRAMINGS[0]
  const pose = MODEL_SET_POSES[0]
  const extra = String(scalars.prompt || "").trim()

  const lines = [
    "【任务】参考@图1 再拍一张电商模特套图：姿势、道具、光影、取景与构图整体照抄@图1，人是@图2 的模特，衣服换成@图3 的那套。这是同一组套图里的另一张相似款，不是把人转成别的角度。",
    "",
    "【参考图｜@图1】整体感觉以它为准：姿势与身体朝向、重心、双手位置、随身道具（背包 / 帽子 / 手持物）怎么拿怎么背、光源方向与色温、画面取景与裁切、人物在画面中的位置与留白，逐项照搬。不要根据@图2 的站姿或@图3 的摆法重新设计动作。",
    "",
    "【角度】",
    view.prompt,
    "",
    "【姿态】",
    pose.prompt,
    "随身道具照抄@图1：它有的背包、帽子、手持物都要在，位置与背法一致；它没有的不要新增。一组多张之间道具不能丢。",
    "",
    "【景别与构图】",
    framing.prompt,
    "机位高度、镜头距离、人物在画面中的位置与四周留白都跟@图1 一致，不拉近、不推远、不重新裁切。",
    "",
    "【一致性约束】",
    "人物：与@图2 同一人，五官比例、脸型、发型发长、肤色、年龄与体态比例不变，不美化、不换脸。@图2 若是多格拼图或多角度头像，只取其中正面那一格的人脸特征。",
    "服装：与@图3 同一件，品类、廓形、颜色、面料织法与光泽、领型、袖长裤长、口袋与拉链位置、印花大小与位置都不变，不改款、不改色、不加配饰。",
    bg.prompt,
    "",
    "【光线与画质】光源方向、色温与@图1 一致；面料纹理与织法清晰，皮肤保留真实质感，边缘干净无抠图白边，商业级锐度。",
    "",
    "【禁止】不出现文字、水印、logo；不新增参考图里没有的人物、道具或家具；不改变服装结构与图案位置；不拼图、不分格。",
  ]
  if (extra) lines.push(`补充要求：${extra}`)
  lines.push("输出单张成品图，避免畸形手指、多余肢体与错位的五官。")
  return lines.join("\n")
}
