import { useEffect, useMemo, useRef, useState } from "react"
import { ImageOff, Loader2, Pencil, RotateCcw, Download, X, Check, Trash2 } from "lucide-react"
import { ResultDetailViewer } from "@/components/workbench/common/ResultDetailViewer"
import { WorkbenchConfirmDialog } from "@/components/workbench/common/WorkbenchDialog"
import { proxiedImageUrl } from "@/lib/imageProxy"
import { saveImageByPreference } from "@/lib/imageSave"
import { cn } from "@/lib/utils"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import type { LocalHistoryItem } from "@/pages/Workbench/useWorkbench"
import { listAssetsByJob, listGeneratedAssets, deleteAssets, loadJobInputSnapshot, assetObjectUrl, blobObjectUrl } from "@/lib/assetStore"
import type { SnapshotImage, ParamsSnapshot } from "@/lib/assetStore"
import { boardByToolKey } from "@/config/creativeBoards"
import { getTool } from "@/config/toolRegistry"
import { useAccount } from "@/hooks/useAccount"
import { CREATIVE_MODEL_DEFS } from "@/config/creativeModels"
import { CREATIVE_RESOLUTION_LABELS, normalizeCreativeResolution, creativeAspectRatioLabel } from "@/config/creativeApi"

interface Props {
  p: WorkbenchProps
  filterToolKey?: string
  /** 最近任务栏点选的任务：中间结果流高亮这张卡 */
  selectedTaskId?: string | null
  /** 每次点选自增，驱动滚动定位（同一张卡再点也能重新定位） */
  locateNonce?: number
}

type Thumb = { label: string; url: string; key?: string }

/** 单图槽位 key → 用户看得懂的参考图标签 */
const SINGLE_INPUT_LABELS: Record<string, string> = {
  modelImage: "模特图",
  personImage: "模特图",
  backgroundImage: "背景图",
  setRefImage: "套图参考图",
  poseRefImage: "姿态参考图",
  poseImage: "原图",
  inpaintImage: "原图",
  outpaintImage: "原图",
  topImage: "服装图",
  detailImage: "服装细节",
  bottomImage: "服装图",
  topDetailImage: "服装细节",
  bottomDetailImage: "服装细节",
  garmentImage: "服装图",
}

/** 多图槽位 key → 参考图标签 */
const MULTI_INPUT_LABELS: Record<string, string> = {
  personImages: "参考图",
  poseImages: "模特图",
  garmentImages: "服装图",
  garmentDetailImages: "细节图",
  images: "原图",
  setRefImages: "套图参考图",
  backgroundImages: "背景图",
}

/** 把参数快照里的所有输入槽位（单图 + 多图）按上传顺序摊平成详情对比图列表 */
function inputEntriesOf(snap?: Pick<ParamsSnapshot, "uploadedImages" | "multiUploadedImages">) {
  const out: Array<{ key: string; label: string; img?: SnapshotImage }> = []
  if (!snap) return out
  const push = (key: string, label: string, img?: SnapshotImage | null) => {
    if (img?.blob && img.blob.size > 32) out.push({ key, label, img })
  }
  const up = (snap.uploadedImages || {}) as Record<string, SnapshotImage>
  for (const [k, img] of Object.entries(up)) {
    push(`s:${k}`, SINGLE_INPUT_LABELS[k] || "参考图", img)
  }
  const multi = (snap.multiUploadedImages || {}) as Record<string, SnapshotImage[]>
  for (const [k, arr] of Object.entries(multi)) {
    ;(arr || []).forEach((img, i) => push(`m:${k}:${i}`, MULTI_INPUT_LABELS[k] || "参考图", img))
  }
  return out
}

