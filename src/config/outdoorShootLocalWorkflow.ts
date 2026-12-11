/**
 * 外景图生成 · 本地 ComfyUI API 工作流
 * 源：本地 UI 工作流（含禁用的第三人框）+ API 适配版
 * 单人 / 多人共用同一模板；第三人节点 #113/#114 在本地默认禁用，三人时启用。
 *
 * 图槽约定（RH 图生图 #38，对齐本地连线）：
 *  image1/2[/3] = 替换人物影调 #97/#99[/#114]
 *  下一槽 = 场景骨骼 #53
 *  姿势跟人物时再接人物骨骼 #57/#58[/#116]
 *  末槽 = 品牌 logo #76（要文字时）
 *
 * LLM #46：image1=场景，image2…=人物（第三人走影调后的 #114，与本地一致）
 */
import type { ComfyWorkflow } from "./comfyuiWorkflow"
import { getAiNodeBaseUrl } from "@/lib/rhStore"
import outdoorTemplate from "./workflows/outdoor-shoot-local.json"
import outdoorFixedSingleTemplate from "./workflows/outdoor-fixed-single-local.json"
import outdoorFixedMultiSource from "./workflows/outdoor-fixed-multi-local.source.json"

export const OUTDOOR_SHOOT_LOCAL_META = {
  sceneNode: "1",
  person1Node: "26",
  person2Node: "27",
  /** 本地工作流第三人框（UI 默认 mode=4 禁用，三人时启用） */
  person3Node: "113",
  logoNode: "76",
  tone1Node: "97",
  tone2Node: "99",
  tone3Node: "114",
  person3PreviewNode: "115",
  scenePoseNode: "53",
  /** 姿势跟替换人物时用的人物骨骼（本地默认 bypass） */
  person1PoseNode: "57",
  person2PoseNode: "58",
  person3PoseNode: "116",
  settingsNode: "49",
  llmNode: "46",
  rhGenNode: "38",
  saveNode: "45",
  extraPromptNode: "56",
  textContentNode: "80",
  typeLabelNode: "82",
  compositionNode: "107",
  withTextCombineNode: "14",
  withTextPromptNode: "75",
  logoPromptNode: "92",
  analyzePersonNode: "93",
  fuseNode: "95",
  openerNode: "42",
  title: "外景图·本地创意大片",
} as const

/** 固定背景 · 单人本地工作流（API-本地版本-外景图生成-固定外景-单人） */
export const OUTDOOR_FIXED_SINGLE_META = {
  settingsNode: "8",
  sceneNode: "9",
  personNode: "10",
  expressionNode: "11",
  detailNode: "22",
  saveNode: "14",
  rhGenNode: "16",
  combineNode: "18",
  llmNode: "19",
  llmPromptNode: "20",
  showNode: "21",
  extraPromptNode: "23",
  title: "外景图·固定背景·单人",
} as const

export const OUTDOOR_FIXED_MULTI_LOCAL_META = {
  settingsNode: "8",
  sceneNode: "9",
  person1Node: "24",
  person2Node: "10",
  person3Node: "27",
  detail1Node: "25",
  detail2Node: "22",
  detail3Node: "28",
  promptNode: "23",
  combineNode: "18",
  llmNode: "19",
  llmPromptNode: "20",
  showNode: "21",
  rhGenNode: "30",
  saveNode: "14",
  title: "外景图·固定背景·多人",
} as const

export const OUTDOOR_SHOOT_LOCAL_IMAGE_NODES: Record<string, string> = {
  sceneImage: OUTDOOR_SHOOT_LOCAL_META.sceneNode,
  poseImage: OUTDOOR_SHOOT_LOCAL_META.person1Node,
  // 固定背景槽（自由外景构建时不会读这些节点号，仅供字段登记）
  expressionImage: OUTDOOR_FIXED_SINGLE_META.expressionNode,
  detailImage: OUTDOOR_FIXED_SINGLE_META.detailNode,
}

export function listOutdoorShootLocalSaveNodeIds(fixed = false): string[] {
  return [String(fixed ? OUTDOOR_FIXED_SINGLE_META.saveNode : OUTDOOR_SHOOT_LOCAL_META.saveNode)]
}

export function isOutdoorFixedSceneMode(scalars?: Record<string, string | boolean> | null): boolean {
  const mode = String(scalars?.outdoorSceneMode || "free").toLowerCase()
  return mode === "fixed" || mode === "fixed-bg" || mode === "fixed_background"
}

const TYPE_LABEL: Record<string, string> = {
  xiaohongshu: "小红书种草照片，iphone 17 pro拍摄真实照片",
  tmall: "天猫童装旗舰店主图，",
  "creative-poster": "童装创意海报大片，",
}

const NO_TEXT_PROMPT =
  "图中不要出现任何多余的文字或文案（但服装上的品牌LOGO需保留），"

const HALF_BODY_PROMPT = "半身构图，看不到鞋子"

