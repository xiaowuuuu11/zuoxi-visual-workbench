import {
  callAigcAndPoll,
  formatAigcFailureMessage,
  uploadAigcMedia,
  type AigcResult,
} from "@/lib/aigc"
import { ensureImageWithinApiLimits } from "@/lib/imageCompress"
import { resolveCreativeSlug, SEEDREAM_MODEL_DEFS } from "@/config/creativeModels"
import { parseOutfitPerImageCount } from "@/config/outfitBatch"
import { buildFacePrompt, faceImageRoles, type FaceImageRole } from "@/config/facePromptTemplate"
import { buildModelSetPrompt, calcModelSetPlan, MODEL_SET_ANGLES, modelSetViewFor } from "@/config/modelSet"
import { CREATIVE_AIGC_REGION, creativeAigcKey, creativeResolutionParams, normalizeCreativeResolution } from "@/config/creativeApi"

/**
 * 换衣 / 换脸的云端 AIGC 生成链路。
 *
 * 复用项目里已经写好的 RunningHub AIGC 接口（/api/aigc/submit + poll），
 * 把左侧槽位的图片按顺序放进 imageUrls —— 正好对应提示词里的 @图1 / @图2 / @图3，
 * 再按所选 seedream 模型提交。这样模型下拉不再只是 UI，而是真正决定请求里的 model。
 */

type SlotLike = { file?: File | null; previewUrl?: string | null; serverUrl?: string | null } | undefined
type ItemLike = { file?: File | null; previewUrl?: string | null; serverUrl?: string | null; status?: string }

export type CreativeAigcRequest = {
  toolKey: "outfit-change" | "face-swap" | "model-set" | "retouch-inpaint"
  slots: Record<string, SlotLike>
  multiSlots: Record<string, ItemLike[] | undefined>
  scalars: Record<string, string | boolean | number | undefined | null>
  prompt: string
}

export type CreativeAigcJob = {
  /** 顺序即 @图N 的顺序 */
  files: File[]
  prompt: string
}

export type CreativeAigcPlan = {
  modelId: string
  slug: string
  resolution: string
  aspectRatio: string
  jobs: CreativeAigcJob[]
}

function scalarText(v: unknown): string {
  return String(v ?? "").trim()
}

async function fileOf(item: ItemLike | SlotLike, fallbackName: string): Promise<File | null> {
  if (!item) return null
  if (item.file) return item.file
  const url = item.previewUrl || null
  if (!url) return null
  try {
    const blob = await (await fetch(url)).blob()
    return new File([blob], fallbackName, { type: blob.type || "image/png" })
  } catch {
    return null
  }
}

