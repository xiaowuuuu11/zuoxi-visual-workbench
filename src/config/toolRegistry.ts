import type { LucideIcon } from "lucide-react"
import {
  Shirt,
  Sparkles,
  Palette,
  Library,
  UserCog,
  Repeat2,
  Scissors,
  Box,
  ImagePlus,
  Trees,
  MessageSquare,
  Rocket,
  UserSquare2,
  Video,
} from "lucide-react"
import {
  buildProductShootLocalWorkflow,
  PRODUCT_SHOOT_LOCAL_IMAGE_NODES,
} from "@/config/productShootLocalWorkflow"
import {
  buildFaceUpscaleLocalWorkflow,
  FACE_UPSCALE_LOCAL_META,
} from "@/config/faceUpscaleLocalWorkflow"
import {
  buildPoseTransferLocalWorkflow,
  POSE_TRANSFER_LOCAL_META,
} from "@/config/poseTransferLocalWorkflow"
import {
  buildFaceSwapLocalWorkflow,
  FACE_SWAP_LOCAL_META,
} from "@/config/faceSwapLocalWorkflow"
import {
  buildOutfitChangeLocalWorkflow,
  OUTFIT_LOCAL_META,
} from "@/config/outfitChangeLocalWorkflow"
import {
  buildOutdoorShootLocalWorkflow,
  OUTDOOR_FREE_CLOUD_WORKFLOW_ID,
  OUTDOOR_FIXED_SINGLE_CLOUD_WORKFLOW_ID,
  OUTDOOR_FIXED_MULTI_CLOUD_WORKFLOW_ID,
  OUTDOOR_SHOOT_LOCAL_IMAGE_NODES,
} from "@/config/outdoorShootLocalWorkflow"
import {
  buildColorSwapLocalWorkflow,
  COLOR_SWAP_LOCAL_IMAGE_NODES,
  COLOR_SWAP_LOCAL_META,
  COLOR_SWAP_CLOUD_WORKFLOW_ID,
} from "@/config/colorSwapLocalWorkflow"
import {
  buildPersonThreeViewLocalWorkflow,
  PERSON_THREE_VIEW_LOCAL_IMAGE_NODES,
  PERSON_THREE_VIEW_LOCAL_META,
  PERSON_THREE_VIEW_CLOUD_WORKFLOW_ID,
} from "./personThreeViewLocalWorkflow"
import {
  buildFlatTo3dLocalWorkflow,
  FLAT_TO_3D_LOCAL_META,
} from "./flatTo3dLocalWorkflow"

export type FieldType = "image" | "images" | "video" | "videos" | "text" | "textarea" | "switch" | "select"

export interface ToolFieldOption {
  label: string
  value: string
}

export interface ToolField {
  key: string
  label: string
  type: FieldType
  required?: boolean
  placeholder?: string
  description?: string
  maxCount?: number
  minCount?: number
  readOnly?: boolean
  /** 多图槽（如服装多张） */
  multi?: boolean
  defaultValue?: string | boolean
  options?: ToolFieldOption[]
  group?: "main" | "advanced"
  /** 只在特定模式下显示（对应 scalars 字段） */
  mode?: string
}

export interface ToolScalarControl {
  name: string
  label: string
  type: "select" | "number"
  options?: { label: string; value: string }[]
  defaultValue: string
  min?: number
  max?: number
  step?: number
}

export type ToolBackend = "runninghub" | "comfyui-local"

export interface ComfyImageSlot {
  // 上传字段名 -> 工作流节点 id（输入字段 key 是 image 的 LoadImage）
  fieldKey: string
  nodeId: string
}

export interface RhWorkflowSlot {
  node: string
  slot: string
  label?: string
  /** 对应 tool.fields 的 key，用来映射 file */
  fieldKey: string
  /** 多图批量字段（循环每张图提交一次） */
  multi?: boolean
  /** 可选字段，没上传就跳过 */
  optional?: boolean
  /** 文本字段（非图片），直接传 scalars 值 */
  isText?: boolean
  /** 固定值字段：运行时用 value 直接覆盖（不从 UI/state 读），用于 RHSettingsNode 这类凭证节点 */
  fixedValue?: string
}
export interface RhWorkflowDef {
  workflowId: string
  title?: string
  fields: RhWorkflowSlot[]
}

export interface RhToolConfig {
  workflowTitle?: string
  workflowId?: string
  promptWorkflowId?: string
  /** RH AI 应用（走 /api/aigc/ai-app/<slug> 路由）。true 时忽略下面所有老字段，按 slug 调 callAiAppAndPoll */
  aiApp?: boolean
  /** AI 应用的 slug（pb_hooks 文件名前缀，跟 install_ai_app 的 slug 一致） */
  aiAppSlug?: string
  /** 待修复图字段 */
  imageNode: string
  imageSlot: string
  /** 脸部修复参考模特图字段（mode=upscale+face 时才传） */
  personImageNode?: string
  personImageSlot?: string
  /** 姿势迁移：pose 节点/槽 */
  poseImageNode?: string
  poseImageSlot?: string
  /** 多输入节点通用工作流（如姿势迁移）：按 modelVariant 取 */
  rhWorkflows?: Record<string, RhWorkflowDef>
  /** 脸部修复工作流：按 personKey（通用/丁真/初中生）取 */
  faceWorkflows?: Record<string, { workflowId: string; title: string; imageNode?: string; imageSlot?: string }>
}

export interface AigcToolConfig {
  toolKey: string
  name: string
  description: string
  icon: LucideIcon
  enabled: boolean
  comingSoon?: string
  backend: ToolBackend
  // runninghub 后端
  model: string
  rhConfig?: RhToolConfig
  /** 脸部修复工作流：按 personKey 取 */
  faceWorkflows?: Record<string, { workflowId: string; title: string; imageNode?: string; imageSlot?: string }>
  // comfyui-local 后端
  comfyNodeMapping?: ComfyImageSlot[]
  buildComfyWorkflow?: (input: {
    uploadedFilenames: Record<string, string>
    multiUploadedFilenames: Record<string, string[]>
    scalars: Record<string, string | boolean>
    apiKey?: string
  }) => Record<string, unknown>
  outputType: "image" | "video"
  promptSource?: "manual" | "runninghub-workflow" | "external-api"
  aspectRatioDefault: string
  resolutionDefault: string
  fields: ToolField[]
  scalarControls: ToolScalarControl[]
  buildPrompt: (values: Record<string, unknown>) => string
}

