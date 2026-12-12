import { useEffect, useState } from "react"
import {
  Workflow as WorkflowIcon,
  Loader2,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Globe,
  Save,
  Eye,
  EyeOff,
  Wallet,
  Coins,
  Copy,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { getPocketBaseUrl } from "@/lib/pb"
import {
  loadRhConfig, saveRhConfig,
  getActiveKey, getActiveBaseUrl,
  type RhConfig, type RhRegion,
} from "@/lib/rhStore"

interface KeyInputProps {
  id: string; value: string; onChange: (v: string) => void; placeholder: string;
  show: boolean; onToggleShow: (v: boolean) => void;
}
function maskKey(value: string): string {
  const key = value.trim()
  if (!key) return "尚未保存"
  if (key.length <= 10) return `${key.slice(0, 3)}***${key.slice(-2)}`
  return `${key.slice(0, 6)}...${key.slice(-4)}`
}
function KeyInput({ id, value, onChange, placeholder, show, onToggleShow }: KeyInputProps) {
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  const commit = (next: string) => {
    const cleaned = next.replace(/[\r\n]/g, "").trim()
    setDraft(cleaned)
    onChange(cleaned)
  }

  const copyKey = async () => {
    if (!draft.trim()) {
      toast.error("当前没有可复制的密钥")
      return
    }
    try {
      await navigator.clipboard.writeText(draft)
      toast.success("密钥已复制")
    } catch {
      const textarea = document.createElement("textarea")
      textarea.value = draft
      textarea.style.position = "fixed"
      textarea.style.opacity = "0"
      document.body.appendChild(textarea)
      textarea.select()
      const copied = document.execCommand("copy")
      textarea.remove()
      if (copied) toast.success("密钥已复制")
      else toast.error("复制失败，请手动选择密钥复制")
    }
  }

  return (
    <div className="relative">
      <Input id={id} type={show ? "text" : "password"} value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(draft)}
        onPaste={(e) => {
          e.preventDefault()
          commit(e.clipboardData.getData("text"))
        }}
        placeholder={placeholder}
        className="pr-16 font-mono text-sm" />
      <button type="button" onClick={copyKey} disabled={!draft.trim()}
        className="absolute right-8 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        title="复制密钥" aria-label="复制密钥">
        <Copy className="h-4 w-4" />
      </button>
      <button type="button"
        onMouseDown={() => onToggleShow(true)} onMouseUp={() => onToggleShow(false)}
        onMouseLeave={() => onToggleShow(false)}
        onTouchStart={() => onToggleShow(true)} onTouchEnd={() => onToggleShow(false)}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
        title="按住显示 Key">
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  )
}