const ANALYZE_PERSON_SINGLE =
  "第二步（图2分析）：\n对图2的人物白底图进行分析：\n- 人物形象：性别、年龄、发型、表情、身材比例等\n- 人物姿势：描述图1的人物姿势\n- 人物服装：详细描述上衣、下装、鞋子（包括颜色、款式、材质），如果是半身构图就不需要描述鞋子！\n- 人物配饰：如帽子、眼镜、背包、首饰等。若完全没有配饰，必须明确写出“无配饰”，不可省略该字段。\n"

const ANALYZE_PERSON_MULTI_2 =
  "第二步（图2和图3分析）：\n对图2和图3的人物白底图进行分析：\n- 人物形象：性别、年龄、发型、表情、身材比例等\n- 人物姿势：描述图1的人物姿势（姿势参考主场景时）或描述各人物白底图姿势及身高对比（姿势参考人物时）\n- 人物服装：详细描述上衣、下装、鞋子（包括颜色、款式、材质），如果是半身构图就不需要描述鞋子！\n- 人物配饰：如帽子、眼镜、背包、首饰等。若完全没有配饰，必须明确写出“无配饰”，不可省略该字段。\n"

const ANALYZE_PERSON_MULTI_3 =
  "第二步（图2、图3和图4分析）：\n对图2、图3和图4的人物白底图进行分析：\n- 人物形象：性别、年龄、发型、表情、身材比例等\n- 人物姿势：描述图1的人物姿势（姿势参考主场景时）或描述各人物白底图姿势及身高对比（姿势参考人物时）\n- 人物服装：详细描述上衣、下装、鞋子（包括颜色、款式、材质），如果是半身构图就不需要描述鞋子！\n- 人物配饰：如帽子、眼镜、背包、首饰等。若完全没有配饰，必须明确写出“无配饰”，不可省略该字段。\n"

function cloneTemplate(): ComfyWorkflow {
  return JSON.parse(JSON.stringify(outdoorTemplate)) as ComfyWorkflow
}

function clampTone(raw: unknown, fallback = 1): number {
  const n = typeof raw === "number" ? raw : Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.round(Math.min(1.4, Math.max(0.6, n)) * 100) / 100
}

function normalizeAspect(raw: unknown): string {
  const s = String(raw || "3:4").trim()
  const map: Record<string, string> = {
    "3:4": "3:4",
    "2:3": "2:3",
    "9:16": "9:16",
    "1:1": "1:1",
    "4:3": "4:3",
    "16:9": "16:9",
  }
  return map[s] || s || "3:4"
}

function normalizeResolution(raw: unknown): string {
  const s = String(raw || "2K").trim().toLowerCase()
  if (s === "1k" || s === "1K") return "1k"
  if (s === "4k" || s === "4K") return "4k"
  return "2k"
}

function isTruthyFlag(v: unknown): boolean {
  if (v === true || v === 1) return true
  const s = String(v ?? "").trim().toLowerCase()
  return s === "true" || s === "1" || s === "yes" || s === "on"
}

function cloneFixedSingleTemplate(): ComfyWorkflow {
  return JSON.parse(JSON.stringify(outdoorFixedSingleTemplate)) as ComfyWorkflow
}

function cloneFixedMultiTemplate(): ComfyWorkflow {
  const source = outdoorFixedMultiSource as any
  const links = new Map<number, [string, number]>()
  for (const link of source.links || []) {
    links.set(Number(link[0]), [String(link[1]), Number(link[2])])
  }
  const out: ComfyWorkflow = {}
  for (const node of source.nodes || []) {
    const inputs: Record<string, unknown> = {}
    for (const input of node.inputs || []) {
      if (input.link != null && links.has(Number(input.link))) {
        const sourceLink = links.get(Number(input.link))!
        inputs[String(input.name)] = sourceLink
      }
    }
    out[String(node.id)] = {
      inputs,
      class_type: String(node.type),
      _meta: { title: String(node.title || node.type) },
    }
  }
  const n = (id: string) => out[id]?.inputs || {}
  const widgets = (id: string): any[] => {
    const node = (source.nodes || []).find((item: any) => String(item.id) === id)
    return Array.isArray(node?.widgets_values) ? node.widgets_values : []
  }
  n("8").base_url = widgets("8")[0] || ""
  n("8").apiKey = widgets("8")[1] || ""
  for (const id of ["9", "10", "24", "27", "22", "25", "28"]) n(id).image = widgets(id)[0] || ""
  n("23").text = widgets("23")[0] || ""
  n("20").text = widgets("20")[0] || ""
  n("18").part1 = widgets("18")[0] || ""
  const llm = n("19")
  const llmWidgets = widgets("19")
  llm.model = llmWidgets[0] || "google/gemini-3.6-flash"
  llm.role = llmWidgets[1] || ""
  llm.temperature = llmWidgets[3] ?? 0.6
  llm.max_tokens = llmWidgets[4] ?? 4096
  llm.top_p = llmWidgets[5] ?? 1
  llm.presence_penalty = llmWidgets[6] ?? 0
  llm.frequency_penalty = llmWidgets[7] ?? 0
  llm.reasoning_effort = llmWidgets[8] || "none"
  llm.seed = llmWidgets[9] ?? Math.floor(Math.random() * 1_000_000_000)
  llm.skip_error = false
  llm.image1 = ["9", 0]
  llm.image2 = ["24", 0]
  llm.image3 = ["10", 0]
  llm.prompt = ["21", 0]
  n("30").prompt = ["21", 0]
  n("30").resolution = widgets("30")[1] || "2k"
  n("30").aspectRatio = widgets("30")[2] || "2:3"
  n("30").skip_error = false
  n("30").seed = Math.floor(Math.random() * 1_000_000_000_000)
  n("30").control_after_generate = "randomize"
  n("30").image1 = ["9", 0]
  n("30").image2 = ["24", 0]
  n("30").image3 = ["10", 0]
  n("30").image4 = ["27", 0]
  n("30").api_config = ["8", 0]
  n("14").images = ["30", 0]
  return out
}

