import { Lightbulb } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"

export function OnboardingCard() {
  return (
    <Card className="border-border/60 bg-primary/5 shadow-none">
      <CardContent className="p-4">
        <div className="flex gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <Lightbulb className="h-4 w-4" />
          </div>
          <div className="text-sm text-foreground">
            <div className="mb-1 font-semibold">新手引导</div>
            <ol className="list-decimal space-y-0.5 pl-4 text-muted-foreground">
              <li>去 OpenAI 或任何兼容 OpenAI 协议的平台（如第三方中转）申请 API Key</li>
              <li>点左侧「+ 新增平台」，填写显示名称、Base URL 和 Key</li>
              <li>点「验证地址并拉取模型」自动识别可用模型</li>
              <li>需要时添加 LoRA 增强生图效果</li>
            </ol>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
