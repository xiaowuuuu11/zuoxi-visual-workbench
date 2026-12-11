// 棚拍图生成 · 本地 ComfyUI API 工作流
// 源文件：用户提供的「本地版本-棚拍图生成-260810.json」
// 关键差异：
//  1) 生图节点是 #65（RH_RhartImageG2ImageToImage），SaveImage #38 接 #65
//  2) 人物形象 #12：选「丁真」时沿用工作流内置默认图（Comfy 输入目录中的内置文件名），不覆盖；选其他模特才替换上传图
//  3) Qwen 模型名为 Qwen3-VL-4B-Instruct-FP8
//  4) API 提交不会自动 mute 组：关配饰时必须去掉对应 LoadImage，并改接占位图+文案
//  5) 默认提示词：上衣「非常非常宽松」+ 节点23「拉链是拉上的」；默认比例 3:4

import type { ComfyWorkflow } from "./comfyuiWorkflow"
import { getAiNodeBaseUrl } from "@/lib/rhStore"

export const PRODUCT_SHOOT_LOCAL_IMAGE_NODES: Record<string, string> = {
  poseImage: "59",
  figureImage: "61",
  personImage: "12",
  bgImage: "13",
  styleImage: "6",
  outfitImage: "7",
  hatImage: "15",
  shoesImage: "17",
  bagImage: "28",
}

/** 选「丁真」时不覆盖 #12，沿用工作流内置人物图文件名（需已在 Comfy 输入目录） */
export const PRODUCT_SHOOT_DINGZHEN_PERSON_DEFAULT = "未标题-1.png"

/** SaveImage 节点，轮询优先收它的输出 */
export const PRODUCT_SHOOT_LOCAL_SAVE_NODE_IDS = ["38"] as const

export const PRODUCT_SHOOT_LOCAL_GEN_NODE_ID = "65"

