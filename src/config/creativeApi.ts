import { getAiWalletKey, getCnSharedApiKey, loadRhConfig, type RhConfig } from "@/lib/rhStore"

/**
 * 「自由换衣 / 换脸换背景 / 自由创作」三个板块调用 RunningHub 标准模型 API 的站点。
 *
 * CN 站文档：https://www.runninghub.cn/runninghub-api-doc-cn/doc-8287334
 *   POST https://www.runninghub.cn/openapi/v2/{endpoint}
 *   Authorization: Bearer <企业级-共享 API Key>
 *   POST https://www.runninghub.cn/openapi/v2/query  (查任务)
 * 关键点：**模型 API 仅支持企业级-共享 API Key**，消费级-会员 / RH 币 Key 不能调用。
 * 密钥页面：https://www.runninghub.cn/call-api/bill-task?tab=keys&type=shared
 *
 * PocketBase 的 aigc.pb.js 已经按 X-Rh-Region 决定上游主机（cn → runninghub.cn，
 * intl → runninghub.ai），所以这里只负责把 region 和对应站点的 Key 统一传给前端 lib。
 * 要切回国际站只需改下面这一行为 "intl"，并把 international 钱包 Key 填好。
 */
export const CREATIVE_AIGC_REGION: "cn" | "intl" = "cn"

export const CREATIVE_AIGC_KEY_URL =
  "https://www.runninghub.cn/call-api/bill-task?tab=keys&type=shared"

export const CREATIVE_AIGC_KEY_LABEL =
  CREATIVE_AIGC_REGION === "cn" ? "国内站企业级-共享 API Key" : "国际站 AI 钱包 Key"

/** 本地开发时由 Vite 从 .env.local 注入；线上环境该变量不存在 */
function localDevSharedKey(): string {
  try {
    const env = import.meta.env as Record<string, unknown>
    return String(env.VITE_LOCAL_RH_SHARED_KEY || "").trim()
  } catch {
    return ""
  }
}

/** 本次生成使用的 Bearer Key（按站点取，绝不混用国内/国际 Key） */
export function creativeAigcKey(cfg: RhConfig = loadRhConfig()): string {
  if (CREATIVE_AIGC_REGION === "intl") return getAiWalletKey(cfg)
  // 优先设置页专用字段，其次本地 .env.local 注入值；绝不回退到消费级钱包 Key
  return getCnSharedApiKey(cfg) || localDevSharedKey()
}

/** 缺 Key 时的引导文案（生成前置校验与错误条共用） */
export const CREATIVE_AIGC_KEY_HINT =
  CREATIVE_AIGC_REGION === "cn"
    ? `缺少${CREATIVE_AIGC_KEY_LABEL}，请到「API 设置 → RunningHub → 国内站密钥」填写（模型 API 仅支持企业级-共享 Key，可在密钥页面创建）`
    : `缺少${CREATIVE_AIGC_KEY_LABEL}，请到「API 设置 → RunningHub」填写`

/** Key 被上游判定无效 / 登录态过期时的引导文案 */
export const CREATIVE_AIGC_KEY_INVALID_HINT =
  CREATIVE_AIGC_REGION === "cn"
    ? `${CREATIVE_AIGC_KEY_LABEL}无效或已过期，请到「API 设置 → RunningHub → 国内站密钥」重新填写（确认是 API Key 页面的企业级-共享 Key）`
    : `${CREATIVE_AIGC_KEY_LABEL}无效或已过期，请到「API 设置 → RunningHub」重新填写`
