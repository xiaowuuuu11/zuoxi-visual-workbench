import { useCallback, useEffect, useState } from "react"
import { Clipboard, Download, Loader2, Plus, Send, Upload, Video as VideoIcon, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import { ToolGuideButton } from "@/components/workbench/common/ToolGuide"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import type { VideoTasks } from "@/pages/Workbench/useVideoTasks"
import { setOutfitDraftStore, getOutfitDraft } from "@/pages/Workbench/useVideoTasks"
import { loadProviders, type Provider } from "@/lib/apiSettings"

const PROMPT_PRESETS = [
  { label: "卫衣/上衣", text: "需要全身和半身镜头都有，类型商业童装主图视频，模特要有时尚感，平铺图只锁版型不单独出现" },
  { label: "冲锋衣/外套", text: "需要展示面料防风防水质感，模特户外行走动态，商业童装主图视频风格，真实光影" },
  { label: "羽绒服", text: "需要展示蓬松度和绗缝细节，模特站姿坐姿结合，商业童装主图视频风格" },
  { label: "裤子/下装", text: "需要多一些下装特写镜头，展示裤型和面料垂坠感，商业童装主图视频风格" },
]
const makeItems = (files: File[], prefix: string): SlotItem[] => files.map((file, index) => ({ id: `${prefix}-${Date.now()}-${index}`, previewUrl: URL.createObjectURL(file), file, status: "done" }))

function Result({ task }: { task?: VideoTasks["tasks"][number] }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (task?.status !== "running") { setElapsed(0); return }
    const start = task.createdAt
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [task?.status, task?.createdAt])

  if (!task) return <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground">结果会显示在这里</div>

  if (task.videoUrl || task.previewUrl) {
    const url = task.videoUrl || task.previewUrl
    return <div className="space-y-3"><div className="overflow-hidden rounded-xl border bg-black"><video src={url} controls className="max-h-[70vh] w-full object-contain" /></div><Button asChild variant="outline"><a href={url} download="zuoxi-video.mp4"><Download className="mr-1.5 h-4 w-4" />下载</a></Button></div>
  }

  if (task.status === "running") {
    const m = Math.floor(elapsed / 60).toString().padStart(2, "0")
    const s = (elapsed % 60).toString().padStart(2, "0")
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-border">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
        <div className="text-sm text-muted-foreground">{task.message}</div>
        <div className="font-mono text-xl tabular-nums tracking-wider text-foreground">{m}:{s}</div>
      </div>
    )
  }

  if (task.status === "failed") {
    return (
      <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-destructive/40 px-6 text-center">
        <div className="space-y-2">
          <div className="text-sm font-medium text-destructive">生成失败</div>
          <div className="text-sm text-muted-foreground">{task.message}</div>
        </div>
      </div>
    )
  }

  if (task.status === "succeeded" && task.generatedPrompt) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold">生成的提示词</div>
          <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(task.generatedPrompt!) }}>
            <Clipboard className="mr-1.5 h-3.5 w-3.5" />复制
          </Button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto rounded-xl border bg-muted/30 p-4">
          <pre className="whitespace-pre-wrap text-xs leading-relaxed">{task.generatedPrompt}</pre>
        </div>
      </div>
    )
  }

  return <div className="flex min-h-[420px] items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground">{task.message}</div>
}

