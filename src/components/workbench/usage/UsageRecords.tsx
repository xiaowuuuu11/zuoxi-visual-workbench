import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts"
import { ChevronLeft, ChevronRight, Coins, Download, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAccount } from "@/hooks/useAccount"
import {
  backfillUsageFromHistory,
  readUsageLog,
  summarizeUsage,
  dateKeyOf,
  timeOf,
  type UsageRecord,
} from "@/lib/usageLog"
import { formatCredits, toCredits } from "@/lib/credits"

const PAGE_SIZE = 20

type StatusKey = "all" | "succeeded" | "failed" | "cancelled"
type RangeKey = "all" | "today" | "7" | "30"

const RANGE_LABELS: Record<RangeKey, string> = {
  all: "全部日期",
  today: "今天",
  "7": "近 7 天",
  "30": "近 30 天",
}

const STATUS_LABELS: Record<StatusKey, string> = {
  all: "全部状态",
  succeeded: "成功",
  failed: "失败",
  cancelled: "已取消",
}

function fullTime(ts: number): string {
  return `${dateKeyOf(ts)} ${timeOf(ts)}`
}

function shortId(id: string): string {
  return String(id || "").replace(/[^0-9a-zA-Z]/g, "").slice(-8) || "—"
}

function statusLabel(status: UsageRecord["status"]): string {
  if (status === "succeeded") return "成功"
  if (status === "failed") return "失败"
  if (status === "cancelled") return "已取消"
  return "进行中"
}

