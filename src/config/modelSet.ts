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
      key: "frontal",
      angle: "front",
      label: "正面 0°",
      prompt:
        "【视角｜正面 0°】身体正对镜头，双肩平齐，脸朝正前方、视线平视。必须同时看到：左右两片前襟、完整领口、胸前图案的整个宽度、两只袖子的正面与两只手。看不到身体侧面与后背。",
    },
    {
      key: "frontal-slight",
      angle: "front",
      label: "正面微侧 15°",
      prompt:
        "【视角｜正面微侧 15°】仍面向镜头，身体绕纵轴偏约 15°：一侧肩膀略微靠前，胸前图案因透视被压窄一点，门襟略偏向画面一侧。两只眼睛都可见。重点展示前片版型、袖型与门襟走向。",
    },
  ],
  side: [
    {
      key: "profile-45",
      angle: "side",
      label: "45° 侧身",
      prompt:
        "【视角｜45° 侧身】身体绕纵轴转约 45°，介于正面与侧面之间。可见：靠镜头一侧完整的肩线、袖外侧与侧缝，胸前图案被透视压窄约一半、门襟移到画面偏一侧，鼻尖与下颌越过肩线轮廓，靠里那只眼睛被鼻梁挡住。转身只改身体朝向，重心仍落在同一条腿上。",
    },
    {
      key: "side-90",
      angle: "side",
      label: "90° 侧面",
      prompt:
        "【视角｜90° 侧面】身体绕纵轴转到约 90°，呈纯侧向姿势。可见：只有一只耳朵与侧脸轮廓（额头—鼻尖—下巴—下颌线连成一线），只有一侧肩膀与一只手臂的外侧，侧缝与袖外侧完整。不可见：另一侧肩膀、另一只手臂、大半个前襟与胸前图案，正面只留极窄一条边缘。鼻尖朝画面一侧伸出。",
    },
  ],
  back: [
    {
      key: "back-180",
      angle: "back",
      label: "背面 180°",
      prompt:
        "【视角｜背面 180°】身体完全转过去、背对镜头。可见：后脑与发际线、后领、肩背拼缝、后背版型、后摆（裤型若在取景范围内）。不可见：脸、胸口图案、门襟与拉链头，一点都不能露出。背包、帽子等佩戴类道具必须留在身上并露出背面形态（肩带搭在双肩、包体贴在背部中央）；手持道具在背面不可见时可省略。发型、发色与头型与@图1 一致。",
    },
    {
      key: "back-profile",
      angle: "back",
      label: "背身回眸",
      prompt:
        "【视角｜背身回眸】身体背对镜头，头向一侧回转约 30°–45°：露出侧脸、一只眼睛与下颌线，但肩背仍是画面主体。可见：肩背拼缝、后领、后背版型、后摆。胸前的图案与门襟基本不可见。头发自然垂落，不得遮住后领与拼缝。",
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
      "逐项照抄参考图里那个人的站姿，不要换成模板化的正面站姿：双脚怎么站（分开多少、有没有前后错开、哪只脚在前）、重心压在哪条腿、膝盖直还是微屈、双肩是否一高一低、两只手分别在哪（抓包带 / 插兜 / 垂放 / 扶衣摆）、背包是单肩还是双肩、包体挎在哪一侧、头有没有歪。",
  },
  {
    value: "stand",
    label: "自然直立",
    hint: "双脚与肩同宽",
    prompt:
      "自然直立的站姿：双脚与肩同宽、脚尖朝前，双腿伸直不并拢，双臂自然垂放于体侧、手掌放松贴着大腿外侧，双肩放平，头正不歪，表情平静。",
  },
  {
    value: "bag",
    label: "单肩背包",
    hint: "一手抓肩带",
    prompt:
      "单肩背包的日常站姿：包带搭在一侧肩上，同侧的手抬起来抓住胸前那段包带，另一只手自然垂放或轻扶裤缝，重心略压在那条脚上，身体放松不摆拍。",
  },
  {
    value: "pocket",
    label: "一手插兜",
    hint: "重心压一侧",
    prompt:
      "松弛的街拍站姿：一只手插在裤兜里（拇指留在兜外），另一只手自然垂放，一条腿微屈、重心压在这一侧，肩线略斜，头微微低一点。",
  },
  {
    value: "walk",
    label: "行走中",
    hint: "迈步抓拍",
    prompt:
      "行走中的抓拍姿态：前后脚错开约一步、前脚脚跟着地，双臂随步伐自然前后摆动，身体略前倾，衣摆与裤脚有轻微动态，不要定格成笔直站立。",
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
  ctx: ModelSetPromptContext = {},
): string {
  const bg =
    MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode || "keep")) || MODEL_SET_BG_MODES[0]
  const framing =
    MODEL_SET_FRAMINGS.find((f) => f.value === String(scalars.msFraming || "auto")) || MODEL_SET_FRAMINGS[0]
  const extra = String(scalars.prompt || "").trim()
  const poseRefIndex = ctx.poseRefIndex
  const turned = view.angle !== "front"

  const lines = [
    `【任务】拍这一张：人物是@图1 的那个人，衣服换成@图2 的整套服装，在同一个影棚里按下面的【视角】重新摆好身体的朝向拍一张${turned ? "——不是把参考图原样再画一遍" : ""}。`,
    ...(ctx.anchored
      ? [
          "",
          "【底图说明】@图1 是这一组里刚拍好的正面图：同一人、同一套服装、同一影棚已经成立。这张在它的基础上把身体转过去即可，人物、服装、背景、光线都不要再改。若它不够完整（只有头像或是多格拼图），就按其特征重建身体。",
        ]
      : []),
    "",
    "【视角】（最高优先级，先满足这一段）",
    view.prompt,
  ]
  if (turned) {
    lines.push(
      `@图1${ctx.hasSetRef ? " 与@图3" : ""} 里那个正面站直、面朝观众的姿势，这张不要沿用：身体必须按上面的角度转过去，画面里出现的应当是${view.label}的样子。参考图只提供「这是谁、穿什么、在哪拍、带什么道具」，不提供这一张的朝向。`,
    )
  }
  /** 姿态的来源图：姿态参考 > 套图参考 > 模特图 */
  const poseFrom = poseRefIndex ? `@图${poseRefIndex}` : ctx.hasSetRef ? "@图3" : "@图1"
  const pose =
    MODEL_SET_POSES.find((p) => p.value === String(scalars.msPose || "follow")) || MODEL_SET_POSES[0]
  lines.push("", "【姿态】（第二优先级：视角定朝向，这一段定四肢怎么摆）")
  if (pose.value === "follow") {
    lines.push(`体位：${pose.prompt}`)
    lines.push(`随身道具：背包 / 斜挎包 / 帽子 / 手持物同样照${poseFrom}，不要新增它没有的道具，也不要丢它已有的。`)
  } else {
    lines.push(`体位：${pose.prompt}`)
    lines.push(`随身道具：沿用${poseFrom} 里已经有的背包 / 帽子，背上就留着并露出对应形态，没有就不要凭空加。`)
  }
  if (turned) {
    lines.push("上面的四肢位置照写，只把整个身体的朝向按【视角】转过去——不要因为转身就把双手改成垂下。")
  }
  lines.push(
    "",
    "【景别与构图】",
    framing.prompt,
    "机位高度、镜头距离、人物在画面中的位置与四周留白，跟参考图里那张单人照一致；不拉近、不推远、不重新布景。",
    "",
    "【一致性约束】",
    "服装：与@图2 同一件，品类、廓形、颜色、面料织法与光泽、领型、袖长裤长、口袋与拉链位置、印花大小与位置都不变，不改款、不改色、不加配饰。",
    `模特：与@图1 同一人，五官比例、脸型、发型与发长、肤色、年龄、身高与体态比例不变，${turned ? "转到侧面/背面也要认得出是同一个人（重点保持后脑发型、发色与头型）" : "不美化、不换脸"}。@图1 若是多格拼图或多角度头像，只取其中正面那一格的人脸特征，身体按【视角】重新构建，不要把拼图构图带进画面。`,
    bg.prompt,
  )
  if (pose.value !== "follow") {
    lines.push(
      `参考图里的站姿不照抄：体位以【姿态】段写死的动作为准，随身道具沿用${poseFrom} 里已有的。长相、发型、肤色与服装仍只认@图1、@图2。`,
    )
  } else if (turned) {
    // 正面时下面【画面参考】已经说了姿势以它为准，这里只补「转身」这一层
    lines.push(
      `【${poseFrom}｜姿态来源】站姿、重心、双手位置与随身道具都以它为准；不参考其中的人物长相、发型、服装与背景。它的朝向与【视角】冲突时以【视角】为准：保留它的站姿与道具，把身体转到【视角】要求的角度。`,
    )
  }
  if (ctx.hasSetRef) {
    lines.push(
      poseRefIndex
        ? "【@图3｜画面参考】只参考它的色调、用光与影棚质感；姿势与随身道具由姿态参考图决定。"
        : turned || pose.value !== "follow"
          ? "【@图3｜画面参考】只借它的色调、用光、影棚质感与随身道具；它里面那个正面站姿的朝向不要沿用，身体朝向只按【视角】这一段。"
          : "【@图3｜画面参考】姿势、手持与佩戴的道具（背包、帽子等）、色调与用光以它为准；长相以@图1 为准，服装以@图2 为准。构图与景别不按它重新裁切，以上面【景别与构图】为准。",
    )
  }
  lines.push(
    "",
    "【光线与画质】光源方向、色温与@图1 一致；面料纹理与织法清晰，皮肤保留真实质感，边缘干净无抠图白边，商业级锐度。",
    "",
    "【禁止】不出现文字、水印、logo；不新增参考图里没有的人物、道具或家具；不改变服装结构与图案位置；不拼图、不分格。",
  )
  if (extra) lines.push(`补充要求：${extra}`)
  lines.push("输出单张成品图，避免畸形手指、多余肢体与错位的五官。")
  return lines.join("\n")
}
