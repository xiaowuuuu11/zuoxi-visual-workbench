// ComfyUI API 格式的工作流模板（基于用户提供的 V2.0-有创api-AI商拍图应用.json 精简）
// 运行时会替换 inputs.image / text / boolean / image_paths 等字段

export interface ComfyWorkflowNode {
  inputs: Record<string, unknown>
  class_type: string
  _meta: { title: string }
}

export type ComfyWorkflow = Record<string, ComfyWorkflowNode>

// 占位：提交前根据用户输入替换
export const PRODUCT_SHOOT_WORKFLOW: ComfyWorkflow = {
  "4": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "帽子图" },
  },
  "5": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "上/下装搭配" },
  },
  "6": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "鞋子图" },
  },
  "83": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "款式图" },
  },
  "111": {
    inputs: { text: "下装参照图4，" },
    class_type: "Text",
    _meta: { title: "Text" },
  },
  "112": {
    inputs: { text: "全身构图，" },
    class_type: "Text",
    _meta: { title: "Text" },
  },
  "115": {
    inputs: {
      x_offset: 0,
      y_offset: -250,
      preview: "",
      image: ["4", 0],
    },
    class_type: "ImageSizeAdjustment",
    _meta: { title: "图像尺寸调整" },
  },
  "134": {
    inputs: {
      filename_prefix: "ComfyUI",
      // 接到 forLoopEnd 汇总后的整批图（value1）。
      // 若仍接 loop 内的 428，API history 里 SaveImage 往往只剩最后 1 张。
      images: ["415", 0],
    },
    class_type: "SaveImage",
    _meta: { title: "保存图像" },
  },
  "138": {
    inputs: { text: "真实地戴着帽子参照图5，" },
    class_type: "Text",
    _meta: { title: "Text" },
  },
  "139": {
    inputs: { text: "穿着鞋子参照图6，" },
    class_type: "Text",
    _meta: { title: "Text" },
  },
  "279": {
    inputs: { text: "表情自然" },
    class_type: "Text",
    _meta: { title: "Text" },
  },
  "302": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "包包图" },
  },
  "313": {
    inputs: { text: "背着包参照图7，" },
    class_type: "Text",
    _meta: { title: "Text" },
  },
  "346": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "身材比例图" },
  },
  "347": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "人物形象图" },
  },
  "348": {
    inputs: {
      part1: ["111", 0],
      part2: "",
      part3: ["138", 0],
      part4: "",
      separator: "",
    },
    class_type: "CR Combine Prompt",
    _meta: { title: "下装/帽子提示词组合" },
  },
  "349": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "背景图" },
  },
  "350": {
    inputs: {
      part1: "图1的青少年穿上图3的上衣，模特人物身高比例参照图2，头身比1:8，身材修长，人物动作：",
      part2: ["352", 0],
      part3: ["409", 0],
      part4: ["351", 0],
      separator: "",
    },
    class_type: "CR Combine Prompt",
    _meta: { title: "最终提示词组合" },
  },
  "351": {
    inputs: {
      part1: ["112", 0],
      part2: "",
      part3: "背景参照图8",
      part4: ["279", 0],
      separator: "",
    },
    class_type: "CR Combine Prompt",
    _meta: { title: "构图/表情/背景组合" },
  },
  "352": {
    inputs: { source: ["427", 0] },
    class_type: "PreviewAny",
    _meta: { title: "预览任意" },
  },
  "355": {
    inputs: { source: ["350", 0] },
    class_type: "PreviewAny",
    _meta: { title: "最终提示词" },
  },
  "380": {
    inputs: {
      image_paths: "",
      width: 1536,
      height: 2048,
      interpolation: "lanczos",
      resize_method: "crop",
      multiple_of: 32,
      img_compression: 18,
    },
    class_type: "xiaowu_batchimageloader",
    _meta: { title: "xiaowu_batchimageloader" },
  },
  "382": {
    inputs: { boolean: true, "Group A": "全身构图", "Group B": "半身构图" },
    class_type: "GroupSwitcher",
    _meta: { title: "构图开关" },
  },
  "403": {
    inputs: {
      part1: ["139", 0],
      part2: "",
      part3: ["313", 0],
      part4: "",
      separator: "",
    },
    class_type: "CR Combine Prompt",
    _meta: { title: "鞋子/包提示词组合" },
  },
  "409": {
    inputs: {
      part1: ["348", 0],
      part2: ["403", 0],
      part3: "",
      part4: "",
      separator: "",
    },
    class_type: "CR Combine Prompt",
    _meta: { title: "搭配提示词组合" },
  },
  "410": {
    inputs: { boolean: true, "Group A": "下装", "Group B": "下装无" },
    class_type: "GroupSwitcher",
    _meta: { title: "下装开关" },
  },
  "411": {
    inputs: { boolean: true, "Group A": "包包", "Group B": "包包无" },
    class_type: "GroupSwitcher",
    _meta: { title: "包包开关" },
  },
  "412": {
    inputs: { boolean: true, "Group A": "鞋子", "Group B": "鞋子无" },
    class_type: "GroupSwitcher",
    _meta: { title: "鞋子开关" },
  },
  "413": {
    inputs: { boolean: true, "Group A": "帽子", "Group B": "帽子无" },
    class_type: "GroupSwitcher",
    _meta: { title: "帽子开关" },
  },
  "415": {
    inputs: { flow: ["418", 0], initial_value1: ["419", 0] },
    class_type: "easy forLoopEnd",
    _meta: { title: "For循环-结束" },
  },
  "416": {
    inputs: { images: ["380", 0] },
    class_type: "ImageListToImageBatch",
    _meta: { title: "Image List to Image Batch" },
  },
  "418": {
    inputs: { total: ["380", 1] },
    class_type: "easy forLoopStart",
    _meta: { title: "For循环-开始" },
  },
  "419": {
    inputs: { any_1: ["418", 2], any_2: ["428", 0] },
    class_type: "easy batchAnything",
    _meta: { title: "任何批次组合" },
  },
  "420": {
    inputs: { batch_index: ["418", 1], length: 1, image: ["416", 0] },
    class_type: "ImageFromBatch",
    _meta: { title: "从批次获取图像" },
  },
  "422": {
    inputs: { images: ["420", 0] },
    class_type: "PreviewImage",
    _meta: { title: "预览图像" },
  },
  "427": {
    inputs: {
      api_key: "",
      prompt: "请仅用中文描述以下图片中的人物姿态，字数120字以内。要求：只描述肢体位置、重心、朝向和互动动作，忽略所有表情、配饰、衣物细节，道具需要保留。",
      seed: 964936,
      system_instruction: "",
      temperature: 0.7,
      max_tokens: 2048,
      image_1: ["420", 0],
    },
    class_type: "YouchuangGeminiChat",
    _meta: { title: "优创 Gemini 3.5 Flash (聊天)" },
  },
  "428": {
    inputs: {
      api_key: "",
      prompt: ["355", 0],
      seed: 607480,
      size_mode: "aspect_ratio",
      aspect_ratio: "2:3",
      size_width: 1024,
      size_height: 1024,
      resolution: "2K",
      quality: "auto",
      n: 1,
      response_format: "url",
      max_wait_seconds: 300,
      poll_interval: 3,
      reference_image_1: ["347", 0],
      reference_image_2: ["346", 0],
      reference_image_3: ["83", 0],
      reference_image_4: ["5", 0],
      reference_image_5: ["115", 0],
      reference_image_6: ["6", 0],
      reference_image_7: ["302", 0],
      reference_image_8: ["349", 0],
    },
    class_type: "YouchuangImageGen",
    _meta: { title: "优创 GPT-Image-2 (图生图)" },
  },
}

// 节点 ID 与上传字段的映射
export const IMAGE_FIELD_TO_NODE: Record<string, string> = {
  hatImage: "4",
  outfitImage: "5",
  shoesImage: "6",
  styleImage: "83",
  bagImage: "302",
  figureImage: "346",
  personImage: "347",
  bgImage: "349",
}