function Recent({ tasks, toolKey }: { tasks: VideoTasks; toolKey: VideoTasks["tasks"][number]["toolKey"] }) {
  const rows = tasks.tasks.filter((task) => task.toolKey === toolKey).slice(0, 12)
  return <div className="space-y-2 border-t pt-4"><div className="text-sm font-semibold">最近任务</div>{rows.map((task) => <button key={task.id} type="button" onClick={() => tasks.selectTask(task.id)} className={`w-full rounded-lg border p-2 text-left text-xs transition-colors ${task.id === tasks.selectedTaskId ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}><div className="flex items-center gap-2"><VideoIcon className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{toolKey === "prompt-generation" ? "提示词生成" : toolKey === "outfit-video" ? "服装展示视频" : "视频放大"}</span><span className="shrink-0 text-muted-foreground">{task.status}</span></div><div className="mt-1 truncate text-muted-foreground">{new Date(task.createdAt).toLocaleString("zh-CN")} · {task.rhTaskId || "未获取任务 ID"}</div></button>)}</div>
}
function RecentSidebar({ tasks, onNew }: { tasks: VideoTasks; onNew: () => void }) {
  const rows = tasks.tasks.filter((t) => t.toolKey === "prompt-generation").slice(0, 50)
  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-xl border bg-card">
      <div className="border-b px-3 py-3 text-sm font-semibold">最近任务</div>
      <div className="flex-1 space-y-2 overflow-y-auto p-2">
        <button type="button" onClick={onNew} className="flex w-full aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary">
          <Plus className="h-5 w-5" />
          <span>继续创建</span>
        </button>
        {rows.map((task) => {
          const cover = task.coverThumbnail || task.referenceImages?.[0]?.previewUrl
          const isActive = task.id === tasks.selectedTaskId
          return (
            <div key={task.id} className="group relative">
              <button type="button" onClick={() => tasks.selectTask(task.id)} className={`w-full aspect-square overflow-hidden rounded-lg border transition-colors ${isActive ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-muted-foreground/40"}`}>
                {cover ? (
                  <img src={cover} alt="" className="h-full w-full object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = "none" }} />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-muted text-[10px] text-muted-foreground">无图</div>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); tasks.removeTask(task.id) }}
                className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-destructive"
                title="删除"
              >
                <X className="h-3 w-3" />
              </button>
              {task.status === "running" && (
                <div className="absolute bottom-1 left-1 rounded bg-primary/90 px-1.5 py-0.5 text-[9px] font-medium text-white">生成中</div>
              )}
            </div>
          )
        })}
      </div>
    </aside>
  )
}

