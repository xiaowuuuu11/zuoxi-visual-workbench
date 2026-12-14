import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { getTool, TOOL_REGISTRY, type AigcToolConfig } from '@/config/toolRegistry'
import { CREATIVE_BOARDS } from '@/config/creativeBoards'
import type { SlotItem } from '@/components/workbench/common/MultiImageUploader'
import { recordGenerated } from "@/components/workbench/dashboard/Dashboard"
import {
  pingComfy,
  uploadImageToComfy,
  queuePrompt,
  pollForResult,
  getComfyBaseUrl,
  setComfyBaseUrl,
  viewImageUrlFromRef,
  interruptPrompt,
  cancelComfyJob,
  getHistory,
  getQueue,
  findRecentHistoryWithSaves,
  viewImageUrl,
} from '@/lib/comfyui'
import {
  saveGeneratedImage,
  saveJobInputSnapshot,
  loadJobInputSnapshot,
  listJobGeneratedImages,
  listAssets,
  type AssetRecord,
  type ParamsSnapshot,
  type SnapshotImage,
} from '@/lib/assetStore'
import { getBasename } from '@/lib/pb'
// 默认模特/背景：打包进构建产物，避免 preview 子路径下 /models /defaults 静态资源 503
import dingzhenPersonUrl from '@/assets/workbench-presets/dingzhen-person.png'
import dingzhenFigureUrl from '@/assets/workbench-presets/dingzhen-figure.png'
import defaultBgUrl from '@/assets/workbench-presets/bg.png'
import { proxiedImageUrl, comfyViewFetchUrl, isLocalComfyViewUrl } from '@/lib/imageProxy'
import { isLightThumbDataUrl, makeThumbDataUrl } from '@/lib/imageThumb'
export { proxiedImageUrl } from '@/lib/imageProxy'
import { loadProviders, getDefaultProvider, type Provider } from '@/lib/apiSettings'
import { logUsageTask, syncUsageFromHistory } from '@/lib/usageLog'
import { loadRhConfig, getActiveKey, getActiveWalletKey, getRhNodeBaseUrl, getAiNodeBaseUrl, getAiWalletKey, hasAnyActiveKey } from '@/lib/rhStore'
import { CREATIVE_AIGC_KEY_HINT, CREATIVE_AIGC_KEY_INVALID_HINT, creativeAigcKey } from '@/config/creativeApi'
import { getRhAccessToken } from '@/lib/rhLogin'
import { cancelRhTask, runRhBottomOutfitWorkflow, runRhFaceSwapWorkflow, runRhMultiOutfitWorkflow, runRhWorkflowFull, runRhTopOutfitWorkflow, pollWorkflow, fetchWorkflowSchema, type RhInput } from '@/lib/runninghub'
import { callAiAppAndPoll, uploadAiAppMedia, formatAiAppFailureMessage, type AiAppRunResponse } from '@/lib/aigc'
import { ensureImageWithinApiLimits } from '@/lib/imageCompress'
import { buildCreativeAigcPlan, runCreativeAigcJob, uploadCreativeAigcFiles } from '@/lib/creativeAigc'
import {
  loadRuntimeMode,
  saveRuntimeMode,
  runtimeModeLabel,
  type RuntimeMode,
} from '@/lib/runtimeMode'
import {
  buildFaceUpscaleLocalWorkflow,
  listFaceUpscaleLocalSaveNodeIds,
  listFaceUpscaleLocalSaveNodeIdsForVariant,
  resolveFaceUpscaleLocalVariant,
} from '@/config/faceUpscaleLocalWorkflow'
import {
  buildPoseTransferLocalWorkflow,
  listPoseTransferLocalSaveNodeIds,
  resolvePoseTransferLocalVariant,
} from '@/config/poseTransferLocalWorkflow'
import {
  buildFaceSwapLocalWorkflow,
  listFaceSwapLocalSaveNodeIds,
} from '@/config/faceSwapLocalWorkflow'
import {
  buildOutfitChangeLocalWorkflow,
  listOutfitChangeLocalSaveNodeIds,
  OUTFIT_LOCAL_META,
  resolveOutfitLocalVariant,
} from '@/config/outfitChangeLocalWorkflow'
import { listProductShootLocalSaveNodeIds } from '@/config/productShootLocalWorkflow'
import {
  listOutdoorShootLocalSaveNodeIds,
  OUTDOOR_FREE_CLOUD_META,
  OUTDOOR_FREE_CLOUD_WORKFLOW_ID,
  OUTDOOR_FIXED_SINGLE_CLOUD_WORKFLOW_ID,
  OUTDOOR_FIXED_MULTI_CLOUD_WORKFLOW_ID,
  OUTDOOR_FIXED_SINGLE_CLOUD_META,
  buildOutdoorFixedSingleCloudWorkflow,
} from '@/config/outdoorShootLocalWorkflow'
import {
  listColorSwapLocalSaveNodeIds,
  COLOR_SWAP_LOCAL_META,
  COLOR_SWAP_CLOUD_WORKFLOW_ID,
} from '@/config/colorSwapLocalWorkflow'
import {
  listPersonThreeViewLocalSaveNodeIds,
  PERSON_THREE_VIEW_CLOUD_WORKFLOW_ID,
} from '@/config/personThreeViewLocalWorkflow'
import { listFlatTo3dLocalSaveNodeIds } from '@/config/flatTo3dLocalWorkflow'
import { parseOutfitPerImageCount } from '@/config/outfitBatch'


function guessMime(name: string, fallback = 'image/png'): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.bmp')) return 'image/bmp'
  if (lower.endsWith('.png')) return 'image/png'
  return fallback
}

function blobToFile(blob: Blob, filename: string): File {
  const base = filename.split('/').pop() || filename || 'image.png'
  const type = blob.type || guessMime(base)
  return new File([blob], base, { type })
}

async function blobFromUrl(url: string): Promise<Blob | null> {
  if (!url) return null
  try {
    // blob:/data: 直接取；其它走代理，避免跨域
    const target =
      url.startsWith('blob:') || url.startsWith('data:')
        ? url
        : proxiedImageUrl(url)
    const resp = await fetch(target, {
      mode: 'cors',
      credentials: target.startsWith('blob:') || target.startsWith('data:') ? 'same-origin' : 'omit',
      cache: 'no-store',
    })
    if (!resp.ok) return null
    const blob = await resp.blob()
    if (!blob || blob.size < 32) return null
    return blob
  } catch {
    return null
  }
}

/** 只有预览没有 File 时（历史回填 / 素材库 / 裂图修复后），生成前补成 File，避免误报「请上传」 */
async function ensureSlotItemFile(item: SlotItem, fallbackName: string): Promise<SlotItem> {
  if (item?.file && item.file.size >= 32) {
    return { ...item, status: item.status === 'error' ? 'done' : item.status }
  }
  const url = item?.previewUrl || ''
  if (!url) return { ...item, status: 'error' }
  const blob = await blobFromUrl(url)
  if (!blob) return { ...item, status: 'error' }
  const fileLabel = fallbackName || item.id || 'image.png'
  const file = blobToFile(
    blob,
    fileLabel.endsWith('.png') || fileLabel.includes('.') ? fileLabel : `${fileLabel}.png`,
  )
  return {
    ...item,
    file,
    status: 'done',
    // 预览仍用原 url；若原 blob 已失效，换新的
    previewUrl: item.previewUrl?.startsWith('blob:') ? item.previewUrl : URL.createObjectURL(file),
  }
}

async function ensureSlotStateFile(slot: SlotState | undefined, fallbackName: string): Promise<SlotState | undefined> {
  if (!slot) return slot
  if (slot.file && slot.file.size >= 32) {
    return slot.status === 'error' ? { ...slot, status: 'done' } : slot
  }
  const url = slot.previewUrl || ''
  if (!url) return slot
  const blob = await blobFromUrl(url)
  if (!blob) return { ...slot, status: 'error' }
  const fileLabel = fallbackName || slot.fileName || 'image.png'
  const file = blobToFile(blob, fileLabel.includes('.') ? fileLabel : `${fileLabel}.png`)
  return {
    ...slot,
    file,
    status: 'done',
    previewUrl: slot.previewUrl?.startsWith('blob:') ? slot.previewUrl : URL.createObjectURL(file),
  }
}

async function captureSlotImage(
  slot: SlotState | undefined,
  filename: string,
  comfyUrl: string,
): Promise<SnapshotImage | null> {
  if (!filename) return null
  if (slot?.file) {
    return { filename, blob: slot.file, mime: slot.file.type || guessMime(filename) }
  }
  if (slot?.previewUrl) {
    const b = await blobFromUrl(slot.previewUrl)
    if (b) return { filename, blob: b, mime: b.type || guessMime(filename) }
  }
  const viewUrl = viewImageUrlFromRef(filename, 'input', comfyUrl)
  if (viewUrl) {
    const b = await blobFromUrl(viewUrl)
    if (b) return { filename, blob: b, mime: b.type || guessMime(filename) }
  }
  return null
}

/** 从当前 slots/multi 抓一份输入快照（开跑/入队立刻落库，点最近任务回填用） */
async function buildSnapshotFromSlots(
  slots: Record<string, SlotState | undefined> | null | undefined,
  multi: Record<string, SlotItem[] | undefined> | null | undefined,
  meta: { toolKey: string; scalars?: Record<string, unknown>; prompt?: string },
): Promise<ParamsSnapshot> {
  const snap: ParamsSnapshot = {
    toolKey: meta.toolKey,
    scalars: Object.fromEntries(
      Object.entries(meta.scalars || {}).map(([k, v]) => [k, String(v ?? '')]),
    ),
    uploadedFilenames: {},
    multiUploadedFilenames: {},
    prompt: meta.prompt || '',
    uploadedImages: {},
    multiUploadedImages: {},
  }
  for (const [key, slot] of Object.entries(slots || {})) {
    const s = slot as SlotState | undefined
    if (s?.file && s.file.size >= 32) {
      const filename = s.file.name || s.fileName || `${key}.png`
      snap.uploadedImages![key] = {
        filename,
        blob: s.file,
        mime: s.file.type || guessMime(filename),
      }
      snap.uploadedFilenames![key] = filename
    } else if (s?.previewUrl) {
      const b = await blobFromUrl(s.previewUrl)
      if (b && b.size >= 32) {
        const filename = s.fileName || `${key}.png`
        snap.uploadedImages![key] = { filename, blob: b, mime: b.type || guessMime(filename) }
        snap.uploadedFilenames![key] = filename
      }
    }
  }
  for (const [key, list] of Object.entries(multi || {})) {
    const captured: SnapshotImage[] = []
    const names: string[] = []
    for (const item of list || []) {
      if (item?.file && item.file.size >= 32) {
        const filename = item.file.name || `${key}-${captured.length + 1}.png`
        captured.push({ filename, blob: item.file, mime: item.file.type || guessMime(filename) })
        names.push(filename)
      } else if (item?.previewUrl) {
        const b = await blobFromUrl(item.previewUrl)
        if (b && b.size >= 32) {
          const filename = `${key}-${captured.length + 1}.png`
          captured.push({ filename, blob: b, mime: b.type || guessMime(filename) })
          names.push(filename)
        }
      }
    }
    if (captured.length) {
      snap.multiUploadedImages![key] = captured
      snap.multiUploadedFilenames![key] = names
    }
  }
  return snap
}

// 默认落到三大板块的第一个（自由换衣）；直接访问 /workbench 不再落到已隐藏的旧工具。
const DEFAULT_TOOL_KEY = getTool(CREATIVE_BOARDS[0].toolKey)?.toolKey || TOOL_REGISTRY.find((t) => t.enabled)!.toolKey
const ASSET_LIBRARY_KEY = 'asset-library'
const HISTORY_KEY = 'history'
const USAGE_KEY = 'usage'
const PLATFORM_SETTINGS_KEY = 'platform-settings'
/** 非工具页（切到这些页面再切回，不应清空生图参数 / 生成状态） */
const NON_TOOL_KEYS = new Set([
  ASSET_LIBRARY_KEY,
  HISTORY_KEY,
  USAGE_KEY,
  'account',
  PLATFORM_SETTINGS_KEY,
  'dashboard',
])

// 未上传背景图时：加载 public/defaults/bg.png（你工作流里原本的白底背景图）；
// 失败时回退到 canvas 生成 1024x1024 白底。
// 注意：不能用 1x1，会让工作流里 fillborders/尺寸调整节点报 "Borders are bigger than input frame size"
async function fetchDefaultBackgroundFile(): Promise<File | null> {
  const url = publicAssetUrl('/defaults/bg.png')
  try {
    const resp = await fetch(url, { cache: 'no-cache' })
    if (!resp.ok) return null
    const blob = await resp.blob()
    return new File([blob], 'default-bg.png', { type: blob.type || 'image/png' })
  } catch {
    return null
  }
}

function makeFallbackBackgroundFile(): File {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, 1024, 1024)
  }
  try {
    const dataUrl = canvas.toDataURL('image/png')
    const bin = atob(dataUrl.split(',')[1])
    const arr = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
    return new File([arr], 'default-white-bg.png', { type: 'image/png' })
  } catch {
    const WHITE_32_BASE64 =
      'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAQAAADZc7J/AAAACXBIWXMAAAsTAAALEwEAmpwYAAAAEklEQVR42mP8z8BQzwATAONAfwMA+vsE/QXtP0sAAAAASUVORK5CYII='
    const bin = atob(WHITE_32_BASE64)
    const arr = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
    return new File([arr], 'default-white-bg.png', { type: 'image/png' })
  }
}

/** 模特预设资源（路径相对 public 根） */
const MODEL_PRESET_MAP: Record<string, { label: string; person: string; figure: string }> = {
  dingzhen: {
    label: '丁真',
    // vite 打包后的绝对/带 hash URL，不走 preview 静态目录
    person: dingzhenPersonUrl,
    figure: dingzhenFigureUrl,
  },
  student: {
    label: '初中生',
    // 素材未入库：保持空路径，setModelPreset 会留空上传格
    person: '',
    figure: '',
  },
}

function publicAssetUrl(publicPath: string): string {
  // 相对部署（vibex preview）时走 basename 前缀，不能直接拼 window.location.origin + /xxx
  const base = getBasename().replace(/\/$/, '')
  const rel = publicPath.startsWith('/') ? publicPath : `/${publicPath}`
  return `${base}${rel}`
}

/** 候选静态资源 URL：先带 basename，再试站点根路径（避免 preview 前缀把 png 回退成 HTML） */
function publicAssetUrlCandidates(publicPath: string): string[] {
  const rel = publicPath.startsWith('/') ? publicPath : `/${publicPath}`
  const base = getBasename().replace(/\/$/, '')
  const out: string[] = []
  if (base) out.push(`${base}${rel}`)
  out.push(rel)
  // 去重保序
  return Array.from(new Set(out))
}

async function fileFromPublicUrl(publicPath: string, filenameHint: string): Promise<File | null> {
  if (!publicPath) return null
  // 已是打包资源 / 绝对 URL / data / blob：直接拉，不再拼 basename 静态路径
  const isBundledOrAbsolute =
    /^(?:https?:|data:|blob:)/i.test(publicPath) ||
    publicPath.startsWith('/assets/') ||
    // vite dev: /src/assets/... 或带 query 的模块 URL
    publicPath.includes('/assets/workbench-presets/') ||
    publicPath.includes('/src/assets/')
  const candidates = isBundledOrAbsolute
    ? [publicPath]
    : publicAssetUrlCandidates(publicPath)
  for (const url of candidates) {
    try {
      const resp = await fetch(url, { cache: 'force-cache' })
      if (!resp.ok) continue
      const blob = await resp.blob()
      // SPA 回退可能返回 HTML/空文件；缺素材时绝不能当成图片预览（会出破图）
      const ctype = String(blob.type || resp.headers.get('content-type') || '').toLowerCase()
      if (ctype && !ctype.startsWith('image/') && ctype !== 'application/octet-stream') continue
      // 无 MIME 时按体积判断（部分 CDN 不给 type）
      if (blob.size < 64) continue
      if (!ctype.startsWith('image/')) {
        // octet-stream / 空 type：仍接受较大文件
        if (blob.size < 1024) continue
      }
      const finalType = ctype.startsWith('image/') ? ctype : 'image/png'
      const ext = finalType.includes('jpeg') || finalType.includes('jpg') ? 'jpg'
        : finalType.includes('webp') ? 'webp'
        : finalType.includes('gif') ? 'gif'
        : 'png'
      return new File([blob], `${filenameHint}.${ext}`, { type: finalType })
    } catch {
      /* try next candidate */
    }
  }
  return null
}

/** 棚拍默认背景：public 图 → 白底 canvas，保证 UI 始终有默认背景 */
async function ensureDefaultBackgroundFile(): Promise<File> {
  const fromBundled = await fileFromPublicUrl(defaultBgUrl, 'default-bg')
  if (fromBundled) return fromBundled
  const fromPublic =
    (await fileFromPublicUrl('/defaults/bg.png', 'default-bg')) ||
    (await fetchDefaultBackgroundFile())
  return fromPublic || makeFallbackBackgroundFile()
}

/** 当前页面是否在本机环境（localhost / 127.0.0.1 / file:），可访问本机 ComfyUI */
/** 把 RH/批量失败原文翻成用户能看懂的中文（尽量保留关键细节） */
function isQueueBusyError(raw: unknown): boolean {
  const msg = String((raw as any)?.message || raw || '')
  return /421|429|rh_queue_busy|queue limit|api queue limit|queue busy|并发数已达|并发.*(?:上限|已满)|请降低并发|too many requests|rate limit|队列繁忙|队列已满/i.test(msg)
}

function queueBusyDialog(): { title: string; description: string } {
  return {
    title: '任务已进入云端队列',
    description: 'RunningHub 当前并发已满，平台会自动重试，有空位后继续生成。',
  }
}

function waitForRetry(signal: AbortSignal, delayMs: number): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('已取消', 'AbortError'))
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    const onAbort = () => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      reject(new DOMException('已取消', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function redactCloudError(raw: string): string {
  return String(raw || '')
    .replace(/(Authorization\s*[:=]\s*Bearer\s+)[^\s,;"']+/gi, '$1***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1***')
    .replace(/((?:api[_-]?key|apiKey)\s*[:=]\s*["']?)[A-Za-z0-9._-]{16,}/gi, '$1***')
    .trim()
    .slice(0, 500)
}

/** 云端 AIGC 模型接口专用：带此前缀的报错原样显示，不进通用错误泛化 */
const AIGC_DIRECT_ERROR_PREFIX = '\u4e91\u7aef\u63a5\u53e3\uff1a'

function friendlyBatchError(raw: string, toolKey?: string): string {
  const msg = redactCloudError(raw)
  if (!msg) return '生成失败，请稍后重试'
  // 换衣/换脸走 AIGC 模型接口时，后端原始报错必须原样显示：
  // 之前被下面的「图片读取失败，请重新上传」等规则吞掉，用户只看到点了生成没反应。
  if (msg.startsWith(AIGC_DIRECT_ERROR_PREFIX)) return msg.slice(AIGC_DIRECT_ERROR_PREFIX.length)
  if (/^(?:多人模式|固定背景多人)?请上传|^缺少.+图片|至少上传\s*\d+/i.test(msg)) {
    return msg
  }
  if (isQueueBusyError(msg)) {
    return '现在生成有点忙，请稍后再试'
  }
  if (/NODE_INFO_MISMATCH|node_not_found/i.test(msg)) {
    return `RunningHub 参数错误：${msg}`
  }
  if (/任务执行失败|任务失败|工作流运行失败|exception_message|节点[：: ]|node_name|traceback|workflow.*failed/i.test(msg)) {
    return /^RunningHub\s+任务执行失败/i.test(msg) ? msg : `RunningHub 执行失败：${msg}`
  }
  if (/APIKEY|API key|apiKey|未登录|unauthorized|401|TOKEN_INVALID|invalid.*key/i.test(msg)) {
    return '云端账号无效或未配置，请到「平台设置」检查后再试'
  }
  if (/余额|balance|insufficient|欠费|积分不足|quota/i.test(msg)) {
    return '账户余额或额度不足，请充值后再试'
  }
  if (/timeout|超时|ETIMEDOUT|deadline/i.test(msg)) {
    return '任务超时，请缩小图片或稍后重试'
  }
  if (/content|审核|违规|nsfw|sensitive/i.test(msg)) {
    return '内容未通过审核，请换一张图再试'
  }
  if (/任务已完成但没有图片结果|resultCount=|resultKeys=|failedReason=/i.test(msg)) {
    return `RunningHub 未返回成片：${msg}`
  }
  if (/upload|上传|file not found|LoadImage|empty image|空图|Invalid image/i.test(msg)) {
    if (toolKey === 'outfit-change') {
      return `RunningHub 执行失败：${msg}`
    }
    return toolKey === 'face-upscale'
      ? '高清图片读取失败，请重新上传 JPG 或 PNG 图片后再试'
      : '图片读取失败，请重新上传 JPG 或 PNG 图片后再试'
  }
  if (/802|803|804|workflow_not_allowed|workflow not exists|工作流不存在|当前工作流不可用/i.test(msg)) {
    return /^RunningHub 工作流错误[：:]/i.test(msg) ? msg : `RunningHub 工作流错误：${msg}`
  }
  if (/network|failed to fetch|fetch failed|ECONN|连接失败|断开/i.test(msg)) {
    return isLocalPage()
      ? '本地服务连接已中断，请重新运行 run.bat 并刷新页面后重试'
      : '网络连接不稳定，请检查网络后重试'
  }
  if (/没有产出图片|没有图片|未返回成片|no image|empty result/i.test(msg)) {
    return '任务已完成，但没有返回成片，请重新生成'
  }
  return msg
}

function isLocalPage(): boolean {
  try {
    const host = window.location.hostname
    return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || window.location.protocol === 'file:'
  } catch {
    return false
  }
}

export type UploadStatus = 'idle' | 'uploading' | 'done' | 'error'

export interface SlotState {
  previewUrl: string | null
  fileName: string | null
  status: UploadStatus
  file: File | null
}

function makeSlotsFor(tool: AigcToolConfig): Record<string, SlotState> {
  const out: Record<string, SlotState> = {}
  tool.fields.filter((f) => f.type === 'image' || f.type === 'images').forEach((f) => {
    out[f.key] = { previewUrl: null, fileName: null, status: 'idle', file: null }
  })
  return out
}

function makeMultiSlotsFor(tool: AigcToolConfig): Record<string, SlotItem[]> {
  const out: Record<string, SlotItem[]> = {}
  tool.fields.filter((f) => f.type === 'images').forEach((f) => { out[f.key] = [] })
  return out
}

function makeScalarsFor(tool: AigcToolConfig): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {}
  const accessorySwitchKeys = new Set(['hasHat', 'hasShoes', 'hasBag', 'hasOutfit'])
  tool.fields.forEach((f) => {
    if (f.type === 'switch') {
      // 配饰开关默认 false，等用户上传图后自动开
      if (accessorySwitchKeys.has(f.key)) out[f.key] = false
      else out[f.key] = f.defaultValue !== false
    } else if (f.type === 'select') out[f.key] = f.defaultValue ?? f.options?.[0]?.value ?? ''
    else if (f.type === 'text' || f.type === 'textarea') out[f.key] = (f.defaultValue as string) ?? ''
  })
  tool.scalarControls.forEach((s) => { out[s.name] = s.defaultValue })
  return out
}

export interface LocalHistoryItem {
  id: string
  toolKey: string
  images: string[]
  createdAt: number
  prompt: string
  scalars: Record<string, string | boolean>
  favorite: boolean
  rating: number
  paramsSnapshot?: ParamsSnapshot
  /** 任务封面（款式图 previewUrl，给最近任务栏用） */
  coverUrl?: string | null
  /** 持久化的 dataURL（图片 fetch 后转 base64，永久有效） */
  coverDataUrl?: string | null
  imageDataUrls?: string[]
  /** 视频任务的成片地址，不与图片结果字段混用 */
  videoUrls?: string[]
  /** 任务标题：从风格/比例/姿势张数拼 */
  title?: string
  /** 运行态：queued 排队 / running 生成中 / 终态 */
  status?: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  /** 失败/取消时的提示文字 */
  statusMessage?: string
  /**
   * 生成完成后尚未点开查看：最近任务绿点 + 侧栏角标用。
   * 点最近任务 / 回填结果后清掉。
   */
  unread?: boolean
  /**
   * 是否产出过成片（刷新后 ephemeral 图链会被清掉，靠这个保留最近任务条目）。
   * 真图在 IndexedDB，点开再物化。
   */
  hasResult?: boolean
  /** 成片张数（持久化元数据，不依赖 images URL 是否还有效） */
  resultCount?: number
  /** RunningHub / AIGC 云端任务号：刷新后可 resumeAigcJob 续轮询 */
  aigcJobId?: string
  /** 批量云端任务号列表（一单多张时每张一个 RH taskId） */
  aigcJobIds?: string[]
  /** 提交时的 AIGC 模型短名（resume 用） */
  aigcModel?: string
  /** 本机 Comfy 任务号：刷新后可续轮询找回 */
  comfyPromptId?: string
  /** 提交时的本机 Comfy 地址 */
  comfyBaseUrl?: string
  /** 本机任务期望成片张数（姿势批量等） */
  comfyExpectMin?: number
  /** 本机任务指定 SaveImage 节点 */
  comfySaveNodeIds?: string[]
}

/** 本地 Comfy 同模块串行队列：第二个任务先排队，上一个结束后自动跑 */
type LocalQueuedJob = {
  id: string
  toolKey: string
  slots: Record<string, SlotState>
  multiSlots: Record<string, SlotItem[]>
  scalars: Record<string, string | boolean>
  prompt: string
  coverUrl: string | null
  title: string
  createdAt: number
}

async function blobToDataUrl(blob: Blob): Promise<string | null> {
  return await new Promise<string | null>((resolve) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || '') || null)
    fr.onerror = () => resolve(null)
    fr.readAsDataURL(blob)
  })
}

/** 是否是刷新后几乎必挂的临时地址（blob / 本机 Comfy view 代理） */
function isEphemeralResultUrl(u?: string | null): boolean {
  const s = String(u || '')
  if (!s) return true
  if (s.startsWith('blob:')) return true
  if (s.includes('/__comfy_view')) return true
  // 本机 Comfy 直链：刷新后若 Comfy 已清 output 也会挂
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(s) && /\/view\?/i.test(s)) return true
  return false
}

/** 任务是否应保留在「最近任务」（刷新后 ephemeral 链会丢，不能只靠 images 判断） */
function historyItemHasKeepSignal(h: {
  status?: LocalHistoryItem['status']
  images?: string[]
  imageDataUrls?: string[]
  videoUrls?: string[]
  coverUrl?: string | null
  coverDataUrl?: string | null
  resultCount?: number
  hasResult?: boolean
  title?: string
  prompt?: string
  aigcJobId?: string
  aigcJobIds?: string[]
  comfyPromptId?: string
}): boolean {
  const st = h.status
  if (st === 'queued' || st === 'running' || st === 'failed' || st === 'cancelled') return true
  if (h.hasResult || (Number(h.resultCount) || 0) > 0) return true
  if ((h.images || []).some((u) => typeof u === 'string' && u.length > 8)) return true
  if ((h.imageDataUrls || []).some((u) => typeof u === 'string' && u.length > 8)) return true
  if ((h.videoUrls || []).some((u) => typeof u === 'string' && u.length > 8)) return true
  if (h.coverDataUrl && String(h.coverDataUrl).length > 32) return true
  if (h.coverUrl && String(h.coverUrl).length > 8 && !isEphemeralResultUrl(h.coverUrl)) return true
  // 成功态即便链暂时被清，只要有标题/提示词也先留着，等 IDB 回填
  if (st === 'succeeded' && (h.title || h.prompt)) return true
  // 已拿到远端任务号：后台可能已跑完，绝不能因暂无图被清掉
  if (String(h.aigcJobId || '').trim()) return true
  if (Array.isArray(h.aigcJobIds) && h.aigcJobIds.some((x) => String(x || '').trim())) return true
  if (String(h.comfyPromptId || '').trim()) return true
  return false
}

function countResultSignals(h: {
  images?: string[]
  imageDataUrls?: string[]
  videoUrls?: string[]
  resultCount?: number
}): number {
  const fromField = Number(h.resultCount) || 0
  const fromImgs = (h.images || []).filter((u) => typeof u === 'string' && u.length > 8).length
  const fromData = (h.imageDataUrls || []).filter((u) => typeof u === 'string' && u.length > 8).length
  const fromVideos = (h.videoUrls || []).filter((u) => typeof u === 'string' && u.length > 8).length
  return Math.max(fromField, fromImgs, fromData, fromVideos)
}

/** 从 URL 稳健取 Blob（blob/data 不走 window.fetch，避免预览页 patchedFetch 记错） */
async function blobFromAnyUrl(url: string): Promise<Blob | null> {
  if (!url) return null
  if (url.startsWith('data:')) {
    try {
      const resp = await fetch(url)
      if (!resp.ok) return null
      const b = await resp.blob()
      return b && b.size >= 32 ? b : null
    } catch {
      return null
    }
  }
  if (url.startsWith('blob:')) {
    try {
      return await new Promise<Blob | null>((resolve) => {
        try {
          const xhr = new XMLHttpRequest()
          xhr.open('GET', url, true)
          xhr.responseType = 'blob'
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300 && xhr.response instanceof Blob) {
              resolve(xhr.response.size >= 32 ? xhr.response : null)
            } else resolve(null)
          }
          xhr.onerror = () => resolve(null)
          xhr.ontimeout = () => resolve(null)
          xhr.timeout = 8000
          xhr.send()
        } catch {
          resolve(null)
        }
      })
    } catch {
      return null
    }
  }
  // 远端/本机：复用 urlToDataUrl 前半的 XHR 逻辑
  const b = await blobFromUrl(url)
  if (b && b.size >= 32) return b
  // 再试一次 data 路径（有些地址 XHR 跨域失败）
  const du = await urlToDataUrl(url)
  if (!du) return null
  try {
    const resp = await fetch(du)
    const bb = await resp.blob()
    return bb && bb.size >= 32 ? bb : null
  } catch {
    return null
  }
}

/**
 * 把成片 URL 列表落进 IndexedDB（kind=generated）。
 * 刷新后最近任务/回看都靠这份 blob，不能只靠内存 blob: 或远端临时链。
 */
/** 提交本机 Comfy 后立刻把 promptId 写进最近任务，刷新后才能续跑 */
function bindComfyPromptToHistory(
  setHistory: (updater: (prev: LocalHistoryItem[]) => LocalHistoryItem[]) => void,
  opts: {
    taskId: string
    promptId: string
    baseUrl?: string
    expectMin?: number
    saveNodeIds?: string[]
    statusMessage?: string
  },
) {
  const pid = String(opts.promptId || '').trim()
  const tid = String(opts.taskId || '').trim()
  if (!pid || !tid) return
  const base = String(opts.baseUrl || getComfyBaseUrl() || '').replace(/\/+$/, '')
  const expectMin =
    opts.expectMin != null ? Math.max(1, Number(opts.expectMin) || 1) : undefined
  const saveNodeIds = opts.saveNodeIds?.length ? opts.saveNodeIds.map(String) : undefined
  const statusMessage = opts.statusMessage || '生成中…'
  const patchOne = (h: any) => {
    if (String(h?.id || '') !== tid) return h
    const nextStatus =
      h.status === 'succeeded' || h.status === 'failed' ? h.status : 'running'
    return {
      ...h,
      status: nextStatus,
      statusMessage: opts.statusMessage || h.statusMessage || statusMessage,
      comfyPromptId: pid,
      comfyBaseUrl: base || h.comfyBaseUrl,
      comfyExpectMin: expectMin != null ? expectMin : h.comfyExpectMin,
      comfySaveNodeIds: saveNodeIds?.length ? saveNodeIds : h.comfySaveNodeIds,
    }
  }
  setHistory((prev) => prev.map((h) => patchOne(h)))
  // 立刻落盘：刷新时若只改 React state、persist effect 还没跑，promptId 会丢，导致「本机已出图但前端空白」
  try {
    const raw = localStorage.getItem('workbench_history_v1')
    if (!raw) return
    const arr = JSON.parse(raw)
    if (!Array.isArray(arr)) return
    let changed = false
    const next = arr.map((h: any) => {
      if (String(h?.id || '') !== tid) return h
      changed = true
      return patchOne(h)
    })
    if (changed) localStorage.setItem('workbench_history_v1', JSON.stringify(next))
  } catch {
    /* ignore */
  }
}

/** 云端 RH 提交成功后立刻写 taskId，刷新后可继续 query/poll */
function bindRhTaskToHistory(
  setHistory: (updater: (prev: LocalHistoryItem[]) => LocalHistoryItem[]) => void,
  opts: {
    taskId: string
    rhTaskId: string
    statusMessage?: string
    /** true=追加到批量列表；false=覆盖为主任务号 */
    append?: boolean
    toolKey?: string
  },
) {
  const rid = String(opts.rhTaskId || '').trim()
  const tid = String(opts.taskId || '').trim()
  if (!rid || !tid) return
  const mergeIds = (h: LocalHistoryItem | any): { aigcJobId: string; aigcJobIds: string[] } => {
    const prevIds: string[] = Array.isArray(h.aigcJobIds)
      ? h.aigcJobIds.map((x: any) => String(x || '').trim()).filter(Boolean)
      : []
    const primary = String(h.aigcJobId || '').trim()
    const base: string[] = prevIds.length ? prevIds.slice() : primary ? [primary] : []
    if (opts.append) {
      // 批量：追加每一张的 RH 任务号
      if (!base.includes(rid)) base.push(rid)
      const uniq = Array.from(new Set(base.filter(Boolean)))
      const first = String(uniq[0] || rid)
      return {
        aigcJobId: first,
        aigcJobIds: uniq.length ? uniq : [rid],
      }
    }
    // 单张：路径重试会换新 taskId，只保留最新号，避免续接时扫到失败的旧号
    return {
      aigcJobId: rid,
      aigcJobIds: [rid],
    }
  }
  setHistory((prev) =>
    prev.map((h): LocalHistoryItem => {
      if (h.id !== tid) return h
      const ids = mergeIds(h)
      const nextStatus: LocalHistoryItem['status'] =
        h.status === 'succeeded' || h.status === 'failed' ? h.status : 'running'
      return {
        ...h,
        aigcJobId: ids.aigcJobId,
        aigcJobIds: ids.aigcJobIds,
        status: nextStatus,
        statusMessage: opts.statusMessage || h.statusMessage || '生成中…',
      }
    }),
  )
  // 立刻落盘，避免刷新时还没触发 React persist effect
  try {
    const raw = localStorage.getItem('workbench_history_v1')
    const arr = raw ? JSON.parse(raw) : []
    const list = Array.isArray(arr) ? arr.slice() : []
    let changed = false
    let found = false
    const next = list.map((h: any) => {
      if (String(h?.id || '') !== tid) return h
      found = true
      changed = true
      const ids = mergeIds(h)
      return {
        ...h,
        ...ids,
        toolKey: h.toolKey || opts.toolKey || h.toolKey,
        status: h.status === 'succeeded' || h.status === 'failed' ? h.status : 'running',
        statusMessage: opts.statusMessage || h.statusMessage || '生成中…',
      }
    })
    if (!found) {
      // 内存条目尚未 persist 时也要先占位，否则刷新后永远接不回
      const ids = mergeIds({ id: tid })
      next.unshift({
        id: tid,
        toolKey: String(opts.toolKey || ''),
        images: [],
        createdAt: Date.now(),
        prompt: '',
        scalars: {},
        favorite: false,
        rating: 0,
        status: 'running',
        statusMessage: opts.statusMessage || '生成中…',
        ...ids,
      })
      changed = true
    }
    if (changed) localStorage.setItem('workbench_history_v1', JSON.stringify(next.slice(0, 40)))
  } catch {
    /* ignore */
  }
}

async function persistGeneratedBlobs(opts: {
  jobId: string
  toolKey: string
  urls: string[]
  paramsSnapshot?: ParamsSnapshot
  prompt?: string
  scalars?: Record<string, string | boolean>
  name?: string
}): Promise<number> {
  const urls = uniqResultUrls(opts.urls || [])
  if (!opts.jobId || !urls.length) return 0
  let saved = 0
  // 同一次落库内也按 url 去重，避免调用方传入重复链
  const seenUrl = new Set<string>()
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i]
    const stableUrl = url.startsWith('data:') || url.startsWith('blob:') ? '' : url
    if (stableUrl) {
      if (seenUrl.has(stableUrl)) continue
      seenUrl.add(stableUrl)
    }
    try {
      const blob = await blobFromAnyUrl(url)
      if (!blob || blob.size < 32) continue
      const rec = await saveGeneratedImage({
        blob,
        url: stableUrl,
        jobId: opts.jobId,
        toolKey: opts.toolKey,
        paramsSnapshot: opts.paramsSnapshot,
        prompt: opts.prompt || '',
        scalars: opts.scalars || {},
        name: opts.name ? (urls.length > 1 ? `${opts.name} · ${i + 1}` : opts.name) : undefined,
      })
      // saveGeneratedImage 遇重复返回已有记录；只计真正新写入
      if (rec && String(rec.id || '').includes(String(Date.now()).slice(0, 8))) {
        // 粗略：新 id 含当前时间戳前缀更像新写入；更稳用 tags 时间
      }
      if (rec) saved++
    } catch {
      /* 单张失败不阻断 */
    }
  }
  if (saved > 0) {
    try {
      window.dispatchEvent(new Event('gen-history-updated'))
    } catch { /* ignore */ }
  }
  return saved
}

/**
 * 把图片 URL 转成 dataURL（永久保存用）。
 * 关键：blob:/data: 绝不能走 window.fetch —— 预览页 patchedFetch 会把失效 blob
 * 记成 runtime error，送至下一功能后再回看上一功能就会刷屏 Failed to fetch。
 */
async function urlToDataUrl(url: string): Promise<string | null> {
  if (!url) return null
  if (url.startsWith('data:')) return url

  // blob: 用 XHR（不经过 patchedFetch）；失效时静默返回 null
  if (url.startsWith('blob:')) {
    try {
      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          const xhr = new XMLHttpRequest()
          xhr.open('GET', url, true)
          xhr.responseType = 'blob'
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300 && xhr.response instanceof Blob) {
              resolve(xhr.response.size >= 32 ? xhr.response : null)
            } else resolve(null)
          }
          xhr.onerror = () => resolve(null)
          xhr.ontimeout = () => resolve(null)
          xhr.timeout = 8000
          xhr.send()
        } catch {
          resolve(null)
        }
      })
      if (!blob) return null
      return blobToDataUrl(blob)
    } catch {
      return null
    }
  }

  // 远端预览页上的 /__comfy_view 代理不到用户本机，直接放弃，避免一直 502
  if (url.includes('/__comfy_view') && typeof window !== 'undefined') {
    const path = window.location.pathname || ''
    if (/^\/(?:app-preview|p)\/app-[0-9a-f]{32}/i.test(path)) return null
  }

  const candidates: string[] = []
  const fetchUrl = comfyViewFetchUrl(url)
  if (fetchUrl) candidates.push(fetchUrl)
  if (url && !candidates.includes(url)) candidates.push(url)
  // 本机 Comfy：优先浏览器直连 127.0.0.1
  if (isLocalComfyViewUrl(url)) {
    candidates.length = 0
    candidates.push(url)
    if (fetchUrl && fetchUrl !== url) candidates.push(fetchUrl)
  }

  for (const target of candidates) {
    // 再次保险：候选里若混入 blob/data，不走 fetch
    if (target.startsWith('blob:') || target.startsWith('data:')) {
      const du = await urlToDataUrl(target)
      if (du) return du
      continue
    }
    try {
      // 用 XHR 降低被 inspect patchedFetch 记错的概率
      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          const xhr = new XMLHttpRequest()
          xhr.open('GET', target, true)
          xhr.responseType = 'blob'
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300 && xhr.response instanceof Blob) {
              resolve(xhr.response.size >= 32 ? xhr.response : null)
            } else resolve(null)
          }
          xhr.onerror = () => resolve(null)
          xhr.ontimeout = () => resolve(null)
          xhr.timeout = 15000
          xhr.send()
        } catch {
          resolve(null)
        }
      })
      if (!blob) continue
      const mime = String(blob.type || '').toLowerCase()
      if (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream') continue
      const du = await blobToDataUrl(blob)
      if (du) return du
    } catch {
      /* 静默：不要 console.error 触发预览报错条 */
    }
  }
  return null
}

/**
 * 本地 Comfy 成片：立刻在浏览器侧拉成 blob URL，保证结果区/历史封面能显示。
 * （远端服务器代理不到用户 127.0.0.1，不能依赖 /__comfy_view）
 */
async function materializeLocalResultUrls(urls: string[]): Promise<string[]> {
  const out: string[] = []
  for (const url of urls) {
    if (!url) continue
    if (url.startsWith('blob:') || url.startsWith('data:')) {
      out.push(url)
      continue
    }
    if (!isLocalComfyViewUrl(url) && !url.includes('/view?')) {
      out.push(url)
      continue
    }
    // 本地 vite 用 /__comfy_view 代理规避 CORS；远端预览仍直连 127.0.0.1（浏览器可访问用户本机）
    const candidates = Array.from(new Set([
      comfyViewFetchUrl(url),
      url,
    ].filter(Boolean)))
    let pushed = false
    for (const fetchUrl of candidates) {
      try {
        const resp = await fetch(fetchUrl, { mode: 'cors', credentials: 'omit', cache: 'no-store' })
        if (!resp.ok) continue
        const blob = await resp.blob()
        if (!blob || blob.size < 32) continue
        // 非图片 MIME（HTML 错误页）不要当结果
        const mime = String(blob.type || '').toLowerCase()
        if (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream') continue
        out.push(URL.createObjectURL(blob))
        pushed = true
        break
      } catch {
        /* try next */
      }
    }
    if (!pushed) out.push(url)
  }
  return out
}

/** 结果图 URL 列表去重保序（封面常与第 1 张相同，不能再 append 一次） */
function uniqResultUrls(urls: Array<string | null | undefined>, max = 20): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of urls || []) {
    const u = String(raw || '').trim()
    if (!u || seen.has(u)) continue
    seen.add(u)
    out.push(u)
    if (out.length >= max) break
  }
  return out
}

/**
 * 工作流常把中间预览/输入回显也放进 results。
 * 单次输入 → 只留 1 张成片；高清优先最后一张（最终 Save），其它工具优先第一张。
 */
function pickPrimaryResultUrl(toolKey: string | undefined, urls: Array<string | null | undefined>): string {
  const list = uniqResultUrls(urls)
  if (!list.length) return ''
  if (toolKey === 'face-upscale') return list[list.length - 1] || list[0] || ''
  return list[0] || ''
}

/** 按「输入张数」收口成片列表：1 张待处理绝不能变成 3 张结果 */
function capResultUrlsByInputCount(
  toolKey: string | undefined,
  urls: Array<string | null | undefined>,
  inputCount?: number,
): string[] {
  const list = uniqResultUrls(urls)
  if (!list.length) return []
  const n = Math.max(1, Math.min(30, Number(inputCount) || 0))
  // 未给出输入张数时：换脸/换装/高清/棚拍/姿势 默认按「每次 1 张成片」收口，避免工作流多输出撑爆
  const singleOutputTools = new Set([
    'face-swap',
    'outfit-change',
    'face-upscale',
    'product-shoot',
    'pose-transfer',
    'color-swap',
    'outdoor-shoot',
    'person-three-view',
    'flat-to-3d',
  ])
  if (!inputCount || inputCount < 1) {
    if (singleOutputTools.has(String(toolKey || ''))) {
      const one = pickPrimaryResultUrl(toolKey, list)
      return one ? [one] : []
    }
    return list
  }
  if (list.length <= n) return list
  // 多了：按输入张数截断（批量时 finalImages 已按张 push，顺序即成片顺序）
  return list.slice(0, n)
}

/** 从历史/快照推断「这次任务期望几张成片」 */
function inferExpectedResultCount(item: {
  toolKey?: string
  title?: string
  statusMessage?: string
  scalars?: Record<string, unknown>
  paramsSnapshot?: ParamsSnapshot
  images?: string[]
  imageDataUrls?: string[]
}): number {
  const toolKey = item.toolKey || ''
  // 外景/换色：人物多图只是输入参考，成片永远 1 张
  if (toolKey === 'outdoor-shoot' || toolKey === 'color-swap' || toolKey === 'person-three-view' || toolKey === 'flat-to-3d') return 1
  const snap = item.paramsSnapshot
  const multiFn = snap?.multiUploadedFilenames || {}
  const multiImgs = snap?.multiUploadedImages || {}
  const batchKey =
    toolKey === 'face-swap' ? 'poseBgImages'
    : toolKey === 'face-upscale' ? 'images'
    : toolKey === 'outfit-change' ? 'personImages'
    : toolKey === 'pose-transfer' ? 'poseImages'
    : toolKey === 'product-shoot' ? 'poseImages'
    : ''
  const fromMulti = batchKey
    ? Math.max(
        (multiFn as Record<string, string[]>)[batchKey]?.length || 0,
        (multiImgs as Record<string, SnapshotImage[]>)[batchKey]?.length || 0,
      )
    : 0
  const fromScalar =
    Number.parseInt(String(item.scalars?.imageCount || snap?.scalars?.imageCount || '0'), 10) || 0
  const titleN =
    Number(String(item.title || '').match(/·\s*(\d+)\s*张/)?.[1] || 0) ||
    Number(String(item.statusMessage || '').match(/(\d+)\s*\/\s*(\d+)/)?.[2] || 0) ||
    0
  // 成片线索：只作上限参考，不能单独把 1 撑成 3（工作流多输出污染时会虚高）
  const fromResults = Math.max(
    (item.imageDataUrls || []).filter((u) => String(u || '').startsWith('data:')).length,
    // images 可能已被污染，不作为期望来源的主依据
  )
  const n = Math.max(fromMulti, fromScalar, titleN, fromResults > 0 && fromMulti > 0 ? Math.min(fromResults, fromMulti) : 0)
  if (n > 0) return Math.min(30, n)
  // 单次工具默认 1
  if (
    toolKey === 'face-swap' ||
    toolKey === 'outfit-change' ||
    toolKey === 'face-upscale' ||
    toolKey === 'product-shoot' ||
    toolKey === 'pose-transfer' ||
    toolKey === 'color-swap' ||
    toolKey === 'outdoor-shoot'
  ) {
    return 1
  }
  return 0
}

/**
 * 只收集「成片结果」URL，不要把封面/resultUrl 在 outputs 已有时再塞一遍。
 * 否则 2 张结果 + 1 次封面 = 角标 3，看起来像把传送图也算进结果。
 */
function collectResultUrlsForPersist(ui: {
  resultUrl?: string | null
  resultOutputs?: Array<{ url?: string | null; status?: string } | null> | null
}): string[] {
  const fromOut = (ui?.resultOutputs || [])
    .filter((o) => o && (!o.status || o.status === 'done') && o.url)
    .map((o) => String(o!.url || '').trim())
    .filter(Boolean)
  if (fromOut.length > 0) return uniqResultUrls(fromOut)
  const one = String(ui?.resultUrl || '').trim()
  return one ? [one] : []
}

/** 把历史条目的结果图持久化成 dataURL（保序，避免并发 push 打乱多图顺序） */
async function persistHistoryDataUrls(taskId: string, urls: string[], setHistory: (updater: (prev: LocalHistoryItem[]) => LocalHistoryItem[]) => void) {
  // 轻量固化：只给「封面」做一份小 dataURL（可选），成片真身靠 IndexedDB。
  // 旧逻辑会把每张结果整图 base64 塞进 imageDataUrls → localStorage/React 状态 OOM。
  const list = uniqResultUrls(urls)
  if (list.length === 0) return

  // 优先保留非 ephemeral 的展示 URL（http(s) / 当前会话 blob）
  const displayUrls = list.filter((u) => !!u)
  const first = displayUrls[0] || ''

  // 必须用「成片」重做侧栏缩略图，并覆盖排队时参考图缩略（否则最近任务一直显示输入图）
  let coverData: string | null = null
  if (first) {
    try {
      const thumb = await makeThumbDataUrl(first, 192)
      if (thumb && isLightThumbDataUrl(thumb)) {
        coverData = thumb
      } else if (first.startsWith('data:') && first.length <= 180_000) {
        coverData = first
      } else {
        const du = await urlToDataUrl(first)
        if (du) {
          const t2 = await makeThumbDataUrl(du, 192)
          coverData = (t2 && isLightThumbDataUrl(t2)) ? t2 : (du.length <= 180_000 ? du : null)
        }
      }
    } catch {
      coverData = null
    }
  }

  setHistory((prev) =>
    prev.map((h) => {
      if (h.id !== taskId) return h
      const oldImgs = (h.images || []).filter((u) => u && !String(u).startsWith('data:'))
      // images：保留非 data 的稳定链 / 当前 blob；不要用大 data 数组替换
      const nextImages =
        displayUrls.filter((u) => !u.startsWith('data:')).length > 0
          ? displayUrls.filter((u) => !u.startsWith('data:'))
          : oldImgs.length
            ? oldImgs
            : displayUrls.slice(0, 1)
      const keepImages = nextImages.length ? nextImages : (h.images || [])
      const hiCover =
        keepImages.find((u) => typeof u === 'string' && /^https?:\/\//i.test(u)) ||
        keepImages.find((u) => typeof u === 'string' && u.startsWith('blob:')) ||
        keepImages[0] ||
        null
      const resultCount = Math.max(
        countResultSignals(h),
        keepImages.length,
        list.length,
        Number(h.resultCount) || 0,
      )
      return {
        ...h,
        // 清空历史里可能残留的巨型 imageDataUrls
        imageDataUrls: undefined,
        images: keepImages,
        // 有新成片缩略时强制覆盖旧参考图缩略；没有新缩略也先清掉旧 coverData，避免侧栏卡在输入图
        coverDataUrl: coverData || null,
        coverUrl: hiCover || coverData || null,
        hasResult: true,
        resultCount: resultCount > 0 ? resultCount : 1,
        status: h.status === 'failed' || h.status === 'cancelled' ? h.status : 'succeeded',
        statusMessage: h.status === 'failed' || h.status === 'cancelled' ? h.statusMessage : undefined,
      }
    }),
  )
  try { recordGenerated(list.length, taskId) } catch { /* ignore */ }
}

export function useWorkbench() {
  // 计费确认：本地 ComfyUI 不需要，直接执行（放最前面避免 TDZ 错误）
  const noop = () => {}
  const costConfirm = {
    runWithCostConfirm: (action: () => void) => action(),
    costConfirmOpen: false,
    costConfirmPriceText: '',
    dontShowToday: false,
    setDontShowToday: noop,
    confirmCostAction: noop,
    cancelCostConfirm: noop,
  }

  const [searchParams, setSearchParams] = useSearchParams()
  const [activeToolKey, setActiveToolKey] = useState<string>(() => {
    try {
      const fromQuery = new URLSearchParams(window.location.search).get('tool')
      if (!fromQuery) return DEFAULT_TOOL_KEY
      const knownTool = getTool(fromQuery)
      // 已启用 / 即将上线 / 暂时下线：都允许进对应页（未启用走预告页）
      if (knownTool) return knownTool.toolKey
      // 旧 RunningHub 入口已下线，统一落到平台设置；素材库已隐藏，落到历史记录
      if (fromQuery === 'runninghub') return PLATFORM_SETTINGS_KEY
      if (fromQuery === ASSET_LIBRARY_KEY) return HISTORY_KEY
      const resourceKeys = new Set([
        'history',
        'usage',
        'account',
        'dashboard',
        'platform-settings',
      ])
      if (resourceKeys.has(fromQuery)) return fromQuery
      // 旧 API 设置深链 → 平台设置
      if (fromQuery === 'api-settings') return PLATFORM_SETTINGS_KEY
    } catch { /* ignore */ }
    return DEFAULT_TOOL_KEY
  })
  // 资产库不是工具，展示时仍用默认棚拍图工具配置
  const tool = useMemo(() => {
    const t = getTool(activeToolKey)
    if (t) return t
    return getTool(DEFAULT_TOOL_KEY)!
  }, [activeToolKey])

  const [slots, setSlots] = useState<Record<string, SlotState>>(() => makeSlotsFor(tool))
  const [multiSlots, setMultiSlots] = useState<Record<string, SlotItem[]>>(() => makeMultiSlotsFor(tool))
  const [scalars, setScalars] = useState<Record<string, string | boolean>>(() => makeScalarsFor(tool))
  const scalarsRef = useRef(scalars)
  useEffect(() => { scalarsRef.current = scalars }, [scalars])
  const pendingRestoreRef = useRef<ParamsSnapshot | null>(null)
  const skipNextToolResetRef = useRef(false)
  const pendingTransferRef = useRef<{ targetKey: string; snap: ParamsSnapshot; epoch: number } | null>(null)
  const transferEpochRef = useRef(0)
  const transferGuardRef = useRef<{ targetKey: string; epoch: number } | null>(null)

  // scalar 别名
  const aspectRatio = String(scalars.aspectRatio ?? '3:4')
  const resolution = String(scalars.resolution ?? '2K')
  const imageUrlsPreview = useMemo(() => {
    const req = tool.fields.find((f) => f.type === 'image' && f.required)
    if (!req) return null
    return slots[req.key]?.previewUrl ?? null
  }, [tool, slots])

  type ResultItem = {
    url: string
    status?: "pending" | "processing" | "done" | "failed"
    elapsed?: number
    error?: string
  }
  type PreviewMode = 'active-run' | 'history' | 'empty'
  type ToolRunUi = {
    isGenerating: boolean
    /** 模块里真正在跑的那一单；和 resultTaskId（当前预览的任务）分开 */
    runningTaskId: string | null
    jobDisplayStatus: string
    elapsedSec: number
    resultUrl: string | null
    resultBeforeUrl: string | null
    resultOutputs: ResultItem[]
    resultTaskId: string | null
    previewMode: PreviewMode
    errorMsg: string | null
  }
  const emptyRunUi = (): ToolRunUi => ({
    isGenerating: false,
    runningTaskId: null,
    jobDisplayStatus: '',
    elapsedSec: 0,
    resultUrl: null,
    resultBeforeUrl: null,
    resultOutputs: [],
    resultTaskId: null,
    previewMode: 'empty',
    errorMsg: null,
  })
  const [isGenerating, setIsGenerating] = useState(false)
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null)
  const [jobDisplayStatus, setJobDisplayStatus] = useState('')
  const [elapsedSec, setElapsedSec] = useState(0)
  const [resultUrl, setResultUrl] = useState<string | null>(null)
  const [resultBeforeUrl, setResultBeforeUrl] = useState<string | null>(null)
  const [resultOutputs, setResultOutputs] = useState<ResultItem[]>([])
  const [resultTaskId, setResultTaskId] = useState<string | null>(null)
  const [previewMode, setPreviewMode] = useState<PreviewMode>('empty')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  // 兼容旧代码：单 ref；真正并发用 abortByToolRef / abortByTaskRef
  const abortRef = useRef<AbortController | null>(null)
  const abortByToolRef = useRef<Record<string, AbortController | null>>({})
  /** 云端并发：按任务 id 挂取消器，互不打断 */
  const abortByTaskRef = useRef<Record<string, AbortController | null>>({})
  /** 只有用户点击取消按钮才写入；页面刷新/热更新造成的 Abort 不得取消云端任务。 */
  const cancelRequestedTaskIdsRef = useRef<Set<string>>(new Set())
  /** 云端：每个工具当前在跑的任务 id 集合。 */
  const cloudRunningIdsRef = useRef<Record<string, Set<string>>>({})
  /** 触发重渲染：ref 里的并发数变化时 +1 */
  const [cloudRunningTick, setCloudRunningTick] = useState(0)
  const bumpCloudRunningUi = () => setCloudRunningTick((n) => n + 1)
  /** 本地 Comfy：同模块串行队列 */
  const localJobQueueRef = useRef<Record<string, LocalQueuedJob[]>>({})
  const localQueuePumpingRef = useRef<Record<string, boolean>>({})
  const toolRunUiRef = useRef<Record<string, ToolRunUi>>({})
  /** 按任务 id 缓存成片预览：点「继续创建」时 UI 预览被解绑，但后台结果仍要能写进来，点回最近任务/结束时再灌回 */
  const taskResultCacheRef = useRef<Record<string, {
    resultUrl: string | null
    resultBeforeUrl: string | null
    resultOutputs: ResultItem[]
    jobDisplayStatus: string
    errorMsg: string | null
    elapsedSec: number
  }>>({})
  /**
   * 进行中/排队任务的输入快照（slots/multi/scalars）。
   * 点最近任务「生成中」时优先从这里回填左侧参数——不能等 IDB，更不能把封面当成成片。
   */
  const runInputByTaskRef = useRef<Record<string, {
    slots: Record<string, SlotState>
    multiSlots: Record<string, SlotItem[]>
    scalars: Record<string, string>
    prompt: string
  }>>({})
  const activeToolKeyRef = useRef(activeToolKey)
  activeToolKeyRef.current = activeToolKey

  function readRunUi(toolKey: string): ToolRunUi {
    return toolRunUiRef.current[toolKey] || emptyRunUi()
  }
  function writeRunUi(
    toolKey: string,
    patch: Partial<ToolRunUi>,
    options?: { preserveTaskCache?: boolean },
  ) {
    const prev = readRunUi(toolKey)
    // 主动切换预览（点最近任务 / 继续创建）：patch 里带 resultTaskId
    // 后台进度更新：只改 isGenerating/runningTaskId/elapsed 等，通常不带 resultTaskId
    const explicitViewSwitch = Object.prototype.hasOwnProperty.call(patch, 'resultTaskId')
    const preserveTaskCache = options?.preserveTaskCache === true

    const next: ToolRunUi = { ...prev }

    // 运行态始终合并
    if ('isGenerating' in patch) next.isGenerating = patch.isGenerating as boolean
    if ('runningTaskId' in patch) next.runningTaskId = patch.runningTaskId as string | null
    if ('resultTaskId' in patch) next.resultTaskId = patch.resultTaskId as string | null
    if ('previewMode' in patch) next.previewMode = patch.previewMode as PreviewMode

    const previewId = next.resultTaskId
    const runningId = next.runningTaskId
    // 仅当用户明确在看「另一单历史」时，才挡住后台写预览
    // 注意：继续创建会把 previewId 置 null——这不是在看另一单，完成后仍应能把成片灌回
    const viewingOtherHistory = next.previewMode === 'history'

    // 预览字段：主动切换时强制写入；否则仅在「未锁定其它历史」时允许后台覆盖
    const allowPreviewWrite = explicitViewSwitch || !viewingOtherHistory

    // 后台结果始终写入「当前在跑任务」的缓存，避免继续创建后成片丢失
    // 多任务：优先明确 resultTaskId；否则仅当预览就是当前 running 时才用 runningId
    // 绝不能把旧单成片写进「最新 running」缓存
    const cacheTaskId =
      (typeof patch.resultTaskId === 'string' && patch.resultTaskId) ||
      (previewId && runningId && previewId === runningId ? runningId : null) ||
      (previewId && !runningId ? previewId : null) ||
      null
    const hasResultPayload =
      'resultUrl' in patch ||
      'resultOutputs' in patch ||
      'resultBeforeUrl' in patch ||
      'jobDisplayStatus' in patch ||
      'errorMsg' in patch
    if (cacheTaskId && hasResultPayload && !preserveTaskCache) {
      const old = taskResultCacheRef.current[cacheTaskId] || {
        resultUrl: null,
        resultBeforeUrl: null,
        resultOutputs: [] as ResultItem[],
        jobDisplayStatus: '',
        errorMsg: null as string | null,
        elapsedSec: 0,
      }
      taskResultCacheRef.current[cacheTaskId] = {
        resultUrl: 'resultUrl' in patch ? (patch.resultUrl as string | null) : old.resultUrl,
        resultBeforeUrl: 'resultBeforeUrl' in patch ? (patch.resultBeforeUrl as string | null) : old.resultBeforeUrl,
        resultOutputs: 'resultOutputs' in patch ? (patch.resultOutputs as ResultItem[]) : old.resultOutputs,
        jobDisplayStatus: 'jobDisplayStatus' in patch ? (patch.jobDisplayStatus as string) : old.jobDisplayStatus,
        errorMsg: 'errorMsg' in patch ? (patch.errorMsg as string | null) : old.errorMsg,
        elapsedSec: 'elapsedSec' in patch ? (patch.elapsedSec as number) : old.elapsedSec,
      }
    }

    // 切到某任务预览时：若 patch 没带成片，用缓存补齐（修「只有 task id、图是空的」）
    if (explicitViewSwitch && !preserveTaskCache && typeof patch.resultTaskId === 'string' && patch.resultTaskId) {
      const cached = taskResultCacheRef.current[patch.resultTaskId]
      if (cached) {
        if (!('resultUrl' in patch) && cached.resultUrl) next.resultUrl = cached.resultUrl
        if (!('resultBeforeUrl' in patch) && cached.resultBeforeUrl) next.resultBeforeUrl = cached.resultBeforeUrl
        if (!('resultOutputs' in patch) && cached.resultOutputs?.length) next.resultOutputs = cached.resultOutputs
        if (!('jobDisplayStatus' in patch) && cached.jobDisplayStatus) next.jobDisplayStatus = cached.jobDisplayStatus
        if (!('errorMsg' in patch) && cached.errorMsg != null) next.errorMsg = cached.errorMsg
        if (!('elapsedSec' in patch) && cached.elapsedSec) next.elapsedSec = cached.elapsedSec
      }
    }

    if (allowPreviewWrite) {
      if ('jobDisplayStatus' in patch) next.jobDisplayStatus = patch.jobDisplayStatus as string
      if ('elapsedSec' in patch) next.elapsedSec = patch.elapsedSec as number
      if ('resultUrl' in patch) next.resultUrl = patch.resultUrl as string | null
      if ('resultBeforeUrl' in patch) next.resultBeforeUrl = patch.resultBeforeUrl as string | null
      if ('resultOutputs' in patch) next.resultOutputs = patch.resultOutputs as ToolRunUi['resultOutputs']
      if ('errorMsg' in patch) next.errorMsg = patch.errorMsg as string | null
    }
    // 后台进度在 viewingOtherHistory 时：不碰 next 里的预览成片字段（保留用户正在看的历史）
    // 但缓存已更新，点回该任务 / 结束时 setRunTaskId 会灌回

    toolRunUiRef.current[toolKey] = next

    if (activeToolKeyRef.current === toolKey) {
      if ('isGenerating' in patch) setIsGenerating(next.isGenerating)
      if ('runningTaskId' in patch) setRunningTaskId(next.runningTaskId)
      if ('resultTaskId' in patch) setResultTaskId(next.resultTaskId)
      if ('previewMode' in patch || explicitViewSwitch) setPreviewMode(next.previewMode)
      if (allowPreviewWrite) {
        if ('jobDisplayStatus' in patch || (explicitViewSwitch && next.jobDisplayStatus)) setJobDisplayStatus(next.jobDisplayStatus)
        if ('elapsedSec' in patch || (explicitViewSwitch && next.elapsedSec)) setElapsedSec(next.elapsedSec)
        if ('resultUrl' in patch || (explicitViewSwitch && next.resultUrl)) setResultUrl(next.resultUrl)
        if ('resultBeforeUrl' in patch || (explicitViewSwitch && next.resultBeforeUrl)) setResultBeforeUrl(next.resultBeforeUrl)
        if ('resultOutputs' in patch || (explicitViewSwitch && next.resultOutputs?.length)) setResultOutputs(next.resultOutputs)
        if ('errorMsg' in patch || (explicitViewSwitch && next.errorMsg != null)) setErrorMsg(next.errorMsg)
      }
    }
    return next
  }
  function hydrateRunUiToView(toolKey: string) {
    const ui = readRunUi(toolKey)
    setIsGenerating(ui.isGenerating)
    setRunningTaskId(ui.runningTaskId)
    setJobDisplayStatus(ui.jobDisplayStatus)
    setElapsedSec(ui.elapsedSec)
    setResultUrl(ui.resultUrl)
    setResultBeforeUrl(ui.resultBeforeUrl)
    setResultOutputs(ui.resultOutputs)
    setResultTaskId(ui.resultTaskId)
    setPreviewMode(ui.previewMode)
    setErrorMsg(ui.errorMsg)
    abortRef.current = abortByToolRef.current[toolKey] || null
  }

  const [comfyOnline, setComfyOnline] = useState<boolean | null>(null)
  const [comfyUrl, setComfyUrlState] = useState<string>(getComfyBaseUrl())
  const [refreshing, setRefreshing] = useState(false)
  const [comfyApiKey, setComfyApiKey] = useState<string>(() => {
    try { return localStorage.getItem('comfyui_youchuang_api_key') || '' } catch { return '' }
  })
  // 运行版本：已统一走云端 API（RunningHub），保留状态位仅为兼容旧调用
  const [runtimeMode, setRuntimeModeState] = useState<RuntimeMode>(() => loadRuntimeMode())
  const setRuntimeMode = useCallback((mode: RuntimeMode) => {
    setRuntimeModeState(mode)
    saveRuntimeMode(mode)
  }, [])
  // 云端是否可用：线上认 VibeX 登录态，本地认已保存的国内站 RH 币 Key 或钱包 Key。
  // 部分工作流（如新版棚拍）只配置钱包 Key；不能在按钮层提前拦截，必须让请求到达代理并返回真实上游结果。
  const readCloudReady = () => Boolean(getRhAccessToken()) || hasAnyActiveKey(loadRhConfig())
  const [cloudReady, setCloudReady] = useState<boolean>(() => readCloudReady())
  useEffect(() => {
    const refreshCloud = () => setCloudReady(readCloudReady())
    refreshCloud()
    window.addEventListener('storage', refreshCloud)
    window.addEventListener('focus', refreshCloud)
    const t = window.setInterval(refreshCloud, 2500)
    return () => {
      window.removeEventListener('storage', refreshCloud)
      window.removeEventListener('focus', refreshCloud)
      window.clearInterval(t)
    }
  }, [])

  const setApiKey = useCallback((k: string) => {
    setComfyApiKey(k)
    try { localStorage.setItem('comfyui_youchuang_api_key', k) } catch {}
  }, [])

  // API 平台列表（从 localStorage 读，在 ApiSettings 保存后通过 storage 事件同步）
  const [providerList, setProviderList] = useState<Provider[]>(() => loadProviders())
  const [activeProviderId, setActiveProviderIdState] = useState<string>(() => {
    try { return localStorage.getItem('workbench_active_provider') || '' } catch { return '' }
  })
  useEffect(() => {
    const refresh = () => {
      const list = loadProviders()
      setProviderList(list)
      // 若当前选中 id 不在列表里，自动切到默认平台
      setActiveProviderIdState((cur) => {
        if (cur && list.some((p) => p.id === cur)) return cur
        const def = getDefaultProvider(list)
        const next = def?.id || ''
        try { localStorage.setItem('workbench_active_provider', next) } catch {}
        return next
      })
    }
    refresh()
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'workbench_api_providers_v1' || !e.key) refresh()
    }
    window.addEventListener('storage', onStorage)
    // ApiSettings 在同页保存，不触发 storage 事件；轮询兜底
    const t = setInterval(refresh, 2000)
    return () => {
      window.removeEventListener('storage', onStorage)
      clearInterval(t)
    }
  }, [])
  const setActiveProviderId = useCallback((id: string) => {
    setActiveProviderIdState(id)
    try { localStorage.setItem('workbench_active_provider', id) } catch {}
  }, [])
  // 选中的平台（空字符串=本地 ComfyUI）
  const activeProvider = useMemo(
    () => providerList.find((p) => p.id === activeProviderId) || null,
    [providerList, activeProviderId],
  )
  // 把选中平台的 baseUrl/apiKey 作为 comfyUrl/comfyApiKey 生效（保持原返回字段名兼容下游）
  const effectiveComfyUrl = activeProvider?.baseUrl
    ? activeProvider.baseUrl.replace(/\/+$/, '')
    : comfyUrl
  const effectiveApiKey = activeProvider?.apiKey || comfyApiKey
  // 同步给旧的 setComfyUrl / setApiKey 调用路径（用户仍可在 ComfyStatusBar 改本地 ComfyUI 地址）
  useEffect(() => {
    if (!activeProvider && comfyUrl !== getComfyBaseUrl()) {
      // 本地 ComfyUI：沿用用户在状态栏改过的地址
    }
  }, [activeProvider, comfyUrl])

  // 本地历史（localStorage）
  // 同 id 只留一条（优先更新/更完整的），防止排队开跑时并排两个「生成中」
  const dedupeHistoryById = (list: LocalHistoryItem[]): LocalHistoryItem[] => {
    const best = new Map<string, LocalHistoryItem>()
    const order: string[] = []
    for (const h of list) {
      if (!h?.id) continue
      const prev = best.get(h.id)
      if (!prev) {
        best.set(h.id, h)
        order.push(h.id)
        continue
      }
      // 合并字段：后写的状态/图片覆盖，但列表顺序与 createdAt（点击生成时间）永不因完成而改变
      const createdAt = (() => {
        const a = Number(prev.createdAt) || 0
        const b = Number(h.createdAt) || 0
        if (a > 0 && b > 0) return Math.min(a, b)
        return a || b || prev.createdAt || h.createdAt
      })()
      // 内容完整度：优先保留有成片/有封面的字段，但不调整 order
      const pickImgs = (x: LocalHistoryItem) => Math.max(x.images?.length || 0, x.imageDataUrls?.length || 0)
      const preferH = pickImgs(h) > pickImgs(prev) || (!!h.status && h.status !== prev.status)
      const merged = preferH ? { ...prev, ...h, createdAt } : { ...h, ...prev, createdAt }
      // 终态图片不要被旧 running 空 images 盖掉
      if ((prev.images?.length || 0) > (merged.images?.length || 0)) merged.images = prev.images
      if ((h.images?.length || 0) > (merged.images?.length || 0)) merged.images = h.images
      if (prev.coverDataUrl && !merged.coverDataUrl) merged.coverDataUrl = prev.coverDataUrl
      if (h.coverDataUrl) merged.coverDataUrl = h.coverDataUrl
      best.set(h.id, merged)
    }
    // 严格保持首次出现顺序（即点击生成写入顺序）
    return order.map((id) => best.get(id)!).filter(Boolean)
  }
  const genHistoryRef = useRef<LocalHistoryItem[]>([])
  // 删除是终态：异步轮询、取消回调和 IndexedDB 回填都不能把已删除任务写回。
  const deletedHistoryIdsRef = useRef<Set<string>>(new Set())
  const [genHistory, setGenHistoryState] = useState<LocalHistoryItem[]>(() => {
    try {
      const raw = localStorage.getItem('workbench_history_v1')
      let arr = raw ? JSON.parse(raw) : []
      // 启动时清理：
      // - 清掉错误的 /__comfy_view（远端服务器代理不到用户本机 Comfy，永远裂图）
      // - 刷新后：内存队列已丢，残留 queued 不能当真
      // - 成功任务：即便 images 因 ephemeral 被清，也靠 hasResult/resultCount/封面保留
      //   （真图在 IndexedDB，挂载后 hydrate 回填）
      const scrub = (u?: string | null) => {
        if (!u) return null
        if (String(u).includes('/__comfy_view')) return null
        return u
      }
      arr = (Array.isArray(arr) ? arr : []).map((h: LocalHistoryItem) => {
        // 启动：临时链先记下来用于判断「曾经有过成片」，再从 images 里剔除
        const rawImgs = (h.images || []).filter((u) => typeof u === 'string' && u.length > 8)
        const hadAnyImg = rawImgs.length > 0
        const hadResultMeta = Boolean(h.hasResult) || (Number(h.resultCount) || 0) > 0
        let images = rawImgs
          .map((u) => scrub(u) || '')
          .filter((u) => u && !String(u).startsWith('data:') && !isEphemeralResultUrl(u))
        const expectN = Math.max(
          1,
          inferExpectedResultCount(h) || Number(h.resultCount) || rawImgs.length || 1,
        )
        if (images.length > expectN) images = images.slice(0, expectN)
        let coverDataUrl: string | undefined
        const rawCover = h.coverDataUrl && String(h.coverDataUrl).startsWith('data:') ? String(h.coverDataUrl) : ''
        if (rawCover && rawCover.length <= 120_000) coverDataUrl = rawCover
        // 封面：稳定 http > 小 data；本机 Comfy view 虽 ephemeral 但刷新瞬间仍可试探展示，不强制清空
        const stableCover =
          scrub(h.coverUrl && !String(h.coverUrl).startsWith('data:') && !isEphemeralResultUrl(h.coverUrl) ? h.coverUrl : null) ||
          images[0] ||
          null
        const softCover =
          stableCover ||
          (h.coverUrl && !String(h.coverUrl).startsWith('data:') && !String(h.coverUrl).startsWith('blob:')
            ? scrub(h.coverUrl)
            : null) ||
          coverDataUrl ||
          null
        let jobStatus = h.status
        let jobMsg = h.statusMessage
        const resultCount = Math.max(
          Number(h.resultCount) || 0,
          images.length,
          hadAnyImg ? Math.min(expectN, rawImgs.length || 1) : 0,
          hadResultMeta ? (Number(h.resultCount) || 1) : 0,
        )
        const hasResult = Boolean(
          h.hasResult ||
          resultCount > 0 ||
          images.length > 0 ||
          Boolean(coverDataUrl) ||
          (jobStatus === 'succeeded' && (hadAnyImg || hadResultMeta || Boolean(h.title || h.prompt))),
        )
        // 刷新后：
        // - 带本机 comfyPromptId 的 running/queued：保留 running，挂载后续轮询
        // - 无 promptId 的 queued：取消（纯前端队列丢了）
        // - 无 promptId 的 running：有成片→成功；否则先标 cancelled，随后尝试从本机队列找回
        const comfyPid = String(h.comfyPromptId || '').trim()
        const aigcJobIdsRaw = Array.isArray((h as any).aigcJobIds)
          ? (h as any).aigcJobIds.map((x: any) => String(x || '').trim()).filter(Boolean)
          : []
        const aigcJobId = String((h as any).aigcJobId || aigcJobIdsRaw[0] || '').trim()
        const aigcJobIds = Array.from(new Set([
          ...(aigcJobId ? [aigcJobId] : []),
          ...aigcJobIdsRaw,
        ]))
        const hasCloudJob = aigcJobIds.length > 0
        const isFreeform = String(h.toolKey || '') === 'freeform-gen'
        if (jobStatus === 'queued') {
          if (comfyPid) {
            jobStatus = 'running'
            jobMsg = '正在恢复生成进度…'
          } else if (hasCloudJob || isFreeform) {
            // 云端任务：刷新后仍可按 jobId 续跑，不标取消
            jobStatus = hasCloudJob ? 'running' : 'failed'
            jobMsg = hasCloudJob
              ? '正在恢复生成进度…'
              : '页面刷新后任务连接已断开，请重新生成'
          } else {
            jobStatus = 'cancelled'
            jobMsg = '刷新后排队已取消，请重新生成'
          }
        } else if (jobStatus === 'running') {
          if (hasResult || images.length > 0) {
            // 已有成片：先标成功；若仍有 promptId/云端号会在 resume 里再确认是否还在跑
            if (comfyPid || hasCloudJob) {
              jobStatus = 'running'
              jobMsg = hasCloudJob ? '正在恢复生成进度…' : '正在恢复生成进度…'
            } else {
              jobStatus = 'succeeded'
              jobMsg = undefined
            }
          } else if (comfyPid) {
            jobStatus = 'running'
            jobMsg = '正在恢复生成进度…'
          } else if (hasCloudJob || isFreeform) {
            // 云端任务：有 jobId 保留 running 以便 resume；无 jobId 标失败(中断)而非「已取消」
            jobStatus = hasCloudJob ? 'running' : 'failed'
            jobMsg = hasCloudJob
              ? '正在恢复生成进度…'
              : '页面刷新后任务连接已断开，请重新生成'
          } else {
            // 本机无 pid：暂标 failed 中断（不是用户取消）
            jobStatus = 'failed'
            jobMsg = '刷新后进度已中断，请重新生成'
          }
        } else if (!jobStatus && hasResult) {
          jobStatus = 'succeeded'
        }
        // 历史误标：刷新写成 cancelled 的，纠正为 failed/中断（有 jobId 则改回 running）
        if (
          jobStatus === 'cancelled' &&
          /刷新|中断|断开|接回|排队已取消/.test(String(jobMsg || h.statusMessage || ''))
        ) {
          if (hasCloudJob) {
            jobStatus = 'running'
            jobMsg = '正在恢复生成进度…'
          } else if (isFreeform) {
            jobStatus = 'failed'
            jobMsg = '刷新后进度已中断，请重新生成'
          }
        }
        return {
          ...h,
          images,
          // 禁止把整组成片 base64 载入内存
          imageDataUrls: undefined,
          coverDataUrl,
          coverUrl: softCover,
          status: jobStatus,
          statusMessage: jobMsg,
          hasResult: hasResult || jobStatus === 'succeeded',
          resultCount: resultCount > 0 ? resultCount : (jobStatus === 'succeeded' ? 1 : undefined),
          aigcJobId: aigcJobId || undefined,
          aigcJobIds: aigcJobIds.length ? aigcJobIds : undefined,
          aigcModel: (h as any).aigcModel,
          comfyPromptId: comfyPid || h.comfyPromptId,
          comfyBaseUrl: h.comfyBaseUrl,
          comfyExpectMin: h.comfyExpectMin,
          comfySaveNodeIds: h.comfySaveNodeIds,
        }
      }).filter((h: LocalHistoryItem) => historyItemHasKeepSignal(h))
      arr = dedupeHistoryById(arr)
      try { localStorage.setItem('workbench_history_v1', JSON.stringify(arr)) } catch {}
      return arr
    } catch { return [] }
  })
  const setGenHistory = useCallback((updater: (prev: LocalHistoryItem[]) => LocalHistoryItem[]) => {
    setGenHistoryState((prev) => {
      const next = updater(prev).filter((item) => !deletedHistoryIdsRef.current.has(item.id))
      // 终态任务（成功 / 失败 / 取消）写一条消耗记录，供「消耗记录」页统计。
      // 同一任务同一状态只记一次，StrictMode 重复执行也安全。
      try {
        syncUsageFromHistory(
          prev as unknown as Array<Record<string, unknown>>,
          next as unknown as Array<Record<string, unknown>>,
        )
      } catch { /* 统计失败不能影响生成 */ }
      return next
    })
  }, [])
  useEffect(() => {
    genHistoryRef.current = genHistory
  }, [genHistory])

  // 所有生成入口完成时都必须产生菜单提醒。部分旧流程会直接更新任务状态，
  // 因而在这里统一兜底，避免绕过 pushGenHistory / patchGenHistory 后漏掉未读标记。
  const previousTaskStatusesRef = useRef<Map<string, LocalHistoryItem["status"]> | null>(null)
  useEffect(() => {
    const previous = previousTaskStatusesRef.current
    const nextStatuses = new Map(genHistory.map((item) => [item.id, item.status]))
    previousTaskStatusesRef.current = nextStatuses
    // 首次读取历史只建立基线，不把旧任务都当成新完成任务。
    if (!previous) return

    const newlyCompletedIds = genHistory
      .filter((item) => previous.get(item.id) !== 'succeeded' && item.status === 'succeeded' && !item.unread)
      .map((item) => item.id)
    if (!newlyCompletedIds.length) return

    const newlyCompleted = new Set(newlyCompletedIds)
    setGenHistory((items) =>
      items.map((item) => newlyCompleted.has(item.id) ? { ...item, unread: true } : item),
    )
  }, [genHistory])

  useEffect(() => {
    try {
      // 持久化：绝不大批量写 dataURL（一张图几百 KB～数 MB，30 条会 OOM / DataCloneError）
      // 成片真身在 IndexedDB；localStorage 只留元数据 + 可选 1 张极小封面
      // 关键：必须保留 hasResult/resultCount，否则本机 Comfy 链刷新后任务会被当「无图」删掉
      // 进行中/排队必须优先保留在前 40，防止被旧成功条目挤出 localStorage 后「刷新全没」
      const inFlight = genHistory.filter((h) => h.status === 'running' || h.status === 'queued')
      const rest = genHistory.filter((h) => h.status !== 'running' && h.status !== 'queued')
      const orderedForPersist = [...inFlight, ...rest].slice(0, 60)
      const serializable = orderedForPersist.map((h) => {
        const stableImgs = (h.images || []).filter(
          (u) => u && !isEphemeralResultUrl(u) && !String(u).startsWith('data:'),
        )
        // 封面：优先已有短 data（缩略），否则稳定 http(s)；本机 view 链可选保留作软封面
        let coverDataUrl: string | undefined
        const rawCover = h.coverDataUrl && String(h.coverDataUrl).startsWith('data:') ? h.coverDataUrl : undefined
        if (rawCover && rawCover.length <= 120_000) coverDataUrl = rawCover
        const coverUrl =
          (h.coverUrl && !String(h.coverUrl).startsWith('data:') && !String(h.coverUrl).startsWith('blob:')
            ? h.coverUrl
            : null) ||
          stableImgs[0] ||
          null
        const resultCount = Math.max(
          countResultSignals(h),
          stableImgs.length,
          Number(h.resultCount) || 0,
        )
        const hasResult = Boolean(
          h.hasResult ||
          resultCount > 0 ||
          h.status === 'succeeded' ||
          Boolean(coverDataUrl),
        )
        const base = {
          ...h,
          images: stableImgs,
          // 不把整组成片 dataURL 写进 localStorage
          imageDataUrls: undefined,
          coverUrl,
          coverDataUrl,
          hasResult: hasResult || undefined,
          resultCount: resultCount > 0 ? resultCount : undefined,
        }
        if (!base.paramsSnapshot) return base
        const { uploadedImages, multiUploadedImages, ...rest } = base.paramsSnapshot
        return { ...base, paramsSnapshot: rest }
      })
      localStorage.setItem('workbench_history_v1', JSON.stringify(serializable))
    } catch {
      // 配额超限：再瘦到 15 条，彻底不存任何 data，但元数据必须在
      try {
        const slim = genHistory.slice(0, 15).map((h) => {
          const resultCount = Math.max(countResultSignals(h), Number(h.resultCount) || 0)
          const hasResult = Boolean(h.hasResult || resultCount > 0 || h.status === 'succeeded')
          return {
            id: h.id,
            toolKey: h.toolKey,
            images: (h.images || []).filter((u) => u && !isEphemeralResultUrl(u) && !String(u).startsWith('data:')),
            createdAt: h.createdAt,
            prompt: h.prompt,
            scalars: h.scalars,
            favorite: h.favorite,
            rating: h.rating,
            status: h.status,
            statusMessage: h.statusMessage,
            title: h.title,
            unread: h.unread ? true : undefined,
            hasResult: hasResult || undefined,
            resultCount: resultCount > 0 ? resultCount : undefined,
            aigcJobId: h.aigcJobId,
            aigcJobIds: Array.isArray(h.aigcJobIds) && h.aigcJobIds.length ? h.aigcJobIds : undefined,
            aigcModel: h.aigcModel,
            comfyPromptId: h.comfyPromptId,
            comfyBaseUrl: h.comfyBaseUrl,
            comfyExpectMin: h.comfyExpectMin,
            comfySaveNodeIds: h.comfySaveNodeIds,
            coverUrl: h.coverUrl && !String(h.coverUrl).startsWith('data:') && !String(h.coverUrl).startsWith('blob:') ? h.coverUrl : null,
            coverDataUrl:
              h.coverDataUrl && String(h.coverDataUrl).startsWith('data:') && String(h.coverDataUrl).length <= 80_000
                ? h.coverDataUrl
                : undefined,
            paramsSnapshot: h.paramsSnapshot
              ? (() => {
                  const { uploadedImages, multiUploadedImages, ...rest } = h.paramsSnapshot!
                  return rest
                })()
              : undefined,
          }
        })
        localStorage.setItem('workbench_history_v1', JSON.stringify(slim))
      } catch { /* ignore */ }
    }
    // 通知数据看板刷新（合并进持久日统计）
    try { window.dispatchEvent(new Event('gen-history-updated')) } catch { /* ignore */ }
  }, [genHistory])

  /** 点开某条任务后清未读 */
  function markHistoryRead(id: string) {
    if (!id) return
    setGenHistory((prev) => {
      let changed = false
      const out = prev.map((h) => {
        if (h.id !== id || !h.unread) return h
        changed = true
        return { ...h, unread: false }
      })
      return changed ? out : prev
    })
  }

  /**
   * 任务刚变为成功时：一律标未读（最近任务绿点 + 侧栏角标）。
   * 只有用户点最近任务 / 回填查看后才清；不因「结果区正显示」自动已读，
   * 否则单开一单时永远看不到提示。
   * 调用方可显式传 unread 覆盖。
   */
  function applyUnreadOnSuccess(
    prevItem: LocalHistoryItem,
    nextItem: LocalHistoryItem,
    patch?: Partial<LocalHistoryItem>,
  ): LocalHistoryItem {
    const wasOk = prevItem.status === 'succeeded'
    const nowOk = nextItem.status === 'succeeded'
    if (!nowOk) {
      // 失败/取消/进行中：清未读
      if (nextItem.unread) return { ...nextItem, unread: false }
      return nextItem
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, 'unread')) {
      return { ...nextItem, unread: Boolean(patch.unread) }
    }
    if (wasOk) {
      // 已是成功态的后续 patch（补图/封面）：保持原 unread
      return nextItem
    }
    // 首次成功：默认未读
    return { ...nextItem, unread: true }
  }

  // 启动 / 刷新：从 IndexedDB 回填成片链 + 轻量缩略封面
  // 禁止批量 createObjectURL(整图) 塞进侧栏——2K 解码会把最近任务拖成空白很久
  useEffect(() => {
    let cancelled = false
    const hydrateFromIdb = async () => {
      try {
        const all = await listAssets()
        if (cancelled || !all?.length) return
        const byJob = new Map<string, AssetRecord[]>()
        for (const a of all) {
          if (a.kind !== 'generated' || !a.blob || a.blob.size < 32) continue
          const jid = a.jobId || a.id
          const list = byJob.get(jid) || []
          list.push(a)
          byJob.set(jid, list)
        }
        if (!byJob.size) return

        // 最多回填 24 个任务
        const jobEntries = Array.from(byJob.entries())
          .sort((a, b) => {
            const ta = Math.max(...a[1].map((x) => x.createdAt || 0))
            const tb = Math.max(...b[1].map((x) => x.createdAt || 0))
            return tb - ta
          })
          .slice(0, 24)

        // 先并行压缩略（最多 12 个任务），侧栏立刻可画
        const thumbMap = new Map<string, string>()
        const needThumb = jobEntries.slice(0, 12)
        await Promise.all(
          needThumb.map(async ([jid, list]) => {
            if (cancelled) return
            const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
            const blob = sorted[0]?.blob
            if (!blob) return
            const t = await makeThumbDataUrl(blob, 192)
            if (t) thumbMap.set(jid, t)
          }),
        )
        if (cancelled) return

        setGenHistory((prev) => {
          let changed = false
          const next = prev.map((h) => {
            const list = byJob.get(h.id)
            if (!list?.length) {
              // IDB 没有该任务：若元数据说有结果，仍保留条目（侧栏靠 coverDataUrl）
              return h
            }
            const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
            const expectN = Math.min(
              8,
              Math.max(1, inferExpectedResultCount(h) || Number(h.resultCount) || sorted.length || 1),
            )
            const take = sorted.slice(0, expectN)
            const oldImgs = (h.images || []).filter((u) => u && !isEphemeralResultUrl(u))
            const hasLight = isLightThumbDataUrl(h.coverDataUrl)
            const durableRemote = take
              .map((a) => (a.url && !isEphemeralResultUrl(a.url) ? a.url : ''))
              .filter(Boolean)
            const onlyEphemeral =
              !oldImgs.length &&
              ((h.images || []).some((u) => isEphemeralResultUrl(u)) ||
                isEphemeralResultUrl(h.coverUrl))
            const thumb = thumbMap.get(h.id) || (hasLight ? String(h.coverDataUrl) : '')
            const needsImgs = oldImgs.length < 1 || onlyEphemeral
            const needsThumb = !hasLight && Boolean(thumb)
            const needsMeta = !h.hasResult || !(Number(h.resultCount) > 0) || h.status !== 'succeeded'
            if (!needsImgs && !needsThumb && !needsMeta) return h

            changed = true
            const nextImages = needsImgs
              ? (durableRemote.length ? durableRemote : oldImgs)
              : oldImgs
            const resultCount = Math.max(
              Number(h.resultCount) || 0,
              nextImages.length,
              take.length,
              durableRemote.length,
              1,
            )
            // 进行中/排队绝不能被 IDB 回填强行改成成功（多任务时会「一条先消失」）
            const keepInFlight = h.status === 'running' || h.status === 'queued'
            const nextStatus = keepInFlight
              ? h.status
              : (nextImages.length || durableRemote.length || thumb ? 'succeeded' as const : (h.status || 'succeeded'))
            return {
              ...h,
              // 只写远程 durable 链；点开再从 IDB 捞 blob。侧栏用 coverDataUrl 小图
              images: nextImages.length ? nextImages : h.images,
              coverUrl:
                durableRemote[0] ||
                (h.coverUrl && !isEphemeralResultUrl(h.coverUrl) ? h.coverUrl : null) ||
                null,
              coverDataUrl: thumb || h.coverDataUrl || null,
              status: nextStatus,
              statusMessage: keepInFlight ? h.statusMessage : undefined,
              hasResult: true,
              resultCount,
              paramsSnapshot: h.paramsSnapshot || take[take.length - 1]?.paramsSnapshot || h.paramsSnapshot,
              toolKey: h.toolKey || take[take.length - 1]?.toolKey || h.toolKey,
              title: h.title || take[take.length - 1]?.name || h.title,
            } as LocalHistoryItem
          })

          const known = new Set(next.map((h) => h.id))
          const extras: LocalHistoryItem[] = []
          for (const [jobId, list] of jobEntries) {
            if (known.has(jobId)) continue
            const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
            const latest = sorted[sorted.length - 1]
            const remote = sorted
              .map((a) => (a.url && !isEphemeralResultUrl(a.url) ? a.url : ''))
              .filter(Boolean)
            const thumb = thumbMap.get(jobId) || ''
            // 有 IDB blob 就恢复：哪怕暂时没有远程链/缩略，也先占位（缩略异步会再补）
            if (!thumb && !remote.length && !sorted.some((a) => a.blob && a.blob.size >= 32)) continue
            extras.push({
              id: jobId,
              toolKey: latest.toolKey,
              images: remote.slice(0, Math.min(8, sorted.length)),
              createdAt: latest.createdAt,
              prompt: latest.prompt || '',
              scalars: latest.scalars || {},
              favorite: !!latest.favorite,
              rating: latest.rating || 0,
              paramsSnapshot: latest.paramsSnapshot
                ? (() => {
                    const { uploadedImages: _u, multiUploadedImages: _m, ...rest } = latest.paramsSnapshot!
                    return rest
                  })()
                : undefined,
              status: 'succeeded',
              title: latest.name || latest.toolKey,
              coverUrl: remote[0] || null,
              coverDataUrl: thumb || null,
              hasResult: true,
              resultCount: Math.max(1, remote.length || sorted.length),
            })
            if (extras.length >= 24) break
          }
          const merged = extras.length ? [...next, ...extras].slice(0, 60) : next
          if (extras.length) changed = true
          return changed ? dedupeHistoryById(merged) : prev
        })
      } catch (e) {
        console.warn('[history] hydrate from IDB failed', e)
      }
    }
    const restoreLatestResultPanel = async () => {
      // 刷新/进入工具页时恢复同一条最新任务，参数和结果必须来自同一个 taskId。
      try {
        await new Promise((r) => setTimeout(r, 80))
        if (cancelled) return
        const toolKey = activeToolKeyRef.current
        if (!toolKey || toolKey === 'freeform-gen') return
        await restoreLatestTaskForTool(toolKey)
      } catch {
        /* ignore */
      }
    }

    void (async () => {
      await hydrateFromIdb()
      if (!cancelled) await restoreLatestResultPanel()
    })()
    return () => {
      cancelled = true
    }
    // 只在挂载时跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 刷新后：续接本机 Comfy 仍在跑/刚完成的任务（靠 comfyPromptId 或扫本机队列）
  const localResumeStartedRef = useRef(false)
  const [resumingJobIds, setResumingJobIds] = useState<string[]>([])
  const historyLoading = false
  useEffect(() => {
    if (localResumeStartedRef.current) return
    localResumeStartedRef.current = true
    let cancelled = false
    const abortById: Record<string, AbortController> = {}

    const defaultSaveIds = (toolKey?: string, scalars?: Record<string, unknown>) => {
      try {
        // 优先按工具只认自己的最终 SaveImage，避免续跑时扫到其它模块成片
        if (toolKey === 'outdoor-shoot') {
          const sceneMode = String(scalars?.outdoorSceneMode || '').toLowerCase()
          const fixed = sceneMode === 'fixed' || sceneMode === 'fixed-bg' || sceneMode === 'fixed_background'
          return listOutdoorShootLocalSaveNodeIds(fixed).map(String)
        }
        if (toolKey === 'color-swap') return listColorSwapLocalSaveNodeIds().map(String)
        if (toolKey === 'person-three-view') return listPersonThreeViewLocalSaveNodeIds().map(String)
        if (toolKey === 'flat-to-3d') return listFlatTo3dLocalSaveNodeIds().map(String)
        if (toolKey === 'product-shoot') return [...listProductShootLocalSaveNodeIds(), '134'].map(String)
        if (toolKey === 'face-upscale') return listFaceUpscaleLocalSaveNodeIds().map(String)
        if (toolKey === 'pose-transfer') return listPoseTransferLocalSaveNodeIds().map(String)
        if (toolKey === 'face-swap') return listFaceSwapLocalSaveNodeIds().map(String)
        if (toolKey === 'outfit-change') return listOutfitChangeLocalSaveNodeIds().map(String)
        return Array.from(new Set([
          ...listProductShootLocalSaveNodeIds(),
          '134',
          ...listFaceUpscaleLocalSaveNodeIds(),
          ...listPoseTransferLocalSaveNodeIds(),
          ...listFaceSwapLocalSaveNodeIds(),
          ...listOutfitChangeLocalSaveNodeIds(),
          ...listOutdoorShootLocalSaveNodeIds(),
          ...listColorSwapLocalSaveNodeIds(),
          ...listPersonThreeViewLocalSaveNodeIds(),
        ].map(String)))
      } catch {
        return [] as string[]
      }
    }

    const finishTask = async (
      taskId: string,
      toolKey: string,
      images: string[],
      meta?: Partial<LocalHistoryItem>,
    ) => {
      if (!images.length) return
      let mats = images
      try {
        mats = await materializeLocalResultUrls(images)
      } catch {
        mats = images
      }
      const rawImgs = (mats || images).filter(Boolean)
      if (!rawImgs.length) return
      // 外景/换色等单成片工具：续跑收口只留 1 张，避免中间图/多节点撑爆结果区
      const finalImgs = capResultUrlsByInputCount(
        toolKey,
        rawImgs,
        Math.max(1, Number(meta?.resultCount) || inferExpectedResultCount({ toolKey, images: rawImgs }) || 1),
      )
      if (!finalImgs.length) return
      setGenHistory((prev) =>
        prev.map((h) =>
          h.id === taskId
            ? {
                ...h,
                ...meta,
                images: finalImgs,
                coverUrl: finalImgs[0] || null,
                // 成片到位后清掉排队/参考缩略，强制侧栏用成片重做
                coverDataUrl: null,
                status: 'succeeded' as const,
                statusMessage: undefined,
                hasResult: true,
                resultCount: Math.max(finalImgs.length, 1),
                comfyPromptId: undefined,
              }
            : h,
        ),
      )
      void persistHistoryDataUrls(taskId, finalImgs, setGenHistory)
      void persistGeneratedBlobs({
        jobId: taskId,
        toolKey,
        urls: finalImgs,
        name: toolKey,
      })
      // 成片找回：始终写本单缓存；只有结果区空闲/在看本单/没有其它在跑时才灌预览
      try {
        const ui = readRunUi(toolKey)
        const cacheId = taskId
        const old = taskResultCacheRef.current[cacheId] || {
          resultUrl: null as string | null,
          resultBeforeUrl: null as string | null,
          resultOutputs: [] as ResultItem[],
          jobDisplayStatus: '',
          errorMsg: null as string | null,
          elapsedSec: 0,
        }
        taskResultCacheRef.current[cacheId] = {
          ...old,
          resultUrl: finalImgs[0] || null,
          resultOutputs: finalImgs.map((url) => ({ url, status: 'done' as const })),
          jobDisplayStatus: finalImgs.length > 1 ? `已完成（${finalImgs.length} 张）` : '已完成',
          errorMsg: null,
        }
        const allowPreview = ui.previewMode === 'active-run' && ui.resultTaskId === taskId
        if (allowPreview) {
          const otherRunning = Array.from(cloudRunningIdsRef.current[toolKey] || []).filter((id) => id !== taskId)
          const stillRunning = otherRunning.length > 0 || (ui.runningTaskId != null && ui.runningTaskId !== taskId && ui.isGenerating)
          writeRunUi(toolKey, {
            isGenerating: stillRunning ? true : false,
            runningTaskId: ui.runningTaskId === taskId
              ? (otherRunning[otherRunning.length - 1] || null)
              : ui.runningTaskId,
            previewMode: 'history',
            resultTaskId: taskId,
            resultUrl: finalImgs[0] || null,
            resultOutputs: finalImgs.map((url) => ({ url, status: 'done' as const })),
            jobDisplayStatus: finalImgs.length > 1 ? `已完成（${finalImgs.length} 张）` : '已完成',
            errorMsg: null,
          })
          if (activeToolKeyRef.current === toolKey) {
            setResultTaskId(taskId)
            setResultUrl(finalImgs[0] || null)
            setResultOutputs(finalImgs.map((url) => ({ url, status: 'done' as const })))
            setJobDisplayStatus(finalImgs.length > 1 ? `已完成（${finalImgs.length} 张）` : '已完成')
            if (!stillRunning) {
              setRunningTaskId(null)
              setIsGenerating(false)
            }
          }
        }
      } catch { /* ignore */ }
      try { window.dispatchEvent(new Event('gen-history-updated')) } catch { /* ignore */ }
    }

    const resumeOne = async (item: LocalHistoryItem) => {
      const promptId = String(item.comfyPromptId || '').trim()
      if (!promptId || cancelled) return
      const baseUrl = String(item.comfyBaseUrl || getComfyBaseUrl() || '').replace(/\/+$/, '') || getComfyBaseUrl()
      const saveNodeIds = (item.comfySaveNodeIds && item.comfySaveNodeIds.length)
        ? item.comfySaveNodeIds.map(String)
        : defaultSaveIds(item.toolKey, item.paramsSnapshot?.scalars as Record<string, unknown> | undefined)
      const expectMin = Math.max(1, Number(item.comfyExpectMin) || 1)
      const ctrl = new AbortController()
      abortById[item.id] = ctrl
      abortByTaskRef.current[item.id] = ctrl
      setResumingJobIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))
      setGenHistory((prev) =>
        prev.map((h) =>
          h.id === item.id
            ? {
                ...h,
                status: 'running' as const,
                statusMessage: '正在恢复生成进度…',
              }
            : h,
        ),
      )
      try {
        const ui = readRunUi(item.toolKey)
        const ownsPreview = !ui.resultTaskId || ui.resultTaskId === item.id
        writeRunUi(item.toolKey, {
          isGenerating: true,
          runningTaskId: ui.runningTaskId || item.id,
          ...(ownsPreview
            ? {
                resultTaskId: item.id,
                jobDisplayStatus: '正在恢复生成进度…',
                errorMsg: null,
              }
            : {}),
        })
        if (activeToolKeyRef.current === item.toolKey && ownsPreview) {
          setIsGenerating(true)
          setRunningTaskId(ui.runningTaskId || item.id)
          setResultTaskId(item.id)
          setJobDisplayStatus('正在恢复生成进度…')
        }
      } catch { /* ignore */ }

      try {
        // 刷新后优先本地库：图其实可能已经落盘，先捞到就立刻展示，不必干等轮询
        try {
          const cached = await listJobGeneratedImages(item.id)
          if (cached.length) {
            const urls: string[] = []
            for (const img of cached.slice(0, Math.max(1, expectMin))) {
              if (!img?.blob || img.blob.size < 32) continue
              try { urls.push(URL.createObjectURL(img.blob)) } catch { /* ignore */ }
            }
            const capped = capResultUrlsByInputCount(item.toolKey, urls, expectMin)
            if (capped.length) {
              // 本地库已有成片：立刻收口，不再干等本机轮询（刷新后「其实生成了但前端空白」主因）
              await finishTask(item.id, item.toolKey, capped)
              return
            }
          }
        } catch { /* ignore idb probe */ }

        // 再快查 Comfy history：任务可能在刷新前/刷新中已完成
        try {
          const early = await getHistory(promptId, baseUrl).catch(() => null)
          if (early) {
            const stillQ = await getQueue(baseUrl).catch(() => null)
            const inQ = stillQ
              ? [...(stillQ.queue_running || []), ...(stillQ.queue_pending || [])].some((job) => {
                  if (Array.isArray(job)) return String(job[1] || '') === promptId || String(job[0] || '') === promptId
                  if (job && typeof job === 'object') {
                    const o = job as Record<string, unknown>
                    return String(o.prompt_id || o.promptId || o.id || '') === promptId
                  }
                  return false
                })
              : true
            const statusStr = String(early.status?.status_str || '').toLowerCase()
            const completedFlag =
              early.status?.completed === true ||
              statusStr === 'success' ||
              statusStr === 'completed' ||
              (!inQ && Boolean(early.outputs || early.images))
            // 用 poll 的首轮快速收口（内部会抽 SaveImage）；已完成则几乎立刻返回
            if (completedFlag || !inQ) {
              const resEarly = await pollForResult(promptId, {
                intervalMs: 400,
                deadlineMs: 45 * 1000,
                signal: ctrl.signal,
                baseUrl,
                saveNodeIds,
                expectMinImages: expectMin,
                maxImages: (item.toolKey === 'outdoor-shoot' || item.toolKey === 'color-swap' || item.toolKey === 'person-three-view' || item.toolKey === 'flat-to-3d') ? 1 : 0,
              })
              const earlyImgs = capResultUrlsByInputCount(
                item.toolKey,
                resEarly.images || [],
                Math.max(1, Number(item.comfyExpectMin) || inferExpectedResultCount(item) || 1),
              )
              if (earlyImgs.length) {
                await finishTask(item.id, item.toolKey, earlyImgs)
                return
              }
            }
          }
        } catch {
          /* 快查失败再走完整 poll */
        }

        const res = await pollForResult(promptId, {
          intervalMs: 1500,
          deadlineMs: 25 * 60 * 1000,
          signal: ctrl.signal,
          baseUrl,
          saveNodeIds,
          expectMinImages: expectMin,
          maxImages: (item.toolKey === 'outdoor-shoot' || item.toolKey === 'color-swap' || item.toolKey === 'person-three-view' || item.toolKey === 'flat-to-3d') ? 1 : 0,
          onStatus: (t) => {
            const msg = t || '生成中…'
            setGenHistory((prev) =>
              prev.map((h) =>
                h.id === item.id
                  ? { ...h, status: 'running' as const, statusMessage: msg }
                  : h,
              ),
            )
            try {
              const ui = readRunUi(item.toolKey)
              if (!ui.resultTaskId || ui.resultTaskId === item.id) {
                writeRunUi(item.toolKey, {
                  isGenerating: true,
                  runningTaskId: ui.runningTaskId || item.id,
                  jobDisplayStatus: msg,
                })
                if (activeToolKeyRef.current === item.toolKey) setJobDisplayStatus(msg)
              }
            } catch { /* ignore */ }
          },
          onImages: (partial) => {
            if (!partial?.length) return
            const capped = capResultUrlsByInputCount(
              item.toolKey,
              partial,
              Math.max(1, Number(item.comfyExpectMin) || inferExpectedResultCount(item) || 1),
            )
            if (!capped.length) return
            setGenHistory((prev) =>
              prev.map((h) =>
                h.id === item.id
                  ? {
                      ...h,
                      images: capped,
                      coverUrl: capped[0] || h.coverUrl || null,
                      status: 'running' as const,
                      hasResult: true,
                      resultCount: Math.max(capped.length, 1),
                    }
                  : h,
              ),
            )
            try {
              const ui = readRunUi(item.toolKey)
              if (!ui.resultTaskId || ui.resultTaskId === item.id) {
                writeRunUi(item.toolKey, {
                  resultTaskId: item.id,
                  resultUrl: capped[0] || null,
                  resultOutputs: capped.map((url) => ({ url, status: 'done' as const })),
                })
                if (activeToolKeyRef.current === item.toolKey) {
                  setResultUrl(capped[0] || null)
                  setResultOutputs(capped.map((url) => ({ url, status: 'done' as const })))
                }
              }
            } catch { /* ignore */ }
          },
        })
        const imgs = capResultUrlsByInputCount(
          item.toolKey,
          res.images || [],
          Math.max(1, Number(item.comfyExpectMin) || inferExpectedResultCount(item) || 1),
        )
        if (imgs.length) {
          await finishTask(item.id, item.toolKey, imgs)
        } else {
          throw new Error('生成完成但没有图片')
        }
      } catch (e) {
        if (cancelled) return
        const isAbort = e instanceof DOMException && e.name === 'AbortError'
        const rawMsg = e instanceof Error ? e.message : '续接失败'
        const msg = /没有产出图片|没有图片|未返回成片/i.test(rawMsg)
          ? '任务已完成，但暂未取回成片，请稍后重新打开；仍无结果时请重新生成'
          : '恢复生成进度失败，请确认本机服务已连接后重试'
        if (isAbort) return
        setGenHistory((prev) =>
          prev.map((h) => {
            if (h.id !== item.id) return h
            // 已有部分成片：标成功；否则失败，保留条目
            const n = Math.max(
              (h.images || []).filter(Boolean).length,
              Number(h.resultCount) || 0,
              h.hasResult ? 1 : 0,
            )
            if (n > 0) {
              return {
                ...h,
                status: 'succeeded' as const,
                statusMessage: undefined,
                hasResult: true,
                resultCount: n,
                comfyPromptId: undefined,
              }
            }
            return {
              ...h,
              status: 'failed' as const,
              statusMessage: msg || '恢复生成失败',
              comfyPromptId: undefined,
            }
          }),
        )
        try {
          const ui = readRunUi(item.toolKey)
          if (!ui.resultTaskId || ui.resultTaskId === item.id) {
            writeRunUi(item.toolKey, {
              isGenerating: false,
              runningTaskId: ui.runningTaskId === item.id ? null : ui.runningTaskId,
              jobDisplayStatus: msg,
              errorMsg: msg,
            })
            if (activeToolKeyRef.current === item.toolKey) {
              setIsGenerating(false)
              setJobDisplayStatus(msg)
            }
          }
        } catch { /* ignore */ }
      } finally {
        delete abortById[item.id]
        if (abortByTaskRef.current[item.id] === ctrl) {
          delete abortByTaskRef.current[item.id]
        }
        setResumingJobIds((prev) => prev.filter((x) => x !== item.id))
      }
    }

    const boot = async () => {
      // 等一帧，让 genHistory 初始 state 就绪
      await new Promise((r) => setTimeout(r, 50))
      if (cancelled) return
      const base = getComfyBaseUrl()
      const online = await pingComfy(base).catch(() => false)
      // 从当前 history 快照读（闭包外用 setState functional 取）
      let snapshot: LocalHistoryItem[] = []
      setGenHistory((prev) => {
        snapshot = prev.slice()
        return prev
      })
      await new Promise((r) => setTimeout(r, 0))

      const withPid = snapshot.filter(
        (h) =>
          String(h.comfyPromptId || '').trim() &&
          (h.status === 'running' || h.status === 'queued' ||
            // 启动清理可能暂标 cancelled，但仍带 promptId 且无成片
            (h.status === 'cancelled' && !h.hasResult && !(h.images || []).length)),
      )

      // 额外：扫本机队列，把还在跑但 history 丢了 promptId 的任务贴回去
      if (online) {
        try {
          const q = await getQueue(base)
          const runningJobs = [...(q.queue_running || []), ...(q.queue_pending || [])]
          const livePids = new Set<string>()
          for (const job of runningJobs) {
            if (Array.isArray(job) && job[1]) livePids.add(String(job[1]))
            else if (job && typeof job === 'object') {
              const o = job as Record<string, unknown>
              const id = String(o.prompt_id || o.promptId || o.id || '')
              if (id) livePids.add(id)
            }
          }
          // 若 history 里有 running/cancelled 无 pid，但本机只有 1 个 live pid，则绑定
          const localTools = new Set([
            'outfit-change',
            'face-swap',
            'face-upscale',
            'product-shoot',
            'pose-transfer',
            'outdoor-shoot',
            'color-swap',
            'person-three-view',
            'flat-to-3d',
            'flat-to-3d',
          ])
          const orphans = snapshot.filter(
            (h) =>
              !String(h.comfyPromptId || '').trim() &&
              (h.status === 'running' ||
                h.status === 'cancelled' ||
                (h.status === 'failed' && /刷新|中断|history|断开/i.test(String(h.statusMessage || '')))),
          )
          if (livePids.size === 1 && orphans.length >= 1) {
            const onlyPid = Array.from(livePids)[0]
            // 绑最近一条本地工具任务
            const target =
              orphans
                .filter((h) => localTools.has(h.toolKey))
                .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] ||
              orphans.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0]
            if (target) {
              bindComfyPromptToHistory(setGenHistory, {
                taskId: target.id,
                promptId: onlyPid,
                baseUrl: base,
                expectMin: 1,
                saveNodeIds: defaultSaveIds(target.toolKey, target.paramsSnapshot?.scalars as Record<string, unknown> | undefined),
                statusMessage: '已找回进行中的任务，继续生成…',
              })
              withPid.push({
                ...target,
                comfyPromptId: onlyPid,
                comfyBaseUrl: base,
                status: 'running',
                comfySaveNodeIds: defaultSaveIds(target.toolKey, target.paramsSnapshot?.scalars as Record<string, unknown> | undefined),
              })
            }
          }

          // 队列已空：任务可能在刷新瞬间刚完成，但前端丢了 promptId → 用近期 SaveImage history 秒回填
          if (livePids.size === 0 && orphans.length >= 1) {
            const target =
              orphans
                .filter((h) => localTools.has(h.toolKey))
                .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] ||
              orphans.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0]
            if (target) {
              const saveIds = defaultSaveIds(target.toolKey, target.paramsSnapshot?.scalars as Record<string, unknown> | undefined)
              const notBefore = Math.max(0, Number(target.createdAt || 0) - 15_000)
              const recent = await findRecentHistoryWithSaves(saveIds, base, {
                withinMs: 45 * 60 * 1000,
                notBeforeMs: notBefore || Date.now() - 45 * 60 * 1000,
              }).catch(() => null)
              if (recent?.outputs) {
                const urls: string[] = []
                for (const nid of saveIds) {
                  const nodeOut = (recent.outputs as any)?.[nid]
                  const imgs = nodeOut?.images
                  if (!Array.isArray(imgs)) continue
                  for (const img of imgs) {
                    const filename = String(img?.filename || '').trim()
                    if (!filename) continue
                    urls.push(
                      viewImageUrl(
                        filename,
                        String(img?.subfolder || ''),
                        String(img?.type || 'output'),
                        base,
                      ),
                    )
                  }
                }
                const capped = capResultUrlsByInputCount(
                  target.toolKey,
                  urls,
                  Math.max(1, Number(target.comfyExpectMin) || inferExpectedResultCount(target) || 1),
                )
                if (capped.length) {
                  await finishTask(target.id, target.toolKey, capped)
                }
              }
            }
          }
        } catch {
          /* ignore queue probe */
        }
      }

      // 去重
      const seen = new Set<string>()
      const todo: LocalHistoryItem[] = []
      for (const h of withPid) {
        const pid = String(h.comfyPromptId || '').trim()
        if (!pid || seen.has(h.id)) continue
        seen.add(h.id)
        todo.push(h)
      }

      // —— 刷新后立刻从本地库捞回「已完成但图片链失效」的成片（先于长轮询）——
      // localStorage 只存元数据，真图在 IndexedDB；不先捞会被还在跑的任务挡住
      const recoverMissingImages = async () => {
        if (cancelled) return
        let idbSnap: LocalHistoryItem[] = []
        setGenHistory((prev) => {
          idbSnap = prev.slice()
          return prev
        })
        await new Promise((r) => setTimeout(r, 0))
        const needHydrate = idbSnap
          .filter((h) => {
            if (!h?.id) return false
            if (String(h.toolKey || '') === 'freeform-gen') return false
            const liveImgs = (h.images || []).filter(
              (u) =>
                typeof u === 'string' &&
                u.length > 8 &&
                (u.startsWith('data:') ||
                  /^https?:\/\//i.test(u) ||
                  (u.startsWith('blob:') && !isEphemeralResultUrl(u))),
            )
            if (liveImgs.length > 0) return false
            if (h.hasResult || h.status === 'succeeded') return true
            if (String(h.comfyPromptId || '').trim() && (h.status === 'running' || h.status === 'failed' || h.status === 'cancelled')) {
              return true
            }
            return Number(h.resultCount || 0) > 0
          })
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
          .slice(0, 24)

        // 并行快捞，最多 6 路，优先把右侧结果区灌回来
        const pool = 6
        let idx = 0
        const worker = async () => {
          while (!cancelled) {
            const i = idx++
            if (i >= needHydrate.length) return
            const item = needHydrate[i]
            try {
              const outs = await listJobGeneratedImages(item.id)
              if (outs.length) {
                const take = outs.slice(0, Math.min(8, Math.max(1, Number(item.resultCount) || outs.length || 1)))
                const localUrls: string[] = []
                for (const img of take) {
                  if (!img?.blob || img.blob.size < 32) continue
                  try {
                    localUrls.push(URL.createObjectURL(img.blob))
                  } catch { /* ignore */ }
                }
                if (!localUrls.length) continue
                const capped = capResultUrlsByInputCount(
                  item.toolKey,
                  localUrls,
                  Math.max(1, Number(item.resultCount) || inferExpectedResultCount(item) || 1),
                )
                if (!capped.length) continue
                await finishTask(item.id, item.toolKey, capped, {
                  status: 'succeeded',
                  hasResult: true,
                  resultCount: capped.length,
                })
                continue
              }
              // 本地库没有：若仍有 promptId，快速走 resumeOne（内部会先查 history）
              const pid = String(item.comfyPromptId || '').trim()
              if (!pid || !online) continue
              if (seen.has(item.id)) continue // 已在 todo 长轮询列表
              const baseUrl = String(item.comfyBaseUrl || base || '').replace(/\/+$/, '') || base
              const saveIds = (item.comfySaveNodeIds && item.comfySaveNodeIds.length)
                ? item.comfySaveNodeIds.map(String)
                : defaultSaveIds(item.toolKey, item.paramsSnapshot?.scalars as Record<string, unknown> | undefined)
              seen.add(item.id)
              await resumeOne({
                ...item,
                status: 'running',
                comfyPromptId: pid,
                comfyBaseUrl: baseUrl,
                comfySaveNodeIds: saveIds,
              })
            } catch {
              /* 单条失败不阻断 */
            }
          }
        }
        await Promise.all(Array.from({ length: Math.min(pool, Math.max(1, needHydrate.length)) }, () => worker()))
      }

      // 先并行捞已完成成片，再续还在跑的任务（最多 2 路，避免打爆本机）
      await recoverMissingImages()
      // recover 后可能已有成片：只续「仍无成片」的
      let stillTodo: LocalHistoryItem[] = []
      if (!cancelled && todo.length) {
        let snap2: LocalHistoryItem[] = []
        setGenHistory((prev) => {
          snap2 = prev.slice()
          return prev
        })
        await new Promise((r) => setTimeout(r, 0))
        const byId = new Map(snap2.map((h) => [h.id, h]))
        stillTodo = todo.filter((item) => {
          const cur = byId.get(item.id) || item
          const live = (cur.images || []).filter((u) => typeof u === 'string' && u.length > 8)
          if (cur.status === 'succeeded' && (live.length > 0 || cur.hasResult)) return false
          return true
        })
      }
      if (!cancelled && stillTodo.length) {
        let tIdx = 0
        const tPool = Math.min(2, stillTodo.length)
        const tWorker = async () => {
          while (!cancelled) {
            const i = tIdx++
            if (i >= stillTodo.length) return
            await resumeOne(stillTodo[i])
          }
        }
        await Promise.all(Array.from({ length: tPool }, () => tWorker()))
      }
      // 再扫一轮：resume 过程中可能新落盘到 IDB
      await recoverMissingImages()

      // —— 云端 RH：按历史里的 aigcJobId(s) 续查，后台已在跑时刷新不该全标失败 ——
      if (cancelled) return
      let cloudSnap: LocalHistoryItem[] = []
      setGenHistory((prev) => {
        cloudSnap = prev.slice()
        return prev
      })
      await new Promise((r) => setTimeout(r, 0))
      const cloudTodo = cloudSnap.filter((h) => {
        if (String(h.toolKey || '') === 'freeform-gen') return false // 一句话改图自有 resume
        if (String(h.comfyPromptId || '').trim()) return false
        const ids = Array.from(new Set([
          String(h.aigcJobId || '').trim(),
          ...((Array.isArray(h.aigcJobIds) ? h.aigcJobIds : []).map((x) => String(x || '').trim())),
        ].filter(Boolean)))
        if (!ids.length) return false
        const hasImgs = Boolean(
          (h.images || []).some((u) => typeof u === 'string' && u.length > 8) ||
          (h.imageDataUrls || []).some((u) => typeof u === 'string' && u.length > 8) ||
          h.hasResult ||
          (Number(h.resultCount) || 0) > 0,
        )
        if (h.status === 'running' || h.status === 'queued') return true
        if (
          (h.status === 'failed' || h.status === 'cancelled') &&
          /刷新|中断|断开|接回|排队已取消/.test(String(h.statusMessage || ''))
        ) return true
        if (!hasImgs && !h.status) return true
        return false
      })
      // VibeX 在线版可依赖隐式登录态；本地续查必须继续转发用户保存的国内站 RH 币 Key。
      const rhKey = getActiveKey(loadRhConfig())
      const rhBase = 'https://www.runninghub.cn'

      const resumeCloudOne = async (item: LocalHistoryItem) => {
        if (cancelled) return
        const ids = Array.from(new Set([
          String(item.aigcJobId || '').trim(),
          ...((Array.isArray(item.aigcJobIds) ? item.aigcJobIds : []).map((x) => String(x || '').trim())),
        ].filter(Boolean)))
        if (!ids.length) return
        const ctrl = new AbortController()
        abortById[item.id] = ctrl
        abortByTaskRef.current[item.id] = ctrl
        setResumingJobIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === item.id
              ? { ...h, status: 'running' as const, statusMessage: '正在恢复生成进度…' }
              : h,
          ),
        )
        try {
          const ui = readRunUi(item.toolKey)
          const ownsPreview = !ui.resultTaskId || ui.resultTaskId === item.id
          writeRunUi(item.toolKey, {
            isGenerating: true,
            runningTaskId: ui.runningTaskId || item.id,
            ...(ownsPreview
              ? {
                  resultTaskId: item.id,
                  jobDisplayStatus: '正在恢复生成进度…',
                  errorMsg: null,
                }
              : {}),
          })
          if (activeToolKeyRef.current === item.toolKey && ownsPreview) {
            setIsGenerating(true)
            setRunningTaskId(ui.runningTaskId || item.id)
            setJobDisplayStatus('正在恢复生成进度…')
            setErrorMsg(null)
          }
        } catch { /* ignore */ }

        const collected: string[] = []
        const failedMsgs: string[] = []
        try {
          for (let i = 0; i < ids.length; i++) {
            if (cancelled || ctrl.signal.aborted) return
            const rhId = ids[i]
            const label =
              ids.length > 1
                ? `恢复进度 ${i + 1}/${ids.length}…`
                : '正在恢复生成进度…'
            setGenHistory((prev) =>
              prev.map((h) =>
                h.id === item.id
                  ? { ...h, status: 'running' as const, statusMessage: label }
                  : h,
              ),
            )
            try {
              const ui = readRunUi(item.toolKey)
              if (!ui.resultTaskId || ui.resultTaskId === item.id) {
                writeRunUi(item.toolKey, {
                  isGenerating: true,
                  runningTaskId: ui.runningTaskId || item.id,
                  jobDisplayStatus: label,
                })
                if (activeToolKeyRef.current === item.toolKey) setJobDisplayStatus(label)
              }
            } catch { /* ignore */ }
            try {
              const res = await pollWorkflow(rhBase, rhKey, rhId, {
                intervalMs: 3000,
                deadlineMs: 25 * 60 * 1000,
                signal: ctrl.signal,
                onStatus: (s) => {
                  if (s === 'success' || s === 'failed') return
                  const msg =
                    ids.length > 1
                      ? `云端 ${i + 1}/${ids.length} · ${s}`
                      : `云端生成中 · ${s}`
                  setGenHistory((prev) =>
                    prev.map((h) =>
                      h.id === item.id
                        ? { ...h, status: 'running' as const, statusMessage: msg }
                        : h,
                    ),
                  )
                  try {
                    const ui = readRunUi(item.toolKey)
                    if (!ui.resultTaskId || ui.resultTaskId === item.id) {
                      writeRunUi(item.toolKey, {
                        isGenerating: true,
                        runningTaskId: ui.runningTaskId || item.id,
                        jobDisplayStatus: msg,
                      })
                      if (activeToolKeyRef.current === item.toolKey) setJobDisplayStatus(msg)
                    }
                  } catch { /* ignore */ }
                },
              })
              const urls = Array.from(new Set((res.images || []).filter(Boolean)))
              const picked = pickPrimaryResultUrl(item.toolKey, urls) || urls[0]
              if (picked) collected.push(picked)
              else failedMsgs.push(`任务 ${i + 1} 完成但没有成片`)
            } catch (e) {
              if (ctrl.signal.aborted) return
              const msg = e instanceof Error ? e.message : '续接失败'
              if (!(e instanceof DOMException && e.name === 'AbortError')) {
                failedMsgs.push(friendlyBatchError(msg, item.toolKey))
              }
            }
          }

          if (cancelled || ctrl.signal.aborted) return
          const finalImgs = capResultUrlsByInputCount(
            item.toolKey,
            Array.from(new Set(collected)),
            Math.max(1, Number(item.resultCount) || ids.length || 1),
          )
          if (finalImgs.length) {
            await finishTask(item.id, item.toolKey, finalImgs, {
              aigcJobId: ids[0],
              aigcJobIds: ids,
            })
            if (failedMsgs.length) {
              // 部分成功：不整单失败，结果区已有图
              try {
                writeRunUi(item.toolKey, {
                  isGenerating: false,
                  errorMsg: `已恢复 ${finalImgs.length} 张；另有 ${failedMsgs.length} 张未取回`,
                })
              } catch { /* ignore */ }
            }
          } else {
            const tip = failedMsgs[0] || '暂时无法恢复该任务，请稍后重新打开'
            setGenHistory((prev) =>
              prev.map((h) =>
                h.id !== item.id
                  ? h
                  : {
                      ...h,
                      status: 'failed' as const,
                      statusMessage: tip,
                    },
              ),
            )
            try {
              const ui = readRunUi(item.toolKey)
              if (!ui.resultTaskId || ui.resultTaskId === item.id) {
                writeRunUi(item.toolKey, {
                  isGenerating: false,
                  runningTaskId: ui.runningTaskId === item.id ? null : ui.runningTaskId,
                  jobDisplayStatus: tip,
                  errorMsg: tip,
                })
                if (activeToolKeyRef.current === item.toolKey) {
                  setIsGenerating(false)
                  setJobDisplayStatus(tip)
                  setErrorMsg(tip)
                }
              }
            } catch { /* ignore */ }
          }
        } finally {
          delete abortById[item.id]
          if (abortByTaskRef.current[item.id] === ctrl) {
            delete abortByTaskRef.current[item.id]
          }
          setResumingJobIds((prev) => prev.filter((x) => x !== item.id))
        }
      }

      // 云端可并行接回（RH 侧本来就在跑），最多 3 路，避免自己打爆 query
      const cloudPool = 3
      let cloudIdx = 0
      const cloudWorker = async () => {
        while (!cancelled) {
          const i = cloudIdx++
          if (i >= cloudTodo.length) return
          await resumeCloudOne(cloudTodo[i])
        }
      }
      await Promise.all(Array.from({ length: Math.min(cloudPool, Math.max(1, cloudTodo.length)) }, () => cloudWorker()))
    }
    void boot()
    return () => {
      cancelled = true
      Object.values(abortById).forEach((c) => {
        try { c.abort() } catch { /* ignore */ }
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 兼容：historyLoading 为前端契约字段

  const prompt = useMemo(() => {
    const poseList = multiSlots.poseImages?.filter((i) => i.serverUrl) ?? []
    return tool.buildPrompt({ ...scalars, poseList })
  }, [tool, scalars, multiSlots])

  // 运行提示严格跟顶栏选择走；未接入的路径点生成时弹窗拦截，绝不静默改道
  const outdoorSceneModeUi = String(scalars.outdoorSceneMode || 'free').toLowerCase()
  const outdoorFixedUi =
    outdoorSceneModeUi === 'fixed' ||
    outdoorSceneModeUi === 'fixed-bg' ||
    outdoorSceneModeUi === 'fixed_background'
  const effectiveRuntimeMode: RuntimeMode =
    runtimeMode === 'local'
      ? 'local'
      : runtimeMode === 'cloud'
        ? 'cloud'
        : (tool.backend === 'comfyui-local' ? 'local' : 'cloud')
  const outdoorPersonModeUi = String(scalars.personMode || 'single').toLowerCase() === 'multi' ? 'multi' : 'single'
  const priceText: string | null =
    tool.toolKey === 'outdoor-shoot' && outdoorFixedUi && outdoorPersonModeUi === 'multi' && effectiveRuntimeMode === 'cloud'
      ? '固定背景多人 · 云端生成'
      : tool.toolKey === 'outdoor-shoot' && outdoorFixedUi && effectiveRuntimeMode === 'cloud'
        ? '固定背景 · 云端生成'
        : tool.toolKey === 'outdoor-shoot' && outdoorFixedUi && effectiveRuntimeMode === 'local'
          ? '固定背景 · 本机生成'
          : tool.toolKey === 'color-swap' && effectiveRuntimeMode === 'cloud'
            ? '一键换色 · 云端生成'
            : tool.toolKey === 'person-three-view' && effectiveRuntimeMode === 'cloud'
              ? '人物三视图 · 云端生成'
              : effectiveRuntimeMode === 'local'
                ? '本机生成（不扣费）'
                : '云端生成'

  type PathBlockAlert = { title: string; description: string }
  const [pathBlockAlert, setPathBlockAlert] = useState<PathBlockAlert | null>(null)

  /** 顶栏选了哪条路就检查哪条；未落地则返回拦截文案，禁止静默改道 */
  function getUnsupportedPathAlert(
    toolKey: string,
    mode: RuntimeMode,
    scalarMap: Record<string, string | boolean>,
  ): PathBlockAlert | null {
    const scene = String(scalarMap.outdoorSceneMode || 'free').toLowerCase()
    const isFixed =
      scene === 'fixed' || scene === 'fixed-bg' || scene === 'fixed_background'
    if (mode === 'cloud') {
      // 其它工具：若云端能力未配置，友好拦截（不暴露内部配置细节）
      const t = getTool(toolKey)
      if (t?.rhConfig?.rhWorkflows) {
        let variant = String(scalarMap.bgMode || scalarMap.modelVariant || '1')
        if (toolKey === 'face-upscale') {
          const m = String(scalarMap.mode || 'upscale-only')
          // 云端脸部修复只使用通用版；旧任务里的 personKey 不参与云端选型。
          variant = m === 'upscale-only' ? 'upscale-only' : 'face-generic'
        }
        if (toolKey === 'outfit-change') {
          const om = String(scalarMap.outfitMode || 'single')
          const part = String(scalarMap.singlePart || 'top')
          variant = om === 'multi' ? 'multi' : (part === 'bottom' ? 'bottom' : 'top')
        }
        if (toolKey === 'outdoor-shoot') {
          const pm = String(scalarMap.personMode || 'single').toLowerCase() === 'multi' ? 'multi' : 'single'
          if (isFixed) variant = pm === 'multi' ? 'fixed-multi' : 'fixed-single'
          else variant = pm === 'multi' ? 'multi' : 'single'
        }
        let wf = t.rhConfig.rhWorkflows[variant]
        if (!wf && variant === 'multi') wf = t.rhConfig.rhWorkflows['normal']
        if (!wf || !String(wf.workflowId || '').trim()) {
          if (toolKey === 'outdoor-shoot' && isFixed) {
            return {
              title:
                variant === 'fixed-multi'
                  ? '固定背景多人暂未接入'
                  : '固定背景暂不支持当前云端方式',
                description:
                  variant === 'fixed-multi'
                  ? '请上传 2～3 张替换人物后生成。'
                  : '请把顶部切换到「本地」后再生成；若要用云端，也可先改选「自由外景」。',
            }
          }
          return {
            title: `「${t.name}」暂不支持云端`,
            description: '请把顶部切换到「本地」后再生成。相关能力上线后会自动开放。',
          }
        }
      }
    }
    if (mode === 'local') {
      const t = getTool(toolKey)
      if (t && !t.buildComfyWorkflow) {
        return {
          title: `「${t.name}」暂不支持本机生成`,
          description: '请把顶部切换到「云端」后再生成。',
        }
      }
    }
    return null
  }

  function applyParamsSnapshot(snap0: ParamsSnapshot, targetTool: AigcToolConfig) {
    // 兼容：先把老字段迁移到新字段
    const snap: ParamsSnapshot = { ...snap0 }
    if (targetTool.toolKey === 'pose-transfer') {
      // 1) 姿势图：合并所有可能来源到 multiUploadedImages.poseImages
      const arr: SnapshotImage[] = []
      const nameArr: string[] = []
      if (Array.isArray(snap.multiUploadedImages?.poseImages)) arr.push(...snap.multiUploadedImages!.poseImages!)
      // 老字段单图 blob
      if (snap.uploadedImages?.poseImage) arr.push(snap.uploadedImages.poseImage)
      // 老版本 multi:true 时 key 可能是 poseImage 而不是 poseImages
      const oldMulti = (snap as any).multiUploadedImages?.poseImage as SnapshotImage[] | undefined
      if (Array.isArray(oldMulti)) arr.push(...oldMulti)
      // 文件名
      if (Array.isArray(snap.multiUploadedFilenames?.poseImages)) nameArr.push(...snap.multiUploadedFilenames!.poseImages!)
      if (snap.uploadedFilenames?.poseImage) nameArr.push(snap.uploadedFilenames.poseImage)
      const oldMultiNames = (snap as any).multiUploadedFilenames?.poseImage as string[] | undefined
      if (Array.isArray(oldMultiNames)) nameArr.push(...oldMultiNames)
      if (arr.length) snap.multiUploadedImages = { ...(snap.multiUploadedImages || {}), poseImages: arr }
      if (nameArr.length) snap.multiUploadedFilenames = { ...(snap.multiUploadedFilenames || {}), poseImages: nameArr }
      // 2) 人物图：保底把 blob 从 uploadedImages 透传
      // (personImage 字段名没变，不需迁移，blob 在就在)
      console.log('[restore] pose-transfer snap', {
        hasPerson: !!snap.uploadedImages?.personImage,
        poseCount: arr.length,
        poseNames: nameArr.length,
        keys: Object.keys(snap.uploadedImages || {}),
      })
    }
    const baseScalars = makeScalarsFor(targetTool)
    const nextScalars = { ...baseScalars, ...(snap.scalars || {}) }
    setScalars(nextScalars)
    scalarsLiveRef.current = nextScalars
    const baseUrl = getComfyBaseUrl()

    const nextSlots = makeSlotsFor(targetTool)
    const singleKeys = new Set([
      ...Object.keys(snap.uploadedFilenames || {}),
      ...Object.keys(snap.uploadedImages || {}),
    ])
    for (const key of singleKeys) {
      if (!nextSlots[key]) continue
      const img = snap.uploadedImages?.[key]
      const filename = img?.filename || snap.uploadedFilenames?.[key] || ''
      if (!filename && !img) continue

      if (img?.blob && img.blob.size >= 32) {
        const safeName = filename || img.filename || 'image.png'
        const file = blobToFile(img.blob, safeName)
        const previewBlob = new Blob([img.blob], {
          type: img.mime || img.blob.type || guessMime(safeName),
        })
        nextSlots[key] = {
          previewUrl: URL.createObjectURL(previewBlob),
          fileName: safeName,
          status: 'done',
          file,
        }
      } else if (filename && !/^https?:\/\//i.test(filename) && !filename.startsWith('blob:')) {
        nextSlots[key] = {
          previewUrl: viewImageUrlFromRef(filename, 'input', baseUrl) || null,
          fileName: filename,
          status: 'done',
          file: null,
        }
      }
    }

    const nextMulti = makeMultiSlotsFor(targetTool)
    // 当前表单、任务缓存和传送草稿可能共享同一 previewUrl。
    // 参数恢复时不能在这里注销，否则其它快照会恢复出已经失效的裂图地址。
    setSlots(nextSlots)
    const multiKeys = new Set([
      ...Object.keys(snap.multiUploadedFilenames || {}),
      ...Object.keys(snap.multiUploadedImages || {}),
    ])
    for (const key of multiKeys) {
      const imgs = (snap.multiUploadedImages?.[key] || []).filter(
        (img) => img?.blob && img.blob.size >= 32,
      )
      if (imgs.length) {
        nextMulti[key] = imgs.map((img, i) => {
          const filename = img.filename || `${key}-${i + 1}.png`
          // 拷贝一份独立 ArrayBuffer，避免 IDB Blob 在部分浏览器里变成空图
          const file = blobToFile(img.blob, filename)
          const previewBlob = new Blob([img.blob], {
            type: img.mime || img.blob.type || guessMime(filename),
          })
          return {
            id: `restore-${key}-${i}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            previewUrl: URL.createObjectURL(previewBlob),
            // RH 云端文件名不是本地 Comfy 路径，不要写进 serverUrl 以免误用
            serverUrl: undefined,
            file,
            status: 'done' as const,
          }
        })
        continue
      }
      // 没有可用 blob 时：本地 Comfy 文件名才尝试 view URL；否则宁缺毋烂（避免裂图灰块）
      const files = (snap.multiUploadedFilenames?.[key] || []).filter(Boolean)
      const isLocalComfyName = (name: string) =>
        !!name && !/^https?:\/\//i.test(name) && !name.startsWith('blob:') && !name.startsWith('data:')
      nextMulti[key] = files
        .filter((filename) => isLocalComfyName(filename))
        .map((filename, i) => {
          const view = viewImageUrlFromRef(filename, 'input', baseUrl)
          if (!view) return null
          return {
            id: `restore-${key}-${i}-${filename}`,
            previewUrl: view,
            serverUrl: filename,
            status: 'done' as const,
          }
        })
        .filter(Boolean) as SlotItem[]
    }
    setMultiSlots(nextMulti)
    slotsLiveRef.current = nextSlots
    multiLiveRef.current = nextMulti
    const previousBank = toolFormBankRef.current[targetTool.toolKey]
    toolFormBankRef.current[targetTool.toolKey] = {
      slots: nextSlots,
      multiSlots: nextMulti,
      scalars: nextScalars,
      resultUrl: previousBank?.resultUrl ?? null,
      resultOutputs: previousBank?.resultOutputs || [],
    }
    // 只回填表单，绝不碰 isGenerating / runningTaskId / 结果区。
    // 点「生成中」任务时若在这里清 running，右侧会误显示成完成态、左侧参数也会乱。

    // 后台把本地 blob 重新上传到当前 ComfyUI，保证 fileName/serverUrl 可用
    void reuploadRestoredImages(nextSlots, nextMulti, baseUrl)
  }

  async function reuploadRestoredImages(
    slotMap: Record<string, SlotState>,
    multiMap: Record<string, SlotItem[]>,
    baseUrl: string,
  ) {
    // 单图
    for (const [key, s] of Object.entries(slotMap)) {
      if (!s?.file) continue
      try {
        const r = await uploadImageToComfy(s.file, baseUrl)
        setSlots((prev) => {
          const cur = prev[key]
          if (!cur) return prev
          return {
            ...prev,
            [key]: { ...cur, fileName: r.filename, status: 'done' },
          }
        })
      } catch {
        // 预览已回填；生成前还有兜底补传
      }
    }
    // 多图
    for (const [key, list] of Object.entries(multiMap)) {
      for (const item of list || []) {
        if (!item.file) continue
        try {
          const r = await uploadImageToComfy(item.file, baseUrl)
          setMultiSlots((prev) => ({
            ...prev,
            [key]: (prev[key] || []).map((x) =>
              x.id === item.id ? { ...x, serverUrl: r.filename, status: 'done' } : x,
            ),
          }))
        } catch {
          // 同上
        }
      }
    }
  }

  // 切换工具时保存各自的表单（slots/multiSlots/scalars），互不干扰。
  // 普通切换进入空白表单；只有点击最近任务时才通过 pendingRestoreRef 恢复快照。
  // 注意：切到资产库/历史/API 设置这类非工具页，再切回都不算「切工具」，
  // 不应清掉表单、结果或正在生成的任务。
  const lastToolKeyRef = useRef<string>(NON_TOOL_KEYS.has(activeToolKey) ? DEFAULT_TOOL_KEY : activeToolKey)
  const restoreRequestRef = useRef(0)
  const variantRestoreTimerRef = useRef<number | null>(null)
  const transferDraftToolsRef = useRef<Set<string>>(new Set())
  const toolFormBankRef = useRef<Record<string, {
    slots: Record<string, SlotState>;
    multiSlots: Record<string, SlotItem[]>;
    scalars: Record<string, string | boolean>;
    resultUrl?: string | null;
    resultOutputs?: Array<{ url: string }>;
  }>>({})
  const slotsLiveRef = useRef(slots); slotsLiveRef.current = slots
  const multiLiveRef = useRef(multiSlots); multiLiveRef.current = multiSlots
  const scalarsLiveRef = useRef(scalars); scalarsLiveRef.current = scalars
  const resultUrlRef = useRef<string | null>(resultUrl); resultUrlRef.current = resultUrl
  const resultOutputsRef = useRef<Array<{ url: string }>>(resultOutputs); resultOutputsRef.current = resultOutputs

  // 切模块时：表单进 bank；运行态只从 toolRunUiRef 恢复，绝不把「当前 React 上的 isGenerating」写进别的模块
  useEffect(() => {
    if (NON_TOOL_KEYS.has(activeToolKey)) {
      // 停在资产库/历史等非工具页时，记住上一个真正工具，返回时好恢复
      if (!NON_TOOL_KEYS.has(lastToolKeyRef.current)) {
        const prev = lastToolKeyRef.current
        toolFormBankRef.current[prev] = {
          slots: slotsLiveRef.current,
          multiSlots: multiLiveRef.current,
          scalars: scalarsLiveRef.current,
          resultUrl: resultUrlRef.current,
          resultOutputs: resultOutputsRef.current,
        }
        // 运行态以 ref 为准，后台任务自己 writeRunUi，这里不覆盖 isGenerating
      }
      return
    }

    const prev = lastToolKeyRef.current
    const switched = prev !== activeToolKey

    const pendingTransfer = pendingTransferRef.current
    if (pendingTransfer?.targetKey === activeToolKey) {
      restoreRequestRef.current += 1
      applyParamsSnapshot(pendingTransfer.snap, tool)
      pendingTransferRef.current = null
      pendingRestoreRef.current = null
      skipNextToolResetRef.current = false
      lastToolKeyRef.current = activeToolKey
      hydrateRunUiToView(activeToolKey)
      window.setTimeout(() => {
        const guard = transferGuardRef.current
        if (guard?.targetKey === activeToolKey && guard.epoch === pendingTransfer.epoch) {
          transferGuardRef.current = null
        }
      }, 250)
      return
    }

    if (skipNextToolResetRef.current) {
      skipNextToolResetRef.current = false
      const pending = pendingRestoreRef.current
      if (pending) { applyParamsSnapshot(pending, tool); pendingRestoreRef.current = null }
      lastToolKeyRef.current = activeToolKey
      // 即使跳过表单重置，运行态也必须换成目标模块自己的
      hydrateRunUiToView(activeToolKey)
      return
    }

    if (switched) {
      if (prev && !NON_TOOL_KEYS.has(prev)) {
        toolFormBankRef.current[prev] = {
          slots: slotsLiveRef.current,
          multiSlots: multiLiveRef.current,
          scalars: scalarsLiveRef.current,
          resultUrl: resultUrlRef.current,
          resultOutputs: resultOutputsRef.current,
        }
        // 注意：不要用当前 React isGenerating 去 write 目标模块。
        // prev 的运行态应已由该模块自己的 writeRunUi 维护；这里只在 prev 没有记录时兜底快照一次。
        if (!toolRunUiRef.current[prev]) {
          toolRunUiRef.current[prev] = {
            isGenerating,
            runningTaskId,
            jobDisplayStatus,
            elapsedSec,
            resultUrl,
            resultBeforeUrl,
            resultOutputs,
            resultTaskId,
            previewMode,
            errorMsg,
          }
        } else {
          // 仅同步「结果预览」类字段（用户可能在看结果时切走），不碰 isGenerating
          const cur = toolRunUiRef.current[prev]
          // 若 prev 正在生成，保留其 generating；只在非生成时用界面上的结果覆盖
          if (!cur.isGenerating) {
            toolRunUiRef.current[prev] = {
              ...cur,
              resultUrl,
              resultBeforeUrl,
              resultOutputs,
              resultTaskId,
              previewMode,
              errorMsg,
              jobDisplayStatus,
              elapsedSec,
            }
          }
        }
        // 切走前：把上一功能成片尽快固化为 dataURL，避免回来时 blob 已失效、整排「失败」
        try {
          const prevUi = toolRunUiRef.current[prev]
          const taskId = prevUi?.resultTaskId || prevUi?.runningTaskId || null
          // 只收成片 outputs；不要再拼 resultUrl（封面常与第 1 张重复 → 角标 2 变 3）
          const urls = collectResultUrlsForPersist(prevUi || {})
          const needFreeze = urls.some((u) => u.startsWith('blob:') || /^https?:\/\//i.test(u) || u.includes('/view'))
          if (taskId && urls.length > 0 && needFreeze) {
            void persistHistoryDataUrls(taskId, urls, setGenHistory).then(() => {
              // 固化完成后，把运行态/结果缓存里的 blob 换成 data，回看不再裂
              setGenHistory((prevHist) => {
                const hit = prevHist.find((h) => h.id === taskId)
                const datas = (hit?.imageDataUrls || []).filter((u) => String(u || '').startsWith('data:'))
                if (!datas.length) return prevHist
                const ui = toolRunUiRef.current[prev]
                if (ui) {
                  const nextOutputs = datas.map((url) => ({ url, status: 'done' as const }))
                  toolRunUiRef.current[prev] = {
                    ...ui,
                    resultUrl: datas[0] || ui.resultUrl,
                    resultOutputs: nextOutputs.length ? nextOutputs : ui.resultOutputs,
                    errorMsg: null,
                    jobDisplayStatus:
                      datas.length > 1
                        ? `已完成（${datas.length} 张）`
                        : (String(ui.jobDisplayStatus || '').includes('失败') ? '已完成' : ui.jobDisplayStatus),
                  }
                  const cache = taskResultCacheRef.current[taskId]
                  if (cache) {
                    taskResultCacheRef.current[taskId] = {
                      ...cache,
                      resultUrl: datas[0] || cache.resultUrl,
                      resultOutputs: nextOutputs,
                      errorMsg: null,
                      jobDisplayStatus:
                        datas.length > 1 ? `已完成（${datas.length} 张）` : (cache.jobDisplayStatus || '已完成'),
                    }
                  }
                  const bank = toolFormBankRef.current[prev]
                  if (bank) {
                    toolFormBankRef.current[prev] = {
                      ...bank,
                      resultUrl: datas[0] || bank.resultUrl,
                      resultOutputs: nextOutputs,
                    }
                  }
                }
                return prevHist
              })
            })
          }
        } catch { /* ignore */ }
      }

      const transferDraft = toolFormBankRef.current[activeToolKey]
      if (transferDraftToolsRef.current.has(activeToolKey) && transferDraft) {
        setSlots(transferDraft.slots)
        setMultiSlots(transferDraft.multiSlots)
        setScalars(transferDraft.scalars)
        slotsLiveRef.current = transferDraft.slots
        multiLiveRef.current = transferDraft.multiSlots
        scalarsLiveRef.current = transferDraft.scalars
        lastToolKeyRef.current = activeToolKey
        hydrateRunUiToView(activeToolKey)
        return
      }

      const nextSlots = makeSlotsFor(tool)
      const nextMultiSlots = makeMultiSlotsFor(tool)
      const nextScalars = makeScalarsFor(tool)
      setSlots(nextSlots)
      setMultiSlots(nextMultiSlots)
      setScalars(nextScalars)
      toolFormBankRef.current[activeToolKey] = {
        slots: nextSlots,
        multiSlots: nextMultiSlots,
        scalars: nextScalars,
        resultUrl: null,
        resultOutputs: [],
      }
      // 切到新功能时保持「新建任务」空态：不自动恢复上一单的图片、参数和成片。
      // 旧任务仍留在「最近任务」里，需要查看时由用户主动点开。
      // 正在后台生成的任务保留运行态，不被清空。
      const targetUi = toolRunUiRef.current[activeToolKey]
      if (!targetUi?.isGenerating) {
        writeRunUi(activeToolKey, {
          previewMode: 'empty',
          resultTaskId: null,
          resultUrl: null,
          resultBeforeUrl: null,
          resultOutputs: [],
          errorMsg: null,
          jobDisplayStatus: '',
          elapsedSec: 0,
        })
      }
    } else {
      // 同模块：只同步表单 bank，运行态交给 writeRunUi
      toolFormBankRef.current[activeToolKey] = {
        slots: slotsLiveRef.current,
        multiSlots: multiLiveRef.current,
        scalars: scalarsLiveRef.current,
        resultUrl: resultUrlRef.current,
        resultOutputs: resultOutputsRef.current,
      }
      const pending = pendingRestoreRef.current
      if (pending && (!pending.toolKey || pending.toolKey === tool.toolKey)) {
        applyParamsSnapshot(pending, tool)
        pendingRestoreRef.current = null
      }
    }

    lastToolKeyRef.current = activeToolKey
    // 每次落到某个工具页，界面运行态 = 该工具自己的快照（默认全 false）
    hydrateRunUiToView(activeToolKey)
  }, [tool, activeToolKey])

  const refreshComfy = useCallback(async () => {
    // 云端版本不依赖本机 ComfyUI：标记在线即可，避免 connection refused 刷屏
    if (runtimeMode === 'cloud') {
      setComfyOnline(true)
      setRefreshing(false)
      return
    }
    setRefreshing(true)
    setComfyOnline(null)
    const ok = await pingComfy(comfyUrl)
    setComfyOnline(ok)
    setTimeout(() => setRefreshing(false), 300)
  }, [comfyUrl, runtimeMode])

  // 初次加载 / 切换运行版本时检测一次；之后由用户手动「测试连接」触发
  useEffect(() => {
    refreshComfy()
  }, [refreshComfy])

  const setComfyUrl = useCallback((url: string) => {
    const trimmed = url.replace(/\/$/, '')
    setComfyBaseUrl(trimmed)
    setComfyUrlState(trimmed)
  }, [])

  function setScalar(key: string, value: string | boolean) {
    const toolKey = activeToolKeyRef.current
    const previous = scalarsLiveRef.current || {}
    const previousVariant = taskVariantKeyFromScalars(previous, toolKey)
    const next = { ...previous, [key]: value }
    const nextVariant = taskVariantKeyFromScalars(next, toolKey)
    scalarsLiveRef.current = next
    setScalars(next)

    if (!previousVariant || !nextVariant || previousVariant === nextVariant) return
    if (!['outfit-change', 'outdoor-shoot', 'face-upscale'].includes(toolKey)) return
    if (transferGuardRef.current?.targetKey === toolKey) return
    if (variantRestoreTimerRef.current != null) window.clearTimeout(variantRestoreTimerRef.current)
    variantRestoreTimerRef.current = window.setTimeout(() => {
      variantRestoreTimerRef.current = null
      if (activeToolKeyRef.current !== toolKey) return
      const currentScalars = scalarsLiveRef.current || {}
      if (taskVariantKeyFromScalars(currentScalars, toolKey) !== nextVariant) return
      const targetTool = getTool(toolKey)
      if (!targetTool) return

      const variantScalars: Record<string, string | boolean> = {}
      if (toolKey === 'outfit-change') {
        variantScalars.outfitMode = currentScalars.outfitMode === 'multi' ? 'multi' : 'single'
        variantScalars.singlePart = currentScalars.singlePart === 'bottom' ? 'bottom' : 'top'
        variantScalars.modelVariant = nextVariant
      } else if (toolKey === 'outdoor-shoot') {
        variantScalars.outdoorSceneMode = String(currentScalars.outdoorSceneMode || 'free')
        variantScalars.personMode = currentScalars.personMode === 'multi' ? 'multi' : 'single'
      } else if (toolKey === 'face-upscale') {
        variantScalars.mode = String(currentScalars.mode || 'upscale-only')
        variantScalars.personKey = String(currentScalars.personKey || 'generic')
      }

      const nextSlots = makeSlotsFor(targetTool)
      const nextMultiSlots = makeMultiSlotsFor(targetTool)
      const nextScalars = { ...makeScalarsFor(targetTool), ...variantScalars }
      setSlots(nextSlots)
      setMultiSlots(nextMultiSlots)
      setScalars(nextScalars)
      slotsLiveRef.current = nextSlots
      multiLiveRef.current = nextMultiSlots
      scalarsLiveRef.current = nextScalars
      toolFormBankRef.current[toolKey] = {
        slots: nextSlots,
        multiSlots: nextMultiSlots,
        scalars: nextScalars,
        resultUrl: null,
        resultOutputs: [],
      }
      writeRunUi(toolKey, {
        previewMode: 'empty',
        resultTaskId: null,
        resultUrl: null,
        resultBeforeUrl: null,
        resultOutputs: [],
        errorMsg: null,
        jobDisplayStatus: '',
        isGenerating: false,
        runningTaskId: null,
        elapsedSec: 0,
      })
      void restoreLatestTaskForTool(toolKey, nextVariant)
    }, 0)
  }

  /**
   * 全局拖拽：文件拖到页面任意位置，智能路由到对应上传槽
   *  - 多文件：全部进姿势图（批量）
   *  - 单文件：按顺序填第一个空槽（人物→比例→款式→上下装→帽子→鞋子→包包→背景）
   */
  function handleGlobalDrop(files: FileList | File[] | null | undefined) {
    if (!files || files.length === 0) return
    const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"))
    if (imgs.length === 0) return

    if (imgs.length > 1) {
      // 多张图：按当前工具进对应批量槽
      if (tool.toolKey === 'face-swap') void addMultiSlotFiles('poseBgImages', imgs)
      else if (tool.toolKey === 'outfit-change') void addMultiSlotFiles('personImages', imgs)
      else if (tool.toolKey === 'outdoor-shoot') {
        // 外景多人：多图优先进姿势批量槽；单人模式也落到 poseImages 由用户再调
        void addMultiSlotFiles('poseImages', imgs)
      }
      else void addMultiSlotFiles('poseImages', imgs)
      return
    }

    // 单张图 → 找第一个空的单图槽位
    if (tool.toolKey === 'face-swap') {
      const f = imgs[0]
      const fillOrder = ['personImage', 'personAngleImage1', 'personAngleImage2', 'personAngleImage3']
      for (const key of fillOrder) {
        const s = slots[key]
        if (!(s?.file || (s?.status === 'done' && s.fileName))) {
          handleSlotChange(key, f)
          return
        }
      }
      void addMultiSlotFiles('poseBgImages', [f])
      return
    }
    if (tool.toolKey === 'outfit-change') {
      void addMultiSlotFiles('personImages', imgs)
      return
    }
    if (tool.toolKey === 'outdoor-shoot') {
      const f = imgs[0]
      const personMode = String(scalars.personMode || 'single')
      const sceneMode = String(scalars.outdoorSceneMode || 'free').toLowerCase()
      const isFixed = sceneMode === 'fixed' || sceneMode === 'fixed-bg' || sceneMode === 'fixed_background'
      if (personMode === 'multi') {
        // 多人：先填主参考，再补替换人物批量槽
        const scene = slots.sceneImage
        if (!(scene?.file || scene?.previewUrl || (scene?.status === 'done' && scene.fileName))) {
          handleSlotChange('sceneImage', f)
          return
        }
        const list = multiSlots.poseImages || []
        if (list.length < 2) {
          void addMultiSlotFiles('poseImages', [f])
          return
        }
        void addMultiSlotFiles('poseImages', [f])
        return
      }
      const fillOrder = isFixed
        ? ['sceneImage', 'poseImage', 'detailImage']
        : ['sceneImage', 'poseImage']
      for (const key of fillOrder) {
        const s = slots[key]
        if (!(s?.file || s?.previewUrl || (s?.status === 'done' && s.fileName))) {
          handleSlotChange(key, f)
          return
        }
      }
      // 单人槽已满 → 落到多人姿势槽备用
      void addMultiSlotFiles('poseImages', [f])
      return
    }

    const order: Array<{ key: string; toggleKey?: string }> = [
      { key: "personImage" },
      { key: "poseImage" },
      { key: "figureImage" },
      { key: "styleImage" },
      { key: "outfitImage", toggleKey: "hasOutfit" },
      { key: "hatImage", toggleKey: "hasHat" },
      { key: "shoesImage", toggleKey: "hasShoes" },
      { key: "bagImage", toggleKey: "hasBag" },
      { key: "bgImage" },
    ]
    const f = imgs[0]
    for (const { key, toggleKey } of order) {
      const s = slots[key]
      // 若槽已填且已有文件则跳过
      if (s?.status === "done" && s.fileName) continue
      if (s?.file) continue
      // 配饰开关关闭则跳过
      if (toggleKey && scalars[toggleKey] === false) continue
      handleSlotChange(key, f)
      return
    }
    // 所有槽都满了 → 追加到姿势图
    void addMultiSlotFiles("poseImages", [f])
  }

  const setAspectRatio = useCallback((v: string) => setScalar('aspectRatio', v), [])
  const setResolution = useCallback((v: string) => setScalar('resolution', v), [])
  const setQuality = useCallback(() => {}, [])
  const setPrompt = useCallback(() => {}, [])

  async function uploadSlotFile(key: string, file: File) {
    // 云端版本 / RH 工具：不上传到本地 ComfyUI，直接保存 File，生成时再走云端
    const isRh = runtimeMode === 'cloud' || tool?.backend === 'runninghub'
    const previewUrl = URL.createObjectURL(file)
    if (isRh) {
      // RH 工具不需要服务端文件名，直接用本地 name 作为 label 即可
      setSlots((prev) => {
        const next = { ...prev, [key]: { previewUrl, fileName: file.name, status: 'done' as UploadStatus, file } }
        syncAccessorySwitches(next)
        return next
      })
      return
    }
    // 本地 ComfyUI：不做即时上传，统一在 runGenerate 里按 targetBaseUrl 上传
    // 避免用户状态栏地址与实际生成用平台不一致导致文件名对不上
    setSlots((prev) => {
      const next = { ...prev, [key]: { previewUrl, fileName: null, status: 'done' as UploadStatus, file } }
      syncAccessorySwitches(next)
      return next
    })
  }

  function clearSlot(key: string) {
    setSlots((prev) => {
      const old = prev[key]
      if (old?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(old.previewUrl)
      const next = { ...prev, [key]: { previewUrl: null, fileName: null, status: 'idle' as UploadStatus, file: null } }
      syncAccessorySwitches(next)
      return next
    })
  }

  function handleSlotChange(key: string, file: File | null) {
    if (!file) { clearSlot(key); return }
    uploadSlotFile(key, file)
  }

  async function addMultiSlotFiles(key: string, files: File[]) {
    const fieldMax = tool.fields.find((f) => f.key === key && f.type === 'images')?.maxCount
    setMultiSlots((prev) => {
      const cur = prev[key] || []
      const room = typeof fieldMax === 'number' ? Math.max(0, fieldMax - cur.length) : files.length
      const take = files.slice(0, room)
      if (take.length === 0) return prev
      const newItems: SlotItem[] = take.map((f) => ({
        id: `${key}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        previewUrl: URL.createObjectURL(f),
        file: f,
        status: 'done' as const,
      }))
      return { ...prev, [key]: [...cur, ...newItems] }
    })
    // ComfyUI 单/多图都不在此上传，统一在 runGenerate 里按 targetBaseUrl 上传
  }

  function setMultiSlotItems(key: string, items: SlotItem[]) {
    setMultiSlots((prev) => ({ ...prev, [key]: items }))
  }

  const anyImageUploaded = Object.values(slots).some((s) => s.status === 'done') || Object.values(multiSlots).some((arr) => arr.some((i) => i.status === 'done'))

  const ACCESSORY_FIELD_SWITCH: Record<string, string> = {
    hatImage: 'hasHat',
    shoesImage: 'hasShoes',
    bagImage: 'hasBag',
    outfitImage: 'hasOutfit',
  }

  // 配饰开关完全由"是否上传了图"自动控制：
  //  - 上传图 → 开关开
  //  - 清空图 → 开关关
  // 用户不再手动切换，界面也不显示开关
  function syncAccessorySwitches(slotMap: Record<string, SlotState>) {
    const next: Record<string, boolean> = {}
    let changed = false
    const cur = scalarsRef.current
    for (const [fieldKey, switchKey] of Object.entries(ACCESSORY_FIELD_SWITCH)) {
      const s = slotMap[fieldKey]
      // 有 file 就认为有图（file 才是真实来源，fileName/serverUrl 只是平台返回的临时名）
      const hasImage = Boolean(s?.file || s?.status === 'done')
      if (cur[switchKey] !== hasImage) {
        next[switchKey] = hasImage
        changed = true
      }
    }
    if (changed) setScalars((prev) => ({ ...prev, ...next }))
  }

  function isImageFieldNeeded(
    fieldKey: string,
    scalarMap: Record<string, string | boolean> = scalars,
  ): boolean {
    const sw = ACCESSORY_FIELD_SWITCH[fieldKey]
    if (!sw) return true
    return scalarMap[sw] !== false
  }

  function validateRequired(
    slotMap = slots,
    multiMap = multiSlots,
    scalarMap: Record<string, string | boolean> = scalars,
  ): string | null {
    // 普通换装用 modelVariant；背景生成用 bgMode
    // 排队任务必须用入队时的 scalarMap，不能读当前表单（用户可能已改下一单）
    const currentMode = String(
      tool.toolKey === 'outfit-change'
        ? (scalarMap.modelVariant || 'normal')
        : tool.toolKey === 'outdoor-shoot'
          ? (scalarMap.personMode || 'single')
          : (scalarMap.bgMode || ''),
    )
    // 本地棚拍 + 丁真：人物形象走工作流内置图，不强制上传槽
    let modelPreset = String(scalarMap.modelPreset || '')
    if (!modelPreset) {
      try { modelPreset = localStorage.getItem('workbench_model_preset') || '' } catch { modelPreset = '' }
    }
    const dingzhenBuiltinPerson =
      tool.toolKey === 'product-shoot' &&
      runtimeMode === 'local' &&
      (modelPreset === 'dingzhen' || modelPreset === '丁真' || !modelPreset)
    const hasSlotImage = (key: string) => {
      const s = slotMap[key]
      // file / 预览 / 已上传文件名 任一即可（生成前会补 File）
      return Boolean(
        (s?.file && s.file.size >= 32) ||
        s?.previewUrl ||
        s?.fileName ||
        s?.status === 'done',
      )
    }
    for (const f of tool.fields) {
      // 带 mode 限制的字段：当前模式不匹配就跳过
      if (f.mode && f.mode !== currentMode) continue
      if (f.type === 'image') {
        if (dingzhenBuiltinPerson && f.key === 'personImage') continue
        // 换脸换背景（云端 AIGC）：只换背景时可以不传模特图，提示词也只生成换背景段落
        if (
          tool.toolKey === 'face-swap' &&
          effectiveRuntimeMode === 'cloud' &&
          f.key === 'personImage' &&
          hasSlotImage('backgroundImage')
        ) continue
        const need = f.required || (ACCESSORY_FIELD_SWITCH[f.key] ? isImageFieldNeeded(f.key, scalarMap) : false)
        if (!need) continue
        if (!hasSlotImage(f.key)) return f.label
      }
      if (f.type === 'images') {
        if (!f.required) continue
        const ok = (multiMap[f.key] || []).some(
          (i) =>
            Boolean(i?.file && i.file.size >= 32) ||
            Boolean(i?.previewUrl) ||
            Boolean(i?.serverUrl) ||
            i?.status === 'done',
        )
        if (!ok) return f.label
      }
      if (f.required && (f.type === 'text' || f.type === 'textarea') && !String(scalarMap[f.key] ?? '').trim()) {
        return f.label
      }
    }
    // 换装：待换装图批量必填；单件只要求对应部位；多件要求上衣+下装
    if (tool.toolKey === 'outfit-change') {
      // 有 file / 有效预览 / 本地 Comfy 文件名 都算已上传（生成前会再补成 File）
      const people = (multiMap.personImages || []).filter(
        (i) =>
          Boolean(i?.file && i.file.size >= 32) ||
          Boolean(i?.previewUrl) ||
          Boolean(i?.serverUrl) ||
          i?.status === 'done',
      )
      if (people.length === 0) return '待换装图片'
      const mode = String(scalarMap.outfitMode || 'single')
      const part = String(scalarMap.singlePart || 'top')
      if (mode === 'multi') {
        if (!hasSlotImage('topImage')) return '上衣'
        if (!hasSlotImage('bottomImage')) return '下装'
      } else {
        if (part === 'bottom') {
          if (!hasSlotImage('bottomImage')) return '下装'
        } else {
          if (!hasSlotImage('topImage')) return '上衣'
        }
      }
    }
    // 外景图：主参考 + 替换人物必填（多人 2–3 张；人数看 personMode）
    // 固定背景：款式细节可选；多人使用 fixed-multi 云端工作流
    if (tool.toolKey === 'outdoor-shoot') {
      if (!hasSlotImage('sceneImage')) return '主参考图'
      const sceneMode = String(scalarMap.outdoorSceneMode || 'free').toLowerCase()
      const isFixed = sceneMode === 'fixed' || sceneMode === 'fixed-bg' || sceneMode === 'fixed_background'
      const mode = String(scalarMap.personMode || 'single')
      const multiReadyCount = (key: string) =>
        (multiMap[key] || []).filter(
          (i) =>
            Boolean(i?.file && i.file.size >= 32) ||
            Boolean(i?.previewUrl) ||
            Boolean(i?.serverUrl) ||
            i?.status === 'done',
        ).length
      if (isFixed && mode === 'multi') {
        if (multiReadyCount('poseImages') < 2) return '替换人物（固定外景多人需 2 张）'
        if (multiReadyCount('poseImages') > 3) return '替换人物（固定外景多人最多 3 张）'
      }
      if (mode === 'multi') {
        if (multiReadyCount('poseImages') < 2) return '替换人物（多人需 2～3 张）'
        if (multiReadyCount('poseImages') > 3) return '替换人物（多人最多 3 张）'
      } else {
        if (!hasSlotImage('poseImage')) return '替换人物'
      }
    }
    if (tool.toolKey === 'person-three-view') {
      if (!hasSlotImage('personImage')) return '人物形象图'
    }
    if (tool.toolKey === 'color-swap') {
      if (!hasSlotImage('garmentImage')) return '待换色款式'
      if (!hasSlotImage('colorRefImage')) return '参考色'
    }
    return null
  }

  function cloneSlotsSnapshot(src: Record<string, SlotState>): Record<string, SlotState> {
    const out: Record<string, SlotState> = {}
    for (const [k, s] of Object.entries(src || {})) {
      const file = s?.file || null
      out[k] = {
        previewUrl: file && file.size >= 32 ? URL.createObjectURL(file) : (s?.previewUrl || null),
        fileName: s?.fileName || null,
        status: s?.status || 'idle',
        file,
      }
    }
    return out
  }

  function cloneMultiSnapshot(src: Record<string, SlotItem[]>): Record<string, SlotItem[]> {
    const out: Record<string, SlotItem[]> = {}
    for (const [k, list] of Object.entries(src || {})) {
      out[k] = (list || []).map((it) => ({
        id: it.id,
        previewUrl: it.file && it.file.size >= 32 ? URL.createObjectURL(it.file) : it.previewUrl,
        serverUrl: it.serverUrl,
        file: it.file,
        status: it.status,
      }))
    }
    return out
  }

  function buildQueueTitle(
    toolKey: string,
    nextScalars: Record<string, string | boolean>,
    nextMulti: Record<string, SlotItem[]>,
  ) {
    const personN = (nextMulti.personImages || []).filter((i) => i?.file || i?.previewUrl).length
    const imgN = (nextMulti.images || []).filter((i) => i?.file || i?.previewUrl).length
    const poseBgN = (nextMulti.poseBgImages || []).filter((i) => i?.file || i?.previewUrl).length
    const poseN = (nextMulti.poseImages || []).filter((i) => i?.file || i?.previewUrl).length
    if (toolKey === 'outfit-change') {
      const mode = String(nextScalars.outfitMode || 'single')
      const part = String(nextScalars.singlePart || 'top')
      const modeLabel = mode === 'multi' ? '多件换装' : part === 'bottom' ? '单件下装' : '单件上装'
      return personN > 1 ? `${modeLabel} · ${personN} 张` : modeLabel
    }
    if (toolKey === 'outdoor-shoot') {
      const sceneMode = String(nextScalars.outdoorSceneMode || 'free').toLowerCase()
      const isFixed = sceneMode === 'fixed' || sceneMode === 'fixed-bg' || sceneMode === 'fixed_background'
      const mode = String(nextScalars.personMode || 'single')
      const modeLabel = mode === 'multi' ? '多人' : '单人'
      if (isFixed) {
        return `固定背景 · ${modeLabel}`
      }
      const type = String(nextScalars.outdoorType || 'xiaohongshu')
      const typeLabel =
        type === 'tmall' ? '天猫主图'
        : type === 'creative-poster' ? '创意海报'
        : '小红书种草'
      const compositionLabel =
        nextScalars.fullBody === false || String(nextScalars.fullBody) === 'false' || String(nextScalars.fullBody) === 'half'
          ? '半身'
          : '全身'
      return `自由外景 · ${modeLabel} · ${typeLabel} · ${compositionLabel}`
    }
    if (toolKey === 'face-upscale') return imgN > 1 ? `高清放大 · ${imgN} 张` : '高清放大'
    if (toolKey === 'face-swap') return poseBgN > 1 ? `换脸 · ${poseBgN} 张` : '换脸'
    if (toolKey === 'color-swap') return '一键换色'
    if (toolKey === 'person-three-view') return '人物三视图'
    if (toolKey === 'pose-transfer') {
      const ar = String(nextScalars.aspectRatio ?? '3:4')
      return poseN > 0 ? `${ar} · ${poseN} 个姿势` : ar
    }
    if (toolKey === 'product-shoot') {
      const ar = String(nextScalars.aspectRatio ?? '3:4')
      return poseN > 0 ? `${ar} · ${poseN} 个姿势` : ar
    }
    return '排队任务'
  }

  function enqueueLocalJob(toolKey: string): string | null {
    const missing = validateRequired(
      slotsLiveRef.current,
      multiLiveRef.current,
      scalarsLiveRef.current,
    )
    if (missing) {
      setErrorMsg(`请先填写：${missing}`)
      return null
    }
    if (runtimeMode === 'local' && !comfyOnline) {
      setErrorMsg('本机服务未连接，请先启动后再生成，或切换到云端')
      return null
    }
    // 入队时深拷贝当前表单；后续用户改表单 / 继续创建都不影响已排队任务
    const snapSlots = cloneSlotsSnapshot(slotsLiveRef.current)
    const snapMulti = cloneMultiSnapshot(multiLiveRef.current)
    const snapScalars = { ...scalarsLiveRef.current }
    const jobId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    // 排队/生成中不写参考图封面，避免侧栏串其它模块缩略；完成后再用成片
    const coverUrl = null as string | null
    const job: LocalQueuedJob = {
      id: jobId,
      toolKey,
      slots: snapSlots,
      multiSlots: snapMulti,
      scalars: snapScalars,
      prompt: String(snapScalars.prompt || prompt || ''),
      coverUrl,
      title: buildQueueTitle(toolKey, snapScalars, snapMulti),
      createdAt: Date.now(),
    }
    // 入队立刻记下输入，点「排队中」最近任务时左侧能回填
    runInputByTaskRef.current[jobId] = {
      slots: cloneSlotsSnapshot(snapSlots),
      multiSlots: cloneMultiSnapshot(snapMulti),
      scalars: Object.fromEntries(
        Object.entries(snapScalars || {}).map(([k, v]) => [k, String(v ?? '')]),
      ),
      prompt: job.prompt,
    }
    const q = localJobQueueRef.current[toolKey] || []
    q.push(job)
    localJobQueueRef.current[toolKey] = q
    // 队列位次：若当前模块已在跑，则新任务是「第 q.length 位」；否则马上会被泵走
    const cloudN = cloudRunningIdsRef.current[toolKey]?.size || 0
    // 入队前 q 已 push 了本 job，所以用 q.length-1 看「前面还有几人」
    const ahead = Math.max(0, q.length - 1)
    const isCloudMode =
      runtimeMode === 'cloud' ||
      (runtimeMode !== 'local' && getTool(toolKey)?.backend === 'runninghub')
    // 本地：有在跑/有排队就标 queued
    // 云端直接尝试提交，由 RunningHub 根据账号权益决定是否排队；本地仍然串行。
    const markQueued = !isCloudMode && (Boolean(readRunUi(toolKey).isGenerating) || cloudN > 0 || ahead > 0)
    const queuePos = markQueued ? Math.max(1, ahead + 1) : 0
    // 仅在用户点了「立即生成 / 加入排队」时写入最近任务（cover 只是缩略，不代表已有成片）
    const pendingEntry: LocalHistoryItem = {
      id: jobId,
      toolKey,
      images: [],
      createdAt: job.createdAt,
      prompt: job.prompt,
      scalars: { ...snapScalars },
      favorite: false,
      rating: 0,
      status: markQueued ? 'queued' : 'running',
      statusMessage: markQueued ? `排队中（第 ${queuePos || ahead + 1} 位）` : undefined,
      coverUrl,
      title: markQueued ? job.title : String(job.title || '').replace(/排队/, '生成') || '生成中…',
      paramsSnapshot: {
        toolKey,
        scalars: { ...snapScalars },
        uploadedFilenames: {},
        multiUploadedFilenames: {},
        prompt: job.prompt,
        // 快照里先挂上 File，方便恢复；真正跑时仍用 queue 里的 slots/multi
        uploadedImages: undefined,
        multiUploadedImages: undefined,
      },
    }
    setGenHistory((prev) => {
      const idx = prev.findIndex((h) => h.id === jobId)
      if (idx >= 0) {
        const next = prev.slice()
        next[idx] = {
          ...next[idx],
          ...pendingEntry,
          createdAt: next[idx].createdAt || pendingEntry.createdAt,
        }
        return next.slice(0, 100)
      }
      return [pendingEntry, ...prev].slice(0, 100)
    })
    // 同步落盘：多任务连点时 React persist 可能还没写完，刷新/绑定 RH taskId 会丢条目
    try {
      const raw = localStorage.getItem('workbench_history_v1')
      const arr = raw ? JSON.parse(raw) : []
      const list = Array.isArray(arr) ? arr.filter((h: any) => h?.id !== jobId) : []
      const slim = {
        ...pendingEntry,
        images: [],
        imageDataUrls: undefined,
        paramsSnapshot: pendingEntry.paramsSnapshot
          ? {
              toolKey: pendingEntry.paramsSnapshot.toolKey,
              scalars: pendingEntry.paramsSnapshot.scalars,
              uploadedFilenames: {},
              multiUploadedFilenames: {},
              prompt: pendingEntry.paramsSnapshot.prompt || '',
            }
          : undefined,
      }
      localStorage.setItem('workbench_history_v1', JSON.stringify([slim, ...list].slice(0, 40)))
    } catch { /* ignore */ }
    // 不改表单、不打断当前结果预览；仅提示已入队
    if (activeToolKeyRef.current === toolKey) {
      if (markQueued) {
        setJobDisplayStatus(`已加入排队（第 ${queuePos || ahead + 1} 位，有空位后自动开始）`)
      }
      setErrorMsg(null)
    }
    try {
      window.dispatchEvent(new Event('gen-history-updated'))
    } catch { /* ignore */ }
    return jobId
  }

  async function pumpLocalQueue(toolKey: string) {
    if (localQueuePumpingRef.current[toolKey]) return
    localQueuePumpingRef.current[toolKey] = true
    try {
      while (true) {
        const isCloudMode =
          runtimeMode === 'cloud' ||
          (runtimeMode !== 'local' && getTool(toolKey)?.backend === 'runninghub')
        // 本地：同一时间只跑 1 单（isGenerating 即占用）
        // 云端：全部直接尝试提交，实际并发由 RunningHub 判定。
        if (!isCloudMode) {
          if (readRunUi(toolKey).isGenerating) break
        }
        const q = localJobQueueRef.current[toolKey] || []
        const next = q.shift()
        localJobQueueRef.current[toolKey] = q
        if (!next) break
        // 云端先占坑，避免 fire-and-forget 时还没写 running 就连开超限
        if (isCloudMode) {
          const setIds = cloudRunningIdsRef.current[toolKey] || new Set<string>()
          setIds.add(next.id)
          cloudRunningIdsRef.current[toolKey] = setIds
          bumpCloudRunningUi()
        }
        // 只用快照开跑，绝不回填/覆盖当前表单——用户可继续改下一单并再次点生成
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === next.id
              ? {
                  ...h,
                  status: 'running' as const,
                  statusMessage: undefined,
                  title: String(h.title || '').replace(/排队中…?/, '生成中…') || '生成中…',
                }
              : h,
          ),
        )
        // 刷新其余排队序号（第 1 位 = 下一个要跑的）
        const rest = localJobQueueRef.current[toolKey] || []
        if (rest.length) {
          setGenHistory((prev) =>
            prev.map((h) => {
              const idx = rest.findIndex((j) => j.id === h.id)
              if (idx < 0) return h
              return {
                ...h,
                status: 'queued' as const,
                statusMessage: `排队中（第 ${idx + 1} 位）`,
              }
            }),
          )
        }
        try {
          window.dispatchEvent(new Event('gen-history-updated'))
        } catch { /* ignore */ }
        const runArgs = {
          presetTaskId: next.id,
          slotsOverride: next.slots,
          multiOverride: next.multiSlots,
          scalarsOverride: next.scalars,
          promptOverride: next.prompt,
          fromQueue: true as const,
        }
        if (isCloudMode) {
          // 云端不等本单结束，立刻尝试提交下一单。
          void runGenerate(runArgs).finally(() => {
            queueMicrotask(() => {
              try { void pumpLocalQueue(toolKey) } catch { /* ignore */ }
            })
          })
          // 让 cloudRunningIds 有机会被 runGenerate 写入
          await new Promise((r) => setTimeout(r, 0))
          continue
        }
        await runGenerate(runArgs)
      }
    } finally {
      localQueuePumpingRef.current[toolKey] = false
      // 跑完若又有新入队，再泵一轮
      const isCloudMode2 =
        runtimeMode === 'cloud' ||
        (runtimeMode !== 'local' && getTool(toolKey)?.backend === 'runninghub')
      const canMore = isCloudMode2 || !readRunUi(toolKey).isGenerating
      if ((localJobQueueRef.current[toolKey] || []).length && canMore) {
        void pumpLocalQueue(toolKey)
      }
    }
  }

  async function runGenerate(opts?: {
    presetTaskId?: string
    slotsOverride?: Record<string, SlotState>
    multiOverride?: Record<string, SlotItem[]>
    scalarsOverride?: Record<string, string | boolean>
    promptOverride?: string
    fromQueue?: boolean
  }) {
    // 队列任务已被 pump 取出：开跑前失败时必须落状态 + 弹窗，绝不能静默消失。
    // 注意：配置类/硬失败不要再塞回队列，否则会「生成中→排队→再生成中」死循环闪没。
    const failAndStop = (tip: string) => {
      const tid = String(opts?.presetTaskId || '').trim()
      const tkey = tool.toolKey
      // 释放本单预占的云端坑位
      try {
        if (tid) {
          const setIds = cloudRunningIdsRef.current[tkey]
          if (setIds) {
            setIds.delete(tid)
            if (setIds.size === 0) delete cloudRunningIdsRef.current[tkey]
            bumpCloudRunningUi()
          }
        }
      } catch { /* ignore */ }
      if (tid) {
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === tid
              ? {
                  ...h,
                  status: 'failed' as const,
                  statusMessage: tip || '生成失败',
                  title: String(h.title || '').replace(/排队中…?|生成中…?/, '未开始') || '未开始',
                }
              : h,
          ),
        )
        try { window.dispatchEvent(new Event('gen-history-updated')) } catch { /* ignore */ }
      }
      // 消耗记录兜底：开跑前就被拦下的失败根本进不了生成历史（密钥缺失、服务离线、
      // 队列任务还没落历史等），只靠历史同步永远记不到。这里直接补一条失败记录。
      try {
        const hasHistoryItem = tid ? genHistoryRef.current.some((h) => h.id === tid) : false
        if (!hasHistoryItem) {
          logUsageTask({
            toolKey: tkey,
            status: 'failed',
            count: 1,
            note: tip || '生成失败（未开始）',
          })
        }
      } catch { /* 统计失败不能影响生成 */ }
      // 结果区若还停在本单 running，收掉
      try {
        const ui = readRunUi(tkey)
        if (!tid || ui.runningTaskId === tid || ui.isGenerating) {
          const still = cloudRunningIdsRef.current[tkey]
          const stillIds = still ? Array.from(still) : []
          if (stillIds.length > 0) {
            writeRunUi(tkey, {
              isGenerating: true,
              runningTaskId: stillIds[stillIds.length - 1],
              errorMsg: null,
              jobDisplayStatus: tip || '请稍后再试',
            })
          } else {
            writeRunUi(tkey, {
              isGenerating: false,
              runningTaskId: ui.runningTaskId === tid ? null : ui.runningTaskId,
              errorMsg: null,
              jobDisplayStatus: tip || '请稍后再试',
            })
          }
        }
      } catch {
        writeRunUi(tkey, { errorMsg: null, jobDisplayStatus: tip || '请稍后再试' })
      }
      setPathBlockAlert({
        title: '暂时无法生成',
        description: tip || '请稍后再试',
      })
      setErrorMsg(null)
      // 泵下一单（本单已失败结束，不重入）
      queueMicrotask(() => {
        try { void pumpLocalQueue(tkey) } catch { /* ignore */ }
      })
    }
    // 兼容旧调用名
    const failAndRequeue = failAndStop

    // 顶栏选哪条就走哪条；未接入路径在 handleGenerate 已弹窗拦截，这里不再静默改道
    const isRh = runtimeMode === 'cloud' || (runtimeMode !== 'local' && tool.backend === 'runninghub')
    const comfyLike = !activeProvider?.protocol || activeProvider.protocol === 'comfyui'
    const targetBaseUrl = isRh
      ? ''
      : (activeProvider?.baseUrl && comfyLike)
        ? activeProvider.baseUrl.replace(/\/+$/, '')
        : comfyUrl
    const targetApiKey = isRh ? '' : (comfyLike && activeProvider?.apiKey) || comfyApiKey
    const usingRemote = Boolean(activeProvider?.baseUrl && comfyLike)

    // 云端外层调用：线上使用 VibeX 登录态，本地使用 RunningHub 设置中的 Key。
    const isRhTool = isRh
    let rhCfg: ReturnType<typeof loadRhConfig> | null = null
    let rhApiKey = ''
    let rhBaseUrl = 'https://www.runninghub.cn'
    if (isRhTool) {
      rhCfg = loadRhConfig()
      // VibeX 线上环境由登录态隐式提供 Key；本地运行的上传、提交、查询、取消
      // 始终只使用国内站 RH 币 Key。工作流内部节点的钱包 Key 单独注入，不能混用。
      rhApiKey = getActiveKey(rhCfg)
      // 换衣/换脸现在走 AIGC 标准模型接口（国内站企业级-共享 API Key）
      const creativeAigcTool = tool.toolKey === 'outfit-change' || tool.toolKey === 'face-swap'
      if (creativeAigcTool) {
        if (!creativeAigcKey(rhCfg) && !getRhAccessToken()) {
          failAndRequeue(CREATIVE_AIGC_KEY_HINT)
          return
        }
      } else if (!rhApiKey.trim() && !getRhAccessToken()) {
        failAndRequeue('国内站 RH 币 Key 缺失或无效，请到「API 设置 → RunningHub」填写')
        return
      }
      // eslint-disable-next-line no-console
      console.log('[RH] cloud request ready', {
        toolKey: tool.toolKey,
        workflowMode: runtimeMode,
        hasCoinKey: Boolean(getActiveKey(rhCfg)),
        hasWalletKey: Boolean(getActiveWalletKey(rhCfg)),
        authSource: 'coin',
      })
    } else {
      // 本地版本：要求本机服务在线，或 API 设置里配了远程兼容平台
      if (!usingRemote && !comfyOnline) {
        failAndRequeue('本机服务未连接，请先启动后再生成，或切换到云端')
        return
      }
      if (usingRemote && !activeProvider?.apiKey) {
        failAndRequeue('当前平台密钥未填写，请先到「平台设置」补全')
        return
      }
      if (!tool.buildComfyWorkflow) {
        failAndRequeue(`「${tool.name}」暂不支持本机生成，请切换到云端后再试`)
        return
      }
    }

    const runToolKey = tool.toolKey
    // 队列任务用入队时的快照，避免用户改表单影响排队中的任务
    const runSlots = opts?.slotsOverride || slots
    const runMulti = opts?.multiOverride || multiSlots
    const runScalars = opts?.scalarsOverride || scalars
    const runPrompt = opts?.promptOverride != null ? opts.promptOverride : prompt
    // 只锁当前模块；其他模块可继续点生成
    // 本地批量工具：一点生成就先铺结果格（生成中/排队中），不要等上传完才显示
    const prefillMultiKey =
      runToolKey === 'face-upscale' ? 'images'
      : runToolKey === 'face-swap' ? 'poseBgImages'
      : runToolKey === 'outfit-change' ? 'personImages'
      : null
    const prefillFiles = prefillMultiKey
      ? ((opts?.multiOverride || multiSlots)[prefillMultiKey] || []).filter((i: any) => i?.file)
      : []
    const prefillOutputs: ResultItem[] =
      !isRhTool && prefillFiles.length > 0
        ? prefillFiles.map((_, i) => ({
            url: '',
            status: (i === 0 ? 'processing' : 'pending') as ResultItem['status'],
            elapsed: 0,
          }))
        : []

    let runCtrl: AbortController | null = null

    // 先造一个本地任务 id，立即在「最近任务」里显示生成中（用户可一次提交多个任务分别跟踪）
    const localTaskId = opts?.presetTaskId || `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    // 开跑立刻缓存本单输入（含 File），点「生成中」任务时左侧参数必须能回填
    runInputByTaskRef.current[localTaskId] = {
      slots: cloneSlotsSnapshot(runSlots),
      multiSlots: cloneMultiSnapshot(runMulti),
      scalars: Object.fromEntries(
        Object.entries(runScalars || {}).map(([k, v]) => [k, String(v ?? '')]),
      ),
      prompt: runPrompt,
    }
    // 异步落 IDB，刷新后也能回填参数（不等生成结束）
    void (async () => {
      try {
        const early = await buildSnapshotFromSlots(runSlots, runMulti, {
          toolKey: runToolKey,
          scalars: runScalars,
          prompt: runPrompt,
        })
        await saveJobInputSnapshot({
          jobId: localTaskId,
          toolKey: runToolKey,
          uploadedImages: early.uploadedImages,
          multiUploadedImages: early.multiUploadedImages,
        })
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === localTaskId
              ? {
                  ...h,
                  paramsSnapshot: {
                    ...(h.paramsSnapshot || {
                      toolKey: runToolKey,
                      scalars: { ...runScalars },
                      uploadedFilenames: {},
                      multiUploadedFilenames: {},
                      prompt: runPrompt,
                    }),
                    uploadedImages: early.uploadedImages,
                    multiUploadedImages: early.multiUploadedImages,
                  },
                }
              : h,
          ),
        )
      } catch (e) {
        console.warn('[run] early saveJobInputSnapshot failed', e)
      }
    })()
    writeRunUi(runToolKey, {
      isGenerating: true,
      runningTaskId: localTaskId,
      previewMode: 'active-run',
      errorMsg: null,
      resultUrl: null as string | null,
      resultBeforeUrl: null as string | null,
      resultOutputs: prefillOutputs,
      resultTaskId: localTaskId,
      jobDisplayStatus:
        prefillOutputs.length > 1
          ? `处理中（1/${prefillOutputs.length}，其余排队）…`
          : 'running',
      elapsedSec: 0,
    })
    // 若用户不在看其它任务，确保预览绑定本单
    {
      const cur = readRunUi(runToolKey)
      if (!cur.resultTaskId || cur.resultTaskId === localTaskId) {
        writeRunUi(runToolKey, {
          previewMode: 'active-run',
          resultUrl: null,
          resultBeforeUrl: null,
          resultOutputs: prefillOutputs,
          resultTaskId: localTaskId,
        })
      }
    }
    // 跟本次 isRhTool 一致：固定背景等强制本机时不算云端并发
    const isCloudConcurrentRun = Boolean(isRhTool)
    const setRunGenerating = (v: boolean) => {
      if (v) {
        writeRunUi(runToolKey, { isGenerating: true, runningTaskId: localTaskId })
        return
      }
      // 结束本单
      const setIds = cloudRunningIdsRef.current[runToolKey]
      if (setIds) {
        setIds.delete(localTaskId)
        if (setIds.size === 0) delete cloudRunningIdsRef.current[runToolKey]
        bumpCloudRunningUi()
      }
      delete abortByTaskRef.current[localTaskId]
      const still = cloudRunningIdsRef.current[runToolKey]
      const stillIds = still ? Array.from(still) : []
      const stillRunning = isCloudConcurrentRun && stillIds.length > 0
      const cur = readRunUi(runToolKey)
      if (stillRunning) {
        const nextRunningId = stillIds.includes(String(cur.runningTaskId || ''))
          ? cur.runningTaskId
          : stillIds[stillIds.length - 1]
        writeRunUi(runToolKey, {
          isGenerating: true,
          runningTaskId: nextRunningId,
        })
        return
      }
      writeRunUi(runToolKey, {
        isGenerating: false,
        runningTaskId: cur.runningTaskId === localTaskId ? null : cur.runningTaskId,
      })
    }
    const emptyTaskCache = () => ({
      resultUrl: null as string | null,
      resultBeforeUrl: null as string | null,
      resultOutputs: [] as ResultItem[],
      jobDisplayStatus: '',
      errorMsg: null as string | null,
      elapsedSec: 0,
    })
    const touchTaskCache = (partial: Partial<ReturnType<typeof emptyTaskCache>>) => {
      const old = taskResultCacheRef.current[localTaskId] || emptyTaskCache()
      taskResultCacheRef.current[localTaskId] = { ...old, ...partial }
    }
    /** 多任务并发：只有结果区正在看本单（或尚未绑定）时，才允许写预览，避免 A 完成冲掉 B */
    const previewBelongsToMe = () => {
      const cur = readRunUi(runToolKey)
      return !cur.resultTaskId || cur.resultTaskId === localTaskId
    }
    const setRunError = (v: string | null) => {
      if (!v) {
        touchTaskCache({ errorMsg: null })
        if (previewBelongsToMe()) writeRunUi(runToolKey, { errorMsg: null })
        return
      }
      // 队列满 / 并发满：只弹窗提醒，结果区不刷技术报错
      if (isQueueBusyError(v)) {
        setPathBlockAlert(queueBusyDialog())
        touchTaskCache({ errorMsg: null, jobDisplayStatus: '请稍后再试' })
        if (previewBelongsToMe()) {
          writeRunUi(runToolKey, {
            errorMsg: null,
            jobDisplayStatus: '请稍后再试',
          })
        }
        return
      }
      const friendly = friendlyBatchError(v, runToolKey)
      touchTaskCache({ errorMsg: friendly })
      if (previewBelongsToMe()) writeRunUi(runToolKey, { errorMsg: friendly })
    }
    const setRunStatus = (v: string) => {
      // 状态条文案也过滤掉 421 原文
      if (isQueueBusyError(v)) {
        touchTaskCache({ jobDisplayStatus: '请稍后再试' })
        if (previewBelongsToMe()) writeRunUi(runToolKey, { jobDisplayStatus: '请稍后再试' })
        return
      }
      touchTaskCache({ jobDisplayStatus: v })
      if (previewBelongsToMe()) writeRunUi(runToolKey, { jobDisplayStatus: v })
    }
    const setRunElapsed = (v: number) => {
      touchTaskCache({ elapsedSec: v })
      if (previewBelongsToMe()) writeRunUi(runToolKey, { elapsedSec: v })
    }
    const setRunUrl = (v: string | null) => {
      touchTaskCache({ resultUrl: v })
      if (previewBelongsToMe()) writeRunUi(runToolKey, { resultUrl: v, resultTaskId: localTaskId })
    }
    const setRunBefore = (v: string | null) => {
      touchTaskCache({ resultBeforeUrl: v })
      if (previewBelongsToMe()) writeRunUi(runToolKey, { resultBeforeUrl: v })
    }
    const setRunOutputs = (v: ResultItem[] | ((prev: ResultItem[]) => ResultItem[])) => {
      const cachedPrev = localTaskId ? taskResultCacheRef.current[localTaskId]?.resultOutputs : undefined
      const uiPrev = readRunUi(runToolKey).resultOutputs
      // 并发时：prev 必须用本单缓存，绝不能拿另一单的 outputs 当 base
      const basePrev = (previewBelongsToMe() && Array.isArray(uiPrev) && uiPrev.length > 0)
        ? uiPrev
        : (cachedPrev || uiPrev || [])
      let next = typeof v === 'function' ? (v as (p: ResultItem[]) => ResultItem[])(basePrev) : v
      // 外景/换色：结果槽位强制最多 1 个 done 成片
      if ((runToolKey === 'outdoor-shoot' || runToolKey === 'color-swap' || runToolKey === 'person-three-view') && Array.isArray(next) && next.length > 1) {
        const done = next.filter((o) => o?.url && (!o.status || o.status === 'done'))
        const oneUrl = pickPrimaryResultUrl(runToolKey, done.map((o) => o.url))
        if (oneUrl) next = [{ url: oneUrl, status: 'done' as const }]
        else next = next.slice(0, 1)
      }
      touchTaskCache({ resultOutputs: next })
      if (previewBelongsToMe()) writeRunUi(runToolKey, { resultOutputs: next, resultTaskId: localTaskId })
    }
    const setRunTaskId = (v: string | null) => writeRunUi(runToolKey, { resultTaskId: v })
    /** 任务完成：成片先写入本单缓存；仅当结果区在看本单/空闲/无其它在跑时才抢预览 */
    const commitRunResult = (payload: {
      taskId: string
      images: string[]
      statusText?: string
      errorMsg?: string | null
      outputs?: ResultItem[]
    }) => {
      // 仅外景/换色强制单成片；批量工具（棚拍姿势/高清多图等）保留完整 outputs
      const forceSingle =
        runToolKey === 'outdoor-shoot' || runToolKey === 'color-swap' || runToolKey === 'person-three-view'
      const rawImages = (payload.images || []).filter(Boolean)
      const primary = forceSingle ? pickPrimaryResultUrl(runToolKey, rawImages) : ''
      const images = forceSingle
        ? (primary ? [primary] : [])
        : rawImages
      const rawOutputs = payload.outputs?.length
        ? payload.outputs
        : images.map((url) => ({ url, status: 'done' as const }))
      const outputs = forceSingle
        ? (() => {
            const one = pickPrimaryResultUrl(
              runToolKey,
              rawOutputs.map((o) => o?.url || '').filter(Boolean),
            )
            return one ? [{ url: one, status: 'done' as const }] : rawOutputs.slice(0, 1)
          })()
        : rawOutputs
      const resultUrl = images[0] || outputs.find((o) => o?.url)?.url || null
      const statusText = payload.statusText || (images.length > 1 ? `已完成（${images.length} 张）` : '已完成')
      const err = payload.errorMsg ?? null
      // 永远按 taskId 缓存，侧栏点回能立刻出图
      const cacheId = String(payload.taskId || localTaskId)
      const old = taskResultCacheRef.current[cacheId] || emptyTaskCache()
      taskResultCacheRef.current[cacheId] = {
        ...old,
        resultUrl,
        resultOutputs: outputs,
        jobDisplayStatus: statusText,
        errorMsg: err,
      }
      const cur = readRunUi(runToolKey)
      const watchingMe = !cur.resultTaskId || cur.resultTaskId === cacheId
      // 用户正在查看其它任务时不抢预览；完成结果保留在本单缓存中
      const allowPreview = watchingMe
      if (allowPreview) {
        writeRunUi(runToolKey, {
          resultTaskId: cacheId,
          resultUrl,
          resultOutputs: outputs,
          jobDisplayStatus: statusText,
          errorMsg: err,
        })
      }
    }
    const buildCurrentSnapshot = async (taskId = localTaskId, resultImages: string[] = []): Promise<ParamsSnapshot> => {
      const snap: ParamsSnapshot = {
        toolKey: runToolKey,
        scalars: { ...runScalars },
        uploadedFilenames: {},
        multiUploadedFilenames: {},
        prompt: runPrompt,
        uploadedImages: {},
        multiUploadedImages: {},
      }
      for (const [key, slot] of Object.entries(runSlots || {})) {
        const s = slot as any
        if (s?.file) {
          snap.uploadedImages![key] = {
            filename: (s.file as File).name,
            blob: s.file as File,
            mime: (s.file as File).type || 'image/png',
          }
        } else if (s?.previewUrl) {
          const b = await blobFromUrl(s.previewUrl)
          if (b) snap.uploadedImages![key] = { filename: `${key}.png`, blob: b, mime: b.type || 'image/png' }
        }
      }
      for (const [key, list] of Object.entries(runMulti || {})) {
        const captured: SnapshotImage[] = []
        for (const item of (list as SlotItem[] || [])) {
          if (item?.file) {
            captured.push({ filename: (item.file as File).name, blob: item.file as File, mime: (item.file as File).type || 'image/png' })
          } else if (item?.previewUrl) {
            const b = await blobFromUrl(item.previewUrl)
            if (b) captured.push({ filename: `img-${captured.length}.png`, blob: b, mime: b.type || 'image/png' })
          }
        }
        if (captured.length) snap.multiUploadedImages![key] = captured
      }
      if (resultImages.length) {
        void persistGeneratedBlobs({
          jobId: taskId,
          toolKey: runToolKey,
          urls: resultImages,
          paramsSnapshot: snap,
          prompt: runPrompt,
          scalars: { ...runScalars } as Record<string, string | boolean>,
        })
      }
      return snap
    }
    const bindAbort = (ctrl: AbortController | null) => {
      abortByToolRef.current[runToolKey] = ctrl
      if (ctrl) abortByTaskRef.current[localTaskId] = ctrl
      else delete abortByTaskRef.current[localTaskId]
      if (activeToolKeyRef.current === runToolKey) abortRef.current = ctrl
    }

    setRunTaskId(localTaskId)
    // 一次提交 = 一条最近任务（批量多张结果都收进这一条，不拆成多条刷屏）
    // 只有真正进入 runGenerate（用户点了生成）才建条目；上传参数本身不会走到这里
    // 队列任务已有「排队中」历史条目，这里只升级为 running；新点的任务才新建条目
    if (!opts?.fromQueue) {
      const batchCountKey =
        runToolKey === 'face-upscale' ? 'images'
        : runToolKey === 'face-swap' ? 'poseBgImages'
        : runToolKey === 'outfit-change' ? 'personImages'
        : runToolKey === 'pose-transfer' ? 'poseImages'
        : null
      const batchCount = batchCountKey
        ? ((runMulti[batchCountKey] || []).filter((i: any) => i?.file).length)
        : 0
      const pendingEntry: LocalHistoryItem = {
        id: localTaskId,
        toolKey: runToolKey,
        images: [],
        createdAt: Date.now(),
        prompt: runPrompt,
        scalars: { ...runScalars },
        favorite: false,
        rating: 0,
        status: 'running',
        statusMessage: batchCount > 1 ? `处理中 0/${batchCount}` : undefined,
        // 生成中不写参考缩略，侧栏只显示「生成中」文字；成片到齐后再写 cover
        coverUrl: null,
        coverDataUrl: null,
        title: (() => {
          if (batchCount > 1) return `${tool.name} · ${batchCount} 张`
          const ar = String(runScalars.aspectRatio ?? '3:4')
          const poseCount = (runMulti.poseImages || []).length
          return `${ar} · ${poseCount > 0 ? poseCount + ' 个姿势' : '生成中…'}`
        })(),
      }
      setGenHistory((prev) => {
        const idx = prev.findIndex((h) => h.id === localTaskId)
        if (idx >= 0) {
          const next = prev.slice()
          next[idx] = {
            ...next[idx],
            ...pendingEntry,
            createdAt: next[idx].createdAt || pendingEntry.createdAt,
          }
          return next.slice(0, 100)
        }
        return [pendingEntry, ...prev].slice(0, 100)
      })
    } else {
      setGenHistory((prev) =>
        prev.map((h) =>
          h.id === localTaskId
            ? { ...h, status: 'running' as const, statusMessage: undefined }
            : h,
        ),
      )
    }

    try {
      // ===== 换衣 / 换脸（云端）：按所选 seedream 模型走已接好的 RunningHub AIGC 接口 =====
      // 旧链路是国内站 ComfyUI 工作流（rhWorkflows），模型下拉不参与请求；
      // 这里改走 /api/aigc/submit + poll，model 字段直接是所选模型的真实 slug，
      // 上传的槽位图按顺序进 imageUrls，与提示词里的 @图1 / @图2 / @图3 对应。
      if (isRhTool && (runToolKey === 'outfit-change' || runToolKey === 'face-swap')) {
        runCtrl = new AbortController()
        try {
        bindAbort(runCtrl)
        const plan = await buildCreativeAigcPlan({
          toolKey: runToolKey as 'outfit-change' | 'face-swap',
          slots: runSlots,
          multiSlots: runMulti,
          scalars: runScalars,
          // 两个工具的 toolRegistry.buildPrompt 恒返回 ""，界面提示词存在 scalars.prompt 里；
          // 必须读快照里的这一项，否则自动生成的 @图N 模板不会进入 AIGC 请求。
          prompt: String(runScalars.prompt ?? runPrompt ?? ''),
        })
        setRunStatus('上传参考图…')
        const uploaded = await uploadCreativeAigcFiles(plan.jobs, runCtrl.signal, (done, total) => {
          setRunStatus(`上传参考图 ${done}/${total}…`)
        })
        const walletKey = creativeAigcKey(loadRhConfig())
        const finalImages: string[] = []
        setRunOutputs(plan.jobs.map(() => ({ url: '', status: 'pending' as const, elapsed: 0 })))
        for (let i = 0; i < plan.jobs.length; i++) {
          if (runCtrl.signal.aborted) throw new DOMException('aborted', 'AbortError')
          const job = plan.jobs[i]
          const imageUrls = job.files.map((f) => uploaded.get(f) || '').filter(Boolean)
          if (!imageUrls.length) throw new Error('参考图上传失败，请重试')
          setRunOutputs((prev) => prev.map((it, idx) =>
            idx === i ? { url: '', status: 'processing' as const, elapsed: 0 } : it))
          setRunStatus(plan.jobs.length > 1
            ? `${plan.modelId} 生成中 ${i + 1}/${plan.jobs.length}…`
            : `${plan.modelId} 生成中…`)
          const urls = await runCreativeAigcJob({
            slug: plan.slug,
            prompt: job.prompt,
            imageUrls,
            resolution: plan.resolution,
            aspectRatio: plan.aspectRatio,
            page: runToolKey,
            apiKey: walletKey,
            signal: runCtrl.signal,
          })
          finalImages.push(...urls)
          if (i === 0) setRunUrl(urls[0])
          setRunOutputs((prev) => prev.map((it, idx) =>
            idx === i ? { url: urls[0], status: 'done' as const, elapsed: 0 } : it))
          setGenHistory((prev) => prev.map((h) => h.id === localTaskId
            ? { ...h, statusMessage: `生成中 ${finalImages.length}/${plan.jobs.length}` }
            : h))
        }
        if (!finalImages.length) throw new Error('未生成图片，请重试')
        setRunOutputs(finalImages.map((url) => ({ url, status: 'done' as const })))
        setRunUrl(finalImages[0])
        setRunStatus('已完成')
        const baseSnap: ParamsSnapshot = {
          toolKey: runToolKey,
          scalars: { ...runScalars },
          uploadedFilenames: {},
          multiUploadedFilenames: {},
          prompt: runPrompt,
        }
        setGenHistory((prev) => prev.map((h) => h.id === localTaskId ? {
          ...h,
          images: finalImages,
          paramsSnapshot: baseSnap,
          coverUrl: finalImages[0] || null,
          coverDataUrl: null,
          title: `${plan.modelId} · ${finalImages.length} 张`,
          status: 'succeeded' as const,
          statusMessage: undefined,
          hasResult: true,
          resultCount: finalImages.length,
        } : h))
        void persistHistoryDataUrls(localTaskId, finalImages, setGenHistory)
        void persistGeneratedBlobs({
          jobId: localTaskId,
          toolKey: runToolKey,
          urls: finalImages,
          paramsSnapshot: baseSnap,
          prompt: runPrompt,
          scalars: { ...runScalars },
          name: tool.name,
        })
        return
        } catch (e) {
          const raw = e instanceof Error ? e.message : String(e || '生成失败')
          const detail = /login_required|API Key\u4e0d\u5b58\u5728|\u767b\u5f55\u6001\u5df2\u8fc7\u671f|rh_login_required/i.test(raw)
            ? CREATIVE_AIGC_KEY_INVALID_HINT
            : raw
          throw new Error(AIGC_DIRECT_ERROR_PREFIX + detail)
        }
      }

      // 生成前兜底：
      // 1) 历史/素材库回填可能只有 previewUrl 没有 File → 先补成 File
      // 2) 本地已有预览但还没 serverUrl 的图，再补传到 Comfy
      // runninghub backend 不需要上传到 ComfyUI，直接用 File 对象
      // 优先用队列快照，避免 React setState 尚未刷进闭包
      let nextMulti = { ...runMulti }
      let nextSlots = { ...runSlots }
      const scalars = runScalars
      const multiSlots = runMulti
      const slots = runSlots
      const prompt = runPrompt

      // 先把「有预览无 File」的槽位补成真实 File（排队快照 / 历史回填常见）
      {
        const multiKeys = new Set([
          ...tool.fields.filter((x) => x.type === 'images').map((x) => x.key),
          ...Object.keys(nextMulti || {}),
        ])
        for (const key of multiKeys) {
          const list = nextMulti[key] || []
          if (!list.length) continue
          const healed: SlotItem[] = []
          for (let i = 0; i < list.length; i++) {
            healed.push(await ensureSlotItemFile(list[i], `${key}-${i + 1}.png`))
          }
          nextMulti = { ...nextMulti, [key]: healed }
        }
        const singleKeys = new Set([
          ...tool.fields.filter((x) => x.type === 'image').map((x) => x.key),
          ...Object.keys(nextSlots || {}),
        ])
        for (const key of singleKeys) {
          const healed = await ensureSlotStateFile(nextSlots[key], `${key}.png`)
          if (healed) nextSlots = { ...nextSlots, [key]: healed }
        }
      }

      if (!isRhTool) {
        for (const f of tool.fields.filter((x) => x.type === 'images')) {
          const list = nextMulti[f.key] || []
          const fixed: SlotItem[] = []
          for (const item of list) {
            // 仍无 file：可能预览已失效
            if (!item.file || item.file.size < 32) {
              // 有本地 Comfy 文件名可直接用，不必 File
              if (item.serverUrl && !/^https?:\/\//i.test(item.serverUrl) && !item.serverUrl.startsWith('blob:')) {
                fixed.push({ ...item, status: 'done' })
                continue
              }
              fixed.push({ ...item, status: 'error', serverUrl: undefined })
              continue
            }
            // 单/多图一致：不再信任旧 serverUrl，按当前 targetBaseUrl 重新上传
            try {
              const r = await uploadImageToComfy(item.file, targetBaseUrl)
              fixed.push({ ...item, serverUrl: r.filename, status: 'done' as const })
            } catch (e) {
              fixed.push({ ...item, serverUrl: undefined, status: 'error' as const })
              setRunError(`批量图上传失败：${e instanceof Error ? e.message : '未知错误'}`)
              throw e
            }
          }
          nextMulti = { ...nextMulti, [f.key]: fixed }
        }
      }
      // 排队任务用快照跑，绝不能把上传后的 serverUrl 写回用户正在编辑的表单
      if (!opts?.fromQueue && nextMulti !== multiSlots) setMultiSlots(nextMulti)

      if (!isRhTool) {
        for (const f of tool.fields.filter((x) => x.type === 'image')) {
          const s = nextSlots[f.key]
          if (!s) continue
          if (!s.file || s.file.size < 32) {
            // 已有本地文件名也可
            if (s.fileName && !/^https?:\/\//i.test(s.fileName)) {
              nextSlots = { ...nextSlots, [f.key]: { ...s, status: 'done' as const } }
            }
            continue
          }
          // 不再信任缓存的 fileName（可能是别的平台/上次 ComfyUI 启动时的名字）
          // 只要 file 在，就按当前 targetBaseUrl 重新上传，文件名才跟平台对得上
          try {
            const r = await uploadImageToComfy(s.file, targetBaseUrl)
            nextSlots = {
              ...nextSlots,
              [f.key]: { ...s, fileName: r.filename, status: 'done' as const },
            }
          } catch (e) {
            nextSlots = { ...nextSlots, [f.key]: { ...s, fileName: null, status: 'error' as const } }
            setRunError(`「${f.label}」上传失败：${e instanceof Error ? e.message : '未知错误'}`)
            throw e
          }
        }
      }
      if (!opts?.fromQueue && nextSlots !== slots) setSlots(nextSlots)

      // 用补传后的最新状态 + 本次任务 scalar 做校验（配饰开关关 → 不要求对应图）
      const missing = validateRequired(nextSlots, nextMulti, scalars)
      if (missing) throw new Error(`请先填写/上传「${missing}」`)

      // 收集上传后的文件名：关掉的配饰不传文件名（工作流侧用占位）
      // 排队任务用入队时的 scalars，避免用户改了下一单的配饰开关影响本任务
      const uploadedFilenames: Record<string, string> = {}
      for (const f of tool.fields.filter((x) => x.type === 'image')) {
        if (!isImageFieldNeeded(f.key, scalars)) continue
        const s = nextSlots[f.key]
        if (s?.status === 'done' && s.fileName) uploadedFilenames[f.key] = s.fileName
      }
      // 背景：未上传则用 public/defaults/bg.png 兜底（你工作流里的白底背景）
      {
        const s = nextSlots.bgImage
        if (s?.status === 'done' && s.fileName) {
          uploadedFilenames.bgImage = s.fileName
        } else {
          const defaultFile =
            (await fetchDefaultBackgroundFile()) || makeFallbackBackgroundFile()
          try {
            const r = await uploadImageToComfy(defaultFile, targetBaseUrl)
            uploadedFilenames.bgImage = r.filename
          } catch {
            // 上传失败也不阻塞：工作流侧已有占位逻辑
          }
        }
      }
      const multiUploadedFilenames: Record<string, string[]> = {}
      for (const f of tool.fields.filter((x) => x.type === 'images')) {
        multiUploadedFilenames[f.key] = (nextMulti[f.key] || []).filter((i) => i.serverUrl).map((i) => i.serverUrl as string)
      }

      // RunningHub backend：RH AI 应用（走 /api/aigc/ai-app/<slug> 路由，如换脸）
      if (isRhTool && tool.rhConfig?.aiApp && tool.rhConfig.aiAppSlug) {
        runCtrl = new AbortController()
        bindAbort(runCtrl)
        const slug = tool.rhConfig.aiAppSlug
        // 收集 run body：image 字段 → uploadAiAppMedia 换 fileName；text 字段直接读 scalars
        const runBody: Record<string, string> = {}
        const capturedFiles: Record<string, File> = {}
        for (const f of tool.fields) {
          if (f.type === 'image') {
            const s = nextSlots[f.key]
            const file = s?.file as File | undefined
            if (f.required && !file) throw new Error(`请上传「${f.label}」`)
            if (!file) continue
            setRunStatus(`上传${f.label}…`)
            try {
              // 超大分辨率（长边>8192 / 总像素>4000万）先收敛，避免上游直接拒图
              const prepared = await ensureImageWithinApiLimits(file, {
                nameHint: file.name || `${f.key}.jpg`,
              })
              const up = await uploadAiAppMedia(slug, prepared, 'image')
              if (!up.ok || !up.fileName) throw new Error(`${f.label}上传失败`)
              runBody[f.key] = up.fileName
              capturedFiles[f.key] = prepared
            } catch (e) {
              throw new Error(`「${f.label}」上传失败：${e instanceof Error ? e.message : '未知错误'}`)
            }
          } else if (f.type === 'text' || f.type === 'textarea') {
            const val = String(scalars[f.key] ?? '').trim()
            if (f.required && !val) throw new Error(`请填写「${f.label}」`)
            if (val) runBody[f.key] = val
          }
        }
        setRunStatus('提交中…')
        const startedAt = Date.now()
        const elapsedTimer = window.setInterval(() => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000)
        let res: AiAppRunResponse
        try {
          res = await callAiAppAndPoll(slug, runBody, { signal: runCtrl.signal, pollIntervalMs: 3000 })
        } finally {
          window.clearInterval(elapsedTimer)
        }
        if (res.state !== 'succeeded') {
          const msg = formatAiAppFailureMessage(res)
          if (res.error?.code === 'ABORTED') throw new Error('已取消')
          throw new Error(msg)
        }
        const finalImages = (res.outputs || res.results || []).filter((o) => o.type === 'image').map((o) => o.url)
        if (finalImages.length === 0) throw new Error('未生成图片，请重试')
        setRunOutputs(finalImages.map((url) => ({ url })))
        setRunUrl(finalImages[0])
        setRunStatus('已完成')
        const baseSnap = {
          toolKey: tool.toolKey, scalars: { ...scalars },
          uploadedFilenames: {}, multiUploadedFilenames: {}, prompt: '',
        }
        setGenHistory((prev) => prev.map((h) => h.id === localTaskId ? {
          ...h, images: finalImages, paramsSnapshot: baseSnap,
          coverUrl: finalImages[0] || null, title: tool.name,
          status: 'succeeded' as const,
        } : h))
        void persistHistoryDataUrls(localTaskId, finalImages, setGenHistory)
        // 异步：保存当时上传的 File blob 到快照，方便点历史回填
        void (async () => {
          const uploadedImages: Record<string, SnapshotImage> = {}
          for (const [key, file] of Object.entries(capturedFiles)) {
            uploadedImages[key] = { filename: file.name, blob: file, mime: file.type || 'image/png' }
          }
          const fullSnap: ParamsSnapshot = { ...baseSnap, uploadedImages }
          setGenHistory((prev) => prev.map((h) => (h.id === localTaskId ? { ...h, paramsSnapshot: fullSnap } : h)))
          await persistGeneratedBlobs({
            jobId: localTaskId,
            toolKey: tool.toolKey,
            urls: finalImages,
            paramsSnapshot: fullSnap,
            prompt: '',
            scalars: { ...scalars },
            name: tool.name,
          })
        })()
        return
      }

      // 高清放大走下方统一 rhWorkflows 路径（与姿势迁移/换装相同上传注入逻辑）
      // 不再单独 simple-run，避免和已跑通模块行为不一致

      // 其它 RunningHub 工具：无 rhWorkflows 的老批量逻辑（当前高清已不走这里）
      if (isRhTool && rhCfg && tool.rhConfig && !tool.rhConfig.rhWorkflows) {
        throw new Error(`「${tool.name}」暂未开通，请稍后再试或联系管理员`)
      }

      // 多输入节点工作流（姿势迁移/背景生成：多图一次提交，或批量字段循环）
      if (isRhTool && tool.rhConfig?.rhWorkflows) {
        runCtrl = new AbortController()
        bindAbort(runCtrl)
        // 背景生成用 bgMode；高清放大用 mode+personKey；其他用 modelVariant
        let variant = String(runScalars.bgMode || runScalars.modelVariant || '1')
        if (tool.toolKey === 'face-upscale') {
          const mode = String(runScalars.mode || 'upscale-only')
          // 当前脸部修复前端只开放通用版，旧缓存里的 personKey 不得改变本任务工作流。
          variant = mode === 'upscale-only' ? 'upscale-only' : 'face-generic'
        }
        if (tool.toolKey === 'outfit-change') {
          // multi / top / bottom 三个独立工作流
          const mode = String(runScalars.outfitMode || 'single')
          const part = String(runScalars.singlePart || 'top')
          variant = mode === 'multi' ? 'multi' : (part === 'bottom' ? 'bottom' : 'top')
        }
        if (tool.toolKey === 'outdoor-shoot') {
          // 云端模式：自由外景 single/multi；固定背景 fixed-single / fixed-multi
          const sceneMode = String(runScalars.outdoorSceneMode || 'free').toLowerCase()
          const isFixed = sceneMode === 'fixed' || sceneMode === 'fixed-bg' || sceneMode === 'fixed_background'
          const mode = String(runScalars.personMode || 'single')
          if (isFixed) {
            variant = mode === 'multi' ? 'fixed-multi' : 'fixed-single'
          } else {
            variant = mode === 'multi' ? 'multi' : 'single'
          }
        }
        // 兼容旧 key：normal → multi
        let wfDef0 = tool.rhConfig.rhWorkflows[variant]
        if (!wfDef0 && variant === 'multi') wfDef0 = tool.rhConfig.rhWorkflows['normal']
        if (!wfDef0) throw new Error('当前模式暂未开通，请换一种方式后再试')
        if (!String(wfDef0.workflowId || '').trim()) {
          if (tool.toolKey === 'outdoor-shoot') {
            throw new Error('外景该模式暂未开通，请先完善参考图与选项，或换一种方式生成')
          }
          if (tool.toolKey === 'person-three-view') {
            throw new Error('人物三视图云端暂未开通，请切换到本地后再试')
          }
          if (tool.toolKey === 'color-swap') {
            throw new Error('一键换色云端暂未开通，请切换到本地后再试')
          }
          const versionLabel =
            variant === 'multi' || variant === 'normal' ? '多件换装'
            : variant === 'top' ? '单件上装'
            : variant === 'bottom' ? '单件下装'
            : variant === 'precise' ? '精准换装'
            : variant === 'face-generic' ? '通用版本脸部修复'
            : variant === 'face-dingzhen' ? '丁真脸部修复'
            : variant === 'face-student' ? '初中生脸部修复'
            : variant === 'single' ? '外景单人'
            : `模式 ${variant}`
          throw new Error(`${versionLabel} 暂未开通，请换其他方式再试`)
        }
        // eslint-disable-next-line no-console
        console.log('[RH] rhWorkflows variant=', variant, 'workflowId=', wfDef0.workflowId, 'fields=', wfDef0.fields.map((f: any) => `${f.node}.${f.slot}`).join(','))
        // 若有字段没填 node/slot，运行前拉一次 schema 自动补齐（避免手错 nodeId）
        let wfDef = wfDef0
        let schemaFields: Array<{ node: string; slot: string; fieldType: string; label?: string; required?: boolean }> | null = null
        const needProbe = wfDef.fields.some((f: any) => !f.node || !f.slot)
        // 工作流若含 RHSettingsNode（base_url/apiKey），即使 fields 已配齐也要拉 schema 自动注入
        const alreadyHasSettings = wfDef.fields.some((f: any) =>
          f.fixedValue === 'CN_NODE_BASE_URL' || f.fixedValue === 'CN_WALLET_KEY' ||
          f.fixedValue === 'AUTO_BASE_URL' || f.fixedValue === 'AUTO_API_KEY' ||
          f.slot === 'base_url' || f.slot === 'apiKey'
        )
        // 高清放大 / 姿势迁移：纯 RH 币工作流，禁止额外注入钱包 Settings 节点；但字段缺失时仍允许探测补齐
        // 新版棚拍已提供完整、确认过的节点契约；禁止 schema 自动追加旧设置节点。
        const skipSettingsInject = tool.toolKey === 'face-upscale' || tool.toolKey === 'pose-transfer' || tool.toolKey === 'product-shoot'
        // 三种换装均已按 RunningHub 发布工作流锁定节点，不再用不稳定的 schema 探测结果修改字段。
        const forceSchemaValidate = false
        if (needProbe || forceSchemaValidate || (!alreadyHasSettings && !skipSettingsInject)) {
          setRunStatus(needProbe ? '准备生成参数…' : '检查云端配置…')
          const schema = await fetchWorkflowSchema(rhBaseUrl, rhApiKey, wfDef0.workflowId)
          if (schema && Array.isArray(schema.fields) && schema.fields.length > 0) {
            schemaFields = schema.fields as Array<{ node: string; slot: string; fieldType: string; label?: string; required?: boolean }>
            if (needProbe) {
              const imgs = schemaFields.filter((f) => f.fieldType === 'IMAGE')
              const txts = schemaFields.filter((f) => f.fieldType !== 'IMAGE')
              const patched = wfDef0.fields.map((f) => {
                if (f.node && f.slot) return f
                if (f.isText) {
                  const label = String((f as any).label || (f as any).fieldKey || '').toLowerCase()
                  const pickIndex = txts.findIndex((x) => {
                    const hay = `${x.node} ${x.slot} ${x.label || ''}`.toLowerCase()
                    if (/重绘|redraw|denoise|strength|幅度/.test(label)) return /value|strength|denoise|redraw|重绘|幅度/.test(hay)
                    return true
                  })
                  const pick = pickIndex >= 0 ? txts.splice(pickIndex, 1)[0] : txts.shift()
                  if (!pick) return { ...f, disabled: true }
                  return { ...f, node: pick.node, slot: pick.slot }
                }
                const pick = imgs.shift()
                return pick ? { ...f, node: pick.node, slot: pick.slot } : f
              })
              wfDef = { ...wfDef0, fields: patched }
            }
            // 只丢掉「明确不存在」的可选文本节点（典型：旧 #139.resolution）
            // 绝不能因 schema 不完整误删 73/133/176 等图片必填槽
            if (forceSchemaValidate) {
              const alive = new Set(schemaFields.map((f) => `${String(f.node)}::${String(f.slot)}`))
              const aliveNodes = new Set(schemaFields.map((f) => String(f.node)))
              const keepImageKeys = new Set([
                'personImages', 'topImage', 'bottomImage', 'prompt',
              ])
              const beforeN = wfDef.fields.length
              const kept = wfDef.fields.filter((f: any) => {
                const node = String(f.node || '')
                const slot = String(f.slot || '')
                const key = String(f.fieldKey || '')
                if (!node) return false
                // 图片/主文案槽：始终保留（用户已确认 73/133/176）
                if (keepImageKeys.has(key) || f.multi) return true
                // 密钥注入：节点还在就留
                if (f.fixedValue) {
                  return aliveNodes.size === 0 || aliveNodes.has(node) || alive.has(`${node}::${slot}`)
                }
                // 文本可选（清晰度等）：schema 能对上才留；对不上就丢，防 803
                if (f.isText) {
                  if (alive.size === 0 && aliveNodes.size === 0) return true
                  if (slot && alive.has(`${node}::${slot}`)) return true
                  if (aliveNodes.has(node) && /prompt|text|value/i.test(slot)) return true
                  // 明确的 resolution 且节点不在 → 丢
                  if (/resolution/i.test(slot) || /resolution/i.test(key)) return false
                  return aliveNodes.has(node)
                }
                return true
              })
              if (kept.length !== beforeN) {
                // eslint-disable-next-line no-console
                console.warn(
                  '[RH][outfit-change] dropped missing-node fields',
                  wfDef.fields
                    .filter((f: any) => !kept.includes(f))
                    .map((f: any) => `${f.node}.${f.slot}(${f.fieldKey || ''})`)
                    .join(', '),
                )
                wfDef = { ...wfDef, fields: kept }
              }
            }
          }
        }
        // 自动注入 RHSettingsNode：仅当 schema 真的返回了 base_url/apiKey 字段时才注入
        // 禁止兜底节点号 93 —— 换装等工作流没有该节点，硬注会 803 NODE_INFO_MISMATCH node_not_found
        if (!alreadyHasSettings && !skipSettingsInject && schemaFields && schemaFields.length > 0) {
          const settingsSlots = new Set(['base_url', 'apiKey', 'api_key', 'apikey'])
          const settingsFromSchema = schemaFields.filter((f) => settingsSlots.has(String(f.slot || '')) && f.node)
          if (settingsFromSchema.length > 0) {
            const extra = settingsFromSchema.map((f) => {
              const slot = String(f.slot)
              const isKey = /apikey/i.test(slot) || slot === 'api_key'
              return {
                node: String(f.node),
                slot,
                fieldKey: isKey ? '__node_key' : '__node_base',
                isText: true as const,
                fixedValue: isKey ? 'CN_WALLET_KEY' : 'CN_NODE_BASE_URL',
              }
            })
            const seen = new Set(wfDef.fields.map((f: any) => `${f.node}::${f.slot}`))
            const merged = [...wfDef.fields]
            for (const e of extra) {
              const k = `${e.node}::${e.slot}`
              if (seen.has(k)) continue
              seen.add(k)
              merged.push(e as any)
            }
            wfDef = { ...wfDef, fields: merged }
            // eslint-disable-next-line no-console
            console.log('[RH] auto-inject settings from schema', extra.map((e) => `${e.node}.${e.slot}`).join(', '))
          }
        }
        // 换装密钥兜底：单件上装使用 #195，单件下装使用 #162，多件使用 #30。
        if (tool.toolKey === 'outfit-change') {
          const outfitModeNow = String(runScalars.outfitMode || 'single')
          const singlePartNow = String(runScalars.singlePart || 'top')
          const methodNow = outfitModeNow === 'multi' ? 'multi' : (singlePartNow === 'bottom' ? 'bottom' : 'top')
          const must = methodNow === 'top'
            ? [
                { node: '195', slot: 'base_url', fieldKey: '__node_base', isText: true as const, fixedValue: 'CN_NODE_BASE_URL' },
                { node: '195', slot: 'apiKey', fieldKey: '__node_key', isText: true as const, fixedValue: 'CN_WALLET_KEY' },
              ]
            : methodNow === 'multi'
            ? [
                { node: '30', slot: 'apiKey', fieldKey: '__node_key', isText: true as const, fixedValue: 'CN_WALLET_KEY' },
              ]
            : [
                { node: '162', slot: 'apiKey', fieldKey: '__node_key', isText: true as const, fixedValue: 'CN_WALLET_KEY' },
              ]
          const seen = new Set(wfDef.fields.map((f: any) => `${f.node}::${f.slot}`))
          const merged = [...wfDef.fields]
          for (const e of must) {
            const k = `${e.node}::${e.slot}`
            if (seen.has(k)) continue
            seen.add(k)
            merged.push(e as any)
          }
          // 单件新工作流均去掉误注入的旧 #76，避免 NODE_INFO_MISMATCH。
          const cleaned = merged.filter((f: any) => String(f.node) !== '76')
          wfDef = { ...wfDef, fields: cleaned }
          // eslint-disable-next-line no-console
          console.log(
            '[RH][outfit-change] ensure wallet settings',
            methodNow,
            cleaned
              .filter((f: any) => f.fixedValue === 'CN_WALLET_KEY' || f.fixedValue === 'CN_NODE_BASE_URL')
              .map((f: any) => `${f.node}.${f.slot}=${f.fixedValue || ''}`)
              .join(', '),
          )
        }

        // 收集每个字段的 File（图片）或字符串（文本）
        const fieldFiles: Record<string, File | undefined> = {}
        const textInputs: RhInput[] = []
        for (const f of wfDef.fields) {
          if ((f as any).disabled) continue
          const key = f.fieldKey
          // fixedValue：固定值字段（如 RHSettingsNode 的 base_url/apiKey），直接注入不走 UI
          const fixed = (f as any).fixedValue as string | undefined
          if (fixed) {
            let v = fixed
            if (fixed === 'AUTO_BASE_URL') v = rhBaseUrl
            else if (fixed === 'AUTO_API_KEY') v = rhApiKey
            else if (fixed === 'CN_WALLET_KEY') v = getActiveWalletKey(rhCfg!)
            else if (fixed === 'CN_NODE_BASE_URL') v = getRhNodeBaseUrl(rhCfg!)
            else if (fixed === 'AI_NODE_BASE_URL') v = getAiNodeBaseUrl()
            else if (fixed === 'AI_WALLET_KEY') v = getAiWalletKey(rhCfg!)
            if (typeof v === 'boolean') {
              textInputs.push({ node: f.node, slot: f.slot, value: v })
              continue
            }
            if (!String(v || '').trim()) {
              const missing = fixed === 'CN_WALLET_KEY' ? '国内站钱包 API Key' : '云端账号配置'
              throw new Error(`缺少${missing}，请先到「API 设置 → RunningHub」补全后再生成`)
            }
            // eslint-disable-next-line no-console
            console.log('[RH] inject', f.node, f.slot, '=', fixed === 'CN_WALLET_KEY' || /api.?key/i.test(String(f.slot)) ? '<configured>' : v)
            textInputs.push({ node: f.node, slot: f.slot, value: v })
            continue
          }
          if (f.isText) {
            if (typeof runScalars[key] === 'boolean') {
              textInputs.push({ node: f.node, slot: f.slot, value: Boolean(runScalars[key]) })
              continue
            }
            const val = String(runScalars[key] ?? '').trim()
            // 棚拍与固定背景云端图片模型只接受小写 1k/2k/4k；UI 展示值是 1K/2K/4K。
            // 异常值统一回退 2k，避免任务 SUCCESS 但没有成片。
            const isFixedOutdoorCloud =
              tool.toolKey === 'outdoor-shoot' &&
              ['fixed', 'fixed-bg', 'fixed_background'].includes(String(runScalars.outdoorSceneMode || '').toLowerCase())
            if ((tool.toolKey === 'product-shoot' || isFixedOutdoorCloud) && key === 'resolution') {
              const normalized = val.toLowerCase()
              const resolution = normalized === '1k' || normalized === '4k' ? normalized : '2k'
              textInputs.push({ node: f.node, slot: f.slot, value: resolution })
              continue
            }
            // 可选文本没填就不传，避免覆盖工作流默认值
            if (!val) continue
            // 重绘幅度等数值字段：传 number，避免 easy float 收到字符串异常
            if (key === 'redrawStrength' || f.slot === 'value' && /redraw|denoise|float|strength/i.test(String(f.label || key))) {
              const n = Number(val)
              if (Number.isFinite(n)) {
                const clamped = key === 'redrawStrength'
                  ? (variant === 'face-dingzhen'
                    ? Math.min(0.7, Math.max(0.4, Math.round(n * 100) / 100))
                    : Math.min(0.4, Math.max(0.2, Math.round(n * 100) / 100)))
                  : n
                textInputs.push({ node: f.node, slot: f.slot, value: clamped })
                continue
              }
            }
            textInputs.push({ node: f.node, slot: f.slot, value: val })
            continue
          }
          const mergedSlot = nextSlots[key]
          const multiList = nextMulti[key] || []
          let file: File | undefined
          if (mergedSlot?.file) file = mergedSlot.file as File
          else if (Array.isArray(multiList) && multiList[0]?.file) file = multiList[0].file as File
          if (!file) {
            const s = slots[key]
            if (s?.file) file = s.file as File
          }
          // 外景人物图的真实来源取决于单人/多人模式：多人统一保存在 multiSlots.poseImages，
          // 必须等下方外景专用映射后再校验，不能在这里按单图槽提前拦截。
          const deferOutdoorPersonValidation =
            tool.toolKey === 'outdoor-shoot' &&
            ['poseImage', 'poseImage1', 'poseImage2', 'poseImage3'].includes(String(key))
          if (!file && !f.optional && !deferOutdoorPersonValidation) {
            throw new Error(`请上传${f.label || key}`)
          }
          if (file) fieldFiles[key] = file
        }
        // 棚拍：
        // 1) 背景没传就用默认白底
        // 2) 可选配饰（背包/帽子/鞋子/下装）没上传 → 只关对应开关，不删工作流节点
        //    这样工作流里「无背包」等提示词分支会保留
        // 3) 没上传的可选配饰图不提交；开关节点始终提交 true/false
        if (tool.toolKey === 'product-shoot') {
          if (!getActiveWalletKey(rhCfg!)) {
            throw new Error('国内站钱包 Key 缺失，请到「API 设置 → RunningHub」填写')
          }
          if (!fieldFiles.bgImage) {
            const defaultFile =
              (await fileFromPublicUrl('/defaults/bg.png', 'default-bg')) ||
              (await fetchDefaultBackgroundFile()) ||
              makeFallbackBackgroundFile()
            fieldFiles.bgImage = defaultFile
          }

          const accessoryPairs: Array<[string, string]> = [['outfitImage', 'hasOutfit']]

          const setSwitchValue = (swKey: string, on: boolean) => {
            const swField = (wfDef.fields || []).find(
              (f: any) => f.isText && String(f.fieldKey || '') === swKey,
            )
            if (!swField) return
            const idx = textInputs.findIndex(
              (t) => String(t.node) === String(swField.node) && String(t.slot) === String(swField.slot),
            )
            if (idx >= 0) textInputs[idx] = { ...textInputs[idx], value: on }
            else textInputs.push({ node: swField.node, slot: swField.slot, value: on })
          }

          // 最新 API 没有帽子/鞋子/背包图片节点，三者只通过 GroupSwitcher 分支控制。
          // 丢弃旧表单残留图片，避免把不存在的节点提交到云端。
          delete fieldFiles.hatImage
          delete fieldFiles.shoesImage
          delete fieldFiles.bagImage

          const switchPatch: Record<string, boolean> = {}
          for (const [fileKey, swKey] of accessoryPairs) {
            const hasFile = Boolean(fieldFiles[fileKey])
            // 没图：关开关，并确保不提交该配饰图
            if (!hasFile) delete fieldFiles[fileKey]
            switchPatch[swKey] = hasFile
            setSwitchValue(swKey, hasFile)
          }
          const switchOnlyPairs: Array<[string, string]> = [
            ['hasHat', 'hasHat'],
            ['hasShoes', 'hasShoes'],
            ['hasBag', 'hasBag'],
          ]
          for (const [switchKey, scalarKey] of switchOnlyPairs) {
            const enabled = scalars[scalarKey] !== false
            switchPatch[switchKey] = enabled
            setSwitchValue(switchKey, enabled)
          }
          // 上装：有 styleImage 才开 hasTop（有字段时）
          if ((wfDef.fields || []).some((f: any) => f.isText && f.fieldKey === 'hasTop')) {
            const hasTop = Boolean(fieldFiles.styleImage)
            switchPatch.hasTop = hasTop
            setSwitchValue('hasTop', hasTop)
          }

          // 同步到当前 scalars，避免 UI/历史里开关状态和实际提交不一致
          setScalars((prev) => ({ ...prev, ...switchPatch }))

          // 可选配饰图：没上传就不进 fields；开关/固定值/必填图始终保留（不删节点映射）
          wfDef = {
            ...wfDef,
            fields: (wfDef.fields || []).filter((f: any) => {
              if (f.isText || f.fixedValue) return true
              if (String(f.fieldKey || '') === 'bgImage') return true
              if (!f.optional) return true
              return Boolean(fieldFiles[String(f.fieldKey || '')])
            }),
          }

          // eslint-disable-next-line no-console
          console.log(
            '[RH][product-shoot] accessories',
            accessoryPairs
              .map(([fileKey, swKey]) => `${swKey}=${switchPatch[swKey] ? 'on' : 'off'}${fieldFiles[fileKey] ? '+img' : ''}`)
              .join(', '),
          )
        }

        // 一键换色云端：/run/workflow/2089644463051329538
        // 字段与本地一致：待换色 #37、参考色 #48、补充提示词 #60。
        // 云端工作流已经发布，只提交节点参数，不能用本地工作流覆盖它。
        if (tool.toolKey === 'color-swap') {
          if (!fieldFiles.garmentImage) {
            const f =
              (nextSlots.garmentImage?.file as File | undefined) ||
              (slots.garmentImage?.file as File | undefined)
            if (f) fieldFiles.garmentImage = f
          }
          if (!fieldFiles.colorRefImage) {
            const f =
              (nextSlots.colorRefImage?.file as File | undefined) ||
              (slots.colorRefImage?.file as File | undefined)
            if (f) fieldFiles.colorRefImage = f
          }
          if (!fieldFiles.garmentImage) throw new Error('请上传待换色款式图')
          if (!fieldFiles.colorRefImage) throw new Error('请上传参考色图片')

          wfDef = {
            ...wfDef,
            workflowId: String(wfDef.workflowId || COLOR_SWAP_CLOUD_WORKFLOW_ID),
            fields: (wfDef.fields || []).filter((f: any) =>
              ['garmentImage', 'colorRefImage', 'prompt'].includes(String(f.fieldKey || '')),
            ),
          } as any

          // eslint-disable-next-line no-console
          console.log(
            '[RH][color-swap] cloud',
            'workflowId=',
            wfDef.workflowId,
            'garment=',
            Boolean(fieldFiles.garmentImage),
            'colorRef=',
            Boolean(fieldFiles.colorRefImage),
          )
        }

        // 人物三视图云端：/run/workflow/2091770670542843905
        // UI 服装在 multiSlots.outfitImages，拆到节点 3/4/11；可选比例图 #8；钱包 Key #13。
        // 云端工作流已经发布，只提交明确的节点参数，不能用本地工作流覆盖它。
        if (tool.toolKey === 'person-three-view') {
          if (!fieldFiles.personImage) {
            const f =
              (nextSlots.personImage?.file as File | undefined) ||
              (slots.personImage?.file as File | undefined)
            if (f) fieldFiles.personImage = f
          }
          if (!fieldFiles.personImage) throw new Error('请上传人物形象图')

          if (!fieldFiles.ratioImage) {
            const f =
              (nextSlots.ratioImage?.file as File | undefined) ||
              (slots.ratioImage?.file as File | undefined)
            if (f) fieldFiles.ratioImage = f
          }
          if (!fieldFiles.ratioImage) delete fieldFiles.ratioImage

          const outfitFiles = (nextMulti.outfitImages || [])
            .map((i: SlotItem) => i?.file)
            .filter(Boolean) as File[]
          const outfitKeys = ['outfitImage1', 'outfitImage2', 'outfitImage3'] as const
          for (const k of outfitKeys) delete fieldFiles[k]
          outfitFiles.slice(0, 3).forEach((f, i) => {
            fieldFiles[outfitKeys[i]] = f
          })

          const keepKeys = new Set<string>([
            'personImage',
            '__node_key',
          ])
          if (fieldFiles.ratioImage) keepKeys.add('ratioImage')
          outfitFiles.slice(0, 3).forEach((_, i) => keepKeys.add(outfitKeys[i]))

          wfDef = {
            ...wfDef,
            workflowId: String(wfDef.workflowId || PERSON_THREE_VIEW_CLOUD_WORKFLOW_ID),
            fields: (wfDef.fields || []).filter((f: any) => keepKeys.has(String(f.fieldKey || ''))),
          } as any

          // eslint-disable-next-line no-console
          console.log(
            '[RH][person-three-view] cloud',
            'workflowId=',
            wfDef.workflowId,
            'person=',
            Boolean(fieldFiles.personImage),
            'ratio=',
            Boolean(fieldFiles.ratioImage),
            'outfits=',
            outfitFiles.length,
          )
        }

        // 外景云端：自由外景与固定背景单人/多人均直接提交已发布工作流节点。
        if (tool.toolKey === 'outdoor-shoot') {
          const sceneMode = String(scalars.outdoorSceneMode || 'free').toLowerCase()
          const isFixed =
            sceneMode === 'fixed' || sceneMode === 'fixed-bg' || sceneMode === 'fixed_background'
          if (!fieldFiles.sceneImage) throw new Error('请上传主参考图')

          const personMode =
            String(scalars.personMode || 'single').toLowerCase() === 'multi' ? 'multi' : 'single'

          if (isFixed) {
            if (personMode === 'multi') {
              const people = (nextMulti.poseImages || [])
                .map((i: SlotItem) => i?.file)
                .filter(Boolean) as File[]
              if (people.length < 2 || people.length > 3) {
                throw new Error('固定背景多人请上传 2～3 张替换人物')
              }
              const detailFiles = (nextMulti.detailImages || [])
                .map((i: SlotItem) => i?.file)
                .filter(Boolean) as File[]

              fieldFiles.poseImage1 = people[0]
              fieldFiles.poseImage2 = people[1]
              if (people[2]) fieldFiles.poseImage3 = people[2]
              if (detailFiles[0]) fieldFiles.detailImage1 = detailFiles[0]
              if (detailFiles[1]) fieldFiles.detailImage2 = detailFiles[1]
              if (detailFiles[2]) fieldFiles.detailImage3 = detailFiles[2]

              wfDef = {
                ...wfDef,
                workflowId: String(wfDef.workflowId || OUTDOOR_FIXED_MULTI_CLOUD_WORKFLOW_ID),
                fields: (wfDef.fields || []).filter((f: any) => (
                  f.isText || f.fixedValue || !f.optional || Boolean(fieldFiles[String(f.fieldKey || '')])
                )),
              } as any

              const settingsNode = '33'
              const hasKey = textInputs.some(
                (t) => String(t.node) === settingsNode && String(t.slot) === 'apiKey',
              )
              if (!hasKey) {
                const k = getActiveWalletKey(rhCfg!)
                if (!String(k || '').trim()) {
                  throw new Error('固定背景多人缺少国内站钱包 Key，请到「API 设置 → RunningHub」填写')
                }
                textInputs.push({ node: settingsNode, slot: 'apiKey', value: k })
              }
              console.log(
                '[RH][outdoor-shoot] fixed-cloud-multi',
                'workflowId=', wfDef.workflowId,
                'people=', people.length,
                'details=', detailFiles.length,
                'optionalImages=', {
                  detailImage1: Boolean(fieldFiles.detailImage1),
                  detailImage2: Boolean(fieldFiles.detailImage2),
                  detailImage3: Boolean(fieldFiles.detailImage3),
                  poseImage3: Boolean(fieldFiles.poseImage3),
                },
                'submittedResolution=', textInputs.find((t) => String(t.node) === '35' && String(t.slot) === 'resolution')?.value || '2k',
                'submittedFields=', wfDef.fields.map((f: any) => `${f.node}.${f.slot}`).join(','),
                'fields=', wfDef.fields.map((f: any) => `${f.node}.${f.slot}(${f.fieldKey || ''})`).join(','),
              )
            } else {
            const one =
              fieldFiles.poseImage ||
              (nextMulti.poseImages || []).map((i: SlotItem) => i?.file).filter(Boolean)[0] ||
              (slots.poseImage?.file as File | undefined)
            if (!one) throw new Error('请上传替换人物')
            fieldFiles.poseImage = one as File
            wfDef = {
              ...wfDef,
              workflowId: String(wfDef.workflowId || OUTDOOR_FIXED_SINGLE_CLOUD_WORKFLOW_ID),
              fields: (wfDef.fields || []).filter((f: any) => (
                f.isText || f.fixedValue || !f.optional || Boolean(fieldFiles[String(f.fieldKey || '')])
              )),
              workflowOverride: buildOutdoorFixedSingleCloudWorkflow({
                uploadedFilenames: {
                  sceneImage: 'scene-input.png',
                  poseImage: 'person-input.png',
                  ...(fieldFiles.expressionImage ? { expressionImage: 'expression-input.png' } : {}),
                  ...(fieldFiles.detailImage ? { detailImage: 'detail-input.png' } : {}),
                },
                scalars,
                apiKey: 'CLOUD_OVERRIDE_PLACEHOLDER',
              }),
            } as any

            // 固定背景新版工作流只提供 24.apiKey，不额外注入 base_url。
            const seenFixed = new Set((wfDef.fields || []).map((f: any) => `${f.node}::${f.slot}`))
            const ensureFixed = (
              node: string,
              slot: string,
              fieldKey: string,
              fixedValue: string,
            ) => {
              const k = `${node}::${slot}`
              if (seenFixed.has(k)) return
              seenFixed.add(k)
              wfDef.fields = [
                ...(wfDef.fields || []),
                { node, slot, fieldKey, isText: true, fixedValue } as any,
              ]
            }
            ensureFixed(OUTDOOR_FIXED_SINGLE_CLOUD_META.settingsNode, 'apiKey', '__node_key', 'CN_WALLET_KEY')

            const settingsNode = OUTDOOR_FIXED_SINGLE_CLOUD_META.settingsNode
            const hasKeyFixed = textInputs.some(
              (t) => String(t.node) === settingsNode && String(t.slot) === 'apiKey',
            )
            if (!hasKeyFixed) {
              const k = getActiveWalletKey(rhCfg!)
              if (!String(k || '').trim()) {
                throw new Error('固定背景单人缺少国内站钱包 Key，请到「API 设置 → RunningHub」填写')
              }
              textInputs.push({
                node: settingsNode,
                slot: 'apiKey',
                value: k,
              })
            }

            // eslint-disable-next-line no-console
            console.log(
              '[RH][outdoor-shoot] fixed-cloud-single',
              'workflowId=', wfDef.workflowId,
              'optionalImages=', {
                expressionImage: Boolean(fieldFiles.expressionImage),
                detailImage: Boolean(fieldFiles.detailImage),
              },
              'submittedResolution=', textInputs.find((t) => String(t.node) === '16' && String(t.slot) === 'resolution')?.value || '2k',
              'submittedFields=', wfDef.fields.map((f: any) => `${f.node}.${f.slot}`).join(','),
              'fields=',
              wfDef.fields.map((f: any) => `${f.node}.${f.slot}(${f.fieldKey || ''})`).join(','),
            )
            }
          } else {
            const multiPeople = (nextMulti.poseImages || [])
              .map((i: SlotItem) => i?.file)
              .filter(Boolean) as File[]
            let people: File[] = []
            if (personMode === 'multi') {
              people = multiPeople.slice(0, 3)
              if (people.length < 2) throw new Error('多人模式请上传 2～3 张替换人物')
            } else {
              const one =
                fieldFiles.poseImage ||
                multiPeople[0] ||
                (slots.poseImage?.file as File | undefined)
              if (!one) throw new Error('请上传替换人物')
              people = [one]
            }

            // 这份单人/多人共用工作流始终连接 26/27/113。
            // 未使用的槽必须覆盖为空白图，不能重复真人，也不能沿用工作流导出时的示例人物。
            const emptyPerson = makeFallbackBackgroundFile()
            fieldFiles.poseImage = people[0]
            fieldFiles.poseImage2 = people[1] || emptyPerson
            fieldFiles.poseImage3 = people[2] || emptyPerson

            // 直接提交新版 RH API 节点，不再用本地工作流生成 override。
            // 当前发布版本只有 82.prompt 一个图片类型入口。
            const typeKey = String(scalars.outdoorType || 'xiaohongshu')
            const typePrompts: Record<string, string> = {
              xiaohongshu: '小红书种草照片，iphone 17 pro拍摄真实照片',
              tmall: '天猫童装旗舰店主图，',
              'creative-poster': '童装创意海报大片，',
            }
            const typeDirectPrompts: Record<string, string> = {
              xiaohongshu: '生活化、真实手机摄影、自然光感、弱商业排版、像真实小红书种草照片。',
              tmall: '电商主图构图、主体突出、背景干净、商品展示清晰、适合天猫童装旗舰店主图。',
              'creative-poster': '品牌广告摄影、视觉冲击、大片构图、商业海报质感、适合童装创意海报大片。',
            }
            const typeDirectPrompt = typeDirectPrompts[typeKey] || typeDirectPrompts.xiaohongshu
            const isFullBody = !(
              scalars.fullBody === false ||
              String(scalars.fullBody).toLowerCase() === 'false' ||
              String(scalars.fullBody).toLowerCase() === 'half'
            )
            const compositionDirectPrompt = isFullBody
              ? '严格全身构图，人物从头到脚完整出现，不能裁切头部或双脚。'
              : '严格半身构图，画面裁切至腰部或胸部，禁止出现完整双腿和全身构图。'
            const wantsText = String(scalars.withText || 'no').toLowerCase() === 'yes'
            const requestedText = String(scalars.textContent || '').trim()
            const textGuardPrompt = wantsText
              ? '画面需要包含清晰、自然、适合版式的中文短标题或卖点文字。'
              : '严格禁止画面出现任何文字、标题、字幕、Logo、水印、字母或数字。'
            const textContentPrompt = wantsText
              ? (requestedText || `请生成适合${typePrompts[typeKey] || typePrompts.xiaohongshu}的简短中文标题，文字少而清晰。`)
              : ''
            const personImageNames = people.map((_, index) => `图${index + 2}`)
            const personList = personImageNames.join('、')
            const personCountPrompt = `严格保持图1中的${people.length}人构图，最终只能生成${people.length}个人。仅${personList}是人物参考，其余纯白占位图不是人物，不得分析、描述或生成。`
            const poseFromPerson = String(scalars.poseSource || 'scene').toLowerCase() === 'person'
            const poseSwitcherValue = !poseFromPerson
            const poseControlPrompt = poseFromPerson
              ? '姿势来源固定为图2（替换人物1）：严格采用图2的身体朝向、头部方向、四肢动作和重心；图1只参考场景，不得沿用图1人物姿势。'
              : `姿势来源固定为图1（主参考图）：严格锁定图1中${people.length}个人物各自的身体朝向、头部方向、四肢动作、站位关系和重心。${personList}只提供人物形象、服装与配饰，禁止分析、描述或沿用其中任何姿势。`
            const openerPrompt = poseFromPerson
              ? '姿势唯一来源为替换人物参考图：严格采用图2（替换人物1）的身体朝向、头部方向、四肢动作和重心；图1只提供场景、背景、构图环境和光影参考，不提供人物姿势。'
              : `姿势唯一来源为图1（主参考图）：严格锁定图1中${people.length}个人物各自的身体朝向、头部方向、四肢动作、站位关系和重心。图2、图3、图4仅提供人物形象、服装和配饰，不得从这些图片推断、复制或改写人物姿势。`
            const personAnalysisPrompt = poseFromPerson
              ? `第二步（人物参考图分析）：分析${personList}中的人物形象、服装和配饰，并只分析图2的姿势作为唯一姿势参考。人物总数固定为${people.length}人；纯白占位图不是人物，必须忽略。${poseControlPrompt}`
              : `第二步（人物参考图分析）：只分析${personList}中的人物形象、服装和配饰，严禁分析人物姿势。人物总数固定为${people.length}人；纯白占位图不是人物，必须忽略。${poseControlPrompt}`
            const personFusionPrompt = `第三步：只将${personList}中的${people.length}个人物放入图1场景。${poseControlPrompt}最终只能出现${people.length}个人，不得新增、复制或补充人物。`
            const userPrompt = String(scalars.prompt || '').trim()
            const typeInputs: Array<{ node: string; slot: string; value: string | boolean | number }> = [
              { node: '82', slot: 'prompt', value: typePrompts[typeKey] || typePrompts.xiaohongshu },
              { node: '93', slot: 'prompt', value: personAnalysisPrompt },
              { node: '95', slot: 'prompt', value: personFusionPrompt },
              { node: '42', slot: 'prompt', value: openerPrompt },
              { node: '6', slot: 'prompt', value: textGuardPrompt },
              { node: '56', slot: 'prompt', value: `${typeDirectPrompt}${compositionDirectPrompt}${personCountPrompt}${poseControlPrompt}${userPrompt}` },
              { node: '68', slot: 'boolean', value: poseSwitcherValue },
              { node: '74', slot: 'boolean', value: wantsText },
              // Group A 是半身，Group B 是全身，因此半身=true、全身=false。
              { node: '107', slot: 'prompt', value: `${typeDirectPrompt}${compositionDirectPrompt}${personFusionPrompt}${poseControlPrompt}${textGuardPrompt}` },
              { node: '110', slot: 'boolean', value: !isFullBody },
              { node: '80', slot: 'prompt', value: textContentPrompt },
              { node: '121', slot: 'value', value: Number(scalars.brightness ?? 1) },
              { node: '122', slot: 'value', value: Number(scalars.contrast ?? 1) },
              { node: '123', slot: 'value', value: Number(scalars.saturation ?? 1) },
              { node: '125', slot: 'aspectRatio', value: String(scalars.aspectRatio || '3:4') },
              { node: '125', slot: 'resolution', value: String(scalars.resolution || '2K').toLowerCase() },
            ]
            for (const input of typeInputs) {
              for (let i = textInputs.length - 1; i >= 0; i -= 1) {
                const current = textInputs[i]
                if (String(current.node) === input.node && String(current.slot) === input.slot) textInputs.splice(i, 1)
              }
              if (input.node === '121' || input.node === '122' || input.node === '123') {
                if (!Number.isFinite(input.value as number)) input.value = 1
              }
              textInputs.push(input)
            }

            // 记录最终有效提示节点，便于核对 UI 选择是否真正到达 RunningHub；不记录任何 Key。
            console.log('[RH][outdoor-shoot] free-cloud effective', {
              type: typeKey,
              composition: isFullBody ? 'full' : 'half',
              textMode: wantsText ? 'with-text' : 'without-text',
              poseSource: poseFromPerson ? 'person-1' : 'scene',
              poseSwitcherValue,
              nodes: textInputs
                .filter((t) => ['6', '56', '68', '80', '82', '93', '95', '107'].includes(String(t.node)))
                .map((t) => ({ node: t.node, slot: t.slot, value: String(t.value ?? '').slice(0, 240) })),
            })

            // 只提交存在的图片节点；文字、开关、影调和设置字段始终保留。
            wfDef = {
              ...wfDef,
              workflowId: String(wfDef.workflowId || OUTDOOR_FREE_CLOUD_WORKFLOW_ID),
              fields: (wfDef.fields || []).filter((f: any) => (
                f.isText || f.fixedValue || !f.optional || Boolean(fieldFiles[String(f.fieldKey || '')])
              )),
            } as any

            // 确保设置节点在 fields 里
            const seen = new Set((wfDef.fields || []).map((f: any) => `${f.node}::${f.slot}`))
            const ensure = (
              node: string,
              slot: string,
              fieldKey: string,
              fixedValue: string,
            ) => {
              const k = `${node}::${slot}`
              if (seen.has(k)) return
              seen.add(k)
              wfDef.fields = [
                ...(wfDef.fields || []),
                { node, slot, fieldKey, isText: true, fixedValue } as any,
              ]
            }
            ensure(OUTDOOR_FREE_CLOUD_META.settingsNode, 'base_url', '__node_base', 'CN_NODE_BASE_URL')
            ensure(OUTDOOR_FREE_CLOUD_META.settingsNode, 'apiKey', '__node_key', 'CN_WALLET_KEY')

            // 这里若 fields 新增了 fixed 但 textInputs 已构建完，需要补进 textInputs
            const hasBase = textInputs.some(
              (t) => String(t.node) === OUTDOOR_FREE_CLOUD_META.settingsNode && String(t.slot) === 'base_url',
            )
            const hasKey = textInputs.some(
              (t) => String(t.node) === OUTDOOR_FREE_CLOUD_META.settingsNode && String(t.slot) === 'apiKey',
            )
            if (!hasBase) {
              textInputs.push({
                node: OUTDOOR_FREE_CLOUD_META.settingsNode,
                slot: 'base_url',
                value: getRhNodeBaseUrl(rhCfg!),
              })
            }
            if (!hasKey) {
              const k = getActiveWalletKey(rhCfg!)
              if (!String(k || '').trim()) {
                throw new Error('自由外景缺少国内站钱包 Key，请到「API 设置 → RunningHub」填写')
              }
              textInputs.push({
                node: OUTDOOR_FREE_CLOUD_META.settingsNode,
                slot: 'apiKey',
                value: k,
              })
            }

            // eslint-disable-next-line no-console
            console.log(
              '[RH][outdoor-shoot] free-cloud people=',
              people.length,
              'fields=',
              wfDef.fields.map((f: any) => `${f.node}.${f.slot}(${f.fieldKey || ''})`).join(','),
            )
          }
        }

        // 换脸固定合同：三张角度图选填，未上传的角度节点不提交。
        if (tool.toolKey === 'face-swap') {
          if (!fieldFiles.personImage) throw new Error('请上传人物形象参考图')
          const targetsReady = (nextMulti.poseBgImages || []).some((i: SlotItem) => i?.file)
          if (!targetsReady && !fieldFiles.poseBgImages) {
            throw new Error('请上传待换脸图片')
          }
          wfDef = {
            ...wfDef,
            fields: wfDef.fields.filter((f: any) => (
              f.isText || f.fixedValue || !f.optional || Boolean(fieldFiles[String(f.fieldKey || '')])
            )),
          }
        }
        // 换装：按独立工作流校验（multi / top / bottom），只传该工作流需要的图
        // 铁律：已上传图必须覆盖工作流默认图；未上传可选槽优先裁掉节点，裁不掉则用对应主服装图盖住默认图（绝不能让云端示例图参与）
        if (tool.toolKey === 'outfit-change') {
          const mode = String(scalars.outfitMode || 'single')
          const part = String(scalars.singlePart || 'top')
          const method = mode === 'multi' ? 'multi' : (part === 'bottom' ? 'bottom' : 'top')
          // 待换装图走 multiSlots.personImages（批量）；单槽 personImage 已废弃
          delete fieldFiles.personImage
          const peopleReady = (nextMulti.personImages || []).some((i: SlotItem) => i?.file)
          if (!peopleReady) throw new Error('请上传待换装图片')
          if (method === 'multi') {
            if (!fieldFiles.topImage) throw new Error('请上传上衣')
            if (!fieldFiles.bottomImage) throw new Error('请上传下装')
            // 节点 5/29 在已发布工作流中仍存在；未上传细节时必须覆盖默认示例图。
            fieldFiles.bottomDetailImage = fieldFiles.bottomDetailImage || fieldFiles.bottomImage
            fieldFiles.topDetailImage = fieldFiles.topDetailImage || fieldFiles.topImage
            // 多件用 topDetail/bottomDetail；清掉单件细节槽
            delete fieldFiles.detailImage
          } else if (method === 'bottom') {
            delete fieldFiles.topImage
            delete fieldFiles.topDetailImage
            // 下装专用工作流细节槽是 detailImage(#136)；UI 若填了 bottomDetail 也归并过来
            if (!fieldFiles.detailImage && fieldFiles.bottomDetailImage) {
              fieldFiles.detailImage = fieldFiles.bottomDetailImage
            }
            delete fieldFiles.bottomDetailImage
            if (!fieldFiles.bottomImage) throw new Error('请上传下装')
          } else {
            delete fieldFiles.bottomImage
            delete fieldFiles.topDetailImage
            delete fieldFiles.bottomDetailImage
            if (!fieldFiles.topImage) throw new Error('请上传上衣')
          }

          // 未上传的可选细节图不进入固定合同。
          wfDef = {
            ...wfDef,
            fields: wfDef.fields.filter((f: any) => {
              if (f.isText || f.fixedValue) return true
              if (!f.optional) return true
              return Boolean(fieldFiles[String(f.fieldKey || '')])
            }),
          }
        }
        // 找多图字段（multi=true），没有就当单张提交
        const multiField = wfDef.fields.find((f) => f.multi)
        const sourceBatchList: File[] = multiField ? (() => {
          const key = multiField.fieldKey
          const arr = nextMulti[key] || []
          return arr.filter((i: SlotItem) => i?.file).map((i: SlotItem) => i.file as File)
        })() : []
        // 换衣：每张参考图按「每张出图张数」重复提交，云端总出图 = 参考图数 × 每张张数。
        // 只作用于 outfit-change，不改变高清 / 外景等其它工具的批量语义。
        const outfitCloudPerImage = tool.toolKey === 'outfit-change'
          ? parseOutfitPerImageCount(scalars.outfitCount)
          : 1
        const batchList: File[] = outfitCloudPerImage > 1
          ? sourceBatchList.flatMap((f) => Array.from({ length: outfitCloudPerImage }, () => f))
          : sourceBatchList
        // 批量单张失败后的瞬时重试次数（不含首次）；并发已满不计次数，会持续排队。
        const batchItemRetries = tool.toolKey === 'face-upscale' ? 3 : 2
        let uploadSeq = 0

        const runOnce = async (extra?: { key: string; file: File; batchIndex?: number }) => {
          const files: Array<{ node: string; slot: string; file: File | Blob; filename?: string; valueMode?: "fileName" | "inputRelativePath" | "downloadUrl" | "preferFileName" }> = []
          // 棚拍配饰：开关关着时绝不能带图（只关开关、不删工作流节点；无图走「无背包」等提示词分支）
          const accessoryGate: Record<string, string> = {
            bagImage: 'hasBag',
            hatImage: 'hasHat',
            shoesImage: 'hasShoes',
            outfitImage: 'hasOutfit',
          }
          const switchIsOn = (swKey: string) => {
            const hit = textInputs.find((t) => {
              const f = (wfDef.fields || []).find(
                (x: any) => x.isText && String(x.fieldKey || '') === swKey
                  && String(x.node) === String(t.node) && String(x.slot) === String(t.slot),
              )
              return Boolean(f)
            })
            if (hit) return Boolean(hit.value)
            return scalars[swKey] !== false
          }
          for (const f of wfDef.fields) {
            if (f.isText) continue
            const key = String(f.fieldKey || '')
            const gate = accessoryGate[key]
            if (tool.toolKey === 'product-shoot' && gate && !switchIsOn(gate)) continue
            let file = fieldFiles[key]
            if (extra && extra.key === key) file = extra.file
            if (!file) continue
            // 超大分辨率先收敛到接口上限（长边≤8192、总像素≤4000万），尽量保清晰
            try {
              const prepared = await ensureImageWithinApiLimits(file, {
                nameHint: (file as File).name || `${key}.jpg`,
              })
              file = prepared
            } catch {
              /* 压缩失败仍用原图，由上游再报错 */
            }
            // 纯英文短名 + 序号 + 随机，避免批量并发时同毫秒撞名
            const origName = (file as File).name || "upload.png"
            const dot = origName.lastIndexOf(".")
            const ext = dot > 0 ? origName.slice(dot) : ".jpg"
            const seq = ++uploadSeq
            const bi = typeof extra?.batchIndex === 'number' ? `b${extra.batchIndex}_` : ''
            const uniq = `img_${bi}${Date.now().toString(36)}_${seq}_${Math.random().toString(36).slice(2, 8)}${ext}`
            // 与姿势迁移/换装一致：只用 RH 返回的原始 fileName（不要 openapi/ 猜测污染）
            files.push({ node: f.node, slot: f.slot, file, filename: uniq, valueMode: "fileName" })
          }
          if (tool.toolKey === 'face-swap') {
            const target = files.find((f) => String(f.node) === '1')
            const person = files.find((f) => String(f.node) === '13')
            const angle1 = files.find((f) => String(f.node) === '102')
            const angle2 = files.find((f) => String(f.node) === '107')
            const angle3 = files.find((f) => String(f.node) === '108')
            if (!target?.file) throw new Error('缺少待换脸图片')
            if (!person?.file) throw new Error('缺少人物形象图片')
            const walletKey = getActiveWalletKey(rhCfg!)
            if (!walletKey) throw new Error('缺少国内站钱包 API Key，请先到「API 设置 → RunningHub」填写')
            const promptInput = textInputs.find((item) => String(item.node) === '101' && item.slot === 'text')
            return runRhFaceSwapWorkflow({
              apiKey: rhApiKey,
              walletKey,
              targetImage: target.file,
              personImage: person.file,
              angleImage1: angle1?.file,
              angleImage2: angle2?.file,
              angleImage3: angle3?.file,
              targetFilename: target.filename,
              personFilename: person.filename,
              angleFilename1: angle1?.filename,
              angleFilename2: angle2?.filename,
              angleFilename3: angle3?.filename,
              prompt: promptInput ? String(promptInput.value || '') : '',
              signal: runCtrl!.signal,
              onTaskId: (rhTaskId) => {
                const isBatch = typeof extra?.batchIndex === 'number' && batchList.length > 1
                bindRhTaskToHistory(setGenHistory, {
                  taskId: localTaskId,
                  rhTaskId,
                  toolKey: runToolKey,
                  append: isBatch || (typeof extra?.batchIndex === 'number' && extra.batchIndex > 0),
                  statusMessage: isBatch
                    ? `云端处理中（第 ${extra!.batchIndex! + 1}/${batchList.length} 张）…`
                    : '生成中…',
                })
              },
            })
          }
          if (tool.toolKey === 'outfit-change' && variant === 'multi') {
            const person = files.find((f) => String(f.node) === '2')
            const top = files.find((f) => String(f.node) === '16')
            const topDetail = files.find((f) => String(f.node) === '29')
            const bottom = files.find((f) => String(f.node) === '4')
            const bottomDetail = files.find((f) => String(f.node) === '5')
            if (!person?.file) throw new Error('缺少待换装图片')
            if (!top?.file) throw new Error('缺少上衣图片')
            if (!bottom?.file) throw new Error('缺少下装图片')
            const walletKey = getActiveWalletKey(rhCfg!)
            if (!walletKey) throw new Error('缺少国内站钱包 API Key，请先到「API 设置 → RunningHub」填写')
            const promptInput = textInputs.find((item) => String(item.node) === '6' && item.slot === 'prompt')
            const resolutionInput = textInputs.find((item) => String(item.node) === '3' && item.slot === 'resolution')
            return runRhMultiOutfitWorkflow({
              apiKey: rhApiKey,
              walletKey,
              personImage: person.file,
              topImage: top.file,
              topDetailImage: topDetail?.file,
              bottomImage: bottom.file,
              bottomDetailImage: bottomDetail?.file,
              personFilename: person.filename,
              topFilename: top.filename,
              topDetailFilename: topDetail?.filename,
              bottomFilename: bottom.filename,
              bottomDetailFilename: bottomDetail?.filename,
              prompt: promptInput ? String(promptInput.value || '') : '',
              aspectRatio: String(
                textInputs.find((item) => String(item.node) === '3' && item.slot === 'aspectRatio')?.value ||
                scalars.outfitAspectRatio ||
                '3:4',
              ),
              resolution: resolutionInput ? String(resolutionInput.value || '2k') : '2k',
              signal: runCtrl!.signal,
              onTaskId: (rhTaskId) => {
                const isBatch = typeof extra?.batchIndex === 'number' && batchList.length > 1
                bindRhTaskToHistory(setGenHistory, {
                  taskId: localTaskId,
                  rhTaskId,
                  toolKey: runToolKey,
                  append: isBatch || (typeof extra?.batchIndex === 'number' && extra.batchIndex > 0),
                  statusMessage: isBatch
                    ? `云端处理中（第 ${extra!.batchIndex! + 1}/${batchList.length} 张）…`
                    : '生成中…',
                })
              },
            })
          }
          if (tool.toolKey === 'outfit-change' && (variant === 'top' || variant === 'bottom')) {
            const person = files.find((f) => String(f.node) === '73')
            const garmentNode = variant === 'bottom' ? '71' : '133'
            const detailNode = variant === 'bottom' ? '136' : '176'
            const resolutionNode = variant === 'bottom' ? '144' : '139'
            const garment = files.find((f) => String(f.node) === garmentNode)
            const detail = files.find((f) => String(f.node) === detailNode)
            if (!person?.file) throw new Error('缺少待换装图片')
            if (!garment?.file) throw new Error(variant === 'bottom' ? '缺少下装图片' : '缺少上衣图片')
            const walletKey = getActiveWalletKey(rhCfg!)
            if (!walletKey) throw new Error('缺少国内站钱包 API Key，请先到「API 设置 → RunningHub」填写')
            const promptInput = textInputs.find((item) => String(item.node) === '77' && item.slot === 'prompt')
            const resolutionInput = textInputs.find((item) => String(item.node) === resolutionNode && item.slot === 'resolution')
            const runOutfitWorkflow = variant === 'bottom' ? runRhBottomOutfitWorkflow : runRhTopOutfitWorkflow
            return runOutfitWorkflow({
              apiKey: rhApiKey,
              walletKey,
              personImage: person.file,
              garmentImage: garment.file,
              detailImage: detail?.file,
              personFilename: person.filename,
              garmentFilename: garment.filename,
              detailFilename: detail?.filename,
              prompt: promptInput ? String(promptInput.value || '') : '',
              resolution: resolutionInput ? String(resolutionInput.value || '2k') : '2k',
              signal: runCtrl!.signal,
              onTaskId: (rhTaskId) => {
                const isBatch = typeof extra?.batchIndex === 'number' && batchList.length > 1
                bindRhTaskToHistory(setGenHistory, {
                  taskId: localTaskId,
                  rhTaskId,
                  toolKey: runToolKey,
                  append: isBatch || (typeof extra?.batchIndex === 'number' && extra.batchIndex > 0),
                  statusMessage: isBatch
                    ? `云端处理中（第 ${extra!.batchIndex! + 1}/${batchList.length} 张）…`
                    : '生成中…',
                })
              },
            })
          }
          const runOptsExtra: Record<string, any> = {}
          if (tool.toolKey === 'face-upscale') runOptsExtra.instanceType = 'plus'
          if (tool.toolKey === 'outfit-change') {
            runOptsExtra.instanceType = 'default'
          }
          // 棚拍新版工作流未确认机器类型，交给 RunningHub 默认路由，避免
          // 复用其它工作流的 plus 参数导致提交阶段被拒绝。
          if (tool.toolKey === 'product-shoot') runOptsExtra.instanceType = 'auto'
          return runRhWorkflowFull({
            baseUrl: rhBaseUrl, apiKey: rhApiKey,
            workflowId: wfDef.workflowId, kind: 'workflow',
            inputs: textInputs, files,
            runOpts: {
              ...(Object.keys(runOptsExtra).length ? runOptsExtra : {}),
              ...((wfDef as any).workflowOverride ? { workflowOverride: (wfDef as any).workflowOverride } : {}),
              signal: runCtrl!.signal,
            },
            // 每张 RH 任务号立刻落盘（批量追加），刷新后可整批续查
            onTaskId: (rhTaskId) => {
              const isBatch = typeof extra?.batchIndex === 'number' && batchList.length > 1
              bindRhTaskToHistory(setGenHistory, {
                taskId: localTaskId,
                rhTaskId,
                toolKey: runToolKey,
                append: isBatch || (typeof extra?.batchIndex === 'number' && extra.batchIndex > 0),
                statusMessage: isBatch
                  ? `云端处理中（第 ${extra!.batchIndex! + 1}/${batchList.length} 张）…`
                  : '生成中…',
              })
            },
            onStage: (stage) => setRunStatus(stage),
            pollOpts: {
              intervalMs: 3000, signal: runCtrl!.signal,
              onStatus: (s) => {
                if (s === 'success' || s === 'failed') return
                if (s === 'waiting-result') {
                  setRunStatus('RunningHub 已结束执行，正在确认成片结果…')
                  return
                }
                // 批量时用「第 i 张」状态，避免多路 onStatus 互相覆盖成含糊的 running
                if (typeof extra?.batchIndex === 'number' && batchList.length > 1) {
                  setRunStatus(`处理中（第 ${extra.batchIndex + 1}/${batchList.length} 张 · ${s}）…`)
                } else {
                  setRunStatus(`处理中 · ${s}`)
                }
              },
            },
          })
        }

        const isRetryableBatchError = (err: unknown) => {
          const m = String((err as any)?.message || err || '')
          if (!m) return true
          // 已经进入 RunningHub 执行阶段的失败不能重新提交，否则一次点击会重复创建付费任务。
          // 只有提交前的网络、上传和并发问题允许自动重试。
          if (/任务执行失败|任务失败|工作流运行失败|workflow.*failed|failedReason|exception_message|traceback|NODE_INFO_MISMATCH|node_not_found|审核|违规|nsfw|sensitive|APIKEY|TOKEN_INVALID|unauthorized|401|余额|积分不足|insufficient|workflow not exists|工作流不存在/i.test(m)) {
            return false
          }
          // 平台并发满：必须重试（并拉长等待）
          if (/421|queue limit|api queue limit|并发数已达|并发.*上限|请降低并发|too many requests|rate limit/i.test(m)) {
            return true
          }
          // 瞬时：上传、超时、5xx、队列忙、空图路径
          if (/upload|上传|timeout|超时|ETIMEDOUT|429|502|503|504|busy|queue|空图|LoadImage|Invalid image|file not found|network|Failed to fetch|NetworkError/i.test(m)) {
            return true
          }
          return /HTTP\s*5\d\d/i.test(m)
        }

        let queueNoticeShown = false
        const runOnceWithRetry = async (extra?: { key: string; file: File; batchIndex: number }) => {
          let lastErr: unknown = null
          let transientFailures = 0
          let queued = false
          while (true) {
            if (runCtrl!.signal.aborted) throw new DOMException('已取消', 'AbortError')
            try {
              if (lastErr) {
                const waitMs = queued ? 4000 : 1000 * (transientFailures + 1)
                const itemLabel = typeof extra?.batchIndex === 'number' ? `第 ${extra.batchIndex + 1} 张` : '当前任务'
                setRunStatus(
                  queued
                    ? `云端排队中（${itemLabel}，有空位后自动生成）…`
                    : `${itemLabel}提交失败，正在重试（${transientFailures}/${batchItemRetries}）…`,
                )
                await waitForRetry(runCtrl!.signal, waitMs)
              }
              if (typeof extra?.batchIndex === 'number') {
                setRunOutputs((prev) => {
                  const next = [...prev]
                  next[extra.batchIndex] = { ...next[extra.batchIndex], status: 'processing' }
                  return next
                })
              }
              return await runOnce(extra)
            } catch (err) {
              lastErr = err
              if (runCtrl!.signal.aborted) throw err
              queued = isQueueBusyError(err)
              if (queued) {
                if (!queueNoticeShown) {
                  queueNoticeShown = true
                  setPathBlockAlert(queueBusyDialog())
                }
                const itemLabel = typeof extra?.batchIndex === 'number' ? `第 ${extra.batchIndex + 1} 张` : '当前任务'
                setRunStatus(`云端排队中（${itemLabel}，有空位后自动生成）…`)
                if (typeof extra?.batchIndex === 'number') {
                  setRunOutputs((prev) => {
                    const next = [...prev]
                    next[extra.batchIndex] = { ...next[extra.batchIndex], status: 'pending' }
                    return next
                  })
                } else {
                  setRunOutputs([{ url: '', status: 'pending', elapsed: 0 }])
                }
                setGenHistory((prev) => prev.map((h) => h.id === localTaskId
                  ? { ...h, status: 'queued' as const, statusMessage: 'RunningHub 并发已满，自动排队重试中' }
                  : h))
                continue
              }
              transientFailures++
              const canRetry = transientFailures <= batchItemRetries && isRetryableBatchError(err)
              // eslint-disable-next-line no-console
              console.warn('[RH] batch item attempt failed', {
                index: extra?.batchIndex,
                attempt: transientFailures,
                canRetry,
                message: String((err as any)?.message || err).slice(0, 240),
              })
              if (!canRetry) throw err
            }
          }
        }

        const finalImages: string[] = []
        const batchImages: Array<string | undefined> = []
        const batchErrors: string[] = []
        const startedAt = Date.now()
        // 每个任务单独计时器
        const perItemTimers = new Map<number, number>()  // index -> intervalId
        const itemStartAt = new Map<number, number>()    // index -> startTime
        const elapsedTimer = window.setInterval(() => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000)
        // 触发单项计时更新：每 500ms 扫一遍更新 UI
        const tickTimer = window.setInterval(() => {
          setRunOutputs((prev) => prev.map((it, i) => {
            if (it.status === "processing") {
              const start = itemStartAt.get(i)
              if (start) return { ...it, elapsed: Math.floor((Date.now() - start) / 1000) }
            }
            return it
          }))
        }, 500)
        try {
          if (multiField && batchList.length > 0) {
            // 预填 pending 占位；先完成的可立刻预览/下载
            const pending = batchList.map(() => ({ url: "", status: "pending" as const, elapsed: 0 }))
            setRunOutputs(pending)
            setRunUrl(null)
            let doneCount = 0
            let nextIndex = 0
            const worker = async () => {
              while (true) {
                if (runCtrl!.signal.aborted) throw new DOMException('已取消', 'AbortError')
                const i = nextIndex++
                if (i >= batchList.length) return
                const f = batchList[i]
                itemStartAt.set(i, Date.now())
                setRunOutputs((prev) => {
                  const next = [...prev]
                  next[i] = { ...next[i], status: "processing", elapsed: 0 }
                  return next
                })
                setRunStatus(`正在提交（${Math.min(doneCount + 1, batchList.length)}/${batchList.length}）…`)
                try {
                  const res = await runOnceWithRetry({
                    key: multiField.fieldKey,
                    file: f,
                    batchIndex: i,
                  })
                  const urls = Array.from(new Set((res.images || []).filter(Boolean)))
                  // 每张输入只取 1 张成片（接口常带回中间预览/输入回显，不能全收）
                  const picked = pickPrimaryResultUrl(tool.toolKey, urls)
                  if (picked) {
                    batchImages[i] = picked
                    // 与 outputs 同步，避免 resultUrl 与 outputs 各一份被结果区叠成两张
                    setRunUrl(finalImages[0] || picked)
                  } else {
                    // 任务成功但没拿到图：按失败处理，避免静默空槽
                    throw new Error('任务完成但未返回成片，请重试这一张')
                  }
                  setRunOutputs((prev) => {
                    const next = [...prev]
                    next[i] = {
                      url: picked,
                      status: "done",
                      elapsed: Math.floor((Date.now() - (itemStartAt.get(i) || Date.now())) / 1000),
                    }
                    return next
                  })
                } catch (err) {
                  if (runCtrl!.signal.aborted) throw err
                  // 单张失败不阻断整批；明确标 failed，避免和成功 done 混在一起
                  const rawMsg = err instanceof Error ? err.message : String(err || '生成失败')
                  const msg = friendlyBatchError(rawMsg, tool.toolKey)
                  if (rawMsg && !batchErrors.includes(rawMsg)) batchErrors.push(rawMsg)
                  setRunOutputs((prev) => {
                    const next = [...prev]
                    next[i] = {
                      url: "",
                      status: "failed",
                      error: msg,
                      elapsed: Math.floor((Date.now() - (itemStartAt.get(i) || Date.now())) / 1000),
                    }
                    return next
                  })
                  // eslint-disable-next-line no-console
                  console.warn('[RH] batch item failed', i, err)
                } finally {
                  doneCount++
                  const tid = perItemTimers.get(i)
                  if (tid) window.clearInterval(tid)
                  const failN = batchErrors.length
                  setRunStatus(
                    failN > 0
                      ? `处理中（已完成 ${doneCount}/${batchList.length}，其中 ${failN} 张失败）…`
                      : `处理中（${doneCount}/${batchList.length}）…`,
                  )
                }
              }
            }
            // worker 数即并发上限；换衣多图 × 多张可能放大总任务数，锁在 8 避免瞬间打满云端并发
            await Promise.all(Array.from({ length: Math.min(batchList.length, 8) }, () => worker()))
            finalImages.length = 0
            finalImages.push(...batchImages.filter((url): url is string => Boolean(url)))
            if (finalImages.length === 0) {
              const detail = friendlyBatchError(batchErrors[0] || '', tool.toolKey)
              throw new Error(detail || '本批没有成功出图，请检查图片后重试')
            }
            // 部分成功：整批不失败，但把失败原因钉在结果区，方便对照「第 N 张失败」
            if (batchErrors.length > 0) {
              const failN = batchErrors.length
              const okN = finalImages.length
              const tip = friendlyBatchError(batchErrors[0], tool.toolKey)
              setRunError(`本批 ${okN} 张成功、${failN} 张失败。失败原因：${tip}`)
            } else {
              setRunError(null)
            }
          } else {
            setRunStatus(`提交中…`)
            setRunOutputs([{ url: "", status: "processing", elapsed: 0 }])
            itemStartAt.set(0, Date.now())
            const res = await runOnceWithRetry()
            const urls = Array.from(new Set((res.images || []).filter(Boolean)))
            // 单次任务：只留 1 张成片（工作流偶发多 URL / 输入回显）
            const picked = pickPrimaryResultUrl(tool.toolKey, urls)
            if (picked) finalImages.push(picked)
            setRunOutputs(finalImages.map((url) => ({ url, status: "done" })))
            setRunUrl(finalImages[0] || null)
          }
          // 清理 tick timer
          window.clearInterval(tickTimer)
          // 再按输入张数硬收口一次，杜绝 1 张输入变成 3 张结果
          const expectedOut = Math.max(
            1,
            multiField && batchList.length > 0 ? batchList.length : 1,
          )
          const cappedImages = capResultUrlsByInputCount(tool.toolKey, finalImages, expectedOut)
          finalImages.length = 0
          finalImages.push(...cappedImages)
          // 结果区 outputs 也对齐（批量时按槽位保留 done；单次只 1 格）
          if (!(multiField && batchList.length > 0)) {
            setRunOutputs(finalImages.map((url) => ({ url, status: "done" as const })))
            setRunUrl(finalImages[0] || null)
          } else {
            // 批量：每个槽位最多 1 张 url；多出来的 finalImages 截断后写回对应槽
            setRunOutputs((prev) => {
              const next = prev.map((it) => ({ ...it }))
              let k = 0
              for (let i = 0; i < next.length; i++) {
                if (next[i]?.status === 'done') {
                  const u = finalImages[k++]
                  next[i] = { ...next[i], url: u || next[i].url || '', status: u ? 'done' : next[i].status }
                }
              }
              return next
            })
            setRunUrl(finalImages[0] || null)
          }
          setRunStatus(finalImages.length > 1 ? `已完成（${finalImages.length} 张）` : '已完成')
          // 对比预览：换脸=待换脸图；换装=待换装图；其它保留原逻辑
          if (tool.toolKey === 'face-swap') {
            setRunBefore(
              nextMulti.poseBgImages?.[0]?.previewUrl
                || nextSlots.poseBgImage?.previewUrl
                || null,
            )
          } else if (tool.toolKey === 'outfit-change') {
            setRunBefore(
              nextMulti.personImages?.[0]?.previewUrl
                || nextSlots.personImage?.previewUrl
                || null,
            )
          } else {
            setRunBefore(
              nextMulti.poseBgImages?.[0]?.previewUrl
                || nextSlots.poseBgImage?.previewUrl
                || null,
            )
          }
          const baseSnap = { toolKey: tool.toolKey, scalars: { ...scalars }, uploadedFilenames: {}, multiUploadedFilenames: {}, prompt: '' }
          const okTitle = tool.toolKey === 'face-upscale'
              ? `${tool.name} · ${variant === 'upscale-only' ? '仅高清' : variant === 'face-generic' ? '通用' : variant === 'face-dingzhen' ? '丁真' : variant === 'face-student' ? '初中生' : variant}`
              : (finalImages.length > 1 ? `${tool.name} · ${finalImages.length} 张` : tool.name)
          commitRunResult({
            taskId: localTaskId,
            images: finalImages.slice(),
            statusText: finalImages.length > 1 ? `已完成（${finalImages.length} 张）` : '已完成',
            errorMsg: null,
            outputs: finalImages.map((url) => ({ url, status: 'done' as const })),
          })
          setGenHistory((prev) => prev.map((h) => h.id === localTaskId ? {
            ...h,
            images: finalImages.slice(),
            paramsSnapshot: baseSnap,
            coverUrl: finalImages[0] || null,
            coverDataUrl: null,
            title: okTitle,
            status: 'succeeded' as const,
            statusMessage: undefined,
            hasResult: true,
            resultCount: Math.max(1, finalImages.length),
          } : h))
          void persistHistoryDataUrls(localTaskId, finalImages.slice(), setGenHistory)

          // 异步：把 RH 工具当时的 File blob 抓进快照 + 输入图单独落库（点历史任务时能完整回填）
          void (async () => {
            const uploadedImages: Record<string, SnapshotImage> = {}
            // 不要只扫 wfDef.fields：裁掉 optional 后角度槽会丢；按当前表单槽位全量抓
            for (const [key, s] of Object.entries(nextSlots || {})) {
              if (s?.file) {
                uploadedImages[key] = {
                  filename: (s.file as File).name,
                  blob: s.file as File,
                  mime: (s.file as File).type || 'image/png',
                }
              }
            }
            const multiUploadedImages: Record<string, SnapshotImage[]> = {}
            for (const [key, list] of Object.entries(nextMulti || {})) {
              const captured: SnapshotImage[] = []
              for (const item of list || []) {
                if (item?.file) {
                  captured.push({
                    filename: (item.file as File).name,
                    blob: item.file as File,
                    mime: (item.file as File).type || 'image/png',
                  })
                } else if (item?.previewUrl) {
                  const b = await blobFromUrl(item.previewUrl)
                  if (b) captured.push({ filename: `img-${captured.length}.png`, blob: b, mime: b.type })
                }
              }
              if (captured.length) multiUploadedImages[key] = captured
            }
            // 文件名也写进快照，便于 localStorage 瘦身后仍知有哪些槽
            const uploadedFilenames: Record<string, string> = {}
            for (const [k, img] of Object.entries(uploadedImages)) {
              uploadedFilenames[k] = img.filename || k
            }
            const multiUploadedFilenames: Record<string, string[]> = {}
            for (const [k, arr] of Object.entries(multiUploadedImages)) {
              multiUploadedFilenames[k] = arr.map((x, i) => x.filename || `${k}-${i + 1}`)
            }
            const fullSnap: ParamsSnapshot = {
              ...baseSnap,
              uploadedFilenames: { ...(baseSnap as any).uploadedFilenames, ...uploadedFilenames },
              multiUploadedFilenames: { ...(baseSnap as any).multiUploadedFilenames, ...multiUploadedFilenames },
              uploadedImages,
              multiUploadedImages,
            }
            setGenHistory((prev) => prev.map((h) => (h.id === localTaskId ? { ...h, paramsSnapshot: fullSnap } : h)))
            try {
              await saveJobInputSnapshot({
                jobId: localTaskId,
                toolKey: tool.toolKey,
                uploadedImages,
                multiUploadedImages,
              })
            } catch (e) {
              console.warn('[history] saveJobInputSnapshot failed', e)
            }
            await persistGeneratedBlobs({
              jobId: localTaskId,
              toolKey: tool.toolKey,
              urls: finalImages,
              paramsSnapshot: fullSnap,
              prompt: String(scalars.prompt || ''),
              scalars: { ...scalars },
              name: tool.name,
            })
          })()
        } finally {
          window.clearInterval(elapsedTimer)
          window.clearInterval(tickTimer)
          perItemTimers.forEach((tid) => window.clearInterval(tid))
        }
        return
      }

      console.log('[workbench] 提交生成', {
        targetBaseUrl,
        runtimeMode,
        tool: tool.toolKey,
        uploadedFilenames,
        multiUploadedFilenames,
      })

      // 取消控制器：
      // - 本地：同模块串行，新开跑前可中断旧的
      // - 云端：按任务并发，绝不 abort 其它正在跑的单
      // 以 isRhTool 为准（固定背景强制本机时走串行，不进 cloudRunning）
      runCtrl = new AbortController()
      const isCloudConcurrent = Boolean(isRhTool)
      if (isCloudConcurrent) {
        abortByTaskRef.current[localTaskId] = runCtrl
        const setIds = cloudRunningIdsRef.current[runToolKey] || new Set<string>()
        setIds.add(localTaskId)
        cloudRunningIdsRef.current[runToolKey] = setIds
        bumpCloudRunningUi()
        // 兼容：tool 级 ref 指向「最新一单」，取消按钮默认取消最新
        bindAbort(runCtrl)
      } else {
        // 本地串行：只在「非队列接力」时中断旧单。
        // 队列自动开下一单时上一单已正常结束，再 abort 会误伤刚绑定的控制器/竞态。
        if (!opts?.fromQueue) {
          abortByToolRef.current[runToolKey]?.abort()
        }
        bindAbort(runCtrl)
      }

      // 棚拍/换脸/换装本地工作流内含 RH 生图节点：apiKey 要注国际站钱包/币 Key，不是 Comfy 地址密钥
      let wfApiKey = targetApiKey
      if (
        tool.toolKey === 'product-shoot' ||
        tool.toolKey === 'face-swap' ||
        tool.toolKey === 'outfit-change' ||
        tool.toolKey === 'outdoor-shoot' ||
        tool.toolKey === 'person-three-view' ||
        tool.toolKey === 'flat-to-3d'
      ) {
        const cfg = loadRhConfig()
        wfApiKey = getAiWalletKey(cfg) || targetApiKey
        if (!String(wfApiKey || '').trim()) {
          const tip =
            tool.toolKey === 'face-swap' ? '本地换脸'
            : tool.toolKey === 'outfit-change' ? '换装'
            : tool.toolKey === 'outdoor-shoot' ? '本地外景'
            : tool.toolKey === 'person-three-view' ? '本地三视图'
            : tool.toolKey === 'flat-to-3d' ? '本地平铺转3D'
            : '本地棚拍'
          throw new Error(`${tip}需要先配置云端计费密钥，请到「平台设置」补全`)
        }
      }

      // 只认当前工具最终 SaveImage，禁止把全模块节点拼进 preferred（会一次收多张串图）
      const saveNodeIds = (() => {
        try {
          if (tool.toolKey === 'outdoor-shoot') {
            const sceneMode = String(scalars.outdoorSceneMode || '').toLowerCase()
            const fixed = sceneMode === 'fixed' || sceneMode === 'fixed-bg' || sceneMode === 'fixed_background'
            return listOutdoorShootLocalSaveNodeIds(fixed).map(String)
          }
          if (tool.toolKey === 'color-swap') return listColorSwapLocalSaveNodeIds().map(String)
          if (tool.toolKey === 'person-three-view') return listPersonThreeViewLocalSaveNodeIds().map(String)
          if (tool.toolKey === 'flat-to-3d') return listFlatTo3dLocalSaveNodeIds().map(String)
          if (tool.toolKey === 'product-shoot') return [...listProductShootLocalSaveNodeIds(), '134'].map(String)
          if (tool.toolKey === 'face-upscale') return listFaceUpscaleLocalSaveNodeIds().map(String)
          if (tool.toolKey === 'pose-transfer') return listPoseTransferLocalSaveNodeIds().map(String)
          if (tool.toolKey === 'face-swap') return listFaceSwapLocalSaveNodeIds().map(String)
          if (tool.toolKey === 'outfit-change') return listOutfitChangeLocalSaveNodeIds().map(String)
        } catch { /* fallthrough */ }
        return Array.from(new Set([
          ...listProductShootLocalSaveNodeIds(),
          '134',
          ...listFaceUpscaleLocalSaveNodeIds(),
          ...listPoseTransferLocalSaveNodeIds(),
          ...listFaceSwapLocalSaveNodeIds(),
          ...listOutfitChangeLocalSaveNodeIds(),
          ...listOutdoorShootLocalSaveNodeIds(),
          ...listColorSwapLocalSaveNodeIds(),
          ...listPersonThreeViewLocalSaveNodeIds(),
          ...listFlatTo3dLocalSaveNodeIds(),
        ].map(String)))
      })()

      // 本地批量：高清/换脸/换装按张串行；结果区第1张生成中，其余排队中
      if (tool.toolKey === 'outfit-change') {
        const variant = resolveOutfitLocalVariant(scalars)
        const sourcePersonNames = (multiUploadedFilenames.personImages || []).filter(Boolean)
        if (sourcePersonNames.length === 0) throw new Error('请先上传待换装图片')
        // 批量排产：每张参考图按「每张出图张数」重复提交（工作流每次随机 seed，产出不同成片）。
        // 总任务数 = 参考图张数 × 每张出图张数，与界面上的张数 / 费用计算保持一致。
        const outfitPerImageCount = parseOutfitPerImageCount(scalars.outfitCount)
        const personNames = outfitPerImageCount > 1
          ? sourcePersonNames.flatMap((name) => Array.from({ length: outfitPerImageCount }, () => name))
          : sourcePersonNames
        if (variant === 'top' && !uploadedFilenames.topImage) throw new Error('请先上传上衣')
        if (variant === 'bottom' && !uploadedFilenames.bottomImage) throw new Error('请先上传下装')
        if (variant === 'multi') {
          if (!uploadedFilenames.topImage) throw new Error('请先上传上衣')
          if (!uploadedFilenames.bottomImage) throw new Error('请先上传下装')
        }
        const variantLabel = variant === 'multi' ? '多件' : variant === 'bottom' ? '下装' : '上装'
        // 只认当前变体最终 SaveImage，避免串到其他模块/其他变体节点
        const outfitSaveNodeIds = [
          OUTFIT_LOCAL_META[variant]?.saveNode,
          ...listOutfitChangeLocalSaveNodeIds(),
        ].filter(Boolean) as string[]
        const total = personNames.length
        const startedAt = Date.now()
        const elapsedTimer = window.setInterval(
          () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
          1000,
        )
        setRunOutputs(personNames.map((_, i) => ({
          url: '',
          status: (i === 0 ? 'processing' : 'pending') as ResultItem['status'],
          elapsed: 0,
        })))
        setRunUrl(null)
        setRunStatus(
          total > 1
            ? `换装（${variantLabel}）处理中（1/${total}，其余排队）…`
            : `换装（${variantLabel}）…`,
        )
        const doneUrls: string[] = []
        const batchErrors: string[] = []
        try {
          for (let i = 0; i < total; i++) {
            if (runCtrl.signal.aborted) throw new DOMException('已取消', 'AbortError')
            const personName = personNames[i]
            setRunOutputs((prev) => personNames.map((_, j) => {
              if (doneUrls[j]) return { url: doneUrls[j], status: 'done' as const, elapsed: prev[j]?.elapsed || 0 }
              if (j === i) return { url: '', status: 'processing' as const, elapsed: 0 }
              if (prev[j]?.status === 'failed') return { ...prev[j], url: '', status: 'failed' as const }
              return { url: '', status: 'pending' as const, elapsed: 0 }
            }))
            setRunStatus(
              total > 1
                ? `换装（${variantLabel}）第 ${i + 1}/${total} 张，其余排队…`
                : `换装（${variantLabel}）…`,
            )
            try {
              const wf = buildOutfitChangeLocalWorkflow({
                uploadedFilenames,
                multiUploadedFilenames: {
                  ...multiUploadedFilenames,
                  personImages: [personName],
                },
                scalars,
                apiKey: wfApiKey,
                personFilename: personName,
              })
              const promptId = await queuePrompt(wf, targetBaseUrl)
              bindComfyPromptToHistory(setGenHistory, {
                taskId: localTaskId,
                promptId,
                baseUrl: targetBaseUrl,
                expectMin: 1,
                saveNodeIds,
              })
              setRunTaskId(localTaskId)
              const res = await pollForResult(promptId, {
                intervalMs: 1500,
                deadlineMs: 25 * 60 * 1000,
                signal: runCtrl.signal,
                onStatus: (t) =>
                  setRunStatus(
                    total > 1
                      ? `第 ${i + 1}/${total} 张：${t || '生成中'}（其余排队）`
                      : (t || `换装（${variantLabel}）…`),
                  ),
                onElapsed: () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
                saveNodeIds: outfitSaveNodeIds,
                expectMinImages: 1,
                baseUrl: targetBaseUrl,
                onImages: (partial) => {
                  if (!partial?.length) return
                  const url = partial[0]
                  setRunOutputs((prev) => {
                    const next = prev.map((it) => ({ ...it }))
                    while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                    next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                    return next
                  })
                  if (!readRunUi(runToolKey).resultUrl) setRunUrl(url)
                },
              })
              let url = res.images?.[0] || ''
              if (!url) throw new Error('没有产出图片')
              const mats = await materializeLocalResultUrls([url])
              url = mats[0] || url
              doneUrls[i] = url
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                return next
              })
              if (!readRunUi(runToolKey).resultUrl) setRunUrl(url)
              const partialDone = doneUrls.filter(Boolean)
              setGenHistory((prev) =>
                prev.map((h) =>
                  h.id === localTaskId
                    ? {
                        ...h,
                        images: partialDone,
                        coverUrl: partialDone[0] || h.coverUrl || null,
                        status: 'running' as const,
                        statusMessage: total > 1 ? `已完成 ${partialDone.length}/${total} 张` : '生成中',
                        title: total > 1 ? `${tool.name} · ${partialDone.length}/${total} 张` : h.title,
                      }
                    : h,
                ),
              )
            } catch (itemErr) {
              if (itemErr instanceof DOMException && itemErr.name === 'AbortError') throw itemErr
              const rawItemMsg = itemErr instanceof Error ? itemErr.message : '生成失败'
              const msg = friendlyBatchError(rawItemMsg, runToolKey)
              batchErrors.push(msg)
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                next[i] = { url: '', status: 'failed', error: msg, elapsed: next[i]?.elapsed || 0 }
                return next
              })
              console.warn('[local][outfit-change] batch item failed', i, msg)
            }
          }
        } finally {
          window.clearInterval(elapsedTimer)
        }
        const finalImages = doneUrls.filter(Boolean)
        if (finalImages.length === 0) {
          const tip = batchErrors[0] || '没有产出图片'
          throw new Error(total > 1 ? `全部 ${total} 张都失败了：${tip}` : tip)
        }
        setRunUrl(finalImages[0])
        setRunOutputs(personNames.map((_, j) => {
          if (doneUrls[j]) return { url: doneUrls[j], status: 'done' as const, elapsed: 0 }
          return { url: '', status: 'failed' as const, error: batchErrors[0] || '未生成', elapsed: 0 }
        }))
        const failN = batchErrors.length
        setRunStatus(
          failN > 0
            ? `已完成（成功 ${finalImages.length}/${total}，失败 ${failN}）`
            : total > 1
              ? `已完成（${finalImages.length} 张）`
              : '已完成',
        )
        if (failN > 0) setRunError(null)
        const paramsSnapshot: ParamsSnapshot = {
          toolKey: tool.toolKey,
          scalars: { ...scalars },
          uploadedFilenames: { ...uploadedFilenames },
          multiUploadedFilenames: { ...multiUploadedFilenames },
          prompt,
        }
        const coverUrl = finalImages[0] || nextSlots.topImage?.previewUrl || nextSlots.bottomImage?.previewUrl || null
        const title = `${tool.name} · ${variantLabel}${total > 1 ? ` · ${finalImages.length}张` : ''}`
        const histId = localTaskId
        setRunTaskId(histId)
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === histId
              ? {
                  ...h,
                  images: finalImages,
                  paramsSnapshot,
                  coverUrl,
                  title,
                  status: 'succeeded' as const,
                  statusMessage: failN > 0 ? `成功 ${finalImages.length}/${total}，失败 ${failN}` : undefined,
                  hasResult: finalImages.length > 0,
                  resultCount: finalImages.length || undefined,
                }
              : h,
          ),
        )
        void persistHistoryDataUrls(histId, finalImages, setGenHistory)
        void (async () => {
          const uploadedImages: Record<string, SnapshotImage> = {}
          for (const [key, s] of Object.entries(nextSlots || {})) {
            if (s?.file) {
              uploadedImages[key] = {
                filename: (s.file as File).name,
                blob: s.file as File,
                mime: (s.file as File).type || 'image/png',
              }
            }
          }
          const multiUploadedImages: Record<string, SnapshotImage[]> = {}
          const people = (nextMulti.personImages || []).filter((item) => item?.file)
          if (people.length) {
            multiUploadedImages.personImages = people.map((item, i) => ({
              filename: (item.file as File).name || `person-${i + 1}.png`,
              blob: item.file as File,
              mime: (item.file as File).type || 'image/png',
            }))
          }
          const fullSnap: ParamsSnapshot = { ...paramsSnapshot, uploadedImages, multiUploadedImages }
          setGenHistory((prev) => prev.map((h) => (h.id === histId ? { ...h, paramsSnapshot: fullSnap } : h)))
          await persistGeneratedBlobs({
            jobId: histId,
            toolKey: tool.toolKey,
            urls: finalImages,
            paramsSnapshot: fullSnap,
            prompt,
            scalars: { ...scalars },
            name: tool.name,
          })
        })()
        return
      }

      // 换脸本地：每次只跑第一张待换脸图
      if (tool.toolKey === 'face-swap') {
        const targetNames = (multiUploadedFilenames.poseBgImages || []).filter(Boolean)
        if (targetNames.length === 0) throw new Error('请先上传待换脸图片')
        if (!uploadedFilenames.personImage) throw new Error('请先上传人物形象参考图')
        const total = targetNames.length
        const startedAt = Date.now()
        const elapsedTimer = window.setInterval(
          () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
          1000,
        )
        setRunOutputs(targetNames.map((_, i) => ({
          url: '',
          status: (i === 0 ? 'processing' : 'pending') as ResultItem['status'],
          elapsed: 0,
        })))
        setRunUrl(null)
        setRunStatus(total > 1 ? `本地换脸处理中（1/${total}，其余排队）…` : '本地换脸处理中…')
        const doneUrls: string[] = []
        const batchErrors: string[] = []
        try {
          for (let i = 0; i < total; i++) {
            if (runCtrl.signal.aborted) throw new DOMException('已取消', 'AbortError')
            const targetName = targetNames[i]
            setRunOutputs((prev) => targetNames.map((_, j) => {
              if (doneUrls[j]) return { url: doneUrls[j], status: 'done' as const, elapsed: prev[j]?.elapsed || 0 }
              if (j === i) return { url: '', status: 'processing' as const, elapsed: 0 }
              if (prev[j]?.status === 'failed') return { ...prev[j], url: '', status: 'failed' as const }
              return { url: '', status: 'pending' as const, elapsed: 0 }
            }))
            setRunStatus(
              total > 1
                ? `本地换脸处理中（第 ${i + 1}/${total} 张，其余排队）…`
                : '本地换脸处理中…',
            )
            try {
              const wf = buildFaceSwapLocalWorkflow({
                uploadedFilenames,
                multiUploadedFilenames: {
                  ...multiUploadedFilenames,
                  poseBgImages: [targetName],
                },
                scalars,
                apiKey: wfApiKey,
                targetFilename: targetName,
              })
              const promptId = await queuePrompt(wf, targetBaseUrl)
              bindComfyPromptToHistory(setGenHistory, {
                taskId: localTaskId,
                promptId,
                baseUrl: targetBaseUrl,
                expectMin: 1,
                saveNodeIds,
              })
              setRunTaskId(localTaskId)
              const res = await pollForResult(promptId, {
                intervalMs: 1500,
                deadlineMs: 25 * 60 * 1000,
                signal: runCtrl.signal,
                onStatus: (t) =>
                  setRunStatus(
                    total > 1
                      ? `第 ${i + 1}/${total} 张：${t || '生成中'}（其余排队）`
                      : (t || '本地换脸处理中…'),
                  ),
                onElapsed: () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
                saveNodeIds,
                expectMinImages: 1,
                onImages: (partial) => {
                  if (!partial?.length) return
                  const url = partial[0]
                  setRunOutputs((prev) => {
                    const next = prev.map((it) => ({ ...it }))
                    while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                    next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                    return next
                  })
                  if (!readRunUi(runToolKey).resultUrl) setRunUrl(url)
                },
                baseUrl: targetBaseUrl,
              })
              let url = res.images?.[0] || ''
              if (!url) throw new Error('没有产出图片')
              const mats = await materializeLocalResultUrls([url])
              url = mats[0] || url
              doneUrls[i] = url
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                return next
              })
              if (!readRunUi(runToolKey).resultUrl) setRunUrl(url)
              const partialDone = doneUrls.filter(Boolean)
              setGenHistory((prev) =>
                prev.map((h) =>
                  h.id === localTaskId
                    ? {
                        ...h,
                        images: partialDone,
                        coverUrl: partialDone[0] || h.coverUrl || null,
                        status: 'running' as const,
                        statusMessage: total > 1 ? `已完成 ${partialDone.length}/${total} 张` : '生成中',
                        title: total > 1 ? `${tool.name} · ${partialDone.length}/${total} 张` : h.title,
                      }
                    : h,
                ),
              )
            } catch (itemErr) {
              if (itemErr instanceof DOMException && itemErr.name === 'AbortError') throw itemErr
              const rawItemMsg = itemErr instanceof Error ? itemErr.message : '生成失败'
              const msg = friendlyBatchError(rawItemMsg, runToolKey)
              batchErrors.push(msg)
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                next[i] = { url: '', status: 'failed', error: msg, elapsed: next[i]?.elapsed || 0 }
                return next
              })
              console.warn('[local][face-swap] batch item failed', i, msg)
            }
          }
        } finally {
          window.clearInterval(elapsedTimer)
        }
        const finalImages = doneUrls.filter(Boolean)
        if (finalImages.length === 0) {
          const tip = batchErrors[0] || '没有产出图片'
          throw new Error(total > 1 ? `全部 ${total} 张都失败了：${tip}` : tip)
        }
        setRunUrl(finalImages[0])
        setRunOutputs(targetNames.map((_, j) => {
          if (doneUrls[j]) return { url: doneUrls[j], status: 'done' as const, elapsed: 0 }
          return { url: '', status: 'failed' as const, error: batchErrors[0] || '未生成', elapsed: 0 }
        }))
        const failN = batchErrors.length
        setRunStatus(
          failN > 0
            ? `已完成（成功 ${finalImages.length}/${total}，失败 ${failN}）`
            : total > 1
              ? `已完成（${finalImages.length} 张）`
              : '已完成',
        )
        if (failN > 0) setRunError(null)
        const paramsSnapshot: ParamsSnapshot = {
          toolKey: tool.toolKey,
          scalars: { ...scalars },
          uploadedFilenames: { ...uploadedFilenames },
          multiUploadedFilenames: { ...multiUploadedFilenames },
          prompt,
        }
        const coverUrl = finalImages[0] || nextSlots.personImage?.previewUrl || null
        const title = `${tool.name} · 本地${total > 1 ? ` · ${finalImages.length}张` : ''}`
        const histId = localTaskId
        setRunTaskId(histId)
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === histId
              ? {
                  ...h,
                  images: finalImages,
                  paramsSnapshot,
                  coverUrl,
                  title,
                  status: 'succeeded' as const,
                  hasResult: true,
                  resultCount: Math.max(1, (finalImages || []).length || (h.images || []).length || 1),
                  coverDataUrl: null,
                  statusMessage: failN > 0 ? `成功 ${finalImages.length}/${total}，失败 ${failN}` : undefined,
                }
              : h,
          ),
        )
        void persistHistoryDataUrls(histId, finalImages, setGenHistory)
        void (async () => {
          const uploadedImages: Record<string, SnapshotImage> = {}
          for (const key of ['personImage', 'personAngleImage1', 'personAngleImage2', 'personAngleImage3'] as const) {
            const s = nextSlots[key]
            if (s?.file) {
              const f = s.file as File
              uploadedImages[key] = { filename: f.name, blob: f, mime: f.type || 'image/png' }
            }
          }
          const multiUploadedImages: Record<string, SnapshotImage[]> = {}
          const poseList = (nextMulti.poseBgImages || []).filter((item) => item?.file)
          if (poseList.length) {
            multiUploadedImages.poseBgImages = poseList.map((item, i) => ({
              filename: (item.file as File).name || `pose-${i + 1}.png`,
              blob: item.file as File,
              mime: (item.file as File).type || 'image/png',
            }))
          }
          const fullSnap: ParamsSnapshot = { ...paramsSnapshot, uploadedImages, multiUploadedImages }
          setGenHistory((prev) => prev.map((h) => (h.id === histId ? { ...h, paramsSnapshot: fullSnap } : h)))
          try {
            await saveJobInputSnapshot({
              jobId: histId,
              toolKey: tool.toolKey,
              uploadedImages,
              multiUploadedImages,
            })
          } catch (e) {
            console.warn('[history][face-swap-local] saveJobInputSnapshot failed', e)
          }
          await persistGeneratedBlobs({
            jobId: histId,
            toolKey: tool.toolKey,
            urls: finalImages,
            paramsSnapshot: fullSnap,
            prompt,
            scalars: { ...scalars },
            name: title,
          })
        })()
        return
      }

      // 姿势迁移本地：每次只跑第一张姿势
      if (tool.toolKey === 'pose-transfer') {
        const variant = resolvePoseTransferLocalVariant(scalars)
        const personName = uploadedFilenames.personImage
        if (!personName) throw new Error('请先上传人物图')
        const poseName = (multiUploadedFilenames.poseImages || []).filter(Boolean)[0]
        if (!poseName) throw new Error('请先上传姿势参考图')
        const startedAt = Date.now()
        const elapsedTimer = window.setInterval(
          () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
          1000,
        )
        let finalImages: string[] = []
        try {
          setRunStatus(`姿势迁移（模型${variant}）…`)
          const wf = buildPoseTransferLocalWorkflow({
            uploadedFilenames,
            multiUploadedFilenames,
            scalars,
            poseFilename: poseName,
          })
          const promptId = await queuePrompt(wf, targetBaseUrl)
          bindComfyPromptToHistory(setGenHistory, {
            taskId: localTaskId,
            promptId,
            baseUrl: targetBaseUrl,
            expectMin: 1,
            saveNodeIds,
          })
          // 最近任务 id 固定为 localTaskId，不随 comfy promptId 改名（避免侧栏刷乱）
          setRunTaskId(localTaskId)
          const res = await pollForResult(promptId, {
            intervalMs: 1500,
            deadlineMs: 20 * 60 * 1000,
            signal: runCtrl.signal,
            onStatus: (t) => setRunStatus(t || `姿势迁移（模型${variant}）…`),
            onElapsed: () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
            saveNodeIds,
            expectMinImages: 1,
            onImages: (partial) => {
              if (!partial?.length) return
              setRunOutputs(partial.map((url) => ({ url, status: 'done' as const })))
              setRunUrl(partial[0] || null)
            },
            baseUrl: targetBaseUrl,
          })
          finalImages = res.images?.[0] ? [res.images[0]] : []
        } finally {
          window.clearInterval(elapsedTimer)
        }
        if (finalImages.length === 0) throw new Error('没有产出图片')
        // 本机成片转 blob，结果区/历史封面可立刻显示
        finalImages = await materializeLocalResultUrls(finalImages)
        setRunUrl(finalImages[0])
        setRunOutputs(finalImages.map((url) => ({ url, status: 'done' as const })))
        setRunStatus('已完成')
        const paramsSnapshot: ParamsSnapshot = {
          toolKey: tool.toolKey,
          scalars: { ...scalars },
          uploadedFilenames: { ...uploadedFilenames },
          multiUploadedFilenames: { ...multiUploadedFilenames },
          prompt,
        }
        const coverUrl = finalImages[0] || nextSlots.personImage?.previewUrl || null
        const title = `${tool.name} · 模型${variant}`
        const histId = localTaskId
        setRunTaskId(histId)
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === histId
              ? {
                  ...h,
                  images: finalImages,
                  paramsSnapshot,
                  coverUrl,
                  title,
                  status: 'succeeded' as const,
                  hasResult: true,
                  resultCount: Math.max(1, (finalImages || []).length || (h.images || []).length || 1),
                  coverDataUrl: null,
                  statusMessage: undefined,
                }
              : h,
          ),
        )
        void persistHistoryDataUrls(histId, finalImages, setGenHistory)
        void (async () => {
          const uploadedImages: Record<string, SnapshotImage> = {}
          if (nextSlots.personImage?.file) {
            const f = nextSlots.personImage.file as File
            uploadedImages.personImage = { filename: f.name, blob: f, mime: f.type || 'image/png' }
          }
          const multiUploadedImages: Record<string, SnapshotImage[]> = {}
          const first = (nextMulti.poseImages || []).find((item) => item?.file)
          if (first?.file) {
            multiUploadedImages.poseImages = [{
              filename: (first.file as File).name,
              blob: first.file as File,
              mime: (first.file as File).type || 'image/png',
            }]
          }
          const fullSnap: ParamsSnapshot = { ...paramsSnapshot, uploadedImages, multiUploadedImages }
          setGenHistory((prev) => prev.map((h) => (h.id === histId ? { ...h, paramsSnapshot: fullSnap } : h)))
          await persistGeneratedBlobs({
            jobId: histId,
            toolKey: tool.toolKey,
            urls: finalImages,
            paramsSnapshot: fullSnap,
            prompt,
            scalars: { ...scalars },
            name: tool.name,
          })
        })()
        return
      }

      // 高清放大本地：批量按张串行（本机 Comfy 同时只跑 1 路）
      // 结果区预填格子：第 1 张「生成中」，其余「排队中」；跑完一张立刻露出成片
      if (tool.toolKey === 'face-upscale') {
        const variant = resolveFaceUpscaleLocalVariant(scalars)
        if (!variant) {
          throw new Error('初中生脸部修复暂不支持本机，请切换到云端，或改用通用/丁真版本')
        }
        const imageNames = (multiUploadedFilenames.images || []).filter(Boolean)
        if (imageNames.length === 0) throw new Error('请先上传待高清图片')
        const total = imageNames.length
        const startedAt = Date.now()
        const elapsedTimer = window.setInterval(
          () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
          1000,
        )
        // 预填批量占位：先让结果区立刻显示 生成中/排队中
        const batchSlots: ResultItem[] = imageNames.map((_, i) => ({
          url: '',
          status: i === 0 ? ('processing' as const) : ('pending' as const),
          elapsed: 0,
        }))
        setRunOutputs(batchSlots)
        setRunUrl(null)
        setRunStatus(
          total > 1
            ? `本地高清处理中（1/${total}，其余排队）…`
            : '高清处理中…',
        )
        const doneUrls: string[] = []
        const batchErrors: string[] = []
        try {
          for (let i = 0; i < total; i++) {
            if (runCtrl.signal.aborted) throw new DOMException('已取消', 'AbortError')
            const filename = imageNames[i]
            // 当前张 → 生成中；未跑的保持排队
            setRunOutputs((prev) => {
              const next = prev.length === total
                ? prev.map((it) => ({ ...it }))
                : imageNames.map((_, j) => ({
                    url: doneUrls[j] || '',
                    status: (doneUrls[j]
                      ? 'done'
                      : j === i
                        ? 'processing'
                        : j < i
                          ? 'failed'
                          : 'pending') as ResultItem['status'],
                    elapsed: 0,
                  }))
              for (let j = 0; j < total; j++) {
                if (doneUrls[j]) {
                  next[j] = { ...next[j], url: doneUrls[j], status: 'done' }
                } else if (j === i) {
                  next[j] = { ...next[j], url: '', status: 'processing', elapsed: 0 }
                } else if (j > i && next[j]?.status !== 'failed') {
                  next[j] = { ...next[j], url: '', status: 'pending' }
                }
              }
              return next
            })
            setRunStatus(
              total > 1
                ? `本地高清处理中（第 ${i + 1}/${total} 张，其余排队）…`
                : '高清处理中…',
            )
            try {
              const wf = buildFaceUpscaleLocalWorkflow({
                uploadedFilenames,
                multiUploadedFilenames: {
                  ...multiUploadedFilenames,
                  // 每次只注入当前这一张，避免工作流取到整批第一张
                  images: [filename],
                },
                scalars,
                imageFilename: filename,
              })
              const promptId = await queuePrompt(wf, targetBaseUrl)
              bindComfyPromptToHistory(setGenHistory, {
                taskId: localTaskId,
                promptId,
                baseUrl: targetBaseUrl,
                expectMin: 1,
                saveNodeIds,
              })
              // 结果区任务号可跟最新 prompt；最近任务始终用 localTaskId 一条聚合，不拆不改 id
              setRunTaskId(localTaskId)
              // 丁真/通用/仅高清：只收该变体最终 SaveImage，不要扫中间预览图
              const variantSaveIds = listFaceUpscaleLocalSaveNodeIdsForVariant(variant)
              const res = await pollForResult(promptId, {
                intervalMs: 1500,
                deadlineMs: 20 * 60 * 1000,
                signal: runCtrl.signal,
                onStatus: (t) =>
                  setRunStatus(
                    total > 1
                      ? `第 ${i + 1}/${total} 张：${t || '生成中'}（其余排队）`
                      : (t || '高清处理中…'),
                  ),
                onElapsed: () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
                saveNodeIds: variantSaveIds,
                expectMinImages: 1,
                onImages: (partial) => {
                  if (!partial?.length) return
                  const url = partial[0]
                  // 边出边写当前格，避免回收失败时结果区空白
                  setRunOutputs((prev) => {
                    const next = prev.map((it) => ({ ...it }))
                    while (next.length < total) {
                      next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                    }
                    next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                    return next
                  })
                  if (!doneUrls[0] && i === 0) setRunUrl(url)
                  else if (!readRunUi(runToolKey).resultUrl) setRunUrl(url)
                },
                baseUrl: targetBaseUrl,
              })
              let url = res.images?.[0] || ''
              if (!url) throw new Error('没有产出图片')
              // 本机成片转 blob，结果区/历史封面可立刻显示
              const mats = await materializeLocalResultUrls([url])
              url = mats[0] || url
              doneUrls[i] = url
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) {
                  next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                }
                next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                // 下一张标为即将处理前的排队态（循环开头会改 processing）
                return next
              })
              if (i === 0 || !readRunUi(runToolKey).resultUrl) setRunUrl(url)
              // 边跑边把已完成图写进「同一条」最近任务
              const partialDone = doneUrls.filter(Boolean)
              setGenHistory((prev) =>
                prev.map((h) =>
                  h.id === localTaskId
                    ? {
                        ...h,
                        images: partialDone,
                        coverUrl: partialDone[0] || h.coverUrl || null,
                        status: 'running' as const,
                        statusMessage:
                          total > 1
                            ? `已完成 ${partialDone.length}/${total} 张`
                            : '生成中',
                        title:
                          total > 1
                            ? `${tool.name} · ${partialDone.length}/${total} 张`
                            : h.title,
                      }
                    : h,
                ),
              )
            } catch (itemErr) {
              if (
                itemErr instanceof DOMException && itemErr.name === 'AbortError'
              ) {
                throw itemErr
              }
              const rawItemMsg = itemErr instanceof Error ? itemErr.message : '生成失败'
              const msg = friendlyBatchError(rawItemMsg, runToolKey)
              batchErrors.push(msg)
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) {
                  next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                }
                next[i] = {
                  url: '',
                  status: 'failed',
                  error: msg,
                  elapsed: next[i]?.elapsed || 0,
                }
                return next
              })
              // eslint-disable-next-line no-console
              console.warn('[local][face-upscale] batch item failed', i, msg)
            }
          }
        } finally {
          window.clearInterval(elapsedTimer)
        }

        const finalImages = doneUrls.filter(Boolean)
        if (finalImages.length === 0) {
          const tip = batchErrors[0] || '没有产出图片'
          throw new Error(total > 1 ? `全部 ${total} 张都失败了：${tip}` : tip)
        }
        const failN = batchErrors.length
        // 保留失败格
        const finalOutputs: ResultItem[] = imageNames.map((_, j) => {
          if (doneUrls[j]) return { url: doneUrls[j], status: 'done' as const, elapsed: 0 }
          const cached = taskResultCacheRef.current[localTaskId]?.resultOutputs?.[j]
          if (cached?.status === 'failed') {
            return {
              url: '',
              status: 'failed' as const,
              error: cached.error || batchErrors[0] || '失败',
              elapsed: cached.elapsed || 0,
            }
          }
          return {
            url: '',
            status: 'failed' as const,
            error: batchErrors[0] || '未生成',
            elapsed: 0,
          }
        })
        const statusText =
          failN > 0
            ? `已完成（成功 ${finalImages.length}/${total}，失败 ${failN}）`
            : total > 1
              ? `已完成（${finalImages.length} 张）`
              : '已完成'
        // 强制灌回右侧结果区（修：点过「继续创建」后完成变成空白）
        commitRunResult({
          taskId: localTaskId,
          images: finalImages,
          outputs: finalOutputs,
          statusText,
          errorMsg: null,
        })
        const paramsSnapshot: ParamsSnapshot = {
          toolKey: tool.toolKey,
          scalars: { ...scalars },
          uploadedFilenames: { ...uploadedFilenames },
          multiUploadedFilenames: { ...multiUploadedFilenames },
          prompt,
        }
        const coverUrl = finalImages[0] || null
        const title = `${tool.name} · ${variant === 'upscale-only' ? '仅高清' : variant === 'face-generic' ? '通用' : '丁真'}${total > 1 ? ` · ${finalImages.length}张` : ''}`
        const histId = localTaskId
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === histId
              ? {
                  ...h,
                  images: finalImages,
                  paramsSnapshot,
                  coverUrl,
                  title,
                  status: 'succeeded' as const,
                  hasResult: true,
                  resultCount: Math.max(1, (finalImages || []).length || (h.images || []).length || 1),
                  coverDataUrl: null,
                  statusMessage:
                    failN > 0
                      ? `成功 ${finalImages.length}/${total}，失败 ${failN}`
                      : undefined,
                }
              : h,
          ),
        )
        void persistHistoryDataUrls(histId, finalImages, setGenHistory)
        void (async () => {
          const multiUploadedImages: Record<string, SnapshotImage[]> = {}
          const captured: SnapshotImage[] = []
          for (const item of nextMulti.images || []) {
            if (item?.file) {
              captured.push({
                filename: (item.file as File).name,
                blob: item.file as File,
                mime: (item.file as File).type || 'image/png',
              })
              continue
            }
            // 没有 File 时尽量从预览物化，避免回看丢「待高清图片」
            if (item?.previewUrl) {
              try {
                const b = await fetch(item.previewUrl).then((r) => r.blob()).catch(() => null)
                if (b && b.size >= 32) {
                  captured.push({
                    filename: item.serverUrl || `upscale-input-${captured.length + 1}.png`,
                    blob: b,
                    mime: b.type || 'image/png',
                  })
                }
              } catch { /* ignore */ }
            }
          }
          if (captured.length) multiUploadedImages.images = captured
          const fullSnap: ParamsSnapshot = { ...paramsSnapshot, multiUploadedImages }
          setGenHistory((prev) => prev.map((h) => (h.id === histId ? { ...h, paramsSnapshot: fullSnap } : h)))
          try {
            if (captured.length) {
              await saveJobInputSnapshot({
                jobId: histId,
                toolKey: tool.toolKey,
                uploadedImages: {},
                multiUploadedImages,
              })
            }
          } catch (e) {
            console.warn('[history][face-upscale-local] saveJobInputSnapshot failed', e)
          }
          // 先物化本机 view，再稳健落库，避免刷新后裂图
          let toSave = finalImages.slice()
          try {
            const mats = await materializeLocalResultUrls(finalImages)
            if (mats.length) toSave = mats
          } catch { /* ignore */ }
          await persistGeneratedBlobs({
            jobId: histId,
            toolKey: tool.toolKey,
            urls: toSave,
            paramsSnapshot: fullSnap,
            prompt,
            scalars: { ...scalars },
            name: title,
          })
        })()
        return
      }

      // 本地棚拍：几张姿势参考就串行跑几单（与云端一致；云端最多 3 路并发，本地一台 Comfy 逐张排队）
      // 右侧先铺 N 个框：第 1 张 processing，其余 pending；先完成的先出图
      if (tool.toolKey === 'product-shoot') {
        const poseNames = (multiUploadedFilenames.poseImages || []).filter(Boolean)
        if (poseNames.length === 0) throw new Error('请先上传姿势参考图')
        // 模特预设：丁真走工作流内置人物图，可不要求已上传 personImage 文件名
        let modelPreset = 'dingzhen'
        try {
          modelPreset = String(
            (scalars as any).modelPreset ||
              localStorage.getItem('workbench_model_preset') ||
              'dingzhen',
          )
        } catch {
          modelPreset = 'dingzhen'
        }
        const useDingzhenBuiltin =
          modelPreset === 'dingzhen' || modelPreset === '丁真'
        if (!useDingzhenBuiltin && !uploadedFilenames.personImage) {
          throw new Error('请先上传人物形象')
        }
        if (!uploadedFilenames.figureImage) throw new Error('请先上传身材比例')
        if (!uploadedFilenames.styleImage) throw new Error('请先上传上装/款式')
        const shootScalars: Record<string, string | boolean> = {
          ...scalars,
          modelPreset,
        }
        const total = poseNames.length
        const startedAt = Date.now()
        const elapsedTimer = window.setInterval(
          () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
          1000,
        )
        setRunOutputs(poseNames.map((_, i) => ({
          url: '',
          status: (i === 0 ? 'processing' : 'pending') as ResultItem['status'],
          elapsed: 0,
        })))
        setRunUrl(null)
        setRunStatus(
          total > 1
            ? `本地棚拍处理中（1/${total}，其余排队）…`
            : '本地棚拍生成中…',
        )
        const doneUrls: string[] = []
        const batchErrors: string[] = []
        try {
          for (let i = 0; i < total; i++) {
            if (runCtrl.signal.aborted) throw new DOMException('已取消', 'AbortError')
            const poseName = poseNames[i]
            setRunOutputs((prev) => poseNames.map((_, j) => {
              if (doneUrls[j]) return { url: doneUrls[j], status: 'done' as const, elapsed: prev[j]?.elapsed || 0 }
              if (j === i) return { url: '', status: 'processing' as const, elapsed: 0 }
              if (prev[j]?.status === 'failed') return { ...prev[j], url: '', status: 'failed' as const }
              return { url: '', status: 'pending' as const, elapsed: 0 }
            }))
            setRunStatus(
              total > 1
                ? `本地棚拍第 ${i + 1}/${total} 张姿势，其余排队…`
                : '本地棚拍生成中…',
            )
            try {
              const wf = tool.buildComfyWorkflow!({
                uploadedFilenames,
                multiUploadedFilenames: {
                  ...multiUploadedFilenames,
                  // 每次只喂当前这一张姿势
                  poseImages: [poseName],
                },
                scalars: shootScalars,
                apiKey: wfApiKey,
              })
              // eslint-disable-next-line no-console
              console.log('[workbench][product-shoot] batch pose', {
                index: i + 1,
                total,
                pose: poseName,
                modelPreset,
                person: (wf as any)['12']?.inputs?.image,
                save: (wf as any)['38']?.inputs?.images,
                gen: (wf as any)['65']?.class_type || (wf as any)['64']?.class_type || (wf as any)['58']?.class_type,
              })
              const promptId = await queuePrompt(wf, targetBaseUrl)
              bindComfyPromptToHistory(setGenHistory, {
                taskId: localTaskId,
                promptId,
                baseUrl: targetBaseUrl,
                expectMin: 1,
                saveNodeIds,
              })
              setRunTaskId(localTaskId)
              const res = await pollForResult(promptId, {
                intervalMs: 1500,
                deadlineMs: 25 * 60 * 1000,
                signal: runCtrl.signal,
                onStatus: (t) =>
                  setRunStatus(
                    total > 1
                      ? `第 ${i + 1}/${total} 张：${t || '生成中'}（其余排队）`
                      : (t || '本地棚拍生成中…'),
                  ),
                onElapsed: () => setRunElapsed(Math.floor((Date.now() - startedAt) / 1000)),
                saveNodeIds,
                expectMinImages: 1,
                baseUrl: targetBaseUrl,
                onImages: (partial) => {
                  if (!partial?.length) return
                  const url = partial[0]
                  setRunOutputs((prev) => {
                    const next = prev.map((it) => ({ ...it }))
                    while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                    next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                    return next
                  })
                  // 先出的先展示封面
                  if (!readRunUi(runToolKey).resultUrl) setRunUrl(url)
                },
              })
              let url = res.images?.[0] || ''
              if (!url) throw new Error('没有产出图片')
              const mats = await materializeLocalResultUrls([url])
              url = mats[0] || url
              doneUrls[i] = url
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                next[i] = { url, status: 'done', elapsed: next[i]?.elapsed || 0 }
                return next
              })
              if (!readRunUi(runToolKey).resultUrl) setRunUrl(url)
              const partialDone = doneUrls.filter(Boolean)
              setGenHistory((prev) =>
                prev.map((h) =>
                  h.id === localTaskId
                    ? {
                        ...h,
                        images: partialDone,
                        coverUrl: partialDone[0] || h.coverUrl || null,
                        status: 'running' as const,
                        statusMessage: total > 1 ? `已完成 ${partialDone.length}/${total} 张` : '生成中',
                        title: total > 1
                          ? `${String(scalars.aspectRatio ?? '2:3')} · ${partialDone.length}/${total} 个姿势`
                          : h.title,
                      }
                    : h,
                ),
              )
            } catch (itemErr) {
              if (itemErr instanceof DOMException && itemErr.name === 'AbortError') throw itemErr
              const rawItemMsg = itemErr instanceof Error ? itemErr.message : '生成失败'
              const msg = friendlyBatchError(rawItemMsg, runToolKey)
              batchErrors.push(msg)
              setRunOutputs((prev) => {
                const next = prev.map((it) => ({ ...it }))
                while (next.length < total) next.push({ url: '', status: 'pending' as const, elapsed: 0 })
                next[i] = { url: '', status: 'failed', error: msg, elapsed: next[i]?.elapsed || 0 }
                return next
              })
              // eslint-disable-next-line no-console
              console.warn('[local][product-shoot] batch pose failed', i, msg)
            }
          }
        } finally {
          window.clearInterval(elapsedTimer)
        }

        const finalImages = doneUrls.filter(Boolean)
        if (finalImages.length === 0) {
          const tip = batchErrors[0] || '没有产出图片'
          throw new Error(total > 1 ? `全部 ${total} 张姿势都失败了：${tip}` : tip)
        }
        const failN = batchErrors.length
        // 保留失败格，方便看见哪张姿势挂了；必须按姿势槽位写满，不能收成 1 张
        const finalOutputs: ResultItem[] = poseNames.map((_, j) => {
          if (doneUrls[j]) return { url: doneUrls[j], status: 'done' as const, elapsed: 0 }
          return {
            url: '',
            status: 'failed' as const,
            error: batchErrors[0] || '未生成',
            elapsed: 0,
          }
        })
        const statusText =
          failN > 0
            ? `已完成（成功 ${finalImages.length}/${total}，失败 ${failN}）`
            : total > 1
              ? `已完成（${finalImages.length} 张）`
              : '已完成'
        // 强制灌回结果区全部成片（与高清批量一致，避免只留封面）
        commitRunResult({
          taskId: localTaskId,
          images: finalImages,
          outputs: finalOutputs,
          statusText,
          errorMsg: failN > 0 ? null : null,
        })
        if (failN > 0) setRunError(null)

        const paramsSnapshot: ParamsSnapshot = {
          toolKey: tool.toolKey,
          scalars: { ...shootScalars },
          uploadedFilenames: { ...uploadedFilenames },
          multiUploadedFilenames: { ...multiUploadedFilenames },
          prompt,
        }
        const coverUrl = finalImages[0] || nextSlots.styleImage?.previewUrl || nextSlots.personImage?.previewUrl || null
        const ar = String(shootScalars.aspectRatio ?? '3:4')
        const title = `${ar} · ${finalImages.length}${failN ? `/${total}` : ''} 个姿势`
        const histId = localTaskId
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === histId
              ? {
                  ...h,
                  images: finalImages.slice(),
                  paramsSnapshot,
                  coverUrl,
                  title,
                  status: 'succeeded' as const,
                  hasResult: true,
                  resultCount: Math.max(1, (finalImages || []).length || (h.images || []).length || 1),
                  coverDataUrl: null,
                  statusMessage: failN > 0 ? `成功 ${finalImages.length}/${total}，失败 ${failN}` : undefined,
                }
              : h,
          ),
        )
        void persistHistoryDataUrls(histId, finalImages.slice(), setGenHistory)
        void (async () => {
          const uploadedImages: Record<string, SnapshotImage> = {}
          for (const [key, filename] of Object.entries(uploadedFilenames)) {
            const img = await captureSlotImage(nextSlots[key], filename, targetBaseUrl)
            if (img) uploadedImages[key] = img
          }
          const multiUploadedImages: Record<string, SnapshotImage[]> = {}
          for (const [key, names] of Object.entries(multiUploadedFilenames)) {
            const list = nextMulti[key] || []
            const captured: SnapshotImage[] = []
            for (let i = 0; i < names.length; i++) {
              const filename = names[i]
              const item = list.find((x) => x.serverUrl === filename) || list[i]
              if (item?.file) {
                captured.push({
                  filename,
                  blob: item.file,
                  mime: item.file.type || guessMime(filename),
                })
                continue
              }
              if (item?.previewUrl) {
                const b = await blobFromUrl(item.previewUrl)
                if (b) {
                  captured.push({ filename, blob: b, mime: b.type || guessMime(filename) })
                  continue
                }
              }
              const viewUrl = viewImageUrlFromRef(filename, 'input', targetBaseUrl)
              const b = viewUrl ? await blobFromUrl(viewUrl) : null
              if (b) captured.push({ filename, blob: b, mime: b.type || guessMime(filename) })
            }
            if (captured.length) multiUploadedImages[key] = captured
          }
          const fullSnap: ParamsSnapshot = { ...paramsSnapshot, uploadedImages, multiUploadedImages }
          setGenHistory((prev) =>
            prev.map((h) => (h.id === histId ? { ...h, paramsSnapshot: fullSnap } : h)),
          )
          try {
            await saveJobInputSnapshot({
              jobId: histId,
              toolKey: tool.toolKey,
              uploadedImages,
              multiUploadedImages,
            })
          } catch (e) {
            console.warn('[history][product-shoot-local] saveJobInputSnapshot failed', e)
          }
          // 稳健落库：blob:/本机 view 都走 XHR，避免 fetch 失败导致刷新后图全丢
          await persistGeneratedBlobs({
            jobId: histId,
            toolKey: tool.toolKey,
            urls: finalImages,
            paramsSnapshot: fullSnap,
            prompt,
            scalars: { ...shootScalars },
            name: title,
          })
          try { window.dispatchEvent(new Event('gen-history-updated')) } catch { /* ignore */ }
        })()
        return
      }

      const pollSaveNodeIds = saveNodeIds
      const wf = tool.buildComfyWorkflow!({
        uploadedFilenames,
        multiUploadedFilenames,
        scalars,
        apiKey: wfApiKey,
      })
      console.log('[workbench] 工作流关键节点', {
        person: (wf as any)['12']?.inputs?.image || (wf as any)['347']?.inputs?.image,
        figure: (wf as any)['61']?.inputs?.image || (wf as any)['346']?.inputs?.image,
        style: (wf as any)['6']?.inputs?.image || (wf as any)['83']?.inputs?.image,
        pose: (wf as any)['59']?.inputs?.image,
        outdoorScene: (wf as any)['1']?.inputs?.image,
        outdoorPerson1: (wf as any)['26']?.inputs?.image,
        outdoorPerson2: (wf as any)['27']?.inputs?.image,
        colorGarment: (wf as any)[COLOR_SWAP_LOCAL_META.garmentNode]?.inputs?.image,
        colorRef: (wf as any)[COLOR_SWAP_LOCAL_META.colorRefNode]?.inputs?.image,
        colorPrompt: (wf as any)[COLOR_SWAP_LOCAL_META.promptNode]?.inputs?.prompt,
        upscale: (wf as any)['20']?.inputs?.image || (wf as any)['419']?.inputs?.image || (wf as any)['400']?.inputs?.image,
        rhKeySet: Boolean(
          (wf as any)['48']?.inputs?.apiKey || (wf as any)['49']?.inputs?.apiKey,
        ),
      })
      const promptId = await queuePrompt(wf, targetBaseUrl)
      // 最近任务 id 固定为 localTaskId；promptId 仅用于轮询本机 Comfy
      setRunTaskId(localTaskId)

      // 外景：多人图是输入参考，成片固定 1 张；棚拍等仍按姿势张数
      const poseCount = (multiUploadedFilenames.poseImages || []).filter(Boolean).length
      const expectCount =
        tool.toolKey === 'outdoor-shoot' || tool.toolKey === 'color-swap' || tool.toolKey === 'person-three-view' || tool.toolKey === 'flat-to-3d'
          ? 1
          : Math.max(1, poseCount)
      const deadlineMin =
        tool.toolKey === 'outdoor-shoot' || tool.toolKey === 'color-swap' || tool.toolKey === 'person-three-view' || tool.toolKey === 'flat-to-3d'
          ? 25
          : Math.max(15, Math.max(1, poseCount) * 6)
      bindComfyPromptToHistory(setGenHistory, {
        taskId: localTaskId,
        promptId,
        baseUrl: targetBaseUrl,
        expectMin: expectCount,
        saveNodeIds: pollSaveNodeIds,
      })
      // 生成过程只更新状态文字（已拿到 X/N 张），不渲染成片，避免中间态出问题
      const res = await pollForResult(promptId, {
        intervalMs: 1500,
        deadlineMs: deadlineMin * 60 * 1000,
        signal: runCtrl.signal,
        onStatus: (t) => setRunStatus(
          t || (
            tool.toolKey === 'outdoor-shoot' ? '外景生成中…'
            : tool.toolKey === 'color-swap' ? '换色生成中…'
             : tool.toolKey === 'person-three-view' ? '三视图生成中…'
             : tool.toolKey === 'flat-to-3d' ? '平铺转3D生成中…'
             : t
          ),
        ),
        onElapsed: (s) => setRunElapsed(s),
        onImages: (partial) => {
          if (!partial.length) return
          // 外景/换色/三视图：中途也只展示 1 张成片，杜绝中间图/多 URL 进结果区
          const shown = capResultUrlsByInputCount(tool.toolKey, partial, expectCount)
          if (!shown.length) return
          setRunStatus(
            expectCount <= 1
              ? (tool.toolKey === 'outdoor-shoot' ? '外景生成中…'
                : tool.toolKey === 'color-swap' ? '换色生成中…'
             : tool.toolKey === 'person-three-view' ? '三视图生成中…'
             : tool.toolKey === 'flat-to-3d' ? '平铺转3D生成中…'
                 : '生成中…')
              : `生成中…（已出 ${shown.length}/${expectCount} 张）`,
          )
          // 中途出图也强制绑回当前任务，避免「继续创建」后结果区仍是空壳
          writeRunUi(runToolKey, {
            resultTaskId: localTaskId,
            resultUrl: shown[0] || null,
            resultOutputs: shown.map((url) => ({ url, status: 'done' as const })),
          })
          setGenHistory((prev) =>
            prev.map((h) =>
              h.id === localTaskId
                ? {
                    ...h,
                    images: shown.slice(),
                    coverUrl: shown[0] || h.coverUrl || null,
                    status: 'running' as const,
                    hasResult: true,
                    resultCount: Math.max(shown.length, 1),
                    statusMessage:
                      expectCount <= 1
                        ? '生成中…'
                        : `已出 ${shown.length}/${expectCount} 张`,
                  }
                : h,
            ),
          )
          // 单成片工具：中途一出图就落本地库，刷新后可秒回填（不必等任务完全收尾）
          if (
            tool.toolKey === 'outdoor-shoot' ||
            tool.toolKey === 'color-swap' ||
            tool.toolKey === 'person-three-view' ||
            tool.toolKey === 'flat-to-3d' ||
            expectCount <= 1
          ) {
            void persistGeneratedBlobs({
              jobId: localTaskId,
              toolKey: tool.toolKey,
              urls: shown.slice(0, 1),
              name: tool.name,
            })
          }
        },
        saveNodeIds: pollSaveNodeIds,
        expectMinImages: expectCount,
        maxImages: (tool.toolKey === 'outdoor-shoot' || tool.toolKey === 'color-swap' || tool.toolKey === 'person-three-view' || tool.toolKey === 'flat-to-3d') ? 1 : 0,
        baseUrl: targetBaseUrl,
      })

      if (res.images.length === 0) throw new Error('没有产出图片')
      // 全部完成后一次性渲染；按工具期望张数硬收口（外景/换色/三视图=1）
      let finalImages = capResultUrlsByInputCount(tool.toolKey, res.images || [], expectCount)
      if (finalImages.length === 0) throw new Error('没有产出图片')
      finalImages = await materializeLocalResultUrls(finalImages)
      finalImages = capResultUrlsByInputCount(tool.toolKey, finalImages, expectCount)
      // 外景/换色/三视图绝对单张（RH 节点偶发同一成片两份文件名）
      if (tool.toolKey === 'outdoor-shoot' || tool.toolKey === 'color-swap' || tool.toolKey === 'person-three-view' || tool.toolKey === 'flat-to-3d') {
        const one = pickPrimaryResultUrl(tool.toolKey, finalImages)
        finalImages = one ? [one] : []
      }
      if (finalImages.length === 0) throw new Error('没有产出图片')
      // 强制灌回结果区（即使点过「继续创建」解绑预览，也要把成片钉回当前任务）
      commitRunResult({
        taskId: localTaskId,
        images: finalImages,
        outputs: finalImages.map((url) => ({ url, status: 'done' as const })),
        statusText:
          finalImages.length > 1
            ? `已完成（${finalImages.length} 张）`
            : '已完成',
      })
      // 对比用输入图：外景主参考 / 换色衣服 / 换装待换装 / 换脸待换脸
      if (tool.toolKey === 'outdoor-shoot') {
        const scenePrev =
          nextSlots?.sceneImage?.previewUrl ||
          runSlots?.sceneImage?.previewUrl ||
          (slotsLiveRef.current as any)?.sceneImage?.previewUrl ||
          null
        setRunBefore(scenePrev || null)
      } else if (tool.toolKey === 'color-swap') {
        setRunBefore(
          nextSlots?.garmentImage?.previewUrl ||
          runSlots?.garmentImage?.previewUrl ||
          null,
        )
      } else if (tool.toolKey === 'outfit-change') {
        setRunBefore(
          nextMulti?.personImages?.[0]?.previewUrl ||
          runMulti?.personImages?.[0]?.previewUrl ||
          nextSlots?.personImage?.previewUrl ||
          runSlots?.personImage?.previewUrl ||
          null,
        )
      } else if (tool.toolKey === 'face-swap') {
        setRunBefore(
          nextMulti?.poseBgImages?.[0]?.previewUrl ||
          runMulti?.poseBgImages?.[0]?.previewUrl ||
          nextSlots?.poseBgImage?.previewUrl ||
          runSlots?.poseBgImage?.previewUrl ||
          null,
        )
      }

      // 先立刻落盘文字参数；参考图 blob 异步补齐后更新资产
      const paramsSnapshot: ParamsSnapshot = {
        toolKey: tool.toolKey,
        scalars: { ...scalars },
        uploadedFilenames: { ...uploadedFilenames },
        multiUploadedFilenames: { ...multiUploadedFilenames },
        prompt,
      }

      // 任务封面：优先用第一张生成图（成片），不要用款式图 / 不要保留排队时的参考缩略
      const coverUrl = finalImages[0] || null
      const ar = String(scalars.aspectRatio ?? '3:4')
      const outdoorSceneMode = String(scalars.outdoorSceneMode || 'free').toLowerCase()
      const outdoorIsFixed =
        outdoorSceneMode === 'fixed' ||
        outdoorSceneMode === 'fixed-bg' ||
        outdoorSceneMode === 'fixed_background'
      const title =
        tool.toolKey === 'outdoor-shoot'
          ? `${tool.name} · ${outdoorIsFixed ? '固定背景' : '自由外景'} · ${String(scalars.personMode || 'single') === 'multi' ? '多人' : '单人'} · ${ar}`
          : tool.toolKey === 'color-swap'
            ? `${tool.name} · 本地换色`
            : tool.toolKey === 'person-three-view'
              ? `${tool.name} · 16:9`
            : `${ar} · ${poseCount} 个姿势`

      // 更新之前插入的 running 条目为终态（id 始终用 localTaskId，一条任务收多张）
      const histId = localTaskId
      setRunTaskId(histId)
      setGenHistory((prev) =>
        prev.map((h) =>
          h.id === histId
            ? {
                ...h,
                images: finalImages,
                paramsSnapshot,
                // 立刻切到成片；清掉排队时参考图 coverDataUrl，侧栏才会重做缩略
                coverUrl,
                coverDataUrl: null,
                hasResult: true,
                resultCount: Math.max(1, finalImages.length),
                title,
                status: 'succeeded' as const,
                statusMessage: undefined,
              }
            : h,
        ),
      )
      void persistHistoryDataUrls(histId, finalImages, setGenHistory)

      // 异步：抓取参考图 blob + 成片，写入资产库（含完整可回填图片）
      void (async () => {
        const uploadedImages: Record<string, SnapshotImage> = {}
        for (const [key, filename] of Object.entries(uploadedFilenames)) {
          const img = await captureSlotImage(nextSlots[key], filename, targetBaseUrl)
          if (img) uploadedImages[key] = img
        }
        const multiUploadedImages: Record<string, SnapshotImage[]> = {}
        for (const [key, names] of Object.entries(multiUploadedFilenames)) {
          const list = nextMulti[key] || []
          const captured: SnapshotImage[] = []
          for (let i = 0; i < names.length; i++) {
            const filename = names[i]
            const item = list.find((x) => x.serverUrl === filename) || list[i]
            if (item?.file) {
              captured.push({
                filename,
                blob: item.file,
                mime: item.file.type || guessMime(filename),
              })
              continue
            }
            if (item?.previewUrl) {
              const b = await blobFromUrl(item.previewUrl)
              if (b) {
                captured.push({ filename, blob: b, mime: b.type || guessMime(filename) })
                continue
              }
            }
            const viewUrl = viewImageUrlFromRef(filename, 'input', targetBaseUrl)
            const b = viewUrl ? await blobFromUrl(viewUrl) : null
            if (b) captured.push({ filename, blob: b, mime: b.type || guessMime(filename) })
          }
          if (captured.length) multiUploadedImages[key] = captured
        }

        const fullSnap: ParamsSnapshot = {
          ...paramsSnapshot,
          uploadedImages,
          multiUploadedImages,
        }

        // 历史也补上完整快照（带 blob，用于最近任务栏「一键复刻」回填图片）
        setGenHistory((prev) =>
          prev.map((h) => (h.id === histId ? { ...h, paramsSnapshot: fullSnap } : h)),
        )

        await persistGeneratedBlobs({
          jobId: histId,
          toolKey: tool.toolKey,
          urls: finalImages,
          paramsSnapshot: fullSnap,
          prompt,
          scalars: { ...scalars },
          name: tool.name,
        })
      })()
    } catch (e) {
      const msg = e instanceof Error ? e.message : '生成失败'
      const isAbort = msg === '已取消' || (e instanceof DOMException && e.name === 'AbortError')
      const userCancelled = isAbort && cancelRequestedTaskIdsRef.current.has(localTaskId)
      const reconnectInterrupted = isAbort && isRhTool && !userCancelled
      // 失败归属必须使用本次运行的任务 ID。resultTaskId 是结果区当前查看的任务，
      // 用户可能仍在看上一单，不能拿它来覆盖本次任务状态或图片。
      const failedId = localTaskId
      const taskCache = taskResultCacheRef.current[localTaskId]
      const currentUi = readRunUi(runToolKey)
      const currentOutputs = currentUi.resultTaskId === localTaskId
        ? currentUi.resultOutputs
        : []
      let partialImages = (taskCache?.resultOutputs || currentOutputs).map((it) => it.url).filter(Boolean)
      // 本地已出图但回收/物化阶段报错：有成片就按成功展示，绝不骗人标失败
      if (!isAbort && partialImages.length > 0) {
        try {
          partialImages = await materializeLocalResultUrls(partialImages)
        } catch { /* 保留原 URL */ }
        // 外景/换色：错误回收也只留 1 张，避免结果区 2/2
        partialImages = capResultUrlsByInputCount(
          runToolKey,
          partialImages,
          Math.max(1, inferExpectedResultCount({ toolKey: runToolKey }) || 1),
        )
        setRunUrl(partialImages[0] || null)
        setRunOutputs(partialImages.map((url) => ({ url, status: 'done' as const })))
        setRunError(null)
        setRunStatus(partialImages.length > 1 ? `已完成（${partialImages.length} 张）` : '已完成')
        void buildCurrentSnapshot(failedId, partialImages).then((snap) => {
          setGenHistory((prev) => prev.map((h) => {
            if (h.id !== failedId) return h
            return {
              ...h,
              status: 'succeeded' as const,
              statusMessage: undefined,
              paramsSnapshot: snap,
              images: partialImages,
              coverUrl: partialImages[0] || h.coverUrl || null,
              coverDataUrl: null,
              hasResult: true,
              resultCount: Math.max(1, partialImages.length),
            }
          }))
          void persistHistoryDataUrls(failedId, partialImages, setGenHistory)
        })
      } else {
        const queueBusy = !isAbort && isQueueBusyError(msg)
        const friendly = isAbort ? undefined : friendlyBatchError(msg, runToolKey)
        if (reconnectInterrupted) {
          setRunError(null)
          setRunStatus('连接中断，刷新后自动续查')
        } else if (!isAbort) {
          if (!partialImages.length) {
            // 失败任务必须结束自己的结果槽位；不要保留 processing，
            // 也不要从结果区读取上一任务的图片。
            setRunUrl(null)
            setRunOutputs([{
              url: '',
              status: 'failed',
              error: friendly || '生成失败，请稍后重试',
            }])
          }
          if (queueBusy) {
            // 弹窗提醒；结果区不挂红字
            setPathBlockAlert(queueBusyDialog())
            setRunError(null)
            setRunStatus('请稍后再试')
          } else {
            setRunError(friendly || '生成失败，请稍后重试')
            setRunStatus('failed')
          }
        } else if (userCancelled) {
          // 只有明确点击取消按钮才标 cancelled。
          if (!partialImages.length) {
            setRunUrl(null)
            setRunOutputs([{ url: '', status: 'failed', error: '已取消' }])
          }
          setRunStatus('cancelled')
        }
        // 失败/取消任务：保留当时参数和已上传图片；如果已有部分结果，也一起保留
        void buildCurrentSnapshot(failedId, partialImages).then((snap) => {
          setGenHistory((prev) => prev.map((h) => {
            if (h.id !== failedId) return h
            // 队列满：弹窗已提示，条目保留为排队/失败文案，绝不静默删除
            if (queueBusy) {
              return {
                ...h,
                status: 'failed' as const,
                statusMessage: '云端忙碌，请稍后再试',
                paramsSnapshot: snap,
                images: partialImages,
                coverUrl: partialImages[0] || h.coverUrl || null,
              }
            }
            const nextStatus: 'running' | 'failed' | 'cancelled' = reconnectInterrupted
              ? 'running'
              : userCancelled
                ? 'cancelled'
                : 'failed'
            return {
              ...h,
              status: nextStatus,
              statusMessage: reconnectInterrupted
                ? '连接中断，刷新后自动续查'
                : userCancelled
                  ? '已取消'
                  : friendly,
              paramsSnapshot: snap,
              images: partialImages,
              coverUrl: partialImages[0] || h.coverUrl || null,
            }
          }))
        })
      }
    } finally {
      setRunGenerating(false)
      if (runCtrl && abortByToolRef.current[runToolKey]?.signal === runCtrl.signal) {
        abortByToolRef.current[runToolKey] = null
        if (activeToolKeyRef.current === runToolKey) abortRef.current = null
      }
      delete abortByTaskRef.current[localTaskId]
      cancelRequestedTaskIdsRef.current.delete(localTaskId)
      // 云端/本地统一：本单结束后拉队列下一单（串行，避免 421）
      try {
        const stillCloud = cloudRunningIdsRef.current[runToolKey]
        if (stillCloud) {
          stillCloud.delete(localTaskId)
          if (stillCloud.size === 0) delete cloudRunningIdsRef.current[runToolKey]
          bumpCloudRunningUi()
        }
      } catch { /* ignore */ }
      // 微任务后再泵：本地等空闲；云端继续直接提交，由 RunningHub 判定并发。
      queueMicrotask(() => {
        try {
          const cloudMode =
            runtimeMode === 'cloud' ||
            (runtimeMode !== 'local' && getTool(runToolKey)?.backend === 'runninghub')
          if (cloudMode) {
            void pumpLocalQueue(runToolKey)
          } else if (!readRunUi(runToolKey).isGenerating) {
            void pumpLocalQueue(runToolKey)
          }
        } catch { /* ignore */ }
      })
    }
  }

  function countCloudRunning(toolKey?: string): number {
    if (toolKey) return cloudRunningIdsRef.current[toolKey]?.size || 0
    let n = 0
    for (const set of Object.values(cloudRunningIdsRef.current)) n += set?.size || 0
    return n
  }


  function handleGenerate() {
    const key = tool.toolKey
    const scalarMap = { ...(scalarsLiveRef.current || {}), ...scalars }
    const modeNow: RuntimeMode =
      runtimeMode === 'local'
        ? 'local'
        : runtimeMode === 'cloud'
          ? 'cloud'
          : (tool.backend === 'comfyui-local' ? 'local' : 'cloud')

    // 选了未落地的路径：弹窗提醒，绝不静默改道
    const blocked = getUnsupportedPathAlert(key, modeNow, scalarMap)
    if (blocked) {
      setPathBlockAlert(blocked)
      setErrorMsg(blocked.title)
      writeRunUi(key, { errorMsg: blocked.title, jobDisplayStatus: blocked.title })
      return
    }

    const isLocalRun =
      modeNow === 'local' ||
      (runtimeMode !== 'cloud' && tool.backend !== 'runninghub')
    const cloudNTool = countCloudRunning(key)
    const qLen = (localJobQueueRef.current[key] || []).length

    writeRunUi(key, { errorMsg: null })

    if (isLocalRun) {
      // 本地：始终串行队列（忙也入队）
      const jobId = enqueueLocalJob(key)
      if (jobId) {
        transferDraftToolsRef.current.delete(key)
        void pumpLocalQueue(key)
      }
      return
    }

    const startCloudRun = () => {
      if (cloudNTool === 0 && qLen === 0) {
        writeRunUi(key, { resultTaskId: null, elapsedSec: 0, errorMsg: null })
      }
      const jobId = enqueueLocalJob(key)
      if (jobId) {
        transferDraftToolsRef.current.delete(key)
        void pumpLocalQueue(key)
      }
    }

    startCloudRun()
  }

  function renumberLocalQueue(toolKey: string) {
    const rest = localJobQueueRef.current[toolKey] || []
    if (!rest.length) return
    setGenHistory((prev) =>
      prev.map((h) => {
        const idx = rest.findIndex((j) => j.id === h.id)
        if (idx < 0) return h
        return {
          ...h,
          status: 'queued' as const,
          statusMessage: `排队中（第 ${idx + 1} 位）`,
        }
      }),
    )
  }

  /** 从本地串行队列移除某个尚未开跑的任务；返回是否移除成功 */
  function removeQueuedJob(toolKey: string, jobId: string): boolean {
    const q = localJobQueueRef.current[toolKey] || []
    const next = q.filter((j) => j.id !== jobId)
    if (next.length === q.length) return false
    localJobQueueRef.current[toolKey] = next
    renumberLocalQueue(toolKey)
    return true
  }

  /**
   * 真正停掉本机 Comfy：用历史里的 comfyPromptId（不是前端 taskId）。
   * 与当前顶栏是本地/云端无关——切到云端后取消，也必须 interrupt 本机。
   */
  async function killLocalComfyForTask(taskId: string | null | undefined): Promise<boolean> {
    const tid = String(taskId || '').trim()
    const hist = tid
      ? genHistoryRef.current.find((h) => h.id === tid)
      : null
    const pid = String(hist?.comfyPromptId || '').trim()
    const base = String(hist?.comfyBaseUrl || comfyUrl || getComfyBaseUrl() || '').replace(/\/+$/, '')
    if (pid && base) {
      try {
        await cancelComfyJob(pid, base)
        return true
      } catch {
        return false
      }
    }
    // 还没拿到 promptId（上传/排队中）或历史丢了：若本工具仍挂着本地 abort，打断当前本机执行
    if (base) {
      try {
        await interruptPrompt(base)
        return true
      } catch {
        return false
      }
    }
    return false
  }

  /** 取消本工具下所有仍挂着 comfyPromptId 的 running/queued（防切云端后残留） */
  async function killLocalComfyOrphansForTool(toolKey: string): Promise<number> {
    const items = genHistoryRef.current.filter(
      (h) =>
        h.toolKey === toolKey &&
        (h.status === 'running' || h.status === 'queued') &&
        String(h.comfyPromptId || '').trim(),
    )
    let n = 0
    const bases = new Set<string>()
    for (const h of items) {
      const pid = String(h.comfyPromptId || '').trim()
      const base = String(h.comfyBaseUrl || comfyUrl || getComfyBaseUrl() || '').replace(/\/+$/, '')
      if (!pid || !base) continue
      bases.add(base)
      try {
        await cancelComfyJob(pid, base)
        n += 1
      } catch { /* ignore */ }
    }
    // 没有 promptId 的 running 也 interrupt 一次当前机
    if (!items.length) {
      const base = String(comfyUrl || getComfyBaseUrl() || '').replace(/\/+$/, '')
      if (base && (abortByToolRef.current[toolKey] || runtimeMode === 'local')) {
        try {
          await interruptPrompt(base)
        } catch { /* ignore */ }
      }
    }
    return n
  }

  async function cancelGenerate() {
    const key = tool.toolKey
    const ui = readRunUi(key)
    // 优先取消「当前预览/最新 running」那一单，不动其它并发
    const targetId =
      (ui.resultTaskId && (cloudRunningIdsRef.current[key]?.has(ui.resultTaskId) || abortByTaskRef.current[ui.resultTaskId]))
        ? ui.resultTaskId
        : (ui.runningTaskId || ui.resultTaskId || null)
    const taskCtrl = targetId ? abortByTaskRef.current[targetId] : null
    const ctrl = taskCtrl || abortByToolRef.current[key] || abortRef.current
    const runningId = targetId || ui.resultTaskId
    const histTarget =
      (runningId && genHistoryRef.current.find((h) => h.id === runningId)) ||
      genHistoryRef.current.find(
        (h) =>
          h.toolKey === key &&
          (h.status === 'running' || h.status === 'queued') &&
          (String(h.comfyPromptId || '').trim() || String(h.aigcJobId || '').trim()),
      ) ||
      null
    const effectiveId = runningId || histTarget?.id || null
    if (effectiveId) cancelRequestedTaskIdsRef.current.add(effectiveId)
    // 任务尚未被 pump 取出时，直接从本地等待队列移除，避免取消后又被提交。
    if (effectiveId) {
      const queued = localJobQueueRef.current[key] || []
      const remaining = queued.filter((job) => job.id !== effectiveId)
      if (remaining.length !== queued.length) localJobQueueRef.current[key] = remaining
    }
    const rhTaskIds = Array.from(new Set([
      ...(Array.isArray(histTarget?.aigcJobIds) ? histTarget.aigcJobIds : []),
      histTarget?.aigcJobId,
    ].map((id) => String(id || '').trim()).filter(Boolean)))
    let rhCancelError = ''
    if (rhTaskIds.length > 0) {
      const cfg = loadRhConfig()
      const apiKey = getActiveKey(cfg)
      if (!apiKey) {
        rhCancelError = '缺少国内站 RH 币 API Key，无法同步取消 RunningHub 任务'
      } else {
        const settled = await Promise.allSettled(
          rhTaskIds.map((id) => cancelRhTask('https://www.runninghub.cn', apiKey, id)),
        )
        const rejected = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
        if (rejected) {
          rhCancelError = rejected.reason instanceof Error
            ? rejected.reason.message
            : String(rejected.reason || 'RunningHub 取消任务失败')
        }
      }
    }
    const hasLocalComfy =
      Boolean(String(histTarget?.comfyPromptId || '').trim()) ||
      Boolean(abortByToolRef.current[key]) ||
      // 本地模式，或历史写明本机任务
      runtimeMode === 'local' ||
      Boolean(histTarget?.comfyPromptId || histTarget?.comfyBaseUrl)

    // 没有前端 abort，也可能本机 Comfy 仍在跑（例如已切到云端、只停了轮询）
    if (!ctrl) {
      const qLen = (localJobQueueRef.current[key] || []).length
      const cloudN = countCloudRunning(key)
      let killed = 0
      if (hasLocalComfy) {
        if (effectiveId) {
          const ok = await killLocalComfyForTask(effectiveId)
          if (ok) killed = 1
        }
        // 同工具其它残留本机任务一并停掉，避免「页面已取消、Comfy 还在跑」
        killed += await killLocalComfyOrphansForTool(key)
        if (effectiveId || killed > 0) {
          setGenHistory((prev) =>
            prev.map((h) =>
              h.toolKey === key &&
              (h.status === 'running' || h.status === 'queued') &&
              (h.id === effectiveId || String(h.comfyPromptId || '').trim())
                ? {
                    ...h,
                    status: 'cancelled' as const,
                    statusMessage: '已取消',
                    comfyPromptId: undefined,
                  }
                : h,
            ),
          )
        }
      } else if (effectiveId) {
        setGenHistory((prev) => prev.map((h) => h.id === effectiveId
          ? { ...h, status: 'cancelled' as const, statusMessage: '已取消' }
          : h))
      }
      if (activeToolKeyRef.current === key) {
        writeRunUi(key, {
          isGenerating: cloudN > 0,
          runningTaskId: cloudN > 0 ? ui.runningTaskId : null,
          jobDisplayStatus: cloudN > 0
            ? `仍有 ${cloudN} 个任务在跑`
            : killed > 0
              ? 'cancelled'
              : qLen
                ? `队列中还有 ${qLen} 个任务，可点「加入排队」继续添加`
                : readRunUi(key).jobDisplayStatus,
          errorMsg: rhCancelError
            ? `本地已停止，但云端取消失败：${rhCancelError}`
            : rhTaskIds.length > 0
              ? '已同步取消 RunningHub 任务'
              : killed > 0
            ? '已取消，并已停止本机生成'
            : cloudN > 0
              ? null
              : null,
        })
      }
      try {
        window.dispatchEvent(new Event('gen-history-updated'))
      } catch { /* ignore */ }
      // 若误显示 isGenerating 但其实没在跑，尝试泵队列
      if (qLen && !readRunUi(key).isGenerating && killed === 0) void pumpLocalQueue(key)
      return
    }

    // 只取消目标这一单；云端其它并发继续
    ctrl.abort()
    if (runningId) delete abortByTaskRef.current[runningId]
    if (runningId && cloudRunningIdsRef.current[key]) {
      cloudRunningIdsRef.current[key].delete(runningId)
      if (cloudRunningIdsRef.current[key].size === 0) delete cloudRunningIdsRef.current[key]
      bumpCloudRunningUi()
    }
    if (!taskCtrl || abortByToolRef.current[key]?.signal === ctrl.signal) {
      abortByToolRef.current[key] = null
      if (activeToolKeyRef.current === key) abortRef.current = null
    }

    // 关键：只要这单（或本工具）挂过本机 Comfy，就必须真 interrupt + 从队列删除。
    // 以前只在 !isCloud 时 interrupt，且误把前端 taskId 当成 promptId 删队列 →
    // 切到云端后点取消，页面停了、本机还在跑。
    try {
      if (effectiveId) await killLocalComfyForTask(effectiveId)
      // 同工具其它仍带 comfyPromptId 的 running 也清掉（防批量/残留）
      await killLocalComfyOrphansForTool(key)
    } catch { /* ignore */ }

    if (effectiveId) {
      setGenHistory((prev) =>
        prev.map((h) =>
          (h.id === effectiveId ||
            (h.toolKey === key &&
              (h.status === 'running' || h.status === 'queued') &&
              String(h.comfyPromptId || '').trim())) &&
          (h.status === 'running' || h.status === 'queued')
            ? {
                ...h,
                status: 'cancelled' as const,
                statusMessage: '已取消',
                // 清掉 promptId，避免刷新后续跑又把已取消任务捡回来
                comfyPromptId: h.id === effectiveId || h.toolKey === key ? undefined : h.comfyPromptId,
              }
            : h,
        ),
      )
    }

    const stillCloud = countCloudRunning(key)
    const stillIds = cloudRunningIdsRef.current[key]
    const nextRunning = stillIds && stillIds.size
      ? Array.from(stillIds)[stillIds.size - 1]
      : null
    // 本地串行：取消后不应再显示 isGenerating，除非云端还有
    const localStill = Boolean(abortByToolRef.current[key])
    writeRunUi(key, {
      isGenerating: stillCloud > 0 || localStill,
      runningTaskId: nextRunning,
      jobDisplayStatus: stillCloud > 0 ? `仍有 ${stillCloud} 个任务在跑` : 'cancelled',
      errorMsg: rhCancelError
        ? `本地已停止，但云端取消失败：${rhCancelError}`
        : stillCloud > 0
        ? `已取消一单，还有 ${stillCloud} 单在跑`
        : rhTaskIds.length > 0
          ? '已同步取消 RunningHub 任务'
          : '已取消当前任务（本机任务已停止）',
    })
    try {
      window.dispatchEvent(new Event('gen-history-updated'))
    } catch { /* ignore */ }

    // 当前取消后，自动开跑队列里下一个（仅本地队列；已取消的不会再入）
    void pumpLocalQueue(key)
  }

  // 模特选择：
  // - dingzhen / student：先校验 public 图是否真是图片，再填 slot；缺素材保持空上传格，绝不塞破图
  // - custom：清掉人物/比例图，背景保留用户自己的
  async function setModelPreset(presetKey: string) {
    try { localStorage.setItem('workbench_model_preset', presetKey) } catch {}
    // 写入 scalars，本地棚拍构建时：丁真用工作流内置人物图，其它模特用上传图覆盖
    setScalars((prev) => ({ ...prev, modelPreset: presetKey }))
    const clearSlotKeys = (keys: Array<'personImage' | 'figureImage' | 'bgImage'>) => {
      setSlots((prev) => {
        const next = { ...prev }
        for (const k of keys) {
          const old = prev[k]
          if (old?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(old.previewUrl)
          next[k] = { previewUrl: null, fileName: null, status: 'idle', file: null }
        }
        return next
      })
    }
    if (presetKey === 'custom') {
      // 自定义：只清人物/身材，背景留给用户
      clearSlotKeys(['personImage', 'figureImage'])
      setErrorMsg(null)
      return
    }
    const p = MODEL_PRESET_MAP[presetKey]
    if (!p) return

    // 先立刻清掉旧预览，避免切换瞬间仍显示上一个模特/破图
    clearSlotKeys(['personImage', 'figureImage'])

    const [personFile, figureFile, bgFile] = await Promise.all([
      fileFromPublicUrl(p.person, `${presetKey}-person`),
      fileFromPublicUrl(p.figure, `${presetKey}-figure`),
      // 背景必须有默认：public 失败也回退白底，避免 UI 空槽 + 「请先上传背景」
      ensureDefaultBackgroundFile(),
    ])

    // 只有真正拿到图片 File 才写预览；缺失的槽保持空态
    const putPreview = (key: 'personImage' | 'figureImage' | 'bgImage', file: File | null) => {
      if (!file) return
      setSlots((prev) => {
        const old = prev[key]
        if (old?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(old.previewUrl)
        return {
          ...prev,
          [key]: {
            previewUrl: URL.createObjectURL(file),
            fileName: null,
            status: 'idle',
            file,
          },
        }
      })
    }
    putPreview('personImage', personFile)
    putPreview('figureImage', figureFile)
    // 背景：仅在当前为空时补默认，不覆盖用户已上传的
    setSlots((prev) => {
      const hasBg = Boolean(prev.bgImage?.file || prev.bgImage?.previewUrl)
      if (hasBg || !bgFile) return prev
      const old = prev.bgImage
      if (old?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(old.previewUrl)
      return {
        ...prev,
        bgImage: {
          previewUrl: URL.createObjectURL(bgFile),
          fileName: null,
          status: 'idle',
          file: bgFile,
        },
      }
    })

    // 本机环境再尝试同步上传到 ComfyUI（失败不挡预览）
    const local = isLocalPage()
    if (local && comfyOnline !== false) {
      if (personFile) void uploadSlotFile('personImage', personFile)
      if (figureFile) void uploadSlotFile('figureImage', figureFile)
      if (bgFile) {
        const curBg = slotsLiveRef.current?.bgImage
        if (!curBg?.fileName && (curBg?.file === bgFile || !curBg?.file)) {
          void uploadSlotFile('bgImage', bgFile)
        }
      }
    }

    if (!personFile || !figureFile) {
      // 缺哪张清哪张（已在开头清过；这里再确保空态）
      const missing: Array<'personImage' | 'figureImage'> = []
      if (!personFile) missing.push('personImage')
      if (!figureFile) missing.push('figureImage')
      if (missing.length) clearSlotKeys(missing)
      // 不弹吓人的路径文案：空槽本身就是「请上传」
      setErrorMsg(null)
    } else {
      setErrorMsg(null)
    }
  }

  // 初始化时（只有棚拍图生成工具）恢复上次选择的模特，并保证默认背景一定有
  useEffect(() => {
    if (activeToolKey !== 'product-shoot') return
    let presetKey = 'dingzhen'
    try { presetKey = localStorage.getItem('workbench_model_preset') || 'dingzhen' } catch {}
    setScalars((prev) => (prev.modelPreset === presetKey ? prev : { ...prev, modelPreset: presetKey }))
    const cur = slots.personImage
    const bg = slots.bgImage
    const missingPerson = !cur?.file && !cur?.previewUrl
    const missingBg = !bg?.file && !bg?.previewUrl
    if (presetKey !== 'custom' && (missingPerson || missingBg)) {
      void setModelPreset(presetKey)
      return
    }
    // 自定义模特：人物不强填，但背景仍应有默认白底
    if (missingBg) {
      void (async () => {
        const bgFile = await ensureDefaultBackgroundFile()
        setSlots((prev) => {
          if (prev.bgImage?.file || prev.bgImage?.previewUrl) return prev
          const old = prev.bgImage
          if (old?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(old.previewUrl)
          return {
            ...prev,
            bgImage: {
              previewUrl: URL.createObjectURL(bgFile),
              fileName: null,
              status: 'idle',
              file: bgFile,
            },
          }
        })
      })()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeToolKey])

  function taskVariantKeyFromScalars(
    source: Record<string, string | boolean> | undefined,
    toolKey: string,
  ): string | null {
    if (!source) return null
    if (toolKey === 'outfit-change') {
      const mode = String(source.outfitMode || 'single')
      const part = String(source.singlePart || 'top')
      return mode === 'multi' ? 'multi' : part === 'bottom' ? 'bottom' : 'top'
    }
    if (toolKey === 'outdoor-shoot') {
      const scene = String(source.outdoorSceneMode || 'free').toLowerCase()
      const fixed = scene === 'fixed' || scene === 'fixed-bg' || scene === 'fixed_background'
      const people = String(source.personMode || 'single').toLowerCase() === 'multi' ? 'multi' : 'single'
      return `${fixed ? 'fixed' : 'free'}-${people}`
    }
    if (toolKey === 'face-upscale') {
      const mode = String(source.mode || 'upscale-only')
      return mode === 'upscale-only' ? 'upscale-only' : `face-${String(source.personKey || 'generic')}`
    }
    if (toolKey === 'product-shoot') {
      return String(source.modelPreset || 'default')
    }
    return null
  }

  function taskVariantKey(item: LocalHistoryItem): string | null {
    return taskVariantKeyFromScalars(
      item.paramsSnapshot?.scalars || item.scalars || undefined,
      item.toolKey,
    )
  }

  async function restoreLatestTaskForTool(toolKey: string, preferredVariant?: string | null) {
    if (!toolKey || toolKey === 'freeform-gen') return
    if (
      pendingTransferRef.current?.targetKey === toolKey ||
      transferGuardRef.current?.targetKey === toolKey ||
      transferDraftToolsRef.current.has(toolKey)
    ) return
    const requestId = ++restoreRequestRef.current
    const isCurrentRequest = () => requestId === restoreRequestRef.current
    if (activeToolKeyRef.current === toolKey) {
      writeRunUi(toolKey, {
        previewMode: 'empty',
        resultTaskId: null,
        resultUrl: null,
        resultBeforeUrl: null,
        resultOutputs: [],
        errorMsg: null,
        jobDisplayStatus: '正在恢复任务…',
        elapsedSec: 0,
      })
    }

    let history: LocalHistoryItem[] = []
    setGenHistory((prev) => {
      history = prev.slice()
      return prev
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (activeToolKeyRef.current !== toolKey || !isCurrentRequest()) return

    const candidates = history
      .filter((item) => item.toolKey === toolKey)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    if (!candidates.length) {
      writeRunUi(toolKey, {
        previewMode: 'empty',
        resultTaskId: null,
        resultUrl: null,
        resultBeforeUrl: null,
        resultOutputs: [],
        errorMsg: null,
        jobDisplayStatus: '',
      })
      return
    }

    // 有首选子模式时只恢复该子模式；没有匹配任务就保持空白，不能跨模式兜底。
    const latest = preferredVariant
      ? candidates.find((item) => taskVariantKey(item) === preferredVariant)
      : candidates[0]
    if (!latest) {
      writeRunUi(toolKey, {
        previewMode: 'empty',
        resultTaskId: null,
        resultUrl: null,
        resultBeforeUrl: null,
        resultOutputs: [],
        errorMsg: null,
        jobDisplayStatus: '',
      })
      return
    }
    handleRestoreHistory(latest, preferredVariant || null)
  }

  function handleRestoreHistory(item: LocalHistoryItem, expectedVariant?: string | null) {
    const targetKey = item.toolKey || activeToolKey
    if (expectedVariant !== undefined && transferDraftToolsRef.current.has(targetKey)) return
    if (expectedVariant === undefined) transferDraftToolsRef.current.delete(targetKey)
    const restoreEpoch = transferEpochRef.current
    try { markHistoryRead(item.id) } catch { /* ignore */ }
    // 成片优先级：dataURL（永久）> 任务缓存 > 历史 images > IndexedDB。
    // 严禁把 coverUrl（上传参数缩略）当成成片——那是最近任务栏封面，不是结果。
    const isDisplayable = (u?: string | null) => {
      const s = String(u || '')
      return !!s && (s.startsWith('data:') || /^https?:\/\//i.test(s) || s.startsWith('blob:'))
    }
    // blob: 刷新后几乎必挂；回看时不能当「已有成片」
    const isProbablyDeadBlob = (u: string) => isEphemeralResultUrl(u)
    const uniqKeepOrder = (arr: string[], max = 20) => {
      const seen = new Set<string>()
      const out: string[] = []
      for (const raw of arr) {
        const u = String(raw || '').trim()
        if (!u || seen.has(u)) continue
        seen.add(u)
        out.push(u)
        if (out.length >= max) break
      }
      return out
    }
    const cached = taskResultCacheRef.current[item.id]
    // 缓存/历史里的「真成片」：必须有 status=done 的 url，或明确写在 imageDataUrls/images 里
    // coverUrl / coverDataUrl 一律不算成片
    const cacheDoneUrls = uniqKeepOrder(
      (cached?.resultOutputs || [])
        .filter((o) => o?.url && (o.status === 'done' || !o.status) && !isProbablyDeadBlob(String(o.url || '')))
        .map((o) => o.url || '')
        .filter(Boolean),
    )
    const cacheUrlMain =
      cached?.resultUrl && cacheDoneUrls.includes(cached.resultUrl)
        ? cached.resultUrl
        : cacheDoneUrls[0] || null
    const cacheUrls = uniqKeepOrder([...(cacheUrlMain ? [cacheUrlMain] : []), ...cacheDoneUrls].filter(Boolean))
    const dataUrls = uniqKeepOrder(
      (item.imageDataUrls || []).filter((u) => {
        const s = String(u || '')
        // 排除侧栏 256 缩略（小 dataURL）
        return s.startsWith('data:') && s.length > 140_000
      }),
    )
    // 历史 images 才是结果；不要把 cover 塞进来；过滤失效 blob
    const histImages = uniqKeepOrder(
      (item.images || []).filter((u) => isDisplayable(u) && !isProbablyDeadBlob(String(u))),
    )
    const durableFirst = uniqKeepOrder([
      ...dataUrls,
      ...cacheUrls.filter((u) => !isProbablyDeadBlob(u)),
      ...histImages.filter((u) => !isProbablyDeadBlob(u)),
      // 内存里尚未失效的 blob 放最后（同会话内点开可能还活着）
      ...cacheUrls.filter((u) => u.startsWith('blob:')),
      ...((item.images || []).filter((u) => String(u || '').startsWith('blob:'))),
    ])
    if (item.toolKey && item.toolKey !== activeToolKey) setActiveToolKey(item.toolKey)
    // 自管表单的工具（如一句话改图）监听此事件回填本地参数 / 参考图
    try {
      window.dispatchEvent(new CustomEvent('workbench-restore-history', { detail: item }))
    } catch { /* ignore */ }

    // 一句话改图：立刻只同步预览任务身份，其余参数/成片由页面事件处理器完成
    if (targetKey === 'freeform-gen') {
      const moduleUiFf = readRunUi('freeform-gen')
      const isThisRunningFf =
        moduleUiFf.isGenerating &&
        moduleUiFf.runningTaskId != null &&
        moduleUiFf.runningTaskId === item.id
      const isLiveTaskFf =
        isThisRunningFf ||
        item.status === 'running' ||
        item.status === 'queued' ||
        /生成中|处理中|提交|上传|等待|running|queued|排队/i.test(String(item.statusMessage || ''))
      writeRunUi('freeform-gen', {
        previewMode: isLiveTaskFf ? 'active-run' : 'history',
        resultTaskId: item.id,
        ...(isLiveTaskFf
          ? {
              resultUrl: null,
              resultBeforeUrl: null,
              resultOutputs: [],
            }
          : {}),
        errorMsg: null,
        jobDisplayStatus: isLiveTaskFf
          ? (moduleUiFf.jobDisplayStatus || '生成中…')
          : item.status === 'failed'
            ? (item.statusMessage || '失败')
            : item.status === 'cancelled'
              ? '已取消'
              : item.status === 'running' || item.status === 'queued'
                ? ''
                : '',
        isGenerating: isLiveTaskFf,
        runningTaskId: isLiveTaskFf ? (moduleUiFf.runningTaskId || item.id) : null,
        elapsedSec: isLiveTaskFf ? moduleUiFf.elapsedSec : 0,
      }, isLiveTaskFf ? { preserveTaskCache: true } : undefined)
      // 按 id 缓存本条自带的成片（不写全局 result），供其它入口使用
      try {
        const ownImgs = (item.images || []).filter(
          (u) => typeof u === 'string' && (u.startsWith('data:') || /^https?:\/\//i.test(u) || u.startsWith('blob:')),
        )
        const ownData = (item.imageDataUrls || []).filter(
          (u) => typeof u === 'string' && u.startsWith('data:') && u.length > 140_000,
        )
        const cacheUrls = ownData.length ? ownData : ownImgs
        if (cacheUrls.length) {
          taskResultCacheRef.current[item.id] = {
            resultUrl: cacheUrls[0] || null,
            resultBeforeUrl: null,
            resultOutputs: cacheUrls.map((url) => ({ url, status: 'done' as const })),
            jobDisplayStatus: cacheUrls.length > 1 ? `已完成（${cacheUrls.length} 张）` : '已完成',
            errorMsg: null,
            elapsedSec: 0,
          }
        }
      } catch { /* ignore */ }
      return
    }

    const moduleUi = readRunUi(targetKey)
    const isThisRunning =
      moduleUi.isGenerating &&
      moduleUi.runningTaskId != null &&
      moduleUi.runningTaskId === item.id
    const isLiveTask =
      isThisRunning ||
      item.status === 'running' ||
      item.status === 'queued' ||
      /生成中|处理中|提交|上传|等待|running|queued|排队/i.test(String(item.statusMessage || ''))
    // 真成片判定：绝不能只靠 cover
    const hasRealResultImg = Boolean(
      durableFirst[0] ||
        dataUrls.length ||
        histImages.length ||
        cacheUrls.length ||
        (cached?.resultOutputs || []).some((o) => o?.url && o.status === 'done'),
    )
    let viewStatus = item.status
    // 仅把「残留 running」纠成 succeeded；失败条目必须保留失败状态，
    // 否则新任务的成片会被误判成这一条的结果，把失败卡覆盖掉。
    if (viewStatus === 'running' && hasRealResultImg && !isLiveTask) {
      viewStatus = 'succeeded'
      setGenHistory((prev) =>
        prev.map((h) =>
          h.id === item.id
            ? { ...h, status: 'succeeded' as const, statusMessage: undefined }
            : h,
        ),
      )
    }
    // 仍标 running 但既不是当前在跑、又无成片：保持 running 展示（或排队），不要当成功
    if (viewStatus === 'running' && !isLiveTask && !hasRealResultImg) {
      // 若队列里还在，按排队；否则仍按生成中预览（右侧进度，左侧参数）
      const stillQueued = (localJobQueueRef.current[targetKey] || []).some((j) => j.id === item.id)
      if (stillQueued) viewStatus = 'queued'
    }

    // 期望张数：只看「输入张数 / 明确标题」，绝不用当前 images 长度（会被中间图污染撑大）
    const snap = item.paramsSnapshot
    const multiFn = snap?.multiUploadedFilenames || {}
    const multiImgs = snap?.multiUploadedImages || {}
    // 外景的 poseImages = 替换人物参考，不是批量出图张数；换色同理
    const singleShotRestore =
      targetKey === 'outdoor-shoot' || targetKey === 'color-swap' || targetKey === 'person-three-view' || targetKey === 'flat-to-3d'
    const multiHint = singleShotRestore
      ? 1
      : Math.max(
          (multiFn.poseImages || []).length,
          (multiImgs.poseImages || []).length,
          (multiFn.images || []).length,
          (multiImgs.images || []).length,
          (multiFn.personImages || []).length,
          (multiImgs.personImages || []).length,
          (multiFn.poseBgImages || []).length,
          (multiImgs.poseBgImages || []).length,
          (multiFn.refImages || []).length,
          (multiImgs.refImages || []).length,
        )
    const expectedFromInput = inferExpectedResultCount(item)
    // 缓存里明确 done 的槽位数也可作参考，但上限仍受输入张数约束
    const cacheDoneN = (cached?.resultOutputs || []).filter((o) => o?.url && o.status === 'done').length
    const expected = singleShotRestore
      ? 1
      : Math.max(
          1,
          Math.min(
            20,
            expectedFromInput > 0
              ? expectedFromInput
              : multiHint > 0
                ? multiHint
                : Math.min(cacheDoneN || 1, 1),
          ),
        )
    // 候选：优先 data / 缓存 done；再按 expected 截断，禁止「张数越多越好」
    const candidates = [
      dataUrls,
      cacheUrls,
      durableFirst.filter((u) => u.startsWith('data:') || /^https?:\/\//i.test(u) || u.includes('/view')),
      histImages,
      durableFirst,
    ].map((arr) => capResultUrlsByInputCount(targetKey, arr, expected))
    // 在不超过 expected 的前提下，取「有效张数最多」的一组；同长度优先 data
    let picked = candidates
      .slice()
      .sort((a, b) => {
        if (b.length !== a.length) return b.length - a.length
        const ad = a.filter((u) => u.startsWith('data:')).length
        const bd = b.filter((u) => u.startsWith('data:')).length
        return bd - ad
      })[0] || []
    picked = capResultUrlsByInputCount(targetKey, picked, expected)

    // 进行中 / 排队：成片只能来自「真结果」；没有就清空，绝不能拿封面顶成片
    const inFlight = isLiveTask
    if (inFlight && !hasRealResultImg) {
      picked = []
    }

    const cacheFailedPlaceholders = (cached?.resultOutputs || []).filter(
      (o) => o?.status === 'failed' && !o?.url,
    ).length
    if (cacheFailedPlaceholders > 0 && picked.length === 0 && hasRealResultImg) {
      picked = capResultUrlsByInputCount(targetKey, [...dataUrls, ...histImages], expected)
    }

    // 明确失败的任务：只允许本条自己的成片（imageDataUrls / images）显示。
    // cacheUrls / durableFirst 可能混入其它任务或当前新任务的图 —— 绝不能拿来覆盖失败卡。
    if (item.status === 'failed' && dataUrls.length === 0 && histImages.length === 0) {
      picked = []
    }

    const previewStatusText = (() => {
      if (isThisRunning) return moduleUi.jobDisplayStatus || '生成中…'
      if (viewStatus === 'queued') return item.statusMessage || '排队中…'
      if (viewStatus === 'failed' && picked.length === 0) return '失败'
      if (viewStatus === 'cancelled') return '已取消'
      if (viewStatus === 'running') return item.statusMessage || '生成中…'
      if (picked.length > 1) return `已完成（${picked.length} 张）`
      if (picked.length) return '已完成'
      return ''
    })()

    const buildRestoredOutputs = (): Array<{ url: string; status: 'done' | 'pending' | 'failed' | 'processing'; error?: string }> => {
      if (picked.length > 0) {
        return picked.map((url) => ({ url, status: 'done' as const }))
      }
      if (viewStatus === 'failed' || viewStatus === 'cancelled') {
        const n = Math.max(1, Math.min(expected, multiHint || expected))
        return Array.from({ length: n }, () => ({
          url: '',
          status: 'failed' as const,
          error: viewStatus === 'cancelled' ? '已取消' : (item.statusMessage || '生成失败'),
        }))
      }
      // 生成中 / 排队：按预期张数放 processing/pending 占位，右侧显示进度而不是假成片
      if (inFlight) {
        const n = Math.max(1, Math.min(expected, multiHint || expected || 1))
        return Array.from({ length: n }, (_, i) => ({
          url: '',
          status: (i === 0 ? 'processing' : 'pending') as 'processing' | 'pending',
        }))
      }
      // 成功/未知但内存无图：先占位「加载中」，等 IDB 异步补回，不要显示「还没有生成结果」
      return Array.from({ length: Math.max(1, expected) }, () => ({
        url: '',
        status: 'pending' as const,
      }))
    }
    const restoredOutputs = buildRestoredOutputs()
    if (picked.length > 0 && taskResultCacheRef.current[item.id]) {
      taskResultCacheRef.current[item.id] = {
        ...taskResultCacheRef.current[item.id],
        resultUrl: picked[0] || null,
        resultOutputs: restoredOutputs,
        jobDisplayStatus: previewStatusText || '已完成',
        errorMsg: null,
      }
    }

    /**
     * 异步：内存/缓存都没有稳定成片时，从 IndexedDB 捞回。
     * 这是「刷新后图没了」的主修复路径——localStorage 里 blob: 已失效，真图在 IDB。
     */
    const hydrateResultsFromIdb = async () => {
      if (inFlight && isThisRunning) return
      const need =
        picked.length === 0 ||
        picked.every((u) => isProbablyDeadBlob(u)) ||
        !picked.some((u) => u.startsWith('data:') || /^https?:\/\//i.test(u) || u.startsWith('blob:'))
      if (!need) {
        // 仍尝试把 http/blob 固化进 IDB，方便下次（不转 dataURL）
        if (picked.some((u) => !u.startsWith('data:'))) {
          void persistGeneratedBlobs({
            jobId: item.id,
            toolKey: targetKey,
            urls: picked,
            paramsSnapshot: item.paramsSnapshot,
            prompt: item.prompt,
            scalars: item.scalars as Record<string, string | boolean> | undefined,
            name: item.title,
          })
        }
        return
      }
      try {
        const outs = await listJobGeneratedImages(item.id)
        if (!outs.length) return
        const take = outs.slice(0, Math.min(expected, 8))
        // 只建 objectURL，禁止整图 base64 进 React state
        const localUrls: string[] = []
        for (const img of take) {
          if (!img?.blob || img.blob.size < 32) continue
          try {
            localUrls.push(URL.createObjectURL(img.blob))
          } catch { /* ignore */ }
        }
        if (!localUrls.length) return
        const stillViewing = readRunUi(targetKey).resultTaskId === item.id
        if (stillViewing) {
          writeRunUi(targetKey, {
            resultTaskId: item.id,
            resultUrl: localUrls[0] || null,
            resultBeforeUrl: null,
            resultOutputs: localUrls.map((url) => ({ url, status: 'done' as const })),
            jobDisplayStatus: localUrls.length > 1 ? `已完成（${localUrls.length} 张）` : '已完成',
            errorMsg: null,
            elapsedSec: 0,
          })
        }
        taskResultCacheRef.current[item.id] = {
          resultUrl: localUrls[0] || null,
          resultBeforeUrl: null,
          resultOutputs: localUrls.map((url) => ({ url, status: 'done' as const })),
          jobDisplayStatus: localUrls.length > 1 ? `已完成（${localUrls.length} 张）` : '已完成',
          errorMsg: null,
          elapsedSec: 0,
        }
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === item.id
              ? {
                  ...h,
                  images: localUrls.slice(),
                  // 不写 imageDataUrls
                  imageDataUrls: undefined,
                  coverUrl: localUrls[0] || h.coverUrl,
                  // 失败 / 取消状态属于用户可见事实，IDB 回填图片时不得改写。
                  status: h.status === 'failed' || h.status === 'cancelled' || h.status === 'running' || h.status === 'queued'
                    ? h.status
                    : 'succeeded',
                }
              : h,
          ),
        )
      } catch (e) {
        console.warn('[restore] hydrateResultsFromIdb failed', e)
      }
    }
    // 一句话改图的成片回填在子页面完成，这里再 hydrate 会和本地 state 抢预览、甚至串图
    if (targetKey !== 'freeform-gen') {
      void hydrateResultsFromIdb()
    }

    // 后台已跑完但前端丢图：点开历史时按 RH 任务号直接续查成片
    const resumeCloudOnRestore = async () => {
      if (targetKey === 'freeform-gen') return
      if (hasRealResultImg || picked.length > 0) return
      if (isThisRunning) return
      const ids = Array.from(new Set([
        String(item.aigcJobId || '').trim(),
        ...((Array.isArray(item.aigcJobIds) ? item.aigcJobIds : []).map((x) => String(x || '').trim())),
      ].filter(Boolean)))
      if (!ids.length) return
      // 刷新后恢复任务也必须使用 API 设置中的国内站 RH 币 Key。
      // 之前这里固定为空字符串，导致本地 PocketBase 无法鉴权查询云端任务。
      const rhKey = getActiveKey(loadRhConfig())
      const rhBase = 'https://www.runninghub.cn'
      try {
        writeRunUi(targetKey, {
          previewMode: 'history',
          resultTaskId: item.id,
          isGenerating: true,
          jobDisplayStatus: '正在从云端找回成片…',
          errorMsg: null,
        })
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === item.id
              ? { ...h, status: 'running' as const, statusMessage: '正在从云端找回成片…' }
              : h,
          ),
        )
        const collected: string[] = []
        for (let i = 0; i < ids.length; i++) {
          if (readRunUi(targetKey).resultTaskId !== item.id) return
          const res = await pollWorkflow(rhBase, rhKey, ids[i], {
            intervalMs: 2500,
            deadlineMs: 8 * 60 * 1000,
          })
          const urls = Array.from(new Set((res.images || []).filter(Boolean)))
          const one = pickPrimaryResultUrl(targetKey, urls) || urls[0]
          if (one) collected.push(one)
        }
        let finalImgs = capResultUrlsByInputCount(
          targetKey,
          Array.from(new Set(collected)),
          Math.max(1, Number(item.resultCount) || ids.length || 1),
        )
        if (!finalImgs.length) {
          if (readRunUi(targetKey).resultTaskId === item.id) {
            writeRunUi(targetKey, {
              isGenerating: false,
              jobDisplayStatus: '云端任务已结束，但未取回成片',
              errorMsg: '云端任务已结束，但未取回成片，请重试生成',
            })
          }
          setGenHistory((prev) =>
            prev.map((h) =>
              h.id === item.id
                ? { ...h, status: 'failed' as const, statusMessage: '云端任务已结束，但未取回成片' }
                : h,
            ),
          )
          return
        }
        try {
          finalImgs = await materializeLocalResultUrls(finalImgs)
        } catch { /* keep remote urls */ }
        finalImgs = (finalImgs || []).filter(Boolean)
        if (!finalImgs.length) return
        setGenHistory((prev) =>
          prev.map((h) =>
            h.id === item.id
              ? {
                  ...h,
                  images: finalImgs,
                  coverUrl: finalImgs[0] || null,
                  coverDataUrl: null,
                  status: 'succeeded' as const,
                  statusMessage: undefined,
                  hasResult: true,
                  resultCount: Math.max(1, finalImgs.length),
                  aigcJobId: ids[0],
                  aigcJobIds: ids,
                }
              : h,
          ),
        )
        void persistHistoryDataUrls(item.id, finalImgs, setGenHistory)
        void persistGeneratedBlobs({
          jobId: item.id,
          toolKey: targetKey,
          urls: finalImgs,
          name: item.title || targetKey,
        })
        taskResultCacheRef.current[item.id] = {
          resultUrl: finalImgs[0] || null,
          resultBeforeUrl: null,
          resultOutputs: finalImgs.map((url) => ({ url, status: 'done' as const })),
          jobDisplayStatus: finalImgs.length > 1 ? `已完成（${finalImgs.length} 张）` : '已完成',
          errorMsg: null,
          elapsedSec: 0,
        }
        if (readRunUi(targetKey).resultTaskId === item.id) {
          writeRunUi(targetKey, {
            previewMode: 'history',
            isGenerating: false,
            runningTaskId: readRunUi(targetKey).runningTaskId === item.id ? null : readRunUi(targetKey).runningTaskId,
            resultTaskId: item.id,
            resultUrl: finalImgs[0] || null,
            resultOutputs: finalImgs.map((url) => ({ url, status: 'done' as const })),
            jobDisplayStatus: finalImgs.length > 1 ? `已完成（${finalImgs.length} 张）` : '已完成',
            errorMsg: null,
          })
        }
      } catch (e) {
        console.warn('[restore] resumeCloudOnRestore failed', e)
        if (readRunUi(targetKey).resultTaskId === item.id) {
          writeRunUi(targetKey, {
            previewMode: 'history',
            isGenerating: false,
            jobDisplayStatus: '找回成片失败',
            errorMsg: '找回成片失败，请稍后点开再试',
          })
        }
      }
    }
    if (targetKey !== 'freeform-gen') {
      void resumeCloudOnRestore()
    }

    /** 优先：队列快照 / 内存运行输入 → 再异步补 IDB */
    const applyLiveInputForm = (): boolean => {
      const queuedJob = (localJobQueueRef.current[targetKey] || []).find((j) => j.id === item.id)
      if (queuedJob) {
        const s = cloneSlotsSnapshot(queuedJob.slots)
        const m = cloneMultiSnapshot(queuedJob.multiSlots)
        const sc = { ...queuedJob.scalars }
        setSlots(s)
        setMultiSlots(m)
        setScalars(sc)
        slotsLiveRef.current = s
        multiLiveRef.current = m
        scalarsLiveRef.current = sc
        return true
      }
      const mem = runInputByTaskRef.current[item.id]
      if (mem) {
        const s = cloneSlotsSnapshot(mem.slots)
        const m = cloneMultiSnapshot(mem.multiSlots)
        const sc = { ...mem.scalars }
        setSlots(s)
        setMultiSlots(m)
        setScalars(sc)
        slotsLiveRef.current = s
        multiLiveRef.current = m
        scalarsLiveRef.current = sc
        return true
      }
      return false
    }

    // 内存快照可能只有部分槽位带 blob。始终尝试从 IDB 补齐缺失槽。
    const restoreWithInputs = async (baseSnap?: ParamsSnapshot) => {
      // 先同步用内存/队列回填，避免左侧空白一帧
      const hadLive = applyLiveInputForm()

      let nextSnap: ParamsSnapshot | undefined = baseSnap
        ? { ...baseSnap }
        : item.paramsSnapshot
          ? { ...item.paramsSnapshot }
          : {
              toolKey: targetKey,
              scalars: { ...(item.scalars || {}) },
              uploadedFilenames: {},
              multiUploadedFilenames: {},
              prompt: item.prompt || '',
            }

      try {
        const loaded = await loadJobInputSnapshot(item.id)
        const mergedUploaded: Record<string, SnapshotImage> = {
          ...(nextSnap.uploadedImages || {}),
        }
        const mergedMulti: Record<string, SnapshotImage[]> = {
          ...(nextSnap.multiUploadedImages || {}),
        }

        for (const [k, img] of Object.entries(loaded.uploadedImages || {})) {
          const cur = mergedUploaded[k]
          if (!cur?.blob || cur.blob.size < 32) mergedUploaded[k] = img
        }
        for (const [k, list] of Object.entries(loaded.multiUploadedImages || {})) {
          const cur = mergedMulti[k] || []
          const curOk = cur.some((x) => x?.blob && x.blob.size >= 32)
          if (!curOk && list.length) mergedMulti[k] = list
        }

        const uploadedFilenames: Record<string, string> = { ...(nextSnap.uploadedFilenames || {}) }
        for (const [k, img] of Object.entries(mergedUploaded)) {
          if (!uploadedFilenames[k] && img?.filename) uploadedFilenames[k] = img.filename
        }
        const multiUploadedFilenames: Record<string, string[]> = {
          ...(nextSnap.multiUploadedFilenames || {}),
        }
        for (const [k, arr] of Object.entries(mergedMulti)) {
          if (!multiUploadedFilenames[k]?.length) {
            multiUploadedFilenames[k] = arr.map((x, i) => x.filename || `${k}-${i + 1}`)
          }
        }

        nextSnap = {
          toolKey: nextSnap.toolKey || targetKey,
          scalars: { ...(item.scalars || {}), ...(nextSnap.scalars || {}) },
          uploadedFilenames,
          multiUploadedFilenames,
          prompt: nextSnap.prompt || item.prompt || '',
          uploadedImages: mergedUploaded,
          multiUploadedImages: mergedMulti,
        }

        setGenHistory((prev) =>
          prev.map((h) => (h.id === item.id ? { ...h, paramsSnapshot: nextSnap } : h)),
        )
      } catch (e) {
        console.warn('[restore] loadJobInputSnapshot failed', e)
      }

      // 异步补回期间如果已经切页，不能让旧任务覆盖新页面的参数。
      if (activeToolKeyRef.current !== targetKey) return
      if (transferEpochRef.current !== restoreEpoch || pendingTransferRef.current?.targetKey === targetKey) return
      if (
        expectedVariant &&
        taskVariantKeyFromScalars(scalarsLiveRef.current, targetKey) !== expectedVariant
      ) return

      // 已有 live 表单且 IDB 没补出更多 blob 时，不必再整表 apply（避免闪一下）
      const hasBlob =
        Object.values(nextSnap?.uploadedImages || {}).some((x) => x?.blob && x.blob.size >= 32) ||
        Object.values(nextSnap?.multiUploadedImages || {}).some((arr) =>
          (arr || []).some((x) => x?.blob && x.blob.size >= 32),
        )
      const hasNameHint =
        Object.keys(nextSnap?.uploadedFilenames || {}).some((k) => !!nextSnap?.uploadedFilenames?.[k]) ||
        Object.values(nextSnap?.multiUploadedFilenames || {}).some((arr) => (arr || []).length > 0)
      // 关键：没有任何输入图时不要 restoreParams——那会把左侧槽位整表清空，看起来像「参数丢了」
      if (nextSnap && hasBlob) {
        restoreParams(nextSnap, undefined)
      } else if (nextSnap && !hadLive && hasNameHint) {
        // 只有文件名线索（本地 Comfy）：仍尝试回填 view URL
        restoreParams(nextSnap, undefined)
      } else if (nextSnap && !hadLive) {
        // 至少把文字参数写回去，图片槽保持不动或空
        if (nextSnap.scalars && Object.keys(nextSnap.scalars).length) {
          setScalars((prev) => ({ ...prev, ...nextSnap!.scalars }))
          scalarsLiveRef.current = { ...scalarsLiveRef.current, ...nextSnap.scalars }
        }
      }
    }


    // 排队中：左侧参数 + 右侧排队进度
    const queuedJob = (localJobQueueRef.current[targetKey] || []).find((j) => j.id === item.id)
    if (queuedJob && (viewStatus === 'queued' || (viewStatus === 'running' && isLiveTask))) {
      applyLiveInputForm()
      writeRunUi(targetKey, {
        previewMode: 'active-run',
        resultTaskId: item.id,
        resultUrl: null,
        resultBeforeUrl: null,
        resultOutputs: restoredOutputs,
        errorMsg: null,
        jobDisplayStatus: item.statusMessage || '排队中…',
        elapsedSec: 0,
      }, { preserveTaskCache: true })
      void restoreWithInputs(item.paramsSnapshot)
      return
    }

    // 正在跑的那一单：强制夺回结果区，不能沿用当前正在查看的历史成片
    if (isLiveTask) {
      writeRunUi(targetKey, {
        previewMode: 'active-run',
        resultTaskId: item.id,
        resultUrl: null,
        resultBeforeUrl: null,
        resultOutputs: [],
        jobDisplayStatus: isThisRunning
          ? (moduleUi.jobDisplayStatus || '生成中…')
          : (item.statusMessage || '生成中…'),
        errorMsg: null,
        elapsedSec: isThisRunning ? moduleUi.elapsedSec : 0,
      }, { preserveTaskCache: true })
      void restoreWithInputs(item.paramsSnapshot)
      return
    }

    // 失败 / 取消且无图
    if ((viewStatus === 'failed' || viewStatus === 'cancelled') && picked.length === 0) {
      writeRunUi(targetKey, {
        previewMode: 'history',
        resultTaskId: item.id,
        resultUrl: null,
        resultOutputs: restoredOutputs,
        resultBeforeUrl: null,
        jobDisplayStatus: viewStatus === 'cancelled' ? '已取消' : '失败',
        errorMsg: viewStatus === 'failed' ? (item.statusMessage || '该次生成失败') : null,
        elapsedSec: 0,
      })
      void restoreWithInputs(item.paramsSnapshot)
      return
    }

    // 成功 / 有真成片：回看成片 + 回填参数
    // 外景/换色：展示层再钉死 1 张（旧任务缓存可能仍有 2 条）
    const displayOutputs =
      singleShotRestore && restoredOutputs.length > 1
        ? restoredOutputs.slice(0, 1)
        : restoredOutputs
    const displayPicked =
      singleShotRestore && picked.length > 1 ? picked.slice(0, 1) : picked
    // 回看：尽量带上对比输入图（外景主参考 / 换装待换装 / 换脸待换脸）
    let restoreBefore: string | null = null
    if (targetKey === 'outdoor-shoot') {
      const liveScene = (slotsLiveRef.current as any)?.sceneImage?.previewUrl
      if (typeof liveScene === 'string' && liveScene) restoreBefore = liveScene
      else {
        const sceneBlob = item.paramsSnapshot?.uploadedImages?.sceneImage?.blob
        if (sceneBlob && sceneBlob.size >= 32) {
          try { restoreBefore = URL.createObjectURL(sceneBlob) } catch { /* ignore */ }
        }
      }
    } else if (targetKey === 'person-three-view') {
      const livePerson = (slotsLiveRef.current as any)?.personImage?.previewUrl
      if (typeof livePerson === 'string' && livePerson) restoreBefore = livePerson
      else {
        const personBlob = item.paramsSnapshot?.uploadedImages?.personImage?.blob
        if (personBlob && personBlob.size >= 32) {
          try { restoreBefore = URL.createObjectURL(personBlob) } catch { /* ignore */ }
        }
      }
    } else if (targetKey === 'outfit-change') {
      const live = multiLiveRef.current?.personImages?.[0]?.previewUrl
      if (typeof live === 'string' && live) restoreBefore = live
      else {
        const blob = item.paramsSnapshot?.multiUploadedImages?.personImages?.[0]?.blob
          || item.paramsSnapshot?.uploadedImages?.personImage?.blob
        if (blob && blob.size >= 32) {
          try { restoreBefore = URL.createObjectURL(blob) } catch { /* ignore */ }
        }
      }
    } else if (targetKey === 'face-swap') {
      const live = multiLiveRef.current?.poseBgImages?.[0]?.previewUrl
      if (typeof live === 'string' && live) restoreBefore = live
      else {
        const blob = item.paramsSnapshot?.multiUploadedImages?.poseBgImages?.[0]?.blob
          || item.paramsSnapshot?.uploadedImages?.poseBgImage?.blob
        if (blob && blob.size >= 32) {
          try { restoreBefore = URL.createObjectURL(blob) } catch { /* ignore */ }
        }
      }
    }
    writeRunUi(targetKey, {
      previewMode: 'history',
      resultTaskId: item.id,
      resultUrl: displayPicked[0] || null,
      resultBeforeUrl: restoreBefore,
      resultOutputs: displayOutputs,
      jobDisplayStatus: previewStatusText || (displayPicked.length > 1 ? `已完成（${displayPicked.length} 张）` : displayPicked.length ? '已完成' : ''),
      errorMsg: null,
      elapsedSec: 0,
    })
    if (displayPicked.length > 0 && dataUrls.length < displayPicked.length) {
      const alive = displayPicked.filter((u) => u.startsWith('data:') || /^https?:\/\//i.test(u) || (u.includes('/view') && !u.startsWith('blob:')))
      const maybeBlob = displayPicked.filter((u) => u.startsWith('blob:'))
      const toPersist = alive.length > 0 ? alive : maybeBlob
      if (toPersist.length > 0) {
        void persistHistoryDataUrls(item.id, toPersist, setGenHistory)
      }
    }
    void restoreWithInputs(item.paramsSnapshot)
    if (activeToolKey === ASSET_LIBRARY_KEY) setActiveToolKey(DEFAULT_TOOL_KEY)
  }

  function deleteHistoryItem(id: string) {
    // 若还在本地排队，先从队列摘掉，避免删了侧栏却仍会自动开跑
    const toolKeys = Object.keys(localJobQueueRef.current)
    for (const k of toolKeys) {
      if (removeQueuedJob(k, id)) break
    }
    const item = genHistoryRef.current.find((h) => h.id === id)
    const activeKey = activeToolKeyRef.current
    const ui = readRunUi(activeKey)
    // 删除历史记录不能因为同工具存在另一单任务就误取消云端任务。
    // abortByToolRef 只代表工具级兼容句柄，不能证明当前被删除的 id 正在运行。
    const taskIsRunning =
      ui.runningTaskId === id ||
      cloudRunningIdsRef.current[activeKey]?.has(id) === true ||
      Boolean(abortByTaskRef.current[id])
    const isActiveRun =
      taskIsRunning &&
      (ui.isGenerating || Boolean(abortByTaskRef.current[id]) || cloudRunningIdsRef.current[activeKey]?.has(id) === true)
    // 删正在跑/排队的本机任务：必须真停 Comfy，不能只删侧栏条目
    if (isActiveRun) {
      void cancelGenerate()
    } else if (
      item &&
      (item.status === 'running' || item.status === 'queued') &&
      String(item.comfyPromptId || '').trim()
    ) {
      // 非当前预览的本机残留任务：单独 interrupt + 删队列
      const ctrl = abortByTaskRef.current[id]
      if (ctrl) {
        try { ctrl.abort() } catch { /* ignore */ }
        delete abortByTaskRef.current[id]
      }
      void killLocalComfyForTask(id)
    }
    setGenHistory((prev) => prev.filter((h) => h.id !== id))
    // 如果删的是当前选中任务，清空结果区（不打断其它任务）
    if (resultTaskId === id) {
      setResultUrl(null)
      setResultOutputs([])
      setResultTaskId(null)
      writeRunUi(activeKey, {
        resultUrl: null,
        resultOutputs: [],
        resultTaskId: null,
      })
    }
    try {
      window.dispatchEvent(new Event('gen-history-updated'))
    } catch { /* ignore */ }
  }

  /** 通用生图等自管任务：写入最近任务 / 历史（同 id 只保留一条，避免排队开跑时出现两个「生成中」）
 *  硬门槛：必须是生成流程状态（queued/running/failed/cancelled/succeeded），
 *  禁止「只上传参数」就塞一条只有 cover 的假任务。 */
  function pushGenHistory(item: LocalHistoryItem) {
    const st = item.status
    const allowed =
      st === 'queued' ||
      st === 'running' ||
      st === 'failed' ||
      st === 'cancelled' ||
      st === 'succeeded'
    if (!allowed) return
    // succeeded：有图 / hasResult / resultCount 任一即可（刷新回填可能只有元数据+IDB）
    if (st === 'succeeded') {
      const n = Math.max(
        (item.images || []).filter(Boolean).length,
        (item.imageDataUrls || []).filter(Boolean).length,
        Number(item.resultCount) || 0,
        item.hasResult ? 1 : 0,
      )
      // 即便暂时没图也要留下成功条目（云端已完成、图稍后回填），禁止直接 return 丢掉
      item = {
        ...item,
        hasResult: true,
        resultCount: Math.max(n, Number(item.resultCount) || 0, 1),
      }
    }
    setGenHistory((prev) => {
      let next = prev.slice()
      // 仅本地串行工具（棚拍/换脸等）清掉同工具其它 running。
      // 一句话改图等云端并发：允许多条 running 并存。
      const concurrentTools = new Set([
        'freeform-gen',
        'product-shoot',
        'outfit-change',
        'face-swap',
        'face-upscale',
        'pose-transfer',
        'outdoor-shoot',
        'background-gen',
        'color-swap',
        'person-three-view',
        'flat-to-3d',
        'outfit-video',
        'video-upscale',
      ])
      if (
        item.status === 'running' &&
        item.toolKey &&
        !concurrentTools.has(item.toolKey)
      ) {
        next = next.map((h) => {
          if (h.id === item.id) return h
          if (h.toolKey !== item.toolKey || h.status !== 'running') return h
          const hasImg = Boolean(h.images?.length || h.imageDataUrls?.length)
          const hasVideo = Boolean(h.videoUrls?.length)
          return {
            ...h,
            status: hasImg || hasVideo ? ('succeeded' as const) : ('cancelled' as const),
            statusMessage: hasImg || hasVideo ? undefined : '已结束',
          }
        })
      }
      const idx = next.findIndex((h) => h.id === item.id)
      if (idx >= 0) {
        // 同一单更新：只改内容，位置不动（顺序按首次点击生成固定）
        const prevItem = next[idx]
        const createdAt = (() => {
          const a = Number(prevItem.createdAt) || 0
          const b = Number(item.createdAt) || 0
          if (a > 0 && b > 0) return Math.min(a, b)
          return a || b || Date.now()
        })()
        let mergedPush = {
          ...prevItem,
          ...item,
          createdAt,
        }
        mergedPush = applyUnreadOnSuccess(prevItem, mergedPush, item)
        next[idx] = mergedPush
      } else {
        // 新点击生成：插到最前
        let fresh = item
        if (fresh.status === 'succeeded' && fresh.unread == null) {
          fresh = { ...fresh, unread: true }
        }
        next = [fresh, ...next]
      }
      return dedupeHistoryById(next).slice(0, 80)
    })
    try {
      window.dispatchEvent(new Event("gen-history-updated"))
    } catch { /* ignore */ }
  }

  function patchGenHistory(id: string, patch: Partial<LocalHistoryItem>) {
    setGenHistory((prev) => {
      let hit = false
      let toolKeyForRun: string | undefined
      const mapped = prev.map((h) => {
        if (h.id !== id) return h
        hit = true
        let merged = { ...h, ...patch }
        // 点击生成时间锁定：patch 不得把任务「弹」到新时间
        if (h.createdAt) merged.createdAt = h.createdAt
        // 允许显式清空 coverDataUrl（成功后去掉参考图缩略）
        if (Object.prototype.hasOwnProperty.call(patch, 'coverDataUrl') && patch.coverDataUrl == null) {
          merged.coverDataUrl = undefined
        }
        // 成功/有图时打持久标记：刷新后 images 可能被当 ephemeral 清掉，靠它留任务
        const imgN = Math.max(
          (merged.images || []).filter((u) => typeof u === 'string' && u.length > 8).length,
          (merged.imageDataUrls || []).filter((u) => typeof u === 'string' && u.length > 8).length,
          Number(merged.resultCount) || 0,
          Number(h.resultCount) || 0,
        )
        if (merged.status === 'succeeded' || imgN > 0 || merged.hasResult) {
          merged.hasResult = true
          merged.resultCount = Math.max(imgN, Number(merged.resultCount) || 0, 1)
          // 显式标成功，或补丁带成片且当前非失败/取消 → 固化成功态
          if (patch.status === 'succeeded') {
            merged.status = 'succeeded'
            if (patch.statusMessage === undefined) merged.statusMessage = undefined
          } else if (
            imgN > 0 &&
            merged.status !== 'failed' &&
            merged.status !== 'cancelled' &&
            merged.status !== 'running' &&
            merged.status !== 'queued'
          ) {
            merged.status = 'succeeded'
          }
        }
        merged = applyUnreadOnSuccess(h, merged, patch)
        if (merged.status === 'running') toolKeyForRun = merged.toolKey
        return merged
      })
      // 本地串行工具才清掉同工具其它 running；云端并发工具保留多条
      const concurrentTools = new Set([
        'freeform-gen',
        'product-shoot',
        'outfit-change',
        'face-swap',
        'face-upscale',
        'pose-transfer',
        'outdoor-shoot',
        'background-gen',
        'color-swap',
        'person-three-view',
        'flat-to-3d',
        'outfit-video',
        'video-upscale',
      ])
      let cleaned = mapped
      if (toolKeyForRun && !concurrentTools.has(toolKeyForRun)) {
        cleaned = mapped.map((h) => {
          if (h.id === id) return h
          if (h.toolKey !== toolKeyForRun || h.status !== 'running') return h
          const hasImg = Boolean(
            h.hasResult ||
            (Number(h.resultCount) || 0) > 0 ||
            h.images?.length ||
            h.imageDataUrls?.length ||
            h.videoUrls?.length ||
            h.coverDataUrl,
          )
          return {
            ...h,
            status: hasImg ? ('succeeded' as const) : ('cancelled' as const),
            statusMessage: hasImg ? undefined : '已结束',
            hasResult: hasImg ? true : h.hasResult,
            resultCount: hasImg ? Math.max(Number(h.resultCount) || 0, h.images?.length || 0, 1) : h.resultCount,
          }
        })
      }
      const deduped = dedupeHistoryById(cleaned)
      if (!hit) return deduped
      return deduped
    })
    try {
      window.dispatchEvent(new Event("gen-history-updated"))
    } catch { /* ignore */ }
  }

  function persistGenHistoryImages(id: string, urls: string[]) {
    void persistHistoryDataUrls(id, urls, setGenHistory)
  }

  function handleNewTask() {
    // 新任务必须从一张空白表单开始：上一单的图片、提示词和参数都不能带入。
    const key = tool.toolKey
    transferDraftToolsRef.current.delete(key)
    const ui = readRunUi(key)
    const previousSlots = slotsLiveRef.current
    const previousMultiSlots = multiLiveRef.current
    for (const slot of Object.values(previousSlots)) {
      if (slot?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(slot.previewUrl)
    }
    for (const items of Object.values(previousMultiSlots)) {
      for (const item of items || []) {
        if (item?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl)
      }
    }

    const nextSlots = makeSlotsFor(tool)
    const nextMultiSlots = makeMultiSlotsFor(tool)
    const nextScalars = makeScalarsFor(tool)
    // 继续创建要清空上一单素材与普通参数，但不能擅自改变当前所选的创作方式。
    // 仅保留决定工作流的方式字段，效果强度等普通参数仍回到新任务的默认值。
    const previousScalars = scalarsLiveRef.current
    if (key === 'outfit-change') {
      nextScalars.outfitMode = previousScalars.outfitMode === 'multi' ? 'multi' : 'single'
      nextScalars.singlePart = previousScalars.singlePart === 'bottom' ? 'bottom' : 'top'
      nextScalars.modelVariant = nextScalars.outfitMode === 'multi'
        ? 'multi'
        : nextScalars.singlePart === 'bottom'
          ? 'bottom'
          : 'top'
    }
    if (key === 'outdoor-shoot') {
      nextScalars.outdoorSceneMode = previousScalars.outdoorSceneMode === 'fixed' ? 'fixed' : 'free'
      nextScalars.personMode = previousScalars.personMode === 'multi' ? 'multi' : 'single'
    }
    if (key === 'face-upscale') {
      const faceMode = previousScalars.mode === 'upscale+face' ? 'upscale+face' : 'upscale-only'
      nextScalars.mode = faceMode
      nextScalars.personKey = faceMode === 'upscale+face'
        ? String(previousScalars.personKey || 'generic')
        : 'generic'
    }
    setSlots(nextSlots)
    setMultiSlots(nextMultiSlots)
    setScalars(nextScalars)
    toolFormBankRef.current[key] = {
      slots: nextSlots,
      multiSlots: nextMultiSlots,
      scalars: nextScalars,
      resultUrl: null,
      resultOutputs: [],
    }

    // 解绑上一单的结果预览；后台任务仍会在最近任务中继续完成。
    writeRunUi(key, {
      previewMode: 'empty',
      resultUrl: null,
      resultBeforeUrl: null,
      resultOutputs: [],
      resultTaskId: null,
      errorMsg: null,
      jobDisplayStatus: ui.isGenerating ? (ui.jobDisplayStatus || '后台生成中…') : '',
      elapsedSec: ui.isGenerating ? ui.elapsedSec : 0,
    })
    setResultBeforeUrl(null)
    try {
      window.dispatchEvent(new CustomEvent("workbench-new-task", {
        detail: { toolKey: activeToolKeyRef.current },
      }))
    } catch { /* ignore */ }
  }

  function restoreParams(snap: ParamsSnapshot, resultPreview?: { images?: string[]; id?: string }) {
    const targetKey = snap.toolKey || DEFAULT_TOOL_KEY
    const targetTool = getTool(targetKey) ?? getTool(DEFAULT_TOOL_KEY)!
    pendingRestoreRef.current = snap

    if (resultPreview?.images?.[0]) {
      // 通过 writeRunUi 写结果预览，避免只改 React state 被 hydrate 冲掉
      writeRunUi(targetKey, {
        previewMode: 'history',
        resultTaskId: resultPreview.id || null,
        resultUrl: resultPreview.images[0] || null,
        resultOutputs: resultPreview.images.map((url) => ({ url, status: 'done' as const })),
        resultBeforeUrl: null,
        jobDisplayStatus: resultPreview.images.length > 1
          ? `已完成（${resultPreview.images.length} 张）`
          : '已完成',
        errorMsg: null,
        elapsedSec: 0,
      })
      if (activeToolKeyRef.current === targetKey || activeToolKey === targetKey) {
        setResultUrl(resultPreview.images[0])
        setResultOutputs(resultPreview.images.map((url) => ({ url, status: 'done' as const })))
        setResultTaskId(resultPreview.id || null)
      }
    }

    if (activeToolKey === targetKey || activeToolKeyRef.current === targetKey) {
      // 已在目标工具页：直接回填
      pendingRestoreRef.current = null
      skipNextToolResetRef.current = false
      applyParamsSnapshot(snap, targetTool)
      return
    }
    // 从历史/资产库切到工具页：先占位，切页 effect 里 apply；同时用 switchTool 同步 URL
    skipNextToolResetRef.current = true
    switchTool(targetKey)
  }

  /**
   * 历史记录 / 素材库「复刻参数」：
   * 1) 从本地资产库捞回当时的上传参考图
   * 2) 跳转到对应功能页（不是整页刷新）
   * 3) 回填参数 + 参考图 + 成片预览
   */
  async function handleReuseAssetParams(asset: AssetRecord) {
    const jobId = asset.jobId || asset.id
    const targetKey = asset.toolKey || asset.paramsSnapshot?.toolKey || DEFAULT_TOOL_KEY
    const histHit = genHistory.find((h) => h.id === jobId || h.id === asset.id)

    // 基础快照：资产 → 历史内存 → 最小空壳
    let snap: ParamsSnapshot = {
      toolKey: targetKey,
      scalars: {
        ...(histHit?.scalars || {}),
        ...(asset.scalars || {}),
        ...(asset.paramsSnapshot?.scalars || {}),
        ...(histHit?.paramsSnapshot?.scalars || {}),
      },
      uploadedFilenames: {
        ...(histHit?.paramsSnapshot?.uploadedFilenames || {}),
        ...(asset.paramsSnapshot?.uploadedFilenames || {}),
      },
      multiUploadedFilenames: {
        ...(histHit?.paramsSnapshot?.multiUploadedFilenames || {}),
        ...(asset.paramsSnapshot?.multiUploadedFilenames || {}),
      },
      prompt: asset.prompt || histHit?.prompt || asset.paramsSnapshot?.prompt || histHit?.paramsSnapshot?.prompt || '',
      uploadedImages: {
        ...(histHit?.paramsSnapshot?.uploadedImages || {}),
        ...(asset.paramsSnapshot?.uploadedImages || {}),
      },
      multiUploadedImages: {
        ...(histHit?.paramsSnapshot?.multiUploadedImages || {}),
        ...(asset.paramsSnapshot?.multiUploadedImages || {}),
      },
    }

    // 关键：从 IDB 捞回该任务输入图（paramsSnapshot 里嵌套 blob 落库时会被剥掉）
    try {
      const loaded = await loadJobInputSnapshot(jobId)
      const mergedUploaded: Record<string, SnapshotImage> = { ...(snap.uploadedImages || {}) }
      const mergedMulti: Record<string, SnapshotImage[]> = { ...(snap.multiUploadedImages || {}) }
      for (const [k, img] of Object.entries(loaded.uploadedImages || {})) {
        if (!mergedUploaded[k]?.blob || mergedUploaded[k].blob.size < 32) mergedUploaded[k] = img
      }
      for (const [k, list] of Object.entries(loaded.multiUploadedImages || {})) {
        const cur = mergedMulti[k] || []
        const curOk = cur.some((x) => x?.blob && x.blob.size >= 32)
        if (!curOk && list.length) mergedMulti[k] = list
      }
      const uploadedFilenames: Record<string, string> = { ...(snap.uploadedFilenames || {}) }
      for (const [k, img] of Object.entries(mergedUploaded)) {
        if (!uploadedFilenames[k] && img?.filename) uploadedFilenames[k] = img.filename
      }
      const multiUploadedFilenames: Record<string, string[]> = { ...(snap.multiUploadedFilenames || {}) }
      for (const [k, arr] of Object.entries(mergedMulti)) {
        if (!multiUploadedFilenames[k]?.length) {
          multiUploadedFilenames[k] = arr.map((x, i) => x.filename || `${k}-${i + 1}`)
        }
      }
      snap = {
        ...snap,
        toolKey: targetKey,
        uploadedImages: mergedUploaded,
        multiUploadedImages: mergedMulti,
        uploadedFilenames,
        multiUploadedFilenames,
      }
    } catch (e) {
      console.warn('[reuse] loadJobInputSnapshot failed', e)
    }

    // 成片预览：只用 objectURL / http，禁止塞大 dataURL
    const previewUrls: string[] = []
    try {
      if (asset.blob && asset.blob.size >= 32) {
        previewUrls.push(URL.createObjectURL(asset.blob))
      }
    } catch { /* ignore */ }
    if (!previewUrls.length && asset.url && !isEphemeralResultUrl(asset.url)) {
      previewUrls.push(asset.url)
    }
    // 同 job 其它成片（最多 4 张预览，避免一次创建过多）
    if (previewUrls.length < 2) {
      try {
        const outs = await listJobGeneratedImages(jobId)
        for (const img of outs) {
          if (!img?.blob || img.blob.size < 32) continue
          try {
            previewUrls.push(URL.createObjectURL(img.blob))
          } catch { /* ignore */ }
          if (previewUrls.length >= 4) break
        }
      } catch { /* ignore */ }
    }

    const expectN = Math.max(1, inferExpectedResultCount({
      toolKey: targetKey,
      title: asset.name || histHit?.title,
      scalars: snap.scalars,
      paramsSnapshot: snap,
      images: previewUrls,
    }) || 1)
    const resultImages = uniqResultUrls(previewUrls, Math.min(expectN, 4))

    // 先跳页 + 回填（异步已完成，快照带 blob）
    restoreParams(snap, {
      images: resultImages,
      id: jobId,
    })

    // 一句话改图等自管表单：事件回填；多拍几次防止组件尚未挂载
    const synthetic: LocalHistoryItem = {
      id: jobId,
      toolKey: targetKey,
      images: resultImages.slice(),
      createdAt: asset.createdAt || histHit?.createdAt || Date.now(),
      prompt: snap.prompt || '',
      scalars: snap.scalars || {},
      paramsSnapshot: snap,
      favorite: !!asset.favorite,
      rating: asset.rating || 0,
      title: asset.name || histHit?.title,
      status: 'succeeded',
      coverUrl: resultImages[0] || null,
    }
    const fireRestore = () => {
      try {
        window.dispatchEvent(new CustomEvent('workbench-restore-history', { detail: synthetic }))
      } catch { /* ignore */ }
    }
    fireRestore()
    window.setTimeout(fireRestore, 50)
    window.setTimeout(fireRestore, 200)
    window.setTimeout(fireRestore, 500)

    // 同工具时 effect 可能不跑 pending：再保险 apply 一次
    window.setTimeout(() => {
      try {
        if (activeToolKeyRef.current === targetKey && pendingRestoreRef.current) {
          const pending = pendingRestoreRef.current
          pendingRestoreRef.current = null
          skipNextToolResetRef.current = false
          const t = getTool(targetKey)
          if (t && pending) applyParamsSnapshot(pending, t)
        }
      } catch { /* ignore */ }
    }, 80)

    const hasFiles =
      Object.keys(snap.uploadedFilenames || {}).length > 0 ||
      Object.keys(snap.multiUploadedFilenames || {}).length > 0 ||
      Object.values(snap.uploadedImages || {}).some((x) => x?.blob && x.blob.size >= 32) ||
      Object.values(snap.multiUploadedImages || {}).some((arr) =>
        (arr || []).some((x) => x?.blob && x.blob.size >= 32),
      )
    if (!hasFiles) {
      setErrorMsg('已恢复文字参数并跳转到对应功能；该图保存时未记下参考图，请重新上传后再生成')
    } else {
      setErrorMsg(null)
    }
  }

  function handleDeleteHistory(id: string) {
    // 与侧栏删除一致：排队中的也要从本地队列摘掉
    deleteHistoryItem(id)
  }
  function handleBatchDelete(ids: string[]) {
    for (const id of ids) deleteHistoryItem(id)
  }
  function handleUpdateHistory(id: string, updates: { favorite?: boolean; rating?: number }) {
    setGenHistory((prev) => prev.map((h) => h.id === id ? { ...h, ...updates } : h))
  }

  function switchTool(key: string) {
    // 素材库入口已隐藏：统一落到历史记录；旧 RunningHub / API 设置 → 平台设置
    const nextKey =
      key === ASSET_LIBRARY_KEY ? HISTORY_KEY
      : key === 'runninghub' || key === 'api-settings' ? PLATFORM_SETTINGS_KEY
      : key
    setActiveToolKey(nextKey)
    try {
      const next = new URLSearchParams(searchParams)
      next.set('tool', nextKey)
      setSearchParams(next, { replace: true })
    } catch { /* ignore */ }
  }

  // 首页卡片 / 深链：/workbench?tool=<key>
  useEffect(() => {
    const fromQuery = searchParams.get('tool')
    if (!fromQuery || fromQuery === activeToolKey) return
    const knownTool = getTool(fromQuery)
    if (knownTool) {
      // 即将上线也允许从 URL / 首页卡片进入预告页
      setActiveToolKey(knownTool.toolKey)
      return
    }
    if (fromQuery === 'runninghub' || fromQuery === 'api-settings') {
      setActiveToolKey(PLATFORM_SETTINGS_KEY)
      return
    }
    if (fromQuery === ASSET_LIBRARY_KEY) {
      setActiveToolKey(HISTORY_KEY)
      return
    }
    const resourceKeys = new Set([
      'history',
      'usage',
      'account',
      'dashboard',
      'platform-settings',
    ])
    if (resourceKeys.has(fromQuery)) setActiveToolKey(fromQuery)
  }, [searchParams, activeToolKey])

  /** 把指定 File(s) 作为预填送到目标工具，切换过去自动 apply */
  async function sendFilesToTool(
    targetKey: string,
    files: Record<string, File | File[]>,
    opts?: {
      faceMode?: string
      personKey?: string
      redrawStrength?: string | number
      targetScalars?: Record<string, string | boolean>
    },
  ) {
    // 送至前：先把「当前功能」成片固化，避免切走后 blob 失效，回来整页失败/空白
    try {
      const srcKey = activeToolKeyRef.current
      if (srcKey && srcKey !== targetKey && !NON_TOOL_KEYS.has(srcKey)) {
        const srcUi = readRunUi(srcKey)
        const taskId = srcUi.resultTaskId || srcUi.runningTaskId || null
        // 只收成片 outputs，禁止 resultUrl 再 append 一次造成张数+1
        const urls = collectResultUrlsForPersist(srcUi)
        if (taskId && urls.length > 0) {
          // 同步进 bank / cache，先保住引用
          toolFormBankRef.current[srcKey] = {
            slots: cloneSlotsSnapshot(slotsLiveRef.current),
            multiSlots: cloneMultiSnapshot(multiLiveRef.current),
            scalars: { ...(scalarsLiveRef.current || {}) },
            resultUrl: srcUi.resultUrl,
            resultOutputs: srcUi.resultOutputs || [],
          }
          void persistHistoryDataUrls(taskId, urls, setGenHistory).then(() => {
            setGenHistory((prevHist) => {
              const hit = prevHist.find((h) => h.id === taskId)
              const datas = (hit?.imageDataUrls || []).filter((u) => String(u || '').startsWith('data:'))
              if (!datas.length) return prevHist
              const nextOutputs = datas.map((url) => ({ url, status: 'done' as const }))
              const ui = toolRunUiRef.current[srcKey]
              if (ui) {
                toolRunUiRef.current[srcKey] = {
                  ...ui,
                  resultUrl: datas[0] || ui.resultUrl,
                  resultOutputs: nextOutputs,
                  errorMsg: null,
                  jobDisplayStatus:
                    datas.length > 1
                      ? `已完成（${datas.length} 张）`
                      : (String(ui.jobDisplayStatus || '').includes('失败') ? '已完成' : ui.jobDisplayStatus || '已完成'),
                }
              }
              taskResultCacheRef.current[taskId] = {
                ...(taskResultCacheRef.current[taskId] || {
                  resultBeforeUrl: null,
                  jobDisplayStatus: '',
                  errorMsg: null,
                  elapsedSec: 0,
                }),
                resultUrl: datas[0] || null,
                resultOutputs: nextOutputs,
                errorMsg: null,
                jobDisplayStatus: datas.length > 1 ? `已完成（${datas.length} 张）` : '已完成',
              }
              const bank = toolFormBankRef.current[srcKey]
              if (bank) {
                toolFormBankRef.current[srcKey] = {
                  ...bank,
                  resultUrl: datas[0] || bank.resultUrl,
                  resultOutputs: nextOutputs,
                }
              }
              return prevHist
            })
          })
        }
      }
    } catch { /* ignore */ }

    // freeform-gen / face-upscale 即使 registry 偶发缺失也要能切过去
    const target = getTool(targetKey)
    const uploadedImages: Record<string, SnapshotImage> = {}
    const multiUploadedImages: Record<string, SnapshotImage[]> = {}
    let firstFile: File | null = null
    const collectList = (): File[] => {
      const list: File[] = []
      for (const v of Object.values(files)) {
        if (Array.isArray(v)) list.push(...v.filter((f) => f instanceof File && f.size >= 32))
        else if (v instanceof File && v.size >= 32) list.push(v)
      }
      return list
    }
    for (const [k, v] of Object.entries(files)) {
      if (Array.isArray(v)) {
        multiUploadedImages[k] = v
          .filter((f) => f instanceof File && f.size >= 32)
          .map((f) => ({ blob: f, filename: f.name || 'image.png', mime: f.type || 'image/png' }))
        if (!firstFile && v[0]) firstFile = v[0]
      } else if (v instanceof File) {
        uploadedImages[k] = { blob: v, filename: v.name || 'image.png', mime: v.type || 'image/png' }
        if (!firstFile) firstFile = v
      }
    }
    // 高清：统一把所有图塞进 images 多图槽（表单只认这个 key）
    // 所有“送至高清放大”默认只做高清；脸部修复必须由用户进入页面后主动选择。
    let faceScalars: Record<string, string | boolean> = {
      mode: 'upscale-only',
      personKey: 'generic',
      redrawStrength: '0.34',
    }
    if (targetKey === 'face-upscale') {
      const list = collectList()
      if (list.length > 0) {
        multiUploadedImages.images = list.map((f, i) => ({
          blob: f,
          filename: f.name || `send-upscale-${i + 1}.png`,
          mime: f.type || 'image/png',
        }))
      }
      faceScalars = {
        mode: opts?.faceMode || 'upscale-only',
        personKey: opts?.personKey || 'generic',
        redrawStrength: String(opts?.redrawStrength ?? '0.34'),
      }
      // 若显式 mode 是仅高清，清掉误带的脸部模特选择语义（personKey 保留 generic 无妨）
      if (String(faceScalars.mode) === 'upscale-only') {
        faceScalars.personKey = 'generic'
      }
    }
    const snap: ParamsSnapshot = {
      toolKey: targetKey,
      uploadedImages,
      multiUploadedImages,
      uploadedFilenames: {},
      multiUploadedFilenames: {},
      scalars: {
        ...(opts?.targetScalars || {}),
        ...(targetKey === 'face-upscale' ? faceScalars : {}),
      },
      prompt: '',
    }
    const transferEpoch = ++transferEpochRef.current
    restoreRequestRef.current += 1
    if (variantRestoreTimerRef.current != null) {
      window.clearTimeout(variantRestoreTimerRef.current)
      variantRestoreTimerRef.current = null
    }
    transferGuardRef.current = targetKey === 'freeform-gen'
      ? null
      : { targetKey, epoch: transferEpoch }
    if (targetKey !== 'freeform-gen') transferDraftToolsRef.current.add(targetKey)
    pendingTransferRef.current = { targetKey, snap, epoch: transferEpoch }
    // “送至下一功能”代表用这张图开始一条新任务，不能继续展示目标功能的旧任务结果。
    writeRunUi(targetKey, {
      resultUrl: null,
      resultBeforeUrl: null,
      resultOutputs: [],
      resultTaskId: null,
      jobDisplayStatus: '',
      isGenerating: false,
      runningTaskId: null,
      errorMsg: null,
      elapsedSec: 0,
      previewMode: 'empty',
    })
    // 一句话改图自管参考图槽，不走公共 multiSlots；用 window + 事件把 File 直接塞进去
    if (targetKey === 'freeform-gen') {
      try {
        const list = collectList()
        ;(window as any).__freeform_import_files = list
        ;(window as any).__freeform_import_ts = Date.now()
        ;(window as any).__freeform_import_replace = true
        sessionStorage.setItem('freeform_import', '1')
        sessionStorage.setItem('freeform_import_replace', '1')
        sessionStorage.setItem('freeform_import_count', String(list.length))
      } catch { /* ignore */ }
    }
    pendingRestoreRef.current = snap
    skipNextToolResetRef.current = true

    // 统一用 switchTool：同步 URL query，侧栏高亮，避免只 setState 被其它 effect 顶掉
    if (targetKey !== activeToolKey) {
      switchTool(targetKey)
    } else if (target && targetKey !== 'freeform-gen') {
      applyParamsSnapshot(snap, target)
      pendingTransferRef.current = null
      pendingRestoreRef.current = null
      skipNextToolResetRef.current = false
      window.setTimeout(() => {
        const guard = transferGuardRef.current
        if (guard?.targetKey === targetKey && guard.epoch === transferEpoch) {
          transferGuardRef.current = null
        }
      }, 250)
    } else {
      pendingTransferRef.current = null
      pendingRestoreRef.current = null
      skipNextToolResetRef.current = false
      transferGuardRef.current = null
    }

    // 高清放大与其它目标统一使用 pendingTransferRef 的参数快照。
    if (targetKey === 'freeform-gen') {
      const list = collectList()
      const reassertFf = () => {
        try {
          // 即使 0 张也写空数组 + replace，避免改图页沿用旧参考图
          ;(window as any).__freeform_import_files = list.slice()
          ;(window as any).__freeform_import_ts = Date.now()
          ;(window as any).__freeform_import_replace = true
          sessionStorage.setItem('freeform_import', '1')
          sessionStorage.setItem('freeform_import_replace', '1')
          sessionStorage.setItem('freeform_import_count', String(list.length))
        } catch { /* ignore */ }
        window.dispatchEvent(new Event('freeform_import_request'))
        window.dispatchEvent(new Event('freeform_import'))
        // 若聊天侧已 stash 提示词，一并再派一次，避免只落图不落文
        try {
          const keep =
            Boolean((window as any).__freeform_import_keep_prompt) ||
            sessionStorage.getItem('freeform_import_keep_prompt') === '1' ||
            Boolean(String((window as any).__freeform_import_prompt || sessionStorage.getItem('freeform_import_prompt') || '').trim())
          if (keep) window.dispatchEvent(new Event('freeform_import_prompt'))
        } catch { /* ignore */ }
      }
      // 当前已在 freeform：立刻派发；跨工具时组件稍后挂载，挂载 effect 会读 pending
      reassertFf()
      window.setTimeout(reassertFf, 0)
      window.setTimeout(reassertFf, 80)
      window.setTimeout(reassertFf, 240)
    }
  }
  // mobile sidebar: 该模式下始终可见，忽略开关
  const sidebarOpen = true
  function setSidebarOpen(_v?: boolean) { void _v }

  // 按钮可点性：只看「有没有图 / 工具是否启用」
  // - 本地：生成中仍可点（入队）
  // - 云端：始终允许提交；RunningHub 返回并发已满时自动排队重试
  const canGenerate = Boolean(anyImageUploaded && tool.enabled)
  // 依赖 tick，保证云端运行任务数变化时按钮文案刷新
  void cloudRunningTick
  const cloudRunningCount = countCloudRunning(tool.toolKey)

  // 安全网：云端/本地在跑 id 若从 genHistory 丢失，立刻补回「生成中」条目，禁止侧栏空窗
  useEffect(() => {
    const missing: LocalHistoryItem[] = []
    const known = new Set(genHistoryRef.current.map((h) => h.id))
    for (const [toolKey, idSet] of Object.entries(cloudRunningIdsRef.current || {})) {
      for (const id of idSet || []) {
        if (!id || known.has(id)) continue
        const mem = runInputByTaskRef.current[id]
        missing.push({
          id,
          toolKey,
          images: [],
          createdAt: Date.now(),
          prompt: mem?.prompt || '',
          scalars: (mem?.scalars || {}) as any,
          favorite: false,
          rating: 0,
          status: 'running',
          statusMessage: '生成中…',
          title: '生成中…',
          coverUrl: null,
        })
        known.add(id)
      }
    }
    // 队列里尚未进入 running 的也补
    for (const [toolKey, q] of Object.entries(localJobQueueRef.current || {})) {
      for (const job of q || []) {
        if (!job?.id || known.has(job.id)) continue
        missing.push({
          id: job.id,
          toolKey: job.toolKey || toolKey,
          images: [],
          createdAt: job.createdAt || Date.now(),
          prompt: job.prompt || '',
          scalars: (job.scalars || {}) as any,
          favorite: false,
          rating: 0,
          status: 'queued',
          statusMessage: '排队中',
          title: job.title || '排队中',
          coverUrl: null,
        })
        known.add(job.id)
      }
    }
    if (!missing.length) return
    setGenHistory((prev) => {
      const have = new Set(prev.map((h) => h.id))
      const add = missing.filter((m) => !have.has(m.id))
      if (!add.length) return prev
      return dedupeHistoryById([...add, ...prev]).slice(0, 100)
    })
    try {
      const raw = localStorage.getItem('workbench_history_v1')
      const arr = raw ? JSON.parse(raw) : []
      const list = Array.isArray(arr) ? arr.slice() : []
      const have = new Set(list.map((h: any) => h?.id))
      let changed = false
      for (const m of missing) {
        if (have.has(m.id)) continue
        list.unshift({
          id: m.id,
          toolKey: m.toolKey,
          images: [],
          createdAt: m.createdAt,
          prompt: m.prompt,
          scalars: m.scalars,
          favorite: false,
          rating: 0,
          status: m.status,
          statusMessage: m.statusMessage,
          title: m.title,
        })
        have.add(m.id)
        changed = true
      }
      if (changed) localStorage.setItem('workbench_history_v1', JSON.stringify(list.slice(0, 60)))
    } catch { /* ignore */ }
  }, [cloudRunningTick, genHistory])

  // 当前工具所有云端在跑 id（给最近任务栏多路展示用）
  const cloudRunningTaskIds = Array.from(cloudRunningIdsRef.current[tool.toolKey] || [])

  // 图片槽位兼容：上传完成后 fileName 已经是服务端文件名
  const imageUrlsStatus: UploadStatus = useMemo(() => {
    const req = tool.fields.find((f) => f.type === 'image' && f.required)
    if (!req) return 'idle'
    return slots[req.key]?.status ?? 'idle'
  }, [tool, slots])
  const imageUrlsUrl = useMemo(() => {
    const req = tool.fields.find((f) => f.type === 'image' && f.required)
    if (!req) return null
    return slots[req.key]?.fileName ?? null
  }, [tool, slots])

  const resultUsage = null
  const account = null
  const setAccount = noop

  return {
    tool,
    activeToolKey,
    switchTool,
    sendFilesToTool,
    slots,
    multiSlots,
    scalars,
    setScalar,
    handleSlotChange,
    clearSlot,
    addMultiSlotFiles,
    setMultiSlotItems,
    imageUrlsPreview, imageUrlsUrl, imageUrlsStatus,
    aspectRatio, setAspectRatio,
    resolution, setResolution,
    quality: 'medium', setQuality,
    prompt, setPrompt,
    isGenerating, runningTaskId, jobDisplayStatus, elapsedSec, canGenerate, cloudRunningCount, cloudRunningTaskIds, handleGenerate, cancelGenerate, setModelPreset, handleGlobalDrop,
    resultUrl, resultBeforeUrl, resultType: 'image', resultOutputs, resultTaskId, previewMode, resultUsage,
    errorMsg, setErrorMsg: (v: string | null) => setErrorMsg(v),
    needsRhLogin: false, setNeedsRhLogin: noop,
    currentModel: (() => {
      try { return localStorage.getItem('workbench_model_preset') || 'dingzhen' } catch { return 'dingzhen' }
    })(),
    // API 平台选择：默认平台 + 用户可在 ParamsForm 切换
    providerList,
    activeProviderId,
    activeProvider,
    setActiveProviderId,
    effectiveComfyUrl,
    effectiveApiKey,
    genHistory, historyLoading, resumingJobIds,
    /** 各工具未读完成数，侧栏角标用 */
    unreadByTool: (() => {
      const map: Record<string, number> = {}
      for (const h of genHistory) {
        if (!h?.unread || h.status !== 'succeeded') continue
        const k = h.toolKey || ''
        if (!k) continue
        map[k] = (map[k] || 0) + 1
      }
      return map
    })(),
    markHistoryRead,
    handleUpdateHistory: (id: string, u: { favorite?: boolean; rating?: number }) => handleUpdateHistory(id, u),
    handleDeleteHistory,
    handleBatchDelete,
    handleRestoreHistory,
    handleNewTask,
    deleteHistoryItem,
    pushGenHistory,
    patchGenHistory,
    persistGenHistoryImages,
    handleReuseAssetParams,
    activeTaskId: resultTaskId,
    priceText,
    account, setAccount,
    comfyOnline, comfyUrl, setComfyUrl, comfyApiKey, setApiKey, refreshing, refreshComfy,
    // 全局运行版本（本地 / 云端）
    runtimeMode,
    setRuntimeMode,
    runtimeModeLabel: runtimeModeLabel(runtimeMode),
    /** 与顶栏一致的有效路径（仅展示；未接入会弹窗拦截） */
    effectiveRuntimeMode,
    pathBlockAlert,
    dismissPathBlockAlert: () => setPathBlockAlert(null),
    showPathBlockAlert: (alert: { title: string; description: string }) => setPathBlockAlert(alert),
    cloudReady,
    sidebarOpen, setSidebarOpen,
    ...costConfirm,
  }
}

export type WorkbenchProps = ReturnType<typeof useWorkbench>
