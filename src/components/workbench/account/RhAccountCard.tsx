import { useCallback, useEffect, useState } from "react"
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings2,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  apiTypeLabel,
  applyRhKeysToApiSettings,
  loadRhAccountStore,
  maskKey,
  saveRhAccountStore,
  verifyRhKey,
  type RhAccountStore,
  type RhBoundKey,
} from "@/lib/rhAccount"
import { loadRhConfig, type RhRegion } from "@/lib/rhStore"
import { WB_BTN_PRIMARY, WB_BTN_SECONDARY, WorkbenchDialog } from "@/components/workbench/common/WorkbenchDialog"

const RH_KEYS_URL = "https://www.runninghub.cn/call-api/bill-task?tab=keys"
const RH_SHARED_KEYS_URL = "https://www.runninghub.cn/call-api/bill-task?tab=keys&type=shared"

function fmtTime(ts?: number | null) {
  if (!ts) return "—"
  const d = new Date(ts)
  const two = (n: number) => String(n).padStart(2, "0")
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

function fmtNum(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—"
  return Number(n).toLocaleString("zh-CN", { maximumFractionDigits: 2 })
}

/** 账号级展示名：优先备注名，否则用脱敏 Key */
function accountName(k: RhBoundKey | null) {
  if (!k) return ""
  return k.label ? `${k.label}（${maskKey(k.key)}）` : maskKey(k.key)
}

/**
 * 账号管理顶部的 RunningHub 账号卡（对齐视频工作台「即梦账号」的绑定体验）：
 * 绑定凭证就是部署时填的那把 RH API Key → 校验并读取真实账号与余额
 * → 按 Key 类型自动填入 API 设置。支持团队多人绑定同一个 RH 账号（并发 100 共享）。
 */
export function RhAccountCard() {
  const [store, setStore] = useState<RhAccountStore>(() => loadRhAccountStore())
  const [dialogOpen, setDialogOpen] = useState(false)
  const [input, setInput] = useState("")
  const [region, setRegion] = useState<RhRegion>("cn")
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [results, setResults] = useState<{ key: string; ok: boolean; message: string }[]>([])
  const [notice, setNotice] = useState<string | null>(null)

  const activeKey = store.keys.find((k) => k.key === store.activeKey) || store.keys[0] || null
  const status = store.lastStatus?.key === activeKey?.key ? store.lastStatus : null

  const commit = useCallback((next: RhAccountStore, autoApply = true) => {
    saveRhAccountStore(next)
    setStore(next)
    if (autoApply && next.autoFill && next.keys.length) applyRhKeysToApiSettings(next.keys)
  }, [])

  const refreshStatus = useCallback(async (key: RhBoundKey, silent = false) => {
    if (!silent) setRefreshing(true)
    try {
      const r = await verifyRhKey(key.key, key.region)
      if (!r.ok) {
        if (!silent) setNotice(r.error)
        return
      }
      const next: RhAccountStore = {
        ...loadRhAccountStore(),
        lastStatus: { ...r.status, key: r.key, checkedAt: Date.now() },
      }
      saveRhAccountStore(next)
      setStore(next)
      if (!silent) setNotice("已重新授权并刷新账号余额")
    } finally {
      if (!silent) setRefreshing(false)
    }
  }, [])

  // 进入账号管理时刷新余额；并按需同步到 API 设置
  useEffect(() => {
    const cur = loadRhAccountStore()
    const key = cur.keys.find((k) => k.key === cur.activeKey) || cur.keys[0]
    if (!key) return
    if (cur.autoFill) applyRhKeysToApiSettings(cur.keys)
    const age = cur.lastStatus?.key === key.key ? Date.now() - cur.lastStatus.checkedAt : Infinity
    if (age > 60 * 1000) void refreshStatus(key, true)
  }, [refreshStatus])

  // 其他页面修改了绑定信息时同步
  useEffect(() => {
    const onUpdated = () => setStore(loadRhAccountStore())
    window.addEventListener("zuoxi-rh-account-updated", onUpdated)
    window.addEventListener("storage", onUpdated)
    return () => {
      window.removeEventListener("zuoxi-rh-account-updated", onUpdated)
      window.removeEventListener("storage", onUpdated)
    }
  }, [])

  /** 验证并绑定：以账号为单位，成功后替换当前绑定（同样支持多把 Key 一起验证） */
  const verifyAndBind = async (unique: string[], defaultLabel: string, clearInput: boolean) => {
    if (!unique.length) {
      setResults([{ key: "", ok: false, message: "没有找到可绑定的 RunningHub API Key" }])
      return
    }
    setBusy(true)
    setResults([])
    setNotice(null)
    try {
      const cur = loadRhAccountStore()
      const verified: RhBoundKey[] = []
      const out: { key: string; ok: boolean; message: string }[] = []
      let lastStatus: RhAccountStore["lastStatus"] = cur.lastStatus
      for (const key of unique) {
        const r = await verifyRhKey(key, region)
        if (r.ok) {
          out.push({
            key: maskKey(key),
            ok: true,
            message: `${apiTypeLabel(r.apiType)} · RH 币 ${fmtNum(r.status.remainCoins)} · 钱包 ${fmtNum(r.status.remainMoney)} ${r.status.currency}`,
          })
          verified.push({
            key,
            label: defaultLabel,
            region,
            apiType: r.apiType,
            verifiedAt: Date.now(),
          })
          lastStatus = { ...r.status, key, checkedAt: Date.now() }
        } else {
          out.push({ key: maskKey(key), ok: false, message: r.error })
        }
      }
      setResults(out)
      if (verified.length) {
        const existing = cur.keys.filter((k) => k.region !== region)
        const keys = [...existing, ...verified]
        // 优先选用企业级-共享 Key 作为当前账号主体
        const preferred = verified.find((k) => k.apiType === "SHARED") || verified[0]
        commit({ ...cur, keys, activeKey: preferred.key, lastStatus })
        if (clearInput) { setInput("") }
        setNotice(`已绑定 RunningHub 账号：${maskKey(preferred.key)}`)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleBind = async () => {
    const lines = input
      .split(/[\r\n,;，；\s]+/)
      .map((s) => s.trim().replace(/^Bearer\s+/i, ""))
      .filter((s) => s.length >= 16)
    const unique = Array.from(new Set(lines))
    if (!unique.length) {
      setResults([{ key: "", ok: false, message: "请粘贴一把完整的 RunningHub API Key（32 位）" }])
      return
    }
    await verifyAndBind(unique, "我的 RH 账号", true)
  }

  const handleImportFromSettings = async () => {
    const cfg = loadRhConfig()
    const candidates = [cfg.cnSharedApiKey, cfg.cnWalletKey, cfg.cnApiKey, cfg.intlWalletKey, cfg.intlApiKey]
      .map((k) => String(k || "").trim().replace(/^Bearer\s+/i, ""))
      .filter((k) => k.length >= 16)
    const unique = Array.from(new Set(candidates))
    if (!unique.length) {
      setResults([{ key: "", ok: false, message: "「API 设置」里还没有已填写的 RunningHub 密钥" }])
      return
    }
    await verifyAndBind(unique, "从 API 设置导入", false)
  }

  const handleUnbind = () => {
    commit({ ...loadRhAccountStore(), keys: [], activeKey: "", lastStatus: null }, false)
    setNotice("已解绑 RunningHub 账号")
  }

  const concurrency = status?.queue?.concurrentLimit || 0
  const running = Math.max(status?.queue?.runningCount || 0, status?.currentTaskCounts || 0)
  const nearLimit = concurrency > 0 && running >= concurrency * 0.8

  return (
    <>
      <section className="rounded-2xl border border-[#E8D9BC] bg-gradient-to-br from-[#FCF8EF] to-white px-5 py-4 shadow-[var(--elev-flat)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F3E5C4] text-[#A8772C] ring-1 ring-[#E8D9BC]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold text-foreground">RunningHub 账号</h2>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-[1px] text-[10px] font-medium",
                    activeKey
                      ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border border-[#E5E4DC] bg-[#F6F5F2] text-muted-foreground",
                  )}
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full", activeKey ? "bg-emerald-500" : "bg-[#C4C9D2]")} />
                  {activeKey ? "已授权" : "未授权"}
                </span>
                <span className="rounded-full border border-[#E8D9BC] bg-[#FBF6EC] px-2 py-[1px] text-[10px] font-medium text-[#8A6B33]">
                  {activeKey?.region === "intl" ? "国际站" : "国内站"}
                </span>
                {activeKey && (
                  <span className="rounded-full bg-[#F8F2E5] px-2 py-[1px] text-[10px] font-medium text-[#8A6B33]">
                    {apiTypeLabel(activeKey.apiType)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                {activeKey
                  ? `${accountName(activeKey)}${status ? ` · 余额更新于 ${fmtTime(status.checkedAt)}` : ""}`
                  : "部署只需填一把 RH API Key 即可绑定账号、自动同步 API 设置并查看余额"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeKey && (
              <>
                <button
                  type="button"
                  onClick={() => void refreshStatus(activeKey)}
                  disabled={refreshing}
                  className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E3E7EE] bg-white px-2.5 text-[12px] text-foreground/80 transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33] disabled:opacity-50"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} /> 刷新余额
                </button>
                <button
                  type="button"
                  onClick={() => { setResults([]); setNotice(null); setDialogOpen(true) }}
                  className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E3E7EE] bg-white px-2.5 text-[12px] text-foreground/80 transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33]"
                >
                  <Settings2 className="h-3.5 w-3.5" /> 切换账号
                </button>
              </>
            )}
            {activeKey ? (
              <button
                type="button"
                onClick={() => void refreshStatus(activeKey, false)}
                disabled={refreshing}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-[#B98A3E] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#A6792F] disabled:opacity-50"
              >
                {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                重新授权当前账号
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { setResults([]); setNotice(null); setDialogOpen(true) }}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-[#B98A3E] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#A6792F]"
              >
                <KeyRound className="h-3.5 w-3.5" /> 绑定 RH 账号
              </button>
            )}
          </div>
        </div>

        {activeKey ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-[#EFE6D4] bg-white/90 px-3.5 py-2.5">
                <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                  <Coins className="h-3 w-3 text-[#B98A3E]" /> RH 币余额
                </div>
                <div className="mt-1 text-[17px] font-semibold tabular-nums text-foreground">{fmtNum(status?.remainCoins)}</div>
              </div>
              <div className="rounded-xl border border-[#EFE6D4] bg-white/90 px-3.5 py-2.5">
                <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                  <Wallet className="h-3 w-3 text-[#B98A3E]" /> 钱包余额
                </div>
                <div className="mt-1 text-[17px] font-semibold tabular-nums text-foreground">
                  {status ? `${fmtNum(status.remainMoney)}` : "—"}
                  {status && <span className="ml-1 text-[11px] font-normal text-muted-foreground">{status.currency || "CNY"}</span>}
                </div>
              </div>
              <div className="rounded-xl border border-[#EFE6D4] bg-white/90 px-3.5 py-2.5">
                <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                  <Sparkles className="h-3 w-3 text-[#B98A3E]" /> 积分余额
                </div>
                <div className="mt-1 text-[17px] font-semibold tabular-nums text-foreground">{fmtNum(status?.remainPoint)}</div>
              </div>
              <div className="rounded-xl border border-[#EFE6D4] bg-white/90 px-3.5 py-2.5">
                <div className="text-[10.5px] text-muted-foreground">运行中任务（账号共享）</div>
                <div className="mt-1 text-[17px] font-semibold tabular-nums text-foreground">
                  {fmtNum(status?.currentTaskCounts)}
                  {concurrency > 0 && (
                    <span className="ml-1 text-[11px] font-normal text-muted-foreground">/ 并发 {concurrency}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-[#EFE6D4] bg-[#FCF9F2] px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
              <Users className="h-3.5 w-3.5 shrink-0 text-[#B98A3E]" />
              <span>
                支持团队多人绑定同一个 RH 账号：各台电脑填同一把「企业级-共享」Key 即可，余额与并发按账号共享
                （{concurrency > 0 ? `当前并发上限 ${concurrency}` : "企业级-共享并发 100"}），一般不会因并发不足而受影响。
              </span>
              {nearLimit && <span className="ml-auto font-medium text-[#B45309]">并发接近上限，新任务可能排队</span>}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={store.autoFill}
                  onChange={(e) => commit({ ...loadRhAccountStore(), autoFill: e.target.checked }, e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#B98A3E]"
                />
                自动识别最优 Key 并填入「API 设置」
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => { applyRhKeysToApiSettings(loadRhAccountStore().keys); setNotice("已按密钥类型同步到 API 设置") }}
                  className="font-medium text-[#8A6B33] hover:underline"
                >
                  立即同步 API 设置
                </button>
                <button type="button" onClick={handleUnbind} className="text-muted-foreground hover:text-destructive hover:underline">
                  解绑账号
                </button>
                <a href={RH_KEYS_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-[#8A6B33] hover:underline">
                  RH 控制台 <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
            {notice && <p className="mt-2 text-[11px] text-[#8A6B33]">{notice}</p>}
          </>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[#E3D3B3] bg-[#FCF9F2] px-3.5 py-2.5 text-[11.5px] text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#B98A3E]" />
            <span>粘贴一把 RunningHub API Key 即可绑定账号，工作台会自动识别 Key 类型、填入 API 设置，并显示 RH 币 / 钱包 / 积分余额。</span>
            {notice && <span className="text-destructive">{notice}</span>}
          </div>
        )}
      </section>

      <WorkbenchDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={activeKey ? "切换 RunningHub 账号" : "绑定 RunningHub 账号"}
        icon={<KeyRound className="h-4 w-4" />}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => void handleImportFromSettings()}
              disabled={busy}
              className="mr-auto h-8 rounded-lg border border-[#E3E7EE] bg-white px-3 text-[12px] text-[#8A6B33] transition-colors hover:border-[#C79A4B] disabled:opacity-50"
            >
              从「API 设置」导入已填密钥
            </button>
            <button type="button" onClick={() => setDialogOpen(false)} className={WB_BTN_SECONDARY}>取消</button>
            <button type="button" onClick={() => void handleBind()} disabled={busy} className={WB_BTN_PRIMARY}>
              {busy ? <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" /> : null}
              验证并绑定
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="rounded-lg border border-[#EFE6D4] bg-[#FCF9F2] px-3 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
            <p className="font-medium text-foreground">部署只需填一把 RunningHub API Key</p>
            <p className="mt-1">
              1. 打开 RH 控制台创建并复制「企业级-共享」API Key；
              2. 粘贴到下方并点击「验证并绑定」；
              3. 工作台会自动识别 Key 类型、同步到「API 设置」，并显示账号的 RH 币 / 钱包 / 积分余额。
            </p>
            <p className="mt-1">
              团队多人可绑定同一个 RH 账号，各台电脑填同一把共享 Key 即可，并发上限 100、余额按账号共享。
            </p>
          </div>

          {activeKey && (
            <p className="text-[11.5px] text-muted-foreground">
              当前已绑定：<span className="font-mono text-foreground">{maskKey(activeKey.key)}</span>（{apiTypeLabel(activeKey.apiType)}），绑定新 Key 后将替换当前账号。
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-muted-foreground">站点</span>
            {(["cn", "intl"] as RhRegion[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRegion(r)}
                className={cn(
                  "h-7 rounded-lg border px-2.5 text-[11px] transition-colors",
                  region === r
                    ? "border-[#C79A4B] bg-[#FBF6EC] font-medium text-[#8A6B33]"
                    : "border-[#E5E4DC] bg-white text-muted-foreground hover:text-foreground",
                )}
              >
                {r === "cn" ? "国内站 runninghub.cn" : "国际站 runninghub.ai"}
              </button>
            ))}
            <a
              href={region === "cn" ? RH_SHARED_KEYS_URL : "https://www.runninghub.ai/"}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-[#8A6B33] hover:underline"
            >
              去创建 API Key <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">RunningHub API Key</span>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              rows={3}
              spellCheck={false}
              placeholder="粘贴 32 位 RunningHub「企业级-共享」API Key"
              className="w-full resize-none rounded-lg border border-[#E5E4DC] bg-white px-3 py-2 font-mono text-[12px] text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground/60 focus:border-[#C79A4B] dark:border-border dark:bg-muted"
            />
          </label>

          {results.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-[#EFE6D4] bg-[#FCF9F2] px-3 py-2">
              {results.map((r, i) => (
                <div key={i} className="flex items-start gap-1.5 text-[11px] leading-relaxed">
                  {r.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <span className="mt-0.5 text-destructive">✕</span>}
                  <span className={r.ok ? "text-foreground/80" : "text-destructive"}>
                    {r.key ? `${r.key}：` : ""}{r.message}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </WorkbenchDialog>
    </>
  )
}
