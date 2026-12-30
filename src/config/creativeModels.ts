import type { AigcModelInfo } from "@/lib/aigc"
import type { RunningHubAiImageModel } from "@/lib/runninghubAiModels"
import {
  creativeResolutionOptions,
  isIntlOnlyCreativeSlug,
  isRunowChannelSlug,
} from "@/config/creativeApi"
import { runowModelSpec } from "@/lib/runowChannel"

/**
 * 三个创作板块共用的模型目录。
 *
 * 界面用的是短名（seedream5.5 / nanobanana2.1 …），但后端
 * `/api/aigc/submit` 只认 `ALLOWED_MODELS` + `extraRunningHubModels()` 里的
 * 真实模型 slug。所以提交时必须用 slug，展示名只用于 UI 与历史快照。
 *
 * 如果后续平台上线了新模型（例如真正的 seedream5.5 / gpt2.6），不用改组件：
 *   window.__ZOSSE_CREATIVE_MODEL_SLUGS__ = {
 *     seedream5.5: { imageSlug: "平台真实图生图 slug", textSlug: "平台真实文生图 slug" },
 *   }
 * 覆盖值会立即被下拉与生成链路读取；同时需要在 pocketbase/pb_hooks/aigc.pb.js
 * 的 extraRunningHubModels() 里登记同名 slug + endpoint，后端才会放行。
 */

export type CreativeModelDef = {
  /** UI / 标量里保存的短名 */
  id: string
  /** 下拉里显示的文字 */
  label: string
  /** 图生图（有参考图）使用的真实 RunningHub 模型 slug */
  imageSlug: string
  /** 文生图（无参考图）使用的真实 RunningHub 模型 slug */
  textSlug: string
  edition: "stable" | "economy" | "preview" | "unknown"
  /** 该模型必须走哪个站点；缺省跟随 CREATIVE_AIGC_REGION（国内站） */
  region?: "cn" | "intl"
  /** 内部说明：当前映射到了哪个真实模型 */
  note?: string
}

export type CreativeModelSlugOverride = { imageSlug?: string; textSlug?: string }

declare global {
  interface Window {
    __ZOSSE_CREATIVE_MODEL_SLUGS__?: Record<string, CreativeModelSlugOverride>
  }
}

/** 换衣 / 换脸共用：三个 seedream 模型 */
export const SEEDREAM_MODEL_DEFS: CreativeModelDef[] = [
  {
    id: "seedream5.5",
    label: "seedream5.5",
    imageSlug: "seedream-v5.5-image-to-image",
    textSlug: "seedream-v5.5-text-to-image",
    edition: "stable",
    note: "真正的 Seedream 5.5：输出 1.5K ¥0.13 / 2K ¥0.23 / 4K ¥0.52 + 输入图 ¥0.05/张",
  },
  {
    id: "seedream5.0pro",
    label: "seedream5.0pro",
    imageSlug: "seedream-v5-pro-image-to-image",
    textSlug: "seedream-v5-pro-text-to-image",
    edition: "stable",
    note: "Seedream 5.0 Pro 图生图：输出 ≤236万像素 ¥0.27/张、>236万像素 ¥0.54/张 + 输入图 ¥0.018/张（首张免费）",
  },
  {
    id: "seedream5.0flash",
    label: "seedream5.0flash",
    imageSlug: "seedream-v5-flash-image-to-image",
    textSlug: "seedream-v5-flash-text-to-image",
    edition: "economy",
    note: "Seedream 5.0 Flash：输出 1K/1.5K/2K 三档同价 ¥0.11/张，参考图不另收费（官方仅支持这三档）",
  },
]

/**
 * 全能图片V3（Google Nano Banana 3）全局模型定义：换衣 / 换脸 / 模特套图 /
 * 局部重绘 / 扩图 / 自由创作共用同一个模型目录条目。
 * 站内 runow 的「全能图片V3」= Google Nano Banana 3（2026-12-08 发布）。
 * CN 站 openapi/v2 已下线该模型（40310），但 runow 网页端可用：
 * 配了 RH_RUNOW_TOKEN 时后端走 CN 站 quick-creation 网页通道（默认）；
 * 没配时才回退全球站 API（region intl + 国际站 Key）。
 */
export const NANO_BANANA_3_MODEL_DEF: CreativeModelDef = {
  id: "nanobanana3",
  label: "全能图片V3",
  imageSlug: "google/nano-banana-3/edit",
  textSlug: "google/nano-banana-3/text-to-image",
  edition: "stable",
  region: "intl",
  note: "Nano Banana 3（按 token 计费，实测 1K≈24 / 2K≈35 / 4K≈78 / 8K≈232 积分，每多一张参考图约 +1 积分）：最多 14 张参考图，支持透明背景与分层",
}

