/**
 * 模特套图：对齐格调大师的真实参数与行为。
 *
 * 输入（照抄格调套图页）：服装多图 + 模特一张 + 套图参考图一张（必填）
 * + 背景相似度三档 + 三个角度各自张数 + 补充要求。
 *
 * 传入顺序固定为 套图参考(图1) → 服装(图2) → 模特(图3)：
 * 图1 提供场景、构图、光线与整体感觉；图2 只提供服装款式；图3 只提供人物的脸、发型与身材。
 *
 * ── 2026-12-16 提示词多次返工（持续对照格调同图实拍） ──
 * 第一版：1000+ 字、用「@图1」、通篇「整体照抄@图1」→ 原样返回参考图。
 * 第二版：改成「换图2服装 + 换图3人物，其他保持图1不变」，参考图本身已是同人同款时变成无操作 → 仍复读参考图。
 * 第三版：改成「重新拍一张，姿势/动作/取景自然变化，不照搬图1」→ 姿势变了，但把构图也拉远成近全身、衣服细节也被重画。
 * 之后对照格调成片 + Seedream 官方多图编辑格式（「让图1人物穿上图2服装，替换为图3模特」）定型：
 * 图1 定构图/景别/背景/光线，图2 定服装款式细节，图3 定人，只改姿势。
 *
 * ── 服装分类 + 模特分类（对齐格调截图里的两个选择器） ──
 * 格调套图页有两组选择器（用户平时不选，但服务端模板很可能按它们拼提示词）：
 *   ① 服装分类：服装类型（连衣裙/外套/夹克/衬衣/T恤/针织衫/内搭/裤装/短裤/半裙/套装/配饰）
 *      + 性别（女装/男装/男女通用款）+ 年龄（老年/中年/青年/青少年/大童/中童/小童/幼儿）
 *   ② 模特分类：性别（女模/男模）+ 年龄（成人/中老年/青少年/大童/中童/小童/幼儿）
 * 照抄成同名参数：服装类型决定「展示重点 + 优先动作」（连衣裙优先提裙摆/转圈、T恤不让手臂挡图案…），
 * 模特性别 + 年龄决定「姿势库 + 身高体态 + 气质要求 + 风格句」。之前只有四套固定词太粗，现改为按维度组合。
 *
 * 对齐格调 imageSetBanana 的真实请求字段（服务端模板本身拿不到，只能对拍）：
 * referenceImages(图1) / garmentImages(图2) / modelImages(图3) / references（同参考图），
 * frontViewCount / sideViewCount / backViewCount 控制各角度张数，
 * backgroundMode 三档 fixed / adjust / restyle，模型 imageModelMode: FLASH_A（= seedream5.0flash）。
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

export interface ModelSetPoseItem {
  key: string
  label: string
  prompt: string
  /** 幼儿（70-95cm）也能稳稳做出来的简单动作 */
  easy?: boolean
}

/* ============================ 服装分类 ============================ */

export interface ModelSetGarmentType {
  key: string
  label: string
  /** 展示重点（拼进提示词，要求该品类关键部位完整露出、不被遮挡） */
  focus: string
  /** 优先从姿势库里挑这些 key 的动作，让动作服务服装展示 */
  preferPoseKeys: string[]
}

export const MODEL_SET_GARMENT_TYPES: ModelSetGarmentType[] = [
  {
    key: "dress",
    label: "连衣裙",
    focus: "完整展示连衣裙的领口、腰线与裙摆长度，裙摆自然垂落、不被手臂或腿部遮挡",
    preferPoseKeys: ["twirl", "hem", "hair"],
  },
  {
    key: "coat",
    label: "外套",
    focus:
      "展示外套的开合、门襟、领口与下摆，手可插兜或轻扶衣襟，但不要整片挡住前襟；保持图2原本的开合状态，不擅自扣扣子或拉拉链",
    preferPoseKeys: ["hem", "lapel", "collar"],
  },
  {
    key: "jacket",
    label: "夹克",
    focus:
      "展示夹克的肩线、门襟开合与下摆，手可插兜或轻扶门襟，但不要整片挡住门襟；保持图2原本的开合状态，不擅自拉拉链、不改变内搭露出",
    preferPoseKeys: ["lapel", "pocket-one", "pocket-both", "collar"],
  },
  {
    key: "shirt",
    label: "衬衣",
    focus: "展示衬衣的领型、门襟与袖口，袖口和扣子线条清晰",
    preferPoseKeys: ["cuff", "collar", "hem"],
  },
  {
    key: "tee",
    label: "T恤",
    focus: "T恤正面的图案、印花与领口完整露出，手臂和随身道具不要遮挡胸前图案",
    preferPoseKeys: ["natural", "wave", "hands-front", "peace", "head-tilt"],
  },
  {
    key: "knit",
    label: "针织衫",
    focus: "展示针织衫的织纹、领口与袖口质感，衣身平整不皱成一团",
    preferPoseKeys: ["cuff", "hem", "hands-back"],
  },
  {
    key: "inner",
    label: "内搭",
    focus: "展示内搭的领口、肩线与贴身版型，不被外套或手臂遮住",
    preferPoseKeys: ["natural", "hands-front", "hair"],
  },
  {
    key: "pants",
    label: "裤装",
    focus: "完整展示裤装的腰线、裤腿与裤长，双腿不要交叉遮挡",
    preferPoseKeys: ["pocket-one", "pocket-both", "step", "half-step", "toe"],
  },
  {
    key: "shorts",
    label: "短裤",
    focus: "展示短裤的裤长、裤腿与腰线，腿部自然露出、不被长上衣遮住",
    preferPoseKeys: ["toe", "step", "walk", "wave"],
  },
  {
    key: "skirt",
    label: "半裙",
    focus: "展示半裙的腰线与裙摆长度，裙摆自然垂落、不被手臂遮挡",
    preferPoseKeys: ["twirl", "hem", "hair"],
  },
  {
    key: "set",
    label: "套装",
    focus: "上下装的比例、版型与配色整体清晰完整，不要只露一半",
    preferPoseKeys: [],
  },
  {
    key: "accessory",
    label: "配饰",
    focus: "配饰在画面中完整清晰、位置醒目，人物动作配合突出配饰",
    preferPoseKeys: ["hat", "hair", "hand-waist", "waist"],
  },
]

export interface ModelSetOption {
  key: string
  label: string
}

/** 服装性别（对齐格调：女装 / 男装 / 男女通用款） */
export const MODEL_SET_GARMENT_GENDERS: ModelSetOption[] = [
  { key: "female", label: "女装" },
  { key: "male", label: "男装" },
  { key: "unisex", label: "男女通用款" },
]

/** 服装年龄（对齐格调服装选择器的 8 档） */
export const MODEL_SET_GARMENT_AGES: ModelSetOption[] = [
  { key: "senior", label: "老年" },
  { key: "middle", label: "中年" },
  { key: "youth", label: "青年" },
  { key: "teen", label: "青少年(150-170cm)" },
  { key: "big", label: "大童(140-160cm)" },
  { key: "mid", label: "中童(120-140cm)" },
  { key: "small", label: "小童(100-120cm)" },
  { key: "toddler", label: "幼儿(70-95cm)" },
]

/** 模特性别（对齐格调：女模 / 男模） */
export const MODEL_SET_MODEL_GENDERS: ModelSetOption[] = [
  { key: "female", label: "女模" },
  { key: "male", label: "男模" },
]

