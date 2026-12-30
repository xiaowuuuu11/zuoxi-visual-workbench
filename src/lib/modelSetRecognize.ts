import { callAigc } from "@/lib/aigc"
import { makeThumbDataUrl } from "@/lib/imageThumb"
import { getActiveLlmWalletKey, getAnyRhApiKey, loadRhConfig } from "@/lib/rhStore"
import {
  MODEL_SET_GARMENT_AGES,
  MODEL_SET_GARMENT_GENDERS,
  MODEL_SET_GARMENT_TYPES,
  MODEL_SET_MODEL_AGES,
} from "@/config/modelSet"

/**
 * 模特套图：自动识别模特图 + 服装图，输出与格调「服装分类 / 模特分类」同构的字段，
 * 供 modelSet.ts 的 resolveModelSetProfile 直接使用（页面不再放选择器让用户手填）。
 *
 * 走项目自带的 LLM 中转（/api/llm/chat，gemini-3.5-flash-lite 视觉理解），
 * 每次只发两张 ≤512px 缩略图，结果按图片内容哈希缓存：同一组图只识别一次，
 * 点「生成」时如果还没识别完会复用同一个进行中的请求，不会重复扣费。
 * 任何失败都返回 null，调用方按默认童装 / 不选服装类型继续出图，不阻断生成。
 */

export type ModelSetRecognition = {
  modelGender: "male" | "female"
  /** 空白 = 无法判断（按默认童装处理，不写身高） */
  modelAge: string
  garmentType: string
  garmentGender: string
  garmentAge: string
}

type RecogSource = Blob | File | string | null | undefined

const RECOG_MODEL = "gemini-3.5-flash-lite"
const CACHE_KEY = "workbench_ms_recog_v1"
const CACHE_LIMIT = 40
const TIMEOUT_MS = 15000

const GARMENT_TYPE_KEYS = new Set(MODEL_SET_GARMENT_TYPES.map((x) => x.key))
const GARMENT_GENDER_KEYS = new Set(MODEL_SET_GARMENT_GENDERS.map((x) => x.key))
const GARMENT_AGE_KEYS = new Set(MODEL_SET_GARMENT_AGES.map((x) => x.key))
const MODEL_AGE_KEYS = new Set(MODEL_SET_MODEL_AGES.map((x) => x.key))

const memoryCache = new Map<string, ModelSetRecognition>()
const inflight = new Map<string, Promise<ModelSetRecognition | null>>()

/** 最近一次识别失败的原因（给页面状态条显示，便于判断是没配 Key、网络还是返回格式问题） */
let lastError = ""
export function getModelSetRecognitionError(): string {
  return lastError
}

function hashString(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

function loadDiskCache(): Record<string, ModelSetRecognition> {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) return {}
    const obj = JSON.parse(raw)
    return obj && typeof obj === "object" ? obj : {}
  } catch {
    return {}
  }
}

function saveDiskCache(map: Record<string, ModelSetRecognition>) {
  try {
    const keys = Object.keys(map)
    while (keys.length > CACHE_LIMIT) {
      const k = keys.shift()
      if (k) delete map[k]
    }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(map))
  } catch {
    /* 配额/隐私模式失败忽略 */
  }
}

function readCached(key: string): ModelSetRecognition | undefined {
  if (memoryCache.has(key)) return memoryCache.get(key)
  const disk = loadDiskCache()
  const hit = disk[key]
  if (hit) {
    memoryCache.set(key, hit)
    return hit
  }
  return undefined
}

function writeCached(key: string, value: ModelSetRecognition) {
  memoryCache.set(key, value)
  const disk = loadDiskCache()
  disk[key] = value
  saveDiskCache(disk)
}

function pickEnum(value: unknown, allowed: Set<string>, fallback = ""): string {
  const v = String(value ?? "").trim().toLowerCase()
  return allowed.has(v) ? v : fallback
}

function extractJson(text: string): Record<string, unknown> | null {
  const cleaned = String(text || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim()
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1))
    return obj && typeof obj === "object" ? (obj as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const SYSTEM_PROMPT = [
  "你是服装电商的视觉标注员，只做分类，不写解释。",
  "根据图片判断两张图的属性，并严格只输出一个 JSON 对象（不要 markdown 代码块、不要多余文字）。",
  "字段与取值范围：",
  '{"modelGender":"male|female","modelAge":"toddler|small|mid|big|teen|adult|mature","garmentType":"dress|coat|jacket|shirt|tee|knit|inner|pants|shorts|skirt|set|accessory","garmentGender":"female|male|unisex","garmentAge":"senior|middle|youth|teen|big|mid|small|toddler"}',
  "modelGender / modelAge：看「模特图」里模特本人的性别与年龄档。",
  "modelAge 档位：toddler=幼儿约1-4岁(70-95cm)，small=小童约4-6岁(100-120cm)，mid=中童约6-9岁(120-140cm)，big=大童约9-12岁(140-160cm)，teen=青少年约13-17岁，adult=成人18-59岁，mature=中老年60岁以上。",
  "孩子看不出精确年龄时，在 toddler/small/mid/big 里选最接近的一档，不要选成人。",
  "garmentType / garmentGender / garmentAge：看「服装图」，判断服装品类、适合的性别（男女通用选 unisex）、适合的年龄档（档位含义同上，老年=senior 中年=middle 青年=youth 青少年=teen 大童=big 中童=mid 小童=small 幼儿=toddler）。",
  "服装图是平铺、挂拍或穿在人身上都可以判断；看不清品类时 garmentType 留空字符串，其余字段仍按最可能的值给。",
].join("\n")

const USER_TEXT =
  "第一张是「模特图」（看人），第二张是「服装图」（看衣服）。请按要求只输出 JSON。"

function buildMessages(modelThumb: string, garmentThumb: string) {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        { type: "text", text: USER_TEXT },
        { type: "text", text: "模特图：" },
        { type: "image_url", image_url: { url: modelThumb } },
        { type: "text", text: "服装图：" },
        { type: "image_url", image_url: { url: garmentThumb } },
      ],
    },
  ]
}

