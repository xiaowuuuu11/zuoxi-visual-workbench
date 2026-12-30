import { getAiWalletKey, getCnSharedApiKey, loadRhConfig, type RhConfig } from "@/lib/rhStore"
import { isRunowOnlyCreativeSlug as runowIsRunowOnlySlug, runowModelSpec } from "@/lib/runowChannel"

/**
 * 「自由换衣 / 换脸换背景 / 自由创作」三个板块调用 RunningHub 标准模型 API 的站点。
 *
 * CN 站文档：https://www.runninghub.cn/runninghub-api-doc-cn/doc-8287334
 *   POST https://www.runninghub.cn/openapi/v2/{endpoint}
 *   Authorization: Bearer <企业级-共享 API Key>
 *   POST https://www.runninghub.cn/openapi/v2/query  (查任务)
 * 关键点：**模型 API 仅支持企业级-共享 API Key**，消费级-会员 / RH 币 Key 不能调用。
 * 密钥页面：https://www.runninghub.cn/call-api/bill-task?tab=keys&type=shared
 *
 * PocketBase 的 aigc.pb.js 已经按 X-Rh-Region 决定上游主机（cn → runninghub.cn，
 * intl → runninghub.ai），所以这里只负责把 region 和对应站点的 Key 统一传给前端 lib。
 * 要切回国际站只需改下面这一行为 "intl"，并把 international 钱包 Key 填好。
 */
export const CREATIVE_AIGC_REGION: "cn" | "intl" = "cn"

export const CREATIVE_AIGC_KEY_URL =
  "https://www.runninghub.cn/call-api/bill-task?tab=keys&type=shared"

export const CREATIVE_AIGC_KEY_LABEL =
  CREATIVE_AIGC_REGION === "cn" ? "国内站企业级-共享 API Key" : "国际站 AI 钱包 Key"

/** 本地开发时由 Vite 从 .env.local 注入；线上环境该变量不存在 */
function localDevSharedKey(): string {
  try {
    const env = import.meta.env as Record<string, unknown>
    return String(env.VITE_LOCAL_RH_SHARED_KEY || "").trim()
  } catch {
    return ""
  }
}

/** 本次生成使用的 Bearer Key（按站点取，绝不混用国内/国际 Key） */
export function creativeAigcKey(cfg: RhConfig = loadRhConfig()): string {
  if (CREATIVE_AIGC_REGION === "intl") return getAiWalletKey(cfg)
  // 优先设置页专用字段，其次本地 .env.local 注入值；绝不回退到消费级钱包 Key
  return getCnSharedApiKey(cfg) || localDevSharedKey()
}

/** 本地开发时由 Vite 从 .env.local 注入；线上环境该变量不存在 */
function localDevIntlKey(): string {
  try {
    const env = import.meta.env as Record<string, unknown>
    return String(env.VITE_LOCAL_RH_INTL_KEY || "").trim()
  } catch {
    return ""
  }
}

/**
 * 全能图片V3（Google Nano Banana 3）只在全球站开票，CN 节点提交会被
 * 40310「因合规要求，该模型在当前 CN 节点已下线」直接拦掉。
 * 所以“站点”必须按模型走，而不是全局常量：seedream 三个仍旧 cn。
 */
const INTL_ONLY_SLUG_RE = /nano-banana-3/i

export function isIntlOnlyCreativeSlug(slug: string): boolean {
  return INTL_ONLY_SLUG_RE.test(String(slug || ""))
}

/** 只能走 CN 站 runow 网页通道的模型（V3：标准 API 已下线） */
export function isRunowOnlyCreativeSlug(slug: string): boolean {
  return runowIsRunowOnlySlug(slug)
}

/** 已接入 runow 网页通道的模型（V3 / V2.1 / 2.0 低价版） */
export function isRunowChannelSlug(slug: string): boolean {
  return !!runowModelSpec(slug)
}

/** 某模型该走哪个站点：全球站独有模型 → intl，其余沿用全局常量 */
export function creativeAigcRegionFor(slug: string): "cn" | "intl" {
  return isIntlOnlyCreativeSlug(slug) ? "intl" : CREATIVE_AIGC_REGION
}