/** 模特年龄（对齐格调模特选择器的 7 档） */
export const MODEL_SET_MODEL_AGES: ModelSetOption[] = [
  { key: "adult", label: "成人" },
  { key: "mature", label: "中老年" },
  { key: "teen", label: "青少年" },
  { key: "big", label: "大童" },
  { key: "mid", label: "中童" },
  { key: "small", label: "小童" },
  { key: "toddler", label: "幼儿" },
]

/* ============================ 姿势库 ============================ */

/** 童装男童：4~10 岁男孩的自然活泼动作；带 easy 的可给幼儿用 */
const POSES_KID_BOY: Record<ModelSetAngleKey, ModelSetPoseItem[]> = {
  front: [
    {
      key: "natural",
      label: "自然站立",
      easy: true,
      prompt:
        "正面站立，一只脚略向前半步、重心落在后腿，双手自然垂放或一只手轻搭衣角，肩膀放松，看镜头露出自然的小笑容，不要双脚分开笔直站立的证件照姿势。",
    },
    {
      key: "wave",
      label: "挥手打招呼",
      easy: true,
      prompt:
        "正面站立，一只手抬起来朝镜头轻轻挥手打招呼，另一只手自然垂放，肩膀放松，笑容灿烂，像正要去玩。",
    },
    {
      key: "head-tilt",
      label: "歪头微笑",
      easy: true,
      prompt:
        "正面站好，双手轻轻交叠在身前，上身微微前倾一点，头歪向一侧，对着镜头开心地笑，天真活泼。",
    },
    {
      key: "hand-waist",
      label: "单手叉腰",
      prompt:
        "双脚自然分开站稳，一只手轻轻叉在腰侧，另一只手自然垂下，手肘稍微向外，头微微歪向一边，眼睛亮亮地看镜头。",
    },
    {
      key: "hem",
      label: "拉衣角展示",
      prompt:
        "正面站立，双手轻轻捏住外套两侧衣角或下摆向外拉一点，把衣服版型和图案展示出来，抬头看镜头笑。",
    },
    {
      key: "toe",
      label: "脚尖点地",
      easy: true,
      prompt:
        "正面站立，双手背在身后，一只脚脚尖轻轻点地或向后勾起一点，身体微微晃动，表情俏皮可爱。",
    },
    {
      key: "hat",
      label: "扶帽檐",
      easy: true,
      prompt:
        "一只手抬起来扶一下帽子、帽檐或领口，另一只手自然垂放，头微微侧着，像被叫到名字时抬头看向镜头。",
    },
    {
      key: "pocket-one",
      label: "单手插兜",
      easy: true,
      prompt:
        "一只手插进裤子口袋，另一只手自然垂放或轻搭衣角，身体正对镜头，重心落在一条腿上，肩膀放松，略带一点酷酷的表情看镜头。",
    },
    {
      key: "pocket-both",
      label: "双手插兜",
      easy: true,
      prompt:
        "双手插兜，肩膀放松，重心落在一侧腿上，头微微侧着，眼神从容有态度，不要站得笔直僵直。",
    },
    {
      key: "lapel",
      label: "手扶门襟",
      easy: true,
      prompt:
        "一只手轻扶外套门襟或领口，另一只手插兜或自然垂放，身体正对镜头，把门襟线条和内搭露出来，眼神自然有态度。",
    },
  ],
  side: [
    {
      key: "look-back",
      label: "侧身回头笑",
      easy: true,
      prompt: "身体侧向约30度站着，双手自然垂在身侧，头转向镜头笑，侧脸轮廓清晰，神态轻松。",
    },
    {
      key: "wave",
      label: "侧身挥手",
      easy: true,
      prompt:
        "身体侧转约30度，一只手抬起来朝镜头挥手，另一只手自然垂放，笑容自然，像边走边回头打招呼。",
    },
    {
      key: "hem",
      label: "侧身拉衣摆",
      prompt:
        "身体侧转约30度，一只手轻轻捏住衣角或衣摆向前拉一点，展示服装侧面版型，脸转向镜头。",
    },
    {
      key: "half-step",
      label: "侧身迈半步",
      prompt:
        "身体侧转约30度，像刚向前迈了半步就停住，前后脚自然错开，手臂自然微摆，侧脸看镜头。",
    },
    {
      key: "hands-back",
      label: "背手侧身",
      prompt:
        "身体侧转约30度，双手轻轻背在身后，挺起小胸脯，完整展示服装侧面版型，脸转向镜头。",
    },
    {
      key: "hat",
      label: "扶帽檐侧身",
      easy: true,
      prompt:
        "身体侧转约30度，一只手抬起来扶帽檐或轻轻摸头发，另一只手自然垂放，侧脸转向镜头笑。",
    },
  ],
  back: [
    {
      key: "look-back",
      label: "回头望",
      easy: true,
      prompt:
        "背对镜头站好，头微微侧转回头露出一点侧脸，双手自然垂在身侧，肩背放松，像听到有人叫他。",
    },
    {
      key: "hands-back",
      label: "背手站立",
      prompt:
        "背对镜头站好，双手轻轻背在身后，完整展示服装背部版型，头微微侧一点但不转正。",
    },
    {
      key: "head",
      label: "摸后脑勺",
      easy: true,
      prompt:
        "背对镜头站好，一只手抬起来摸后脑勺或扶帽檐，另一只手自然垂下，动作自然像抓拍。",
    },
    {
      key: "walk",
      label: "小跑走开",
      prompt:
        "像正往前小跑走开的瞬间，背对镜头迈出半步，手臂自然摆动，衣摆和头发有轻微动感。",
    },
    {
      key: "tilt",
      label: "歪头背站",
      easy: true,
      prompt: "背对镜头站好，头微微歪向一侧，双手自然垂放，身体放松，随意又自然。",
    },
    {
      key: "turn",
      label: "转身瞬间",
      prompt: "像正转过身去的瞬间，肩背微微转动，双臂自然，还留着一点侧脸轮廓。",
    },
  ],
}

