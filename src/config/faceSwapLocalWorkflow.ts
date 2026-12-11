// 换脸 · 本地 ComfyUI API 工作流（本地版本-换脸-裁剪贴回-0805，用户本机跑通版）
// 本机：ClothesSegment + GrowMask + InpaintCrop/Stitch；云端：RH_RhartImageNG31Flash
import type { ComfyWorkflow } from "./comfyuiWorkflow"
import { getAiNodeBaseUrl } from "@/lib/rhStore"

export const FACE_SWAP_LOCAL_META = {
  targetNode: "1",
  personNode: "13",
  angle1Node: "102",
  angle2Node: "107",
  angle3Node: "108",
  promptNode: "101",
  settingsNode: "93",
  rhGenNode: "124",
  saveNode: "98",
  title: "换脸-裁剪贴回-本地0805",
} as const

export const FACE_SWAP_LOCAL_TEMPLATE: ComfyWorkflow = {
  "1": {
    class_type: "LoadImage",
    inputs: {
      image: "",
    },
    _meta: { title: "1. 上传待换脸人物图片" },
  },
  "13": {
    class_type: "LoadImage",
    inputs: {
      image: "",
    },
    _meta: { title: "人物形象图" },
  },
  "93": {
    class_type: "RHSettingsNode",
    inputs: {
      base_url: "https://www.runninghub.ai/openapi/v2",
      apiKey: "",
    },
    _meta: { title: "RHSettingsNode" },
  },
  "98": {
    class_type: "SaveImage",
    inputs: {
      images: ["109", 0],
      filename_prefix: "ComfyUI",
    },
    _meta: { title: "SaveImage" },
  },
  "99": {
    class_type: "CR Combine Prompt",
    inputs: {
      part2: ["101", 0],
      part1: "将图1 的人物形象替换为图2的人物，发型、妆容完全参照图2，图3、图4、图5为图2人物的其他角度，根据图1的人物角度自行调用图2、图3、图4、图5形象，人物姿势完全参照图1 ，并保持图1的背景不变",
      part3: "",
      part4: "",
      separator: ",",
    },
    _meta: { title: "CR Combine Prompt" },
  },
  "101": {
    class_type: "CR Text",
    inputs: {
      text: "",
    },
    _meta: { title: "3. 补充提示词" },
  },
  "102": {
    class_type: "LoadImage",
    inputs: {
      image: "",
    },
    _meta: { title: "人物形象-其他角度" },
  },
  "103": {
    class_type: "InpaintCropImproved",
    inputs: {
      image: ["1", 0],
      mask: ["126", 0],
      downscale_algorithm: "bilinear",
      upscale_algorithm: "bicubic",
      preresize: false,
      preresize_mode: "ensure minimum resolution",
      preresize_min_width: 2048,
      preresize_min_height: 2048,
      preresize_max_width: 16384,
      preresize_max_height: 16384,
      mask_fill_holes: true,
      mask_expand_pixels: 0,
      mask_invert: false,
      mask_blend_pixels: 32,
      mask_hipass_filter: 0.1,
      extend_for_outpainting: false,
      extend_up_factor: 1,
      extend_down_factor: 1,
      extend_left_factor: 1,
      extend_right_factor: 1,
      context_from_mask_extend_factor: 1.2,
      output_resize_to_target_size: true,
      output_target_width: 2048,
      output_target_height: 2048,
      output_padding: "32",
      device_mode: "cpu (compatible)",
    },
    _meta: { title: "InpaintCropImproved" },
  },
  "104": {
    class_type: "ClothesSegment",
    inputs: {
      images: ["1", 0],
      Hat: false,
      Hair: true,
      Face: true,
      Sunglasses: false,
      "Upper-clothes": false,
      Skirt: false,
      Dress: false,
      Belt: false,
      Pants: false,
      "Left-arm": false,
      "Right-arm": false,
      "Left-leg": false,
      "Right-leg": false,
      Bag: false,
      Scarf: false,
      "Left-shoe": false,
      "Right-shoe": false,
      Background: false,
      process_res: 512,
      mask_blur: 0,
      mask_offset: 0,
      invert_output: false,
      background: "Alpha",
      background_color: "#222222",
    },
    _meta: { title: "ClothesSegment" },
  },
  "107": {
    class_type: "LoadImage",
    inputs: {
      image: "",
    },
    _meta: { title: "人物形象-其他角度2" },
  },
  "108": {
    class_type: "LoadImage",
    inputs: {
      image: "",
    },
    _meta: { title: "人物形象-其他角度3" },
  },
  "109": {
    class_type: "InpaintStitchImproved",
    inputs: {
      stitcher: ["103", 0],
      inpainted_image: ["124", 0],
    },
    _meta: { title: "InpaintStitchImproved" },
  },
  "113": {
    class_type: "ComfyMathExpression",
    inputs: {
      "values.a": ["125", 1],
      expression: "a / 15",
    },
    _meta: { title: "ComfyMathExpression" },
  },
  "124": {
    class_type: "RH_RhartImageNG31FlashImageToImage",
    inputs: {
      image1: ["103", 1],
      image2: ["13", 0],
      image3: ["102", 0],
      image4: ["107", 0],
      image5: ["108", 0],
      api_config: ["93", 0],
      prompt: ["99", 0],
      resolution: "2k",
      aspectRatio: "1:1",
      skip_error: false,
      seed: 767060580273093,
    },
    _meta: { title: "RH_RhartImageNG31FlashImageToImage" },
  },
  "125": {
    class_type: "GetImageSize",
    inputs: {
      image: ["1", 0],
    },
    _meta: { title: "GetImageSize" },
  },
  "126": {
    class_type: "GrowMask",
    inputs: {
      mask: ["104", 1],
      expand: ["113", 1],
      tapered_corners: true,
    },
    _meta: { title: "GrowMask" },
  },
}

