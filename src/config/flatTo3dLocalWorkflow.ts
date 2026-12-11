import type { ComfyWorkflow } from "./comfyuiWorkflow"
import { getAiNodeBaseUrl } from "@/lib/rhStore"

export const FLAT_TO_3D_LOCAL_META = {
  generatorNode: "3",
  referenceNode: "4",
  flatNode: "5",
  settingsNode: "7",
  saveNode: "6",
} as const

const TEMPLATE: ComfyWorkflow = {
  "3": {
    inputs: {
      prompt: "将图1的服装替换为图2的服装，姿态立体度均保持不变",
      aspectRatio: "1:1",
      resolution: "2k",
      skip_error: false,
      seed: 1,
      image1: ["4", 0],
      image2: ["5", 0],
      api_config: ["7", 0],
    },
    class_type: "RH_RhartImageG2ImageToImage",
    _meta: { title: "RH 全能图片G-2.0-图生图-低价渠道版" },
  },
  "4": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "参考图" },
  },
  "5": {
    inputs: { image: "" },
    class_type: "LoadImage",
    _meta: { title: "平铺图" },
  },
  "6": {
    inputs: { filename_prefix: "flat_to_3d", images: ["3", 0] },
    class_type: "SaveImage",
    _meta: { title: "保存图像" },
  },
  "7": {
    inputs: {
      base_url: "https://www.runninghub.ai/openapi/v2",
      apiKey: "",
    },
    class_type: "RHSettingsNode",
    _meta: { title: "RH OpenAPI 设置" },
  },
}

function cloneTemplate(): ComfyWorkflow {
  return JSON.parse(JSON.stringify(TEMPLATE)) as ComfyWorkflow
}

export function buildFlatTo3dLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  scalars: Record<string, string | boolean>
  apiKey?: string
}): ComfyWorkflow {
  const wf = cloneTemplate()
  const flat = String(input.uploadedFilenames.flatImage || "").trim()
  const reference = String(input.uploadedFilenames.referenceImage || "").trim()
  if (!flat) throw new Error("请先上传平铺图")
  if (!reference) throw new Error("请先选择参考图")

  wf[FLAT_TO_3D_LOCAL_META.flatNode].inputs.image = flat
  wf[FLAT_TO_3D_LOCAL_META.referenceNode].inputs.image = reference

  const gen = wf[FLAT_TO_3D_LOCAL_META.generatorNode].inputs
  gen.aspectRatio = String(input.scalars.aspectRatio || "1:1")
  gen.resolution = String(input.scalars.resolution || "2k").toLowerCase()
  gen.seed = Math.floor(Math.random() * 1_000_000_000_000)

  const baseUrl = (getAiNodeBaseUrl() || "https://www.runninghub.ai/openapi/v2").replace(/\/+$/, "")
  const apiKey = String(input.apiKey || "").trim()
  if (!apiKey) throw new Error("请先到「API 设置 → RunningHub」填写 AI 站钱包 Key")
  wf[FLAT_TO_3D_LOCAL_META.settingsNode].inputs.base_url = baseUrl.includes("/openapi") ? baseUrl : `${baseUrl}/openapi/v2`
  wf[FLAT_TO_3D_LOCAL_META.settingsNode].inputs.apiKey = apiKey
  return wf
}

export function listFlatTo3dLocalSaveNodeIds(): string[] {
  return [FLAT_TO_3D_LOCAL_META.saveNode, FLAT_TO_3D_LOCAL_META.generatorNode]
}
