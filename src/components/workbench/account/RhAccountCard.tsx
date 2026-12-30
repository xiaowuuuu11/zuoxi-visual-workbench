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
  Trash2,
  Wallet,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  apiTypeLabel,
  applyRhKeysToApiSettings,
  fetchRhKeyList,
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

/**
 * 账号管理顶部的 RunningHub 绑定卡：
 * 绑定自己的 RH Key → 验证并读取真实余额 → 按密钥类型自动填入 API 设置。
 */
export function RhAccountCard() {
  const [store, setStore] = useState<RhAccountStore>(() => loadRhAccountStore())
  const [dialogOpen, setDialogOpen] = useState(false)
  const [input, setInput] = useState("")
  const [region, setRegion] = useState<RhRegion>("cn")
  const [label, setLabel] = useState("")
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [results, setResults] = useState<{ key: string; ok: boolean; message: string }[]>([])
  const [keyCount, setKeyCount] = useState<number | null>(null)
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
      const existing = new Set(cur.keys.map((k) => k.key))
      const verified: RhBoundKey[] = []
      const out: { key: string; ok: boolean; message: string }[] = []
      for (const key of unique) {
        const r = await verifyRhKey(key, region)
        if (r.ok) {
          out.push({ key: maskKey(key), ok: true, message: `${apiTypeLabel(r.apiType)} · RH 币 ${fmtNum(r.status.remainCoins)} · 钱包 ${fmtNum(r.status.remainMoney)} ${r.status.currency}` })
          if (!existing.has(key)) {
            verified.push({
              key,
              label: label.trim() || defaultLabel,
              region,
              apiType: r.apiType,
              verifiedAt: Date.now(),
            })
          } else {
            const old = cur.keys.find((k) => k.key === key)
            if (old) { old.apiType = r.apiType; old.verifiedAt = Date.now() }
          }
          if (r.status.remainCoins != null) {
            cur.lastStatus = { ...r.status, key, checkedAt: Date.now() }
          }
        } else {
          out.push({ key: maskKey(key), ok: false, message: r.error })
        }
      }
      setResults(out)
      const keys = [...cur.keys, ...verified]
      if (keys.length) {
        // 优先选用企业级-共享 Key 作为当前余额展示主体
        const preferred = keys.find((k) => k.apiType === "SHARED" && k.region === region)
          || verified[0]
          || cur.keys.find((k) => k.key === cur.activeKey)
          || keys[0]
        commit({ ...cur, keys, activeKey: preferred.key })
      }
      if (clearInput && verified.length) { setInput(""); setLabel("") }
      const list = await fetchRhKeyList(unique[0], region)
      setKeyCount(list.length || null)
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
      setResults([{ key: "", ok: false, message: "请粘贴至少一把完整的 RunningHub API Key（32 位）" }])
      return
    }
    await verifyAndBind(unique, "我的 RH Key", true)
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

  const handleRemove = (key: string) => {
    const cur = loadRhAccountStore()
    const keys = cur.keys.filter((k) => k.key !== key)
    const next: RhAccountStore = {
      ...cur,
      keys,
      activeKey: cur.activeKey === key ? (keys[0]?.key || "") : cur.activeKey,
      lastStatus: cur.lastStatus?.key === key ? null : cur.lastStatus,
    }
    commit(next, keys.length > 0)
  }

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
                <span className="rounded-full border border-[#E8D9BC] bg-[#FBF6EC] px-2 py-[1px] text-[10px] font-medium text-[#8A6B33]">
                  国内站
                </span>
                {activeKey && (
                  <span className="rounded-full bg-[#F8F2E5] px-2 py-[1px] text-[10px] font-medium text-[#8A6B33]">
                    {apiTypeLabel(activeKey.apiType)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                {activeKey
                  ? `已绑定 ${maskKey(activeKey.key)}${status ? ` · 余额更新于 ${fmtTime(status.checkedAt)}` : ""}`
                  : "绑定自己的 RH 账号，自动识别可用密钥并实时查看余额"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeKey && (
              <button
                type="button"
                onClick={() => void refreshStatus(activeKey)}
                disabled={refreshing}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E3E7EE] bg-white px-2.5 text-[12px] text-foreground/80 transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33] disabled:opacity-50"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} /> 刷新余额
              </button>
            )}
            <button
              type="button"
              onClick={() => { setResults([]); setNotice(null); setDialogOpen(true) }}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-[#B98A3E] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#A6792F]"
            >
              <Settings2 className="h-3.5 w-3.5" /> {activeKey ? "管理绑定" : "绑定 RH 账号"}
            </button>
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
                <div className="text-[10.5px] text-muted-foreground">运行中任务</div>
                <div className="mt-1 text-[17px] font-semibold tabular-nums text-foreground">
                  {fmtNum(status?.currentTaskCounts)}
                  {status?.queue?.concurrentLimit != null && (
                    <span className="ml-1 text-[11px] font-normal text-muted-foreground">/ 并发 {status.queue.concurrentLimit}</span>
                  )}
                </div>
              </div>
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
            <span>粘贴你在 RunningHub 创建的 API Key，工作台会自动识别 Key 类型、填入 API 设置，并显示 RH 币 / 钱包 / 积分余额。</span>
            {notice && <span className="text-destructive">{notice}</span>}
          </div>
        )}
      </section>

      <WorkbenchDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title="绑定 RunningHub 账号"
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
            <button type="button" onClick={() => setDialogOpen(false)} className={WB_BTN_SECONDARY}>关闭</button>
            <button type="button" onClick={() => void handleBind()} disabled={busy} className={WB_BTN_PRIMARY}>
              {busy ? <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" /> : null}
              验证并绑定
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            RunningHub 暂未提供第三方扫码授权，请粘贴自己在 RH 控制台创建的 API Key（支持一次粘贴多把、换行分隔）。
            密钥仅保存在本机浏览器，用于校验账号与自动填入 API 设置。
          </p>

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
              href={region === "cn" ? RH_KEYS_URL : "https://www.runninghub.ai/"}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-[#8A6B33] hover:underline"
            >
              去创建 API Key <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">API Key（每行一把）</span>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              rows={3}
              spellCheck={false}
              placeholder="粘贴 32 位 RunningHub API Key，多个 Key 用换行分隔"
              className="w-full resize-none rounded-lg border border-[#E5E4DC] bg-white px-3 py-2 font-mono text-[12px] text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground/60 focus:border-[#C79A4B] dark:border-border dark:bg-muted"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">备注名（可选）</span>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value.slice(0, 20))}
              placeholder="例如：我的主账号 / 团队共享 Key"
              className="h-9 w-full rounded-lg border border-[#E5E4DC] bg-white px-2.5 text-[12px] text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-[#C79A4B] dark:border-border dark:bg-muted"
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
              {keyCount != null && (
                <p className="pt-1 text-[10.5px] text-muted-foreground">
                  控制台当前可见 {keyCount} 把 Key（官方列表仅返回脱敏值，完整 Key 需在此粘贴后才能填入 API 设置）。
                </p>
              )}
            </div>
          )}

          {store.keys.length > 0 && (
            <div className="border-t border-[#F0EFE9] pt-3">
              <div className="mb-2 text-[11px] font-medium text-foreground">已绑定的 Key（{store.keys.length}）</div>
              <div className="space-y-1.5">
                {store.keys.map((k) => (
                  <div key={k.key} className="flex items-center gap-2 rounded-lg border border-[#F0EFE9] bg-white px-2.5 py-2 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => { const next = { ...loadRhAccountStore(), activeKey: k.key }; commit(next, false); void refreshStatus(k) }}
                      className={cn(
                        "h-5 w-5 shrink-0 rounded-full border flex items-center justify-center",
                        k.key === activeKey?.key ? "border-[#B98A3E] bg-[#F3E5C4]" : "border-[#D8D6CE]",
                      )}
                      title="设为当前余额展示的 Key"
                    >
                      {k.key === activeKey?.key && <span className="h-2 w-2 rounded-full bg-[#B98A3E]" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-foreground">{maskKey(k.key)}</span>
                        <span className="rounded bg-[#F8F2E5] px-1.5 py-[1px] text-[10px] text-[#8A6B33]">{apiTypeLabel(k.apiType)}</span>
                        <span className="rounded bg-[#F3F4F6] px-1.5 py-[1px] text-[10px] text-muted-foreground">{k.region === "cn" ? "国内站" : "国际站"}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">{k.label || "RH Key"} · 验证于 {fmtTime(k.verifiedAt)}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshStatus(k)}
                      title="刷新这把 Key 的余额"
                      className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(k.key)}
                      title="解绑"
                      className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </WorkbenchDialog>
    </>
  )
}
