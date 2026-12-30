import type { LucideIcon } from "lucide-react"
import { Sparkles, Library, Repeat2, Scissors, ImagePlus, Images, Brush, Expand, PersonStanding } from "lucide-react"
import {
  buildFaceUpscaleLocalWorkflow,
  FACE_UPSCALE_LOCAL_META,
} from "@/config/faceUpscaleLocalWorkflow"
import {
  buildFaceSwapLocalWorkflow,
  FACE_SWAP_LOCAL_META,
} from "@/config/faceSwapLocalWorkflow"
import {
  buildOutfitChangeLocalWorkflow,
  OUTFIT_LOCAL_META,
} from "@/config/outfitChangeLocalWorkflow"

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
  type: "select" | "number" | "text"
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


export const TOOL_REGISTRY: AigcToolConfig[] = [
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
      // 格调式输入：服装图、细节图为两个独立的多图上传位，顺序合并进 imageUrls
      {
        key: "garmentImages", label: "服装图", type: "images", required: false, maxCount: 6,
        description: "主服装图：上衣 / 下装 / 整套，按顺序对应 @图2 起",
      },
      {
        key: "garmentDetailImages", label: "细节图", type: "images", required: false, maxCount: 6,
        description: "局部细节特写：领口 / 袖口 / 印花 / 面料等，提示词会自动追加细节一致性要求",
      },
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
        name: "outfitAspectRatio", label: "图片比例", type: "select", defaultValue: "auto",
        options: [
          { label: "智能", value: "auto" },
          { label: "1:1", value: "1:1" },
          { label: "3:4", value: "3:4" },
          { label: "4:3", value: "4:3" },
          { label: "9:16", value: "9:16" },
          { label: "16:9", value: "16:9" },
          { label: "3:2", value: "3:2" },
          { label: "2:3", value: "2:3" },
          { label: "4:5", value: "4:5" },
          { label: "5:4", value: "5:4" },
          { label: "21:9", value: "21:9" },
        ],
      },
    ],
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
    // 模特套图：纯 AIGC（走 creativeAigc 计划），没有国内站工作流，也没有本机 ComfyUI 工作流；
    // 本地模式会被 getUnsupportedPathAlert 拦下并提示切到云端。
    toolKey: "model-set",
    name: "模特套图",
    description: "一张服装图 + 一个模特，按正面 / 侧面 / 背面批量出一整套模特图",
    icon: Images,
    enabled: true,
    backend: "runninghub",
    model: "",
    outputType: "image",
    aspectRatioDefault: "3:4",
    resolutionDefault: "2K",
    fields: [
      {
        key: "garmentImages",
        label: "选择服装",
        type: "images",
        required: true,
        maxCount: 8,
        description: "可上传多张同款服装图（正面 / 背面 / 细节），每张分别创建一个套图任务",
      },
      { key: "modelImage", label: "选择模特", type: "image", required: true, description: "模特形象图，决定人物长相与身形" },
      { key: "setRefImage", label: "上传套图参考图", type: "image", required: true, description: "单张必填：姿势、道具、光影、取景与构图都以它为准；生成图角度要与它一致" },
      { key: "prompt", label: "补充要求", type: "text", required: false, placeholder: "例如模特姿势幅度大一些" },
    ],
    scalarControls: [
      { name: "msModel", label: "模型", type: "select", defaultValue: "seedream5.0flash", options: [] },
      { name: "msRatio", label: "比例", type: "select", defaultValue: "auto", options: [] },
      { name: "msResolution", label: "清晰度", type: "select", defaultValue: "2k", options: [] },
      { name: "msBgMode", label: "背景方式", type: "select", defaultValue: "fixed", options: [] },
      { name: "msGarmentType", label: "服装类型", type: "select", defaultValue: "", options: [] },
      { name: "msGarmentGender", label: "服装性别", type: "select", defaultValue: "", options: [] },
      { name: "msGarmentAge", label: "服装年龄", type: "select", defaultValue: "", options: [] },
      { name: "msModelGender", label: "模特性别", type: "select", defaultValue: "", options: [] },
      { name: "msModelAge", label: "模特年龄", type: "select", defaultValue: "", options: [] },
      { name: "msFrontCount", label: "正面张数", type: "select", defaultValue: "5", options: [] },
      { name: "msSideCount", label: "侧面张数", type: "select", defaultValue: "0", options: [] },
      { name: "msBackCount", label: "背面张数", type: "select", defaultValue: "0", options: [] },
    ],
    // 提示词由 config/modelSet.ts 按「角度 + 背景方式」逐张生成，服装与人物全部以参考图为准
    buildPrompt: () => "",
  },
  {
    // 局部重绘：对齐格调大师「智能修图 → 局部重绘」——一张图 + 一段描述 → 图生图编辑。
    // 走与换衣/换脸/套图相同的云端 AIGC 链路，继承并发、历史与积分能力。
    toolKey: "retouch-inpaint",
    name: "局部重绘",
    description: "上传一张图并描述要改的内容，只重绘指定区域，其余保持不变",
    icon: Brush,
    enabled: true,
    backend: "runninghub",
    model: "",
    outputType: "image",
    aspectRatioDefault: "1:1",
    resolutionDefault: "2k",
    fields: [
      { key: "inpaintImage", label: "上传图片", type: "image", required: true, description: "要局部重绘的原图（单张）" },
      {
        key: "prompt",
        label: "请输入要重绘的内容",
        type: "textarea",
        required: true,
        placeholder: "例如：给模特脖子上黑色的项链",
      },
    ],
    scalarControls: [
      { name: "inpaintModel", label: "模型", type: "select", defaultValue: "seedream5.0flash", options: [] },
      { name: "inpaintRatio", label: "比例", type: "select", defaultValue: "auto", options: [] },
      { name: "inpaintResolution", label: "清晰度", type: "select", defaultValue: "2k", options: [] },
      { name: "inpaintCount", label: "张数", type: "select", defaultValue: "1", options: [] },
    ],
    buildPrompt: () => "",
  },
  {
    // 姿势迁移：直接调用 RunningHub 标准模型 API（AIGC 图生图），不再依赖本机 pose-worker 或云端工作流页面。
    // 界面与换脸换背景一致：姿势参考多图批量 + 人物图单张 + 自动生成可编辑提示词。
    toolKey: "pose-transfer",
    name: "姿势迁移",
    description: "上传姿势参考图和人物图，直接调用模型 API 把人物动作迁移到目标姿势",
    icon: PersonStanding,
    enabled: true,
    backend: "runninghub",
    model: "",
    outputType: "image",
    aspectRatioDefault: "auto",
    resolutionDefault: "2k",
    fields: [
      { key: "poseImages", label: "姿势参考图", type: "images", required: true, maxCount: 8, description: "提供目标动作姿态，支持多图批量生成" },
      { key: "personImage", label: "人物图", type: "image", required: true, description: "提供要保留的服装穿搭与身材，未上传形象图时也提供五官与发型" },
      { key: "modelImage", label: "模特形象图", type: "image", required: false, description: "可选：上传后人物五官与发型参照形象图，不上传则参照人物图" },
      { key: "prompt", label: "提示词", type: "text", required: false, placeholder: "上传图片后自动生成，可直接修改" },
    ],
    scalarControls: [
      { name: "poseModel", label: "模型", type: "select", defaultValue: "seedream5.5", options: [] },
      { name: "poseAspectRatio", label: "比例", type: "select", defaultValue: "auto", options: [] },
      { name: "poseResolution", label: "清晰度", type: "select", defaultValue: "2k", options: [] },
      { name: "poseBgRef", label: "背景参照", type: "select", defaultValue: "pose", options: [] },
      { name: "posePropRef", label: "道具参照", type: "select", defaultValue: "pose", options: [] },
      { name: "poseRatioRef", label: "图片比例参照", type: "select", defaultValue: "pose", options: [] },
      { name: "poseHeadRef", label: "头上配饰参照", type: "select", defaultValue: "person", options: [] },
      { name: "poseRatioText", label: "参照比例", type: "text", defaultValue: "" },
      { name: "poseCustomRequirement", label: "自定义要求", type: "text", defaultValue: "" },
    ],
    buildPrompt: () => "",
  },
  {
    // 图片扩图：对齐格调大师「智能修图 → 图片扩图」——一张图 + 目标比例 → 向外扩展画面。
    // 不暴露提示词输入框：内置扩图提示词，走 seedream5.0flash（界面称 MQ-Flash）图生图。
    toolKey: "retouch-outpaint",
    name: "图片扩图",
    description: "上传一张图，选好目标比例，AI 向外扩展画面补全背景",
    icon: Expand,
    enabled: true,
    backend: "runninghub",
    model: "",
    outputType: "image",
    aspectRatioDefault: "3:2",
    resolutionDefault: "2k",
    fields: [
      { key: "outpaintImage", label: "上传图片", type: "image", required: true, description: "要扩展的原图（单张）" },
    ],
    scalarControls: [
      { name: "outpaintModel", label: "模型", type: "select", defaultValue: "seedream5.0flash", options: [] },
      { name: "outpaintRatio", label: "扩图比例", type: "select", defaultValue: "auto", options: [] },
      { name: "outpaintResolution", label: "清晰度", type: "select", defaultValue: "2k", options: [] },
      { name: "outpaintCount", label: "张数", type: "select", defaultValue: "1", options: [] },
    ],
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