/** 童装女童：小姑娘轻盈俏皮的动作 */
const POSES_KID_GIRL: Record<ModelSetAngleKey, ModelSetPoseItem[]> = {
  front: [
    {
      key: "natural",
      label: "自然站立",
      easy: true,
      prompt:
        "正面站立，一只脚略向前半步、重心落在后腿，双手自然垂放或轻搭衣角，肩膀放松，头轻轻歪向一侧，对着镜头甜甜地笑，不要双脚并拢笔直站立的证件照姿势。",
    },
    {
      key: "peace",
      label: "比耶",
      easy: true,
      prompt:
        "正面站立，一只手抬到脸侧比一个小小的耶，另一只手自然垂放，头歪向一侧，笑得眼睛弯弯的。",
    },
    {
      key: "hair",
      label: "扶头发",
      easy: true,
      prompt:
        "一只手抬起来轻轻碰一下头发或扶帽檐，另一只手自然垂放，头微微侧着，像被叫到名字时抬头看镜头。",
    },
    {
      key: "hands-front",
      label: "双手交叠",
      easy: true,
      prompt:
        "正面站好，双手轻轻交叠在身前，上身微微前倾一点，肩膀放松，表情乖巧又自然。",
    },
    {
      key: "hem",
      label: "轻拉衣摆",
      prompt:
        "正面站立，双手轻轻捏住衣摆两侧向外拉一点，把衣服版型和图案展示出来，抬头看镜头微笑。",
    },
    {
      key: "twirl",
      label: "轻轻转圈",
      prompt:
        "双脚轻轻踮起，衣摆或裙摆轻轻扬起，双手自然张开一点，笑得开心。",
    },
    {
      key: "toe",
      label: "脚尖点地",
      easy: true,
      prompt:
        "正面站立，双手背在身后，一只脚脚尖轻轻点地或向后勾起一点，身体微微晃动，俏皮可爱。",
    },
    {
      key: "pocket-one",
      label: "单手插兜",
      easy: true,
      prompt:
        "一只手插进裤子口袋，另一只手自然垂放或轻搭衣角，身体正对镜头，重心落在一条腿上，肩膀放松，自然又带点俏皮。",
    },
    {
      key: "pocket-both",
      label: "双手插兜",
      easy: true,
      prompt:
        "双手插兜，肩膀放松，重心落在一侧腿上，头微微侧着，神态自然从容，不要站得笔直僵直。",
    },
    {
      key: "lapel",
      label: "手扶门襟",
      easy: true,
      prompt:
        "一只手轻扶外套门襟或领口，另一只手插兜或自然垂放，身体正对镜头，把门襟线条和内搭露出来，表情自然。",
    },
  ],
  side: [
    {
      key: "look-back",
      label: "侧身回头笑",
      easy: true,
      prompt: "身体侧向约30度站着，双手自然垂在身侧，头转向镜头笑，侧脸线条柔和，神态轻松。",
    },
    {
      key: "wave",
      label: "侧身挥手",
      easy: true,
      prompt:
        "身体侧转约30度，一只手抬起来朝镜头挥挥手，另一只手自然垂放，笑容自然，像边走边回头打招呼。",
    },
    {
      key: "hem",
      label: "侧身提衣摆",
      prompt:
        "身体侧转约30度，一只手轻轻提住衣摆或裙摆向外拉开一点，展示服装侧面版型，脸转向镜头。",
    },
    {
      key: "half-step",
      label: "侧身迈半步",
      prompt:
        "身体侧转约30度，像刚向前迈了半步就停住，前后脚自然错开，手臂自然微摆，侧脸看镜头。",
    },
    {
      key: "hands-back",
      label: "背手侧身",
      prompt:
        "身体侧转约30度，双手轻轻背在身后，挺起小胸脯，完整展示服装侧面版型，脸转向镜头。",
    },
    {
      key: "hair",
      label: "扶头发侧身",
      easy: true,
      prompt:
        "身体侧转约30度，一只手抬起来轻轻拨一下头发或扶帽檐，另一只手自然垂放，侧脸转向镜头笑。",
    },
  ],
  back: [
    {
      key: "look-back",
      label: "回眸笑",
      easy: true,
      prompt:
        "背对镜头站好，头微微侧转回眸露出一点侧脸，双手自然垂在身侧，肩背放松，像听到有人叫她。",
    },
    {
      key: "hair",
      label: "摸头发",
      easy: true,
      prompt:
        "背对镜头站好，一只手抬起来轻轻摸一下马尾或后脑勺，另一只手自然垂下，动作自然像抓拍。",
    },
    {
      key: "hands-back",
      label: "背手站立",
      prompt:
        "背对镜头站好，双手轻轻背在身后，完整展示服装背部版型，头微微侧一点但不转正。",
    },
    {
      key: "walk",
      label: "小跑走开",
      prompt:
        "像正往前小跑走开的瞬间，背对镜头迈出半步，手臂自然摆动，衣摆和发丝有轻微动感。",
    },
    {
      key: "tilt",
      label: "歪头背站",
      easy: true,
      prompt: "背对镜头站好，头微微歪向一侧，双手自然垂放，身体放松，随意又自然。",
    },
    {
      key: "turn",
      label: "转身瞬间",
      prompt:
        "像正转过身去的瞬间，肩背微微转动，衣摆或裙摆轻轻扬起，双臂自然，还留着一点侧脸轮廓。",
    },
  ],
}

/** 青少年男：清爽少年感，介于童装与成人之间 */
const POSES_TEEN_BOY: Record<ModelSetAngleKey, ModelSetPoseItem[]> = {
  front: [
    {
      key: "natural",
      label: "自然站立",
      prompt:
        "正面站立，一只脚略向前半步、重心落在后腿，双手自然垂在身侧或轻插兜，肩膀放松，没有摆拍痕迹，看镜头表情清爽自然。",
    },
    {
      key: "pocket-one",
      label: "单手插兜",
      prompt:
        "一只手插在裤兜里，另一只手自然垂在身侧，重心落在一条腿上，肩线放松，头微微侧倾，带一点少年感的松弛。",
    },
    {
      key: "hem",
      label: "轻扶前襟",
      prompt:
        "一只手轻扶外套前襟或拉一拉衣摆，另一只手插兜，肩膀放松，头微微偏向一侧，像画册抓拍。",
    },
    {
      key: "cuff",
      label: "整理袖口",
      prompt: "低头看着手，一只手抬起整理袖口或前襟，另一只手插兜，重心落在一侧，抓拍感。",
    },
    {
      key: "half-turn",
      label: "转头看镜头",
      prompt:
        "身体基本正对镜头，双肩自然放松，一只手插兜，头转向镜头，眼神干净，表情轻松。",
    },
    {
      key: "step",
      label: "迈步停顿",
      prompt:
        "像刚往前迈半步就停住，前后脚自然错开，外套衣摆有轻微动态，双臂自然微摆，看向镜头。",
    },
    {
      key: "collar",
      label: "整理领口",
      prompt: "一只手轻扶领口或肩线，另一只手自然垂放，头微微侧着，像被叫到名字时抬头看镜头。",
    },
  ],
  side: [
    {
      key: "look-back",
      label: "侧身回眸",
      prompt: "身体侧转约30度，双手自然垂放，侧脸转向镜头，肩背放松，神态清爽。",
    },
    {
      key: "hands-back",
      label: "背手侧身",
      prompt: "身体侧转约30度，双手背在身后，肩背舒展，完整展示服装侧面版型，脸转向镜头。",
    },
    {
      key: "half-step",
      label: "侧身半步",
      prompt:
        "身体侧转约30度，前脚向前半步，重心留在后腿，手臂自然微摆，侧身看向镜头。",
    },
    {
      key: "pocket",
      label: "侧身插兜",
      prompt: "身体侧转约30度，一只手插兜，另一只手自然垂放，肩线放松，侧脸看镜头。",
    },
    {
      key: "hem",
      label: "侧身扶衣摆",
      prompt: "身体侧转约30度，一只手轻拉衣摆展示侧面版型，另一只手自然垂放，脸转向镜头。",
    },
    {
      key: "collar",
      label: "侧身整理领口",
      prompt: "身体侧转约30度，一只手抬起整理领口或帽沿，另一只手插兜，头微侧看向镜头。",
    },
  ],
  back: [
    {
      key: "look-back",
      label: "侧头回望",
      prompt:
        "背对镜头站立，头微微侧转露出一点侧脸但不转正，双手自然垂放，肩背放松。",
    },
    {
      key: "hands-back",
      label: "背手站立",
      prompt: "背对镜头站立，双手背在身后，肩背舒展，完整展示服装背部版型，头微侧不露正脸。",
    },
    {
      key: "pocket",
      label: "单手插兜",
      prompt: "背对镜头站立，一只手插兜，另一只手自然垂下，重心落在一条腿上，肩膀放松。",
    },
    {
      key: "turn",
      label: "转身瞬间",
      prompt: "像转身走到一半的瞬间，肩背略微转动，双臂自然微摆，还留着一点侧脸轮廓。",
    },
    {
      key: "head",
      label: "摸后脑勺",
      prompt: "背对镜头站立，一只手抬起摸后脑勺或整理后领，另一只手自然垂下，动作随意像抓拍。",
    },
    {
      key: "tilt",
      label: "歪头背站",
      prompt: "背对镜头站立，头微微歪向一侧，双手自然垂放，身体放松。",
    },
  ],
}