/** 全能图片V2.1：官方稳定版，走 CN 站 runow 网页通道 */
export const NANO_BANANA_21_MODEL_DEF: CreativeModelDef = {
  id: "nanobanana21",
  label: "全能图片V2.1",
  imageSlug: "nano-banana-2.1/image-to-image-official-stable",
  textSlug: "nano-banana-2.1/text-to-image-official-stable",
  edition: "stable",
  region: "cn",
  note: "Nano Banana 2.1 官方稳定版（1K≈20 / 2K≈29 / 4K≈66 积分）：最多 14 张参考图，支持 thinkingLevel",
}

/** 全能图片 2.0 低价版：Gemini 3.1 Flash 低价渠道，走 CN 站 runow 网页通道 */
export const NANO_BANANA_2_LOW_MODEL_DEF: CreativeModelDef = {
  id: "nanobanana2low",
  label: "全能图片2.0低价版",
  imageSlug: "nano-banana2-gemini31flash/image-to-image-channel-low-price",
  textSlug: "nano-banana2-gemini31flash/text-to-image-channel-low-price",
  edition: "economy",
  region: "cn",
  note: "Nano Banana 2 / Gemini 3.1 Flash 低价渠道（1K/2K≈19 / 4K≈30 积分）：最多 10 张参考图",
}

/** 全能图片 G-2.6-高质量（Sunburst）：CN 站 runow 网页通道高质量档 */
export const GPT_IMAGE_26_HIGH_MODEL_DEF: CreativeModelDef = {
  id: "gptImage26High",
  label: "全能图片-G-2.6-高质量",
  imageSlug: "gpt-image-2.6/sunburst/image-to-image-official-stable-token",
  textSlug: "gpt-image-2.6/sunburst/text-to-image-official-stable-token",
  edition: "stable",
  region: "cn",
  note: "全能图片 G-2.6 高质量（Sunburst，runow 网页通道）：最多 16 张参考图，size/quality/complexity/background/outputFormat",
}

/**
 * 全局模型选择（所有云端创作工具共用）：三款 Seedream + 四款全能图片。
 * 各工具的下拉、提交链路、消耗估算都读这份列表，保证「全局模型选择」一致。
 */
export const CREATIVE_MODEL_DEFS: CreativeModelDef[] = [
  ...SEEDREAM_MODEL_DEFS,
  NANO_BANANA_3_MODEL_DEF,
  NANO_BANANA_21_MODEL_DEF,
  NANO_BANANA_2_LOW_MODEL_DEF,
  GPT_IMAGE_26_HIGH_MODEL_DEF,
]

/**
 * 自由创作：三款 Seedream + 四款全能图片，与 CN 站标准模型 API / runow 通道对应。
 * 官方计费页（/third-party-fees）与模型目录里的真实模型：
 *   seedream5.5      → seedream-v5.5-图生图 / 文生图
 *   seedream5.0pro   → seedream-v5-pro-图生图 / 文生图
 *   seedream5.0flash → seedream-v5-flash-图生图 / 文生图（¥0.11/张，三档同价）
 *   nanobanana3      → 全能图片V3（google/nano-banana-3，走 runow 网页通道）
 *   nanobanana21     → 全能图片V2.1 官方稳定版（走 runow 网页通道）
 *   nanobanana2low   → 全能图片2.0低价版（走 runow 网页通道）
 *   gptImage26High   → 全能图片-G-2.6-高质量（gpt-image-2.6/sunburst，走 runow 网页通道）
 * 注意：**已停服的是 seedream-v5-lite**，与 seedream-v5-flash 是两个不同模型，
 * 不要把 5.0flash 映射到 v5-lite。
 */
export const FREEFORM_MODEL_DEFS: CreativeModelDef[] = [
  {
    ...SEEDREAM_MODEL_DEFS[0], // seedream5.5 → seedream-v5.5-*-to-image
    label: "seedream5.5",
  },
  {
    ...SEEDREAM_MODEL_DEFS[1], // seedream5.0pro → seedream-v5-pro-*-to-image
    label: "seedream5.0pro",
  },
  {
    ...SEEDREAM_MODEL_DEFS[2], // seedream5.0flash → seedream-v5-flash-*-to-image
    label: "seedream5.0flash",
  },
  NANO_BANANA_3_MODEL_DEF,
  NANO_BANANA_21_MODEL_DEF,
  NANO_BANANA_2_LOW_MODEL_DEF,
  GPT_IMAGE_26_HIGH_MODEL_DEF,
]

/** 全能图片V3 支持的比例：**没有 auto / empty**（实测枚举就这 13 个） */
export const NANO_BANANA_3_RATIOS = [
  "1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2",
  "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
]

