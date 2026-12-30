import { Wallet } from "lucide-react"
import type { UseCostConfirmResult } from "@/hooks/useCostConfirm"
import { WB_BTN_PRIMARY, WB_BTN_SECONDARY, WorkbenchDialog } from "@/components/workbench/common/WorkbenchDialog"

type CostConfirmDialogProps = Pick<
  UseCostConfirmResult,
  "costConfirmOpen" | "costConfirmPriceText" | "dontShowToday" | "setDontShowToday" | "confirmCostAction" | "cancelCostConfirm"
> & {
  title?: string
}

/** 计费确认弹窗：统一新版暖金弹窗样式 */
export function CostConfirmDialog({
  costConfirmOpen,
  costConfirmPriceText,
  dontShowToday,
  setDontShowToday,
  confirmCostAction,
  cancelCostConfirm,
  title = "确认运行",
}: CostConfirmDialogProps) {
  return (
    <WorkbenchDialog
      open={costConfirmOpen}
      onClose={cancelCostConfirm}
      title={title}
      icon={<Wallet className="h-4 w-4" />}
      size="sm"
      footer={
        <>
          <button type="button" className={WB_BTN_SECONDARY} onClick={cancelCostConfirm}>
            取消
          </button>
          <button type="button" className={WB_BTN_PRIMARY} onClick={confirmCostAction}>
            确认运行
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">
          将调用 RunningHub AI，按实际用量扣减积分。
          {costConfirmPriceText ? ` ${costConfirmPriceText}。` : ""}
        </p>
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-foreground">
          <input
            type="checkbox"
            checked={dontShowToday}
            onChange={(e) => setDontShowToday(e.target.checked)}
            className="h-3.5 w-3.5 accent-[#B98A3E]"
          />
          今天内不再提醒（仅对当前项目有效）
        </label>
      </div>
    </WorkbenchDialog>
  )
}