/** 青少年女：清甜少女感，不要成熟化 */
const POSES_TEEN_GIRL: Record<ModelSetAngleKey, ModelSetPoseItem[]> = {
  front: [
    {
      key: "natural",
      label: "自然站立",
      prompt:
        "正面站立，一只脚略向前半步、重心落在后腿，双手自然垂放或轻搭衣摆，肩膀放松，头轻轻歪向一侧，看镜头浅笑，清爽干净。",
    },
    {
      key: "hair",
      label: "别头发",
      prompt:
        "一只手抬起来把耳侧头发轻轻别到耳后，另一只手自然垂放，头微侧，像画册抓拍。",
    },
    {
      key: "waist",
      label: "手搭腰侧",
      prompt:
        "一只手轻搭腰侧，另一只手自然垂放，手肘微向外，重心偏一侧，体态舒展自然，不刻意。",
    },
    {
      key: "hem",
      label: "轻拉衣摆",
      prompt:
        "双手轻轻捏住衣摆两侧向外拉一点，展示衣服版型和图案，抬头看镜头微笑。",
    },
    {
      key: "half-turn",
      label: "转头看镜头",
      prompt:
        "身体基本正对镜头，双肩自然放松，一只手轻扶衣摆，头转向镜头，眼神干净有灵气。",
    },
    {
      key: "step",
      label: "迈步停顿",
      prompt:
        "像刚往前迈半步就停住，前后脚自然错开，衣摆与发丝有轻微动态，看向镜头。",
    },
    {
      key: "collar",
      label: "整理领口",
      prompt: "一只手轻扶领口或肩带，另一只手自然垂放，头微微侧着，表情自然轻松。",
    },
  ],
  side: [
    {
      key: "look-back",
      label: "侧身回眸",
      prompt: "身体侧转约30度，双手自然垂放，脸转向镜头，侧影线条柔和，神态清爽。",
    },
    {
      key: "hem",
      label: "侧身提衣摆",
      prompt:
        "身体侧转约30度，一只手轻提衣摆或裙摆向外拉开一点，展示侧面版型，脸转向镜头。",
    },
    {
      key: "hair",
      label: "侧身别头发",
      prompt:
        "身体侧转约30度，一只手抬起把头发别到耳后，另一只手自然垂放，头微侧看镜头。",
    },
    {
      key: "hands-back",
      label: "背手侧身",
      prompt: "身体侧转约30度，双手背在身后，肩背舒展，完整展示服装侧面版型，脸转向镜头。",
    },
    {
      key: "half-step",
      label: "侧身半步",
      prompt:
        "身体侧转约30度，前脚向前半步，重心留在后腿，手臂自然微摆，侧身看向镜头。",
    },
    {
      key: "collar",
      label: "整理领口",
      prompt: "身体侧转约30度，一只手轻扶领口或帽沿，另一只手自然垂放，头微侧看向镜头。",
    },
  ],
  back: [
    {
      key: "look-back",
      label: "回眸",
      prompt: "背对镜头站立，头微微侧转回眸露出侧脸，双手自然垂放，肩背放松。",
    },
    {
      key: "hair",
      label: "轻理头发",
      prompt: "背对镜头站立，一只手抬起轻理脑后头发，另一只手自然垂放，头微侧不露正脸。",
    },
    {
      key: "hands-back",
      label: "背手站立",
      prompt: "背对镜头站立，双手背在身后，肩背舒展，完整展示服装背部版型，头微侧不露正脸。",
    },
    {
      key: "turn",
      label: "转身瞬间",
      prompt: "像转身走到一半的瞬间，肩背略微转动，衣摆或裙摆轻轻扬起，还留着一点侧脸轮廓。",
    },
    {
      key: "walk",
      label: "走开瞬间",
      prompt: "像正往前走开的瞬间，背对镜头迈出半步，手臂自然微摆，衣摆和发丝有轻微动感。",
    },
    {
      key: "tilt",
      label: "歪头背站",
      prompt: "背对镜头站立，头微微歪向一侧，双手自然垂放，身体放松。",
    },
  ],
}

/** 成人男：品牌 lookbook 棚拍动作 */
const POSES_ADULT_MAN: Record<ModelSetAngleKey, ModelSetPoseItem[]> = {
  front: [
    {
      key: "pocket-one",
      label: "单手插兜",
      prompt:
        "一只手插在裤兜里只露拇指，另一只手自然垂在身侧轻碰裤缝，肩膀一高一低，重心落在一条腿上，胯部轻微侧移，头微微侧倾，眼神松弛看镜头。",
    },
    {
      key: "pocket-both",
      label: "双手插兜",
      prompt:
        "双手插在裤兜里，手肘自然向外打开，胯部微微侧移，重心落在一条腿上，肩膀放松，表情松弛带一点酷感。",
    },
    {
      key: "lapel",
      label: "扶前襟",
      prompt:
        "一只手轻扶外套前襟或门襟，另一只手插兜，手肘外展，头微微偏向一侧，肩膀放松，像品牌画册抓拍。",
    },
    {
      key: "cuff",
      label: "整理袖口",
      prompt: "低头不看镜头，一只手抬起整理袖口或前襟，另一只手插兜，重心落在一侧，抓拍感。",
    },
    {
      key: "half-turn",
      label: "转头看镜头",
      prompt:
        "身体基本正对镜头，双肩自然放松，一只手插兜，另一只手背在身后，头转向镜头，眼神从容有态度。",
    },
    {
      key: "step",
      label: "走动停顿",
      prompt:
        "像刚往前迈一步停下的瞬间，前后脚错开半步，外套衣摆有轻微动态，双臂自然微摆，看向镜头。",
    },
    {
      key: "waist",
      label: "手搭腰侧",
      prompt:
        "一只手轻搭腰侧或外套下摆边缘，另一只手插兜，手肘外展，重心偏移，姿态舒展有型。",
    },
    {
      key: "head-tilt",
      label: "歪头直视",
      prompt: "正面站立但重心偏一侧，双手轻插兜，头轻轻歪向一边，下巴略收，表情松弛。",
    },
  ],
  side: [
    {
      key: "lapel",
      label: "3/4 扶前襟",
      prompt:
        "身体侧转约30度，前肩略低，一只手轻扶外套前襟，另一只手插兜，脸转向镜头。",
    },
    {
      key: "pocket-glance",
      label: "插兜回眸",
      prompt: "身体侧转约30度，双手插兜，肩线放松，侧脸转向镜头，眼神从容。",
    },
    {
      key: "collar",
      label: "整理领口",
      prompt:
        "身体侧转约30度，一只手抬起整理领口或翻领，另一只手插兜，头微低看镜头，抓拍感。",
    },
    {
      key: "hands-back",
      label: "背手侧身",
      prompt: "身体侧转约30度，双手背在身后，挺肩收腹，完整展示外套侧面版型，脸转向镜头。",
    },
    {
      key: "half-step",
      label: "半步向前",
      prompt:
        "身体侧转约30度，前脚向前半步，重心留在后腿，一只手轻扶衣摆，另一只手自然下垂，侧身看向镜头。",
    },
    {
      key: "neck",
      label: "捏衣领",
      prompt: "身体侧转约30度，一只手轻捏衣领或帽沿，另一只手插兜，头微侧看向镜头。",
    },
  ],
  back: [
    {
      key: "pocket-glance",
      label: "插兜回望",
      prompt: "背面站立，双手插兜，手肘微弯，头微微侧转露出一点侧脸但不转正，肩线放松。",
    },
    {
      key: "pocket-one",
      label: "单手插兜",
      prompt: "背面站立，一只手插兜，另一只手自然垂下轻碰裤缝，重心落在一条腿上，肩膀放松。",
    },
    {
      key: "hem",
      label: "整理衣摆",
      prompt: "背面站立，一只手轻扶衣摆或后领，另一只手插兜，头微侧。",
    },
    {
      key: "hands-back",
      label: "背手站立",
      prompt: "背面站立，双手背在身后，肩背舒展，完整展示服装背部版型，头微侧不露正脸。",
    },
    {
      key: "turn",
      label: "转身瞬间",
      prompt: "像转身走到一半的瞬间，肩背略微转动，双臂自然微摆，重心偏一侧。",
    },
    {
      key: "waist",
      label: "手搭腰侧",
      prompt: "背面站立，一只手松垮地搭在腰侧或裤兜边，另一只手插兜，肩膀高低错落。",
    },
  ],
}

