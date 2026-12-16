import { useEffect, useMemo, useRef, useState } from "react"
import { ImageOff, Loader2, Pencil, RotateCcw, Download, X, Check } from "lucide-react"
import { ImageLightbox } from "@/components/workbench/common/ImageLightbox"
import { proxiedImageUrl } from "@/lib/imageProxy"
import { downloadImage } from "@/lib/download"
import { cn } from "@/lib/utils"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import type { LocalHistoryItem } from "@/pages/Workbench/useWorkbench"
import type { SnapshotImage } from "@/lib/assetStore"
import { boardByToolKey } from "@/config/creativeBoards"

interface Props {
  p: WorkbenchProps
  filterToolKey?: string
  /** 最近任务栏点选的任务：中间结果流高亮这张卡 */
  selectedTaskId?: string | null
  /** 每次点选自增，驱动滚动定位（同一张卡再点也能重新定位） */
  locateNonce?: number
}

type Thumb = { label: string; url: string }

/** 秒 → 计时文案：0:07 / 1:23（AIGC 走纯 API，远端任务取消不掉，只显示耗时） */
function formatElapsed(sec?: number) {
  const total = Math.max(0, Math.floor(Number(sec) || 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`
}

/** 把快照里的 blob 转成可显示 URL；组件卸载时统一回收 */
function useBlobUrls(items: Array<{ key: string; img?: SnapshotImage | null }>) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const createdRef = useRef<string[]>([])
  const sig = items.map((it) => `${it.key}:${it.img?.blob?.size || 0}`).join("|")

  useEffect(() => {
    const next: Record<string, string> = {}
    for (const it of items) {
      const blob = it.img?.blob
      if (blob && blob.size > 32) {
        try {
          const u = URL.createObjectURL(blob)
          createdRef.current.push(u)
          next[it.key] = u
        } catch { /* ignore */ }
      }
    }
    setUrls(next)
    return () => {
      for (const u of createdRef.current) {
        try { URL.revokeObjectURL(u) } catch { /* ignore */ }
      }
      createdRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])

  return urls
}

/** 单条历史卡片：输入缩略图 + 批次 ID + 成片 + 备注名 + 重新生成/重新编辑 */
function HistoryCard({ item, p, onRestore, highlighted, running, toolLabel, elapsedSec }: {
  item: LocalHistoryItem
  p: WorkbenchProps
  onRestore: (it: LocalHistoryItem) => void
  highlighted?: boolean
  /** 这一单正在生成：成片区直接显示「XX 中…」，不再写「成片暂不可用」 */
  running?: boolean
  /** 当前板块名，例如「自由换衣」 */
  toolLabel: string
  elapsedSec?: number
}) {
  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(String(item.title || item.prompt || "未命名"))
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null)

  const snap = item.paramsSnapshot
  const thumbInputs = [
    { key: "ref", img: (snap?.multiUploadedImages?.personImages || [])[0] as SnapshotImage | undefined, label: "参考图" },
    {
      key: "model",
      img: (((snap?.multiUploadedImages?.poseImages || [])[0]
        || snap?.uploadedImages?.modelImage) as SnapshotImage | undefined),
      label: "模特图",
    },
    // 服装图：模特套图是多图（garmentImages），换装历史任务仍在 topImage
    {
      key: "garment",
      img: ((snap?.multiUploadedImages?.garmentImages || [])[0]
        || snap?.uploadedImages?.topImage) as SnapshotImage | undefined,
      label: "服装图",
    },
  ]
  const blobUrls = useBlobUrls(thumbInputs.map((t) => ({ key: t.key, img: t.img })))
  const thumbs: Thumb[] = thumbInputs
    .filter((t) => Boolean(blobUrls[t.key]))
    .map((t) => ({ label: t.label, url: blobUrls[t.key] }))

  const rawImages = (item.imageDataUrls?.length ? item.imageDataUrls : item.images) || []
  const images = rawImages
    .map((u) => proxiedImageUrl(u))
    .filter((u) => Boolean(u) && !u.startsWith("blob:"))

  const batchId = (() => {
    const id = String(item.aigcJobId || item.id || "")
    const digits = id.replace(/\D/g, "")
    return digits.length >= 8 ? digits.slice(-8) : id.slice(-8) || "—"
  })()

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
            <img src={t.url} alt={t.label} className="h-full w-full object-cover" />
          </div>
        ))}
        <span className="text-[12px] font-medium text-foreground/60">批次 ID {batchId}</span>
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
                title="下载这张"
                onClick={(e) => { e.stopPropagation(); void downloadImage(src, `result-${batchId}-${i + 1}.png`) }}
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
      </div>
      </>
      )}

      {lightbox && (
        <ImageLightbox
          images={lightbox.images}
          index={lightbox.index}
          open
          onClose={() => setLightbox(null)}
          resultLabel="生成结果"
        />
      )}
    </div>
  )
}

/**
 * 中间批次结果卡片流：按历史任务倒序渲染卡片。
 * 当前正在生成的单张结果作为首卡显示（带进度），完成后进入历史卡片流。
 */
export function BatchResultPanel({ p, filterToolKey, selectedTaskId, locateNonce }: Props) {
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const feedRef = useRef<HTMLDivElement>(null)

  const history = useMemo(() => {
    const list = [...(p.genHistory || [])]
      .filter((h) => !filterToolKey || h.toolKey === filterToolKey)
      .sort((a, b) => b.createdAt - a.createdAt)
    return list
  }, [p.genHistory, filterToolKey])

  /** 点右侧最近任务：只滚动到对应卡片，不触发参数回填 */
  useEffect(() => {
    if (!locateNonce || !selectedTaskId) return
    const el = feedRef.current?.querySelector<HTMLElement>(`[data-task-id="${selectedTaskId}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [locateNonce, selectedTaskId, history])

  const onRestore = (item: LocalHistoryItem) => {
    try { p.handleRestoreHistory?.(item) } catch { /* ignore */ }
  }

  const currentUrl = p.resultUrl ? proxiedImageUrl(p.resultUrl) : null
  const running = Boolean(p.isGenerating)
  /** 当前板块名（自由换衣 / 换脸换背景），生成中直接用它代替模型名 */
  const toolLabel = boardByToolKey(filterToolKey || String(p.activeToolKey || ""))?.name || "生成"
  const runningId = p.runningTaskId || null
  /** 云端可并发：所有在跑的任务都要显示「XX 中…」，不能只认最新那一单 */
  const runningIds = useMemo(() => {
    const cloud = (Array.isArray(p.cloudRunningTaskIds) ? p.cloudRunningTaskIds : []).filter(Boolean)
    return new Set<string>(cloud.length ? cloud : (runningId ? [runningId] : []))
  }, [p.cloudRunningTaskIds, runningId])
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
        <ImageLightbox images={[currentUrl]} index={0} open onClose={() => setLightboxOpen(false)} resultLabel="生成结果" />
      )}
    </div>
  )
}
