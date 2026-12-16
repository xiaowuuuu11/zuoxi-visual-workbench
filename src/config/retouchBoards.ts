import type { LucideIcon } from "lucide-react"
import { Brush, Eraser, Expand, ScanFace } from "lucide-react"

export interface RetouchBoardItem {
  key: string
  name: string
  enName: string
  desc: string
  icon: LucideIcon
}

/** 修图板块：高清放大已接入；其余三项先占位，工作流接入后替换即可 */
export const RETOUCH_BOARDS: RetouchBoardItem[] = [
  {
    key: "face-upscale",
    name: "高清放大",
    enName: "HD UPSCALE",
    desc: "放大图片并修复细节，支持批量处理与脸部修复。",
    icon: ScanFace,
  },
  {
    key: "retouch-inpaint",
    name: "局部重绘",
    enName: "LOCAL REPAINT",
    desc: "上传一张图并描述要改的内容，只重绘指定区域，其余保持不变。",
    icon: Brush,
  },
  {
    key: "retouch-dewrinkle",
    name: "衣服祛皱",
    enName: "GARMENT DEWRINKLE",
    desc: "去除服装褶皱，保留面料质感与版型。",
    icon: Eraser,
  },
  {
    key: "retouch-outpaint",
    name: "扩图",
    enName: "IMAGE EXPAND",
    desc: "按构图需要向外延展画面，补齐背景。",
    icon: Expand,
  },
]
