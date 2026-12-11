import type { AiChatModelOption } from "@/components/workbench/ai-chat/types"

/** 产品指定的模型顺序与能力标注；真正可选集合仍以后端 listLlmModels 为准 */
export const AI_CHAT_MODEL_CATALOG: AiChatModelOption[] = [
  // Gemini：多模态可看图/视频（目录里部分型号 vision 标记不全，产品侧按可看视频展示）
  { short: "gemini-3.5-flash", label: "Gemini 3.5 Flash", vision: true, video: true, group: "Gemini" },
  { short: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", vision: true, video: true, group: "Gemini" },
  { short: "gemini-3.6-flash", label: "Gemini 3.6 Flash", vision: true, video: true, group: "Gemini" },
  { short: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro Preview", vision: true, video: true, group: "Gemini" },
  { short: "gemini-3.1-flash-lite-preview", label: "Gemini 3.1 Flash Lite Preview", vision: true, video: true, group: "Gemini" },
  { short: "gpt-5.6-luna", label: "GPT-5.6 Luna", vision: true, video: false, group: "GPT" },
  { short: "gpt-5.6-luna-saver", label: "GPT-5.6 Luna Saver", vision: true, video: false, group: "GPT" },
  { short: "deepseek-v4-pro", label: "DeepSeek V4 Pro", vision: false, video: false, group: "DeepSeek" },
  { short: "deepseek-v4-flash", label: "DeepSeek V4 Flash", vision: false, video: false, group: "DeepSeek" },
  { short: "doubao-seed-2.1-pro", label: "豆包 Seed 2.1 Pro", vision: true, video: true, group: "豆包" },
  { short: "doubao-seed-2.1-turbo", label: "豆包 Seed 2.1 Turbo", vision: true, video: true, group: "豆包" },
  { short: "doubao-seed-2.0-pro", label: "豆包 Seed 2.0 Pro", vision: true, video: true, group: "豆包" },
  { short: "doubao-seed-evolving", label: "豆包 Seed Evolving", vision: true, video: true, group: "豆包" },
]

export const AI_CHAT_DEFAULT_MODEL = "gemini-3.5-flash"

export const AI_CHAT_SYSTEM_PROMPT = [
  "你是电商设计工作台的提示词助手。",
  "擅长棚拍、外景、种草、换装、姿势等中文图片提示词。",
  "根据用户描述与参考附件，写出可直接复制去生图的完整提示词；必要时给 1～3 个变体。",
  "默认中文回复，结构清晰，少废话；不要编造未上传的参考细节。",
  "【多轮记忆】你必须记住本对话里用户说过的要求、偏好、否定项与已确认方案。",
  "用户说「还是刚才那个」「颜色改成…」「不要…」时，要在上一版完整提示词上修改，而不是当全新话题重写。",
  "若上文已有可用提示词，先承接再改；改动点用简短说明点出，再给完整可复制版。",
  "可直接生图的提示词正文请放在独立的 Markdown 代码块（```）里；说明/建议写在代码块外。",
  "若给多版方案，每版必须是「可独立粘贴生图」的完整提示词，各自单独一个代码块，并在块前用「方案1/方案2」标注。",
  "若某段只是「可加可不加 / 放最前加强」的约束碎片：不要单独给碎片代码块。",
  "请直接输出两个完整代码块——方案1基础版（不含该段）、方案2加强版（已把该段写进完整提示词，通常放在最前面）。",
  "若用户在多轮修改，在上一版基础上增量打磨，并给出最终可直接使用的完整版。",
].join("")

const ERROR_ZH: Record<string, string> = {
  timeout: "生成超时，服务器可能繁忙，请稍后重试",
  not_found: "请求未能到达服务，请检查网络后重试",
  rh_login_required: "服务暂时不可用，请稍后重试",
  api_key_required: "请先在「API 设置」补全云端账号后再试",
  api_key_invalid: "云端账号无效或权限不足，请到「API 设置」检查后重试",
  insufficient_balance: "对话余额不足，请充值后再试",
  model_empty_response: "模型已收到请求，但没有返回文字。请确认当前模型在 RunningHub 账户中可用，或换一个已启用的语言模型重试",
  model_completed_without_text: "模型完成了请求，但没有返回文字内容。请确认模型名称和 RunningHub 钱包 Key 权限",
  empty_completed_response: "模型完成了请求，但没有返回文字内容。请确认模型名称和 RunningHub 钱包 Key 权限",
  unknown: "发生未知错误，请重试",
  cancelled: "已停止生成",
  openai_error: "OpenAI 兼容渠道请求失败，请检查 API 地址、模型名称和密钥",
  upstream_error: "上游渠道返回错误，请检查 API 地址和密钥",
  upstream_unreachable: "无法连接外部渠道，请检查 API 地址和网络",
  invalid_url: "API 地址无效，请填写完整的 HTTPS 地址",
  base_url_required: "请先填写外部渠道 API 地址",
}

export function formatLlmErrorMessage(raw?: string | null): string {
  const key = String(raw || "").trim()
  if (!key) return ERROR_ZH.unknown
  if (ERROR_ZH[key]) return ERROR_ZH[key]
  // 余额文案常夹带「API 设置/钱包」，必须先于「去填 Key」判断
  if (/balance|余额|insufficient|402|PAYMENT|quota|funds/i.test(key)) return ERROR_ZH.insufficient_balance
  if (/api_key_invalid|Key 无效|APIKEY_INVALID/i.test(key)) return ERROR_ZH.api_key_invalid
  if (/api_key_required|未找到可用密钥|未配置.*密钥/i.test(key)) return ERROR_ZH.api_key_required
  if (/login|未登录|登录态|rh_login_required/i.test(key)) {
    // 有 Key 场景不提示登录
    return ERROR_ZH.api_key_required
  }
  if (/timeout|超时/i.test(key)) return ERROR_ZH.timeout
  if (/^(?:http[_ -]?)?50[234]$|bad gateway|gateway timeout|网关/i.test(key)) {
    return "当前渠道网关暂时不可用，请稍后重试；如果持续失败，请检查 API 地址和密钥"
  }
  if (/empty_model_response|model_empty_response/i.test(key)) return ERROR_ZH.model_empty_response
  if (/model_completed_without_text|empty_completed_response/i.test(key)) return ERROR_ZH.model_completed_without_text
  return key.length > 180 ? `${key.slice(0, 180)}…` : key
}

export function getModelMeta(short: string): AiChatModelOption {
  return (
    AI_CHAT_MODEL_CATALOG.find((m) => m.short === short) || {
      short,
      label: short,
      vision: false,
      video: false,
      group: "其它",
    }
  )
}