/**
 * 按模型取 Key：全球站模型只认「国际站 AI 钱包 Key」（设置页 intlWalletKey）
 * 或本地 .env.local 注入值，**绝不回退到国内站 Key** —— 两站 Key 不通用，
 * 混用只会拿到 40310 / 401。
 */
export function creativeAigcKeyFor(slug: string, cfg: RhConfig = loadRhConfig()): string {
  return creativeAigcKeyByRegion(creativeAigcRegionFor(slug), cfg)
}

/** 显式按站点取 Key（参考图上传要跟模型同站，不能靠 slug 猜） */
export function creativeAigcKeyByRegion(region: "cn" | "intl", cfg: RhConfig = loadRhConfig()): string {
  if (region === "intl") return getAiWalletKey(cfg) || localDevIntlKey()
  return creativeAigcKey(cfg)
}

/** 模型接口枚举：1K / 2K / 4K / 8K（上游大写，界面用小写档位） */
export function nanoBanana3Resolution(value: string): "1K" | "2K" | "4K" | "8K" {
  const r = String(value || "").trim().toLowerCase()
  if (r === "1k") return "1K"
  if (r === "4k") return "4K"
  if (r === "8k") return "8K"
  return "2K"
}

/** 界面上合法的分辨率档位（换衣 / 换脸 / 自由创作共用）。
 *  其它值一律归到 2k，避免把无效值原样传给后端后被静默回退。
 */
export type CreativeResolution = "1k" | "1.5k" | "2k" | "4k" | "8k"

export function normalizeCreativeResolution(value: string): CreativeResolution {
  const r = String(value || "").trim().toLowerCase()
  if (r === "1k" || r === "1.5k" || r === "4k" || r === "8k") return r
  return "2k"
}

export const CREATIVE_RESOLUTION_LABELS: Record<CreativeResolution, string> = {
  "1k": "标准 1K",
  "1.5k": "1.5K",
  "2k": "智能 2K",
  "4k": "超清 4K",
  "8k": "超清 8K",
}

/**
 * 全局图片比例（各创作工具共用，对齐格调大师的选择面板）：
 *   auto = 智能，不强制比例、跟随参考图 / 输入图；
 *   其余为显式比例，Seedream 走 width/height，全能图片V3 走 aspectRatio。
 */
export const CREATIVE_ASPECT_RATIO_OPTIONS = [
  "auto",
  "3:4",
  "1:1",
  "9:16",
  "16:9",
  "4:3",
  "3:2",
  "2:3",
  "5:4",
  "4:5",
  "21:9",
] as const

export function normalizeCreativeAspectRatio(value: unknown): string {
  const v = String(value ?? "").trim()
  if (!v || v === "auto" || v === "智能") return "auto"
  return /^\d+:\d+$/.test(v) ? v : "auto"
}

export function creativeAspectRatioLabel(value: unknown): string {
  const r = normalizeCreativeAspectRatio(value)
  return r === "auto" ? "智能" : r
}

/** 显式比例（非智能）。智能时不传比例参数，让模型跟随输入图 / 参考图。 */
export function isExplicitCreativeAspectRatio(value: unknown): boolean {
  return normalizeCreativeAspectRatio(value) !== "auto"
}

/**
 * 各模型在官方模型目录 / 计费页里真正支持的分辨率档位：
 *   seedream-v5-flash：仅 1K / 1.5K / 2K，三档同价 ¥0.11，参考图不另收费；
 *                      官方明确「不支持 4K」，已停服的是 v5-lite 不是 v5-flash。
 *   seedream-v5.5 / v5-pro：界面提供 1K / 2K / 4K（4K 走 width/height）。
 */
export function creativeResolutionOptions(slug: string): CreativeResolution[] {
  // 全能图片V3：1K/2K/4K/8K 同价（8K 是上游超分档，实测不额外加钱）
  if (isIntlOnlyCreativeSlug(slug)) return ["1k", "2k", "4k", "8k"]
  return /seedream-v5-flash/.test(String(slug || ""))
    ? ["1k", "1.5k", "2k"]
    : ["1k", "2k", "4k"]
}