/** 由任务快照 / 标量拼出详情侧栏的出图信息（输出参数、参数、参考图参数） */
function buildResultInfo(opts: {
  toolKey: string
  scalars?: Record<string, unknown>
  aigcModel?: string
  inputImages?: Array<{ label?: string }>
  count: number
}) {
  const sc = (opts.scalars || {}) as Record<string, unknown>
  const modelRaw = String(
    opts.aigcModel || sc.outfitModel || sc.faceModel || sc.msModel
      || sc.inpaintModel || sc.outpaintModel || sc.modelFamily || sc.modelSlug || "",
  ).trim()
  const modelDef = CREATIVE_MODEL_DEFS.find((d) => d.id === modelRaw)
  const modelLabel = modelDef?.label || (modelRaw && /^[a-z0-9./_-]+$/i.test(modelRaw) ? modelRaw : "")
  const resRaw = String(
    sc.outfitResolution || sc.faceResolution || sc.msResolution
      || sc.inpaintResolution || sc.outpaintResolution || sc.resolution || "",
  ).trim()
  const resLabel = resRaw
    ? (CREATIVE_RESOLUTION_LABELS[normalizeCreativeResolution(resRaw)] || resRaw.toUpperCase())
    : ""
  const ratioRaw = String(
    sc.outfitAspectRatio || sc.faceAspectRatio || sc.msRatio || sc.inpaintRatio || sc.outpaintRatio || sc.aspectRatio || "",
  ).trim()
  const ratio = ratioRaw ? creativeAspectRatioLabel(ratioRaw) : ""
  const outputParams = [
    modelLabel || (opts.toolKey === "face-upscale" ? "本地高清放大" : ""),
    resLabel,
    opts.count ? `${opts.count} 张` : "",
  ].filter(Boolean).join(" · ")
  const extraParams = ratio ? `画面比例 ${ratio}` : ""
  const counts = new Map<string, number>()
  for (const it of opts.inputImages || []) {
    const lb = it.label || "参考图"
    counts.set(lb, (counts.get(lb) || 0) + 1)
  }
  const refParams = Array.from(counts.entries()).map(([lb, n]) => `${lb} ${n} 张`).join(" · ")
  return { outputParams, extraParams, refParams }
}

/** 备注名可编辑 + 下载等快捷操作的按钮样式 */
const QUICK_ACTION_CLASS =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E4DC] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#4A505A] transition-colors hover:bg-[#F2F3F6]"

