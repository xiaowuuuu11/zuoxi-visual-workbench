/**
 * 换脸换背景：上传后自动生成的提示词模板。
 *
 * 编号约定（与上传项顺序、AIGC 请求里的 imageUrls 顺序一致）：
 *   @图1 = 上传原图，@图2 = 选择模特，@图3 = 背景参考图
 *
 * 用户尚未给出最终格式文案，这里先放一句临时占位（与生成链路的默认句保持一致），
 * 保证「上传什么出现什么」的机制先跑通；拿到正式格式后只需替换 FACE_PROMPT_TEMPLATE
 * 与 buildFacePrompt 的拼接规则，界面与生成请求会自动同步。
 */

export const FACE_PROMPT_TEMPLATE =
  "保持@图1 的构图、姿势、光照与画面色调不变，将@图2 模特的面部、发型与肤色自然替换到@图1 上，" +
  "面部融合真实无痕，整体画质与@图1 完整一致。"

const LINE_REFERENCE_ONLY = "保持@图1 的构图、姿势、光照与画面色调完整不变。"
const LINE_MODEL_ONLY = "将@图2 模特的面部、发型与肤色自然替换到目标图，面部融合真实无痕。"

export interface FacePromptState {
  /** 上传原图 */
  hasReference: boolean
  /** 选择模特 */
  hasModel: boolean
  /** 背景参考图 */
  hasBackground: boolean
}

/** 上传什么、才写什么：只引用已经上传的 @图N */
export function buildFacePrompt({ hasReference, hasModel, hasBackground }: FacePromptState): string {
  if (!hasReference && !hasModel && !hasBackground) return ""
  if (hasReference && hasModel && hasBackground) return FACE_PROMPT_TEMPLATE
  if (hasReference && hasModel) return FACE_PROMPT_TEMPLATE
  if (hasReference) return LINE_REFERENCE_ONLY
  if (hasModel) return LINE_MODEL_ONLY
  return ""
}