/** 成人女：品牌 lookbook 棚拍动作 */
const POSES_ADULT_WOMAN: Record<ModelSetAngleKey, ModelSetPoseItem[]> = {
  front: [
    {
      key: "hand-waist",
      label: "单手叉腰",
      prompt:
        "正面站立，一只手轻搭腰侧，另一只手自然垂放或插兜，手肘外展，重心落在一条腿上，腰线自然，头微侧看镜头。",
    },
    {
      key: "pocket-one",
      label: "单手插兜",
      prompt:
        "一只手插在裤兜里，另一只手轻扶外套前襟，肩线放松，重心偏一侧，头微微侧倾，眼神松弛。",
    },
    {
      key: "hem",
      label: "扶衣摆",
      prompt:
        "双手轻扶衣摆或外套下摆，身体正对镜头，一脚半步在前，重心偏一侧，姿态舒展有型。",
    },
    {
      key: "hair",
      label: "别头发",
      prompt:
        "一只手抬起来把耳侧头发轻轻别到耳后，另一只手自然垂放，头微侧，像画册抓拍。",
    },
    {
      key: "half-turn",
      label: "转头看镜头",
      prompt:
        "身体基本正对镜头，双肩自然放松，一只手轻扶前襟，另一只手背在身后，头转向镜头，眼神从容。",
    },
    {
      key: "step",
      label: "走动停顿",
      prompt:
        "像刚往前迈一步停下的瞬间，前后脚错开半步，衣摆与发丝有轻微动态，看向镜头。",
    },
    {
      key: "cuff",
      label: "整理袖口",
      prompt:
        "低头不看镜头，一只手整理袖口或领口，另一只手轻扶前襟，重心落在一侧，抓拍感。",
    },
  ],
  side: [
    {
      key: "look-back",
      label: "侧身扶前襟",
      prompt:
        "身体侧转约30度，一只手轻扶前襟或腰侧，另一只手自然垂放，脸转向镜头，侧影线条舒展。",
    },
    {
      key: "hem",
      label: "侧身拉衣摆",
      prompt:
        "身体侧转约30度，一只手轻拉衣摆展示侧面版型，另一只手轻扶腰侧，脸转向镜头。",
    },
    {
      key: "hands-back",
      label: "背手侧身",
      prompt: "身体侧转约30度，双手背在身后，挺肩收腹，完整展示服装侧面版型，脸转向镜头。",
    },
    {
      key: "half-step",
      label: "半步向前",
      prompt:
        "身体侧转约30度，前脚向前半步，重心留在后腿，一只手轻扶衣摆，侧身看向镜头。",
    },
    {
      key: "hair",
      label: "侧身别头发",
      prompt:
        "身体侧转约30度，一只手抬起把头发别到耳后，另一只手自然垂放，头微侧看镜头。",
    },
    {
      key: "collar",
      label: "捏衣领",
      prompt: "身体侧转约30度，一只手轻捏衣领或帽沿，另一只手扶腰侧，头微侧看向镜头。",
    },
  ],
  back: [
    {
      key: "look-back",
      label: "回眸",
      prompt: "背面站立，双手自然垂放，头微微侧转回眸露出侧脸，肩背放松。",
    },
    {
      key: "hand-waist",
      label: "手搭腰侧",
      prompt: "背面站立，一只手轻搭腰侧，另一只手插兜，肩膀放松，完整展示服装背部版型。",
    },
    {
      key: "hem",
      label: "整理衣摆",
      prompt: "背面站立，一只手轻扶后衣摆或后领，另一只手自然垂放，头微侧。",
    },
    {
      key: "hands-back",
      label: "背手站立",
      prompt: "背面站立，双手背在身后，肩背舒展，完整展示服装背部版型，头微侧不露正脸。",
    },
    {
      key: "turn",
      label: "转身瞬间",
      prompt: "像转身走到一半的瞬间，肩背略微转动，双臂自然微摆，重心偏一侧。",
    },
    {
      key: "hair",
      label: "轻理头发",
      prompt: "背面站立，一只手抬起轻理脑后头发，另一只手自然垂放，头微侧不露正脸。",
    },
  ],
}

/* ============================ 通用姿势（识别不可用时的兜底） ============================ */

/**
 * 没有识别出人群（年龄/性别）时用这套：不假设童装还是成人、男孩还是女孩，
 * 动作写成各年龄段都成立的自然商业站姿，同时避开扭胯、高冷、插兜等成人化摆拍。
 * 人物年龄感与性别特征本身交给图3，提示词里只要求「不变」。
 */
const POSES_NEUTRAL: Record<ModelSetAngleKey, ModelSetPoseItem[]> = {
  front: [
    { key: "natural", label: "自然站立", prompt: "正面站立，一只脚略向前半步、重心落在后腿，双肩放松，双手自然垂在身侧或轻搭衣角，神情放松带浅笑，看镜头。" },
    { key: "head-tilt", label: "歪头微笑", prompt: "头微微歪向一侧，肩膀放松，双手自然垂放或轻扶一侧衣摆，笑容自然。" },
    { key: "wave", label: "轻抬手", prompt: "一只手自然抬起，轻轻整理领口或把头发别到耳后，另一只手垂放，微笑看镜头。" },
    { key: "hands-front", label: "双手轻叠", prompt: "双手在身前自然轻叠，站姿放松，头微倾，微笑看镜头，手臂不要遮住服装正面。" },
    { key: "hem", label: "轻拉衣摆", prompt: "双手轻拉衣角或衣摆两侧，把服装正面完整展示出来，抬头看向镜头，表情自然。" },
    { key: "step", label: "轻迈半步", prompt: "一只脚向前轻迈半步，重心自然，双臂放松，像刚走一步站定的瞬间，神情自然。" },
    { key: "pocket-one", label: "单手插兜", prompt: "一只手插进裤子口袋，另一只手自然垂放或轻搭衣角，身体正对镜头，重心落在一条腿上，肩膀放松，眼神从容有态度。" },
    { key: "pocket-both", label: "双手插兜", prompt: "双手插兜，肩膀放松，重心落在一侧腿上，头微微侧着，眼神从容有态度，不要站得笔直僵直。" },
    { key: "lapel", label: "手扶门襟", prompt: "一只手轻扶外套门襟或领口，另一只手插兜或自然垂放，身体正对镜头，把门襟线条和内搭露出来，表情自然有态度。" },
  ],
  side: [
    { key: "side-stand", label: "侧身站立", prompt: "侧身站立约30度，身体放松，一只手轻放在身侧或衣摆上，头转向镜头，微笑自然。" },
    { key: "look-back", label: "侧身回眸", prompt: "侧身站立，头转回来看向镜头，肩膀放松，一只手轻搭在发梢或身侧，神情自然。" },
    { key: "half-step", label: "侧身迈半步", prompt: "侧身迈半步，前脚脚尖点地、后脚承重，手臂自然摆动，像慢慢转身的瞬间。" },
    { key: "hem", label: "侧身拉衣摆", prompt: "侧身站立，一只手轻拉衣摆展示侧面版型，脸看向镜头，笑容自然。" },
    { key: "hair", label: "侧身理头发", prompt: "侧身站立，一只手轻理耳边头发，另一只手自然垂放，头微侧，表情柔和。" },
  ],
  back: [
    { key: "hands-back", label: "背手站立", prompt: "背面站立，双手背在身后，肩背舒展，完整展示服装背部版型，头微侧不露正脸。" },
    { key: "look-back", label: "回头望", prompt: "背对镜头站立，头轻轻转向一侧肩膀方向，露出一点侧脸轮廓，肩膀放松。" },
    { key: "turn", label: "转身瞬间", prompt: "像转身走到一半的瞬间，肩背略微转动，双臂自然微摆，重心自然。" },
    { key: "head", label: "微侧头", prompt: "背面站立，双手自然垂放，头微微侧向一边，肩背舒展，展示服装背部版型。" },
    { key: "walk", label: "小步走开", prompt: "背对镜头像往前走了一小步又停住，双臂自然微摆，肩背放松。" },
  ],
}