/** V2.1 / 2.0 低价版在 runow 目录里的比例枚举（没有 auto / empty） */
export const RUNOW_BANANA_RATIOS = [
  "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3",
  "5:4", "4:5", "21:9", "1:4", "4:1", "1:8", "8:1",
]

function overrides(): Record<string, CreativeModelSlugOverride> {
  if (typeof window === "undefined") return {}
  return window.__ZOSSE_CREATIVE_MODEL_SLUGS__ || {}
}

/** 取某个模型的真实提交 slug，优先使用运行时覆盖值 */
export function resolveCreativeSlug(
  id: string,
  kind: "image" | "text" = "image",
  defs: CreativeModelDef[] = CREATIVE_MODEL_DEFS,
): string {
  const def = defs.find((d) => d.id === id)
  const over = overrides()[id]
  const fallback = def ? (kind === "image" ? def.imageSlug : def.textSlug) : ""
  const value = kind === "image" ? over?.imageSlug : over?.textSlug
  return String(value || fallback || (def ? def.imageSlug : id)).trim()
}

export function findCreativeModel(id: string, defs: CreativeModelDef[]): CreativeModelDef | undefined {
  return defs.find((d) => d.id === id)
}

/** 与 aigc.pb.js 的 extraRunningHubModels().image() 契约保持一致 */
export function creativeModelContract(slug: string): AigcModelInfo {
  // 全能图片V3：枚举跟 Seedream 完全不同，不能套用下面的通用契约
  if (isIntlOnlyCreativeSlug(slug)) {
    return {
      model: slug,
      endpoint: "",
      output_type: "image",
      primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", default: "2K", enum: ["1K", "2K", "4K", "8K"] },
        { name: "aspectRatio", type: "string", default: "3:4", enum: NANO_BANANA_3_RATIOS },
        { name: "outputFormat", type: "string", default: "png", enum: ["png", "jpeg"] },
      ],
      // /edit 必须有参考图；/text-to-image 反而不能带（带了会被上游拒）
      media_params: /edit/i.test(slug)
        ? [{
            name: "imageUrls", type: "image", required: true, multiple: true, max_num: 14,
            accept: '["JPG","JPEG","PNG","WEBP"]', max_size: 30,
          }]
        : [],
    }
  }
  // G-2.6 高质量：runow Sunburst，尺寸只走 size（auto 或 WxH），
  // 界面仍沿用 1k/2k/4k + 比例，由 creativeResolutionParams 合成 size。
  if (isRunowChannelSlug(slug) && runowModelSpec(slug)?.style === "gptImage26") {
    const spec = runowModelSpec(slug)
    return {
      model: slug,
      endpoint: "",
      output_type: "image",
      primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", default: "2k", enum: ["1k", "2k", "4k"] },
        { name: "aspectRatio", type: "string", default: "3:4", enum: RUNOW_BANANA_RATIOS },
        { name: "quality", type: "string", default: "high", enum: ["auto", "low", "medium", "high", "xhigh", "max"] },
        { name: "complexity", type: "string", default: "low", enum: ["low", "medium", "high"] },
        { name: "background", type: "string", default: "auto", enum: ["auto", "transparent", "opaque"] },
        { name: "outputFormat", type: "string", default: "png", enum: ["jpeg", "png", "webp"] },
      ],
      media_params: spec?.edit
        ? [{
            name: "imageUrls", type: "image", required: true, multiple: true, max_num: spec.maxImages,
            accept: '["JPG","JPEG","PNG","WEBP"]', max_size: 50,
          }]
        : [],
    }
  }
  // V2.1 / 2.0 低价版：走同一条 runow 通道，但分辨率是小写 1k/2k/4k，
  // 且没有 outputFormat / background；比例枚举比 Seedream 多 1:4 / 4:1 / 1:8 / 8:1。
  if (isRunowChannelSlug(slug)) {
    const spec = runowModelSpec(slug)
    return {
      model: slug,
      endpoint: "",
      output_type: "image",
      primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", default: "2k", enum: ["1k", "2k", "4k"] },
        { name: "aspectRatio", type: "string", default: "3:4", enum: RUNOW_BANANA_RATIOS },
      ],
      media_params: spec?.edit
        ? [{
            name: "imageUrls", type: "image", required: true, multiple: true, max_num: spec.maxImages,
            accept: '["JPG","JPEG","PNG","WEBP"]', max_size: 30,
          }]
        : [],
    }
  }
  return {
    model: slug,
    endpoint: "",
    output_type: "image",
    primary_input: { name: "prompt", required: true },
    scalar_params: [
      { name: "resolution", type: "string", default: "2k", enum: creativeResolutionOptions(slug) },
      {
        name: "aspectRatio", type: "string", default: "3:4",
        enum: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"],
      },
    ],
    media_params: [{
      name: "imageUrls", type: "image", required: true, multiple: true, max_num: 10,
      accept: '["JPG","JPEG","PNG","WEBP"]', max_size: 30,
    }],
  }
}

