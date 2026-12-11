/**
 * 人物三视图 · 本地 ComfyUI API 工作流
 * 源：API-本地版本-人物三视图生成-确定人物形象和服装.json
 *
 * 图槽：
 *  #1  人物形象参考（必填）
 *  #8  人物比例参考（选填）
 *  #3  服装图1（选填）
 *  #4  服装图2（选填）
 *  #11 服装图3（选填）
 *  #9  补充描述
 *  #10 CR Combine Prompt
 *  #2  RH 图生图（固定 16:9 / 2k）
 *  #7  RH OpenAPI 设置
 *  #6  SaveImage
 */
import type { ComfyWorkflow } from "./comfyuiWorkflow"
import { getAiNodeBaseUrl } from "@/lib/rhStore"
import template from "./workflows/person-three-view-local.json"

/** 云端 RH 工作流：/openapi/v2/run/workflow/2091770670542843905 */
export const PERSON_THREE_VIEW_CLOUD_WORKFLOW_ID = "2091770670542843905"

export const PERSON_THREE_VIEW_LOCAL_META = {
  personNode: "1",
  ratioNode: "8",
  outfit1Node: "3",
  outfit2Node: "4",
  outfit3Node: "11",
  promptNode: "9",
  combineNode: "10",
  rhGenNode: "2",
  settingsNode: "7",
  saveNode: "6",
  title: "人物三视图·本地",
} as const

export const PERSON_THREE_VIEW_LOCAL_IMAGE_NODES: Record<string, string> = {
  personImage: PERSON_THREE_VIEW_LOCAL_META.personNode,
  ratioImage: PERSON_THREE_VIEW_LOCAL_META.ratioNode,
  // 多服装走 multi 槽 outfitImages，节点号在 build 时按序写入
}

const PART1_BASE =
  "参考上传的模特肖像作为人物身份参考，生成一张横向 16:9 的专业商业质感人物身份参考卡。画面为同一块连续纯白无影棚背景，无文字、无边框、无分隔线、无网格、无面板感，五个视图通过人物位置自然分区。\n左侧占画面约 1/3，上下排列两个脸部特写：左上为正面头肩特写，完整露出头部轮廓、发型、五官、发际线、皮肤纹理与肩颈；左下为 80° 侧面头肩特写，完整露出侧脸骨相、鼻梁、嘴唇、下颌线、耳朵、后脑勺与发型侧面结构。\n右侧占画面约 2/3，等距排列三个全身视图：正面全身、80° 侧面全身、170° 背面全身，均从头到脚完整入画。五个视图为同一人物、同一次棚拍环绕视角，保持同一脸型、五官比例、发型、肤色、年龄感、身材比例与气质。"

const PART4 =
  "摄影风格为 85mm 人像镜头、柔光棚拍、纯白无影棚、专业商业摄影、真实皮肤纹理、真实毛发细节、自然肤色、不过度磨皮、8K 高度写实质感。\n\n负面约束：\n避免换脸、身份变化、年龄变化、发型变化、骨相变化、体型变化、服装变化、不同视角不同人物、不同背景、不同光源、裁切头部、裁切脚部、裁切发顶、裁切头发轮廓、半身替代全身、拼贴感、动漫插画感、CG 塑料皮肤感。"

function cloneTemplate(): ComfyWorkflow {
  return JSON.parse(JSON.stringify(template)) as ComfyWorkflow
}

function injectRhSettings(
  wf: ComfyWorkflow,
  settingsNodeId: string,
  input: { apiKey?: string; baseUrl?: string },
) {
  if (!wf[settingsNodeId]) return
  const base = (input.baseUrl || getAiNodeBaseUrl() || "https://www.runninghub.ai/openapi/v2").replace(
    /\/+$/,
    "",
  )
  wf[settingsNodeId].inputs.base_url = base.includes("/openapi") ? base : `${base}/openapi/v2`
  const key = String(input.apiKey || "").trim()
  if (!key) {
    throw new Error("请先到「API 设置 → RunningHub」填写国际站钱包 Key（工作流内云端生图节点需要）")
  }
  wf[settingsNodeId].inputs.apiKey = key
}