function csvCell(value: unknown): string {
  const s = value == null ? "" : String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function pickPreview(h: Record<string, unknown>): string | null {
  const direct = h.previewUrl || h.thumbnail || h.coverUrl
  if (typeof direct === "string" && direct) return direct
  for (const key of ["images", "imageDataUrls", "videoUrls"] as const) {
    const arr = h[key]
    if (!Array.isArray(arr)) continue
    for (const item of arr) {
      if (typeof item === "string" && item) return item
      if (item && typeof item === "object") {
        const u = (item as { url?: unknown; previewUrl?: unknown; dataUrl?: unknown })
        const candidate = u.url || u.previewUrl || u.dataUrl
        if (typeof candidate === "string" && candidate) return candidate
      }
    }
  }
  return null
}

interface DayRow {
  date: string
  amount: number
  taskCount: number
  terminalCount: number
  successCount: number
  failedCount: number
  cancelledCount: number
  imageCount: number
  successRate: number | null
}

export function UsageRecords() {
  const [tick, setTick] = useState(0)
  const [now, setNow] = useState(0)
  const [toolKey, setToolKey] = useState<string>("all")
  const [range, setRange] = useState<RangeKey>("all")
  const [status, setStatus] = useState<StatusKey>("all")
  const [detailDate, setDetailDate] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<"summary" | "trend" | "detail">("summary")
  const [page, setPage] = useState(1)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const detailRef = useRef<HTMLDivElement | null>(null)
  const { account } = useAccount()

  useEffect(() => {
    backfillUsageFromHistory()
    const refresh = () => {
      setNow(Date.now())
      setTick((n) => n + 1)
    }
    // 异步刷新，避免在 effect 里同步 setState 触发级联渲染
    const timer = window.setTimeout(refresh, 0)
    window.addEventListener("usage-updated", refresh)
    window.addEventListener("gen-history-updated", refresh)
    return () => {
      window.clearTimeout(timer)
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

  /** 任务 id → 生成历史里的缩略图，明细表复用它做「素材信息」列 */
  const previews = useMemo(() => {
    void tick
    const map = new Map<string, string>()
    try {
      const raw = localStorage.getItem("workbench_history_v1")
      const arr = raw ? JSON.parse(raw) : []
      if (Array.isArray(arr)) {
        for (const h of arr) {
          if (!h || !h.id) continue
          const u = pickPreview(h as Record<string, unknown>)
          if (u) map.set(String(h.id), u)
        }
      }
    } catch {
      /* 缩略图取不到就显示占位块 */
    }
    return map
  }, [tick])

  const baseFiltered = useMemo(() => {
    const dayStart = now ? new Date(now) : null
    if (dayStart) dayStart.setHours(0, 0, 0, 0)
    return all.filter((r) => {
      if (status !== "all" && r.status !== status) return false
      if (toolKey !== "all" && r.toolKey !== toolKey) return false
      if (range === "today" && dayStart && r.createdAt < dayStart.getTime()) return false
      if (range === "7" && now && r.createdAt < now - 7 * 864e5) return false
      if (range === "30" && now && r.createdAt < now - 30 * 864e5) return false
      return true
    })
  }, [all, status, toolKey, range, now])

  const summary = useMemo(() => summarizeUsage(baseFiltered), [baseFiltered])

  /** 按日期汇总：对应格调「总体消耗」表 */
  const dayRows = useMemo<DayRow[]>(() => {
    const map = new Map<string, DayRow>()
    for (const r of baseFiltered) {
      const key = dateKeyOf(r.createdAt)
      let row = map.get(key)
      if (!row) {
        row = {
          date: key,
          amount: 0,
          taskCount: 0,
          terminalCount: 0,
          successCount: 0,
          failedCount: 0,
          cancelledCount: 0,
          imageCount: 0,
          successRate: null,
        }
        map.set(key, row)
      }
      if (typeof r.amount === "number") row.amount += r.amount
      row.taskCount += 1
      if (r.status === "succeeded") {
        row.terminalCount += 1
        row.successCount += 1
        row.imageCount += Number(r.count) || 0
      } else if (r.status === "failed") {
        row.terminalCount += 1
        row.failedCount += 1
      } else if (r.status === "cancelled") {
        row.terminalCount += 1
        row.cancelledCount += 1
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((r) => ({
        ...r,
        amount: Math.round(r.amount * 100) / 100,
        successRate: r.terminalCount ? (r.successCount / r.terminalCount) * 100 : null,
      }))
  }, [baseFiltered])

  /** 图表用：日期从旧到新，柱=消耗积分，线=任务数 */
  const chartData = useMemo(
    () =>
      dayRows
        .slice()
        .reverse()
        .map((d) => ({
          date: d.date.slice(5),
          amount: toCredits(d.amount),
          taskCount: d.taskCount,
        })),
    [dayRows],
  )

  /** 具体消耗明细：点「查看明细」时只留对应日期 */
  const detailRows = useMemo(
    () => (detailDate ? baseFiltered.filter((r) => dateKeyOf(r.createdAt) === detailDate) : baseFiltered),
    [baseFiltered, detailDate],
  )

  const pageCount = Math.max(1, Math.ceil(detailRows.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const rows = detailRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const jumpToDate = (date: string) => {
    setDetailDate(date)
    setPage(1)
    setActiveTab("detail")
    window.setTimeout(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0)
  }

  const changeGlobalFilter = (next: () => void) => {
    next()
    setDetailDate(null)
    setPage(1)
    setExpandedId(null)
  }

  const exportCsv = () => {
    const header = ["任务ID", "日期", "时间", "功能", "模型", "结果", "成片数", "使用账号", "消耗积分", "备注"]
    const lines = detailRows.map((r) =>
      [
        r.id,
        dateKeyOf(r.createdAt),
        timeOf(r.createdAt),
        r.toolName,
        r.model || "",
        statusLabel(r.status),
        r.count,
        account?.id || "",
        r.amount == null ? "" : String(toCredits(r.amount)),
        r.note || "",
      ]
        .map(csvCell)
        .join(","),
    )
    const csv = `\uFEFF${[header.map(csvCell).join(","), ...lines].join("\r\n")}`
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `消耗明细-${dateKeyOf(Date.now())}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-5">
      {/* 顶部：像格调报表一样，总消耗 + 导出 */}
      <div className="rounded-2xl border border-[#E7DCC4] bg-gradient-to-r from-[#FBF7ED] to-card p-4 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-bold tracking-tight text-foreground">
              <span className="text-[#B98A3E]">消耗</span> 记录
            </h1>
            <p className="mt-1 text-[12px] text-muted-foreground">
              按日期汇总每日消耗，下方可查看每条任务的消耗明细
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-[11px] text-muted-foreground">累计总消耗</div>
              <div className="flex items-center justify-end gap-1 text-lg font-bold tabular-nums text-[#8A662E]">
                <Coins className="h-4 w-4 text-[#D79B2E]" />
                {formatCredits(summary.totalAmount)}
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exportCsv}
              className="h-8 rounded-lg border-[#E7DCC4] bg-white text-[12px] text-[#6B5427] hover:bg-[#F8F2E5]"
            >
              <Download className="mr-1 h-3.5 w-3.5" /> 导出记录
            </Button>
          </div>
        </div>
      </div>

      {/* 全局筛选 */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/60 bg-card p-3 shadow-sm">
        <Select
          value={toolKey}
          onValueChange={(v) => changeGlobalFilter(() => setToolKey(v))}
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
          onValueChange={(v) => changeGlobalFilter(() => setRange(v as RangeKey))}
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
        <Select
          value={status}
          onValueChange={(v) => changeGlobalFilter(() => setStatus(v as StatusKey))}
        >
          <SelectTrigger className="h-8 w-[116px] rounded-lg border-border text-[12px]">
            <SelectValue placeholder="全部状态" />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(STATUS_LABELS) as StatusKey[]).map((k) => (
              <SelectItem key={k} value={k}>{STATUS_LABELS[k]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {detailDate && (
          <button
            type="button"
            onClick={() => {
              setDetailDate(null)
              setPage(1)
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#F8F2E5] px-2 text-[11px] text-[#6B5427] ring-1 ring-[#E7DCC4] hover:bg-[#F2E9D5]"
          >
            {detailDate} <X className="h-3 w-3" />
          </button>
        )}
        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
          共 {baseFiltered.length} 条任务 · {dayRows.length} 天
        </span>
      </div>

      {/* 分页签：三块内容分开放，不再堆在一页里 */}
      <div className="flex items-center gap-1 rounded-xl border border-border/60 bg-muted/40 p-1">
        {([
          ["summary", "总体消耗"],
          ["trend", "消耗趋势"],
          ["detail", "消耗明细"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={cn(
              "flex-1 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors",
              activeTab === key
                ? "bg-card text-[#8A662E] shadow-sm ring-1 ring-[#E7DCC4]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 总体消耗：按日期分 */}
      {activeTab === "summary" && (
      <Card className="overflow-hidden rounded-2xl border-border/60 shadow-sm">
        <div className="flex items-center justify-between border-b border-[#E7DCC4] bg-[#FBF8F1] px-3 py-2">
          <div>
            <h2 className="text-[14px] font-semibold text-foreground">总体消耗</h2>
            <p className="text-[11px] text-muted-foreground">按日期汇总每日任务与消耗</p>
          </div>
          <span className="text-[11px] text-muted-foreground">{dayRows.length} 天</span>
        </div>
        <div className="max-h-[340px] overflow-auto">
          <table className="w-full min-w-[780px] border-collapse text-[12px]">
            <thead className="sticky top-0 z-10 bg-[#F7F6F1] text-[11px] text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">日期</th>
                <th className="px-3 py-2 text-right font-medium">消耗积分</th>
                <th className="px-3 py-2 text-right font-medium">任务数</th>
                <th className="px-3 py-2 text-right font-medium">成功</th>
                <th className="px-3 py-2 text-right font-medium">失败 / 取消</th>
                <th className="px-3 py-2 text-right font-medium">成片</th>
                <th className="px-3 py-2 text-right font-medium">成功率</th>
                <th className="px-3 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {dayRows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center text-[12px] text-muted-foreground">
                    筛选范围内还没有消耗记录
                  </td>
                </tr>
              )}
              {dayRows.map((d) => (
                <tr
                  key={d.date}
                  className={cn(
                    "border-t border-border/50 hover:bg-[#FCFAF5]",
                    detailDate === d.date && "bg-[#FBF7ED]",
                  )}
                >
                  <td className="whitespace-nowrap px-3 py-2 font-medium tabular-nums text-foreground/85">
                    {d.date}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-[#8A662E]">
                    <span className="inline-flex items-center justify-end gap-1">
                      <Coins className="h-3.5 w-3.5 text-[#D79B2E]" />
                      {formatCredits(d.amount)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground/80">{d.taskCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-600">{d.successCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-rose-600">
                    {d.failedCount + d.cancelledCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground/80">{d.imageCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground/80">
                    {d.successRate == null
                      ? "—"
                      : `${d.successRate.toFixed(d.successRate >= 10 ? 0 : 1)}%`}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => jumpToDate(d.date)}
                      className="rounded-md border border-[#E7DCC4] bg-white px-2 py-1 text-[11px] text-[#6B5427] hover:bg-[#F8F2E5]"
                    >
                      查看明细
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      )}

      {/* 消耗趋势图 */}
      {activeTab === "trend" && (
      <Card className="rounded-2xl border-border/60 p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-foreground">消耗趋势</h2>
            <p className="text-[11px] text-muted-foreground">柱形为消耗积分，折线为任务数</p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#D79B2E]" /> 消耗积分
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-4 bg-[#8A662E]" /> 任务数
            </span>
          </div>
        </div>
        {chartData.length ? (
          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  yAxisId="amount"
                  tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <YAxis
                  yAxisId="count"
                  orientation="right"
                  allowDecimals={false}
                  tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={false}
                  width={28}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: "1px solid hsl(var(--border))",
                    fontSize: 11,
                  }}
                />
                <Bar
                  yAxisId="amount"
                  dataKey="amount"
                  name="消耗积分"
                  fill="#D79B2E"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                />
                <Line
                  yAxisId="count"
                  type="monotone"
                  dataKey="taskCount"
                  name="任务数"
                  stroke="#8A662E"
                  strokeWidth={2}
                  dot={{ r: 2, fill: "#8A662E" }}
                  activeDot={{ r: 4 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="flex h-[220px] items-center justify-center text-[12px] text-muted-foreground">
            暂无消耗数据
          </div>
        )}
      </Card>
      )}

      {/* 具体消耗明细 */}
      {activeTab === "detail" && (
      <div ref={detailRef} className="scroll-mt-6">
        <Card className="overflow-hidden rounded-2xl border-border/60 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7DCC4] bg-[#FBF8F1] px-3 py-2">
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">消耗明细</h2>
              <p className="text-[11px] text-muted-foreground">
                {detailDate ? `仅显示 ${detailDate} 的任务` : "每条生成任务一条，含成功 / 失败 / 取消"}
              </p>
            </div>
            <span className="text-[11px] tabular-nums text-muted-foreground">共 {detailRows.length} 条</span>
          </div>
          <div className="max-h-[52vh] overflow-auto">
            <table className="w-full min-w-[980px] border-collapse text-[12px]">
              <thead className="sticky top-0 z-10 bg-[#F7F6F1] text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">任务 ID</th>
                  <th className="px-3 py-2 text-left font-medium">素材</th>
                  <th className="px-3 py-2 text-left font-medium">功能</th>
                  <th className="px-3 py-2 text-left font-medium">模型</th>
                  <th className="px-3 py-2 text-left font-medium">结果</th>
                  <th className="px-3 py-2 text-left font-medium">创建时间</th>
                  <th className="px-3 py-2 text-left font-medium">使用账号</th>
                  <th className="px-3 py-2 text-right font-medium">消耗</th>
                  <th className="px-3 py-2 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-10 text-center text-[12px] text-muted-foreground">
                      没有匹配的消耗明细
                    </td>
                  </tr>
                )}
                {rows.map((r) => {
                  const preview = previews.get(r.id)
                  const notOk = r.status !== "succeeded"
                  return (
                    <Fragment key={r.id}>
                      <tr className="border-t border-border/50 hover:bg-muted/30">
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted-foreground">
                          {shortId(r.id)}
                        </td>
                        <td className="px-3 py-2">
                          {preview ? (
                            <img
                              src={preview}
                              alt=""
                              className="h-9 w-9 rounded border border-border/60 object-cover"
                            />
                          ) : (
                            <div className="flex h-9 w-9 items-center justify-center rounded border border-dashed border-border/60 bg-muted/40 text-[10px] text-muted-foreground">
                              —
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-foreground">{r.toolName}</td>
                        <td className="max-w-[140px] truncate px-3 py-2 text-muted-foreground" title={r.model || ""}>
                          {r.model || "—"}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={cn(
                              "inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ring-1",
                              r.status === "succeeded"
                                ? "bg-emerald-50 text-emerald-700 ring-emerald-600/15"
                                : r.status === "failed"
                                  ? "bg-rose-50 text-rose-700 ring-rose-600/15"
                                  : "bg-muted text-muted-foreground ring-border",
                            )}
                          >
                            {statusLabel(r.status)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">
                          {fullTime(r.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">
                          {account?.id || "—"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums text-[#8A662E]">
                          <span className="inline-flex items-center justify-end gap-1">
                            <Coins className="h-3.5 w-3.5 text-[#D79B2E]" />
                            {formatCredits(r.amount)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}
                            className="rounded-md border border-[#E7DCC4] bg-white px-2 py-1 text-[11px] text-[#6B5427] hover:bg-[#F8F2E5]"
                          >
                            {expandedId === r.id ? "收起" : "详情"}
                          </button>
                        </td>
                      </tr>
                      {expandedId === r.id && (
                        <tr className="border-t border-dashed border-border/60 bg-[#FCFAF5]">
                          <td colSpan={9} className="px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                            <div>完整任务 ID：{r.id}</div>
                            <div>
                              成片数：{r.count} · 状态：{statusLabel(r.status)} · 更新：{fullTime(r.updatedAt)}
                            </div>
                            {notOk && r.note && <div className="mt-1 text-rose-700">失败原因：{r.note}</div>}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
            <span>共 {detailRows.length} 条</span>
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
      </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        说明：优先取云端任务返回的真实扣费；取不到时按「实时单价（外部渠道为模型参考价）× 成片张数」估算，本机任务记 0 积分。消耗统一以积分展示（1 元 = 100 积分）。
      </p>
    </div>
  )
}