/** 把固定模型目录包装成自由创作下拉 / buildSchemaRequestBody 需要的结构 */
export function freeformRhModels(): RunningHubAiImageModel[] {
  return FREEFORM_MODEL_DEFS.map((def) => {
    const imageSlug = resolveCreativeSlug(def.id, "image", FREEFORM_MODEL_DEFS)
    const contract = creativeModelContract(imageSlug)
    // runow 通道：分辨率只有 resolution，比例单独走 aspectRatio，绝不声明 width/height。
    // V3 是大写 1K/2K/4K/8K + outputFormat；V2.1 / 2.0 低价版是小写 1k/2k/4k。
    if (isRunowChannelSlug(imageSlug)) {
      const spec = runowModelSpec(imageSlug)
      const isV3 = isIntlOnlyCreativeSlug(imageSlug)
      const parameters: RunningHubAiImageModel["parameters"] = [
        { key: "prompt", label: "提示词", type: "text" as const, required: true },
        {
          key: "resolution", label: "分辨率", type: "select" as const, required: false,
          defaultValue: isV3 ? "2K" : "2k",
          options: (contract.scalar_params?.[0]?.enum || []).map((v) => ({ value: v, label: v })),
        },
        {
          key: "aspectRatio", label: "比例", type: "select" as const, required: false,
          defaultValue: "3:4",
          options: (contract.scalar_params?.[1]?.enum || []).map((v) => ({ value: v, label: v })),
        },
      ]
      if (isV3) {
        parameters.push({
          key: "outputFormat", label: "格式", type: "select" as const, required: false,
          defaultValue: "png",
          options: (contract.scalar_params?.[2]?.enum || []).map((v) => ({ value: v, label: v })),
        } as RunningHubAiImageModel["parameters"][number])
      }
      if (spec?.style === "gptImage26") {
        // 声明 size 让 buildSchemaRequestBody 能写入由分辨率+比例合成的尺寸
        parameters.push({
          key: "size", label: "尺寸", type: "select" as const, required: false,
          defaultValue: "auto",
          options: [{ value: "auto", label: "auto" }],
        } as RunningHubAiImageModel["parameters"][number])
      }
      if (spec?.edit) {
        parameters.push({
          key: "imageUrls", label: "参考图", type: "images" as const, required: true,
        } as RunningHubAiImageModel["parameters"][number])
      }
      return {
        id: imageSlug,
        fullId: imageSlug,
        displayName: def.label,
        capability: "image-to-image" as const,
        edition: def.edition,
        deprecated: false,
        description: def.note,
        maxImages: spec?.maxImages || 14,
        imageField: "imageUrls",
        parameters,
        source: contract,
      }
    }
    return {
      id: imageSlug,
      fullId: imageSlug,
      displayName: def.label,
      capability: "image-to-image",
      edition: def.edition,
      deprecated: false,
      description: def.note,
      maxImages: 10,
      imageField: "imageUrls",
      parameters: [
        { key: "prompt", label: "提示词", type: "text", required: true },
        {
          key: "resolution", label: "分辨率", type: "select", required: false,
          defaultValue: "2k",
          options: (contract.scalar_params?.[0]?.enum || []).map((v) => ({ value: v, label: v })),
        },
        {
          key: "aspectRatio", label: "比例", type: "select", required: false,
          defaultValue: "3:4",
          options: (contract.scalar_params?.[1]?.enum || []).map((v) => ({ value: v, label: v })),
        },
        // 4K 走 width/height（Seedream 的 resolution 不接受 4k）。
        // buildSchemaRequestBody 的 set("width") 依赖参数在此声明才会写入请求体。
        { key: "width", label: "宽度", type: "number", required: false, defaultValue: 1024 },
        { key: "height", label: "高度", type: "number", required: false, defaultValue: 1024 },
        { key: "imageUrls", label: "参考图", type: "images", required: true },
      ],
      source: contract,
    }
  })
}

/** 无参考图时用的文生图 slug（自由创作提交时按此切换） */
export function freeformTextSlug(imageSlug: string): string {
  const def = FREEFORM_MODEL_DEFS.find((d) => resolveCreativeSlug(d.id, "image", FREEFORM_MODEL_DEFS) === imageSlug)
  return def ? resolveCreativeSlug(def.id, "text", FREEFORM_MODEL_DEFS) : imageSlug
}
