import { useCallback, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import type { LucideIcon } from "lucide-react"
import { TOOL_REGISTRY, type AigcToolConfig } from "@/config/toolRegistry"
// 打包进 assets，预览子路径下也能稳定加载（不要用裸 /public 绝对路径）
import coverProductShoot from "@/assets/home-covers/product-shoot.jpg"
import coverFaceSwap from "@/assets/home-covers/face-swap.jpg"
import coverOutfitChange from "@/assets/home-covers/outfit-change.jpg"
import coverUpscaleBefore from "@/assets/home-covers/face-upscale-before.jpg"
import coverUpscaleAfter from "@/assets/home-covers/face-upscale-after.jpg"
import coverPoseTransfer from "@/assets/home-covers/pose-transfer.jpg"
import coverFreeformGen from "@/assets/home-covers/freeform-gen.jpg"
import coverOutdoorShoot from "@/assets/home-covers/outdoor-shoot.jpg"
import coverAiChat from "@/assets/home-covers/ai-chat.jpg"
import coverColorSwap from "@/assets/home-covers/color-swap.jpg"
import coverColorSwapBefore from "@/assets/home-covers/color-swap-before.jpg"
import coverColorSwapAfter from "@/assets/home-covers/color-swap-after.jpg"
import coverOutfitVideo from "@/assets/home-covers/outfit-video.webp"

export type ToolCoverTone =
  | "shoot"
  | "outfit"
  | "face"
  | "upscale"
  | "pose"
  | "background"
  | "color"
  | "flat"
  | "chat"
  | "default"

export type HomeToolCard = {
  key: string
  title: string
  description: string
  icon: LucideIcon
  enabled: boolean
  badge?: string
  categoryId: string
  coverTone: ToolCoverTone
  /** 真实封面图；有则优先于示意封面 */
  coverImage?: string
  /** 可拖对比：左原图 / 右结果（高清放大） */
  compareBefore?: string
  compareAfter?: string
  /** 大卡展示（有封面图视觉） */
  featured: boolean
  shortLabel: string
}

export type HomeCategory = {
  id: string
  label: string
}

/** 类目：全部 / 图像 / 视频（当前工具均为图像；视频位预留） */
export const HOME_CATEGORIES: HomeCategory[] = [
  { id: "all", label: "全部" },
  { id: "image", label: "图像" },
  { id: "video", label: "视频" },
]

const TOOL_META: Record<
  string,
  {
    categoryId: string
    coverTone: ToolCoverTone
    featured: boolean
    shortLabel: string
    blurb?: string
    coverImage?: string
    compareBefore?: string
    compareAfter?: string
  }
> = {
  "ai-chat": {
    categoryId: "image",
    coverTone: "chat",
    featured: true,
    shortLabel: "AI 聊天",
    blurb: "多轮对话写提示词，可带参考图，一键送到一句话改图",
    coverImage: coverAiChat,
  },
  "product-shoot": {
    categoryId: "image",
    coverTone: "shoot",
    featured: true,
    shortLabel: "棚拍出图",
    blurb: "服装 + 人物参考，一键出电商棚拍模特图",
    // 左侧搭配素材，右侧成图
    coverImage: coverProductShoot,
  },
  "outfit-change": {
    categoryId: "image",
    coverTone: "outfit",
    featured: true,
    shortLabel: "一键换装",
    blurb: "上装 / 下装 / 多件换装，细节可补图",
    // 图1 原图 + 图2 上装 + 图3 下装 → 图4 成图
    coverImage: coverOutfitChange,
  },
  "outdoor-shoot": {
    categoryId: "image",
    coverTone: "shoot",
    featured: true,
    shortLabel: "外景出图",
    blurb: "主场景 + 替换人物，出种草图、旗舰店主图或创意海报",
    // 左两张参考 → 右外景成片
    coverImage: coverOutdoorShoot,
  },
  "face-swap": {
    categoryId: "image",
    coverTone: "face",
    featured: true,
    shortLabel: "智能换脸",
    blurb: "人物形象迁移到姿势图，支持多角度参考",
    // 图1 待换脸 + 图2 人物形象 → 图3 成图
    coverImage: coverFaceSwap,
  },
  "face-upscale": {
    categoryId: "image",
    coverTone: "upscale",
    featured: false,
    shortLabel: "高清放大",
    blurb: "细节修复 + 脸部精修，出图更清晰",
    compareBefore: coverUpscaleBefore,
    compareAfter: coverUpscaleAfter,
  },
  "pose-transfer": {
    categoryId: "image",
    coverTone: "pose",
    featured: false,
    shortLabel: "姿势迁移",
    blurb: "按姿势参考图让模特重新摆拍",
    // 图1 原图 + 图2 姿势参考 → 图3 成图
    coverImage: coverPoseTransfer,
  },
  "color-swap": {
    categoryId: "image",
    coverTone: "color",
    featured: false,
    shortLabel: "一键换色",
    blurb: "上传款式与参考色，一键换出目标颜色",
    // 可拖对比：左原色 / 右换色后（与高清放大同交互）
    compareBefore: coverColorSwapBefore,
    compareAfter: coverColorSwapAfter,
    // 列表小卡等无对比时的兜底静图
    coverImage: coverColorSwap,
  },
  "person-three-view": {
    categoryId: "image",
    coverTone: "default",
    featured: false,
    shortLabel: "人物三视图",
    blurb: "形象图 + 比例/服装参考，生成人物三视图",
  },
  "flat-to-3d": {
    categoryId: "image",
    coverTone: "flat",
    featured: false,
    shortLabel: "平铺转 3D",
    blurb: "平铺服装转立体效果",
  },
  "virtual-launch": {
    categoryId: "image",
    coverTone: "default",
    featured: false,
    shortLabel: "无实物上新",
    blurb: "没有成衣样也能先出上新主图与种草图",
  },
  "freeform-gen": {
    categoryId: "image",
    coverTone: "default",
    featured: true,
    shortLabel: "一句话改图",
    blurb: "文生图 / 图生图，覆盖标准生图模型，统一低价渠道",
    coverImage: coverFreeformGen,
  },
  "outfit-video": {
    categoryId: "video",
    coverTone: "shoot",
    featured: true,
    shortLabel: "服装展示视频",
    blurb: "模特图 + 平铺图，生成服装展示视频",
    coverImage: coverOutfitVideo,
  },
  "video-upscale": {
    categoryId: "video",
    coverTone: "upscale",
    featured: false,
    shortLabel: "视频放大",
    blurb: "上传视频或接收服装展示视频结果，一键放大",
  },
}

function toCard(tool: AigcToolConfig): HomeToolCard {
  const meta = TOOL_META[tool.toolKey] || {
    categoryId: "image",
    coverTone: "default" as ToolCoverTone,
    featured: false,
    shortLabel: tool.name,
  }
  return {
    key: tool.toolKey,
    title: tool.name,
    description: meta.blurb || tool.description,
    icon: tool.icon,
    enabled: tool.enabled,
    badge: tool.enabled ? undefined : tool.comingSoon || "即将上线",
    categoryId: meta.categoryId,
    coverTone: meta.coverTone,
    coverImage: meta.coverImage,
    compareBefore: meta.compareBefore,
    compareAfter: meta.compareAfter,
    featured: meta.featured,
    shortLabel: meta.shortLabel,
  }
}

export function useHome() {
  const navigate = useNavigate()
  const [activeCategoryId, setActiveCategoryId] = useState("all")

  /** 首页精选卡片展示顺序：AI 聊天作写词入口置顶，再接一句话改图与各出图工具 */
  const FEATURED_ORDER: string[] = [
    "ai-chat", // AI 聊天（写提示词入口）
    "freeform-gen", // 一句话改图
    "product-shoot", // 棚拍图
    "outdoor-shoot", // 外景图
    "face-swap", // 换脸
    "outfit-change", // 换装
  ]

  /** 首页小工具包：精选大图取消后并入此包 + 下方轻量工具 */
  const TOOLKIT_ORDER: string[] = [
    "face-upscale",
    "color-swap",
    "person-three-view",
    "flat-to-3d",
    "virtual-launch",
  ]

  /** 已上线产品不再展示「背景生成」入口 */
  const HIDDEN_HOME_TOOLS = new Set(["ai-background", "pose-transfer"])

  const toolCards = useMemo(
    () => TOOL_REGISTRY.filter((t) => !HIDDEN_HOME_TOOLS.has(t.toolKey)).map(toCard),
    [],
  )

  const filteredCards = useMemo(() => {
    if (activeCategoryId === "all") return toolCards
    return toolCards.filter((c) => c.categoryId === activeCategoryId)
  }, [toolCards, activeCategoryId])

  const featuredCards = useMemo(() => {
    const list = filteredCards.filter((c) => c.featured)
    const rank = new Map(FEATURED_ORDER.map((k, i) => [k, i]))
    return [...list].sort((a, b) => {
      const ra = rank.has(a.key) ? (rank.get(a.key) as number) : 1000
      const rb = rank.has(b.key) ? (rank.get(b.key) as number) : 1000
      return ra - rb
    })
  }, [filteredCards])
  const toolkitCards = useMemo(() => {
    const rank = new Map(TOOLKIT_ORDER.map((k, i) => [k, i]))
    const list = filteredCards.filter((c) => rank.has(c.key))
    return [...list].sort((a, b) => (rank.get(a.key)! - rank.get(b.key)!))
  }, [filteredCards])

  const compactCards = useMemo(() => {
    const inPack = new Set(TOOLKIT_ORDER)
    // 小工具包已单独展示；其余非精选仍走下方轻量网格（当前通常为空）
    return filteredCards.filter((c) => !c.featured && !inPack.has(c.key))
  }, [filteredCards])

  const categoryStats = useMemo(() => {
    const map = new Map<string, number>()
    for (const c of HOME_CATEGORIES) map.set(c.id, 0)
    map.set("all", toolCards.length)
    for (const card of toolCards) {
      map.set(card.categoryId, (map.get(card.categoryId) || 0) + 1)
    }
    return map
  }, [toolCards])

  const openTool = useCallback(
    (key: string, enabled: boolean) => {
      if (!enabled) {
        toast.message("即将上线", {
          description: "该工具还在准备中，敬请期待",
        })
        return
      }
      navigate(`/workbench?tool=${encodeURIComponent(key)}`)
    },
    [navigate],
  )

  const goWorkbench = useCallback(() => {
    navigate("/workbench")
  }, [navigate])

  return {
    categories: HOME_CATEGORIES,
    activeCategoryId,
    setActiveCategoryId,
    categoryStats,
    featuredCards,
    toolkitCards,
    compactCards,
    openTool,
    goWorkbench,
  }
}
