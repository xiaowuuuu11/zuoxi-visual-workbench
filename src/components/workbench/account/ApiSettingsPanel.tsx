import { useEffect, useState } from "react"
import {
  Boxes,
  Check,
  Coins,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Save,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react"
import { loadRhConfig, saveRhConfig } from "@/lib/rhStore"
import { RH_CONFIG_UPDATED } from "@/lib/rhAccount"
import { cn } from "@/lib/utils"

const RH_KEYS_URL = "https://www.runninghub.cn/call-api/bill-task?tab=keys"
const RH_SHARED_KEYS_URL = "https://www.runninghub.cn/call-api/bill-task?tab=keys&type=shared"

type KeyField = "cnApiKey" | "cnWalletKey" | "cnSharedApiKey"

interface KeyFieldDef {
  field: KeyField
  title: string
  siteTag: string
  desc: string
  placeholder: string
  href: string
  hrefLabel: string
  Icon: typeof Coins
  tags: string[]
}

const KEY_FIELDS: KeyFieldDef[] = [
  {
    field: "cnApiKey",
    title: "RH 币 Key",
    siteTag: "国内站",
    desc: "用于姿势迁移、换脸、换装等云端工作流的提交、队列查询与结果获取。",
    placeholder: "粘贴 runninghub.cn 的 RH 币 API Key",
    href: RH_KEYS_URL,
    hrefLabel: "获取密钥",
    Icon: Coins,
    tags: ["姿势迁移", "换脸换装", "队列查询"],
  },
  {
    field: "cnWalletKey",
    title: "钱包 Key",
    siteTag: "国内站",
    desc: "用于工作流内云端 AI 节点的 Settings 注入，以及 AI 对话与聊天分析计费。",
    placeholder: "粘贴「消费级-会员」或钱包 Key",
    href: RH_KEYS_URL,
    hrefLabel: "获取密钥",
    Icon: Wallet,
    tags: ["AI 节点注入", "AI 对话", "钱包计费"],
  },
  {
    field: "cnSharedApiKey",
    title: "企业级-共享 Key",
    siteTag: "国内站",
    desc: "标准模型 API 专用密钥，供自由创作、换脸换背景与提示词优化等模型接口调用。",
    placeholder: "粘贴「企业级-共享」API Key",
    href: RH_SHARED_KEYS_URL,
    hrefLabel: "前往创建",
    Icon: Boxes,
    tags: ["自由创作", "换脸换背景", "提示词优化", "LLM"],
  },
]

function cleanKey(v: string): string {
  return v.trim().replace(/^Bearer\s+/i, "").trim()
}

/**
 * API 设置：填写国内站 RunningHub 密钥，保存在本机浏览器 localStorage
 * （workbench_runninghub_v1），平台各条云端链路都会读取这里。
 */
export function ApiSettingsPanel() {
  const [cfg, setCfg] = useState(() => loadRhConfig())
  const [values, setValues] = useState<Record<KeyField, string>>(() => ({
    cnApiKey: cfg.cnApiKey || "",
    cnWalletKey: cfg.cnWalletKey || "",
    cnSharedApiKey: cfg.cnSharedApiKey || "",
  }))
  const [visible, setVisible] = useState<Record<KeyField, boolean>>({
    cnApiKey: false,
    cnWalletKey: false,
    cnSharedApiKey: false,
  })
  const [focusedField, setFocusedField] = useState<KeyField | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [savedSnapshot, setSavedSnapshot] = useState<Record<KeyField, string>>(() => ({
    cnApiKey: cleanKey(cfg.cnApiKey || ""),
    cnWalletKey: cleanKey(cfg.cnWalletKey || ""),
    cnSharedApiKey: cleanKey(cfg.cnSharedApiKey || ""),
  }))

  // 账号管理绑定/同步 RH Key 后，实时刷新这里的输入框
  useEffect(() => {
    const reload = () => {
      const latest = loadRhConfig()
      const next = {
        cnApiKey: cleanKey(latest.cnApiKey || ""),
        cnWalletKey: cleanKey(latest.cnWalletKey || ""),
        cnSharedApiKey: cleanKey(latest.cnSharedApiKey || ""),
      }
      setCfg(latest)
      setValues(next)
      setSavedSnapshot(next)
      setSavedAt(Date.now())
    }
    window.addEventListener(RH_CONFIG_UPDATED, reload)
    window.addEventListener("storage", reload)
    return () => {
      window.removeEventListener(RH_CONFIG_UPDATED, reload)
      window.removeEventListener("storage", reload)
    }
  }, [])

  const isDirty = (Object.keys(values) as KeyField[]).some(
    (k) => cleanKey(values[k]) !== savedSnapshot[k],
  )

  const setValue = (field: KeyField, raw: string) => {
    setValues((s) => ({ ...s, [field]: raw }))
    setSavedAt(null)
  }

  const handleSave = () => {
    const latest = loadRhConfig()
    const cleaned = {
      cnApiKey: cleanKey(values.cnApiKey),
      cnWalletKey: cleanKey(values.cnWalletKey),
      cnSharedApiKey: cleanKey(values.cnSharedApiKey),
    }
    // 仅更新国内站三项，其余已有配置保持原样
    saveRhConfig({
      ...latest,
      ...cleaned,
    })
    setValues(cleaned)
    setSavedSnapshot(cleaned)
    setSavedAt(Date.now())
  }

  const handleReset = () => {
    setValues({ ...savedSnapshot })
    setSavedAt(null)
  }

  const filledCount = KEY_FIELDS.filter((d) => Boolean(cleanKey(values[d.field]))).length
  const totalCount = KEY_FIELDS.length
  const allFilled = filledCount === totalCount
  const progressPct = Math.round((filledCount / totalCount) * 100)

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      {/* 概览与保存 */}
      <section className="rounded-2xl border border-[#ECEBE4] bg-white p-5 shadow-[var(--elev-raised)] sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#F8F2E5] text-[#B98A3E] ring-1 ring-[#E8D9BC]">
              <KeyRound className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[19px] font-semibold tracking-tight text-foreground">API 密钥设置</h1>
                <span className="rounded-full border border-[#E8D9BC] bg-[#FBF6EC] px-2.5 py-0.5 text-[11px] font-medium text-[#8A6B33]">
                  RunningHub · 国内站
                </span>
              </div>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                填写后本平台各生成模块即可自动调用你的 RunningHub 账号额度
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {isDirty && (
              <button
                type="button"
                onClick={handleReset}
                className="h-10 rounded-xl border border-[#E3E7EE] bg-white px-3.5 text-[12.5px] font-medium text-muted-foreground transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33]"
              >
                撤销修改
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={!isDirty && savedAt !== null}
              className={cn(
                "relative flex h-10 min-w-[118px] items-center justify-center gap-1.5 rounded-xl px-5 text-[13px] font-medium transition-all",
                isDirty || savedAt === null
                  ? "bg-[#B98A3E] text-white shadow-sm hover:bg-[#A6792F]"
                  : "bg-[#F8F2E5] text-[#6B5427] ring-1 ring-[#E8D9BC]",
              )}
            >
              {savedAt !== null && !isDirty ? (
                <>
                  <Check className="h-4 w-4" /> 已保存
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" /> 保存密钥
                  {isDirty && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#D97706] ring-2 ring-white" />}
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#F0EFE9] pt-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[12px] text-muted-foreground">配置进度</span>
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-[#F1EFEA]">
              <div
                className="h-full rounded-full bg-[#C79A4B] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="text-[12px] font-medium tabular-nums text-foreground">
              {filledCount} / {totalCount}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px]",
                allFilled ? "bg-[#F8F2E5] text-[#8A6B33]" : "bg-[#F1EFEA] text-muted-foreground",
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", allFilled ? "bg-emerald-500" : "bg-[#C79A4B]")} />
              {allFilled ? "国内站密钥已齐备" : isDirty ? "有修改待保存" : "部分密钥未填写"}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-[#B98A3E]" />
            密钥仅保存在本机浏览器 localStorage，不会上传到我们的服务器
          </div>
        </div>
      </section>

      {/* 密钥卡片 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {KEY_FIELDS.map((def) => {
          const hasValue = Boolean(cleanKey(values[def.field]))
          const isFocused = focusedField === def.field
          const Icon = def.Icon
          return (
            <section
              key={def.field}
              className={cn(
                "flex flex-col rounded-2xl border bg-white p-5 transition-all duration-200",
                isFocused
                  ? "border-[#C79A4B] shadow-[0_0_0_4px_rgba(199,154,75,0.12)]"
                  : hasValue
                    ? "border-[#E8D9BC] shadow-[var(--elev-flat)] hover:shadow-[var(--elev-raised)]"
                    : "border-[#ECEBE4] shadow-[var(--elev-flat)] hover:shadow-[var(--elev-raised)]",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FBF6EC] text-[#B98A3E] ring-1 ring-[#E8D9BC]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-[14.5px] font-semibold leading-tight text-foreground">{def.title}</div>
                    <div className="mt-1 text-[11px] text-muted-foreground">runninghub.cn · {def.siteTag}</div>
                  </div>
                </div>

                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
                    hasValue
                      ? "bg-[#F8F2E5] text-[#8A6B33]"
                      : "bg-[#F6F5F2] text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      hasValue ? "bg-emerald-500" : "bg-[#C4C9D2]",
                    )}
                  />
                  {hasValue ? "已填写" : "未填写"}
                </span>
              </div>

              <p className="mt-3 text-[12px] leading-relaxed text-muted-foreground">{def.desc}</p>

              <div className="mt-4">
                <div
                  className={cn(
                    "relative flex items-center rounded-xl border bg-[#FAFAF7] transition-colors focus-within:bg-white",
                    isFocused ? "border-[#C79A4B]" : "border-[#E5E4DC]",
                  )}
                >
                  <input
                    type={visible[def.field] ? "text" : "password"}
                    value={values[def.field]}
                    onChange={(e) => setValue(def.field, e.target.value)}
                    onFocus={() => setFocusedField(def.field)}
                    onBlur={() => setFocusedField((cur) => (cur === def.field ? null : cur))}
                    placeholder={def.placeholder}
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    spellCheck={false}
                    aria-label={def.title}
                    className="h-11 w-full rounded-xl bg-transparent pl-3.5 pr-16 font-mono text-[12.5px] text-foreground outline-none placeholder:font-sans placeholder:text-[12px] placeholder:text-muted-foreground/50"
                  />
                  <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                    {values[def.field] && (
                      <button
                        type="button"
                        onClick={() => setValue(def.field, "")}
                        title="清空"
                        aria-label={`清空${def.title}`}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setVisible((s) => ({ ...s, [def.field]: !s[def.field] }))}
                      title={visible[def.field] ? "隐藏密钥" : "显示密钥"}
                      aria-label={visible[def.field] ? "隐藏密钥" : "显示密钥"}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                    >
                      {visible[def.field] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-muted-foreground/80">自动清理空格与 Bearer 前缀</span>
                  <a
                    href={def.href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-[#B98A3E] transition-colors hover:text-[#8A6B33] hover:underline"
                  >
                    {def.hrefLabel} <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>

              <div className="mt-auto pt-4">
                <div className="flex flex-wrap gap-1.5 border-t border-[#F4F3EE] pt-3">
                  {def.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md bg-[#F8F2E5] px-2 py-0.5 text-[10.5px] font-medium text-[#8A6B33]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </section>
          )
        })}
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">
        提示：也可以在「账号管理 → RunningHub 账号」绑定自己的 RH Key，工作台会自动识别密钥类型并填入对应字段。国内站三类 Key 分工不同（RH 币 / 钱包 / 企业级-共享），模型 API 仅支持企业级-共享 Key。团队多人本地部署时可共用同一个 RH 账号：各台电脑填入同一把企业级-共享 Key，余额与并发上限按账号共享（并发 100）。
      </p>
    </div>
  )
}
