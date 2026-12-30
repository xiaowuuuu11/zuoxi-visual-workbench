import {
  callAigcAndPoll,
  formatAigcFailureMessage,
  uploadAigcMedia,
  type AigcResult,
} from "@/lib/aigc"
import { ensureImageWithinApiLimits } from "@/lib/imageCompress"
import { resolveCreativeSlug, CREATIVE_MODEL_DEFS } from "@/config/creativeModels"
import { parseOutfitPerImageCount } from "@/config/outfitBatch"
import { buildFacePrompt, faceImageRoles, type FaceImageRole } from "@/config/facePromptTemplate"
import {
  buildPosePrompt,
  mergePoseCustomIntoPrompt,
  poseAvailableRefs,
  poseImageRoles,
  poseOptionsFromScalars,
  type PoseImageRole,
} from "@/config/posePromptTemplate"
import { buildModelSetPrompt, calcModelSetPlan, MODEL_SET_ANGLES, modelSetViewFor } from "@/config/modelSet"
import { applyModelSetRecognition, recognizeModelSetImages } from "@/lib/modelSetRecognize"
import {
  CREATIVE_AIGC_REGION,
  creativeAigcKeyByRegion,
  creativeAigcRegionFor,
  creativeKeyHintFor,
  creativeResolutionParams,
  isIntlOnlyCreativeSlug,
  isRunowChannelSlug,
  isExplicitCreativeAspectRatio,
  normalizeCreativeResolution,
  normalizeCreativeAspectRatio,
} from "@/config/creativeApi"
import { loadRhConfig } from "@/lib/rhStore"
import { isRunowModelSlug, refreshRunowStatus } from "@/lib/runowChannel"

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
  toolKey: "outfit-change" | "face-swap" | "model-set" | "retouch-inpaint" | "retouch-outpaint" | "pose-transfer"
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
        ? (scalars.msModel || "seedream5.0flash")
        : toolKey === "retouch-inpaint" || toolKey === "retouch-outpaint"
          ? (scalars.inpaintModel || scalars.outpaintModel || "seedream5.0flash")
          : toolKey === "pose-transfer"
            ? (scalars.poseModel || "seedream5.5")
            : (scalars.faceModel || "seedream5.5"),
  )
  const fallbackModelId = toolKey === "model-set" ? "seedream5.0flash" : "seedream5.5"
  const id = CREATIVE_MODEL_DEFS.some((d) => d.id === modelId) ? modelId : fallbackModelId
  const slug = resolveCreativeSlug(id, "image", CREATIVE_MODEL_DEFS)
  const resolutionRaw = toolKey === "face-swap"
    ? scalarText(scalars.faceResolution || "2k")
    : toolKey === "model-set"
      ? scalarText(scalars.msResolution || "2k")
      : toolKey === "retouch-inpaint" || toolKey === "retouch-outpaint"
        ? scalarText(
            toolKey === "retouch-outpaint"
              ? (scalars.outpaintResolution || "2k")
              : (scalars.inpaintResolution || "2k"),
          )
        : toolKey === "pose-transfer"
          ? scalarText(scalars.poseResolution || "2k")
          : scalarText(scalars.outfitResolution || "2k")
  // 1k / 1.5k / 2k / 4k 都要原样透传：官方价格表按输出像素分档，
  // 压成 2k 会让 v5-pro 的 1K 档永远选不到。
  const resolution = normalizeCreativeResolution(resolutionRaw)
  // 比例：智能(auto) = 不强制比例、跟随参考图 / 输入图；其余为显式比例。
  const aspectRatio = toolKey === "retouch-outpaint"
    ? normalizeCreativeAspectRatio(scalarText(scalars.outpaintRatio) || "auto")
    : normalizeCreativeAspectRatio(
        toolKey === "model-set"
          ? scalars.msRatio
          : toolKey === "retouch-inpaint"
            ? scalars.inpaintRatio
            : toolKey === "face-swap"
              ? scalars.faceAspectRatio
              : toolKey === "pose-transfer"
                ? (scalarText(scalars.poseAspectRatio) || "auto")
                : scalars.outfitAspectRatio,
      )

  const jobs: CreativeAigcJob[] = []
  if (toolKey === "model-set") {
    // 图片顺序即 @图N（对齐格调 imageSetBanana：referenceImages → garmentImages → modelImages）：
    // 套图参考(@图1) → 服装(@图2) → 模特(@图3)。
    // 格调大师的套图参考是必填单张：姿势、道具、光影、取景、构图全部以它为准，
    // 因此它必须排第一作为编辑底图；服装只提供款式，模特只提供身份。
    // 同一档张数 = 同一角度的相似款，不做「原地转身」的视角递进。
    const garmentsItems = (multiSlots.garmentImages || []).filter((i) => i?.file || i?.previewUrl)
    if (!garmentsItems.length) throw new Error("请先上传服装图")
    const setRef = await fileOf(slots.setRefImage, "setRef.png")
    if (!setRef) throw new Error("请上传套图参考图（单张）")
    const model = await fileOf(slots.modelImage, "model.png")
    if (!model) throw new Error("请先上传模特图")
    // 服装分类 + 模特分类：不再让用户手选，改为自动识别模特图 + 第一张服装图
    // （识别失败 / 超时返回 null，按默认童装继续出图；同一组图有缓存，与页面预识别共享请求）
    const firstGarment = garmentsItems.length ? await fileOf(garmentsItems[0], "garment.png") : null
    const recognition = await recognizeModelSetImages({ model, garment: firstGarment || setRef })
    const effectiveScalars = applyModelSetRecognition(scalars, recognition)
    const plan = calcModelSetPlan(garmentsItems.length, effectiveScalars)
    if (!plan.perGarment) throw new Error("请至少给一个角度设置张数")
    for (const item of garmentsItems) {
      const garment = await fileOf(item, "garment.png")
      if (!garment) continue
      const files = [setRef, garment, model]
      for (const angle of MODEL_SET_ANGLES) {
        const n = plan.counts[angle.key]
        for (let i = 0; i < n; i++) {
          const view = modelSetViewFor(angle.key, i, effectiveScalars)
          jobs.push({
            files,
            prompt: buildModelSetPrompt(effectiveScalars, view),
          })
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
  } else if (toolKey === "retouch-outpaint") {
    // 图片扩图：@图1 是待扩展的原图。提示词内置，不暴露输入框；
    // 按用户选的比例向外补全画面，原图区域的人物/商品与细节保持不被改写。
    const source = await fileOf(slots.outpaintImage, "outpaint.png")
    if (!source) throw new Error("请先上传要扩展的图片")
    const ratioRaw = scalarText(scalars.outpaintRatio) || "auto"
    const ratio = normalizeCreativeAspectRatio(ratioRaw)
    const autoRatio = ratio === "auto"
    const text = autoRatio
      ? `图片扩图：以@图1 为画面中心，根据画面内容智能向外自然延展、补全四周缺失的背景与场景，输出画幅比例由画面内容自动决定。@图1 中原有的人物/商品主体、五官、发型、服装、姿势、道具、颜色、纹理与清晰度全部原样保留，不得重画、不得裁切、不得变形。新增的扩展区域要与原图的光线方向、色调、透视、景深和风格自然衔接，过渡处无拼接痕迹、无水印、无文字。输出完整单张成品图。`
      : `图片扩图：以@图1 为画面中心，严格按照 ${ratio} 的画幅比例向外自然延展画面、补全四周缺失的背景与场景。@图1 中原有的人物/商品主体、五官、发型、服装、姿势、道具、颜色、纹理与清晰度全部原样保留，不得重画、不得裁切、不得变形。新增的扩展区域要与原图的光线方向、色调、透视、景深和风格自然衔接，过渡处无拼接痕迹、无水印、无文字。输出 ${ratio} 比例的完整单张成品图。`
    const count = Math.max(1, Math.min(4, Number(scalars.outpaintCount) || 1))
    for (let i = 0; i < count; i++) jobs.push({ files: [source], prompt: text })
  } else if (toolKey === "outfit-change") {
    const refs = (multiSlots.personImages || []).filter((i) => i?.file || i?.previewUrl)
    if (!refs.length) throw new Error("请先上传参考图")
    // 顺序即提示词里的 @图N：参考图(图1) → 服装图(图2..) → 细节图(..) → 模特图(最后)。
    // 格调式分组：服装主图和局部细节分开上传，但进入 imageUrls 时按主图在前、细节在后合并。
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
    for (const it of multiSlots.garmentDetailImages || []) {
      pushGarment(await fileOf(it, "garmentDetail.png"))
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
  } else if (toolKey === "pose-transfer") {
    // 姿势迁移：每张姿势参考图生成 1 张成片；
    // 图片顺序 = 姿势参考图(@图1) → 人物图(@图2) → 模特形象图(@图3，可选)
    const poseItems = (multiSlots.poseImages || []).filter((i) => i?.file || i?.previewUrl)
    if (!poseItems.length && (slots.poseImage?.file || slots.poseImage?.previewUrl)) {
      poseItems.push(slots.poseImage!)
    }
    if (!poseItems.length) throw new Error("请先上传姿势参考图")
    const person = await fileOf(slots.personImage, "personImage.png")
    if (!person) throw new Error("请先上传人物图")
    const model = await fileOf(slots.modelImage, "modelImage.png")
    const state = { hasPose: true, hasPerson: true, hasModel: Boolean(model) }
    const roles = poseImageRoles(state)
    const poseOptions = poseOptionsFromScalars(scalars)
    // 界面提示词优先；为空时按当前上传状态生成。
    // 再兜底一次自定义要求：即使用户改完自定义要求没点「提示词更新」，也强制并入请求。
    const text = mergePoseCustomIntoPrompt(
      scalarText(prompt) || buildPosePrompt(state, poseOptions),
      poseOptions,
      poseAvailableRefs(state),
    )
    for (const item of poseItems) {
      const poseFile = await fileOf(item, "pose.png")
      if (!poseFile) continue
      const byRole: Record<PoseImageRole, File | null> = { pose: poseFile, person, model }
      const files = roles.map((role) => byRole[role]).filter((f): f is File => !!f)
      jobs.push({ files, prompt: text })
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
  pose: "姿势参考图",
  poseImage: "姿势参考图",
  poseImages: "姿势参考图",
  backgroundImage: "背景图",
  reference: "参考图",
  original: "原图",
}

function slotLabelOf(name: string): string {
  const base = (name || "").replace(/\.[a-zA-Z0-9]+$/, "")
  return SLOT_LABELS[base] || "参考图"
}

/**
 * 云端创作工具（换衣 / 换脸 / 套图 / 修图）的站点与 Key：
 * - Seedream 三个继续走 CN 站标准模型 API；
 * - 全能图片 V3 / V2.1 / 2.0 低价版优先走 CN 站 runow 网页通道（后端配了
 *   RH_RUNOW_TOKEN 时自动接管 submit/poll，参考图仍需上传到 CN 站拿到可公网访问的 URL）；
 * - 没配 runow 令牌时，V3 退回全球站 API，V2.1 / 2.0 低价版退回 CN 站标准接口。
 */
export async function creativeRunAuth(slug: string): Promise<{ region: "cn" | "intl"; apiKey: string }> {
  let region: "cn" | "intl" = CREATIVE_AIGC_REGION
  if (isIntlOnlyCreativeSlug(slug)) {
    const runowReady = isRunowModelSlug(slug) ? await refreshRunowStatus() : false
    region = runowReady ? "cn" : creativeAigcRegionFor(slug)
  }
  return { region, apiKey: creativeAigcKeyByRegion(region, loadRhConfig()) }
}

/** 去重上传所有槽位图片，返回 File → 可访问 URL */
export async function uploadCreativeAigcFiles(
  jobs: CreativeAigcJob[],
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
  opts?: { slug?: string },
): Promise<Map<File, string>> {
  const slug = String(opts?.slug || "")
  const auth = await creativeRunAuth(slug)
  if (!auth.apiKey.trim()) {
    throw new Error(creativeKeyHintFor(auth.region === "cn" ? "seedream-v5.5-image-to-image" : slug))
  }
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
      region: auth.region,
      apiKey: auth.apiKey,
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
  /** 前端本地历史条目 id；后端把它当 task_id，刷新后可按同一 id 续查 */
  clientTaskId?: string
}): Promise<string[]> {
  const auth = await creativeRunAuth(opts.slug)
  const explicitRatio = isExplicitCreativeAspectRatio(opts.aspectRatio)
  const ratioText = explicitRatio ? normalizeCreativeAspectRatio(opts.aspectRatio) : ""
  const body: Record<string, unknown> = {
    page: opts.page,
    prompt: opts.prompt,
    imageUrls: opts.imageUrls,
    ...(opts.clientTaskId ? { clientTaskId: opts.clientTaskId } : {}),
    // 显式比例：1K/2K 也按比例走 width/height（resolution:"empty"），
    // 4K 在像素上限内按比例取最大尺寸；智能(auto) 沿用分辨率预设、跟随输入图。
    ...creativeResolutionParams(opts.resolution, ratioText || "3:4", opts.slug, explicitRatio),
  }
  // runow 通道的全能图片：传 aspectRatio 才固定比例；不传（智能）跟随参考图
  // （模型目录里 aspectRatio required=false、defaultValue=""，不传即跟随参考图）。
  if (isRunowChannelSlug(opts.slug) && explicitRatio) {
    body.aspectRatio = ratioText
  }
  const res: AigcResult = await callAigcAndPoll(opts.slug, body, {
    signal: opts.signal,
    apiKey: auth.apiKey || opts.apiKey,
    region: auth.region,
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