export function PromptGenerationTool({ tasks, p }: { tasks: VideoTasks; p: WorkbenchProps }) {
  const [modelImages, setModelImages] = useState<SlotItem[]>([])
  const [flatImages, setFlatImages] = useState<SlotItem[]>([])
  const [characterImages, setCharacterImages] = useState<SlotItem[]>([])
  const [duration, setDuration] = useState("15")
  const [productType, setProductType] = useState("")
  const [ratio, setRatio] = useState("9:16")
  const [shotCount, setShotCount] = useState("AUTO")
  const [extraReq, setExtraReq] = useState("")
  const [prompt, setPrompt] = useState("")
  const [providers, setProviders] = useState<Provider[]>([])
  const [providerId, setProviderId] = useState("")
  const [model, setModel] = useState("")
  const current = tasks.tasks.find((task) => task.id === tasks.selectedTaskId && task.toolKey === "prompt-generation") || tasks.latest.find((task) => task.toolKey === "prompt-generation")

  useEffect(() => {
    const list = loadProviders().filter((p) => p.protocol === "openai" && p.apiKey)
    setProviders(list)
    if (list.length && !providerId) {
      setProviderId(list[0].id)
      if (list[0].chatModels.length) setModel(list[0].chatModels[0])
    }
  }, [])

  // 选中历史任务时，从任务数据恢复图片和参数
  useEffect(() => {
    if (!current || !current.referenceImages?.length) return
    const refs = current.referenceImages
    const models = refs.filter((item) => item.id.startsWith("model-"))
    const flats = refs.filter((item) => item.id.startsWith("flat-"))
    const chars = refs.filter((item) => item.id.startsWith("character-"))
    // 如果没有前缀标记，按原顺序 fallback：model 在前、flat 居中、character 在后（但无法精确分割，全部归 model）
    if (!models.length && !flats.length && !chars.length && refs.length) { setModelImages(refs); setFlatImages([]); setCharacterImages([]) }
    else { setModelImages(models); setFlatImages(flats); setCharacterImages(chars) }
    if (current.inputPrompt) setPrompt(current.inputPrompt)
    if (current.duration) setDuration(String(current.duration))
    if (current.aspectRatio) setRatio(current.aspectRatio)
    // 同步更新模块级存储，保证"用于服装展示视频"能拿到图
    setOutfitDraftStore({ generatedPrompt: current.generatedPrompt || "", modelImages: models.length ? models : refs, flatImages: flats, characterImages: chars, ratio: current.aspectRatio || ratio })
  }, [current?.id])

  const selectedProvider = providers.find((p) => p.id === providerId) || null

  const buildPrompt = useCallback(() => {
    const lines: string[] = []
    if (productType.trim()) lines.push(`产品类型：${productType.trim()}`)
    lines.push(`视频时长：${duration}秒`)
    lines.push(`画面比例：${ratio}`)
    if (shotCount !== "AUTO") lines.push(`分镜数：${shotCount}个`)
        const totalImgs = modelImages.length + flatImages.length + characterImages.length
    if (totalImgs) {
      let idx = 1
      const parts: string[] = []
      if (modelImages.length) { const s = idx; idx += modelImages.length; parts.push(`图${s}至图${idx-1}为模特图（模特穿着产品的全身/半身照）`) }
      if (flatImages.length) { const s = idx; idx += flatImages.length; parts.push(`图${s}至图${idx-1}为平铺图（产品正面/反面平铺，仅用于锁定版型细节，不单独出现在视频中）`) }
      if (characterImages.length) { const s = idx; idx += characterImages.length; parts.push(`图${s}至图${idx-1}为人物形象图（用于锁定模特长相，人物保持不变）`) }
      lines.push(`参考图：共${totalImgs}张，${parts.join("，")}`)
    }
    if (extraReq.trim()) lines.push(`特殊要求：${extraReq.trim()}`)
    lines.push("输出要求：MiniMax H3 Ref2VA 六段式英文提示词，平铺图只用于锁定产品版型和细节，不单独出现在视频中，人物形象按指定参考图锁定，服装光影细节真实，模特动作有时尚感。")
    return lines.join("\n")
  }, [productType, duration, ratio, shotCount, modelImages.length, flatImages.length, characterImages.length, extraReq])

  const handleAssemble = () => setPrompt(buildPrompt())
  const handlePreset = (text: string) => { setExtraReq(text) }

  const generate = () => {
    setOutfitDraftStore({ generatedPrompt: "", modelImages: [...modelImages], flatImages: [...flatImages], characterImages: [...characterImages], ratio })
    tasks.create({ toolKey: "prompt-generation" as const, promptType: "minimax-h3" as const, apiProvider: "zhenzhen-workshop" as const, inputPrompt: prompt.trim(), duration: Number(duration), aspectRatio: ratio, referenceImages: [...modelImages, ...flatImages, ...characterImages], llmProviderId: "builtin-ark", llmModel: "ep-20261006130741-vrknv" })
  }
  const useForVideo = () => { const existing = getOutfitDraft() || {}; setOutfitDraftStore({ generatedPrompt: current?.generatedPrompt || existing.generatedPrompt || "", modelImages: existing.modelImages || modelImages, flatImages: existing.flatImages || flatImages, characterImages: existing.characterImages || characterImages, ratio: existing.ratio || ratio }); p.switchTool("outfit-video") }

  return (
    <div className="grid h-[calc(100vh-80px)] gap-5 xl:grid-cols-[170px_minmax(320px,420px)_minmax(0,1fr)]">
      <RecentSidebar tasks={tasks} onNew={() => { tasks.selectTask(""); setModelImages([]); setFlatImages([]); setCharacterImages([]); setPrompt(""); setProductType(""); setExtraReq("") }} />
      <section className="flex h-full flex-col overflow-hidden rounded-xl border bg-card">
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
        <div className="flex items-center justify-between border-b pb-4">
          <h1 className="text-base font-semibold">提示词生成</h1>
          <ToolGuideButton toolKey="prompt-generation" />
        </div>



        <MultiImageUploader label="模特图（全身/半身，不限张数）" items={modelImages} maxCount={9} onChange={setModelImages} onUpload={(files) => setModelImages((old) => [...old, ...makeItems(files, "model")].slice(0, 9))} />
        <MultiImageUploader label="平铺图（正面/反面，不限张数）" items={flatImages} maxCount={9} onChange={setFlatImages} onUpload={(files) => setFlatImages((old) => [...old, ...makeItems(files, "flat")].slice(0, 9))} />
        <MultiImageUploader label="人物形象图（锁定长相，1-2张）" items={characterImages} maxCount={3} onChange={setCharacterImages} onUpload={(files) => setCharacterImages((old) => [...old, ...makeItems(files, "character")].slice(0, 3))} />

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-sm">
            <span>生成时长</span>
            <select className="h-10 w-full rounded-lg border bg-background px-3" value={duration} onChange={(e) => setDuration(e.target.value)}>
              <option value="5">5 秒</option>
              <option value="10">10 秒</option>
              <option value="15">15 秒</option>
              <option value="20">20 秒</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>画面比例</span>
            <select className="h-10 w-full rounded-lg border bg-background px-3" value={ratio} onChange={(e) => setRatio(e.target.value)}>
              <option value="9:16">竖屏 9:16</option>
              <option value="3:4">竖屏 3:4</option>
              <option value="16:9">横屏 16:9</option>
            </select>
          </label>
        </div>

        <label className="space-y-1 text-sm">
          <span>产品类型</span>
          <input className="h-10 w-full rounded-lg border bg-background px-3" placeholder="如：青少年圆领卫衣 / 户外冲锋衣 / 羽绒服" value={productType} onChange={(e) => setProductType(e.target.value)} />
        </label>

        <label className="space-y-1 text-sm">
          <span>分镜数</span>
          <select className="h-10 w-full rounded-lg border bg-background px-3" value={shotCount} onChange={(e) => setShotCount(e.target.value)}>
            <option value="AUTO">自动判断</option>
            <option value="3">3 个</option>
            <option value="4">4 个</option>
            <option value="5">5 个</option>
            <option value="6">6 个</option>
          </select>
        </label>

        <label className="space-y-1 text-sm">
          <span>特殊要求</span>
          <textarea className="min-h-20 w-full rounded-lg border bg-background p-3 placeholder:text-muted-foreground" placeholder="如：全身半身都有，模特时尚感，真实光影，平铺图不单独出现" value={extraReq} onChange={(e) => setExtraReq(e.target.value)} />
        </label>

        <div className="flex flex-wrap gap-2">
          {PROMPT_PRESETS.map((preset) => (
            <Button key={preset.label} type="button" variant="outline" size="sm" onClick={() => handlePreset(preset.text)}>
              {preset.label}
            </Button>
          ))}
        </div>

        <Button type="button" variant="outline" className="w-full" onClick={handleAssemble}>
          一键组装需求
        </Button>

        <label className="space-y-1 text-sm">
          <span>提示词要求（可编辑）</span>
          <textarea className="min-h-28 w-full rounded-lg border bg-background p-3 placeholder:text-muted-foreground" required value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="填写上方字段后点击「一键组装需求」，或直接在此输入自定义需求" />
        </label>

        <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
          {`豆包 API 直连：${selectedProvider?.name || "未选择渠道"} · ${model || "未选择模型"}，参考图自动压缩后传入视觉模型`}
        </div>
        </div>

        <div className="shrink-0 space-y-2 border-t p-5">
          <Button className="w-full" disabled={!(modelImages.length + flatImages.length + characterImages.length) || !prompt.trim()} onClick={generate}>
            <Upload className="mr-1.5 h-4 w-4" />开始生成
          </Button>
          {current?.status === "failed" && current.rhTaskId && (
            <Button variant="outline" className="w-full" onClick={() => tasks.recoverPrompt(current.id)}>找回生成结果</Button>
          )}
        </div>
      </section>

      <section className="h-full space-y-3 overflow-y-auto">
        <Result task={current} />
        {(
          <Button className="w-full" onClick={useForVideo}>
            <Send className="mr-1.5 h-4 w-4" />用于服装展示视频
          </Button>
        )}
      </section>
    </div>
  )
}

