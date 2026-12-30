import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Trash2, Copy, Check, Undo2, Plus, ArrowUp, Pencil, RotateCcw, ChevronDown, ChevronUp, ChevronsUpDown, ImagePlus, Clock, Sparkles, Loader2 } from "lucide-react"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { ResultDetailViewer } from "@/components/workbench/common/ResultDetailViewer"
import {
  PromptMentionInput,
  remapPromptMentionsByIds,
} from "@/components/workbench/freeform-gen/PromptMentionInput"
import { CostConfirmDialog } from "@/components/rh/CostConfirmDialog"
import { recordGenerated } from "@/lib/downloadStats"
import { useCostConfirm } from "@/hooks/useCostConfirm"
import { useAccount } from "@/hooks/useAccount"
import { surnameOf } from "@/lib/account"
import {
  callAigcAndPoll,
  resumeAigcJob,
  uploadAigcMedia,
  formatAigcFailureMessage,
  previewAigcPrice,
} from "@/lib/aigc"
import {
  saveGeneratedImage,
  saveJobInputImages,
  listJobInputImages,
  listJobGeneratedImages,
  type ParamsSnapshot,
  type SnapshotImage,
} from "@/lib/assetStore"
import {
  loadProviders,
  saveProviders,
  type Provider,
} from "@/lib/apiSettings"
import { loadRhConfig } from "@/lib/rhStore"
import { isRunowModelSlug, refreshRunowStatus, runowModelSpec } from "@/lib/runowChannel"
import {
  CREATIVE_AIGC_REGION,
  creativeAigcKeyByRegion,
  creativeAigcKeyFor,
  creativeAigcRegionFor,
  creativeKeyHintFor,
  creativeResolutionParams,
  nanoBanana3Resolution,
} from "@/config/creativeApi"
import {
  modelSupports,
  type RunningHubAiImageModel,
} from "@/lib/runninghubAiModels"
import { freeformRhModels, freeformTextSlug } from "@/config/creativeModels"
import { runExternalImageGeneration, uploadSeedanceFile } from "@/lib/openaiMedia"
import { makeThumbDataUrl as makeSharedThumbDataUrl } from "@/lib/imageThumb"
import {
  compressImageForUploadLevel,
  isImageLimitErrorText,
} from "@/lib/imageCompress"
import { useImageLimitGate } from "@/components/workbench/common/ImageCompressDialog"
import { rememberToolQuote } from "@/lib/usageLog"
import { toCredits, toCnyAmount } from "@/lib/credits"
import { estimateCreativeUnitPrice, shouldUseLocalCreativePrice } from "@/lib/creativePrice"
import { cn } from "@/lib/utils"
import { optimizeImagePrompt } from "@/lib/promptOptimize"
import type { WorkbenchProps, LocalHistoryItem } from "@/pages/Workbench/useWorkbench"

const TOOL_KEY = "freeform-gen"

function mentionIdsFromPrompt(text: string, list: SlotItem[]): string[] {
  return Array.from(String(text || "").matchAll(/@图片(\d+)/g)).map((m) => list[Number(m[1]) - 1]?.id || "")
}

function friendlyFreeformError(raw: unknown): string {
  const msg = String((raw as { message?: string })?.message || raw || "").trim()
  if (isImageLimitErrorText(msg)) {
    return "参考图过大，请重新上传；系统会自动压缩后再生成"
  }
  if (/421|429|queue|rate limit|too many requests|并发|队列/i.test(msg)) {
    return "当前生成较忙，请稍后再试"
  }
  if (/401|403|unauthorized|invalid.*key|api.?key|鉴权|token/i.test(msg)) {
    return "当前渠道验证失败，请到「平台设置」检查后再试"
  }
  if (/余额|balance|insufficient|quota/i.test(msg)) return "账户余额或额度不足，请充值后再试"
  if (/timeout|超时|deadline|ETIMEDOUT/i.test(msg)) return "处理时间较长，请稍后重试"
  if (/审核|违规|nsfw|sensitive|content policy/i.test(msg)) return "内容未通过审核，请调整图片或描述后再试"
  if (/rh_upload_no_public_url/i.test(msg)) {
    return "RunningHub 上传接口没有返回公网图片地址，请检查 AI 站接口配置"
  }
  if (/image read failed|cannot read image|file not found|empty image|Invalid image|invalid image url/i.test(msg)) {
    const detail = msg.replace(/^.*?(image read failed|cannot read image)[:：]?\s*/i, "").trim()
    return detail && detail.length < 180
      ? `参考图读取失败：${detail}`
      : "参考图读取失败：上游无法访问上传后的图片地址，请检查 AI 站上传接口"
  }
  if (/upload|上传|空图/i.test(msg)) {
    return "参考图上传失败，请检查 AI 站密钥和上传接口后重试"
  }
  if (/upstream returned no image|上游没有返回图片/i.test(msg)) {
    const detail = msg.replace(/\s+/g, " ").trim().slice(0, 160)
    return `上游模型没有返回图片（模型瞬时失败或被内容策略拦截），请点「重试」重新生成。上游原因：${detail}`
  }
  if (/没有图片|未返回成片|no image|empty result/i.test(msg)) {
    const detail = msg.replace(/\s+/g, " ").trim().slice(0, 160)
    return `上游未返回成片，请点「重试」重新生成。上游原因：${detail}`
  }
  if (/failed to fetch|networkerror|load failed|ECONN|网络|连接失败/i.test(msg)) {
    return "无法连接当前渠道，请检查网络和「平台设置」后重试"
  }
  if (/502|503|504|bad gateway|网关|暂时不可用/i.test(msg)) {
    const detail = msg.replace(/\s+/g, " ").trim().slice(0, 260)
    return detail && !/^外部渠道暂时不可用$/i.test(detail)
      ? `当前渠道返回网关错误：${detail}`
      : "当前渠道暂时不可用，请稍后重试，或改用默认云端渠道"
  }
  return msg
    ? `当前渠道生成失败：${msg.slice(0, 260)}`
    : "生成失败，请稍后重试；若持续失败，请检查参考图和渠道设置"
}

/** 可输入模糊搜索的下拉（模型选择） */
function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = "请选择",
  searchPlaceholder = "输入关键字搜索…",
  emptyText = "没有匹配项",
  disabled,
  className,
}: {
  value?: string
  onChange: (v: string) => void
  options: Array<{ value: string; label: string; keywords?: string; secondary?: string; fullId?: string; group?: string }>
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  disabled?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const selected = options.find((o) => o.value === value)
  const label = selected?.label || ""

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            "flex h-10 w-full items-center justify-between rounded-xl border border-border bg-muted/30 px-3 text-left text-sm outline-none transition-colors",
            "hover:bg-muted/45 focus-visible:shadow-[var(--focus-ring)]",
            "disabled:cursor-not-allowed disabled:opacity-50",
            !label && "text-muted-foreground",
            className,
          )}
          aria-expanded={open}
        >
          <span className="min-w-0 flex-1 truncate">{label || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(520px,calc(100vw-2rem))] min-w-[360px] max-w-[calc(100vw-2rem)] p-0"
        align="start"
        sideOffset={4}
      >
        <Command
          filter={(val, search) => {
            const q = String(search || "").trim().toLowerCase()
            if (!q) return 1
            const hay = String(val || "").toLowerCase()
            // 连续子串优先；也支持去空格匹配（如 g2 / G-2.0）
            if (hay.includes(q)) return 1
            const compactHay = hay.replace(/[\s\-_.]/g, "")
            const compactQ = q.replace(/[\s\-_.]/g, "")
            if (compactQ && compactHay.includes(compactQ)) return 1
            // 简单分词：每个词都命中
            const parts = q.split(/\s+/).filter(Boolean)
            if (parts.length > 1 && parts.every((p) => hay.includes(p) || compactHay.includes(p.replace(/[\s\-_.]/g, "")))) {
              return 1
            }
            return 0
          }}
        >
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            {Array.from(new Set(options.map((opt) => opt.group || "全部"))).map((group) => (
            <CommandGroup key={group} heading={group === "全部" ? undefined : group}>
              {options.filter((opt) => (opt.group || "全部") === group).map((opt) => {
                const active = opt.value === value
                const searchValue = [opt.label, opt.value, opt.keywords || ""].filter(Boolean).join(" ")
                return (
                  <CommandItem
                    key={opt.value}
                    value={searchValue}
                    onSelect={() => {
                      onChange(opt.value)
                      setOpen(false)
                    }}
                    className="cursor-pointer items-center"
                    title={opt.fullId || opt.value}
                  >
                    <span
                      className={cn(
                        "mr-2 flex h-3 w-3 shrink-0 items-center justify-center",
                        !active && "opacity-0",
                      )}
                    >
                      <span className="block h-[7px] w-[7px] rounded-full bg-[var(--select-mark)]" />
                    </span>
                    <span className="min-w-0 flex-1"><span className="block break-words leading-[1.5]">{opt.label}</span>{opt.secondary && <span className="block break-all text-[11px] font-normal text-muted-foreground">{opt.secondary}</span>}</span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/**
 * 一句话改图：界面只保留常用模型；
 * 全能图片系列后台走低价渠道；Seedream 走标准接口（按宽高）；
 * Midjourney / 千问 3.0 Pro 走 RunningHub 自带 API。
 */
type ModelFamily = string

type ModelDef = {
  value: ModelFamily
  label: string
  /** 文生图 slug */
  textSlug: string
  /** 图生图 slug */
  imageSlug?: string
  supportsResolution: boolean
  /**
   * aspectRatio: 全能图片系列
   * widthHeight: Seedream 4.5（宽高 + sequential）
   * seedreamV5: Seedream 5.0 Pro（宽高 + resolution 1k/2k）
   * midjourney: 比例写入提示词 --ar；resolution=hd 对应接口必填 hd（原生2K）
   * qwenSize: 千问 3.0 / 3.0 Pro — 分辨率标准/高清 + 比例 → size（不扩写）
   * nanoV3: 全能图片V3（Nano Banana 3）— resolution 只要大写的 1K/2K/4K/8K，无宽高
   */
  sizeMode: "aspectRatio" | "widthHeight" | "seedreamV5" | "midjourney" | "qwenSize" | "nanoV3"
  /** 该模型可用的分辨率选项；缺省用全局 1k/2k/4k */
  resolutions?: Array<{ value: string; label: string }>
  ratios: string[]
  maxRefImages: number
  imageField?: "imageUrls" | "imageUrl"
  /** 是否显示比例选择（midjourney 会把比例写进提示词） */
  showRatio?: boolean
}

const MODEL_DEFS: ModelDef[] = [
  {
    value: "gpt-image-2",
    label: "全能图片 G-2.0",
    textSlug: "gpt-image-2-0-text-to-image-channel-low-price",
    imageSlug: "gpt-image-2-0-edit-channel-low-price",
    supportsResolution: true,
    sizeMode: "aspectRatio",
    ratios: [
      "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
      "9:21", "1:2", "2:1", "1:3", "3:1",
    ],
    maxRefImages: 10,
    showRatio: true,
  },
  {
    value: "gpt-image-2.5-stable-token",
    label: "GPT Image 2.5 稳定版",
    textSlug: "gpt-image-2.5/flare/image-to-image/stable-token",
    imageSlug: "gpt-image-2.5/flare/image-to-image/stable-token",
    supportsResolution: true,
    sizeMode: "aspectRatio",
    ratios: [
      "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
    ],
    maxRefImages: 10,
    showRatio: true,
  },
  {
    value: "gpt-image-2.5-economy",
    label: "GPT Image 2.5 经济版",
    textSlug: "gpt-image-2.5/flare/image-to-image/economy",
    imageSlug: "gpt-image-2.5/flare/image-to-image/economy",
    supportsResolution: true,
    sizeMode: "aspectRatio",
    ratios: [
      "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
    ],
    maxRefImages: 10,
    showRatio: true,
  },
  {
    value: "nano-banana2",
    label: "全能图片 V2",
    textSlug: "nano-banana2",
    imageSlug: "nano-banana2-gemini31flash-image-to-image-channel-low-price",
    supportsResolution: true,
    sizeMode: "aspectRatio",
    ratios: [
      "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9",
      "1:4", "4:1", "1:8", "8:1",
    ],
    maxRefImages: 10,
    showRatio: true,
  },
  {
    value: "nano-banana-pro",
    label: "全能图片 PRO",
    textSlug: "nano-banana-pro",
    imageSlug: "nano-banana-pro-edit-channel-low-price",
    supportsResolution: true,
    sizeMode: "aspectRatio",
    ratios: [
      "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9",
    ],
    maxRefImages: 10,
    showRatio: true,
  },
  {
    value: "seedream",
    label: "Seedream 4.5",
    textSlug: "seedream-v4-5-text-to-image",
    imageSlug: "seedream-v4-5-image-to-image",
    supportsResolution: true,
    sizeMode: "widthHeight",
    ratios: [
      "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
    ],
    maxRefImages: 10,
    showRatio: true,
  },
  {
    value: "seedream-v5-pro",
    label: "Seedream 5.0 Pro",
    textSlug: "seedream-v5-pro-text-to-image",
    imageSlug: "seedream-v5-pro-image-to-image",
    supportsResolution: true,
    sizeMode: "seedreamV5",
    // 官方 resolution 枚举只有 1k / 2k
    resolutions: [
      { value: "1k", label: "1K" },
      { value: "2k", label: "2K" },
    ],
    ratios: [
      "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
    ],
    maxRefImages: 10,
    showRatio: true,
  },
  {
    value: "midjourney-v8-2",
    label: "Midjourney 8.2",
    textSlug: "midjourney-text-to-image-v8-2-preview",
    // 同一接口：可选 imageUrl / sref；比例写进 prompt --ar；hd=开启原生2K
    imageSlug: "midjourney-text-to-image-v8-2-preview",
    supportsResolution: true,
    sizeMode: "midjourney",
    // 对应接口必填 hd：否=false / 是=true（原生2K）
    resolutions: [
      { value: "off", label: "否" },
      { value: "hd", label: "是" },
    ],
    // 与 RunningHub 页面一致的比例（含自适应）
    ratios: [
      "auto", "1:1", "4:3", "3:2", "16:9", "3:4", "2:3", "9:16",
    ],
    maxRefImages: 1,
    imageField: "imageUrl",
    showRatio: true,
  },
  {
    value: "qwen-image-3",
    label: "千问 3.0",
    textSlug: "qwen-image-3-0-text-to-image",
    imageSlug: "qwen-image-3-0-image-edit",
    supportsResolution: true,
    sizeMode: "qwenSize",
    // 接口常见 size：标准档 / 高清档（按比例映射到具体像素）
    resolutions: [
      { value: "standard", label: "标准" },
      { value: "hd", label: "高清" },
    ],
    ratios: [
      "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
    ],
    maxRefImages: 3,
    imageField: "imageUrls",
    showRatio: true,
  },
  {
    value: "qwen-image-3-pro",
    label: "千问 3.0 Pro",
    textSlug: "qwen-image-3-0-pro-text-to-image",
    imageSlug: "qwen-image-3-0-pro-image-edit",
    supportsResolution: true,
    sizeMode: "qwenSize",
    resolutions: [
      { value: "standard", label: "标准" },
      { value: "hd", label: "高清" },
    ],
    ratios: [
      "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
    ],
    maxRefImages: 3,
    imageField: "imageUrls",
    showRatio: true,
  },
]

const RES_OPTIONS = [
  { value: "1k", label: "1K" },
  { value: "2k", label: "2K" },
  { value: "4k", label: "4K" },
]

/** 内置 RunningHub 低价渠道（不占用 API 设置里的自定义平台） */
export const RH_CHANNEL_ID = "__rh_builtin__"

/** 自定义渠道模型展示名（尽量可读） */
function prettyModelLabel(id: string): string {
  const s = String(id || "").trim()
  if (!s) return "未命名模型"
  const map: Record<string, string> = {
    "gpt-image-2": "GPT Image 2",
    "nano-banana-pro": "全能图片 PRO",
    "nano-banana": "全能图片",
    "gemini-3-pro-image-preview": "Gemini 3 Pro Image",
    "gemini-3.1-flash-image-preview": "Gemini 3.1 Flash Image",
    "doubao-seedream-5-0-pro-260628": "Seedream 5.0 Pro",
    "doubao-seedream-4-0-250828": "Seedream 4.0",
    "wan2.7-image": "万相 2.7",
    "wanx2.7-t2i": "万相文生图 2.7",
    "mj_imagine": "Midjourney Imagine",
    "mj_v6": "Midjourney V6",
    "niji6": "Niji 6",
  }
  if (map[s]) return map[s]
  return s
}

/** 自定义渠道粗略参考价（仅展示，实际以平台账单为准） */
function estimateExternalUnitPrice(modelId: string): string {
  const m = String(modelId || "").toLowerCase()
  if (m.includes("gpt-image") || m.includes("gpt_image")) return "约 20 积分/张 · 按渠道账单"
  if (m.includes("seedream") || m.includes("doubao")) return "约 15 积分/张 · 按渠道账单"
  if (m.includes("nano") || m.includes("banana") || m.includes("gemini")) return "约 12 积分/张 · 按渠道账单"
  if (m.includes("wan") || m.includes("wanx")) return "约 10 积分/张 · 按渠道账单"
  if (m.includes("mj") || m.includes("niji") || m.includes("midjourney")) return "约 30 积分/张 · 按渠道账单"
  return "按渠道实际扣费"
}

/** 从「约 15 积分/张 · 按渠道账单」里取积分值，供消耗记录按张数估算 */
function parseUnitPriceText(text: string): number | null {
  const matched = text.replace(/,/g, "").match(/\d+(?:\.\d+)?/)
  if (!matched) return null
  const n = Number(matched[0])
  return Number.isFinite(n) ? n / 100 : null
}

/** 渠道已固定为内置 RunningHub，旧的自定义渠道选择逻辑不再使用 */

function providerReady(p: Provider | null | undefined): boolean {
  if (!p) return false
  return Boolean(String(p.baseUrl || "").trim() && String(p.apiKey || "").trim())
}

/** 只读 API 设置里「已勾选展示」的生图模型，不读全量目录 */
function listExternalImageModels(p: Provider | null | undefined): Array<{ value: string; label: string }> {
  if (!p) return []
  const ids = Array.isArray(p.imageModels) ? p.imageModels.map(String).filter(Boolean) : []
  const uniq = Array.from(new Set(ids))
  return uniq.map((id) => ({ value: id, label: prettyModelLabel(id) }))
}

/** 外部渠道默认比例/尺寸（尽量通用） */
const EXTERNAL_RATIOS = [
  "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9",
]

/** 智能比例：不强制比例，跟随参考图 / 让模型自行决定画幅 */
const AUTO_RATIO = "auto"

function isAutoImageRatio(v: unknown): boolean {
  const s = String(v ?? "").trim()
  return !s || s === AUTO_RATIO || s === "智能" || s === "自适应" || s === "empty"
}

/** 给任意模型的比例列表头部补上「智能」选项 */
function withAutoImageRatio(list: string[]): string[] {
  return [AUTO_RATIO, ...list.filter((r) => r !== AUTO_RATIO)]
}

function ratioToOpenAISize(aspectRatio: string, resolution = "1k"): string {
  // 外部兼容渠道常优先读取 size；仅传 resolution 会被部分渠道忽略并回落到 1K。
  const long = resolution === "4k" ? 4096 : resolution === "2k" ? 2048 : 1024
  const parts = String(aspectRatio || "1:1").split(":").map(Number)
  const rw = parts[0] > 0 ? parts[0] : 1
  const rh = parts[1] > 0 ? parts[1] : 1
  const width = rw >= rh ? long : Math.max(512, Math.round((long * rw) / rh))
  const height = rh >= rw ? long : Math.max(512, Math.round((long * rh) / rw))
  return `${width}x${height}`
}

/** 把比例 + 分辨率换成 Seedream 需要的宽高 */
function ratioToSeedreamSize(aspectRatio: string, resolution: string): { width: number; height: number } {
  const long =
    resolution === "4k" ? 4096 :
    resolution === "1k" ? 1024 :
    2048
  const parts = aspectRatio.split(":").map((x) => Number(x))
  const rw = parts[0] > 0 ? parts[0] : 1
  const rh = parts[1] > 0 ? parts[1] : 1
  if (rw >= rh) {
    const width = long
    const height = Math.max(512, Math.round((long * rh) / rw))
    return { width, height }
  }
  const height = long
  const width = Math.max(512, Math.round((long * rw) / rh))
  return { width, height }
}

/** Midjourney：把 --ar 写进提示词（接口无 aspectRatio 字段，靠 prompt 参数） */
function withMidjourneyAr(prompt: string, aspectRatio: string): string {
  const ar = String(aspectRatio || "auto").trim() || "auto"
  // 先清掉已有 --ar，避免重复
  const base = String(prompt || "").replace(/\s+--ar\s+\S+/gi, "").trim()
  if (!base) return base
  // 自适应：不写 --ar
  if (ar === "auto" || ar === "自适应" || ar === "empty") return base
  return `${base} --ar ${ar}`
}

/** 开启原生2K → 接口必填 hd */
function midjourneyHdFromResolution(resolution: string): boolean {
  const r = String(resolution || "").trim().toLowerCase()
  // 兼容旧值 2k/high
  return r === "hd" || r === "on" || r === "yes" || r === "true" || r === "是" || r === "2k" || r === "high"
}

/** 千问 3.0：分辨率（标准/高清）+ 比例 → 接口 size（宽*高） */
function qwenSizeFromRatioAndRes(aspectRatio: string, resolution: string): string {
  const hd = (() => {
    const r = String(resolution || "").trim().toLowerCase()
    return r === "hd" || r === "high" || r === "2k" || r === "高清" || r === "4k"
  })()
  const ar = String(aspectRatio || "1:1").trim()
  // 像素表对齐千问 2.x / 常见 RH size 枚举
  const table: Record<string, { standard: string; hd: string }> = {
    "1:1": { standard: "1024*1024", hd: "1536*1536" },
    "2:3": { standard: "768*1152", hd: "1024*1536" },
    "3:2": { standard: "1152*768", hd: "1536*1024" },
    "3:4": { standard: "960*1280", hd: "1080*1440" },
    "4:3": { standard: "1280*960", hd: "1440*1080" },
    "4:5": { standard: "960*1280", hd: "1080*1440" },
    "5:4": { standard: "1280*960", hd: "1440*1080" },
    "9:16": { standard: "720*1280", hd: "1080*1920" },
    "16:9": { standard: "1280*720", hd: "1920*1080" },
    "21:9": { standard: "1344*576", hd: "2048*872" },
  }
  const row = table[ar] || table["1:1"]
  return hd ? row.hd : row.standard
}


/** 侧栏小缩略图：稳定 dataURL，避免 blob: 预览被 revoke 后最近任务空白 */
async function makeThumbDataUrl(
  source: Blob | File | string | null | undefined,
  maxEdge = 192,
): Promise<string | null> {
  return makeSharedThumbDataUrl(source, maxEdge)
}

/** 全局串行上传：并发生成时避免多路 multipart 同时打满预览网关 */
let uploadChain: Promise<void> = Promise.resolve()
function enqueueUpload<T>(job: () => Promise<T>): Promise<T> {
  const run = uploadChain.then(job, job)
  uploadChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function formatUploadError(err: unknown): string {
  const anyErr = err as { status?: number; message?: string; body?: string }
  const raw = `${anyErr?.message || ""} ${anyErr?.body || ""} ${err || ""}`
  if (anyErr?.status === 412 || raw.includes("login_required")) {
    return "登录已失效，请点右上角重新登录后再试"
  }
  if (anyErr?.status === 413 || isImageLimitErrorText(raw)) {
    return "参考图过大（分辨率或单张超过 20MB），已自动压缩后重试；若仍失败请重新上传该图"
  }
  const msg = String(anyErr?.message || err || "")
  if (
    msg === "Failed to fetch" ||
    msg.includes("Failed to fetch") ||
    msg.includes("NetworkError") ||
    msg.includes("network") ||
    msg.includes("Load failed")
  ) {
    return "图片上传中断（网络或预览通道不稳定），已自动压缩重试；仍失败请稍后再试"
  }
  if (/failed to parse multipart form|multipart form|emaster/i.test(raw)) {
    return "图片上传格式被拒绝，请改用 JPG/PNG，或先压缩后再试"
  }
  if (msg.includes("AIGC upload failed") || msg.includes("图片上传格式被拒绝") || msg.includes("上传格式被上游拒绝")) {
    return msg.includes("请") ? msg : `图片上传失败（${msg.replace(/^AIGC upload failed:\s*/i, "")}），请重试`
  }
  return msg || "图片上传失败，请重试"
}

async function uploadWithRetry(
  file: File,
  // 参考图必须传到「模型所在站点」：全能图片V3 走全球站，CN 上传得到的
  // www.runninghub.cn/view 链接全球站读不到，会直接报 media 无法访问。
  uploadRegion: "cn" | "intl" = CREATIVE_AIGC_REGION,
  tries = 5,
): Promise<string> {
  return enqueueUpload(async () => {
    let lastErr: unknown
    // 第 1 次：仅把超限分辨率收敛到接口上限（长边 8192 / 总像素 3600 万），尽量保清晰
    // 后续网关失败才逐步压边长
    for (let i = 0; i < tries; i++) {
      try {
        const prepared = await compressImageForUploadLevel(
          file,
          i,
          // 出站文件名保持 ASCII，避免 RH multipart 解析失败
          `image-${Date.now()}.jpg`,
        )
        const up = await uploadAigcMedia(prepared, "image", {
          region: uploadRegion,
          apiKey: creativeAigcKeyByRegion(uploadRegion, loadRhConfig()),
        })
        const url =
          (up as { download_url?: string; downloadUrl?: string; url?: string }).download_url ||
          (up as { downloadUrl?: string }).downloadUrl ||
          (up as { url?: string }).url ||
          ""
        if (url) return url
        throw new Error("上传成功但未返回图片地址")
      } catch (e) {
        lastErr = e
        const httpStatus = (e as { status?: number })?.status
        const errText = `${(e as { message?: string })?.message || ""} ${(e as { body?: string })?.body || ""}`
        // 登录失效不重试
        if (httpStatus === 412) break
        // 分辨率/体积过大：立刻升一级更狠地压再试
        if (isImageLimitErrorText(errText)) {
          if (i < tries - 1) {
            await new Promise((r) => window.setTimeout(r, 200))
            continue
          }
        }
        // 4xx（非瞬时）少重试；网络断开/5xx 继续压图重试
        if (httpStatus && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408 && httpStatus !== 429) {
          if (httpStatus !== 413) break
        }
        if (i < tries - 1) {
          await new Promise((r) => window.setTimeout(r, 600 + i * 700))
        }
      }
    }
    const pretty = formatUploadError(lastErr)
    throw lastErr instanceof Error
      ? Object.assign(new Error(pretty), { status: (lastErr as { status?: number }).status, cause: lastErr })
      : new Error(pretty)
  })
}

function pbBasePrefix(): string {
  // 与 aigc/pb 一致：预览子路径下走 __pb 代理
  try {
    const path = window.location.pathname || ""
    const m = path.match(/^(.*?\/app-preview\/[^/]+)/)
    if (m?.[1]) return `${m[1]}/__pb`
  } catch { /* ignore */ }
  return "/__pb"
}

function base64ToBlob(b64: string, contentType: string): Blob {
  const bin = atob(b64)
  const len = bin.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: contentType || "image/png" })
}

/**
 * 把远端成片尽快拉成本地 blob URL。
 * 优先走后端 /api/aigc/fetch-result（无 CORS、可避开错误 CDN 改写）；
 * 失败再尝试浏览器直拉。
 * 注意：调用方应先用远程 URL 立刻上屏，再 await 本函数升级本地副本，避免「已完成却空白」。
 */
async function materializeResultUrl(
  remoteUrl: string,
  opts?: { timeoutMs?: number },
): Promise<{ displayUrl: string; blob: Blob | null }> {
  if (!remoteUrl) return { displayUrl: "", blob: null }
  if (remoteUrl.startsWith("blob:") || remoteUrl.startsWith("data:")) {
    return { displayUrl: remoteUrl, blob: null }
  }
  // 非 http(s) 不走代理，避免后端 400 刷屏
  if (!/^https?:\/\//i.test(remoteUrl)) {
    return { displayUrl: remoteUrl, blob: null }
  }

  const timeoutMs = Math.max(1500, opts?.timeoutMs ?? 4500)

  // 1) 后端二进制代理（最快）：直接拿原图字节，省掉 base64 编码与 33% 体积
  try {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), Math.max(timeoutMs, 12000))
    try {
      const res = await fetch(`${pbBasePrefix()}/api/aigc/fetch-binary`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: remoteUrl }),
        signal: ctrl.signal,
      })
      if (res.ok) {
        const blob = await res.blob()
        if (blob && blob.size >= 32) {
          return { displayUrl: URL.createObjectURL(blob), blob }
        }
      }
    } finally {
      window.clearTimeout(timer)
    }
  } catch { /* fall through */ }

  // 1b) 老的 base64 代理兜底（二进制端点不可用时）
  try {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(`${pbBasePrefix()}/api/aigc/fetch-result`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: remoteUrl }),
        signal: ctrl.signal,
      })
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; base64?: string; contentType?: string }
        if (data?.ok && data.base64) {
          const blob = base64ToBlob(data.base64, data.contentType || "image/png")
          if (blob.size >= 32) {
            return { displayUrl: URL.createObjectURL(blob), blob }
          }
        }
      }
    } finally {
      window.clearTimeout(timer)
    }
  } catch { /* fall through */ }

  // 2) 浏览器直拉（同样限时）
  try {
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), Math.min(4000, timeoutMs))
    try {
      const res = await fetch(remoteUrl, { cache: "no-store", mode: "cors", signal: ctrl.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      if (!blob || blob.size < 32) throw new Error("empty image")
      return { displayUrl: URL.createObjectURL(blob), blob }
    } finally {
      window.clearTimeout(timer)
    }
  } catch {
    // 3) 原链兜底；调用方会先展示远程 URL，裂图时再重试代理
    return { displayUrl: remoteUrl, blob: null }
  }
}

