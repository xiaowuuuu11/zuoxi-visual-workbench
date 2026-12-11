import { useEffect, useMemo, useState } from "react"
import { Settings, CheckCircle2 } from "lucide-react"
import { toast } from "sonner"
import { ProviderList, RH_LIST_ID } from "./ProviderList"
import { ProviderEditor } from "./ProviderEditor"
import { RunningHubPage } from "@/components/workbench/runninghub/RunningHubPage"
import { getRhAccessToken } from "@/lib/rhLogin"
import { hasAnyActiveKey, loadRhConfig } from "@/lib/rhStore"
import {
  loadProviders,
  saveProviders,
  makeEmptyProvider,
  type Provider,
} from "@/lib/apiSettings"
import { cn } from "@/lib/utils"

export function ApiSettings({ initialSelectRh = false }: { initialSelectRh?: boolean } = {}) {
  const [providers, setProviders] = useState<Provider[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(RH_LIST_ID)
  const [savedSnapshot, setSavedSnapshot] = useState<string>("")
  const [fetchTrigger, setFetchTrigger] = useState(0)
  const readRhReady = () => Boolean(getRhAccessToken()) || hasAnyActiveKey(loadRhConfig())
  const [rhReady, setRhReady] = useState(() => readRhReady())

  useEffect(() => {
    const list = loadProviders()
    setProviders(list)
    setSavedSnapshot(JSON.stringify(list))
    setSelectedId(RH_LIST_ID)
  }, [initialSelectRh])

  useEffect(() => {
    const refresh = () => setRhReady(readRhReady())
    window.addEventListener("storage", refresh)
    window.addEventListener("focus", refresh)
    const timer = window.setInterval(refresh, 2000)
    return () => {
      window.removeEventListener("storage", refresh)
      window.removeEventListener("focus", refresh)
      window.clearInterval(timer)
    }
  }, [])

  const selected = useMemo(
    () => (selectedId === RH_LIST_ID ? null : providers.find((p) => p.id === selectedId) || null),
    [providers, selectedId],
  )
  const showingRh = selectedId === RH_LIST_ID
  const dirty = useMemo(() => JSON.stringify(providers) !== savedSnapshot, [providers, savedSnapshot])

  const persist = (list: Provider[]) => {
    saveProviders(list)
    setProviders([...list])
    setSavedSnapshot(JSON.stringify(list))
  }
  const handleAdd = () => {
    const np = makeEmptyProvider("新平台", providers.map((p) => p.id))
    const next = [...providers, np]
    setProviders(next)
    setSelectedId(np.id)
    persist(next)
    toast.success("已新增平台")
  }
  const handleChange = (patch: Partial<Provider>) => {
    if (!selected) return
    setProviders((prev) => prev.map((p) => (p.id === selected.id ? { ...p, ...patch } : p)))
  }
  const handleSave = () => {
    persist(providers)
    toast.success("配置已保存到本地浏览器")
  }
  const handleDelete = () => {
    if (!selected) return
    const next = providers.filter((p) => p.id !== selected.id)
    setProviders(next)
    setSelectedId(RH_LIST_ID)
    persist(next)
    toast.success("平台已删除")
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border/60 bg-card/80 px-5 py-4 shadow-[var(--elev-raised)] backdrop-blur-md">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Settings className="h-4 w-4 text-primary" />
            API 设置
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            云端生成使用你的 RunningHub 账户和个人 Key；也可新增其它兼容平台。
          </p>
        </div>
        <div className="text-xs text-muted-foreground">
          {showingRh ? `RunningHub · ${rhReady ? "云端已就绪" : "云端未配置"}` : selected?.name || "可新增其它平台"}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <div className="rounded-2xl border border-border/60 bg-card/80 p-4 shadow-[var(--elev-raised)] backdrop-blur-md lg:min-h-[640px]">
          <ProviderList providers={providers} selectedId={selectedId} onSelect={setSelectedId} onAdd={handleAdd} rhReady={rhReady} />
        </div>
        <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md lg:min-h-[640px]">
          {showingRh ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-border/60 bg-muted/20 px-4 py-3">
                <div>
                  <h3 className="text-base font-semibold text-foreground">RunningHub 密钥配置</h3>
                  <p className="mt-1 text-xs text-muted-foreground">本地工作流使用你保存的 Key 调用 RunningHub 并按个人账户扣费。</p>
                </div>
              </div>
              <RunningHubPage embedded />
            </div>
          ) : selected ? (
            <ProviderEditor
              provider={selected}
              onChange={handleChange}
              onSave={handleSave}
              onDelete={handleDelete}
              onFetchModels={() => setFetchTrigger((n) => n + 1)}
              fetchTrigger={fetchTrigger}
              dirty={dirty}
            />
          ) : (
            <EmptyDetail onAdd={handleAdd} />
          )}
        </div>
      </div>
    </div>
  )
}

function EmptyDetail({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="flex h-full min-h-[480px] flex-col items-center justify-center text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg">
        <Settings className="h-6 w-6" />
      </div>
      <h3 className="text-base font-semibold text-foreground">选择或新增一个平台</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">RunningHub 使用本地保存的 Key，其它兼容平台可自行配置。</p>
      <button type="button" onClick={onAdd} className={cn("mt-5 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90")}>
        <CheckCircle2 className="h-4 w-4" />新增平台
      </button>
    </div>
  )
}