const PRODUCT_SHOOT_FIELDS: ToolField[] = [
  { key: "personImage", label: "人物形象", type: "image", required: true, description: "模特脸部/人物基准" },
  { key: "figureImage", label: "身材比例", type: "image", required: true, description: "头身比与身材参照" },
  { key: "styleImage", label: "上装", type: "image", required: true, description: "主服装款式" },
  { key: "outfitImage", label: "下装", type: "image", description: "开关「有下装」打开时必传" },
  { key: "hatImage", label: "帽子", type: "image", description: "开关「戴帽子」打开时必传" },
  { key: "shoesImage", label: "鞋子", type: "image", description: "开关「穿鞋子」打开时必传" },
  { key: "bagImage", label: "背包", type: "image", description: "开关「背包」打开时必传" },
  { key: "bgImage", label: "背景", type: "image", required: true, description: "默认白色棚拍背景，可自行替换" },
  { key: "poseImages", label: "姿势参考（批量）", type: "images", required: true, maxCount: 10, description: "必传至少 1 张。AI 会按这些姿势自动出图" },
  {
    key: "hasTop", label: "有上装", type: "switch", defaultValue: true, group: "main",
  },
  {
    key: "hasHat", label: "戴帽子", type: "switch", defaultValue: true, group: "main",
  },
  {
    key: "hasOutfit", label: "有下装", type: "switch", defaultValue: true, group: "main",
  },
  {
    key: "hasShoes", label: "穿鞋子", type: "switch", defaultValue: true, group: "main",
  },
  {
    key: "hasBag", label: "背包", type: "switch", defaultValue: true, group: "main",
  },
  {
    key: "fullBody", label: "构图", type: "switch", defaultValue: true, group: "main",
    description: "开=全身构图，关=半身构图",
  },
  {
    key: "extraPrompt", label: "额外提示词", type: "text",
    defaultValue: "",
    placeholder: "如：表情俏皮可爱、自信微笑、高冷气质、特定场景氛围…", group: "main",
  },
]