function injectRhSettings(
  wf: ComfyWorkflow,
  settingsNodeId: string,
  input: { apiKey?: string; baseUrl?: string },
  tip: string,
) {
  if (!wf[settingsNodeId]) return
  const base = (input.baseUrl || getAiNodeBaseUrl() || "https://www.runninghub.ai/openapi/v2").replace(
    /\/+$/,
    "",
  )
  wf[settingsNodeId].inputs.base_url = base.includes("/openapi") ? base : `${base}/openapi/v2`
  const key = String(input.apiKey || "").trim()
  if (!key) {
    throw new Error(tip)
  }
  wf[settingsNodeId].inputs.apiKey = key
}

/** 固定背景 · 多人本地工作流（用户提供的 260818 模板） */
function buildOutdoorFixedMultiWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
}): ComfyWorkflow {
  const s = input.scalars || {}
  const files = input.uploadedFilenames || {}
  const multi = input.multiUploadedFilenames || {}
  const people = [
    files.poseImage1,
    files.poseImage2,
    files.poseImage3,
    ...(multi.poseImages || []),
  ].map((v) => String(v || "").trim()).filter(Boolean).slice(0, 3)
  const details = [
    files.detailImage1,
    files.detailImage2,
    files.detailImage3,
    ...(multi.detailImages || []),
  ].map((v) => String(v || "").trim()).filter(Boolean).slice(0, 3)
  if (!files.sceneImage) throw new Error("请先上传主参考图")
  if (people.length < 2) throw new Error("固定背景多人请上传 2～3 张替换人物")

  const wf = cloneFixedMultiTemplate()
  const m = OUTDOOR_FIXED_MULTI_LOCAL_META
  const setImage = (node: string, value: string) => {
    if (wf[node]) wf[node].inputs.image = value
  }
  setImage(m.sceneNode, String(files.sceneImage))
  setImage(m.person1Node, people[0])
  setImage(m.person2Node, people[1])
  setImage(m.person3Node, people[2] || people[1])
  // 细节图是可选的；未上传时置空，避免把人物图误当成服装细节。
  setImage(m.detail1Node, details[0] || "")
  setImage(m.detail2Node, details[1] || "")
  setImage(m.detail3Node, details[2] || "")

  const extra = String(s.prompt || s.extraPrompt || "").trim()
  wf[m.promptNode].inputs.text = extra
  const prompt = wf[m.combineNode].inputs.part1
  wf[m.combineNode].inputs.part1 = `${String(prompt || "")} ${extra}`.trim()
  wf[m.llmPromptNode].inputs.text = String(wf[m.llmPromptNode].inputs.text || "")
  wf[m.rhGenNode].inputs.aspectRatio = normalizeAspect(s.aspectRatio || "3:4")
  wf[m.rhGenNode].inputs.resolution = normalizeResolution(s.resolution || "2K")
  wf[m.rhGenNode].inputs.seed = Math.floor(Math.random() * 1_000_000_000_000)
  wf[m.saveNode].inputs.filename_prefix = "outdoor_fixed_multi"
  injectRhSettings(
    wf,
    m.settingsNode,
    input,
    "本地外景仍需在「API 设置 → RunningHub」填写国际站钱包 Key（工作流内云端节点会用到）",
  )
  return wf
}