/** 把左侧槽位整理成 N 个「一次 AIGC 调用 = 一张成片」的任务 */
export async function buildCreativeAigcPlan(req: CreativeAigcRequest): Promise<CreativeAigcPlan> {
  const { toolKey, slots, multiSlots, scalars, prompt } = req
  const modelId = scalarText(
    toolKey === "outfit-change"
      ? (scalars.outfitModel || "seedream5.5")
      : toolKey === "model-set"
        ? (scalars.msModel || "seedream5.5")
        : toolKey === "retouch-inpaint"
          ? (scalars.inpaintModel || "seedream5.0flash")
          : (scalars.faceModel || "seedream5.5"),
  )
  const id = SEEDREAM_MODEL_DEFS.some((d) => d.id === modelId) ? modelId : "seedream5.5"
  const slug = resolveCreativeSlug(id, "image", SEEDREAM_MODEL_DEFS)
  const resolutionRaw = toolKey === "face-swap"
    ? scalarText(scalars.faceResolution || "2k")
    : toolKey === "model-set"
      ? scalarText(scalars.msResolution || "2k")
      : toolKey === "retouch-inpaint"
        ? scalarText(scalars.inpaintResolution || "2k")
        : scalarText(scalars.outfitResolution || "2k")
  // 1k / 1.5k / 2k / 4k 都要原样透传：官方价格表按输出像素分档，
  // 压成 2k 会让 v5-pro 的 1K 档永远选不到。
  const resolution = normalizeCreativeResolution(resolutionRaw)
  const aspectRatio = scalarText(
    toolKey === "model-set"
      ? (scalars.msRatio || "3:4")
      : toolKey === "retouch-inpaint"
        ? (scalars.inpaintRatio || "1:1")
        : (scalars.outfitAspectRatio || "3:4"),
  ) || "3:4"

  const jobs: CreativeAigcJob[] = []
  if (toolKey === "model-set") {
    // 图片顺序即 @图N：套图参考(@图1) → 模特(@图2) → 服装(@图3)。
    // 格调大师的套图参考是必填单张：姿势、道具、光影、取景、构图全部以它为准，
    // 因此它必须排第一作为编辑底图；模特只提供身份，服装只提供款式。
    // 同一档张数 = 同一角度的相似款，不做「原地转身」的视角递进。
    const garmentsItems = (multiSlots.garmentImages || []).filter((i) => i?.file || i?.previewUrl)
    if (!garmentsItems.length) throw new Error("请先上传服装图")
    const setRef = await fileOf(slots.setRefImage, "setRef.png")
    if (!setRef) throw new Error("请上传套图参考图（单张）")
    const model = await fileOf(slots.modelImage, "model.png")
    if (!model) throw new Error("请先上传模特图")
    const plan = calcModelSetPlan(garmentsItems.length, scalars)
    if (!plan.perGarment) throw new Error("请至少给一个角度设置张数")
    for (const item of garmentsItems) {
      const garment = await fileOf(item, "garment.png")
      if (!garment) continue
      const files = [setRef, model, garment]
      for (const angle of MODEL_SET_ANGLES) {
        const n = plan.counts[angle.key]
        for (let i = 0; i < n; i++) {
          const view = modelSetViewFor(angle.key, i)
          jobs.push({ files, prompt: buildModelSetPrompt(scalars, view) })
        }
      }
    }
  } else if (toolKey === "retouch-inpaint") {
    // 局部重绘：@图1 是要改的原图，提示词描述只改哪里、其余保持不变。
    // 单图 × 张数，每次调用出一张。
    const source = await fileOf(slots.inpaintImage, "inpaint.png")
    if (!source) throw new Error("请先上传要重绘的图片")
    const raw = scalarText(prompt)
    if (!raw) throw new Error("请输入要重绘的内容")
    const text = `局部重绘：以@图1 为底图，只在指定区域做如下修改——${raw}。除指定修改的地方外，人物的身份与五官、发型、服装、姿势、道具、背景、取景、光线与整体画质全部保持与@图1 一致，不要重画整张图。输出单张成品图，边缘衔接自然无抠图痕迹。`
    const count = Math.max(1, Math.min(4, Number(scalars.inpaintCount) || 1))
    for (let i = 0; i < count; i++) jobs.push({ files: [source], prompt: text })
  } else if (toolKey === "outfit-change") {
    const refs = (multiSlots.personImages || []).filter((i) => i?.file || i?.previewUrl)
    if (!refs.length) throw new Error("请先上传参考图")
    // 顺序即提示词里的 @图N：参考图(图1) → 服装多图(图2..图N) → 模特图(最后一个编号)。
    // 服装支持多张（上衣 / 下装 / 细节 / 配饰 / 鞋子），全部按上传顺序进 imageUrls。
    const garments: File[] = []
    const seenGarment = new Set<string>()
    const pushGarment = (f: File | null) => {
      if (!f) return
      const sig = `${f.name}:${f.size}:${f.lastModified}`
      if (seenGarment.has(sig)) return
      seenGarment.add(sig)
      garments.push(f)
    }
    // 新多图列表优先；旧数据（单槽位）兜底，保证历史任务回填仍可再生成
    for (const it of multiSlots.garmentImages || []) {
      pushGarment(await fileOf(it, "garment.png"))
    }
    if (!garments.length) {
      for (const key of ["topImage", "detailImage", "bottomImage", "topDetailImage", "bottomDetailImage"]) {
        pushGarment(await fileOf(slots[key], `${key}.png`))
      }
    }
    const model = await fileOf(slots.modelImage, "modelImage.png")
    const perImage = parseOutfitPerImageCount(scalars.outfitCount)
    const text = scalarText(prompt) || "保持参考图中人物的姿势、背景与光照，将服装自然替换到人物身上，细节清晰真实。"
    for (const ref of refs) {
      const main = await fileOf(ref, "reference.png")
      if (!main) continue
      const files = [main, ...garments, model].filter((f): f is File => !!f)
      for (let i = 0; i < perImage; i++) jobs.push({ files, prompt: text })
    }
  } else {
    const refs = (multiSlots.poseBgImages || []).filter((i) => i?.file || i?.previewUrl)
    if (!refs.length) throw new Error("请先上传原图")
    const person = await fileOf(slots.personImage, "personImage.png")
    const background = await fileOf(slots.backgroundImage, "backgroundImage.png")
    // 只换脸 / 只换背景 / 都换：只要有原图 + 模特或背景其一即可生成
    if (!person && !background) throw new Error("请上传模特图或背景参考图")
    const state = { hasReference: true, hasModel: Boolean(person), hasBackground: Boolean(background) }
    // 图片顺序必须与提示词里的 @图N 完全一致：背景参考图 → 原图 → 模特图
    const roles = faceImageRoles(state)
    // 界面上自动生成 / 用户手输的提示词优先；为空时才按当前上传状态兜底生成
    const text = scalarText(prompt) || buildFacePrompt(state)
    for (const ref of refs) {
      const main = await fileOf(ref, "original.png")
      if (!main) continue
      const byRole: Record<FaceImageRole, File | null> = {
        background,
        original: main,
        model: person,
      }
      const files = roles.map((role) => byRole[role]).filter((f): f is File => !!f)
      jobs.push({ files, prompt: text })
    }
  }
  if (!jobs.length) throw new Error("没有可用于生成的图片")
  return { modelId: id, slug, resolution, aspectRatio, jobs }
}