/* ============================ 人物档案（按选择器组合出来） ============================ */

export type ModelSetAgeBand = "toddler" | "kid" | "teen" | "adult" | "mature"
export type ModelSetGender = "female" | "male"

export interface ModelSetProfile {
  band: ModelSetAgeBand
  gender: ModelSetGender
  /** true = 没识别出模特人群（年龄/性别），提示词走不假设人群的通用写法 */
  neutral: boolean
  /** 供 UI 显示，如「童装 · 男童 · 中童」 */
  title: string
  hint: string
  /** 提示词主体称呼，如 男童 / 少女 / 女模特 / 中老年男模特 */
  subject: string
  /** 体态/身高补充（拼进画面括号里），未选年龄时为空 */
  ageDetail: string
  style: string
  mood: string
  isKid: boolean
  /** 服装展示提示（选了服装类型才有） */
  garmentFocus: string
  /** 服装分类显示名（女装·连衣裙 等），未选为空 */
  garmentLabel: string
  poses: Record<ModelSetAngleKey, ModelSetPoseItem[]>
}

const AGE_META: Record<
  string,
  { band: ModelSetAgeBand; genderNote: Record<ModelSetGender, string>; detail: string; titleAge: string }
> = {
  toddler: {
    band: "toddler",
    genderNote: { female: "幼儿女童", male: "幼儿男童" },
    detail: "身高约70-95cm的幼儿",
    titleAge: "幼儿",
  },
  small: {
    band: "kid",
    genderNote: { female: "女童", male: "男童" },
    detail: "身高约100-120cm的小童",
    titleAge: "小童",
  },
  mid: {
    band: "kid",
    genderNote: { female: "女童", male: "男童" },
    detail: "身高约120-140cm的中童",
    titleAge: "中童",
  },
  big: {
    band: "kid",
    genderNote: { female: "女童", male: "男童" },
    detail: "身高约140-160cm的大童",
    titleAge: "大童",
  },
  teen: {
    band: "teen",
    genderNote: { female: "少女", male: "少年" },
    detail: "身高约150-170cm的青少年",
    titleAge: "青少年",
  },
  adult: {
    band: "adult",
    genderNote: { female: "女模特", male: "男模特" },
    detail: "成年人",
    titleAge: "成人",
  },
  mature: {
    band: "mature",
    genderNote: { female: "中老年女模特", male: "中老年男模特" },
    detail: "中老年人",
    titleAge: "中老年",
  },
}

function pickPoses(
  gender: ModelSetGender,
  band: ModelSetAgeBand,
  garmentTypeKey: string,
  neutral = false,
): Record<ModelSetAngleKey, ModelSetPoseItem[]> {
  let lib: Record<ModelSetAngleKey, ModelSetPoseItem[]>
  if (neutral) {
    lib = POSES_NEUTRAL
  } else if (band === "toddler" || band === "kid") {
    lib = gender === "female" ? POSES_KID_GIRL : POSES_KID_BOY
  } else if (band === "teen") {
    lib = gender === "female" ? POSES_TEEN_GIRL : POSES_TEEN_BOY
  } else {
    lib = gender === "female" ? POSES_ADULT_WOMAN : POSES_ADULT_MAN
  }
  const prefer = MODEL_SET_GARMENT_TYPES.find((g) => g.key === garmentTypeKey)?.preferPoseKeys || []
  const order = (list: ModelSetPoseItem[]): ModelSetPoseItem[] => {
    let arr = list
    if (band === "toddler") {
      const easy = list.filter((p) => p.easy)
      if (easy.length >= 3) arr = easy
    }
    if (!prefer.length) return arr
    const first = arr.filter((p) => prefer.includes(p.key))
    const rest = arr.filter((p) => !prefer.includes(p.key))
    first.sort((a, b) => prefer.indexOf(a.key) - prefer.indexOf(b.key))
    return [...first, ...rest]
  }
  return { front: order(lib.front), side: order(lib.side), back: order(lib.back) }
}

function moodFor(gender: ModelSetGender, band: ModelSetAgeBand): string {
  const keepMood = "神态与气质跟图1一致（图1是酷酷的淡定就保留酷感，图1爱笑就保持笑容），别改成另一种表情"
  if (band === "toddler") {
    return gender === "female"
      ? `幼儿女童：软萌可爱、表情天真，动作简单稳当；${keepMood}；不要复杂摆拍和成人化动作。`
      : `幼儿男童：憨态可爱、表情天真，动作简单稳当；${keepMood}；不要复杂摆拍和成人化动作。`
  }
  if (band === "kid") {
    return gender === "female"
      ? `女童自然甜美：动作轻盈灵动、有型不呆板；${keepMood}；不要站军姿式僵直，不要成人模特式的扭胯和刻意凹造型。`
      : `男童自然童真：姿态松弛有型、有男孩子气；${keepMood}；不要站军姿式僵直，不要扭胯和刻意凹造型。`
  }
  if (band === "teen") {
    return gender === "female"
      ? `少女清甜感：姿态轻盈自然、眼神干净有灵气；${keepMood}；不要小孩腔，不要成熟性感、扭胯和成人化的刻意凹造型。`
      : `少年清爽感：姿态放松自然、眼神干净，带一点松弛的少年气；${keepMood}；不要小孩腔，不要油腻高冷和刻意凹造型。`
  }
  if (band === "mature") {
    return gender === "female"
      ? `知性优雅、自然柔和，体态舒展从容；${keepMood}；不要装嫩或用力摆拍。`
      : `成熟稳重、自然亲和，姿态放松不僵硬；${keepMood}；不要装酷或用力摆拍。`
  }
  return gender === "female"
    ? `重心偏一条腿、肩线放松、头微倾、体态舒展，眼神从容有态度；${keepMood}；不要证件照式直站，不要双手贴腿。`
    : `重心偏一条腿、肩线一高一低、头微倾、眼神从容有态度；${keepMood}；不要证件照式直站，不要双手贴腿。`
}