/**
 * 把界面的分辨率档位转成 RunningHub 请求参数（三个创作板块共用）。
 *
 * Seedream 的 resolution 字段并不接受 "4k"（后端 allowlist 里 v5.5 / v5-pro
 * 都只列 1k/1.5k/2k）。传 4k 会被后端按默认值静默回退成 2k —— 既同价，
 * 实际生成的也是 2K 图。4K 必须改用 width/height 传，且 resolution 设为
 * "empty"（后端 payload 构造遇到 empty 会跳过该字段，否则默认值会覆盖宽高）。
 *
 * 官方计费页（/third-party-fees）按输出图像素分档，不是按 resolution 名：
 *   seedream-v5-pro-图生图：≤236万像素 ¥0.27/张，>236万像素 ¥0.54/张；
 *                          输入图 ¥0.018/张（首张免费）。
 *   seedream-v5.5-图生图：1.5K ¥0.13、2K ¥0.23、4K UHD ¥0.52；
 *                        输入图 ¥0.05/张。
 * 所以 v5-pro 的 2K 与 4K 同为 ¥0.54 是因为两者都 >236万像素、落在同一档，
 * 不是"上游没有 4K 档"；1K（≤236万像素）才是 ¥0.27。
 *
 * 上游对宽高乘积有硬限制：921600 ≤ w*h ≤ 8294400（约 2880×2880）。
 * 所以 4K 取该上限内、按所选比例算出的最大尺寸，例如 3:4 → 2493×3325。
 * 实测：seedream-v5.5 2K ¥0.28、4K ¥0.57；超上限会被上游拒绝。
 */
const CREATIVE_MAX_PIXELS = 8294400

/**
 * 各档位的目标像素量。RunningHub 按输出像素分档计价，用 width/height 显式传比例时
 * 必须落在对应 resolution 预设的同一价格区间：
 *   1k / 1.5k → ¥0.18，2k → ¥0.28，4k → ¥0.57（均为含 1 张参考图实测价）。
 */
const CREATIVE_TIER_PIXELS: Record<string, number> = {
  "1k": 1024 * 1024,
  "1.5k": 1152 * 1536,
  "2k": 2048 * 2048,
  "4k": CREATIVE_MAX_PIXELS,
}

/** 在给定像素预算内按 W:H 算出宽高，非法比例回退方形；乘积不越上游上限。 */
function creativeAspectSize(
  aspectRatio: string | undefined,
  pixels: number,
): { width: number; height: number } {
  const parts = String(aspectRatio || "").split(":").map((n) => Number(n))
  const w = parts[0]
  const h = parts[1]
  const valid = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0
  if (!valid) return { width: 2880, height: 2880 }
  let width: number
  let height: number
  if (w >= h) {
    width = Math.floor(Math.sqrt((pixels * w) / h))
    height = Math.floor((width * h) / w)
  } else {
    height = Math.floor(Math.sqrt((pixels * h) / w))
    width = Math.floor((height * w) / h)
  }
  // 浮点取整可能让乘积略超预算，回退一个像素保证不越界。
  if (width * height > pixels) height -= 1
  return { width, height }
}

/**
 * 全能图片 G-2.6-高质量（runow Sunburst）没有 resolution / aspectRatio 字段，
 * 尺寸只走 size：auto（跟随参考图）或 "宽x高"（16 的倍数，比值 1:3~3:1，
 * 单边 ≤3840，总像素 655360~8294400）。这里把界面档位+比例换算成合法 size。
 */
export function gptImage26Size(
  resolution: string,
  aspectRatio?: string,
  forceAspectRatio = false,
): string {
  if (!forceAspectRatio) return "auto"
  const r = String(resolution || "2k").trim().toLowerCase()
  const pixels = r === "1k" ? 1024 * 1024 : r === "4k" ? CREATIVE_MAX_PIXELS : 2048 * 2048
  const raw = creativeAspectSize(aspectRatio, pixels)
  const round16 = (n: number) => Math.max(16, Math.min(3840, Math.floor(n / 16) * 16))
  let width = round16(raw.width)
  let height = round16(raw.height)
  while (width * height > CREATIVE_MAX_PIXELS) height -= 16
  if (width * height < 655360) return "1024x1024"
  return `${width}x${height}`
}