/** 槽位文件名 → 用户看得懂的槽位名，报错时要指出是哪一张图坏了 */
const SLOT_LABELS: Record<string, string> = {
  model: "模特图",
  modelImage: "模特图",
  personImage: "模特图",
  garment: "服装图",
  setRef: "套图参考图",
  poseRef: "姿态参考图",
  backgroundImage: "背景图",
  reference: "参考图",
  original: "原图",
}

function slotLabelOf(name: string): string {
  const base = (name || "").replace(/\.[a-zA-Z0-9]+$/, "")
  return SLOT_LABELS[base] || "参考图"
}

/** 去重上传所有槽位图片，返回 File → 可访问 URL */
export async function uploadCreativeAigcFiles(
  jobs: CreativeAigcJob[],
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<Map<File, string>> {
  const unique: File[] = []
  for (const job of jobs) {
    for (const file of job.files) {
      if (!unique.includes(file)) unique.push(file)
    }
  }
  const urls = new Map<File, string>()
  for (let i = 0; i < unique.length; i++) {
    if (signal.aborted) throw new DOMException("aborted", "AbortError")
    const file = unique[i]
    const label = slotLabelOf(file.name)
    // 这一步是浏览器内解码 + 压缩：失败通常意味着这张图本身浏览器都读不出来
    // （远程链接过期、webp/avif 异常、下载回来的是 HTML 错误页），必须点名是哪张。
    let prepared: File
    try {
      prepared = await ensureImageWithinApiLimits(file, { nameHint: file.name || `creative-${i + 1}.png` })
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      throw new Error(`图片读取失败：${label}（${file.name || "未命名"}）${
        raw && raw !== "图片读取失败" ? `，${raw}` : "，浏览器无法解码这张图，请重新上传 JPG/PNG"
      }`)
    }
    const res = await uploadAigcMedia(prepared, "image", {
      region: CREATIVE_AIGC_REGION,
      apiKey: creativeAigcKey(),
    })
    const url = String(res?.downloadUrl || "").trim()
    if (!url) throw new Error(`参考图上传失败：${label} 没有拿到下载地址，请重新上传后再试`)
    urls.set(file, url)
    onProgress?.(i + 1, unique.length)
  }
  return urls
}

/** 一次模型调用，返回成片 URL 列表（去重、优先 http 链接） */
export async function runCreativeAigcJob(opts: {
  slug: string
  prompt: string
  imageUrls: string[]
  resolution: string
  aspectRatio: string
  page: string
  apiKey: string
  signal: AbortSignal
}): Promise<string[]> {
  const body: Record<string, unknown> = {
    page: opts.page,
    prompt: opts.prompt,
    imageUrls: opts.imageUrls,
    // 4K 转成像素上限内按比例的 width/height + resolution:"empty"（后端跳过该字段），
    // 否则后端把 4k 回退成默认 2k：既少扣钱也只出 2K 图。
    ...creativeResolutionParams(opts.resolution, opts.aspectRatio, opts.slug),
  }
  const res: AigcResult = await callAigcAndPoll(opts.slug, body, {
    signal: opts.signal,
    apiKey: opts.apiKey,
    region: CREATIVE_AIGC_REGION,
  })
  if (res.status !== "success") {
    throw new Error(formatAigcFailureMessage(res))
  }
  const raw = [res.url, ...(res.outputs || []).map((o) => o.url)]
    .filter((u): u is string => typeof u === "string" && !!u)
  const uniq = Array.from(new Set(raw))
  const remote = uniq.filter((u) => /^https?:\/\//i.test(u))
  const list = remote.length ? remote : uniq
  if (!list.length) throw new Error("模型未返回图片，请重试")
  return list.slice(0, 1)
}