/** 固定背景 · 单人 */
function buildOutdoorFixedSingleWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
}): ComfyWorkflow {
  const s = input.scalars || {}
  const files = { ...input.uploadedFilenames }
  const multi = input.multiUploadedFilenames || {}
  const personMode =
    String(s.personMode || "single").toLowerCase() === "multi" ? "multi" : "single"
  if (personMode === "multi") {
    throw new Error("固定背景的多人工作流还在接入中，请先用单人，或切换到「自由外景」")
  }

  const scene = String(files.sceneImage || "").trim()
  const person =
    String(files.poseImage || "").trim() ||
    String((multi.poseImages || [])[0] || "").trim()
  const expression = String(files.expressionImage || "").trim()
  const detail = String(files.detailImage || "").trim()
  if (!scene) throw new Error("请先上传主参考图")
  if (!person) throw new Error("请先上传替换人物")
  // 人物表情 / 款式细节：可选；没传就裁掉对应 LoadImage，绝不提交空节点

  const wf = cloneFixedSingleTemplate()
  const m = OUTDOOR_FIXED_SINGLE_META
  const setImg = (nodeId: string, name: string) => {
    if (wf[nodeId]?.class_type === "LoadImage") wf[nodeId].inputs.image = name
  }
  setImg(m.sceneNode, scene)
  setImg(m.personNode, person)
  if (expression) setImg(m.expressionNode, expression)
  else delete wf[m.expressionNode]
  if (detail) setImg(m.detailNode, detail)
  else delete wf[m.detailNode]

  const extra = String(s.prompt || s.extraPrompt || "").trim()
  if (wf[m.extraPromptNode]) {
    if ("prompt" in (wf[m.extraPromptNode].inputs || {})) {
      wf[m.extraPromptNode].inputs.prompt = extra
    } else {
      wf[m.extraPromptNode].inputs.text = extra
    }
  }

  // 核心指令文案：按实际上传图动态改写（图3/图4可能不存在）
  if (wf[m.llmPromptNode]?.inputs) {
    wf[m.llmPromptNode].inputs.prompt =
      "分析图1的场景与人物姿势，以及图2的人物身份、面部特征、服装和配饰。图1只提供场景和姿势参考，图2只提供替换人物参考。禁止使用任何工作流示例人物、示例服装或示例场景。输出可执行的固定背景换人提示词。"
  }
  if (wf[m.showNode]?.inputs) {
    // 云端导出模板曾残留示例成片提示，最终提示只允许来自当前输入与 LLM。
    wf[m.showNode].inputs.text = ""
  }
  if (wf[m.combineNode]?.inputs) {
    const parts: string[] = [
      "核心指令：请严格执行“姿态锁定”与“光影融合”任务。以图1为像素级参考模板，不要改变其动作架构，图1为背景和姿势参考，图2为人物形象及穿搭五视图",
    ]
    let nextIdx = 3
    if (detail) {
      parts.push(`，图${nextIdx}为服装的细节参考（严格参照图${nextIdx}的服装颜色、面料、图标，不能有任何改变）`)
      nextIdx += 1
    }
    if (expression) {
      parts.push(`，图${nextIdx}为人物表情的参考图`)
    }
    parts.push("，")
    wf[m.combineNode].inputs.part1 = parts.join("")
  }

  const aspectRatio = normalizeAspect(s.aspectRatio || "3:4")
  const resolution = normalizeResolution(s.resolution || "2K")
  if (wf[m.rhGenNode]?.inputs) {
    const gen = wf[m.rhGenNode].inputs
    // 清掉模板里固定 image3/image4，按实际上传重排槽位
    for (const k of Object.keys(gen)) {
      if (/^image\d+$/i.test(k)) delete gen[k]
    }
    gen.aspectRatio = aspectRatio
    gen.resolution = resolution
    gen.skip_error = false
    gen.seed = Math.floor(Math.random() * 1_000_000_000_000)
    let slot = 1
    gen[`image${slot++}`] = [m.sceneNode, 0]
    gen[`image${slot++}`] = [m.personNode, 0]
    // 与指令文案一致：有细节再接细节，有表情再接表情
    if (detail) gen[`image${slot++}`] = [m.detailNode, 0]
    if (expression) gen[`image${slot++}`] = [m.expressionNode, 0]
    gen.prompt = [m.showNode, 0]
    gen.api_config = [m.settingsNode, 0]
  }
  if (wf[m.llmNode]?.inputs) {
    wf[m.llmNode].inputs.seed = Math.floor(Math.random() * 1_000_000_000)
    wf[m.llmNode].inputs.api_config = [m.settingsNode, 0]
    wf[m.llmNode].inputs.image1 = [m.sceneNode, 0]
    wf[m.llmNode].inputs.image2 = [m.personNode, 0]
  }

  injectRhSettings(
    wf,
    m.settingsNode,
    input,
    "本地外景仍需在「API 设置 → RunningHub」填写国际站钱包 Key（工作流内云端节点会用到）",
  )

  if (wf[m.saveNode]?.inputs) {
    wf[m.saveNode].inputs.filename_prefix = "outdoor_fixed"
  }
  return wf
}