export function OutfitVideoTool({ tasks }: { tasks: VideoTasks }) {
  const [draft] = useState(() => getOutfitDraft())
  const [modelImages, setModelImages] = useState<SlotItem[]>(() => draft?.modelImages || [])
  const [flatImages, setFlatImages] = useState<SlotItem[]>(() => draft?.flatImages || [])
  const [characterImages, setCharacterImages] = useState<SlotItem[]>(() => draft?.characterImages || [])
  const [prompt, setPrompt] = useState(() => draft?.generatedPrompt || "")
  const [ratio, setRatio] = useState(() => draft?.ratio || "9:16")
  const current = tasks.tasks.find((task) => task.id === tasks.selectedTaskId && task.toolKey === "outfit-video") || tasks.latest.find((task) => task.toolKey === "outfit-video")
  const combinedModels = [...characterImages, ...modelImages].slice(0, 5)
  const canSubmit = combinedModels.length === 5 && flatImages.length === 2

  // 选中历史任务时恢复表单
  useEffect(() => {
    if (!current) return
    if (current.modelImages?.length) setModelImages(current.modelImages)
    if (current.flatImages?.length) setFlatImages(current.flatImages)
    if (current.generatedPrompt) setPrompt(current.generatedPrompt)
    if (current.aspectRatio) setRatio(current.aspectRatio)
  }, [current?.id])

  const start = () => tasks.create({ toolKey: "outfit-video", generatedPrompt: prompt.trim(), modelImages: combinedModels, flatImages: flatImages.slice(0, 2), aspectRatio: ratio })

  return (
    <div className="grid h-[calc(100vh-80px)] gap-5 xl:grid-cols-[170px_minmax(320px,420px)_minmax(0,1fr)]">
      <RecentSidebar tasks={tasks} onNew={() => { tasks.selectTask(""); setModelImages([]); setFlatImages([]); setCharacterImages([]); setPrompt("") }} />
      <section className="flex h-full flex-col overflow-hidden rounded-xl border bg-card">
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="flex items-center justify-between border-b pb-4">
            <h1 className="text-base font-semibold">服装展示视频</h1>
            <ToolGuideButton toolKey="outfit-video" />
          </div>
          <MultiImageUploader label="模特图（全身/半身）" items={modelImages} maxCount={9} onChange={setModelImages} onUpload={(files) => setModelImages((old) => [...old, ...makeItems(files, "model")].slice(0, 9))} />
          <MultiImageUploader label="平铺图（正面、反面）" items={flatImages} maxCount={9} onChange={setFlatImages} onUpload={(files) => setFlatImages((old) => [...old, ...makeItems(files, "flat")].slice(0, 9))} />
          <MultiImageUploader label="人物形象图（锁定长相）" items={characterImages} maxCount={3} onChange={setCharacterImages} onUpload={(files) => setCharacterImages((old) => [...old, ...makeItems(files, "character")].slice(0, 3))} />
          <div className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">模特图+人物形象图合计需 5 张，平铺图需 2 张（当前 {combinedModels.length}/5 模特，{flatImages.length}/2 平铺）</div>
          <label className="space-y-1 text-sm">
            <span>生成提示词</span>
            <textarea className="min-h-28 w-full rounded-lg border bg-background p-3" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="粘贴提示词，或从提示词生成页面导入" />
          </label>
          <label className="space-y-1 text-sm">
            <span>视频比例</span>
            <select className="h-10 w-full rounded-lg border bg-background px-3" value={ratio} onChange={(e) => setRatio(e.target.value)}>
              <option>9:16</option><option>3:4</option><option>16:9</option>
            </select>
          </label>
        </div>
        <div className="space-y-2 border-t p-4">
          <Button className="w-full" disabled={!canSubmit || !prompt.trim()} onClick={start}>
            <Upload className="mr-1.5 h-4 w-4" />生成 0.4 预览
          </Button>
          {current?.previewUrl && !current.videoUrl && (
            <Button className="w-full" onClick={() => tasks.confirmFinal(current.id)}>
              <Send className="mr-1.5 h-4 w-4" />确认并生成正式视频
            </Button>
          )}
        </div>
      </section>
      <section className="h-full space-y-3 overflow-y-auto">
        <Result task={current} />
      </section>
    </div>
  )
}

export function VideoUpscaleTool({ tasks }: { tasks: VideoTasks }) { const [file, setFile] = useState<File | null>(null); const current = tasks.tasks.find((task) => task.id === tasks.selectedTaskId && task.toolKey === "video-upscale") || tasks.latest.find((task) => task.toolKey === "video-upscale"); return <div className="grid gap-5 xl:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]"><section className="space-y-4 rounded-xl border bg-card p-5"><div className="flex items-center justify-between border-b pb-4"><h1 className="text-base font-semibold">视频放大</h1><ToolGuideButton toolKey="video-upscale" /></div><label className="flex min-h-44 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-sm text-muted-foreground"><Upload className="h-7 w-7" /><span>{file?.name || "点击选择视频"}</span><input className="hidden" type="file" accept="video/*" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label><Button className="w-full" disabled={!file} onClick={() => file && tasks.create({ toolKey: "video-upscale", sourceFile: file })}><Upload className="mr-1.5 h-4 w-4" />开始放大</Button><Recent tasks={tasks} toolKey="video-upscale" /></section><section><Result task={current} /></section></div> }
