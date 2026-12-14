/**
 * 上传空态统一视觉。
 *
 * 标准（以「选择模特 / 背景参考图」这类单图位为准）：
 *   白底圆角方块 + 居中蓝色加号；说明文字与「从历史记录导入」放在方块**外面**，
 *   不再把大图标 + 多行文案塞进方块里（那样在窄面板里会显得又挤又怪）。
 * 所有上传组件共用这里的一组类名，保证全局一致。
 */

/** 空态块：白底 + 极浅描边 + 极轻投影，hover 略加深并浮起 */
export const UPLOAD_EMPTY_BLOCK =
  "bg-white ring-1 ring-[#F0EDE4] shadow-[0_1px_3px_rgba(60,52,34,0.05)] hover:ring-[#DFDACC] hover:shadow-[0_2px_8px_rgba(60,52,34,0.08)]"

/** 拖拽悬停：蓝色描边 + 极浅蓝底 */
export const UPLOAD_DRAG_ACTIVE = "ring-2 ring-[#5B8FF5] bg-[#F6F9FF]"

/** 加号（上传主操作）蓝色 */
export const UPLOAD_PLUS = "text-[#5B8FF5]"

/** 蓝色文字链接（从历史记录导入） */
export const UPLOAD_LINK = "text-[#3B76E8] hover:underline"

/** 方块下方的说明文字 */
export const UPLOAD_CAPTION = "text-[11px] leading-tight text-muted-foreground"

/** 多图空态方块：与单图位同尺寸（104px），白底 + 蓝加号 */
export const UPLOAD_TILE =
  "flex h-[104px] w-[104px] shrink-0 items-center justify-center rounded-xl bg-white ring-1 ring-[#EDE9DF] shadow-[0_1px_3px_rgba(60,52,34,0.06)] transition-all hover:ring-[#DFDACC] hover:shadow-[0_2px_8px_rgba(60,52,34,0.10)]"

/** 横幅式上传框：高清放大专用，整块可点，虚线白底 + 行内加号文案 */
export const UPLOAD_BANNER =
  "flex min-h-[104px] w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#DCD7C9] bg-white text-[13px] font-medium text-foreground transition-colors hover:border-[#C79A4B] hover:bg-[#FDFBF6]"

/** 顶部提示条：淡黄底 + 圆形 i，无左侧竖线 */
export const HINT_BAR =
  "flex items-start gap-2 rounded-lg bg-[#FDF7E6] px-3 py-2 text-[12px] leading-relaxed text-[#8A7A45]"