/** 构建外景本地 API 工作流（自由外景 单/多人；固定背景 先单人） */
export function buildOutdoorShootLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
}): ComfyWorkflow {
  const s = input.scalars || {}
  if (isOutdoorFixedSceneMode(s)) {
    const fixedMulti = String(s.personMode || "single").toLowerCase() === "multi"
    return fixedMulti ? buildOutdoorFixedMultiWorkflow(input) : buildOutdoorFixedSingleWorkflow(input)
  }

  const wf = cloneTemplate()
  const m = OUTDOOR_SHOOT_LOCAL_META
  const files = { ...input.uploadedFilenames }
  const multi = input.multiUploadedFilenames || {}

  const personMode =
    String(s.personMode || "single").toLowerCase() === "multi" ? "multi" : "single"

  const scene = String(files.sceneImage || "").trim()
  if (!scene) throw new Error("请先上传主参考图")

  // 人物：单人 poseImage；多人 poseImages（2–3 张）
  let personNames: string[] = []
  if (personMode === "multi") {
    personNames = (multi.poseImages || []).map(String).filter(Boolean)
    if (!personNames.length && files.poseImage) personNames = [String(files.poseImage)]
    if (personNames.length < 2) throw new Error("多人模式请上传 2～3 张替换人物")
    if (personNames.length > 3) personNames = personNames.slice(0, 3)
  } else {
    const one =
      String(files.poseImage || "").trim() ||
      String((multi.poseImages || [])[0] || "").trim()
    if (!one) throw new Error("请先上传替换人物")
    personNames = [one]
  }

  const withText =
    String(s.withText ?? "no").toLowerCase() === "yes" || isTruthyFlag(s.withText)
  const fullBody = !(
    s.fullBody === false ||
    String(s.fullBody).toLowerCase() === "false" ||
    String(s.fullBody).toLowerCase() === "half"
  )
  const poseSource =
    String(s.poseSource || "scene").toLowerCase() === "person" ? "person" : "scene"
  const outdoorType = String(s.outdoorType || "creative-poster")
  const typeLabel = TYPE_LABEL[outdoorType] || TYPE_LABEL["creative-poster"]
  const extra = String(s.prompt || s.extraPrompt || "").trim()
  const textContent = String(s.textContent || "").trim()
  const brightness = clampTone(s.brightness, 1)
  const contrast = clampTone(s.contrast, 1)
  const saturation = clampTone(s.saturation, 1)
  const aspectRatio = normalizeAspect(s.aspectRatio)
  const resolution = normalizeResolution(s.resolution)

  const setImg = (nodeId: string, name: string) => {
    if (wf[nodeId]?.class_type === "LoadImage") wf[nodeId].inputs.image = name
  }

  setImg(m.sceneNode, scene)
  setImg(m.person1Node, personNames[0])

  const personCount = personNames.length
  const hasPerson2 = personCount >= 2
  const hasPerson3 = personCount >= 3

  // 第二人：有则填，无则删节点并拆线
  if (hasPerson2) {
    setImg(m.person2Node, personNames[1])
  } else {
    delete wf[m.person2Node]
    delete wf[m.tone2Node]
    delete wf["112"] // Preview of person2 tone
  }

  // 第三人：本地原节点 #113/#114/#115（UI 默认禁用）；三人启用，否则整段裁掉
  if (hasPerson3) {
    setImg(m.person3Node, personNames[2])
  } else {
    delete wf[m.person3Node]
    delete wf[m.tone3Node]
    delete wf[m.person3PreviewNode]
  }

  // logo：要文字时保留（默认 Comfy 输入目录 logo.png）；不要文字时去掉
  const logoName = String(files.logoImage || "logo.png").trim() || "logo.png"
  if (withText) {
    setImg(m.logoNode, logoName)
  } else {
    delete wf[m.logoNode]
  }

  // 影调（第三人用本地 #114）
  if (wf[m.tone1Node]) {
    wf[m.tone1Node].inputs.brightness = brightness
    wf[m.tone1Node].inputs.contrast = contrast
    wf[m.tone1Node].inputs.saturation = saturation
    wf[m.tone1Node].inputs.image = [m.person1Node, 0]
  }
  if (hasPerson2 && wf[m.tone2Node]) {
    wf[m.tone2Node].inputs.brightness = brightness
    wf[m.tone2Node].inputs.contrast = contrast
    wf[m.tone2Node].inputs.saturation = saturation
    wf[m.tone2Node].inputs.image = [m.person2Node, 0]
  }
  if (hasPerson3 && wf[m.tone3Node]) {
    wf[m.tone3Node].inputs.brightness = brightness
    wf[m.tone3Node].inputs.contrast = contrast
    wf[m.tone3Node].inputs.saturation = saturation
    wf[m.tone3Node].inputs.image = [m.person3Node, 0]
  }

  // 文案节点
  if (wf[m.extraPromptNode]) wf[m.extraPromptNode].inputs.prompt = extra
  if (wf[m.textContentNode]) wf[m.textContentNode].inputs.prompt = withText ? textContent : ""
  if (wf[m.typeLabelNode]) wf[m.typeLabelNode].inputs.prompt = typeLabel
  if (wf[m.compositionNode]) {
    wf[m.compositionNode].inputs.prompt = fullBody ? "全身构图，" : HALF_BODY_PROMPT
  }
  if (wf[m.analyzePersonNode]) {
    wf[m.analyzePersonNode].inputs.prompt = hasPerson3
      ? ANALYZE_PERSON_MULTI_3
      : hasPerson2
        ? ANALYZE_PERSON_MULTI_2
        : ANALYZE_PERSON_SINGLE
  }
  if (wf[m.fuseNode]) {
    if (hasPerson3) {
      wf[m.fuseNode].inputs.prompt =
        "第三步：\n将图2、图3和图4的人物设定放入图1的场景中，确保人物之间互动自然，与场景融合一致,"
    } else if (hasPerson2) {
      wf[m.fuseNode].inputs.prompt =
        "第三步：\n将图2和图3的人物设定放入图1的场景中，确保人物之间互动自然，与场景融合一致,"
    } else {
      wf[m.fuseNode].inputs.prompt =
        "第三步：\n将图2的人物设定放入图1的场景中，确保人物与场景融合一致,"
    }
  }

  // 要 / 不要文字
  if (wf[m.withTextCombineNode]) {
    if (withText) {
      wf[m.withTextCombineNode].inputs.part1 = ""
      wf[m.withTextCombineNode].inputs.part2 = [m.withTextPromptNode, 0]
      wf[m.withTextCombineNode].inputs.part3 = [m.textContentNode, 0]
    } else {
      wf[m.withTextCombineNode].inputs.part1 = NO_TEXT_PROMPT
      wf[m.withTextCombineNode].inputs.part2 = ""
      wf[m.withTextCombineNode].inputs.part3 = ""
      // 可删文字相关节点，避免无用边
      delete wf[m.withTextPromptNode]
      delete wf[m.textContentNode]
      delete wf[m.logoPromptNode]
    }
  }
  if (!withText && wf["106"]?.inputs) {
    // 最终拼装去掉 logo 提示
    wf["106"].inputs.part3 = ""
  }

  // 图片类型：part4 固定为类型文案节点
  if (wf["78"]?.inputs) {
    wf["78"].inputs.part2 = ""
    wf["78"].inputs.part3 = ""
    wf["78"].inputs.part4 = [m.typeLabelNode, 0]
  }

  // 起手式：按人数 + 姿势来源改写骨骼图编号说明
  // 生图槽：人物们 → 场景骨骼(图N) → [人物骨骼…] → [logo]
  if (wf[m.openerNode]) {
    if (hasPerson3) {
      if (poseSource === "person") {
        wf[m.openerNode].inputs.prompt =
          "图1、图2、图3为服装与人物形象参考，人物姿势和构图完全参照图4（场景骨骼）以及图5、图6、图7（人物骨骼），"
      } else {
        wf[m.openerNode].inputs.prompt =
          "图1、图2、图3为服装与人物形象参考，人物姿势和构图完全参照图4的场景骨骼图，"
      }
    } else if (hasPerson2) {
      if (poseSource === "person") {
        wf[m.openerNode].inputs.prompt =
          "图1、图2为服装与人物形象参考，人物姿势和构图完全参照图3（场景骨骼）以及图4、图5（人物骨骼），"
      } else {
        wf[m.openerNode].inputs.prompt =
          "图1、图2为服装与人物形象参考，人物姿势和构图完全参照图3的场景骨骼图，"
      }
    } else if (poseSource === "person") {
      wf[m.openerNode].inputs.prompt =
        "图1为服装与人物形象参考，人物姿势和构图完全参照图2（场景骨骼）与图3（人物骨骼），"
    } else {
      wf[m.openerNode].inputs.prompt =
        "图1为服装与人物形象参考，人物姿势和构图完全参照图2的场景骨骼图，"
    }
  }

  // 人物骨骼：仅「姿势跟替换人物」时启用本地 #57/#58/#116；否则裁掉（与本地 bypass 一致）
  const usePersonPose = poseSource === "person"
  if (usePersonPose) {
    if (wf[m.person1PoseNode]) wf[m.person1PoseNode].inputs.image = [m.person1Node, 0]
    if (hasPerson2 && wf[m.person2PoseNode]) {
      wf[m.person2PoseNode].inputs.image = [m.person2Node, 0]
    } else {
      delete wf[m.person2PoseNode]
    }
    if (hasPerson3 && wf[m.person3PoseNode]) {
      wf[m.person3PoseNode].inputs.image = [m.person3Node, 0]
    } else {
      delete wf[m.person3PoseNode]
    }
  } else {
    delete wf[m.person1PoseNode]
    delete wf[m.person2PoseNode]
    delete wf[m.person3PoseNode]
  }

  // —— RH 生图 #38 的 image 槽（对齐本地：人物影调 → 场景骨骼 → [人物骨骼…] → [logo]）——
  if (wf[m.rhGenNode]) {
    const gen = wf[m.rhGenNode].inputs
    for (const k of Object.keys(gen)) {
      if (/^image\d+$/i.test(k)) delete gen[k]
    }
    let slot = 1
    gen[`image${slot++}`] = [m.tone1Node, 0]
    if (hasPerson2) gen[`image${slot++}`] = [m.tone2Node, 0]
    if (hasPerson3) gen[`image${slot++}`] = [m.tone3Node, 0]
    gen[`image${slot++}`] = [m.scenePoseNode, 0]
    if (usePersonPose) {
      gen[`image${slot++}`] = [m.person1PoseNode, 0]
      if (hasPerson2) gen[`image${slot++}`] = [m.person2PoseNode, 0]
      if (hasPerson3) gen[`image${slot++}`] = [m.person3PoseNode, 0]
    }
    if (withText) {
      gen[`image${slot++}`] = [m.logoNode, 0]
      if (wf[m.logoPromptNode]) {
        const logoIdx = slot - 1
        wf[m.logoPromptNode].inputs.prompt = `品牌logo如图${logoIdx}，`
      }
    }
    gen.aspectRatio = aspectRatio
    gen.resolution = resolution
    gen.skip_error = false
    gen.seed = Math.floor(Math.random() * 1_000_000_000_000)
    gen.prompt = ["44", 0]
    gen.api_config = [m.settingsNode, 0]
  }

  // —— LLM #46：场景 + 人物；第三人与本地一致走影调后的 #114 ——
  if (wf[m.llmNode]) {
    const llm = wf[m.llmNode].inputs
    for (const k of Object.keys(llm)) {
      if (/^image\d+$/i.test(k)) delete llm[k]
    }
    llm.image1 = [m.sceneNode, 0]
    llm.image2 = [m.person1Node, 0]
    if (hasPerson2) llm.image3 = [m.person2Node, 0]
    if (hasPerson3) llm.image4 = [m.tone3Node, 0]
    llm.seed = Math.floor(Math.random() * 1_000_000_000)
    llm.api_config = [m.settingsNode, 0]
  }

  // 场景 DWPose 始终吃主参考
  if (wf[m.scenePoseNode]) {
    wf[m.scenePoseNode].inputs.image = [m.sceneNode, 0]
  }

  // RH Key
  if (wf[m.settingsNode]) {
  const base = (input.baseUrl || getAiNodeBaseUrl() || "https://www.runninghub.ai/openapi/v2").replace(
      /\/+$/,
      "",
    )
    wf[m.settingsNode].inputs.base_url = base.includes("/openapi")
      ? base
      : `${base}/openapi/v2`
    const key = String(input.apiKey || "").trim()
    if (!key) {
      throw new Error(
        "本地外景仍需在「API 设置 → RunningHub」填写国际站钱包 Key（工作流内云端节点会用到）",
      )
    }
    wf[m.settingsNode].inputs.apiKey = key
  }

  // 去掉仅 UI 用的 GroupSwitcher / Comparer（API 不需要）
  delete wf["68"]
  delete wf["74"]
  delete wf["110"]
  delete wf["55"]

  // 成片文件名前缀与其它工具区分，避免本机 output 目录同前缀串图
  if (wf[m.saveNode]?.inputs) {
    wf[m.saveNode].inputs.filename_prefix = "outdoor_shoot"
  }

  return wf
}

