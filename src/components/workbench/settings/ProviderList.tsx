import { Plus, Key, KeyRound, Workflow, Lock, Server, CircleUserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { Provider } from "@/lib/apiSettings"

/** API 设置左侧列表：RunningHub 固定置顶 + 可增删的其它平台 */
export const RH_LIST_ID = "__runninghub__"

interface Props {
  providers: Provider[]
  selectedId: string | null
  onSelect: (id: string) => void
  onAdd: () => void
  /** RunningHub 云端调用是否已配置 */
  rhReady?: boolean
}

export function ProviderList({ providers, selectedId, onSelect, onAdd, rhReady }: Props) {
  const rhActive = selectedId === RH_LIST_ID

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex items-center justify-between px-1">
        <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          平台列表
        </div>
        <span className="text-xs text-muted-foreground">{providers.length + 1}</span>
      </div>
      <Button
        onClick={onAdd}
        className="mb-3 w-full justify-start gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
        size="sm"
      >
        <Plus className="h-4 w-4" />
        新增平台
      </Button>
      <div className="flex-1 space-y-1 overflow-y-auto pr-1">
        {/* RunningHub 固定置顶，不可删除 */}
        <button
          type="button"
          onClick={() => onSelect(RH_LIST_ID)}
          className={cn(
            "group flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors",
            rhActive
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border/60 bg-card/40 text-foreground/80 hover:border-border hover:bg-card",
          )}
        >
          <Workflow className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">RunningHub</span>
            <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="h-3 w-3" />
              内置 · 不可删除
            </span>
          </span>
          {rhReady ? (
            <CircleUserRound className="h-3.5 w-3.5 shrink-0 text-primary" />
          ) : (
            <CircleUserRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
          )}
        </button>

        {providers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            还可新增 OpenAI / Comfy 等平台
          </div>
        ) : (
          providers.map((p) => {
            const active = p.id === selectedId
            const hasKey = !!p.apiKey
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelect(p.id)}
                className={cn(
                  "group flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                  active
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border/60 bg-card/40 text-foreground/80 hover:border-border hover:bg-card",
                )}
              >
                <Server className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />
                <span className="flex-1 truncate font-medium">{p.name || "未命名"}</span>
                {hasKey ? (
                  <KeyRound className="h-3.5 w-3.5 shrink-0 text-primary" />
                ) : (
                  <Key className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
                )}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