export const PRODUCT_SHOOT_LOCAL_TEMPLATE: ComfyWorkflow = {
  "1": {
    "class_type": "Text",
    "inputs": {
      "text": "半身构图，"
    }
  },
  "2": {
    "class_type": "Text",
    "inputs": {
      "text": "全身构图，"
    }
  },
  "3": {
    "class_type": "Text",
    "inputs": {
      "text": ""
    }
  },
  "4": {
    "class_type": "Text",
    "inputs": {
      "text": "不戴帽子，"
    }
  },
  "5": {
    "class_type": "Text",
    "inputs": {
      "text": ""
    }
  },
  "25": {
    "class_type": "Text",
    "inputs": {
      "text": "不背包"
    }
  },
  "26": {
    "class_type": "Text",
    "inputs": {
      "text": "背着包参照图7，"
    }
  },
  "32": {
    "class_type": "PreviewAny",
    "inputs": {
      "source": [
        "27",
        0
      ]
    },
    "_meta": {
      "title": "最终提示词"
    }
  },
  "34": {
    "class_type": "CR Combine Prompt",
    "inputs": {
      "part1": [
        "35",
        0
      ],
      "part2": [
        "36",
        0
      ],
      "part3": "",
      "part4": "",
      "separator": ""
    },
    "_meta": {
      "title": "搭配提示词组合"
    }
  },
  "35": {
    "class_type": "CR Combine Prompt",
    "inputs": {
      "part1": [
        "41",
        0
      ],
      "part2": [
        "3",
        0
      ],
      "part3": [
        "24",
        0
      ],
      "part4": [
        "4",
        0
      ],
      "separator": ""
    },
    "_meta": {
      "title": "下装/帽子提示词组合"
    }
  },
  "36": {
    "class_type": "CR Combine Prompt",
    "inputs": {
      "part1": [
        "16",
        0
      ],
      "part2": [
        "5",
        0
      ],
      "part3": [
        "26",
        0
      ],
      "part4": [
        "25",
        0
      ],
      "separator": ""
    },
    "_meta": {
      "title": "鞋子/包提示词组合"
    }
  },
  "41": {
    "class_type": "Text",
    "inputs": {
      "text": "下装参照图4，"
    }
  },
  "14": {
    "class_type": "ImageSizeAdjustment",
    "inputs": {
      "image": [
        "15",
        0
      ],
      "x_offset": 0,
      "y_offset": -250,
      "preview": ""
    }
  },
  "24": {
    "class_type": "Text",
    "inputs": {
      "text": "真实地戴着帽子参照图5，"
    }
  },
  "16": {
    "class_type": "Text",
    "inputs": {
      "text": "穿着鞋子参照图6，"
    }
  },
  "39": {
    "class_type": "CR Combine Prompt",
    "inputs": {
      "part1": [
        "2",
        0
      ],
      "part2": [
        "1",
        0
      ],
      "part3": "背景参照图8",
      "part4": [
        "23",
        0
      ],
      "separator": ""
    },
    "_meta": {
      "title": "构图/表情/背景组合"
    }
  },
  "48": {
    "class_type": "RHSettingsNode",
    "inputs": {
      "base_url": "https://www.runninghub.ai/openapi/v2",
      "apiKey": ""
    }
  },
  "55": {
    "class_type": "GroupSwitcher",
    "inputs": {
      "boolean": true,
      "Group A": "下装",
      "Group B": "下装无"
    },
    "_meta": {
      "title": "下装开关"
    }
  },
  "28": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    },
    "_meta": {
      "title": "包包图"
    }
  },
  "49": {
    "class_type": "Qwen3_VQA",
    "inputs": {
      "image": [
        "59",
        0
      ],
      "text": "请用中文描述以下图片中的人物姿态，字数200字以内。要求：只描述肢体位置、重心、朝向和互动动作，忽略所有表情、配饰、衣物细节，道具需要保留",
      "model": "Qwen3-VL-4B-Instruct-FP8",
      "quantization": "8bit",
      "keep_model_loaded": false,
      "temperature": 0.7,
      "max_new_tokens": 2048,
      "min_pixels": 200704,
      "max_pixels": 1003520,
      "seed": 879,
      "attention": "eager"
    }
  },
  "52": {
    "class_type": "GroupSwitcher",
    "inputs": {
      "boolean": true,
      "Group A": "上装",
      "Group B": "下装无"
    },
    "_meta": {
      "title": "上装开关"
    }
  },
  "60": {
    "class_type": "ShowAnything|Mie",
    "inputs": {
      "anything": [
        "49",
        0
      ]
    }
  },
  "38": {
    "class_type": "SaveImage",
    "inputs": {
      "images": [
        "65",
        0
      ],
      "filename_prefix": "ComfyUI"
    }
  },
  "6": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    },
    "_meta": {
      "title": "款式图"
    }
  },
  "61": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    }
  },
  "12": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    },
    "_meta": {
      "title": "人物形象图"
    }
  },
  "13": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    },
    "_meta": {
      "title": "背景图"
    }
  },
  "27": {
    "class_type": "CR Combine Prompt",
    "inputs": {
      "part1": "图1的青少年穿上图3的上衣，上衣是非常非常宽松的版型，模特人物身高比例参照图2，头身比1:8，身材修长，人物动作：",
      "part2": [
        "60",
        0
      ],
      "part3": [
        "34",
        0
      ],
      "part4": [
        "39",
        0
      ],
      "separator": ""
    },
    "_meta": {
      "title": "最终提示词组合"
    }
  },
  "7": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    },
    "_meta": {
      "title": "上/下装搭配"
    }
  },
  "15": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    },
    "_meta": {
      "title": "帽子图"
    }
  },
  "17": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    },
    "_meta": {
      "title": "鞋子图"
    }
  },
  "54": {
    "class_type": "GroupSwitcher",
    "inputs": {
      "boolean": false,
      "Group A": "帽子",
      "Group B": "帽子无"
    },
    "_meta": {
      "title": "帽子开关"
    }
  },
  "57": {
    "class_type": "GroupSwitcher",
    "inputs": {
      "boolean": false,
      "Group A": "包包",
      "Group B": "包包无"
    },
    "_meta": {
      "title": "背包开关"
    }
  },
  "56": {
    "class_type": "GroupSwitcher",
    "inputs": {
      "boolean": false,
      "Group A": "鞋子",
      "Group B": "鞋子无"
    },
    "_meta": {
      "title": "鞋子开关"
    }
  },
  "53": {
    "class_type": "GroupSwitcher",
    "inputs": {
      "boolean": false,
      "Group A": "全身构图",
      "Group B": "半身构图"
    },
    "_meta": {
      "title": "构图开关"
    }
  },
  "23": {
    "class_type": "Text",
    "inputs": {
      "text": "拉链是拉上的"
    }
  },
  "65": {
    "class_type": "RH_RhartImageG2ImageToImage",
    "inputs": {
      "image1": [
        "12",
        0
      ],
      "image2": [
        "61",
        0
      ],
      "image3": [
        "6",
        0
      ],
      "image4": [
        "7",
        0
      ],
      "image5": [
        "14",
        0
      ],
      "image6": [
        "17",
        0
      ],
      "image7": [
        "28",
        0
      ],
      "image8": [
        "13",
        0
      ],
      "api_config": [
        "48",
        0
      ],
      "prompt": [
        "32",
        0
      ],
      "aspectRatio": "3:4",
      "resolution": "2k",
      "skip_error": false,
      "seed": 184344841083660
    }
  },
  "59": {
    "class_type": "LoadImage",
    "inputs": {
      "image": ""
    }
  }
} as unknown as ComfyWorkflow

