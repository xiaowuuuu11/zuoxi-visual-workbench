/**
 * 上传空态统一视觉。
 *
 * 参考「格调大师」：空状态不是「白色虚线框 + 黑色加号」，而是
 * 白底实心圆角块 + 居中蓝色加号 / 灰色线描图标，说明文字用中性灰、
 * 导入入口用蓝色文字链接。所有上传组件共用这里的一组类名，保证全局一致。
 */

/** 空态块：白底 + 极浅描边 + 极轻投影，hover 略加深并浮起 */
export const UPLOAD_EMPTY_BLOCK =
  "bg-white ring-1 ring-[#F0EDE4] shadow-[0_1px_3px_rgba(60,52,34,0.05)] hover:ring-[#DFDACC] hover:shadow-[0_2px_8px_rgba(60,52,34,0.08)]"

/** 拖拽悬停：蓝色描边 + 极浅蓝底 */
export const UPLOAD_DRAG_ACTIVE = "ring-2 ring-[#5B8FF5] bg-[#F6F9FF]"

/** 加号（上传主操作）蓝色 */
export const UPLOAD_PLUS = "text-[#5B8FF5]"

/** 空态线描图标 */
export const UPLOAD_ICON = "text-[#C3BFB4]"

/** 主文案 */
export const UPLOAD_TITLE = "text-[#3D3B36]"

/** 次级说明 */
export const UPLOAD_HINT = "text-[#9C988E]"

/** 蓝色文字链接（或从历史记录导入 / 素材库） */
export const UPLOAD_LINK = "text-[#3B76E8] hover:underline"

/** 顶部提示条：淡黄底 + 圆形 i，无左侧竖线 */
export const HINT_BAR =
  "flex items-start gap-2 rounded-lg bg-[#FDF7E6] px-3 py-2 text-[12px] leading-relaxed text-[#8A7A45]"
