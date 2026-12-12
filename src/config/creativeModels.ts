import type { AigcModelInfo } from "@/lib/aigc"
import type { RunningHubAiImageModel } from "@/lib/runninghubAiModels"
import { creativeResolutionOptions, isIntlOnlyCreativeSlug } from "@/config/creativeApi"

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
 * 自由创作：只用三款 Seedream，与 CN 站标准模型 API 一一对应。
 * 官方计费页（/third-party-fees）与模型目录里的真实模型：
 *   seedream5.5      → seedream-v5.5-图生图 / 文生图
 *   seedream5.0pro   → seedream-v5-pro-图生图 / 文生图
 *   seedream5.0flash → seedream-v5-flash-图生图 / 文生图（¥0.11/张，三档同价）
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
  {
    // 站内 runow 的「全能图片V3」= Google Nano Banana 3（2026-12-08 发布）。
    // 只有全球站开放：CN 节点提交恒返回 40310「因合规要求，该模型在当前 CN 节点已下线」，
    // 因此 region 固定 intl，Key 也只能用国际站那把。
    id: "nanobanana3",
    label: "全能图片V3",
    imageSlug: "google/nano-banana-3/edit",
    textSlug: "google/nano-banana-3/text-to-image",
    edition: "stable",
    region: "intl",
    note: "Nano Banana 3（全球站）：$0.0336/张，1K/2K/4K/8K 同价，最多 14 张参考图，支持透明背景与分层",
  },
]

/** 全能图片V3 支持的比例：**没有 auto / empty**（实测枚举就这 13 个） */
export const NANO_BANANA_3_RATIOS = [
  "1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2",
  "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
]

function overrides(): Record<string, CreativeModelSlugOverride> {
  if (typeof window === "undefined") return {}
  return window.__ZOSSE_CREATIVE_MODEL_SLUGS__ || {}
}

/** 取某个模型的真实提交 slug，优先使用运行时覆盖值 */
export function resolveCreativeSlug(
  id: string,
  kind: "image" | "text" = "image",
  defs: CreativeModelDef[] = [...SEEDREAM_MODEL_DEFS, ...FREEFORM_MODEL_DEFS],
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
    // 全能图片V3：档位是大写 1K/2K/4K/8K，且没有 width/height 兜底参数
    if (isIntlOnlyCreativeSlug(imageSlug)) {
      return {
        id: imageSlug,
        fullId: imageSlug,
        displayName: def.label,
        capability: "image-to-image" as const,
        edition: def.edition,
        deprecated: false,
        description: def.note,
        maxImages: 14,
        imageField: "imageUrls",
        parameters: [
          { key: "prompt", label: "提示词", type: "text" as const, required: true },
          {
            key: "resolution", label: "分辨率", type: "select" as const, required: false,
            defaultValue: "2K",
            options: (contract.scalar_params?.[0]?.enum || []).map((v) => ({ value: v, label: v })),
          },
          {
            key: "aspectRatio", label: "比例", type: "select" as const, required: false,
            defaultValue: "3:4",
            options: (contract.scalar_params?.[1]?.enum || []).map((v) => ({ value: v, label: v })),
          },
          {
            key: "outputFormat", label: "格式", type: "select" as const, required: false,
            defaultValue: "png",
            options: (contract.scalar_params?.[2]?.enum || []).map((v) => ({ value: v, label: v })),
          },
          { key: "imageUrls", label: "参考图", type: "images" as const, required: true },
        ],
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