export function buildProductShootLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
}): ComfyWorkflow {
  const wf = JSON.parse(JSON.stringify(PRODUCT_SHOOT_LOCAL_TEMPLATE)) as ComfyWorkflow

  const files: Record<string, string> = { ...input.uploadedFilenames }
  const poses = input.multiUploadedFilenames.poseImages || []
  if (poses[0] && !files.poseImage) files.poseImage = poses[0]
  if (!files.poseImage && files.poseImages) files.poseImage = String(files.poseImages)

  const s = input.scalars
  const hasOutfit = s.hasOutfit === true || Boolean(files.outfitImage)
  const hasHat = s.hasHat === true || Boolean(files.hatImage)
  const hasShoes = s.hasShoes === true || Boolean(files.shoesImage)
  const hasBag = s.hasBag === true || Boolean(files.bagImage)
  const fullBody = s.fullBody !== false
  const hasTop = s.hasTop !== false
  const extra = String(s.extraPrompt || s.prompt || "").trim()
  // 模特预设：dingzhen = 用工作流内置人物图；其它 = 用上传的 personImage 覆盖
  const modelPreset = String(s.modelPreset || s.personPreset || "dingzhen").trim().toLowerCase()
  const useWorkflowDingzhenPerson = modelPreset === "dingzhen" || modelPreset === "丁真"

  const need = (key: string, label: string) => {
    if (!String(files[key] || "").trim()) {
      throw new Error(`本地棚拍缺少「${label}」，请重新上传后再生成`)
    }
  }
  if (!useWorkflowDingzhenPerson) {
    need("personImage", "人物形象")
  }
  need("figureImage", "身材比例")
  need("styleImage", "上装/款式")
  need("bgImage", "背景")
  need("poseImage", "姿势参考")

  // 写入 LoadImage 文件名
  const setImg = (field: string, nodeId: string) => {
    const name = String(files[field] || "").trim()
    if (wf[nodeId]?.class_type === "LoadImage" && name) {
      wf[nodeId].inputs.image = name
    }
  }

  // 人物形象：丁真 → 工作流内置默认图；其它模特 → 替换为上传图
  if (useWorkflowDingzhenPerson) {
    if (wf["12"]?.class_type === "LoadImage") {
      wf["12"].inputs.image = PRODUCT_SHOOT_DINGZHEN_PERSON_DEFAULT
    }
  } else {
    setImg("personImage", "12")
  }
  setImg("figureImage", "61")
  setImg("styleImage", "6")
  setImg("bgImage", "13")
  setImg("poseImage", "59")

  // 可选配饰：有图才保留节点；无图则删节点，RH 对应 image 槽改接人物图占位
  // 同时切换提示词 Text（对应原 Group 开/关，mode=0 vs mode=2）
  const person = "12"

  // 下装
  if (hasOutfit && files.outfitImage) {
    setImg("outfitImage", "7")
    if (wf["41"]) wf["41"].inputs.text = "下装参照图4，"
    if (wf["3"]) wf["3"].inputs.text = ""
  } else {
    delete wf["7"]
    if (wf["41"]) wf["41"].inputs.text = ""
    if (wf["3"]) wf["3"].inputs.text = ""
  }

  // 帽子
  if (hasHat && files.hatImage) {
    setImg("hatImage", "15")
    if (wf["14"]) wf["14"].inputs.image = ["15", 0]
    if (wf["24"]) wf["24"].inputs.text = "真实地戴着帽子参照图5，"
    if (wf["4"]) wf["4"].inputs.text = ""
  } else {
    delete wf["15"]
    delete wf["14"]
    if (wf["24"]) wf["24"].inputs.text = ""
    if (wf["4"]) wf["4"].inputs.text = "不戴帽子，"
  }

  // 鞋子
  if (hasShoes && files.shoesImage) {
    setImg("shoesImage", "17")
    if (wf["16"]) wf["16"].inputs.text = "穿着鞋子参照图6，"
    if (wf["5"]) wf["5"].inputs.text = ""
  } else {
    delete wf["17"]
    if (wf["16"]) wf["16"].inputs.text = ""
    if (wf["5"]) wf["5"].inputs.text = ""
  }

  // 背包
  if (hasBag && files.bagImage) {
    setImg("bagImage", "28")
    if (wf["26"]) wf["26"].inputs.text = "背着包参照图7，"
    if (wf["25"]) wf["25"].inputs.text = ""
  } else {
    delete wf["28"]
    if (wf["26"]) wf["26"].inputs.text = ""
    if (wf["25"]) wf["25"].inputs.text = "不背包"
  }

  // 构图
  if (fullBody) {
    if (wf["2"]) wf["2"].inputs.text = "全身构图，"
    if (wf["1"]) wf["1"].inputs.text = ""
  } else {
    if (wf["2"]) wf["2"].inputs.text = ""
    if (wf["1"]) wf["1"].inputs.text = "半身构图，"
  }

  // 上装文案（260810：默认强调「非常非常宽松」；节点23 默认「拉链是拉上的」）
  const looseTop = "上衣是非常非常宽松的版型，"
  if (hasTop) {
    if (wf["23"]) {
      // 用户额外提示词不覆盖拉链句；拉链保持工作流默认，除非用户自己写了拉链相关
      const zipper = "拉链是拉上的"
      wf["23"].inputs.text = zipper
    }
    if (wf["27"]) {
      const base =
        "图1的青少年穿上图3的上衣，" +
        looseTop +
        "模特人物身高比例参照图2，头身比1:8，身材修长，人物动作："
      wf["27"].inputs.part1 = extra ? base + extra + "，" : base
    }
  } else {
    if (wf["23"]) wf["23"].inputs.text = ""
    if (wf["27"]) {
      const base = "图1的青少年，模特人物身高比例参照图2，头身比1:8，身材修长，人物动作："
      wf["27"].inputs.part1 = extra ? base + extra + "，" : base
    }
  }

  // GroupSwitcher：API 不依赖它 mute 组，但仍写入 boolean 保持与原图一致
  const sw = (id: string, on: boolean) => {
    if (wf[id]) wf[id].inputs.boolean = on
  }
  sw("53", fullBody)
  sw("52", hasTop)
  sw("55", hasOutfit && Boolean(files.outfitImage))
  sw("54", hasHat && Boolean(files.hatImage))
  sw("56", hasShoes && Boolean(files.shoesImage))
  sw("57", hasBag && Boolean(files.bagImage))

  // RH Settings
  const apiKey = String(input.apiKey || "").trim()
  if (!apiKey) {
    throw new Error("本地棚拍仍需在「RunningHub」填写国际站钱包 Key（工作流内云端生图节点会用到）")
  }
  const base = (input.baseUrl || getAiNodeBaseUrl() || "https://www.runninghub.ai/openapi/v2").replace(/\/+$/, "")
  const baseUrl = base.includes("/openapi") ? base : `${base}/openapi/v2`
  if (!wf["48"]) throw new Error("本地棚拍工作流缺少 RHSettingsNode #48")
  wf["48"].inputs.base_url = baseUrl
  wf["48"].inputs.apiKey = apiKey

  // 生图节点 #65
  if (!wf["65"]) throw new Error("本地棚拍工作流缺少生图节点 #65")
  const ar = String(s.aspectRatio || "3:4")
  let res = String(s.resolution || "2K").toLowerCase()
  if (res !== "1k" && res !== "2k" && res !== "4k") {
    if (res.includes("4")) res = "4k"
    else if (res.includes("1")) res = "1k"
    else res = "2k"
  }
  wf["65"].inputs.aspectRatio = ar
  wf["65"].inputs.resolution = res
  wf["65"].inputs.seed = Math.floor(Math.random() * 1_000_000_000)
  wf["65"].inputs.api_config = ["48", 0]
  wf["65"].inputs.prompt = ["32", 0]
  // 固定 8 路图语义；关掉的配饰用人物图占位，避免空引用
  wf["65"].inputs.image1 = ["12", 0]
  wf["65"].inputs.image2 = ["61", 0]
  wf["65"].inputs.image3 = ["6", 0]
  wf["65"].inputs.image4 = wf["7"] ? ["7", 0] : [person, 0]
  wf["65"].inputs.image5 = wf["14"] ? ["14", 0] : (wf["15"] ? ["15", 0] : [person, 0])
  wf["65"].inputs.image6 = wf["17"] ? ["17", 0] : [person, 0]
  wf["65"].inputs.image7 = wf["28"] ? ["28", 0] : [person, 0]
  wf["65"].inputs.image8 = ["13", 0]

  // SaveImage 必须接 #65
  if (!wf["38"]) {
    wf["38"] = {
      class_type: "SaveImage",
      inputs: { images: ["65", 0], filename_prefix: "product-shoot" },
      _meta: { title: "SaveImage" },
    }
  } else {
    wf["38"].inputs.images = ["65", 0]
    if (!wf["38"].inputs.filename_prefix) wf["38"].inputs.filename_prefix = "product-shoot"
  }

  // 清掉空 LoadImage，防止 Comfy 直接失败/空跑
  // 注意：丁真内置人物图文件名已写入 #12，不会被清掉
  for (const [id, node] of Object.entries(wf)) {
    if (node?.class_type === "LoadImage" && !String(node.inputs?.image || "").trim()) {
      delete wf[id]
    }
  }

  return wf
}

export function listProductShootLocalSaveNodeIds(): string[] {
  return [...PRODUCT_SHOOT_LOCAL_SAVE_NODE_IDS]
}