/** 云端自由外景工作流 ID（国内站 /run/workflow/...） */
export const OUTDOOR_FREE_CLOUD_WORKFLOW_ID = "2089629112834027521"

/** 云端固定背景·单人工作流 ID（国内站 /run/workflow/...） */
export const OUTDOOR_FIXED_SINGLE_CLOUD_WORKFLOW_ID = "2089641152982110210"

/** 云端固定背景·多人工作流 ID（国内站 /run/workflow/...） */
export const OUTDOOR_FIXED_MULTI_CLOUD_WORKFLOW_ID = "2089641161613987841"

export const OUTDOOR_FIXED_SINGLE_CLOUD_META = {
  ...OUTDOOR_FIXED_SINGLE_META,
  workflowId: OUTDOOR_FIXED_SINGLE_CLOUD_WORKFLOW_ID,
  settingsNode: "24",
  title: "外景图·固定背景·单人·云端",
} as const

/**
 * 云端自由外景 ≈ 本地自由外景同一套图；仅以下节点号不同（导出禁用节点不在云端包内，构建时仍按本地逻辑注入）：
 *  生图 38 → 121
 *  图片类型文案 82 → 8
 *  构图文案 107 → 108
 */
export const OUTDOOR_FREE_CLOUD_META = {
  workflowId: OUTDOOR_FREE_CLOUD_WORKFLOW_ID,
  ...OUTDOOR_SHOOT_LOCAL_META,
  settingsNode: "124",
  rhGenNode: "125",
  typeLabelNode: "78",
  compositionNode: "110",
  title: "外景图·自由外景·云端",
} as const