/** 秒 → 计时文案：0:07 / 1:23（AIGC 走纯 API，远端任务取消不掉，只显示耗时） */
function formatElapsed(sec?: number) {
  const total = Math.max(0, Math.floor(Number(sec) || 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

/** 毫秒时间戳 → 本地时间「YYYY-MM-DD HH:mm:ss」，精确到秒；无效值返回空串 */
function formatCreatedAt(ts?: number | string) {
  const ms = Number(ts)
  if (!Number.isFinite(ms) || ms <= 0) return ""
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * 把快照里的 blob 转成可显示 URL。
 * 注意：这里不再 revoke —— 同一份 blob 可能被卡片缩略图、详情对比、历史恢复同时引用，
 * 任一处卸载/重渲染注销都会让其它位置「突然变白」。blob URL 交给页面卸载时由浏览器回收。
 * 另外提供 heal：图片加载失败时用原 blob 重建 URL 自愈。
 */
function useBlobUrls(items: Array<{ key: string; img?: SnapshotImage | null }>) {
  const cacheRef = useRef<Record<string, string>>({})
  const healedRef = useRef<Set<string>>(new Set())
  const [, forceRender] = useState(0)
  const sig = items.map((it) => `${it.key}:${it.img?.blob?.size || 0}`).join("|")

  const makeUrl = (it: { key: string; img?: SnapshotImage | null }) => {
    const blob = it.img?.blob
    if (!blob || blob.size <= 32) return ""
    const u = blobObjectUrl(blob)
    if (u) cacheRef.current[it.key] = u
    return u
  }

  useEffect(() => {
    healedRef.current.clear()
    let changed = false
    for (const it of items) {
      if (!cacheRef.current[it.key] && makeUrl(it)) changed = true
    }
    if (changed) forceRender((v) => v + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])

  const heal = (key: string) => {
    if (healedRef.current.has(key)) return
    healedRef.current.add(key)
    const it = items.find((x) => x.key === key)
    if (!it) return
    makeUrl(it)
    forceRender((v) => v + 1)
  }

  return { urls: { ...cacheRef.current }, heal }
}

/**
 * 详情对比用的输入图：
 * 1. 优先用快照里的 blob（当前会话刚生成的任务有）；
 * 2. 刷新 / 从 localStorage 恢复后快照里 blob 已被剥掉，按任务 id 去
 *    IndexedDB 的 job-input 记录里把本单输入图捞回来，否则详情只剩结果图、没有对比。
 */
function useInputEntries(snap: ParamsSnapshot | undefined, jobIds: Array<string | null | undefined>) {
  const syncEntries = useMemo(() => inputEntriesOf(snap), [snap])
  const [loaded, setLoaded] = useState<Array<{ key: string; label: string; img?: SnapshotImage }>>([])
  const ids = Array.from(new Set(jobIds.map((x) => String(x || "")).filter(Boolean))) as string[]
  const idsKey = ids.join("|")
  const filenames = useMemo(() => [
    ...Object.values((snap as any)?.uploadedFilenames || {}),
    ...Object.values((snap as any)?.multiUploadedFilenames || {}).flat(),
  ].filter(Boolean).map(String), [snap])
  const filenameKey = filenames.join("|")
  const hintCount = filenames.length
  const hasSync = syncEntries.length > 0
  // 快照里 blob 被剥掉、或只有部分槽位带图时，都要去 IDB 补齐
  const needLoad = !hasSync || syncEntries.length < hintCount

  useEffect(() => {
    let cancelled = false
    setLoaded([])
    if (!needLoad || !ids.length) return
    void (async () => {
      try {
        for (const id of ids) {
          const got = await loadJobInputSnapshot(id)
          const entries = inputEntriesOf(got)
          if (entries.length) {
            if (!cancelled) setLoaded(entries)
            return
          }
        }
      } catch {
        /* 老任务可能本来就没存输入图 */
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needLoad, idsKey, filenameKey])

  return useMemo(() => {
    if (!loaded.length) return syncEntries
    const byKey = new Map(syncEntries.map((e) => [e.key, e]))
    for (const e of loaded) if (!byKey.has(e.key)) byKey.set(e.key, e)
    return Array.from(byKey.values())
  }, [syncEntries, loaded])
}

/** 单条历史卡片：输入缩略图 + 批次 ID + 成片 + 备注名 + 重新生成/重新编辑 */
function HistoryCard({ item, p, onRestore, highlighted, running, toolLabel, elapsedSec, operator }: {
  item: LocalHistoryItem
  p: WorkbenchProps
  onRestore: (it: LocalHistoryItem) => void
  highlighted?: boolean
  /** 这一单正在生成：成片区直接显示「XX 中…」，不再写「成片暂不可用」 */
  running?: boolean
  /** 当前板块名，例如「自由换衣」 */
  toolLabel: string
  elapsedSec?: number
  /** 操作人（当前账号名），详情侧栏展示 */
  operator?: string
}) {
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(String(item.title || item.prompt || "未命名"))
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null)
  const [pendingDelete, setPendingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const confirmDelete = () => {
    if (deleting) return
    setDeleting(true)
    void (async () => {
      try {
        const assets = (await listAssetsByJob(item.id)).filter((a) => (a.jobId || a.id) === item.id)
        const ids = assets.map((a) => a.id)
        if (ids.length) await deleteAssets(ids)
      } catch { /* ignore */ }
      p.deleteHistoryItem?.(item.id)
      try { window.dispatchEvent(new Event("gen-history-updated")) } catch { /* ignore */ }
      setDeleting(false)
      setPendingDelete(false)
    })()
  }

  const snap = item.paramsSnapshot
  // 详情对比用的输入图：把快照里的所有输入槽位（单图 + 多图）按上传顺序摊平；
  // 快照没带 blob 时自动从 IndexedDB 回捞
  const inputEntries = useInputEntries(snap, [item.id, item.aigcJobId, ...(item.aigcJobIds || [])])
  const { urls: inputBlobUrls, heal: healInput } = useBlobUrls(inputEntries)
  const compareImages = inputEntries
    .map((it) => ({ url: inputBlobUrls[it.key] || "", label: it.label, key: it.key }))
    .filter((it) => Boolean(it.url))

  // 卡片顶部只保留少量输入缩略图（详情里看完整对比）
  const thumbs: Thumb[] = useMemo(() => {
    const seen = new Set<string>()
    const out: Thumb[] = []
    for (const it of compareImages) {
      if (seen.has(it.label)) continue
      seen.add(it.label)
      out.push({ label: it.label, url: it.url, key: it.key })
      if (out.length >= 3) break
    }
    return out
  }, [compareImages])

  const rawImages = (item.imageDataUrls?.length ? item.imageDataUrls : item.images) || []
  // 允许 blob:（结果流从 IndexedDB 兜底补出来的老任务用 objectURL 显示成片）
  const images = rawImages.map((u) => proxiedImageUrl(u)).filter((u) => Boolean(u))

  const batchId = (() => {
    const id = String(item.aigcJobId || item.id || "")
    const digits = id.replace(/\D/g, "")
    return digits.length >= 8 ? digits.slice(-8) : id.slice(-8) || "—"
  })()

  const info = buildResultInfo({
    toolKey: item.toolKey || "",
    scalars: (item.scalars || {}) as Record<string, unknown>,
    aigcModel: item.aigcModel,
    inputImages: compareImages,
    count: images.length,
  })
  const viewerTaskId = String(
    item.aigcJobId || item.aigcJobIds?.[0] || item.comfyPromptId || batchId || "",
  )
  const inputPaneLabel = item.toolKey === "retouch-inpaint" || item.toolKey === "retouch-outpaint"
    ? "原图"
    : "输入图"

  const saveName = () => {
    const name = draftName.trim() || "未命名"
    p.patchGenHistory?.(item.id, { title: name })
    setEditingName(false)
  }

  return (
    <div
      data-task-id={item.id}
      className={cn(
        "scroll-mt-6 rounded-xl border bg-white p-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)]",
        highlighted
          ? "border-[#E8D9BC] ring-2 ring-[#E8D9BC]/70"
          : "border-[#ECEBE4]",
      )}
    >
      {/* 输入缩略图 + 批次 ID */}
      <div className="mb-2 flex items-center gap-2">
        {thumbs.map((t) => (
          <div key={t.label} className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md border border-[#E5E4DC] bg-[#F7F6F1]">
            <img
              src={t.url}
              alt={t.label}
              className="h-full w-full object-cover"
              onError={() => { if (t.key) healInput(t.key) }}
            />
          </div>
        ))}
        <span className="text-[12px] font-medium text-foreground/60">批次 ID {batchId}</span>
        {formatCreatedAt(item.createdAt) && (
          <span
            className="text-[11px] tabular-nums text-muted-foreground"
            title={`生成时间 ${formatCreatedAt(item.createdAt)}`}
          >
            生成时间 {formatCreatedAt(item.createdAt)}
          </span>
        )}
      </div>

      {/* 成片：多张时一行固定四张横排（撑满卡片宽度）；单张保持原尺寸，
          之前只渲染第一张，用户会以为一单只出了一张 */}
      {images.length > 0 ? (
        <div
          className={
            images.length > 1
              ? "grid w-full grid-cols-4 gap-2"
              : "grid w-full max-w-[300px] grid-cols-1 gap-2"
          }
        >
          {images.map((src, i) => (
            <div
              key={`${src}-${i}`}
              className="relative cursor-zoom-in overflow-hidden rounded-lg border border-[#ECEBE4] bg-[#F7F6F1]"
              onClick={() => setLightbox({ images, index: i })}
            >
              <img src={src} alt={`生成结果 ${i + 1}`} className="block w-full object-contain" />
              {i === 0 && (
                <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/45 px-1.5 py-0.5 text-[9px] text-white/90">
                  zosee ai生成
                </span>
              )}
              {images.length > 1 && (
                <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/45 px-1.5 py-0.5 text-[9px] tabular-nums text-white/90">
                  {i + 1}/{images.length}
                </span>
              )}
              <button
                type="button"
                title="保存这张"
                onClick={(e) => {
                  e.stopPropagation()
                  void saveImageByPreference(src, `result-${batchId}-${i + 1}`, {
                    jobId: viewerTaskId,
                    toolKey: item.toolKey || "",
                    prompt: String(item.prompt || snap?.prompt || ""),
                    name: String(item.title || `结果 ${i + 1}`),
                  })
                }}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-md bg-white/90 text-foreground shadow hover:bg-white"
              >
                <Download className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      ) : running ? (
        <div className="relative flex h-32 w-full max-w-[300px] flex-col items-center justify-center gap-2 rounded-lg border border-[#ECEBE4] bg-[#F7F6F1]">
          <Loader2 className="h-5 w-5 animate-spin text-[#C08A3E]" />
          <span className="text-[12px] font-medium text-foreground/70">{toolLabel}中…</span>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            已用时 {formatElapsed(elapsedSec)}
          </span>
        </div>
      ) : item.status === "queued" ? (
        <div className="flex h-32 w-full max-w-[300px] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#E5E4DC] bg-[#F7F6F1] text-muted-foreground">
          <span className="text-[11px]">排队中…</span>
        </div>
      ) : (
        <div className="flex h-32 w-full max-w-[300px] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#E5E4DC] bg-[#F7F6F1] text-muted-foreground">
          <ImageOff className="h-6 w-6 opacity-50" />
          <span className="text-[11px]">成片暂不可用</span>
        </div>
      )}

      {/* 备注名 / 操作：生成中不显示 */}
      {!running && (
      <>
      <div className="mt-2 flex items-center gap-1 text-[12px] text-foreground/70">
        <span>备注名</span>
        {editingName ? (
          <span className="flex items-center gap-1">
            <input
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") setEditingName(false) }}
              className="h-6 w-28 rounded border border-[#E5E4DC] px-1.5 text-[12px] outline-none focus:border-[#C08A3E]"
              autoFocus
            />
            <button type="button" onClick={saveName} className="text-[#C08A3E]"><Check className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setEditingName(false)} className="text-muted-foreground"><X className="h-3.5 w-3.5" /></button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => { setDraftName(String(item.title || item.prompt || "未命名")); setEditingName(true) }}
            className="flex items-center gap-1 hover:text-[#C08A3E]"
          >
            {String(item.title || item.prompt || "未命名")}
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* 操作 */}
      <div className="mt-3 flex items-center gap-2 border-t border-[#F1F0EA] pt-2.5">
        <button
          type="button"
          onClick={() => onRestore(item)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E4DC] bg-white px-2.5 py-1.5 text-[11px] font-medium text-foreground/70 hover:bg-muted/50"
        >
          <RotateCcw className="h-3.5 w-3.5" /> 重新生成
        </button>
        <button
          type="button"
          onClick={() => onRestore(item)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E4DC] bg-white px-2.5 py-1.5 text-[11px] font-medium text-foreground/70 hover:bg-muted/50"
        >
          <Pencil className="h-3.5 w-3.5" /> 重新编辑
        </button>
        <button
          type="button"
          onClick={() => setPendingDelete(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E4DC] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#C94F4F] transition-colors hover:border-[#E8C4C4] hover:bg-[#FDF3F3]"
        >
          <Trash2 className="h-3.5 w-3.5" /> 删除
        </button>
      </div>
      </>
      )}

      {lightbox && (
        <ResultDetailViewer
          open
          inputImages={compareImages}
          inputLabel={inputPaneLabel}
          resultImages={lightbox.images}
          resultIndex={lightbox.index}
          prompt={String(item.prompt || snap?.prompt || "")}
          moduleLabel={toolLabel}
          outputParams={info.outputParams}
          extraParams={info.extraParams}
          refParams={info.refParams}
          operator={operator || "本机账号"}
          taskId={viewerTaskId}
          name={String(item.title || "未命名")}
          onRename={(n) => p.patchGenHistory?.(item.id, { title: n })}
          createdAt={formatCreatedAt(item.createdAt)}
          downloadPrefix={`${item.toolKey || "result"}-${batchId}`}
          toolKey={item.toolKey || ""}
          actions={(
            <>
              <button
                type="button"
                onClick={() => { onRestore(item); setLightbox(null) }}
                className={QUICK_ACTION_CLASS}
              >
                <Pencil className="h-3.5 w-3.5" /> 重新编辑
              </button>
              <button
                type="button"
                onClick={() => { onRestore(item); setLightbox(null) }}
                className={QUICK_ACTION_CLASS}
              >
                <RotateCcw className="h-3.5 w-3.5" /> 重新生成
              </button>
            </>
          )}
          onClose={() => setLightbox(null)}
        />
      )}

      <WorkbenchConfirmDialog
        open={pendingDelete}
        title="删除这条任务？"
        description="删除后该任务及其成片会从结果区和最近任务中移除，无法恢复。"
        confirmText="删除"
        cancelText="取消"
        tone="danger"
        busy={deleting}
        onCancel={() => { if (!deleting) setPendingDelete(false) }}
        onConfirm={confirmDelete}
      />
    </div>
  )
}

/** 当前结果（还没进历史流时）的大图详情：有历史任务就带出输入图对比与出图信息 */
function CurrentResultViewer({ p, url, toolLabel, operator, onClose }: {
  p: WorkbenchProps
  url: string
  toolLabel: string
  operator?: string
  onClose: () => void
}) {
  const item = (p.genHistory || []).find((h) => h.id === p.resultTaskId)
  const snap = item?.paramsSnapshot
  const entries = useInputEntries(snap, [
    item?.id,
    item?.aigcJobId,
    ...(item?.aigcJobIds || []).map((x) => String(x || "")),
    p.resultTaskId,
  ])
  const { urls: blobUrls } = useBlobUrls(entries)
  const compareImages = entries
    .map((it) => ({ url: blobUrls[it.key] || "", label: it.label }))
    .filter((it) => Boolean(it.url))
  const sc = ((item?.scalars || p.scalars || {}) as Record<string, unknown>)
  const toolKey = String(item?.toolKey || p.activeToolKey || "")
  const info = buildResultInfo({
    toolKey,
    scalars: sc,
    aigcModel: item?.aigcModel,
    inputImages: compareImages,
    count: 1,
  })
  const created = Number(item?.createdAt) || 0
  return (
    <ResultDetailViewer
      open
      inputImages={compareImages}
      inputLabel={toolKey === "retouch-inpaint" || toolKey === "retouch-outpaint" ? "原图" : "输入图"}
      resultImages={[url]}
      resultIndex={0}
      prompt={String(item?.prompt || p.prompt || snap?.prompt || "")}
      moduleLabel={toolLabel}
      outputParams={info.outputParams}
      extraParams={info.extraParams}
      refParams={info.refParams}
      operator={operator || "本机账号"}
      taskId={String(item?.aigcJobId || item?.id || p.resultTaskId || "")}
      name={String(item?.title || "未命名")}
      onRename={item ? (n) => p.patchGenHistory?.(item.id, { title: n }) : undefined}
      createdAt={created ? formatCreatedAt(created) : ""}
      downloadPrefix={`${toolKey || "result"}-current`}
      toolKey={toolKey}
      actions={(
        <button
          type="button"
          onClick={() => { onClose(); p.handleGenerate?.() }}
          className={QUICK_ACTION_CLASS}
        >
          <RotateCcw className="h-3.5 w-3.5" /> 重新生成
        </button>
      )}
      onClose={onClose}
    />
  )
}

/**
 * 中间批次结果卡片流：按历史任务倒序渲染卡片。
 * 当前正在生成的单张结果作为首卡显示（带进度），完成后进入历史卡片流。
 */
export function BatchResultPanel({ p, filterToolKey, selectedTaskId, locateNonce }: Props) {
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const { account } = useAccount()
  const feedRef = useRef<HTMLDivElement>(null)

  /**
   * 结果流兜底：IndexedDB 资产库里还留着更早的任务，但内存 genHistory 只会回填最近若干条
   * （右侧「最近任务」直接读全部资产，所以两边数量会对不上）。这里把资产库里同工具、
   * 按 jobId 分组补齐成历史条目，老任务也能在中间结果流里显示、被右侧点击定位。
   */
  const [assetItems, setAssetItems] = useState<LocalHistoryItem[]>([])
  const lastAssetSigRef = useRef("")
  useEffect(() => {
    let cancelled = false
    let reloadTimer: number | undefined
    const load = async () => {
      try {
        const assets = (await listGeneratedAssets())
          .filter((a) => a.kind === "generated" && a.blob && a.blob.size >= 32)
          .filter((a) => !(a.tags || []).includes("job-input"))
          .filter((a) => !filterToolKey || a.toolKey === filterToolKey)
        if (cancelled) return
        // 轮询/状态更新会频繁派发 gen-history-updated，资产没变时直接跳过整表重建
        const sig = assets.map((a) => `${a.id}:${a.createdAt}:${a.blob?.size || 0}`).join("|")
        if (sig === lastAssetSigRef.current) return
        lastAssetSigRef.current = sig
        const grouped = new Map<string, typeof assets>()
        for (const a of assets) {
          const key = a.jobId || a.id
          const list = grouped.get(key) || []
          list.push(a)
          grouped.set(key, list)
        }
        const items: LocalHistoryItem[] = []
        for (const [jobId, list] of grouped) {
          const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
          const first = sorted[0]
          const latest = sorted[sorted.length - 1]
          const images = sorted.map((a) => assetObjectUrl(a)).filter(Boolean)
          if (!images.length) continue
          items.push({
            id: jobId,
            toolKey: latest.toolKey,
            images,
            createdAt: latest.createdAt,
            prompt: latest.prompt || "",
            scalars: latest.scalars || {},
            paramsSnapshot: latest.paramsSnapshot || first.paramsSnapshot,
            status: "succeeded",
            title: latest.name || latest.toolKey,
            coverUrl: images[0] || null,
            coverDataUrl: null,
            hasResult: true,
            resultCount: Math.max(1, images.length),
          } as LocalHistoryItem)
        }
        if (!cancelled) setAssetItems(items)
      } catch { /* ignore */ }
    }
    void load()
    const onUpdated = () => {
      if (reloadTimer !== undefined) window.clearTimeout(reloadTimer)
      reloadTimer = window.setTimeout(() => void load(), 200)
    }
    window.addEventListener("gen-history-updated", onUpdated)
    return () => {
      cancelled = true
      if (reloadTimer !== undefined) window.clearTimeout(reloadTimer)
      window.removeEventListener("gen-history-updated", onUpdated)
    }
  }, [filterToolKey])

  const history = useMemo(() => {
    const list = [...(p.genHistory || [])]
      .filter((h) => !filterToolKey || h.toolKey === filterToolKey)
      .sort((a, b) => b.createdAt - a.createdAt)
    const seen = new Set(list.map((h) => h.id))
    for (const extra of assetItems) {
      if (!seen.has(extra.id)) list.push(extra)
    }
    return list.sort((a, b) => b.createdAt - a.createdAt)
  }, [p.genHistory, filterToolKey, assetItems])

  /** 点右侧最近任务：只滚动到对应卡片，不触发参数回填 */
  useEffect(() => {
    if (!locateNonce || !selectedTaskId) return
    const el = feedRef.current?.querySelector<HTMLElement>(`[data-task-id="${selectedTaskId}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [locateNonce, selectedTaskId, history])

  /** 点「开始生成」后：新任务出现在结果流顶部时，自动滚到最新那张卡 */
  const onRestore = (item: LocalHistoryItem) => {
    try { p.handleRestoreHistory?.(item) } catch (e) { console.warn('[restore] handleRestoreHistory failed', e) }
  }

  const currentUrl = p.resultUrl ? proxiedImageUrl(p.resultUrl) : null
  const running = Boolean(p.isGenerating)
  /** 当前板块名（自由换衣 / 换脸换背景 / 局部重绘…），生成中直接用它代替模型名 */
  const panelKey = filterToolKey || String(p.activeToolKey || "")
  const toolLabel = boardByToolKey(panelKey)?.name || getTool(panelKey)?.name || "生成"
  const runningId = p.runningTaskId || null
  /** 云端可并发：所有在跑的任务都要显示「XX 中…」，不能只认最新那一单 */
  const runningIds = useMemo(() => {
    const cloud = (Array.isArray(p.cloudRunningTaskIds) ? p.cloudRunningTaskIds : []).filter(Boolean)
    return new Set<string>(cloud.length ? cloud : (runningId ? [runningId] : []))
  }, [p.cloudRunningTaskIds, runningId])

  /** 点「开始生成」后：新任务出现在结果流顶部时，自动滚到最新那张卡 */
  const lastTopTaskIdRef = useRef<string | null>(null)
  const topInitializedRef = useRef(false)
  useEffect(() => {
    const top = history[0]
    if (!topInitializedRef.current) {
      topInitializedRef.current = true
      lastTopTaskIdRef.current = top?.id || null
      return
    }
    if (!top || top.id === lastTopTaskIdRef.current) return
    lastTopTaskIdRef.current = top.id
    const isNewRun =
      top.status === "running" || top.status === "queued" || runningIds.has(top.id)
    if (!isNewRun) return
    const raf = window.requestAnimationFrame(() => {
      const el = feedRef.current?.querySelector<HTMLElement>(`[data-task-id="${top.id}"]`)
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" })
      } else {
        feedRef.current
          ?.closest<HTMLElement>(".overflow-y-auto")
          ?.scrollTo({ top: 0, behavior: "smooth" })
      }
    })
    return () => window.cancelAnimationFrame(raf)
  }, [history, runningIds])
  /** 每张卡各自计时；非当前预览单按提交时间算，避免复用 p.elapsedSec 显示成同一时长 */
  const [nowTick, setNowTick] = useState(Date.now())
  useEffect(() => {
    if (!running) return
    setNowTick(Date.now())
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  const elapsedOf = (item: LocalHistoryItem) => {
    if (item.id === runningId) return p.elapsedSec
    const created = Number(item.createdAt)
    return created > 0 ? Math.max(0, Math.floor((nowTick - created) / 1000)) : p.elapsedSec
  }
  /** 生成中的任务已经在历史卡里：由卡片自己显示「XX 中…」，不再额外盖一张顶部卡 */
  const runningInFeed = Boolean(running && history.some((h) => runningIds.has(h.id)))

  // 同一张成片不要显示两次：若当前结果图已经在历史卡里出现（生成完成会自动入历史，
  // 或点「重新编辑」回看历史时被写回 resultUrl），就只保留历史卡，不再单独渲染「当前结果」卡。
  const currentRaw = String(p.resultUrl || '')
  const historyHasCurrent = Boolean(
    currentRaw &&
      history.some((h) =>
        [...(h.imageDataUrls || []), ...(h.images || [])].some((u) => String(u) === currentRaw),
      ),
  )
  const showCurrentCard = !running && Boolean(currentUrl) && p.previewMode !== 'history' && !historyHasCurrent

  return (
    <div ref={feedRef} className="space-y-3">
      {/* 生成中首卡：直接把「XX 中…」写在成片位上（该单还没进历史流时才需要） */}
      {running && !runningInFeed && (
        <div className="rounded-xl border border-[#ECEBE4] bg-white p-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <div className="relative flex h-32 w-full max-w-[300px] flex-col items-center justify-center gap-2 rounded-lg border border-[#ECEBE4] bg-[#F7F6F1]">
            <Loader2 className="h-5 w-5 animate-spin text-[#C08A3E]" />
            <span className="text-[12px] font-medium text-foreground/70">{toolLabel}中…</span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              已用时 {formatElapsed(p.elapsedSec)}
            </span>
          </div>
        </div>
      )}

      {!running && !currentUrl && p.errorMsg && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <div className="mb-1 text-[12px] font-semibold text-destructive">生成失败</div>
          <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-destructive/90">
            {p.errorMsg}
          </p>
          <button
            type="button"
            onClick={() => p.handleGenerate?.()}
            className="mt-2 inline-flex items-center gap-1 rounded-lg border border-destructive/30 bg-white px-2 py-1 text-[11px] text-destructive hover:bg-destructive/5"
          >
            <RotateCcw className="h-3 w-3" /> 重试
          </button>
        </div>
      )}

      {showCurrentCard && currentUrl && (
        <div className="rounded-xl border border-[#ECEBE4] bg-white p-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          <div className="mb-2 text-[12px] font-medium text-foreground/60">当前结果</div>
          <div
            className="relative w-full max-w-[300px] cursor-zoom-in overflow-hidden rounded-lg border border-[#ECEBE4] bg-[#F7F6F1]"
            onClick={() => setLightboxOpen(true)}
          >
            <img src={currentUrl} alt="生成结果" className="block w-full object-contain" />
            <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/45 px-1.5 py-0.5 text-[9px] text-white/90">
              zosee ai生成
            </span>
          </div>
        </div>
      )}

      {/* 历史批次卡片 */}
      {history.map((item) => (
        <HistoryCard
          key={item.id}
          item={item}
          p={p}
          onRestore={onRestore}
          highlighted={item.id === selectedTaskId}
          running={Boolean(running && runningIds.has(item.id))}
          toolLabel={toolLabel}
          elapsedSec={elapsedOf(item)}
          operator={account?.name}
        />
      ))}

      {!running && !currentUrl && history.length === 0 && (
        <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[#E5E4DC] bg-white/60 p-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#F1F0EA] text-muted-foreground">
            <ImageOff className="h-6 w-6" />
          </div>
          <p className="text-[13px] font-medium text-foreground">还没有生成结果</p>
          <p className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
            上传参考图后，点左栏「开始生成」，AI 成片会显示在这里
          </p>
        </div>
      )}

      {lightboxOpen && currentUrl && (
        <CurrentResultViewer
          p={p}
          url={currentUrl}
          toolLabel={toolLabel}
          operator={account?.name}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>
  )
}