async function blobFromSlot(it: SlotItem): Promise<Blob | null> {
  if (it.file && it.file.size >= 32) return it.file
  const src = it.previewUrl || it.serverUrl
  if (!src) return null
  try {
    const res = await fetch(src, {
      mode: "cors",
      credentials: src.startsWith("blob:") || src.startsWith("data:") ? "same-origin" : "omit",
      cache: "no-store",
    })
    if (!res.ok) return null
    const blob = await res.blob()
    if (!blob || blob.size < 32) return null
    return blob
  } catch {
    return null
  }
}

async function buildFreeformSnapshot(opts: {
  prompt: string
  scalars: Record<string, string | boolean>
  items: SlotItem[]
}): Promise<ParamsSnapshot> {
  const imgs: SnapshotImage[] = []
  const names: string[] = []
  for (let i = 0; i < opts.items.length; i++) {
    const it = opts.items[i]
    const blob = await blobFromSlot(it)
    if (!blob) continue
    const filename =
      (it.file && it.file.name) ||
      (it.serverUrl ? `ref-${i + 1}.jpg` : `ref-${i + 1}.png`)
    imgs.push({ filename, blob, mime: blob.type || "image/jpeg" })
    names.push(filename)
  }
  return {
    toolKey: TOOL_KEY,
    scalars: opts.scalars,
    uploadedFilenames: {},
    multiUploadedFilenames: names.length ? { refImages: names } : {},
    multiUploadedImages: imgs.length ? { refImages: imgs } : {},
    prompt: opts.prompt,
  }
}

/** 同会话内存缓存：localStorage 会剥 blob，点最近任务时优先从这里回填参考图 */
const freeformRefCache = new Map<string, SnapshotImage[]>()
/** 选图预上传 Promise，生成时优先 await，避免重复打上传 */
const preuploadById = new Map<string, Promise<string>>()

/** 模块级并发状态：切走工具会卸载组件，但云端任务仍在跑，不能丢 */
const globalRunningFfIds = new Set<string>()
const globalAbortByTask: Record<string, AbortController | null> = {}

