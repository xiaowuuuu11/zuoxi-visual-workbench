import { listRunningHubAiModels, type AigcModelInfo, type AigcMediaParam, type AigcScalarParam } from "@/lib/aigc"

export type RunningHubAiModelParameter = {
  key: string
  label: string
  type: "text" | "number" | "boolean" | "select" | "images"
  required: boolean
  defaultValue?: string | number | boolean
  options?: Array<{ value: string; label: string }>
  min?: number
  max?: number
  step?: number
}

export type RunningHubAiImageModel = {
  id: string
  fullId: string
  displayName: string
  capability: "image-to-image"
  edition: "stable" | "economy" | "preview" | "unknown"
  deprecated: boolean
  description?: string
  priceText?: string
  maxImages: number
  imageField: string
  parameters: RunningHubAiModelParameter[]
  source: AigcModelInfo
}

const CACHE_KEY = "workbench_runninghub_ai_image_models_v4"

function displayName(id: string): string {
  const parts = id.split("/").map((part) => part.trim()).filter(Boolean)
  const removable = /^(stable|economy|preview|official|低价|经济版|稳定版|预览版)$/i
  const capability = /^(image-to-image|image-edit|edit|text-to-image|image-to-video|video-edit)$/i
  while (parts.length > 1 && (removable.test(parts[parts.length - 1]) || capability.test(parts[parts.length - 1]))) {
    parts.pop()
  }
  const main = parts.join("/") || id
  return main
    .replace(/(?:-图生图|-图像编辑|-image-to-image|-image-edit|-edit)(?:[-_/].*)?$/i, "")
    .replace(/-channel-low-price$/i, "")
    .trim() || id
}

function edition(id: string): RunningHubAiImageModel["edition"] {
  const value = id.toLowerCase()
  if (value.includes("deprecated") || value.includes("disabled") || value.includes("unavailable")) return "unknown"
  if (value.includes("stable") || value.includes("official") || value.includes("稳定")) return "stable"
  if (value.includes("economy") || value.includes("low-price") || value.includes("经济")) return "economy"
  if (value.includes("preview")) return "preview"
  return "unknown"
}

function canonicalModelId(model: string, endpoint: string): string {
  if (model === "gpt-image-2" && /image-to-image|image-edit|(?:^|[\\/-])edit(?:$|[\\/-])/i.test(endpoint)) {
    return "gpt-image-2-image-to-image-official-stable"
  }
  return model
}

function labelFor(key: string): string {
  const labels: Record<string, string> = {
    prompt: "提示词", imageUrls: "参考图", imageUrl: "参考图", aspectRatio: "比例",
    resolution: "分辨率", width: "宽度", height: "高度", n: "生成数量", count: "生成数量",
    imageNum: "生成数量", outputFormat: "输出格式", output_format: "输出格式",
    background: "背景", watermark: "水印", negative_prompt: "负面提示词",
  }
  return labels[key] || key
}

function scalarParameter(param: AigcScalarParam): RunningHubAiModelParameter {
  const type = param.type === "number" ? "number" : param.type === "bool" ? "boolean" : param.enum?.length ? "select" : "text"
  return {
    key: param.name,
    label: labelFor(param.name),
    type,
    required: !!param.required,
    defaultValue: param.default,
    options: param.enum?.map((value) => ({ value, label: value })),
  }
}

function mediaParameter(param: AigcMediaParam): RunningHubAiModelParameter {
  return {
    key: param.name,
    label: labelFor(param.name),
    type: "images",
    required: !!param.required,
  }
}

function normalize(info: AigcModelInfo): RunningHubAiImageModel | null {
  const rawId = String(info.model || "").trim()
  const id = canonicalModelId(rawId, String(info.endpoint || ""))
  if (id === "gpt-image-2-image-to-image-official-stable") return null
  const capability = `${info.endpoint || ""} ${id}`.toLowerCase().replace(/_/g, "-")
  const isImageToImage = /image-to-image|image-edit|(?:^|[\\/-])edit(?:$|[\\/-])/i.test(capability)
  if (!id || !isImageToImage || info.output_type !== "image") return null
  const ed = edition(id)
  if (ed === "unknown" && /deprecated|disabled|unavailable/i.test(id)) return null
  const media = info.media_params || []
  const image = media.find((item) => item.type === "image")
  if (!image) return null
  return {
    id,
    fullId: id,
    displayName: displayName(id),
    capability: "image-to-image",
    edition: ed,
    deprecated: false,
    maxImages: Math.max(1, image.max_num || (image.multiple ? 10 : 1)),
    imageField: image.name,
    parameters: [
      ...(info.primary_input?.name ? [{ key: info.primary_input.name, label: labelFor(info.primary_input.name), type: "text" as const, required: !!info.primary_input.required }] : []),
      ...(info.scalar_params || []).map(scalarParameter),
      ...media.map(mediaParameter),
    ],
    source: id === rawId ? info : { ...info, model: id },
  }
}

function readCache(): RunningHubAiImageModel[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { fetchedAt?: number; models?: RunningHubAiImageModel[] }
    return Array.isArray(parsed.models)
      ? parsed.models.filter((model) => model.id !== "gpt-image-2-image-to-image-official-stable")
      : []
  } catch {
    return []
  }
}

function writeCache(models: RunningHubAiImageModel[]) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), models })) } catch { /* ignore */ }
}

export function filterRunningHubAiImageModels(infos: AigcModelInfo[]): RunningHubAiImageModel[] {
  return infos.map(normalize).filter((item): item is RunningHubAiImageModel => !!item)
}

export async function loadRunningHubAiImageModels(force = false): Promise<{ models: RunningHubAiImageModel[]; fromCache: boolean; error?: string }> {
  const cached = readCache()
  if (!force && cached.length) {
    return { models: cached, fromCache: true }
  }
  try {
    const models = filterRunningHubAiImageModels(await listRunningHubAiModels())
    if (!models.length) throw new Error("RunningHub AI 暂无可用的 image-to-image 模型")
    writeCache(models)
    return { models, fromCache: false }
  } catch (error) {
    if (cached.length) return { models: cached, fromCache: true, error: String((error as Error)?.message || error) }
    return { models: [], fromCache: false, error: String((error as Error)?.message || error) }
  }
}

export function modelParameter(model: RunningHubAiImageModel | null, key: string) {
  return model?.parameters.find((param) => param.key === key)
}

export function modelSupports(model: RunningHubAiImageModel | null, key: string) {
  return !!modelParameter(model, key)
}
