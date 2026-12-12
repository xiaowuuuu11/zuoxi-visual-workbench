import type { AigcModelInfo } from "@/lib/aigc"
import type { RunningHubAiImageModel } from "@/lib/runninghubAiModels"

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
    note: "真正的 Seedream 5.5（1K/1.5K ¥0.13、2K ¥0.23 + 输入图 ¥0.05），不要用 v5-pro（2K ¥0.54）",
  },
  {
    id: "seedream5.0pro",
    label: "seedream5.0pro",
    imageSlug: "seedream-v5-pro-image-to-image",
    textSlug: "seedream-v5-pro-text-to-image",
    edition: "stable",
    note: "Seedream 5.0 Pro 图生图",
  },
  {
    id: "seedream5.0flash",
    label: "seedream5.0flash",
    imageSlug: "seedream-v5-lite-图生图",
    textSlug: "seedream-v5-pro-text-to-image",
    edition: "economy",
    note: "Seedream 5.0 Lite（flash / 低价渠道）图生图",
  },
]

/** 自由创作：按需求固定的五个模型 */
export const FREEFORM_MODEL_DEFS: CreativeModelDef[] = [
  {
    id: "nanobanana2.1",
    label: "nanobanana2.1",
    imageSlug: "nano-banana2-gemini31flash-image-to-image-channel-low-price",
    textSlug: "nano-banana2",
    edition: "economy",
    note: "Nano Banana 2（Gemini 3.1 Flash）低价图生图",
  },
  {
    id: "nanobanana3.0",
    label: "nanobanana3.0",
    imageSlug: "nano-banana-pro-edit-channel-low-price",
    textSlug: "nano-banana-pro",
    edition: "stable",
    note: "Nano Banana Pro 图像编辑",
  },
  {
    id: "seedream5.5",
    label: "seedream5.5",
    imageSlug: "seedream-v5-pro-image-to-image",
    textSlug: "seedream-v5-pro-text-to-image",
    edition: "stable",
    note: "当前服务端目录里代际最高的 Seedream",
  },
  {
    id: "gpt2.5",
    label: "gpt2.5",
    imageSlug: "gpt-image-2.5/flare/image-to-image/economy",
    textSlug: "gpt-image-2",
    edition: "economy",
    note: "GPT Image 2.5 经济版图生图；无参考图时回退 GPT Image 2 文生图",
  },
  {
    id: "gpt2.6",
    label: "gpt2.6",
    imageSlug: "gpt-image-2.5/flare/image-to-image/stable-token",
    textSlug: "gpt-image-2",
    edition: "stable",
    note: "服务端目录尚无 gpt2.6，暂用 GPT Image 2.5 稳定版；可按上文覆盖为真实 slug",
  },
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
  return {
    model: slug,
    endpoint: "",
    output_type: "image",
    primary_input: { name: "prompt", required: true },
    scalar_params: [
      { name: "resolution", type: "string", default: "2k", enum: ["1k", "2k", "4k"] },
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
