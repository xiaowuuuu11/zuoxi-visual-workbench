import { callAigc } from "@/lib/aigc"
import { getCnSharedApiKey, loadRhConfig } from "@/lib/rhStore"

/**
 * 提示词优化（自由创作右下角「提示词优化」按钮）。
 *
 * 规则来源：用户技能 `gpt-image`（仓库 https://github.com/wuyoscar/gpt_image_2_skill，
 * 本机路径 ~/.workbuddy/skills/gpt-image）中 GPT Image 2.5 的提示词编写/改写规范：
 *   - SKILL.md「Model choice and prompt adaptation」：保持用户原意与引用关系，不把小幅改图写成重新设计；
 *     模型/尺寸/画质参数不混入正文提示词。
 *   - references/openai-image-2.5-generation.md：写清主体与动作、取景/镜头位置、光线方向、色彩、材质纹理与修饰边界，
 *     不堆砌空洞画质形容词；相机参数只是外观线索而非物理仿真。
 *   - references/openai-image-2.5-editing.md 与 templates-gpt-image-2.5.md：
 *     参考图明确各自角色（底图/人物/服装/插入物）；把「要求的改动」与「不变项」分开写；
 *     保留原材质质感与画面特征，不额外添加无关物体/文字/logo/水印，不把改图变成换风格。
 *
 * 输出格式按用户给定的中文样例：【保留项】/【移除项】/【补全要求】/【禁止项】分段 + `- ` 分点。
 * 纯文生图（无改图诉求）时使用同样「【小节】+ 分点」结构，不硬套「移除项」。
 * 网页按钮无法直接调用 WorkBuddy agent skill，因此通过项目自带 /api/llm/chat 执行同一套规则并回填输入框。
 */

const OPTIMIZE_MODEL = "gemini-3.5-flash"
/** 同步等待超时后转 /api/llm/poll 查询（llm.pb.js 约定：服务端继续跑完写 llm_jobs） */
const SYNC_TIMEOUT_MS = 45_000
const POLL_INTERVAL_MS = 2_000
const POLL_DEADLINE_MS = 90_000

const SAMPLE_FORMAT = `【保留项】
- 中央三件叠放的打底衫完全保留：上方两件浅蓝、下方一件鹅黄，叠放层次、衣领轮廓、面料质感与褶皱不变
- 奶油米色床品织物、暖色柔和光线、整体构图与色调不变
【移除项——全部清除】
- 环绕衣服的一圈半透明浅色圆环/弧线，整圈去掉
- 画面周围所有卡通细菌、病毒、微生物小图标（绿色小怪兽、太阳状菌体、椭圆杆菌、小圆点、小星点等装饰）全部删除，不留任何残留
- 底部整块白色文案卡片连同其上全部内容一起去掉：主标题"水洗300次 依旧稳定抗菌"、标准说明文字、符合标准号、右侧两张检测报告缩略图，全部移除
【补全要求】
- 被移除的外围区域和底部区域，用周围一致的床品织物纹理、褶皱与暖米色光影自然填补，过渡平滑
- 不留空白色块、不留卡片边缘、不留文字残影、不留图标描边或阴影
【禁止项】
- 禁止改动三件衣服的颜色、件数、叠放顺序与形状
- 禁止新增任何文字、logo、检测标识、细菌图标、圆环或其他装饰
- 禁止改变背景色调、光线方向与床品纹理；禁止擦除衣服本体`