/** 本地自由外景节点号 → 云端同功能节点号 */
const OUTDOOR_FREE_LOCAL_TO_CLOUD_NODE_ID: Record<string, string> = {
  "38": "121",
  "82": "8",
  "107": "108",
}

function remapComfyNodeIds(
  wf: ComfyWorkflow,
  idMap: Record<string, string>,
): ComfyWorkflow {
  const mapId = (id: string | number) => {
    const s = String(id)
    return idMap[s] || s
  }
  const next: ComfyWorkflow = {}
  for (const [id, node] of Object.entries(wf || {})) {
    if (!node || typeof node !== "object") {
      next[mapId(id)] = node as any
      continue
    }
    const cloned: any = JSON.parse(JSON.stringify(node))
    if (cloned.inputs && typeof cloned.inputs === "object") {
      const inputs: Record<string, any> = { ...cloned.inputs }
      for (const [k, v] of Object.entries(inputs)) {
        // Comfy 连线: [nodeId, slotIndex]
        if (Array.isArray(v) && v.length >= 2 && (typeof v[0] === "string" || typeof v[0] === "number")) {
          if (typeof v[1] === "number") {
            inputs[k] = [mapId(v[0]), v[1], ...v.slice(2)]
          }
        }
      }
      cloned.inputs = inputs
    }
    next[mapId(id)] = cloned
  }
  return next
}

