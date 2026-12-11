import { useEffect, useState } from "react"
import { Eye, EyeOff, Check, Trash2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
import type { Provider, ProviderProtocol } from "@/lib/apiSettings"

interface Props {
  provider: Provider
  onChange: (patch: Partial<Provider>) => void
  onImmediateSave: () => void
}

export function BasicInfoForm({ provider, onChange, onImmediateSave }: Props) {
  const [showKey, setShowKey] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  // 切换平台时不继承上一个平台的显示状态，也避免浏览器按同一字段自动回填旧密钥。
  useEffect(() => {
    setShowKey(false)
  }, [provider.id])

  return (
    <section className="space-y-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        基本信息
      </h3>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="prov-name" className="text-sm">显示名称</Label>
          <Input
            id="prov-name"
            value={provider.name}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder="我的 API"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prov-protocol" className="text-sm">协议类型</Label>
          <Select
            value={provider.protocol}
            onValueChange={(v) => {
              const next = v as ProviderProtocol
              const patch: Partial<import("@/lib/apiSettings").Provider> = { protocol: next }
              // 切到 Media 协议：自动补齐常用图像模型（已存在的不重复加）
              if (next === "media" && provider.protocol !== "media") {
                const existing = new Set([
                  ...(provider.catalogImageModels || []),
                  ...provider.imageModels,
                ])
                const toAdd = ["gpt-image-2","gemini-3-pro-image-preview","nano-banana-pro","gemini-3.1-flash-image-preview","nano-banana","doubao-seedream-5-0-pro-260628","doubao-seedream-4-0-250828","wan2.7-image","wanx2.7-t2i","mj_imagine","mj_v6","niji6"].filter((m) => !existing.has(m))
                if (toAdd.length) {
                  patch.catalogImageModels = [
                    ...(provider.catalogImageModels || provider.imageModels || []),
                    ...toAdd,
                  ]
                }
              }
              onChange(patch)
            }}
          >
            <SelectTrigger id="prov-protocol" className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="openai">OpenAI 标准（同步）</SelectItem>
              <SelectItem value="media">Media 异步任务（gpt-image-2 等）</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {provider.protocol === "media"
              ? "用于优创 AIGC gpt-image-2 等异步任务协议：/v1/media/generate + /v1/media/status 轮询；常用模型已自动填入"
              : "标准 OpenAI 兼容：/v1/models、/v1/chat/completions 等；RunningHub 平台请在左侧菜单「RunningHub」里单独配置"}
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="prov-url" className="text-sm">请求地址（Base URL）</Label>
        <Input
          id="prov-url"
          value={provider.baseUrl}
          onChange={(e) => onChange({ baseUrl: e.target.value })}
          placeholder="https://api.openai.com"
        />
        <p className="text-xs text-muted-foreground">可填或不填末尾 /v1，系统会自动归一化</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="prov-key" className="text-sm">API Key</Label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Input
              id="prov-key"
              name={`provider-api-key-${provider.id}`}
              type={showKey ? "text" : "password"}
              autoComplete="new-password"
              value={provider.apiKey}
              onChange={(e) => onChange({ apiKey: e.target.value })}
              placeholder="sk-..."
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={showKey ? "隐藏 Key" : "显示 Key"}
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onImmediateSave}
            title="立即保存 Key"
          >
            <Check className="h-4 w-4 text-primary" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setConfirmClear(true)}
            disabled={!provider.apiKey}
            title="清空 Key"
          >
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>
      </div>

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清空 API Key？</AlertDialogTitle>
            <AlertDialogDescription>
              清空后此平台的请求将无法通过鉴权。配置保存在本地浏览器，确认清空？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                onChange({ apiKey: "" })
                setConfirmClear(false)
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              确认清空
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