const SYSTEM_PROMPT = `你是一位精通 GPT Image 2.5 的中文图像提示词优化师。请按下面的技能规则与格式要求，把用户草稿改写成可直接提交生图/改图模型的中文提示词。

【核心规则（来自 gpt-image 技能的 GPT Image 2.5 规范）】
1. 保留原意与约束：不擅自改变用户想要的内容、风格、主体数量、颜色和构图方向；不把小幅改图扩写成整体重新设计，也不添加用户没要求的创意元素或场景情节。
2. 图生图 / 参考图编辑任务（输入包含 @图片1、@图片2 等引用或涉及保留/移除/替换/修改画面元素时）：
   - 明确每张参考图的角色（例如 @图片1 为底图/被编辑图，@图片2 为模特或服装参考），顺序与用户草稿一致。
   - 把「要求的改动」与「必须保持不变的不变项」分开写清楚：不变项具体到颜色、件数、排列/叠放顺序、轮廓形状、材质纹理、人物五官/姿势/表情（如涉及）、光线方向、背景质感、原有文字等适用项。
   - 移除或替换元素时，写清「清到什么地步」以及「被遮住/空出的区域用什么纹理、褶皱、光影自然补全」，不留残影、边缘、色块或描边。
   - 禁止项写清：不新增文字、logo、水印、标识或装饰（除非用户明确要求加文字/元素），不改无关区域，不把改图变成换风格。文案若需原样渲染，保留原文并用引号标出。
3. 纯文生图任务（不涉及对参考图做移除/替换修改时）：
   - 写清主体与动作/状态、取景方式与镜头位置、光的方向与软硬、色彩基调、材质纹理与真实感细节（接触阴影、自然皮肤/面料质感等）、整体构图。
   - 相机参数只是外观线索而非物理仿真，不要堆砌无意义的参数串或「8K、杰作、超高质量」等空洞形容词。
4. 引用标记保护：原样保留草稿中所有 @图片1、@图片2 这类标记（@图片 + 数字），放在对应描述附近，不得改写、遗漏或新增编号。
5. 简洁具体：用可执行的视觉描述替代含糊空话，不要写「必须 100% 像素级不变」这类空泛保证词，直接写清楚保留哪些具体特征。

【输出格式要求】
- 图生图 / 参考图编辑任务严格参照用户给定样例的结构：【保留项】【移除项——全部清除】【补全要求】【禁止项】（每节下用「- 」分点；没有移除诉求时可去掉移除节或按内容换名，涉及新增/替换改动时可加【修改要求】节）。
- 纯文生图任务使用同样的「【小节标题】+「- 」分点」结构，小节按内容合理命名（如【主体与画面】【构图与光线】【材质与细节】【禁止项】），不要硬写「移除项」。
- 只输出润色后的提示词正文本身：不要代码块（\`\`\`）、不要「以下是润色后的提示词」等任何开场白或解释、不要 markdown 加粗符号（**），长度控制在原草稿的 1.5～2.5 倍左右、信息密而不啰嗦。

【用户给定的格式样例（仅学结构与详略风格，不要照抄里面的打底衫、细菌图标等具体内容）】
${SAMPLE_FORMAT}`

interface LlmChatEnvelope {
  ok?: boolean
  status?: string
  text?: string
  message?: string
  error?: string
}

/**
 * LLM 网关（llm.runninghub.cn/v1/chat/completions）**只接受「企业级-共享 SHARED」Key**：
 * 消费级-会员 Key 会被直接 401（auth_apikey_type_forbidden: only SHARED (enterprise) api keys are accepted），
 * 钱包 Key 也不被接受。所以这里只取共享 Key，**绝不回退到消费级/钱包 Key**。
 *
 * 取值顺序：API 设置里的「国内站企业级-共享 API Key」 → 本地 .env.local 的 VITE_LOCAL_RH_SHARED_KEY。
 * 两者都为空时由后端 llm.pb.js 用服务端环境变量兜底（同样只可能是共享 Key）。
 */