export function creativeResolutionParams(
  resolution: string,
  aspectRatio?: string,
  slug?: string,
  forceAspectRatio = false,
): Record<string, string | number> {
  // runow 网页通道：V3 是大写 1K/2K/4K/8K；V2.1 / 2.0 低价版是小写 1k/2k/4k；
  // G-2.6 高质量没有 resolution 字段，尺寸与比例一并合成 size（auto 或 WxH）。
  const spec = runowModelSpec(String(slug || ""))
  if (spec) {
    if (spec.style === "gptImage26") {
      return { size: gptImage26Size(resolution, aspectRatio, forceAspectRatio) }
    }
    if (spec.style === "nanoV3") return { resolution: nanoBanana3Resolution(resolution) }
    const r = String(resolution || "2k").trim().toLowerCase()
    return { resolution: r === "1k" || r === "4k" ? r : "2k" }
  }
  let r = String(resolution || "2k").trim().toLowerCase()
  // v5-flash 官方只支持 1K/1.5K/2K；历史快照残留的 4k 归位到 2k，
  // 避免把 empty + width/height 传给一个不接受 4K 的模型。
  if (r === "4k" && /seedream-v5-flash/.test(String(slug || ""))) r = "2k"

  // 自由创作等需要严格按所选比例出图的场景走 forceAspectRatio：
  // 上游规定「传了 resolution 时不用宽高」，resolution 会覆盖 width/height，
  // 于是 3:4 + 横图会出横图。改成 resolution:"empty" + 按比例的宽高才真正生效。
  // 换脸 / 换装沿用原行为（resolution 预设），保持跟随原图比例，不受影响。
  if (forceAspectRatio && /image-to-image/i.test(String(slug || ""))) {
    const { width, height } = creativeAspectSize(
      aspectRatio,
      CREATIVE_TIER_PIXELS[r] || CREATIVE_TIER_PIXELS["2k"],
    )
    return { resolution: "empty", width, height }
  }

  if (r !== "4k") return { resolution: r === "1k" || r === "1.5k" ? r : "2k" }

  // 4K：在像素上限内按所选比例取最大尺寸；比例非法时用方形 2880×2880。
  return { resolution: "empty", ...creativeAspectSize(aspectRatio, CREATIVE_MAX_PIXELS) }
}

/** 缺 Key 时的引导文案（生成前置校验与错误条共用） */
export const CREATIVE_AIGC_KEY_HINT =
  CREATIVE_AIGC_REGION === "cn"
    ? `缺少${CREATIVE_AIGC_KEY_LABEL}，请到「API 设置 → RunningHub → 国内站密钥」填写（模型 API 仅支持企业级-共享 Key，可在密钥页面创建）`
    : `缺少${CREATIVE_AIGC_KEY_LABEL}，请到「API 设置 → RunningHub」填写`

/** Key 被上游判定无效 / 登录态过期时的引导文案 */
export const CREATIVE_AIGC_KEY_INVALID_HINT =
  CREATIVE_AIGC_REGION === "cn"
    ? `${CREATIVE_AIGC_KEY_LABEL}无效或已过期，请到「API 设置 → RunningHub → 国内站密钥」重新填写（确认是 API Key 页面的企业级-共享 Key）`
    : `${CREATIVE_AIGC_KEY_LABEL}无效或已过期，请到「API 设置 → RunningHub」重新填写`

/** 全球站独有模型（全能图片V3）：API 设置页已移除国际站密钥入口，提示改用国内站模型 */
export const CREATIVE_AIGC_INTL_KEY_HINT =
  "全能图片V3 仅在全球站（runninghub.ai）开放，当前 API 设置未配置国际站密钥，请改用国内站可用模型"

export const CREATIVE_AIGC_INTL_KEY_INVALID_HINT =
  "全球站模型 Key 无效或余额不足，当前 API 设置未提供国际站密钥配置，请改用国内站可用模型"

export function creativeKeyHintFor(slug: string): string {
  return isIntlOnlyCreativeSlug(slug) ? CREATIVE_AIGC_INTL_KEY_HINT : CREATIVE_AIGC_KEY_HINT
}

export function creativeKeyInvalidHintFor(slug: string): string {
  return isIntlOnlyCreativeSlug(slug) ? CREATIVE_AIGC_INTL_KEY_INVALID_HINT : CREATIVE_AIGC_KEY_INVALID_HINT
}