function snapshotImagesToSlotItems(imgs: SnapshotImage[] | undefined | null): SlotItem[] {
  if (!imgs?.length) return []
  return imgs
    .filter((img) => img?.blob && img.blob.size >= 32)
    .map((img, i) => {
      const filename = img.filename || `ref-${i + 1}.png`
      const file = new File([img.blob], filename, {
        type: img.mime || img.blob.type || "image/png",
      })
      return {
        id: `restore-ref-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        previewUrl: URL.createObjectURL(file),
        file,
        serverUrl: undefined,
        status: "done" as const,
      }
    })
}

function restoreItemsFromSnapshot(snap?: ParamsSnapshot | null): SlotItem[] {
  return snapshotImagesToSlotItems(snap?.multiUploadedImages?.refImages)
}

async function loadFreeformRefItems(taskId: string, snap?: ParamsSnapshot | null): Promise<SlotItem[]> {
  // 1) 入参快照（内存里可能还带着 blob）
  let next = restoreItemsFromSnapshot(snap)
  if (next.length) return next

  // 2) 同会话缓存（生成一开始就写入）
  const cached = freeformRefCache.get(taskId)
  next = snapshotImagesToSlotItems(cached)
  if (next.length) return next

  // 3) IndexedDB：刚生成完可能还在写，短重试
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => window.setTimeout(r, 120 * attempt))
    }
    try {
      const stored = await listJobInputImages(taskId)
      next = snapshotImagesToSlotItems(stored)
      if (next.length) {
        freeformRefCache.set(taskId, stored)
        return next
      }
    } catch { /* ignore */ }
  }
  return []
}

/** 判断 dataURL 是否像「侧栏小缩略图」（绝不能当 2K 成片展示/下载） */
function isTinyThumbDataUrl(u: string): boolean {
  if (!u || !u.startsWith("data:")) return false
  // 我们侧栏缩略故意压到 ≤120KB；真成片 data 通常远更大
  if (u.length > 0 && u.length <= 140_000) {
    // 进一步：jpeg 小图 / 明确 thumb 标记
    if (/image\/(jpeg|jpg|webp)/i.test(u.slice(0, 40)) && u.length <= 140_000) return true
  }
  return false
}

/** 结果图去重：同一张图常同时有 dataURL / 远程 http / blob，只保留一份，并按生成张数截断
 *  硬规则：coverDataUrl / 侧栏小缩略图永远不算成片（否则会显示成 256×256） */
function pickUniqueResultUrls(
  item: LocalHistoryItem,
  opts?: { preferLocalBlobs?: string[] },
): string[] {
  const expected = Math.max(
    1,
    Math.min(
      8,
      Number.parseInt(String(item.scalars?.imageCount || item.paramsSnapshot?.scalars?.imageCount || "1"), 10) || 1,
    ),
  )

  const localBlobs = (opts?.preferLocalBlobs || []).filter(
    (u) => typeof u === "string" && !!u && (u.startsWith("blob:") || (u.startsWith("data:") && !isTinyThumbDataUrl(u))),
  )
  if (localBlobs.length) {
    return Array.from(new Set(localBlobs)).slice(0, expected)
  }

  // 1) 优先远程成片 http(s)（真 2K）
  const httpUrls = (item.images || [])
    .filter((u): u is string => typeof u === "string" && !!u && /^https?:\/\//i.test(u))
  if (httpUrls.length) {
    return Array.from(new Set(httpUrls)).slice(0, expected)
  }

  // 2) 大 dataURL 成片（排除 cover 缩略）
  const dataUrls = (item.imageDataUrls || [])
    .filter((u): u is string => typeof u === "string" && !!u && u.startsWith("data:") && !isTinyThumbDataUrl(u))
  if (dataUrls.length) {
    return Array.from(new Set(dataUrls)).slice(0, expected)
  }

  // 3) images 里的 blob（当前会话物化）
  const blobUrls = (item.images || [])
    .filter((u): u is string => typeof u === "string" && !!u && u.startsWith("blob:"))
  if (blobUrls.length) {
    return Array.from(new Set(blobUrls)).slice(0, expected)
  }

  // 4) coverUrl 仅当它是 http(s) 且不是 thumb 字段误用
  const cover = String(item.coverUrl || "")
  if (/^https?:\/\//i.test(cover)) return [cover]
  // 绝不返回 coverDataUrl（256 缩略）
  return []
}

function applyScalarsToForm(
  scalars: Record<string, string | boolean> | undefined,
  setters: {
    setModelFamily: (v: ModelFamily) => void
    setRes: (v: string) => void
    setRatio: (v: string) => void
    setImageCount: (v: string) => void
  },
) {
  if (!scalars) return
  const fam = String(scalars.modelFamily || "")
  if (fam) setters.setModelFamily(fam as ModelFamily)
  if (scalars.resolution) setters.setRes(String(scalars.resolution))
  if (scalars.aspectRatio) setters.setRatio(String(scalars.aspectRatio))
  if (scalars.imageCount != null && scalars.imageCount !== "") {
    setters.setImageCount(String(scalars.imageCount))
  }
}

const COUNT_OPTIONS = [
  { value: "1", label: "1张" },
  { value: "2", label: "2张" },
  { value: "3", label: "3张" },
  { value: "4", label: "4张" },
  { value: "6", label: "6张" },
  { value: "8", label: "8张" },
]

function formatUnitPrice(prev: {
  ok: boolean
  priceText?: string
  estimatedPrice?: number
  currency?: string
}): string {
  if (!prev.ok) return ""
  // 统一按积分展示：接口给的是金额，1 元 = 100 积分，不再显示 ¥。
  // 全球站模型返回的是美元（currency: USD），先折成人民币再换算，避免低报约 7 倍。
  if (typeof prev.estimatedPrice === "number" && Number.isFinite(prev.estimatedPrice)) {
    return `${toCredits(toCnyAmount(prev.estimatedPrice, prev.currency))} 积分 / 张`
  }
  if (prev.priceText) {
    let t = prev.priceText.trim()
    // 部分接口文案带 {price} 占位，没有数字时不算有效单价
    if (!t || t.includes("{price}")) return ""
    t = t.replace(/[¥￥]\s*/g, "")
    if (/\/\s*张/.test(t)) return t
    return `${t} / 张`
  }
  return ""
}

function getModelDef(family: ModelFamily): ModelDef {
  return MODEL_DEFS.find((m) => m.value === family) || MODEL_DEFS[0]
}

function dynamicModelDef(model: RunningHubAiImageModel | null): ModelDef {
  const ratios = model?.parameters.find((p) => p.key === "aspectRatio")?.options?.map((p) => p.value) || []
  const resolutions = model?.parameters.find((p) => p.key === "resolution")?.options
  const imageField = model?.imageField === "imageUrl" ? "imageUrl" : "imageUrls"
  return {
    value: model?.id || "",
    label: model?.displayName || "未选择模型",
    textSlug: model?.id || "",
    imageSlug: model?.id,
    supportsResolution: !!resolutions?.length,
    // 全能图片V3 的分辨率档位是大写 1K/2K/4K/8K，不能走通用的小写收口
    sizeMode: /nano-banana-3/i.test(String(model?.id || "")) ? "nanoV3" : "aspectRatio",
    resolutions,
    ratios: withAutoImageRatio(ratios),
    maxRefImages: model?.maxImages || 1,
    imageField,
    showRatio: ratios.length > 0,
  }
}

function buildSchemaRequestBody(
  model: RunningHubAiImageModel,
  text: string,
  imageUrls: string[],
  ratio: string,
  resolution: string,
  count: number,
): { body: Record<string, unknown>; missing: string[] } {
  const body: Record<string, unknown> = { page: TOOL_KEY }
  const supports = (key: string) => modelSupports(model, key)
  const isGptImage26 = runowModelSpec(model.id)?.style === "gptImage26"
  const params = model.parameters
  for (const param of params) {
    if (param.defaultValue !== undefined && param.type !== "images") body[param.key] = param.defaultValue
  }
  const set = (key: string, value: unknown) => { if (supports(key)) body[key] = value }
  const autoRatio = isAutoImageRatio(ratio)
  set("prompt", text)
  if (!autoRatio) {
    set("aspectRatio", ratio)
    set("aspect_ratio", ratio)
  } else {
    // 智能：比例参数全部留空，让模型跟随参考图 / 自行决定画幅
    delete body.aspectRatio
    delete body.aspect_ratio
    delete body.width
    delete body.height
    delete body.size
  }
  // Seedream 的 4k 不在 resolution 枚举里（会被后端静默回退成 2k）。
  // 统一用 creativeResolutionParams：4k → resolution:"empty" + width/height，
  // 其余档位仍走 resolution。同一转换供询价与提交共用，保证所见即所扣。
  // 智能时不强制比例（forceAspectRatio=false），沿用分辨率预设跟随输入图。
  const resParams = creativeResolutionParams(
    resolution,
    autoRatio ? "3:4" : ratio,
    model.id,
    !autoRatio,
  )
  set("resolution", resParams.resolution)
  if (typeof resParams.width === "number") {
    set("width", resParams.width)
    set("height", resParams.height)
  } else if (!autoRatio && !isGptImage26) {
    set("width", ratioToSeedreamSize(ratio, resolution).width)
    set("height", ratioToSeedreamSize(ratio, resolution).height)
  }
  set("n", count)
  set("count", count)
  set("imageNum", String(count))
  if (isGptImage26) set("size", resParams.size)
  else if (!autoRatio) set("size", qwenSizeFromRatioAndRes(ratio, resolution))
  const media = model.source.media_params || []
  const image = media.find((item) => item.type === "image")
  if (image && imageUrls.length) {
    body[image.name] = image.multiple ? imageUrls.slice(0, model.maxImages) : imageUrls.slice(0, 1)
  }
  const missing = params
    .filter((param) => param.required && param.key !== "prompt" && param.type !== "images" && body[param.key] == null)
    .map((param) => param.label)
  if (image?.required && !imageUrls.length) missing.push(image.name)
  return { body, missing }
}

interface Props {
  p: WorkbenchProps
}

export function FreeformGenTool({ p }: Props) {
  const cost = useCostConfirm()
  const limitGate = useImageLimitGate()
  const [items, setItems] = useState<SlotItem[]>([])
  const [promptMentionIds, setPromptMentionIds] = useState<string[]>([])
  // 提示词引用的语义顺序独立于缩略图当前顺序，支持「新图替换旧图位置」后继续引用原编号。
  const mentionBindingIdsRef = useRef<string[]>([])
  const newlyUploadedIdsRef = useRef<Set<string>>(new Set())
  const updatePromptMentionIds = useCallback((ids: string[]) => {
    mentionBindingIdsRef.current = ids.slice()
    setPromptMentionIds(ids.slice())
  }, [])
  const [prompt, setPromptText] = useState("")
  const clearPromptRef = useRef<(() => void) | null>(null)
  const undoPromptRef = useRef<(() => void) | null>(null)
  const [canUndoPrompt, setCanUndoPrompt] = useState(false)
  const registerPromptClear = useCallback((fn: (() => void) | null) => {
    clearPromptRef.current = fn
  }, [])
  const registerPromptUndo = useCallback((fn: (() => void) | null) => {
    undoPromptRef.current = fn
  }, [])
  const replacePromptRef = useRef<((next: string) => void) | null>(null)
  const registerPromptReplace = useCallback((fn: ((next: string) => void) | null) => {
    replacePromptRef.current = fn
  }, [])
  const [promptOptimizing, setPromptOptimizing] = useState(false)
  const [promptOptDone, setPromptOptDone] = useState(false)
  const [promptOptError, setPromptOptError] = useState<string | null>(null)
  const promptOptTimerRef = useRef<number | null>(null)

  // 渠道固定 RunningHub AI：旧版的「API 渠道」切换已废弃，不再跟随外部平台设置
  const channelId = RH_CHANNEL_ID
  const isExternalChannel = false
  const channelProviders = useMemo(() => {
    // 仅用于兜底读取平台信息；正常走 RunningHub 内置渠道，不会用到
    const fromP = ((p as any)?.providerList as Provider[] | undefined) || null
    const list = Array.isArray(fromP) && fromP.length ? fromP : loadProviders()
    return list.filter((x) => x && x.id)
  }, [p])
  const activeChannelProvider = useMemo(
    () => channelProviders.find((x) => x.id === channelId) || null,
    [channelProviders, channelId],
  )

  // 内置渠道默认：seedream5.5（CN 站标准模型，1K/1.5K ¥0.13、2K ¥0.23 + 输入图 ¥0.05）
  const [modelFamily, setModelFamily] = useState<ModelFamily>(
    freeformRhModels()[0]?.id || "seedream-v5.5-image-to-image",
  )
  const [rhModels, setRhModels] = useState<RunningHubAiImageModel[]>([])
  const [rhModelsLoading, setRhModelsLoading] = useState(true)
  const [rhModelsError, setRhModelsError] = useState("")
  /** 后端是否已配置 runow 网页令牌（决定全能图片系列走 CN 网页通道还是标准 API） */
  const [runowReady, setRunowReady] = useState(false)
  /** 外部渠道当前模型 id（来自平台 imageModels） */
  const [externalModelId, setExternalModelId] = useState<string>("")

  // RunningHub AI 模型由目录决定；目录未加载前不猜测默认模型。
  const [resolution, setRes] = useState("2k")
  const [aspectRatio, setRatio] = useState(AUTO_RATIO)
  const [imageCount, setImageCount] = useState("1")
  // 一句话改图走 API 渠道，与本地 Comfy 工作流排队完全隔离；平台侧可高并发
  const FF_MAX_CONCURRENT = 100
  // 与模块级共享：切工具卸载后，其它单仍可完成并 patch 历史
  const runningFfIdsRef = useRef<Set<string>>(globalRunningFfIds)
  const abortByTaskRef = useRef<Record<string, AbortController | null>>(globalAbortByTask)
  const previewTaskIdRef = useRef<string | null>(null)
  /** 点最近任务异步回填的序号锁：后点的一定赢，防止旧任务结果盖住当前预览 */
  const restoreSeqRef = useRef(0)
  /** 必须用 state 存 running id 列表，仅 ref 不会触发重渲染 → 右侧不显示生成中/计时 */
  const [runningFfIds, setRunningFfIds] = useState<string[]>(() => Array.from(globalRunningFfIds))
  const runStartedAtRef = useRef<Record<string, number>>({})
  const syncRunningUi = () => {
    setRunningFfIds(Array.from(runningFfIdsRef.current))
  }
  const addRunningFf = (id: string) => {
    runningFfIdsRef.current.add(id)
    runStartedAtRef.current[id] = Date.now()
    syncRunningUi()
  }
  const removeRunningFf = (id: string) => {
    runningFfIdsRef.current.delete(id)
    delete abortByTaskRef.current[id]
    delete runStartedAtRef.current[id]
    syncRunningUi()
  }
  const markPreviewTask = (id: string | null) => {
    // 切换预览目标时递增序号，作废进行中的旧回填
    if (previewTaskIdRef.current !== id) {
      restoreSeqRef.current += 1
    }
    previewTaskIdRef.current = id
    setResultTaskId(id)
  }
  const isViewingTask = (taskId: string, seq: number) =>
    previewTaskIdRef.current === taskId && restoreSeqRef.current === seq
  const [elapsedSec, setElapsed] = useState(0)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [resultOutputs, setResultOutputs] = useState<Array<{ url: string; status?: "pending" | "processing" | "done" }>>([])
  const [resultTaskId, setResultTaskId] = useState<string | null>(null)
  /** 新建对话：进入空白欢迎态（和「格调大师」一样），此时不显示历史轮次 */
  const [freshChat, setFreshChat] = useState(false)
  /** 新会话的起始时间：只显示这之后产生的轮次，旧会话留在左侧列表里 */
  const [chatStartedAt, setChatStartedAt] = useState<number | null>(null)
  /** 点左侧历史卡片后要定位到的轮次 id */
  const [scrollTargetId, setScrollTargetId] = useState<string | null>(null)
  /** 正在高亮的轮次（定位后闪一下，提示用户到了哪一条） */
  const [highlightTurnId, setHighlightTurnId] = useState<string | null>(null)
  /** 左侧历史列表里被点开的那条（显示「当前」角标） */
  const [activeCardId, setActiveCardId] = useState<string | null>(null)
  const [jobDisplayStatus, setJobDisplayStatus] = useState("")
  const [unitPriceText, setUnitPriceText] = useState<string>("")
  /** 真实询价的数值单价（CNY/张），用于按张数算本次总消耗；非 RunningHub 渠道为 null */
  const [unitPriceValue, setUnitPriceValue] = useState<number | null>(null)
  const priceAbortRef = useRef<AbortController | null>(null)
  const [promptCopied, setPromptCopied] = useState(false)
  const promptCopiedTimerRef = useRef<number | null>(null)

  // 全局计时：按「当前预览任务」的开跑时间刷新，保证右侧已用时一直跳
  useEffect(() => {
    if (!resultTaskId || !runningFfIds.includes(resultTaskId)) {
      return
    }
    const tick = window.setInterval(() => {
      const started = runStartedAtRef.current[resultTaskId]
      if (started) setElapsed(Math.floor((Date.now() - started) / 1000))
    }, 500)
    // 立即刷一次，避免等半秒才显示
    const started = runStartedAtRef.current[resultTaskId]
    if (started) setElapsed(Math.floor((Date.now() - started) / 1000))
    return () => window.clearInterval(tick)
  }, [resultTaskId, runningFfIds])

  const externalModels = useMemo(
    () => listExternalImageModels(activeChannelProvider),
    [activeChannelProvider],
  )
  // 切换渠道时：外部渠道自动选第一个模型；内置保持当前 family
  useEffect(() => {
    if (!isExternalChannel) return
    if (!externalModels.length) {
      setExternalModelId("")
      return
    }
    if (!externalModels.some((m) => m.value === externalModelId)) {
      setExternalModelId(externalModels[0].value)
    }
  }, [isExternalChannel, externalModels, externalModelId])

  useEffect(() => {
    // 内置 RunningHub 渠道的模型目录按要求固定为五个短名，
    // 每个短名映射到后端 allowlist 里的真实 slug（见 config/creativeModels.ts）。
    setRhModels(freeformRhModels())
    setRhModelsError("")
    setRhModelsLoading(false)
  }, [])

  useEffect(() => {
    let alive = true
    refreshRunowStatus().then((ok) => {
      if (alive) setRunowReady(ok)
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (isExternalChannel || !rhModels.length) return
    if (!rhModels.some((model) => model.id === modelFamily)) setModelFamily(rhModels[0].id)
  }, [isExternalChannel, modelFamily, rhModels])

  const rhModel = useMemo(
    () => rhModels.find((model) => model.id === modelFamily) || rhModels[0] || null,
    [rhModels, modelFamily],
  )
  const modelDef = useMemo(() => isExternalChannel ? getModelDef(modelFamily) : dynamicModelDef(rhModel), [isExternalChannel, modelFamily, rhModel])
  const maxImages = isExternalChannel ? 10 : modelDef.maxRefImages
  const hasImages = items.some((it) => it.file || it.serverUrl)
  const countNum = Math.max(1, Math.min(8, Number.parseInt(imageCount, 10) || 1))
  const modelSlug = useMemo(() => {
    if (isExternalChannel) return externalModelId || ""
    return rhModel?.id || ""
  }, [isExternalChannel, externalModelId, rhModel])

  // 记住当前实时单价（元/张）：内置渠道用真实询价，外部渠道用模型参考价，
  // 两者都要记，否则消耗记录永远算不出金额。
  useEffect(() => {
    if (unitPriceValue == null) return
    rememberToolQuote("freeform-gen", { unitPrice: unitPriceValue, model: modelSlug || undefined })
  }, [isExternalChannel, unitPriceValue, modelSlug])

  // 切换模型时裁剪参考图数量，并校正比例 / 分辨率是否仍合法
  useEffect(() => {
    setItems((prev) => {
      if (prev.length <= maxImages) return prev
      return prev.slice(0, maxImages)
    })
    const allowedRatios = withAutoImageRatio(isExternalChannel ? EXTERNAL_RATIOS : modelDef.ratios)
    if (!allowedRatios.includes(aspectRatio)) {
      setRatio(AUTO_RATIO)
    }
    if (isExternalChannel) {
      // 外部渠道统一 1k/2k/4k；从 MJ「否」/ 千问「标准」切来时归位
      if (!["1k", "2k", "4k"].includes(resolution)) setRes("2k")
      return
    }
    const allowedRes = modelDef.resolutions?.map((r) => r.value)
    if (allowedRes && allowedRes.length && !allowedRes.includes(resolution)) {
      const prefer =
        allowedRes.includes("off") ? "off"
        : allowedRes.includes("standard") ? "standard"
        : allowedRes.includes("2k") ? "2k"
        // 全能图片V3 的档位是大写 2K，别一路掉到 1K
        : (allowedRes.find((v) => /^2k$/i.test(v)) || allowedRes[0])
      setRes(prefer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelFamily, maxImages, isExternalChannel, modelDef.ratios, modelDef.resolutions, aspectRatio, resolution])

  // 挂载：同步模块级并发；对「仍有云端 jobId」的任务自动 resume，绝不要标成用户「已取消」
  useEffect(() => {
    runningFfIdsRef.current = globalRunningFfIds
    abortByTaskRef.current = globalAbortByTask
    setRunningFfIds(Array.from(globalRunningFfIds))

    const resumeOne = async (h: LocalHistoryItem) => {
      const jobId = String((h as any).aigcJobId || "").trim()
      if (!jobId) return
      if (globalRunningFfIds.has(h.id)) return
      const ctrl = new AbortController()
      globalAbortByTask[h.id] = ctrl
      abortByTaskRef.current[h.id] = ctrl
      globalRunningFfIds.add(h.id)
      runningFfIdsRef.current = globalRunningFfIds
      setRunningFfIds(Array.from(globalRunningFfIds))
      runStartedAtRef.current[h.id] = Date.now()
      p.patchGenHistory?.(h.id, {
        status: "running",
        statusMessage: "正在恢复生成进度…",
      })
      if (!previewTaskIdRef.current || previewTaskIdRef.current === h.id) {
        markPreviewTask(h.id)
        setJobDisplayStatus("正在恢复生成进度…")
        setErrorMsg(null)
        setElapsed(0)
      }
      try {
        const model = String((h as any).aigcModel || h.scalars?.modelSlug || "").trim() || undefined
        const res = await resumeAigcJob(
          { jobId, model },
          {
            signal: ctrl.signal,
            region: creativeAigcRegionFor(model || ""),
            apiKey: creativeAigcKeyFor(model || "", loadRhConfig()),
          },
        )
        if (ctrl.signal.aborted) return
        if (res.status !== "success") {
          const msg = formatAigcFailureMessage(res)
          const isAbort =
            res.errorKind === "aborted" || /aborted|已取消/i.test(String((res as any).error || msg))
          p.patchGenHistory?.(h.id, {
            status: isAbort ? "cancelled" : "failed",
            statusMessage: isAbort ? "已取消" : (msg || "恢复进度失败，请重新生成"),
          })
          if (previewTaskIdRef.current === h.id) {
            setJobDisplayStatus(isAbort ? "已取消" : "失败")
            setErrorMsg(isAbort ? "已取消生成" : (msg || "恢复进度失败，请重新生成"))
          }
          return
        }
        const rawUrls = [
          res.url,
          ...((res.outputs || []).map((o: any) => o?.url)),
        ].filter((u): u is string => typeof u === "string" && !!u)
        const urls = Array.from(new Set(rawUrls)).filter(Boolean)
        if (!urls.length) {
          p.patchGenHistory?.(h.id, {
            status: "failed",
            statusMessage: "生成完成但没有图片，请重新生成",
          })
          if (previewTaskIdRef.current === h.id) {
            setJobDisplayStatus("失败")
            setErrorMsg("生成完成但没有图片，请重新生成")
          }
          return
        }
        p.patchGenHistory?.(h.id, {
          status: "succeeded",
          statusMessage: undefined,
          images: urls,
          coverUrl: urls[0],
          hasResult: true,
          resultCount: urls.length,
          unread: true,
          aigcJobId: jobId,
          aigcModel: model,
        } as any)
        if (previewTaskIdRef.current === h.id) {
          setResultUrl(urls[0])
          setResultOutputs(urls.map((url) => ({ url, status: "done" as const })))
          setJobDisplayStatus("已完成")
          setErrorMsg(null)
        }
        try {
          for (const url of urls.slice(0, 4)) {
            const got = await materializeResultUrl(url)
            if (got.blob) {
              await saveGeneratedImage({
                blob: got.blob,
                url,
                jobId: h.id,
                toolKey: TOOL_KEY,
                name: h.title || "一句话改图",
                prompt: h.prompt || "",
                scalars: h.scalars || {},
                paramsSnapshot: h.paramsSnapshot,
              })
            }
          }
        } catch { /* ignore */ }
        try { window.dispatchEvent(new Event("gen-history-updated")) } catch { /* ignore */ }
      } catch (e) {
        if (ctrl.signal.aborted) return
        const msg = friendlyFreeformError(e)
        p.patchGenHistory?.(h.id, {
          status: "failed",
          statusMessage: msg,
        })
        if (previewTaskIdRef.current === h.id) {
          setJobDisplayStatus("失败")
          setErrorMsg(msg)
        }
      } finally {
        globalRunningFfIds.delete(h.id)
        delete globalAbortByTask[h.id]
        delete abortByTaskRef.current[h.id]
        runningFfIdsRef.current = globalRunningFfIds
        setRunningFfIds(Array.from(globalRunningFfIds))
        delete runStartedAtRef.current[h.id]
      }
    }

    const cleanOrResume = () => {
      try {
        const list = p.genHistory || []
        for (const h of list) {
          if (h.toolKey !== TOOL_KEY) continue
          if (h.status !== "running" && h.status !== "queued") continue
          if (globalRunningFfIds.has(h.id)) continue
          const realImg = Boolean(
            (h.images || []).some((u) => typeof u === "string" && u.length > 8) ||
              (h.imageDataUrls || []).some((u) => typeof u === "string" && u.length > 8),
          )
          if (realImg) {
            p.patchGenHistory?.(h.id, { status: "succeeded", statusMessage: undefined })
            continue
          }
          const jobId = String((h as any).aigcJobId || "").trim()
          if (jobId) {
            void resumeOne(h)
            continue
          }
          // 无云端 job、本会话 runner 也丢了：标失败中断，绝不写「已取消」
          p.patchGenHistory?.(h.id, {
            status: "failed",
            statusMessage: "刷新后进度已中断，请重新生成",
          })
        }
      } catch { /* ignore */ }
    }
    cleanOrResume()
    const t1 = window.setTimeout(cleanOrResume, 400)
    const t2 = window.setTimeout(cleanOrResume, 1200)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const readPendingImportPrompt = useCallback((): string => {
    try {
      return String(
        (window as any).__freeform_import_prompt ||
          sessionStorage.getItem("freeform_import_prompt") ||
          "",
      ).trim()
    } catch {
      return ""
    }
  }, [])

  const shouldKeepImportPrompt = useCallback((): boolean => {
    try {
      if ((window as any).__freeform_import_keep_prompt) return true
      if (sessionStorage.getItem("freeform_import_keep_prompt") === "1") return true
    } catch {
      /* ignore */
    }
    return Boolean(readPendingImportPrompt())
  }, [readPendingImportPrompt])

  const applyImportPromptText = useCallback((raw: string) => {
    const text = String(raw || "").trim()
    if (!text) return false
    setPromptText(text)
    try {
      const anyWin = window as any
      if (typeof anyWin.__freeform_set_prompt === "function") {
        anyWin.__freeform_set_prompt(text)
      }
    } catch {
      /* ignore */
    }
    return true
  }, [])

  // 从其它工具「送至：一句话改图」：新建空白任务，只放送过来的参考图；
  // 若同时带了聊天提示词，绝不能清空（二次 import 事件很容易把刚写入的字抹掉）
  const importPendingFiles = useCallback(() => {
    const flag = (() => {
      try { return sessionStorage.getItem("freeform_import") === "1" } catch { return false }
    })()
    const replace = (() => {
      try {
        if ((window as any).__freeform_import_replace) return true
        if (sessionStorage.getItem("freeform_import_replace") === "1") return true
      } catch { /* ignore */ }
      return false
    })()
    const incomingRaw = (window as any).__freeform_import_files
    const incomingIsArray = Array.isArray(incomingRaw)
    const incoming = incomingIsArray ? (incomingRaw as File[]) : undefined

    // 事件早到、文件尚未写入：只补提示词，不清 flag，等后续带文件的事件
    if (!incomingIsArray) {
      const onlyPrompt = readPendingImportPrompt()
      if (onlyPrompt) applyImportPromptText(onlyPrompt)
      return false
    }

    // 图片准备可能经过异步压缩。开始导入时锁定本次聊天提示词，避免缓存先被
    // 定时清理，随后异步回调误以为是纯送图并把刚传入的提示词清空。
    const importedPrompt = readPendingImportPrompt()
    const keepImportedPrompt = shouldKeepImportPrompt()

    const take = (incoming || [])
      .filter((f): f is File => {
        if (!(f instanceof File) || f.size < 32) return false
        // 有 type 时必须是图片；无 type（部分 canvas 导出）也放行
        return !f.type || f.type.startsWith("image/")
      })
      .slice(0, Math.max(1, maxImages))

    // 显式空数组 + replace：清掉旧参考图（聊天只送文案时不能沿用上次的图）
    if (!take.length && !replace && !flag) {
      const onlyPrompt = readPendingImportPrompt()
      if (onlyPrompt) applyImportPromptText(onlyPrompt)
      return false
    }

    try {
      if (flag) sessionStorage.removeItem("freeform_import")
      sessionStorage.removeItem("freeform_import_replace")
      sessionStorage.removeItem("freeform_import_count")
    } catch { /* ignore */ }
    ;(window as any).__freeform_import_files = undefined
    ;(window as any).__freeform_import_replace = false

    // 「送至」新建任务：不取消后台并发中的其它单，只解绑预览
    markPreviewTask(null)

    const applyImported = (files: File[]) => {
      setFreshChat(false)
      updatePromptMentionIds([])
      newlyUploadedIdsRef.current.clear()
      const next = files.map((file) => ({
        id: `ff-import-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        previewUrl: URL.createObjectURL(file),
        file,
        status: "done" as const,
      }))
      setItems(next)
      // 聊天「图+文」同送：立刻写入提示词；纯送图才清空
      if (importedPrompt) {
        applyImportPromptText(importedPrompt)
        updatePromptMentionIds(mentionIdsFromPrompt(importedPrompt, next))
      } else if (!keepImportedPrompt) {
        setPromptText("")
        updatePromptMentionIds([])
        try {
          clearPromptRef.current?.()
        } catch { /* ignore */ }
      } else {
        updatePromptMentionIds([])
      }

      // 清空结果区，等价于「新建任务」
      markPreviewTask(null)
      setElapsed(0)
      setErrorMsg(null)
      setResultUrl(null)
      setResultOutputs([])
      setJobDisplayStatus("")
    }

    if (!take.length) {
      applyImported([])
      return true
    }

    // 超限图弹窗压缩后再写入（绘蛙式）
    void (async () => {
      const prepared = await limitGate.prepare(take)
      if (!prepared) return
      applyImported(prepared)
    })()
    return true
  }, [applyImportPromptText, limitGate.prepare, maxImages, p, readPendingImportPrompt, shouldKeepImportPrompt])

  useEffect(() => {
    // 挂载后连试几次：跨工具切页时事件可能早于 listener
    importPendingFiles()
    const t1 = window.setTimeout(() => { importPendingFiles() }, 50)
    const t2 = window.setTimeout(() => { importPendingFiles() }, 200)
    const t3 = window.setTimeout(() => { importPendingFiles() }, 500)
    window.addEventListener("freeform_import", importPendingFiles as EventListener)
    window.addEventListener("freeform_import_request", importPendingFiles as EventListener)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.clearTimeout(t3)
      window.removeEventListener("freeform_import", importPendingFiles as EventListener)
      window.removeEventListener("freeform_import_request", importPendingFiles as EventListener)
    }
  }, [importPendingFiles])

  // 对外暴露：聊天/其它页可强制写入提示词（contentEditable 同步依赖 value）
  useEffect(() => {
    const anyWin = window as any
    anyWin.__freeform_set_prompt = (text: string) => {
      const next = String(text || "").trim()
      if (!next) return
      setPromptText(next)
    }
    return () => {
      try {
        if (anyWin.__freeform_set_prompt) delete anyWin.__freeform_set_prompt
      } catch {
        /* ignore */
      }
    }
  }, [])

  // 从 AI 聊天等「送到一句话改图」带入提示词
  useEffect(() => {
    const clearPendingPrompt = () => {
      try {
        ;(window as any).__freeform_import_prompt = undefined
        ;(window as any).__freeform_import_keep_prompt = false
        sessionStorage.removeItem("freeform_import_prompt")
        sessionStorage.removeItem("freeform_import_keep_prompt")
      } catch {
        /* ignore */
      }
    }
    const applyPrompt = () => {
      const text = readPendingImportPrompt()
      if (!text) return
      applyImportPromptText(text)
      // 晚一点再清缓存：等多次 import 图片事件跑完，避免二次 import 把字抹掉
      window.setTimeout(() => {
        // 若仍是同一段待写入文案，再清；中途又送来新文案则保留
        const still = readPendingImportPrompt()
        if (still === text) clearPendingPrompt()
      }, 1200)
    }
    applyPrompt()
    const timers = [50, 120, 280, 500, 900, 1400].map((ms) => window.setTimeout(applyPrompt, ms))
    window.addEventListener("freeform_import_prompt", applyPrompt as EventListener)
    return () => {
      timers.forEach((id) => window.clearTimeout(id))
      window.removeEventListener("freeform_import_prompt", applyPrompt as EventListener)
    }
  }, [applyImportPromptText, readPendingImportPrompt])


  // 最近任务 / 历史：回填一句话改图本地表单（参数 + 参考图 + 结果）
  useEffect(() => {
    const onRestore = (ev: Event) => {
      const item = (ev as CustomEvent<LocalHistoryItem>).detail
      if (!item || item.toolKey !== TOOL_KEY) return

      const restoreId = item.id
      // 点开历史卡片：退出「新建对话」的空白欢迎态，回到会话视图
      setFreshChat(false)
      setChatStartedAt(null)
      try { p.markHistoryRead?.(restoreId) } catch { /* ignore */ }
      // 立刻锁定当前预览目标并作废上一次异步回填
      restoreSeqRef.current += 1
      const seq = restoreSeqRef.current
      previewTaskIdRef.current = restoreId
      setResultTaskId(restoreId)

      applyScalarsToForm(item.scalars || item.paramsSnapshot?.scalars, {
        setModelFamily,
        setRes,
        setRatio,
        setImageCount,
      })
      setPromptText(item.prompt || item.paramsSnapshot?.prompt || "")

      // 先清空结果区，避免短暂显示上一条任务的人物/成片
      setResultUrl(null)
      setResultOutputs([])
      setErrorMsg(null)
      setElapsed(0)
      const thisIsRunning = runningFfIdsRef.current.has(restoreId)
      if (thisIsRunning) {
        setJobDisplayStatus("生成中…")
      } else if (item.status === "failed") {
        setJobDisplayStatus("失败")
      } else if (item.status === "cancelled") {
        const msg = String(item.statusMessage || "")
        if (/刷新|中断|断开|接回/.test(msg)) setJobDisplayStatus("已中断")
        else setJobDisplayStatus("已取消")
      } else if (
        (item.images || []).some((u) => typeof u === "string" && u.length > 8) ||
        (item.imageDataUrls || []).some((u) => typeof u === "string" && u.length > 8)
      ) {
        setJobDisplayStatus("加载结果…")
      } else if (item.status === "running" || item.status === "queued") {
        setJobDisplayStatus("已中断")
      } else {
        setJobDisplayStatus("")
      }

      // 参考图 + 成片：快照 → 内存缓存 → IndexedDB（带短重试）；全程校验仍在看同一任务
      void (async () => {
        const stillHere = () => isViewingTask(restoreId, seq)

        const nextItems = await loadFreeformRefItems(restoreId, item.paramsSnapshot)
        if (!stillHere()) return
        setItems(nextItems)
        updatePromptMentionIds(
          mentionIdsFromPrompt(item.prompt || item.paramsSnapshot?.prompt || "", nextItems),
        )

        // 成片：只取当前任务自己的结果，按 imageCount 截断
        const expectedCount = Math.max(
          1,
          Math.min(
            8,
            Number.parseInt(
              String(item.scalars?.imageCount || item.paramsSnapshot?.scalars?.imageCount || "1"),
              10,
            ) || 1,
          ),
        )
        // 优先用事件里这份 item 的结果；再与 genHistory 里同 id 合并（避免侧栏合并脏数据）
        const liveMatch = (p.genHistory || []).find((h) => h.id === restoreId && h.toolKey === TOOL_KEY)
        const sourceItem: LocalHistoryItem = liveMatch
          ? {
              ...item,
              ...liveMatch,
              id: restoreId,
              // 成片字段：两边都有时优先「http 成片更多」的那份，且绝不用别的任务
              images: (() => {
                const a = (item.images || []).filter((u) => typeof u === "string" && u.length > 8)
                const b = (liveMatch.images || []).filter((u) => typeof u === "string" && u.length > 8)
                const score = (arr: string[]) =>
                  arr.filter((u) => /^https?:\/\//i.test(u)).length * 10 + arr.length
                return (score(b) >= score(a) ? b : a).slice(0, expectedCount)
              })(),
              imageDataUrls: (() => {
                const a = (item.imageDataUrls || []).filter(
                  (u) => typeof u === "string" && u.startsWith("data:") && u.length > 140_000,
                )
                const b = (liveMatch.imageDataUrls || []).filter(
                  (u) => typeof u === "string" && u.startsWith("data:") && u.length > 140_000,
                )
                return (b.length >= a.length ? b : a).slice(0, expectedCount)
              })(),
              coverUrl: liveMatch.coverUrl || item.coverUrl,
              coverDataUrl: undefined, // 回填结果区绝不用侧栏缩略
            }
          : { ...item, coverDataUrl: undefined }

        const instantUrls = pickUniqueResultUrls(sourceItem)
        if (!stillHere()) return

        if (instantUrls.length) {
          setResultUrl(instantUrls[0])
          setResultOutputs(instantUrls.map((url) => ({ url, status: "done" as const })))
          setJobDisplayStatus(sourceItem.status === "failed" ? "失败" : "已完成")
          setErrorMsg(sourceItem.status === "failed" ? (sourceItem.statusMessage || null) : null)
        } else if (sourceItem.status === "running" && runningFfIdsRef.current.has(restoreId)) {
          setResultUrl(null)
          setResultOutputs([])
          setJobDisplayStatus("生成中…")
          setErrorMsg(null)
        } else if (sourceItem.status === "running" || sourceItem.status === "queued") {
          const hasAny =
            (sourceItem.images || []).some((u) => typeof u === "string" && u.length > 8) ||
            (sourceItem.imageDataUrls || []).some((u) => typeof u === "string" && u.length > 8)
          if (hasAny) {
            setJobDisplayStatus("已完成")
            setErrorMsg(null)
            p.patchGenHistory?.(restoreId, { status: "succeeded", statusMessage: undefined })
          } else if (runningFfIdsRef.current.has(restoreId)) {
            setResultUrl(null)
            setResultOutputs([])
            setJobDisplayStatus("生成中…")
            setErrorMsg(null)
          } else if (String((sourceItem as any).aigcJobId || "").trim()) {
            setResultUrl(null)
            setResultOutputs([])
            setJobDisplayStatus("正在恢复生成进度…")
            setErrorMsg(null)
            p.patchGenHistory?.(restoreId, {
              status: "running",
              statusMessage: "正在恢复生成进度…",
            })
          } else {
            setResultUrl(null)
            setResultOutputs([])
            setJobDisplayStatus("已中断")
            setErrorMsg("刷新后进度已中断，请重新点生成")
            p.patchGenHistory?.(restoreId, {
              status: "failed",
              statusMessage: "刷新后进度已中断，请重新生成",
            })
          }
        } else if (sourceItem.status === "failed" || sourceItem.status === "cancelled") {
          setResultUrl(null)
          setResultOutputs([])
          const userCancelled =
            sourceItem.status === "cancelled" &&
            !/刷新|中断|断开|接回/.test(String(sourceItem.statusMessage || ""))
          setErrorMsg(
            sourceItem.statusMessage ||
              (userCancelled ? "已取消" : "该次生成失败"),
          )
          setJobDisplayStatus(userCancelled ? "已取消" : "失败")
        } else {
          setResultUrl(null)
          setResultOutputs([])
          setErrorMsg(null)
          setJobDisplayStatus(instantUrls.length ? "已完成" : "加载结果…")
        }

        // 后台：仅加载「本任务 jobId」的本地成片；没有再 materialize 本任务远程链
        let resultUrls: string[] = [...instantUrls]
        const canShow = (u: string) =>
          new Promise<boolean>((resolve) => {
            const im = new Image()
            im.onload = () => resolve(true)
            im.onerror = () => resolve(false)
            im.src = u
          })

        const hasStableData = resultUrls.some((u) => u.startsWith("data:") && !isTinyThumbDataUrl(u))
        if (!hasStableData) {
          for (
            let attempt = 0;
            attempt < 4 && !resultUrls.some((u) => u.startsWith("blob:") || (u.startsWith("data:") && !isTinyThumbDataUrl(u)));
            attempt++
          ) {
            if (!stillHere()) return
            if (attempt > 0) {
              await new Promise((r) => window.setTimeout(r, 180 * attempt))
            }
            try {
              // 严格按 restoreId 取成片，绝不混其它任务
              const outs = await listJobGeneratedImages(restoreId)
              if (!stillHere()) return
              if (outs.length) {
                const local = outs
                  .filter((img) => img?.blob && img.blob.size >= 32)
                  .slice(0, expectedCount)
                  .map((img) => URL.createObjectURL(img.blob))
                if (local.length) {
                  resultUrls = local
                  break
                }
              }
            } catch {
              /* ignore */
            }
          }
        }

        if (!stillHere()) return

        if (!resultUrls.length) {
          const candidates = pickUniqueResultUrls(sourceItem)
          for (const u of candidates) {
            if (!stillHere()) return
            if (resultUrls.length >= expectedCount) break
            if (/^https?:\/\//i.test(u)) {
              try {
                const local = await materializeResultUrl(u, { timeoutMs: 4500 })
                if (!stillHere()) return
                if (local.displayUrl) {
                  const ok = await canShow(local.displayUrl)
                  if (!stillHere()) return
                  if (ok) {
                    resultUrls.push(local.displayUrl)
                    continue
                  }
                }
              } catch {
                /* fallthrough */
              }
            }
            const ok = await canShow(u)
            if (!stillHere()) return
            if (ok) resultUrls.push(u)
          }
        }

        if (!stillHere()) return
        resultUrls = Array.from(new Set(resultUrls)).slice(0, expectedCount)

        if (resultUrls.length) {
          setResultUrl(resultUrls[0])
          setResultOutputs(resultUrls.map((url) => ({ url, status: "done" as const })))
          setJobDisplayStatus(sourceItem.status === "failed" ? "失败" : "已完成")
          setErrorMsg(sourceItem.status === "failed" ? (sourceItem.statusMessage || null) : null)
        } else if (
          sourceItem.status !== "running" &&
          sourceItem.status !== "failed" &&
          sourceItem.status !== "cancelled" &&
          !instantUrls.length &&
          !thisIsRunning
        ) {
          setErrorMsg("结果图还在同步，请稍后再点开；若一直没有可重新生成")
          setJobDisplayStatus("已完成")
        }
      })()
    }

    const onNewTask = (ev: Event) => {
      const detail = (ev as CustomEvent<{ toolKey?: string }>).detail
      if (detail?.toolKey && detail.toolKey !== TOOL_KEY) return
      setFreshChat(false)
      updatePromptMentionIds([])
      newlyUploadedIdsRef.current.clear()
      setItems([])
      setPromptText("")
      setModelFamily(freeformRhModels()[0]?.id || "")
      setRes("2k")
      setRatio("3:4")
      setImageCount("1")
      // 新建任务：只清预览/表单，后台并发任务继续
      setElapsed(0)
      setErrorMsg(null)
      setResultUrl(null)
      setResultOutputs([])
      markPreviewTask(null)
      setJobDisplayStatus(runningFfIdsRef.current.size > 0 ? "后台还有任务在生成…" : "")
    }

    window.addEventListener("workbench-restore-history", onRestore as EventListener)
    window.addEventListener("workbench-new-task", onNewTask as EventListener)
    return () => {
      window.removeEventListener("workbench-restore-history", onRestore as EventListener)
      window.removeEventListener("workbench-new-task", onNewTask as EventListener)
    }
  }, [])

  const onUpload = useCallback((files: File[]) => {
    const room = Math.max(0, maxImages - items.length)
    const take = files.slice(0, room).filter((f) => f.type.startsWith("image/"))
    if (!take.length) return
    const created: SlotItem[] = take.map((file) => ({
      id: `ff-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      previewUrl: URL.createObjectURL(file),
      file,
      status: "uploading" as const,
    }))
    created.forEach((it) => newlyUploadedIdsRef.current.add(it.id))
    setItems((prev) => [...prev, ...created].slice(0, maxImages))

    // 选图后立刻后台预上传，点生成时优先 await 同一 Promise
    for (const slot of created) {
      const file = slot.file
      if (!file) continue
      const task = (async () => {
        const url = await uploadWithRetry(file, creativeAigcRegionFor(modelSlug))
        setItems((prev) =>
          prev.map((it) =>
            it.id === slot.id
              ? { ...it, serverUrl: url, status: "done" as const }
              : it,
          ),
        )
        return url
      })()
      preuploadById.set(slot.id, task)
      void task.catch(() => {
        preuploadById.delete(slot.id)
        setItems((prev) =>
          prev.map((it) =>
            it.id === slot.id ? { ...it, status: "error" as const } : it,
          ),
        )
      })
    }
  }, [items, maxImages, updatePromptMentionIds])

  const handleItemsChange = useCallback((next: SlotItem[]) => {
    setItems((prev) => {
      const oldIds = new Set(prev.map((item) => item.id))
      const nextIds = new Set(next.map((item) => item.id))
      const bindings = mentionBindingIdsRef.current.slice()
      const migrated = bindings.map((imageId) => {
        const oldIndex = prev.findIndex((item) => item.id === imageId)
        if (oldIndex < 0) return nextIds.has(imageId) ? imageId : ""

        const replacement = next[oldIndex]
        const isNewAtSamePosition =
          replacement &&
          replacement.id !== imageId &&
          (!oldIds.has(replacement.id) || newlyUploadedIdsRef.current.has(replacement.id))
        if (isNewAtSamePosition) {
          newlyUploadedIdsRef.current.delete(replacement.id)
          return replacement.id
        }
        return nextIds.has(imageId) ? imageId : ""
      })

      setPromptText((current) => {
        let ordinal = 0
        return current
          .replace(/@图片\d+/g, () => {
            const imageId = migrated[ordinal++]
            if (!imageId) return ""
            const index = next.findIndex((item) => item.id === imageId)
            return index >= 0 ? `@图片${index + 1}` : ""
          })
          .replace(/[ \t]{2,}/g, " ")
      })
      updatePromptMentionIds(migrated.filter(Boolean))
      return next
    })
  }, [updatePromptMentionIds])

  const handleClearAll = useCallback(() => {
    updatePromptMentionIds([])
    newlyUploadedIdsRef.current.clear()
    setItems(() => {
      setPromptText((p) => p.replace(/@图片\d+/g, "").replace(/[ \t]{2,}/g, " "))
      return []
    })
  }, [updatePromptMentionIds])

  /** 复制提示词：保留可直接使用的 @图片N 引用 */
  const handleCopyPrompt = useCallback(async () => {
    const src = String(prompt || "")
    if (!src.trim()) return
    const text = src
      .replace(/ /g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .trim()
    if (!text) return
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const ta = document.createElement("textarea")
        ta.value = text
        ta.style.position = "fixed"
        ta.style.left = "-9999px"
        document.body.appendChild(ta)
        ta.select()
        document.execCommand("copy")
        document.body.removeChild(ta)
      }
      setPromptCopied(true)
      if (promptCopiedTimerRef.current) window.clearTimeout(promptCopiedTimerRef.current)
      promptCopiedTimerRef.current = window.setTimeout(() => setPromptCopied(false), 1600)
    } catch {
      setErrorMsg("复制失败，请手动选择后复制")
    }
  }, [prompt])

  useEffect(() => {
    return () => {
      if (promptCopiedTimerRef.current) window.clearTimeout(promptCopiedTimerRef.current)
      if (promptOptTimerRef.current) window.clearTimeout(promptOptTimerRef.current)
    }
  }, [])

  /** 提示词优化：按 gpt-image 2.5 规则润色并直接回填输入框（支持撤回） */
  const handleOptimizePrompt = useCallback(async () => {
    const draft = String(prompt || "").trim()
    if (!draft || promptOptimizing) return
    setPromptOptimizing(true)
    setPromptOptError(null)
    setPromptOptDone(false)
    try {
      const next = await optimizeImagePrompt(draft)
      if (replacePromptRef.current) {
        replacePromptRef.current(next)
      } else {
        setPromptText(next)
      }
      updatePromptMentionIds(mentionIdsFromPrompt(next, items))
      setPromptOptDone(true)
      if (promptOptTimerRef.current) window.clearTimeout(promptOptTimerRef.current)
      promptOptTimerRef.current = window.setTimeout(() => setPromptOptDone(false), 1600)
    } catch (err) {
      setPromptOptError(err instanceof Error && err.message ? err.message : "提示词优化失败，请稍后再试")
    } finally {
      setPromptOptimizing(false)
    }
  }, [prompt, promptOptimizing, items, updatePromptMentionIds])

  const buildRequestBody = useCallback((text: string, imageUrls: string[]) => {
    if (!isExternalChannel && rhModel) {
      return buildSchemaRequestBody(rhModel, text, imageUrls, aspectRatio, resolution, countNum).body
    }
    const body: Record<string, unknown> = {
      page: TOOL_KEY,
    }
    const autoRatio = isAutoImageRatio(aspectRatio)
    if (modelDef.sizeMode === "widthHeight") {
      body.prompt = text
      if (!autoRatio) {
        const size = ratioToSeedreamSize(aspectRatio, resolution)
        body.width = size.width
        body.height = size.height
      }
      // 单张输出；多张由前端循环调用
      body.sequentialImageGeneration = "disabled"
      body.maxImages = 1
    } else if (modelDef.sizeMode === "seedreamV5") {
      body.prompt = text
      // 4k 必须走 width/height + resolution:"empty"，否则被回退成 2k 同价同尺寸；
      // 智能比例时不强制宽高，跟随输入图。
      const rp = creativeResolutionParams(
        resolution,
        autoRatio ? "3:4" : aspectRatio,
        modelSlug,
        !autoRatio,
      )
      body.resolution = rp.resolution
      if (typeof rp.width === "number") {
        body.width = rp.width
        body.height = rp.height
      }
      body.outputFormat = "jpeg"
    } else if (modelDef.sizeMode === "midjourney") {
      // 对齐 RunningHub MJ 8.2：prompt(+可选 --ar)、hd 必填；其余用接口默认
      body.prompt = withMidjourneyAr(text, aspectRatio)
      body.hd = midjourneyHdFromResolution(resolution)
      body.quality = "1"
      body.chaos = 0
      body.stylize = 0
      body.raw = false
      body.iw = 1
      body.sw = 100
      body.sv = 6
    } else if (modelDef.sizeMode === "qwenSize") {
      // 千问 3.0 / Pro：不要扩写；分辨率标准/高清 + 比例 → size
      body.prompt = text
      body.imageNum = "1"
      body.promptExtend = false
      body.promptExtendMode = "direct"
      if (!autoRatio) {
        body.aspectRatio = aspectRatio
        body.size = qwenSizeFromRatioAndRes(aspectRatio, resolution)
      }
    } else if (modelDef.sizeMode === "nanoV3") {
      // 全能图片V3：只有 resolution（大写 1K/2K/4K/8K）+ 比例 + 输出格式，
      // 智能时不传 aspectRatio 跟随参考图；传 width/height 或 resolution:"empty" 一律报错
      body.prompt = text
      if (!autoRatio) body.aspectRatio = aspectRatio
      body.resolution = nanoBanana3Resolution(resolution)
      body.outputFormat = "jpeg"
    } else {
      body.prompt = text
      if (!autoRatio) body.aspectRatio = aspectRatio
      if (modelDef.supportsResolution) {
        const r = String(resolution || "2k").trim().toLowerCase()
        body.resolution = (r === "1k" || r === "2k" || r === "4k") ? r : "2k"
      }
    }
    if (imageUrls.length) {
      if (modelDef.imageField === "imageUrl") {
        body.imageUrl = imageUrls[0]
      } else {
        body.imageUrls = imageUrls
      }
    }
    return body
  }, [isExternalChannel, rhModel, modelDef, aspectRatio, resolution, countNum])

  const refreshPrice = useCallback(async () => {
    // 外部 API 渠道：展示参考价（按模型粗估），真实扣费以渠道账单为准
    if (isExternalChannel) {
      if (!providerReady(activeChannelProvider)) {
        setUnitPriceText("请先在「平台设置」补全渠道信息")
        setUnitPriceValue(null)
        return
      }
      if (!externalModelId) {
        setUnitPriceText("请选择图像模型")
        setUnitPriceValue(null)
        return
      }
      const priceText = estimateExternalUnitPrice(externalModelId)
      setUnitPriceText(priceText)
      setUnitPriceValue(parseUnitPriceText(priceText))
      return
    }
    priceAbortRef.current?.abort()
    const priceAbort = new AbortController()
    priceAbortRef.current = priceAbort
    // 官方价格表按输入图张数另计费（v5-pro ¥0.018/张首张免费，v5.5 ¥0.05/张），
    // 询价要用与真实提交一致的参考图张数，否则多参考图时会低估。
    const inputImageCount = modelDef.imageField === "imageUrl"
      ? 1
      : Math.max(1, Math.min(items.length || 1, maxImages))
    try {
      const placeholderUrl = window.location.origin + "/home-covers/freeform-gen.jpg"
      const placeholder = modelDef.imageField === "imageUrl"
        ? { imageUrl: placeholderUrl }
        : { imageUrls: Array.from({ length: inputImageCount }, () => placeholderUrl) }
      // Seedream 等模型询价要求 prompt 非空；空格会被判无效，统一用有效占位文案
      const pricePrompt = prompt.trim() || "price preview"
      const body = {
        ...buildRequestBody(pricePrompt, []),
        ...placeholder,
      }
      // V3 按 token 计费、V2.1 / 2.0 低价版走 runow 现金通道：
      // openapi price-preview 要么低报、要么不覆盖这些 SKU，直接用本地价目表估算。
      if (shouldUseLocalCreativePrice(modelSlug)) {
        const est = estimateCreativeUnitPrice(modelSlug, resolution, inputImageCount)
        if (priceAbort.signal.aborted) return
        setUnitPriceText(est != null ? `${toCredits(est)} 积分 / 张` : "")
        setUnitPriceValue(est)
        return
      }
      const prev = await previewAigcPrice(modelSlug, body, priceAbort.signal, {
        region: creativeAigcRegionFor(modelSlug),
        apiKey: creativeAigcKeyFor(modelSlug, loadRhConfig()),
      })
      if (priceAbort.signal.aborted) return
      // 全球站接口返回美元，先按汇率折成人民币再写入 unitPriceValue（内部记账以元为单位）
      const previewCny =
        prev.ok && Number.isFinite(prev.estimatedPrice)
          ? toCnyAmount(Number(prev.estimatedPrice), prev.currency)
          : null
      if (previewCny != null && Number.isFinite(previewCny)) {
        setUnitPriceText(formatUnitPrice(prev) || "")
        setUnitPriceValue(previewCny)
        return
      }
      // 远程询价失败 / 未返回价格：用官方价目表算一个保底报价，避免界面一个积分都不显示
      const est = estimateCreativeUnitPrice(modelSlug, resolution, inputImageCount)
      setUnitPriceText(est != null ? `${toCredits(est)} 积分 / 张` : "")
      setUnitPriceValue(est)
    } catch {
      if (priceAbort.signal.aborted) return
      const est = estimateCreativeUnitPrice(modelSlug, resolution, inputImageCount)
      setUnitPriceText(est != null ? `${toCredits(est)} 积分 / 张` : "")
      setUnitPriceValue(est)
    }
  }, [
    isExternalChannel,
    activeChannelProvider,
    externalModelId,
    prompt,
    buildRequestBody,
    modelSlug,
    resolution,
    items,
    maxImages,
    modelDef.imageField,
  ])

  useEffect(() => () => priceAbortRef.current?.abort(), [])

  useEffect(() => {
    const t = window.setTimeout(() => {
      void refreshPrice()
    }, 280)
    return () => window.clearTimeout(t)
  }, [refreshPrice])


  type FreeformRunOverride = {
    presetTaskId?: string
    promptText?: string
    items?: SlotItem[]
    modelFamily?: ModelFamily
    resolution?: string
    aspectRatio?: string
    imageCount?: string
    channelId?: string
    externalModelId?: string
  }

  const runGenerate = useCallback(async (override?: FreeformRunOverride) => {
    const runItems = override?.items ?? items
    const rawPrompt = String(override?.promptText ?? prompt)
    const missingMention = mentionBindingIdsRef.current.find(
      (id) => id && !runItems.some((item) => item.id === id),
    )
    if (missingMention) {
      setErrorMsg("提示词中有已删除图片引用，请删除或替换红色的 @图片标记后再生成")
      return
    }
    const runPrompt = remapPromptMentionsByIds(rawPrompt, mentionBindingIdsRef.current, runItems).trim()
    const runFamily = override?.modelFamily ?? modelFamily
    const runRes = override?.resolution ?? resolution
    const runRatio = override?.aspectRatio ?? aspectRatio
    const runCountStr = override?.imageCount ?? imageCount
    const runChannelId = override?.channelId ?? channelId
    const runExternal = runChannelId !== RH_CHANNEL_ID
    const runChannelProvider =
      runExternal
        ? (channelProviders.find((x) => x.id === runChannelId) || activeChannelProvider)
        : null
    const runExternalModel = override?.externalModelId ?? externalModelId
    const runCountNum = Math.max(1, Math.min(8, Number.parseInt(String(runCountStr), 10) || 1))
    const runRhModel = runExternal ? null : (rhModels.find((model) => model.id === runFamily) || rhModel)
    const runModelDef = runExternal ? getModelDef(runFamily) : dynamicModelDef(runRhModel)
    const runHasImages = runItems.some((it) => it.file || it.previewUrl || it.serverUrl)
    const runMaxImages = runExternal ? 10 : (runModelDef.maxRefImages || maxImages)
    const runModelSlug = runExternal
      ? String(runExternalModel || "")
      : (runHasImages
        ? (runModelDef.imageSlug || runModelDef.textSlug)
        : freeformTextSlug(runModelDef.textSlug || ""))
    const runModelLabel = runExternal
      ? prettyModelLabel(runModelSlug)
      : (runRhModel?.displayName || runModelDef.label)
    // 站点与 Key 跟着模型走：全能图片 V3 / V2.1 / 2.0 低价版优先走 CN 站 runow
    // 网页通道（后端配了 RH_RUNOW_TOKEN 时会自动接管 /api/aigc/submit），此时参考图
    // 要上传到 CN 站；没配令牌才退回各自的标准接口。seedream 三个仍在国内站。
    const runUseRunow = !runExternal && runowReady && isRunowModelSlug(runModelSlug)
    const runUploadRegion = runUseRunow ? "cn" : creativeAigcRegionFor(runModelSlug)
    const runApiKey = runUseRunow
      ? creativeAigcKeyByRegion("cn", loadRhConfig())
      : creativeAigcKeyFor(runModelSlug, loadRhConfig())

    const text = runPrompt
    if (!text) {
      setErrorMsg("请先填写提示词")
      return
    }
    // 开始新一轮创作：退出「新建对话」的空白欢迎态
    setFreshChat(false)
    setActiveCardId(null)
    if (!runExternal && (!runRhModel || !runModelSlug)) {
      setErrorMsg(rhModelsLoading ? "模型目录加载中，请稍候再试" : (rhModelsError || "无法获取 RunningHub AI 模型目录"))
      return
    }
    // runow 通道：只有带参考图时才需要 CN 站 Key 做上传，纯文生图不依赖 API Key
    if (!runExternal && !runApiKey.trim() && !(runUseRunow && !runHasImages)) {
      setErrorMsg(creativeKeyHintFor(runUseRunow ? "seedream-v5-flash" : runModelSlug))
      return
    }
    if (runExternal) {
      if (!providerReady(runChannelProvider)) {
        setErrorMsg("当前渠道未配置完整，请到「平台设置」补全后再试")
        return
      }
      if (!runModelSlug) {
        setErrorMsg("请先选择图像模型（可在「平台设置」里勾选可用模型）")
        return
      }
    }
    // 并发满：友好弹窗，不在按钮上写内部名额
    if (runningFfIdsRef.current.size >= FF_MAX_CONCURRENT) {
      p.showPathBlockAlert?.({
        title: "请稍等当前任务完成",
        description: "同时生成的任务有点多，请先等几张出结果，或取消不需要的任务后再继续。",
      })
      return
    }
    const ctrl = new AbortController()
    const localTaskId = override?.presetTaskId || `ff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    abortByTaskRef.current[localTaskId] = ctrl
    addRunningFf(localTaskId)

    // 新提交的任务始终接管右侧预览区，保证最新任务立即显示生成中和计时。
    // 之前为了保留旧任务预览而把新任务放到后台，导致多任务并发时最新任务看不到进度。
    const shouldFollowRun = true
    if (shouldFollowRun) {
      markPreviewTask(localTaskId)
      setElapsed(0)
      setResultOutputs(Array.from({ length: runCountNum }, () => ({
        url: "",
        status: "pending" as const,
      })))
      setResultUrl(null)
      setJobDisplayStatus("提交任务中…")
      setErrorMsg(null)
    }
    const canWritePreview = () => previewTaskIdRef.current === localTaskId
    type OutSlot = { url: string; status?: "pending" | "processing" | "done" }
    const setPreviewStatus = (s: string | ((cur: string) => string)) => {
      if (!canWritePreview()) return
      setJobDisplayStatus(s)
    }
    const setPreviewUrl = (u: string | null | ((cur: string | null) => string | null)) => {
      if (!canWritePreview()) return
      setResultUrl(u)
    }
    const setPreviewOutputs = (
      v: OutSlot[] | ((prev: OutSlot[]) => OutSlot[]),
    ) => {
      if (!canWritePreview()) return
      setResultOutputs(v)
    }
    const setPreviewError = (e: string | null | ((cur: string | null) => string | null)) => {
      if (!canWritePreview()) return
      setErrorMsg(e)
    }

    const snapScalars: Record<string, string | boolean> = {
      channelId: runChannelId,
      channelName: runExternal ? (runChannelProvider?.name || "优创") : "RunningHub AI",
      modelFamily: runExternal ? `ext:${runModelSlug}` : runFamily,
      modelSlug: runModelSlug,
      resolution: (runExternal || runModelDef.supportsResolution)
        ? String(runRes || "2k").trim().toLowerCase()
        : "",
      aspectRatio: runRatio,
      imageCount: String(runCountNum),
      protocol: runExternal ? (runChannelProvider?.protocol || "openai") : "runninghub",
      promptExtend: false,
      promptExtendMode: "direct",
    }

    // 先异步抓参考图 blob，供最近任务 / 历史回填
    let paramsSnapshot: ParamsSnapshot = {
      toolKey: TOOL_KEY,
      scalars: snapScalars,
      uploadedFilenames: {},
      multiUploadedFilenames: {},
      prompt: text,
    }
    try {
      paramsSnapshot = await buildFreeformSnapshot({
        prompt: text,
        scalars: snapScalars,
        items: runItems,
      })
    } catch {
      /* 无参考图也能继续生成 */
    }

    // 一开跑就缓存 + 落库参考图，点最近任务时立刻能回填（不必等生成结束）
    const refImgs = paramsSnapshot.multiUploadedImages?.refImages || []
    if (refImgs.length) {
      freeformRefCache.set(localTaskId, refImgs)
      try {
        await saveJobInputImages({
          jobId: localTaskId,
          toolKey: TOOL_KEY,
          images: refImgs,
          fieldKey: "refImages",
        })
      } catch { /* ignore */ }
    }

    // 并发：每单独立 running，绝不清理其它正在跑的任务
    const firstRef = runItems[0]
    const runningCoverBlobUrl = firstRef?.previewUrl || null
    if (override?.presetTaskId) {
      p.patchGenHistory?.(localTaskId, {
        status: "running",
        statusMessage: undefined,
        title: `一句话改图 · ${runModelLabel}`,
        prompt: text,
        scalars: snapScalars,
        paramsSnapshot,
        coverUrl: runningCoverBlobUrl || undefined,
      })
    } else {
      const pending: LocalHistoryItem = {
        id: localTaskId,
        toolKey: TOOL_KEY,
        images: [],
        createdAt: Date.now(),
        prompt: text,
        scalars: snapScalars,
        paramsSnapshot,
        favorite: false,
        rating: 0,
        title: `一句话改图 · ${runModelLabel}`,
        status: "running",
        coverUrl: runningCoverBlobUrl,
      }
      p.pushGenHistory?.(pending)
    }
    // 立刻生成稳定缩略图，防止 blob 预览失效后侧栏空白
    void (async () => {
      const thumb =
        (await makeThumbDataUrl(firstRef?.file || null)) ||
        (await makeThumbDataUrl(firstRef?.previewUrl || null))
      if (!thumb) return
      p.patchGenHistory?.(localTaskId, {
        coverDataUrl: thumb,
        // 有稳定 data 后不再依赖 blob cover
        coverUrl: thumb,
      })
    })()
    if (shouldFollowRun) markPreviewTask(localTaskId)

    try {
      const imageUrls: string[] = []
      setPreviewStatus("上传参考图…")
      // 有本地原图时一律走「限像素后上传」：
      // 上游限制长边≤8192、总像素≤3600万；旧预上传可能是超大分辨率直传，复用会在生成阶段被拒
      for (let idx = 0; idx < runItems.length; idx++) {
        const it = runItems[idx]
        const hasLocalFile = Boolean(it.file && it.file.size >= 32)

        // 本地文件必须优先重新上传；旧 serverUrl 可能已过期或无法被 RH 读取。
        // 只有没有本地/预览内容时，才沿用已上传的公网地址。
        if (!hasLocalFile && !it.previewUrl) {
          const pending = preuploadById.get(it.id)
          if (pending) {
            try {
              setPreviewStatus(
                runItems.length > 1
                  ? `上传参考图 ${idx + 1}/${runItems.length}…`
                  : "上传参考图…",
              )
              const url = await pending
              preuploadById.delete(it.id)
              if (url) {
                imageUrls.push(url)
                it.serverUrl = url
                continue
              }
            } catch {
              preuploadById.delete(it.id)
            }
          }
        } else {
          // 有本地文件：作废可能超限的旧预上传，统一按接口上限重传
          preuploadById.delete(it.id)
        }

        // 只有预览没有 File 时先补成 File，再上传
        let file = it.file
        if (!file || file.size < 32) {
          try {
            const blob = await blobFromSlot(it)
            if (blob && blob.size >= 32) {
              file = new File([blob], `ref-${idx + 1}.png`, { type: blob.type || "image/png" })
              it.file = file
            }
          } catch { /* ignore */ }
        }
        if (!file) continue
        try {
          if (runItems.length > 1) {
            setPreviewStatus(`上传参考图 ${idx + 1}/${runItems.length}…`)
          } else {
            setPreviewStatus("上传参考图…")
          }
          const url = /^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(
            String(runChannelProvider?.baseUrl || ""),
          )
            ? await uploadSeedanceFile(
                String(runChannelProvider?.baseUrl || ""),
                String(runChannelProvider?.apiKey || ""),
                file,
                { signal: ctrl.signal },
              )
            : await uploadWithRetry(file, runUploadRegion)
          if (url) {
            imageUrls.push(url)
            it.serverUrl = url
            setItems((prev) =>
              prev.map((x) =>
                x.id === it.id ? { ...x, serverUrl: url, status: "done" as const } : x,
              ),
            )
          }
        } catch (uploadErr) {
          throw new Error(formatUploadError(uploadErr))
        }
      }

      if (runHasImages && imageUrls.length === 0) {
        throw new Error("图片上传失败，请重试")
      }

      const urlsForBody =
        runModelDef.imageField === "imageUrl" ? imageUrls.slice(0, 1) : imageUrls.slice(0, runMaxImages)

      // displayUrls：结果区立刻展示（可为 blob）
      // durableUrls：写入历史的可持久链接（优先远程 http / 后续 dataURL），禁止只存 blob
      const displayUrls: string[] = []
      const durableUrls: string[] = []
      const remoteFinalUrls: string[] = []
      const resultBlobs: Blob[] = []
      let lastTaskId: string | null = null
      let lastError: string | null = null
      let lastUsage: Record<string, unknown> | undefined

      for (let i = 0; i < runCountNum; i++) {
        setPreviewStatus(runCountNum > 1 ? `生成中 ${i + 1}/${runCountNum}…` : "AI 生成中…")
        setPreviewOutputs((prev) =>
          prev.map((slot, idx) =>
            idx === i ? { ...slot, status: "processing" as const } : slot,
          ),
        )

        let body: Record<string, unknown> = { page: TOOL_KEY }
        if (!runExternal && runRhModel && runHasImages) {
          const built = buildSchemaRequestBody(runRhModel, text, urlsForBody, runRatio, runRes, runCountNum)
          if (built.missing.length) {
            lastError = `当前模型暂不支持所需参数：${built.missing.join("、")}`
            setPreviewError(lastError)
            setPreviewStatus("失败")
            p.patchGenHistory?.(localTaskId, { status: "failed", statusMessage: lastError })
            return
          }
          body = built.body
        } else if (runExternal && runModelDef.sizeMode === "widthHeight") {
          body.prompt = text
          if (!isAutoImageRatio(runRatio)) {
            const size = ratioToSeedreamSize(runRatio, runRes)
            body.width = size.width
            body.height = size.height
          }
          body.sequentialImageGeneration = "disabled"
          body.maxImages = 1
        } else if (runModelDef.sizeMode === "seedreamV5") {
          body.prompt = text
          const autoRatio = isAutoImageRatio(runRatio)
          const rp = creativeResolutionParams(
            runRes,
            autoRatio ? "3:4" : runRatio,
            runModelSlug,
            !autoRatio,
          )
          body.resolution = rp.resolution
          if (typeof rp.width === "number") {
            body.width = rp.width
            body.height = rp.height
          }
          body.outputFormat = "jpeg"
        } else if (runModelDef.sizeMode === "midjourney") {
          // 对齐 RunningHub MJ 8.2：prompt(+可选 --ar)、hd=开启原生2K
          body.prompt = withMidjourneyAr(text, runRatio)
          body.hd = midjourneyHdFromResolution(runRes)
          body.quality = "1"
          body.chaos = 0
          body.stylize = 0
          body.raw = false
          body.iw = 1
          body.sw = 100
          body.sv = 6
        } else if (runModelDef.sizeMode === "qwenSize") {
          body.prompt = text
          body.imageNum = "1"
          body.promptExtend = false
          body.promptExtendMode = "direct"
          if (!isAutoImageRatio(runRatio)) {
            body.aspectRatio = runRatio
            body.size = qwenSizeFromRatioAndRes(runRatio, runRes)
          }
        } else if (runModelDef.sizeMode === "nanoV3") {
          // 全能图片V3：resolution 必须大写，且不能夹带 width/height；智能时不传比例
          body.prompt = text
          if (!isAutoImageRatio(runRatio)) body.aspectRatio = runRatio
          body.resolution = nanoBanana3Resolution(runRes)
          body.outputFormat = "jpeg"
        } else {
          body.prompt = text
          if (!isAutoImageRatio(runRatio)) body.aspectRatio = runRatio
          if (runModelDef.supportsResolution) {
            // 后端 enum 是小写 1k/2k/4k；写错会静默回落到默认 1k
            const r = String(runRes || "2k").trim().toLowerCase()
            body.resolution = (r === "1k" || r === "2k" || r === "4k") ? r : "2k"
          }
          if (runowModelSpec(runModelSlug)?.style === "gptImage26") {
            const autoRatio = isAutoImageRatio(runRatio)
            body.size = creativeResolutionParams(runRes, autoRatio ? "3:4" : runRatio, runModelSlug, !autoRatio).size
          }
        }
        if (runExternal && urlsForBody.length) {
          if (runModelDef.imageField === "imageUrl") {
            body.imageUrl = urlsForBody[0]
          } else {
            body.imageUrls = urlsForBody
          }
        }
        setPreviewStatus(runCountNum > 1 ? `已提交 ${i + 1}/${runCountNum}，等待生成…` : "已提交任务，等待返回…")

        let rawUrls: string[] = []
        if (runExternal && runChannelProvider) {
          const baseUrl = String(runChannelProvider.baseUrl || "").replace(/\/+$/, "")
          const apiKey = String(runChannelProvider.apiKey || "")
          try {
            // 统一入口：按协议优先尝试，失败时 openai ↔ media 自动回退
            // （解决 API 设置里协议选错/网关路径不一致导致“拉得到模型却生不成”）
            const extRes = await runExternalImageGeneration({
              baseUrl,
              apiKey,
              protocol: runChannelProvider.protocol,
              model: runModelSlug,
              prompt: text,
              aspectRatio: isAutoImageRatio(runRatio) ? undefined : runRatio,
              size: isAutoImageRatio(runRatio)
                ? undefined
                : ratioToOpenAISize(runRatio, String(runRes || "1k").trim().toLowerCase()),
              resolution: String(runRes || "2k").trim().toLowerCase(),
              imageUrls: urlsForBody,
              signal: ctrl.signal,
              onStatus: (st) => {
                setPreviewStatus(
                  runCountNum > 1
                    ? `渠道处理中 ${i + 1}/${runCountNum} · ${st}`
                    : `渠道处理中 · ${st}`,
                )
              },
            })
            lastTaskId = extRes.taskId || lastTaskId
            if (extRes.taskId) {
              p.patchGenHistory?.(localTaskId, {
                aigcJobId: String(extRes.taskId),
                aigcModel: runModelSlug,
                status: "running",
                statusMessage: "渠道生成中…",
              } as any)
            }
            // 若实际跑通的协议与配置不同，静默纠正，避免下次再踩坑
            if (
              extRes.usedProtocol &&
              extRes.usedProtocol !== runChannelProvider.protocol &&
              (extRes.usedProtocol === "openai" || extRes.usedProtocol === "media")
            ) {
              try {
                const list = loadProviders()
                const idx = list.findIndex((x) => x.id === runChannelProvider.id)
                if (idx >= 0 && list[idx].protocol !== extRes.usedProtocol) {
                  list[idx] = { ...list[idx], protocol: extRes.usedProtocol }
                  saveProviders(list)
                }
              } catch { /* ignore */ }
            }
            rawUrls = extRes.images || []
          } catch (e: any) {
            const rawMsg = String(e?.message || "渠道生成失败")
            lastError = friendlyFreeformError(rawMsg)
            setPreviewOutputs((prev) =>
              prev.map((slot, idx) =>
                idx === i ? { ...slot, status: "done" as const } : slot,
              ),
            )
            if (runCountNum === 1) {
              setPreviewError(lastError)
              setPreviewStatus("失败")
              p.patchGenHistory?.(localTaskId, {
                status: "failed",
                statusMessage: lastError || "渠道生成失败",
              })
              // 重要：单张失败也要走 finally 清 running；这里 return 会进 finally
              return
            }
            continue
          }
          if (!rawUrls.length) {
            lastError = "渠道未返回图片"
            setPreviewOutputs((prev) =>
              prev.map((slot, idx) =>
                idx === i ? { ...slot, status: "done" as const } : slot,
              ),
            )
            if (runCountNum === 1) {
              setPreviewError(lastError)
              setPreviewStatus("失败")
              p.patchGenHistory?.(localTaskId, {
                status: "failed",
                statusMessage: lastError || "渠道未返回图片",
              })
              return
            }
            continue
          }
        } else {
          const rhConfig = loadRhConfig()
          const modelApiKey = creativeAigcKeyFor(runModelSlug, rhConfig)
          let res = await callAigcAndPoll(runModelSlug, body, {
            signal: ctrl.signal,
            apiKey: modelApiKey,
            region: runUploadRegion,
          })
          if (res.status !== "success") {
            const formatted = formatAigcFailureMessage(res)
            lastError = isImageLimitErrorText(formatted)
              ? "参考图过大（单张不能超过 20MB，分辨率也有上限）。请重新上传该图，系统会自动压缩后再生成"
              : formatted
            setPreviewOutputs((prev) =>
              prev.map((slot, idx) =>
                idx === i ? { ...slot, status: "done" as const } : slot,
              ),
            )
            if (runCountNum === 1) {
              setPreviewError(lastError)
              setPreviewStatus("失败")
              p.patchGenHistory?.(localTaskId, {
                status: "failed",
                statusMessage: lastError,
              })
              return
            }
            continue
          }
          lastTaskId = res.taskId || lastTaskId
          if (res.usage) lastUsage = res.usage as unknown as Record<string, unknown>
          if (res.taskId) {
            p.patchGenHistory?.(localTaskId, {
              aigcJobId: String(res.taskId),
              aigcModel: runModelSlug,
              status: "running",
              statusMessage: runCountNum > 1 ? `云端生成中 ${i + 1}/${runCountNum}` : "云端生成中…",
            } as any)
          }
          // 单次调用只收 1 张：接口可能同时回 url + outputs 多条（中间图/重复）
          rawUrls = [
            res.url,
            ...(res.outputs || []).map((o) => o.url),
          ].filter((u): u is string => typeof u === "string" && !!u)
        }
        const uniqUrls = Array.from(new Set(rawUrls))
        // 优先 http(s) 成片；避开明显缩略图/预览链，防止 2K 结果被低清图替换
        const scoreUrl = (u: string) => {
          const s = String(u || "").toLowerCase()
          let score = 0
          if (/^https?:\/\//i.test(u)) score += 50
          if (s.includes("thumb") || s.includes("preview") || s.includes("small") || s.includes("_sm") || s.includes("256") || s.includes("512")) score -= 40
          if (s.includes("2048") || s.includes("2k") || s.includes("4096") || s.includes("4k") || s.includes("original") || s.includes("full")) score += 20
          // 更长的 CDN 路径往往是原图
          score += Math.min(30, Math.floor(s.length / 40))
          return score
        }
        const ranked = [...uniqUrls].sort((a, b) => scoreUrl(b) - scoreUrl(a))
        const remotePick =
          ranked.find((u) => /^https?:\/\//i.test(u)) ||
          ranked[0] ||
          ""
        if (remotePick) {
          // 先立刻上屏远程链，再后台本地化升级——避免「生成完成却空白很久」
          const durable = /^https?:\/\//i.test(remotePick) ? remotePick : remotePick
          remoteFinalUrls.push(durable)
          displayUrls.push(remotePick)
          durableUrls.push(durable)
          // resultUrl 与 outputs 始终同步同一地址，防止结果区叠成两张
          // 用户已点开其它最近任务时，只更新历史，不抢预览
          if (canWritePreview()) {
            setPreviewUrl(displayUrls[0] || remotePick)
            setPreviewOutputs((prev) => {
              const next = prev.map((slot, idx) =>
                idx === i ? { url: remotePick, status: "done" as const } : slot,
              )
              return next.slice(0, Math.max(runCountNum, displayUrls.length))
            })
          }
          // 历史先写可持久 URL（远程），不要写临时 blob，否则一点最近任务就丢图
          p.patchGenHistory?.(localTaskId, {
            images: [...durableUrls],
            coverUrl: durableUrls[0],
          })

          // 后台本地化：成功后把展示 URL 换成 blob，并收集 blob 供落库
          try {
            const local = await materializeResultUrl(remotePick, { timeoutMs: 4500 })
            const upgraded = local.displayUrl || remotePick
            if (local.blob) resultBlobs.push(local.blob)
            if (upgraded && upgraded !== remotePick) {
              const idxInDisplay = displayUrls.lastIndexOf(remotePick)
              if (idxInDisplay >= 0) displayUrls[idxInDisplay] = upgraded
              // 仅当前预览仍是本任务时升级展示，避免串到别的人物
              if (canWritePreview()) {
                setPreviewUrl(displayUrls[0] || upgraded)
                setPreviewOutputs((prev) =>
                  prev.map((slot, idx) => {
                    if (idx === i) return { url: upgraded, status: "done" as const }
                    if (slot.url === remotePick) return { ...slot, url: upgraded }
                    return slot
                  }),
                )
              }
            }
          } catch {
            /* 远程链已在屏上，本地化失败不阻断 */
          }
        }
      }

      if (!displayUrls.length) {
        const msg = lastError || "生成完成但没有返回图片"
        setPreviewError(msg)
        setPreviewStatus("失败")
        p.patchGenHistory?.(localTaskId, {
          status: "failed",
          statusMessage: msg,
        })
        return
      }

      // 最终以 displayUrls 为准（每槽一张），并强制 resultUrl = 第一张，杜绝双图
      // 同一张图可能先 remote 后 blob 升级；最终只保留 countNum 个槽
      const finalDisplay = Array.from(new Set(displayUrls.filter(Boolean))).slice(0, runCountNum)
      const finalDurable = Array.from(new Set(durableUrls.filter(Boolean))).slice(0, runCountNum)
      const finalRemote = Array.from(new Set(remoteFinalUrls.filter(Boolean))).slice(0, runCountNum)
      setPreviewOutputs(finalDisplay.map((url) => ({ url, status: "done" as const })))
      setPreviewUrl(finalDisplay[0] || null)
      if (canWritePreview()) markPreviewTask(localTaskId)
      // 成功态先写历史；busy 在 finally 统一清，避免中途双开
      setPreviewStatus("已完成")
      if (lastError && finalDisplay.length < runCountNum) {
        setPreviewError(`已完成 ${finalDisplay.length}/${countNum} 张，部分失败：${lastError}`)
      }
      const successImages = finalDurable.length ? finalDurable : finalDisplay
      const successCover = (finalDurable[0] || finalDisplay[0] || finalRemote[0]) || undefined
      // 先尽快压出成片小图，再写历史——侧栏绝不能先挂 2K 原图
      let successThumb: string | null = null
      try {
        const thumbSrc =
          (resultBlobs[0] ? resultBlobs[0] : null) ||
          finalRemote[0] ||
          finalDurable[0] ||
          finalDisplay[0] ||
          null
        successThumb = await makeThumbDataUrl(thumbSrc, 192)
      } catch {
        successThumb = null
      }
      p.patchGenHistory?.(localTaskId, {
        status: "succeeded",
        ...(lastTaskId ? ({ aigcJobId: lastTaskId, aigcModel: runModelSlug } as any) : {}),
        ...(lastUsage ? ({ usage: lastUsage } as any) : {}),
        // 历史 images 只存 durable（远程或后续 data），不要同时塞 remote+blob 两份
        images: successImages,
        // 侧栏优先 coverDataUrl 小图；coverUrl 保留高清链给点开
        coverUrl: successCover,
        coverDataUrl: successThumb || undefined,
        paramsSnapshot,
        scalars: snapScalars,
        statusMessage:
          lastError && finalDisplay.length < runCountNum
            ? `部分成功 ${finalDisplay.length}/${runCountNum}`
            : undefined,
        // 完成即未读；点最近任务查看后才消
        unread: true,
        // 刷新后 ephemeral 链会丢，靠元数据保留最近任务
        hasResult: true,
        resultCount: Math.max(successImages.length, finalDisplay.length, 1),
      })
      if (!successThumb) {
        // 兜底异步再压一次（不阻塞成功态）
        void (async () => {
          const thumbSrc =
            (resultBlobs[0] ? resultBlobs[0] : null) ||
            finalRemote[0] ||
            finalDurable[0] ||
            finalDisplay[0] ||
            null
          const thumb = await makeThumbDataUrl(thumbSrc, 192)
          if (thumb) {
            const hi = finalRemote[0] || finalDurable[0] || finalDisplay[0]
            p.patchGenHistory?.(localTaskId, {
              coverDataUrl: thumb,
              ...(hi ? { coverUrl: hi } : {}),
            })
          }
        })()
      }
      try {
        const n = Math.max(finalDurable.length, finalDisplay.length, 1)
        recordGenerated(n, localTaskId)
      } catch { /* ignore */ }
      // 禁止把整图 base64 写进历史（会 OOM）。成片真身走 IndexedDB；历史只留远程链/当前会话展示链
      if (finalRemote.length) {
        p.patchGenHistory?.(localTaskId, {
          images: finalRemote.slice(0, runCountNum),
          coverUrl: finalRemote[0],
          // 不在这里写 coverDataUrl，避免把旧参考缩略盖回去
          imageDataUrls: undefined,
        })
        void p.persistGenHistoryImages?.(localTaskId, finalRemote.slice(0, runCountNum))
      } else if (finalDisplay.length) {
        p.patchGenHistory?.(localTaskId, {
          images: finalDisplay.slice(0, runCountNum),
          coverUrl: finalDisplay[0],
          imageDataUrls: undefined,
        })
      }

      // 写入资产库：成片（参考图已在开跑时落库；这里幂等再写一次，防止早期失败）
      // 注意：必须尽快 await 落库，最近任务回填依赖 listJobGeneratedImages
      void (async () => {
        try {
          const refs =
            paramsSnapshot.multiUploadedImages?.refImages ||
            freeformRefCache.get(localTaskId) ||
            []
          if (refs.length) {
            freeformRefCache.set(localTaskId, refs)
            await saveJobInputImages({
              jobId: localTaskId,
              toolKey: TOOL_KEY,
              images: refs,
              fieldKey: "refImages",
            })
          }
        } catch { /* ignore */ }
        // 优先用已本地化的 blob；不够再尝试拉远端；张数严格 ≤ countNum，避免落库重复导致回填变 2 张
        const blobsToSave: Blob[] = [...resultBlobs].slice(0, runCountNum)
        if (!blobsToSave.length) {
          for (const url of finalRemote.slice(0, runCountNum)) {
            try {
              const got = await materializeResultUrl(url)
              if (got.blob) blobsToSave.push(got.blob)
              if (blobsToSave.length >= runCountNum) break
            } catch { /* ignore */ }
          }
        }
        const urlsForSave = (finalRemote.length ? finalRemote : finalDurable.length ? finalDurable : finalDisplay).slice(0, runCountNum)
        for (let bi = 0; bi < Math.min(urlsForSave.length, runCountNum); bi++) {
          try {
            await saveGeneratedImage({
              blob: blobsToSave[bi],
              url: urlsForSave[bi] || "",
              jobId: localTaskId,
              toolKey: TOOL_KEY,
              name: `一句话改图 · ${runModelDef.label}`,
              prompt: text,
              scalars: snapScalars,
              paramsSnapshot,
            })
          } catch {
            /* 单张落库失败不阻断 */
          }
        }
        try {
          window.dispatchEvent(new Event("gen-history-updated"))
        } catch { /* ignore */ }
      })()

      try {
        window.dispatchEvent(new Event("gen-history-updated"))
      } catch { /* ignore */ }
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : "生成失败"
      const msg = friendlyFreeformError(rawMsg)
      const isAbort = rawMsg === "aborted" || rawMsg === "已取消" || (e instanceof DOMException && e.name === "AbortError")
      if (isAbort) {
        const userCancel = Boolean(ctrl.signal.aborted)
        setPreviewError(userCancel ? "已取消生成" : msg)
        setPreviewStatus(userCancel ? "已取消" : "失败")
        p.patchGenHistory?.(localTaskId, {
          status: userCancel ? "cancelled" : "failed",
          statusMessage: userCancel ? "已取消" : msg,
        })
      } else {
        setPreviewError(msg)
        setPreviewStatus("失败")
        p.patchGenHistory?.(localTaskId, {
          status: "failed",
          statusMessage: msg,
        })
      }
    } finally {
      if (ctrl.signal.aborted) {
        setPreviewError((cur) => cur || "已取消生成")
        setPreviewStatus((cur) => cur || "已取消")
      }
      removeRunningFf(localTaskId)
    }
  }, [
    prompt, items, hasImages, modelFamily, modelSlug, modelDef,
    resolution, aspectRatio, imageCount, countNum, maxImages,
    channelId, channelProviders, activeChannelProvider, externalModelId,
    isExternalChannel, buildRequestBody, p, runowReady,
  ])

  const handleGenerate = () => {
    const price = unitPriceValue !== null
      ? `本次预计 ${toCredits(unitPriceValue * countNum)} 积分（${countNum} 张）`
      : (unitPriceText || "按实际用量扣费")
    cost.runWithCostConfirm(() => {
      // 云端并发：每次直接开跑，不进本地串行队列
      void runGenerate()
    }, price)
  }

  // 当前这一轮是否仍在生成
  const previewIsThisRun = Boolean(
    !!resultTaskId && runningFfIds.includes(resultTaskId),
  )
  const activeOutputs = useMemo(() => {
    const fromOutputs = (resultOutputs || [])
      .filter((o) => !!o?.url)
      .map((o) => String(o.url))
    if (fromOutputs.length) return fromOutputs
    return resultUrl ? [resultUrl] : []
  }, [resultOutputs, resultUrl])

  const cancelCurrentRun = () => {
    const cancelledId = previewTaskIdRef.current
    if (cancelledId && abortByTaskRef.current[cancelledId]) {
      abortByTaskRef.current[cancelledId]?.abort()
      delete abortByTaskRef.current[cancelledId]
    }
    if (cancelledId) {
      removeRunningFf(cancelledId)
      p.patchGenHistory?.(cancelledId, {
        status: "cancelled",
        statusMessage: "已取消",
      })
      setJobDisplayStatus("已取消")
      setErrorMsg("已取消生成")
    }
  }

  /** 新对话：清空当前输入与预览，回到「你好，想创作什么」欢迎态（历史记录保留在左侧） */
  const handleNewConversation = () => {
    setItems([])
    setPromptText("")
    updatePromptMentionIds([])
    setResultUrl(null)
    setResultOutputs([])
    setErrorMsg(null)
    setJobDisplayStatus("")
    markPreviewTask(null)
    setFreshChat(true)
    setChatStartedAt(Date.now())
    // 回到顶部，欢迎态要露出来
    feedFollowRef.current = false
    if (feedRef.current) feedRef.current.scrollTop = 0
  }

  /** 点历史创作卡片：复用已有回填链路（提示词 + 参考图 + 参数 + 成片） */
  const openHistoryCard = (item: LocalHistoryItem) => {
    window.dispatchEvent(new CustomEvent("workbench-restore-history", { detail: item }))
  }

  /** 点左侧「历史创作」：只滚动定位到会话里对应的那一轮，不回填提示词与参数
   *  （回填参数是每一轮下面「重新编辑」按钮的行为） */
  const scrollToHistoryTask = (taskId: string) => {
    setFreshChat(false)
    setActiveCardId(taskId)
    setScrollTargetId(taskId)
    // 手动定位时不要被「自动滚到底部」抢走
    feedFollowRef.current = false
    suppressAutoFollowRef.current = true
  }

  /** 重新编辑这一轮：把提示词、当时上传的参考图和生成参数一起回填到输入区。
   *  不动结果预览；左侧历史卡片点击只做定位，不走到这里。 */
  const editTurn = (t: ChatTurn) => {
    setPromptText(t.prompt)
    const hist = (p.genHistory || []).find((h) => h.id === t.id)
    if (!hist) return
    // 重新编辑：连同当时的模型/分辨率/比例/张数一起回填
    applyScalarsToForm(hist.scalars || hist.paramsSnapshot?.scalars, {
      setModelFamily,
      setRes,
      setRatio,
      setImageCount,
    })
    void (async () => {
      const nextItems = await loadFreeformRefItems(hist.id, hist.paramsSnapshot)
      if (!nextItems.length) return
      setItems(nextItems)
      updatePromptMentionIds(
        mentionIdsFromPrompt(hist.prompt || hist.paramsSnapshot?.prompt || "", nextItems),
      )
    })()
  }

  const formatTime = (ts?: number) => {
    if (!ts) return ""
    try {
      const d = new Date(ts)
      const two = (n: number) => String(n).padStart(2, "0")
      return `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
    } catch { return "" }
  }

  /** 左侧「历史创作」卡片列表：按时间倒序，不用原平台的最近任务竖条 */
  const historyCards = useMemo(
    () => (p.genHistory || [])
      .filter((h) => h.toolKey === TOOL_KEY)
      .slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 120),
    [p.genHistory],
  )

  type ChatTurn = {
    id: string
    prompt: string
    images: string[]
    tags: string
    status?: string
    statusMessage?: string
    pending?: boolean
    cover?: string | null
    /** 是否有真实成片信号。cover 在提交瞬间是参考图缩略，绝不能当结果 */
    resultReady?: boolean
  }

  const currentTags = [
    "图片生成",
    isExternalChannel
      ? (externalModelId || "外部模型")
      : (rhModels.find((m) => m.id === modelFamily)?.displayName || modelFamily),
    aspectRatio,
    resolution,
    `${imageCount}张`,
  ].filter(Boolean).join(" | ")

  /** 上方结果流：历史任务按时间正序（旧 → 新），输入卡片固定在下方 */
  const turns = useMemo<ChatTurn[]>(() => {
    const tagsOf = (h: LocalHistoryItem) => [
      "图片生成",
      h.scalars?.modelFamily || "模型",
      h.scalars?.aspectRatio || "",
      h.scalars?.resolution || "",
      `${h.scalars?.imageCount || "1"}张`,
    ].filter(Boolean).join(" | ")
    const list = (p.genHistory || [])
      .filter((h) => h.toolKey === TOOL_KEY && (
        (h.images && h.images.length > 0) ||
        (h.imageDataUrls && h.imageDataUrls.length > 0) ||
        Boolean(h.hasResult) ||
        h.status === "running" || h.status === "queued" ||
        h.status === "failed" || h.status === "cancelled"
      ))
      // 「新建对话」之后只看新会话的轮次
      .filter((h) => chatStartedAt == null || (h.createdAt || 0) >= chatStartedAt)
      .slice()
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      // 只渲染最近 120 轮，与左侧历史栏一致，避免一次挂载几百张大图
      .slice(-120)
      .map<ChatTurn>((h) => ({
        id: h.id,
        prompt: h.prompt || "图片创作",
        images: (h.images?.length ? h.images : h.imageDataUrls || []).filter(Boolean),
        tags: tagsOf(h),
        status: h.status,
        statusMessage: h.statusMessage,
        pending: previewIsThisRun && h.id === resultTaskId,
        cover: h.coverDataUrl || h.coverUrl || null,
        resultReady: Boolean(
          (h.images && h.images.length) ||
          (h.imageDataUrls && h.imageDataUrls.length) ||
          h.hasResult ||
          (Number(h.resultCount) || 0) > 0,
        ),
      }))
    if (previewIsThisRun && resultTaskId && !list.some((t) => t.id === resultTaskId)) {
      list.push({
        id: resultTaskId,
        prompt: prompt || "图片创作",
        images: activeOutputs,
        tags: currentTags,
        status: "running",
        pending: true,
      })
    }
    if (!previewIsThisRun && resultTaskId) {
      const target = list.find((t) => t.id === resultTaskId)
      if (target && !target.images.length) target.images = activeOutputs
    }
    return list
  }, [p.genHistory, previewIsThisRun, resultTaskId, prompt, activeOutputs, currentTags, chatStartedAt])

  /** 定位到指定轮次：平滑滚动 + 短暂高亮 */
  useEffect(() => {
    if (!scrollTargetId) return
    const el = feedRef.current?.querySelector<HTMLElement>(`[data-turn-id="${scrollTargetId}"]`)
    if (!el) {
      // 当前会话里没有这一轮（可能是「新建对话」之后翻到旧记录）：解除会话过滤后重试
      if (chatStartedAt != null) {
        setChatStartedAt(null)
        return
      }
      setScrollTargetId(null)
      return
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" })
    setHighlightTurnId(scrollTargetId)
    setScrollTargetId(null)
    const timer = window.setTimeout(() => setHighlightTurnId(null), 1800)
    return () => window.clearTimeout(timer)
  }, [scrollTargetId, turns.length, chatStartedAt])

  /** 历史成片刷新后临时链会失效：从本地素材库把真图物化回来 */
  const [hydrated, setHydrated] = useState<Record<string, string[]>>({})
  useEffect(() => {
    let alive = true
    const need = turns.filter((t) => !t.images.length && !t.pending && !(t.id in hydrated))
    if (!need.length) return
    void (async () => {
      const add: Record<string, string[]> = {}
      for (const t of need.slice(0, 12)) {
        try {
          const imgs = await listJobGeneratedImages(t.id)
          add[t.id] = imgs.map((x) => URL.createObjectURL(x.blob))
        } catch {
          add[t.id] = []
        }
      }
      if (alive) setHydrated((prev) => ({ ...prev, ...add }))
    })()
    return () => { alive = false }
  }, [turns, hydrated])

  const imgsOf = (t: ChatTurn): string[] => {
    if (t.images.length) return t.images
    if (hydrated[t.id]?.length) return hydrated[t.id]
    // cover 在提交瞬间挂的是「参考图缩略」，只有拿到真实成片信号后才可能是成片封面。
    // 提交下一个任务后本轮不再是 pending，但仍可能在生成中/云端刚结束没回图，
    // 此时必须继续留空，让「正在生成…」占位出现，绝不能把上传图当结果摆出来。
    if (t.pending || t.status === 'running' || t.status === 'queued') return []
    if (!t.resultReady) return []
    return t.cover ? [t.cover] : []
  }

  const currentRefs = items.map((i) => i.previewUrl).filter(Boolean) as string[]

  /** 每一轮实际用过的参考图缩略：历史轮从快照/缓存/IndexedDB 恢复，显示在提示词前 */
  const [turnRefs, setTurnRefs] = useState<Record<string, string[]>>({})
  const turnRefUrlsRef = useRef<Record<string, string[]>>({})
  useEffect(() => {
    let alive = true
    const need = turns.filter(
      (t) => t.id !== resultTaskId && !(t.id in turnRefUrlsRef.current),
    )
    if (!need.length) return
    void (async () => {
      const add: Record<string, string[]> = {}
      for (const t of need.slice(0, 12)) {
        const h = (p.genHistory || []).find((x) => x.id === t.id)
        try {
          const refs = await loadFreeformRefItems(t.id, h?.paramsSnapshot)
          add[t.id] = refs.map((r) => r.previewUrl).filter(Boolean) as string[]
        } catch {
          add[t.id] = []
        }
      }
      if (!alive) return
      Object.assign(turnRefUrlsRef.current, add)
      setTurnRefs((prev) => ({ ...prev, ...add }))
    })()
    return () => { alive = false }
  }, [turns, resultTaskId, p.genHistory])

  const feedRef = useRef<HTMLDivElement>(null)
  const asideListRef = useRef<HTMLDivElement>(null)
  /** 是否自动跟随到底部：用户主动往上翻时暂停，翻回底部附近自动恢复 */
  const feedFollowRef = useRef(true)
  /** 点左侧历史卡片定位时，跳过随后因解除会话过滤触发的一次自动回底 */
  const suppressAutoFollowRef = useRef(false)
  /** 上一次由我们设置的 scrollTop，用来区分「用户自己滚」和「内容变高」 */
  const feedSetTopRef = useRef(-1)

  const feedToBottom = useCallback(() => {
    const el = feedRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    feedSetTopRef.current = el.scrollTop
  }, [])

  /** 用户自己往上滚（scrollTop 小于我们设置的位置）就暂停跟随；滚回底部附近恢复 */
  useEffect(() => {
    const el = feedRef.current
    if (!el) return
    const onScroll = () => {
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight
      if (gap <= 140) { feedFollowRef.current = true; return }
      if (el.scrollTop < feedSetTopRef.current - 4) feedFollowRef.current = false
    }
    el.addEventListener("scroll", onScroll, { passive: true })
    return () => el.removeEventListener("scroll", onScroll)
  }, [])

  /**
   * 进入页面 / 任务数量变化时，自动定位到最新那条任务。
   * 历史成片是异步加载的，图片解码后会把内容继续撑高，
   * 所以这里用 ResizeObserver + img.onLoad 持续跟随，直到内容高度稳定。
   */
  useEffect(() => {
    const el = feedRef.current
    if (!el) return
    if (suppressAutoFollowRef.current) {
      // 本轮变化是「点历史卡片 → 解除会话过滤」引起的，交给定位 effect 滚动
      suppressAutoFollowRef.current = false
    } else {
      feedFollowRef.current = true
      feedSetTopRef.current = -1
    }
    const inner = el.firstElementChild as HTMLElement | null
    const stick = () => {
      if (feedFollowRef.current) feedToBottom()
    }
    stick()
    const ro = new ResizeObserver(() => stick())
    if (inner) ro.observe(inner)
    let alive = true
    const bindImgs = () => {
      if (!alive) return
      el.querySelectorAll("img").forEach((img) => {
        if (img.complete) return
        img.addEventListener("load", stick, { once: true })
      })
    }
    bindImgs()
    // 图片 / 本地回填分批到位，多补几次，直到高度稳定
    const timers = [120, 400, 900, 1600, 2600].map((ms) =>
      window.setTimeout(() => { bindImgs(); stick() }, ms),
    )
    return () => {
      alive = false
      ro.disconnect()
      timers.forEach((t) => window.clearTimeout(t))
    }
  }, [turns.length, feedToBottom])

  /** 本轮新出的图：强制回到底部，保证新结果可见 */
  useEffect(() => {
    if (!activeOutputs.length) return
    feedFollowRef.current = true
    feedToBottom()
  }, [activeOutputs.length, feedToBottom])

  /** 左侧历史列表默认停在最新一条（列表按时间倒序，最新在最上） */
  useEffect(() => {
    const el = asideListRef.current
    if (el) el.scrollTop = 0
  }, [historyCards.length])

  const [lightbox, setLightbox] = useState<{ turnId: string; url: string; index: number } | null>(null)
  const [composerCollapsed, setComposerCollapsed] = useState(false)
  const [historyCollapsed, setHistoryCollapsed] = useState(false)
  // 每轮提示词前的头像用登录账号昵称的首字（姓）
  const { account: currentAccount } = useAccount()
  const accountInitial = surnameOf(currentAccount?.name)

  // 整张输入卡都是拖拽上传区：从系统里把图片拖到卡片任意位置即可
  const [cardDropActive, setCardDropActive] = useState(false)
  const cardDragDepth = useRef(0)
  const takeDroppedFiles = useCallback((files: FileList | File[]) => {
    const room = Math.max(0, maxImages - items.length)
    if (!room) return
    const arr = Array.from(files)
      .filter((f) => !f.type || f.type.startsWith("image/"))
      .slice(0, room)
    if (!arr.length) return
    void (async () => {
      const prepared = await limitGate.prepare(arr)
      if (prepared?.length) onUpload(prepared)
    })()
  }, [items.length, limitGate, maxImages, onUpload])

  /**
   * 拖拽遮罩兜底：卡片内的参考图上传区会在自己的 drop 里 stopPropagation，
   * 外层收不到 onDrop，`松开即可上传参考图` 遮罩就会一直挂着。
   * 这里在 window 捕获阶段统一清理，无论文件最终由谁处理都不会残留。
   */
  useEffect(() => {
    const reset = () => {
      cardDragDepth.current = 0
      setCardDropActive(false)
    }
    const onDocDragLeave = (e: DragEvent) => {
      // relatedTarget 为空 = 已经拖出浏览器窗口，不会再收到 drop
      if (e.relatedTarget) return
      reset()
    }
    window.addEventListener("drop", reset, true)
    window.addEventListener("dragend", reset, true)
    window.addEventListener("blur", reset)
    document.addEventListener("dragleave", onDocDragLeave, true)
    return () => {
      window.removeEventListener("drop", reset, true)
      window.removeEventListener("dragend", reset, true)
      window.removeEventListener("blur", reset)
      document.removeEventListener("dragleave", onDocDragLeave, true)
    }
  }, [])

  // 按钮始终可点（有提示词且渠道就绪）；满 3 路时点下去再提示，不禁用
  const canGen = Boolean(
    prompt.trim() &&
      (isExternalChannel
        ? providerReady(activeChannelProvider) && externalModelId
        : !rhModelsLoading && !!rhModel && hasImages),
  )

  // 和换脸一致：价格只标在生成按钮旁，不再在下方写计算公式。
  const generatePrice = isExternalChannel
    ? ""
    : unitPriceValue !== null
      ? `${toCredits(unitPriceValue * countNum)} 积分`
      : ""
  const generateTitle = generatePrice
    ? `开始生成 · 预计 ${generatePrice}（${countNum} 张）`
    : "开始生成"

  const ratioOptions = withAutoImageRatio(isExternalChannel ? EXTERNAL_RATIOS : modelDef.ratios).map((r) => ({
    value: r,
    label:
      r === "auto" ? "智能"
      : r === "empty" ? "跟随原图"
      : r,
  }))

  return (
    <div className="flex h-[calc(100vh-4rem)] bg-[#F7F7F6]">
      {/* ============ 左：历史创作（卡片列表） ============ */}
      <aside className={cn(
        "flex shrink-0 flex-col border-r border-[#ECEDEF] bg-white transition-[width] duration-200",
        historyCollapsed ? "w-[44px]" : "w-[300px] xl:w-[320px]",
      )}>
        <div className={cn(
          "flex items-start justify-between pb-2.5 pt-4",
          historyCollapsed ? "flex-col items-center gap-3 px-1" : "px-4",
        )}>
          {historyCollapsed ? (
            <button
              type="button"
              title="展开历史栏"
              onClick={() => setHistoryCollapsed(false)}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-[#F5F6F8] hover:text-[#3B76E8]"
            >
              <ChevronsUpDown className="h-4 w-4" />
            </button>
          ) : (
            <>
              <div>
                <div className="text-[9px] font-medium tracking-[0.16em] text-muted-foreground/70">CREATION HISTORY</div>
                <div className="mt-1 text-[15px] font-semibold tracking-tight text-foreground">历史创作</div>
              </div>
              <button
                type="button"
                title="收起历史栏"
                onClick={() => setHistoryCollapsed(true)}
                className="flex items-center gap-1 rounded-lg border border-[#E3E7EE] bg-white px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33]"
              >
                <ChevronsUpDown className="h-3 w-3" /> 收起
              </button>
            </>
          )}
        </div>
        {!historyCollapsed && <div className="px-4 pb-3">
          <button
            type="button"
            onClick={handleNewConversation}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[#E3E7EE] bg-white text-[12px] font-medium text-foreground/80 transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33]"
          >
            <Plus className="h-3.5 w-3.5" /> 新建对话
          </button>
        </div>
        }
        <div ref={asideListRef} className={cn("min-h-0 flex-1 space-y-2 overflow-y-auto border-t border-[#F2F3F4] px-3 py-3", historyCollapsed && "hidden")}>
          {historyCards.length === 0 && (
            <p className="px-1 pt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
              还没有创作记录<br />生成后会显示在这里
            </p>
          )}
          {historyCards.map((h) => {
            // 提交时的 cover 是参考图缩略；没有真实成片信号就不挂到历史卡上
            const realImg = h.imageDataUrls?.[0] || h.images?.[0] || null
            const inFlight = h.status === 'running' || h.status === 'queued'
            const resultReady = Boolean(realImg || h.hasResult || (Number(h.resultCount) || 0) > 0)
            const cover = realImg || (!inFlight && resultReady ? (h.coverDataUrl || h.coverUrl || null) : null)
            const active = h.id === (activeCardId ?? resultTaskId)
            const statusText = h.status === "running" || h.status === "queued"
              ? "生成中"
              : h.status === "failed" ? "失败"
              : h.status === "cancelled" ? "已取消" : "完成"
            return (
              <button
                key={h.id}
                type="button"
                onClick={() => scrollToHistoryTask(h.id)}
                className={cn(
                  "w-full rounded-xl border px-3 py-2.5 text-left transition-colors",
                  active
                    ? "border-[#E8D9BC] bg-[#FBF6EC]"
                    : "border-[#EFF1F4] bg-white hover:border-[#E0E6EF] hover:bg-[#FCFCFB]",
                )}
              >
                <p className={cn(
                  "line-clamp-2 text-[12px] leading-[1.45]",
                  active ? "text-[#4B3B1F]" : "text-foreground/85",
                )}>
                  {h.prompt || h.title || "图片创作"}
                </p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] tabular-nums text-muted-foreground/80">{formatTime(h.createdAt)}</span>
                  {active ? (
                    <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#F3E7CF] px-1.5 py-0.5 text-[9px] font-medium text-[#8A6B33]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#C79A4B]" aria-hidden />
                      当前
                    </span>
                  ) : statusText !== "完成" ? (
                    <span className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 text-[9px] font-medium",
                      statusText === "生成中" ? "bg-[#E8F0FE] text-[#2F63C9]"
                        : statusText === "失败" ? "bg-[#FDECEC] text-[#C0392B]"
                        : "bg-[#F2F3F5] text-muted-foreground",
                    )}>{statusText}</span>
                  ) : null}
                </div>
                {cover ? (
                  <img
                    src={cover}
                    alt=""
                    className="mt-2.5 h-16 w-16 rounded-lg border border-[#EFF1F4] object-cover"
                  />
                ) : (
                  <span className="mt-2.5 block h-16 w-16 rounded-lg bg-[#F5F6F8]" />
                )}
              </button>
            )
          })}
        </div>
      </aside>

      {/* ============ 中：结果在上 + 输入在下 ============ */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={feedRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[900px] px-8 py-8">
            {freshChat || turns.length === 0 ? (
              // 欢迎态：新建对话后回到这里（与「格调大师」一致）
              <div className="flex min-h-[300px] flex-col items-center justify-center text-center">
                <h1 className="text-[28px] font-light tracking-wide text-foreground/75">
                  你好，想创作什么
                </h1>
                <p className="mt-3 text-[12px] text-muted-foreground">
                  上传参考图、输入文字或 @ 主体，生成的作品会出现在这里
                </p>
              </div>
            ) : (
              <div className="space-y-10 pb-6">
                {turns.map((t) => (
                  <div
                    key={t.id}
                    data-turn-id={t.id}
                    className={cn(
                      "scroll-mt-6 space-y-3 rounded-2xl transition-colors",
                      highlightTurnId === t.id && "bg-[#FBF7EC] ring-1 ring-[#E8D9BC]",
                    )}
                  >
                    {/* 一行提示词：账号头像 + 参考图缩略 + 文案 + 参数标签 */}
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        title={currentAccount?.name || "本机账号"}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F3E7CF] text-[10px] font-semibold text-[#8A6B33] ring-1 ring-[#E8D9BC]"
                      >
                        {accountInitial}
                      </span>
                      {(() => {
                        const refs = t.id === resultTaskId ? currentRefs : (turnRefs[t.id] || [])
                        const shown = refs.slice(0, 6)
                        return (
                          <>
                            {shown.map((url, i) => (
                              <img
                                key={i}
                                src={url}
                                alt={`参考图 ${i + 1}`}
                                title={`本轮参考图 ${i + 1} / ${refs.length}`}
                                className="h-7 w-7 rounded border border-[#E3E7EE] object-cover"
                              />
                            ))}
                            {refs.length > shown.length && (
                              <span className="flex h-7 min-w-7 items-center justify-center rounded border border-[#E3E7EE] bg-[#F7F8FA] px-1 text-[10px] tabular-nums text-muted-foreground">
                                +{refs.length - shown.length}
                              </span>
                            )}
                          </>
                        )
                      })()}
                      <span className="max-w-[430px] truncate text-[10px] text-foreground/70">{t.prompt}</span>
                      <span className="text-[10px] text-muted-foreground">{t.tags}</span>
                    </div>

                    {/* 生成的人物大图 */}
                    <div className="flex flex-wrap gap-3 pl-9">
                      {imgsOf(t).map((url, i) => (
                        <button
                          key={`${t.id}-${i}`}
                          type="button"
                          title="点击查看大图"
                          onClick={() => setLightbox({ turnId: t.id, url, index: i })}
                          className="group overflow-hidden rounded-xl border border-[#ECEDEF] bg-white shadow-sm hover-lift"
                        >
                          <img
                            src={url}
                            alt={`生成结果 ${i + 1}`}
                            className="max-h-[420px] max-w-[320px] object-contain"
                            onError={(e) => { e.currentTarget.style.visibility = "hidden" }}
                          />
                        </button>
                      ))}
                      {(t.pending || t.status === 'running' || t.status === 'queued') && imgsOf(t).length === 0 && (
                        <div className="flex h-[360px] w-[280px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#DDE2EA] bg-white/60 text-[12px] text-muted-foreground">
                          <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#C9D7F0] border-t-[#3B76E8]" />
                          {t.status === 'queued' && !t.pending ? '排队中…' : '正在生成…'}
                        </div>
                      )}
                      {(t.status === 'failed' || t.status === 'cancelled') && imgsOf(t).length === 0 && (
                        <div className="flex h-[360px] w-[280px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#EDE7E7] bg-white/50 text-[12px] text-muted-foreground/80">
                          未生成图片
                        </div>
                      )}
                    </div>

                    {/* 图下备注与操作图标 */}
                    <div className="pl-9">
                      {imgsOf(t).length > 0 && (
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>备注：未命名</span>
                          <button
                            type="button"
                            title="重新编辑：回填提示词、参考图和当时的生成参数"
                            onClick={() => editTurn(t)}
                            className="hover:text-[#3B76E8]"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                      <div className="mt-2 flex items-center gap-4 text-muted-foreground">
                        <button
                          type="button"
                          title="编辑：回填提示词和参考图到输入框"
                          onClick={() => editTurn(t)}
                          className="hover:text-[#3B76E8]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="复用这一轮：回填提示词、参考图与参数"
                          onClick={() => {
                            const item = (p.genHistory || []).find((h) => h.id === t.id)
                            if (item) openHistoryCard(item)
                          }}
                          className="hover:text-[#3B76E8]"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="删除这条创作"
                          onClick={() => {
                            p.deleteHistoryItem?.(t.id)
                            // 删掉的正是当前预览的那条：清掉预览区，但保留会话视图
                            if (t.id === resultTaskId) {
                              markPreviewTask(null)
                              setResultUrl(null)
                              setResultOutputs([])
                              setErrorMsg(null)
                            }
                          }}
                          className="hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {t.pending && (
                      <div className="flex items-center gap-3 pl-9 text-[11px] text-muted-foreground">
                        <span>{jobDisplayStatus || "生成中…"}{elapsedSec > 0 ? ` · ${elapsedSec}s` : ""}</span>
                        <button type="button" onClick={cancelCurrentRun} className="text-[#3B76E8] hover:underline">取消</button>
                      </div>
                    )}
                    {t.status === "failed" && (
                      <p className="pl-9 text-[11px] text-destructive">{t.statusMessage || errorMsg || "生成失败"}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ============ 下：固定输入卡片 ============ */}
        <div className="shrink-0 px-6 pb-5 pt-2">
          <div
            className={cn(
              "relative mx-auto w-full max-w-[900px] rounded-[22px] border bg-white p-4 shadow-[0_2px_18px_rgba(23,26,33,0.06)] transition-colors",
              cardDropActive ? "border-[#3B76E8] ring-2 ring-[#3B76E8]/20" : "border-[#ECEDEF]",
            )}
            onDragEnter={(e) => {
              if (!e.dataTransfer.types.includes("Files")) return
              e.preventDefault()
              cardDragDepth.current += 1
              setCardDropActive(true)
            }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes("Files")) return
              e.preventDefault()
              e.dataTransfer.dropEffect = "copy"
              if (!cardDropActive) setCardDropActive(true)
            }}
            onDragLeave={(e) => {
              // 指针移出卡片本体才收遮罩；在卡片内子元素之间移动保持高亮
              const next = e.relatedTarget as Node | null
              if (next && e.currentTarget.contains(next)) return
              cardDragDepth.current = 0
              setCardDropActive(false)
            }}
            onDrop={(e) => {
              if (!e.dataTransfer.types.includes("Files")) return
              e.preventDefault()
              cardDragDepth.current = 0
              setCardDropActive(false)
              if (e.dataTransfer.files?.length) takeDroppedFiles(e.dataTransfer.files)
            }}
          >
            {historyCards.length > 0 && (
              <button
                type="button"
                title="回到最近一次创作"
                aria-label="回到最近任务"
                onClick={() => scrollToHistoryTask(historyCards[0].id)}
                className="absolute -top-11 right-3 z-30 flex h-9 w-9 items-center justify-center rounded-full border border-[#E3E7EE] bg-white/95 text-[#8A6B33] shadow-[0_2px_10px_rgba(23,26,33,0.10)] backdrop-blur-sm transition-all hover:border-[#C79A4B] hover:bg-white hover:shadow-[0_4px_14px_rgba(23,26,33,0.14)]"
              >
                <Clock className="h-4 w-4" />
              </button>
            )}
            {cardDropActive && (
              <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 rounded-[22px] bg-[#EEF4FE]/92 text-[13px] font-medium text-[#2F63C9] backdrop-blur-[1px]">
                <ImagePlus className="h-5 w-5" />
                松开即可上传参考图
              </div>
            )}
            {/* 参考图行：整宽铺开，收起按钮在右上 */}
            <div className="flex items-start justify-between gap-2">
              {!composerCollapsed && (
                <div className="min-w-0 flex-1">
                  <MultiImageUploader
                    label=""
                    items={items}
                    maxCount={maxImages}
                    composer
                    tone="cool"
                    badgeStartIndex={1}
                    onChange={handleItemsChange}
                    onUpload={onUpload}
                    onClearAll={handleClearAll}
                  />
                  {items.length > 1 && (
                    <p className="mt-1 text-[9px] leading-tight text-muted-foreground/70">
                      拖动缩略图可调顺序
                    </p>
                  )}
                </div>
              )}
              {composerCollapsed && (
                <button
                  type="button"
                  onClick={() => setComposerCollapsed(false)}
                  className="min-w-0 flex-1 truncate text-left text-[12px] text-muted-foreground"
                >
                  {prompt || "上传参考图片、输入文字或 @ 主体，描述你的图片创作要求。"}
                </button>
              )}
              <button
                type="button"
                title={composerCollapsed ? "展开输入" : "收起输入"}
                onClick={() => setComposerCollapsed((v) => !v)}
                className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-white/70"
              >
                {composerCollapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
            </div>

            {/* 提示词：独占整宽，不被参考图挤窄 */}
            {!composerCollapsed && (
              <div className="mt-2 rounded-[16px] bg-[#F7F8FA] px-3 pb-2 pt-2.5">
                <PromptMentionInput
                  value={prompt}
                  onChange={setPromptText}
                  items={items}
                  mentionIds={promptMentionIds}
                  onMentionIdsChange={updatePromptMentionIds}
                  onPasteImages={(files) => takeDroppedFiles(files)}
                  disabled={false}
                  registerClear={registerPromptClear}
                  registerUndo={registerPromptUndo}
                  registerReplace={registerPromptReplace}
                  onCanUndoChange={setCanUndoPrompt}
                  placeholder="上传参考图片、输入文字或 @ 主体，支持 Ctrl+V 粘贴图片"
                  className="h-[86px] min-h-[86px] max-h-[86px] overflow-y-auto rounded-none border-0 bg-transparent px-0 py-0 shadow-none focus:border-0 focus-visible:shadow-none [scrollbar-width:thin]"
                />
                <div className="mt-0.5 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    disabled={!canUndoPrompt}
                    onClick={() => undoPromptRef.current?.()}
                    title="撤回上一步修改（Ctrl/Cmd+Z）"
                    className="flex items-center gap-1 text-[11px] text-[#9AA2B1] hover:text-[#3B76E8] disabled:pointer-events-none disabled:opacity-40"
                  >
                    <Undo2 className="h-3 w-3" /> 撤回
                  </button>
                  <button
                    type="button"
                    disabled={!String(prompt || "").trim()}
                    onClick={() => void handleCopyPrompt()}
                    title="复制提示词（保留 @图片1、@图片2 引用）"
                    className="flex items-center gap-1 text-[11px] text-[#9AA2B1] hover:text-[#3B76E8] disabled:pointer-events-none disabled:opacity-40"
                  >
                    {promptCopied ? <Check className="h-3 w-3 text-[#3B76E8]" /> : <Copy className="h-3 w-3" />}
                    {promptCopied ? "已复制" : "复制"}
                  </button>
                  <button
                    type="button"
                    disabled={!String(prompt || "").trim()}
                    onClick={() => clearPromptRef.current?.()}
                    title="清空提示词"
                    className="flex items-center gap-1 text-[11px] text-[#9AA2B1] hover:text-[#E5533D] disabled:pointer-events-none disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" /> 清空
                  </button>
                  <button
                    type="button"
                    disabled={!String(prompt || "").trim() || promptOptimizing}
                    onClick={() => void handleOptimizePrompt()}
                    title="调用 gpt-image 2.5 提示词规则润色当前提示词并回填（可点撤回还原）"
                    className="flex items-center gap-1 rounded-full bg-[#3B76E8]/10 px-2.5 py-1 text-[11px] font-medium text-[#3B76E8] transition hover:bg-[#3B76E8]/16 disabled:pointer-events-none disabled:opacity-40"
                  >
                    {promptOptimizing ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : promptOptDone ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {promptOptimizing ? "润色中…" : promptOptDone ? "已润色" : "提示词优化"}
                  </button>
                </div>
                {promptOptError && (
                  <p className="mt-1 text-right text-[11px] text-[#E5533D]">{promptOptError}</p>
                )}
              </div>
            )}

            {/* 底部一排下拉 + 右下圆形发送 */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {/* 生成类型：目前只有「图片生成」，渠道固定 RunningHub AI */}
                <span
                  title="生成类型：图片生成 · 渠道 RunningHub AI"
                  className="flex h-8 items-center gap-1 rounded-full border border-[#CFDCF5] bg-white px-2.5 text-[11px] font-medium text-[#3B76E8]"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  图片生成
                </span>

                <div className="w-auto min-w-[118px]">
                  {isExternalChannel ? (
                    <SearchableSelect
                      className="h-8 w-auto rounded-full border-0 bg-[#F2F3F5] px-3 text-[11px] text-[#3F4756] hover:bg-[#ECEEF1] [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:opacity-60"
                      value={externalModelId || undefined}
                      onChange={setExternalModelId}
                      disabled={!externalModels.length}
                      placeholder={externalModels.length ? "选择或搜索模型" : "请到 API 设置勾选要展示的模型"}
                      searchPlaceholder="输入模型名搜索…"
                      emptyText="没有匹配的模型"
                      options={externalModels.map((m) => ({
                        value: m.value,
                        label: m.label,
                        keywords: `${m.value} ${m.label}`,
                      }))}
                    />
                  ) : (
                    <SearchableSelect
                      className="h-8 w-auto rounded-full border-0 bg-[#F2F3F5] px-3 text-[11px] text-[#3F4756] hover:bg-[#ECEEF1] [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:opacity-60"
                      value={modelFamily}
                      onChange={(v) => setModelFamily(v as ModelFamily)}
                      disabled={rhModelsLoading || !rhModels.length}
                      placeholder={rhModelsLoading ? "正在加载模型…" : "选择或搜索模型"}
                      searchPlaceholder="输入模型名搜索…"
                      emptyText={rhModelsError || "没有可用的 image-to-image 模型"}
                      options={rhModels.map((model) => ({
                        value: model.id,
                        label: model.displayName,
                        keywords: `${model.fullId} ${model.displayName} ${model.edition}`,
                      }))}
                    />
                  )}
                </div>

                {(isExternalChannel || modelDef.supportsResolution) && (
                  <Select value={resolution} onValueChange={setRes}>
                    <SelectTrigger className="h-8 w-auto gap-1 rounded-full border border-[#DFE4EC] bg-white px-2.5 text-[11px] text-[#3F4756] [&>span]:text-[11px] [&>span]:font-normal [&>span]:text-[#3F4756] [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:text-[#9AA2B1]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(!isExternalChannel && modelDef.resolutions ? modelDef.resolutions : RES_OPTIONS).map((o) => (
                        <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}

                {(isExternalChannel || modelDef.showRatio !== false) && (
                  <Select value={aspectRatio} onValueChange={setRatio}>
                    <SelectTrigger className="h-8 w-auto gap-1 rounded-full border border-[#DFE4EC] bg-white px-2.5 text-[11px] text-[#3F4756] [&>span]:text-[11px] [&>span]:font-normal [&>span]:text-[#3F4756] [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:text-[#9AA2B1]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ratioOptions.map((o) => (
                        <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}

                <Select value={imageCount} onValueChange={setImageCount}>
                  <SelectTrigger className="h-8 w-auto gap-1 rounded-full border border-[#DFE4EC] bg-white px-2.5 text-[11px] text-[#3F4756] [&>span]:text-[11px] [&>span]:font-normal [&>span]:text-[#3F4756] [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:text-[#9AA2B1]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COUNT_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col items-center gap-0.5">
                <button
                  type="button"
                  disabled={!canGen}
                  onClick={handleGenerate}
                  title={generateTitle}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E7D9BC] text-white shadow-[0_1px_3px_rgba(23,26,33,0.12)] transition-colors hover:bg-[#DFCEA9] disabled:cursor-not-allowed disabled:bg-[#F0F1F3] disabled:text-[#C4C9D2] disabled:opacity-100"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
                {generatePrice && (
                  <span className="whitespace-nowrap text-[9px] tabular-nums text-[#9AA2B1]">
                    {generatePrice}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {lightbox && (() => {
        const turn = turns.find((t) => t.id === lightbox.turnId)
        const hist = (p.genHistory || []).find((h) => h.id === lightbox.turnId)
        const turnImgs = turn ? imgsOf(turn) : []
        const resultImgs = turnImgs.length ? turnImgs : [lightbox.url]
        const refs = (lightbox.turnId === resultTaskId ? currentRefs : turnRefs[lightbox.turnId]) || []
        const sc = (hist?.scalars || hist?.paramsSnapshot?.scalars || {}) as Record<string, unknown>
        const modelRaw = String(sc.modelFamily || sc.modelSlug || "").replace(/^ext:/, "")
        const modelLabel = freeformRhModels().find((m) => m.id === modelRaw)?.displayName || modelRaw || ""
        const outputParams = [
          modelLabel,
          String(sc.aspectRatio || ""),
          String(sc.resolution || "").toUpperCase(),
          `${resultImgs.length || 1} 张`,
        ].filter(Boolean).join(" · ")
        const refParams = refs.length ? `参考图 ${refs.length} 张` : "无参考图"
        return (
          <ResultDetailViewer
            open
            inputImages={refs.map((url, i) => ({ url, label: `参考图 ${i + 1}` }))}
            inputLabel="参考图"
            resultImages={resultImgs}
            resultIndex={lightbox.index}
            prompt={String(turn?.prompt || hist?.prompt || prompt || "")}
            moduleLabel="自由创作"
            outputParams={outputParams}
            refParams={refParams}
            operator={currentAccount?.name || "本机账号"}
            taskId={String(hist?.aigcJobId || lightbox.turnId)}
            name={String(hist?.title || "未命名")}
            onRename={hist ? (n) => p.patchGenHistory?.(hist.id, { title: n }) : undefined}
            createdAt={formatTime(hist?.createdAt)}
            downloadPrefix="freeform"
            toolKey="freeform-gen"
            actions={(
              <>
                {turn && (
                  <button
                    type="button"
                    onClick={() => { setLightbox(null); editTurn(turn) }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E4DC] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#4A505A] transition-colors hover:bg-[#F2F3F6]"
                  >
                    <Pencil className="h-3.5 w-3.5" /> 重新编辑
                  </button>
                )}
                {hist && (
                  <button
                    type="button"
                    onClick={() => { setLightbox(null); openHistoryCard(hist) }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E4DC] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#4A505A] transition-colors hover:bg-[#F2F3F6]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> 复用这轮
                  </button>
                )}
              </>
            )}
            onClose={() => setLightbox(null)}
          />
        )
      })()}

      <CostConfirmDialog
        costConfirmOpen={cost.costConfirmOpen}
        costConfirmPriceText={cost.costConfirmPriceText}
        dontShowToday={cost.dontShowToday}
        setDontShowToday={cost.setDontShowToday}
        confirmCostAction={cost.confirmCostAction}
        cancelCostConfirm={cost.cancelCostConfirm}
      />
      {limitGate.dialog}
    </div>
  )
}