export function buildFaceSwapLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
  /** 批量待换脸时指定当前这张；本地模式默认只跑第一张 */
  targetFilename?: string
}): ComfyWorkflow {
  const wf = JSON.parse(JSON.stringify(FACE_SWAP_LOCAL_TEMPLATE)) as ComfyWorkflow
  const m = FACE_SWAP_LOCAL_META
  const files = { ...input.uploadedFilenames }

  const targets = (input.multiUploadedFilenames.poseBgImages || []).filter(Boolean)
  const target =
    input.targetFilename ||
    targets[0] ||
    files.poseBgImages ||
    files.poseBgImage ||
    ""
  const person = files.personImage || ""
  if (!target) throw new Error("请先上传待换脸图片")
  if (!person) throw new Error("请先上传人物形象参考图")

  const setImg = (nodeId: string, name: string) => {
    if (wf[nodeId]?.class_type === "LoadImage") wf[nodeId].inputs.image = name
  }
  // 只替换用户实际上传的图；未上传的可选角度节点直接禁用，禁止回退/默认图
  setImg(m.targetNode, target)
  setImg(m.personNode, person)

  const angleSlots: Array<{ key: string; nodeId: string; inputKey: "image3" | "image4" | "image5" }> = [
    { key: "personAngleImage1", nodeId: m.angle1Node, inputKey: "image3" },
    { key: "personAngleImage2", nodeId: m.angle2Node, inputKey: "image4" },
    { key: "personAngleImage3", nodeId: m.angle3Node, inputKey: "image5" },
  ]
  const usedAngles: string[] = []
  const disabledAngleNodes: string[] = []
  for (const a of angleSlots) {
    const name = String(files[a.key] || "").trim()
    if (name) {
      setImg(a.nodeId, name)
      usedAngles.push(a.nodeId)
    } else {
      disabledAngleNodes.push(a.nodeId)
      delete wf[a.nodeId]
      if (wf[m.rhGenNode]?.inputs) {
        delete wf[m.rhGenNode].inputs[a.inputKey]
      }
    }
  }

  // 没有额外角度时，提示词不要再要求图3/4/5，避免模型去找不存在的参考
  if (wf["99"]?.inputs) {
    if (usedAngles.length === 0) {
      wf["99"].inputs.part1 =
        "将图1 的人物形象替换为图2的人物，发型、妆容完全参照图2，人物姿势完全参照图1，并保持图1的背景不变"
    } else {
      const n = usedAngles.length
      wf["99"].inputs.part1 =
        `将图1 的人物形象替换为图2的人物，发型、妆容完全参照图2，另有 ${n} 张图2人物的其他角度参考，根据图1的人物角度自行调用，人物姿势完全参照图1，并保持图1的背景不变`
    }
  }

  const prompt = String(input.scalars.prompt ?? "").trim()
  if (wf[m.promptNode]) {
    wf[m.promptNode].inputs.text = prompt
  }

  if (wf[m.settingsNode]) {
    const base = (input.baseUrl || getAiNodeBaseUrl() || "https://www.runninghub.ai/openapi/v2").replace(/\/+$/, "")
    wf[m.settingsNode].inputs.base_url = base.includes("/openapi") ? base : `${base}/openapi/v2`
    if (input.apiKey) wf[m.settingsNode].inputs.apiKey = input.apiKey
  }

  if (wf[m.rhGenNode]) {
    wf[m.rhGenNode].inputs.seed = Math.floor(Math.random() * 1_000_000_000_000)
  }

  if (disabledAngleNodes.length) {
    // eslint-disable-next-line no-console
    console.log("[local][face-swap] disabled unused angle nodes", disabledAngleNodes.join(","))
  }

  return wf
}

export function listFaceSwapLocalSaveNodeIds(): string[] {
  return [FACE_SWAP_LOCAL_META.saveNode]
}
