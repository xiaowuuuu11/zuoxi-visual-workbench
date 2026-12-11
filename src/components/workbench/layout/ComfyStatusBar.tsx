import { useState } from "react"
import { Wifi, WifiOff, Settings2, Check, X, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

interface Props {
  online: boolean | null
  url: string
  refreshing?: boolean
  onUrlChange: (url: string) => void
  onRefresh: () => void
}

export function ComfyStatusBar({ online, url, refreshing, onUrlChange, onRefresh }: Props) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(url)

  const save = () => {
    onUrlChange(draft.trim() || "http://127.0.0.1:8188")
    setEditing(false)
  }

  return (
    <div className={cn(
      "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-sm shadow-[var(--elev-ring)]",
      online === true ? "border-primary/30 bg-primary/5" : online === false ? "border-destructive/30 bg-destructive/5" : "border-border bg-card",
    )}>
      <div className="flex items-center gap-2.5">
        {online === true ? (
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-primary">
            <Wifi className="h-4 w-4" />
          </span>
        ) : online === false ? (
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-destructive/15 text-destructive">
            <WifiOff className="h-4 w-4" />
          </span>
        ) : (
          <span className="h-2 w-2 animate-pulse rounded-full bg-muted-foreground/60" />
        )}
        <div className="leading-tight">
          <div className="text-sm font-medium text-foreground">
            {online === true ? "本机服务已连接" : online === false ? "本机服务未连接" : "正在检测本机服务…"}
          </div>
          <div className="text-xs text-muted-foreground">
            {online === false ? "请先启动本机服务后再生成，或切换到云端" : `服务地址：${url}`}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={online ? "outline" : "default"}
          size="sm"
          className={cn("h-8 gap-1.5 rounded-full text-xs", online && "text-primary")}
          onClick={onRefresh}
          disabled={refreshing}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          {refreshing ? "测试中…" : "测试连接"}
        </Button>

        {editing ? (
          <div className="flex items-center gap-1.5">
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="h-8 w-64 rounded-md text-xs"
              placeholder="http://127.0.0.1:8188"
              onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false) }}
              autoFocus
            />
            <Button size="icon" variant="ghost" className="h-8 w-8 text-primary" onClick={save}>
              <Check className="h-4 w-4" />
            </Button>
            <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" onClick={() => { setDraft(url); setEditing(false) }}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" className="h-8 gap-1.5 rounded-full text-xs" onClick={() => { setDraft(url); setEditing(true) }}>
            <Settings2 className="h-3.5 w-3.5" />
            修改地址
          </Button>
        )}
      </div>
    </div>
  )
}
