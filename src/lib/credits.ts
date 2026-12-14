/**
 * 消耗统一用「积分」表达。
 *
 * 上游接口只返回金额（元），工作台对外一律不展示金额，而是按 1 元 = 100 积分
 * 换算成整数积分显示，避免出现「¥0.33」这种小额货币写法。
 * 内部数据结构（usageLog 的 amount、报价的 unitPrice）仍然以元为单位，
 * 只在展示层换算，历史记录不受影响。
 */
export const CREDITS_PER_YUAN = 100

/** 元 → 积分（四舍五入到整数） */
export function toCredits(amount: number | null | undefined): number {
  if (amount == null || !Number.isFinite(amount)) return 0
  return Math.round(amount * CREDITS_PER_YUAN)
}

/** 带单位的展示文案：「33 积分」；取不到数值时返回占位符 */
export function formatCredits(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return "—"
  return `${toCredits(amount)} 积分`
}
