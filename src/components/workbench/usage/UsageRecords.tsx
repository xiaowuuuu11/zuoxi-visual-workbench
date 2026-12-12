import { useEffect, useMemo, useState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Check, ChevronLeft, ChevronRight, Clock3, X } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  backfillUsageFromHistory,
  readUsageLog,
  summarizeUsage,
  formatMoney,
  dateKeyOf,
  timeOf,
  type UsageRecord,
  type UsageStatus,
} from "@/lib/usageLog"

const PAGE_SIZE = 20

type StatusTab = "all" | "succeeded" | "failed"
type RangeKey = "all" | "today" | "7" | "30"

const STATUS_TEXT: Record<UsageStatus, string> = {
  succeeded: "成功",
  failed: "失败",
  cancelled: "已取消",
  running: "进行中",
}

const RANGE_LABELS: Record<RangeKey, string> = {
  all: "全部日期",
  today: "今天",
  "7": "近 7 天",
  "30": "近 30 天",
}

export function UsageRecords() {
  const [tick, setTick] = useState(0)
  const [tab, setTab] = useState<StatusTab>("all")
  const [toolKey, setToolKey] = useState<string>("all")
  const [range, setRange] = useState<RangeKey>("all")
  const [page, setPage] = useState(1)

  useEffect(() => {
    // 首次进入把已有历史补录成记录（只跑一次）
    backfillUsageFromHistory()
    setTick((n) => n + 1)
    const refresh = () => setTick((n) => n + 1)
    window.addEventListener("usage-updated", refresh)
    window.addEventListener("gen-history-updated", refresh)
    return () => {
      window.removeEventListener("usage-updated", refresh)
      window.removeEventListener("gen-history-updated", refresh)
    }
  }, [])

  const all = useMemo<UsageRecord[]>(() => {
    void tick
    return readUsageLog()
  }, [tick])

  const toolOptions = useMemo(() => {
    const map = new Map<string, string>()
    all.forEach((r) => map.set(r.toolKey, r.toolName))
    return Array.from(map.entries())
  }, [all])

  const filtered = useMemo(() => {
    const now = Date.now()
    const dayStart = new Date()
    dayStart.setHours(0, 0, 0, 0)
    return all.filter((r) => {
      if (tab === "succeeded" && r.status !== "succeeded") return false
      if (tab === "failed" && r.status !== "failed" && r.status !== "cancelled") return false
      if (toolKey !== "all" && r.toolKey !== toolKey) return false
      if (range === "today" && r.createdAt < dayStart.getTime()) return false
      if (range === "7" && r.createdAt < now - 7 * 864e5) return false
      if (range === "30" && r.createdAt < now - 30 * 864e5) return false
      return true
    })
  }, [all, tab, toolKey, range])

  const summary = useMemo(() => summarizeUsage(filtered), [filtered])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const tabCounts = useMemo(() => {
    const failed = all.filter((r) => r.status === "failed" || r.status === "cancelled").length
    const succeeded = all.filter((r) => r.status === "succeeded").length
    return { all: all.length, succeeded, failed }
  }, [all])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">
            <span className="text-primary">消耗</span> 记录
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            每次生成任务的消耗与结果（成功 / 失败）都会留档，金额按生成时的实时报价估算
          </p>
        </div>
      </div>

      {/* 汇总 */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-[11px] text-muted-foreground">筛选范围总消耗</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-foreground">
            {formatMoney(summary.totalAmount)}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            共 {summary.taskCount} 次任务 · {summary.imageCount} 张成片
          </div>
        </Card>
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-[11px] text-muted-foreground">成功</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-600">
            {summary.successCount}
          </div>
        </Card>
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-[11px] text-muted-foreground">失败 / 取消</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-rose-600">
            {summary.failedCount + summary.cancelledCount}
          </div>
        </Card>
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-[11px] text-muted-foreground">成功率</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-foreground">
            {summary.successRate == null ? "—" : `${summary.successRate.toFixed(summary.successRate >= 10 ? 0 : 1)}%`}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden rounded-2xl border-border/60 shadow-md">
        {/* 标签页 + 筛选 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
          <div className="flex items-center gap-1">
            {([
              { key: "all", label: "全部记录", count: tabCounts.all },
              { key: "succeeded", label: "成功", count: tabCounts.succeeded },
              { key: "failed", label: "失败", count: tabCounts.failed },
            ] as Array<{ key: StatusTab; label: string; count: number }>).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTab(t.key)
                  setPage(1)
                }}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                  tab === t.key
                    ? "bg-[#F8F2E5] text-[#6B5427] ring-1 ring-[#E7DCC4]"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {t.label}
                <span className="ml-1 text-[10px] tabular-nums opacity-60">{t.count}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Select
              value={toolKey}
              onValueChange={(v) => {
                setToolKey(v)
                setPage(1)
              }}
            >
              <SelectTrigger className="h-8 w-[132px] rounded-lg border-border text-[12px]">
                <SelectValue placeholder="全部功能" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部功能</SelectItem>
                {toolOptions.map(([key, name]) => (
                  <SelectItem key={key} value={key}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={range}
              onValueChange={(v) => {
                setRange(v as RangeKey)
                setPage(1)
              }}
            >
              <SelectTrigger className="h-8 w-[116px] rounded-lg border-border text-[12px]">
                <SelectValue placeholder="全部日期" />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(RANGE_LABELS) as RangeKey[]).map((k) => (
                  <SelectItem key={k} value={k}>{RANGE_LABELS[k]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* 表格 */}
        <div className="max-h-[52vh] overflow-auto">
          <table className="w-full min-w-[680px] border-collapse text-[12px]">
            <thead className="sticky top-0 z-10 bg-[#F7F6F1] text-[11px] text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">日期</th>
                <th className="px-3 py-2 text-left font-medium">时间</th>
                <th className="px-3 py-2 text-left font-medium">功能</th>
                <th className="px-3 py-2 text-right font-medium">消耗</th>
                <th className="px-3 py-2 text-right font-medium">成片张数</th>
                <th className="px-3 py-2 text-left font-medium">结果</th>
                <th className="px-3 py-2 text-left font-medium">说明</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-[12px] text-muted-foreground">
                    还没有消耗记录，生成一次任务后这里会自动记录
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border/50 hover:bg-muted/30">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-foreground/80">
                    {dateKeyOf(r.createdAt)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">
                    {timeOf(r.createdAt)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-foreground">{r.toolName}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums text-foreground">
                    {formatMoney(r.amount)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">
                    {r.status === "succeeded" ? r.count : "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <StatusPill status={r.status} />
                  </td>
                  <td className="max-w-[220px] truncate px-3 py-2 text-[11px] text-muted-foreground" title={r.note || ""}>
                    {r.note || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 底部：条数 + 分页 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
          <span>共 {filtered.length} 条</span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-md"
              disabled={safePage <= 1}
              onClick={() => setPage((n) => Math.max(1, n - 1))}
              title="上一页"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="min-w-[52px] text-center tabular-nums">
              {safePage} / {pageCount}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-md"
              disabled={safePage >= pageCount}
              onClick={() => setPage((n) => Math.min(pageCount, n + 1))}
              title="下一页"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <p className="text-[11px] text-muted-foreground">
        说明：消耗按「生成时的实时单价 × 成片张数」估算；本机生成不扣费记为 ¥0.00；取不到报价时显示 —。
      </p>
    </div>
  )
}

function StatusPill({ status }: { status: UsageStatus }) {
  if (status === "succeeded") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-600/15">
        <Check className="h-3 w-3" /> 成功
      </span>
    )
  }
  if (status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 ring-1 ring-rose-600/15">
        <X className="h-3 w-3" /> 失败
      </span>
    )
  }
  if (status === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">
        <X className="h-3 w-3" /> 已取消
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-sky-600/15">
      <Clock3 className="h-3 w-3" /> {STATUS_TEXT[status]}
    </span>
  )
}