function llmSharedApiKey(cfg: ReturnType<typeof loadRhConfig>): string {
  const fromSettings = getCnSharedApiKey(cfg)
  if (fromSettings) return fromSettings
  try {
    const env = import.meta.env as Record<string, unknown>
    return String(env.VITE_LOCAL_RH_SHARED_KEY || "").trim()
  } catch {
    return ""
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function cleanModelOutput(raw: string): string {
  let s = String(raw || "").trim()
  // 去掉整体包裹的代码块
  const fence = s.match(/^```(?:text|markdown|md)?\s*([\s\S]*?)\s*```$/)
  if (fence) s = fence[1].trim()
  // 去掉偶发的开场白首行
  s = s.replace(/^(以下是|这是)?\s*(润色后|优化后)?的?(提示词|结果)?[：:]\s*\n+/i, "").trim()
  return s
}

async function pollJobUntilDone(requestId: string): Promise<string> {
  const deadline = Date.now() + POLL_DEADLINE_MS
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS)
    const res = await callAigc<LlmChatEnvelope>("/api/llm/poll", { request_id: requestId })
    if (res.status === "success" && res.text) return res.text
    if (res.status === "failed") throw new Error(res.error || res.message || "提示词优化失败，请稍后再试")
  }
  throw new Error("提示词优化超时，请稍后再点一次")
}

export async function optimizeImagePrompt(draft: string): Promise<string> {
  const input = String(draft || "").trim()
  if (!input) throw new Error("请先输入一段提示词再点优化")

  const cfg = loadRhConfig()
  const apiKey = llmSharedApiKey(cfg)
  const requestId = `popt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const body = {
    model: OPTIMIZE_MODEL,
    request_id: requestId,
    page: "freeform-prompt-optimize",
    region: cfg.region === "intl" ? "intl" : "cn",
    ...(apiKey ? { apiKey } : {}),
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `请润色下面这段提示词：\n\n${input}` },
    ],
    max_tokens: 4096,
    temperature: 0.5,
  }

  let resultText = ""
  const syncPromise = callAigc<LlmChatEnvelope>("/api/llm/chat", body)
  try {
    const res = await Promise.race([
      syncPromise,
      new Promise<"__timeout__">((resolve) => window.setTimeout(() => resolve("__timeout__"), SYNC_TIMEOUT_MS)),
    ])
    if (res === "__timeout__") {
      resultText = await pollJobUntilDone(requestId)
    } else {
      if (res.ok === false || !res.text) {
        throw new Error(res.message || res.error || "提示词优化未返回内容，请稍后再试")
      }
      resultText = res.text
    }
  } catch (err) {
    // 请求本身中断/网络抖动时，服务端可能仍在跑，先尝试 poll 一次兜底
    const rawMsg = err instanceof Error ? err.message : String(err || "")
    if (/余额不足|insufficient|api_key|密钥|Key/i.test(rawMsg)) {
      throw new Error(
        /余额不足|insufficient/i.test(rawMsg)
          ? "钱包余额不足，润色未完成"
          : "LLM 共享 Key 无效或缺失：提示词优化只接受「企业级-共享 API Key」（消费级-会员 Key 不行），请到 API 设置 → RunningHub → 国内站共享密钥填写",
      )
    }
    try {
      resultText = await pollJobUntilDone(requestId)
    } catch {
      const bodyText = (err as { body?: string })?.body
      let detail = rawMsg
      if (bodyText) {
        try {
          const parsed = JSON.parse(bodyText)
          if (parsed.message) detail = String(parsed.message)
        } catch {
          /* ignore */
        }
      }
      throw new Error(detail && detail.length < 120 ? detail : "提示词优化请求失败，请检查网络后重试")
    }
  }

  // 避免 sync 超时后后台那次请求静默报错成为未处理异常
  void syncPromise.catch(() => {})

  let cleaned = cleanModelOutput(resultText)
  if (!cleaned) throw new Error("模型返回为空，请再点一次提示词优化")

  // 兜底：确保原稿里的 @图片N 引用不丢失
  const inputMentions = Array.from(new Set(input.match(/@图片\d+/g) || []))
  const missing = inputMentions.filter((m) => !cleaned.includes(m))
  if (missing.length) {
    cleaned = `${cleaned}\n参考图对应：${missing.join(" ")}`
  }
  return cleaned
}