/**
 * 云端自由外景 workflowOverride：
 * 直接复用本地自由外景构建逻辑（单/双/三人、文字、姿势、影调），再映射到云端节点号。
 * LoadImage.image 可由提交阶段 nodeInfoList 覆盖。
 */
export function buildOutdoorFreeCloudWorkflow(input: {
  uploadedFilenames?: Record<string, string>
  multiUploadedFilenames?: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
}): ComfyWorkflow {
  const files = { ...(input.uploadedFilenames || {}) }
  const multiIn = { ...(input.multiUploadedFilenames || {}) }
  const scalars = {
    ...(input.scalars || {}),
    outdoorSceneMode: "free",
    // 与产品默认一致；本地 builder 也会 normalize
    aspectRatio: String((input.scalars || {}).aspectRatio || "3:4"),
  }

  // 提交层可能把多人拆成 poseImage / poseImage2 / poseImage3 —— 合并回本地 multi 约定
  const fromSplit = ["poseImage", "poseImage2", "poseImage3"]
    .map((k) => String(files[k] || "").trim())
    .filter(Boolean)
  const fromMulti = (multiIn.poseImages || []).map(String).filter(Boolean)
  const mergedPeople = (fromMulti.length ? fromMulti : fromSplit).slice(0, 3)
  if (mergedPeople.length) {
    multiIn.poseImages = mergedPeople
    files.poseImage = mergedPeople[0]
  }

  // 本地 builder 在缺 Key 时会抛错；云端提交前会再注入钱包 Key，这里允许占位
  const apiKey = String(input.apiKey || "").trim() || "CLOUD_OVERRIDE_PLACEHOLDER"

  const localWf = buildOutdoorShootLocalWorkflow({
    uploadedFilenames: files,
    multiUploadedFilenames: multiIn,
    scalars,
    apiKey,
    baseUrl: input.baseUrl,
  })

  const wf = remapComfyNodeIds(localWf, OUTDOOR_FREE_LOCAL_TO_CLOUD_NODE_ID)

  // 映射后不应再残留本地生图/类型/构图旧号
  delete wf["38"]
  delete wf["82"]
  delete wf["107"]

  if (wf[OUTDOOR_FREE_CLOUD_META.saveNode]?.inputs) {
    wf[OUTDOOR_FREE_CLOUD_META.saveNode].inputs.filename_prefix = "outdoor_free_cloud"
    wf[OUTDOOR_FREE_CLOUD_META.saveNode].inputs.images = [
      OUTDOOR_FREE_CLOUD_META.rhGenNode,
      0,
    ]
  }
  if (wf[OUTDOOR_FREE_CLOUD_META.rhGenNode]?.inputs) {
    wf[OUTDOOR_FREE_CLOUD_META.rhGenNode].inputs.api_config = [
      OUTDOOR_FREE_CLOUD_META.settingsNode,
      0,
    ]
  }

  return wf
}

/** 固定背景单人云端 override：移除云端导出模板的示例提示和可选示例图。 */
export function buildOutdoorFixedSingleCloudWorkflow(input: {
  uploadedFilenames?: Record<string, string>
  scalars: Record<string, string | boolean>
  apiKey?: string
}): ComfyWorkflow {
  const files = { ...(input.uploadedFilenames || {}) }
  const localWf = buildOutdoorFixedSingleWorkflow({
    uploadedFilenames: {
      sceneImage: files.sceneImage || "scene-input.png",
      poseImage: files.poseImage || "person-input.png",
      ...(files.expressionImage ? { expressionImage: files.expressionImage } : {}),
      ...(files.detailImage ? { detailImage: files.detailImage } : {}),
    },
    multiUploadedFilenames: {},
    scalars: input.scalars,
    apiKey: input.apiKey || "CLOUD_OVERRIDE_PLACEHOLDER",
  })
  return remapComfyNodeIds(localWf, { "8": "24" })
}
