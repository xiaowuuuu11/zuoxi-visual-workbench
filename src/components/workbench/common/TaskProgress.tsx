import { Loader2, CheckCircle2, AlertCircle } from "lucide-react"
import { cn } from "@/lib/utils"

interface TaskProgressProps {
  jobStatus: "idle" | "running" | "success" | "failed"
  progressText?: string
  errorText?: string
}

export function TaskProgress({ jobStatus, progressText, errorText }: TaskProgressProps) {
  if (jobStatus === "idle") return null
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg px-3 py-2 text-sm animate-in fade-in slide-in-from-bottom-2",
        jobStatus === "running" && "bg-primary/10 text-primary",
        jobStatus === "success" && "bg-primary/10 text-primary",
        jobStatus === "failed" && "bg-destructive/10 text-destructive",
      )}
    >
      {jobStatus === "running" && <Loader2 className="h-4 w-4 animate-spin" />}
      {jobStatus === "success" && <CheckCircle2 className="h-4 w-4" />}
      {jobStatus === "failed" && <AlertCircle className="h-4 w-4" />}
      <span className="leading-tight">
        {jobStatus === "running" && (progressText || "AI 生成中，请稍候…")}
        {jobStatus === "success" && "生成完成"}
        {jobStatus === "failed" && (errorText || "生成失败，请稍后重试")}
      </span>
    </div>
  )
}
