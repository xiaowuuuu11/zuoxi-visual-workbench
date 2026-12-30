import type { LucideIcon } from "lucide-react"
import { Shirt, Repeat2, Sparkles, Images, PersonStanding } from "lucide-react"
import coverOutfitChange from "@/assets/home-covers/outfit-change.jpg"
import coverFaceSwap from "@/assets/home-covers/face-swap.jpg"
import coverFreeformGen from "@/assets/home-covers/freeform-gen.jpg"
import coverPoseTransfer from "@/assets/home-covers/pose-transfer.jpg"

/**
 * 三大创作板块。
 * 板块是产品层的叫法（对齐格调大师），底层复用已经跑通的工具能力，
 * toolKey 必须与 toolRegistry.ts 中的 AigcToolConfig.toolKey 一致。
 */
export interface CreativeBoard {
  key: string
  name: string
  enName: string
  desc: string
  toolKey: string
  icon: LucideIcon
  cover: string
  steps: string[]
}

export const CREATIVE_BOARDS: CreativeBoard[] = [
  {
    key: "free-outfit",
    name: "自由换衣",
    enName: "FREE OUTFIT CHANGE",
    desc: "上传人物与服装参考，一键换上上装、下装或多件搭配，细节可补图。",
    toolKey: "outfit-change",
    icon: Shirt,
    cover: coverOutfitChange,
    steps: ["上传人物图", "选择服装参考", "一键生成"],
  },
  {
    key: "model-set",
    name: "模特套图",
    enName: "MODEL SET",
    desc: "一张服装图配一个模特，按正面 / 侧面 / 背面批量出一整套模特图。",
    toolKey: "model-set",
    icon: Images,
    cover: coverOutfitChange,
    steps: ["上传服装", "选择模特与角度", "批量出套图"],
  },
  {
    key: "face-bg",
    name: "换脸换背景",
    enName: "FACE & BACKGROUND SWAP",
    desc: "把人物形象迁移到目标姿势与背景，支持多角度脸部参考。",
    toolKey: "face-swap",
    icon: Repeat2,
    cover: coverFaceSwap,
    steps: ["上传目标场景", "上传人物形象", "一键合成"],
  },
  {
    key: "pose-transfer",
    name: "姿势迁移",
    enName: "POSE TRANSFER",
    desc: "上传姿势参考图与人物图，直接调用模型 API 把人物动作迁移到目标姿势。",
    toolKey: "pose-transfer",
    icon: PersonStanding,
    cover: coverPoseTransfer,
    steps: ["上传姿势参考图", "上传人物图", "一键生成"],
  },
  {
    key: "free-create",
    name: "自由创作",
    enName: "FREE CREATION",
    desc: "一句话或一张参考图，自由生成电商视觉大片，多模型可选。",
    toolKey: "freeform-gen",
    icon: Sparkles,
    cover: coverFreeformGen,
    steps: ["输入创意描述", "可选参考图", "自由出图"],
  },
]

export function boardByToolKey(toolKey: string): CreativeBoard | undefined {
  return CREATIVE_BOARDS.find((b) => b.toolKey === toolKey)
}
