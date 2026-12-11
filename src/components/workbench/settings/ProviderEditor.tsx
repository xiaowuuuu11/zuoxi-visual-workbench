import { useState } from "react"
import { Trash2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { BasicInfoForm } from "./BasicInfoForm"
import { VerifyRow } from "./VerifyRow"
import { ModelSection, type ModelCategory } from "./ModelSection"
import { OnboardingCard } from "./OnboardingCard"
import type { Provider } from "@/lib/apiSettings"

interface Props {
  provider: Provider
  onChange: (patch: Partial<Provider>) => void
  onSave: () => void
  onDelete: () => void
  onFetchModels: () => void
  fetchTrigger: number
  dirty: boolean
}

export function ProviderEditor({ provider, onChange, onSave, onDelete, onFetchModels, fetchTrigger, dirty }: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false)

  const empty = !provider.baseUrl && !provider.apiKey
  const hasModels =
    provider.imageModels.length + provider.chatModels.length + provider.videoModels.length > 0

  const catalogKey = (cat: ModelCategory) =>
    cat === "image" ? "catalogImageModels" : cat === "video" ? "catalogVideoModels" : "catalogChatModels"
  const enabledKey = (cat: ModelCategory) =>
    cat === "image" ? "imageModels" : cat === "video" ? "videoModels" : "chatModels"

  const getCatalog = (cat: ModelCategory): string[] => {
    const c = (provider as any)[catalogKey(cat)] as string[] | undefined
    const e = (provider[enabledKey(cat)] as string[]) || []
    return Array.isArray(c) && c.length ? c : e
  }
  const getEnabled = (cat: ModelCategory): string[] =>
    ((provider[enabledKey(cat)] as string[]) || []).slice()

  const toggleEnabled = (cat: ModelCategory, id: string, enabled: boolean) => {
    const cur = new Set(getEnabled(cat))
    if (enabled) cur.add(id)
    else cur.delete(id)
    // 勾选时确保也在目录里
    const catalog = new Set(getCatalog(cat))
    if (enabled) catalog.add(id)
    onChange({
      [enabledKey(cat)]: Array.from(cur),
      [catalogKey(cat)]: Array.from(catalog),
    } as Partial<Provider>)
  }
  const setEnabledMany = (cat: ModelCategory, ids: string[], enabled: boolean) => {
    const cur = new Set(getEnabled(cat))
    const catalog = new Set(getCatalog(cat))
    for (const id of ids) {
      if (enabled) {
        cur.add(id)
        catalog.add(id)
      } else {
        cur.delete(id)
      }
    }
    onChange({
      [enabledKey(cat)]: Array.from(cur),
      [catalogKey(cat)]: Array.from(catalog),
    } as Partial<Provider>)
  }
  const addToCatalog = (cat: ModelCategory, id: string, enable = true) => {
    const catalog = new Set(getCatalog(cat))
    if (catalog.has(id) && (!enable || getEnabled(cat).includes(id))) return
    catalog.add(id)
    const cur = new Set(getEnabled(cat))
    if (enable) cur.add(id)
    onChange({
      [catalogKey(cat)]: Array.from(catalog),
      [enabledKey(cat)]: Array.from(cur),
    } as Partial<Provider>)
  }
  const removeFromCatalog = (cat: ModelCategory, id: string) => {
    const catalog = getCatalog(cat).filter((x) => x !== id)
    const enabled = getEnabled(cat).filter((x) => x !== id)
    onChange({
      [catalogKey(cat)]: catalog,
      [enabledKey(cat)]: enabled,
    } as Partial<Provider>)
  }
  const seedMediaPresets = () => {
    const catalog = new Set(getCatalog("image"))
    for (const m of [
      "gpt-image-2","gemini-3-pro-image-preview","nano-banana-pro","gemini-3.1-flash-image-preview",
      "nano-banana","doubao-seedream-5-0-pro-260628","doubao-seedream-4-0-250828",
      "wan2.7-image","wanx2.7-t2i","mj_imagine","mj_v6","niji6",
    ]) catalog.add(m)
    onChange({ catalogImageModels: Array.from(catalog) })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            {provider.name || "未命名平台"}
          </h2>
          <p className="text-xs text-muted-foreground">
            协议{provider.protocol === "media" ? " Media 异步任务" : " OpenAI 兼容"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmDelete(true)}
            className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={onSave}
            disabled={!dirty}
            className="gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <Save className="h-3.5 w-3.5" />
            保存
          </Button>
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto pr-1">
        {empty && !hasModels && <OnboardingCard />}

        <BasicInfoForm
          provider={provider}
          onChange={onChange}
          onImmediateSave={onSave}
        />

        <Separator />

        <VerifyRow
          provider={provider}
          onModelsFetched={(patch) => onChange(patch)}
          fetchTrigger={fetchTrigger}
        />

        <ModelSection
          imageModels={provider.imageModels}
          chatModels={provider.chatModels}
          videoModels={provider.videoModels}
          catalogImageModels={provider.catalogImageModels}
          catalogChatModels={provider.catalogChatModels}
          catalogVideoModels={provider.catalogVideoModels}
          protocol={provider.protocol}
          onFetch={onFetchModels}
          onToggleEnabled={toggleEnabled}
          onSetEnabledMany={setEnabledMany}
          onAddToCatalog={addToCatalog}
          onRemoveFromCatalog={removeFromCatalog}
          onSeedMediaPresets={seedMediaPresets}
        />
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除该平台？</AlertDialogTitle>
            <AlertDialogDescription>
              该平台的所有配置（Base URL、Key、模型列表、LoRA）都会被删除。删除后无法恢复，确认继续？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmDelete(false)
                onDelete()
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