async function requestRecognition(
  modelThumb: string,
  garmentThumb: string,
  apiKey: string,
): Promise<ModelSetRecognition | null> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await Promise.race([
      callAigc<{ ok?: boolean; status?: string; text?: string; message?: string; error?: string }>("/api/llm/chat", {
        model: RECOG_MODEL,
        request_id: `msr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        page: "model-set-recognize",
        region: loadRhConfig().region === "intl" ? "intl" : "cn",
        apiKey: apiKey || undefined,
        messages: buildMessages(modelThumb, garmentThumb),
        // Gemini 3 系列默认带思考 token：给太小（如 300）会被思考吃光，返回 200 但正文为空
        max_tokens: 2048,
        temperature: 0,
      }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error("recognize timeout")), { once: true })
      }),
    ])
    if (!res) {
      lastError = "接口无响应"
      return null
    }
    if (res.ok === false) {
      lastError = res.message || res.error || "接口返回失败"
      return null
    }
    const obj = extractJson(String(res.text || ""))
    if (!obj) {
      lastError = "返回内容无法解析"
      return null
    }
    const modelGender = String(obj.modelGender || "").trim().toLowerCase() === "female" ? "female" : "male"
    const modelAge = pickEnum(obj.modelAge, MODEL_AGE_KEYS, "")
    const garmentType = pickEnum(obj.garmentType, GARMENT_TYPE_KEYS, "")
    const garmentGender = pickEnum(obj.garmentGender, GARMENT_GENDER_KEYS, "")
    let garmentAge = pickEnum(obj.garmentAge, GARMENT_AGE_KEYS, "")
    // 服装没给出年龄时跟模特年龄走（同一个人身上/同一批货）
    if (!garmentAge && modelAge) garmentAge = MODEL_AGE_KEYS.has(modelAge) ? modelAge : ""
    return { modelGender, modelAge, garmentType, garmentGender, garmentAge }
  } catch (err) {
    const msg = err instanceof Error ? err.message : ""
    if (!lastError) {
      lastError = msg === "recognize timeout" ? "请求超时" : msg ? `请求失败：${msg.slice(0, 60)}` : "请求失败"
    }
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * 自动识别模特 + 服装分类。同一组图命中缓存直接返回；并发调用共享同一请求。
 * 失败 / 超时 / 无 Key 都返回 null（调用方走默认值，不阻断生成）。
 */
export async function recognizeModelSetImages(input: {
  model?: RecogSource
  garment?: RecogSource
}): Promise<ModelSetRecognition | null> {
  lastError = ""
  try {
    const modelThumb = await makeThumbDataUrl(input.model ?? null, 512)
    const garmentThumb = await makeThumbDataUrl(input.garment ?? null, 512)
    if (!modelThumb) {
      lastError = "未能读取模特图"
      return null
    }
    // 缓存键必须覆盖整张缩略图：同尺寸 JPEG 的 base64 前 96 个字符（文件头）几乎一样，
    // 只取开头会导致换了一张新图仍命中旧图缓存、显示上一次的识别结果。
    const key = hashString(`${modelThumb}|${garmentThumb ? garmentThumb : ""}`)
    const cached = readCached(key)
    if (cached) return cached
    const running = inflight.get(key)
    if (running) return running
    const cfg = loadRhConfig()
    // 跟出图同一条链路：按当前站点取钱包 Key（国内站 → cnWalletKey），不能拿国际站 Key 去调国内 LLM 网关
    const apiKey = getActiveLlmWalletKey(cfg) || getAnyRhApiKey(cfg)
    const task = (async () => {
      if (!garmentThumb) {
        // 只有模特图：仍发两张（同一张），保证 prompt 结构稳定
        const r = await requestRecognition(modelThumb, modelThumb, apiKey)
        const only: ModelSetRecognition | null = r
          ? { modelGender: r.modelGender, modelAge: r.modelAge, garmentType: "", garmentGender: "", garmentAge: "" }
          : null
        if (only) writeCached(key, only)
        return only
      }
      const r = await requestRecognition(modelThumb, garmentThumb, apiKey)
      if (r) writeCached(key, r)
      return r
    })()
    inflight.set(key, task)
    try {
      return await task
    } finally {
      inflight.delete(key)
    }
  } catch {
    if (!lastError) lastError = "图片处理失败"
    return null
  }
}

/** 把识别结果合并进 scalars（不改原对象）；空字段直接写空，避免沿用上一张图的旧分类 */
export function applyModelSetRecognition(
  scalars: Record<string, string | boolean | number | undefined | null>,
  r: ModelSetRecognition | null,
): Record<string, string | boolean | number | undefined | null> {
  if (!r) return scalars
  return {
    ...scalars,
    msModelGender: r.modelGender || "",
    msModelAge: r.modelAge || "",
    msGarmentType: r.garmentType || "",
    msGarmentGender: r.garmentGender || "",
    msGarmentAge: r.garmentAge || "",
  }
}
