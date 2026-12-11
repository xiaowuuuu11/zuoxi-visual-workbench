import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { WorkbenchProps } from "./useWorkbench"
import type { SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { loadRhConfig, getActiveKey, getActiveBaseUrl } from "@/lib/rhStore"
import { cancelRhTask, extractPromptText, extractVideoUrl, queryTask, runRhWorkflowFull, type RhFileInput } from "@/lib/runninghub"
import { loadProviders } from "@/lib/apiSettings"
import { callLlmWithFallback, type LlmContentPart } from "@/lib/llm"
import { H3_PROMPT_SYSTEM } from "@/lib/h3SystemPrompt"

/** 模块级草稿存储：跨组件可靠传递数据，绕开条件渲染时 React 状态时序问题 */
export type OutfitDraftData = { generatedPrompt?: string; modelImages?: SlotItem[]; flatImages?: SlotItem[]; characterImages?: SlotItem[]; ratio?: string }
let outfitDraftStore: OutfitDraftData | null = null
export function setOutfitDraftStore(d: OutfitDraftData | null) { outfitDraftStore = d }
export function getOutfitDraft(): OutfitDraftData | null { return outfitDraftStore }

export type VideoToolKey = "prompt-generation" | "outfit-video" | "video-upscale"
export type VideoTaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled"
export type VideoTaskStage = "prompt" | "preview" | "final" | "upscale"
export type VideoTask = {
  id: string; toolKey: VideoToolKey; status: VideoTaskStatus; message: string; createdAt: number
  stage?: VideoTaskStage; promptType?: "minimax-h3"; apiProvider?: "zhenzhen-workshop"
  inputPrompt?: string; generatedPrompt?: string; imageCount?: number; duration?: number
  modelImages?: SlotItem[]; flatImages?: SlotItem[]; referenceImages?: SlotItem[]
  prompt?: string; aspectRatio?: string; previewTaskId?: string; finalTaskId?: string
  previewUrl?: string; videoUrl?: string; sourceFile?: File; rhTaskId?: string
  llmProviderId?: string; llmModel?: string; coverThumbnail?: string
}

const STORAGE_KEY = "workbench_video_tasks_v2"
const PROMPT_WORKFLOW = "2095396104799084545"
const VIDEO_WORKFLOW = "2091490340386058242"
const UPSCALE_WORKFLOW = "2084910196073259010"
const makeId = () => `video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const BUILTIN_ARK_PROVIDER = {
  id: "builtin-ark", name: "火山引擎（内置）", protocol: "openai" as const,
  baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
  apiKey: "***REMOVED***",
  chatModels: ["ep-20261006130741-vrknv"], imageModels: [], videoModels: [],
}
const liveFile = (item?: SlotItem | null) => item?.file instanceof File ? item.file : null
function readStored(): VideoTask[] { try { const current = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); if (Array.isArray(current) && current.length) return current; const legacy = JSON.parse(localStorage.getItem("workbench_video_tasks_v1") || "[]"); if (Array.isArray(legacy) && legacy.length) { localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy)); return legacy } return Array.isArray(current) ? current : [] } catch { return [] } }
function outfitFiles(task: VideoTask): File[] { const files = [...(task.modelImages || []), ...(task.flatImages || [])].map(liveFile); if (files.length !== 7 || files.some((file) => !file)) throw new Error("请上传完整的 5 张模特图和 2 张平铺图"); return files as File[] }

function compressImageToDataUrl(file: File, maxEdge = 1280, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(img.width, img.height))
      const canvas = document.createElement("canvas")
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      const ctx = canvas.getContext("2d")
      if (!ctx) { URL.revokeObjectURL(url); reject(new Error("canvas unavailable")); return }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL("image/jpeg", quality))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`图片读取失败：${file.name}`)) }
    img.src = url
  })
}

async function recoverPromptTask(task: VideoTask, apiKey: string, baseUrl: string | undefined, patch: (id: string, update: Partial<VideoTask>) => void) {
  if (!task.rhTaskId) return
  try {
    const result = await queryTask(baseUrl, apiKey, task.rhTaskId)
    const status = String(result.status || "").toUpperCase()
    if (status === "QUEUED" || status === "RUNNING") {
      patch(task.id, { status: "running", message: "任务仍在运行" })
      return
    }
    if (status === "SUCCESS") {
      const generatedPrompt = extractPromptText(result, ["19", "18"])
      if (generatedPrompt) {
        patch(task.id, { status: "succeeded", stage: "prompt", message: "提示词生成完成（已找回）", generatedPrompt })
        return
      }
      const summary = Array.isArray(result.results) ? result.results.map((item) => Object.keys(item || {}).join(",")).filter(Boolean).join(" | ") : "无结果数组"
      patch(task.id, { status: "failed", message: `后台任务已成功，但没有读取到节点 18/19 文本（结果结构：${summary || "未知"}）` })
      return
    }
    if (status === "FAILED") {
      const reason = result.failedReason ? (typeof result.failedReason === "string" ? result.failedReason : JSON.stringify(result.failedReason).slice(0, 500)) : result.errorMessage || result.errorCode || "未知失败原因"
      patch(task.id, { status: "failed", message: `RunningHub 任务失败：${reason}` })
      return
    }
    patch(task.id, { status: "failed", message: `任务查询返回未知状态：${status || "空"}` })
  } catch (error) {
    patch(task.id, { status: "failed", message: `找回失败：${error instanceof Error ? error.message : "任务 ID 已失效或站点/Key 不一致"}` })
  }
}

export function useVideoTasks(p: WorkbenchProps) {
  const [tasks, setTasks] = useState<VideoTask[]>(readStored)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(() => readStored()[0]?.id || null)
  const [outfitDraft, setOutfitDraft] = useState<{ generatedPrompt?: string; modelImages?: SlotItem[]; flatImages?: SlotItem[]; characterImages?: SlotItem[]; ratio?: string } | null>(null)
  const tasksRef = useRef(tasks); const activeRef = useRef<Record<string, AbortController>>({}); const recoveringRef = useRef(new Set<string>())
  useEffect(() => { tasksRef.current = tasks }, [tasks])
  const persist = useCallback((next: VideoTask[]) => { tasksRef.current = next; setTasks(next); try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(0, 40).map((item) => { const copy = { ...item }; delete copy.sourceFile; return copy }))); window.dispatchEvent(new Event("gen-history-updated")) } catch { /* ignore */ } }, [])
  const patch = useCallback((id: string, update: Partial<VideoTask>) => { const next = tasksRef.current.map((item) => item.id === id ? { ...item, ...update } : item); persist(next); const changed = next.find((item) => item.id === id); p.patchGenHistory(id, { status: update.status, statusMessage: update.message, prompt: changed?.generatedPrompt || changed?.prompt, coverUrl: changed?.videoUrl || changed?.previewUrl, videoUrls: changed?.videoUrl ? [changed.videoUrl] : changed?.previewUrl ? [changed.previewUrl] : undefined, hasResult: Boolean(changed?.videoUrl || changed?.previewUrl), resultCount: changed?.videoUrl || changed?.previewUrl ? 1 : undefined }) }, [p, persist])
  const runPrompt = useCallback(async (task: VideoTask, ctrl: AbortController) => { const cfg = loadRhConfig(); const submitKey = getActiveKey(cfg); if (!submitKey) throw new Error("请先在 API 设置中填写国内站 RH 币 Key"); const refs = task.referenceImages || []; if (!refs.length) throw new Error("请至少上传 1 张参考图片"); const imageNodes = ["20", "25", "26", "27", "28", "29", "30", "38", "40"]; if (refs.length > imageNodes.length) throw new Error("当前提示词工作流最多支持 9 张参考图片，请减少图片数量后重试"); const originals = refs.map((item, index) => { const file = liveFile(item); if (!file) throw new Error(`第 ${index + 1} 张参考图片不可用`); return file }); patch(task.id, { status: "running", stage: "prompt", message: "提示词生成中", imageCount: originals.length }); const files: RhFileInput[] = originals.map((file, index) => ({ file, filename: file.name, node: imageNodes[index], slot: "image" })); const result = await runRhWorkflowFull({ apiKey: submitKey, baseUrl: getActiveBaseUrl(cfg), workflowId: PROMPT_WORKFLOW, kind: "workflow", files, inputs: [{ node: "21", slot: "prompt", value: task.inputPrompt }, { node: "21", slot: "task_type", value: "Ref2VA（参考图/视频生音视频）" }, { node: "21", slot: "duration_seconds", value: task.duration || 15 }, { node: "21", slot: "shot_count", value: "AUTO（系统自动判断）" }, { node: "21", slot: "rewrite_mode", value: "balanced" }, { node: "21", slot: "description_word_target", value: 0 }, { node: "21", slot: "output_language", value: "中文" }, { node: "21", slot: "prompt_mode", value: "官方增强" }, { node: "21", slot: "official_skill_profile", value: "官方 Skill 严格（全英文协议）" }, { node: "21", slot: "creative_preset", value: "无（仅核心规则）" }, { node: "21", slot: "case_template", value: "无（不使用 T8 案例）" }, { node: "21", slot: "api_mode", value: "贞贞平价小屋（推荐）" }], runOpts: { instanceType: "plus", signal: ctrl.signal }, pollOpts: { signal: ctrl.signal, deadlineMs: 60 * 60_000, resultKind: "prompt" }, onTaskId: (id) => patch(task.id, { rhTaskId: id }), onStage: (message) => patch(task.id, { message }) }); const generatedPrompt = extractPromptText(result.raw, ["19", "18"]) || result.texts[0] || ""; if (!generatedPrompt) throw new Error("提示词工作流已完成但没有返回文本输出"); patch(task.id, { status: "succeeded", stage: "prompt", message: "提示词生成完成", generatedPrompt }) }, [patch])
  const runOutfit = useCallback(async (task: VideoTask, ctrl: AbortController, resolution: 0.4 | 0.9) => { const cfg = loadRhConfig(); const apiKey = getActiveKey(cfg); if (!apiKey) throw new Error("请先在 API 设置中填写国内站 RH 币 Key"); const all = outfitFiles(task); const files: RhFileInput[] = ["37", "38", "39", "40", "41", "42", "43"].map((node, index) => ({ file: all[index], filename: all[index].name, node, slot: "image" })); const stage = resolution === 0.4 ? "preview" : "final"; patch(task.id, { status: "running", stage, message: resolution === 0.4 ? "预览视频生成中" : "正式视频生成中" }); const result = await runRhWorkflowFull({ apiKey, baseUrl: getActiveBaseUrl(cfg), workflowId: VIDEO_WORKFLOW, kind: "workflow", files, inputs: [{ node: "36", slot: "prompt", value: task.generatedPrompt || task.prompt || "" }, { node: "16", slot: "aspect_ratio", value: task.aspectRatio || "9:16" }, { node: "16", slot: "megapixels", value: resolution }], runOpts: { instanceType: "plus", signal: ctrl.signal }, pollOpts: { signal: ctrl.signal, deadlineMs: 60 * 60_000, outputNodeId: "12" }, onTaskId: (id) => patch(task.id, resolution === 0.4 ? { previewTaskId: id, rhTaskId: id } : { finalTaskId: id, rhTaskId: id }), onStage: (message) => patch(task.id, { message }) }); const url = extractVideoUrl(result.raw, "12") || result.videos[0]; if (!url) throw new Error("视频工作流已完成但没有返回节点 12 的视频输出"); patch(task.id, resolution === 0.4 ? { status: "succeeded", stage: "preview", message: "预览视频生成完成", previewUrl: url } : { status: "succeeded", stage: "final", message: "视频生成完成", videoUrl: url }) }, [patch])
  const runUpscale = useCallback(async (task: VideoTask, ctrl: AbortController) => { const cfg = loadRhConfig(); const apiKey = getActiveKey(cfg); if (!apiKey || !task.sourceFile) throw new Error("请先选择视频"); patch(task.id, { status: "running", stage: "upscale", message: "视频放大中" }); const result = await runRhWorkflowFull({ apiKey, baseUrl: getActiveBaseUrl(cfg), workflowId: UPSCALE_WORKFLOW, kind: "ai-app", files: [{ file: task.sourceFile, filename: task.sourceFile.name, node: "3", slot: "video" }], runOpts: { signal: ctrl.signal }, pollOpts: { signal: ctrl.signal, deadlineMs: 60 * 60_000 }, onTaskId: (id) => patch(task.id, { rhTaskId: id }), onStage: (message) => patch(task.id, { message }) }); const url = result.videos[0] || result.images[0]; if (!url) throw new Error("任务完成但没有返回视频文件"); patch(task.id, { status: "succeeded", message: "视频放大完成", videoUrl: url }) }, [patch])
  const runPromptViaLlm = useCallback(async (task: VideoTask, ctrl: AbortController) => {
    const providers = loadProviders()
    const provider = providers.find((p) => p.id === task.llmProviderId) || BUILTIN_ARK_PROVIDER
    if (!provider) throw new Error("未找到指定的 API 渠道，请在「API 设置」中添加 OpenAI 兼容渠道")
    if (!provider.apiKey) throw new Error(`渠道「${provider.name}」未填写 API Key`)
    const baseUrl = String(provider.baseUrl || "").trim()
    if (!baseUrl) throw new Error(`渠道「${provider.name}」未填写请求地址（Base URL），请在「API 设置」中填写并点保存`)
    const effModel = task.llmModel || BUILTIN_ARK_PROVIDER.chatModels[0]
    const refs = task.referenceImages || []
    if (!refs.length) throw new Error("请至少上传 1 张参考图片")
    patch(task.id, { status: "running", stage: "prompt", message: "提示词生成中（豆包 API）", imageCount: refs.length })
    const firstFile = liveFile(refs[0])
    if (firstFile) { try { const thumb = await compressImageToDataUrl(firstFile, 200, 0.6); patch(task.id, { coverThumbnail: thumb }) } catch { /* ignore */ } }
    const imageParts: LlmContentPart[] = []
    for (let i = 0; i < refs.length; i++) {
      const file = liveFile(refs[i])
      if (file) {
        try {
          const dataUrl = await compressImageToDataUrl(file)
          imageParts.push({ type: "image_url", image_url: { url: dataUrl } })
        } catch { /* 单张图压缩失败不阻断，跳过该图 */ }
      }
    }
    const userContent: LlmContentPart[] = [
      { type: "text", text: task.inputPrompt || "" },
      ...imageParts,
    ]
    const cleanProvider = {
      id: provider.id, name: provider.name, protocol: "openai" as const,
      baseUrl, apiKey: provider.apiKey,
      chatModels: provider.chatModels || [], imageModels: provider.imageModels || [], videoModels: provider.videoModels || [],
    }
    const result = await callLlmWithFallback(effModel, {
      messages: [
        { role: "system", content: H3_PROMPT_SYSTEM },
        { role: "user", content: userContent },
      ],
      page: "prompt-generation",
      max_tokens: 8192,
      signal: ctrl.signal,
      apiKey: provider.apiKey,
      provider: cleanProvider,
    })
    if (!result.ok || result.status !== "success") {
      const err = result.error || "unknown"
      const rawMsg = result.raw ? String(JSON.stringify(result.raw)).slice(0, 400) : ""
      if (err === "api_key_required" || err === "api_key_invalid") throw new Error("API Key 无效，请检查渠道配置")
      if (err === "insufficient_balance") throw new Error("渠道余额不足，请充值后重试")
      if (err === "timeout") throw new Error("请求超时，请稍后重试")
      if (err === "not_found") {
        const rawMsg = result.raw ? String(JSON.stringify(result.raw)).slice(0, 300) : ""
        throw new Error(`模型接口返回 404：请确认推理接入点 ID 是否为「大语言模型」端点（如 Doubao-Seed-1.6/2.0），而非视频生成端点（Seedance）；并确认端点已启动、API Key 有效。${rawMsg ? " | 上游返回: " + rawMsg : ""}`)
      }
      throw new Error(`提示词生成失败：${err}${rawMsg ? " | 详情: " + rawMsg : ""}`)
    }
    const text = result.text.trim()
    if (!text) throw new Error("模型返回为空，请重试或更换模型")
    patch(task.id, { status: "succeeded", stage: "prompt", message: "提示词生成完成（豆包 API）", generatedPrompt: text })
  }, [patch])
  const runTask = useCallback(async (task: VideoTask, resolution?: 0.4 | 0.9) => { const ctrl = new AbortController(); activeRef.current[task.id] = ctrl; try { if (task.toolKey === "prompt-generation") { if (task.llmProviderId) await runPromptViaLlm(task, ctrl); else await runPrompt(task, ctrl) } else if (task.toolKey === "outfit-video") await runOutfit(task, ctrl, resolution || 0.4); else await runUpscale(task, ctrl) } catch (error) { patch(task.id, ctrl.signal.aborted ? { status: "cancelled", message: "已取消" } : { status: "failed", message: error instanceof Error ? error.message : "视频任务失败" }) } finally { delete activeRef.current[task.id] } }, [patch, runOutfit, runPrompt, runPromptViaLlm, runUpscale])
  const selectTask = useCallback((id: string) => setSelectedTaskId(id), [])
  const create = useCallback((input: Omit<VideoTask, "id" | "status" | "message" | "createdAt">) => { const task: VideoTask = { ...input, id: makeId(), status: "queued", message: "排队中", createdAt: Date.now() }; setSelectedTaskId(task.id); persist([task, ...tasksRef.current]); p.pushGenHistory({ id: task.id, toolKey: task.toolKey, images: [], createdAt: task.createdAt, prompt: task.generatedPrompt || task.prompt || "", scalars: { aspectRatio: task.aspectRatio || "", duration: String(task.duration || "") }, favorite: false, rating: 0, title: task.toolKey === "prompt-generation" ? "提示词生成" : task.toolKey === "outfit-video" ? "服装展示视频" : "视频放大", status: "queued", statusMessage: "排队中" }); void runTask(task); return task.id }, [p, persist, runTask])
  const confirmFinal = useCallback((id: string) => { const task = tasksRef.current.find((item) => item.id === id); if (task?.toolKey === "outfit-video" && task.previewUrl) void runTask(task, 0.9) }, [runTask])
  const cancel = useCallback(async (id: string) => { const task = tasksRef.current.find((item) => item.id === id); activeRef.current[id]?.abort(); const key = getActiveKey(loadRhConfig()); if (task?.rhTaskId) { try { await cancelRhTask(undefined, key, task.rhTaskId) } catch { /* local state still becomes cancelled */ } } patch(id, { status: "cancelled", message: "已取消" }) }, [patch])
  const recoverPrompt = useCallback((id: string) => { const task = tasksRef.current.find((item) => item.id === id); if (!task || task.toolKey !== "prompt-generation" || !task.rhTaskId || recoveringRef.current.has(task.rhTaskId)) return; recoveringRef.current.add(task.rhTaskId); const cfg = loadRhConfig(); const apiKey = getActiveKey(cfg); if (!apiKey) { patch(task.id, { status: "failed", message: "无法找回：未配置 RunningHub Key" }); return } void recoverPromptTask(task, apiKey, getActiveBaseUrl(cfg), patch) }, [patch])
  const latest = useMemo(() => tasks.slice(0, 12), [tasks]); useEffect(() => { for (const task of tasks) if (task.status === "queued" && !activeRef.current[task.id]) void runTask(task) }, [runTask, tasks]); useEffect(() => { for (const task of tasks) if (task.status === "failed" && task.toolKey === "prompt-generation" && task.rhTaskId && !task.generatedPrompt && !recoveringRef.current.has(task.rhTaskId)) { recoveringRef.current.add(task.rhTaskId); const cfg = loadRhConfig(); const apiKey = getActiveKey(cfg); if (apiKey) void recoverPromptTask(task, apiKey, getActiveBaseUrl(cfg), patch) } }, [patch, tasks]); const removeTask = useCallback((id: string) => { const next = tasksRef.current.filter((t) => t.id !== id); persist(next); if (selectedTaskId === id) setSelectedTaskId("") }, [persist, selectedTaskId])
  return { tasks, latest, selectedTaskId, selectTask, create, cancel, confirmFinal, recoverPrompt, removeTask, outfitDraft, setOutfitDraft }
}
export type VideoTasks = ReturnType<typeof useVideoTasks>