export function buildPersonThreeViewLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames?: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
}): ComfyWorkflow {
  const wf = cloneTemplate()
  const m = PERSON_THREE_VIEW_LOCAL_META
  const files = { ...input.uploadedFilenames }
  const multi = input.multiUploadedFilenames || {}

  const person = String(files.personImage || "").trim()
  if (!person) throw new Error("请先上传人物形象图")

  const ratio = String(files.ratioImage || "").trim()
  const outfits = (multi.outfitImages || [])
    .map((x) => String(x || "").trim())
    .filter(Boolean)
    .slice(0, 3)

  const setImg = (nodeId: string, name: string) => {
    if (wf[nodeId]?.class_type === "LoadImage") wf[nodeId].inputs.image = name
  }
  setImg(m.personNode, person)

  if (ratio) setImg(m.ratioNode, ratio)
  else delete wf[m.ratioNode]

  const outfitNodes = [m.outfit1Node, m.outfit2Node, m.outfit3Node]
  for (let i = 0; i < outfitNodes.length; i++) {
    const nodeId = outfitNodes[i]
    if (outfits[i]) setImg(nodeId, outfits[i])
    else delete wf[nodeId]
  }

  const extra = String(input.scalars.prompt ?? input.scalars.extraPrompt ?? "").trim()
  if (wf[m.promptNode]) {
    if ("prompt" in (wf[m.promptNode].inputs || {})) wf[m.promptNode].inputs.prompt = extra
    else wf[m.promptNode].inputs.text = extra
  }

  // 动态拼指令：图号按实际上传顺序
  // 图1 永远是人物形象
  let nextIdx = 2
  let ratioIdx = 0
  if (ratio) {
    ratioIdx = nextIdx
    nextIdx += 1
  }
  const outfitIdxs: number[] = []
  for (let i = 0; i < outfits.length; i++) {
    outfitIdxs.push(nextIdx)
    nextIdx += 1
  }

  let part1 = PART1_BASE
  if (ratioIdx) {
    part1 += `人物为身材参考图${ratioIdx},比例真实自然。`
  } else {
    part1 += "身材比例真实自然。"
  }

  let part3 = ""
  if (outfitIdxs.length === 1) {
    part3 = `服装搭配参考图${outfitIdxs[0]}，所有视角服装一致。`
  } else if (outfitIdxs.length > 1) {
    const labels = outfitIdxs.map((n) => `图${n}`).join("、")
    part3 = `服装搭配参考${labels}，所有视角服装一致。`
  } else {
    part3 = "服装保持人物形象参考中的穿搭，所有视角服装一致。"
  }

  if (wf[m.combineNode]?.inputs) {
    wf[m.combineNode].inputs.part1 = part1
    // part2 仍连补充描述节点
    wf[m.combineNode].inputs.part2 = [m.promptNode, 0]
    wf[m.combineNode].inputs.part3 = part3
    wf[m.combineNode].inputs.part4 = PART4
    wf[m.combineNode].inputs.separator = ","
  }

  if (wf[m.rhGenNode]?.inputs) {
    const gen = wf[m.rhGenNode].inputs
    for (const k of Object.keys(gen)) {
      if (/^image\d+$/i.test(k)) delete gen[k]
    }
    gen.aspectRatio = "16:9"
    gen.resolution = "2k"
    gen.skip_error = false
    gen.seed = Math.floor(Math.random() * 1_000_000_000_000)
    let slot = 1
    gen[`image${slot++}`] = [m.personNode, 0]
    if (ratio) gen[`image${slot++}`] = [m.ratioNode, 0]
    for (let i = 0; i < outfits.length; i++) {
      gen[`image${slot++}`] = [outfitNodes[i], 0]
    }
  }

  injectRhSettings(wf, m.settingsNode, input)

  if (wf[m.saveNode]?.inputs) {
    wf[m.saveNode].inputs.filename_prefix = "person_three_view"
  }

  return wf
}

export function listPersonThreeViewLocalSaveNodeIds(): string[] {
  // 优先最终 SaveImage；RH 图生图节点偶发已出图而 Save 尚未落盘，一并纳入回收
  return [PERSON_THREE_VIEW_LOCAL_META.saveNode, PERSON_THREE_VIEW_LOCAL_META.rhGenNode]
}
