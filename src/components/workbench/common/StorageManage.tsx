import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, HardDrive, Image as ImageIcon, Loader2, Minimize2, RefreshCw, Trash2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatBytes } from "@/lib/imageCompress"
import { ASSETS_CHANGED_EVENT } from "@/lib/assetStore"
import {
  REF_THUMB_MAX_EDGE,
  STORAGE_DAY_OPTIONS,
  STORAGE_POLICY_EVENT,
  clearReferenceImageCache,
  getAssetStorageStats,
  readStoragePolicy,
  shrinkOldReferenceImages,
  writeStoragePolicy,
  type AssetStorageStats,
  type StoragePolicy,
} from "@/lib/assetHousekeeping"
import {
  WB_BTN_PRIMARY,
  WB_BTN_SECONDARY,
  WorkbenchConfirmDialog,
  WorkbenchDialog,
} from "./WorkbenchDialog"

function useStoragePolicy(): StoragePolicy {
  const [policy, setPolicy] = useState<StoragePolicy>(() => readStoragePolicy())
  useEffect(() => {
    const sync = () => setPolicy(readStoragePolicy())
    window.addEventListener(STORAGE_POLICY_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(STORAGE_POLICY_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])
  return policy
}

function useAssetStats(days: number) {
  const [stats, setStats] = useState<AssetStorageStats | null>(null)
  const [loading, setLoading] = useState(true)
  const reload = useCallback(async () => {
    try {
      const next = await getAssetStorageStats(days)
      setStats(next)
    } catch {
      /* ignore */
    } finally {
      setLoading(false)
    }
  }, [days])
  useEffect(() => {
    void reload()
  }, [reload])
  useEffect(() => {
    const on = () => {
      void reload()
    }
    window.addEventListener(ASSETS_CHANGED_EVENT, on)
    return () => window.removeEventListener(ASSETS_CHANGED_EVENT, on)
  }, [reload])
  return { stats, loading, reload }
}

function StatCell({ label, count, bytes, note }: { label: string; count: number; bytes: number; note?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-[#EFEADF] bg-white px-2.5 py-2">
      <div className="truncate text-[10.5px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-foreground">
        {count} <span className="text-[10.5px] font-normal text-muted-foreground">张</span>
      </div>
      <div className="text-[10.5px] tabular-nums text-[#8A6B33]">{formatBytes(bytes)}</div>
      {note && <div className="mt-0.5 truncate text-[9.5px] text-muted-foreground" title={note}>{note}</div>}
    </div>
  )
}

/**
 * 「本地存储清理」弹窗：
 *  - 显示本地图片占用（成片 / 参考图 / 素材库）
 *  - 把过期参考图压成缩略图
 *  - 一键清空参考图缓存
 * 成片原图不会在这里被自动压缩或删除。
 */
export function StorageCleanupDialog({
  open,
  onClose,
  onChanged,
  defaultDays = 30,
}: {
  open: boolean
  onClose: () => void
  onChanged?: () => void
  defaultDays?: number
}) {
  const policy = useStoragePolicy()
  const days = policy.autoThumbDays || defaultDays
  const { stats, loading, reload } = useAssetStats(days)
  const [busy, setBusy] = useState<"" | "organize" | "clearRefs">("")
  const [message, setMessage] = useState("")
  const [confirmClearRefs, setConfirmClearRefs] = useState(false)

  useEffect(() => {
    if (!open) {
      setMessage("")
      setBusy("")
      setConfirmClearRefs(false)
    } else {
      void reload()
    }
  }, [open, reload])

  const organize = async () => {
    if (busy) return
    setBusy("organize")
    setMessage("")
    try {
      const res = await shrinkOldReferenceImages(days)
      if (res.processed > 0) {
        setMessage(
          res.savedBytes > 0
            ? `已整理 ${res.processed} 张参考图，释放约 ${formatBytes(res.savedBytes)}`
            : `已整理 ${res.processed} 张参考图（原本体积已较小）`,
        )
      } else {
        setMessage(
          res.skipped > 0
            ? `有 ${res.skipped} 张参考图暂时无法压缩，已保留原图`
            : `没有超过 ${days} 天的参考图需要整理`,
        )
      }
      await reload()
      onChanged?.()
    } finally {
      setBusy("")
    }
  }

  const clearRefs = async () => {
    if (busy) return
    setBusy("clearRefs")
    setMessage("")
    try {
      const res = await clearReferenceImageCache()
      setConfirmClearRefs(false)
      setMessage(`已清空 ${res.count} 张参考图，释放约 ${formatBytes(res.bytes)}`)
      await reload()
      onChanged?.()
    } finally {
      setBusy("")
    }
  }

  const oldPending = stats?.refOldOriginalCount ?? 0
  const refCount = stats?.refCount ?? 0

  return (
    <>
      <WorkbenchDialog
        open={open}
        onClose={onClose}
        title="本地图片存储"
        subtitle="图片存在本机浏览器里；成片原图永久保留，只有旧任务参考图会被压成缩略图"
        icon={<HardDrive className="h-4 w-4" />}
        size="lg"
        footer={
          <button type="button" className={WB_BTN_SECONDARY} onClick={onClose}>
            关闭
          </button>
        }
      >
        <div className="space-y-3.5">
          {/* 总览 */}
          <div className="rounded-xl border border-[#E7E1D2] bg-[#FBF9F4] px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[11.5px] text-muted-foreground">本地已存图片</span>
              <span className="text-[17px] font-semibold tabular-nums text-[#8A6B33]">
                {loading && !stats ? "统计中…" : formatBytes(stats?.totalBytes ?? 0)}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              共 {stats?.totalCount ?? 0} 张 · 保留策略：超过 {days} 天的参考图自动压成缩略图
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <StatCell
                label="AI 成片"
                count={stats?.generatedCount ?? 0}
                bytes={stats?.generatedBytes ?? 0}
                note="原图保留"
              />
              <StatCell
                label="任务参考图"
                count={stats?.refCount ?? 0}
                bytes={stats?.refBytes ?? 0}
                note={`${stats?.refThumbCount ?? 0} 张已压成缩略图`}
              />
              <StatCell
                label="素材库"
                count={stats?.libraryCount ?? 0}
                bytes={stats?.libraryBytes ?? 0}
                note="手动上传"
              />
            </div>
          </div>

          {/* 操作 1：整理旧参考图 */}
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[#ECEBE4] bg-white px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                <Minimize2 className="h-3.5 w-3.5 text-[#B98A3E]" />
                整理 {days} 天前的参考图
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                把旧任务上传的参考图压成最长边 {REF_THUMB_MAX_EDGE}px 的缩略图，能省掉大部分空间；成片原图不受影响。
                {oldPending > 0
                  ? `当前有 ${oldPending} 张待整理，约 ${formatBytes(stats?.refOldOriginalBytes ?? 0)}。`
                  : "当前没有超过保留天数的原图参考图。"}
              </p>
              <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground/80">
                压成缩略图后，旧任务点「重新编辑」仍会回填参考图，但清晰度降低，建议重新上传原图。
              </p>
            </div>
            <button
              type="button"
              disabled={busy !== "" || loading || oldPending === 0}
              onClick={() => void organize()}
              className={cn(WB_BTN_PRIMARY, "h-8 shrink-0 px-3 text-[11.5px]")}
            >
              {busy === "organize" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {oldPending === 0 && busy === "" ? "已是最新" : "立即整理"}
            </button>
          </div>

          {/* 操作 2：清空参考图缓存 */}
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[#ECEBE4] bg-white px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                <Trash2 className="h-3.5 w-3.5 text-[#C94F4F]" />
                清空参考图缓存
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                删除全部任务参考图快照（共 {refCount} 张，约 {formatBytes(stats?.refBytes ?? 0)}），立刻释放空间。
                清空后旧任务点「重新编辑」将不能自动回填参考图；AI 成片与素材库不受影响。
              </p>
            </div>
            <button
              type="button"
              disabled={busy !== "" || loading || refCount === 0}
              onClick={() => setConfirmClearRefs(true)}
              className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-[#E5C4C4] bg-white px-3 text-[11.5px] font-medium text-[#C94F4F] transition-colors hover:bg-[#FBEAEA] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" /> 清空
            </button>
          </div>

          {message && (
            <div className="flex items-center gap-1.5 rounded-lg bg-[#FBF6EC] px-3 py-2 text-[11.5px] text-[#8A6B33]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {message}
            </div>
          )}
        </div>
      </WorkbenchDialog>

      <WorkbenchConfirmDialog
        open={confirmClearRefs}
        tone="danger"
        icon={<Trash2 className="h-4 w-4" />}
        title="清空全部参考图缓存？"
        description={`将删除 ${refCount} 张任务参考图，约释放 ${formatBytes(stats?.refBytes ?? 0)}。清空后旧任务点「重新编辑」无法自动回填参考图，AI 成片原图与素材库不受影响。`}
        confirmText="清空参考图"
        busy={busy === "clearRefs"}
        onCancel={() => {
          if (!busy) setConfirmClearRefs(false)
        }}
        onConfirm={() => void clearRefs()}
      />
    </>
  )
}

/**
 * 账号设置里的「本地图片存储」卡片：
 * 自动整理开关 / 保留天数 / 立即整理 / 打开清理弹窗。
 */
export function StorageSettingsCard() {
  const policy = useStoragePolicy()
  const { stats, loading, reload } = useAssetStats(policy.autoThumbDays)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [dialogOpen, setDialogOpen] = useState(false)

  const organizeNow = async () => {
    if (busy) return
    setBusy(true)
    setMessage("")
    try {
      const res = await shrinkOldReferenceImages(policy.autoThumbDays)
      if (res.processed > 0) {
        setMessage(
          res.savedBytes > 0
            ? `已整理 ${res.processed} 张参考图，释放约 ${formatBytes(res.savedBytes)}`
            : `已整理 ${res.processed} 张参考图（原本体积已较小）`,
        )
      } else {
        setMessage(
          res.skipped > 0
            ? `有 ${res.skipped} 张参考图暂时无法压缩，已保留原图`
            : `没有超过 ${policy.autoThumbDays} 天的参考图需要整理`,
        )
      }
      await reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className="rounded-2xl border border-[#ECEBE4] bg-white px-5 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-[#B98A3E]" />
            <h2 className="border-b-2 border-[#C79A4B] pb-0.5 text-[13px] font-semibold text-foreground">本地图片存储</h2>
            <span className="text-[11px] text-muted-foreground">只整理参考图，成片原图保留</span>
          </div>
          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <ImageIcon className="h-3.5 w-3.5 text-[#B98A3E]" />
            {loading && !stats ? "统计中…" : `共 ${stats?.totalCount ?? 0} 张 · ${formatBytes(stats?.totalBytes ?? 0)}`}
          </div>
        </div>

        {/* 自动整理开关 */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECEBE4] bg-[#FCFBF8] px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-medium text-foreground">自动把旧参考图压成缩略图</div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              超过保留天数的任务参考图会自动压成最长边 {REF_THUMB_MAX_EDGE}px 的缩略图；AI 成片原图不压缩、不自动删除。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={policy.autoThumbEnabled}
            aria-label="自动把旧参考图压成缩略图"
            onClick={() => writeStoragePolicy({ autoThumbEnabled: !policy.autoThumbEnabled })}
            className={cn(
              "relative h-5 w-9 shrink-0 rounded-full transition-colors",
              policy.autoThumbEnabled ? "bg-[#B98A3E]" : "bg-[#DDD8CC]",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all",
                policy.autoThumbEnabled ? "left-[18px]" : "left-0.5",
              )}
            />
          </button>
        </div>

        {/* 保留天数 */}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted-foreground">原图保留</span>
          <div className="flex gap-1.5">
            {STORAGE_DAY_OPTIONS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => writeStoragePolicy({ autoThumbDays: d })}
                className={cn(
                  "h-7 rounded-lg border px-2.5 text-[11.5px] transition-colors",
                  policy.autoThumbDays === d
                    ? "border-[#C79A4B] bg-[#FBF6EC] font-medium text-[#8A6B33]"
                    : "border-border bg-background text-muted-foreground hover:border-[#C79A4B]/60 hover:text-foreground",
                )}
              >
                {d} 天
              </button>
            ))}
          </div>
          <span className="text-[11px] text-muted-foreground">后自动压成缩略图</span>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 text-[11px] leading-relaxed text-muted-foreground">
            {stats && stats.refOldOriginalCount > 0 ? (
              <span>
                当前有 {stats.refOldOriginalCount} 张超过 {policy.autoThumbDays} 天的原图参考图待整理，约{" "}
                {formatBytes(stats.refOldOriginalBytes)}。
              </span>
            ) : (
              <span>参考图已是最新状态。成片 {stats?.generatedCount ?? 0} 张原图完整保留。</span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={busy || loading || (stats?.refOldOriginalCount ?? 0) === 0}
              onClick={() => void organizeNow()}
              className={cn(WB_BTN_PRIMARY, "h-8 px-3 text-[11.5px]")}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              立即整理
            </button>
            <button
              type="button"
              onClick={() => setDialogOpen(true)}
              className={cn(WB_BTN_SECONDARY, "h-8 px-3 text-[11.5px]")}
            >
              查看占用 / 清理
            </button>
          </div>
        </div>

        {message && (
          <div className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-[#FBF6EC] px-3 py-2 text-[11.5px] text-[#8A6B33]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {message}
          </div>
        )}
      </section>

      <StorageCleanupDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onChanged={() => void reload()}
        defaultDays={policy.autoThumbDays}
      />
    </>
  )
}