export function RunningHubPage({ embedded = false }: { embedded?: boolean } = {}) {
  const [config, setConfig] = useState<RhConfig>(() => loadRhConfig())
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<null | { ok: boolean; msg: string }>(null)
  const [savedHint, setSavedHint] = useState<string>("")
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({})

  // 启动时再读一次，吃到 prefer-intl 纠正结果并回写
  useEffect(() => {
    const latest = loadRhConfig()
    setConfig(latest)
    saveRhConfig(latest)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const t = setTimeout(() => { saveRhConfig(config); setSavedHint("已自动保存") }, 500)
    return () => clearTimeout(t)
  }, [config])

  const manualSave = () => {
    saveRhConfig(config)
    setSavedHint(`已保存 · RH 币 ${maskKey(config.cnApiKey)} · 钱包 ${maskKey(config.cnWalletKey)}`)
    setTimeout(() => setSavedHint(""), 2000)
  }
  const patch = (p: Partial<RhConfig>) => setConfig((c) => ({ ...c, ...p }))
  const setRegion = (region: RhRegion) => {
    setConfig((c) => {
      const next = { ...c, region, regionUserLocked: true }
      // 立刻落盘，避免 500ms 防抖前就去点生成仍读到旧 region
      saveRhConfig(next)
      return next
    })
    setSavedHint("站点已切换并保存")
    setTimeout(() => setSavedHint(""), 2000)
  }
  const toggleShow = (k: string, v: boolean) => setShowKeys((s) => ({ ...s, [k]: v }))

  const testConnection = async () => {
    const active = getActiveKey(config)
    if (!active.trim()) { toast.error("请先填写国内站 RH 币 API Key"); return }
    setTesting(true); setTestResult(null)
    try {
      const resp = await fetch(`${getPocketBaseUrl()}/api/rh-cn-workflow/test`, {
        method: "POST",
        headers: { "X-Rh-Api-Key": active.trim() },
      })
      const data = await resp.json().catch(() => ({})) as { message?: string }
      if (!resp.ok) throw new Error(data.message || `连接失败 HTTP ${resp.status}`)
      setTestResult({ ok: true, msg: "连接正常，当前使用国内站 RH 币 Key" })
      toast.success("连接成功")
    } catch (e: any) {
      setTestResult({ ok: false, msg: e?.message || "连接失败" })
      toast.error("连接失败")
    } finally { setTesting(false) }
  }

  const region = config.region === "intl" ? "intl" : "cn"
  const canTest = Boolean(getActiveKey(config))

  return (
    <div className={cn("space-y-5", embedded && "space-y-4")}>
      {!embedded && (
        <div className="flex items-center gap-2">
          <WorkflowIcon className="h-5 w-5 text-primary" />
          <h1 className="text-2xl font-bold text-foreground">
            <span className="text-primary">RunningHub</span> 平台
          </h1>
        </div>
      )}

      {embedded && (
        <div className="mb-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <WorkflowIcon className="h-5 w-5 text-primary" />
            RunningHub
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            系统内置平台，固定置顶且不可删除；密钥与工作流仅保存在本机浏览器
          </p>
        </div>
      )}

      <div className={cn(
        "rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md",
        embedded && "border-border/50 bg-muted/10 p-4 shadow-none",
      )}>
        <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-foreground">
          <Globe className="h-4 w-4 text-primary" /> 平台配置
        </h2>
        <p className="mb-3 text-xs text-muted-foreground">
          当前项目工作流都在 <span className="font-medium text-foreground">国内站 runninghub.cn</span>。
          只需配置国内站两把 Key：
          <span className="font-medium text-foreground"> RH 币 Key</span> 用于提交任务鉴权；
          <span className="font-medium text-foreground"> 钱包 Key</span> 注入换脸 / 换装 / 通用高清等工作流节点扣余额。
          国际站模型可单独使用 AI 站密钥，和国内站配置互不影响。
        </p>

        {typeof window !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) && (
          <div className="mb-3 rounded-lg border border-amber-300/50 bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-200">
            本地运行时无法可靠接收 RunningHub 的网页登录回调（127.0.0.1 不在官方 SSO 回调域内）。请在下方填写你自己的 RH 币 Key 和钱包 Key；保存后即可直接按你的 RunningHub 账户扣费调用工作流。
          </div>
        )}

        <div className="mb-3 flex flex-wrap items-end gap-2">
          <Button type="button" onClick={manualSave}
            className="gap-1.5 bg-muted text-foreground hover:bg-muted/80">
            <Save className="h-4 w-4" /> 保存配置
          </Button>
          <Button type="button" onClick={() => { manualSave(); testConnection() }}
            disabled={testing || !canTest}
            className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90">
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            {testing ? "测试中…" : "测试连接"}
          </Button>
          {savedHint && <span className="text-xs text-primary">{savedHint}</span>}
        </div>

        <p className="mb-3 text-xs text-muted-foreground">
          请求地址：<span className="font-mono">{getActiveBaseUrl(config)}</span>
          {region !== "cn" && (
            <button type="button" className="ml-2 text-primary underline" onClick={() => setRegion("intl")}>
              切回国内站
            </button>
          )}
        </p>

        {/* 国内站主配置 */}
        <div className="rounded-xl border border-primary/40 bg-primary/5 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">国内站密钥 · runninghub.cn</h3>
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">当前使用</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-xs">
                <Coins className="h-3.5 w-3.5 text-primary" /> RH 币 API Key
              </Label>
              <KeyInput
                id="cn-coin"
                value={config.cnApiKey}
                onChange={(v) => patch({ cnApiKey: v, region: "cn" })}
                placeholder="国内站 RH 币 Key"
                show={!!showKeys["cn-coin"]}
                onToggleShow={(v) => toggleShow("cn-coin", v)}
              />
              <p className="text-xs text-muted-foreground">提交 / 上传 / 轮询鉴权</p>
              <p className="font-mono text-[11px] text-primary/80">已保存：{maskKey(config.cnApiKey)}</p>
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-xs">
                <Wallet className="h-3.5 w-3.5 text-primary" /> 钱包 API Key
              </Label>
              <KeyInput
                id="cn-wallet"
                value={config.cnWalletKey}
                onChange={(v) => patch({ cnWalletKey: v, region: "cn" })}
                placeholder="国内站钱包 Key"
                show={!!showKeys["cn-wallet"]}
                onToggleShow={(v) => toggleShow("cn-wallet", v)}
              />
              <p className="text-xs text-muted-foreground">换脸 / 换装 / 通用高清节点注入，扣余额</p>
              <p className="font-mono text-[11px] text-primary/80">已保存：{maskKey(config.cnWalletKey)}</p>
            </div>
          </div>
          <div className="mt-3 rounded-lg border border-primary/30 bg-card/60 p-3 space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs">
              <KeyRound className="h-3.5 w-3.5 text-primary" /> 企业级-共享 API Key（模型 API / 三创作板块专用）
            </Label>
            <KeyInput
              id="cn-shared"
              value={config.cnSharedApiKey || ""}
              onChange={(v) => patch({ cnSharedApiKey: v, region: "cn" })}
              placeholder="国内站企业级-共享 API Key（32 位）"
              show={!!showKeys["cn-shared"]}
              onToggleShow={(v) => toggleShow("cn-shared", v)}
            />
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              自由换衣 / 换脸换背景 / 自由创作调用的标准模型 API 只认这把 Key，
              <span className="font-medium text-foreground">消费级-会员（RH 币）Key 不支持模型 API</span>。
              创建与查看余额：
              <a
                href="https://www.runninghub.cn/call-api/bill-task?tab=keys&type=shared"
                target="_blank"
                rel="noreferrer"
                className="ml-1 text-primary underline"
              >
                API Key 页面（企业级-共享）
              </a>
              。留空时自动使用本地 .env.local 的 RH_API_KEY（本地开发已预置）。
            </p>
            <p className="font-mono text-[11px] text-primary/80">已保存：{maskKey(config.cnSharedApiKey || "")}</p>
          </div>
          <div className="mt-3 space-y-1.5">
            <Label className="text-xs">国内站请求地址</Label>
            <Input
              value={config.cnBaseUrl}
              onChange={(e) => patch({ cnBaseUrl: e.target.value, region: "cn" })}
              placeholder="https://www.runninghub.cn"
              className="font-mono text-sm"
            />
          </div>
          <div className="mt-3 space-y-1.5">
            <Label className="text-xs">贞贞的平价工坊 Key</Label>
            <KeyInput id="zhenzhen-workshop" value={config.zhenzhenWorkshopKey || ""} onChange={(v) => patch({ zhenzhenWorkshopKey: v })} placeholder="提示词生成工作流 Key" show={!!showKeys["zhenzhen-workshop"]} onToggleShow={(v) => toggleShow("zhenzhen-workshop", v)} />
            <p className="text-xs text-muted-foreground">仅用于提示词生成工作流，不参与任务鉴权</p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-border/60 bg-muted/20 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">国际站密钥 · runninghub.ai</h3>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">按模型使用</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-xs"><Coins className="h-3.5 w-3.5 text-primary" /> RH 币 API Key</Label>
              <KeyInput id="intl-coin" value={config.intlApiKey} onChange={(v) => patch({ intlApiKey: v })} placeholder="国际站 RH 币 Key" show={!!showKeys["intl-coin"]} onToggleShow={(v) => toggleShow("intl-coin", v)} />
              <p className="text-xs text-muted-foreground">国际站工作流提交 / 轮询鉴权</p>
              <p className="font-mono text-[11px] text-primary/80">已保存：{maskKey(config.intlApiKey)}</p>
            </div>
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-xs"><Wallet className="h-3.5 w-3.5 text-primary" /> 钱包 API Key</Label>
              <KeyInput id="intl-wallet" value={config.intlWalletKey} onChange={(v) => patch({ intlWalletKey: v })} placeholder="国际站钱包 Key" show={!!showKeys["intl-wallet"]} onToggleShow={(v) => toggleShow("intl-wallet", v)} />
              <p className="text-xs text-muted-foreground">国际站 LLM 模型及钱包计费节点</p>
              <p className="text-xs text-muted-foreground">全能图片V3（Nano Banana 3）也读这一把 —— 该模型只在全球站开放，CN 节点提交会报 40310</p>
              <p className="font-mono text-[11px] text-primary/80">已保存：{maskKey(config.intlWalletKey)}</p>
            </div>
          </div>
          <div className="mt-3 space-y-1.5">
            <Label className="text-xs">国际站请求地址</Label>
            <Input value={config.intlBaseUrl} onChange={(e) => patch({ intlBaseUrl: e.target.value })} placeholder="https://www.runninghub.ai" className="font-mono text-sm" />
          </div>
        </div>

        {testResult && (
          <div className={cn("mt-3 flex items-start gap-2 rounded-lg border p-3 text-sm",
            testResult.ok ? "border-primary/30 bg-primary/10 text-foreground" : "border-destructive/40 bg-destructive/10 text-destructive")}>
            {testResult.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{testResult.msg}</span>
          </div>
        )}
      </div>

    </div>
  )
}
