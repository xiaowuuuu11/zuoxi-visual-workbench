/**
 * 一键换色 · 本地 ComfyUI API 工作流
 * 源：API-本地版本-一键改色-参考图生成-260815.json
 *
 * 用户输入：
 *  - #37 LoadImage 待换色款式
 *  - #48 LoadImage 参考色
 *  - #60 CR Prompt Text 补充提示词（可选）
 * 成片：
 *  - #15 SaveImage ← #41 CropWithPadInfo
 */
import type { ComfyWorkflow } from "./comfyuiWorkflow"
import colorSwapTemplate from "./workflows/color-swap-local.json"

/** 云端 RH 工作流：/openapi/v2/run/workflow/2089644463051329538 */
export const COLOR_SWAP_CLOUD_WORKFLOW_ID = "2089644463051329538"

export const COLOR_SWAP_LOCAL_META = {
  garmentNode: "37",
  colorRefNode: "48",
  promptNode: "60",
  noiseNode: "10",
  saveNode: "15",
  title: "一键换色-本地260815",
} as const

export const COLOR_SWAP_LOCAL_IMAGE_NODES: Record<string, string> = {
  garmentImage: COLOR_SWAP_LOCAL_META.garmentNode,
  colorRefImage: COLOR_SWAP_LOCAL_META.colorRefNode,
}

export function buildColorSwapLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames?: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
}): ComfyWorkflow {
  const wf = JSON.parse(JSON.stringify(colorSwapTemplate)) as ComfyWorkflow
  const m = COLOR_SWAP_LOCAL_META
  const files = { ...input.uploadedFilenames }

  const garment = String(files.garmentImage || "").trim()
  const colorRef = String(files.colorRefImage || "").trim()
  if (!garment) throw new Error("请先上传待换色款式图")
  if (!colorRef) throw new Error("请先上传参考色图片")

  if (wf[m.garmentNode]?.class_type === "LoadImage") {
    wf[m.garmentNode].inputs.image = garment
  }
  if (wf[m.colorRefNode]?.class_type === "LoadImage") {
    wf[m.colorRefNode].inputs.image = colorRef
  }

  const prompt = String(input.scalars.prompt ?? "").trim()
  if (wf[m.promptNode]) {
    // CR Prompt Text 用 prompt 字段
    if ("prompt" in (wf[m.promptNode].inputs || {})) {
      wf[m.promptNode].inputs.prompt = prompt
    } else if ("text" in (wf[m.promptNode].inputs || {})) {
      wf[m.promptNode].inputs.text = prompt
    } else {
      wf[m.promptNode].inputs.prompt = prompt
    }
  }

  // 每次换 seed，避免连跑同图
  if (wf[m.noiseNode]?.inputs) {
    wf[m.noiseNode].inputs.noise_seed = Math.floor(Math.random() * 1_000_000_000_000_000)
  }
  // VQA 节点也换 seed
  if (wf["58"]?.inputs && "seed" in wf["58"].inputs) {
    wf["58"].inputs.seed = Math.floor(Math.random() * 1_000_000_000)
  }

  // 成片文件名前缀与其它工具区分，避免本机 output 目录同前缀串图
  if (wf[m.saveNode]?.inputs) {
    wf[m.saveNode].inputs.filename_prefix = "color_swap"
  }

  return wf
}

export function listColorSwapLocalSaveNodeIds(): string[] {
  return [COLOR_SWAP_LOCAL_META.saveNode]
}