function styleFor(band: ModelSetAgeBand): string {
  if (band === "toddler" || band === "kid") {
    return "童装棚拍，明亮柔和的自然光，干净清新的童装品牌画册质感"
  }
  if (band === "teen") {
    return "青少年服饰棚拍，干净明亮的自然光，清爽有少年感的品牌画册质感"
  }
  if (band === "mature") {
    return "品质服饰棚拍，柔和自然光，稳重高级的品牌画册质感"
  }
  return "商业时尚摄影，品牌画册 lookbook，棚拍柔光，时尚大片质感"
}

function bandTitle(band: ModelSetAgeBand, gender: ModelSetGender): string {
  const g = gender === "female" ? "女" : "男"
  if (band === "toddler" || band === "kid") return `童装 · ${g}童`
  if (band === "teen") return `青少年 · ${g}`
  if (band === "mature") return gender === "female" ? "中老年 · 女" : "中老年 · 男"
  return `成人 · ${g}`
}

/**
 * 把 scalars 里的服装分类 / 模特分类解析成一份完整的人物档案。
 * 兼容旧参数 msPersona（boy/girl/man/woman），历史任务回填也能正常预览。
 */
export function resolveModelSetProfile(
  scalars: Record<string, string | boolean | number | undefined | null>,
): ModelSetProfile {
  let modelGender = String(scalars.msModelGender ?? "").trim()
  let modelAge = String(scalars.msModelAge ?? "").trim()
  const legacy = String(scalars.msPersona ?? "").trim()
  if (!modelGender && legacy) {
    modelGender = legacy === "girl" || legacy === "woman" ? "female" : "male"
    if (!modelAge) modelAge = legacy === "man" || legacy === "woman" ? "adult" : "big"
  }
  const explicitAgeKey = modelAge && AGE_META[modelAge] ? modelAge : ""
  // 没识别出人群（缺年龄或缺性别）时不猜童装/成人、男/女，走通用写法
  const neutral = !explicitAgeKey || !modelGender
  const gender: ModelSetGender = modelGender === "female" ? "female" : "male"

  const ageKey = explicitAgeKey || "big"
  const meta = AGE_META[ageKey]
  const band = meta.band
  const explicitAge = !neutral && Boolean(explicitAgeKey)
  const ageDetail = explicitAge ? meta.detail : ""
  const subject = neutral ? "人物" : meta.genderNote[gender]
  const isKid = !neutral && (band === "toddler" || band === "kid")

  const garmentTypeKey = String(scalars.msGarmentType ?? "").trim()
  const garmentType = MODEL_SET_GARMENT_TYPES.find((g) => g.key === garmentTypeKey) || null
  const garmentGender =
    MODEL_SET_GARMENT_GENDERS.find((g) => g.key === String(scalars.msGarmentGender ?? "").trim()) || null
  const garmentAge =
    MODEL_SET_GARMENT_AGES.find((g) => g.key === String(scalars.msGarmentAge ?? "").trim()) || null
  const garmentAgeShort = garmentAge ? garmentAge.label.replace(/\(.*\)$/, "") : ""
  const garmentLabel = garmentType
    ? `${garmentGender ? garmentGender.label : ""}${garmentAgeShort}${garmentType.label}`
    : ""
  const garmentFocus = garmentType ? garmentType.focus : ""

  const titleParts = [bandTitle(band, gender)]
  // 童装档位才把身高段写进标题（小童/中童/大童/幼儿），成人/青少年/中老年不重复
  if (explicitAge && ["toddler", "small", "mid", "big"].includes(ageKey)) titleParts.push(meta.titleAge)
  const title = neutral ? "通用匹配" : titleParts.join(" · ")
  const hint = neutral
    ? "各年龄段通用的自然站姿"
    : `${gender === "female" ? "女孩/女性动作" : "男孩/男性动作"}${garmentType ? `，优先突出${garmentType.label}` : ""}`

  const neutralStyle = "干净真实的商业棚拍质感，柔和自然光，皮肤与布料纹理真实"
  const neutralMood =
    "姿态自然放松、有型不呆板，表情与气质跟图1一致（图1是酷酷的淡定就保留酷感，图1爱笑就保持笑容），动作贴合图3人物本身的年龄（小朋友自然童真，成年人自然大方），不套用与年龄不符的成人化摆拍，不夸张凹造型。"

  return {
    band,
    gender,
    neutral,
    title,
    hint,
    subject,
    ageDetail,
    style: neutral ? neutralStyle : styleFor(band),
    mood: neutral ? neutralMood : moodFor(gender, band),
    isKid,
    garmentFocus,
    garmentLabel,
    poses: pickPoses(gender, band, garmentTypeKey, neutral),
  }
}

const ANGLE_BASE: Record<ModelSetAngleKey, string> = {
  front: "人物身体正对镜头：双肩大体与画面平行（允许不超过 15° 的自然微转，胸口与服装门襟完整朝向镜头），脸看向镜头，肩线放松不端平；不要 3/4 侧身。",
  side: "人物身体侧转约30度，呈3/4侧面，侧脸轮廓清晰，脸可转向镜头；不要正对镜头站成正面。",
  back: "人物背对镜头，背部和服装后片完整朝向镜头，展示服装背部版型，头部可微侧但不露正脸；不要转成正面或侧面。",
}

export const MODEL_SET_VIEWPOINTS: Record<ModelSetAngleKey, ModelSetView[]> = {
  front: [{ key: "front", angle: "front", label: "正面", prompt: ANGLE_BASE.front }],
  side: [{ key: "side", angle: "side", label: "侧面", prompt: ANGLE_BASE.side }],
  back: [{ key: "back", angle: "back", label: "背面", prompt: ANGLE_BASE.back }],
}

/**
 * 取某角度第 index 张要用的视角：角度朝向不变，动作从「服装分类 + 模特分类」组合出的姿势库
 * 按张数轮换；超过姿势库数量时从头循环，并标注同角度补拍（允许自然微差）。
 * 第三个参数兼容传 scalars 对象或旧的 personaKey 字符串。
 */
