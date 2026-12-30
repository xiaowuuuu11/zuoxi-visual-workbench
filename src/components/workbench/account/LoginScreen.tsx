import { useEffect, useMemo, useState } from "react"
import { Smartphone, ShieldCheck, Loader2 } from "lucide-react"
import brandLogo from "@/assets/brand-logo.png"
import { cn } from "@/lib/utils"
import { isValidPhone, loginWithPhone, normalizePhone, sendLoginCode } from "@/lib/account"

/**
 * 手机号验证码登录。
 * 本地模式没有短信网关：点「获取验证码」后会把验证码显示在输入框下方，
 * 接真实短信后删掉 `devCode` 提示即可（sendLoginCode 换成后端接口）。
 */
export function LoginScreen() {
  const [phone, setPhone] = useState("")
  const [code, setCode] = useState("")
  const [nickname, setNickname] = useState("")
  const [devCode, setDevCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [countdown, setCountdown] = useState(0)

  const phoneOk = isValidPhone(phone)
  const canSubmit = phoneOk && code.trim().length >= 4 && !submitting

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  const handleSend = () => {
    setError(null)
    if (!phoneOk) {
      setError("请输入正确的 11 位手机号")
      return
    }
    setSending(true)
    const res = sendLoginCode(phone)
    setSending(false)
    if (!res.ok) {
      setError(res.error || "发送失败，请稍后再试")
      if (res.retryAfter) setCountdown(res.retryAfter)
      return
    }
    // 本地模式：验证码直接回显，方便自测；接短信网关后置空即可
    setDevCode(res.code || null)
    setCountdown(60)
  }

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!canSubmit) return
    setError(null)
    setSubmitting(true)
    const res = loginWithPhone(phone, code, nickname)
    setSubmitting(false)
    if (!res.ok) {
      setError(res.error || "登录失败，请重试")
      return
    }
    setDevCode(null)
  }

  const sendLabel = useMemo(() => {
    if (sending) return "发送中…"
    if (countdown > 0) return `${countdown}s 后重发`
    return "获取验证码"
  }, [sending, countdown])

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F6F2] px-4 py-10">
      <div className="w-full max-w-[420px]">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl bg-white shadow-[0_4px_14px_rgba(23,26,33,0.08)] ring-1 ring-[#ECEBE4]">
            <img src={brandLogo} alt="左西视觉" className="h-9 w-auto max-w-[2.5rem] object-contain" draggable={false} />
          </div>
          <div>
            <div className="font-brand text-[16px] font-bold tracking-[0.08em] text-foreground">左西视觉工作台</div>
            <div className="text-[11px] text-muted-foreground">用手机号登录，开启你的创作</div>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[#ECEBE4] bg-white p-6 shadow-[0_10px_30px_rgba(23,26,33,0.06)]"
        >
          <h1 className="text-[19px] font-semibold tracking-tight text-foreground">手机号登录</h1>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
            未注册的手机号验证后将自动创建账号
          </p>

          <label className="mt-5 block">
            <span className="mb-1.5 block text-[11px] font-medium text-foreground/70">手机号</span>
            <div className="flex h-10 items-center gap-2 rounded-lg border border-[#E3E7EE] bg-white px-2.5 focus-within:border-[#C79A4B]">
              <span className="flex items-center gap-1.5 border-r border-[#EEF0F3] pr-2 text-[12px] text-muted-foreground">
                <Smartphone className="h-3.5 w-3.5" /> +86
              </span>
              <input
                value={phone}
                onChange={(e) => setPhone(normalizePhone(e.target.value).slice(0, 11))}
                inputMode="numeric"
                autoComplete="tel"
                placeholder="请输入手机号"
                className="h-full w-full bg-transparent text-[13px] tabular-nums text-foreground outline-none placeholder:text-muted-foreground/60"
              />
            </div>
          </label>

          <label className="mt-4 block">
            <span className="mb-1.5 block text-[11px] font-medium text-foreground/70">验证码</span>
            <div className="flex h-10 items-center gap-2 rounded-lg border border-[#E3E7EE] bg-white px-2.5 focus-within:border-[#C79A4B]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6 位验证码"
                className="h-full w-full bg-transparent text-[13px] tabular-nums tracking-[0.2em] text-foreground outline-none placeholder:tracking-normal placeholder:text-muted-foreground/60"
              />
              <button
                type="button"
                onClick={handleSend}
                disabled={sending || countdown > 0 || !phoneOk}
                className={cn(
                  "shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  countdown > 0 || !phoneOk
                    ? "text-muted-foreground/50"
                    : "text-[#8A6B33] hover:bg-[#FBF6EC]",
                )}
              >
                {sendLabel}
              </button>
            </div>
          </label>

          <label className="mt-4 block">
            <span className="mb-1.5 block text-[11px] font-medium text-foreground/70">昵称（可选）</span>
            <input
              value={nickname}
              onChange={(e) => setNickname(e.target.value.slice(0, 12))}
              placeholder="用于历史记录里的账户名，可稍后修改"
              className="h-10 w-full rounded-lg border border-[#E3E7EE] bg-white px-2.5 text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-[#C79A4B]"
            />
          </label>

          {devCode && (
            <div className="mt-3 rounded-lg border border-[#F0E3CB] bg-[#FBF6EC] px-3 py-2 text-[11px] leading-relaxed text-[#8A6B33]">
              本机体验验证码：<span className="font-semibold tabular-nums tracking-[0.15em]">{devCode}</span>
              <span className="ml-1 text-[#A79372]">（未接短信网关，接入后这里会自动隐藏）</span>
            </div>
          )}

          {error && <p className="mt-3 text-[11px] text-destructive">{error}</p>}

          <button
            type="submit"
            disabled={!canSubmit}
            className="mt-5 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#B98A3E] text-[13px] font-semibold text-white shadow-[0_4px_12px_rgba(185,138,62,0.28)] transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:bg-[#E4DFD3] disabled:text-white/80 disabled:shadow-none"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            登录 / 注册
          </button>

          <p className="mt-3 text-center text-[10px] leading-relaxed text-muted-foreground">
            登录即表示同意《服务条款》与《隐私政策》
          </p>
        </form>

        <p className="mt-4 text-center text-[10px] text-muted-foreground/70">
          账号数据保存在本机；接入云端后可多设备同步
        </p>
      </div>
    </div>
  )
}