export const TOOL_REGISTRY: AigcToolConfig[] = [
  {
    toolKey: "prompt-generation",
    name: "提示词生成",
    description: "使用参考图片和要求生成 MiniMax H3 提示词",
    icon: Video,
    enabled: true,
    backend: "runninghub",
    model: "",
    outputType: "video",
    promptSource: "runninghub-workflow",
    aspectRatioDefault: "",
    resolutionDefault: "",
    rhConfig: { imageNode: "20", imageSlot: "image", workflowId: "2095396104799084545" },
    fields: [{ key: "referenceImages", label: "参考图片", type: "images", required: true }, { key: "prompt", label: "提示词要求", type: "textarea", required: true }],
    scalarControls: [{ name: "duration", label: "生成时长", type: "select", defaultValue: "15", options: [{ label: "5 秒", value: "5" }, { label: "10 秒", value: "10" }, { label: "15 秒", value: "15" }, { label: "20 秒", value: "20" }] }],
    buildPrompt: () => "",
  },
  {
    toolKey: "outfit-video",
    name: "服装展示视频",
    description: "用模特图和平铺图生成服装展示视频",
    icon: Video,
    enabled: true,
    backend: "runninghub",
    model: "",
    outputType: "video",
    promptSource: "manual",
    aspectRatioDefault: "9:16",
    resolutionDefault: "0.9",
    rhConfig: { imageNode: "37", imageSlot: "image", workflowId: "2091490340386058242" },
    fields: [
      { key: "modelImages", label: "模特图", type: "images", required: true, minCount: 5, maxCount: 5 },
      { key: "flatImages", label: "平铺图", type: "images", required: true, minCount: 2, maxCount: 2 },
      { key: "prompt", label: "生成提示词", type: "textarea", required: true, placeholder: "粘贴已有提示词或从提示词生成导入" },
    ],
    scalarControls: [
      { name: "aspectRatio", label: "比例", type: "select", defaultValue: "9:16", options: [{ label: "9:16", value: "9:16" }, { label: "3:4", value: "3:4" }, { label: "16:9", value: "16:9" }] },
    ],
    buildPrompt: () => "",
  },
  {
    toolKey: "video-upscale",
    name: "视频放大",
    description: "放大本地视频或服装展示视频结果",
    icon: Video,
    enabled: true,
    backend: "runninghub",
    model: "",
    outputType: "video",
    aspectRatioDefault: "",
    resolutionDefault: "",
    rhConfig: { imageNode: "", imageSlot: "", workflowId: "2084910196073259010" },
    fields: [{ key: "video", label: "视频", type: "video", required: true }],
    scalarControls: [],
    buildPrompt: () => "",
  },
  {
    toolKey: "product-shoot",
    name: "棚拍图生成",
    description: "上传服装、人物、配饰参考图，一键生成电商模特棚拍图",
    icon: Shirt,
    enabled: true,
    backend: "runninghub",
    model: "",
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        "1": {
          workflowId: "2091706436597411842",
          title: "棚拍图生成·新版",
          fields: [
            { node: "59", slot: "image", label: "姿势参考", fieldKey: "poseImages", multi: true },
            { node: "61", slot: "image", label: "身材比例", fieldKey: "figureImage" },
            { node: "12", slot: "image", label: "人物形象", fieldKey: "personImage" },
            { node: "13", slot: "image", label: "默认背景", fieldKey: "bgImage" },
            { node: "6", slot: "image", label: "上装", fieldKey: "styleImage" },
            { node: "7", slot: "image", label: "上/下装搭配", fieldKey: "outfitImage", optional: true },
            // 新版棚拍契约明确使用国内站钱包 Key，不能走 AI_WALLET_KEY 的国际站优先回退。
            { node: "66", slot: "apiKey", label: "运行 Key", fieldKey: "__node_key", isText: true, fixedValue: "CN_WALLET_KEY" },
            { node: "53", slot: "boolean", label: "构图", fieldKey: "fullBody", isText: true },
            { node: "52", slot: "boolean", label: "上装开关", fieldKey: "hasTop", isText: true },
            { node: "55", slot: "boolean", label: "下装开关", fieldKey: "hasOutfit", isText: true },
            { node: "54", slot: "boolean", label: "帽子开关", fieldKey: "hasHat", isText: true },
            { node: "56", slot: "boolean", label: "鞋子开关", fieldKey: "hasShoes", isText: true },
            { node: "57", slot: "boolean", label: "背包开关", fieldKey: "hasBag", isText: true },
            { node: "67", slot: "aspectRatio", label: "图片比例", fieldKey: "aspectRatio", isText: true },
            { node: "67", slot: "resolution", label: "分辨率", fieldKey: "resolution", isText: true },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2K",
    // 本地 ComfyUI：260810 用户工作流（Qwen 姿态 + RH 图生图 #65）
    comfyNodeMapping: Object.entries(PRODUCT_SHOOT_LOCAL_IMAGE_NODES).map(([fieldKey, nodeId]) => ({
      fieldKey,
      nodeId,
    })),
    buildComfyWorkflow: (input) => buildProductShootLocalWorkflow(input),
    fields: PRODUCT_SHOOT_FIELDS,
    scalarControls: [
      {
        name: "aspectRatio", label: "画面比例", type: "select", defaultValue: "3:4",
        // RH_RhartImageG2 支持的标准比例（260810 工作流默认 3:4）
        options: [
          { label: "1:1", value: "1:1" },
          { label: "4:3", value: "4:3" },
          { label: "3:2", value: "3:2" },
          { label: "16:9", value: "16:9" },
          { label: "21:9", value: "21:9" },
          { label: "3:4", value: "3:4" },
          { label: "2:3", value: "2:3" },
          { label: "4:5", value: "4:5" },
          { label: "5:7", value: "5:7" },
          { label: "9:16", value: "9:16" },
          { label: "9:21", value: "9:21" },
        ],
      },
      {
        name: "resolution", label: "清晰度", type: "select", defaultValue: "2K",
        options: [
          { label: "1K", value: "1K" },
          { label: "2K", value: "2K" },
          { label: "4K", value: "4K" },
        ],
      },
    ],
    buildPrompt: (v) => {
      const hasHat = v.hasHat !== false
      const hasOutfit = v.hasOutfit !== false
      const hasShoes = v.hasShoes !== false
      const hasBag = v.hasBag !== false
      const isFullBody = v.fullBody !== false
      const composition = isFullBody ? "全身构图" : "半身构图"
      const extra = String(v.extraPrompt || "").trim()
      const hasPoseImgs = Array.isArray(v.poseList) && (v.poseList as unknown[]).length > 0
      const segs: string[] = []
      segs.push("电商商业摄影，高清质感，专业棚拍灯光，真实人像，皮肤自然")
      if (hasPoseImgs) segs.push(`${composition}，人物肢体动作、重心、朝向参考批量姿势参考图自然呈现`)
      else segs.push(`${composition}，自然站姿`)
      if (hasOutfit) segs.push("穿着上装和下装，服装细节清晰还原")
      if (hasHat) segs.push("真实地戴着参考图的帽子")
      if (hasShoes) segs.push("穿着参考图的鞋子")
      if (hasBag) segs.push("背着参考图的背包")
      if (extra) segs.push(extra)
      segs.push("白色棚拍背景，干净高级，商品主体突出，无多余水印文字")
      return segs.join("，") + "。"
    },
  },
  {
    toolKey: "face-upscale",
    name: "高清放大",
    description: "修复细节，高清放大，五官更精致",
    icon: Sparkles,
    enabled: true,
    backend: "runninghub",
    model: "",
    // 与姿势迁移同一套 rhWorkflows 提交路径：只走 CN 站 RH 币 Key，不注入钱包/Settings
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        // 仅高清
        "upscale-only": {
          workflowId: "2089604533235306497",
          title: "仅高清放大",
          fields: [
            { node: "20", slot: "image", label: "待高清图片", fieldKey: "images", multi: true },
          ],
        },
        // 高清+脸部修复：通用
        "face-generic": {
          workflowId: "2089609279543271426",
          title: "脸部重绘+高清·通用",
          fields: [
            // LoadImage #419 待高清图；easy float #407 重绘幅度（0.2–0.4）
            // 提交路径与姿势迁移/换装相同：upload → fileName → nodeInfoList
            { node: "419", slot: "image", label: "待高清图片", fieldKey: "images", multi: true },
            { node: "407", slot: "value", label: "重绘幅度", fieldKey: "redrawStrength", isText: true },
          ],
        },
        // 丁真版已下线。云端脸部修复只允许使用通用工作流，避免旧任务/旧缓存误调用旧 API。
        // 初中生待补
        "face-student": {
          workflowId: "",
          title: "脸部重绘+高清·初中生",
          fields: [
            { node: "400", slot: "image", label: "待高清图片", fieldKey: "images", multi: true },
          ],
        },
      },
    },
    // 兼容旧字段：部分 UI/注释仍读 faceWorkflows
    faceWorkflows: {
      generic: { workflowId: "2089609279543271426", title: "脸部重绘+高清·通用", imageNode: "419", imageSlot: "image" },
      // 丁真版仅保留本地工作流配置，不再暴露云端 workflowId。
      dingzhen: { workflowId: "", title: "脸部重绘+高清·丁真", imageNode: "400", imageSlot: "image" },
      student: { workflowId: "", title: "脸部重绘+高清·初中生", imageNode: "400", imageSlot: "image" },
    },
    outputType: "image",
    aspectRatioDefault: "1:1",
    resolutionDefault: "2k",
    // 本地 ComfyUI：三份纯本机工作流（仅高清 / 通用脸修 / 丁真脸修）
    comfyNodeMapping: [
      { fieldKey: "images", nodeId: FACE_UPSCALE_LOCAL_META["upscale-only"].loadNode },
    ],
    buildComfyWorkflow: (input) => buildFaceUpscaleLocalWorkflow(input),
    fields: [
      { key: "images", label: "待修复图片（批量）", type: "images", required: true, maxCount: 20 },
      { key: "mode", label: "处理模式", type: "select", defaultValue: "upscale-only" },
      { key: "personKey", label: "参考模特", type: "select", defaultValue: "generic", options: [
        { label: "通用版本", value: "generic" },
        { label: "丁真", value: "dingzhen" },
        { label: "初中生", value: "student" },
      ]},
      // 高清+脸部修复：重绘幅度（UI 滑块；提交时写入 #407 / KSampler denoise）
      { key: "redrawStrength", label: "重绘幅度", type: "text", required: false, defaultValue: "0.34" },
    ],
    scalarControls: [],
    buildPrompt: () => "",
  },
  {
    toolKey: "ai-background",
    name: "背景生成",
    description: "多模式：详情页生成 / 背景替换",
    icon: Palette,
    enabled: false,
    comingSoon: "暂时下线",
    backend: "runninghub",
    model: "",
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        "detail": {
          workflowId: "",
          title: "详情页生成",
          fields: [
            { node: "", slot: "image", label: "详情页参考", fieldKey: "detailRefImage" },
            { node: "", slot: "image", label: "人物穿搭", fieldKey: "outfitImage" },
            { node: "", slot: "image", label: "款式高清图", fieldKey: "styleImage", optional: true },
            { node: "", slot: "image", label: "人物形象图", fieldKey: "personImage", optional: true },
            { node: "", slot: "text", label: "提示词", fieldKey: "prompt", isText: true },
          ],
        },
        "bg": {
          workflowId: "",
          title: "背景替换",
          fields: [
            { node: "", slot: "image", label: "背景参考", fieldKey: "bgImage" },
            { node: "", slot: "image", label: "人物穿搭", fieldKey: "outfitImage" },
            { node: "", slot: "image", label: "表情参考", fieldKey: "faceImage", optional: true },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2K",
    fields: [
      { key: "bgMode", label: "模式", type: "select", defaultValue: "detail", options: [
        { label: "详情页生成", value: "detail" },
        { label: "背景替换", value: "bg" },
      ]},
      { key: "detailRefImage", label: "详情页参考图", type: "image", required: true, mode: "detail" },
      { key: "outfitImage", label: "人物穿搭参考图", type: "image", required: true },
      { key: "styleImage", label: "款式高清图（可选）", type: "image", required: false, mode: "detail" },
      { key: "personImage", label: "人物形象图（可选）", type: "image", required: false, mode: "detail" },
      { key: "prompt", label: "补充提示词", type: "text", required: false, mode: "detail" },
      { key: "bgImage", label: "背景参考图", type: "image", required: true, mode: "bg" },
      { key: "faceImage", label: "表情参考图（可选）", type: "image", required: false, mode: "bg" },
    ],
    scalarControls: [],
    buildPrompt: () => "",
  },
  {
    toolKey: "pose-transfer",
    name: "姿势迁移",
    description: "上传人物图和姿势参考图，一键让模特按姿势摆拍",
    icon: UserCog,
    enabled: false,
    comingSoon: "暂时下线",
    backend: "runninghub",
    model: "",
    // 按 modelVariant 配 workflow + 节点（云端/本地工作流保留，仅入口下线）
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        "1": {
          workflowId: "2080962055449227266",
          title: "姿势迁移-模型一",
          fields: [
            { node: "366", slot: "image", label: "人物形象图", fieldKey: "personImage" },
            { node: "647", slot: "image", label: "姿势参照图", fieldKey: "poseImages", multi: true },
          ],
        },
        "2": {
          workflowId: "2081218308929544193",
          title: "姿势迁移-模型二",
          fields: [
            { node: "366", slot: "image", label: "人物形象图", fieldKey: "personImage" },
            { node: "647", slot: "image", label: "姿势参照图", fieldKey: "poseImages", multi: true },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2K",
    // 本地 ComfyUI：模型一 / 模型二纯本机工作流
    comfyNodeMapping: [
      { fieldKey: "personImage", nodeId: POSE_TRANSFER_LOCAL_META["1"].personNode },
      { fieldKey: "poseImages", nodeId: POSE_TRANSFER_LOCAL_META["1"].poseNode },
    ],
    buildComfyWorkflow: (input) => buildPoseTransferLocalWorkflow(input),
    fields: [
      { key: "personImage", label: "人物图", type: "image", required: true },
      { key: "poseImages", label: "姿势参考图", type: "images", required: true, maxCount: 20, description: "支持批量，AI 会按每张姿势出图" },
    ],
    scalarControls: [
      {
        name: "modelVariant", label: "模型选择", type: "select", defaultValue: "1",
        options: [
          { label: "模型一", value: "1" },
          { label: "模型二", value: "2" },
        ],
      },
    ],
    buildPrompt: () => "",
  },
  {
    toolKey: "face-swap",
    name: "AI 换脸",
    description: "上传姿势/背景参考 + 人物形象图，一键把人脸合成到参考图中",
    icon: Repeat2,
    enabled: true,
    backend: "runninghub",
    model: "",
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        "1": {
          // 最新云端换脸：/openapi/v2/run/workflow/2090714248283516929
          workflowId: "2090714248283516929",
          title: "换脸",
          fields: [
            // 待换脸图 #1；人物主图 #13；角度 #102/107/108；提示词 #101；国内站地址和钱包 Key #93
            { node: "1", slot: "image", label: "待换脸图片", fieldKey: "poseBgImages", multi: true },
            { node: "13", slot: "image", label: "主人物形象图", fieldKey: "personImage" },
            { node: "102", slot: "image", label: "角度参考 1", fieldKey: "personAngleImage1", optional: true },
            { node: "107", slot: "image", label: "角度参考 2", fieldKey: "personAngleImage2", optional: true },
            { node: "108", slot: "image", label: "角度参考 3", fieldKey: "personAngleImage3", optional: true },
            { node: "101", slot: "text", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "93", slot: "base_url", fieldKey: "__node_base", isText: true, fixedValue: "CN_NODE_BASE_URL" },
            { node: "93", slot: "apiKey", fieldKey: "__node_key", isText: true, fixedValue: "CN_WALLET_KEY" },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2K",
    // 本地 ComfyUI：裁剪贴回 0805（本机分割/裁剪/贴回 + RH 换脸节点）
    comfyNodeMapping: [
      { fieldKey: "poseBgImages", nodeId: FACE_SWAP_LOCAL_META.targetNode },
      { fieldKey: "personImage", nodeId: FACE_SWAP_LOCAL_META.personNode },
      { fieldKey: "personAngleImage1", nodeId: FACE_SWAP_LOCAL_META.angle1Node },
      { fieldKey: "personAngleImage2", nodeId: FACE_SWAP_LOCAL_META.angle2Node },
      { fieldKey: "personAngleImage3", nodeId: FACE_SWAP_LOCAL_META.angle3Node },
    ],
    buildComfyWorkflow: (input) => buildFaceSwapLocalWorkflow(input),
    fields: [
      { key: "poseBgImages", label: "待换脸图片", type: "images", required: true, maxCount: 30, description: "支持批量；最多 3 路同时生成，多出的自动排队" },
      { key: "personImage", label: "人物形象参考图", type: "image", required: true, description: "提供要替换的人脸主图" },
      // 背景参考图：与待换脸批量图 / 人物形象图完全独立的单图槽位（@背景参考）
      { key: "backgroundImage", label: "背景参考图", type: "image", required: false, description: "可选：单张背景参考图" },
      { key: "personAngleImage1", label: "其他角度人物参考图 1", type: "image", required: false, description: "可选：补充侧脸、半侧脸或其他角度" },
      { key: "personAngleImage2", label: "其他角度人物参考图 2", type: "image", required: false, description: "可选：补充侧脸、半侧脸或其他角度" },
      { key: "personAngleImage3", label: "其他角度人物参考图 3", type: "image", required: false, description: "可选：补充侧脸、半侧脸或其他角度" },
      { key: "prompt", label: "补充提示词", type: "text", required: false, placeholder: "可选：对画面的额外描述（会追加到内置风格文案后）" },
    ],
    scalarControls: [
      {
        name: "modelVariant", label: "模型", type: "select", defaultValue: "1",
        options: [{ label: "默认", value: "1" }],
      },
    ],
    buildPrompt: () => "",
  },

  {
    toolKey: "outfit-change",
    name: "AI 换装",
    description: "三种换装：单件上装、单件下装、多件同时换装",
    icon: Scissors,
    enabled: true,
    backend: "runninghub",
    model: "",
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        // 三种换装各自独立工作流（由 outfitMode + singlePart 映射 variant）
        // 换装工作流由国内站提交；Settings 节点使用国内站地址和国内站钱包 Key。
        "multi": {
          workflowId: "2089616529817161730",
          title: "多件换装",
          fields: [
            // #2 待换装；#4 下装；#5 下装细节；#16 上装；#29 上装细节；#6 prompt；#30 apiKey；#3 比例 + 清晰度
            { node: "2", slot: "image", label: "待换装图片", fieldKey: "personImages", multi: true },
            { node: "4", slot: "image", label: "下装", fieldKey: "bottomImage" },
            { node: "5", slot: "image", label: "下装细节图", fieldKey: "bottomDetailImage", optional: true },
            { node: "16", slot: "image", label: "上装", fieldKey: "topImage" },
            { node: "29", slot: "image", label: "上装细节图", fieldKey: "topDetailImage", optional: true },
            { node: "6", slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "3", slot: "aspectRatio", label: "图片比例", fieldKey: "outfitAspectRatio", isText: true },
            { node: "3", slot: "resolution", label: "清晰度", fieldKey: "outfitResolution", isText: true },
            { node: "30", slot: "apiKey", fieldKey: "__node_key", fixedValue: "CN_WALLET_KEY" },
          ],
        },
        "top": {
          // 最新云端单件上装：/openapi/v2/run/workflow/2090659064454926338
          workflowId: "2090659064454926338",
          title: "单件上装",
          fields: [
            // 新云端单件：#73 待换装；#133 上装；#176 补充细节图（可选）；#77 提示词；#139 清晰度。
            // #195 是国内站大模型 API 设置；当前工作流没有 #76。
            { node: "73", slot: "image", label: "待换装图片", fieldKey: "personImages", multi: true },
            { node: "133", slot: "image", label: "上装", fieldKey: "topImage" },
            { node: "176", slot: "image", label: "补充细节图", fieldKey: "detailImage", optional: true },
            { node: "77", slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "139", slot: "resolution", label: "清晰度", fieldKey: "outfitResolution", isText: true },
            { node: "195", slot: "base_url", fieldKey: "__node_base", fixedValue: "CN_NODE_BASE_URL" },
            { node: "195", slot: "apiKey", fieldKey: "__node_key", fixedValue: "CN_WALLET_KEY" },
          ],
        },
        "bottom": {
          // 专用云端单件下装：/openapi/v2/run/workflow/2091730964253855745
          // #73 待换装；#71 下装；#136 细节（可选）；#77 提示词；#144 清晰度；#162 apiKey
          workflowId: "2091730964253855745",
          title: "单件下装",
          fields: [
            { node: "73", slot: "image", label: "待换装图片", fieldKey: "personImages", multi: true },
            { node: "71", slot: "image", label: "下装", fieldKey: "bottomImage" },
            { node: "136", slot: "image", label: "补充细节图", fieldKey: "detailImage", optional: true },
            { node: "77", slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "144", slot: "resolution", label: "清晰度", fieldKey: "outfitResolution", isText: true },
            { node: "162", slot: "apiKey", fieldKey: "__node_key", fixedValue: "CN_WALLET_KEY" },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2K",
    // 本地 ComfyUI：单件上装/下装/多件（本机蒙版自适应+色彩平衡 + RH 换装节点）
    comfyNodeMapping: [
      { fieldKey: "personImages", nodeId: OUTFIT_LOCAL_META.multi.personNode },
      { fieldKey: "topImage", nodeId: OUTFIT_LOCAL_META.multi.topNode! },
      { fieldKey: "bottomImage", nodeId: OUTFIT_LOCAL_META.multi.bottomNode! },
    ],
    buildComfyWorkflow: (input) => buildOutfitChangeLocalWorkflow(input),
    fields: [
      { key: "personImages", label: "待换装图片", type: "images", required: true, maxCount: 30, description: "支持批量；最多 3 路同时生成，多出的自动排队" },
      // @图3 模特图：与批量参考图 personImages 完全独立的单图槽位
      { key: "modelImage", label: "模特图", type: "image", required: false, description: "可选：要替换进参考图的模特形象（@图3）" },
      { key: "topImage", label: "上衣", type: "image", required: false, description: "上衣参考图" },
      { key: "bottomImage", label: "下装", type: "image", required: false, description: "下装参考图" },
      { key: "detailImage", label: "补充服装细节图", type: "image", required: false, description: "可选：单件上/下装的细节特写" },
      { key: "topDetailImage", label: "上装细节图", type: "image", required: false, description: "可选：多件换装时的上装细节特写" },
      { key: "bottomDetailImage", label: "下装细节图", type: "image", required: false, description: "可选：多件换装时的下装细节特写" },
      { key: "prompt", label: "补充提示词", type: "text", required: false, placeholder: "可选：服装材质、版型、光线等额外要求" },
    ],
    scalarControls: [
      {
        // 由 UI 根据换装方式写入：multi / top / bottom
        name: "modelVariant", label: "工作流", type: "select", defaultValue: "multi",
        options: [
          { label: "多件换装", value: "multi" },
          { label: "单件上装", value: "top" },
          { label: "单件下装", value: "bottom" },
        ],
      },
      {
        name: "outfitMode", label: "换装方式", type: "select", defaultValue: "single",
        options: [
          { label: "单件", value: "single" },
          { label: "多件", value: "multi" },
        ],
      },
      {
        name: "singlePart", label: "单件部位", type: "select", defaultValue: "top",
        options: [
          { label: "上装", value: "top" },
          { label: "下装", value: "bottom" },
        ],
      },
      {
        name: "outfitResolution", label: "清晰度", type: "select", defaultValue: "2k",
        options: [
          { label: "1K", value: "1k" },
          { label: "2K", value: "2k" },
          { label: "4K", value: "4k" },
        ],
      },
      {
        name: "outfitAspectRatio", label: "图片比例", type: "select", defaultValue: "3:4",
        options: [
          { label: "1:1", value: "1:1" },
          { label: "3:4", value: "3:4" },
          { label: "4:3", value: "4:3" },
          { label: "9:16", value: "9:16" },
          { label: "16:9", value: "16:9" },
        ],
      },
    ],
    buildPrompt: () => "",
  },

  {
    toolKey: "ai-chat",
    name: "AI 聊天",
    description: "多轮对话写图片提示词，支持参考图/视频/文件，可送到一句话改图",
    icon: MessageSquare,
    enabled: true,
    backend: "runninghub",
    model: "gemini-3.5-flash",
    outputType: "image",
    aspectRatioDefault: "1:1",
    resolutionDefault: "2k",
    fields: [],
    scalarControls: [],
    buildPrompt: () => "",
  },
  {
    toolKey: "freeform-gen",
    name: "一句话改图",
    description: "文生图 / 图生图，覆盖 RunningHub 标准生图模型，统一低价渠道",
    icon: ImagePlus,
    enabled: true,
    backend: "runninghub",
    model: "gpt-image-2-0-text-to-image-channel-low-price",
    outputType: "image",
    aspectRatioDefault: "2:3",
    resolutionDefault: "2k",
    // 自管生成链路（callAigcAndPoll），不走 Comfy / RH workflow 映射
    fields: [
      {
        key: "refImages",
        label: "参考图",
        type: "images",
        required: false,
        maxCount: 10,
        description: "可选；上传后自动图生图（张数随模型变化）",
      },
      {
        key: "prompt",
        label: "提示词",
        type: "textarea",
        required: true,
        placeholder: "描述画面内容、风格、主体…",
      },
    ],
    scalarControls: [
      {
        name: "modelFamily",
        label: "模型",
        type: "select",
        defaultValue: "gpt-image-2",
        options: [
          { label: "全能图片 G-2.0", value: "gpt-image-2" },
          { label: "全能图片 V2", value: "nano-banana2" },
          { label: "全能图片 PRO", value: "nano-banana-pro" },
          { label: "Seedream 4.5", value: "seedream" },
          { label: "Seedream 5.0 Pro", value: "seedream-v5-pro" },
          { label: "Midjourney 8.2", value: "midjourney-v8-2" },
          { label: "千问 3.0", value: "qwen-image-3" },
          { label: "千问 3.0 Pro", value: "qwen-image-3-pro" },
        ],
      },
      {
        name: "resolution",
        label: "分辨率",
        type: "select",
        defaultValue: "2k",
        options: [
          { label: "1K", value: "1k" },
          { label: "2K", value: "2k" },
          { label: "4K", value: "4k" },
        ],
      },
      {
        name: "aspectRatio",
        label: "比例",
        type: "select",
        defaultValue: "2:3",
        options: [
          { label: "1:1", value: "1:1" },
          { label: "2:3", value: "2:3" },
          { label: "3:2", value: "3:2" },
          { label: "3:4", value: "3:4" },
          { label: "4:3", value: "4:3" },
          { label: "4:5", value: "4:5" },
          { label: "5:4", value: "5:4" },
          { label: "9:16", value: "9:16" },
          { label: "16:9", value: "16:9" },
          { label: "21:9", value: "21:9" },
        ],
      },
    ],
    buildPrompt: () => "",
  },
  {
    toolKey: "outdoor-shoot",
    name: "外景图生成",
    description: "自由外景或固定背景：主场景 + 替换人物，出种草图 / 主图 / 大片",
    icon: Trees,
    enabled: true,
    // 本地 Comfy 跑工作流；内含 RH 生图节点，需国际站钱包 Key
    backend: "comfyui-local",
    model: "",
    comfyNodeMapping: Object.entries(OUTDOOR_SHOOT_LOCAL_IMAGE_NODES).map(([fieldKey, nodeId]) => ({
      fieldKey,
      nodeId,
    })),
    buildComfyWorkflow: (input) => buildOutdoorShootLocalWorkflow(input),
    // 云端 RH 应用位仍保留占位，便于以后接云端外景；本地优先走 buildComfyWorkflow
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        single: {
          // 云端自由外景：/openapi/v2/run/workflow/2089629112834027521
          workflowId: OUTDOOR_FREE_CLOUD_WORKFLOW_ID,
          title: "外景图·自由外景·单人（云端）",
          fields: [
            { node: "1", slot: "image", label: "主参考图", fieldKey: "sceneImage" },
            { node: "26", slot: "image", label: "替换人物", fieldKey: "poseImage" },
            { node: "27", slot: "image", label: "替换人物副本2", fieldKey: "poseImage2" },
            { node: "113", slot: "image", label: "替换人物副本3", fieldKey: "poseImage3" },
            { node: "82", slot: "prompt", label: "图片类型", fieldKey: "outdoorTypePrompt", isText: true },
            { node: "6", slot: "prompt", label: "文字约束", fieldKey: "textGuardPrompt", isText: true },
            { node: "107", slot: "prompt", label: "最终构图提示", fieldKey: "finalCompositionPrompt", isText: true },
            { node: "68", slot: "boolean", label: "姿势参考", fieldKey: "poseSource", isText: true },
            { node: "74", slot: "boolean", label: "是否要文字", fieldKey: "withText", isText: true },
            { node: "110", slot: "boolean", label: "构图", fieldKey: "fullBody", isText: true },
            { node: "56", slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "80", slot: "prompt", label: "文字内容", fieldKey: "textContent", isText: true },
            { node: "121", slot: "value", label: "亮度", fieldKey: "brightness", isText: true },
            { node: "122", slot: "value", label: "对比度", fieldKey: "contrast", isText: true },
            { node: "123", slot: "value", label: "饱和度", fieldKey: "saturation", isText: true },
            { node: "124", slot: "base_url", fieldKey: "__node_base", isText: true, fixedValue: "CN_NODE_BASE_URL" },
            { node: "124", slot: "apiKey", fieldKey: "__node_key", isText: true, fixedValue: "CN_WALLET_KEY" },
            { node: "125", slot: "aspectRatio", label: "画面比例", fieldKey: "aspectRatio", isText: true },
            { node: "125", slot: "resolution", label: "清晰度", fieldKey: "resolution", isText: true },
          ],
        },
        multi: {
          workflowId: OUTDOOR_FREE_CLOUD_WORKFLOW_ID,
          title: "外景图·自由外景·多人（云端）",
          fields: [
            { node: "1", slot: "image", label: "主参考图", fieldKey: "sceneImage" },
            { node: "26", slot: "image", label: "替换人物1", fieldKey: "poseImage" },
            { node: "27", slot: "image", label: "替换人物2", fieldKey: "poseImage2" },
            { node: "113", slot: "image", label: "替换人物3", fieldKey: "poseImage3", optional: true },
            { node: "82", slot: "prompt", label: "图片类型", fieldKey: "outdoorTypePrompt", isText: true },
            { node: "6", slot: "prompt", label: "文字约束", fieldKey: "textGuardPrompt", isText: true },
            { node: "107", slot: "prompt", label: "最终构图提示", fieldKey: "finalCompositionPrompt", isText: true },
            { node: "68", slot: "boolean", label: "姿势参考", fieldKey: "poseSource", isText: true },
            { node: "74", slot: "boolean", label: "是否要文字", fieldKey: "withText", isText: true },
            { node: "110", slot: "boolean", label: "构图", fieldKey: "fullBody", isText: true },
            { node: "56", slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "80", slot: "prompt", label: "文字内容", fieldKey: "textContent", isText: true },
            { node: "121", slot: "value", label: "亮度", fieldKey: "brightness", isText: true },
            { node: "122", slot: "value", label: "对比度", fieldKey: "contrast", isText: true },
            { node: "123", slot: "value", label: "饱和度", fieldKey: "saturation", isText: true },
            { node: "124", slot: "base_url", fieldKey: "__node_base", isText: true, fixedValue: "CN_NODE_BASE_URL" },
            { node: "124", slot: "apiKey", fieldKey: "__node_key", isText: true, fixedValue: "CN_WALLET_KEY" },
            { node: "125", slot: "aspectRatio", label: "画面比例", fieldKey: "aspectRatio", isText: true },
            { node: "125", slot: "resolution", label: "清晰度", fieldKey: "resolution", isText: true },
          ],
        },
        "fixed-single": {
          // 云端固定背景·单人：/openapi/v2/run/workflow/2089641152982110210
          workflowId: OUTDOOR_FIXED_SINGLE_CLOUD_WORKFLOW_ID,
          title: "外景图·固定背景·单人（云端）",
          fields: [
            { node: "9", slot: "image", label: "主参考图", fieldKey: "sceneImage" },
            { node: "10", slot: "image", label: "替换人物", fieldKey: "poseImage" },
            { node: "11", slot: "image", label: "人物表情", fieldKey: "expressionImage", optional: true },
            { node: "22", slot: "image", label: "款式细节", fieldKey: "detailImage", optional: true },
            { node: "23", slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "16", slot: "aspectRatio", label: "画面比例", fieldKey: "aspectRatio", isText: true },
            { node: "16", slot: "resolution", label: "清晰度", fieldKey: "resolution", isText: true },
            { node: "24", slot: "apiKey", fieldKey: "__node_key", isText: true, fixedValue: "CN_WALLET_KEY" },
          ],
        },
        "fixed-multi": {
          // 云端固定背景·多人：/openapi/v2/run/workflow/2089641161613987841
          workflowId: OUTDOOR_FIXED_MULTI_CLOUD_WORKFLOW_ID,
          title: "外景图·固定背景·多人（云端）",
          fields: [
            { node: "9", slot: "image", label: "主参考图", fieldKey: "sceneImage" },
            { node: "24", slot: "image", label: "替换人物1", fieldKey: "poseImage1", optional: true },
            { node: "10", slot: "image", label: "替换人物2", fieldKey: "poseImage2", optional: true },
            // 需要与云端 fixed-multi 工作流中新增的第 3 人物节点保持一致。
            { node: "27", slot: "image", label: "替换人物3", fieldKey: "poseImage3", optional: true },
            { node: "25", slot: "image", label: "款式细节1", fieldKey: "detailImage1", optional: true },
            { node: "22", slot: "image", label: "款式细节2", fieldKey: "detailImage2", optional: true },
            { node: "28", slot: "image", label: "款式细节3", fieldKey: "detailImage3", optional: true },
            { node: "23", slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
            { node: "35", slot: "aspectRatio", label: "画面比例", fieldKey: "aspectRatio", isText: true },
            { node: "35", slot: "resolution", label: "清晰度", fieldKey: "resolution", isText: true },
            { node: "33", slot: "apiKey", fieldKey: "__node_key", isText: true, fixedValue: "CN_WALLET_KEY" },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2K",
    fields: [
      { key: "sceneImage", label: "主参考图", type: "image", required: true, description: "影调 / 构图 / 背景主参考" },
      // 单人槽：替换人物必填（尽量上传正确穿着的白底图）
      {
        key: "poseImage",
        label: "替换人物",
        type: "image",
        required: true,
        description: "单人：尽可能上传人物正确穿着的白底图",
        mode: "single",
      },
      // 多人槽：替换人物 2～3 张（同一本地工作流，动态补第三人节点）
      {
        key: "poseImages",
        label: "替换人物",
        type: "images",
        required: true,
        maxCount: 3,
        description: "多人：2～3 张，尽可能上传人物正确穿着的白底图",
        mode: "multi",
      },
      // 固定背景专用：款式细节（可选；自由外景不展示）
      {
        key: "expressionImage",
        label: "人物表情",
        type: "image",
        required: false,
        description: "固定背景可选：人物表情参考图",
      },
      // 固定背景专用：款式细节（可选；自由外景不展示）
      {
        key: "detailImage",
        label: "款式细节",
        type: "image",
        required: false,
        description: "固定背景可选：服装颜色 / 面料 / 图标细节",
      },
      {
        key: "detailImages",
        label: "多人款式细节",
        type: "images",
        required: false,
        maxCount: 2,
        description: "固定背景多人可选：按人物顺序上传最多 2 张款式细节图",
        mode: "multi",
      },
      {
        key: "prompt",
        label: "补充提示词",
        type: "textarea",
        required: false,
        placeholder: "可选：外景氛围、光线、妆造等额外要求",
      },
      {
        key: "textContent",
        label: "文字内容",
        type: "textarea",
        required: false,
        placeholder: "选「要文字」时可填：具体标题 / 卖点短句；不填由模型发挥",
      },
    ],
    scalarControls: [
      {
        name: "outdoorSceneMode",
        label: "外景模式",
        type: "select",
        defaultValue: "free",
        options: [
          { label: "自由外景", value: "free" },
          { label: "固定背景", value: "fixed" },
        ],
      },
      {
        name: "personMode",
        label: "人数模式",
        type: "select",
        defaultValue: "single",
        options: [
          { label: "单人", value: "single" },
          { label: "多人", value: "multi" },
        ],
      },
      {
        name: "outdoorType",
        label: "图片类型",
        type: "select",
        defaultValue: "xiaohongshu",
        options: [
          { label: "小红书种草图", value: "xiaohongshu" },
          { label: "天猫主图", value: "tmall" },
          { label: "海报大片", value: "creative-poster" },
        ],
      },
      {
        name: "fullBody",
        label: "构图",
        type: "select",
        defaultValue: "true",
        options: [
          { label: "全身构图", value: "true" },
          { label: "半身构图", value: "false" },
        ],
      },
      {
        name: "withText",
        label: "要不要文字",
        type: "select",
        defaultValue: "no",
        options: [
          { label: "要文字", value: "yes" },
          { label: "不要文字", value: "no" },
        ],
      },
      {
        name: "poseSource",
        label: "姿势参考",
        type: "select",
        defaultValue: "scene",
        options: [
          { label: "主参考图", value: "scene" },
          { label: "替换人物图", value: "person" },
        ],
      },
      {
        name: "aspectRatio",
        label: "画面比例",
        type: "select",
        defaultValue: "3:4",
        options: [
          { label: "1:1", value: "1:1" },
          { label: "4:3", value: "4:3" },
          { label: "3:2", value: "3:2" },
          { label: "16:9", value: "16:9" },
          { label: "21:9", value: "21:9" },
          { label: "3:4", value: "3:4" },
          { label: "2:3", value: "2:3" },
          { label: "4:5", value: "4:5" },
          { label: "5:7", value: "5:7" },
          { label: "9:16", value: "9:16" },
          { label: "9:21", value: "9:21" },
        ],
      },
      {
        name: "resolution",
        label: "清晰度",
        type: "select",
        defaultValue: "2K",
        options: [
          { label: "1K", value: "1K" },
          { label: "2K", value: "2K" },
          { label: "4K", value: "4K" },
        ],
      },
      {
        name: "brightness",
        label: "亮度",
        type: "number",
        defaultValue: "1",
        min: 0.8,
        max: 1.2,
        step: 0.01,
      },
      {
        name: "contrast",
        label: "对比度",
        type: "number",
        defaultValue: "1",
        min: 0.8,
        max: 1.2,
        step: 0.01,
      },
      {
        name: "saturation",
        label: "饱和度",
        type: "number",
        defaultValue: "1",
        min: 0.8,
        max: 1.2,
        step: 0.01,
      },
    ],
    buildPrompt: () => "",
  },
  {
    toolKey: "color-swap",
    name: "一键换色",
    description: "上传待换色款式与参考色，一键换出目标颜色",
    icon: Palette,
    enabled: true,
    // 本地 Comfy + 云端 RH 工作流
    backend: "comfyui-local",
    model: "",
    comfyNodeMapping: Object.entries(COLOR_SWAP_LOCAL_IMAGE_NODES).map(([fieldKey, nodeId]) => ({
      fieldKey,
      nodeId,
    })),
    buildComfyWorkflow: (input) => buildColorSwapLocalWorkflow(input),
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        "1": {
          // 云端：/openapi/v2/run/workflow/2089644463051329538
          workflowId: COLOR_SWAP_CLOUD_WORKFLOW_ID,
          title: "一键换色（云端）",
          fields: [
            { node: COLOR_SWAP_LOCAL_META.garmentNode, slot: "image", label: "待换色款式", fieldKey: "garmentImage" },
            { node: COLOR_SWAP_LOCAL_META.colorRefNode, slot: "image", label: "参考色", fieldKey: "colorRefImage" },
            { node: COLOR_SWAP_LOCAL_META.promptNode, slot: "prompt", label: "补充提示词", fieldKey: "prompt", isText: true },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "1:1",
    resolutionDefault: "2k",
    fields: [
      { key: "garmentImage", label: "待换色款式", type: "image", required: true },
      { key: "colorRefImage", label: "参考色", type: "image", required: true },
      { key: "prompt", label: "补充提示词", type: "text", required: false, placeholder: "可选：材质、光泽、保留印花等" },
    ],
    scalarControls: [
      {
        name: "modelVariant",
        label: "模型",
        type: "select",
        defaultValue: "1",
        options: [{ label: "默认", value: "1" }],
      },
    ],
    buildPrompt: () => "",
  },

  {
    toolKey: "person-three-view",
    name: "人物三视图",
    description: "上传人物形象（必填），可选比例与服装，一键出身份参考三视图卡",
    icon: UserSquare2,
    enabled: true,
    backend: "comfyui-local",
    model: "",
    comfyNodeMapping: Object.entries(PERSON_THREE_VIEW_LOCAL_IMAGE_NODES).map(([fieldKey, nodeId]) => ({
      fieldKey,
      nodeId,
    })),
    buildComfyWorkflow: (input) => buildPersonThreeViewLocalWorkflow(input),
    rhConfig: {
      imageNode: "",
      imageSlot: "",
      rhWorkflows: {
        "1": {
          // 云端：/openapi/v2/run/workflow/2091770670542843905
          workflowId: PERSON_THREE_VIEW_CLOUD_WORKFLOW_ID,
          title: "人物三视图（云端）",
          fields: [
            { node: PERSON_THREE_VIEW_LOCAL_META.personNode, slot: "image", label: "人物形象图", fieldKey: "personImage" },
            { node: PERSON_THREE_VIEW_LOCAL_META.ratioNode, slot: "image", label: "人物比例图", fieldKey: "ratioImage", optional: true },
            // 服装最多 3 张：UI 在 multiSlots.outfitImages，提交前拆到 3/4/11
            { node: PERSON_THREE_VIEW_LOCAL_META.outfit1Node, slot: "image", label: "服装图1", fieldKey: "outfitImage1", optional: true },
            { node: PERSON_THREE_VIEW_LOCAL_META.outfit2Node, slot: "image", label: "服装图2", fieldKey: "outfitImage2", optional: true },
            { node: PERSON_THREE_VIEW_LOCAL_META.outfit3Node, slot: "image", label: "服装图3", fieldKey: "outfitImage3", optional: true },
            { node: "13", slot: "apiKey", fieldKey: "__node_key", isText: true, fixedValue: "CN_WALLET_KEY" },
          ],
        },
      },
    },
    outputType: "image",
    aspectRatioDefault: "16:9",
    resolutionDefault: "2k",
    fields: [
      { key: "personImage", label: "人物形象图", type: "image", required: true },
      { key: "ratioImage", label: "人物比例图", type: "image", required: false },
      { key: "outfitImages", label: "服装图", type: "images", required: false, maxCount: 3, description: "最多 3 张，选填" },
      {
        key: "prompt",
        label: "补充提示词",
        type: "text",
        required: false,
        placeholder: "可选：气质、发型细节、配饰说明等",
      },
    ],
    scalarControls: [
      {
        name: "modelVariant",
        label: "模型",
        type: "select",
        defaultValue: "1",
        options: [{ label: "默认", value: "1" }],
      },
    ],
    buildPrompt: () => "",
  },

  {
    toolKey: "flat-to-3d",
    name: "平铺转3D",
    description: "服装平铺图一键转立体效果",
    icon: Box,
    enabled: false,
    comingSoon: "即将上线",
    backend: "comfyui-local",
    model: "",
    comfyNodeMapping: [
      { fieldKey: "flatImage", nodeId: FLAT_TO_3D_LOCAL_META.flatNode },
      { fieldKey: "referenceImage", nodeId: FLAT_TO_3D_LOCAL_META.referenceNode },
    ],
    buildComfyWorkflow: (input) => buildFlatTo3dLocalWorkflow(input),
    outputType: "image",
    aspectRatioDefault: "1:1",
    resolutionDefault: "2k",
    fields: [
      { key: "flatImage", label: "平铺图", type: "image", required: true },
      { key: "referenceImage", label: "参考图", type: "image", required: true },
    ],
    scalarControls: [
      {
        name: "aspectRatio", label: "图片比例", type: "select", defaultValue: "1:1",
        options: [
          { label: "1:1", value: "1:1" }, { label: "3:4", value: "3:4" },
          { label: "4:3", value: "4:3" }, { label: "2:3", value: "2:3" },
          { label: "3:2", value: "3:2" }, { label: "9:16", value: "9:16" },
          { label: "16:9", value: "16:9" },
        ],
      },
      {
        name: "resolution", label: "分辨率", type: "select", defaultValue: "2k",
        options: [
          { label: "1K", value: "1k" }, { label: "2K", value: "2k" }, { label: "4K", value: "4k" },
        ],
      },
    ],
    buildPrompt: () => "",
  },
  {
    toolKey: "virtual-launch",
    name: "无实物上新",
    description: "没有成衣样也能上新：用款式图 / 参考图快速出上新主图与种草图",
    icon: Rocket,
    enabled: false,
    comingSoon: "即将上线",
    backend: "comfyui-local",
    model: "",
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2k",
    fields: [],
    scalarControls: [],
    buildPrompt: () => "",
  },
]

export function getTool(toolKey: string): AigcToolConfig | undefined {
  return TOOL_REGISTRY.find((t) => t.toolKey === toolKey)
}

// 左侧侧边栏里非工具项（资产库等）
export interface NavEntry {
  key: string
  name: string
  description: string
  icon: LucideIcon
  kind: "library" | "divider"
}

export const SIDEBAR_EXTRAS: NavEntry[] = [
  {
    key: "asset-library",
    name: "资产库",
    description: "所有生成过的图片，永久保存在本地",
    icon: Library,
    kind: "library",
  },
]