export function modelSetViewFor(
  angle: ModelSetAngleKey,
  index: number,
  scalarsOrPersona?: Record<string, string | boolean | number | undefined | null> | string | null,
): ModelSetView {
  const scalars =
    typeof scalarsOrPersona === "string" || scalarsOrPersona == null
      ? { msPersona: scalarsOrPersona ?? "" }
      : scalarsOrPersona
  const profile = resolveModelSetProfile(scalars)
  const base = MODEL_SET_VIEWPOINTS[angle][0]
  const i = Math.max(0, Math.trunc(index) || 0)
  const name = angle === "front" ? "正面" : angle === "side" ? "侧面" : "背面"
  const angleLock =
    angle === "front"
      ? "身体正对镜头：双肩大体与画面平行（允许 15° 以内自然微转，胸口与服装门襟完整朝向镜头），不能 3/4 侧身"
      : angle === "side"
        ? "身体必须侧转约30度成 3/4 侧面，不能正对镜头"
        : "身体必须背对镜头，不能转成正面或侧面"
  const poses = profile.poses[angle]
  // 第 1 张：借用图1的手势、头部角度与神态，但身体朝向严格按所选角度重摆——
  // 图1只是姿势参考，不是让人把图1转个角度；用户选正面就必须真的正面。
  if (i === 0) {
    return {
      ...base,
      key: `${base.key}:ref`,
      label: `${base.label} · 参考图1姿势`,
      prompt: `${base.prompt}手势、头部角度、重心节奏与表情神态取图1（图1单手插兜就单手插兜、手扶衣襟就手扶衣襟、头歪着就歪着），只按图3人物的年龄自然还原；但不要照抄图1的身体朝向和转身角度——图1若是侧着身的，这里要${angleLock}；也不要改成双手自然垂放、笔直站立的普通站姿。`,
    }
  }
  // 第 2 张起：换一个明显不同的动作（手位、重心、头部朝向至少两处变化），
  // 朝向仍锁死在同一角度；不能靠「转一点角度」充当第二张。
  const pose = poses[(i - 1) % poses.length]
  const round = Math.floor((i - 1) / poses.length)
  const tail = round > 0 ? `这是${name}的第 ${i + 1} 张，动作与前面几张不同。` : ""
  return {
    ...base,
    key: `${base.key}#${i + 1}:${pose.key}`,
    label: `${base.label} · 第 ${i + 1} 张（${pose.label}）`,
    prompt: `动作换成：${pose.prompt}动作仍贴近图1的调性，像同一场拍摄换了个动作（只改手部动作、重心与头部朝向，神态气质保持图1那样），不要突然变成夸张活泼的摆拍；也不是把图1或上一张转个角度：手的位置、重心、头部朝向至少两处要和前面几张明显不同，道具按图1保留且不遮挡服装；${angleLock}。${tail}`,
  }
}

/** 某角度在给定张数下实际会用的视角列表 */
export function modelSetViewsFor(
  angle: ModelSetAngleKey,
  count: number,
  scalarsOrPersona?: Record<string, string | boolean | number | undefined | null> | string | null,
): ModelSetView[] {
  const n = Math.max(0, Math.trunc(count) || 0)
  return Array.from({ length: n }, (_, i) => modelSetViewFor(angle, i, scalarsOrPersona))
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
  value: "fixed" | "adjust" | "restyle"
  label: string
  hint: string
  prompt: string
}

/** 背景处理方式：与格调一致的三档单选（fixed / adjust / restyle） */
export const MODEL_SET_BG_MODES: ModelSetBgMode[] = [
  {
    value: "fixed",
    label: "背景完全不变",
    hint: "完全沿用参考图的背景",
    prompt: "背景与图1完全一致，不换背景、不改陈设、不改光线，也不拉远成全身。",
  },
  {
    value: "adjust",
    label: "背景可以轻微角度调整",
    hint: "同一场景，光位与陈设可微调",
    prompt: "背景沿用图1的同一场景与光线，仅随本张角度做轻微机位调整，不改陈设、不换场景。",
  },
  {
    value: "restyle",
    label: "背景做同风格变化",
    hint: "同风格重新布景",
    prompt: "背景换成与图1同风格、同色调的干净场景，光线方向与画面氛围不变。",
  },
]

export interface ModelSetFraming {
  value: "auto" | "half" | "threeQuarter" | "full"
  label: string
  hint: string
  prompt: string
}

/** 景别跟随参考图，不提供用户选项（格调没有该控件，不自己发明） */
export const MODEL_SET_FRAMINGS: ModelSetFraming[] = [
  {
    value: "auto",
    label: "跟随参考图",
    hint: "参考图裁到哪就出到哪",
    prompt: "机位与景别与图1一致。",
  },
]

/** 一次调用实际传入的参考图张数（模特 + 服装 + 套图参考），上游按输入图张数计价 */
export function modelSetInputImageCount(hasSetRef: boolean): number {
  return 2 + (hasSetRef ? 1 : 0)
}

/**
 * 生成某个视角的提示词（供 UI 预览与实际请求共用）。
 *
 * 按火山引擎《Seedream 4.0-5.0 提示词指南》官方格式撰写：
 * 1) 编辑公式「变化动作 + 变化对象 + 变化特征」，多图编辑明确每张图的角色与操作：
 *    「让图1中的人物穿上图2的服装，把图1中的人物替换为图3的男童/女童/少年/少女/女模特…」
 * 2) 一段连贯自然语言写画面：主体 + 行为 + 环境（图1定构图/背景，图3定人，图2定服装）；
 * 3) 明确写「保持不变」：构图、机位、景别、裁切、人物位置、图2服装细节、图3脸与发型；
 * 4) 人群由「服装分类 + 模特分类」组合而来（性别 × 年龄 × 服装类型）：
 *    主体称呼、身高体态、风格句、气质要求、姿势库、服装展示重点整套跟着换；
 * 5) 开头一句就下指令，总长控制在 300 字多一点，不提「@图N」。
 */
export function buildModelSetPrompt(
  scalars: Record<string, string | boolean | number | undefined | null>,
  view: ModelSetView,
): string {
  const profile = resolveModelSetProfile(scalars)
  const bg =
    MODEL_SET_BG_MODES.find((m) => m.value === String(scalars.msBgMode || "fixed")) || MODEL_SET_BG_MODES[0]
  const extra = String(scalars.prompt || "").trim()
  const subject = `图3的${profile.subject}`
  const subjectWithAge = profile.ageDetail ? `${subject}（${profile.ageDetail}）` : subject
  const outputKind = profile.neutral
    ? "服装"
    : profile.band === "toddler" || profile.band === "kid"
      ? "童装"
      : profile.band === "teen"
        ? "青少年服装"
        : "服装"
  const ageLine = profile.neutral
    ? "图3人物的年龄、性别与体貌特征不变，"
    : profile.isKid
      ? "孩子年龄与图3一致，"
      : "人物年龄、性别与图3一致，"
  const keepPerson = profile.neutral
    ? "图3的脸型、五官、发型、身材、年龄感与性别特征不变，不换脸、不美化，不把孩子画成大人、不把大人画成孩子"
    : "图3的脸型、五官、发型与身材不变，不换脸、不美化"
  const outputLine = `输出单张真实自然的${outputKind}电商模特照片，${ageLine}无文字、无水印、不分格。`
  const garmentExtra = profile.garmentFocus
    ? `服装重点（${profile.garmentLabel || "图2服装"}）：${profile.garmentFocus}。`
    : profile.neutral
      ? "服装展示：图2服装的领型、门襟、图案、下摆与袖口自然完整露出，手臂和道具不要遮挡。"
      : ""

  const angleName = view.angle === "front" ? "正面" : view.angle === "side" ? "侧面" : "背面"
  const poseLead = `服装严格按图2，姿势的动作、道具与画面氛围参照图1，但身体朝向严格按${angleName}来：图1的身体朝向与${angleName}不一致时一律改到${angleName}，不要照抄图1的转身角度。`
  const lines = [
    `让图1中的人物穿上图2的服装，把图1中的人物替换为${subject}：${poseLead}`,
    `画面：${subjectWithAge}穿着图2的服装，${view.prompt}${bg.prompt}`,
    `保持不变：图1的构图、机位、景别、裁切、人物大小和位置、光线与画面氛围，图1里的道具保留（手里拿的道具、场景摆件与图1同款同位置，图1没有就不额外添加），道具不遮挡服装；图2服装的款式、图案、领型、门襟、口袋、下摆、袖口与颜色严格按图2，开合状态严格与图2一致（敞开的保持敞开、扣上的保持扣上，不擅自拉拉链或改动内搭），不改款不改色；${keepPerson}。`,
    ...(garmentExtra ? [garmentExtra] : []),
    `风格：${profile.style}；${profile.mood}`,
    outputLine,
  ]
  if (extra) lines.push(`补充要求：${extra}`)
  return lines.join("\n")
}
