import { useState, useEffect } from "react"
import { Unlock, ShieldCheck, KeyRound, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import brandLogo from "@/assets/brand-logo.png"

const STORAGE_KEY = "workbench_access_lock"

// 简单哈希（非加密，仅防止裸看）
function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h) ^ s.charCodeAt(i)
  return (h >>> 0).toString(36)
}

export function isLocked(): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (!stored) return false
    const data = JSON.parse(stored)
    return Boolean(data.hash) && !sessionStorage.getItem("workbench_unlocked")
  } catch {
    return false
  }
}

function setPassword(pwd: string | null) {
  if (!pwd) {
    localStorage.removeItem(STORAGE_KEY)
    sessionStorage.removeItem("workbench_unlocked")
    return
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ hash: hash(pwd), setAt: Date.now() }))
}

function checkPassword(pwd: string): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (!stored) return true
    const data = JSON.parse(stored)
    return hash(pwd) === data.hash
  } catch {
    return true
  }
}

/** 设置页里的密码管理面板 */
export function PasswordSettings() {
  const [hasPwd, setHasPwd] = useState(false)
  const [oldPwd, setOldPwd] = useState("")
  const [newPwd, setNewPwd] = useState("")
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  useEffect(() => {
    setHasPwd(Boolean(localStorage.getItem(STORAGE_KEY)))
  }, [])

  const save = () => {
    if (hasPwd) {
      if (!checkPassword(oldPwd)) { setMsg({ type: "err", text: "原密码错误" }); return }
      if (!newPwd) {
        setPassword(null)
        setHasPwd(false)
        setOldPwd(""); setNewPwd("")
        setMsg({ type: "ok", text: "已关闭密码" })
        return
      }
      setPassword(newPwd)
      setMsg({ type: "ok", text: "密码已更新" })
    } else {
      if (!newPwd) { setMsg({ type: "err", text: "请输入新密码" }); return }
      setPassword(newPwd)
      setHasPwd(true)
      setMsg({ type: "ok", text: "密码已设置" })
    }
    setOldPwd(""); setNewPwd("")
  }

  return (
    <div className="rounded-2xl bg-card p-6 shadow-md">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-foreground">访问密码</h3>
          <p className="text-xs text-muted-foreground">开启后，打开工具需要输入密码</p>
        </div>
      </div>

      <div className="space-y-3">
        {hasPwd && (
          <div className="space-y-1.5">
            <Label className="text-sm text-foreground">原密码</Label>
            <Input type="password" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)}
              className="h-10 rounded-xl" placeholder="输入原密码" />
          </div>
        )}
        <div className="space-y-1.5">
          <Label className="text-sm text-foreground">
            {hasPwd ? "新密码（留空则关闭密码）" : "设置密码（留空则不启用）"}
          </Label>
          <Input type="password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)}
            className="h-10 rounded-xl" placeholder={hasPwd ? "留空=关闭密码" : "输入密码"} />
        </div>
        {msg && (
          <p className={msg.type === "ok" ? "text-xs text-primary" : "text-xs text-destructive"}>{msg.text}</p>
        )}
        <Button onClick={save} className="h-10 w-full gap-2 rounded-xl bg-primary text-primary-foreground">
          <Unlock className="h-4 w-4" />
          {hasPwd ? "更新密码" : "启用密码"}
        </Button>
      </div>
    </div>
  )
}

/** 全屏解锁页 */
export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [pwd, setPwd] = useState("")
  const [err, setErr] = useState(false)
  const [fails, setFails] = useState(0)
  const [confirmReset, setConfirmReset] = useState(false)

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if (checkPassword(pwd)) {
      sessionStorage.setItem("workbench_unlocked", "1")
      onUnlock()
    } else {
      setErr(true)
      setFails((n) => n + 1)
      setTimeout(() => setErr(false), 600)
    }
  }

  const doReset = () => {
    localStorage.removeItem(STORAGE_KEY)
    sessionStorage.removeItem("workbench_unlocked")
    location.reload()
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <form onSubmit={submit}
        className={cn(
          "w-full max-w-sm rounded-2xl bg-card p-8 shadow-[0_10px_40px_rgba(0,0,0,0.08)] transition-all",
          err && "ring-2 ring-destructive animate-[shake_0.3s_ease-in-out]",
        )}
      >
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-card shadow-[0_6px_20px_hsl(var(--primary)/0.18)] ring-1 ring-border/60">
            <img src={brandLogo} alt="左西电商" className="h-10 w-auto max-w-[2.75rem] object-contain" draggable={false} />
          </div>
          <h1 className="text-xl font-bold text-foreground">左西电商工作台</h1>
          <p className="mt-1 text-sm text-muted-foreground">请输入访问密码</p>
        </div>
        <div className="space-y-3">
          <Input
            type="password"
            autoFocus
            value={pwd}
            onChange={(e) => { setPwd(e.target.value); setErr(false) }}
            className={cn("h-11 rounded-xl text-center text-base", err && "border-destructive")}
            placeholder="密码"
          />
          <Button type="submit" className="h-11 w-full gap-2 rounded-xl bg-primary text-base font-bold text-primary-foreground">
            <Unlock className="h-4 w-4" /> 解锁
          </Button>
          {(fails >= 2 || pwd === "") && (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="w-full text-center text-xs text-muted-foreground underline-offset-2 hover:text-primary hover:underline"
            >
              <KeyRound className="mr-1 inline h-3 w-3" /> 忘记密码？点此重置
            </button>
          )}
          {fails >= 2 && (
            <p className="text-center text-[11px] text-muted-foreground/80">
              已输错 {fails} 次。密码存在本机浏览器，重置后去设置页重新设一个即可。
            </p>
          )}
        </div>
      </form>

      {confirmReset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setConfirmReset(false)}>
          <div className="w-full max-w-xs rounded-2xl bg-card p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              <h3 className="text-base font-semibold">重置访问密码</h3>
            </div>
            <p className="text-sm text-muted-foreground">
              确认要清除访问密码吗？清除后直接进入工作台，你可以在设置页重新设一个新密码。
            </p>
            <div className="mt-5 flex gap-2">
              <Button variant="outline" className="flex-1 rounded-xl" onClick={() => setConfirmReset(false)}>取消</Button>
              <Button variant="destructive" className="flex-1 rounded-xl" onClick={doReset}>确认重置</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
